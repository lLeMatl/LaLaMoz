// LaLaMoz Crusader — static game data (Persian RTL strings, balanced Stronghold Crusader economy & combat tables)

export const RES = [
  'wood', 'stone', 'iron', 'gold',
  'wheat', 'flour', 'bread', 'meat', 'milk', 'apples', 'cheese', 'water',
  'hops', 'ale',
  'weapons', 'armor', 'pigs',
] as const;
export type Res = (typeof RES)[number];
export type Stock = Record<Res, number>;
export type Cost = Partial<Record<Res, number>>;

export const RES_INFO: Record<Res, { name: string; icon: string; food?: boolean; base: number; group: 'raw' | 'food' | 'mil' | 'lux' }> = {
  wood: { name: 'چوب', icon: '🪵', base: 3, group: 'raw' },
  stone: { name: 'سنگ', icon: '🪨', base: 5, group: 'raw' },
  iron: { name: 'آهن', icon: '⛏️', base: 8, group: 'raw' },
  gold: { name: 'طلا', icon: '🪙', base: 1, group: 'raw' },
  wheat: { name: 'گندم', icon: '🌾', base: 2, group: 'raw' },
  flour: { name: 'آرد', icon: '🥣', base: 3, group: 'raw' },
  bread: { name: 'نان', icon: '🍞', food: true, base: 4, group: 'food' },
  meat: { name: 'گوشت', icon: '🥩', food: true, base: 6, group: 'food' },
  milk: { name: 'شیر', icon: '🥛', food: true, base: 3, group: 'food' },
  apples: { name: 'سیب', icon: '🍎', food: true, base: 3, group: 'food' },
  cheese: { name: 'پنیر', icon: '🧀', food: true, base: 5, group: 'food' },
  water: { name: 'آب', icon: '💧', base: 1, group: 'food' },
  hops: { name: 'رازک', icon: '🌿', base: 3, group: 'lux' },
  ale: { name: 'نوشیدنی', icon: '🏺', base: 6, group: 'lux' },
  weapons: { name: 'سلاح', icon: '⚔️', base: 14, group: 'mil' },
  armor: { name: 'زره', icon: '🛡️', base: 18, group: 'mil' },
  pigs: { name: 'دام', icon: '🐖', base: 4, group: 'raw' },
};
export const FOODS: Res[] = RES.filter((r) => RES_INFO[r].food);
export const emptyStock = (): Stock => Object.fromEntries(RES.map((r) => [r, 0])) as Stock;

export enum T { Sand, Scrub, Grass, Fertile, Rock, Cliff, Water, Iron }
export const TILE_NAMES = ['شن', 'خاک', 'چمن', 'زمین حاصلخیز', 'سنگ', 'صخره', 'آب', 'سنگ آهن'];
export const TILE_FILES = ['sand', 'scrub', 'grass', 'grass_dark', 'rock', 'cliff', 'marsh', 'iron'];
export const FERTILITY = [0.15, 0.5, 0.85, 1.0, 0, 0, 0, 0];

export type BCat = 'castle' | 'economy' | 'food' | 'civic' | 'military';
export type BKind = 'keep' | 'wall' | 'gate' | 'bridge' | 'moat' | 'trap' | 'pitch' | 'stairs' | 'tower' | 'house' | 'prod' | 'store' | 'market' | 'civic' | 'military';

export interface BDef {
  id: string; name: string; model: string; modelAlt?: string; fp: [number, number]; cost: Cost; hp: number;
  cat: BCat; kind: BKind; workers: number; buildTime: number; desc: string;
  recipe?: { inp?: Cost; out: Cost; time: number; site?: 'trees' | 'rock' | 'iron' | 'fertile'; yield?: boolean };
  housing?: number; pop?: number; store?: 'food' | 'goods' | 'armoury' | 'all'; cap?: number; prio?: number;
  atk?: { dmg: number; range: number; rate: number; n?: number };
  train?: string[]; flag?: number; smoke?: number;
  oilBoost?: number; lineBuild?: boolean;
}

const c = (o: Cost): Cost => o;

