// The local Whisper path only reveals complete transcribed segments; no browser-vendor interim text is used.
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const src=await readFile(new URL('../assets/js/voice-control.js',import.meta.url),'utf8');
assert.equal(src.includes('function interimPreview(event){'),false,'browser-vendor interim preview must be absent');
assert(src.includes('createLocalVoiceRecognizer'));
assert(src.includes('onTranscript:phrase=>'));
assert(src.includes('if(!result.isFinal||!result[0])continue;'));
assert(!src.includes('showSubtitle(phrase)'),'recognition transcripts stay out of the AI reply surface');
assert(src.includes('showAssistantReply(data.reply)'));
const stt=await readFile(new URL('../assets/js/voice-stt.js',import.meta.url),'utf8');
assert(stt.includes('SILENCE_MS = 520'),'reduce end-of-speech wait while retaining a pause buffer');
assert(stt.includes("instance.start(250)"),'send small incremental audio chunks to the optional local streaming recognizer');
assert(stt.includes("'/api/v1/ai/transcribe/ws'"),'use the same-origin WebSocket route for local incremental STT');
assert(stt.includes("message.complete === true"),'fall back to the full HTTP transcription unless streaming returns a completed transcript');
assert(stt.includes('هوش مصنوعی در حال پردازش گفتار است'),'announce speech processing in the visible voice status');
const service=await readFile(new URL('../backend/arman_speech/service.py',import.meta.url),'utf8');
assert(service.includes('"complete": bool(text)'),'mark only full WebSocket decodes as final-complete');
assert(service.includes('streaming stt final in'),'measure local streaming decode latency without logging transcript text');
assert(service.includes('_WS_ROLLING_SECONDS = 12.0'),'stream buffer must cover the full maximum client segment');
assert(service.includes('hmac.compare_digest(expected.value, token)'),'require the same-origin CSRF cookie secret before streaming audio');
assert(service.includes('def _ws_rate_allowed(ip: str)'),'rate-limit streaming handshakes per source IP');
assert(stt.includes('noiseFloor * 2.8 + 0.003'),'VAD should adapt its threshold to room noise');
assert(stt.includes('MAX_QUEUED_SEGMENTS = 3'),'speech capture should keep listening while Whisper processes a prior segment');
assert(stt.includes('if (!recorder) beginSegment();'),'recording must begin on the first detected speech frame');
assert(stt.includes('enqueueSegment(blob, token, streamThisSegment)'));

/* Runtime checks against createLocalVoiceRecognizer (no browser needed). */
assert(!/\bspeechCandidateAt\b/.test(stt),'undeclared speechCandidateAt must not remain in strict-mode voice-stt.js');
const {createLocalVoiceRecognizer}=await import('../assets/js/voice-stt.js');

const origWindow=globalThis.window,origDocument=globalThis.document,origNavigator=Object.getOwnPropertyDescriptor(globalThis,'navigator');
const origAudioCtx=globalThis.AudioContext,origMediaRec=globalThis.MediaRecorder,origWS=globalThis.WebSocket,origFetch=globalThis.fetch;

