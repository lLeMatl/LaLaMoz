/* Keeps the two layouts that shipped broken (PR #57's subject) from silently
   regressing again: the mission filter rows must size themselves and the
   daily check-in cards must be single column on phones, two columns from 480px.
   Resolves the real cascade (media queries + specificity + source order). */
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const FILES=['app.css','responsive-ux.css'].map(f=>new URL(`../assets/css/${f}`,import.meta.url));
const sheets=await Promise.all(FILES.map(f=>readFile(f,'utf8')));

function blocks(css){
  css=css.replace(/\/\*[\s\S]*?\*\//g,'');
  const out=[]; let i=0,order=0,media=null,buf='';
  while(i<css.length){
    const ch=css[i];
    if(ch==='{'){
      const head=buf.trim(); buf='';
      if(/^@(media|supports|container|layer)/.test(head)){media=head;i++;continue;}
      let j=i+1,d=1;
      while(j<css.length&&d){if(css[j]==='{')d++;else if(css[j]==='}')d--;j++;}
      out.push({media:media||'',sel:head,body:css.slice(i+1,j-1),order:order++});
      i=j;continue;
    }
    if(ch==='}'){media=null;buf='';i++;continue;}
    buf+=ch;i++;
  }
  return out;
}
const mqOk=(mq,w)=>{
  for(const m of mq.matchAll(/\((?:([a-z-]+):\s*)?([^)]+)\)/g)){
    const key=m[1]||'',val=m[2].trim();
    if(key==='max-width'&&w>parseInt(val))return false;
    if(key==='min-width'&&w<parseInt(val))return false;
  }
  return true;
};
const spec=sel=>{
  const s=sel.replace(/:where\([^)]*\)/g,'');
  return (s.match(/#[\w-]+/g)||[]).length*100
       + (s.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g)||[]).length*10
       + (s.match(/(^|[\s>+~])[a-zA-Z][\w-]*/g)||[]).length;
};
function winner(selector,w,prop){
  let best=null;
  sheets.forEach((css,fi)=>{
    for(const r of blocks(css)){
      if(!mqOk(r.media,w))continue;
      for(const part of r.sel.split(',').map(x=>x.trim())){
        if(part!==selector)continue;
        const m=r.body.match(new RegExp('(?:^|;)\\s*'+prop+'\\s*:\\s*([^;}]+)'));
        if(!m)continue;
        const cand={val:m[1].trim(),sp:spec(part),ord:r.order+(fi?1e6:0)};
        if(!best||cand.sp>best.sp||(cand.sp===best.sp&&cand.ord>best.ord))best=cand;
      }
    }
  });
  return best&&best.val;
}

const STATUS='#root section.aop-quest-filters .aop-filter-row.status';
const DIFF='#root section.aop-quest-filters .aop-filter-row.diff';
const CHECKIN='#root .aop-checkin-grid';

for(const w of [320,360,390,414,480,640,768,1280]){
  assert.match(winner(STATUS,w,'grid-template-columns')||'',/auto-fit/,
    `status row falls back to a fixed column count at ${w}px`);
  assert.match(winner(DIFF,w,'grid-template-columns')||'',/auto-fit/,
    `difficulty row falls back to a fixed column count at ${w}px`);
}
for(const w of [320,360,390,414]) assert.match(winner(CHECKIN,w,'grid-template-columns')||'',/minmax\(0,\s*1fr\)/,
  `check-in cards must be one column on a ${w}px phone`);
for(const w of [480,640,768,1280]) assert.match(winner(CHECKIN,w,'grid-template-columns')||'',/repeat\(2/,
  `check-in cards must be two columns from 480px (broken at ${w})`);

// the chip must be allowed to wrap instead of ellipsising Persian labels
assert.match(sheets[0],/\.aop-chip\{[^}]*white-space:normal/,'filter chips must wrap, not ellipsis');
console.log('layout cascade (filters + check-in): OK');