export const BUILDINGS: Record<string, BDef> = {
  // ── قلعه و دفاع ──
  keep: {
    id: 'keep', name: 'قلعه مرکزی', model: 'keep', fp: [3, 3], cost: {}, hp: 4200,
    cat: 'castle', kind: 'keep', workers: 0, buildTime: 1, housing: 14, store: 'all', cap: 240, flag: 3.4,
    atk: { dmg: 10, range: 9, rate: 1.8 },
    desc: 'مرکز حکومت، انبار اصلی و محل ورود شهروندان. دارای تیرانداز دفاعی.',
  },
  wall: {
    id: 'wall', name: 'دیوار سنگی', model: 'wall', fp: [1, 1], cost: c({ stone: 2 }), hp: 480,
    cat: 'castle', kind: 'wall', workers: 0, buildTime: 3, lineBuild: true,
    desc: 'مسیر دشمن را مسدود می‌کند. برای ساخت ردیفی بکشید.',
  },
  stairs: {
    id: 'stairs', name: 'پله سنگی', model: 'stairs', fp: [1, 1], cost: c({ stone: 3 }), hp: 280,
    cat: 'castle', kind: 'stairs', workers: 0, buildTime: 3,
    desc: 'دسترسی سنگی کنار دیوار و برج‌ها.',
  },
  gate: {
    id: 'gate', name: 'دروازه', model: 'gatehouse', modelAlt: 'gatehouse_shut', fp: [2, 2], cost: c({ stone: 18, wood: 10 }), hp: 1400,
    cat: 'castle', kind: 'gate', workers: 0, buildTime: 11, flag: 1.9,
    desc: 'عبور آزاد برای شما؛ با نزدیک شدن دشمن بسته می‌شود.',
  },
  drawbridge: {
    id: 'drawbridge', name: 'پل متحرک', model: 'drawbridge', modelAlt: 'drawbridge_raised', fp: [1, 1], cost: c({ wood: 14, stone: 4 }), hp: 520,
    cat: 'castle', kind: 'bridge', workers: 0, buildTime: 6,
    desc: 'روی خندق قرار می‌گیرد و هنگام حمله بالا می‌رود.',
  },
  moat: {
    id: 'moat', name: 'خندق', model: 'moat', fp: [1, 1], cost: c({ gold: 3 }), hp: 100,
    cat: 'castle', kind: 'moat', workers: 0, buildTime: 2, lineBuild: true,
    desc: 'مانع عبور همه نیروها. با پل متحرک از روی آن عبور کنید.',
  },
  killingpit: {
    id: 'killingpit', name: 'چاله تله', model: 'killing_pit', fp: [1, 1], cost: c({ wood: 6, gold: 4 }), hp: 80,
    cat: 'castle', kind: 'trap', workers: 0, buildTime: 2, lineBuild: true,
    desc: 'تله نیزه‌دار؛ به سربازان دشمن که از رویش بگذرند آسیب می‌زند.',
  },
  pitchditch: {
    id: 'pitchditch', name: 'خندق نفت', model: 'pitch_ditch', fp: [1, 1], cost: c({ gold: 7, wood: 2 }), hp: 90,
    cat: 'castle', kind: 'pitch', workers: 0, buildTime: 2, lineBuild: true,
    desc: 'با آتش یا تیر شعله‌ور آتش می‌گیرد و کل مسیر نفت را می‌سوزاند!',
  },
  turret: {
    id: 'turret', name: 'برج کوچک', model: 'perimeter_turret', fp: [1, 1], cost: c({ stone: 10, wood: 4 }), hp: 380,
    cat: 'castle', kind: 'tower', workers: 0, buildTime: 8, atk: { dmg: 9, range: 9.5, rate: 1.25 }, flag: 1.45,
    desc: 'موضع دفاعی سبک با تیراندازی خودکار.',
  },
  lookout: {
    id: 'lookout', name: 'برج کمانداران', model: 'lookout_tower', fp: [2, 2], cost: c({ stone: 22, wood: 14 }), hp: 820,
    cat: 'castle', kind: 'tower', workers: 0, buildTime: 13, atk: { dmg: 10, range: 14.5, rate: 0.9, n: 2 }, flag: 3.15,
    desc: 'برد بسیار بلند؛ شلیک دو تیر همزمان.',
  },
  tower: {
    id: 'tower', name: 'برج مربعی', model: 'tower', fp: [2, 2], cost: c({ stone: 30 }), hp: 1100,
    cat: 'castle', kind: 'tower', workers: 0, buildTime: 15, atk: { dmg: 15, range: 11.5, rate: 1.25 }, flag: 2.05,
    desc: 'برج دفاعی مقاوم متوسط.',
  },
  roundtower: {
    id: 'roundtower', name: 'برج بزرگ', model: 'round_tower', fp: [3, 3], cost: c({ stone: 55, wood: 10 }), hp: 2000,
    cat: 'castle', kind: 'tower', workers: 0, buildTime: 22, atk: { dmg: 24, range: 13.5, rate: 1.3, n: 2 }, flag: 2.35,
    desc: 'برج مدور ستبر با قدرت آتش سنگین.',
  },
  oilsmelter: {
    id: 'oilsmelter', name: 'دیگ روغن داغ', model: 'oil_smelter', fp: [2, 2], cost: c({ iron: 8, stone: 16, gold: 40 }), hp: 360,
    cat: 'castle', kind: 'civic', workers: 1, buildTime: 12, prio: 3, oilBoost: 11, smoke: 1.35,
    desc: 'قدرت برج‌های شعاع ۱۱ را +۳۵٪ می‌کند و تیر شعله‌ور می‌دهد (آتش‌زدن نفت).',
  },

  // ── اقتصاد و تولید ──
  woodcutter: {
    id: 'woodcutter', name: 'چوب‌بری', model: 'woodcutter', fp: [2, 2], cost: c({ wood: 10 }), hp: 300,
    cat: 'economy', kind: 'prod', workers: 2, buildTime: 7, prio: 2,
    recipe: { out: { wood: 5 }, time: 13, site: 'trees' },
    desc: 'درختان اطراف (شعاع ۱۲) را قطع و الوار تولید می‌کند.',
  },
  quarry: {
    id: 'quarry', name: 'معدن سنگ', model: 'quarry', fp: [3, 3], cost: c({ wood: 20 }), hp: 420,
    cat: 'economy', kind: 'prod', workers: 3, buildTime: 11, prio: 2,
    recipe: { out: { stone: 5 }, time: 15, site: 'rock' },
    desc: 'کنار صخره‌های سنگی (شعاع ۵) بسازید.',
  },
  ironmine: {
    id: 'ironmine', name: 'معدن آهن', model: 'iron_mine', fp: [3, 3], cost: c({ wood: 28, stone: 10 }), hp: 420,
    cat: 'economy', kind: 'prod', workers: 3, buildTime: 13, prio: 3,
    recipe: { out: { iron: 4 }, time: 18, site: 'iron' },
    desc: 'کنار رگه‌های آهن (شعاع ۵) بسازید.',
  },
  fletcher: {
    id: 'fletcher', name: 'کمان‌سازی', model: 'fletcher', fp: [2, 2], cost: c({ wood: 22 }), hp: 300,
    cat: 'economy', kind: 'prod', workers: 1, buildTime: 9, prio: 4,
    recipe: { inp: { wood: 2 }, out: { weapons: 2 }, time: 14 },
    desc: 'چوب ← کمان و تیر (سلاح).',
  },
  poleturner: {
    id: 'poleturner', name: 'نیزه‌سازی', model: 'poleturner', fp: [2, 2], cost: c({ wood: 20, stone: 4 }), hp: 300,
    cat: 'economy', kind: 'prod', workers: 1, buildTime: 9, prio: 4,
    recipe: { inp: { wood: 3 }, out: { weapons: 3 }, time: 16 },
    desc: 'چوب ← نیزه و تبرزین (سلاح انبوه).',
  },
  blacksmith: {
    id: 'blacksmith', name: 'آهنگری', model: 'blacksmith', fp: [2, 2], cost: c({ wood: 20, stone: 10 }), hp: 360,
    cat: 'economy', kind: 'prod', workers: 2, buildTime: 11, prio: 4, smoke: 1.65,
    recipe: { inp: { iron: 2, wood: 1 }, out: { weapons: 3 }, time: 16 },
    desc: 'آهن + چوب ← شمشیر و گرز (سلاح).',
  },
  armourer: {
    id: 'armourer', name: 'زره‌سازی', model: 'armourer', fp: [2, 2], cost: c({ wood: 24, stone: 12 }), hp: 360,
    cat: 'economy', kind: 'prod', workers: 2, buildTime: 12, prio: 4, smoke: 1.65,
    recipe: { inp: { iron: 2 }, out: { armor: 2 }, time: 19 },
    desc: 'آهن ← زره فولادی.',
  },
  stockpile: {
    id: 'stockpile', name: 'انبار کالا', model: 'stockpile_deck', fp: [1, 1], cost: c({ wood: 8 }), hp: 160,
    cat: 'economy', kind: 'store', workers: 0, buildTime: 3, store: 'goods', cap: 260,
    desc: '+۲۶۰ ظرفیت کالا. منابع به صورت واقعی روی آن چیده می‌شوند!',
  },
  armoury: {
    id: 'armoury', name: 'اسلحه‌خانه', model: 'armoury', fp: [3, 3], cost: c({ wood: 22, stone: 14 }), hp: 550,
    cat: 'economy', kind: 'store', workers: 0, buildTime: 10, store: 'armoury', cap: 350, pop: 1,
    desc: '+۳۵۰ ظرفیت سلاح و زره و +۱ محبوبیت امنیتی.',
  },

  // ── کشاورزی و غذا ──
  farm: {
    id: 'farm', name: 'مزرعه گندم', model: 'wheat_farm', fp: [3, 3], cost: c({ wood: 15 }), hp: 250,
    cat: 'food', kind: 'prod', workers: 2, buildTime: 8, prio: 1,
    recipe: { out: { wheat: 9 }, time: 28, site: 'fertile', yield: true },
    desc: 'گندم؛ کنار واحه و زمین حاصلخیز بازده کامل دارد.',
  },
  mill: {
    id: 'mill', name: 'آسیاب بادی', model: 'mill', fp: [3, 3], cost: c({ wood: 22, stone: 8 }), hp: 420,
    cat: 'food', kind: 'prod', workers: 1, buildTime: 11, prio: 1,
    recipe: { inp: { wheat: 4 }, out: { flour: 4 }, time: 10 },
    desc: 'گندم ← آرد (با پره‌های چرخان واقعی!).',
  },
  bakery: {
    id: 'bakery', name: 'نانوایی', model: 'bakery', fp: [2, 2], cost: c({ wood: 16, stone: 6 }), hp: 300,
    cat: 'food', kind: 'prod', workers: 1, buildTime: 9, prio: 1, smoke: 1.6,
    recipe: { inp: { flour: 4 }, out: { bread: 6 }, time: 10 },
    desc: 'آرد ← نان تازه.',
  },
  orchard: {
    id: 'orchard', name: 'باغ سیب', model: 'apple_orchard', fp: [3, 3], cost: c({ wood: 16 }), hp: 230,
    cat: 'food', kind: 'prod', workers: 1, buildTime: 8, prio: 2,
    recipe: { out: { apples: 6 }, time: 21, site: 'fertile', yield: true },
    desc: 'سیب سریع و مستقیم؛ به زمین حاصلخیز نیاز دارد.',
  },
  hunter: {
    id: 'hunter', name: 'کلبه شکارچی', model: 'hunter', fp: [2, 2], cost: c({ wood: 14 }), hp: 220,
    cat: 'food', kind: 'prod', workers: 1, buildTime: 7, prio: 2,
    recipe: { out: { meat: 3 }, time: 18 },
    desc: 'در هر نقطه صحرا گوشت شکار تامین می‌کند.',
  },
  dairy: {
    id: 'dairy', name: 'گاوداری', model: 'dairy_farm', fp: [3, 3], cost: c({ wood: 22 }), hp: 260,
    cat: 'food', kind: 'prod', workers: 2, buildTime: 10, prio: 2,
    recipe: { out: { milk: 3, cheese: 3 }, time: 23 },
    desc: 'تولید شیر و پنیر (افزایش تنوع غذایی).',
  },
  pigfarm: {
    id: 'pigfarm', name: 'دامداری', model: 'pig_farm', fp: [3, 3], cost: c({ wood: 22 }), hp: 260,
    cat: 'food', kind: 'prod', workers: 2, buildTime: 10, prio: 2,
    recipe: { inp: { wheat: 2 }, out: { pigs: 3 }, time: 25 },
    desc: 'گندم ← دام.',
  },
  butcher: {
    id: 'butcher', name: 'قصابی', model: 'slaughterhouse', fp: [2, 2], cost: c({ wood: 18, stone: 6 }), hp: 300,
    cat: 'food', kind: 'prod', workers: 1, buildTime: 9, prio: 2,
    recipe: { inp: { pigs: 2 }, out: { meat: 5 }, time: 14 },
    desc: 'دام ← گوشت.',
  },
  hopsfarm: {
    id: 'hopsfarm', name: 'مزرعه رازک', model: 'hops_farm', fp: [3, 3], cost: c({ wood: 18 }), hp: 230,
    cat: 'food', kind: 'prod', workers: 1, buildTime: 9, prio: 3,
    recipe: { out: { hops: 5 }, time: 24, site: 'fertile', yield: true },
    desc: 'رازک برای کارگاه نوشیدنی و رونق کاروانسرا.',
  },
  brewery: {
    id: 'brewery', name: 'کارگاه شربت', model: 'brewery', fp: [3, 3], cost: c({ wood: 24, stone: 8 }), hp: 340,
    cat: 'food', kind: 'prod', workers: 1, buildTime: 11, prio: 3, smoke: 1.8,
    recipe: { inp: { hops: 3 }, out: { ale: 4 }, time: 16 },
    desc: 'رازک ← نوشیدنی (محبوبیت کاروانسرا را افزایش می‌دهد).',
  },
  well: {
    id: 'well', name: 'چاه آب', model: 'well', fp: [2, 2], cost: c({ stone: 8, wood: 4 }), hp: 200,
    cat: 'food', kind: 'prod', workers: 1, buildTime: 6, prio: 1,
    recipe: { out: { water: 5 }, time: 13 },
    desc: 'آب آشامیدنی شهر؛ مانع افت محبوبیت و تشنگی.',
  },
  granary: {
    id: 'granary', name: 'انبار غذا', model: 'granary_bin', fp: [1, 1], cost: c({ wood: 12 }), hp: 160,
    cat: 'food', kind: 'store', workers: 0, buildTime: 4, store: 'food', cap: 260,
    desc: '+۲۶۰ ظرفیت غذا با نمایش سبدهای واقعی نان، سیب، پنیر و گوشت!',
  },

  // ── شهر و محبوبیت ──
  hovel: {
    id: 'hovel', name: 'خانه روستایی', model: 'hovel', fp: [2, 2], cost: c({ wood: 12 }), hp: 240,
    cat: 'civic', kind: 'house', workers: 0, buildTime: 6, housing: 8,
    desc: 'مسکن برای ۸ شهروند.',
  },
  market: {
    id: 'market', name: 'بازار صحرا', model: 'market', fp: [3, 3], cost: c({ wood: 28, stone: 10 }), hp: 360,
    cat: 'civic', kind: 'market', workers: 1, buildTime: 11, prio: 3, pop: 2,
    desc: 'بازارچه خرید و فروش تمامی منابع با طلا.',
  },
  inn: {
    id: 'inn', name: 'کاروانسرا', model: 'inn', fp: [3, 3], cost: c({ wood: 36, stone: 14 }), hp: 420,
    cat: 'civic', kind: 'civic', workers: 1, buildTime: 13, prio: 3, pop: 5, smoke: 2.3,
    desc: '+۵ محبوبیت (+۹ با وجود نوشیدنی در انبار!).',
  },
  pharmacy: {
    id: 'pharmacy', name: 'داروخانه', model: 'pharmacy', fp: [2, 2], cost: c({ wood: 22, stone: 12, gold: 35 }), hp: 340,
    cat: 'civic', kind: 'civic', workers: 1, buildTime: 11, prio: 3, pop: 3.5,
    desc: '+۳٫۵ محبوبیت و محافظت کامل شهر در برابر شیوع بیماری.',
  },
  chapel: {
    id: 'chapel', name: 'نیایشگاه', model: 'chapel', fp: [2, 2], cost: c({ stone: 20, gold: 30 }), hp: 420,
    cat: 'civic', kind: 'civic', workers: 0, buildTime: 12, pop: 4,
    desc: '+۴ محبوبیت و کاهش اثر بیماری.',
  },
  church: {
    id: 'church', name: 'کلیسا', model: 'church', fp: [2, 2], cost: c({ stone: 40, gold: 60 }), hp: 650,
    cat: 'civic', kind: 'civic', workers: 0, buildTime: 17, pop: 7,
    desc: '+۷ محبوبیت.',
  },
  cathedral: {
    id: 'cathedral', name: 'کلیسای جامع', model: 'cathedral', fp: [3, 3], cost: c({ stone: 90, gold: 140 }), hp: 1100,
    cat: 'civic', kind: 'civic', workers: 0, buildTime: 26, pop: 13,
    desc: '+۱۳ محبوبیت؛ بنای باشکوه مرکزی.',
  },
  garden: {
    id: 'garden', name: 'باغچه گل', model: 'garden', fp: [2, 2], cost: c({ gold: 10 }), hp: 90,
    cat: 'civic', kind: 'civic', workers: 0, buildTime: 4, pop: 1.8,
    desc: '+۱٫۸ محبوبیت و زیبایی شهر.',
  },
  statue: {
    id: 'statue', name: 'تندیس', model: 'statue', fp: [2, 2], cost: c({ stone: 14, gold: 20 }), hp: 320,
    cat: 'civic', kind: 'civic', workers: 0, buildTime: 6, pop: 2.8,
    desc: '+۲٫۸ محبوبیت.',
  },
  shrine: {
    id: 'shrine', name: 'زیارتگاه', model: 'shrine', fp: [1, 1], cost: c({ stone: 6, gold: 8 }), hp: 200,
    cat: 'civic', kind: 'civic', workers: 0, buildTime: 4, pop: 1.5,
    desc: '+۱٫۵ محبوبیت.',
  },
  maypole: {
    id: 'maypole', name: 'میدان جشن', model: 'maypole', fp: [2, 2], cost: c({ wood: 10, gold: 8 }), hp: 140,
    cat: 'civic', kind: 'civic', workers: 0, buildTime: 4, pop: 2,
    desc: '+۲ محبوبیت.',
  },
  campfire: {
    id: 'campfire', name: 'آتش اردوگاه', model: 'campfire', fp: [1, 1], cost: c({ wood: 4 }), hp: 120,
    cat: 'civic', kind: 'civic', workers: 0, buildTime: 2, pop: 0.8, smoke: 0.45,
    desc: 'محل تجمع شهروندان بیکار با نور گرم شبانه.',
  },

  // ── نظامی ──
  barracks: {
    id: 'barracks', name: 'سربازخانه', model: 'barracks', fp: [3, 3], cost: c({ wood: 28, stone: 18 }), hp: 750,
    cat: 'military', kind: 'military', workers: 0, buildTime: 14, flag: 2.0,
    train: ['spearman', 'archer', 'maceman', 'pikeman', 'crossbow', 'swordsman'],
    desc: 'آموزش پیاده‌نظام، گرزدار، نیزه‌دار سنگین و کمانداران.',
  },
  mercenary: {
    id: 'mercenary', name: 'اردوگاه مزدوران', model: 'mercenary_post', fp: [3, 3], cost: c({ wood: 24, gold: 45 }), hp: 560,
    cat: 'military', kind: 'military', workers: 0, buildTime: 12, flag: 2.2,
    train: ['slave', 'slinger', 'arabian', 'firethrower', 'assassin'],
    desc: 'استخدام فوری نیروهای صحرایی تنها با طلا (بدون نیاز به سلاح!).',
  },
  stables: {
    id: 'stables', name: 'اصطبل', model: 'stables', fp: [3, 3], cost: c({ wood: 38, stone: 18 }), hp: 640,
    cat: 'military', kind: 'military', workers: 0, buildTime: 16,
    train: ['cavalry', 'knight'],
    desc: 'پرورش سواره‌نظام صحرا و شوالیه‌های زرهی.',
  },
  tunnelers: {
    id: 'tunnelers', name: 'انجمن نقب‌زنان', model: 'tunnelers_guild', fp: [2, 2], cost: c({ wood: 26, stone: 12, gold: 30 }), hp: 460,
    cat: 'military', kind: 'military', workers: 0, buildTime: 13,
    train: ['tunneler', 'ladderman'],
    desc: 'آموزش نقب‌زنان (ویرانگر دیوار) و نردبان‌داران.',
  },
  engineers: {
    id: 'engineers', name: 'انجمن مهندسان', model: 'engineers_guild', fp: [2, 2], cost: c({ wood: 45, stone: 22, gold: 55 }), hp: 620,
    cat: 'military', kind: 'military', workers: 0, buildTime: 18,
    train: ['engineer', 'ladderman', 'ram', 'catapult', 'ballista', 'siegetower'],
    desc: 'مهندس و ساخت ماشین‌های سنگین محاصره.',
  },
};

