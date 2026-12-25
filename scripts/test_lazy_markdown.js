/* Guards the on-demand loading of KaTeX and the Lottie player (task: faster startup).
   Nothing here needs a browser: the injectors are plain DOM calls we can observe. */
const fs=require('fs'),vm=require('vm'),assert=require('assert/strict'),path=require('path');
const root=path.join(__dirname,'..');
const app=fs.readFileSync(path.join(root,'assets/js/app.js'),'utf8');
const workout=fs.readFileSync(path.join(root,'assets/js/aop-workout.js'),'utf8');

/* ---- KaTeX: one request, only when a formula is actually rendered ---- */
const start=app.indexOf('var AopKatexLoading=false;');
const end=app.indexOf('function AopKatex(src,display,key){');
assert.ok(start>0&&end>start,'katex injector block not found');
const ctx={
  window:{addEventListener(){},dispatchEvent(){},katex:null},
  document:{createElement:()=>({}),head:{appendChild(el){(ctx.requested=ctx.requested||[]).push(el.src)}}},
  console,Set,Event:function(){},
};
vm.runInNewContext(app.slice(start,end)+';({AopKatexEnsure})',ctx);
assert.equal(ctx.requested,undefined,'katex must not be requested before a formula appears');
ctx.AopKatexEnsure();ctx.AopKatexEnsure();
assert.equal(ctx.requested.length,1,'katex requested more than once');
assert.match(ctx.requested[0],/katex\.js\?v=15$/);
ctx.window.katex={renderToString(){}};ctx.requested.length=0;ctx.AopKatexEnsure();
assert.equal(ctx.requested.length,0,'katex requested although already loaded');

/* Hooks belong to one reply component, never variable-length parsing loops. */
assert.ok(/function AopKatexLive\(\)\{\s*const \[,bump\]=xe\.useState\(0\);/.test(app),'subscription hook missing');
assert.ok(/function AopMarkdownReply\(\{text,live\}\)\{\s*AopKatexLive\(\);/.test(app),'reply subscription boundary missing');
for(const name of ['AopInline','AopBlocks']){
 const begin=app.indexOf('function '+name+'('),end=app.indexOf('function ',begin+10);
 assert.ok(!app.slice(begin,end).includes('AopKatexLive()'),'parser must not call hooks: '+name);
}
assert.ok(!/^import |\brequire\(/m.test(app.slice(start,end)),'injector must not add imports');

/* ---- Lottie: the 236 KB player is never referenced by a <script> tag ---- */
assert.ok(!/src="[^"]*lottie\.min\.js/.test(fs.readFileSync(path.join(root,'index.html'),'utf8')),
  'lottie.min.js must not be a static script tag');
assert.match(workout,/scriptChunk\('\.\/assets\/js\/lottie\.min\.js\?v=16', 'lottie'/);
/* The guide downloads only the shard that holds its own exercise; the "load
   everything" entry point still exists for explicit callers. */
/* The player must wait for this exercise's own shard, and must skip the shards
   entirely when the animation is already embedded in the data file. */
assert.match(workout,/const hasInline = !!\(exercise && exercise\.lottie\)/);
assert.match(workout,/hasInline \? null : ensureAnimations\(\[exercise\?\.id\]\)/);
assert.match(workout,/function ensureAnimations\(ids\)/);
assert.match(workout,/function ensureShard\(n\)/);
assert.match(workout,/window\.AopLottieFailed/,'failed player must be remembered');

console.log('lazy KaTeX/Lottie loading: OK');
