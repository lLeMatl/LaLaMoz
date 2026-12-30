import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
const source=await readFile(new URL('../assets/js/platform-updates.js',import.meta.url),'utf8');
const old='a'.repeat(40), latest='b'.repeat(40);

// A fake editor: `editable` decides whether the script's selectors match it,
// `hidden` puts it inside a closed dialog, `msg` marks it as the last chat bubble.
function field({value='',editable=true,connected=true,hidden=false,msg=null,kind='text'}={}){
  return {value,textContent:'',isConnected:connected,
    classList:{contains:c=>msg!==null&&c===msg},
    // Selector-aware: text editors match the draft selector, a <select> only matches
    // the focus check, and the "persisted immediately" exclusions are class selectors.
    matches:sel=>editable&&!sel.startsWith('.')&&(kind==='select'?sel.includes('select'):true),
    closest:sel=>hidden?{}:null,getClientRects:()=>[{}]};
}
const chatRow=(cls)=>({classList:{contains:c=>c===cls}});

// Minimal fake DOM helpers; the silent updater must never create these elements.
function makeEl(){
  const el={className:'',textContent:'',children:[],listeners:{},
    setAttribute(k,v){el[k]=v;},remove(){banner=null;},
    querySelector(sel){return el.children.find(c=>sel==='.aop-update-text'&&c.className==='aop-update-text')||null;},
    // Real DOM append() takes any number of nodes; the fixture must too, otherwise
    // a correct append(text,go,close) looks like it dropped the buttons.
    append(){for(var i=0;i<arguments.length;i++)el.children.push(arguments[i]);},
    addEventListener(name,fn){el.listeners[name]=fn;},
    get lastElementChild(){return el.children[el.children.length-1]||null;}};
  return el;
}

async function harness({focused=false,offline=false,hidden=false,version=latest,fail=false,attempt=null,
  activeField=null,query={},dialogs=[],local={}}={}){
  const events={},intervals=[],replacements=[],storage=new Map(attempt?[['aop.update.attempt',attempt]]:[]);
  let banner=null;
  const clock={t:1700000000000};
  const doc={baseURI:'https://example.test/project/index.html',hidden,activeElement:activeField,
    querySelector:s=>s.includes('aop-release')?{content:old}:(s in query?query[s]:null),
    querySelectorAll:s=>s.includes('aria-modal')?dialogs:[],
    createElement:()=>makeEl(),
    body:{append(el){banner=el;}},addEventListener(name,fn){events[name]=fn;}};
  const win={AOPControlState:{},addEventListener(name,fn){events[name]=fn;}};
  const context={document:doc,window:win,URL,Set,Date:{now:()=>clock.t},Array,AbortController,navigator:{onLine:!offline},
    location:{href:'https://example.test/project/index.html?skip-entry=1#/magicbox',replace:u=>replacements.push(u)},
    sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    localStorage:{getItem:k=>local[k]??null,setItem:(k,v)=>{local[k]=v;},removeItem:k=>{delete local[k];}},
    setTimeout:()=>1,clearTimeout(){},setInterval:fn=>intervals.push(fn),
    fetch:async(url,options)=>{assert.equal(options.cache,'no-cache');assert.equal(new URL(url).pathname,'/project/assets/data/release.json');if(fail)throw Error('offline');return {ok:true,json:async()=>({version})};}};
  vm.runInNewContext(source,context);await new Promise(r=>setImmediate(r));
  return {events,intervals,replacements,doc,storage,local,clock,win,get banner(){return banner;},
    tick(){intervals[1]();},advance(ms){clock.t+=ms;}};
}

/* ── baseline: one cache-busted reload, route and query preserved ─────────── */
let h=await harness();
assert.equal(h.replacements.length,1);
assert.equal(new URL(h.replacements[0]).hash,'#/magicbox');
assert.equal(new URL(h.replacements[0]).searchParams.get('_aop_release'),latest);

/* A cached record from another document must not send a fresh, newer document
   backwards before the endpoint has been asked. Release hashes are not ordered. */
const staleRecordKey='aop.release.check.v1:/project/assets/data/release.json';
h=await harness({version:old,local:{[staleRecordKey]:JSON.stringify({at:1700000000000,version:latest})}});
await new Promise(r=>setImmediate(r));
assert.equal(h.replacements.length,0,'a stale shared record must not trigger a backward reload');
assert.equal(h.win.AOPRelease.pending,'','the endpoint answer, not the stale cache, owns pending state');

/* ── keyboard focus in an editor defers, then applies after blur ──────────── */
const typed=field({value:'پیش نویس'});
h=await harness({activeField:typed});
assert.equal(h.replacements.length,0);assert(!h.banner,'update deferral is silent');
h.doc.activeElement=null;h.tick();assert.equal(h.replacements.length,1);

/* ── BUG: a draft cleared by the app (no input event) must stop blocking ─── */
h=await harness({activeField:typed});       // start focused so the first check defers
h.events.input({target:typed});
h.doc.activeElement=null;h.advance(3000);h.tick();
assert.equal(h.replacements.length,0,'typing must defer the update');
assert(!h.banner,'update deferral is silent');
typed.value='';                       // React resets the composer after send
h.tick();
assert.equal(h.replacements.length,1,'a programmatically cleared draft must not block forever');