export const BUILD_ORDER_UI: BCat[] = ['castle', 'economy', 'food', 'civic', 'military'];
export const CAT_NAMES: Record<BCat, string> = {
  castle: '🏰 دفاع',
  economy: '⚒ تولید',
  food: '🌾 غذا',
  civic: '🕌 شهر',
  military: '⚔ ارتش',
};

export const MILL_FRAMES = ['mill', 'mill_turn_1', 'mill_turn_2', 'mill_turn_3', 'mill_turn_4', 'mill_turn_5'];
export const PITCH_FRAMES = ['pitch_fire_1', 'pitch_fire_2', 'pitch_fire_3'];
export const PILE_MODELS = [
  'pile_wood_1', 'pile_wood_2', 'pile_wood_3',
  'pile_stone_1', 'pile_stone_2', 'pile_stone_3',
  'pile_iron_1', 'pile_iron_2', 'pile_iron_3',
  'pile_wheat_1', 'pile_wheat_2', 'pile_wheat_3',
  'pile_flour_1', 'pile_flour_2', 'pile_flour_3',
  'pile_pigs_1', 'pile_pigs_2', 'pile_pigs_3',
  'pile_hops_1', 'pile_hops_2', 'pile_hops_3',
  'pile_ale_1', 'pile_ale_2', 'pile_ale_3',
  'bin_bread_1', 'bin_bread_2', 'bin_bread_3',
  'bin_apples_1', 'bin_apples_2', 'bin_apples_3',
  'bin_cheese_1', 'bin_cheese_2', 'bin_cheese_3',
  'bin_meat_1', 'bin_meat_2', 'bin_meat_3',
];

