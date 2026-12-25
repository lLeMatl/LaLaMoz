import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../aop-entry.html',import.meta.url),'utf8');
const snippet=source.slice(source.indexOf('let onboardingVideo = null;'),source.indexOf('enterHooks.done ='));
function fixture(mode='pending'){
 let now=0,id=0,redirects=0;const timers=new Map(),handlers={};
 const video={paused:true,ended:false,readyState:0,addEventListener:(n,f)=>{handlers[n]=f;},play:()=>mode==='reject'?Promise.reject(Error('blocked')):new Promise(()=>{})};
 const retry={hidden:true},status={textContent:''};
 const context={window:{matchMedia:()=>({matches:true})},sessionStorage:{setItem(){}},APP_URL:'./index.html',location:{replace(){redirects++;}},scr:()=>({classList:{add(){}}}),$:(q)=>q==='#doneVideo'?video:q==='#doneVideoRetry'?retry:status,
 setTimeout:(fn,ms)=>{timers.set(++id,{at:now+ms,fn});return id;},clearTimeout:i=>timers.delete(i)};
 vm.createContext(context);vm.runInContext(snippet+';startOnboardingVideo();',context);
 return {video,handlers,get redirects(){return redirects;},tick(ms){const end=now+ms;while(true){const entry=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!entry)break;timers.delete(entry[0]);now=entry[1].at;entry[1].fn();}now=end;}};
}
test('no manual skip; stalled startup automatically enters at five seconds',()=>{
 assert.ok(!source.includes('id="doneVideoSkip"'));
 const f=fixture();f.tick(4999);assert.equal(f.redirects,0);f.tick(1);assert.equal(f.redirects,1);
});
test('autoplay rejection cannot trap registration completion',async()=>{
 const f=fixture('reject');await Promise.resolve();f.tick(5000);assert.equal(f.redirects,1);
});
test('successful playback is not skipped by startup watchdog; end enters once',()=>{
 const f=fixture();f.video.paused=false;f.video.readyState=3;f.handlers.playing();f.tick(5000);assert.equal(f.redirects,0);f.handlers.ended();f.tick(0);assert.equal(f.redirects,1);f.handlers.ended();f.tick(0);assert.equal(f.redirects,1);
});
test('playback error after start recovers after five seconds',()=>{
 const f=fixture();f.handlers.playing();f.handlers.error();f.tick(4999);assert.equal(f.redirects,0);f.tick(1);assert.equal(f.redirects,1);
});
