// Interim transcripts only update the status/last-heard line; execution stays on finals.
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const src=await readFile(new URL('../assets/js/voice-control.js',import.meta.url),'utf8');
// pull the preview function + its guard out of the module (no DOM needed)
const a=src.indexOf('function interimPreview(event){');
const b=src.indexOf('function handleResult(event){');
assert.ok(a>0&&b>a,'preview block');
const body=src.slice(a,b);
const ctx={INTERIM_ENABLED:true,INTERIM_MIN_CHARS:2,dictation:null,targetState:null,tutorialStep:'',parseVoiceCommand:p=>/^برو به سلامت$/.test(p)?{type:'route'}:null,
  lastText:{textContent:'—'},setStatus:m=>{ctx.status=m}};
const fn=new Function('ctx',`with(ctx){${body}return interimPreview}`);

const preview=fn(ctx);
const res=(text,final=false)=>[Object.assign([{transcript:text,confidence:.9}],{isFinal:final})];
// partial phrase: shown, command NOT executed
assert.equal(preview({results:res('برو به سلا',false),resultIndex:0}),true);
assert.equal(ctx.lastText.textContent,'برو به سلا');
assert.match(ctx.status,/شنیدم/);
// recognisable partial: says "در حال اجرا" but still no execution
assert.equal(preview({results:res('برو به سلامت',false),resultIndex:0}),true);
assert.match(ctx.status,/در حال اجرا/);
// finals never go through the preview
assert.equal(preview({results:res('برو به سلامت',true),resultIndex:0}),false);
// one-character noise is ignored
assert.equal(preview({results:res('ب',false),resultIndex:0}),false);
console.log('interim preview: OK');