export const MODEL_LIST = Array.from(new Set([
  ...Object.values(BUILDINGS).flatMap((b) => [b.model, b.modelAlt].filter(Boolean) as string[]),
  ...MILL_FRAMES,
  ...PITCH_FRAMES,
  ...PILE_MODELS,
]));

export const buildingIconUrl = (model: string) => `crusader/sprites/icons/${model}.webp`;

export type URole = 'civil' | 'melee' | 'ranged' | 'cav' | 'siege' | 'engineer';
export interface UDef {
  id: string; name: string; icon: string; accent: string; body: string; role: URole;
  cost: Cost; hp: number; armor: number; dmg: number; range: number; rate: number; speed: number;
  train: number; siegeMul: number; train_at: string; mesh?: string; scale?: number;
  splash?: number; minRange?: number; horse?: boolean; armoredHorse?: boolean;
  ladder?: number; antiCav?: number; armorPierce?: number; fire?: boolean; wallClimb?: boolean;
  desc: string; wage: number; imgIcon?: string;
}

export const UNITS: Record<string, UDef> = {
  peasant: {
    id: 'peasant', name: 'شهروند', icon: '👷', accent: '#a88c6a', body: 'peasant', role: 'civil',
    cost: {}, hp: 32, armor: 0, dmg: 2, range: 0.9, rate: 1.4, speed: 1.55, train: 0, siegeMul: 0, train_at: '',
    desc: 'کارگر و سازنده شهر.', wage: 0,
  },
  king: {
    id: 'king', name: 'پادشاه', icon: '👑', accent: '#fbbf24', body: 'lord', role: 'melee',
    cost: {}, hp: 1500, armor: 20, dmg: 28, range: 1.6, rate: 1.0, speed: 1.45, train: 0, siegeMul: 0, train_at: '',
    desc: 'سلطان فرهاد شاه — فرمانروای زنده و صاحب‌رأی سرزمین.', wage: 0,
  },
  // ── سربازخانه ──
  spearman: {
    id: 'spearman', name: 'نیزه‌دار', icon: '🔱', accent: '#60a5fa', body: 'spearman', role: 'melee',
    cost: { gold: 18, weapons: 1 }, hp: 75, armor: 3, dmg: 10, range: 1.6, rate: 1.0, speed: 1.95,
    train: 5, siegeMul: 0.25, train_at: 'barracks', antiCav: 1.65,
    desc: 'ارزان و موثر برابر سواره‌نظام (+۶۵٪).', wage: 0.01,
  },
  archer: {
    id: 'archer', name: 'کماندار', icon: '🏹', accent: '#34d399', body: 'archer', role: 'ranged',
    cost: { gold: 24, weapons: 1 }, hp: 48, armor: 1, dmg: 9.5, range: 9.5, rate: 1.35, speed: 1.95,
    train: 5, siegeMul: 0.04, train_at: 'barracks',
    desc: 'برد بلند، تیرانداز سریع و سبک.', wage: 0.012,
  },
  maceman: {
    id: 'maceman', name: 'گرزدار', icon: '🔨', accent: '#f59e0b', body: 'maceman', role: 'melee',
    cost: { gold: 34, weapons: 1 }, hp: 96, armor: 4, dmg: 15, range: 1.3, rate: 0.95, speed: 2.35,
    train: 6, siegeMul: 0.35, train_at: 'barracks', armorPierce: 0.4,
    desc: 'سریع و ضدزره (۴۰٪ نفوذ در زره).', wage: 0.015,
  },
  pikeman: {
    id: 'pikeman', name: 'نیزه‌دار سنگین', icon: '🛡', accent: '#38bdf8', body: 'pikeman', role: 'melee',
    cost: { gold: 42, weapons: 1, armor: 1 }, hp: 155, armor: 9, dmg: 13, range: 1.85, rate: 1.2, speed: 1.55,
    train: 8, siegeMul: 0.25, train_at: 'barracks', antiCav: 1.9,
    desc: 'سپر دفاعی نفوذناپذیر؛ قاتل سواره (+۹۰٪).', wage: 0.018,
  },
  crossbow: {
    id: 'crossbow', name: 'کمانگیر سنگین', icon: '🎯', accent: '#2dd4bf', body: 'crossbowman', role: 'ranged',
    cost: { gold: 40, weapons: 1, armor: 1 }, hp: 65, armor: 4, dmg: 19, range: 8.5, rate: 2.1, speed: 1.7,
    train: 7, siegeMul: 0.05, train_at: 'barracks', armorPierce: 0.45,
    desc: 'آسیب بسیار بالا و ضدزره (۴۵٪ نفوذ).', wage: 0.015,
  },
  swordsman: {
    id: 'swordsman', name: 'شمشیرزن', icon: '⚔️', accent: '#818cf8', body: 'swordsman', role: 'melee',
    cost: { gold: 46, weapons: 1, armor: 1 }, hp: 140, armor: 9, dmg: 18, range: 1.35, rate: 1.1, speed: 1.75,
    train: 8, siegeMul: 0.3, train_at: 'barracks',
    desc: 'پیاده زرهی سنگین و قدرتمند.', wage: 0.02,
  },
  // ── اردوگاه مزدوران (فقط با طلا!) ──
  slave: {
    id: 'slave', name: 'مشعل‌دار', icon: '🔥', accent: '#fb923c', body: 'slave', role: 'melee',
    cost: { gold: 12 }, hp: 36, armor: 0, dmg: 6, range: 1.2, rate: 1.0, speed: 2.55,
    train: 3, siegeMul: 0.9, train_at: 'mercenary', fire: true,
    desc: 'بسیار ارزان؛ ساختمان‌ها و خندق نفت را آتش می‌زند!', wage: 0.002,
  },
  slinger: {
    id: 'slinger', name: 'فلاخن‌انداز', icon: '🪨', accent: '#d6b37c', body: 'slinger', role: 'ranged',
    cost: { gold: 18 }, hp: 38, armor: 0, dmg: 6.5, range: 7.2, rate: 1.05, speed: 2.3,
    train: 4, siegeMul: 0.03, train_at: 'mercenary',
    desc: 'تیرانداز ارزان و تندرو (فقط طلا).', wage: 0.006,
  },
  arabian: {
    id: 'arabian', name: 'شمشیرزن صحرا', icon: '🌙', accent: '#fbbf24', body: 'arabian_swordsman', role: 'melee',
    cost: { gold: 55 }, hp: 115, armor: 5, dmg: 16, range: 1.4, rate: 0.95, speed: 2.3,
    train: 6, siegeMul: 0.3, train_at: 'mercenary',
    desc: 'جنگجوی چابک و مرگبار صحرا (بدون نیاز به سلاح).', wage: 0.018,
  },
  firethrower: {
    id: 'firethrower', name: 'نفت‌انداز', icon: '💣', accent: '#f97316', body: 'fire_thrower', role: 'ranged',
    cost: { gold: 78 }, hp: 58, armor: 2, dmg: 22, range: 6.2, rate: 2.2, speed: 1.85,
    train: 8, siegeMul: 1.35, train_at: 'mercenary', fire: true, splash: 1.4,
    desc: 'پرتاب کوزه آتش با آسیب منطقه‌ای؛ خندق نفت را شعله‌ور می‌کند!', wage: 0.024,
  },
  assassin: {
    id: 'assassin', name: 'حشاشین', icon: '🗡️', accent: '#c084fc', body: 'assassin', role: 'melee',
    cost: { gold: 68 }, hp: 92, armor: 3, dmg: 22, range: 1.3, rate: 0.8, speed: 2.75,
    train: 7, siegeMul: 0.35, train_at: 'mercenary', wallClimb: true, armorPierce: 0.3,
    desc: 'نخبه؛ بدون نردبان از دیوار دشمن بالا می‌رود!', wage: 0.022,
  },
  // ── اصطبل ──
  cavalry: {
    id: 'cavalry', name: 'سواره‌نظام', icon: '🐎', accent: '#eab308', body: 'arabian_swordsman', role: 'cav',
    cost: { gold: 68, weapons: 1 }, hp: 120, armor: 4, dmg: 15, range: 1.55, rate: 0.98, speed: 3.7,
    train: 9, siegeMul: 0.2, train_at: 'stables', horse: true,
    desc: 'تندرو و یورش‌گر؛ شکارچی کمانداران و منجنیق.', wage: 0.025,
  },
  knight: {
    id: 'knight', name: 'شوالیه زرهی', icon: '⚜️', accent: '#facc15', body: 'swordsman', role: 'cav',
    cost: { gold: 125, weapons: 1, armor: 2 }, hp: 230, armor: 12, dmg: 26, range: 1.6, rate: 1.05, speed: 3.2,
    train: 12, siegeMul: 0.35, train_at: 'stables', horse: true, armoredHorse: true,
    desc: 'سواره سنگین‌زره؛ پادشاه میدان نبرد.', wage: 0.04,
  },
  // ── مهندسی و نقب‌زنی ──
  engineer: {
    id: 'engineer', name: 'مهندس محاصره', icon: '🔧', accent: '#94a3b8', body: 'engineer', role: 'engineer',
    cost: { gold: 32, wood: 4 }, hp: 52, armor: 1, dmg: 5, range: 1.2, rate: 1.2, speed: 1.85,
    train: 6, siegeMul: 0.9, train_at: 'engineers',
    desc: 'تخریب‌گر ساختارها و پشتیبان محاصره.', wage: 0.01,
  },
  ladderman: {
    id: 'ladderman', name: 'نردبان‌دار', icon: '🪜', accent: '#a3e635', body: 'ladderman', role: 'engineer',
    cost: { gold: 22, wood: 6 }, hp: 58, armor: 1, dmg: 4, range: 1.2, rate: 1.2, speed: 2.05,
    train: 5, siegeMul: 0.1, train_at: 'tunnelers', ladder: 50,
    desc: 'نردبان به دیوار می‌زند تا همه سربازان عبور کنند.', wage: 0.008,
  },
  tunneler: {
    id: 'tunneler', name: 'نقب‌زن', icon: '⛏️', accent: '#d97706', body: 'tunneler', role: 'engineer',
    cost: { gold: 40, wood: 4 }, hp: 72, armor: 2, dmg: 18, range: 1.35, rate: 1.15, speed: 1.9,
    train: 6, siegeMul: 4.2, train_at: 'tunnelers',
    desc: 'پایه دیوار و برج دشمن را به سرعت فرو می‌ریزد!', wage: 0.014,
  },
  // ── تجهیزات محاصره (Forma GLB) ──
  ram: {
    id: 'ram', name: 'دژکوب', icon: '🪵', accent: '#b45309', body: '', mesh: 'ram', scale: 0.58, role: 'siege',
    cost: { gold: 78, wood: 48 }, hp: 460, armor: 15, dmg: 60, range: 1.7, rate: 1.65, speed: 1.15,
    train: 14, siegeMul: 7.5, train_at: 'engineers',
    desc: 'خردکننده زرهی دروازه، دیوار و قلعه.', wage: 0.02,
  },
  catapult: {
    id: 'catapult', name: 'منجنیق', icon: '☄️', accent: '#dc2626', body: '', mesh: 'catapult', scale: 0.58, role: 'siege',
    cost: { gold: 110, wood: 55, stone: 10 }, hp: 220, armor: 3, dmg: 86, range: 16, rate: 4.2, speed: 0.92,
    train: 16, siegeMul: 3.5, train_at: 'engineers', splash: 1.8, minRange: 4, imgIcon: 'crusader/sprites/icons/catapult.webp',
    desc: 'پرتاب تخته سنگ سنگین با آسیب منطقه‌ای.', wage: 0.03,
  },
  ballista: {
    id: 'ballista', name: 'بالیستا', icon: '➹', accent: '#0ea5e9', body: '', mesh: 'ballista', scale: 0.62, role: 'siege',
    cost: { gold: 88, wood: 38, iron: 6 }, hp: 155, armor: 2, dmg: 48, range: 14, rate: 2.4, speed: 1.22,
    train: 12, siegeMul: 0.4, train_at: 'engineers', armorPierce: 0.6,
    desc: 'پیکان غول‌پیکر ضد شوالیه و تجهیزات محاصره.', wage: 0.02,
  },
  siegetower: {
    id: 'siegetower', name: 'برج محاصره', icon: '🗼', accent: '#78716c', body: '', mesh: 'siege_tower', scale: 0.52, role: 'siege',
    cost: { gold: 135, wood: 85 }, hp: 700, armor: 10, dmg: 0, range: 1.9, rate: 5, speed: 0.88,
    train: 18, siegeMul: 0, train_at: 'engineers', ladder: 100,
    desc: 'مسیر عریض عبور ارتش از روی دیوار (۱۰۰ ثانیه).', wage: 0.03,
  },
};
export const ARMY_TYPES = Object.values(UNITS).filter((u) => u.id !== 'peasant' && u.id !== 'king');

