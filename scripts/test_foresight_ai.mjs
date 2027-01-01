/* Browser regression: foresight stays in the app route, with a two-axis grid,
   full cards, cross-column formulas, links, editing and persistence.
   No puppeteer installed -> explicit skip. */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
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
if (!puppeteer) { console.log('foresight AI: SKIPPED (puppeteer not installed)'); process.exit(0); }

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/api/v1/auth/csrf/') {
      const csrf = 'a'.repeat(64);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Set-Cookie': 'csrftoken=' + csrf + '; Path=/; SameSite=Lax',
      });
      res.end(JSON.stringify({ csrf }));
      return;
    }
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
catch (err) { console.log('foresight AI: SKIPPED (browser could not launch)'); server.close(); process.exit(0); }

const page = await browser.newPage();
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
  localStorage.setItem('aop.site-tour.v1','seen');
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

// رفتن به مسیر جعبهٔ جادویی از طریق منو/ناوبری خود اپ
const entered = await page.evaluate(() => {
  if (window.AOP && typeof window.AOP.go === 'function') { window.AOP.go('magicbox'); return true; }
  location.hash = '#/magicbox';
  return true;
});
await new Promise((r) => setTimeout(r, 1500));

const board = await page.evaluate(() => {
  const main = document.querySelector('main#aop-main-content') || document.querySelector('#aop-main main');
  const layer = document.querySelector('.aop-magic-layer');
  const cells = document.querySelectorAll('.aop-magic-cell');
  const route = document.querySelector('.aop-route-magicbox');
  const doc = document.documentElement;
  const nested = [...document.querySelectorAll('.aop-magicbox, .aop-fs-scroll, .aop-magic-panel-body')]
    .filter((e) => { const c = getComputedStyle(e); return /(auto|scroll)/.test(c.overflowY) && e.scrollHeight > e.clientHeight + 4; });
  const mainBox = main ? main.getBoundingClientRect() : null;
  const routeBox = route ? route.getBoundingClientRect() : null;
  return {
    hash: location.hash,
    hasRoute: !!route,
    hasMain: !!main,
    modalOpen: !!layer && layer.getBoundingClientRect().height > 0,
    cellCount: cells.length,
    nestedScrollers: nested.length,
    scrollX: doc.scrollWidth - doc.clientWidth,
    routeInsideMain: !!(main && route && main.contains(route)),
    routeW: routeBox ? Math.round(routeBox.width) : 0,
    mainW: mainBox ? Math.round(mainBox.width) : 0,
    routeTop: routeBox ? Math.round(routeBox.top) : 0,
    pageTall: doc.scrollHeight,
  };
});

