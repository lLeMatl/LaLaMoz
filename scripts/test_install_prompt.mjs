/* Real Chromium layout and browser-event installation contract, no native-install claims.
 * Install v3: the offer comes 30 s after signup (name + phone), and the native
 * «Install and create shortcut» dialog is raised only from the user's click. */
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
// Load puppeteer the same way as the rest of the suite: repo install first, /tmp fallback.
let puppeteer;try{puppeteer=(await import('puppeteer')).default;}catch{try{puppeteer=createRequire(import.meta.url)('puppeteer');}catch{try{puppeteer=createRequire('/tmp/package.json')('puppeteer');}catch{
 /* A full puppeteer download is not always possible (restricted CI); puppeteer-core plus an
  * explicit CHROME_PATH is enough for this layout contract. */
 try{puppeteer=process.env.CHROME_PATH?(await import('puppeteer-core')).default:null;}catch{
  try{puppeteer=process.env.CHROME_PATH?createRequire('/tmp/chrometest/package.json')('puppeteer-core'):null;}catch{puppeteer=null;}}
 if(!puppeteer){console.log('SKIP install: puppeteer missing');process.exit(0);}}}}
const js=await readFile('assets/js/install-prompt.js','utf8'),css=await readFile('assets/css/app.css','utf8'),
 uiCss=await readFile('assets/css/install-prompt.css','utf8');
const browser=await puppeteer.launch({headless:'shell',executablePath:process.env.CHROME_PATH,args:['--no-sandbox']});
try{
/* One page load. Storage objects are passed as plain objects: a Map does not survive
 * page.evaluate() serialization (it arrives as {}), which made every storage call throw.
 * Seeding a storage object is how a reload with existing session/localStorage is modelled. */
async function fixture({standalone=false,shell='main',session={},local={}}={}){
 const page=await browser.newPage();
 await page.setViewport({width:320,height:480});
 await page.setContent('<html lang="fa" dir="rtl"><head><meta name="aop-release" content="test-release"></head>'+
  '<body data-aop-shell="'+shell+'"><button id="trigger">بازکردن</button><button id="manual" data-aop-install>نصب برنامه</button>'+
  '<main id="aop-main" tabindex="-1"></main></body></html>');
 await page.addStyleTag({content:css});
 /* Both real pages load the shared card stylesheet; the entry page used to miss it. */
 await page.addStyleTag({content:uiCss});
 await page.evaluate(({standalone,session,local})=>{
  const store=(seed)=>{const map=new Map(Object.entries(seed||{}));return {getItem:k=>map.has(k)?map.get(k):null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k)};};
  window.__now=1000000;window.__tick=null;window.__hidden=false;window.__prompts=0;
   Object.defineProperty(window,'sessionStorage',{value:store(session),configurable:true});
  Object.defineProperty(window,'localStorage',{value:store(local),configurable:true});
  Object.defineProperty(document,'hidden',{get:()=>window.__hidden,configurable:true});
  Date.now=()=>window.__now;
  window.setInterval=f=>{window.__tick=f;return 1;};
  window.matchMedia=q=>({matches:standalone&&q.includes('standalone'),media:q});
 },{standalone,session,local});
 await page.addScriptTag({content:js});
 const tick=(offset,hidden)=>{ if(hidden!==undefined) return page.evaluate(h=>{window.__hidden=h;window.__tick();},hidden); return page.evaluate(d=>{window.__now+=d;window.__tick();},offset); };
 /* The real signup path stores the instant in localStorage (install-prompt.js) — the
    fixture does the same so the 30 s window is anchored to the signup, not to the clock. */
 const signup=()=>page.evaluate(()=>{localStorage.setItem('aop.install.invited-at.v1',String(Date.now()));dispatchEvent(new Event('aop:auth-signed-in'));});
 const deferred=(outcome)=>page.evaluate(outcome=>{const e=new Event('beforeinstallprompt',{cancelable:true});e.preventDefault=()=>{};e.prompt=()=>{window.__prompts++;return Promise.resolve();};e.userChoice=Promise.resolve({outcome});dispatchEvent(e);},outcome);
 const prompts=()=>page.evaluate(()=>window.__prompts);
 /* A real page always has a focused opener (the button the user last tapped). */
 await page.evaluate(()=>document.querySelector('#trigger').focus());
 /* The card waits for the page to settle after load (no jump mid-render). */
 await tick(0);await tick(6000);
 return {page,tick,signup,deferred,prompts};
}

