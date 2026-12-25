/* The #root boot card is the only thing a user sees before the 571 KB bundle paints.
   It must never trap them: after 10s it offers a reload / re-entry, and the real app
   must still replace it on mount. Uses jsdom only if it happens to be available. */
const fs=require('fs'),assert=require('assert/strict'),path=require('path');
let JSDOM;
try { ({JSDOM}=require('/tmp/jsd/pkg/package/lib/api.js')); }
catch (e) { console.log('boot placeholder: SKIPPED (jsdom not available)'); process.exit(0); }
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const dom=new JSDOM(html,{runScripts:'dangerously',pretendToBeVisual:true,url:'https://example.test/index.html',
  beforeParse(w){
    const st=w.setTimeout;
    w.setTimeout=(fn,ms,...a)=>st(fn,ms>=9000&&ms<=11000?20:ms,...a);
    try{w.localStorage.setItem('aop.state.v1',JSON.stringify({settings:{onboarded:true},profile:{name:'x'}}))}catch(e){}
  }});
const d=dom.window.document;
const boot=d.getElementById('aop-boot');
assert.ok(boot,'boot card missing');
assert.equal(boot.getAttribute('role'),'status');
assert.equal(boot.querySelector('.aop-boot-slow').getAttribute('aria-hidden'),'true','slow copy must stay hidden at first');
// nothing but the tiny gate blocks rendering
// only the fullscreen gate may block: everything else defers, asyncs or is a module
const scripts=[...d.querySelectorAll('head script[src]')];
assert.equal(scripts.length,11,'script count changed: '+scripts.map(s=>s.getAttribute('src')).join(', '));
const blocking=scripts.filter(s=>!s.hasAttribute('defer')&&!s.hasAttribute('async')&&s.type!=='module').map(s=>s.getAttribute('src'));
assert.deepEqual(blocking,['./assets/js/fullscreen-gate.js?v=20'],'unexpected render-blocking script');
for (const s of scripts) {
  if (s.type==='module') continue;
  assert.ok(s.hasAttribute('defer')||s.hasAttribute('async')||s.getAttribute('src').includes('fullscreen-gate'),
    'script must not block rendering: '+s.getAttribute('src'));
}
// the two ~236-270 KB optional libraries must not be static requests anymore
const all=scripts.map(s=>s.getAttribute('src')).join(',');
assert.ok(!all.includes('katex.js'),'katex must load on demand');
assert.ok(!all.includes('lottie.min.js'),'lottie player must load on demand');
// and the scripts that make chat replies usable must be present
for (const id of ['aop-chat-fx','aop-proxy-key-privacy']) assert.ok(d.getElementById(id),id+' missing');
assert.ok(all.includes('aop-chat-tts-patch.js'),'chat TTS patch missing');
setTimeout(()=>{
  assert.ok(boot.classList.contains('is-waiting'),'watchdog did not fire');
  assert.ok(!boot.querySelector('.aop-boot-slow').hasAttribute('aria-hidden'),'slow copy stayed hidden');
  assert.equal(boot.querySelectorAll('a').length,2,'recovery links missing');
  console.log('boot placeholder + 10s fail-open: OK');
},150);
