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
const normalViewport = await page.evaluate(() => ({
  meta: document.querySelector('meta[name="viewport"]')?.getAttribute('content'),
  width: innerWidth,
  desktop: document.documentElement.classList.contains('aop-magicbox-desktop'),
}));
if (normalViewport.desktop || normalViewport.width !== 390 || !normalViewport.meta?.includes('width=device-width'))
  failures.push('Magic Box board must stay in the normal phone viewport: ' + JSON.stringify(normalViewport));

// Re-selecting Magic Box from AOP NAVIGATION must reset its internal subpage.
await page.evaluate(() => document.querySelector('.aop-magic-cell.is-open').click());
await page.waitForSelector('.aop-fs-page');
await page.evaluate(() => window.dispatchEvent(new Event('aop:menu')));
await page.waitForSelector('.aop-menu-item[aria-label="رفتن به جعبهٔ جادویی"]');
await page.evaluate(() => document.querySelector('.aop-menu-item[aria-label="رفتن به جعبهٔ جادویی"]').click());
await page.waitForSelector('.aop-magic-board');
const returnedViewport = await page.evaluate(() => ({
  meta: document.querySelector('meta[name="viewport"]')?.getAttribute('content'),
  width: innerWidth,
  desktop: document.documentElement.classList.contains('aop-magicbox-desktop'),
}));
if (returnedViewport.desktop || returnedViewport.width !== 390 || returnedViewport.meta !== normalViewport.meta)
  failures.push('Leaving Mini Excel did not restore the normal viewport: ' + JSON.stringify(returnedViewport));
if(await page.$('.aop-fs-page'))failures.push('Navigation retained foresight instead of the Magic Box board');
if(await page.$('.aop-menu-layer'))failures.push('Navigation menu did not close');

// The guide is not the Mini Excel region and must remain in normal mode.
await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.innerText.includes('آموزش کامل'))?.click());
await page.waitForSelector('.aop-magic-guide');
const guideViewport = await page.evaluate(() => ({
  meta: document.querySelector('meta[name="viewport"]')?.getAttribute('content'),
  width: innerWidth,
  desktop: document.documentElement.classList.contains('aop-magicbox-desktop'),
}));
if (guideViewport.desktop || guideViewport.width !== 390 || guideViewport.meta !== normalViewport.meta)
  failures.push('Magic Box guide must stay in the normal phone viewport: ' + JSON.stringify(guideViewport));
await page.evaluate(() => window.dispatchEvent(new Event('aop:magicbox-board')));
await page.waitForSelector('.aop-magic-board');

// Enter the region and exercise its real grid. On a phone this is the one
// route-scoped transition to a 1280px desktop layout at scale 1.
await page.evaluate(() => document.querySelector('.aop-magic-cell.is-open')?.click());
await page.waitForSelector('.aop-fs-page', {timeout:10000});
await page.waitForFunction(() => document.documentElement.classList.contains('aop-magicbox-desktop') && innerWidth === 1280);
const fs = await page.evaluate(() => ({
  inside: !!document.querySelector('#aop-main .aop-fs-page'),
  lanes: document.querySelectorAll('.aop-fs-lane').length,
  cards: document.querySelectorAll('.aop-magic-card').length,
  colpick: document.querySelectorAll('.aop-fs-col').length,
  removed: document.querySelector('.aop-fs-page').querySelectorAll('.aop-fs-foot, .aop-fs-count, .aop-fs-kicker, .aop-magic-kind, .aop-fs-bar, .aop-fs-back, .aop-fs-title').length,
  boardTop: Math.round(document.querySelector('.aop-fs-scroll').getBoundingClientRect().top),
  pageTop: Math.round(document.querySelector('.aop-fs-page').getBoundingClientRect().top),
  boardBottom: Math.round(document.querySelector('.aop-fs-scroll').getBoundingClientRect().bottom),
  pageBottom: Math.round(document.querySelector('.aop-fs-page').getBoundingClientRect().bottom),
  pageText: document.querySelector('.aop-fs-page').innerText,
  addColumn: !!document.querySelector('.aop-fs-lane-new'),
  overflow: getComputedStyle(document.querySelector('.aop-fs-scroll')).overflow,
  scrollX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  desktop: document.documentElement.classList.contains('aop-magicbox-desktop'),
  layoutWidth: innerWidth,
  visualWidth: visualViewport?.width,
  scale: visualViewport?.scale,
}));
if (!fs.inside || fs.lanes !== 1 || fs.cards !== 3 || fs.colpick || fs.removed || !fs.addColumn || (Math.abs(fs.boardBottom-fs.pageBottom) > 2 || fs.boardTop <= fs.pageTop) || /MAGIC BOX · FUTURESIGHT|کپی خلاصه|شروع دوباره|آموزش/.test(fs.pageText) || fs.overflow !== 'auto' || fs.scrollX > 1)
  failures.push('چیدمان اولیهٔ شبکه درست نیست: ' + JSON.stringify(fs));
