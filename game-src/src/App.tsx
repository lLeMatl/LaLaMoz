import React, { Suspense, useEffect, useState } from 'react';
import { Crown, Download, Maximize2, Package, RotateCcw } from 'lucide-react';
import { GAMES } from './lalamoz/adapter';
import { canInstallPwa, enterFullscreenLandscape, onInstallAvail, triggerInstallPwa } from './game/fullscreen';

interface BoundaryState { hasError: boolean }
class GameErrorBoundary extends React.Component<{ children: React.ReactNode; onReset?: () => void }, BoundaryState> {
  state: BoundaryState = { hasError: false };
  static getDerivedStateFromError(): BoundaryState { return { hasError: true }; }
  componentDidCatch() { /* handled gracefully via fallback UI */ }
  render() {
    if (this.state.hasError) {
      return (
        <div
          dir="rtl"
          role="alert"
          aria-live="assertive"
          className="game-shell min-h-[100dvh] flex flex-col items-center justify-center p-6 text-center bg-[#120d08] text-amber-50"
        >
          <div className="max-w-sm rounded-3xl border border-amber-500/40 bg-[#1e140b]/95 p-6 shadow-2xl space-y-3">
            <Crown className="w-8 h-8 text-amber-300 mx-auto" />
            <h2 className="text-base font-extrabold text-amber-100">خطای غیرمنتظره در نمایش بازی</h2>
            <p className="text-xs leading-6 text-stone-300">
              وضعیت قلمرو در حافظه محلی حفظ شده است. می‌توانید صفحه را بازآوری کرده یا به صفحه آغازین برگردید.
            </p>
            <div className="pt-2 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 px-4 py-2 text-xs font-bold text-[#1b1106] cursor-pointer transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>بازآوری صفحه</span>
              </button>
              {this.props.onReset && (
                <button
                  type="button"
                  onClick={() => { this.setState({ hasError: false }); this.props.onReset?.(); }}
                  className="rounded-xl border border-white/15 bg-white/8 hover:bg-white/15 px-3.5 py-2 text-xs text-stone-200 cursor-pointer transition"
                >
                  صفحه اصلی
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const CRUSADER_META = GAMES[0];
const CrusaderLazy = React.lazy(CRUSADER_META.load);
const isCrusaderRoute = () => window.location.hash.replace(/^#\/?/, '') === 'crusader';
const openCrusader = () => { window.location.hash = 'crusader'; };

const FEATURES = [
  { icon: Crown, label: 'چت دیپلماتیک + حق وتو' },
  { icon: Package, label: '۱.۲ مگابایت (-۹۳٪ فشرده)' },
  { icon: Maximize2, label: 'تمام‌صفحه افقی واقعی' },
] as const;

// حالت embed: پخش زنده داخل QUICK ACCESS لالاموز (iframe هم‌مبدأ) — بدون صفحهٔ آغازین.
// در حالت srcdoc، location.search در دسترس نیست؛ پرچم از <meta name="aop-embed">
// که مادر هنگام واکشی سند تزریق می‌کند خوانده می‌شود (همان origin، بدون CSP-شکن).
const isEmbedRoute = () => {
  if (typeof window === 'undefined') return false;
  if (new URLSearchParams(window.location.search).get('embed') === '1') return true;
  try {
    return !!document.querySelector('meta[name="aop-embed"][content="1"]');
  } catch { return false; }
};

export function App() {
  const [inGame, setInGame] = useState(() => isEmbedRoute() || isCrusaderRoute());
  const [canInstall, setCanInstall] = useState(canInstallPwa);

  useEffect(() => {
    const h = () => setInGame(isCrusaderRoute());
    window.addEventListener('hashchange', h);
    const unsubInstall = onInstallAvail(setCanInstall);
    return () => {
      window.removeEventListener('hashchange', h);
      unsubInstall();
    };
  }, []);

  if (inGame) {
    const exitToLobby = () => {
      window.location.hash = '';
      setInGame(false);
    };
    return (
      <GameErrorBoundary onReset={exitToLobby}>
        <Suspense
          fallback={
            <div dir="rtl" className="game-shell flex items-center justify-center bg-[#120d08] text-amber-200 text-sm">
              در حال بارگذاری لالاموز کروسیدر...
            </div>
          }
        >
          <CrusaderLazy onExit={exitToLobby} />
        </Suspense>
      </GameErrorBoundary>
    );
  }

  const launchFullscreen = () => {
    void enterFullscreenLandscape();
    openCrusader();
    setInGame(true);
  };

  return (
    <div
      dir="rtl"
      className="min-h-[100dvh] bg-[radial-gradient(ellipse_at_top,#342312_0%,#140e09_58%,#0b0805_100%)] text-amber-50 flex flex-col items-center justify-center p-4 sm:p-6 safe-all"
    >
      <div className="w-full max-w-4xl space-y-6">
        <header className="flex items-center justify-between border-b border-amber-700/30 pb-3.5">
          <div className="flex items-center gap-2.5">
            <img src="icon.svg" alt="LaLaMoz" className="w-9 h-9 rounded-xl border border-amber-500/45 shadow" />
            <div>
              <div className="text-xl sm:text-2xl font-extrabold tracking-tight text-amber-200 leading-none">
                لالاموز <span className="text-amber-500 font-light text-base">LaLaMoz</span>
              </div>
              <div className="text-[11px] text-amber-200/60 mt-0.5">پلتفرم بازی‌های سه‌بعدی</div>
            </div>
          </div>
          {canInstall && !isEmbedRoute() && (
            <button
              onClick={() => void triggerInstallPwa()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-900/70 hover:bg-amber-800 border border-amber-500/50 text-xs font-bold text-amber-100 cursor-pointer transition"
            >
              <Download className="w-3.5 h-3.5 text-amber-300" />
              <span>نصب اپ تمام‌صفحه</span>
            </button>
          )}
        </header>

        <section className="rounded-3xl border border-amber-500/45 bg-gradient-to-br from-[#2d1e10]/95 via-[#1c130b]/95 to-[#120c07]/95 p-5 sm:p-7 shadow-[0_24px_60px_rgba(0,0,0,0.65)] relative overflow-hidden space-y-6">
          <div className="relative flex flex-col md:flex-row gap-5 sm:gap-7 items-center justify-between">
            <div className="space-y-3.5 text-center md:text-right flex-1">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 text-xs font-medium">
                <Crown className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span>دنیای زنده سه‌بعدی • پادشاه هوش مصنوعی</span>
              </span>
              <h1 className="text-2xl sm:text-4xl font-extrabold text-amber-100 tracking-tight">
                {CRUSADER_META.title}
              </h1>
              <p className="text-xs sm:text-sm text-amber-100/80 max-w-xl leading-relaxed">
                تنها یک پادشاهی زنده و خودمختار در قلب بیابان — شهروندان خودشان قلعه، مزارع، بازار،
                کلیسا و حصارهای سنگی را می‌سازند و زندگی می‌کنند. تنها راه تعامل شما، <b>گفتگو با سلطان فرهاد شاه</b> است:
                قدرت شما و پادشاه برابر است اما در حوزه‌های متفاوت؛ او می‌تواند فرمانتان را <b>وتو</b> کند و باید با <b>منطق و استدلال</b> قانعش کنید!
              </p>
              <div className="pt-1.5 flex flex-wrap justify-center md:justify-start gap-2.5">
                <button
                  onClick={launchFullscreen}
                  className="inline-flex items-center gap-2 px-7 py-3 rounded-xl crusader-btn-gold text-sm sm:text-base shadow-xl transition cursor-pointer"
                >
                  <Crown className="w-4 h-4 shrink-0" />
                  <span>ورود به قلمرو زنده (تمام‌صفحه)</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 shrink-0 w-44 sm:w-52">
              {['keep', 'mill', 'mercenary_post', 'cathedral'].map((m) => (
                <div
                  key={m}
                  className="aspect-square rounded-2xl bg-black/45 border border-amber-500/35 p-2 flex items-center justify-center shadow-inner"
                >
                  <img
                    src={`crusader/sprites/icons/${m}.webp`}
                    alt={m}
                    className="w-full h-full object-contain drop-shadow-[0_6px_12px_rgba(0,0,0,0.85)]"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 pt-4 border-t border-amber-700/25">
            {FEATURES.map(({ icon: Icon, label }) => (
              <div
                key={label}
                className="flex items-center justify-center gap-2 min-h-[42px] px-3 py-2 rounded-xl bg-black/35 border border-amber-700/35 text-[11px] sm:text-xs font-medium text-amber-100/90 text-center"
              >
                <Icon className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="leading-snug">{label}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
export default App;
