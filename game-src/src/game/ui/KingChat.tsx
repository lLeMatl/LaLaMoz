import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Ban,
  BarChart3,
  Check,
  Coins,
  Crown,
  Flame,
  Handshake,
  Keyboard,
  Maximize2,
  MessageSquare,
  Minimize2,
  Mountain,
  Pause,
  Play,
  Scale,
  ScrollText,
  Send,
  Shield,
  Smile,
  Sparkles,
  Swords,
  TreePine,
  Users,
  Wheat,
  X,
} from 'lucide-react';
import type { UIState } from '../controller';
import type { ChatMessage, Verdict } from '../brain';
import { ActionIcon, MoodIcon, PromptIcon, resolveBuildingIconUrl } from './Icons';

interface Props {
  ui: UIState;
  isFs: boolean;
  onToggleFs: () => void;
  onResume: () => void;
  onSend: (text: string) => void;
  onFocusPoint: (x: number, z: number) => void;
}

interface ViewportBox {
  top: number;
  left: number;
  width: number;
  height: number;
  kbOpen: boolean;
}

const ACCEPT_VETO_MESSAGE = 'درست می‌فرمایید، حق با شماست. از این پیشنهاد صرف‌نظر می‌کنم.';

const VERDICT_META: Record<
  Verdict,
  { label: string; Icon: React.ComponentType<{ className?: string }>; cls: string }
> = {
  APPROVED: {
    label: 'تأیید و اجرا شد',
    Icon: Check,
    cls: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50',
  },
  VETOED: {
    label: 'وتو شد',
    Icon: Ban,
    cls: 'bg-rose-600/25 text-rose-200 border-rose-400/60',
  },
  COMPROMISE: {
    label: 'توافق و سازش',
    Icon: Scale,
    cls: 'bg-amber-500/22 text-amber-200 border-amber-400/55',
  },
  DISCUSS: {
    label: 'مشورت دربار',
    Icon: MessageSquare,
    cls: 'bg-stone-500/22 text-stone-200 border-stone-400/35',
  },
  PROACTIVE: {
    label: 'پیام پادشاه',
    Icon: ScrollText,
    cls: 'bg-amber-400/16 text-amber-100 border-amber-300/40',
  },
};

/** Render simple inline **bold** spans safely without exposing raw markdown asterisks. */
function renderRichText(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  if (parts.length === 1) return text;
  return parts.map((part, idx) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
      <strong key={idx} className="font-extrabold text-amber-200">
        {part.slice(2, -2)}
      </strong>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    ),
  );
}

function isFinePointerDesktop(): boolean {
  if (typeof window === 'undefined') return true;
  return window.matchMedia?.('(pointer: fine)').matches && window.innerHeight >= 520;
}

function currentOrientation(): 'L' | 'P' {
  if (typeof window === 'undefined') return 'L';
  const ot = window.screen?.orientation?.type;
  if (ot) return ot.startsWith('landscape') ? 'L' : 'P';
  if (window.screen?.width && window.screen?.height) {
    return window.screen.width >= window.screen.height ? 'L' : 'P';
  }
  return window.innerWidth >= window.innerHeight ? 'L' : 'P';
}

/**
 * Tracks exact live `window.visualViewport` bounds so the Royal Audience screen
 * ALWAYS fits cleanly above Android/iOS soft keyboards — even in tight phone landscape!
 */
