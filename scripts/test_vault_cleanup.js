// Vault cleanup scopes (ledger / items / everything) against the shipped bundle:
// keeps achievement medals and coins where promised, never touches quests or health.
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const src=fs.readFileSync(require('node:path').join(__dirname,'..','assets/js/app.js'),'utf8');
const a=src.indexOf('/* ===== AOP 1.2 — vault cleanup');
/* مرزِ انتها نباید به امضای تابع حساس باشد: P1 پیش‌تر «()» بود و اکنون «({go})»
   می‌گیرد (مسیر تمام‌صفحهٔ جعبهٔ جادویی). الگوریتم بلوک vault دست‌نخورده است. */
const endAt = a + src.slice(a).search(/function P1\s*\(/);
const b = endAt > a ? endAt : src.length;
assert.ok(a>0&&b>a,'vault helpers not found');
let store={};
const ctx={
  AopFmtNum:n=>String(n).replace(/[0-9]/g,d=>'۰۱۲۳۴۵۶۷۸۹'[d]),
  _:{ get:()=>store, update(fn){ const copy=JSON.parse(JSON.stringify(store)); fn(copy); store=copy; } }
};
vm.runInNewContext(src.slice(a,b)+';({AopVaultClear,AopVaultMsg})',ctx);
const {AopVaultClear,AopVaultMsg}=ctx;

function base(){return {
  economy:{coins:320,coinLedger:[{id:'t1',amount:50,reason:'x',at:1},{id:'t2',amount:30,reason:'y',at:2}]},
  inventory:[{id:'i1',catalogId:'pulse',name:'پالس',kind:'consumable',at:1,source:'shop'},
             {id:'i2',catalogId:'ach_first',name:'اولین گام',kind:'medal',at:2,source:'achievement'}],
  achievements:[{id:'first',at:2}],buffers:[],buffs:[{id:'b',name:'پالس',mult:1.1,left:3}],levelUps:[{level:2,at:1}],
  quests:[{id:'q',title:'x',status:'done'}],health:{d:{water:2}}
};}

// --- scope: ledger only
store=base(); let o=AopVaultClear('ledger');
assert.equal(store.economy.coinLedger.length,0); assert.equal(store.economy.coins,320);
assert.equal(store.inventory.length,2); assert.equal(store.achievements.length,1);
assert.equal(o.tx,2); assert.equal(o.items,0);
assert.equal(AopVaultMsg(o,'ledger'),'۲ ردیف دفتر تراکنش پاک شد.');

// --- scope: items (keep achievement medals, keep coins)
store=base(); o=AopVaultClear('items');
assert.deepEqual(store.inventory.map(i=>i.catalogId),['ach_first']);
assert.equal(store.economy.coinLedger.length,0);
assert.equal(store.economy.coins,320); assert.equal(store.achievements.length,1);
assert.equal(AopVaultMsg(o,'items'),'۱ آیتم و ۲ ردیف تراکنش پاک شد.');

// --- scope: everything
store=base(); o=AopVaultClear('all');
assert.equal(store.inventory.length,0); assert.equal(store.achievements.length,0);
assert.equal(store.economy.coins,0); assert.equal(store.economy.coinLedger.length,0);
assert.equal(store.buffs.length,0); assert.equal(store.levelUps.length,0);
// untouched business data
assert.equal(store.quests.length,1); assert.equal(store.health.d.water,2);
assert.equal(AopVaultMsg(o,'all'),'۲ آیتم و ۱ دستاورد و ۲ ردیف تراکنش پاک شد.');

// --- idempotent / empty
store=base(); AopVaultClear('ledger'); o=AopVaultClear('ledger');
assert.equal(AopVaultMsg(o,'ledger'),'دفتر تراکنش خالی بود.');
store.economy.coinLedger=[]; store.inventory=[]; o=AopVaultClear('items');
assert.equal(AopVaultMsg(o,'items'),'چیزی برای پاک کردن نبود.');

// --- a medal-only inventory survives the "items" wipe
store=base(); store.inventory=store.inventory.filter(i=>i.catalogId.startsWith('ach_'));
o=AopVaultClear('items'); assert.equal(store.inventory.length,1); assert.equal(o.items,0);
console.log('Vault cleanup: all checks passed');
