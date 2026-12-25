import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const css=await readFile('assets/css/system-shadow.css','utf8');
function luminance(hex){const a=hex.match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return a[0]*.2126+a[1]*.7152+a[2]*.0722;}
function contrast(a,b){const v=[luminance(a),luminance(b)].sort((a,b)=>a-b);return (v[1]+.05)/(v[0]+.05);}
for(const [fg,bg] of [['e6edf7','17384d'],['e6edf7','21475e'],['a8b6ca','121c2b'],['a99be8','121c2b'],['dfc184','302a20'],['e9959e','35202b'],['8ac8ac','121c2b']]){
 assert.ok(css.includes('#'+fg)&&css.includes('#'+bg),'tested colour must exist');assert.ok(contrast(fg,bg)>=4.5,fg+'/'+bg);
}
for(const [fg,bg] of [['63829e','17384d'],['7cc7ee','21475e'],['63829e','0d1522'],['7cc7ee','121c2b']])assert.ok(contrast(fg,bg)>=3,fg+'/'+bg);
for(const file of ['index.html','aop-entry.html'])assert.ok((await readFile(file,'utf8')).includes('./assets/css/system-shadow.css?v=1'));
console.log('PASS System/Shadow palette: defined text pairs >=4.5:1, essential borders/focus >=3:1, shared entry/dashboard theme');