function useVisualViewport(active: boolean, inputFocused: boolean): ViewportBox {
  const baseHRef = useRef<{ ori: 'L' | 'P'; h: number }>({
    ori: currentOrientation(),
    h: typeof window !== 'undefined' ? Math.max(window.innerHeight, window.visualViewport?.height ?? 0) : 720,
  });

  const measure = useCallback((): ViewportBox => {
    if (typeof window === 'undefined') {
      return { top: 0, left: 0, width: 1280, height: 720, kbOpen: false };
    }
    const vv = window.visualViewport;
    const width = Math.round(vv?.width ?? window.innerWidth);
    const height = Math.round(vv?.height ?? window.innerHeight);
    const top = Math.max(0, Math.round(vv?.offsetTop ?? 0));
    const left = Math.max(0, Math.round(vv?.offsetLeft ?? 0));
    const ori = currentOrientation();

    if (baseHRef.current.ori !== ori) {
      baseHRef.current = { ori, h: Math.max(height, window.innerHeight) };
    } else if (!inputFocused && height > baseHRef.current.h * 0.92) {
      baseHRef.current.h = Math.max(baseHRef.current.h, height, window.innerHeight);
    }

    const drop = baseHRef.current.h - height;
    const screenShort = ori === 'L' ? height < 290 : height < 460;
    const kbOpen =
      drop > 90 ||
      (window.innerHeight - height > 85) ||
      (inputFocused && !isFinePointerDesktop() && screenShort);

    return { top, left, width, height, kbOpen };
  }, [inputFocused]);

  const [box, setBox] = useState<ViewportBox>(measure);

  useEffect(() => {
    if (!active) return;
    const update = () => {
      if (window.scrollY !== 0) window.scrollTo(0, 0);
      setBox(measure());
    };
    update();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    const t1 = window.setTimeout(update, 140);
    const t2 = window.setTimeout(update, 320);
    return () => {
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [active, measure]);

  return box;
}

export const KingChat: React.FC<Props> = ({
  ui,
  isFs,
  onToggleFs,
  onResume,
  onSend,
  onFocusPoint,
}) => {
  const [draft, setDraft] = useState('');
  const [inputFocused, setInputFocused] = useState(false);
  const [infoTab, setInfoTab] = useState<null | 'stats' | 'charter'>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const vp = useVisualViewport(ui.chatOpen, inputFocused);

  const scrollToBottom = useCallback((instant = false) => {
    const el = listRef.current;
    if (!el) return;
    if (instant) {
      el.scrollTop = el.scrollHeight;
    } else {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  }, []);

  useEffect(() => {
    if (!ui.chatOpen) return;
    const raf = requestAnimationFrame(() => scrollToBottom(vp.kbOpen));
    const t1 = window.setTimeout(() => scrollToBottom(true), 120);
    const t2 = window.setTimeout(() => scrollToBottom(true), 280);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [ui.chatOpen, ui.messages.length, ui.kingTyping, vp.height, vp.kbOpen, inputFocused, scrollToBottom]);

  useEffect(() => {
    if (ui.chatOpen) {
      setInfoTab(null);
      // در حالت embed (پخش زنده داخل QUICK ACCESS لالاموز) فوکوس را نمی‌دزدیم تا
      // کیبوردِ پنلِ مادر (Escape برای بستن) کار کند.
      const embed = typeof window !== 'undefined' && (
        new URLSearchParams(window.location.search).get('embed') === '1' ||
        (() => { try { return !!document.querySelector('meta[name="aop-embed"][content="1"]'); } catch { return false; } })()
      );
      if (isFinePointerDesktop() && !embed) {
        const t = window.setTimeout(() => inputRef.current?.focus(), 160);
        return () => window.clearTimeout(t);
      }
    } else {
      inputRef.current?.blur();
      setInputFocused(false);
    }
  }, [ui.chatOpen]);

  if (!ui.chatOpen) return null;

  const isCompactKb = vp.kbOpen || vp.height < 285;
  const isUltraTight = isCompactKb && vp.height < 210;
  const showSideRail = !isCompactKb && vp.width >= 640 && vp.height >= 310;
  const isTightLandscape = !isCompactKb && vp.height < 440;

  const submit = () => {
    const clean = draft.trim();
    if (!clean || ui.kingTyping) return;
    setDraft('');
    if (inputRef.current) inputRef.current.style.height = 'auto';
    onSend(clean);
    if (!isFinePointerDesktop() || vp.kbOpen) {
      inputRef.current?.blur();
      setInputFocused(false);
    }
    requestAnimationFrame(() => scrollToBottom(true));
  };

  const dismissKeyboard = () => {
    inputRef.current?.blur();
    setInputFocused(false);
  };

  const snap = ui.snap;
  const moodStyle =
    ui.mood === 'خوشحال' || ui.mood === 'خشنود'
      ? { glow: 'from-amber-400/35 via-yellow-500/15 to-transparent', ring: 'border-amber-300/70', iconCls: 'text-amber-300' }
      : ui.mood === 'مقتدر'
        ? { glow: 'from-rose-500/30 via-amber-500/15 to-transparent', ring: 'border-rose-300/65', iconCls: 'text-rose-300' }
        : ui.mood === 'نگران'
          ? { glow: 'from-sky-400/25 via-stone-500/15 to-transparent', ring: 'border-sky-300/55', iconCls: 'text-sky-300' }
          : ui.mood === 'مشتاق'
            ? { glow: 'from-emerald-400/30 via-amber-400/15 to-transparent', ring: 'border-emerald-300/65', iconCls: 'text-emerald-300' }
            : { glow: 'from-amber-500/25 via-stone-600/15 to-transparent', ring: 'border-amber-400/55', iconCls: 'text-amber-200' };

  const statusColor =
    ui.apiMode === 'thinking' ? 'bg-amber-400 animate-pulse' :
    ui.apiMode === 'live' ? 'bg-emerald-400' :
    ui.apiMode === 'fallback' ? 'bg-amber-500/90' : 'bg-emerald-400/85';

  const statusText =
    ui.apiMode === 'thinking' ? 'در حال پاسخ...' :
    ui.apiMode === 'fallback' ? 'شورای داخلی' : 'آنلاین';

  const resumeLabel =
    ui.sessionDecrees > 0
      ? `ادامه و اجرا (${ui.sessionDecrees})`
      : 'ادامه بازی';

  return (
    <section
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label="تالار بارعام و گفتگو با سلطان فرهاد شاه"
      onMouseDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      className="fixed z-40 flex flex-col overflow-hidden select-text animate-audience-in"
      style={{
        top: `${vp.top}px`,
        left: `${vp.left}px`,
        width: `${vp.width}px`,
        height: `${vp.height}px`,
        background: isCompactKb
          ? 'rgba(14, 10, 7, 0.94)'
          : 'radial-gradient(ellipse at 50% 25%, rgba(28, 19, 10, 0.62) 0%, rgba(14, 10, 7, 0.84) 58%, rgba(8, 5, 3, 0.94) 100%)',
        backdropFilter: isCompactKb ? 'blur(10px)' : 'blur(5px)',
        WebkitBackdropFilter: isCompactKb ? 'blur(10px)' : 'blur(5px)',
        paddingTop: isCompactKb ? '0px' : 'env(safe-area-inset-top, 0px)',
        paddingBottom: isCompactKb ? '0px' : 'env(safe-area-inset-bottom, 0px)',
        paddingLeft: 'env(safe-area-inset-left, 0px)',
        paddingRight: 'env(safe-area-inset-right, 0px)',
      }}
    >
      {!isCompactKb && (
        <div
          className="h-[2px] w-full shrink-0 pointer-events-none"
          style={{
            background: 'linear-gradient(90deg, transparent 0%, rgba(245, 196, 81, 0.65) 25%, rgba(254, 240, 184, 0.9) 50%, rgba(245, 196, 81, 0.65) 75%, transparent 100%)',
          }}
        />
      )}

      {/* ═══════════════════ TOP BAR ═══════════════════ */}
      <header
        className={`shrink-0 border-b border-amber-300/20 bg-black/45 flex items-center justify-between gap-2 ${
          isUltraTight ? 'h-[30px] px-2' : isCompactKb ? 'h-[36px] px-2.5' : isTightLandscape ? 'h-[44px] px-3.5' : 'h-[54px] px-4 sm:px-6'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <div className={`relative flex items-center justify-center rounded-full bg-amber-500/18 border border-amber-300/45 shrink-0 ${
            isCompactKb ? 'w-6 h-6' : 'w-8 h-8'
          }`}>
            <Crown className={isCompactKb ? 'w-3.5 h-3.5 text-amber-300' : 'w-4 h-4 text-amber-300'} />
            <span
              className={`absolute -bottom-0.5 -left-0.5 w-2 h-2 rounded-full ring-2 ring-[#120c07] ${statusColor}`}
              title={statusText}
            />
          </div>
          <div className="flex items-center gap-1.5 min-w-0">
            <h2 className={`font-extrabold text-amber-100 truncate ${isCompactKb ? 'text-[12px]' : 'text-[14px] sm:text-[15.5px]'}`}>
              سلطان فرهاد شاه
            </h2>
            {!isCompactKb && (
              <span className="hidden xs:inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-amber-400/12 border border-amber-300/30 text-amber-200/95 shrink-0">
                <Pause className="w-2.5 h-2.5" />
                <span>مکث</span>
              </span>
            )}
            {ui.pendingVeto && isCompactKb && (
              <span className="inline-flex items-center gap-1 text-[9.5px] px-1.5 py-0.5 rounded-full bg-rose-600/35 border border-rose-400/55 text-rose-100 truncate max-w-[140px]">
                <Ban className="w-2.5 h-2.5 shrink-0" />
                <span className="truncate">{ui.pendingVeto.topic}</span>
              </span>
            )}
            {!isCompactKb && (
              <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-white/6 border border-white/12 text-amber-100/85 shrink-0">
                <MoodIcon mood={ui.mood} className={`w-3 h-3 ${moodStyle.iconCls}`} />
                <span>{ui.mood}</span>
              </span>
            )}
            {!isCompactKb && (
              <span className="hidden md:inline-block text-[10px] text-stone-400 opacity-85 truncate">
                • {statusText}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isCompactKb ? (
            <button
              type="button"
              onMouseDown={(e) => { e.preventDefault(); dismissKeyboard(); }}
              onClick={dismissKeyboard}
              className="h-[26px] px-2 rounded-lg text-[10.5px] font-medium bg-white/10 hover:bg-white/18 border border-white/15 text-amber-100 cursor-pointer flex items-center gap-1"
            >
              <Keyboard className="w-3 h-3" />
              <span>بستن</span>
            </button>
          ) : (
            <>
              {!showSideRail && snap && (
                <button
                  type="button"
                  onClick={() => setInfoTab((t) => (t === 'stats' ? null : 'stats'))}
                  className={`h-8 px-2.5 rounded-xl text-[11px] border transition cursor-pointer inline-flex items-center gap-1.5 ${
                    infoTab === 'stats'
                      ? 'bg-amber-400/22 border-amber-300/60 text-amber-100'
                      : 'bg-white/6 hover:bg-white/12 border-white/12 text-stone-200'
                  }`}
                >
                  <BarChart3 className="w-3.5 h-3.5 text-amber-300" />
                  <span>آمار</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setInfoTab((t) => (t === 'charter' ? null : 'charter'))}
                title="میثاق دوقدرتی (توازن قدرت و وتو)"
                className={`h-8 px-2.5 rounded-xl text-[11px] border transition cursor-pointer inline-flex items-center gap-1.5 ${
                  infoTab === 'charter'
                    ? 'bg-amber-400/22 border-amber-300/60 text-amber-100'
                    : 'bg-white/6 hover:bg-white/12 border-white/12 text-stone-200'
                }`}
              >
                <Scale className="w-3.5 h-3.5 text-amber-300" />
                <span className="hidden sm:inline">میثاق</span>
              </button>
              <button
                type="button"
                onClick={onToggleFs}
                title={isFs ? 'خروج از تمام‌صفحه' : 'تمام‌صفحه واقعی'}
                className="w-8 h-8 rounded-xl flex items-center justify-center bg-white/6 hover:bg-white/12 border border-white/12 text-stone-200 cursor-pointer transition"
              >
                {isFs ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
            </>
          )}

          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onResume}
            className={`rounded-xl font-extrabold flex items-center gap-1.5 transition cursor-pointer shrink-0
              bg-gradient-to-b from-amber-300 via-amber-400 to-amber-600 text-[#1b1106]
              border border-amber-100/70 shadow-[0_4px_18px_rgba(245,196,81,0.32)]
              hover:brightness-110 active:scale-[0.97] ${
                isCompactKb ? 'h-[26px] px-2.5 text-[10.5px]' : 'h-8 px-3.5 text-[11.5px]'
              }`}
          >
            <Play className="w-3 h-3 fill-current" />
            <span>{isCompactKb ? 'ادامه' : resumeLabel}</span>
          </button>
        </div>
      </header>

      {/* Optional Floating Popover */}
      {!isCompactKb && infoTab && (
        <div
          className="absolute top-[52px] left-3 right-3 sm:right-auto sm:w-80 z-30 rounded-2xl p-3 text-[11px] border border-amber-300/40 shadow-2xl"
          style={{
            background: 'rgba(19, 13, 8, 0.96)',
            backdropFilter: 'blur(16px)',
          }}
        >
          <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-white/10">
            <span className="font-bold text-amber-200 inline-flex items-center gap-1.5">
              {infoTab === 'charter' ? (
                <>
                  <Scale className="w-3.5 h-3.5 text-amber-300" />
                  <span>میثاق دوقدرتی (توازن قدرت)</span>
                </>
              ) : (
                <>
                  <BarChart3 className="w-3.5 h-3.5 text-amber-300" />
                  <span>وضعیت لحظه‌ای قلمرو</span>
                </>
              )}
            </span>
            <button
              type="button"
              onClick={() => setInfoTab(null)}
              className="text-stone-400 hover:text-white p-0.5 rounded-lg cursor-pointer"
              aria-label="بستن"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          {infoTab === 'charter' ? (
            <div className="grid grid-cols-2 gap-2 leading-relaxed">
              <div className="p-2 rounded-xl bg-sky-500/12 border border-sky-400/30 text-sky-100">
                <div className="font-bold text-sky-300 mb-0.5 inline-flex items-center gap-1">
                  <Shield className="w-3 h-3" />
                  <span>قدرت شما (~۵۰٪)</span>
                </div>
                <div>سپاه و سرباز، رژه، دیوار و برج، معادن، مزارع، بازار و تجارت، گسترش مرز</div>
              </div>
              <div className="p-2 rounded-xl bg-amber-500/12 border border-amber-400/30 text-amber-100">
                <div className="font-bold text-amber-300 mb-0.5 inline-flex items-center gap-1">
                  <Crown className="w-3 h-3" />
                  <span>وتوی شاه (~۵۰٪)</span>
                </div>
                <div>مالیات، جیره غذایی، جشن سلطنتی، کلیسا و باغ — با <b>منطق و مصالحه</b> وتو را بشکنید!</div>
              </div>
            </div>
          ) : snap ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[10.5px]">
                <span className="text-stone-300">احترام و نفوذ شما: <strong className="text-amber-300">{ui.respect}٪</strong></span>
                <span className="text-stone-300 inline-flex items-center gap-2">
                  <span className="inline-flex items-center gap-0.5 text-emerald-300"><Check className="w-3 h-3" />{ui.approvedCount}</span>
                  <span className="inline-flex items-center gap-0.5 text-rose-300"><Ban className="w-3 h-3" />{ui.vetoedCount}</span>
                  <span className="inline-flex items-center gap-0.5 text-amber-300"><Flame className="w-3 h-3" />{ui.overturnedCount}</span>
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
                <StatCell Icon={Coins} iconCls="text-amber-400" val={snap.gold} label="طلا" />
                <StatCell Icon={TreePine} iconCls="text-emerald-400" val={snap.wood} label="چوب" />
                <StatCell Icon={Mountain} iconCls="text-stone-300" val={snap.stone} label="سنگ" />
                <StatCell Icon={Wheat} iconCls="text-yellow-300" val={snap.food} label="غذا" />
                <StatCell Icon={Users} iconCls="text-sky-300" val={`${snap.pop}/${snap.cap}`} label="جمعیت" />
                <StatCell Icon={Swords} iconCls="text-rose-300" val={snap.army} label="سپاه" />
                <StatCell Icon={Smile} iconCls="text-amber-300" val={`${snap.popularity}٪`} label="رضایت" />
                <StatCell Icon={Scale} iconCls="text-amber-200" val={snap.taxName} label="مالیات" />
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* ═══════════════════ MAIN ROYAL AUDIENCE STAGE ═══════════════════ */}
      <div
        className={`flex-1 min-h-0 w-full mx-auto flex overflow-hidden ${
          isCompactKb
            ? 'max-w-4xl px-2 py-1 gap-0'
            : isTightLandscape
              ? 'max-w-5xl px-3 py-2 gap-3'
              : 'max-w-5xl px-3 sm:px-6 py-3 sm:py-4 gap-4'
        }`}
      >
        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          {/* Pending Veto Banner with direct one-click Accept Veto action */}
          {ui.pendingVeto && !isCompactKb && (
            <div
              className={`shrink-0 rounded-xl bg-gradient-to-l from-rose-950/85 via-[#2a1214]/90 to-amber-950/60 border border-rose-400/50 flex items-center justify-between gap-2 shadow-lg ${
                isTightLandscape ? 'px-3 py-1.5 mb-1.5 text-[10.5px]' : 'px-3.5 py-2 mb-2.5 text-[11.5px]'
              }`}
            >
              <div className="min-w-0 flex items-center gap-1.5">
                <Ban className="w-3.5 h-3.5 text-rose-300 shrink-0" />
                <div className="truncate">
                  <span className="font-bold text-rose-200 ml-1.5">وتوی باز: {ui.pendingVeto.topic}</span>
                  <span className="text-stone-300/90 hidden sm:inline">
                    — با منطق/مصالحه قانعش کنید یا وتو را بپذیرید.
                  </span>
                </div>
              </div>
              <button
                type="button"
                disabled={ui.kingTyping}
                onClick={() => onSend(ACCEPT_VETO_MESSAGE)}
                className="inline-flex items-center gap-1 text-[10.5px] font-bold px-2.5 py-1 rounded-lg bg-amber-500/22 hover:bg-amber-500/35 border border-amber-300/55 text-amber-100 shrink-0 transition cursor-pointer disabled:opacity-40"
              >
                <Handshake className="w-3 h-3 text-amber-300" />
                <span>پذیرش وتو</span>
              </button>
            </div>
          )}

          {/* Scrollable Message Thread */}
          <div
            ref={listRef}
            onTouchStart={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
            className={`flex-1 min-h-0 overflow-y-auto overscroll-contain thin-scroll ${
              isCompactKb ? 'space-y-1.5 px-1 py-1' : isTightLandscape ? 'space-y-2.5 px-1.5 py-1.5' : 'space-y-3.5 px-2 py-2'
            }`}
            style={{ touchAction: 'pan-y', WebkitOverflowScrolling: 'touch' }}
          >
            {ui.messages.map((m) => (
              <DialogueCard
                key={m.id}
                msg={m}
                compact={isCompactKb}
                onFocusPoint={onFocusPoint}
              />
            ))}

            {ui.kingTyping && (
              <div className="flex items-start gap-2">
                {!isCompactKb && (
                  <div className="w-8 h-8 rounded-full flex items-center justify-center bg-gradient-to-br from-amber-500/35 to-amber-950/90 border border-amber-300/55 shrink-0 mt-0.5">
                    <Crown className="w-4 h-4 text-amber-300" />
                  </div>
                )}
                <div
                  className={`rounded-2xl rounded-tr-sm bg-[#241a10]/92 border border-amber-300/35 text-amber-100 flex items-center gap-2 shadow-lg ${
                    isCompactKb ? 'px-3 py-1.5 text-[11.5px]' : 'px-4 py-2.5 text-xs'
                  }`}
                >
                  <span>سلطان فرهاد در حال اندیشیدن...</span>
                  <span className="inline-flex gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-300 animate-bounce" style={{ animationDelay: '0ms' }} />
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-300 animate-bounce" style={{ animationDelay: '150ms' }} />
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-300 animate-bounce" style={{ animationDelay: '300ms' }} />
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Contextual Quick-Prompt Chips */}
          {!isCompactKb && ui.suggestedPrompts.length > 0 && (
            <div
              onTouchStart={(e) => e.stopPropagation()}
              onTouchMove={(e) => e.stopPropagation()}
              className="shrink-0 pt-1.5 pb-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar"
              style={{ touchAction: 'pan-x' }}
            >
              {ui.suggestedPrompts.map((p, idx) => (
                <button
                  key={idx}
                  type="button"
                  disabled={ui.kingTyping}
                  onClick={() => onSend(p.text)}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap text-[11px] px-3 py-1 rounded-full border transition cursor-pointer disabled:opacity-40 backdrop-blur-sm ${
                    p.tag === 'logic'
                      ? 'bg-emerald-950/70 hover:bg-emerald-900/80 border-emerald-400/45 text-emerald-100'
                      : p.tag === 'king'
                        ? 'bg-amber-950/70 hover:bg-amber-900/80 border-amber-400/45 text-amber-100'
                        : 'bg-sky-950/70 hover:bg-sky-900/80 border-sky-400/45 text-sky-100'
                  }`}
                >
                  <PromptIcon name={p.icon} className="w-3 h-3 opacity-90 shrink-0" />
                  <span>{p.label}</span>
                </button>
              ))}
            </div>
          )}

          {/* Composer Bar */}
          <div className={`shrink-0 ${isCompactKb ? 'pt-1 pb-0.5' : 'pt-1.5 pb-0.5'}`}>
            <div
              className={`flex items-center gap-2 rounded-2xl border transition shadow-xl ${
                inputFocused
                  ? 'bg-[#21160c]/98 border-amber-300/85 ring-1 ring-amber-300/30'
                  : 'bg-[#1b120a]/92 border-amber-400/35 hover:border-amber-300/60'
              } ${isCompactKb ? 'px-2.5 py-1' : 'px-3.5 py-2'}`}
            >
              <textarea
                ref={inputRef}
                rows={1}
                aria-label="متن پیام یا فرمان به پادشاه"
                enterKeyHint="send"
                value={draft}
                disabled={ui.kingTyping}
                onFocus={() => setInputFocused(true)}
                onBlur={() => setInputFocused(false)}
                onChange={(e) => {
                  setDraft(e.target.value);
                  e.target.style.height = 'auto';
                  e.target.style.height = `${Math.min(isCompactKb ? 44 : 84, e.target.scrollHeight)}px`;
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    submit();
                  }
                }}
                placeholder={
                  ui.pendingVeto
                    ? 'استدلال برای شکستن وتو یا پذیرش آن...'
                    : 'پیام، فرمان یا پیشنهاد به پادشاه...'
                }
                className={`flex-1 bg-transparent resize-none outline-none text-amber-50 placeholder:text-stone-400/75 overflow-y-auto ${
                  isCompactKb ? 'text-[13px] leading-snug py-0.5 max-h-[44px]' : 'text-[13.5px] leading-relaxed max-h-[84px]'
                }`}
              />
              <button
                type="button"
                disabled={!draft.trim() || ui.kingTyping}
                onMouseDown={(e) => e.preventDefault()}
                onClick={submit}
                className={`inline-flex items-center gap-1.5 rounded-xl font-extrabold shrink-0 transition cursor-pointer
                  bg-gradient-to-b from-amber-300 via-amber-400 to-amber-600 text-[#1b1106]
                  border border-amber-100/60 shadow-md hover:brightness-110 active:scale-95
                  disabled:opacity-30 disabled:cursor-not-allowed ${
                    isCompactKb ? 'px-3 py-1 text-[11.5px]' : 'px-4 py-1.5 text-[12.5px]'
                  }`}
              >
                <Send className="w-3.5 h-3.5" />
                <span>ارسال</span>
              </button>
            </div>
          </div>
        </div>

        {/* ── Side Royal Portrait & Telemetry Rail ── */}
        {showSideRail && snap && (
          <aside className="w-[218px] lg:w-[252px] shrink-0 hidden sm:flex flex-col gap-2.5 overflow-y-auto no-scrollbar">
            <div
              className={`rounded-2xl border border-amber-300/28 bg-[#18110a]/82 p-3 flex flex-col items-center text-center relative overflow-hidden ${
                isTightLandscape ? 'py-2' : 'py-3.5'
              }`}
            >
              <div className={`absolute inset-0 bg-gradient-to-b ${moodStyle.glow} pointer-events-none`} />
              <div
                className={`relative rounded-full flex items-center justify-center border-2 ${moodStyle.ring} bg-gradient-to-br from-amber-500/35 to-[#160e07] shadow-[0_0_26px_rgba(245,196,81,0.3)] ${
                  isTightLandscape ? 'w-11 h-11' : 'w-14 h-14'
                }`}
              >
                <Crown className={isTightLandscape ? 'w-5 h-5 text-amber-300' : 'w-7 h-7 text-amber-300'} />
              </div>
              <div className="relative mt-1.5 font-extrabold text-amber-100 text-[13px]">
                سلطان فرهاد شاه
              </div>
              <div className="relative inline-flex items-center gap-1 text-[10px] text-amber-300/85 mt-0.5">
                <span>{snap.eraName}</span>
                <span>•</span>
                <MoodIcon mood={ui.mood} className={`w-3 h-3 ${moodStyle.iconCls}`} />
                <span>{ui.mood}</span>
              </div>

              <div className="relative w-full mt-2.5">
                <div className="flex items-center justify-between text-[10px] text-stone-300 mb-1">
                  <span>احترام شما</span>
                  <strong className="text-amber-300">{ui.respect}٪</strong>
                </div>
                <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${ui.respect}%`,
                      background:
                        ui.respect >= 65
                          ? 'linear-gradient(90deg, #34d399, #fbbf24)'
                          : ui.respect >= 40
                            ? 'linear-gradient(90deg, #d97706, #fde047)'
                            : 'linear-gradient(90deg, #e11d48, #f59e0b)',
                    }}
                  />
                </div>
                <div className="flex items-center justify-around text-[10px] mt-1.5 pt-1.5 border-t border-white/10">
                  <span className="inline-flex items-center gap-1 text-emerald-300" title="تأییدشده">
                    <Check className="w-3 h-3" /> {ui.approvedCount}
                  </span>
                  <span className="inline-flex items-center gap-1 text-rose-300" title="وتوشده">
                    <Ban className="w-3 h-3" /> {ui.vetoedCount}
                  </span>
                  <span className="inline-flex items-center gap-1 text-amber-300" title="وتوهای شکسته‌شده">
                    <Flame className="w-3 h-3" /> {ui.overturnedCount}
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-amber-300/20 bg-[#161009]/80 p-2.5">
              <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
                <StatCell Icon={Coins} iconCls="text-amber-400" val={snap.gold} label="طلا" />
                <StatCell Icon={Smile} iconCls="text-amber-300" val={`${snap.popularity}٪`} label="رضایت" highlight={snap.popularity >= 65 ? 'good' : snap.popularity < 45 ? 'bad' : undefined} />
                <StatCell Icon={Wheat} iconCls="text-yellow-300" val={snap.food} label="غذا" />
                <StatCell Icon={Swords} iconCls="text-rose-300" val={snap.army} label="سپاه" />
                <StatCell Icon={TreePine} iconCls="text-emerald-400" val={snap.wood} label="چوب" />
                <StatCell Icon={Mountain} iconCls="text-stone-300" val={snap.stone} label="سنگ" />
                <StatCell Icon={Users} iconCls="text-sky-300" val={`${snap.pop}/${snap.cap}`} label="جمعیت" />
                <StatCell Icon={Scale} iconCls="text-amber-200" val={snap.taxName} label="مالیات" />
              </div>
              {!isTightLandscape && (
                <div className="mt-2 pt-2 border-t border-white/8 text-[10px] text-stone-400 space-y-1 leading-snug">
                  <div className="flex items-center gap-1">
                    <Shield className="w-3 h-3 text-sky-300 shrink-0" />
                    <span><span className="text-sky-300 font-semibold">شما:</span> سپاه، دیوار، اقتصاد</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <Crown className="w-3 h-3 text-amber-300 shrink-0" />
                    <span><span className="text-amber-300 font-semibold">شاه:</span> مالیات، جیره، جشن</span>
                  </div>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {!isCompactKb && (
        <div
          className="h-[2px] w-full shrink-0 pointer-events-none"
          style={{
            background: 'linear-gradient(90deg, transparent 0%, rgba(245, 196, 81, 0.5) 25%, rgba(254, 240, 184, 0.78) 50%, rgba(245, 196, 81, 0.5) 75%, transparent 100%)',
          }}
        />
      )}
    </section>
  );
};

const StatCell: React.FC<{
  Icon: React.ComponentType<{ className?: string }>;
  iconCls?: string;
  val: string | number;
  label: string;
  highlight?: 'good' | 'bad';
}> = ({ Icon, iconCls = 'text-amber-300', val, label, highlight }) => (
  <div className="rounded-xl bg-black/35 border border-white/8 px-2 py-1 flex items-center justify-between gap-1">
    <span className="text-stone-400 text-[9.5px] inline-flex items-center gap-1 truncate">
      <Icon className={`w-3 h-3 shrink-0 ${iconCls}`} />
      <span className="truncate">{label}</span>
    </span>
    <span
      className={`font-bold text-[10.5px] shrink-0 ${
        highlight === 'good' ? 'text-emerald-300' : highlight === 'bad' ? 'text-rose-300' : 'text-amber-100'
      }`}
    >
      {val}
    </span>
  </div>
);

const ActionThumb: React.FC<{ buildingId?: string; icon?: string }> = ({ buildingId, icon }) => {
  const [failed, setFailed] = useState(false);
  if (buildingId && !failed) {
    return (
      <img
        src={resolveBuildingIconUrl(buildingId)}
        alt=""
        onError={() => setFailed(true)}
        className="w-4 h-4 rounded object-contain shrink-0"
      />
    );
  }
  return <ActionIcon name={icon} className="w-3.5 h-3.5 shrink-0" />;
};

const DialogueCard: React.FC<{
  msg: ChatMessage;
  compact: boolean;
  onFocusPoint: (x: number, z: number) => void;
}> = ({ msg, compact, onFocusPoint }) => {
  if (msg.role === 'player') {
    return (
      <div className="flex flex-col items-end">
        <div
          className={`max-w-[86%] rounded-2xl rounded-tl-sm bg-gradient-to-br from-sky-700/60 to-slate-900/88 border border-sky-300/45 text-sky-50 leading-relaxed shadow-md ${
            compact ? 'px-3 py-1.5 text-[12px]' : 'px-4 py-2.5 text-[13px]'
          }`}
        >
          {msg.text}
        </div>
        {!compact && (
          <span className="text-[9.5px] text-stone-400/80 mt-0.5 px-1">
            شما (نایب‌السلطنه)
          </span>
        )}
      </div>
    );
  }

  const vm = msg.verdict ? VERDICT_META[msg.verdict] : null;
  const VerdictIcon = vm?.Icon;

  return (
    <div className="flex items-start gap-2 max-w-[95%]">
      {!compact && (
        <div className="w-8 h-8 rounded-full flex items-center justify-center bg-gradient-to-br from-amber-500/35 to-amber-950/90 border border-amber-300/50 shrink-0 mt-0.5 shadow">
          <Crown className="w-4 h-4 text-amber-300" />
        </div>
      )}
      <div className="flex-1 min-w-0">
        <div
          className={`rounded-2xl rounded-tr-sm border leading-relaxed shadow-lg ${
            compact ? 'px-3 py-1.5 text-[12px]' : 'px-4 py-3 text-[13.5px]'
          } ${
            msg.verdict === 'VETOED'
              ? 'bg-gradient-to-br from-[#331417]/95 to-[#1d0f10]/95 border-rose-400/50 text-rose-50'
              : msg.vetoOverturned
                ? 'bg-gradient-to-br from-[#2f230e]/95 to-[#172013]/95 border-amber-300/70 text-amber-50'
                : msg.vetoAccepted
                  ? 'bg-gradient-to-br from-[#1b291e]/95 to-[#151810]/95 border-emerald-400/50 text-emerald-50'
                  : 'bg-gradient-to-br from-[#281b0f]/94 to-[#181009]/95 border-amber-300/35 text-amber-50'
          }`}
        >
          {(vm || msg.vetoOverturned || msg.vetoAccepted) && (
            <div className={`flex flex-wrap items-center gap-1.5 ${compact ? 'mb-1' : 'mb-1.5'}`}>
              {vm && VerdictIcon && !msg.vetoAccepted && (
                <span className={`inline-flex items-center gap-1 font-bold rounded-full border ${
                  compact ? 'text-[9px] px-1.5 py-0' : 'text-[10px] px-2 py-0.5'
                } ${vm.cls}`}>
                  <VerdictIcon className="w-3 h-3 shrink-0" />
                  <span>{vm.label}</span>
                </span>
              )}
              {msg.vetoAccepted && (
                <span className="inline-flex items-center gap-1 text-[9.5px] font-bold px-2 py-0.5 rounded-full border bg-emerald-500/22 text-emerald-200 border-emerald-400/55">
                  <Handshake className="w-3 h-3 shrink-0" />
                  <span>وتو پذیرفته شد</span>
                </span>
              )}
              {msg.vetoOverturned && (
                <span className="inline-flex items-center gap-1 text-[9.5px] font-bold px-2 py-0.5 rounded-full border bg-amber-400/25 text-amber-100 border-amber-300/75">
                  <Flame className="w-3 h-3 shrink-0" />
                  <span>وتو شکسته شد!</span>
                </span>
              )}
              {!compact && msg.domain === 'player' && (
                <span className="inline-flex items-center gap-1 text-[9.5px] text-stone-300/85 px-1.5 py-0.5 rounded-full bg-white/6 border border-white/10">
                  <Shield className="w-2.5 h-2.5 text-sky-300" />
                  <span>حوزه شما</span>
                </span>
              )}
              {!compact && msg.domain === 'king' && (
                <span className="inline-flex items-center gap-1 text-[9.5px] text-stone-300/85 px-1.5 py-0.5 rounded-full bg-white/6 border border-white/10">
                  <Crown className="w-2.5 h-2.5 text-amber-300" />
                  <span>حوزه پادشاه</span>
                </span>
              )}
              {typeof msg.respectDelta === 'number' && msg.respectDelta !== 0 && (
                <span className={`text-[9.5px] font-bold ${msg.respectDelta > 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                  {msg.respectDelta > 0 ? `+${msg.respectDelta}` : msg.respectDelta} احترام
                </span>
              )}
            </div>
          )}

          <p className="whitespace-pre-wrap">{renderRichText(msg.text)}</p>

          {!compact && msg.reasoning && (
            <div className="mt-2 pt-1.5 border-t border-white/10 text-[11px] text-stone-300/88 flex items-start gap-1.5">
              <Sparkles className="w-3 h-3 text-amber-300/80 shrink-0 mt-0.5" />
              <span>{msg.reasoning}</span>
            </div>
          )}

          {!compact && msg.actions && msg.actions.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {msg.actions.map((a, i) => {
                const canFocus = a.focusX !== undefined && a.focusZ !== undefined;
                return (
                  <button
                    key={i}
                    type="button"
                    disabled={!canFocus}
                    onClick={() => canFocus && onFocusPoint(a.focusX!, a.focusZ!)}
                    title={a.detail || (canFocus ? 'ادامه بازی و نمایش در نقشه سه‌بعدی' : undefined)}
                    className={`inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-xl border transition ${
                      a.ok
                        ? a.queued
                          ? 'bg-amber-500/18 border-amber-400/40 text-amber-100'
                          : 'bg-emerald-500/18 border-emerald-400/40 text-emerald-100'
                        : 'bg-rose-500/18 border-rose-400/40 text-rose-200'
                    } ${canFocus ? 'hover:brightness-125 cursor-pointer' : 'cursor-default'}`}
                  >
                    <ActionThumb buildingId={a.buildingId} icon={a.icon} />
                    <span>{a.label}</span>
                    {canFocus && (
                      <span className="inline-flex items-center gap-0.5 text-[9.5px] opacity-85">
                        <ArrowUpRight className="w-3 h-3" />
                        <span>مشاهده</span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {!compact && (
          <div className="flex items-center gap-1.5 text-[9.5px] text-stone-400/80 mt-0.5 px-1">
            <span>سلطان فرهاد شاه</span>
          </div>
        )}
      </div>
    </div>
  );
};