/* ── BUG: <select>/checkbox hold a value forever; they are not drafts ────── */
const select=field({value:'month',kind:'select'});
h=await harness({activeField:select});
h.events.input({target:select});
h.doc.activeElement=null;h.advance(3000);h.tick();
assert.equal(h.replacements.length,1,'a chosen <select> value is not an unsaved draft');

/* ── draft on an unmounted editor stops blocking ─────────────────────────── */
const typed2=field({value:'پیش نویس'});
h=await harness({activeField:typed2});
h.events.input({target:typed2});h.doc.activeElement=null;h.advance(3000);h.tick();
assert.equal(h.replacements.length,0);
typed2.isConnected=false;h.tick();assert.equal(h.replacements.length,1);

/* ── BUG: an idle chat page must not freeze updates ──────────────────────── */
const idleMsgs={querySelector:()=>null,lastElementChild:chatRow('aop-msg-ai')};
// `.aop-chat` is the page the old build blocked on unconditionally.
h=await harness({query:{'.aop-msgs':idleMsgs,'.aop-chat':idleMsgs}});
assert.equal(h.replacements.length,1,'reading a finished conversation is not an operation');

/* ── …but a reply still being written, or awaited, does defer ────────────── */
const waiting={querySelector:()=>null,lastElementChild:chatRow('aop-msg-user')};
h=await harness({query:{'.aop-msgs':waiting}});
assert.equal(h.replacements.length,0);assert(!h.banner,'update deferral is silent');

const streaming={querySelector:s=>s==='.anim-blink'?{}:null,lastElementChild:chatRow('aop-msg-ai')};
h=await harness({query:{'.aop-msgs':streaming}});
assert.equal(h.replacements.length,0);

/* ── focus left inside a closed dialog does not defer ────────────────────── */
h=await harness({activeField:field({value:'',hidden:true})});
assert.equal(h.replacements.length,1,'a hidden, unfocused-in-practice editor must not defer');

/* ── an open modal dialog still defers, and releases when it closes ──────── */
h=await harness({dialogs:[{closest:()=>null,getClientRects:()=>[{}]}]});
assert.equal(h.replacements.length,0);assert(!h.banner,'update deferral is silent');
h=await harness({dialogs:[{closest:()=>null,getClientRects:()=>[]}]});
assert.equal(h.replacements.length,1);

/* ── no reload for offline / hidden / same version / bad payload / failure /
      a reload already attempted for this version ────────────────────────── */
for(const options of [{offline:true},{hidden:true},{version:old},{version:'invalid'},{fail:true},{attempt:latest}])
  assert.equal((await harness(options)).replacements.length,0);

/* ── the loop guard is released once the page really is on the new release ─ */
h=await harness({version:old,attempt:old});
h.advance(1000);
assert.equal(h.replacements.length,0);
assert(!h.storage.has('aop.update.attempt'),'a landed reload must not keep the loop guard');

/* ── سد تلاش: پس از ۳ تلاش، به‌روزرسانی هر ۵ دقیقه خودکار تکرار می‌شود ── */
const T=1700000000000;
// تلاش تازه (کمتر از ۴۵ ثانیه) → بدون ریدیور و بدون پیام (سکوت، نه بن‌بست)
h=await harness({attempt:JSON.stringify({v:latest,at:T-1000,n:1})});
assert.equal(h.replacements.length,0);
assert(!h.banner,'the cooldown must be silent');
// تلاش کهنه (بیش از ۴۵ ثانیه) → ریدیور خودکار با شمارندهٔ بالاتر
h=await harness({attempt:JSON.stringify({v:latest,at:T-60000,n:1})});
assert.equal(h.replacements.length,1,'after the cooldown the update retries by itself');
assert.equal(JSON.parse(h.storage.get('aop.update.attempt')).n,2);
// سقف تلاش اولیه: بدون اعلان؛ تلاش مجدد خودکار باقی است.
h=await harness({attempt:JSON.stringify({v:latest,at:T-1000,n:3})});
assert.equal(h.replacements.length,0);
assert(!h.banner,'automatic retry remains silent');
h.advance(301000);h.tick();
assert.equal(h.replacements.length,1,'retry proceeds automatically after the backoff');
assert.equal(JSON.parse(h.storage.get('aop.update.attempt')).n,4,'automatic retries keep a monotonic guard');


/* ── تازه‌سازیِ نامرئی: با پنهان شدن برگه، بدون معطلی و بدون پیام ─────────── */
h=await harness({activeField:field({value:'پیش‌نویس'})});
assert.equal(h.replacements.length,0,'a focused draft defers the visible refresh');
h.doc.activeElement=null;h.advance(5000);h.doc.hidden=true;h.events.visibilitychange();
await new Promise(r=>setImmediate(r));
assert.equal(h.replacements.length,1,'hiding the tab refreshes off-screen without waiting for idle');
assert(!h.banner,'the off-screen refresh is silent');

