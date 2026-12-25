import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {createRequire} from 'node:module';
let puppeteer;
try{puppeteer=(await import('puppeteer')).default;}catch{try{puppeteer=createRequire('/tmp/package.json')('puppeteer');}catch{console.log('SKIP navigation tiles: puppeteer unavailable');process.exit(0);}}
const before=process.argv.includes('--capture-before'),root=resolve('.');
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.png':'image/png','.webp':'image/webp','.json':'application/json'};
const server=createServer(async(req,res)=>{try{const u=new URL(req.url,'http://example.test'),path=resolve(root,'.'+decodeURIComponent(u.pathname));if(!path.startsWith(root+sep)){res.writeHead(403).end();return;}const body=await readFile(path);res.writeHead(200,{'Content-Type':mime[extname(path)]||'application/octet-stream'}).end(body);}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
try{
 browser=await puppeteer.launch({headless:'shell',executablePath:process.env.CHROME_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
 const page=await browser.newPage();
 await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
 await page.evaluateOnNewDocument(()=>{localStorage.setItem('aop.site-tour.v1','seen');localStorage.setItem('aop.state.v1',JSON.stringify({v:1,profile:{name:'آزمایش'},settings:{onboarded:true,modules:{}},economy:{xp:0,coins:0,renown:0},inventory:[],achievements:[],quests:[],health:{}}));});
 await page.goto(`http://127.0.0.1:${server.address().port}/index.html?skip-entry=1`,{waitUntil:'networkidle0'});
 await page.waitForSelector('.aop-menu-trigger');
 for(let i=0;i<4;i++)await page.evaluate(()=>{const b=[...document.querySelectorAll('button')].find(b=>['ادامه بدون تمام‌صفحه','بعداً','فعلاً'].some(s=>b.textContent.includes(s))&&b.getClientRects().length);b?.click();});
 const measurements=[];
 await mkdir('.tmp-shots/navigation',{recursive:true});
 for(const width of [320,390,1280]){
  await page.setViewport({width,height:width===1280?800:844});
  await page.$eval('.aop-menu-trigger',el=>el.click());
  await page.waitForSelector('.aop-menu-grid');
  const geometry=await page.evaluate(()=>{
   const grid=document.querySelector('.aop-menu-grid'),panel=document.querySelector('.aop-menu-panel'),body=document.querySelector('.aop-menu-body');
   return {width:innerWidth,columns:getComputedStyle(grid).gridTemplateColumns.split(' ').length,panelWidth:panel.getBoundingClientRect().width,overflow:document.documentElement.scrollWidth>innerWidth,bodyScrollable:body.scrollHeight>body.clientHeight,
    cards:[...grid.querySelectorAll('.aop-menu-item')].map(el=>{const r=el.getBoundingClientRect(),b=el.querySelector('b');return {name:b?.textContent,width:r.width,height:r.height,icon:!!el.querySelector('svg'),labelClipped:b.scrollWidth>b.clientWidth, current:el.getAttribute('aria-current')};})};
  });
  measurements.push(geometry);
  if(!before){assert.equal(geometry.columns,2);assert.equal(geometry.overflow,false);assert.equal(geometry.cards.length,10);assert.equal(geometry.cards.filter(c=>c.current==='page').length,1);for(const c of geometry.cards){assert(c.icon);assert(c.width>=100&&c.height>=100);assert(Math.abs(c.width-c.height)<2);assert(!c.labelClipped,`${width}: clipped ${c.name}`);}}
  await page.screenshot({path:`.tmp-shots/navigation/${before?'before':'after'}-${width}.png`});
  if(!before){
   await page.focus('.aop-menu-item');await page.keyboard.press('ArrowDown');
   assert.equal(await page.evaluate(()=>[...document.querySelectorAll('.aop-menu-item')].indexOf(document.activeElement)),2);
   await page.keyboard.press('ArrowLeft');assert.equal(await page.evaluate(()=>[...document.querySelectorAll('.aop-menu-item')].indexOf(document.activeElement)),3);
   await page.keyboard.press('Home');assert.equal(await page.evaluate(()=>[...document.querySelectorAll('.aop-menu-item')].indexOf(document.activeElement)),0);
   await page.keyboard.press('End');
   assert.equal(await page.evaluate(()=>[...document.querySelectorAll('.aop-menu-item')].indexOf(document.activeElement)),9);
   await page.waitForFunction(()=>{const a=document.activeElement.getBoundingClientRect(),b=document.querySelector('.aop-menu-body').getBoundingClientRect();return a.bottom<=b.bottom+2&&a.top>=b.top-2;},{timeout:3000});
  }
  await page.keyboard.press('Escape');await page.waitForSelector('.aop-menu-grid',{hidden:true});
 }
 if(!before){
  for(const [name,route] of [['ورزش با وزن بدن','workout'],['جعبهٔ جادویی','magicbox'],['تنظیمات','settings']]){
   await page.$eval('.aop-menu-trigger',el=>el.click());await page.waitForSelector('.aop-menu-grid');
   await page.evaluate(name=>[...document.querySelectorAll('.aop-menu-item')].find(el=>el.querySelector('b')?.textContent===name).click(),name);
   await page.waitForFunction(route=>location.hash.includes(route),{},route);assert.equal(await page.$('.aop-menu-grid'),null);
  }
 }
 await writeFile(`.tmp-shots/navigation/${before?'before':'after'}-measurements.json`,JSON.stringify(measurements,null,2));
 console.log(`${before?'BEFORE':'PASS'} navigation tiles: `+JSON.stringify(measurements.map(g=>({width:g.width,columns:g.columns,count:g.cards.length,card:g.cards[0]&&[g.cards[0].width,g.cards[0].height]}))));
}finally{await browser?.close();await new Promise(r=>server.close(r));}
