/* Browser regression: settings corner preference, safe UI removal and persistence.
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



// پیش‌بارگذاری پس‌زمینهٔ ویدئوها مجاز است؛ رگرسیونِ واقعی: هیچ اوورلی/ویدئوی پاداش قبل از واجد شرایط شدن ساخته نشود.
await page.evaluate(()=>{
 window.__playCalls=0;
 HTMLMediaElement.prototype.play=function(){window.__playCalls++;return Promise.resolve();};
 HTMLMediaElement.prototype.pause=function(){};
 HTMLMediaElement.prototype.load=function(){};
 window.AopQuestReward.update({settings:{onboarded:true},quests:[{status:'done'}]});
});
if(await page.$('.aop-quest-reward'))throw new Error('Premature reward overlay');
if(await page.evaluate(()=>window.__playCalls))throw new Error('Premature video playback');
await page.evaluate(()=>window.AopQuestReward.update({settings:{onboarded:true},quests:[{status:'done'},{status:'done'}]}));
await page.waitForSelector('.aop-quest-reward');
if(await page.$('video.aop-quest-reward-video'))throw new Error('Video created before fade');
await page.waitForSelector('.aop-quest-reward-video');
const geometry=await page.evaluate(()=>{const el=document.querySelector('.aop-quest-reward'),v=el.querySelector('video'),r=el.getBoundingClientRect();return {opacity:getComputedStyle(el).opacity,width:r.width,height:r.height,viewport:[innerWidth,innerHeight],controls:v.controls,children:el.children.length,src:v.getAttribute('src'),calls:window.__playCalls};});
if(geometry.opacity!=='1'||geometry.width!==geometry.viewport[0]||geometry.height!==geometry.viewport[1]||geometry.controls||geometry.children!==1||geometry.calls!==1)throw new Error(JSON.stringify(geometry));
await page.evaluate(()=>document.querySelector('video.aop-quest-reward-video').dispatchEvent(new Event('playing')));
await page.evaluate(()=>document.querySelector('video.aop-quest-reward-video').dispatchEvent(new Event('ended')));
await page.waitForFunction(()=>!document.querySelector('.aop-quest-reward'));
if(await page.evaluate(()=>document.querySelector('#root').inert))throw new Error('Site remained inert');
await page.reload({waitUntil:'networkidle2'});
await page.evaluate(()=>window.AopQuestReward.update({settings:{onboarded:true},quests:[{status:'done'},{status:'done'}]}));
if(await page.$('.aop-quest-reward'))throw new Error('Reward replayed after success');
// A fresh failed attempt must return automatically after the ten-second watchdog.
await page.evaluate(()=>localStorage.removeItem('aop.reward.two-quests.v1'));
await page.reload({waitUntil:'networkidle2'});
await page.evaluate(()=>{
 HTMLMediaElement.prototype.play=function(){return new Promise(()=>{});};
 window.AopQuestReward.update({settings:{onboarded:true},quests:[{status:'done'},{status:'done'}]});
});
await page.waitForSelector('.aop-quest-reward-video');
await page.waitForFunction(()=>!document.querySelector('.aop-quest-reward'),{timeout:12500});
if(await page.evaluate(()=>localStorage.getItem('aop.reward.two-quests.v1')==='played'))throw new Error('Failed playback marked successful');
console.log('PASS — eligibility, lazy playback, full black geometry, ended/reload and 10-second recovery');
await browser.close();server.close();
