import { BUILDINGS, RATIONS, RES_INFO, TAX_LEVELS, UNITS } from './data';
import type { Res } from './data';
import type { ExecutedAction, KingdomAction, KingdomFocus, KingdomSnapshot } from './ai';

// پروکسی هم‌مبدأ لالاموز: کلید بالادست فقط سمت سرور (AI_UPSTREAM_KEYS در سکرت‌ها)
// و پاسخ‌های تکراری از کش سرور سرو می‌شوند؛ فرانت هیچ کلیدی حمل نمی‌کند.
export const DEFAULT_COARENA_URL = '/api/v1/ai/chat/completions';
export const DEFAULT_COARENA_MODEL = 'uncensored-strong';
export const FALLBACK_MODELS = ['gpt-6-luna', 'gemini-3-8-flash', 'deepseek-v4-1-flash-1017'];

export type Verdict = 'APPROVED' | 'VETOED' | 'COMPROMISE' | 'DISCUSS' | 'PROACTIVE';
export type PowerDomain = 'player' | 'king' | 'shared';
export type KingMood = 'خوشحال' | 'متفکر' | 'محتاط' | 'مقتدر' | 'نگران' | 'مشتاق' | 'خشنود';
export type ApiMode = 'idle' | 'thinking' | 'live' | 'fallback';

export interface BrainConfig {
  endpoint: string;
  apiKey: string;
  model: string;
  aiEnabled: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'player' | 'king' | 'system';
  text: string;
  time: number; // sim.time
  verdict?: Verdict;
  domain?: PowerDomain;
  reasoning?: string;
  actions?: ExecutedAction[];
  vetoOverturned?: boolean;
  vetoAccepted?: boolean;
  respectDelta?: number;
  modelUsed?: string;
  viaFallback?: boolean;
}

export interface PendingVeto {
  topic: string;
  proposalText: string;
  requestedAction: KingdomAction | null;
  reason: string;
  askedAt: number;
  attempts: number;
}

export interface CitizenLine {
  role: 'king' | 'worker' | 'soldier' | 'merchant';
  speaker: string;
  text: string;
}

export interface BrainPulseResult {
  kingLine?: string;
  citizens: CitizenLine[];
  actions: KingdomAction[];
  proactiveMessage?: string;
  mood?: KingMood;
  modelUsed: string;
  viaFallback: boolean;
}

export interface BrainReplyResult {
  reply: string;
  verdict: Verdict;
  domain: PowerDomain;
  mood: KingMood;
  respectDelta: number;
  reasoning?: string;
  vetoOverturned?: boolean;
  vetoAccepted?: boolean;
  kingBubble?: string;
  actions: KingdomAction[];
  citizens: CitizenLine[];
  newPendingVeto?: PendingVeto | null; // null clears pending veto, undefined leaves unchanged
  modelUsed: string;
  viaFallback: boolean;
}

export type PromptIconKey =
  | 'brain'
  | 'party'
  | 'chart'
  | 'handshake'
  | 'swords'
  | 'scale'
  | 'castle'
  | 'wheat'
  | 'trumpet'
  | 'scroll';

export interface SuggestedPrompt {
  icon: PromptIconKey;
  label: string;
  text: string;
  tag: 'player' | 'king' | 'logic';
}

export interface BrainSerialized {
  messages: ChatMessage[];
  respect: number;
  mood: KingMood;
  pendingVeto: PendingVeto | null;
  approvedCount: number;
  vetoedCount: number;
  overturnedCount: number;
  unread: number;
  tokenStats?: BrainTokenStats;
}

const VALID_BUILDINGS = Object.keys(BUILDINGS).filter((k) => k !== 'keep');
const VALID_UNITS = Object.keys(UNITS).filter((k) => k !== 'peasant' && k !== 'king');
const VALID_RES = Object.keys(RES_INFO) as Res[];
const VALID_FOCUS: KingdomFocus[] = ['balanced', 'economy', 'military', 'defense', 'civic'];

const CITIZEN_NAMES = {
  worker: ['بهرام (معمار)', 'سارا (باغبان)', 'رستم (هیزم‌شکن)', 'مریم (نانوا)', 'فرهاد (سنگ‌تراش)', 'نگار (کشاورز)', 'پویا (آهنگر)', 'شیرین (سقا)'],
  soldier: ['کاوه (کماندار)', 'آرش (نگهبان)', 'سهراب (نیزه‌دار)', 'بابک (سوارکار)', 'سامان (دیده‌بان)', 'تورج (شمشیرزن)'],
  merchant: ['داریوش (بازرگان)', 'لیلا (عطار)', 'جمشید (کاروان‌دار)', 'پریسا (خیاط)'],
};
const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];

/**
 * Script-aware token estimate: Latin/ASCII ≈ 4.1 chars/token, Persian/CJK ≈ 1.55 chars/token.
 * (Persian uses ~1 token per 1–2 chars in GPT-class BPE; English ~1 per 4.)
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let ascii = 0, wide = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) < 128) ascii++;
    else wide++;
  }
  return Math.max(1, Math.ceil(ascii / 4.1 + wide / 1.55));
}

/** FNV-1a کوتاه — برای برچسبِ کشِ سرور (نه امنیت، فقط تشخیص تغییر). */
function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/** توکن CSRF (Django کوکی non-httponly می‌گذارد) — پروکسی روی نشست واردشده اجباری است. */
function csrfToken(): string {
  if (typeof document === 'undefined') return '';
  const m = /(?:^|;\s*)csrftoken=([^;]+)/.exec(document.cookie);
  return m ? decodeURIComponent(m[1]) : '';
}

let csrfCached = '';
/** توکن CSRF: از کوکی، وگرنه یک‌بار از endpoint رسمی می‌گیریم.
 *  بدون آن، POST به پروکسی هم‌مبدأ 403 «csrf_failed» می‌دهد و گفتگوی زنده
 *  بی‌دلیل به حالت آفلاین می‌افتد. */
async function ensureCsrfToken(): Promise<string> {
  let t = csrfToken();
  if (t) { csrfCached = t; return t; }
  if (csrfCached) return csrfCached;
  try {
    const res = await fetch('/api/v1/auth/csrf/', { credentials: 'same-origin' });
    const data = await res.json();
    csrfCached = (data && typeof data.csrf === 'string' && data.csrf) || '';
  } catch { /* آفلاین → بعداً دوباره */ }
  return csrfCached || csrfToken();
}

/**
 * Material-change fingerprint of the kingdom. Two ticks whose state differs only
 * cosmetically hash identically, so the King Brain never burns API tokens to
 * re-describe the same world. Buckets are deliberately coarse.
 */
export function snapshotFingerprint(s: KingdomSnapshot): string {
  return [
    Math.round(s.gold / 25),
    Math.round(s.food / 15),
    Math.floor(s.pop / 4),
    s.army >> 1,
    s.buildingsTotal,
    s.wallsBuilt >> 1,
    s.taxLevel,
    s.rationLevel,
    s.popularity >> 3,
    Math.floor((s.platformPulse ?? 50) / 7),
    s.territory,
  ].join('|');
}

export function formatSnapshotForPrompt(s: KingdomSnapshot): string {
  const notable = [
    ['woodcutter', 'wcut'], ['quarry', 'quarry'], ['ironmine', 'iron'], ['farm', 'farm'],
    ['orchard', 'orch'], ['mill', 'mill'], ['bakery', 'bake'], ['market', 'market'],
    ['hovel', 'hovel'], ['well', 'well'], ['barracks', 'barr'], ['stables', 'stable'],
    ['mercenary', 'merc'], ['inn', 'inn'], ['chapel', 'chapel'], ['church', 'church'],
    ['cathedral', 'cath'], ['garden', 'garden'], ['statue', 'statue'], ['pharmacy', 'pharm'],
  ]
    .filter(([k]) => (s.buildingCounts[k] || 0) > 0)
    .slice(0, 12)
    .map(([k, n]) => `${n}:${s.buildingCounts[k]}`)
    .join(',');

  // Compact wire format (legend lives in the system prompt): ~60% fewer tokens than prose.
  return [
    `ERA:${s.eraName}|T:${s.timeMin}m|${s.dayPhase}|FOCUS:${s.focus}`,
    `G:${s.gold} W:${s.wood} S:${s.stone} Fe:${s.iron} We:${s.weapons} Ar:${s.armor}`,
    `FOOD:${s.food} ALE:${s.ale} POP:${s.pop}/${s.cap} IDLE:${s.idlePeasants}`,
    `ARMY:${s.army}(${s.armyBreakdown}) POPR:${s.popularity} TAX:L${s.taxLevel} RATION:L${s.rationLevel}`,
    s.platformPulse != null ? `PLT:${s.platformPulse}` : '',
    s.life ? `LIFE: literacy ${s.life.literacy}%, simulated diabetes ${s.life.diabetes}%, water days ${s.life.waterDays}, sleep days ${s.life.sleepDays}, short sleep days ${s.life.shortSleepDays}, exercise minutes ${s.life.workoutMinutes}, meal days ${s.life.mealDays}, completed tasks ${s.life.doneTasks}, failed tasks ${s.life.failedTasks}, cleared projects ${s.life.clearedProjects}` : '',
    `B:${s.buildingsTotal}+${s.wallsBuilt}w TERR:${s.territory} Q:${s.queuedCount}`,
    notable ? `BLD:${notable}` : '',
    s.recentEvents.length ? `EV:${s.recentEvents.slice(-2).join('|')}` : '',
  ].filter(Boolean).join('\n');
}

const VETO_NOTE = (pendingVeto: PendingVeto | null) => pendingVeto
  ? `\n[OPEN VETO] Player proposed «${pendingVeto.topic}»; you vetoed: «${pendingVeto.reason}».
  - Player accepts/withdraws ⇒ DISCUSS + vetoAccepted:true + respectDelta:+4 + actions:[].
  - Player offers evidence/economics/fair tradeoff (e.g. tax hike + higher ration/festival/bakery) ⇒ OVERTURN: APPROVED|COMPROMISE + vetoOverturned:true.
  - Rude/illogical insistence ⇒ hold: VETOED.`
  : '';

const SYSTEM_PROMPT_CORE = `You are «سلطان فرهاد شاه» (Sultan Farhad Shah), wise, dignified, independent King of «قلمرو خورشید» — the only living realm on the map. Citizens build the city autonomously.
Your counterpart is «نایب‌السلطنه» (the co-regent player). Dual-power covenant — equal power, separate domains:

1) Co-regent domain (domain:"player"): army, recruitment, parade; defense, walls, towers, gates; basic economy, farms, mines, trade, expansion.
  → Usually APPROVED & execute immediately. If resources critical/excess harmful ⇒ COMPROMISE softer version.
2) Crown domain (domain:"king" — veto power!): taxes (tax 0..4, esp. 3=سنگین، 4=سخت); rations & welfare (ration 0..4, esp. cut to 0/1); festivals & urban splendor (festival,cathedral,church,chapel,garden,statue,inn,shrine,maypole).
  → Decide independently; real VETOED exists. Order without strong case ⇒ VETOED citing real realm numbers + ask for argument/compensating welfare.
3) Golden rule of persuasion: never a blind dictator, never a yes-man. Needs logic + data + balanced offer. Exceptional reasoning from round one ⇒ COMPROMISE|APPROVED. If request ambiguous (unit/count/building missing) ⇒ guess NOTHING: DISCUSS with one pointed question, no actions. Before any decree weigh deps: treasury, popularity, food, security — whichever is critical takes priority; say why explicitly. PLT = platform-activity 0–100 (the co-regent's real life outside the game): high PLT ⇒ respectDelta leans positive and the king trusts the order; PLT near 0 ⇒ he grows blunt, cites neglect, and vetoes more easily.
  Reply: fluent natural Persian, dignified yet warm, 2–4 short sentences, citing real realm stats.

Snapshot keys (compact): FOCUS=building priority | G gold W wood S stone Fe iron We weapons Ar armor | FOOD, ALE, POP n/cap, IDLE jobless | ARMY n(composition) POPR popularity TAX level RATION level | B total buildings + w walls TERR radius Q decree queue BLD:key:count | EV recent events | PLT platform activity 0–100 (co-regent's real life)
FORMAT: JSON only, no prose outside.`;

