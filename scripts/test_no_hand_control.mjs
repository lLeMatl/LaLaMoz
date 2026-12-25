import {readFile, access} from 'node:fs/promises';
import assert from 'node:assert/strict';
const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
for(const path of ['index.html','aop-entry.html','assets/js/app.js','assets/js/fullscreen-gate.js','assets/js/voice-control.js']){
  const text=await read(path);
  for(const pattern of [/aop-hand-control/,/aop:hand-control/,/aop:hand-stop/,/aop:camera-control/,/hand-control\.js/,/hand-control\.css/,/AopHandMenuOpen/])assert(!pattern.test(text),`${path} still references removed hand control`);
}
for(const path of ['assets/js/hand-control.js','assets/js/hand-gesture-engine.js','assets/css/hand-control.css','assets/vendor/mediapipe']){
  let exists=true;try{await access(new URL('../'+path,import.meta.url))}catch(error){if(error.code!=='ENOENT')throw error;exists=false}
  assert(!exists,`${path} should be absent`);
}
console.log('Camera hand control removal: OK');
