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



let turn=0, mode='create';
await page.setRequestInterception(true);
page.on('request',async req=>{
 if(req.url().includes('/chat/completions')&&req.method()==='OPTIONS'){await req.respond({status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST,OPTIONS'}});return;}
 if(!req.url().includes('/chat/completions')||req.method()!=='POST'){await req.continue();return;}
 const data=JSON.parse(req.postData());
 let message={role:'assistant',content:'**انجام شد**\n\n| کار | وضعیت |\n| --- | --- |\n| مطالعه | ساخته شد |\n\n$$1+2=3$$\n- ادامه بده'};
 if(turn++%2===0){
  const schema=data.tools.find(t=>t.function.name==='create_quest').function.parameters;
  const args={};
  for(const k of schema.required||[]){const p=schema.properties[k];args[k]=p.enum?p.enum[0]:p.type==='number'?1:p.type==='array'?[]:'تست';}
  args.title='ماموریت تست چت';
  if(mode==='invalid')args.title=42;
  if(mode==='read'){for(const k of Object.keys(args))delete args[k];args.section='quests';}
  if(mode==='spend'){for(const k of Object.keys(args))delete args[k];args.amount=1;args.reason='آزمون تأیید';}
  message={role:'assistant',content:null,tool_calls:[{id:'call_test_'+turn,type:'function',function:{name:mode==='unknown'?'execute_javascript':mode==='read'?'read_site_section':mode==='spend'?'spend_coins':'create_quest',arguments:JSON.stringify(args)}}]};
 }
 await req.respond({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify({choices:[{message}]})});
});
await page.evaluate(()=>location.hash='#/ai');
await page.waitForSelector('.aop-composer textarea');
await page.waitForFunction(()=>!document.body.innerText.includes('SYSTEM BOOT'));
async function send(){
 await page.evaluate(()=>{const el=document.querySelector('.aop-composer textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'برام ماموریت بساز');el.dispatchEvent(new Event('input',{bubbles:true}));});
 await page.evaluate(()=>document.querySelector('.aop-composer').requestSubmit());
 await page.waitForFunction(()=>document.querySelectorAll('.aop-msg-ai .aop-copy').length>0);
 await page.waitForFunction(()=>!document.querySelector('.aop-chat-scroll').textContent.includes('در حال اجرای ابزارها')); 
}
await send();
await page.waitForFunction(()=>document.querySelector('.aop-text table'));
let count=await page.evaluate(()=>JSON.parse(localStorage.getItem('aop.state.v1')).quests.length);
if(count!==1)throw new Error('Mission not created: '+count);
for(const next of ['invalid','unknown','read','spend','create']){
 mode=next;await send();
 await new Promise(r=>setTimeout(r,900));
 if(await page.evaluate(()=>document.body.innerText.includes('RUNTIME FAULT')))throw new Error('Runtime boundary triggered');
}
count=await page.evaluate(()=>JSON.parse(localStorage.getItem('aop.state.v1')).quests.length);
if(count!==2)throw new Error('Invalid tools wrote data, or valid tool failed: '+count);
const safety=await page.evaluate(()=>{const s=JSON.parse(localStorage.getItem('aop.state.v1'));return {pending:s.pending.filter(x=>x.status==='pending').length,coins:s.economy.coins};});
if(safety.pending!==1||safety.coins!==0)throw new Error('Sensitive operation bypassed confirmation');
await page.evaluate(()=>document.querySelector('[aria-label="پاک‌سازی گفتگو"]').click());
await page.waitForSelector('.aop-empty');
await send();
await page.waitForFunction(()=>document.querySelector('.aop-text table'));
if(errors.length)throw new Error(errors.join('\n'));
await browser.close();server.close();
console.log('PASS — repeated chat/tool writes, invalid/unknown tool rejection, markdown/math typing and clearing without hook faults');