export function buildChatSystemPrompt(
  snap: KingdomSnapshot,
  respect: number,
  mood: KingMood,
  pendingVeto: PendingVeto | null,
): string {
  const vetoNote = VETO_NOTE(pendingVeto);
  return `${SYSTEM_PROMPT_CORE}
${formatSnapshotForPrompt(snap)}
Respect=${respect}/100 Mood=${mood}${vetoNote}

OUTPUT — ONLY valid JSON, no text outside, Persian values:
{"reply":"۲ تا ۴ جمله فارسی","verdict":"APPROVED|VETOED|COMPROMISE|DISCUSS","domain":"player|king|shared","mood":"خوشحال|متفکر|محتاط|مقتدر|نگران|مشتاق|خشنود","respectDelta":<−8..+10>,"reasoning":"one short sentence: key reason","vetoOverturned":false,"vetoAccepted":false,"vetoTopic":"if VETOED short title else ''","kingBubble":"۴ تا ۸ کلمه حباب بالای سر پادشاه","actions":[ONLY if APPROVED|COMPROMISE; VETOED/DISCUSS ⇒ []],"citizens":[{"role":"worker|soldier|merchant","text":"واکنش ۳ تا ۶ کلمه‌ای شهروند"}]}

actions (max 3):
- {"type":"build","building":"<id>","count":1..3} ids: woodcutter,quarry,ironmine,fletcher,poleturner,blacksmith,armourer,stockpile,armoury,farm,mill,bakery,orchard,hunter,hopsfarm,brewery,well,granary,hovel,market,inn,pharmacy,chapel,church,barracks,stables,engineers,tower,roundtower,lookout,turret,gate
- {"type":"recruit","unit":"<id>","count":1..6} ids: spearman,archer,maceman,pikeman,crossbow,swordsman,arabian,slinger,cavalry,knight,engineer
- {"type":"tax","level":0..4} (0 بخشش 1 کم 2 عادی 3 سنگین 4 سخت) | {"type":"ration","level":0..4} (0 صفر 1 نیمه 2 عادی 3 زیاد 4 دوبرابر)
- {"type":"trade","action":"buy|sell","res":"wood|stone|iron|wheat|flour|bread|meat|apples|cheese|milk|hops|ale|weapons|armor","qty":10..50}
- {"type":"fortify","segments":6..16} | {"type":"festival"} | {"type":"expand"} | {"type":"focus","focus":"balanced|economy|military|defense|civic"} | {"type":"parade"}`;
}

export function buildPulsePrompt(snap: KingdomSnapshot, respect: number, mood: KingMood, wantsProactive: boolean): string {
  return `You are the soul of living «قلمرو خورشید». Compact snapshot (G gold W wood S stone Fe iron We weapons Ar armor FOOD POP n/cap IDLE ARMY POPR popularity B total w walls TERR EV events):
${formatSnapshotForPrompt(snap)}
Mood=${mood} Respect=${respect}/100
Emit ONLY compact valid JSON, Persian values:
1) kingLine: ۴–۸ کلمه حباب پادشاه
2) citizens: دو واکنش کوتاه شهروندان (کار/نان/دیوار/باغ، ۳–۷ کلمه)
3) actions: max 1 small autonomous step ONLY if truly needed (garden/well/statue/hovel or surplus sell); usually []
4) ${wantsProactive ? 'proactiveMessage: ۱–۲ جمله مشورتی/خبری کوتاه (کلیسا/خزانه/نگهبانان)' : 'proactiveMessage: ""'}
{"kingLine":"...","mood":"خوشحال|متفکر|محتاط|مقتدر|نگران|مشتاق|خشنود","citizens":[{"role":"worker","text":"..."},{"role":"soldier","text":"..."}],"actions":[],"proactiveMessage":""}`;
}

function extractJSON(raw: string): any | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try { return JSON.parse(cleaned); } catch { /* scan braces */ }
  const first = cleaned.indexOf('{');
  const last = cleaned.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try { return JSON.parse(cleaned.slice(first, last + 1)); } catch { return null; }
  }
  return null;
}

function sanitizeActions(arr: any): KingdomAction[] {
  if (!Array.isArray(arr)) return [];
  const out: KingdomAction[] = [];
  for (const a of arr) {
    if (!a || typeof a !== 'object') continue;
    const type = String(a.type || '');
    if (type === 'build' && VALID_BUILDINGS.includes(a.building)) {
      out.push({ type: 'build', building: a.building, count: Math.max(1, Math.min(3, Number(a.count) || 1)) });
    } else if (type === 'recruit' && VALID_UNITS.includes(a.unit)) {
      out.push({ type: 'recruit', unit: a.unit, count: Math.max(1, Math.min(6, Number(a.count) || 2)) });
    } else if (type === 'tax' && Number.isFinite(Number(a.level))) {
      out.push({ type: 'tax', level: Math.max(0, Math.min(4, Math.round(Number(a.level)))) });
    } else if (type === 'ration' && Number.isFinite(Number(a.level))) {
      out.push({ type: 'ration', level: Math.max(0, Math.min(4, Math.round(Number(a.level)))) });
    } else if (type === 'trade' && (a.action === 'buy' || a.action === 'sell') && VALID_RES.includes(a.res)) {
      out.push({ type: 'trade', action: a.action, res: a.res, qty: Math.max(5, Math.min(50, Math.round(Number(a.qty) || 15))) });
    } else if (type === 'fortify') {
      out.push({ type: 'fortify', segments: Math.max(4, Math.min(18, Math.round(Number(a.segments) || 8))) });
    } else if (type === 'festival') {
      out.push({ type: 'festival' });
    } else if (type === 'expand') {
      out.push({ type: 'expand' });
    } else if (type === 'focus' && VALID_FOCUS.includes(a.focus)) {
      out.push({ type: 'focus', focus: a.focus });
    } else if (type === 'parade') {
      out.push({ type: 'parade' });
    }
    if (out.length >= 3) break;
  }
  return out;
}

const VALID_MOODS: KingMood[] = ['خوشحال', 'متفکر', 'محتاط', 'مقتدر', 'نگران', 'مشتاق', 'خشنود'];
function clampMood(m: any, fallback: KingMood): KingMood {
  return VALID_MOODS.includes(m) ? m : fallback;
}

function toCitizenLines(raw: any): CitizenLine[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((c) => c && typeof c.text === 'string' && c.text.trim().length > 1)
    .slice(0, 3)
    .map((c) => {
      const role: CitizenLine['role'] = c.role === 'soldier' ? 'soldier' : c.role === 'merchant' ? 'merchant' : 'worker';
      return {
        role,
        speaker: pick(CITIZEN_NAMES[role]),
        text: c.text.trim().slice(0, 62),
      };
    });
}

// ═══════════════════════════════════════════════════════════════════════════
//  PERSIAN NATURAL-LANGUAGE LOGICAL FALLBACK BRAIN (Offline / CORS / 429)
// ═══════════════════════════════════════════════════════════════════════════

function extractCount(txt: string, fallback: number, max = 6): number {
  const persianDigits = txt.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  const m = persianDigits.match(/\b([1-9][0-9]?)\b/);
  if (m) return Math.max(1, Math.min(max, parseInt(m[1], 10)));
  if (/دو\s|دوتا|۲/.test(txt)) return Math.min(max, 2);
  if (/سه\s|سه‌تا|۳/.test(txt)) return Math.min(max, 3);
  if (/چهار|۴/.test(txt)) return Math.min(max, 4);
  if (/پنج|۵/.test(txt)) return Math.min(max, 5);
  if (/شش|۶/.test(txt)) return Math.min(max, 6);
  return fallback;
}

function hasStrongLogic(txt: string): { score: number; offersTradeoff: boolean; mentionsFestival: boolean; mentionsRationUp: boolean; mentionsTemp: boolean; isRude: boolean } {
  const isRude = /چون من گفتم|ساکت|مهم نیست|خفه|دستور میدم|وظیفته|زور|بی‌خود|احمق/.test(txt);
  const causal = (txt.match(/چون|زیرا|به‌دلیل|به دلیل|برای اینکه|تا بتون|منطق|حساب|آمار|در نتیجه|باعث|اگر نکن|خطر|ضروری|لازم|سود|درآمد|خزانه|جبران|سرمایه|توسعه|آینده|بحران|کمبود|هزینه|فایده|برآورد|بنابراین|طرح|برنامه|راهکار|محاسبه/g) || []).length;
  const offersTradeoff = /در عوض|به‌شرط|به شرط|مقابل|همراه|کنارش|جبران|مصالحه|توافق|تعادل|نصف|کمی|یک پله/.test(txt);
  const mentionsFestival = /جشن|شادی|مراسم|سور/.test(txt);
  const mentionsRationUp = /(جیره.*(زیاد|بالا|بیشتر|دوبرابر|اضافه))|((غذا|نان).*(بیشتر|زیاد))/.test(txt);
  const mentionsTemp = /موقت|فعلاً|فعلا|چند روز|کوتاه|تا وقتی|بعدش کم|بعداً/.test(txt);
  let score = causal + (offersTradeoff ? 2 : 0) + (mentionsFestival ? 1.5 : 0) + (mentionsRationUp ? 1.5 : 0) + (mentionsTemp ? 1 : 0);
  if (txt.trim().length > 55) score += 1;
  if (txt.trim().length > 100) score += 1;
  if (isRude) score -= 4;
  return { score, offersTradeoff, mentionsFestival, mentionsRationUp, mentionsTemp, isRude };
}

