/**
 * Platform pulse — civilization rule of LaLaMoz Crusader:
 *   «هر تصمیمی که کاربر در پلتفرم می‌گیرد، مستقیم یا غیرمستقیم روی مردم قلمرو اثر می‌گذارد.»
 *
 * Same-origin, zero-network bridge: reads the platform state
 * (`localStorage['aop.state.v1']`) that app.js already persists — quests,
 * health days (water/sleep/meals/workouts), streak and XP — and turns it
 * into a single daily morale pulse for the realm. No API calls, no server,
 * a few hundred bytes at most.
 *
 * Semantics inside Sim: `team.penalty > 0` hurts popularity
 * (see popParts.penalty in calcStats), negative penalty lifts it — the
 * same lever the royal festival uses.
 */
const PLATFORM_KEY = 'aop.state.v1';
const PULSE_MARKER = 'lc-platform-pulse.v1';
const CACHE_MS = 10_000;

export interface PlatformPulse {
  /** 0–100 activity score of the platform user's real life today. */
  score: number;
  /** Completed quests ever. */
  done: number;
  /** Consecutive days with any health activity. */
  streak: number;
  /** Whether today already has water/sleep/meal/workout entries. */
  healthToday: boolean;
  literacy: number;
  diabetes: number;
  studyTasks: number;
  highSugarDays: number;
  waterDays: number;
  sleepDays: number;
  shortSleepDays: number;
  workoutMinutes: number;
  mealDays: number;
  doneTasks: number;
  failedTasks: number;
  clearedProjects: number;
}

let cache: { at: number; value: PlatformPulse | null } | null = null;

function dayKey(d: Date): string {
  const t = new Date(d.getTime() - d.getTimezoneOffset() * 6e4);
  return t.toISOString().slice(0, 10);
}

function isDayActive(h: unknown): boolean {
  if (!h || typeof h !== 'object') return false;
  const x = h as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : 0);
  const meals = Array.isArray(x.meals) ? x.meals.length : 0;
  const workouts = Array.isArray(x.workouts) ? x.workouts.length : 0;
  return n(x.water) > 0 || n(x.sleep) > 0 || meals > 0 || workouts > 0;
}

/** Fictional indicators based on recorded activities, never a medical inference. */
export function lifeIndicators(st: any, now = new Date()) {
  const norm = (s: unknown) => String(s || '').replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').toLowerCase();
  const quests = Array.isArray(st?.quests) ? st.quests : [];
  const studyTasks = quests.filter((q: any) => q && (q.status === 'done' || q.done === true || q.completed === true) &&
    /درس|مطالع|یادگیر|آموزش|کتاب|تحصیل|study|reading|learn/.test(norm(q.title)) &&
    !/نخوان|نخون|بدون درس|ترک مطالعه/.test(norm(q.title))).length;
  const doneTasks = quests.filter((q: any) => q && (q.status === 'done' || q.done === true || q.completed === true)).length;
  const failedTasks = quests.filter((q: any) => q?.status === 'failed').length;
  const projects = Array.isArray(st?.dungeons) ? st.dungeons : [];
  const clearedProjects = projects.filter((p: any) => p?.status === 'cleared').length;
  let highSugarDays = 0, waterDays = 0, sleepDays = 0, shortSleepDays = 0, workoutMinutes = 0, mealDays = 0;
  const positive = (x: unknown, fallback: number) => typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : fallback;
  const waterTarget = positive(st?.settings?.waterTarget, 8);
  const sleepTarget = positive(st?.settings?.sleepTarget, 7.5);
  const health = st?.health && typeof st.health === 'object' ? st.health : {};
  for (let i = 0; i < 30; i++) {
    const d = new Date(now); d.setDate(d.getDate() - i);
    const day = health[dayKey(d)];
    if (!day || typeof day !== 'object') continue;
    const meals = Array.isArray(day.meals) ? day.meals : [];
    if (i < 7) {
      if (typeof day.water === 'number' && Number.isFinite(day.water) && day.water > 0 && day.water >= waterTarget) waterDays++;
      if (typeof day.sleep === 'number' && Number.isFinite(day.sleep) && (day.sleepRecorded === true || day.sleep > 0)) {
        if (day.sleep >= sleepTarget) sleepDays++;
        else if (day.sleep < 5) shortSleepDays++;
      }
      const workouts = Array.isArray(day.workouts) ? day.workouts : [];
      workoutMinutes += Math.min(180, workouts.reduce((sum: number, w: any) => sum + (typeof w?.minutes === 'number' && Number.isFinite(w.minutes) && w.minutes > 0 ? w.minutes : 0), 0));
      if (meals.length) mealDays++;
    }
    const sweets = meals.filter((m: any) => {
      const name = norm(m?.name);
      return !/بدون قند|بی قند|بدون شکر|sugar.free/.test(name) &&
        /قند|شکر|شیرینی|آبنبات|نوشابه|کیک|شکلات|candy|sugar|soda/.test(name);
    }).length;
    if (sweets >= 3) highSugarDays++;
  }
  return { studyTasks, highSugarDays, literacy: Math.min(100, 20 + studyTasks * 4),
    diabetes: Math.min(60, highSugarDays * 4), waterDays, sleepDays, shortSleepDays, workoutMinutes,
    mealDays, doneTasks, failedTasks, clearedProjects };
}