function installEnv(opts={}){
  const events=[];
  const intervals=new Map();
  let nextId=1;
  let sampleValue=128;
  let recorders=[];
  let sockets=[];
  let cookie=opts.cookie??'';
  const win={
    isSecureContext:true,
    location:{protocol:'https:',host:'lalamoz.test',hostname:'lalamoz.test'},
    setInterval(fn){const id=nextId++;intervals.set(id,fn);return id;},
    clearInterval(id){intervals.delete(id);},
    setTimeout(fn,ms){return setTimeout(fn,ms);},
    clearTimeout(id){clearTimeout(id);},
  };
  globalThis.window=win;
  globalThis.document={get cookie(){return cookie;},set cookie(v){cookie=v;}};
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{
    mediaDevices:{async getUserMedia(){
      if(opts.micError)throw opts.micError;
      return {getTracks(){return [{stop(){events.push('track.stop');}}];}};
    }},
  }});
  globalThis.AudioContext=class{
    constructor(){this.state='running';}
    createMediaStreamSource(){return {connect(){},disconnect(){}};}
    createAnalyser(){return {fftSize:256,getByteTimeDomainData(a){a.fill(sampleValue);}};}
    async close(){this.state='closed';}
  };
  win.AudioContext=globalThis.AudioContext;
  globalThis.MediaRecorder=class{
    constructor(_s,o={}){this.state='inactive';this.mimeType=o.mimeType||'audio/webm;codecs=opus';this.l={};recorders.push(this);}
    static isTypeSupported(){return true;}
    addEventListener(t,fn){(this.l[t]||=[]).push(fn);}
    emit(t,e={}){for(const fn of this.l[t]||[])fn(e);}
    start(){this.state='recording';}
    stop(){if(this.state!=='recording')return;this.state='inactive';this.emit('stop');}
  };
  globalThis.WebSocket=class{
    static OPEN=1;static CLOSED=3;
    constructor(url){
      this.url=url;this.readyState=0;this.sent=[];this.l={};this.cookieAtOpen=cookie;
      sockets.push(this);events.push('ws.open:'+cookie);
    }
    addEventListener(t,fn){(this.l[t]||=[]).push(fn);}
    emit(t,e={}){for(const fn of this.l[t]||[])fn(e);}
    open(){this.readyState=1;this.emit('open');}
    send(d){this.sent.push(d);}
    close(){if(this.readyState===3)return;this.readyState=3;this.emit('close');}
  };
  globalThis.fetch=async (url,init)=>{
    events.push('fetch:'+url);
    if(url==='/api/v1/auth/csrf/'){
      cookie='csrftoken='+(opts.csrfCookie||'boot-tok');
      return new Response(JSON.stringify({csrf:opts.csrfCookie||'boot-tok'}),{status:200,headers:{'Content-Type':'application/json'}});
    }
    if(opts.onTranscribe)return opts.onTranscribe(url,init);
    return new Response(JSON.stringify({text:'\ufffdسلام \ufffd'}),{status:200,headers:{'Content-Type':'application/json'}});
  };
  return {events,sockets,recorders,setSample(v){sampleValue=v;},tick(){for(const fn of [...intervals.values()])fn();},setCookie(v){cookie=v;}};
}

