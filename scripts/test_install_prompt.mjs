/* Real Chromium layout and browser-event installation contract, no native-install claims. */
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire('/tmp/package.json');
let puppeteer;try{puppeteer=require('puppeteer');}catch{console.log('SKIP install: puppeteer missing');process.exit(0);}
const js=await readFile('assets/js/install-prompt.js','utf8'),css=await readFile('assets/css/app.css','utf8');
const browser=await puppeteer.launch({headless:'shell',executablePath:process.env.CHROME_PATH,args:['--no-sandbox']});
try{
async function fixture(standalone=false){
 const page=await browser.newPage();
 await page.setViewport({width:320,height:480});
 await page.setContent('<html lang="fa" dir="rtl"><body><button id="trigger">بازکردن</button><main id="aop-main" tabindex="-1"></main></body></html>');
 await page.addStyleTag({content:css});
 await page.evaluate(standalone=>{
  window.__now=0;window.__tick=null;window.__hidden=false;window.__store=new Map();
  Object.defineProperty(window,'sessionStorage',{value:{getItem:k=>window.__store.get(k),setItem:(k,v)=>window.__store.set(k,v)}});
  Object.defineProperty(document,'hidden',{get:()=>window.__hidden,configurable:true});
  performance.now=()=>window.__now;
  window.setInterval=f=>{window.__tick=f;return 1;};
  window.matchMedia=()=>({matches:standalone});
  document.querySelector('#trigger').focus();
 },standalone);
 await page.addScriptTag({content:js});return page;
}
const p=await fixture();
const tick=async(t,hidden)=>p.evaluate(({t,hidden})=>{window.__now=t;if(hidden!==undefined)window.__hidden=hidden;window.__tick();},{t,hidden});
await tick(179999);assert.equal(await p.$('dialog'),null);
// Pause usage time while hidden, and do not count background time on resume.
await tick(179999,true);await tick(900000);await tick(900000,false);assert.equal(await p.$('dialog'),null);
await p.evaluate(()=>{const blocker=document.createElement('div');blocker.className='aop-site-tour';document.body.append(blocker);});
await tick(900001);assert.equal(await p.$('dialog'),null);
await p.evaluate(()=>document.querySelector('.aop-site-tour').remove());await tick(901001);
await p.waitForSelector('dialog[open]');
await p.click('[data-install]');assert.equal(await p.$eval('[data-help]',e=>e.hidden),false);
for(const [width,height] of [[320,480],[245,260],[844,390],[1280,800]]){
 await p.setViewport({width,height});
 const fit=await p.$eval('dialog',d=>{const r=d.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&d.scrollWidth<=d.clientWidth+1;});assert.ok(fit,'dialog contained '+width);
}
// A deferred install event is used only from the user's click, once.
await p.evaluate(()=>{window.__prompts=0;const e=new Event('beforeinstallprompt',{cancelable:true});e.prompt=()=>{window.__prompts++;return Promise.resolve();};e.userChoice=Promise.resolve({outcome:'dismissed'});dispatchEvent(e);});
assert.equal(await p.evaluate(()=>window.__prompts),0);
await p.click('[data-install]');await new Promise(r=>setTimeout(r,30));assert.equal(await p.evaluate(()=>window.__prompts),1);
await p.click('[data-install]');assert.equal(await p.evaluate(()=>window.__prompts),1);
await p.keyboard.press('Escape');await p.waitForFunction(()=>!document.querySelector('dialog'));assert.equal(await p.$('dialog'),null);assert.equal(await p.evaluate(()=>document.activeElement.id),'trigger');
await tick(1000000);assert.equal(await p.$('dialog'),null);
await p.close();
const installed=await fixture(true);await installed.evaluate(()=>{window.__now=180000;window.__tick();});assert.equal(await installed.$('dialog'),null);await installed.close();
const accepted=await fixture();await accepted.evaluate(()=>{window.__now=180000;window.__tick();const e=new Event('beforeinstallprompt',{cancelable:true});e.prompt=()=>Promise.resolve();e.userChoice=Promise.resolve({outcome:'accepted'});dispatchEvent(e);});
await accepted.click('[data-install]');await accepted.waitForFunction(()=>!document.querySelector('dialog'));assert.equal(await accepted.$('dialog'),null);await accepted.close();
const guidanceJS=await readFile('assets/js/browser-guidance.js','utf8'),guidanceCSS=await readFile('assets/css/browser-guidance.css','utf8');
for(const [ua,expected,android] of [
 ['Mozilla/5.0 (Linux; Android 14; wv) Chrome/120 Mobile Safari/537.36',true,true],
 ['Mozilla/5.0 (iPhone) AppleWebKit/605.1 Instagram',true,false],
 ['Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile Safari/537.36',false,false],
 ['Mozilla/5.0 (iPhone) Version/17 Mobile Safari/605.1',false,false]
]){
 const g=await browser.newPage();await g.setViewport({width:320,height:480});
 await g.setContent('<html dir="rtl"><body>Onboarding</body></html>');
 await g.evaluate(ua=>{Object.defineProperty(navigator,'userAgent',{value:ua});window.matchMedia=()=>({matches:false});},ua);
 await g.addStyleTag({content:guidanceCSS});await g.addScriptTag({content:guidanceJS});
 assert.equal(!!await g.$('.aop-browser-guidance'),expected);
 if(expected){await g.click('summary');const fit=await g.$eval('aside',e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&e.scrollWidth<=e.clientWidth+1;});assert.ok(fit);assert.equal(!!await g.$('a[href^="intent:"]'),android);await g.click('button:last-of-type');assert.equal(await g.$('aside'),null);}
 await g.close();
}
console.log('PASS install: visible-use timing, modal deferral, standalone suppression, once/session, fallback, native event click/dismiss/accept, Escape/focus and responsive bounds');
}finally{await browser.close();}
