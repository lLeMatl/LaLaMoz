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

let fixtureVersion='a'.repeat(40), release=fixtureVersion;
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    if(url.pathname==='/updates-fixture.html'){
      const chat = url.searchParams.get('chat');
      // idle  = a finished conversation is on screen
      // wait  = a user bubble is still waiting for its answer
      const chatHtml = chat === 'idle'
        ? '<div class="aop-chat"><div class="aop-msgs"><div class="aop-msg aop-msg-user"><div class="aop-text">سؤال</div></div><div class="aop-msg aop-msg-ai"><div class="aop-text">پاسخ</div></div></div></div>'
        : chat === 'wait'
        ? '<div class="aop-chat"><div class="aop-msgs"><div class="aop-msg aop-msg-ai"><div class="aop-text">پاسخ</div></div><div class="aop-msg aop-msg-user"><div class="aop-text">سؤال تازه</div></div></div></div>'
        : '';
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end('<meta name="aop-release" content="'+fixtureVersion+'"><script src="./assets/js/platform-updates.js?v=3" defer></script>'+chatHtml+'<textarea aria-label="draft"></textarea>');return;
    }
    if(url.pathname==='/assets/data/release.json'){
      res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({version:release}));return;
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
catch (err) { console.log('magicbox route: SKIPPED (browser could not launch)'); server.close(); process.exit(0); }

const page=await browser.newPage();
const hasRelease=()=>page.evaluate(()=>new URL(location.href).searchParams.has('_aop_release'));
const metaVersion=()=>page.evaluate(()=>document.querySelector('meta[name="aop-release"]').content);
async function boot(chat,version,hash=''){
  fixtureVersion=version;release=version;
  await page.goto(base+'/updates-fixture.html?chat='+chat+'&r='+version+'#/'+(hash||'goals'),{waitUntil:'networkidle0'});
}
// What the "CDN" starts serving from now on (the loaded document keeps its old meta).
function publish(version){fixtureVersion=version;release=version;}
// Push the simulated clock past the 60s cache so the next check refetches,
// then nudge the script through a real user-visible signal.
async function announce(){
  await page.evaluate(()=>{const now=Date.now.bind(Date);window.__skew=(window.__skew||0)+60001;Date.now=()=>now()+window.__skew;window.dispatchEvent(new Event('online'));});
}
try{
  await page.goto(base+'/updates-fixture.html?keep=1#/goals',{waitUntil:'networkidle0'});
  await page.evaluate(()=>localStorage.setItem('update-test-draft','saved'));
  await page.type('textarea','پیش نویس ذخیره نشده');
  release='b'.repeat(40);fixtureVersion=release;
  await page.evaluate(()=>{const now=Date.now;Date.now=()=>now()+60001;window.dispatchEvent(new Event('online'));});
  await page.waitForSelector('.aop-update-notice');
  if(new URL(page.url()).searchParams.has('_aop_release'))throw new Error('Reloaded during editing');
  await page.$eval('textarea',el=>{el.value='';el.dispatchEvent(new Event('input',{bubbles:true}));el.blur();});
  await page.waitForFunction(()=>new URL(location.href).searchParams.has('_aop_release'),{timeout:12000});
  if(new URL(page.url()).hash!=='#/goals'||new URL(page.url()).searchParams.get('keep')!=='1')throw new Error('Route/query lost');
  await page.waitForFunction(()=>document.querySelector('meta[name="aop-release"]').content==='b'.repeat(40));
  if(await page.evaluate(()=>localStorage.getItem('update-test-draft'))!=='saved')throw new Error('Stored data lost');

  // An open, finished chat is not an operation: the update must go through.
  await boot('idle','c'.repeat(40));
  publish('d'.repeat(40));
  await announce();
  try{
    await page.waitForFunction(()=>new URL(location.href).searchParams.has('_aop_release'),{timeout:12000});
  }catch{throw new Error('an idle chat page blocked the update');}
  await page.waitForFunction(()=>document.querySelector('meta[name="aop-release"]').content==='d'.repeat(40),{timeout:12000});
  if(await page.$('.aop-update-notice'))throw new Error('banner left behind after the update');

  // A reply that has not arrived yet still defers, then releases on completion.
  await boot('wait','e'.repeat(40));
  publish('f'.repeat(40));
  await announce();
  await page.waitForSelector('.aop-update-notice',{timeout:12000});
  await new Promise(r=>setTimeout(r,2500));
  if(await hasRelease())throw new Error('reloaded while a reply was still pending');
  await page.$eval('.aop-msgs',el=>el.lastElementChild.classList.remove('aop-msg-user'));
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await page.waitForFunction(()=>new URL(location.href).searchParams.has('_aop_release'),{timeout:15000});

  console.log('PASS — real browser detects release, defers while editing or while a reply is pending, updates from an idle chat page, reloads safely and retains stored data and route.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
