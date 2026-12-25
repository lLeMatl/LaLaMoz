// Renders the real AopBlocks through React with a stand-in `xe` to prove the new hook
// (AopKatexLive) does not break hooks order and still emits the plain-text fallback.
const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
let React,SR;
try {
  React=require('/tmp/rt/node_modules/react');
  SR=require('/tmp/rt/node_modules/react-dom/server');
} catch (e) {
  console.log('markdown render: SKIPPED (react not installed in /tmp/rt)');
  process.exit(0);
}
const src=fs.readFileSync(require('path').join(__dirname,'..','assets/js/app.js'),'utf8');
const s=src.indexOf('var AopKatexLoading=false;');
const e=src.indexOf('var AopKatexReRenders');
const kStart=src.indexOf('/* KaTeX is ~270 KB');
const inlineStart=src.indexOf('function AopInline(');
const blocksStart=src.indexOf('function AopBlocks(');
// take from KaTeX comment through the end of AopBlocks (find its closing by brace balance)
function blockEnd(t,i){let d=0;for(;i<t.length;i++){if(t[i]==='{')d++;else if(t[i]==='}'){d--;if(!d)return i+1}}return -1}
const blocksEnd=blockEnd(src,blocksStart);
const code=src.slice(kStart,blocksEnd);
const ctx={xe:React,window:{addEventListener(){},dispatchEvent(){},katex:null},document:{createElement:()=>({}),head:{appendChild(){}}},
  console,Set,Event:function(){},AopH:React.createElement};
vm.runInNewContext(code+'\n;globalThis.__md={AopBlocks,AopInline,AopKatex};',ctx);
const {AopBlocks}=ctx.__md;
const md="### عنوان\n\nمتن **تاکید** با `code` و فرمول $x^2$ داخل جمله.\n\n- آیتم یک\n- آیتم دو\n\n```js\nconst a=1;\n```\n";
const html=SR.renderToString(React.createElement(()=>AopBlocks(md,false,'x')));
assert.ok(html.includes('عنوان'),'heading lost');
assert.ok(html.includes('x^2'),'formula fallback lost');
assert.ok(html.includes('آیتم یک'),'list lost');
assert.ok(html.includes('const a=1;'),'code block lost');
console.log('markdown render with KaTeX hook: OK');assert.ok(html.length>200,'reply body rendered empty');console.log('AopBlocks renders with hook:', html.length,'chars | formula fallback kept:', html.includes('$x^2$')||html.includes('x^2'));
// inline path too
const ih=SR.renderToString(React.createElement(()=>{const n=ctx.__md.AopInline('سلام $a+b$ و **بولد**',false);return React.createElement('div',null,n)}));
assert.ok(ih.includes('a+b'),'inline formula lost');
assert.ok(ih.includes('بولد'),'inline bold lost');
console.log('AopInline:', ih.length,'chars');
