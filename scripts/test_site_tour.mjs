/* Browser regression: settings corner preference, safe UI removal and persistence.
   No puppeteer installed -> explicit skip. */
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2',
  '.mp4': 'video/mp4', '.webmanifest': 'application/manifest+json',
};

let puppeteer = null;
const tryImport = async (spec) => { try { const m = await import(spec); return m.default || m; } catch { return null; } };
puppeteer = await tryImport('puppeteer');
if (!puppeteer) { try { const { createRequire } = await import('node:module'); puppeteer = createRequire('/tmp/package.json')('puppeteer'); } catch { puppeteer = null; } }
if (!puppeteer) { console.log('magicbox route: SKIPPED (puppeteer not installed)'); process.exit(0); }

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const abs = normalize(join(ROOT, rel));
    if (!abs.startsWith(normalize(ROOT + sep)) && abs !== normalize(ROOT)) { res.writeHead(403).end(); return; }
    const body = await readFile(abs);
    res.writeHead(200, { 'Content-Type': MIME[extname(abs)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404).end('not found'); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const launchOpts = { headless: 'shell', args: ['--no-sandbox', '--disable-dev-shm-usage'] };
if (process.env.CHROME_PATH) launchOpts.executablePath = process.env.CHROME_PATH;
let browser;
try { browser = await puppeteer.launch(launchOpts); }
catch (err) { console.log('magicbox route: SKIPPED (browser could not launch)'); server.close(); process.exit(0); }

const page = await browser.newPage();
await page.evaluateOnNewDocument(()=>{
 const set=window.setInterval,clear=window.clearInterval;window.__tourPolls=new Set();
 window.setInterval=function(fn,ms,...args){const id=set.call(this,fn,ms,...args);if(ms===120)window.__tourPolls.add(id);return id;};
 window.clearInterval=function(id){window.__tourPolls.delete(id);return clear.call(this,id);};
});
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));

const failures = [];
async function dismissOverlays() {
  for (let i = 0; i < 8; i++) {
    const clicked = await page.evaluate(() => {
      const options = ['ادامه بدون تمام‌صفحه', 'بعداً', 'فعلاً', 'رد این بخش'];
      const button = [...document.querySelectorAll('button')].find(b => options.some(t => b.innerText.includes(t)) && b.getBoundingClientRect().width && getComputedStyle(b).visibility !== 'hidden');
      if (button) button.click();
      return !!button;
    });
    if (!clicked) break;
    await new Promise(r => setTimeout(r, 350));
  }
}
await page.goto(`${base}/index.html?skip-entry=1`, { waitUntil: 'domcontentloaded', timeout: 45000 });
await page.evaluate(() => {
  localStorage.setItem('aop.state.v1', JSON.stringify({
    v: 1, profile: { name: 'آرمان', focus: '' },
    settings: { onboarded: true, modules: {}, accent: 'cyan' },
    economy: { xp: 0, renown: 0, coins: 0 },
    inventory: [], achievements: [], quests: [], health: {},
  }));
});
await page.reload({ waitUntil: 'networkidle2', timeout: 45000 }).catch(() => {});
await page.waitForSelector('#aop-main main, main#aop-main', { timeout: 20000 }).catch(() => {});
await new Promise((r) => setTimeout(r, 600));
await dismissOverlays();



