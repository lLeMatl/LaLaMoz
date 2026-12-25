// True fullscreen (hiding browser chrome / address bar) + landscape orientation lock + PWA install prompt.

interface WebkitDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}
interface WebkitElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const doc = () => document as WebkitDocument;
const root = () => document.documentElement as WebkitElement;

export function fullscreenAvailable(): boolean {
  const el = root();
  return !!(el.requestFullscreen || el.webkitRequestFullscreen);
}

export function isFullscreen(): boolean {
  const d = doc();
  return !!(d.fullscreenElement || d.webkitFullscreenElement);
}

export function isStandalonePwa(): boolean {
  return (
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function isMobilePortrait(): boolean {
  const w = window.innerWidth;
  const h = window.innerHeight;
  return h > w * 1.05 && w < 900;
}

export async function lockLandscape(): Promise<boolean> {
  try {
    const orient = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    if (orient && typeof orient.lock === 'function') {
      await orient.lock('landscape');
      return true;
    }
  } catch {
    /* many desktop browsers & iOS ignore lock outside fullscreen or installed PWA */
  }
  return false;
}

/**
 * Request true browser fullscreen with navigationUI hidden AND lock screen to landscape.
 * Must be triggered from a real user gesture (click/tap).
 */
export async function enterFullscreenLandscape(): Promise<boolean> {
  try {
    if (!isFullscreen()) {
      const el = root();
      if (el.requestFullscreen) {
        await el.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
      } else if (el.webkitRequestFullscreen) {
        await el.webkitRequestFullscreen();
      }
    }
  } catch {
    /* refused by browser policy or iframe without allow="fullscreen" */
  }
  await lockLandscape();
  return isFullscreen();
}

export async function exitFullscreen(): Promise<void> {
  try {
    if (isFullscreen()) {
      const d = doc();
      if (d.exitFullscreen) await d.exitFullscreen();
      else if (d.webkitExitFullscreen) await d.webkitExitFullscreen();
    }
    const orient = screen.orientation as ScreenOrientation & { unlock?: () => void };
    orient?.unlock?.();
  } catch {
    /* ignore */
  }
}

export async function toggleFullscreenLandscape(): Promise<boolean> {
  if (isFullscreen()) {
    await exitFullscreen();
    return false;
  }
  return enterFullscreenLandscape();
}

export function onFullscreenChange(fn: (on: boolean) => void): () => void {
  const h = () => {
    const on = isFullscreen();
    if (on) void lockLandscape();
    fn(on);
  };
  document.addEventListener('fullscreenchange', h);
  document.addEventListener('webkitfullscreenchange', h);
  return () => {
    document.removeEventListener('fullscreenchange', h);
    document.removeEventListener('webkitfullscreenchange', h);
  };
}

export function onOrientationChange(fn: (portrait: boolean) => void): () => void {
  const h = () => fn(isMobilePortrait());
  window.addEventListener('resize', h);
  window.addEventListener('orientationchange', h);
  return () => {
    window.removeEventListener('resize', h);
    window.removeEventListener('orientationchange', h);
  };
}

// ───────────── PWA install prompt capture (Android Chrome / Desktop Chrome) ─────────────
let deferredInstall: BeforeInstallPromptEvent | null = null;
const installListeners = new Set<(avail: boolean) => void>();
let installBound = false;

export function initInstallPrompt(): void {
  if (installBound) return;
  installBound = true;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstall = e as BeforeInstallPromptEvent;
    installListeners.forEach((fn) => fn(true));
  });
  window.addEventListener('appinstalled', () => {
    deferredInstall = null;
    installListeners.forEach((fn) => fn(false));
  });
}

export function canInstallPwa(): boolean {
  return !!deferredInstall && !isStandalonePwa();
}

export function onInstallAvail(fn: (avail: boolean) => void): () => void {
  initInstallPrompt();
  installListeners.add(fn);
  fn(canInstallPwa());
  return () => {
    installListeners.delete(fn);
  };
}

export async function triggerInstallPwa(): Promise<boolean> {
  if (!deferredInstall) return false;
  try {
    await deferredInstall.prompt();
    const res = await deferredInstall.userChoice;
    if (res.outcome === 'accepted') {
      deferredInstall = null;
      installListeners.forEach((fn) => fn(false));
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}