if (!fs.desktop || fs.layoutWidth !== 1280 || fs.visualWidth > 600 || fs.scale !== 1)
  failures.push('Mini Excel region did not enter the scale-1 desktop viewport: ' + JSON.stringify(fs));
if(!await page.evaluate(()=>[...document.querySelectorAll('.aop-magic-card textarea')].every(el=>el.value===''&&el.placeholder==='')&&!document.querySelector('.aop-magic-card .aop-magic-label')))failures.push('Empty cells contain default text');
const composerGeometry=await page.evaluate(()=>{
  const c=document.querySelector('.aop-fs-composer'),b=c.querySelector('button[type=submit]');
  return {height:c.getBoundingClientRect().height,buttonHeight:b.getBoundingClientRect().height,buttonWidth:b.getBoundingClientRect().width,removed:document.querySelectorAll('.aop-fs-selection,.aop-fs-scope,.aop-fs-composer-options').length};
});
if(composerGeometry.height>150||composerGeometry.buttonHeight!==44||composerGeometry.buttonWidth>180||composerGeometry.removed)failures.push('Prompt-only composer: '+JSON.stringify(composerGeometry));
const desktopControls=await page.evaluate(()=>{
  const primary=document.querySelector('.aop-mb-mobile-primary');
  const quick=document.querySelector('.aop-mb-toolbar');
  const ribbon=document.querySelector('.aop-ows-ribbon');
  const lane=document.querySelector('.aop-fs-lane')?.getBoundingClientRect();
  return {primary:!!primary,drawer:!!document.querySelector('.aop-mb-mobile-advanced'),
    desktop:!!document.querySelector('.aop-mb-desktop'),quick:!!quick,ribbon:!!ribbon,viewport:innerWidth,
    laneWidth:lane?.width,documentOverflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
    quickScroll:quick?{client:quick.clientWidth,scroll:quick.scrollWidth}:null,
    ribbonScroll:ribbon?{client:ribbon.clientWidth,scroll:ribbon.scrollWidth}:null};
});
if(!desktopControls.desktop||!desktopControls.quick||!desktopControls.ribbon||desktopControls.primary||desktopControls.drawer||
  desktopControls.laneWidth<120||desktopControls.documentOverflow>1||
  desktopControls.quickScroll.scroll>desktopControls.quickScroll.client+1||
  desktopControls.ribbonScroll.scroll>desktopControls.ribbonScroll.client+1)
  failures.push('Desktop controls must fit the desktop layout without internal overflow: '+JSON.stringify(desktopControls));