/* ── 1) Nothing before signup; 30 s after signup the modal appears once ── */
{
 const {page,tick,signup}=await fixture();
 await tick(120000);
 assert.equal(await page.$('dialog'),null,'no install card before signup');
 await signup();
 await tick(29000);
 assert.equal(await page.$('dialog'),null,'nothing 29 s after signup');
 await tick(1001); /* the clock ticks on visibilitychange / pagehide / interval */
 await page.waitForSelector('dialog[open]',{timeout:3000});
 await tick(5000);
 assert.equal((await page.$$('dialog')).length,1,'not stacked');
 await page.close();
}

/* ── 2) No native event yet: honest guidance, no dead button, fits every screen ── */
{
 const {page,tick,signup}=await fixture();
 await signup();await tick(30001);
 await page.waitForSelector('dialog[open]');
 assert.equal(await page.$eval('dialog',d=>d.getAttribute('data-ready')),'0');
 assert.equal(await page.$eval('[data-help]',e=>e.hidden),false,'guidance is visible');
 assert.match(await page.$eval('[data-help]',e=>e.textContent),/Install and create shortcut/);
 assert.equal(await page.$eval('[data-install]',e=>getComputedStyle(e).display),'none','no fake install button');
 for(const [width,height] of [[320,480],[245,260],[844,390],[1280,800]]){
  await page.setViewport({width,height});
  const fit=await page.$eval('dialog',d=>{const r=d.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&d.scrollWidth<=d.clientWidth+1;});
  assert.ok(fit,'dialog contained at '+width+'x'+height);
 }
 /* The card must be styled, not raw markup: the onboarding page rendered it with no
    CSS at all before install-prompt.css existed. */
 const look=await page.$eval('dialog',d=>{
  const cs=getComputedStyle(d),h2=getComputedStyle(d.querySelector('h2'));
  const b=d.querySelector('[data-later]').getBoundingClientRect();
  return {bg:cs.backgroundImage!=='none'||cs.backgroundColor!=='rgba(0, 0, 0, 0)',border:parseFloat(cs.borderTopWidth)>0,
   radius:cs.clipPath!=='none',h2:parseFloat(h2.fontSize)>=17,btn:Math.round(b.height),
   dir:cs.direction,text:cs.textAlign};
 });
 assert.ok(look.bg&&look.border&&look.radius,'the card has a real surface, not raw markup');
 assert.equal(look.h2,true,'the heading has its own size');
 assert.ok(look.btn>=44,'tap targets are at least 44 px (got '+look.btn+')');
 assert.equal(look.dir,'rtl','the card keeps the page direction');
 await page.keyboard.press('Escape');
 await page.waitForFunction(()=>!document.querySelector('dialog'));
 assert.equal(await page.$('dialog'),null);
 assert.equal(await page.evaluate(()=>document.activeElement.id),'trigger','focus returns to the opener');
 await page.close();
}

/* ── 2c) The signed-in user's real path: signup on the entry page, then the app ──
 * The installed-card hand-off happens through localStorage, so a later load of the
 * main shell must still offer 30 s after the signup — and only from the real event. */
{
 const page=await browser.newPage();
 await page.setViewport({width:390,height:844});
 await page.setContent('<html lang="fa" dir="rtl"><head><meta name="aop-release" content="test-release"></head>'+
  '<body data-aop-shell="main"><button id="trigger">بازکردن</button></body></html>');
 /* Signed up 31 s ago in the onboarding tab: only the time is stored, never identity. */
 await page.evaluate(()=>{
  const map=new Map([['aop.install.invited-at.v1',String(Date.now()-31000)]]);
  Object.defineProperty(window,'localStorage',{value:{getItem:k=>map.has(k)?map.get(k):null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k)},configurable:true});
  const s=new Map();
  Object.defineProperty(window,'sessionStorage',{value:{getItem:k=>s.has(k)?s.get(k):null,setItem:(k,v)=>s.set(k,String(v)),removeItem:k=>s.delete(k)},configurable:true});
 });
 await page.addStyleTag({content:uiCss});
 await page.evaluate(()=>document.querySelector('#trigger').focus());
 await page.addScriptTag({content:js});
 /* Other layers come later in a real page; here only the settle window applies. */
 await page.waitForSelector('dialog[open]',{timeout:8000});
 assert.equal(await page.$eval('dialog',d=>d.getAttribute('data-ready')),'0','no browser event yet');
 const diag=await page.evaluate(()=>window.AOPInstall.debug());
 assert.equal(diag.shownThisSession,true,'the offer really opened once');
 assert.equal(diag.mainShell,true,'on the main shell');
 await page.close();
}

