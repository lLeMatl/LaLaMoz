/* Static guard: every AI call that raises a busy/typing state must lower it in a
   `finally`. A rejected request used to leave the chat reply cursor ("در حال اجرای
   ابزارها…") or a disabled submit button on screen forever — the same "waits for an
   operation that already ended" class as the update banner. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../assets/js/app.js',import.meta.url),'utf8');

// Meals card + skills suggestion: busy must be released on the way out.
const meals=src.indexOf('setBusy(true);setError("");setUndo(null);');
assert.ok(meals>0,'سبد وعده پیدا نشد');
assert.ok(src.slice(meals,meals+9000).includes('}finally{setBusy(false)}'),
  'سبد وعده: setBusy(false) باید داخل finally باشد');
assert.equal((src.match(/\}finally\{setBusy\(false\)\}/g)||[]).length>=2,true,
  'هر دو مسیر (وعده و پیشنهاد مهارت) باید busy را در finally آزاد کنند');

// Chat send: the typing cursor (`n(!0)` … `n(!1)`) must pair up.
const chat=src.indexOf('n(!0);l(null);e("");stick.current=!0;');
assert.ok(chat>0,'ارسال پیام چت پیدا نشد');
const chatBody=src.slice(chat,chat+1400);
assert.ok(chatBody.includes('finally{n(!1)}'),'چت: نشانگر «در حال اجرا» باید در finally خاموش شود');
assert.ok(!chatBody.includes('if(n(!1),u.error)'),'الگوی قدیمی (خاموش‌کردن وسط بدنه) نباید برگردد');

// Guard against the old, unsafe shape: busy set, then an await with no try.
assert.doesNotMatch(src,/setBusy\(true\);const o=await Ga/,'فراخوانی AI بدون try/finally نباید اضافه شود');

console.log('PASS — AI busy states (chat cursor, meals submit, skills suggestion) are released in finally, so a failed request cannot leave the UI waiting.');
