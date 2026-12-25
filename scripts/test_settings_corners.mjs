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


await page.evaluate(()=>location.hash='#/settings');
await page.waitForSelector('#aop-corners');
await page.waitForFunction(()=>!document.querySelector('#aop-boot')||getComputedStyle(document.querySelector('#aop-boot')).display==='none',{timeout:20000});
await page.waitForFunction(()=>!document.body.innerText.includes('SYSTEM BOOT'),{timeout:20000});
if(await page.evaluate(()=>document.querySelector('main').innerText.includes('اتصال هوش مصنوعی')))throw new Error('AI connection card remains');
for(const width of [390,1280]){
 await page.setViewport({width,height:width===390?844:800,isMobile:true,hasTouch:true});
 await page.select('#aop-corners','0');
 await page.screenshot({path:'.tmp-shots/corners-before-'+width+'.png',fullPage:true});
 for(const softness of ['8','16','24']){
  await page.select('#aop-corners',softness);
  const hidden=await page.evaluate(()=>[...document.querySelectorAll('.frame')].every(el=>['::before','::after'].every(p=>getComputedStyle(el,p).display==='none'&&getComputedStyle(el,p).content==='none')));
  if(!hidden)throw new Error('L-shaped accents visible in soft mode '+softness);
 }
 await page.select('#aop-corners','0');
 const restored=await page.evaluate(()=>['::before','::after'].every(p=>getComputedStyle(document.querySelector('main .frame'),p).content!=='none'&&getComputedStyle(document.querySelector('main .frame'),p).display!=='none'));
 if(!restored)throw new Error('Default frame accents not restored');
 await page.select('#aop-corners','16');
 const metrics=await page.evaluate(()=>{
  const control=document.querySelector('#aop-corners'),card=document.querySelector('main .frame'),button=document.querySelector('main button');
  return {radius:getComputedStyle(card).borderTopLeftRadius,button:getComputedStyle(button).borderTopLeftRadius,height:control.getBoundingClientRect().height,overflow:document.documentElement.scrollWidth-innerWidth};
 });
 if(metrics.radius!=='16px'||metrics.button!=='16px'||metrics.height<44||metrics.overflow>1)throw new Error(JSON.stringify(metrics));
 console.log('Measured corners',width,metrics);
 await page.screenshot({path:'.tmp-shots/corners-after-'+width+'.png',fullPage:true});
}
await page.reload({waitUntil:'networkidle2'});
await page.waitForSelector('#aop-corners');
if(await page.$eval('#aop-corners',el=>el.value)!=='16')throw new Error('Preference not persisted');
await page.select('#aop-corners','0');
if(await page.$eval('html',el=>el.dataset.aopCorners)!=='0')throw new Error('Default not restored');
await page.evaluate(()=>{localStorage.setItem('aop.appearance.corners.v1','bad')});
await page.reload({waitUntil:'networkidle2'});
await page.waitForSelector('#aop-corners');
if(await page.$eval('#aop-corners',el=>el.value)!=='8')throw new Error('Invalid preference not sanitized');
if(errors.length)throw new Error(errors.join('\n'));
/* بعد از reload اسکلت لودینگ یک بار فعال است؛ انیمیشن ورود واقعی (aopQuietEnter)
   فقط بعد از پایان اسکلت قابل سنجش است — وگرنه نام انیمیشن اسکلت خوانده می‌شود. */
await page.waitForFunction(() => !/aop-skel-(on|cards|exit)/.test(document.documentElement.className), { timeout: 10000 });
await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'no-preference'}]);
let motion=await page.evaluate(()=>{const el=document.querySelector('main .frame');const s=getComputedStyle(el);return {name:s.animationName,duration:s.animationDuration};});
if(motion.name!=='aopQuietEnter'||motion.duration!=='0.28s')throw new Error('Quiet entrance not applied');
await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
motion=await page.evaluate(()=>{const s=getComputedStyle(document.querySelector('main .frame'));return {duration:parseFloat(s.animationDuration),iterations:s.animationIterationCount};});
if(motion.duration>.001||motion.iterations!=='1')throw new Error('Reduced motion preference overridden');
await browser.close();server.close();
console.log('PASS — settings card removed, global corner geometry, persistence and reset');