/* ── 2b) A dismissed fullscreen gate (still in the DOM, display:none) must not block ── */
{
 const {page,tick,signup}=await fixture();
 await signup();
 await page.evaluate(()=>{const g=document.createElement('div');g.id='aop-fullscreen-gate';g.innerHTML='<button>ادامه بدون تمام‌صفحه</button>';document.body.append(g);});
 await tick(31000);
 assert.equal(await page.$('dialog'),null,'the visible gate wins');
 /* The user tapped «ادامه بدون تمام‌صفحه»: the element stays, only its display changes. */
 await page.evaluate(()=>{document.querySelector('#aop-fullscreen-gate').style.display='none';});
 await tick(1000);
 await page.waitForSelector('dialog[open]','a dismissed gate no longer blocks the 30 s offer');
 assert.equal(await page.$eval('#aop-fullscreen-gate',e=>e.hasAttribute('hidden')),false,'(the gate is still in the DOM — the old check matched it)');
 assert.equal(typeof await page.evaluate(()=>window.AOPInstall.debug().blockedBy),'object','AOPInstall.debug() explains the state');
 await page.close();
}

/* ── 3) The browser prompt is raised once, from the click, with the real event ── */
{
 const {page,tick,signup,deferred,prompts}=await fixture();
 await signup();await tick(30001);
 await page.waitForSelector('dialog[open]');
 await deferred('accepted');
 await page.waitForFunction(()=>document.querySelector('dialog').getAttribute('data-ready')==='1');
 assert.equal(await prompts(),0,'never prompted without a click');
 await page.click('[data-install]');
 await new Promise(r=>setTimeout(r,50));
 assert.equal(await prompts(),1,'prompt() from the click');
 await page.waitForFunction(()=>!document.querySelector('dialog'));
 assert.equal(await page.$('dialog'),null,'closed after acceptance');
 await page.close();
}

/* ── 4) «Dismiss» inside the browser dialog is treated as «not now» ── */
{
 const {page,tick,signup,deferred}=await fixture();
 await signup();await tick(30001);
 await page.waitForSelector('dialog[open]');
 await deferred('dismissed');
 await page.waitForFunction(()=>document.querySelector('dialog').getAttribute('data-ready')==='1');
 await page.click('[data-install]');
 await page.waitForFunction(()=>!document.querySelector('dialog'));
 await tick(60000);
 assert.equal(await page.$('dialog'),null,'not asked again in the same session');
 await page.close();
}

/* ── 5) Manual entry (quick access / entry page) and «دیگر نشانم نده» ── */
{
 const {page,tick,signup}=await fixture();
 await signup();await tick(30001);
 await page.waitForSelector('dialog[open]');
 await page.click('[data-later]');
 await page.waitForFunction(()=>!document.querySelector('dialog'));
 await tick(60000);
 assert.equal(await page.$('dialog'),null,'«فعلاً نه» holds for the session');
 await page.click('#manual');
 await page.waitForSelector('dialog[open]');
 assert.equal(await page.$eval('[data-never]',e=>e.hidden),true,'no «never» on a manual open');
 assert.equal(await page.$eval('dialog',d=>d.dir),'rtl');
 await page.click('[data-later]');
 await page.waitForFunction(()=>!document.querySelector('dialog'));
 /* The opt-out is per release: a fresh load with that marker never auto-offers again. */
 const guarded=await fixture({local:{'aop.install.never.v1':'test-release'}});
 await guarded.signup();await guarded.tick(60000);
 assert.equal(await guarded.page.$('dialog'),null,'an opted-out release is not offered again');
 await guarded.page.close();
 /* The explicit quick-access entry keeps working: it is the user's own action. */
 await page.click('#manual');
 await page.waitForSelector('dialog[open]');
 await page.close();
}

