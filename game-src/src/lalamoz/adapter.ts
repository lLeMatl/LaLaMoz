// Adapter: the only place where the LaLaMoz shell knows about the game. The game is loaded lazily as an independent module.
export interface LalamozGame { id: string; title: string; subtitle: string; badge: string; load: () => Promise<{ default: React.ComponentType<{ onExit?: () => void }> }> }
export const GAMES: LalamozGame[] = [
  {
    id: 'crusader', title: 'LaLaMoz Crusader', subtitle: 'استراتژی سه‌بعدی قلعه‌سازی و محاصره در صحرا', badge: '۳بعدی · آفلاین',
    load: () => import('../game/ui/CrusaderGame'),
  },
];
