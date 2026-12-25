import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
class Input {
  constructor(type='text'){this.type=type;this.isConnected=true;this.disabled=false;this.readOnly=false;this.autocomplete='';this.name='';this.id='';this.maxLength=-1;this.selectionStart=0;this.selectionEnd=0;this._value='';this.events=[]}
  get value(){return this._value} set value(v){this._value=v}
  closest(){return null} getClientRects(){return [1]} getAttribute(){return ''}
  dispatchEvent(e){this.events.push(e.type)} setSelectionRange(a,b){this.selectionStart=a;this.selectionEnd=b}
}
class Textarea extends Input {}
globalThis.HTMLInputElement=Input;globalThis.HTMLTextAreaElement=Textarea;globalThis.getComputedStyle=()=>({visibility:'visible',display:'block'});
const source=await readFile(new URL('../assets/js/voice-dictation.js',import.meta.url),'utf8');
const {canDictate,insertDictation}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const text=new Input();assert(canDictate(text));assert(insertDictation(text,'سیب').ok);assert.equal(text.value,'سیب');assert(insertDictation(text,'و موز').ok);assert.equal(text.value,'سیب و موز');assert.deepEqual(text.events,['input','input']);
text.maxLength=text.value.length;assert.equal(insertDictation(text,'اضافی').reason,'limit');
const n=new Input('number');assert(insertDictation(n,'۷۵').ok);assert.equal(n.value,'75');assert.equal(insertDictation(n,'هفتاد').reason,'number');assert.equal(n.value,'75');
const password=new Input('password');assert.equal(canDictate(password),false);const secret=new Input();secret.name='api-key';assert.equal(canDictate(secret),false);text.disabled=true;assert.equal(canDictate(text),false);
const control=await readFile(new URL('../assets/js/voice-control.js',import.meta.url),'utf8');
const begin=control.slice(control.indexOf('function beginDictation'),control.indexOf("window.addEventListener('aop:dictation-toggle'"));
assert.ok(begin.length>0,'beginDictation پیدا نشد');
assert.ok(!/if\(!active\)\{feedback\('ابتدا فرمان صوتی/.test(begin),
  'دکمهٔ دیکته نباید در حالت خاموش فقط میکروفون را روشن کند (کلیک دوم لازم می‌شد)');
assert.ok(begin.indexOf('dictation={el,scope}')<begin.indexOf("new CustomEvent('aop:voice-open',{detail:{forDictation:true}})"),
  'دیکته باید پیش از روشن‌کردن میکروفون مسلح شود تا گفتارِ این فاصله فرمان سایت نشود');
assert.ok(control.includes("if(forDictation)closeVoicePanel()"),
  'فعال‌سازی دیکته باید مودال کنترل باقیمانده را ببندد تا فوکوس ورودی حفظ شود');
assert.ok(!control.includes("$('.vc-toast-close').focus"),
  'پاسخ غیرمودال نباید هنگام دیکته فوکوس کادر ورودی را بگیرد');
assert.ok(begin.includes('endDictation(')&&/manualMode\?/.test(begin),
  'اگر میکروفون/تشخیص گفتار در دسترس نبود، دیکته باید با پیام روشن تمام شود');
console.log('voice dictation insertion, numbers, sensitive fields, and single-tap start: OK');