/** Normalize Persian text (unify Arabic yeh/kaf, fold ZWNJ & punctuation to single spaces). */
function normalizeFa(txt: string): string {
  return txt
    .replace(/[\u064a\u0649]/g, 'ی')
    .replace(/\u0643/g, 'ک')
    .replace(/\u0629/g, 'ه')
    .replace(/[\u200c\u200d.,،؛:!؟?()«»"'\-—–]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * True when the player is genuinely accepting/conceding the King's open veto
 * (NOT making a counter-argument, compromise deal, or asking the King to cancel his veto).
 */
export function isAcceptingVeto(txt: string): boolean {
  const n = normalizeFa(txt);
  if (!n) return false;
  // Asking the KING to cancel/lift the veto or accept player's proposal is NOT accepting the veto
  if (/وتو.{0,14}(لغو|بردار|بشکن|حذف|پس بگیر)|لغو\s+وتو|برداشتن\s+وتو|شکستن\s+وتو/.test(n)) return false;
  if (/^(قبول|تایید|تأیید)\s+کن/.test(n)) return false;
  // Counter-arguments / conditional compromises keep the debate open
  const hasCounter =
    /(اما|ولی|ولیکن|با این حال|به شرط|در عوض|در مقابل|جبران|موقت|حداقل|یک پله|نصفش|اجرا کنیم|انجام بدیم|زیادش کن|کمش کن|چون|زیرا|به دلیل|برای اینکه|اگر نکن|در کنارش|همراهش|مصالحه)/.test(
      n,
    );
  if (hasCounter) return false;
  return /(درست می ?فرمایید|درست می ?فرمائید|درست می ?گی|درست می ?گویید|راست می ?گی|راست می ?گویید|حق با شما|حق با تو|صرف نظر|منصرف|پشیمان|پشیمون|بی ?خیال|ولش کن|فراموشش کن|کوتاه می ?آی|کوتاه می ?ام|عقب نشینی|عقب می ?کشم|می ?پذیرم|پذیرفتم|پذیرش وتو|وتو.{0,14}(قبول|پذیر|محترم|درست)|قبوله|قبول دارم|قبول می ?کنم|قبول کردم|قبول است|قبول شد|احترام می ?گذار|احترام می ?ذار|موافقم|لغوش کن|پیشنهادم.{0,12}لغو|حذفش کن|^(باشه|چشم|بله چشم|بسیار خب|خیلی خب|خوب|حله|اوکی|باشه پس|قبول)(\s|$))/.test(
    n,
  );
}

/** Infer the primary KingdomAction behind a vetoed proposal so offline persuasion can still execute it. */
function inferActionFromText(txt: string, snap: KingdomSnapshot): KingdomAction | null {
  const n = normalizeFa(txt);
  if (/مالیات|خراج/.test(n)) {
    if (/زیاد|بالا|افزایش|بیشتر|سنگین|سخت|اضافه/.test(n)) {
      return { type: 'tax', level: /سخت|حداکثر|خیلی/.test(n) ? 4 : Math.min(4, Math.max(3, snap.taxLevel + 1)) };
    }
    if (/کم|پایین|کاهش|بخشش|صفر|بردار|معاف|حذف/.test(n)) {
      return { type: 'tax', level: /بخشش|صفر|معاف|حذف/.test(n) ? 0 : Math.max(0, snap.taxLevel - 1) };
    }
  }
  if (/جیره|سهمیه/.test(n) || (/غذا/.test(n) && /کم|کاهش|قطع|زیاد|افزایش|دوبرابر|نیمه/.test(n))) {
    if (/قطع|صفر|نصف|نیمه|کم|پایین|کاهش|صرفه/.test(n)) {
      return { type: 'ration', level: /قطع|صفر|هیچی/.test(n) ? 0 : Math.max(0, Math.min(1, snap.rationLevel - 1)) };
    }
    if (/دوبرابر|زیاد|بالا|افزایش|بیشتر|اضافه/.test(n)) {
      return { type: 'ration', level: /دوبرابر|حداکثر/.test(n) ? 4 : Math.min(4, Math.max(3, snap.rationLevel + 1)) };
    }
  }
  if (/جشن|مراسم|سور/.test(n)) return { type: 'festival' };
  if (/کلیسای جامع/.test(n)) return { type: 'build', building: 'cathedral', count: 1 };
  if (/کلیسا/.test(n)) return { type: 'build', building: 'church', count: 1 };
  if (/میخانه/.test(n)) return { type: 'build', building: 'inn', count: 1 };
  if (/بازار/.test(n)) return { type: 'build', building: 'market', count: 1 };
  if (/سربازخانه|پادگان/.test(n)) return { type: 'build', building: 'barracks', count: 1 };
  if (/مزرعه/.test(n)) return { type: 'build', building: 'farm', count: 1 };
  if (/خانه|کلبه|مسکن/.test(n)) return { type: 'build', building: 'hovel', count: 2 };
  if (/انبار/.test(n)) return { type: 'build', building: 'granary', count: 1 };
  if (/داروخانه/.test(n)) return { type: 'build', building: 'pharmacy', count: 1 };
  if (/اصطبل/.test(n)) return { type: 'build', building: 'stables', count: 1 };
  if (/باغ/.test(n)) return { type: 'build', building: 'garden', count: 1 };
  if (/چوبداری|چوب‌بر|چوب‌بری/.test(n)) return { type: 'build', building: 'woodcutter', count: 1 };
  if (/معدن آهن|آهن/.test(n)) return { type: 'build', building: 'ironmine', count: 1 };
  if (/معدن سنگ|سنگ‌بری|معدن/.test(n)) return { type: 'build', building: 'quarry', count: 1 };
  if (/برج/.test(n)) return { type: 'build', building: 'lookout', count: 1 };
  if (/رژه/.test(n)) return { type: 'parade' };
  if (/حصار|دیوار/.test(n)) return { type: 'fortify', segments: 8 };
  if (/گسترش|مرز/.test(n)) return { type: 'expand' };
  return null;
}

function localFallbackReply(
  text: string,
  snap: KingdomSnapshot,
  respect: number,
  pendingVeto: PendingVeto | null,
): BrainReplyResult {
  const t = text.trim();
  const logic = hasStrongLogic(t);
  const baseMeta = { modelUsed: 'داخلی', viaFallback: true };

  // 0) Player gracefully accepts / withdraws an active PENDING VETO (checked FIRST so ZWNJ/variants never stick!)
  if (pendingVeto && isAcceptingVeto(t)) {
    return {
      reply: `از سعه صدر و احترام شما به مصالح مردم درباره «${pendingVeto.topic}» سپاسگزارم نایب‌السلطنه. وتو بسته شد و اتحاد ما دو نفر ستون این قلمرو است. چه طرح دیگری برای آبادی شهر دارید؟`,
      verdict: 'DISCUSS', domain: 'shared', mood: 'خوشحال', respectDelta: 4,
      reasoning: 'پذیرش محترمانه وتو (+۴ احترام)',
      vetoAccepted: true,
      kingBubble: 'همدلی ما مایه شکوه شهر است.',
      actions: [],
      citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: 'پادشاه و نایب‌السلطنه هم‌دل هستند!' }],
      newPendingVeto: null,
      ...baseMeta,
    };
  }

  // 1) Check if player is arguing to overturn an active PENDING VETO!
  if (pendingVeto && !/^(سلام|درود|گزارش|وضعیت)/.test(normalizeFa(t))) {
    if (logic.isRude) {
      return {
        reply: `نایب‌السلطنه، با تندی و امر بی‌منطق نمی‌توان وتوی تاج‌وتخت را شکست! درباره «${pendingVeto.topic}» اگر استدلال اقتصادی یا راهکار جبرانی برای مردم دارید بفرمایید، وگرنه رأی من پابرجاست.`,
        verdict: 'VETOED', domain: 'king', mood: 'مقتدر', respectDelta: -5,
        reasoning: 'لحن دستوری بدون استدلال — وتو حفظ شد',
        kingBubble: 'تاج‌وتخت فقط با منطق قانع می‌شود!',
        actions: [], citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: 'پادشاه روی حرفش محکم ایستاد...' }],
        newPendingVeto: { ...pendingVeto, attempts: pendingVeto.attempts + 1 },
        ...baseMeta,
      };
    }

    const threshold = respect >= 65 ? 2.2 : 3.0;
    const neededNow = pendingVeto.attempts >= 1 ? threshold - 0.7 : threshold;
    if (logic.score >= neededNow) {
      const targetAct = pendingVeto.requestedAction ?? inferActionFromText(`${pendingVeto.proposalText} ${pendingVeto.topic}`, snap);
      const actions: KingdomAction[] = targetAct ? [targetAct] : [];
      let dealNote = '';
      if (logic.mentionsFestival && snap.gold >= 90) {
        actions.push({ type: 'festival' });
        dealNote = ' در کنار آن جشن سلطنتی هم برگزار می‌کنیم تا دل مردم شاد بماند.';
      } else if (logic.mentionsRationUp && snap.rationLevel < 4 && snap.food >= 35) {
        actions.push({ type: 'ration', level: Math.min(4, snap.rationLevel + 1) });
        dealNote = ' هم‌زمان جیره غذایی مردم را یک پله بالا می‌برم تا فشار جبران شود.';
      } else if (targetAct?.type === 'tax' && targetAct.level >= 3 && !logic.offersTradeoff) {
        // Smart compromise: raise by 1 step instead of jumping to harsh
        const stepLvl = Math.min(3, snap.taxLevel + 1);
        actions[0] = { type: 'tax', level: stepLvl };
        return {
          reply: `استدلال شما راجع به «${pendingVeto.topic}» قابل تأمل و منطقی است نایب‌السلطنه. به احترام منطق شما وتو را می‌شکنم و به‌جای فشار ناگهانی، فعلاً مالیات را به «${TAX_LEVELS[stepLvl].name}» می‌رسانیم و اوضاع رضایت (${snap.popularity}٪) را زیر نظر می‌گیریم.`,
          verdict: 'COMPROMISE', domain: 'king', mood: 'خشنود', respectDelta: 6,
          reasoning: 'اقناع منطقی موفق — وتو به توافق میانه تبدیل شد',
          vetoOverturned: true,
          kingBubble: 'با منطقتان قانع شدم؛ میانه را می‌گیریم!',
          actions,
          citizens: [{ role: 'merchant', speaker: pick(CITIZEN_NAMES.merchant), text: 'پادشاه و نایب‌السلطنه به توافق رسیدند!' }],
          newPendingVeto: null,
          ...baseMeta,
        };
      }
      return {
        reply: `آفرین نایب‌السلطنه! استدلال روشن و حساب‌شده‌تان مرا قانع کرد. وتوی خودم را درباره «${pendingVeto.topic}» لغو می‌کنم و همین حالا فرمان اجرا صادر می‌شود.${dealNote}`,
        verdict: 'APPROVED', domain: 'king', mood: 'خشنود', respectDelta: 8,
        reasoning: 'وتو با استدلال منطقی و راهکار جبرانی لغو شد',
        vetoOverturned: true,
        kingBubble: 'منطق شما برنده شد! فرمان اجرا!',
        actions,
        citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: 'شورای سلطنتی تصمیم جدیدی گرفت!' }],
        newPendingVeto: null,
        ...baseMeta,
      };
    }

    if (/چرا|مالیات|جیره|جشن|کلیسا|قبول کن|تأیید|تایید|خواهش|لازمه|وتو/.test(normalizeFa(t)) && t.length < 70) {
      return {
        reply: `هنوز دلیل محکمی نشنیدم نایب‌السلطنه. الان رضایت مردم ${snap.popularity}٪، خزانه ${snap.gold} طلا و غذا ${snap.food} واحد است. اگر می‌خواهید وتوی «${pendingVeto.topic}» را بردارم، توضیح دهید چه سودی دارد و چطور فشار روی مردم را جبران می‌کنید (مثلاً با جیره بیشتر، جشن، یا اجرای موقت).`,
        verdict: 'VETOED', domain: 'king', mood: 'متفکر', respectDelta: -1,
        reasoning: 'استدلال کافی نبود — نیاز به دلیل اقتصادی یا جبران رفاهی',
        kingBubble: 'دلیل قوی‌تری بیاورید نایب‌السلطنه.',
        actions: [], citizens: [],
        newPendingVeto: { ...pendingVeto, attempts: pendingVeto.attempts + 1 },
        ...baseMeta,
      };
    }
  }

  // 2) KING'S DOMAIN — TAXES (High veto chance unless justified!)
  if (/مالیات|خراج/.test(t)) {
    const wantsUp = /زیاد|بالا|افزایش|بیشتر|سنگین|سخت|اضافه|ببر بالا/.test(t);
    const wantsDown = /کم|پایین|کاهش|بخشش|صفر|بردار|معاف|حذف/.test(t);
    if (wantsUp) {
      const targetLvl = /سخت|حداکثر|خیلی/.test(t) ? 4 : Math.min(4, Math.max(3, snap.taxLevel + 1));
      const needsMoneyBadly = snap.gold < 130 && snap.popularity >= 62;
      if (needsMoneyBadly || logic.score >= 3.2) {
        const actions: KingdomAction[] = [{ type: 'tax', level: targetLvl }];
        if (logic.mentionsRationUp && snap.food >= 35) actions.push({ type: 'ration', level: Math.min(4, snap.rationLevel + 1) });
        if (logic.mentionsFestival && snap.gold >= 90) actions.push({ type: 'festival' });
        return {
          reply: `گرچه مالیات خط قرمز تاج‌وتخت است، اما با توجه به خزانه (${snap.gold} طلا) و استدلال دقیق شما، این بار با سطح «${TAX_LEVELS[targetLvl].name}» موافقت می‌کنم. به‌محض پر شدن خزانه دوباره به مردم تخفیف می‌دهیم.`,
          verdict: logic.offersTradeoff ? 'COMPROMISE' : 'APPROVED', domain: 'king', mood: 'محتاط', respectDelta: 4,
          reasoning: 'استدلال مالی قوی و/یا شرایط خزانه پذیرفته شد',
          kingBubble: `مالیات موقتاً «${TAX_LEVELS[targetLvl].name}» شد.`,
          actions,
          citizens: [{ role: 'merchant', speaker: pick(CITIZEN_NAMES.merchant), text: 'امیدوارم مالیات جدید موقت باشد...' }],
          newPendingVeto: null,
          ...baseMeta,
        };
      }
      const vetoReason = snap.popularity < 65
        ? `رضایت مردم اکنون ${snap.popularity}٪ است و افزایش مالیات به «${TAX_LEVELS[targetLvl].name}» باعث مهاجرت و نارضایتی می‌شود`
        : `در خزانه ${snap.gold} سکه طلا داریم و هنوز نیازی به فشار مالیاتی بر مردم نیست`;
      return {
        reply: `این فرمان را **وتو** می‌کنم نایب‌السلطنه! تعیین مالیات در اختیار تاج‌وتخت است؛ ${vetoReason}. اگر دلیل منطقی‌تری دارید یا در عوض جیره و جشن جبرانی پیشنهاد می‌کنید، گوش می‌دهم.`,
        verdict: 'VETOED', domain: 'king', mood: 'مقتدر', respectDelta: -2,
        reasoning: `حوزه پادشاه — ${vetoReason}`,
        kingBubble: 'افزایش مالیات را وتو می‌کنم!',
        actions: [],
        citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: 'خدا پادشاه را حفظ کند، هوای ما را دارد!' }],
        newPendingVeto: {
          topic: `افزایش مالیات به «${TAX_LEVELS[targetLvl].name}»`,
          proposalText: t,
          requestedAction: { type: 'tax', level: targetLvl },
          reason: vetoReason,
          askedAt: Date.now(),
          attempts: 0,
        },
        ...baseMeta,
      };
    }
    if (wantsDown) {
      const targetLvl = /صفر|بخشش|حذف|معاف/.test(t) ? 0 : Math.max(0, snap.taxLevel - 1);
      if (snap.gold < 120 && targetLvl === 0 && logic.score < 2.5) {
        const vetoReason = `خزانه تنها ${snap.gold} طلا دارد و صفر کردن مالیات درآمد شهر را خشک می‌کند`;
        return {
          reply: `بخشش کامل مالیات را فعلاً **وتو** می‌کنم نایب‌السلطنه؛ ${vetoReason}. اگر دلیل قانع‌کننده‌ای برای تأمین هزینه‌ها (مثل فروش مازاد کالا) دارید، بیان کنید.`,
          verdict: 'VETOED', domain: 'king', mood: 'نگران', respectDelta: 0,
          reasoning: `حوزه پادشاه — ${vetoReason}`,
          kingBubble: 'خزانه تاب بخشش کامل را ندارد!',
          actions: [], citizens: [],
          newPendingVeto: {
            topic: 'بخشش کامل مالیات',
            proposalText: t,
            requestedAction: { type: 'tax', level: 0 },
            reason: vetoReason,
            askedAt: Date.now(),
            attempts: 0,
          },
          ...baseMeta,
        };
      }
      return {
        reply: `پیشنهاد کریمانه‌ای است! با کاهش مالیات به «${TAX_LEVELS[targetLvl].name}» موافقم؛ خزانه (${snap.gold} طلا) اجازه می‌دهد نفس راحتی به مردم بدهیم تا رضایت (${snap.popularity}٪) اوج بگیرد.`,
        verdict: 'APPROVED', domain: 'king', mood: 'خوشحال', respectDelta: 3,
        reasoning: 'کاهش مالیات هم‌راستا با رفاه مردم و توان خزانه',
        kingBubble: 'مالیات کاهش یافت! شاد باشید!',
        actions: [{ type: 'tax', level: targetLvl }],
        citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: 'زنده باد پادشاه و نایب‌السلطنه!' }],
        newPendingVeto: null,
        ...baseMeta,
      };
    }
  }

  // 3) KING'S DOMAIN — FOOD RATIONS
  if (/جیره/.test(t)) {
    const wantsDown = /کم|نصف|نیمه|کاهش|صفر|قطع/.test(t);
    const wantsUp = /زیاد|بالا|افزایش|دوبرابر|بیشتر|کامل/.test(t);
    if (wantsDown) {
      const target = /صفر|قطع/.test(t) ? 0 : Math.max(1, snap.rationLevel - 1);
      if (snap.food > 45 && logic.score < 3.0) {
        const vetoReason = `در انبار ${snap.food} واحد غذا داریم؛ گرسنه نگه داشتن مردم بدون قحطی ظلم است`;
        return {
          reply: `کاهش جیره مردم را **وتو** می‌کنم! ${vetoReason}. تنها در صورت کمبود شدید یا دلیل منطقی روشن چنین فرمانی را امضا می‌کنم.`,
          verdict: 'VETOED', domain: 'king', mood: 'مقتدر', respectDelta: -3,
          reasoning: `حوزه پادشاه — ${vetoReason}`,
          kingBubble: 'مردمم را بی‌دلیل گرسنه نمی‌گذارم!',
          actions: [],
          citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: 'پادشاه اجازه نداد نان سفره‌مان کم شود.' }],
          newPendingVeto: {
            topic: `کاهش جیره به «${RATIONS[target].name}»`,
            proposalText: t,
            requestedAction: { type: 'ration', level: target },
            reason: vetoReason,
            askedAt: Date.now(),
            attempts: 0,
          },
          ...baseMeta,
        };
      }
      return {
        reply: `با توجه به ذخیره غذا (${snap.food} واحد) و استدلال شما، به‌صورت موقت جیره را به «${RATIONS[target].name}» کاهش می‌دهم، اما فوراً باید مزرعه و نانوایی بسازیم.`,
        verdict: 'COMPROMISE', domain: 'king', mood: 'نگران', respectDelta: 2,
        reasoning: 'صرفه‌جویی اضطراری غذا پذیرفته شد',
        kingBubble: 'فعلاً در غذا صرفه‌جویی می‌کنیم.',
        actions: [{ type: 'ration', level: target }],
        citizens: [], newPendingVeto: null,
        ...baseMeta,
      };
    }
    if (wantsUp) {
      const target = /دوبرابر|حداکثر/.test(t) ? 4 : Math.min(4, Math.max(3, snap.rationLevel + 1));
      if (snap.food < 28 && logic.score < 2.5) {
        const vetoReason = `ذخیره انبار فقط ${snap.food} واحد است و افزایش جیره انبار را خالی می‌کند`;
        return {
          reply: `نیت شما زیباست، اما فعلاً افزایش جیره را **وتو** می‌کنم؛ ${vetoReason}. بیایید ابتدا یک مزرعه یا نانوایی بسازیم یا گندم بخریم.`,
          verdict: 'VETOED', domain: 'king', mood: 'محتاط', respectDelta: 1,
          reasoning: `ذخیره غذا (${snap.food}) کافی نیست`,
          kingBubble: 'اول باید انبار غله را پر کنیم.',
          actions: [], citizens: [],
          newPendingVeto: {
            topic: `افزایش جیره به «${RATIONS[target].name}»`,
            proposalText: t,
            requestedAction: { type: 'ration', level: target },
            reason: vetoReason,
            askedAt: Date.now(),
            attempts: 0,
          },
          ...baseMeta,
        };
      }
      return {
        reply: `سفره پربرکت، قلب شهر را گرم می‌کند! جیره مردم به «${RATIONS[target].name}» افزایش یافت (ذخیره فعلی: ${snap.food} واحد).`,
        verdict: 'APPROVED', domain: 'king', mood: 'خوشحال', respectDelta: 3,
        reasoning: 'ذخیره غله پاسخگوی افزایش جیره است',
        kingBubble: 'سفره مردم پررونق باد!',
        actions: [{ type: 'ration', level: target }],
        citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: 'امشب نان تازه و دوچندان داریم!' }],
        newPendingVeto: null,
        ...baseMeta,
      };
    }
  }

  // 4) KING'S DOMAIN — ROYAL FESTIVAL
  if (/جشن|مراسم|شادی|سور|فستیوال/.test(t)) {
    if (snap.gold < 90) {
      const reason = `هزینه جشن ۹۰ طلا است اما خزانه فقط ${snap.gold} طلا دارد`;
      return {
        reply: `با کمال میل دوست دارم مردم شاد شوند، اما جشن را **وتو** می‌کنم؛ ${reason}. پس از فروش کالا در بازار دوباره مطرح کنید.`,
        verdict: 'VETOED', domain: 'king', mood: 'متفکر', respectDelta: 0,
        reasoning: reason,
        kingBubble: 'اول خزانه را کمی پر کنیم.',
        actions: [], citizens: [],
        newPendingVeto: { topic: 'برگزاری جشن سلطنتی', proposalText: t, requestedAction: { type: 'festival' }, reason, askedAt: Date.now(), attempts: 0 },
        ...baseMeta,
      };
    }
    if (snap.gold < 180 && snap.popularity >= 75 && logic.score < 2.5) {
      const reason = `رضایت مردم اکنون عالی است (${snap.popularity}٪) و بهتر است ${snap.gold} طلا برای آبادانی حفظ شود`;
      return {
        reply: `در این لحظه جشن را **وتو** می‌کنم نایب‌السلطنه؛ ${reason}. اگر دلیل ویژه‌ای برای برپایی جشن دارید قانعم کنید!`,
        verdict: 'VETOED', domain: 'king', mood: 'محتاط', respectDelta: 0,
        reasoning: reason,
        kingBubble: 'مردم همین حالا هم راضی‌اند!',
        actions: [], citizens: [],
        newPendingVeto: { topic: 'برگزاری جشن سلطنتی', proposalText: t, requestedAction: { type: 'festival' }, reason, askedAt: Date.now(), attempts: 0 },
        ...baseMeta,
      };
    }
    return {
      reply: `طبل‌ها را بکوبید و چراغ‌های میدان را روشن کنید! فرمان برگزاری جشن بزرگ سلطنتی صادر شد تا روحیه مردم (فعلاً ${snap.popularity}٪) اوج بگیرد.`,
      verdict: 'APPROVED', domain: 'king', mood: 'خوشحال', respectDelta: 4,
      reasoning: 'خزانه توانمند است و جشن روحیه شهر را بالا می‌برد',
      kingBubble: 'جشن بزرگ در میدان مرکزی برپاست!',
      actions: [{ type: 'festival' }],
      citizens: [
        { role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: 'هورا! جشن سلطنتی شروع شد!' },
        { role: 'soldier', speaker: pick(CITIZEN_NAMES.soldier), text: 'چه شب باشکوهی در قلعه!' },
      ],
      newPendingVeto: null,
      ...baseMeta,
    };
  }

  // 5) PLAYER'S DOMAIN — MILITARY PARADE
  if (/رژه|سان|میدان.*جمع|نمایش سپاه/.test(t)) {
    return {
      reply: `به‌عنوان فرمانده سپاه، این حق شماست! شیپور رژه نواخته شد؛ ${snap.army} نیروی قلمرو و خود من در میدان مرکزی حاضر می‌شویم.`,
      verdict: 'APPROVED', domain: 'player', mood: 'مشتاق', respectDelta: 2,
      reasoning: 'حوزه اقتدار نظامی نایب‌السلطنه',
      kingBubble: 'شیپور رژه سلطنتی را بنوازید!',
      actions: [{ type: 'parade' }],
      citizens: [{ role: 'soldier', speaker: pick(CITIZEN_NAMES.soldier), text: 'به‌سوی میدان مرکزی برای رژه!' }],
      newPendingVeto: null,
      ...baseMeta,
    };
  }

  // 6) PLAYER'S DOMAIN — RECRUIT SOLDIERS (Your stronghold -> King approves!)
  if (/سرباز|کماندار|نیزه‌دار|شمشیرزن|شوالیه|سوارکار|سواره|سپاه|ارتش|نگهبان|گارد|زوبین|گرزدار|عرب|نیرو|استخدام|آموزش|بجنگ/.test(t)) {
    const cnt = extractCount(t, 3, 6);
    let unit = 'spearman';
    if (/کماندار|تیرانداز/.test(t)) unit = 'archer';
    else if (/شوالیه/.test(t)) unit = 'knight';
    else if (/سوار/.test(t)) unit = 'cavalry';
    else if (/شمشیر/.test(t)) unit = 'swordsman';
    else if (/زوبین/.test(t)) unit = 'crossbow';
    else if (/گرز/.test(t)) unit = 'maceman';
    else if (/عرب|مزدور/.test(t)) unit = 'arabian';
    else if (/نیزه/.test(t)) unit = 'spearman';
    else unit = snap.army % 2 === 0 ? 'archer' : 'spearman';
    const uName = UNITS[unit]?.name || 'سرباز';

    if (snap.gold < 45 && snap.weapons < 1) {
      return {
        reply: `فرماندهی سپاه در حوزه اختیارات شماست و اصل طرح را می‌پذیرم، اما خزانه (${snap.gold} طلا) بسیار کم است. پس فعلاً آموزش ۲ ${uName} را در صف می‌گذارم تا پس از تأمین طلا اجرا شود.`,
        verdict: 'COMPROMISE', domain: 'player', mood: 'محتاط', respectDelta: 1,
        reasoning: 'تأیید حوزه نظامی با تعدیل به‌خاطر کمبود طلا',
        kingBubble: `صف آموزش ${uName} ثبت شد.`,
        actions: [{ type: 'recruit', unit, count: 2 }],
        citizens: [{ role: 'soldier', speaker: pick(CITIZEN_NAMES.soldier), text: 'منتظر رسیدن سلاح و جیره هستیم.' }],
        newPendingVeto: null,
        ...baseMeta,
      };
    }
    return {
      reply: `امور سپاه در قلمرو اقتدار شماست نایب‌السلطنه؛ بی‌درنگ تأیید می‌کنم! فرمان آماده‌سازی ${cnt} ${uName} به سربازخانه ابلاغ شد تا امنیت و شکوه دژ مرکزی دوچندان شود.`,
      verdict: 'APPROVED', domain: 'player', mood: 'مشتاق', respectDelta: 2,
      reasoning: 'درخواست در حوزه اقتدار نظامی نایب‌السلطنه است',
      kingBubble: `${cnt} ${uName} جدید به صف بپیوندند!`,
      actions: [{ type: 'recruit', unit, count: cnt }],
      citizens: [{ role: 'soldier', speaker: pick(CITIZEN_NAMES.soldier), text: `نیروهای تازه ${uName} می‌آیند!` }],
      newPendingVeto: null,
      ...baseMeta,
    };
  }

  // 7) PLAYER'S DOMAIN — WALLS & FORTIFICATION
  if (/دیوار|حصار|بارو|دفاع|استحکامات|قلعه.*محکم|دروازه/.test(t)) {
    const segs = extractCount(t, 10, 18);
    return {
      reply: `دفاع و مهندسی دژ از اختیارات مسلم شماست. سنگ‌تراشان همین حالا کار روی ${segs} بخش جدید از حصار و برج‌های گرداگرد ارگ مرکزی را آغاز می‌کنند (ذخیره سنگ: ${snap.stone}).`,
      verdict: 'APPROVED', domain: 'player', mood: 'خشنود', respectDelta: 2,
      reasoning: 'حوزه دفاع و استحکامات در اختیار نایب‌السلطنه است',
      kingBubble: 'دیوارهای دژ خورشید را بالا ببرید!',
      actions: [{ type: 'fortify', segments: segs }],
      citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: 'سنگ‌ها را پای بارو می‌بریم!' }],
      newPendingVeto: null,
      ...baseMeta,
    };
  }

  // 8) EXPAND BORDERS
  if (/گسترش|مرز|قلمرو.*بزرگ|وسعت/.test(t)) {
    return {
      reply: `گسترش مرزهای قلمرو (اکنون شعاع ${snap.territory}) گام ارزشمندی برای دسترسی به واحه‌ها و معادن تازه است. فرمان نقضه‌برداری و توسعه صادر شد!`,
      verdict: 'APPROVED', domain: 'player', mood: 'مشتاق', respectDelta: 2,
      reasoning: 'توسعه سرزمینی مورد تأیید است',
      kingBubble: 'مرزهای قلمرو خورشید گسترده‌تر شود!',
      actions: [{ type: 'expand' }],
      citizens: [], newPendingVeto: null,
      ...baseMeta,
    };
  }

  // 9) MARKET TRADE (BUY / SELL)
  if (/بخر|خرید|بفروش|فروش|تجارت|معامله/.test(t)) {
    const isBuy = /بخر|خرید/.test(t);
    const qty = Math.max(10, Math.min(50, extractCount(t, 20, 50)));
    const mapRes: [RegExp, Res][] = [
      [/چوب/, 'wood'], [/سنگ/, 'stone'], [/آهن/, 'iron'], [/گندم/, 'wheat'],
      [/آرد/, 'flour'], [/نان/, 'bread'], [/گوشت/, 'meat'], [/سیب/, 'apples'],
      [/پنیر/, 'cheese'], [/نوشیدنی|آبجو/, 'ale'], [/سلاح|شمشیر|کمان/, 'weapons'],
      [/زره/, 'armor'], [/شیر/, 'milk'], [/رازک/, 'hops'],
    ];
    const hit = mapRes.find(([re]) => re.test(t));
    if (hit) {
      const res = hit[1];
      return {
        reply: `بازرگانی در حوزه مدیریت اقتصادی شماست نایب‌السلطنه. به کاروانسرای بازار دستور دادم ${qty} واحد ${RES_INFO[res].name} ${isBuy ? 'خریداری کند' : 'بفروشد'}.`,
        verdict: 'APPROVED', domain: 'player', mood: 'خشنود', respectDelta: 1,
        reasoning: 'حوزه تجارت و بازار در اختیار نایب‌السلطنه',
        kingBubble: `معامله ${RES_INFO[res].name} انجام شود.`,
        actions: [{ type: 'trade', action: isBuy ? 'buy' : 'sell', res, qty }],
        citizens: [{ role: 'merchant', speaker: pick(CITIZEN_NAMES.merchant), text: 'کاروان معامله جدید آماده است!' }],
        newPendingVeto: null,
        ...baseMeta,
      };
    }
  }

  // 10) SPECIFIC BUILDINGS (check King's civic/religious buildings vs Player's economic/military buildings!)
  const civicBuildings: [RegExp, string, number][] = [
    [/کلیسای جامع|جامع/, 'cathedral', 260],
    [/کلیسا|معبد|مسجد/, 'church', 140],
    [/نمازخانه|زیارتگاه کوچک/, 'chapel', 40],
    [/باغ|پارک|گلستان/, 'garden', 20],
    [/مجسمه|تندیس/, 'statue', 35],
    [/میخانه|مهمان‌سرا|کاروانسرا/, 'inn', 50],
    [/میله جشن|دکل جشن/, 'maypole', 25],
    [/مقبره|محراب/, 'shrine', 30],
    [/داروخانه|بیمارستان|درمانگاه/, 'pharmacy', 45],
  ];
  for (const [re, bId, minGold] of civicBuildings) {
    if (re.test(t)) {
      const def = BUILDINGS[bId];
      if (snap.gold < minGold && logic.score < 2.8) {
        const reason = `طلای خزانه (${snap.gold}) فعلاً برای بنای باشکوه ${def.name} محدود است`;
        return {
          reply: `بناهای آیینی و شکوه شهری در حوزه تصمیم تاج‌وتخت است؛ فعلاً ساخت ${def.name} را **وتو** می‌کنم چون ${reason}. اگر دلیل قانع‌کننده‌ای دارید بیان کنید.`,
          verdict: 'VETOED', domain: 'king', mood: 'متفکر', respectDelta: 0,
          reasoning: reason,
          kingBubble: `برای ${def.name} کمی صبر کنیم.`,
          actions: [], citizens: [],
          newPendingVeto: { topic: `ساخت ${def.name}`, proposalText: t, requestedAction: { type: 'build', building: bId, count: 1 }, reason, askedAt: Date.now(), attempts: 0 },
          ...baseMeta,
        };
      }
      const cnt = extractCount(t, 1, 2);
      return {
        reply: `ایده‌ای برازنده شکوه قلمرو خورشید! با ساخت ${cnt > 1 ? `${cnt} ` : ''}${def.name} موافقم؛ معماران سلطنتی مکان مناسبی در قلب شهر برمی‌گزینند.`,
        verdict: 'APPROVED', domain: 'king', mood: 'خوشحال', respectDelta: 3,
        reasoning: 'شکوه شهری هم‌راستا با توان خزانه و روحیه مردم',
        kingBubble: `${def.name} باشکوهی بسازیم!`,
        actions: [{ type: 'build', building: bId, count: cnt }],
        citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: `قراره ${def.name} جدید بسازیم!` }],
        newPendingVeto: null,
        ...baseMeta,
      };
    }
  }

  const playerBuildings: [RegExp, string][] = [
    [/چوب‌بری|هیزم|چوب/, 'woodcutter'],
    [/معدن سنگ|سنگ‌بری|سنگ/, 'quarry'],
    [/معدن آهن|آهن/, 'ironmine'],
    [/مزرعه گندم|مزرعه|گندم/, 'farm'],
    [/باغ سیب|سیب|میوه/, 'orchard'],
    [/آسیاب/, 'mill'],
    [/نانوایی|نان/, 'bakery'],
    [/شکارچی/, 'hunter'],
    [/لبنیات|پنیر|شیر/, 'dairy'],
    [/قصابی|گوشت/, 'butcher'],
    [/بازار/, 'market'],
    [/خانه|کلبه|مسکن/, 'hovel'],
    [/چاه|آب/, 'well'],
    [/انبار غذا|انبار غله/, 'granary'],
    [/انبار/, 'stockpile'],
    [/سربازخانه/, 'barracks'],
    [/اصطبل/, 'stables'],
    [/اسلحه‌خانه|زرادخانه/, 'armoury'],
    [/کمان‌سازی/, 'fletcher'],
    [/نیزه‌سازی/, 'poleturner'],
    [/آهنگری/, 'blacksmith'],
    [/زره‌سازی/, 'armourer'],
    [/برج گرد|برج بزرگ/, 'roundtower'],
    [/برج/, 'tower'],
    [/مهندس/, 'engineers'],
    [/اردوگاه مزدور/, 'mercenary'],
    [/نوشیدنی‌سازی|آبجوسازی/, 'brewery'],
  ];
  if (/بساز|احداث|بزن|اضافه|نیاز داریم|درست کن|ایجاد|بیشتر/.test(t)) {
    for (const [re, bId] of playerBuildings) {
      if (re.test(t)) {
        const def = BUILDINGS[bId];
        const cnt = extractCount(t, 1, 3);
        return {
          reply: `توسعه زیرساخت‌ها در حوزه اختیارات شماست نایب‌السلطنه! فرمان احداث ${cnt > 1 ? `${cnt} ` : ''}${def.name} به کارگران ابلاغ شد.`,
          verdict: 'APPROVED', domain: 'player', mood: 'خشنود', respectDelta: 2,
          reasoning: 'حوزه عمران و اقتصاد پایه در اختیار نایب‌السلطنه',
          kingBubble: `کارگران! ${def.name} بسازید!`,
          actions: [{ type: 'build', building: bId, count: cnt }],
          citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: `چشم! ابزار ساخت ${def.name} آماده است.` }],
          newPendingVeto: null,
          ...baseMeta,
        };
      }
    }
  }

  // 11) STRATEGIC FOCUS SHIFT
  if (/تمرکز|اولویت|راهبرد|استراتژی/.test(t)) {
    let focus: KingdomFocus = 'balanced';
    if (/اقتصاد|بازار|ثروت|غذا|طلا/.test(t)) focus = 'economy';
    else if (/ارتش|سپاه|نظامی|سرباز/.test(t)) focus = 'military';
    else if (/دفاع|حصار|دیوار|برج/.test(t)) focus = 'defense';
    else if (/زیبا|شکوه|باغ|رفاه|مذهبی|فرهنگ/.test(t)) focus = 'civic';
    return {
      reply: `هم‌رأی هستیم! از این لحظه معماران و استادکاران قلمرو با اولویت «${focus === 'economy' ? 'اقتصاد و رونق' : focus === 'military' ? 'تقویت سپاه' : focus === 'defense' ? 'حصارکشی و دفاع' : focus === 'civic' ? 'شکوه و رفاه شهری' : 'توسعه متوازن'}» پیش می‌روند.`,
      verdict: 'APPROVED', domain: 'shared', mood: 'مشتاق', respectDelta: 2,
      reasoning: 'هماهنگی راهبرد کلان میان پادشاه و نایب‌السلطنه',
      kingBubble: 'جهت حرکت شهر تعیین شد!',
      actions: [{ type: 'focus', focus }],
      citizens: [], newPendingVeto: null,
      ...baseMeta,
    };
  }

  // 12) GREETING / STATUS REPORT / GENERAL CONVERSATION
  if (/گزارش|وضعیت|آمار|چطوره|چه خبر|خزانه|حالت|اوضاع/.test(t)) {
    return {
      reply: `قلمرو در عصر «${snap.eraName}» آرام و پرجنب‌وجوش است: ${snap.pop} شهروند (ظرفیت ${snap.cap})، رضایت ${snap.popularity}٪، خزانه ${snap.gold} طلا، ${snap.wood} چوب، ${snap.stone} سنگ، ${snap.food} غذا و ${snap.army} نیروی محافظ. مالیات «${snap.taxName}» و جیره «${snap.rationName}» است. چه پیشنهادی دارید؟`,
      verdict: 'DISCUSS', domain: 'shared', mood: snap.popularity >= 65 ? 'خوشحال' : 'متفکر', respectDelta: 1,
      reasoning: 'گزارش رسمی دیوان سلطنتی',
      kingBubble: `همه‌چیز تحت نظر است (${snap.popularity}٪ رضایت).`,
      actions: [], citizens: [],
      ...baseMeta,
    };
  }

  if (/سلام|درود|خسته نباش|صبح بخیر|شب بخیر/.test(t)) {
    return {
      reply: `درود بر شما نایب‌السلطنه! نسیم واحه در این ${snap.dayPhase} دلپذیر است و ${snap.buildingsTotal} بنای شهرمان با همت مردم زنده است. در امور سپاه، حصار و اقتصاد فرمان شما نافذ است و در مالیات، جیره و جشن‌ها با منطق گفتگو می‌کنیم.`,
      verdict: 'DISCUSS', domain: 'shared', mood: 'خوشحال', respectDelta: 1,
      reasoning: 'خوشامدگویی دربار',
      kingBubble: 'درود بر نایب‌السلطنه!',
      actions: [], citizens: [],
      ...baseMeta,
    };
  }

  return {
    reply: `سخن شما را شنیدم نایب‌السلطنه. اکنون ${snap.gold} طلا، ${snap.food} غذا، ${snap.army} سرباز و ${snap.popularity}٪ رضایت داریم. اگر فرمان مشخصی درباره سپاه، دیوار، ساخت‌وساز یا تجارت دارید بفرمایید — یا اگر قصد تغییر مالیات، جیره یا برگزاری جشن را دارید با استدلالتان مرا قانع کنید!`,
    verdict: 'DISCUSS', domain: 'shared', mood: 'متفکر', respectDelta: 0,
    reasoning: 'آماده شنیدن پیشنهاد یا استدلال مشخص',
    kingBubble: 'پیشنهاد دقیقتان چیست؟',
    actions: [], citizens: [],
    ...baseMeta,
  };
}