export type Personality = 'aggressive' | 'defensive' | 'economic' | 'expansionist' | 'opportunist';
export const PERSONALITIES: Record<Personality, { name: string; lord: string; title: string; aggr: number; econ: number; def: number; wave: number; siege: number; peace: number }> = {
  aggressive: { name: 'تهاجمی', lord: 'امیر خنجر', title: 'شیر آتشین', aggr: 1.0, econ: 0.55, def: 0.35, wave: 9, siege: 0.75, peace: 0.12 },
  defensive: { name: 'تدافعی', lord: 'سردار دیوار', title: 'نگهبان سنگ', aggr: 0.32, econ: 0.75, def: 1.0, wave: 16, siege: 0.35, peace: 0.8 },
  economic: { name: 'اقتصادی', lord: 'بازرگان بزرگ', title: 'سلطان طلا', aggr: 0.36, econ: 1.0, def: 0.65, wave: 14, siege: 0.4, peace: 0.9 },
  expansionist: { name: 'توسعه‌طلب', lord: 'خان گشاده‌دست', title: 'فاتح واحه', aggr: 0.72, econ: 0.82, def: 0.45, wave: 11, siege: 0.65, peace: 0.42 },
  opportunist: { name: 'فرصت‌طلب', lord: 'روباه صحرا', title: 'شکارچی سایه', aggr: 0.62, econ: 0.72, def: 0.5, wave: 10, siege: 0.55, peace: 0.55 },
};

