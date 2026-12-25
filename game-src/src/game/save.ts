import { SAVE_VERSION } from './data';
import { Sim } from './sim';
import { DEFAULT_COARENA_MODEL, DEFAULT_COARENA_URL } from './brain';
import type { BrainSerialized } from './brain';

// IndexedDB save slots + LocalStorage settings. Every payload carries version + checksum.
const DB = 'lalamoz-crusader', STORE = 'saves', BRAIN_KEY = 'lc-king-brain-v5';

export type TodMode = 'auto' | 'day' | 'golden' | 'night';
export interface SlotInfo { id: string; name: string; savedAt: number; played: number; pop: number; seed: number; size: number }
export interface Settings {
  quality: 'low' | 'medium' | 'high';
  volume: number;
  music: boolean;
  autosave: boolean;
  edgeScroll: boolean;
  todMode: TodMode;
  showTips: boolean;
  showFloats: boolean;
  showBubbles: boolean;
  autoOrbit: boolean;
  aiEnabled: boolean;
  aiModel: string;
  aiKey: string;
  aiEndpoint: string;
}
export const DEFAULT_SETTINGS: Settings = {
  quality: typeof navigator !== 'undefined' && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? 'medium' : 'high',
  volume: 0.45,
  music: true,
  autosave: true,
  edgeScroll: false,
  todMode: 'auto',
  showTips: false,
  showFloats: true,
  showBubbles: true,
  autoOrbit: typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : true,
  aiEnabled: true,
  aiModel: DEFAULT_COARENA_MODEL,
  aiKey: '',
  aiEndpoint: DEFAULT_COARENA_URL,
};

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (cachedDbPromise) return cachedDbPromise;
  cachedDbPromise = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE);
    };
    r.onsuccess = () => {
      const db = r.result;
      db.onversionchange = () => { db.close(); cachedDbPromise = null; };
      db.onclose = () => { cachedDbPromise = null; };
      res(db);
    };
    r.onerror = () => { cachedDbPromise = null; rej(r.error); };
    r.onblocked = () => { cachedDbPromise = null; rej(new Error('دسترسی به حافظه مرورگر مسدود است')); };
  });
  return cachedDbPromise;
}
async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode), q = f(t.objectStore(STORE));
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
    t.onabort = () => rej(t.error || new Error('تراکنش ذخیره لغو شد'));
  });
}
function checksum(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 7) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16) + ':' + s.length;
}

/** Upgrade older save versions (v1/v2/v3 -> v4) safely. */
export function migrate(o: any): any {
  if (!o || typeof o !== 'object') throw new Error('فایل ذخیره نامعتبر است');
  if (o.v > SAVE_VERSION) throw new Error('این ذخیره مربوط به نسخه جدیدتر بازی است');
  if (o.v < 2) {
    for (const t of o.teams) { t.penalty = t.penalty ?? 0; t.penaltyT = t.penaltyT ?? 0; }
    o.v = 2;
  }
  if (o.v < 3) {
    for (const b of o.buildings) { b.queue = b.queue ?? []; b.shut = b.shut ?? false; b.burn = b.burn ?? 0; b.ladderUntil = b.ladderUntil ?? 0; }
    for (const u of o.units) { u.ladderCd = u.ladderCd ?? 0; u.armorBonus = u.armorBonus ?? 0; u.kills = u.kills ?? 0; }
    o.v = 3;
  }
  if (o.v < 4) {
    for (const t of o.teams) {
      t.res.hops = t.res.hops ?? 0;
      t.res.ale = t.res.ale ?? 0;
    }
    for (const u of o.units) {
      u.stance = u.stance ?? 'aggressive';
      u.atkT = 0;
    }
    for (const b of o.buildings) {
      b.pitchFire = b.pitchFire ?? 0;
    }
    o.v = 4;
  }
  return o;
}

export function pack(sim: Sim): string {
  const data = JSON.stringify(sim.toJSON());
  return JSON.stringify({ app: 'lalamoz-crusader', v: SAVE_VERSION, sum: checksum(data), data });
}

export function unpack(text: string): Sim {
  if (typeof text !== 'string' || text.length === 0) throw new Error('فایل ذخیره خالی است');
  if (text.length > 12 * 1024 * 1024) throw new Error('حجم فایل ذخیره بیش از حد مجاز است');
  let env: any;
  try { env = JSON.parse(text); } catch { throw new Error('فایل ذخیره خراب است'); }
  if (!env || typeof env !== 'object' || env.app !== 'lalamoz-crusader' || typeof env.data !== 'string') {
    throw new Error('فرمت ذخیره ناشناخته است');
  }
  if (checksum(env.data) !== env.sum) throw new Error('جمع کنترلی ذخیره نادرست است (فایل آسیب دیده)');
  let parsed: any;
  try { parsed = JSON.parse(env.data); } catch { throw new Error('داده‌های ذخیره آسیب دیده‌اند'); }
  return Sim.fromJSON(migrate(parsed));
}

