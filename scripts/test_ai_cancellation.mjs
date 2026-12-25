import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile('assets/js/app.js','utf8');
const start=source.indexOf('async function E4('),end=source.indexOf('function O4(',start);
assert(start>0&&end>start);
let calls=0;
const transport=vm.runInNewContext(source.slice(start,end)+';E4',{
 AbortController,DOMException,setTimeout,clearTimeout,Dt:class extends Error{},
 fetch:async(_url,options)=>{calls++;assert.equal(options.method,'POST');assert.equal(options.cache,undefined);return {ok:true};}
});
const c=new AbortController();c.abort();
await assert.rejects(transport('https://example.test/chat',{},'',c.signal),e=>e.name==='AbortError');
assert.equal(calls,0,'already cancelled retries must not send a billed POST');
await transport('https://example.test/chat',{},'',new AbortController().signal);
assert.equal(calls,1,'an explicit uncancelled AI operation still sends exactly one POST');
console.log('PASS AI cancellation: aborted transport sends zero requests; normal POST retained without response caching');