export const TEAM_COLORS = [0x2d74e6, 0xc93b2b, 0x9b4dca, 0xde8d12];
export const TEAM_HEX = ['#5aa2ff', '#ff7466', '#cc8cff', '#ffbe47'];

export const TAX_LEVELS = [
  { name: 'بخشش', pop: 9, gold: 0 },
  { name: 'کم', pop: 3, gold: 0.013 },
  { name: 'عادی', pop: -2, gold: 0.025 },
  { name: 'سنگین', pop: -9, gold: 0.042 },
  { name: 'سخت', pop: -18, gold: 0.064 },
];
export const RATIONS = [
  { name: 'صفر', pop: -22, k: 0 },
  { name: 'نیمه', pop: -6, k: 0.5 },
  { name: 'عادی', pop: 0, k: 1 },
  { name: 'زیاد', pop: 5, k: 1.5 },
  { name: 'دوبرابر', pop: 9, k: 2 },
];

export const START_STOCK: Partial<Stock> = {
  wood: 280, stone: 160, iron: 24, gold: 500,
  wheat: 24, flour: 12, bread: 55, meat: 24, apples: 42, cheese: 18, milk: 12, water: 65,
  hops: 0, ale: 0, weapons: 10, armor: 4,
};
export const SAVE_VERSION = 4;
