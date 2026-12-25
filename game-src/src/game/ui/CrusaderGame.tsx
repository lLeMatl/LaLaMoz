import React, { useEffect, useRef, useState } from 'react';
import {
  Brain,
  Castle,
  ChevronDown,
  ChevronUp,
  Coins,
  Crosshair,
  Crown,
  Download,
  Eye,
  EyeOff,
  Film,
  Flame,
  LogOut,
  Maximize2,
  MessageSquare,
  Minimize2,
  MoreHorizontal,
  Music,
  Package,
  Pause,
  Play,
  RotateCcw,
  Save,
  Smartphone,
  Smile,
  Sprout,
  Upload,
  User,
  Users,
  X,
} from 'lucide-react';
import { Controller } from '../controller';
import { lifeEffects } from '../platform';
import type { UIState } from '../controller';
import {
  DEFAULT_COARENA_MODEL,
  DEFAULT_COARENA_URL,
} from '../brain';
import {
  enterFullscreenLandscape,
  isFullscreen,
  isMobilePortrait,
  onFullscreenChange,
  onOrientationChange,
  toggleFullscreenLandscape,
} from '../fullscreen';
import type { TodMode } from '../save';
import { KingChat } from './KingChat';

export interface Props {
  onExit?: () => void;
}

const CrusaderGame: React.FC<Props> = ({ onExit }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const ctrlRef = useRef<Controller | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const [ui, setUi] = useState<UIState | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showAiCfg, setShowAiCfg] = useState(false);
  const [fs, setFs] = useState(isFullscreen());
  const [dismissRotate, setDismissRotate] = useState(false);
  const [isPortraitPhone, setIsPortraitPhone] = useState(isMobilePortrait);

  useEffect(() => {
    const offFs = onFullscreenChange(setFs);
    const offOri = onOrientationChange(setIsPortraitPhone);
    return () => { offFs(); offOri(); };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  useEffect(() => {
    if (!hostRef.current) return;
    const c = new Controller(hostRef.current, setUi);
    ctrlRef.current = c;
    return () => {
      c.destroy();
      ctrlRef.current = null;
    };
  }, []);

  const toggleFs = async () => {
    const on = await toggleFullscreenLandscape();
    setFs(on);
  };

  const c = ctrlRef.current;
  const snap = ui?.snap;

  return (
    <div
      dir="rtl"
      className="relative w-full h-[100dvh] overflow-hidden bg-[#120d08] select-none font-sans"
    >
      {/* ── Full-bleed 3D WebGL Living Kingdom Canvas ── */}
      <div ref={hostRef} className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing" />

      {/* ── Loading Overlay ── */}
      {(!ui || ui.phase === 'loading') && (
        <div
          className="absolute inset-0 z-50 flex flex-col items-center justify-center p-6 text-center"
          style={{
            background: 'radial-gradient(circle at 50% 35%, #2b1d10 0%, #140d07 65%, #0a0603 100%)',
          }}
        >
          <div className="w-16 h-16 rounded-2xl flex items-center justify-center mb-4 border border-amber-400/45 bg-amber-500/12 shadow-[0_0_40px_rgba(245,196,81,0.22)]">
            <Crown className="w-8 h-8 text-amber-300" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-amber-100 tracking-tight">
            LaLaMoz Crusader
          </h1>
          <p className="text-xs sm:text-sm text-amber-300/80 mt-1">
            قلمرو زنده خورشید • پادشاه هوش مصنوعی
          </p>
          {ui?.bootError ? (
            <div className="mt-6 max-w-sm rounded-2xl border border-rose-400/35 bg-rose-950/45 p-4 text-center shadow-xl">
              <p className="text-xs leading-6 text-rose-100">{ui.bootError}</p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-amber-400/90 hover:bg-amber-300 px-4 py-2 text-xs font-bold text-[#1b1106] cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>تلاش مجدد</span>
              </button>
            </div>
          ) : (
            <>
              <div className="w-64 sm:w-80 h-1.5 rounded-full bg-white/10 overflow-hidden mt-6">
                <div
                  className="h-full rounded-full transition-all duration-200 bg-gradient-to-l from-amber-300 via-amber-400 to-amber-600"
                  style={{ width: `${Math.max(6, Math.round((ui?.loadP ?? 0.05) * 100))}%` }}
                />
              </div>
              <p className="text-[11.5px] text-stone-400 mt-2.5">
                {ui?.loadLabel || 'در حال آماده‌سازی سرزمین...'}
              </p>
            </>
          )}
        </div>
      )}

      {/* ── Graceful WebGL Context-Lost Recovery Banner ── */}
      {ui?.phase === 'playing' && ui.contextLost && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center bg-black/75 backdrop-blur-sm p-6 text-center">
          <div className="max-w-sm rounded-2xl border border-amber-400/40 bg-[#1a120a]/95 p-5 shadow-2xl">
            <Crown className="w-7 h-7 text-amber-300 mx-auto mb-2 animate-pulse" />
            <h2 className="text-sm font-bold text-amber-100">در حال بازیابی گرافیک سه‌بعدی...</h2>
            <p className="text-[11.5px] leading-6 text-stone-300 mt-1.5">
              پردازنده گرافیکی موقتاً متوقف شد. شبیه‌سازی حفظ شده و به‌طور خودکار بازیابی می‌شود.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-3.5 inline-flex items-center gap-1.5 rounded-xl border border-amber-300/45 bg-amber-500/20 hover:bg-amber-500/30 px-3.5 py-1.5 text-xs font-semibold text-amber-100 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>بازآوری صفحه</span>
            </button>
          </div>
        </div>
      )}

      {/* ── Pure Cinema Restore Button (only when HUD hidden via H) ── */}
      {ui?.phase === 'playing' && ui.hideHud && (
        <button
          type="button"
          onClick={() => c?.toggleHud()}
          title="نمایش دکمه‌ها (H)"
          aria-label="نمایش دکمه‌ها"
          className="fixed top-3 left-3 z-20 w-9 h-9 rounded-full flex items-center justify-center
            bg-black/25 hover:bg-black/65 text-white/55 hover:text-amber-200 border border-white/10 transition cursor-pointer"
          style={{ marginTop: 'env(safe-area-inset-top, 0px)', marginLeft: 'env(safe-area-inset-left, 0px)' }}
        >
          <Eye className="w-4 h-4" />
        </button>
      )}

      {/* ── ULTRA-MINIMAL TOP-LEFT VIEWER CONTROLS ── */}
      {ui?.phase === 'playing' && !ui.hideHud && !ui.chatOpen && (
        <div
          className="fixed top-3 left-3 z-20 flex items-center gap-1.5"
          style={{ marginTop: 'env(safe-area-inset-top, 0px)', marginLeft: 'env(safe-area-inset-left, 0px)' }}
        >
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            title="تنظیمات و کنترل تماشا"
            aria-label="تنظیمات و کنترل تماشا"
            aria-expanded={menuOpen}
            className={`w-9 h-9 rounded-xl flex items-center justify-center backdrop-blur-md border shadow-md transition cursor-pointer ${
              menuOpen
                ? 'bg-amber-500/32 border-amber-300/70 text-amber-50'
                : 'bg-[#120c06]/68 hover:bg-[#120c06]/88 border-amber-200/22 text-amber-50/90 hover:text-white'
            }`}
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={toggleFs}
            title={fs ? 'خروج از تمام‌صفحه' : 'تمام‌صفحه واقعی (حذف نوار مرورگر)'}
            aria-label={fs ? 'خروج از تمام‌صفحه' : 'تمام‌صفحه واقعی'}
            className={`w-9 h-9 rounded-xl flex items-center justify-center backdrop-blur-md border shadow-md transition cursor-pointer ${
              fs
                ? 'bg-amber-500/28 border-amber-300/60 text-amber-100'
                : 'bg-[#120c06]/68 hover:bg-[#120c06]/88 border-amber-200/22 text-amber-50/90 hover:text-white'
            }`}
          >
            {fs ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => c?.toggleAutoOrbit()}
            title={ui.settings.autoOrbit ? 'چرخش سینمایی فعال (O)' : 'چرخش سینمایی خاموش (O)'}
            aria-label="چرخش سینمایی"
            aria-pressed={ui.settings.autoOrbit}
            className={`w-9 h-9 rounded-xl flex items-center justify-center backdrop-blur-md border shadow-md transition cursor-pointer ${
              ui.settings.autoOrbit
                ? 'bg-amber-500/28 border-amber-300/60 text-amber-100'
                : 'bg-[#120c06]/68 hover:bg-[#120c06]/88 border-amber-200/22 text-stone-200/85 hover:text-white'
            }`}
          >
            <Film className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ── Collapsible Minimalist Settings Popover ── */}
      {ui?.phase === 'playing' && !ui.hideHud && !ui.chatOpen && menuOpen && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setMenuOpen(false)} />
          <div
            className="fixed top-14 left-3 z-30 w-72 max-h-[82dvh] overflow-y-auto rounded-2xl p-3.5 text-xs text-stone-100 space-y-3"
            style={{
              background: 'rgba(18, 13, 8, 0.92)',
              backdropFilter: 'blur(18px)',
              WebkitBackdropFilter: 'blur(18px)',
              border: '1px solid rgba(232, 185, 92, 0.28)',
              boxShadow: '0 16px 48px rgba(0,0,0,0.65)',
              marginTop: 'env(safe-area-inset-top, 0px)',
              marginLeft: 'env(safe-area-inset-left, 0px)',
            }}
          >
            <div className="flex items-center justify-between pb-1.5 border-b border-white/10">
              <span className="font-bold text-amber-200">کنترل تماشا</span>
              <span className="text-[10px] text-stone-300/90 font-mono tabular-nums" dir="ltr">
                {ui.fps} FPS • #{ui.seed}
              </span>
            </div>

            {/* Speed & Pause */}
            <div>
              <div className="text-[10.5px] text-stone-400 mb-1.5">سرعت زمان</div>
              <div className="grid grid-cols-4 gap-1">
                <button
                  type="button"
                  onClick={() => c?.togglePause()}
                  className={`py-1.5 rounded-lg border text-[11px] cursor-pointer transition inline-flex items-center justify-center gap-1 ${
                    ui.paused
                      ? 'bg-amber-400/25 border-amber-300/60 text-amber-100 font-bold'
                      : 'bg-white/5 border-white/10 text-stone-300 hover:bg-white/12'
                  }`}
                >
                  {ui.paused ? <Play className="w-3 h-3 fill-current" /> : <Pause className="w-3 h-3" />}
                  <span>{ui.paused ? 'ادامه' : 'مکث'}</span>
                </button>
                {[1, 2, 4].map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    onClick={() => c?.setSpeed(sp)}
                    className={`py-1.5 rounded-lg border text-[11px] cursor-pointer transition ${
                      !ui.paused && ui.speed === sp
                        ? 'bg-amber-400/25 border-amber-300/60 text-amber-100 font-bold'
                        : 'bg-white/5 border-white/10 text-stone-300 hover:bg-white/12'
                    }`}
                  >
                    {sp}×
                  </button>
                ))}
              </div>
            </div>

            {/* Time of Day */}
            <div>
              <div className="text-[10.5px] text-stone-400 mb-1.5">نور و ساعت روز</div>
              <div className="grid grid-cols-4 gap-1">
                {([
                  ['auto', 'خودکار'],
                  ['day', 'روز'],
                  ['golden', 'غروب'],
                  ['night', 'شب'],
                ] as [TodMode, string][]).map(([m, lbl]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => c?.setSettings({ todMode: m })}
                    className={`py-1.5 rounded-lg border text-[10.5px] cursor-pointer transition ${
                      ui.settings.todMode === m
                        ? 'bg-amber-400/25 border-amber-300/60 text-amber-100 font-bold'
                        : 'bg-white/5 border-white/10 text-stone-300 hover:bg-white/12'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            {/* Graphics quality */}
            <div>
              <div className="text-[10.5px] text-stone-400 mb-1.5">کیفیت گرافیک</div>
              <div className="grid grid-cols-3 gap-1">
                {([
                  ['low', 'سبک'],
                  ['medium', 'متوسط'],
                  ['high', 'بالا'],
                ] as ['low' | 'medium' | 'high', string][]).map(([q, lbl]) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => c?.setSettings({ quality: q })}
                    className={`py-1.5 rounded-lg border text-[10.5px] cursor-pointer transition ${
                      ui.settings.quality === q
                        ? 'bg-amber-400/25 border-amber-300/60 text-amber-100 font-bold'
                        : 'bg-white/5 border-white/10 text-stone-300 hover:bg-white/12'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            {/* Volume */}
            <div>
              <div className="flex items-center justify-between text-[10.5px] text-stone-300/90 mb-1">
                <span>صدا و محیط بیابان</span>
                <span className="tabular-nums">{Math.round(ui.settings.volume * 100)}٪</span>
              </div>
              <input
                type="range"
                aria-label="میزان صدا و محیط بیابان"
                min={0}
                max={1}
                step={0.05}
                value={ui.settings.volume}
                onChange={(e) => c?.setSettings({ volume: parseFloat(e.target.value) })}
                className="w-full accent-amber-400 cursor-pointer"
              />
            </div>

            {/* Clean toggles */}
            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => c?.setSettings({ showBubbles: !ui.settings.showBubbles })}
                className={`py-1.5 px-2 rounded-lg border cursor-pointer transition inline-flex items-center justify-center gap-1.5 ${
                  ui.settings.showBubbles
                    ? 'bg-amber-400/18 border-amber-400/40 text-amber-100'
                    : 'bg-white/5 border-white/10 text-stone-400'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                <span>حباب گفتگو</span>
              </button>
              <button
                type="button"
                onClick={() => c?.setSettings({ music: !ui.settings.music })}
                className={`py-1.5 px-2 rounded-lg border cursor-pointer transition inline-flex items-center justify-center gap-1.5 ${
                  ui.settings.music
                    ? 'bg-amber-400/18 border-amber-400/40 text-amber-100'
                    : 'bg-white/5 border-white/10 text-stone-400'
                }`}
              >
                <Music className="w-3.5 h-3.5 shrink-0" />
                <span>نوای صحرا</span>
              </button>
              <button
                type="button"
                onClick={() => { c?.focusCenter(true); setMenuOpen(false); }}
                className="py-1.5 px-2 rounded-lg border bg-white/5 hover:bg-white/12 border-white/10 text-stone-200 cursor-pointer transition inline-flex items-center justify-center gap-1.5"
              >
                <Castle className="w-3.5 h-3.5 shrink-0 text-amber-300/90" />
                <span>مرکز قلعه</span>
              </button>
              <button
                type="button"
                onClick={() => { c?.focusKing(); setMenuOpen(false); }}
                className="py-1.5 px-2 rounded-lg border bg-white/5 hover:bg-white/12 border-white/10 text-stone-200 cursor-pointer transition inline-flex items-center justify-center gap-1.5"
              >
                <Crown className="w-3.5 h-3.5 shrink-0 text-amber-300" />
                <span>یافتن شاه</span>
              </button>
              <button
                type="button"
                onClick={() => { c?.toggleHud(); setMenuOpen(false); }}
                className="py-1.5 px-2 rounded-lg border bg-white/5 hover:bg-white/12 border-white/10 text-stone-200 cursor-pointer transition inline-flex items-center justify-center gap-1.5"
              >
                <EyeOff className="w-3.5 h-3.5 shrink-0" />
                <span>مخفی HUD (H)</span>
              </button>
              <button
                type="button"
                onClick={() => { c?.manualSave(); setMenuOpen(false); }}
                className="py-1.5 px-2 rounded-lg border bg-white/5 hover:bg-white/12 border-white/10 text-stone-200 cursor-pointer transition inline-flex items-center justify-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5 shrink-0 text-emerald-300/90" />
                <span>ذخیره الآن</span>
              </button>
              <button
                type="button"
                onClick={() => { c?.exportSave(); }}
                className="py-1.5 px-2 rounded-lg border bg-white/5 hover:bg-white/12 border-white/10 text-stone-200 cursor-pointer transition inline-flex items-center justify-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5 shrink-0 text-sky-300/90" />
                <span>خروجی فایل</span>
              </button>
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                className="py-1.5 px-2 rounded-lg border bg-white/5 hover:bg-white/12 border-white/10 text-stone-200 cursor-pointer transition inline-flex items-center justify-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5 shrink-0 text-amber-300/90" />
                <span>ورود فایل</span>
              </button>
            </div>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file || !c) return;
                file.text().then((txt) => {
                  void c.importSave(txt);
                  setMenuOpen(false);
                }).catch(() => c.notify('خواندن فایل ذخیره ممکن نشد', 'err'));
              }}
            />

            {/* AI Brain Settings (collapsible, no model/provider branding exposed) */}
            <div className="pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => setShowAiCfg((v) => !v)}
                className="w-full flex items-center justify-between text-[11px] text-amber-200/90 hover:text-amber-100 cursor-pointer py-0.5"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Brain className="w-3.5 h-3.5 text-amber-300" />
                  <span>تنظیمات هوش مصنوعی پادشاه</span>
                </span>
                {showAiCfg ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
              {showAiCfg && (
                <div className="mt-2 space-y-2 text-[10.5px]">
                  <label className="flex items-center justify-between text-stone-300 cursor-pointer">
                    <span>پاسخگویی هوشمند آنلاین</span>
                    <input
                      type="checkbox"
                      checked={ui.settings.aiEnabled}
                      onChange={(e) => c?.setSettings({ aiEnabled: e.target.checked })}
                      className="accent-amber-400"
                    />
                  </label>
                  <p className="text-[10px] text-stone-400 leading-relaxed">
                    در صورت خاموش بودن یا نبود اینترنت، شورای داخلی به‌صورت آفلاین پاسخ می‌دهد. پاسخ‌های روزمره (سلام، وضعیت، مشورت) بدون مصرف توکن و آنی اجرا می‌شوند.
                  </p>
                  <p className="text-[9.5px] text-emerald-200/60 leading-relaxed border-t border-white/5 pt-1.5" title="مصرف تخمینی توکن از ابتدای بازی">
                    {ui.brainTokenReport}
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      c?.setSettings({
                        aiEnabled: true,
                        aiModel: DEFAULT_COARENA_MODEL,
                        aiKey: '',
                        aiEndpoint: DEFAULT_COARENA_URL,
                      })
                    }
                    className="inline-flex items-center gap-1 text-[10px] text-amber-300/85 hover:text-amber-200 underline cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>بازنشانی به تنظیمات پیش‌فرض</span>
                  </button>
                </div>
              )}
            </div>

            {/* New Realm & Exit */}
            <div className="pt-2 border-t border-white/10 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('سرزمین مرکزی جدیدی ساخته شود؟')) {
                    c?.startFreshRealm();
                    setMenuOpen(false);
                  }
                }}
                className="flex-1 py-1.5 rounded-lg border border-amber-400/30 bg-amber-500/12 hover:bg-amber-500/22 text-amber-200 text-[11px] cursor-pointer transition inline-flex items-center justify-center gap-1.5"
              >
                <Sprout className="w-3.5 h-3.5" />
                <span>سرزمین جدید</span>
              </button>
              {onExit && (
                <button
                  type="button"
                  onClick={() => { setMenuOpen(false); onExit(); }}
                  className="px-3 py-1.5 rounded-lg border border-white/12 bg-white/5 hover:bg-rose-500/20 text-stone-300 hover:text-rose-200 text-[11px] cursor-pointer transition inline-flex items-center gap-1"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>خروج</span>
                </button>
              )}
            </div>

            <div className="text-[9.5px] text-stone-500 leading-relaxed pt-0.5">
              دوربین: کشیدن چپ (حرکت) • راست یا Q/E (چرخش) • کلیک (بازرسی) • F (دنبال) • M (صدا) • Enter (چت شاه)
            </div>
          </div>
        </>
      )}

      {/* ── Fading Cinema Subtitle Ticker ── */}
      {ui?.phase === 'playing' && !ui.hideHud && !ui.chatOpen && ui.subtitle && (
        <div
          key={ui.subtitle.id}
          role="status"
          aria-live="polite"
          onClick={() => c?.setChatOpen(true)}
          className="fixed bottom-16 left-1/2 -translate-x-1/2 z-10 max-w-[90vw] sm:max-w-lg px-4 py-1.5 rounded-full
            text-[11.5px] text-amber-50 text-center truncate cursor-pointer transition-opacity inline-flex items-center gap-1.5
            bg-[#120c06]/78 hover:bg-[#120c06]/92 backdrop-blur-md border border-amber-300/35 shadow-[0_6px_24px_rgba(0,0,0,0.55)]"
          style={{ marginBottom: 'env(safe-area-inset-bottom, 0px)' }}
        >
          <Crown className="w-3.5 h-3.5 text-amber-300 shrink-0" />
          <span className="text-amber-300 font-semibold shrink-0">{ui.subtitle.speaker}:</span>
          <span className="truncate">{ui.subtitle.text}</span>
        </div>
      )}

      {/* ── BOTTOM-LEFT: LIVE CITIZEN / BUILDING INSPECTOR CARD ── */}
      {ui?.phase === 'playing' && !ui.hideHud && !ui.chatOpen && ui.inspected && (
        <div
          role="region"
          aria-label="بازرسی زنده"
          className="fixed bottom-[68px] left-3 right-3 sm:right-auto sm:bottom-3.5 sm:left-3.5 z-20 sm:w-[264px] rounded-2xl p-3 text-amber-50 animate-inspect-in
            bg-[#120c06]/84 backdrop-blur-md border border-amber-300/35 shadow-[0_8px_28px_rgba(0,0,0,0.55)]"
          style={{
            marginBottom: 'env(safe-area-inset-bottom, 0px)',
            marginLeft: 'env(safe-area-inset-left, 0px)',
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              {ui.inspected.kind === 'unit' ? (
                ui.inspected.isKing ? (
                  <Crown className="w-4 h-4 text-amber-300 shrink-0" />
                ) : (
                  <User className="w-4 h-4 text-sky-300 shrink-0" />
                )
              ) : ui.inspected.burning ? (
                <Flame className="w-4 h-4 text-orange-400 shrink-0 animate-pulse" />
              ) : (
                <Castle className="w-4 h-4 text-amber-300 shrink-0" />
              )}
              <span className="font-bold text-[12px] truncate text-amber-100">{ui.inspected.name}</span>
            </div>
            <button
              type="button"
              aria-label="بستن بازرسی"
              onClick={() => c?.clearInspect()}
              className="p-0.5 rounded-md text-stone-400 hover:text-amber-100 hover:bg-white/10 cursor-pointer transition"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <p className={`text-[10.5px] mt-1 leading-relaxed truncate ${
            ui.inspected.kind === 'building' && ui.inspected.burning ? 'text-orange-300 font-semibold' : 'text-stone-300'
          }`}>
            {ui.inspected.kind === 'unit' ? ui.inspected.activity : ui.inspected.status}
          </p>

          {/* HP progress bar */}
          <div className="mt-2">
            <div className="flex items-center justify-between text-[9.5px] text-stone-400 tabular-nums mb-0.5">
              <span>سلامت</span>
              <span>{ui.inspected.hp} / {ui.inspected.maxHp}</span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  ui.inspected.hp / ui.inspected.maxHp > 0.6
                    ? 'bg-emerald-400'
                    : ui.inspected.hp / ui.inspected.maxHp > 0.3
                      ? 'bg-amber-400'
                      : 'bg-rose-400'
                }`}
                style={{ width: `${Math.max(4, Math.min(100, (ui.inspected.hp / ui.inspected.maxHp) * 100))}%` }}
              />
            </div>
          </div>

          {ui.inspected.kind === 'unit' ? (
            <>
              {(ui.inspected.cargo || ui.inspected.workplace) && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
                  {ui.inspected.cargo && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-400/18 border border-amber-300/35 text-amber-200">
                      <Package className="w-3 h-3" />
                      <span>{ui.inspected.cargo}</span>
                    </span>
                  )}
                  {ui.inspected.workplace && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/8 border border-white/12 text-stone-300 truncate max-w-full">
                      <Castle className="w-3 h-3 text-amber-200/80 shrink-0" />
                      <span className="truncate">{ui.inspected.workplace}</span>
                    </span>
                  )}
                </div>
              )}
              <div className="mt-2.5 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => c?.toggleFollowInspected()}
                  className={`flex-1 py-1 px-2 rounded-lg border text-[10.5px] cursor-pointer transition inline-flex items-center justify-center gap-1 ${
                    ui.inspected.following
                      ? 'bg-amber-400/25 border-amber-300/60 text-amber-100 font-bold'
                      : 'bg-white/6 hover:bg-white/14 border-white/12 text-stone-200'
                  }`}
                >
                  <Crosshair className="w-3 h-3" />
                  <span>{ui.inspected.following ? 'در حال دنبال' : 'دنبال کردن (F)'}</span>
                </button>
                {ui.inspected.isKing && (
                  <button
                    type="button"
                    onClick={() => { setMenuOpen(false); c?.setChatOpen(true); }}
                    className="py-1 px-2.5 rounded-lg border border-amber-300/50 bg-amber-500/22 hover:bg-amber-500/32 text-amber-100 text-[10.5px] font-semibold cursor-pointer transition inline-flex items-center gap-1"
                  >
                    <Crown className="w-3 h-3 text-amber-300" />
                    <span>گفتگو</span>
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="mt-2 space-y-1.5 text-[10px]">
              {ui.inspected.workersMax > 0 && (
                <div className="flex items-center justify-between text-stone-300 tabular-nums">
                  <span className="inline-flex items-center gap-1 text-stone-400">
                    <Users className="w-3 h-3 text-sky-300" />
                    <span>کارکنان</span>
                  </span>
                  <span>{ui.inspected.workers} / {ui.inspected.workersMax}</span>
                </div>
              )}
              {ui.inspected.prodPct !== null && (
                <div>
                  <div className="flex items-center justify-between text-[9.5px] text-stone-400 tabular-nums mb-0.5">
                    <span>چرخه تولید</span>
                    <span>{ui.inspected.prodPct}٪</span>
                  </div>
                  <div className="h-1 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-amber-300/90 transition-all duration-300"
                      style={{ width: `${ui.inspected.prodPct}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {ui?.phase === 'playing' && !ui.hideHud && !ui.chatOpen && ui.snap?.life && (
        <details className="fixed bottom-20 right-3.5 z-20 w-[min(290px,calc(100vw-28px))] max-h-[55vh] overflow-y-auto rounded-xl border border-amber-200/30 bg-black/90 p-3 text-xs leading-5 text-amber-50" dir="rtl">
          <summary className="cursor-pointer min-h-11 flex items-center font-bold">اثر فعالیت‌های سایت بر مردم</summary>
          <div>سواد: {ui.snap.life.literacy}٪ · دیابت خیالی: {ui.snap.life.diabetes}٪</div>
          <div>درس: {ui.snap.life.studyTasks} تسک · شیرینی: {ui.snap.life.highSugarDays} روز از ۳۰ روز</div>
          <div>آبِ هدف‌رسیده: {ui.snap.life.waterDays} روز · تولید آب: +{Math.round((lifeEffects(ui.snap.life).waterProduction - 1) * 100)}٪</div>
          <div>خواب کافی: {ui.snap.life.sleepDays} روز · خواب کم: {ui.snap.life.shortSleepDays} روز · اثر بر رضایت</div>
          <div>ورزش: {Math.round(ui.snap.life.workoutMinutes)} دقیقه · قدرت حمله: +{Math.round((lifeEffects(ui.snap.life).armyDamage - 1) * 100)}٪</div>
          <div>غذا: {ui.snap.life.mealDays} روز · تولید خوراک: +{Math.round((lifeEffects(ui.snap.life).foodProduction - 1) * 100)}٪</div>
          <div>تسک انجام‌شده: {ui.snap.life.doneTasks} · ناموفق: {ui.snap.life.failedTasks} · اثر بر رضایت</div>
          <div>پروژهٔ تمام‌شده: {ui.snap.life.clearedProjects} · درآمد مالیاتی: +{Math.round((lifeEffects(ui.snap.life).income - 1) * 100)}٪</div>
          <div className="text-stone-300">آب، خواب، غذا و ورزش در ۷ روز اخیر؛ اعداد تخیلی‌اند و تشخیص پزشکی نیستند. فقط داده‌های ثبت‌شده در همین مرورگر محاسبه می‌شوند.</div>
        </details>
      )}

      {/* ── BOTTOM-RIGHT: SOLE PLAYER ACTION ("گفتگو با پادشاه") + WHISPER STATS ── */}
      {ui?.phase === 'playing' && !ui.hideHud && !ui.chatOpen && (
        <div
          className="fixed bottom-3.5 right-3.5 z-20 flex items-center gap-2"
          style={{
            marginBottom: 'env(safe-area-inset-bottom, 0px)',
            marginRight: 'env(safe-area-inset-right, 0px)',
          }}
        >
          <button
            type="button"
            onClick={() => { setMenuOpen(false); c?.setChatOpen(true); }}
            className="group relative flex items-center gap-2 px-4 py-2.5 rounded-2xl font-bold text-[12.5px] text-amber-50
              backdrop-blur-md border border-amber-300/55 hover:border-amber-200 transition-all duration-200
              hover:scale-[1.03] active:scale-[0.98] cursor-pointer shadow-[0_8px_30px_rgba(0,0,0,0.52)]"
            style={{
              background: 'linear-gradient(135deg, rgba(44, 28, 12, 0.88) 0%, rgba(24, 16, 8, 0.92) 100%)',
            }}
          >
            <Crown className="w-4 h-4 text-amber-300 group-hover:rotate-[-8deg] transition-transform shrink-0" />
            <span>گفتگو با پادشاه</span>
            {ui.pendingVeto ? (
              <span className="flex items-center gap-0.5 text-[9.5px] px-1.5 py-0.5 rounded-full bg-rose-500/85 text-white font-bold animate-pulse">
                وتو
              </span>
            ) : ui.unread > 0 ? (
              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-400 text-[#1b1106] text-[10px] font-extrabold flex items-center justify-center shadow">
                {ui.unread}
              </span>
            ) : null}
          </button>

          {snap && (
            <div className="hidden sm:flex items-center gap-2.5 px-3.5 py-2 rounded-2xl text-[11.5px] font-medium tabular-nums text-amber-50/95 bg-[#120c06]/74 backdrop-blur-md border border-amber-200/22 shadow-[0_6px_22px_rgba(0,0,0,0.48)] pointer-events-none">
              <span title="جمعیت" className="inline-flex items-center gap-1">
                <Users className="w-3.5 h-3.5 text-sky-300" />
                <span>{snap.pop}</span>
              </span>
              <span className="text-white/25">|</span>
              <span title="خزانه طلا" className="inline-flex items-center gap-1">
                <Coins className="w-3.5 h-3.5 text-amber-400" />
                <span>{snap.gold}</span>
              </span>
              <span className="text-white/25">|</span>
              <span
                title="رضایت مردم"
                className={`inline-flex items-center gap-1 ${
                  snap.popularity >= 65 ? 'text-emerald-300' : snap.popularity >= 45 ? 'text-amber-200' : 'text-rose-300'
                }`}
              >
                <Smile className="w-3.5 h-3.5" />
                <span>{snap.popularity}٪</span>
              </span>
            </div>
          )}
        </div>
      )}

      {/* ── Full-Screen Royal Audience Dialogue ── */}
      {ui?.phase === 'playing' && (
        <KingChat
          ui={ui}
          isFs={fs}
          onToggleFs={toggleFs}
          onResume={() => c?.setChatOpen(false)}
          onSend={(txt) => c?.sendChat(txt)}
          onFocusPoint={(x, z) => c?.focusPoint(x, z)}
        />
      )}

      {/* ── Toast Notification ── */}
      {ui?.toast && (
        <div
          className={`fixed top-3.5 left-1/2 -translate-x-1/2 z-40 px-4 py-1.5 rounded-full text-xs font-medium backdrop-blur-md border shadow-lg pointer-events-none ${
            ui.toast.kind === 'ok'
              ? 'bg-emerald-950/85 border-emerald-400/50 text-emerald-100'
              : ui.toast.kind === 'err'
                ? 'bg-rose-950/85 border-rose-400/50 text-rose-100'
                : 'bg-black/75 border-amber-300/35 text-amber-100'
          }`}
        >
          {ui.toast.text}
        </div>
      )}

      {/* ── Portrait-Phone Landscape Prompt ── */}
      {isPortraitPhone && !dismissRotate && ui?.phase === 'playing' && !ui.chatOpen && (
        <div className="fixed inset-0 z-40 flex flex-col items-center justify-center p-6 text-center bg-black/82 backdrop-blur-md">
          <div className="w-16 h-16 rounded-2xl flex items-center justify-center mb-4 bg-amber-500/15 border border-amber-400/40 animate-rotate-phone">
            <Smartphone className="w-8 h-8 text-amber-300" />
          </div>
          <h3 className="text-lg font-bold text-amber-100">برای تماشای بهتر گوشی را افقی کنید</h3>
          <p className="text-xs text-stone-300 mt-1.5 max-w-xs leading-relaxed">
            قلمرو سه‌بعدی در حالت افقی و تمام‌صفحه بسیار باشکوه‌تر و گسترده‌تر دیده می‌شود.
          </p>
          <div className="flex items-center gap-2.5 mt-5">
            <button
              type="button"
              onClick={async () => {
                const on = await enterFullscreenLandscape();
                setFs(on);
                setDismissRotate(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-b from-amber-400 to-amber-600 text-[#1b1106] font-bold text-xs cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>تمام‌صفحه افقی</span>
            </button>
            <button
              type="button"
              onClick={() => setDismissRotate(true)}
              className="px-4 py-2 rounded-xl bg-white/10 border border-white/15 text-stone-200 text-xs cursor-pointer"
            >
              ادامه عمودی
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default CrusaderGame;