// The region remains in its desktop viewport until it is exited. Check every
// ribbon tab at the full desktop layout width; the normal phone board/guide
// viewport was checked above. Element rectangles catch clipped controls too.
for(const width of [1280]){
  await page.setViewport({width,height:844,isMobile:true,hasTouch:true});
  for(const tab of ['home','formulas','data','view','about']){
    await page.evaluate(name=>document.querySelector('.aop-ows-tab[data-ows-tab="'+name+'"]').click(),tab);
    await new Promise(r=>setTimeout(r,80));
    const fit=await page.evaluate(()=>{
      const doc=document.documentElement,panel=document.querySelector('.aop-ows-panel'),quick=document.querySelector('.aop-mb-desktop>.aop-mb-toolbar'),grid=document.querySelector('.aop-fs-scroll');
      const pr=panel.getBoundingClientRect(),qr=quick.getBoundingClientRect();
      const outside=(root,box)=>[...root.querySelectorAll('button,select,input,a')].filter(el=>{
        const r=el.getBoundingClientRect(),cs=getComputedStyle(el);
        return r.width&&cs.visibility!=='hidden'&&cs.display!=='none'&&(r.left<box.left-1||r.right>box.right+1);
      }).map(el=>el.getAttribute('aria-label')||el.textContent.trim().slice(0,30));
      return {width:innerWidth,tab:document.querySelector('.aop-ows-tab.is-active')?.dataset.owsTab,
        documentOverflow:doc.scrollWidth-doc.clientWidth,
        panelOverflow:panel.scrollWidth-panel.clientWidth,quickOverflow:quick.scrollWidth-quick.clientWidth,
        gridOverflow:grid.scrollWidth-grid.clientWidth,
        panelOutside:outside(panel,pr),quickOutside:outside(quick,qr)};
    });
    // The spreadsheet itself may pan horizontally; the document, ribbon and
    // quick toolbar must still stay inside the route.
    if(fit.documentOverflow>1||fit.panelOverflow>1||fit.quickOverflow>1||fit.panelOutside.length||fit.quickOutside.length)
      failures.push('Fit-phone layout failed at '+width+'/'+tab+': '+JSON.stringify(fit));
  }
}
await page.evaluate(()=>document.querySelector('.aop-ows-tab[data-ows-tab="home"]').click());
await page.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
await new Promise(r=>setTimeout(r,150));
// The desktop ribbon is inline on a phone; its tabs do not open a drawer.
await page.evaluate(()=>document.querySelector('.aop-ows-tab[data-ows-tab="view"]').click());
await page.waitForSelector('.aop-ows-panel [data-aop-action="grid-view"]');
const ribbonControls=await page.evaluate(()=>({gridButton:!!document.querySelector('.aop-ows-panel [data-aop-action="grid-view"]'),
  selected:document.querySelector('.aop-ows-tab[data-ows-tab="view"]')?.getAttribute('aria-selected'),
  drawer:!!document.querySelector('.aop-mb-mobile-advanced')}));