export async function saveSlot(id: string, sim: Sim, name?: string) {
  const text = pack(sim);
  const info: SlotInfo = {
    id,
    name: name || (id === 'auto' ? 'ذخیره خودکار' : `اسلات ${id}`),
    savedAt: Date.now(),
    played: sim.playedSeconds,
    pop: sim.st[0]?.peasants ?? 0,
    seed: sim.map.seed,
    size: sim.N,
  };
  // Single atomic IndexedDB readwrite transaction (all-or-nothing durability)
  const db = await open();
  await new Promise<void>((res, rej) => {
    const t = db.transaction(STORE, 'readwrite');
    const st = t.objectStore(STORE);
    st.put({ info, text }, id);
    st.delete(id + '.tmp');
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error('ذخیره‌سازی لغو شد'));
  });
}

export async function loadSlot(id: string): Promise<Sim> {
  const r = await tx<any>('readonly', (s) => s.get(id));
  if (!r) throw new Error('اسلات خالی است');
  try { return unpack(r.text); } catch (e) {
    const t = await tx<any>('readonly', (s) => s.get(id + '.tmp'));
    if (t) return unpack(t.text);
    throw e;
  }
}

export async function listSlots(): Promise<SlotInfo[]> {
  const out: SlotInfo[] = [];
  for (const id of ['auto', '1', '2', '3', '4']) {
    try { const r = await tx<any>('readonly', (s) => s.get(id)); if (r) out.push(r.info); } catch { /* ignore */ }
  }
  return out;
}

export async function deleteSlot(id: string) { await tx('readwrite', (s) => s.delete(id)); }

export function downloadSave(sim: Sim) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([pack(sim)], { type: 'application/json' }));
  a.download = `lalamoz-crusader-${sim.map.seed}-${Math.round(sim.time)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem('lc-settings-v5') || '{}');
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_SETTINGS };
    const quality = raw.quality === 'low' || raw.quality === 'medium' || raw.quality === 'high'
      ? raw.quality
      : DEFAULT_SETTINGS.quality;
    const todMode: TodMode = raw.todMode === 'auto' || raw.todMode === 'day' || raw.todMode === 'golden' || raw.todMode === 'night'
      ? raw.todMode
      : DEFAULT_SETTINGS.todMode;
    const volume = typeof raw.volume === 'number' && Number.isFinite(raw.volume)
      ? Math.max(0, Math.min(1, raw.volume))
      : DEFAULT_SETTINGS.volume;
    const nonEmpty = (v: unknown, fb: string) => (typeof v === 'string' && v.trim().length > 0 ? v.trim() : fb);
    const bool = (v: unknown, fb: boolean) => (typeof v === 'boolean' ? v : fb);
    return {
      quality,
      volume,
      music: bool(raw.music, DEFAULT_SETTINGS.music),
      autosave: bool(raw.autosave, DEFAULT_SETTINGS.autosave),
      edgeScroll: bool(raw.edgeScroll, DEFAULT_SETTINGS.edgeScroll),
      todMode,
      showTips: bool(raw.showTips, DEFAULT_SETTINGS.showTips),
      showFloats: bool(raw.showFloats, DEFAULT_SETTINGS.showFloats),
      showBubbles: bool(raw.showBubbles, DEFAULT_SETTINGS.showBubbles),
      autoOrbit: bool(raw.autoOrbit, DEFAULT_SETTINGS.autoOrbit),
      aiEnabled: bool(raw.aiEnabled, DEFAULT_SETTINGS.aiEnabled),
      aiModel: nonEmpty(raw.aiModel, DEFAULT_SETTINGS.aiModel),
      aiKey: nonEmpty(raw.aiKey, DEFAULT_SETTINGS.aiKey),
      aiEndpoint: nonEmpty(raw.aiEndpoint, DEFAULT_SETTINGS.aiEndpoint),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}
export function storeSettings(s: Settings) {
  try { localStorage.setItem('lc-settings-v5', JSON.stringify(s)); } catch { /* ignore */ }
}

export function loadBrainState(seed: number): BrainSerialized | null {
  try {
    const raw = JSON.parse(localStorage.getItem(BRAIN_KEY) || 'null');
    if (raw && raw.seed === seed && raw.data) return raw.data as BrainSerialized;
  } catch { /* ignore */ }
  return null;
}
export function saveBrainState(seed: number, data: BrainSerialized) {
  try { localStorage.setItem(BRAIN_KEY, JSON.stringify({ seed, data })); } catch { /* ignore */ }
}
export function clearBrainState() {
  try { localStorage.removeItem(BRAIN_KEY); } catch { /* ignore */ }
}