/** Bounded game modifiers, computed from the current snapshot rather than accumulated. */
export function lifeEffects(p: PlatformPulse) {
  return {
    morale: (p.literacy - 20) / 10 - p.diabetes / 5 + Math.min(5, p.doneTasks * 0.25)
      - Math.min(4, p.failedTasks * 0.5) + p.sleepDays * 0.5 - p.shortSleepDays * 0.5,
    production: 1 + (p.literacy - 20) / 400 - p.diabetes / 300,
    waterProduction: 1 + p.waterDays * 0.02,
    foodProduction: 1 + p.mealDays * 0.01,
    armyDamage: 1 + Math.min(0.15, p.workoutMinutes / 2000),
    income: 1 + Math.min(0.15, p.clearedProjects * 0.03),
  };
}

/** Read + score the platform state. Cached for 10s (snapshots rebuild often). */
export function readPlatformScore(): PlatformPulse | null {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS) return cache.value;
  let value: PlatformPulse | null = null;
  try {
    const raw = localStorage.getItem(PLATFORM_KEY);
    if (raw) {
      const st = JSON.parse(raw);
      const quests: unknown[] = Array.isArray(st?.quests) ? st.quests : [];
      const done = quests.filter(
        (q) => !!q && typeof q === 'object' &&
          ((q as Record<string, unknown>).done === true ||
            (q as Record<string, unknown>).completed === true ||
            (q as Record<string, unknown>).status === 'done')
      ).length;
      const health: Record<string, unknown> =
        st?.health && typeof st.health === 'object' ? st.health : {};
      const today = dayKey(new Date());
      const healthToday = isDayActive(health[today]);
      let streak = 0;
      for (let i = 0; i < 60; i++) {
        const key = dayKey(new Date(Date.now() - i * 864e5));
        if (isDayActive(health[key])) streak++;
        else if (i > 0) break;
      }
      const xp = typeof st?.economy?.xp === 'number' ? st.economy.xp : 0;
      const score = Math.max(0, Math.min(100,
        Math.min(40, done * 4) +
        (healthToday ? 30 : 0) +
        Math.min(20, streak * 4) +
        Math.min(10, Math.floor(xp / 400))));
      value = { score, done, streak, healthToday, ...lifeIndicators(st) };
    }
  } catch { /* corrupt or unavailable state → no pulse */ }
  cache = { at: now, value };
  return value;
}

/**
 * Apply the once-per-calendar-day pulse to the player's realm.
 * Returns true when a pulse was applied this call.
 */
export function applyPlatformPulse(sim: {
  teams?: Array<{ alive: boolean; penalty: number; penaltyT: number }>;
  say?: (msg: string, kind: 'info' | 'warn' | 'good' | 'bad', team?: number) => void;
}): string | null {
  try {
    const p = readPlatformScore();
    if (!p) return null;
    const today = dayKey(new Date());
    let mark: { day?: string } | null = null;
    try { mark = JSON.parse(localStorage.getItem(PULSE_MARKER) || 'null'); } catch { mark = null; }
    if (mark && mark.day === today) return null;
    const t = sim?.teams?.[0];
    if (!t || !t.alive) return null;

    // Recorded activity can lift morale; missing data is not evidence of neglect.
    const lift = p.score >= 55 ? -(4 + Math.round(p.score / 20))
      : 0;
    t.penalty = Math.max(-16, Math.min(40, t.penalty + lift));
    t.penaltyT = Math.max(t.penaltyT, 90);

    const msg = lift < 0
      ? `پالس پلتفرم: ${p.done} ماموریت تمام‌شده و ${p.streak} روز پیوستهٔ سلامت — شهروندان از فعالیت‌های ثبت‌شده انرژی گرفتند.`
      : `پالس پلتفرم: فعالیت ثبت‌شده در سطح ${p.score} از ۱۰۰ است.`;
    sim.say?.(msg, lift < 0 ? 'good' : 'info', 0);

    try { localStorage.setItem(PULSE_MARKER, JSON.stringify({ day: today, score: p.score })); } catch { /* ignore */ }
    return msg;
  } catch { return null; }
}
