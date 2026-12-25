/* Persistent public animation cache: actual bundled map, real Chromium IndexedDB. */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {resolve,extname,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const source=await readFile('assets/js/aop-workout.js','utf8');
const actualHash=createHash('sha256').update(await readFile('assets/data/workout-lottie.js')).digest('hex').slice(0,16);
assert.ok(source.includes(`const LOTTIE_DATA_VERSION = '${actualHash}'`),'animation map changed: bump LOTTIE_DATA_VERSION to its SHA256 prefix');
let puppeteer;
try{puppeteer=(await import('puppeteer')).default;}catch{try{puppeteer=createRequire('/tmp/package.json')('puppeteer');}catch{console.log('SKIP animation cache browser: puppeteer unavailable; content-version check passed');process.exit(0);}}
const root=resolve('.'),mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.woff2':'font/woff2','.png':'image/png','.webp':'image/webp'};
let mapRequests=0;
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://example.test');
  if(url.pathname.endsWith('/workout-lottie.js'))mapRequests++;
  const path=resolve(root,'.'+decodeURIComponent(url.pathname));
  if(!path.startsWith(root+sep)){res.writeHead(403).end();return;}
  const body=await readFile(path);
  res.writeHead(200,{'Content-Type':mime[extname(path)]||'application/octet-stream','Cache-Control':'no-store'}).end(body);
 }catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
const profile=await mkdtemp(join(tmpdir(),'aop-animation-profile-'));
const launchOptions={headless:'shell',userDataDir:profile,executablePath:process.env.CHROME_PATH,args:['--no-sandbox','--disable-dev-shm-usage']};
try{
 browser=await puppeteer.launch(launchOptions);
 let page;
 async function newPage(){page=await browser.newPage();await page.setCacheEnabled(false);await page.setRequestInterception(true);page.on('request',req=>req.url().includes('/chat/completions')?req.abort():req.continue());}
 await newPage();
 const base=`http://127.0.0.1:${server.address().port}`;
 const instrumented=source.replace('views: { FocusWizard','__cacheTest: {ensureLottie, lottieCache}, views: { FocusWizard');
 assert.notEqual(instrumented,source);
 async function mount(){
  await page.goto(base+'/index.html?skip-entry=1',{waitUntil:'networkidle0'});
  await page.waitForFunction(()=>window.React&&window.ReactDOM);
  await page.addScriptTag({content:instrumented});
 }
 await mount();
 const first=await page.evaluate(async()=>{
  const map=await AopWorkout.__cacheTest.ensureLottie();
  if(!map)throw Error('map load failed');
  if(!await AopWorkout.__cacheTest.lottieCache('write',map))throw Error('IndexedDB commit failed');
  return {count:Object.keys(map).length,sample:JSON.stringify(map[Object.keys(map)[0]])};
 });
 assert(first.count>0);assert.equal(mapRequests,1);
 // Reload destroys window globals; disabling HTTP cache forces proof of IndexedDB reuse.
 await mount();
 assert.equal(await page.evaluate(()=>!!window.AopWorkoutLottie),false);
 const second=await page.evaluate(async()=>{
  const map=await AopWorkout.__cacheTest.ensureLottie();
  return {count:Object.keys(map).length,sample:JSON.stringify(map[Object.keys(map)[0]])};
 });
 assert.deepEqual(second,first);assert.equal(mapRequests,1,'second document must not request the animation map');
 // Close the browser process and reopen exactly the same profile.
 await browser.close();browser=await puppeteer.launch(launchOptions);await newPage();await mount();
 assert.equal(await page.evaluate(async()=>Object.keys(await AopWorkout.__cacheTest.ensureLottie()).length),first.count);
 assert.equal(mapRequests,1,'restarting Chrome with the same profile must not download the map again');
 await page.evaluate(()=>new Promise((resolve,reject)=>{
  const name='aop.animations.v1:'+new URL('./assets/data/workout-lottie.js',document.baseURI).pathname;
  const r=indexedDB.open(name,1);r.onerror=()=>reject(r.error);r.onsuccess=()=>{
   const db=r.result,tx=db.transaction('chunks','readwrite');
   tx.objectStore('chunks').put({version:'obsolete',data:{stale:true}},'map');
   tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>reject(tx.error);
  };
 }));
 await mount();
 await page.evaluate(async()=>{const map=await AopWorkout.__cacheTest.ensureLottie();if(map.stale)throw Error('stale version used');await AopWorkout.__cacheTest.lottieCache('write',map);});
 assert.equal(mapRequests,2,'content-version mismatch must request a fresh map');
 await mount();
 await page.evaluate(()=>Object.defineProperty(window,'indexedDB',{configurable:true,get(){throw new DOMException('Denied','SecurityError');}}));
 assert.equal(await page.evaluate(async()=>Object.keys(await AopWorkout.__cacheTest.ensureLottie()).length),first.count);
 assert.equal(mapRequests,3,'blocked storage must preserve network playback fallback');
 console.log('PASS actual animation map: first download 1; reload and Chrome restart with HTTP cache disabled +0; map data identical; obsolete version +1; denied IndexedDB falls back successfully');
}finally{await browser?.close();await new Promise(r=>server.close(r));await rm(profile,{recursive:true,force:true});}
