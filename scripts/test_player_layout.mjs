/* Browser regression: player shell geometry.
   PR #57 split profile/skills into real tabs (no more jump-to-skills): the
   shell must hold on BOTH tabs with no jump element, top gap or h-overflow. */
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


await page.evaluate(()=>location.hash='#/skills');
await page.waitForSelector('.aop-player-compact');
await page.waitForFunction(()=>!document.body.innerText.includes('SYSTEM BOOT'),{timeout:20000});
await page.waitForSelector('.aop-player-compact #aop-skills',{timeout:15000});
for(const width of [390,1280]){
 await page.setViewport({width,height:width===390?844:800,isMobile:true,hasTouch:true});
 const m=await page.evaluate(()=>{const p=document.querySelector('.aop-player-compact'),first=p.firstElementChild;return {tab:document.querySelector('.aop-unified-tabs [aria-selected="true"]')?.textContent||'',jump:!!document.querySelector('.aop-jump-skills'),skills:!!p.querySelector('#aop-skills'),gap:Math.abs(first.getBoundingClientRect().top-p.getBoundingClientRect().top),overflow:document.documentElement.scrollWidth-innerWidth};});
 if(m.jump||!m.skills||m.gap>1||m.overflow>1)throw new Error(JSON.stringify(m));
 console.log('Player geometry (skills tab)',width,m);
}
// تب پروفایل (مسیر #/player) هم باید بدون پرش/سرریز باشد؛ تب فعال باید «پروفایل» باشد.
await page.evaluate(()=>location.hash='#/player');
await page.waitForFunction(()=>{const t=document.querySelector('.aop-unified-tabs [aria-selected="true"]');return !!t&&t.textContent.includes('پروفایل');},{timeout:15000});
for(const width of [390,1280]){
 await page.setViewport({width,height:width===390?844:800,isMobile:true,hasTouch:true});
 const m=await page.evaluate(()=>({tab:document.querySelector('.aop-unified-tabs [aria-selected="true"]')?.textContent||'',jump:!!document.querySelector('.aop-jump-skills'),gap:Math.abs(document.querySelector('.aop-player-compact').firstElementChild.getBoundingClientRect().top-document.querySelector('.aop-player-compact').getBoundingClientRect().top),overflow:document.documentElement.scrollWidth-innerWidth}));
 if(m.jump||m.gap>1||m.overflow>1||!m.tab.includes('پروفایل'))throw new Error(JSON.stringify(m));
 console.log('Player geometry (profile tab)',width,m);
}
if(errors.length)throw new Error(errors.join('\n'));
await browser.close();server.close();
console.log('PASS — player jump removed, no top gap/overflow, skill section retained');