try{
  // 1) stop() never throws, and mic denial surfaces as microphone_denied (not ReferenceError)
  {
    const err=Object.assign(new Error('denied'),{name:'NotAllowedError'});
    installEnv({micError:err});
    const rec=createLocalVoiceRecognizer();
    assert.doesNotThrow(()=>rec.stop());
    await assert.rejects(()=>rec.start(),{message:'microphone_denied'});
  }
  // 2) WS opens only AFTER csrftoken cookie is bootstrapped; short discard sends reset; stop() during commit skips HTTP fallback
  {
    let httpUploads=0;
    const env=installEnv({cookie:'',csrfCookie:'ws-secret',onTranscribe:()=>{httpUploads++;return new Response(JSON.stringify({text:'late'}),{status:200});}});
    const transcripts=[];
    const rec=createLocalVoiceRecognizer({onTranscript:t=>transcripts.push(t)});
    await rec.start();
    await new Promise(r=>setTimeout(r,20));
    assert.equal(env.sockets.length,1,'WS should open after CSRF cookie is fetched');
    assert.equal(env.sockets[0].cookieAtOpen,'csrftoken=ws-secret','cookie must exist before WS upgrade');
    const ws=env.sockets[0];
    ws.open();
    assert.deepEqual(JSON.parse(ws.sent[0]),{action:'auth',csrf:'ws-secret'});
    ws.emit('message',{data:JSON.stringify({type:'ready'})});
    // Start a segment and immediately discard it (< MIN_SEGMENT_MS) -> server gets reset
    env.setSample(180);env.tick();
    assert.equal(env.recorders.length,1);
    env.recorders[0].emit('dataavailable',{data:new Blob([new Uint8Array(300)])});
    env.recorders[0].stop();
    assert.deepEqual(JSON.parse(ws.sent.at(-1)),{action:'reset'},'discarded short segment must reset server WS buffer');
    // Start a real segment (> 260ms, >= 128 bytes), commit, then stop() before final arrives -> NO HTTP upload!
    env.setSample(180);env.tick();
    const r2=env.recorders[1];
    r2.emit('dataavailable',{data:new Blob([new Uint8Array(300)])});
    await new Promise(r=>setTimeout(r,290));
    r2.stop();
    await new Promise(r=>setTimeout(r,10));
    const commitMsg=JSON.parse(ws.sent.at(-1));
    assert.equal(commitMsg.action,'commit');
    rec.stop();
    await new Promise(r=>setTimeout(r,20));
    assert.equal(httpUploads,0,'stopping while WS commit is pending must not trigger HTTP fallback upload');
    assert.deepEqual(transcripts,[]);
  }
  // 3) 422 maps to empty_transcript and drainSegments does not overwrite onError or onTranscript status; \ufffd is stripped
  {
    let mode='422';
    const env=installEnv({cookie:'',csrfCookie:'http-tok',onTranscribe:()=>{
      if(mode==='422')return new Response(JSON.stringify({code:'empty_transcript'}),{status:422});
      return new Response(JSON.stringify({text:'\ufffdبرو به سلامت'}),{status:200});
    }});
    globalThis.WebSocket=undefined;
    const errors=[],statuses=[],transcripts=[];
    const rec=createLocalVoiceRecognizer({
      onError:e=>{errors.push(e);statuses.push('ERR:'+e);},
      onStatus:s=>statuses.push(s),
      onTranscript:t=>{transcripts.push(t);statuses.push('OK:'+t);},
    });
    await rec.start();
    env.setSample(180);env.tick();
    env.recorders[0].emit('dataavailable',{data:new Blob([new Uint8Array(300)])});
    await new Promise(r=>setTimeout(r,290));
    env.recorders[0].stop();
    await new Promise(r=>setTimeout(r,30));
    assert.deepEqual(errors,['empty_transcript']);
    assert.equal(statuses.at(-1),'ERR:empty_transcript','drainSegments must not immediately overwrite error status');
    mode='200';
    env.setSample(180);env.tick();
    env.recorders[1].emit('dataavailable',{data:new Blob([new Uint8Array(300)])});
    await new Promise(r=>setTimeout(r,290));
    env.recorders[1].stop();
    await new Promise(r=>setTimeout(r,30));
    assert.deepEqual(transcripts,['برو به سلامت'],'replacement char U+FFFD must be stripped from transcripts');
    assert.equal(statuses.at(-1),'OK:برو به سلامت','drainSegments must not overwrite command feedback status');
    rec.stop();
  }
  // 4) VAD releases even when quiet room noise sits between threshold*0.72 and threshold
  {
    const env=installEnv({cookie:'csrftoken=t',onTranscribe:()=>new Response(JSON.stringify({text:'خانه'}),{status:200})});
    globalThis.WebSocket=undefined;
    // Inject a tiny ambient hum (0.005): |128+1-128|/128 = 0.0078 -> mix 164 ones out of 256 -> rms = sqrt(0.64)/128 = 0.00625;
    // 100 ones out of 256 -> rms = sqrt(100/256)/128 = 0.00488 (< VAD_FLOOR 0.006, > 0.006*0.72 = 0.00432).
    let mode='hum';
    globalThis.AudioContext=class{
      constructor(){this.state='running';}
      createMediaStreamSource(){return {connect(){},disconnect(){}};}
      createAnalyser(){return {fftSize:256,getByteTimeDomainData(a){
        a.fill(128);
        if(mode==='speech')a.fill(180);
        else if(mode==='hum')for(let i=0;i<100;i++)a[i]=129;
      }};}
      async close(){}
    };
    globalThis.window.AudioContext=globalThis.AudioContext;
    const rec=createLocalVoiceRecognizer();
    await rec.start();
    // Adapt noiseFloor toward 0.00488
    for(let i=0;i<80;i++)env.tick();
    assert.equal(env.recorders.length,0,'ambient hum below VAD_FLOOR must not start recording');
    const realNow=Date.now;
    let fakeNow=realNow();
    Date.now=()=>fakeNow;
    try{
      mode='speech';env.tick();
      assert.equal(env.recorders.length,1);
      assert.equal(env.recorders[0].state,'recording');
      mode='hum';
      fakeNow+=600;
      env.tick();
      assert.equal(env.recorders[0].state,'inactive','VAD must release at ambient hum instead of hanging 12s');
    }finally{Date.now=realNow;}
    rec.stop();
  }
} finally {
  globalThis.window=origWindow;globalThis.document=origDocument;
  if(origNavigator)Object.defineProperty(globalThis,'navigator',origNavigator);
  globalThis.AudioContext=origAudioCtx;globalThis.MediaRecorder=origMediaRec;globalThis.WebSocket=origWS;globalThis.fetch=origFetch;
}
console.log('local Whisper only publishes complete segments; no browser-vendor interim STT: OK');