if(!ribbonControls.gridButton||ribbonControls.selected!=='true'||ribbonControls.drawer)failures.push('Inline desktop ribbon controls: '+JSON.stringify(ribbonControls));
await page.evaluate(()=>document.querySelector('.aop-ows-tab[data-ows-tab="home"]').click());
await page.waitForSelector('.aop-ows-panel [data-aop-action="bold-ribbon"]');
// The phone-reachable quick-toolbar row action must insert one row, not pad
// the rectangular grid and then insert another row.
const rowCountBeforeToolbar = await page.evaluate(() => document.querySelectorAll('.aop-magic-card').length);
await page.evaluate(() => document.querySelector('.aop-mb-toolbar [data-aop-action="row-insert"]').click());
await page.waitForFunction(count => document.querySelectorAll('.aop-magic-card').length === count + 1, {}, rowCountBeforeToolbar);
await page.evaluate(() => document.querySelector('.aop-mb-toolbar [data-aop-action="undo"]').click());
await page.waitForFunction(count => document.querySelectorAll('.aop-magic-card').length === count, {}, rowCountBeforeToolbar);
await page.evaluate(()=>document.querySelector('.vc-consent-dismiss')?.click());
await dismissOverlays();
// Simulate an overlay keyboard: visual viewport shrinks while layout viewport stays tall.
await page.evaluate(() => {
  document.querySelector('[data-ref="A1"] textarea').focus({preventScroll:true});
  Object.defineProperty(window.visualViewport,'height',{configurable:true,value:420});
  window.visualViewport.dispatchEvent(new Event('resize'));
});
await page.waitForFunction(()=>document.documentElement.classList.contains('aop-kb'));
await new Promise(r=>setTimeout(r,400));
const keyboard=await page.evaluate(()=>({
  bottom:document.querySelector('.aop-fs-scroll').getBoundingClientRect().bottom,
  nav:getComputedStyle(document.querySelector('nav.fixed.bottom-0')).display,
  font:parseFloat(getComputedStyle(document.activeElement).fontSize),
  overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth
}));
if(process.env.AOP_SCREENSHOT)await page.screenshot({path:process.env.AOP_SCREENSHOT});
if(keyboard.bottom>421||keyboard.nav!=='none'||keyboard.font<16||keyboard.overflow>1)failures.push('Overlay keyboard layout: '+JSON.stringify(keyboard));
await page.evaluate(()=>{
  document.activeElement.blur();delete window.visualViewport.height;
  window.visualViewport.dispatchEvent(new Event('resize'));
});
await page.waitForFunction(()=>!document.documentElement.classList.contains('aop-kb'));
// Chromium's resizes-content mode: both layout and visual viewports become smaller.
await page.evaluate(()=>document.querySelector('[data-ref="A1"] textarea').focus({preventScroll:true}));
await page.setViewport({width:390,height:470,isMobile:true,hasTouch:true});
await page.waitForFunction(()=>document.documentElement.classList.contains('aop-kb'));
await new Promise(r=>setTimeout(r));
if(!await page.evaluate(()=>document.querySelector('.aop-fs-scroll').getBoundingClientRect().bottom<=innerHeight+1))failures.push('Resized keyboard covers grid');
await page.evaluate(()=>document.activeElement.blur());
await page.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
await page.waitForFunction(()=>!document.documentElement.classList.contains('aop-kb'));
await page.evaluate(() => document.querySelector('.aop-fs-add').click());
await page.waitForFunction(() => document.querySelectorAll('.aop-magic-card').length === 4);
await page.evaluate(() => document.querySelector('.aop-fs-lane-new').click());
await page.waitForFunction(() => document.querySelectorAll('.aop-fs-lane').length === 2);
const result = await page.evaluate(() => {
  const scroll = document.querySelector('.aop-fs-scroll');
  scroll.scrollTop = scroll.scrollHeight;
  const lanes=[...document.querySelectorAll('.aop-fs-lane')].map(el=>el.getBoundingClientRect());
  return {cards:document.querySelectorAll('.aop-magic-card').length,
    horizontal:scroll.scrollWidth > scroll.clientWidth+1,
    vertical:scroll.scrollHeight > scroll.clientHeight,
    lanesSideBySide:lanes.length>1&&lanes.every(r=>Math.abs(r.top-lanes[0].top)<=1),
    sticky:getComputedStyle(document.querySelector('.aop-fs-lane-head')).position,
    names:[...document.querySelectorAll('.aop-fs-lane-name')].map(x=>x.value)};
});
if (result.cards !== 5 || result.horizontal || !result.vertical || !result.lanesSideBySide || result.sticky !== 'sticky') failures.push('افزودن و پیمایش شبکه شکست خورد: '+JSON.stringify(result));
// A single shared scroll frame moves both columns in lockstep (no delayed follower).
// Vertical document flow is intentional on phones; only horizontal document
// overflow is forbidden by the fit-phone contract.
const shared = await page.evaluate(() => {
  const grid=document.querySelector('.aop-fs-scroll');
  grid.style.flex='0 0 180px';
  grid.scrollTo({top:0,behavior:'instant'});
  const cards=[...document.querySelectorAll('.aop-fs-lane')].map(l=>l.querySelector('.aop-magic-card'));
  const before=cards.map(c=>c.getBoundingClientRect().top);
  grid.scrollTo({top:150,behavior:'instant'});
  const delta=cards.map((c,i)=>c.getBoundingClientRect().top-before[i]);
  return {delta,hidden:getComputedStyle(grid).scrollbarWidth,overflowX:document.documentElement.scrollWidth-document.documentElement.clientWidth};
});
if(shared.delta[0]>=0 || shared.delta[0]!==shared.delta[1] || shared.hidden!=='none' || shared.overflowX>1)failures.push('Shared smooth scroll failed: '+JSON.stringify(shared));
await page.evaluate(()=>document.querySelector('.aop-fs-scroll').style.removeProperty('flex'));