function localFallbackPulse(snap: KingdomSnapshot, wantsProactive: boolean): BrainPulseResult {
  const kingPool = [
    snap.popularity >= 70 ? 'لبخند مردم، گنج من است.' : 'باید بیشتر مراقب حال مردم باشیم.',
    snap.buildingsTotal < 12 ? 'سنگ‌بنای شهری ماندگار نهاده شد.' : `${snap.buildingsTotal} بنا در قلب بیابان می‌درخشد!`,
    snap.wallsBuilt > 10 ? 'باروهای سنگی ابهت خاصی دارد.' : 'روزی دیوار سنگی دور شهر می‌کشیم.',
    snap.gold > 500 ? 'خزانه پربار است؛ وقت آبادی است!' : 'کاروان‌ها، بازار را رونق داده‌اند.',
    `این ${snap.dayPhase} در واحهٔ مرکزی زیباست.`,
    snap.food < 35 ? 'غله کم شده؛ به مزرعه نیاز داریم.' : 'بوی نان تازه به ارگ رسیده!',
  ];
  const workerPool = [
    'چه چوب محکمی برای سقف!', 'بوی نان تازه همه‌جا پیچیده!', 'آب واحه امروز خنک و زلاله.',
    'سنگ معدن آمادهٔ بارگیری است.', 'شهرمان هر روز زیباتر می‌شود!', 'این باغ سایه دلچسبی دارد.',
    'چکش‌ها را محکم‌تر بزنید!', 'محصول سیب امسال پربرکت است.',
  ];
  const soldierPool = [
    'جاده شمالی آرام و امن است.', 'پرچم قلمرو در باد می‌درخشد!', 'نگهبانی از ارگ افتخار من است.',
    'دروازه‌ها بازند؛ کاروان‌ها امن‌اند.', 'سلاح‌ها تیز و آماده رژه!',
  ];
  const merchantPool = [
    'قیمت گندم امروز مناسب است!', 'ابریشم و ادویه تازه رسید!', 'بازار مرکزی شلوغ و پررونق است.',
  ];

  let proactiveMessage: string | undefined;
  if (wantsProactive) {
    if (snap.food < 38) {
      proactiveMessage = `نایب‌السلطنه، ذخیرهٔ غذا به ${snap.food} واحد رسیده؛ مزرعه یا نانوایی دیگری بسازیم؟`;
    } else if (snap.pop >= snap.cap - 2) {
      proactiveMessage = `شهر رونق گرفته، اما خانه‌ها نزدیک به ظرفیت‌اند (${snap.pop}/${snap.cap}). چند خانهٔ تازه بسازیم؟`;
    } else if (snap.army < 8 && snap.buildingsTotal >= 12) {
      proactiveMessage = `شهر بزرگ شده، اما تنها ${snap.army} نگهبان داریم. چند کماندار و نیزه‌دار آموزش دهیم؟`;
    } else if (snap.wallsBuilt < 6 && snap.stone >= 70) {
      proactiveMessage = `در انبار ${snap.stone} واحد سنگ داریم؛ حصار سنگی دور ارگ بسازیم؟`;
    } else if (snap.gold >= 480 && snap.popularity < 72) {
      proactiveMessage = `خزانه ${snap.gold} طلا دارد و رضایت مردم ${snap.popularity}٪ است؛ شاید زمان جشن یا ساخت باغ باشد.`;
    } else {
      proactiveMessage = `گزارش کوتاه ${snap.dayPhase}: اکنون ${snap.pop} نفر در ${snap.eraName} زندگی می‌کنند و ${snap.buildingsTotal} بنا برپاست. چه برنامه‌ای برای گام بعدی دارید؟`;
    }
  }

  return {
    kingLine: pick(kingPool),
    citizens: [
      { role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: pick(workerPool) },
      Math.random() < 0.55
        ? { role: 'soldier', speaker: pick(CITIZEN_NAMES.soldier), text: pick(soldierPool) }
        : { role: 'merchant', speaker: pick(CITIZEN_NAMES.merchant), text: pick(merchantPool) },
    ],
    actions: [],
    proactiveMessage,
    mood: snap.popularity >= 72 ? 'خوشحال' : snap.food < 30 ? 'نگران' : 'خشنود',
    modelUsed: 'شورای داخلی',
    viaFallback: true,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
//  LOCAL TRIAGE & ADVISOR BRAIN — zero-token, deterministic, instant.
//  Greetings, status reports, thanks, and strategic advice never need the LLM:
//  local templates with live snapshot numbers are faster *and* more accurate.
//  Only genuinely open-ended negotiation falls through to the API.
// ═══════════════════════════════════════════════════════════════════════════

type TriageIntent = 'greeting' | 'status' | 'thanks' | 'bye' | 'advice' | 'help';

function triageIntent(txt: string): TriageIntent | null {
  const n = normalizeFa(txt);
  if (!n) return null;
  // greetings & small talk (must not swallow action requests like «سلام، مزرعه بساز»)
  if (/^(سلام|درود|صبح بخیر|صبح بخیر|روز بخیر|شب بخیر|عصر بخیر|اهل حال|احوال)/.test(n) && !/(بساز|کن|بیار|آموزش|تاج|مالیات|جیره|جشن|حصار|گسترش|خرید|فروش|استاستخدام|جذب)/.test(n)) return 'greeting';
  if (/^(وضعیت|گزارش|اوضاع|خبرها|چه خبر|احوال شهر|حال شهر|چطوریه شهر|اوضاع شهر)/.test(n) || /^(وضعیت|گزارش)?\s*شهر\s*(رو|را)?\s*(بگو|بده|بفرست)/.test(n)) return 'status';
  if (/^(ممنون|مرسی|دستت درد نکنه|دست مریزاد|خدا خیرت|خدا قوت|دمت گرم)/.test(n) && n.length < 46) return 'thanks';
  if (/^(بدرود|خداحافظ|فعلا|فعلاً)/.test(n) && n.length < 30) return 'bye';
  if (/(چه کنیم|چه کار کنیم|چی کار کنیم|چیکار کنیم|چیکار کنم|چه باید کرد|چیکار باید کرد|پیشنهاد چیه|پیشنهادتان چیه|پیشنهاد شما چیه|پیشنهاد شما چی|پیشنهاد شما چیست|چه پیشنهادی|چی پیشنهاد|چی کار بکنیم|رهنمود|راهنمایی|نصیحت|توصیه|مشورت|نظرتون چیه|نظر شما چیه|نظر شما چیست|برنامه برای شهر|برنامه توسعه)/.test(n) &&
      !/(بساز|ببر|بیار|بفرست|بزن|بردار|آموزش بد|استخدام|سفارش)/.test(n)) return 'advice';
  if (/^(کمک|راهنما|چه بلد هستی|چه می(تون|تونی)ی|چیکار بلدی)/.test(n) || n === 'راهنما') return 'help';
  return null;
}

interface AdvisorRec { score: number; text: string }

/** Senior-advisor utility scoring over the real kingdom snapshot (crisis-first). */
function advise(snap: KingdomSnapshot): AdvisorRec[] {
  const recs: AdvisorRec[] = [];
  if (snap.food < 30) recs.push({ score: 100, text: `غذا به ${snap.food} واحد رسیده؛ برای حفظ رضایت مردم، مزرعه و نانوایی بسازیم.` });
  else if (snap.food < 55) recs.push({ score: 58, text: `ذخیرهٔ غذا ${snap.food} واحد است و رو به کاهش؛ مزرعه یا باغ سیب دیگری بسازیم.` });
  if (snap.pop >= snap.cap - 2) recs.push({ score: 92, text: `خانه‌ها پر شده‌اند (${snap.pop}/${snap.cap}) — چند خانه روستایی بسازید تا مردم تازه‌وارد بی‌سرپناه نمانند.` });
  if (snap.army < 8 && snap.buildingsTotal >= 12) recs.push({ score: 70, text: `تنها ${snap.army} نگهبان مسلح داریم؛ دو نیزه‌دار و دو کماندار آموزش دهیم؟` });
  if (snap.wallsBuilt < 10 && (snap.stone >= 60)) recs.push({ score: 66, text: `در انبار ${snap.stone} سنگ داریم؛ چند بخش حصار دور ارگ بسازیم؟` });
  if (snap.popularity < 55 && snap.gold >= 180) recs.push({ score: 74, text: `رضایت مردم ${snap.popularity}٪ است؛ جشن ۹۰ طلایی یا یک پله کاهش مالیات می‌تواند کمک کند.` });
  if (snap.idlePeasants >= 6) recs.push({ score: 48, text: `${snap.idlePeasants} شهروند بیکارند؛ با ساخت معدن یا مزرعه کار ایجاد کنیم.` });
  if (snap.gold >= 500 && snap.territory < 44) recs.push({ score: 38, text: `خزانه ${snap.gold} طلا دارد و قلمرو کوچک است؛ گسترش مرز یا ساخت بازار سودآور است.` });
  if (snap.ale === 0 && snap.gold > 120 && snap.popularity < 70) recs.push({ score: 34, text: `«خانه تیزاب» با نوشیدنی، رضایت مردم و درآمد طلا را بالا می‌برد.` });
  if (!recs.length) {
    recs.push({ score: 30, text: `قلمرو پایدار است (خزانه ${snap.gold} طلا، سپاه ${snap.army}، رضایت ${snap.popularity}٪)؛ توسعه متوازن: یک بنای اقتصادی تا یک بنای دفاعی.` });
  }
  // Guarantee a ranked shortlist of at least two — the player always hears both the
  // urgent fix and a long-term move (never a single-option dead end).
  if (recs.length < 2) {
    recs.push({ score: 12, text: `برای پایداری بلندمدت، یک گام «توسعه متوازن» بردارید — مثلاً آسیاب/نانوایی تازه یا انبار غله.` });
  }
  if (recs.length < 2) {
    recs.push({ score: 8, text: `دیپلماسی هم کم‌هزینه است: پیمان تجاری با ${snap.gold >= 100 ? 'یک هدیه ۱۰۰ طلایی' : 'صلح و گفت‌وگو'} می‌تواند درآمد کاروان‌ها را فعال کند.` });
  }
  return recs.sort((a, b) => b.score - a.score).slice(0, 3);
}

/** Build an instant local reply for triage intents. Returns null if text isn't triageable. */
function triageReply(text: string, snap: KingdomSnapshot, pendingVeto: PendingVeto | null): BrainReplyResult | null {
  const intent = triageIntent(text);
  if (!intent) return null;
  const vetoReminder = pendingVeto ? ` نکته: وتوی بازِ «${pendingVeto.topic}» همچنان منتظر نظر شماست.` : '';
  const baseMeta = { modelUsed: 'داخلی-آنی', viaFallback: true } as const;
  const common = {
    verdict: 'DISCUSS' as Verdict, domain: 'shared' as PowerDomain,
    mood: snap.popularity >= 65 ? 'خشنود' as KingMood : snap.food < 30 ? 'نگران' as KingMood : 'متفکر' as KingMood,
    respectDelta: 0, actions: [] as KingdomAction[],
    ...baseMeta,
  };

  if (intent === 'greeting') {
    const salam = snap.dayPhase === 'شب ستاره‌ای' ? 'شبتان بخیر' : snap.dayPhase === 'بامداد' ? 'صبحتان بخیر' : 'روزتان بخیر';
    const honor = pendingVeto ? '' : '';
    return {
      ...common,
      mood: 'خشنود',
      reply: `${salam} نایب‌السلطنه! به ایوان ارگ خوش آمدید. امروز ${snap.pop} شهروند در ${snap.eraName} مشغول آبادانی‌اند و خزانه ${snap.gold} طلا دارد. فرمان شما چیست؟${honor}${vetoReminder}`,
      reasoning: 'احوالپرسی بدون نیاز به API',
      kingBubble: 'خوش آمدید نایب‌السلطنه!',
      citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: 'نایب‌السلطنه آمد!' }],
      newPendingVeto: undefined,
    };
  }
  if (intent === 'status') {
    return {
      ...common,
      reply: `گزارش ${snap.dayPhase} ${snap.eraName}: سپاه ${snap.army} تن رزم‌دیده، رضایت مردم ${snap.popularity}٪، غذا ${snap.food} واحد، خزانه ${snap.gold} طلا، ${snap.buildingsTotal} بنا و ${snap.wallsBuilt} قطعه دیوار سنگی. چه فرمان دیگری دارید؟${vetoReminder}`,
      reasoning: 'گزارش وضعیت با اعداد واقعی',
      kingBubble: 'به گزارش گوش فرا دهید!',
      citizens: [{ role: 'merchant', speaker: pick(CITIZEN_NAMES.merchant), text: 'شاه گزارش می‌خواهد!' }],
      newPendingVeto: undefined,
    };
  }
  if (intent === 'thanks') {
    return {
      ...common,
      mood: 'خوشحال',
      reply: `اختیار دارید نایب‌السلطنه؛ آبادانی این قلمرو حاصل همکاری ماست. من و مردم پشتیبان شماییم.${vetoReminder}`,
      reasoning: 'تشکر محترمانه',
      kingBubble: 'همیشه در خدمت قلمرو!',
      citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: 'نایب‌السلطنه آدمِ خودمان است.' }],
      newPendingVeto: undefined,
    };
  }
  if (intent === 'bye') {
    return {
      ...common,
      mood: 'متفکر',
      reply: `تا دیدار بعد، نایب‌السلطنه! دروازه‌های ارگ به روی شما باز است؛ به امید روزهای آباد.${vetoReminder}`,
      reasoning: 'بدرود',
      kingBubble: 'بدرود نایب‌السلطنه!',
      citizens: [{ role: 'soldier', speaker: pick(CITIZEN_NAMES.soldier), text: 'بدرود و پیروز باد!' }],
      newPendingVeto: undefined,
    };
  }
  if (intent === 'help') {
    return {
      ...common,
      reply: `به فرمان من اختیار دارید: ساخت («۳ مزرعه بساز»)، آموزش و رژه سپاه («۲ کماندار بده»، «رژه»)، تجارت («۲۰ گندم بفروش»)، گسترش مرز («مرز را ببر بالا») و حصار («۶ برج بسازند»). مالیات، جیره و جشن هم حوزه تاج‌وتخت است اما با استدلال و معامله می‌توانم قانع شوم. هر فرمان را با دلیل بدهید — قوی‌تر قبولش می‌کنم!${vetoReminder}`,
      reasoning: 'راهنمای اختیارات',
      kingBubble: 'اختیاراتت را بشناس!',
      citizens: [],
      newPendingVeto: undefined,
    };
  }
  // advice — senior advisor utility ranking
  const recs = advise(snap);
  const lines = recs.map((r, i) => `${i + 1}) ${r.text}`).join(' ');
  return {
    ...common,
    mood: snap.food < 30 ? 'نگران' : 'خشنود',
    reply: `نبض قلمرو را سنجیدم؛ اولویت‌ها این‌هاست: ${lines} پیشنهاد نخست را انتخاب کنید تا اجرا شود.${vetoReminder}`,
    reasoning: 'رتبه‌بندی مشاور-اقتصادشناس بر اساس آمار زنده',
    kingBubble: 'اولویت‌ها را بشنی!',
    citizens: [{ role: 'merchant', speaker: pick(CITIZEN_NAMES.merchant), text: 'شاه می‌خواهد مشورت دهد.' }],
    newPendingVeto: undefined,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
//  MAIN KING BRAIN CLASS (LaLaMoz AI gateway + Memory + Veto State + Token Economy)
// ═══════════════════════════════════════════════════════════════════════════

export interface BrainTokenStats {
  apiCalls: number;
  promptTokens: number;
  completionTokens: number;
  localReplies: number;   // triage + local fallback replies served with zero API tokens
  pulsesSkipped: number;  // world unchanged → chatter served locally, no API call
  triaged: number;        // intents handled by the instant local triage brain
}

export function emptyTokenStats(): BrainTokenStats {
  return { apiCalls: 0, promptTokens: 0, completionTokens: 0, localReplies: 0, pulsesSkipped: 0, triaged: 0 };
}


export class KingBrain {
  config: BrainConfig;
  messages: ChatMessage[] = [];
  respect = 56; // 0..100 co-regent influence/respect with King
  mood: KingMood = 'خشنود';
  pendingVeto: PendingVeto | null = null;
  approvedCount = 0;
  vetoedCount = 0;
  overturnedCount = 0;
  unread = 1;
  apiMode: ApiMode = 'idle';
  activeModel = DEFAULT_COARENA_MODEL;
  lastError = '';
  stats: BrainTokenStats = emptyTokenStats();
  private lastPulseFingerprint = '';
  private consecutiveFails = 0;
  private retryAfterMs = 0;
  private inflight = false;

  constructor(cfg?: Partial<BrainConfig>) {
    this.config = {
      endpoint: cfg?.endpoint || DEFAULT_COARENA_URL,
      apiKey: cfg?.apiKey || '',
      model: cfg?.model || DEFAULT_COARENA_MODEL,
      aiEnabled: cfg?.aiEnabled ?? true,
    };
    this.seedWelcome();
  }

  seedWelcome() {
    this.messages = [{
      id: 'welcome-0',
      role: 'king',
      text: 'درود بر شما نایب‌السلطنه! من سلطان فرهاد شاه هستم. مردم ما به‌طور خودکار در قلب این واحه شهر را می‌سازند. طبق میثاق دوقدرتی، امور سپاه، حصار و اقتصاد پایه در اختیار شماست؛ و مالیات، جیره و جشن‌ها با رأی و حق وتوی من. هر فرمانی دارید بفرمایید — اگر وتو کردم، با منطق قانعم کنید!',
      time: 0,
      verdict: 'PROACTIVE',
      domain: 'shared',
      reasoning: 'آغاز حکومت مشترک در قلمرو خورشید',
    }];
    this.unread = 1;
  }

  updateConfig(patch: Partial<BrainConfig>) {
    this.config = { ...this.config, ...patch };
    this.consecutiveFails = 0;
    this.retryAfterMs = 0;
  }

  markRead() { this.unread = 0; }

  private async callCoarena(
    messages: { role: 'system' | 'user' | 'assistant'; content: string }[],
    maxTokens = 520,
    temperature = 0.72,
    isPulse = false,
  ): Promise<{ content: string; model: string } | null> {
    // پروکسی هم‌مبدأ بدون کلید کار کار می‌کند (کلید سرور سمت backend اضافه می‌شود)؛
    // کلید شخصی فقط وقتی در تنظیمات دستی وارد شده باشد به عنوان Bearer می‌رود.
    if (!this.config.aiEnabled) return null;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.lastError = 'حالت آفلاین';
      this.apiMode = 'fallback';
      return null;
    }
    if (isPulse && Date.now() < this.retryAfterMs) return null;

    const candidates = [
      this.config.model || DEFAULT_COARENA_MODEL,
      ...FALLBACK_MODELS.filter((m) => m !== this.config.model),
    ];
    // Token telemetry: estimate wire size of the whole request (Persian ≈ 1.7 chars/token)
    const promptTokens = messages.reduce((acc, m) => acc + estimateTokens(m.content), 0);

    for (let ci = 0; ci < candidates.length; ci++) {
      const model = candidates[ci];
      const ctrl = new AbortController();
      const timeoutMs = isPulse ? 11000 : ci === 0 ? 14000 : 9500;
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const personalKey = this.config.apiKey.trim();
        const csrf = await ensureCsrfToken();
        const res = await fetch(this.config.endpoint || DEFAULT_COARENA_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(personalKey ? { Authorization: `Bearer ${personalKey}` } : {}),
            ...(csrf ? { 'X-CSRFToken': csrf } : {}),
          },
          body: JSON.stringify({
            model,
            messages,
            temperature,
            max_tokens: maxTokens,
            // کش سرور: برچسبِ معنایی + اثرِ پرامپت سیستم (جهان)؛ بدنه را خودِ سرور
            // هش می‌کند ⇒ هر تغییر پیام = کلید جدید و پاسخ هیچ‌وقت کهنه نمی‌شود.
            cache_key: `crusader3|${isPulse ? 'pulse' : 'chat'}|${fnv1a(messages[0]?.content || '')}`,
          }),
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        if (!res.ok) {
          this.lastError = `HTTP ${res.status}`;
          if (res.status === 401 || res.status === 403) break;
          continue; // try next fallback candidate on 429/404/5xx
        }
        const data = await res.json();
        const content = data?.choices?.[0]?.message?.content;
        if (typeof content === 'string' && content.trim()) {
          const used = String(data?.model || res.headers.get('x-coarena-model') || model);
          this.activeModel = used;
          this.apiMode = 'live';
          this.consecutiveFails = 0;
          this.retryAfterMs = 0;
          this.lastError = '';
          this.stats.apiCalls++;
          this.stats.promptTokens += promptTokens;
          this.stats.completionTokens += estimateTokens(content);
          return { content, model: used };
        }
      } catch (err: any) {
        clearTimeout(timer);
        this.lastError = err?.name === 'AbortError' ? 'پاسخ‌گویی طولانی شد' : 'محدودیت شبکه/CORS';
        break; // network/CORS error affects all models on same host
      }
    }

    this.consecutiveFails++;
    // Cool down autonomous pulses if CORS/offline, while user chat still attempts fresh check every 45s
    this.retryAfterMs = Date.now() + Math.min(180_000, 30_000 * this.consecutiveFails);
    this.apiMode = 'fallback';
    return null;
  }

  /** Immediately append the player's outgoing message so UI renders it at 0ms latency. */
  pushPlayerMessage(text: string, simTime: number): ChatMessage {
    const clean = text.trim();
    const playerMsg: ChatMessage = {
      id: `p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'player',
      text: clean,
      time: simTime,
    };
    this.messages.push(playerMsg);
    if (this.messages.length > 60) this.messages.shift();
    return playerMsg;
  }

  /** Send a player proposal, question, or counter-argument to the AI King. */
  async sendPlayerMessage(text: string, snap: KingdomSnapshot, simTime: number, alreadyAppended = false): Promise<BrainReplyResult> {
    const clean = text.trim();
    if (!alreadyAppended) {
      this.pushPlayerMessage(clean, simTime);
    }

    this.apiMode = 'thinking';

    // ── Zero-token instant triage brain: greetings / status / thanks / advice / help ──
    // Never calls the API. Skipped for hard negotiation while a veto debate is open
    // (only safe conversational intents pass through, each with a veto reminder).
    const triaged = triageReply(clean, snap, this.pendingVeto);
    if (triaged) {
      const isAdvice = triageIntent(clean) === 'advice';
      if (!this.pendingVeto || !isAdvice) {
        this.stats.triaged++;
        this.stats.localReplies++;
        this.mood = triaged.mood;
        this.apiMode = 'fallback';
        return triaged;
      }
    }

    const history = this.messages
      .slice(-7, -1) // short memory window: recent turns carry the context (~55% fewer history tokens)
      .filter((m) => m.role === 'player' || m.role === 'king')
      .map((m) => ({
        role: (m.role === 'player' ? 'user' : 'assistant') as 'user' | 'assistant',
        content: m.role === 'king' ? m.text.slice(0, 140) : m.text.slice(0, 140), // verdict tags dropped; bodies capped
      }));

    const sys = buildChatSystemPrompt(snap, this.respect, this.mood, this.pendingVeto);
    const raw = await this.callCoarena(
      [{ role: 'system', content: sys }, ...history, { role: 'user', content: clean.slice(0, 220) }],
      340,
      0.72,
      false,
    );

    let result: BrainReplyResult | null = null;
    const playerAcceptedVeto = Boolean(this.pendingVeto && isAcceptingVeto(clean));
    if (raw) {
      const parsed = extractJSON(raw.content);
      if (parsed && typeof parsed.reply === 'string' && parsed.reply.trim()) {
        let verdict: Verdict =
          parsed.verdict === 'APPROVED' || parsed.verdict === 'VETOED' || parsed.verdict === 'COMPROMISE' || parsed.verdict === 'DISCUSS'
            ? parsed.verdict
            : 'DISCUSS';
        const domain: PowerDomain =
          parsed.domain === 'player' || parsed.domain === 'king' || parsed.domain === 'shared'
            ? parsed.domain
            : 'shared';
        let actions = verdict === 'APPROVED' || verdict === 'COMPROMISE' ? sanitizeActions(parsed.actions) : [];
        let respectDelta = Math.max(-8, Math.min(10, Math.round(Number(parsed.respectDelta) || 0)));
        const vetoAccepted = Boolean(
          this.pendingVeto &&
          (parsed.vetoAccepted === true || (playerAcceptedVeto && !parsed.vetoOverturned && actions.length === 0)),
        );
        const actionMatchesVeto = Boolean(
          this.pendingVeto?.requestedAction &&
          actions.some((a) => a.type === this.pendingVeto!.requestedAction!.type),
        );
        const vetoOverturned = Boolean(
          !vetoAccepted &&
          this.pendingVeto &&
          (verdict === 'APPROVED' || verdict === 'COMPROMISE') &&
          (parsed.vetoOverturned === true || actionMatchesVeto || (hasStrongLogic(clean).score >= 2 && domain === 'king')),
        );
        let reasoning = typeof parsed.reasoning === 'string' ? parsed.reasoning.trim().slice(0, 120) : undefined;
        let newPendingVeto: PendingVeto | null | undefined = undefined;
        if (vetoAccepted) {
          // Player accepted/withdrew the King's veto — ALWAYS clear pendingVeto and never double-count VETOED!
          if (verdict === 'VETOED') verdict = 'DISCUSS';
          actions = [];
          respectDelta = Math.max(3, respectDelta);
          if (!reasoning) reasoning = 'پذیرش محترمانه وتو (+۴ احترام)';
          newPendingVeto = null;
        } else if (verdict === 'VETOED') {
          const inferred = inferActionFromText(clean, snap);
          const sameDebate = Boolean(this.pendingVeto && (!inferred || inferred.type === this.pendingVeto.requestedAction?.type));
          newPendingVeto = {
            topic: String(parsed.vetoTopic || (sameDebate ? this.pendingVeto?.topic : '') || clean.slice(0, 42)),
            proposalText: sameDebate && this.pendingVeto ? this.pendingVeto.proposalText : clean,
            requestedAction: inferred ?? (sameDebate ? this.pendingVeto?.requestedAction ?? null : null),
            reason: String(parsed.reasoning || (sameDebate ? this.pendingVeto?.reason : '') || 'وتوی تاج‌وتخت'),
            askedAt: Date.now(),
            attempts: this.pendingVeto ? this.pendingVeto.attempts + 1 : 0,
          };
        } else if (vetoOverturned) {
          newPendingVeto = null;
        }
        result = {
          reply: parsed.reply.trim(),
          verdict,
          domain,
          mood: clampMood(parsed.mood, vetoAccepted ? 'خوشحال' : this.mood),
          respectDelta,
          reasoning,
          vetoOverturned,
          vetoAccepted,
          kingBubble: typeof parsed.kingBubble === 'string' ? parsed.kingBubble.trim().slice(0, 62) : undefined,
          actions,
          citizens: toCitizenLines(parsed.citizens),
          newPendingVeto,
          modelUsed: raw.model,
          viaFallback: false,
        };
      }
    }

    if (!result) {
      result = localFallbackReply(clean, snap, this.respect, this.pendingVeto);
      this.stats.localReplies++;
    }

    // Apply internal political state
    this.respect = Math.max(0, Math.min(100, this.respect + result.respectDelta));
    this.mood = result.mood;
    if (result.newPendingVeto !== undefined) this.pendingVeto = result.newPendingVeto;
    if (result.verdict === 'APPROVED' || result.verdict === 'COMPROMISE') this.approvedCount++;
    if (result.verdict === 'VETOED') this.vetoedCount++;
    if (result.vetoOverturned) this.overturnedCount++;

    return result;
  }

  recordKingReply(result: BrainReplyResult, executed: ExecutedAction[], simTime: number, chatIsOpen: boolean): ChatMessage {
    const msg: ChatMessage = {
      id: `k-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'king',
      text: result.reply,
      time: simTime,
      verdict: result.verdict,
      domain: result.domain,
      reasoning: result.reasoning,
      actions: executed.length ? executed : undefined,
      vetoOverturned: result.vetoOverturned,
      vetoAccepted: result.vetoAccepted,
      respectDelta: result.respectDelta,
      modelUsed: result.modelUsed,
      viaFallback: result.viaFallback,
    };
    this.messages.push(msg);
    if (this.messages.length > 60) this.messages.shift();
    if (!chatIsOpen) this.unread = Math.min(9, this.unread + 1);
    return msg;
  }

  recordProactive(text: string, simTime: number, modelUsed: string, viaFallback: boolean, chatIsOpen: boolean) {
    const msg: ChatMessage = {
      id: `pro-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'king',
      text,
      time: simTime,
      verdict: 'PROACTIVE',
      domain: 'shared',
      modelUsed,
      viaFallback,
    };
    this.messages.push(msg);
    if (this.messages.length > 60) this.messages.shift();
    if (!chatIsOpen) this.unread = Math.min(9, this.unread + 1);
  }

  /** Periodic autonomous pulse giving the King & citizens live AI thoughts and rare organic decrees. */
  async autonomousPulse(snap: KingdomSnapshot, wantsProactive: boolean): Promise<BrainPulseResult | null> {
    if (this.inflight) return null;
    // Zero-token world-state gate: if nothing material changed since the last pulse,
    // serve the living-chatter locally instead of calling the API for the same world.
    const fp = snapshotFingerprint(snap);
    if (fp === this.lastPulseFingerprint) {
      this.stats.pulsesSkipped++;
      this.stats.localReplies++;
      const fb = localFallbackPulse(snap, wantsProactive);
      if (fb.mood) this.mood = fb.mood;
      return fb;
    }
    this.lastPulseFingerprint = fp;
    this.inflight = true;
    try {
      const prompt = buildPulsePrompt(snap, this.respect, this.mood, wantsProactive);
      const raw = await this.callCoarena(
        [{ role: 'system', content: 'خروجی را فقط JSON معتبر و کوتاه به فارسی برگردان.' }, { role: 'user', content: prompt }],
        170,
        0.85,
        true,
      );
      if (raw) {
        const parsed = extractJSON(raw.content);
        if (parsed && typeof parsed === 'object') {
          const mood = clampMood(parsed.mood, this.mood);
          this.mood = mood;
          return {
            kingLine: typeof parsed.kingLine === 'string' ? parsed.kingLine.trim().slice(0, 64) : undefined,
            citizens: toCitizenLines(parsed.citizens),
            actions: sanitizeActions(parsed.actions).slice(0, 1),
            proactiveMessage: wantsProactive && typeof parsed.proactiveMessage === 'string' && parsed.proactiveMessage.trim().length > 10
              ? parsed.proactiveMessage.trim().slice(0, 220)
              : undefined,
            mood,
            modelUsed: raw.model,
            viaFallback: false,
          };
        }
      }
      const fb = localFallbackPulse(snap, wantsProactive);
      if (fb.mood) this.mood = fb.mood;
      this.stats.localReplies++;
      return fb;
    } finally {
      this.inflight = false;
    }
  }

  /** Contextual quick-prompt chips that immediately demonstrate equal power + veto & persuasion! */
  getSuggestedPrompts(snap: KingdomSnapshot): SuggestedPrompt[] {
    if (this.pendingVeto) {
      return [
        {
          icon: 'brain',
          label: 'استدلال + جیره جبرانی',
          text: `مالیات و خزانه برای رشد شهر ضروری است؛ این تصمیم را موقت اجرا کنیم و در عوض جیره مردم را بیشتر کنیم تا رضایتشان حفظ شود.`,
          tag: 'logic',
        },
        {
          icon: 'party',
          label: 'مصالحه با جشن سلطنتی',
          text: `قبول دارم نباید به مردم فشار بیاید؛ به‌شرطی اجرا کنیم که در کنارش یک جشن سلطنتی بگیریم تا روحیه شهر بالا برود.`,
          tag: 'logic',
        },
        {
          icon: 'chart',
          label: 'دلیل اقتصادی',
          text: `الان ${snap.gold} طلا داریم و برای ساخت حصار، سربازخانه و رونق بازار به درآمد پایدار نیاز داریم؛ در نتیجه این گام به سود آینده مردم است.`,
          tag: 'logic',
        },
        {
          icon: 'handshake',
          label: 'پذیرش وتوی شاه',
          text: 'درست می‌فرمایید، حق با شماست. از این پیشنهاد صرف‌نظر می‌کنم.',
          tag: 'king',
        },
      ];
    }
    const list: SuggestedPrompt[] = [
      { icon: 'swords', label: 'اعزام ۳ کماندار', text: '۳ کماندار جدید آموزش بده تا از دروازه‌ها و شهر محافظت کنند.', tag: 'player' },
      { icon: 'scale', label: 'افزایش مالیات (آزمون وتو)', text: 'مالیات مردم را زیاد کن تا خزانه سریع‌تر پر شود.', tag: 'king' },
      { icon: 'castle', label: 'حصارکشی دژ', text: '۱۰ بخش دیوار سنگی و برج دور قلعه مرکزی بساز.', tag: 'player' },
      { icon: 'party', label: 'جشن سلطنتی', text: 'یک جشن بزرگ سلطنتی در میدان مرکزی برگزار کن تا مردم شاد شوند.', tag: 'king' },
      { icon: 'wheat', label: 'کاهش جیره (آزمون وتو)', text: 'جیره غذایی مردم را کم کن تا در انبار صرفه‌جویی شود.', tag: 'king' },
      { icon: 'trumpet', label: 'رژه سپاه', text: 'دستور رژه سلطنتی سپاه در میدان مرکزی را بده.', tag: 'player' },
      { icon: 'scroll', label: 'گزارش قلمرو', text: 'گزارش کاملی از وضعیت قلمرو، خزانه و حال مردم بده.', tag: 'logic' },
    ];
    return list.slice(0, 5);
  }

  toJSON(): BrainSerialized {
    return {
      messages: this.messages.slice(-40),
      respect: this.respect,
      mood: this.mood,
      pendingVeto: this.pendingVeto,
      approvedCount: this.approvedCount,
      vetoedCount: this.vetoedCount,
      overturnedCount: this.overturnedCount,
      unread: this.unread,
      tokenStats: { ...this.stats },
    };
  }

  /** Human-readable token-economy report (shown in the تنظیمات هوش مصنوعی panel). */
  tokenReport(): string {
    const t = this.stats;
    const used = t.promptTokens + t.completionTokens;
    if (t.apiCalls === 0) return `هنوز فراخوانی API نزده‌ایم — ${t.localReplies} پاسخ آفلاین/آنی آماده شد (۰ توکن).`;
    return `${used.toLocaleString('fa-IR')} توکن در ${t.apiCalls} فراخوان API مصرف شد · ${t.localReplies} پاسخ آفلاین · ${t.pulsesSkipped} گفتگو بدون تغییر جهان رد شد.`;
  }

  fromJSON(data?: Partial<BrainSerialized>) {
    if (!data) return;
    if (Array.isArray(data.messages) && data.messages.length) {
      const stripEmoji = (s: unknown) =>
        typeof s === 'string'
          ? s.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, '').replace(/\s{2,}/g, ' ').trim()
          : '';
      const valid = data.messages
        .slice(-40)
        .filter((m): m is ChatMessage => !!m && typeof m === 'object' && (m.role === 'king' || m.role === 'player' || m.role === 'system') && typeof m.text === 'string' && m.text.trim().length > 0)
        .map((m) => ({
          ...m,
          text: stripEmoji(m.text) || m.text.trim(),
          reasoning: m.reasoning ? stripEmoji(m.reasoning) : undefined,
        }));
      if (valid.length) this.messages = valid;
    }
    if (typeof data.respect === 'number' && Number.isFinite(data.respect)) this.respect = Math.max(0, Math.min(100, data.respect));
    if (data.mood && VALID_MOODS.includes(data.mood)) this.mood = data.mood;
    this.pendingVeto = data.pendingVeto ?? null;
    this.approvedCount = Number.isFinite(data.approvedCount) ? Math.max(0, data.approvedCount!) : 0;
    this.vetoedCount = Number.isFinite(data.vetoedCount) ? Math.max(0, data.vetoedCount!) : 0;
    this.overturnedCount = Number.isFinite(data.overturnedCount) ? Math.max(0, data.overturnedCount!) : 0;
    this.unread = Number.isFinite(data.unread) ? Math.max(0, data.unread!) : 0;
    if (data.tokenStats && typeof data.tokenStats === 'object') {
      const s = data.tokenStats;
      this.stats = {
        apiCalls: Math.max(0, Number(s.apiCalls) || 0),
        promptTokens: Math.max(0, Number(s.promptTokens) || 0),
        completionTokens: Math.max(0, Number(s.completionTokens) || 0),
        localReplies: Math.max(0, Number(s.localReplies) || 0),
        pulsesSkipped: Math.max(0, Number(s.pulsesSkipped) || 0),
        triaged: Math.max(0, Number(s.triaged) || 0),
      };
    }
  }
}
