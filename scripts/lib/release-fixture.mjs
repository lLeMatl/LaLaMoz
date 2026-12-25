/* Deterministic lifecycle fixture. No real network, credentials or application data. */
import vm from 'node:vm';
export const version='a'.repeat(40);
export async function settle(){for(let i=0;i<5;i++)await new Promise(r=>setImmediate(r));}
export async function releaseFixture(source,{storage=new Map(),clock={now:1000000},locks,fail=false,storageBlocked=false,delay=false}={}){
 const events={},intervals=[],requests=[],replacements=[],timeouts=[];
 let responseVersion=version,failures=fail;
 const doc={baseURI:'https://example.test/project/index.html',hidden:false,activeElement:null,
  querySelector:s=>s.includes('aop-release')?{content:version}:null,querySelectorAll:()=>[],
  createElement:()=>({setAttribute(){},remove(){}}),body:{append(){}},addEventListener:(n,f)=>events[n]=f};
 const win={AOPControlState:{},addEventListener:(n,f)=>events[n]=f};
 const context={document:doc,window:win,navigator:{onLine:true,locks},URL,Set,Array,AbortController,
  Date:class extends Date {static now(){return clock.now;}},
  location:{href:doc.baseURI,replace:url=>replacements.push(url)},
  sessionStorage:{getItem:()=>null,setItem(){}},
  localStorage:{getItem:k=>{if(storageBlocked)throw Error('blocked');return storage.get(k)||null;},setItem:(k,v)=>{if(storageBlocked)throw Error('blocked');storage.set(k,v);}},
  setTimeout:(f,ms)=>{timeouts.push({f,ms});return timeouts.length;},clearTimeout(){},setInterval:(f,ms)=>{intervals.push({f,ms});},
  fetch:async(url,options)=>{requests.push({url,cache:options.cache});if(delay)await settle();if(failures)throw Error('offline');return {ok:true,json:async()=>({version:responseVersion})};}};
 vm.runInNewContext(source,context);await settle();
 return {clock,events,intervals,requests,replacements,timeouts,doc,storage,context,setVersion:v=>{responseVersion=v;},setFailure:v=>{failures=v;},async event(n,arg){events[n]?.(arg);await settle();},async poll(ms=30000){const list=intervals.filter(x=>x.ms===ms);if(!list.length)throw Error('no '+ms+'ms interval');list.forEach(x=>x.f());await settle();}};
}
