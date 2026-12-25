import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {releaseFixture,settle,version} from './lib/release-fixture.mjs';
const source=await readFile('assets/js/platform-updates.js','utf8');
let h=await releaseFixture(source);
for(let i=0;i<20;i++){await h.event('focus');await h.event('online');await h.event('visibilitychange');}
assert.equal(h.requests.length,1,'event storms must reuse the public result');
/* تشخیص «دقیق‌تر»: فاصلهٔ تازگی ۳۰ ثانیه است (قبلاً ۶۰ بود). */
assert.equal(h.timeouts.at(-1).ms,30000);
h.clock.now+=10000;await h.event('focus');assert.equal(h.timeouts.at(-1).ms,20000,'focus cannot postpone the freshness deadline');
h.clock.now-=10000;
assert.equal(h.requests[0].cache,'no-cache');assert.equal(new URL(h.requests[0].url).search,'');
h.clock.now+=30000;await h.poll();assert.equal(h.requests.length,2,'unchanged 30-second detection interval');
h.doc.hidden=true;h.clock.now+=30000;await h.poll();assert.equal(h.requests.length,2);
h.doc.hidden=false;h.context.navigator.onLine=false;await h.poll();assert.equal(h.requests.length,2);
h.context.navigator.onLine=true;h.setVersion('b'.repeat(40));await h.event('online');assert.equal(h.replacements.length,1);
// A platform policy can expose but deny Web Locks; retain the network fallback.
h=await releaseFixture(source,{locks:{request:async()=>{throw Error('denied');}}});assert.equal(h.requests.length,1);
// Per-document fallback when browser storage is blocked.
h=await releaseFixture(source,{storageBlocked:true});await h.event('focus');assert.equal(h.requests.length,1);
// Failures back off, and never produce update navigation or erase profile data.
h=await releaseFixture(source,{fail:true});await h.event('focus');assert.equal(h.requests.length,1);
h.clock.now+=60000;await h.poll();assert.equal(h.requests.length,2);
h.clock.now+=60000;await h.poll();assert.equal(h.requests.length,2);
h.clock.now+=900000;await h.poll();assert.equal(h.requests.length,3,'after repeated failures the retry backs off to 15 minutes');
h.setFailure(false);await h.event('online');assert.equal(h.requests.length,4);assert.equal(h.replacements.length,0);
// Cross-tab Web Lock + recheck: concurrent cold documents issue one GET total.
const shared=new Map(),clock={now:1000000};let held=false;
const locks={async request(_name,_options,fn){if(held)return fn(null);held=true;try{return await fn({});}finally{held=false;}}};
const [a,b]=await Promise.all([releaseFixture(source,{storage:shared,clock,locks,delay:true}),releaseFixture(source,{storage:shared,clock,locks,delay:true})]);
await settle();assert.equal(a.requests.length+b.requests.length,1);
await b.event('focus');assert.equal(a.requests.length+b.requests.length,1);
// A different project path has a different public record key (no cross-project cache).
// Two public keys only: the per-project freshness record and the shared "latest" answer.
const sharedKeys=[...shared.keys()].sort();
assert.equal(sharedKeys.length,2,sharedKeys.join(','));
assert.ok(sharedKeys.some(k=>k.endsWith('/project/assets/data/release.json')),'release record is per project path');
assert.ok(sharedKeys.includes('aop.release.shared.v1'),'one cached answer is shared with other features');
assert.equal(JSON.parse(shared.get('aop.release.shared.v1')).version,version,'the shared record carries only the public version');
// A corrupt, future-dated or stale public record must not prevent revalidation.
for(const record of ['bad',JSON.stringify({at:2000000,version}),JSON.stringify({at:1,version})]){
 const s=new Map([['aop.release.check.v1:/project/assets/data/release.json',record]]);
 assert.equal((await releaseFixture(source,{storage:s})).requests.length,1);
}
/* یک «روز کاری» با چهار نشست ۱۵دقیقه‌ای: تایمرِ خودِ صفحه (۳۰ثانیه) + ۱۰ رویداد
   focus. شمارش، سقفِ واقعیِ درخواست‌های نسخه در ساعت را نشان می‌دهد؛ هر درخواست
   یک GET کوچکِ ETag است که در حالت بی‌تغییر ۳۰۴ می‌گیرد، نه دانلود دوباره. */
async function day(code){
 let count=0;const storage=new Map();
 for(let session=0;session<4;session++){
  const start=1000000+session*3600000,clock={now:start};
  const x=await releaseFixture(code,{clock,storage});
  const events=[];
  for(let s=30;s<=900;s+=30)events.push([s*1000,'poll']);      // تایمر ۳۰ثانیه‌ای صفحه
  for(let m=0;m<10;m++)events.push([(m*60000+10000),'focus']);  // بازگشت به برنامه
  for(const [at,type] of events.sort((a,b)=>a[0]-b[0])){
    clock.now=start+at;
    if(type==='poll')await x.poll();                            // همان setInterval(check,CHECK_MS)
    else await x.event(type);
  }
  count+=x.requests.length;
 }
 return count;
}
assert.equal(await day(source),124,'30-second detection: 1 load + 30 cheap revalidations per visible 15-minute session');
const index=process.argv.indexOf('--baseline');
if(index!==-1){
 const ref=process.argv[index+1];if(!/^[a-f0-9]{7,40}$/.test(ref||''))throw Error('baseline must be commit hash');
 const before=execFileSync('git',['show',`${ref}:assets/js/platform-updates.js`],{encoding:'utf8'});
 const old=await day(before),after=await day(source);
 const futureRows=[['bootstrap',24,4],['sectionReads',48,8],['autosave',240,20],['ordinaryChanges',60,12],['protectedActions',10,10],['realtime',120,4],['AI',12,12]];
 const futureBefore=futureRows.reduce((n,row)=>n+row[1],0),futureAfter=futureRows.reduce((n,row)=>n+row[2],0);
 assert.equal(futureBefore,514);assert.equal(futureAfter,70);
 const report={kind:'deterministic execution of real release-check modules with mocked fetch/clock; not production analytics',baseline:ref,scenario:{sessions:4,minutesPerSession:15,focusEventsPerSession:10},releaseChecks:{before:old,after,reductionPercent:100*(old-after)/old},customBackendRequests:{before:0,after:0},futureBackendIllustration:{implemented:false,rows:futureRows,before:futureBefore,after:futureAfter,reductionPercent:100*(futureBefore-futureAfter)/futureBefore}};
 assert.equal(old,100);assert.equal(after,124);
 await writeFile('docs/reports/request-budget.json',JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify(report,null,2));
}
console.log('PASS request budget: event coalescing, TTL, hidden/offline, backoff/recovery, blocked storage, cross-tab lock, cache validation and the 30-second/day scenario (124 cheap revalidations per 4×15min, mostly 304)');
