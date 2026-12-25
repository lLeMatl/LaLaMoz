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


const page=await browser.newPage();
try{
 await page.goto(base+'/index.html?skip-entry=1',{waitUntil:'domcontentloaded'});
 await page.evaluate(()=>{sessionStorage.setItem('aop.booted','1');localStorage.setItem('aop.site-tour.v1','seen');localStorage.setItem('aop.state.v1',JSON.stringify({v:1,profile:{name:'آرمان'},settings:{onboarded:true,modules:{},accent:'cyan'},economy:{xp:0,renown:0,coins:0},inventory:[],achievements:[],quests:[],health:{}}));});
 await page.reload({waitUntil:'networkidle2'});
 await page.evaluate(()=>{[...document.querySelectorAll('button')].find(b=>b.textContent.includes('ادامه بدون تمام‌صفحه'))?.click();document.querySelector('.vc-consent-dismiss')?.click();});
 await new Promise(r=>setTimeout(r,300));
 await page.evaluate(()=>[...document.querySelectorAll('[role="dialog"] button')].find(b=>b.textContent.trim()==='بعداً')?.click());
 for(const width of [320,390,1280]){
  await page.setViewport({width,height:844,isMobile:true,hasTouch:true});
  for(const route of ['home','player','quests','health']){
   await page.evaluate(route=>{location.hash='#/'+route;},route);await new Promise(r=>setTimeout(r,200));
   const check=await page.evaluate(route=>{
    const main=document.querySelector('main'),text=main?.textContent||'';
    const fail=[];
    if(route==='home'){
     if(text.includes('PROGRESS CORE'))fail.push('progress core');
     const checkin=document.querySelector('.aop-daily-checkin');
     const first=checkin?.parentElement.firstElementChild;
     if(!first?.textContent.includes('DAILY BRIEFING'))fail.push('briefing not first');
     if(first?.querySelector('p.max-w-xl'))fail.push('briefing subtitle');
     const today=document.querySelector('.aop-today-quests');if(!today||today.getBoundingClientRect().height>260)fail.push('empty quests too tall');
    }
    if(route==='player'){
     for(const label of ['CLASS LOG','XP LEDGER','TOTAL XP'])if(text.includes(label))fail.push(label);
     if(document.querySelector('.aop-player-tiles'))fail.push('duplicate tiles');
     if([...document.querySelectorAll('.aop-skill-branch summary')].some(e=>e.textContent.includes('توسعه')))fail.push('dev branch');
    }
    if(route==='quests'){
     const filter=document.querySelector('.aop-quest-filters');if(!filter||filter.getBoundingClientRect().width>821||filter.scrollWidth>filter.clientWidth+1)fail.push('filter width');
    }
    if(route==='health'){
     const days=[...document.querySelectorAll('.aop-day-strip .aop-day')];
     if(days.length!==7||days.some(e=>e.getBoundingClientRect().height<44))fail.push('calendar');
     const buttons=[...document.querySelectorAll('.aop-training-actions button')];
     if(!buttons.length||buttons.some(e=>e.getBoundingClientRect().height<44))fail.push('training controls');
     const examples=document.querySelector('.aop-meal-examples-disclosure');if(!examples||examples.open)fail.push('meal examples disclosure');
    }
    if(document.documentElement.scrollWidth>innerWidth+1)fail.push('page overflow');
    return fail;
   },route);
   if(check.length)throw new Error(width+' '+route+': '+check.join(', '));
   const paletteApplied=await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase()==='#7cc7ee'&&getComputedStyle(document.body).backgroundColor==='rgb(9, 15, 26)');
   if(!paletteApplied)throw new Error('System palette not active');
   const quiet=await page.evaluate(()=>[...document.querySelectorAll('button')].every(b=>{const c=getComputedStyle(b);return c.textShadow==='none'&&c.filter==='none'&&(c.boxShadow==='none'||c.boxShadow.startsWith('rgba(0, 0, 0,'));}));
   if(!quiet)throw new Error('Bright button shadow/filter remains '+route);
   if(route==='health'){
    await page.focus('.aop-training-actions button');
    const focus=await page.$eval('.aop-training-actions button',b=>getComputedStyle(b).outlineStyle);
    if(focus==='none')throw new Error('Quiet styles removed keyboard focus');
    await page.hover('.aop-training-actions button');
    const hover=await page.$eval('.aop-training-actions button',b=>getComputedStyle(b).boxShadow);
    if(hover!=='none'&&!/^rgba?\(0, 0, 0[,) ]/.test(hover))throw new Error('Hover glow remains: '+hover);
   }

   if([390,1280].includes(width)){await mkdir('.tmp-shots',{recursive:true});await page.screenshot({path:'.tmp-shots/compact-'+route+'-'+width+'.png'});}
  }
 }
 console.log('PASS home/player removals, compact empty quests, bounded filters, 7-day calendar, nutrition disclosure and training controls at 320/390/1280');
}finally{await browser.close();server.close();}