/* ── 5b) «دیگر نشانم نده» on the automatic card stops later offers ── */
{
 const {page,tick,signup}=await fixture();
 await signup();await tick(30001);
 await page.waitForSelector('dialog[open]');
 await page.click('[data-never]');
 await page.waitForFunction(()=>!document.querySelector('dialog'));
 await page.evaluate(()=>{window.__now+=600000;window.__tick&&window.__tick();});
 await page.evaluate(()=>dispatchEvent(new Event('aop:auth-signed-in')));
 await page.evaluate(()=>{window.__now+=31000;window.__tick();});
 await new Promise(r=>setTimeout(r,100));
 assert.equal(await page.$('dialog'),null,'«دیگر نشانم نده» is remembered');
 await page.close();
}

/* ── 6) Deferred while another layer owns the screen ── */
{
 const {page,tick,signup}=await fixture();
 await signup();
 await page.evaluate(()=>{const blocker=document.createElement('div');blocker.className='aop-site-tour';document.body.append(blocker);});
 await tick(31000);
 assert.equal(await page.$('dialog'),null,'waits for the tour to end');
 await page.evaluate(()=>document.querySelector('.aop-site-tour').remove());
 await tick(1000);
 await page.waitForSelector('dialog[open]','opens as soon as the screen is free');
 await page.close();
}

/* ── 7) Onboarding shell and installed (standalone) app never auto-ask ── */
{
 const entry=await fixture({shell:'entry'});
 await entry.signup();await entry.tick(31000);
 assert.equal(await entry.page.$('dialog'),null,'no card over onboarding/video');
 await entry.page.click('#manual');
 await entry.page.waitForSelector('dialog[open]','the entry-page install button works');
 await entry.page.close();

 const installed=await fixture({standalone:true});
 await installed.signup();await installed.tick(31000);
 assert.equal(await installed.page.$('dialog'),null,'installed app is never asked');
 await installed.page.click('#manual');
 await new Promise(r=>setTimeout(r,50));
 assert.equal(await installed.page.$('dialog'),null,'manual entry is silent too');
 await installed.page.close();
}

const guidanceJS=await readFile('assets/js/browser-guidance.js','utf8'),guidanceCSS=await readFile('assets/css/browser-guidance.css','utf8');
for(const [ua,expected,android] of [
 ['Mozilla/5.0 (Linux; Android 14; wv) Chrome/120 Mobile Safari/537.36',true,true],
 ['Mozilla/5.0 (iPhone) AppleWebKit/605.1 Instagram',true,false],
 ['Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile Safari/537.36',false,false],
 ['Mozilla/5.0 (iPhone) Version/17 Mobile Safari/605.1',false,false]
]){
 const g=await browser.newPage();await g.setViewport({width:320,height:480});
 await g.setContent('<html dir="rtl"><body>Onboarding</body></html>');
 await g.evaluate(ua=>{Object.defineProperty(navigator,'userAgent',{value:ua});window.matchMedia=()=>({matches:false});},ua);
 await g.addStyleTag({content:guidanceCSS});await g.addScriptTag({content:guidanceJS});
 assert.equal(!!await g.$('.aop-browser-guidance'),expected);
 if(expected){await g.click('summary');const fit=await g.$eval('aside',e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&e.scrollWidth<=e.clientWidth+1;});assert.ok(fit);assert.equal(!!await g.$('a[href^="intent:"]'),android);await g.click('button:last-of-type');assert.equal(await g.$('aside'),null);}
 await g.close();
}
console.log('PASS install: 30 s after signup, once/session, click-only native prompt, dismissed=later, guidance fallback, deferral, onboarding/standalone guards, Escape/focus, responsive bounds');
}finally{await browser.close();}
