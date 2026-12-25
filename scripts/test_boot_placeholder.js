/* The #root boot card is the only thing a user sees before the 571 KB bundle paints.
   It must never trap them: after 10s it offers a reload / re-entry, and the real app
   must still replace it on mount. Uses jsdom only if it happens to be available. */
const fs=require('fs'),assert=require('assert/strict'),path=require('path');
let JSDOM;
{
  /* Resolve jsdom wherever it is installed (repo, a helper dir, or NODE_PATH).
     When it genuinely cannot be found the test skips instead of failing, since
     installing it is a CI concern and jsdom is not a runtime dependency. */
  const { createRequire } = require('module');
  const bases = [__dirname, path.join(__dirname, '..'), process.env.AOP_JSDOM_DIR || '/tmp/jsd'];
  let lastErr = null;
  for (const base of bases) {
    try {
      ({ JSDOM } = createRequire(path.join(base, 'noop.js'))('jsdom'));
      break;
    } catch (e) { lastErr = e; }
  }
  if (!JSDOM) {
    console.log('boot placeholder: SKIPPED (jsdom not available' + (lastErr ? ': ' + lastErr.code : '') + ')');
    process.exit(0);
  }
}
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
/* Skeleton Loading: the pre-paint shell must be a static stand-in of the whole
   page — header controls and the main cards — hidden from assistive tech, with
   the boot card still inside #root (so a slow bundle keeps its recovery links). */
const skel=d.getElementById('aop-skeleton');
assert.ok(skel,'skeleton shell missing from #root');
assert.equal(skel.getAttribute('aria-hidden'),'true','skeleton geometry must stay out of the a11y tree');
assert.ok(skel.querySelectorAll('.aop-skel-controls .aop-sk').length>=3,'header buttons need skeleton stand-ins');
assert.ok(skel.querySelectorAll('.aop-skel-card').length>=3,'main cards need skeleton stand-ins');
/* The skeleton is aria-hidden, so the live status card must NOT be inside it or
   the wait would never be announced; it still sits inside #root, so the mount
   replaces both. */
assert.ok(!skel.contains(boot),'boot card must stay outside the aria-hidden skeleton');
assert.equal(boot.parentElement, d.getElementById('root'),'boot card must remain a child of #root');
assert.ok(skel.querySelectorAll('.aop-sk').length>=20,'skeleton does not draw enough blocks');
assert.equal(boot.getAttribute('role'),'status');
assert.equal(boot.querySelector('.aop-boot-slow').getAttribute('aria-hidden'),'true','slow copy must stay hidden at first');
// A few tiny, deliberate pre-paint scripts block rendering; the rest defer.
const scripts=[...d.querySelectorAll('head script[src]')];
/* A deliberate change detector: adding a script to the shell must be a conscious
   edit (the count is the list of static shell scripts as of this change). */
assert.equal(scripts.length,40,'script count changed: '+scripts.map(s=>s.getAttribute('src')).join(', '));
const blocking=scripts.filter(s=>!s.hasAttribute('defer')&&!s.hasAttribute('async')&&s.type!=='module').map(s=>s.getAttribute('src'));
/* Three scripts block on purpose: the security guard (before app code), the
   fullscreen gate (before shell startup), and appearance.js (to prevent a theme flash). */
assert.deepEqual(blocking,['./assets/js/security-guard.js?v=3','./assets/js/fullscreen-gate.js?v=26','./assets/js/appearance.js?v=6'],
  'unexpected render-blocking script');
for (const s of scripts) {
  if (s.type==='module') continue;
  assert.ok(s.hasAttribute('defer')||s.hasAttribute('async')||s.getAttribute('src').includes('fullscreen-gate')||s.getAttribute('src').includes('security-guard')||s.getAttribute('src').includes('appearance.js'),
    'script must not block rendering: '+s.getAttribute('src'));
}
// the two ~236-270 KB optional libraries must not be static requests anymore
const all=scripts.map(s=>s.getAttribute('src')).join(',');
assert.ok(!all.includes('katex.js'),'katex must load on demand');
assert.ok(!all.includes('lottie.min.js'),'lottie player must load on demand');
// and the scripts that make chat replies usable must be present
/* proxy-privacy was removed by the "ready for VPS" cleanup (test_qa_fixes item 17). */
for (const id of ['aop-chat-fx']) assert.ok(d.getElementById(id),id+' missing');
assert.ok(all.includes('aop-chat-tts-patch.js'),'chat TTS patch missing');
// The 118 KB highlighter is now injected by chat-copy.js on the first code block.
assert.ok(!all.includes('highlight.js'),'highlight.js must load on demand');
assert.ok(all.includes('aop-idle-warmup.js'),'idle warm-up script missing');
setTimeout(()=>{
  assert.ok(boot.classList.contains('is-waiting'),'watchdog did not fire');
  assert.ok(!boot.querySelector('.aop-boot-slow').hasAttribute('aria-hidden'),'slow copy stayed hidden');
  assert.equal(boot.querySelectorAll('a').length,2,'recovery links missing');
  console.log('boot placeholder + 10s fail-open: OK');
},150);