/* ── …ولی پیش‌نویس ذخیره‌نشده حتی در پنهان‌شدن هم قربانی نمی‌شود ─────────── */
const kept=field({value:'متن مهم'});
h=await harness({activeField:kept});
h.events.input({target:kept});h.doc.activeElement=null;h.advance(5000);
h.doc.hidden=true;h.events.visibilitychange();await new Promise(r=>setImmediate(r));
assert.equal(h.replacements.length,0,'an unsaved draft survives the tab going to the background');
kept.value='';h.doc.hidden=false;h.events.visibilitychange();await new Promise(r=>setImmediate(r));
assert.equal(h.replacements.length,1,'once the draft is gone the refresh is automatic');

/* ── برگهٔ کاملاً پنهان هنگامِ تشخیص، تا بازگشت تازه‌سازی نمی‌کند (بی‌پرش) ── */
h=await harness({hidden:true});
assert.equal(h.replacements.length,0,'a hidden tab never navigates while the user is not looking');

/* ── بازگشت از bfcache: نسخه دوباره پرسیده می‌شود (meta قدیمی است) ──────── */
h=await harness({version:old});
h.events.pageshow({persisted:true});await new Promise(r=>setImmediate(r));
assert.equal(h.replacements.length,0,'an unchanged release on bfcache restore must not reload');

/* ── نسخهٔ مرده: پس از سه تلاش بی‌نتیجه، صفحه یک بار همان را می‌پذیرد و ساکت ── */
h=await harness({attempt:JSON.stringify({v:latest,at:T-301000,n:4})});
h.doc.activeElement=null;h.advance(5000);h.tick();
assert.equal(h.replacements.length,0,'a permanently stale CDN must not start a reload loop');
assert.equal(h.win.AOPRelease.pending,'','the dead release is set aside instead of freezing the tab');
assert.deepEqual(JSON.parse(h.storage.get('aop.update.attempt')),{v:latest,at:T,n:4},'the guard records the decision, not a new attempt');
// نسخهٔ بعدی همان‌جا دوباره و خودکار بررسی می‌شود (کنارگذاشتن، دائمی نیست).
h=await harness({attempt:JSON.stringify({v:latest,at:T-301000,n:4}),version:'c'.repeat(40)});
h.doc.activeElement=null;h.advance(5000);h.tick();
assert.equal(h.replacements.length,1,'a newer release is picked up normally after the dead one is set aside');
assert(!h.banner,'no notice is ever shown for any of this');

/* ── پاسخ تازه برای دیگر ویژگی‌ها، بدون درخواست دوم ─────────────────────── */
h=await harness();
assert.equal(h.local['aop.release.shared.v1']&&JSON.parse(h.local['aop.release.shared.v1']).version,latest,
  'the fetched answer is shared once instead of re-fetched');
assert.equal(h.local['aop.release.shared.v1']&&Object.keys(JSON.parse(h.local['aop.release.shared.v1'])).sort().join(','),'at,version',
  'only public release metadata is shared — never profile, chat or key data');

/* ── لمس/اسکرول/کلید هم «کار کردن» است: refresh وسط تعامل رخ نمی‌دهد ────── */
const busy=field({value:'در حال خواندن'});
h=await harness({activeField:busy});
h.doc.activeElement=null;busy.value='';h.advance(1000);h.events.scroll();h.tick();
assert.equal(h.replacements.length,0,'scrolling defers the refresh');
h.advance(3000);h.tick();assert.equal(h.replacements.length,1,'after the interaction the refresh runs by itself');

/* ── هیچ عنصری ساخته نمی‌شود: به‌روزرسانی کاملاً بی‌صدا است ──────────────── */
h=await harness();
assert(!h.banner,'no update banner/element is ever created');

/* ── release stamping ────────────────────────────────────────────────────── */
const dir=await mkdtemp(join(tmpdir(),'aop-release-'));
try{
  for(const name of ['index.html','aop-entry.html'])await writeFile(join(dir,name),'<meta name="aop-release" content="development">');
  execFileSync('python3',[new URL('./stamp_release.py',import.meta.url).pathname,dir,latest]);
  assert.equal(JSON.parse(await readFile(join(dir,'assets/data/release.json'),'utf8')).version,latest);
  assert((await readFile(join(dir,'index.html'),'utf8')).includes(latest));
}finally{await rm(dir,{recursive:true,force:true});}
console.log('PASS — release stamping, automatic cache-busted update (30s detection, off-screen refresh on tab hide, bfcache re-check, shared answer), unsaved-edit protection (live draft check, selects, unmounted editors), chat busy vs idle, modal deferral, offline failure, dead-release escape hatch and reload-loop guard.');

/* ── no update notice, banner, manual control, or dismissal UI ──────── */
let hb=await harness({activeField:field({value:'draft'})}); await new Promise(r=>setImmediate(r));
assert(!hb.banner,'update deferral is silent');
hb.doc.activeElement=null;hb.advance(3000);hb.tick();
assert.equal(hb.replacements.length,1,'update runs automatically as soon as the draft is safe');
console.log('PASS — updates stay silent while deferred and reload automatically once safe.');
