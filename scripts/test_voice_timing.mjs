import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const text=await readFile(new URL('../assets/js/voice-timing.js',import.meta.url),'utf8');
const {isDuplicateVoiceResult,VOICE_REPEAT_WINDOW_MS,RESTART_DELAY_MS,INTERIM_ENABLED}=await import('data:text/javascript;base64,'+Buffer.from(text).toString('base64'));
assert.equal(VOICE_REPEAT_WINDOW_MS,300);
assert(isDuplicateVoiceResult('خانه','خانه',1299,1000));
assert(!isDuplicateVoiceResult('خانه','خانه',1300,1000));
assert(!isDuplicateVoiceResult('سلامت','خانه',1001,1000));
// restart uses a bounded audio-session release backoff; interim previews only feed the status line
assert.equal(RESTART_DELAY_MS,180);
assert.equal(INTERIM_ENABLED,true);
console.log('voice repeat timing: OK');
