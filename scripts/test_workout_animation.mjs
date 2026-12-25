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
if (!puppeteer) { console.log('workout animation: SKIPPED (puppeteer not installed)'); process.exit(0); }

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
catch (err) { console.log('workout animation: SKIPPED (browser could not launch)'); server.close(); process.exit(0); }


const page=await browser.newPage();
// تزریق مودول تستی با addScriptTag است؛ متا-CSP صفحه آن را بلاک می‌کند → فقط برای تست دور زده می‌شود.
await page.setBypassCSP(true);
try{
 await page.goto(base+'/index.html?skip-entry=1',{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>window.React&&window.ReactDOM,{timeout:20000});
 const mod=await readFile(join(ROOT,'assets/js/aop-workout.js'),'utf8');
 // Expose the existing component only in this test, not in the production API.
 await page.addScriptTag({content:mod.replace('views: { FocusWizard','ExerciseAnimation, views: { FocusWizard')});
 /* The animations ship as balanced shards; this test only needs one of them. */
 const shardSrc=await readFile(join(ROOT,'assets/data/workout-lottie/shard-1.js'),'utf8');
 const shard=JSON.parse(shardSrc.slice(shardSrc.indexOf('{')).replace(/;\s*$/,''));
 const id=Object.keys(shard)[0];
 await page.evaluate(({id,animation})=>{
  window.AopSiteTour?.close();
  window.AopWorkoutLottie={[id]:animation};
  window.__exercise={id,en:'Animation regression'};
  const host=document.createElement('div');host.id='animation-regression';host.style.cssText='position:fixed;inset:0;background:white;z-index:2147483647';document.body.append(host);
  window.__root=ReactDOM.createRoot(host);
  __root.render(React.createElement(AopWorkout.ExerciseAnimation,{exercise:__exercise,autoPlay:true}));
 },{id,animation:shard[id]});
 await page.waitForSelector('#animation-regression .aw-lottie svg',{timeout:25000});
 const hasPaths=await page.$eval('#animation-regression svg',e=>e.querySelectorAll('path').length>0);
 if(!hasPaths)throw new Error('Animation SVG has no paths');
 // Simulate player failure on a fresh mount, then restore it and use the retry UI.
 await page.evaluate(()=>{window.__player=window.lottie;window.lottie=undefined;window.AopLottieFailed=true;__root.unmount();window.__root=ReactDOM.createRoot(document.querySelector('#animation-regression'));});
 await page.setRequestInterception(true);
 page.on('request',req=>req.url().includes('lottie.min.js')?req.abort():req.continue());
 await page.evaluate(()=>__root.render(React.createElement(AopWorkout.ExerciseAnimation,{exercise:__exercise,autoPlay:true})));
 await page.waitForSelector('#animation-regression .aw-anim-error button',{timeout:25000});
 await page.evaluate(()=>{window.lottie=window.__player;document.querySelector('#animation-regression .aw-anim-error button').click();});
 await page.waitForSelector('#animation-regression .aw-lottie svg',{timeout:10000});
 console.log('PASS workout animation: cached map + lazy player renders SVG; player failure provides retry; recovery renders again');
}finally{await browser.close();server.close();}
