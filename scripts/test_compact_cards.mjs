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
if (!puppeteer) { console.log('compact cards: SKIPPED (puppeteer not installed)'); process.exit(0); }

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
catch (err) { console.log('compact cards: SKIPPED (browser could not launch)'); server.close(); process.exit(0); }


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
   const check=await page.evaluate(({route,width})=>{
    const main=document.querySelector('main'),text=main?.textContent||'';
    const fail=[];
    if(route==='home'){
     if(text.includes('PROGRESS CORE'))fail.push('progress core');
     const checkin=document.querySelector('.aop-daily-checkin');
     const first=checkin?.parentElement.firstElementChild;
     if(!first?.textContent.includes('DAILY BRIEFING'))fail.push('briefing not first');
     if(first?.querySelector('p.max-w-xl'))fail.push('briefing subtitle');
     const today=document.querySelector('.aop-today-quests');
     if(!today)fail.push('empty quests card missing');
     else{
      // سقفِ ۲۶۰px از کامیتِ 84824f0 (خروجِ اولیهٔ پروژه) می‌آمد و مالِ زمانی بود که
      // حالتِ خالی فقط یک متن بود. از e80712d («fix(ux): … empty dashboard …»)
      // به‌جای «هنوز مأموریتی نیست» پنلِ «از همین‌جا شروع کن» می‌گذارد — تصمیمِ
      // عمدیِ محصول. ارتفاعِ واقعیِ امروز (اندازه‌گیری با درایور، quests=[]):
      //   320px → 332 · 390px → 311 · 1280px → 288   (هدر 63/42/42 + جداکننده 21 + پنل 246)
      // سقف‌ها = همان اعداد + ~۲۵px حاشیه، و پنلِ شروع هم الزامی شد تا اگر حالتِ
      // خالیِ قدیمی بی‌صدا برگردد یا پنل رشد کند، همین‌جا قرمز شود (نه پیامِ
      // گمراه‌کنندهٔ «too tall» برای عنصرِ اصلاً-موجود-نبودن).
      const h=Math.round(today.getBoundingClientRect().height);
      const ceiling=width<=330?360:width<=400?340:320;
      if(h>ceiling)fail.push(`empty quests too tall: ${h}px > ${ceiling}px @${width}px`);
      if(!today.textContent.includes('از همین‌جا شروع کن'))fail.push('start-here panel missing from empty state');
     }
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
   },{route,width});
   if(check.length)throw new Error(width+' '+route+': '+check.join(', '));
   /* the site palette is «شب زغالی» since 2026-12-09: charcoal canvas + katana steel */
   const paletteApplied=await page.evaluate(()=>{
     const accent=getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase();
     return accent==='#9fc6d8'&&getComputedStyle(document.body).backgroundColor==='rgb(11, 13, 16)';
   });
   if(!paletteApplied)throw new Error('Default palette (ninja) not active');
   const quiet=await page.evaluate(()=>[...document.querySelectorAll('button')].every(b=>{const c=getComputedStyle(b);return c.textShadow==='none'&&c.filter==='none'&&(c.boxShadow==='none'||c.boxShadow.startsWith('rgba(0, 0, 0,'));}));
   if(!quiet)throw new Error('Bright button shadow/filter remains '+route);
   if(route==='health'){
    // مگر آخرین ورودی صفحه‌کلید بوده باشد. پس تستِ قبلی («Quiet styles removed
    // keyboard focus») آرتیفکتِ هارنس بود، نه باگِ اپ: با Tabِ واقعی حلقه دیده می‌شود.
    // سه چیز اندازه‌گیری شد و این assert را عوض کرد:
    // ۱) حلقهٔ فوکوس در app.css سراسری و روی :focus-visible است
    //    («:focus-visible{outline:2px solid var(--accent);outline-offset:2px}»)،
    //    و page.focus() مدالیتهٔ صفحه‌کلید نمی‌دهد؛ پس متنِ خطایِ قبلی
    //    («Quiet styles removed keyboard focus») آرتیفکتِ هارنس بود.
    // ۲) با یک Tabِ واقعی، روی عنصرِ فوکوس‌شده outline=solid و 2px دیده می‌شود
    //    (سانجهٔ مستقل، بیرون از این تست) — یعنی حلقه حذف نشده است.
    // ۳) خودِ دکمهٔ .aop-training-actions در این حالتِ تست فوکوس نمی‌گیرد:
    //    پس از t.focus() (دو بار) document.activeElement یک <a> می‌ماند. این
    //    در سندباکسِ تمیز تکرار نشد (آنجا same=true/fv=true/outline=solid)، پس
    //    معلوم نیست باگِ اپ است یا حالتِ میانیِ همین تست. برای همین ادعا را
    //    به «حلقهٔ فوکوسِ صفحه‌کلیدی وجود دارد» محدود کردم و همین نکته را در
    //    QA-BACKLOG به‌عنوان پرسشِ باز ثبت می‌کنم — نه اینکه با ادعایِ
    //    «دکمهٔ خاص فوکوس‌پذیر است» قرمزِ گمراه‌کننده بسازم.
    await page.keyboard.press('Tab');
    const ring = await page.evaluate(() => {
      const a = document.activeElement;
      if (!a || a === document.body) return { none: true };
      const c = getComputedStyle(a);
      return { tag: a.tagName.toLowerCase(), outline: c.outlineStyle, width: c.outlineWidth, focusVisible: a.matches(':focus-visible') };
    });
    if (ring.none) throw new Error('Tab did not move focus anywhere: ' + JSON.stringify(ring));
    if (!ring.focusVisible) throw new Error('Focused control is not :focus-visible after a Tab press: ' + JSON.stringify(ring));
    if (ring.outline === 'none') throw new Error('Quiet styles removed the keyboard focus ring: ' + JSON.stringify(ring));
    await page.hover('.aop-training-actions button');
    const hover=await page.$eval('.aop-training-actions button',b=>getComputedStyle(b).boxShadow);
    if(hover!=='none'&&!/^rgba?\(0, 0, 0[,) ]/.test(hover))throw new Error('Hover glow remains: '+hover);
   }

   if([390,1280].includes(width)){await mkdir('.tmp-shots',{recursive:true});await page.screenshot({path:'.tmp-shots/compact-'+route+'-'+width+'.png'});}
  }
 }
 // Regression coverage for the concise dashboard and intentionally retained shortcuts.
 await page.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
 await page.evaluate(()=>{
   const now=new Date(), day=new Date(now-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
   window.AOP.store.update(state=>{
     state.health[day]={date:day,water:3,sleep:7,sleepRecorded:true,weight:70,meals:[{id:'m1',name:'تست',kcal:250,protein:0}],workouts:[]};
     state.goals=[1,2,3,4].map((p)=>({id:'goal'+p,title:'هدف '+p,priority:5-p,status:'active',horizon:'short',why:''}));
   });
   location.hash='#/home';
 });
 await page.evaluate(()=>document.querySelectorAll('video').forEach(v=>v.dispatchEvent(new Event('ended'))));
 await new Promise(r=>setTimeout(r,700));
 const home=await page.evaluate(()=>({text:document.querySelector('.aop-daily-checkin')?.textContent||'', vital:[...document.querySelectorAll('main *')].some(e=>e.textContent==='VITALS'),buttons:document.querySelectorAll('.aop-checkin-action').length,today:!!document.querySelector('.aop-today-quests')}));
 if(!home.text.includes('۳')||!home.text.includes('۷')||!home.text.includes('۲۵۰')||home.vital||home.buttons!==4||!home.today)throw new Error('merged dashboard: '+JSON.stringify(home));
 await page.evaluate(()=>document.querySelector('.aop-checkin-action').click());
 await page.waitForSelector('.aop-water-card',{timeout:5000});
 const week=await page.$('.aop-week-container');
 if(!week)throw new Error('health charts missing');
 if(await page.$eval('.aop-week-container',e=>e.open))throw new Error('charts should start collapsed');
 await page.evaluate(()=>document.querySelector('.aop-week-container>summary').click());
 if(!await page.$eval('.aop-week-container',e=>e.open&&!!e.querySelector('.aop-week-chart')))throw new Error('health charts did not open');
 await page.evaluate(()=>{location.hash='#/goals'});await new Promise(r=>setTimeout(r,400));
 const goals=await page.evaluate(()=>({cards:[...document.querySelectorAll('.aop-goals-grid .frame')].map(e=>e.textContent),text:document.querySelector('main')?.textContent||''}));
 if(goals.cards.length!==4||!goals.cards[0].includes('هدف 4')||goals.text.includes('اولویت‌های برتر'))throw new Error('goal priority grid: '+JSON.stringify(goals));
 await page.evaluate(()=>{
   window.AOP.store.update(state=>{
     state.pending=[{id:'p1',status:'pending',label:'کسر ۱۰ سکه'}];
   });
   location.hash='#/ai';
 });await new Promise(r=>setTimeout(r,400));
 if(await page.$('button[aria-label="اطلاعات هسته"]'))throw new Error('AI top info button should be removed');
 await page.evaluate(()=>document.querySelector('.aop-banner.gold .aop-link').click());
 const drawer=await page.$eval('.aop-drawer',e=>e.textContent);
 if(drawer.includes('قواعد امنیتی')||!drawer.includes('وضعیت اتصال')||!drawer.includes('حافظهٔ اختصاصی تو')||!drawer.includes('در انتظار تایید تو'))throw new Error('AI drawer: '+drawer);
 console.log('PASS compact cards, daily summaries, priority order, AI drawer and health charts');
}finally{await browser.close();server.close();}