await mkdir('.tmp-shots',{recursive:true});
await page.evaluate(()=>document.querySelector('.vc-consent-dismiss')?.click());
const checkinFirst=await page.evaluate(()=>{const card=document.querySelector('.aop-daily-checkin'),first=card?.parentElement.firstElementChild;return !!card&&first?.textContent.includes('DAILY BRIEFING')&&!first.textContent.includes('هنوز ماموریتی')&&!document.querySelector('main')?.textContent.includes('PROGRESS CORE');});
if(!checkinFirst)throw new Error('Briefing must be first without subtitle or progress core');
const originalRoute=await page.evaluate(()=>location.hash);
// بند ۲ گزارش QA: تور خودش باز نمی‌شود — اول یک پرسش کوچک می‌آید
// («راهنمای کوتاه را ببینم؟») و تور فقط با «بله» شروع می‌شود
// (assets/js/site-tour.js: askKey و data-ask). این تست هرگز آن پرسش را جواب
// نمی‌داد، پس .aop-site-tour-tip تا ابد ظاهر نمی‌شد و خطا در waited-for selector
// گم می‌شد. «بله» را می‌زنیم و بعد همان انتظار قبلی را داریم.
await page.waitForSelector('.aop-tour-ask [data-ask="yes"]', { timeout: 20000 });
await page.evaluate(() => document.querySelector('.aop-tour-ask [data-ask="yes"]').click());
await page.waitForSelector('.aop-site-tour-tip',{timeout:20000}).catch(async e=>{console.log(await page.evaluate(()=>({dialogs:[...document.querySelectorAll('[role=dialog]')].map(x=>({label:x.getAttribute('aria-label'),visible:x.getBoundingClientRect().width})),active:document.activeElement.tagName,boot:document.body.innerText.includes('SYSTEM BOOT'),tour:!!window.AopSiteTour})));throw e;});
if(await page.evaluate(()=>document.querySelector('.aop-site-tour-tip').dataset.mode!=='menu'))throw new Error('Choice menu missing');
await page.screenshot({path:'.tmp-shots/tour-section-picker-390.png'});
if(await page.evaluate(()=>location.hash)!==originalRoute)throw new Error('Tour navigated before choice');
await page.evaluate(()=>document.querySelector('[data-group="0"]').click());
await page.waitForFunction(()=>!document.querySelector('.aop-site-tour-tip [data-action="next"]').disabled);
if(await page.evaluate(()=>window.__tourPolls.size))throw new Error('Tour continues polling after target readiness');
await page.keyboard.press('ArrowLeft');
await page.waitForFunction(()=>document.querySelector('.aop-site-tour-tip').dataset.step==='1'&&!document.querySelector('.aop-site-tour-tip [data-action="next"]').disabled);
await page.keyboard.press('ArrowRight');
await page.waitForFunction(()=>document.querySelector('.aop-site-tour-tip').dataset.step==='0'&&!document.querySelector('.aop-site-tour-tip [data-action="next"]').disabled);
for(const width of [320,390,1280]){
 await page.setViewport({width,height:width===1280?800:width===844?390:844,isMobile:true,hasTouch:true});
 await page.waitForFunction(()=>{const r=document.querySelector('.aop-site-tour-tip').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1;});
 const r=await page.$eval('.aop-site-tour-tip',el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom};});
 if(r.top<0||r.bottom>(width===1280?800:width===844?390:844)+1)throw new Error(JSON.stringify(r));
}
for(let i=0;i<13;i++){
 if([4,7,10].includes(i)){
  await page.waitForFunction(()=>document.querySelector('.aop-site-tour-tip').dataset.mode==='menu');
  const group=[4,7,10].indexOf(i)+1;
  await page.evaluate(g=>document.querySelector('[data-group="'+g+'"]').click(),group);
 }

 await page.waitForFunction(()=>!document.querySelector('.aop-site-tour-tip [data-action="next"]').disabled);
 for(const width of [320,390,844,1280]){
  await page.setViewport({width,height:width===1280?800:width===844?390:844,isMobile:true,hasTouch:true});
  await new Promise(r=>setTimeout(r,350));
  const geometry=await page.evaluate(()=>{
   const tip=document.querySelector('.aop-site-tour-tip'),ring=document.querySelector('.aop-site-tour-ring');
   const t=tip.getBoundingClientRect(),r=ring.getBoundingClientRect();
   const selector=ring.dataset.target;
   const el=selector==='@backup'?[...document.querySelectorAll('main button')].find(e=>e.textContent.includes('دانلود پشتیبان'))?.closest('.hair'):selector==='@appearance'?document.querySelector('.aop-corner-settings')?.closest('.frame'):selector==='@stats'?[...document.querySelectorAll('main .frame')].find(e=>[...e.querySelectorAll('.tech')].some(t=>t.textContent.trim()==='STATS')):document.querySelector(selector);
   const a=el?.getBoundingClientRect();
   const controls=[...tip.querySelectorAll('.aop-site-tour-top button,.aop-site-tour-actions button')].filter(e=>e.getClientRects().length);
   const reachable=controls.every(e=>{const b=e.getBoundingClientRect();const hit=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);return b.top>=t.top&&b.bottom<=t.bottom&&e.contains(hit);});
   return {reachable,fallback:tip.dataset.placement==='bounded-fallback',contentFits:tip.scrollWidth<=tip.clientWidth+1&&[...tip.querySelectorAll('button,h2,p,progress')].filter(e=>e.getClientRects().length).every(e=>{const b=e.getBoundingClientRect();return b.left>=t.left+1&&b.right<=t.right-1;}),step:tip.dataset.step,hidden:ring.hidden,inside:t.left>=11&&t.right<=innerWidth-11&&t.top>=11&&t.bottom<=innerHeight-11,
    overlap:Math.max(0,Math.min(t.right,r.right)-Math.max(t.left,r.left))*Math.max(0,Math.min(t.bottom,r.bottom)-Math.max(t.top,r.top)),
    error:a?Math.max(Math.abs(r.left-Math.max(12,a.left)),Math.abs(r.top-Math.max(12,a.top)),Math.abs(r.right-Math.min(innerWidth-12,a.right)),Math.abs(r.bottom-Math.min(innerHeight-12,a.bottom))):999};
  });
  if(!geometry.reachable||!geometry.contentFits||!geometry.inside||geometry.hidden||(geometry.overlap>1&&!geometry.fallback)||geometry.error>1)throw new Error('Anchor geometry '+width+' '+JSON.stringify(geometry));
  if([0,3,7,9,11].includes(i)&&[390,1280].includes(width))await page.screenshot({path:'.tmp-shots/tour-v2-'+i+'-'+width+'.png'});
 }
 if([3,11,12].includes(i)){
  await page.setViewport({width:320,height:360,isMobile:true,hasTouch:true});await new Promise(r=>setTimeout(r,100));
  const usable=await page.evaluate(()=>{const tip=document.querySelector('.aop-site-tour-tip'),content=tip.querySelector('.aop-site-tour-content');content.scrollTop=content.scrollHeight;const r=tip.getBoundingClientRect();return r.top>=11&&r.bottom<=innerHeight-11&&[...tip.querySelectorAll('.aop-site-tour-top button,.aop-site-tour-actions button')].every(e=>{const b=e.getBoundingClientRect();return b.top>=r.top&&b.bottom<=r.bottom&&e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));});});
  if(!usable)throw new Error('Reported step has unreachable controls '+i);
  await page.setViewport({width:1280,height:800,isMobile:true,hasTouch:true});await new Promise(r=>setTimeout(r,100));
 }
 if(i===3){
  await page.evaluate(()=>{const el=[...document.querySelectorAll('main .frame')].find(e=>[...e.querySelectorAll('.tech')].some(t=>t.textContent.trim()==='STATS'));el.style.transform='translate(7px, 9px)';});
  await new Promise(r=>setTimeout(r,80));
  const aligned=await page.evaluate(()=>{const el=[...document.querySelectorAll('main .frame')].find(e=>[...e.querySelectorAll('.tech')].some(t=>t.textContent.trim()==='STATS'));const a=el.getBoundingClientRect(),r=document.querySelector('.aop-site-tour-ring').getBoundingClientRect();el.style.transform='';return Math.abs(r.left-Math.max(12,a.left))<=1&&Math.abs(r.top-Math.max(12,a.top))<=1;});
  if(!aligned)throw new Error('Ring did not follow target transform');
 }
 if(i===0){await page.keyboard.press('Tab');if(!await page.$eval('.aop-site-tour-tip',el=>el.contains(document.activeElement)))throw new Error('Focus escaped guide');}
 await page.evaluate(()=>document.querySelector('.aop-site-tour-tip [data-action="next"]').click());
 await new Promise(r=>setTimeout(r,120));
}
await page.waitForFunction(()=>document.querySelector('.aop-site-tour-tip').dataset.mode==='menu');
await page.evaluate(()=>document.querySelector('[data-action="skip"]').click());
await page.waitForFunction(()=>!document.querySelector('.aop-site-tour'));
if(await page.evaluate(()=>document.querySelector('#root').inert))throw new Error('Root stayed inert');
await page.reload({waitUntil:'networkidle2'});
await new Promise(r=>setTimeout(r,2100));
if(await page.$('.aop-site-tour'))throw new Error('Automatic tour repeated');
await page.evaluate(()=>window.dispatchEvent(new Event('aop:training')));
await page.waitForSelector('.aop-site-tour-tip');
// Simulate browser chrome/keyboard/zoom visual viewports without claiming other engines.
await page.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
await page.evaluate(()=>{window.__originalVV=Object.getOwnPropertyDescriptor(window,'visualViewport');window.__mockVV=new EventTarget();Object.assign(window.__mockVV,{width:270,height:300,offsetLeft:18,offsetTop:75});Object.defineProperty(window,'visualViewport',{configurable:true,value:window.__mockVV});});
// Reopen so listeners attach to the synthetic viewport as on a real browser.
await page.evaluate(()=>{window.AopSiteTour.close();window.dispatchEvent(new Event('aop:training'));});
async function assertVisualViewport(){
 await new Promise(r=>setTimeout(r,120));
 const fit=await page.evaluate(()=>{const r=document.querySelector('.aop-site-tour-tip').getBoundingClientRect(),v=window.visualViewport;return {fit:r.left>=v.offsetLeft+11&&r.right<=v.offsetLeft+v.width-11&&r.top>=v.offsetTop+11&&r.bottom<=v.offsetTop+v.height-11,overflow:document.querySelector('.aop-site-tour-tip').scrollWidth-document.querySelector('.aop-site-tour-tip').clientWidth};});
 if(!fit.fit||fit.overflow>1)throw new Error('Visual viewport clipping '+JSON.stringify(fit));
}
await assertVisualViewport();
await page.evaluate(()=>{Object.assign(window.__mockVV,{width:245,height:260,offsetLeft:30,offsetTop:110});window.__mockVV.dispatchEvent(new Event('scroll'));});
await assertVisualViewport();
await page.evaluate(()=>document.querySelector('[data-group="0"]').click());
await assertVisualViewport();
await page.evaluate(()=>{window.AopSiteTour.close();Object.defineProperty(window,'visualViewport',window.__originalVV);window.dispatchEvent(new Event('aop:training'));});
await page.waitForSelector('.aop-site-tour-tip');
await page.keyboard.press('Escape');
await page.waitForFunction(()=>!document.querySelector('.aop-site-tour'));
for(const width of [320,390,1280]){
 await page.setViewport({width,height:844});
 const fits=await page.$eval('.aop-voice-header-trigger',b=>{const t=b.querySelector('.aop-voice-header-label').getBoundingClientRect(),i=b.querySelector('svg').getBoundingClientRect(),r=b.getBoundingClientRect(),line=getComputedStyle(b,'::after');return i.right<t.left&&i.left>=r.left&&t.right<=r.right&&line.borderInlineStartWidth==='1px'&&r.right<=innerWidth;});
 if(!fits)throw new Error('Voice label/separator/icon layout '+width);
}
await page.evaluate(()=>{location.hash='#/health';});
await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='ورزش با وزن بدن'));
await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='ورزش با وزن بدن').click());
await page.waitForFunction(()=>document.querySelector('.aw-title')?.textContent==='ورزش با وزن بدن',{timeout:25000});
if(!await page.$('.aw-program'))throw new Error('Home training library has no programs');
for(const legacy of ['focus','consult','history']){
 await page.evaluate(legacy=>{window.AOP.workoutView=legacy;location.hash='#/workout';window.dispatchEvent(new Event('aop:workout-sub'));},legacy);
 await new Promise(r=>setTimeout(r,150));
 if(await page.$('.aw-action'))throw new Error('Retired workout dashboard resurfaced');
 if(await page.$eval('.aw-title',e=>e.textContent)!=='ورزش با وزن بدن')throw new Error('Legacy view not replaced');
}
if(errors.length)throw new Error(errors.join('\n'));
await browser.close();server.close();
console.log('PASS — automatic once-only guide, all 13 steps, 320/390/844-landscape/1280 exact anchors, bounded fallback where needed and hit-tested reachable controls, focus containment, manual replay and Escape');