// Enter values and run a formula referencing a different column.
const input = async (selector, value) => page.evaluate(({selector,value}) => {
  const el = document.querySelector(selector);
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  set.call(el,value); el.dispatchEvent(new Event('input',{bubbles:true}));
}, {selector,value});
// Long, multiline content must remain visible without a nested editor scrollbar or resize handle.
const longText = ('برنامه‌ریزی برای آینده و گام‌های بعدی\n').repeat(18) + 'پایان متن';
await input('[data-ref="A1"] textarea', longText);
const inspectEditor = () => {
  const el = document.querySelector('[data-ref="A1"] textarea');
  const cs = getComputedStyle(el);
  return { height: el.clientHeight, scrollHeight: el.scrollHeight, resize: cs.resize, overflow: cs.overflowY, value: el.value };
};
await page.waitForFunction(() => { const el = document.querySelector('[data-ref="A1"] textarea'); return el.value.endsWith('پایان متن') && el.scrollHeight <= el.clientHeight + 1; });
const longEditor = await page.evaluate(inspectEditor);
if (longEditor.resize !== 'none' || longEditor.overflow !== 'hidden' || longEditor.height < 300) failures.push('متن بلند به‌درستی جا نمی‌شود');
await page.waitForFunction(text => JSON.parse(localStorage.getItem('aop.magicbox.v1') || '{}').lanes?.[0]?.blocks?.[0]?.raw === text, {}, longText);
await page.reload({waitUntil:'networkidle2'});
await dismissOverlays();
/* بعد از reload اسکلت لودینگ یک بار فعال است («یک بار در هر بارگذاری»)؛
   فوکوس/تعامل واقعی روی محتوا فقط بعد از پایان آن سنجیده می‌شود. */
await page.waitForFunction(() => !/aop-skel-(on|cards|exit)/.test(document.documentElement.className), { timeout: 10000 });
await page.waitForSelector('.aop-magic-cell.is-open',{timeout:20000});
await page.evaluate(() => document.querySelector('.aop-magic-cell.is-open').click());
await page.waitForFunction(text => { const el = document.querySelector('[data-ref="A1"] textarea'); return el && el.value === text && el.scrollHeight <= el.clientHeight + 1; }, {}, longText);
// The board itself is keyboard focusable and accepts vertical navigation.
await page.evaluate(() => { const grid = document.querySelector('.aop-fs-scroll'); grid.scrollTop = 0; grid.focus({preventScroll:true}); });
await page.keyboard.press('ArrowDown');
await new Promise(r => setTimeout(r,250));
if (!await page.evaluate(() => document.querySelector('.aop-fs-scroll').scrollTop > 0)) failures.push('پیمایش شبکه با صفحه‌کلید کار نمی‌کند');
await page.setViewport({width: 320, height: 700, isMobile: true, hasTouch: true});
await page.waitForFunction(() => { const el = document.querySelector('[data-ref="A1"] textarea'); return el.scrollHeight <= el.clientHeight + 1 && document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1; });

