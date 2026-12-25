import vm from 'node:vm';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=await readFile('assets/js/aop-workout.js','utf8');
const start=source.indexOf('  const EMPTY_DATA ='),end=source.indexOf('  /* -------------------------------------------------------------- store */');
assert(start>0&&end>start);
const scripts=[],window={location:{hash:''},addEventListener(){}};
const context={window,PART_KEYS:[],PART_FA:{},LEVEL_FA:[],faNum:String,console,setTimeout,clearTimeout,
 document:{head:{appendChild:s=>scripts.push(s)},createElement:()=>({})},
 fetch:async()=>{throw Error('no JSON fallback expected for successful script');}};
vm.createContext(context);
const load=vm.runInContext(source.slice(start,end)+';loadWorkoutData',context);
const a=load(),b=load(true),c=load(true);
await new Promise(r=>setImmediate(r));
assert.equal(scripts.length,1,'retry consumers must share the active core load, not issue duplicate scripts');
window.AopWorkoutData={exercises:{},plans:{}};scripts[0].onload();
const results=await Promise.all([a,b,c]);assert(results.every(x=>x.error===false));
assert.equal(scripts.length,1);await load();assert.equal(scripts.length,1,'completed data remains reusable');
console.log('PASS workout requests: in-flight retry deduplication and completed-data reuse');
