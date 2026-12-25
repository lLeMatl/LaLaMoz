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

async function harness({focused=false,offline=false,hidden=false,version=latest,fail=false,attempt=null,
  activeField=null,query={},dialogs=[]}={}){
  const events={},intervals=[],replacements=[],storage=new Map(attempt?[['aop.update.attempt',attempt]]:[]);
  let banner=null;
  const clock={t:1700000000000};
  const doc={baseURI:'https://example.test/project/index.html',hidden,activeElement:activeField,
    querySelector:s=>s.includes('aop-release')?{content:old}:(s in query?query[s]:null),
    querySelectorAll:s=>s.includes('aria-modal')?dialogs:[],
    createElement:()=>({setAttribute(){},remove(){banner=null;}}),
    body:{append(el){banner=el;}},addEventListener(name,fn){events[name]=fn;}};
  const win={AOPControlState:{},addEventListener(name,fn){events[name]=fn;}};
  const context={document:doc,window:win,URL,Set,Date:{now:()=>clock.t},Array,AbortController,navigator:{onLine:!offline},
    location:{href:'https://example.test/project/index.html?skip-entry=1#/magicbox',replace:u=>replacements.push(u)},
    sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    setTimeout:()=>1,clearTimeout(){},setInterval:fn=>intervals.push(fn),
    fetch:async(url,options)=>{assert.equal(options.cache,'no-cache');assert.equal(new URL(url).pathname,'/project/assets/data/release.json');if(fail)throw Error('offline');return {ok:true,json:async()=>({version})};}};
  vm.runInNewContext(source,context);await new Promise(r=>setImmediate(r));
  return {events,intervals,replacements,doc,storage,clock,get banner(){return banner;},
    tick(){intervals[1]();},advance(ms){clock.t+=ms;}};
}

/* ── baseline: one cache-busted reload, route and query preserved ─────────── */
let h=await harness();
assert.equal(h.replacements.length,1);
assert.equal(new URL(h.replacements[0]).hash,'#/magicbox');
assert.equal(new URL(h.replacements[0]).searchParams.get('_aop_release'),latest);

/* ── keyboard focus in an editor defers, then applies after blur ──────────── */
const typed=field({value:'پیش نویس'});
h=await harness({activeField:typed});
assert.equal(h.replacements.length,0);assert(h.banner);
h.doc.activeElement=null;h.tick();assert.equal(h.replacements.length,1);

/* ── BUG: a draft cleared by the app (no input event) must stop blocking ─── */
h=await harness({activeField:typed});       // start focused so the first check defers
h.events.input({target:typed});
h.doc.activeElement=null;h.advance(3000);h.tick();
assert.equal(h.replacements.length,0,'typing must defer the update');
assert(h.banner,'banner explains the wait');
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
assert.equal(h.replacements.length,0);assert(h.banner);

const streaming={querySelector:s=>s==='.anim-blink'?{}:null,lastElementChild:chatRow('aop-msg-ai')};
h=await harness({query:{'.aop-msgs':streaming}});
assert.equal(h.replacements.length,0);

/* ── focus left inside a closed dialog does not defer ────────────────────── */
h=await harness({activeField:field({value:'',hidden:true})});
assert.equal(h.replacements.length,1,'a hidden, unfocused-in-practice editor must not defer');

/* ── an open modal dialog still defers, and releases when it closes ──────── */
h=await harness({dialogs:[{closest:()=>null,getClientRects:()=>[{}]}]});
assert.equal(h.replacements.length,0);assert(h.banner);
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

/* ── release stamping ────────────────────────────────────────────────────── */
const dir=await mkdtemp(join(tmpdir(),'aop-release-'));
try{
  for(const name of ['index.html','aop-entry.html'])await writeFile(join(dir,name),'<meta name="aop-release" content="development">');
  execFileSync('python3',[new URL('./stamp_release.py',import.meta.url).pathname,dir,latest]);
  assert.equal(JSON.parse(await readFile(join(dir,'assets/data/release.json'),'utf8')).version,latest);
  assert((await readFile(join(dir,'index.html'),'utf8')).includes(latest));
}finally{await rm(dir,{recursive:true,force:true});}
console.log('PASS — release stamping, automatic cache-busted update, unsaved-edit protection (live draft check, selects, unmounted editors), chat busy vs idle, modal deferral, offline failure, and reload-loop guard.');