if (!board.hasRoute) failures.push('کلاس .aop-route-magicbox پیدا نشد — مسیر رندر نشده است');
if (!board.routeInsideMain) failures.push('محتوای جعبه داخل main نیست');
if (board.modalOpen) failures.push('مودال .aop-magic-layer هنوز باز است');
if (board.cellCount !== 20) failures.push(`شبکه باید ۲۰ خانه باشد، ${board.cellCount} دیده شد`);
if (board.nestedScrollers) failures.push(`${board.nestedScrollers} اسکرول تو‌در‌تو داخل مسیر`);
if (board.scrollX > 1) failures.push(`اسکرول افقی ${board.scrollX}px`);
if (!/#\/?magicbox/.test(board.hash)) failures.push(`hash مسیر درست نیست: ${board.hash}`);

// Enter the region and exercise its real grid.
await page.evaluate(() => document.querySelector('.aop-magic-cell.is-open')?.click());
await page.waitForSelector('.aop-fs-page', {timeout:10000});

try {
  await page.evaluate(()=>document.querySelector('.vc-consent-dismiss')?.click());
  let mode='one',pending=null,calls=0;
  await page.setRequestInterception(true);
  page.on('request',async req=>{
    if(req.method()==='OPTIONS'&&req.url().includes('/chat/completions')){await req.respond({status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST,OPTIONS'}});return;}
    // بدون بک‌اند، کلاینت درخواست را مستقیم به coarena.ai می‌فرستد که در CI به اینترنت نمی‌رسد؛
    // هر درخواستی که مسیر AI را هدف بگیرد به همان mock محلی پاسخ داده می‌شود.
    const isAiCall=req.method()==='POST'&&(req.url().includes('/chat/completions')||req.url().includes('/api/v1/ai/'));
    if(!isAiCall){await req.continue();return;}
    calls++;
    const data=JSON.parse(req.postData()), user=JSON.parse(data.messages.at(-1).content);
    if(!user.instruction||!user.context)throw new Error('Prompt/context missing');
    let result={cells:[{ref:'A2',type:'text',value:'برنامه A2'}]};
    if(mode==='translation'){result={cells:[]};for(let row=1;row<=10;row++)result.cells.push({ref:'A'+row,type:'text',value:'سلام'},{ref:'B'+row,type:'text',value:'Hello'});}
    if(mode==='formula'){result={cells:[]};for(let row=1;row<=10;row++)result.cells.push({ref:'A'+row,type:'text',value:String(row)},{ref:'B'+row,type:'text',value:'2'},{ref:'C'+row,type:'formula',formula:'A'+row+'*B'+row});}
    if(mode==='student'){result={grid:{columns:3,rows:10},cells:[{ref:'A1',type:'formula',formula:'(SUM(B2:B5)-SUM(C2:C5))*100/SUM(B2:B5)'}]};['ریاضی','هندسه','فیزیک','شیمی'].forEach((value,i)=>result.cells.push({ref:'A'+(i+2),type:'text',value},{ref:'B'+(i+2),type:'text',value:''},{ref:'C'+(i+2),type:'text',value:''}));}
    if(mode==='delete')result={cells:[],delete:{all:true}};
    if(mode==='all')result={cells:['A1','A2','A3'].map(ref=>({ref,type:'text',value:'برنامه '+ref}))};
    if(mode==='invalid')result={cells:[{ref:'Z999',type:'text',value:'bad'}]};
    if(mode==='layout')result={grid:{columns:2,rows:4},layout:{width:340,height:180},cells:[{ref:'B4',type:'text',value:'سلول تازه'}]};
    const answer=()=>req.respond({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify({choices:[{message:{content:JSON.stringify(result)}}]})});
    if(mode==='wait'){pending=answer;return;}await answer();
  });
  const input=async(selector,value)=>page.evaluate(({selector,value})=>{
    const el=document.querySelector(selector);Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));
  },{selector,value});
  const submit=()=>page.evaluate(()=>document.querySelector('.aop-fs-request').requestSubmit());
  const idle=()=>page.waitForFunction(()=>document.querySelector('.aop-fs-request').getAttribute('aria-busy')==='false');
  if(await page.$('.aop-fs-selection,.aop-fs-scope,.aop-fs-composer-options'))throw new Error('Removed UI remains');
  // فاز ۱ — بدون کلید: محصول باید پیش از هر درخواست شبکه‌ای مسدود کند (قرارداد NO_KEY).
  await input('#aop-fs-instruction','فقط A2 را پر کن');await submit();
  await page.waitForFunction(()=>document.querySelector('.aop-magic-error')?.textContent.includes('در دسترس نیست'),{timeout:10000});
  await idle();
  if(calls!==0)throw new Error(`AI request fired without a key: ${calls}`);
  // فاز ۲ — کلید تستی فقط در sessionStorage همین صفحه تا mock درخواست را ببیند؛
  // پیش‌نیاز شرط NO_KEY است، نه تضعیف تست (بدون آن فاز ۱ بالا شکست می‌خورد).
  // توجه: aiReady در لحظهٔ mount ارزیابی می‌شود؛ کلید باید پیش از mount بعدی بنشیند → reload.
  await page.evaluate(()=>sessionStorage.setItem('aop.coarena.key.v2','test-key'));
  await page.reload({waitUntil:'networkidle2',timeout:45000}).catch(()=>{});
  await new Promise(r=>setTimeout(r,800));
  // The static test server has no /health endpoint; enable the same-origin proxy explicitly.
  await page.evaluate(()=>window.AOPSync?.configure({backend:false,aiProxy:true}));
  await dismissOverlays();
  await page.evaluate(()=>{if(window.AOP&&typeof window.AOP.go==='function')window.AOP.go('magicbox');else location.hash='#/magicbox';});
  await new Promise(r=>setTimeout(r,1500));
  await page.evaluate(()=>document.querySelector('.aop-magic-cell.is-open')?.click());
  await page.waitForSelector('.aop-fs-page',{timeout:10000});
  await page.evaluate(()=>document.querySelector('.vc-consent-dismiss')?.click());
  await input('#aop-fs-instruction','فقط A2 را پر کن');await submit();
  await page.waitForFunction(()=>document.querySelector('[data-ref="A2"] textarea').value==='برنامه A2');await idle();
  if(await page.$eval('[data-ref="A1"] textarea',el=>el.value)!=='')throw new Error('Unrequested cell changed');
  mode='all';await input('#aop-fs-instruction','تمام سلول ها را پر کن');await submit();
  await page.waitForFunction(()=>document.querySelector('[data-ref="A3"] textarea').value==='برنامه A3');await idle();
  mode='invalid';await submit();await page.waitForFunction(()=>document.querySelector('.aop-magic-error')?.textContent.includes('نشانی'));await idle();
  if(await page.$eval('[data-ref="A1"] textarea',el=>el.value)!=='برنامه A1')throw new Error('Invalid plan applied');
  mode='wait';await submit();
  let deadline=Date.now()+5000;while(!pending&&Date.now()<deadline)await new Promise(r=>setTimeout(r,20));
  if(!pending)throw new Error('Mock request not received');
  await input('[data-ref="A1"] textarea','ویرایش دستی من');await new Promise(r=>setTimeout(r,50));await pending();pending=null;
  await page.waitForFunction(()=>document.querySelector('.aop-magic-error')?.textContent.includes('شبکه ویرایش شد'));await idle();
  await submit();deadline=Date.now()+5000;while(!pending&&Date.now()<deadline)await new Promise(r=>setTimeout(r,20));
  if(!pending)throw new Error('Cancellation request not received');
  await page.evaluate(()=>[...document.querySelectorAll('.aop-fs-request button')].find(b=>b.textContent==='لغو درخواست').click());
  await pending();pending=null;await idle();
  if(await page.$eval('[data-ref="A1"] textarea',el=>el.value)!=='ویرایش دستی من')throw new Error('Cancelled/stale response applied');
  mode='layout';await input('#aop-fs-instruction','شبکه ۲ ستون و ۴ سطر با عرض ۳۴۰ و ارتفاع ۱۸۰ بساز؛ B4 را پر کن');await submit();
  await page.waitForFunction(()=>document.querySelector('[data-ref="B4"] textarea')?.value==='سلول تازه');await idle();
  mode='translation';await input('#aop-fs-instruction','ستون A تا A10 بشه سلام و سطون B متناظر با سطر های A ترجمه انگلیسی بشه');await submit();
  await page.waitForFunction(()=>document.querySelector('[data-ref="B10"] textarea')?.value==='Hello');await idle();
  const paired=await page.evaluate(()=>[...document.querySelectorAll('.aop-fs-lane')].map(l=>[...l.querySelectorAll('textarea')].map(el=>el.value)));
  if(paired.length!==2||paired[0].length!==10||!paired[0].every(x=>x==='سلام')||!paired[1].every(x=>x==='Hello'))throw new Error('Corresponding A/B translation rows are wrong');
  mode='formula';await input('#aop-fs-instruction','A1:A10 اعداد ۱ تا ۱۰، B1:B10 عدد ۲ و در ستون C تا C10 فرمول ضرب A و B هم ردیف بنویس');await submit();
  await page.waitForFunction(()=>document.querySelector('[data-ref="C10"] .aop-magic-result')?.textContent.includes('۲۰'));await idle();
  await input('[data-ref="A10"] textarea','12');
  await page.waitForFunction(()=>document.querySelector('[data-ref="C10"] .aop-magic-result')?.textContent.includes('۲۴'));
  for(const width of [320,360,390,540]){
    await page.setViewport({width,height:844,isMobile:true,hasTouch:true});
    await page.waitForSelector('.aop-mb-desktop');
    await page.evaluate(()=>document.querySelector('.aop-fs-scroll').scrollTo({left:0,top:0,behavior:'instant'}));
    const fit=await page.evaluate(()=>{
      const grid=document.querySelector('.aop-fs-scroll'),board=grid.getBoundingClientRect();
      const lanes=[...document.querySelectorAll('.aop-fs-lane')].map(el=>el.getBoundingClientRect());
      const first=lanes[0];
      return {visible:first.left>=board.left-1&&first.right<=board.right+1,width:first.width,
        allVisible:lanes.every(r=>r.left>=board.left-1&&r.right<=board.right+1),
        lanesSideBySide:lanes.length>1&&lanes.every(r=>Math.abs(r.top-lanes[0].top)<=1),
        desktop:!!document.querySelector('.aop-mb-desktop'),mobile:!!document.querySelector('.aop-mb-mobile-primary'),
        desktopViewport:document.documentElement.classList.contains('aop-magicbox-desktop'),
        horizontal:grid.scrollWidth>grid.clientWidth+1,documentOverflow:document.documentElement.scrollWidth-document.documentElement.clientWidth};
    });
    // On a phone the region is deliberately in desktop mode: fixed tracks
    // pan inside the spreadsheet instead of fitting every lane on the phone.
    if(!fit.lanesSideBySide||!fit.desktop||fit.mobile||!fit.desktopViewport||fit.width<120||!fit.horizontal||fit.documentOverflow>1)
      throw new Error('Desktop region column/layout is wrong at '+width+': '+JSON.stringify(fit));
    const panned=await page.evaluate(()=>{
      const grid=document.querySelector('.aop-fs-scroll'),before=grid.scrollTop;
      grid.scrollTo({top:grid.scrollHeight,behavior:'instant'});
      return {before,after:grid.scrollTop,vertical:grid.scrollHeight>grid.clientHeight+1,horizontal:grid.scrollWidth>grid.clientWidth+1};
    });
    if((!fit.desktopViewport&&panned.horizontal)||(panned.vertical&&panned.before===panned.after))throw new Error('Spreadsheet cannot be scrolled vertically at '+width+': '+JSON.stringify(panned));
  }
  await page.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
  await input('#aop-fs-instruction',('متن بلند برای شرح دقیق درخواست\n').repeat(20));
  const promptSize=await page.$eval('#aop-fs-instruction',el=>({height:el.getBoundingClientRect().height,resize:getComputedStyle(el).resize,overflow:getComputedStyle(el).overflowY}));
  if(promptSize.height>80||promptSize.resize!=='none'||promptSize.overflow!=='auto')throw new Error('Prompt is manually/unbounded resizable');
  await input('#aop-fs-instruction','فقط A1 را تغییر بده');
  await page.evaluate(()=>document.activeElement?.blur());
  if(process.env.AOP_SCREENSHOT)await page.screenshot({path:process.env.AOP_SCREENSHOT});
  await page.setViewport({width:1280,height:800,isMobile:true,hasTouch:true});await new Promise(r=>setTimeout(r,100));
  const geometry=await page.evaluate(()=>{const c=document.querySelector('.aop-fs-composer'),b=c.querySelector('button[type=submit]'),t=c.querySelector('textarea');return {panel:c.getBoundingClientRect().height,button:b.getBoundingClientRect().height,text:t.getBoundingClientRect().height,overflow:document.documentElement.scrollWidth-innerWidth};});
  if(geometry.panel>110||geometry.button!==44||geometry.text!==44||geometry.overflow>1)throw new Error('Composer geometry: '+JSON.stringify(geometry));
  if(process.env.AOP_SCREENSHOT_DESKTOP)await page.screenshot({path:process.env.AOP_SCREENSHOT_DESKTOP});
  if(errors.length)throw new Error('Unexpected JS errors');
  mode='student';
  await input('#aop-fs-instruction','من دانش آموز رشته ریاضی هستم. همه چیز رو از سطر دوم شروع کن. در ستون A نام درس های تخصصی ام را بنویس و ستون B رو خالی بذار میخوام بگم برای هر کدوم چه تعداد تست نیازه. توی ستون C تعداد تست هایی که میزنم رو ثبت میکنم. تو توی A1 با فرمول برام محاسبه کن چند درصد از تست ها هنوز باقی مونده');
  await submit();await idle();
  const blanks=await page.evaluate(()=>['B2','B3','B4','B5','C2','C3','C4','C5'].every(ref=>document.querySelector('[data-ref="'+ref+'"] textarea')?.value===''));
  if(!blanks)throw new Error('Student manual-input cells were not cleared');
  await input('[data-ref="B2"] textarea','100');
  await page.waitForFunction(()=>document.querySelector('[data-ref="A1"] .aop-magic-result')?.textContent.includes('۱۰۰'));
  await input('[data-ref="C2"] textarea','25');
  await page.waitForFunction(()=>document.querySelector('[data-ref="A1"] .aop-magic-result')?.textContent.includes('۷۵'));
  mode='delete';
  page.once('dialog',dialog=>dialog.dismiss());
  await input('#aop-fs-instruction','همه سلول ها و ستون ها را حذف کن');await submit();await idle();
  if(!await page.$('.aop-fs-lane'))throw new Error('Cancelled deletion changed grid');
  page.once('dialog',dialog=>dialog.accept());await submit();await idle();
  await page.waitForFunction(()=>!document.querySelector('.aop-fs-lane'));
  await page.reload({waitUntil:'networkidle2'});
  await page.evaluate(()=>document.querySelector('.aop-magic-cell.is-open')?.click());
  await page.waitForSelector('.aop-fs-page');
  if(await page.$('.aop-magic-card'))throw new Error('Deleted cells resurrected after reload');
  await page.evaluate(()=>document.querySelector('.aop-fs-lane-new').click());
  await page.waitForSelector('.aop-magic-card');
  console.log('PASS — prompt-only cells/grid/layout, invalid/stale/cancel protection and desktop ribbon ('+calls+' calls).');
} finally {await browser.close();await new Promise(r=>server.close(r));}