await page.setViewport({width: 700, height: 800, isMobile: true, hasTouch: true});
await page.waitForFunction(() => { const el = document.querySelector('[data-ref="A1"] textarea'); return el.scrollHeight <= el.clientHeight + 1; });
await page.setViewport({width: 390, height: 844, isMobile: true, hasTouch: true});
await page.waitForFunction(() => { const el = document.querySelector('[data-ref="A1"] textarea'); return el.scrollHeight <= el.clientHeight + 1; });
await input('[data-ref="A1"] textarea', '12');
await page.waitForFunction(() => { const el = document.querySelector('[data-ref="A1"] textarea'); return el.value === '12' && el.clientHeight < 200 && el.scrollHeight <= el.clientHeight + 1; });
// Existing saved formulas and links remain usable without the removed control strip.
await page.evaluate(async()=>{
  const E=await import('./assets/js/magicbox-engine.js?v=17');
  let r=E.loadRegion(localStorage);
  r=E.patchBlock(r,r.lanes[1].blocks[0].id,{type:'formula',raw:'',formula:'A1+5'});
  r=E.addLink(r,r.lanes[0].blocks[0].id,r.lanes[1].blocks[0].id);
  E.saveRegion(localStorage,r);
});
await page.reload({waitUntil:'networkidle2'});
await dismissOverlays();
await page.waitForSelector('.aop-magic-cell.is-open',{timeout:20000});
await page.evaluate(() => document.querySelector('.aop-magic-cell.is-open').click());
await page.waitForSelector('.aop-fs-page',{timeout:10000});
const restored = await page.evaluate(() => [document.querySelectorAll('.aop-fs-lane').length, document.querySelectorAll('.aop-magic-card').length]);
if (restored[0] !== 2 || restored[1] !== 5) failures.push('شبکه پس از بارگذاری بازیابی نشد: '+restored);
await page.waitForFunction(() => document.querySelector('[data-ref="B1"] .aop-magic-result')?.textContent.includes('۱۷'));
if (!await page.evaluate(()=>JSON.parse(localStorage.getItem('aop.magicbox.v1')).links.length)) failures.push('Saved links lost');
if(await page.$('.aop-magic-chip,.aop-magic-arrow,.aop-fs-links'))failures.push('Arrows/dependency chrome still rendered');
await page.evaluate(() => document.querySelectorAll('.aop-fs-lane-del')[1].click());
await page.waitForSelector('.aop-fs-lane-del.is-armed');
await page.evaluate(() => document.querySelector('.aop-fs-lane-del.is-armed').click());
await page.waitForFunction(() => document.querySelectorAll('.aop-fs-lane').length === 1);
if (await page.$('.aop-magic-chip.is-link')) failures.push('اتصال ستون حذف‌شده باقی مانده است');

// Rectangular spreadsheet: formula/error and long text share each row's height.
await page.evaluate(async()=>{
 const E=await import('./assets/js/magicbox-engine.js?v=17');
 let r=E.resizeGrid(E.newRegion(),3,4);
 r=E.patchBlock(r,r.lanes[0].blocks[0].id,{type:'formula',raw:'',formula:'(SUM(B2:B4)-SUM(C2:C4))*100/SUM(B2:B4)'});
 r=E.patchBlock(r,r.lanes[1].blocks[1].id,{raw:'متن بلند '.repeat(50),value:'متن بلند '.repeat(50)});
 E.saveRegion(localStorage,r);
});
await page.reload({waitUntil:'networkidle2'});await dismissOverlays();
await page.waitForSelector('.aop-magic-cell.is-open');
if(!await page.evaluate(()=>[...document.querySelectorAll('.aop-magic-cell.is-locked')].every(el=>el.textContent.trim()===''&&!!el.querySelector('svg'))))failures.push('Locked cells are not icon-only');
await page.evaluate(()=>document.querySelector('.aop-magic-cell.is-open').click());
await page.waitForSelector('[data-ref="C4"]');
// Row alignment is a rectangular-grid invariant. The normal phone lane view
// is side-by-side; select the rectangular surface explicitly for this check.
await page.evaluate(()=>document.querySelector('.aop-ows-tab[data-ows-tab="view"]').click());
await page.waitForSelector('.aop-ows-panel [data-aop-action="grid-view"]');
if(!await page.$('.aop-ows-grid'))await page.evaluate(()=>document.querySelector('.aop-ows-panel [data-aop-action="grid-view"]').click());
await page.waitForSelector('.aop-ows-grid');
for(const width of [320,390,1280]){
 await page.setViewport({width,height:844,isMobile:true,hasTouch:true});
 await new Promise(r=>setTimeout(r,250));
 const aligned=await page.evaluate(()=>{
  for(let row=1;row<=4;row++){
   const boxes=['A','B','C'].map(col=>document.querySelector('[data-ref="'+col+row+'"]').getBoundingClientRect());
   if(boxes.some(b=>Math.abs(b.top-boxes[0].top)>1||Math.abs(b.height-boxes[0].height)>1))return false;
  }return true;
 });
 if(!aligned)failures.push('Rows misaligned at '+width);
}
if(await page.$('.aop-magic-formula,.aop-magic-conn,.aop-magic-arrow'))failures.push('Spreadsheet formula details/arrows visible');
const chrome=await page.evaluate(()=>({bar:getComputedStyle(document.querySelector('.aop-fs-scroll')).scrollbarWidth,default:document.documentElement.dataset.aopCorners}));
if(chrome.bar!=='none'||chrome.default!=='8')failures.push('Default corners/scrollbar preference wrong');

