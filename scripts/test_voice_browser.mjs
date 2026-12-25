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
await page.evaluateOnNewDocument(() => {
  window.__voiceSpeechFrames = 0;
  window.__voiceTranscript = '';
  window.__voiceTranscribeCount = 0;
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: async () => {
      window.__voiceMicStarted = true;
      await new Promise(resolve => setTimeout(resolve, 320));
      return { getTracks: () => [{ stop() {} }] };
    } },
  });
  class AudioContextMock {
    constructor(){this.state='running';}
    createMediaStreamSource(){return {connect(){},disconnect(){}};}
    createAnalyser(){
      return {
        fftSize:1024,
        getByteTimeDomainData(values){
          if(window.__voiceSpeechFrames>0){
            values.fill(160);
            window.__voiceSpeechFrames -= 1;
          }else values.fill(128);
        },
      };
    }
    async resume(){this.state='running';}
    async close(){this.state='closed';}
  }
  class MediaRecorderMock {
    constructor(_stream,options={}){this.state='inactive';this.mimeType=options.mimeType||'audio/webm;codecs=opus';this.listeners={};}
    static isTypeSupported(){return true;}
    addEventListener(type,fn){(this.listeners[type] ||= []).push(fn);}
    emit(type,event={}){for(const fn of this.listeners[type]||[])fn(event);}
    start(){this.state='recording';window.__voiceRecorder=this;}
    stop(){
      if(this.state!=='recording')return;
      this.state='inactive';
      this.emit('dataavailable',{data:new Blob([new Uint8Array(256)],{type:this.mimeType})});
      this.emit('stop');
    }
  }
  window.AudioContext=AudioContextMock;
  window.MediaRecorder=MediaRecorderMock;
  const nativeFetch=window.fetch.bind(window);
  window.fetch=async (input,init={})=>{
    const url=typeof input==='string'?input:input.url;
    if(url==='/api/v1/auth/csrf/'){
      return new Response(JSON.stringify({csrf:'local-test-csrf-token'}),{status:200,headers:{'Content-Type':'application/json'}});
    }
    if(url==='/api/v1/ai/transcribe/'){
      window.__voiceTranscribeCount += 1;
      return new Response(JSON.stringify({text:window.__voiceTranscript,engine:'self-hosted-whisper'}),{status:200,headers:{'Content-Type':'application/json','Cache-Control':'private, no-store'}});
    }
    return nativeFetch(input,init);
  };
});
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
  localStorage.setItem('aop.voice.tutorial.completed.v1','1');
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


