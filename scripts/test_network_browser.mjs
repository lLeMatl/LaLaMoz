/* Real browser: lazy map request count and response delay; never call paid APIs. */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {extname,resolve,sep} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
let puppeteer;
try{puppeteer=(await import('puppeteer')).default;}catch{try{puppeteer=createRequire('/tmp/package.json')('puppeteer');}catch{console.log('SKIP network browser: puppeteer unavailable');process.exit(0);}}
const root=resolve('.'),mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.json':'application/json','.webp':'image/webp','.png':'image/png'};
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://example.test');
  /* The animation map is now an index + shards: answer both from a tiny fixture. */
  if(url.pathname==='/assets/data/workout-lottie/index.js'){await new Promise(r=>setTimeout(r,150));res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'no-cache'}).end('window.AopWorkoutLottieIndex=[[0,0]];');return;}
  if(/\/assets\/data\/workout-lottie\/shard-\d+\.js$/.test(url.pathname)){await new Promise(r=>setTimeout(r,150));res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'no-cache'}).end('window.AopWorkoutLottieShard={0:{v:"5.5.7",fr:24,ip:0,op:1,w:1,h:1,layers:[]}};');return;}
  const path=resolve(root,'.'+decodeURIComponent(url.pathname));
  if(!path.startsWith(root+sep)){res.writeHead(403).end();return;}
  const data=await readFile(path);res.writeHead(200,{'Content-Type':mime[extname(path)]||'application/octet-stream','Cache-Control':'no-cache'});res.end(data);
 }catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
 browser=await puppeteer.launch({headless:'shell',executablePath:process.env.CHROME_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
 const base=`http://127.0.0.1:${server.address().port}`;
 const now=await readFile('assets/js/aop-workout.js','utf8');
 const refIndex=process.argv.indexOf('--baseline');
 const cases=[['after',now]];
 if(refIndex!==-1){const ref=process.argv[refIndex+1];assert.match(ref,/^[a-f0-9]{7,40}$/);cases.unshift(['before',execFileSync('git',['show',`${ref}:assets/js/aop-workout.js`],{encoding:'utf8'})]);}
 const results={};
 for(const [label,source] of cases){
  const page=await browser.newPage();let maps=0,paid=0;
  // تزریق ابزار تست با addScriptTag است؛ متا-CSP صفحه آن را بلاک می‌کند → فقط برای تست دور زده می‌شود.
  await page.setBypassCSP(true);
  await page.setRequestInterception(true);
  page.on('request',async req=>{
   if(req.url().startsWith('https://trustseal.enamad.ir/')){await req.abort();return;}
   if(req.url().includes('/chat/completions')||req.url().includes('/api/ai/')){paid++;await req.abort();return;}
   if(req.url().includes('/workout-lottie/'))maps++;
   await req.continue();
  });
  await page.goto(base+'/index.html?skip-entry=1',{waitUntil:'networkidle0'});
  await page.waitForFunction(()=>window.React&&window.ReactDOM);
  await page.evaluate(()=>{window.AopWorkoutData={exercises:{},plans:{}};window.AopWorkoutLottie=undefined;});
  const cdp=await page.createCDPSession();
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:400,downloadThroughput:64000,uploadThroughput:32000});
  const instrumented=source.replace('views: { FocusWizard','__networkTest: {useWorkoutData, ensureLottie}, views: { FocusWizard');
  assert.notEqual(instrumented,source);
  await page.addScriptTag({content:instrumented});
  await page.evaluate(()=>{
   const h=document.createElement('div');h.id='network-fixture';document.body.append(h);
   function Probe(){const {data}=AopWorkout.__networkTest.useWorkoutData();return React.createElement('span',null,data?'ready':'loading');}
   window.__probeRoot=ReactDOM.createRoot(h);__probeRoot.render(React.createElement(Probe));
  });
  await page.waitForFunction(()=>document.querySelector('#network-fixture').textContent==='ready');
  await new Promise(r=>setTimeout(r,1800));
  results[label]={planBrowseMapRequests:maps};
  assert.equal(maps,label==='before'?1:0);
  /* Ten concurrent consumers share one load: index + one shard for the fixture. */
  await page.evaluate(()=>Promise.all(Array.from({length:10},()=>AopWorkout.__networkTest.ensureLottie())));
  assert.equal(maps,2,'ten concurrent animation consumers must share one map load (index + shard)');
  results[label].afterTenAnimationConsumers=maps;assert.equal(paid,0);
  // Offline repeat uses the already loaded in-memory public map without network.
  await cdp.send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await page.evaluate(()=>AopWorkout.__networkTest.ensureLottie());
  assert.equal(maps,2);
  // Local profile unchanged by request coordination and the workout data loader.
  await page.evaluate(()=>localStorage.setItem('network-profile-sentinel',JSON.stringify({name:'محلی',phone:'09123456789'})));
  for(const [w,h] of [[390,844],[1280,800]]){
   await page.setViewport({width:w,height:h});
   await mkdir('.tmp-shots/network',{recursive:true});
   await page.screenshot({path:`.tmp-shots/network/${label}-${w}.png`});
  }
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('network-profile-sentinel')).phone),'09123456789');
  await page.close();
 }
 console.log('PASS real-browser request counts (400ms emulated RTT, 64KB/s download, 150ms server delay; small map fixture, not full-file throughput): '+JSON.stringify(results));
}finally{await browser?.close();await new Promise(r=>server.close(r));}