// The rectangular surface must use the outer scrollport for its sticky heads.
// In particular, overflow:hidden on the grid itself makes column heads scroll
// away even though the lane/cards view has working sticky headers. In the
// phone region's desktop mode, horizontal panning is allowed inside the grid;
// vertical sticky behavior and keeping the row head inside remain invariant.
await page.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
await page.waitForSelector('.aop-mb-desktop');
await page.waitForSelector('.aop-ows-grid');
const sticky=await page.evaluate(()=>{
 const scroller=document.querySelector('.aop-fs-scroll'),head=document.querySelector('.aop-ows-colhead'),row=document.querySelector('.aop-ows-rowhead');
 const canScrollY=scroller.scrollHeight>scroller.clientHeight+1,canScrollX=scroller.scrollWidth>scroller.clientWidth+1;
 scroller.scrollTo({top:100,left:0,behavior:'instant'});
 const sr=scroller.getBoundingClientRect(),hr=head.getBoundingClientRect(),rr=row.getBoundingClientRect();
 const result={canScrollY,canScrollX,desktop:document.documentElement.classList.contains('aop-magicbox-desktop'),top:scroller.scrollTop,headTop:hr.top,headBottom:hr.bottom,scrollTop:sr.top,scrollBottom:sr.bottom,rowRight:rr.right,scrollRight:sr.right,rowInside:rr.right<=sr.right+1&&rr.left>=sr.left-1};
 scroller.scrollTo({top:0,left:0,behavior:'instant'});
 return result;
});
const stickyRowAligned=sticky.desktop?sticky.rowInside:Math.abs(sticky.rowRight-sticky.scrollRight)<=2;
if(!sticky.canScrollY||(!sticky.desktop&&sticky.canScrollX)||sticky.top<1||sticky.headTop<sticky.scrollTop-1||sticky.headTop>sticky.scrollTop+2||sticky.headBottom>sticky.scrollBottom+1||!stickyRowAligned)
 failures.push('Rectangular sticky headers do not stay in the scrollport: '+JSON.stringify(sticky));

// The adaptive phone contract has a second branch: five lanes keep readable
// tracks and pan inside the spreadsheet instead of wrapping or overflowing the
// document. Use a fresh saved region so this check cannot disturb earlier
// persistence assertions.
await page.evaluate(async()=>{
 const E=await import('./assets/js/magicbox-engine.js?v=17');
 E.saveRegion(localStorage,E.resizeGrid(E.newRegion(),5,2));
});
await page.reload({waitUntil:'networkidle2'});await dismissOverlays();
await page.waitForSelector('.aop-magic-cell.is-open',{timeout:20000});
await page.evaluate(()=>document.querySelector('.aop-magic-cell.is-open').click());
await page.waitForSelector('.aop-fs-page');
await page.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
await new Promise(r=>setTimeout(r,200));
const adaptive=await page.evaluate(()=>{
 const grid=document.querySelector('.aop-fs-scroll'),lanes=[...document.querySelectorAll('.aop-fs-lane')].map(el=>el.getBoundingClientRect());
 return {layout:document.querySelector('.aop-fs-lanes').dataset.laneLayout,count:lanes.length,
  desktop:document.documentElement.classList.contains('aop-magicbox-desktop'),
  horizontal:grid.scrollWidth>grid.clientWidth+1,documentOverflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
  sideBySide:lanes.length===5&&lanes.every(r=>Math.abs(r.top-lanes[0].top)<=1),trackWidths:lanes.map(r=>r.width)};
});
if(adaptive.layout!=='scroll'||adaptive.count!==5||!adaptive.desktop||!adaptive.horizontal||adaptive.documentOverflow>1||!adaptive.sideBySide||adaptive.trackWidths.some(w=>w<150))
 failures.push('Five-lane phone layout did not switch to spreadsheet panning: '+JSON.stringify(adaptive));