try {
  await page.waitForFunction(() => !!window.AOPVoiceVocabulary);
  let aiRequests=0;
  page.on('request',req=>{if(/coarena|ahura|openai/i.test(req.url()))aiRequests++;});
  await page.evaluate(() => {
    document.activeElement?.blur();
    window.dispatchEvent(new Event('aop:voice-open'));
  });
  /* بند ۲ گزارش QA: اولین لمس دکمهٔ صدا ابتدا رضایت‌نامه را می‌آورد (نه ضبط).
     پس همان کاری را می‌کنیم که کاربر واقعی می‌کند: «قبول» را می‌زنیم و بعد
     انتظار داریم شنیدن شروع شود. اگر رضایت از قبل پذیرفته شده باشد، این مرحله
     بی‌اثر رد می‌شود. */
  await page.waitForFunction(
    () => {
      const layer = document.querySelector('.vc-consent-layer');
      const open = layer && !layer.hidden && layer.getBoundingClientRect().width > 0;
      if (!open) return !!window.AOPControlState?.voice;
      const accept = layer.querySelector('.vc-consent-accept');
      if (accept) accept.click();
      return false;
    },
    { timeout: 8000 },
  );
  await page.waitForFunction(() => document.querySelector('.vc-panel')?.open !== true, { timeout: 3000 });
  await page.waitForFunction(() => !!window.__voiceMicStarted && !!window.AOPControlState?.voice);
  if(await page.$eval('.vc-panel',panel=>panel.open))throw new Error('Routine voice activation unexpectedly opened the controller modal');
  const speak = async text => {
    const before = await page.evaluate(() => window.__voiceTranscribeCount);
    await page.evaluate(t => { window.__voiceTranscript=t; window.__voiceSpeechFrames=7; }, text);
    await page.waitForFunction(n => window.__voiceTranscribeCount>n, {timeout:12000}, before);
    if(await page.$('.vc-toast-transcript'))throw new Error('Voice transcript must not be shown in the assistant reply area');
  };
  await page.waitForSelector('.aop-voice-header-trigger.is-listening');
  await page.waitForFunction(()=>!!window.AOP?.TTS&&!!window.AOPArman);
  await page.evaluate(()=>{
    window.__spokenReply=null;
    window.AOP.TTS.speakVoiceReply=(text,lang)=>{window.__spokenReply={text,lang};};
    window.AOPArman.ask=(_prompt,done)=>done(null,{reply:'پاسخ آزمایشی آرمان'});
  });
  await speak('این یک پرسش آزمایشی آزاد است');
  await page.waitForFunction(()=>document.querySelector('.vc-toast-text')?.textContent==='پاسخ آزمایشی آرمان');
  if(await page.evaluate(()=>window.__spokenReply?.text)!=='پاسخ آزمایشی آرمان')throw new Error('AI reply was not sent to the local voice player');
  if(await page.evaluate(()=>window.__spokenReply?.lang)!=='fa')throw new Error('Default Persian reply did not select Persian TTS');
  await page.evaluate(()=>document.querySelector('.vc-toast-close').click());
  if(process.env.AOP_SCREENSHOT)await (await page.$('.aop-voice-header-trigger')).screenshot({path:process.env.AOP_SCREENSHOT});
  const activeColor=await page.$eval('.aop-voice-header-trigger',el=>({background:getComputedStyle(el).backgroundColor,animation:getComputedStyle(el).animationName}));
  if(activeColor.background!=='rgba(239, 68, 68, 0.1)'||activeColor.animation!=='none')throw new Error('Active voice button is not subtle static red');
  // Local VAD waits through silence; stopping must release the microphone and ignore later frames.
  const beforeFirst = await page.evaluate(()=>window.__voiceTranscribeCount);
  await page.evaluate(()=>{window.__voiceTranscript='برو به خانه';window.__voiceSpeechFrames=7;});
  await page.waitForFunction(n=>window.__voiceTranscribeCount>n,{timeout:12000},beforeFirst);
  if(await page.$eval('.vc-toast',el=>!el.hidden))throw new Error('Recognized commands must not open an assistant reply overlay');
  await page.evaluate(()=>document.querySelector('.vc-toast-close').click());
  await page.evaluate(()=>document.querySelector('.aop-voice-header-trigger').click());
  await page.waitForFunction(()=>!window.AOPControlState.voice);
  const stoppedCount=await page.evaluate(()=>window.__voiceTranscribeCount);
  await page.evaluate(()=>{window.__voiceTranscript='برو به سلامت';window.__voiceSpeechFrames=7;});
  await new Promise(r=>setTimeout(r,1700));
  if(await page.evaluate(()=>window.__voiceTranscribeCount)!==stoppedCount)throw new Error('Stopped microphone kept uploading audio');
  if(await page.evaluate(()=>window.AOPControlState.voice))throw new Error('Stopped session revived itself');
  await page.evaluate(()=>document.querySelector('.aop-voice-header-trigger').click());
  await page.waitForSelector('.aop-voice-header-trigger.is-listening');
  await page.waitForSelector('.aop-voice-header-trigger.is-listening');
  await speak('جعبه جادویی');
  await page.waitForSelector('.aop-magic-cell.is-open');
  await speak('مینی اکسل');
  await page.waitForSelector('.aop-fs-page');
  await page.evaluate(()=>document.querySelector('#aop-fs-instruction').focus());
  await speak('جعبه جادویی');
  await page.waitForFunction(()=>!document.querySelector('.aop-fs-page')&&!!document.querySelector('.aop-magic-cell.is-open'));
  await speak('مینی‌اکسل');
  await page.waitForSelector('.aop-fs-page');
  await speak('برو به خانه');
  await page.waitForFunction(()=>!document.querySelector('.aop-fs-page'));
  if(await page.$eval('.vc-panel',panel=>panel.open))throw new Error('Routine voice commands must not reopen the controller modal');
  await speak('برو به سلامت سپس ثبت خوراک را بزن');
  await page.waitForFunction(() => location.hash==='#/health');
  await new Promise(r=>setTimeout(r,900));
  if(!await page.evaluate(()=>window.AOPControlState?.voiceMessage?.includes('اجرا شد')))throw new Error('Compound target did not execute: '+String(window.AOPControlState?.voiceMessage||''));
  // No confirmation bypass: an unknown write button, reached via a synonym, waits.
  await page.evaluate(() => {
    for(const e of document.querySelectorAll('[role="dialog"]')) e.closest('[class*="layer"]')?.setAttribute('hidden','');
    location.hash='#/home';
  });
  await new Promise(r=>setTimeout(r,400));
  await page.evaluate(() => {
    const section=document.createElement('section');section.id='voice-test-fixture';
    const b=document.createElement('button');b.textContent='ذخیره';b.type='button';
    window.__voiceWrites=0;b.onclick=()=>window.__voiceWrites++;section.append(b);document.querySelector('main').prepend(section);
    document.activeElement?.blur();
  });
  const live=await page.evaluate(()=>window.AOPVoiceVocabulary.current());
  if(!live.some(item=>item.label==='ذخیره'&&item.confirmation))throw new Error('Live vocabulary missing safe write metadata');
  await speak('سیو');
  await page.waitForFunction(()=>!document.querySelector('.vc-target-layer').hidden);
  if(await page.evaluate(()=>window.__voiceWrites)!==0)throw new Error('Write ran without confirmation');
  await speak('تایید فرمان');
  await page.waitForFunction(()=>window.__voiceWrites===1);
  await speak('حذف همه سپس تایید فرمان');
  if(await page.evaluate(()=>window.__voiceWrites)!==1)throw new Error('Unknown chain executed');
  await speak('توقف شنیدن');
  await page.waitForFunction(()=>!document.querySelector('.aop-voice-header-trigger').classList.contains('is-listening'));

  /* Dictation buttons («گفتن شرح خوراک» / «گفتن شرح فعالیت»): with the mic OFF, one
     tap must arm dictation and start listening. Before the fix the first tap only
     turned the mic on, so the user had to tap twice and anything said in between was
     parsed as a site command instead of being written into the field. */
  await page.evaluate(()=>{ localStorage.setItem('aop.voice.consent.v1','accepted'); location.hash='#/health'; });
  await page.waitForSelector('#aop-meal-input',{timeout:20000});
  await page.evaluate(()=>{const el=document.querySelector('#aop-meal-input');el.value='';el.dispatchEvent(new Event('input',{bubbles:true}));});
  await page.evaluate(()=>document.querySelector('.aop-dictation-button[aria-controls="aop-meal-input"]').click());
  await page.waitForFunction(()=>window.AOPControlState.dictationTarget==='aop-meal-input',{timeout:8000});
  await page.waitForFunction(()=>document.activeElement?.id==='aop-meal-input'&&!document.querySelector('.vc-panel')?.open,{timeout:3000});
  await page.waitForSelector('.aop-voice-header-trigger.is-listening');
  await speak('دو قاشق بستنی خوردم');
  await page.waitForFunction(()=>document.activeElement?.id==='aop-meal-input'&&document.querySelector('.vc-toast-card')?.getAttribute('role')!=='dialog',{timeout:3000});
  await page.waitForFunction(()=>document.querySelector('#aop-meal-input').value.includes('بستنی'),{timeout:8000});
  await page.evaluate(()=>document.querySelector('.aop-dictation-button[aria-controls="aop-activity-text"]').click());
  await page.waitForFunction(()=>window.AOPControlState.dictationTarget==='aop-activity-text',{timeout:8000});
  await page.waitForFunction(()=>document.activeElement?.id==='aop-activity-text'&&!document.querySelector('.vc-panel')?.open,{timeout:3000});
  await speak('سی دقیقه پیاده روی کردم');
  await page.waitForFunction(()=>document.activeElement?.id==='aop-activity-text'&&document.querySelector('.vc-toast-card')?.getAttribute('role')!=='dialog',{timeout:3000});
  await page.waitForFunction(()=>document.querySelector('#aop-activity-text').value.includes('پیاده'),{timeout:8000});
  if(aiRequests)throw new Error('Voice interpretation made AI requests');
  if(errors.length)throw new Error('JavaScript error in voice browser test');
  if(await page.evaluate(()=>window.__voiceTranscribeCount)<10)throw new Error('Local Whisper endpoint was not used for all voice segments');
  if(await page.evaluate(()=>!!window.__voiceTest))throw new Error('Legacy browser SpeechRecognition mock was used');
  console.log('PASS — local Whisper transcription, non-modal AI-only reply surface, compound navigation, aliases, write confirmation, dictation and stop behavior.');
} finally {
  await browser.close();
  await new Promise(r=>server.close(r));
}