const adaptivePan=await page.evaluate(()=>{
 const grid=document.querySelector('.aop-fs-scroll'),before=grid.scrollLeft,distance=Math.max(1,grid.scrollWidth-grid.clientWidth);
 grid.scrollTo({left:getComputedStyle(grid).direction==='rtl'?-distance:distance,behavior:'instant'});
 const after=grid.scrollLeft;grid.scrollTo({left:0,behavior:'instant'});return {before,after};
});
if(adaptivePan.before===adaptivePan.after)failures.push('Five-lane columns cannot be panned into view: '+JSON.stringify(adaptivePan));

// A four-column region on a phone also uses the desktop layout. Its fixed
// tracks pan inside the spreadsheet; the document itself must not overflow.
// Check descendant overflow as well as the lane-only rectangles.
await page.evaluate(async()=>{
 const E=await import('./assets/js/magicbox-engine.js?v=17');
 E.saveRegion(localStorage,E.resizeGrid(E.newRegion(),4,3));
});
await page.reload({waitUntil:'networkidle2'});await dismissOverlays();
await page.waitForSelector('.aop-magic-cell.is-open',{timeout:20000});
await page.evaluate(()=>document.querySelector('.aop-magic-cell.is-open').click());
await page.waitForSelector('.aop-fs-page');
for(const width of [320,360,390]){
 await page.setViewport({width,height:844,isMobile:true,hasTouch:true});
 await new Promise(r=>setTimeout(r,200));
 const fit=await page.evaluate(()=>{
  const grid=document.querySelector('.aop-fs-scroll');
  const lanes=[...document.querySelectorAll('.aop-fs-lane')].map(el=>el.getBoundingClientRect());
  const descendants=[...document.querySelectorAll('.aop-fs-lane, .aop-fs-lane *')];
  return {layout:document.querySelector('.aop-fs-lanes').dataset.laneLayout,count:lanes.length,
   desktop:document.documentElement.classList.contains('aop-magicbox-desktop'),
   horizontal:grid.scrollWidth>grid.clientWidth+1,documentOverflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
   sideBySide:lanes.length===4&&lanes.every(r=>Math.abs(r.top-lanes[0].top)<=1),
   descendantOverflow:descendants.some(el=>el.scrollWidth>el.clientWidth+1)};
 });
 if(fit.layout!=='fit'||fit.count!==4||!fit.desktop||!fit.horizontal||fit.documentOverflow>1||!fit.sideBySide||fit.descendantOverflow)
  failures.push('Four-lane desktop region layout failed at '+width+': '+JSON.stringify(fit));
}

if (errors.length) failures.push(`خطای صفحه: ${errors[0]}`);
delete fs.pageText;
console.log('foresight grid:', JSON.stringify({initial:fs, after:result, restored, longEditor: {height:longEditor.height, scrollHeight:longEditor.scrollHeight, resize:longEditor.resize, overflow:longEditor.overflow}}));

await browser.close();
server.close();

if (failures.length) { console.error('\nFAIL'); failures.forEach((f) => console.error(' - ' + f)); process.exit(1); }
console.log('\nPASS — جعبهٔ جادویی و مینی اکسل مسیر تمام‌صفحه‌اند، با شبکهٔ اسکرول‌پذیر و ذخیره‌سازی پایدار.');
