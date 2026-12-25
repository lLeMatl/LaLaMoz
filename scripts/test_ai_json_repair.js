// AI reply repair: a chatty model reply cut off mid-string must still yield a plan,
// and raw engine text ("Unterminated string in JSON at position N") never reaches the UI.
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const src=fs.readFileSync(require('node:path').join(__dirname,'..','assets/js/app.js'),'utf8');
const a=src.indexOf('var AopJsonErrFa=');
const b=src.indexOf('function AopSpecialMissions(){');
assert.ok(a>0&&b>a,'helper block missing');
const ctx={};
vm.runInNewContext(src.slice(a,b)+';({AopAiParseJson,AopAiJsonClose,AopAiJsonSlice,AopJsonErrFa})',ctx);
const {AopAiParseJson,AopAiJsonClose,AopJsonErrFa}=ctx;

// 1. the reported case: reply cut mid-string
const cut='{"title":"سفر فیزیک","objective":"طبقه‌ها به ترتیب تمایل چیده شده‌اند و';
assert.throws(()=>JSON.parse(cut));
const r1=AopAiParseJson(cut);
assert.equal(r1.title,'سفر فیزیک');
assert.equal(typeof r1.objective,'string');
assert.ok(r1.objective.startsWith('طبقه‌ها'));

// 2. cut right after a comma / mid key
assert.equal(AopAiParseJson('{"a":1,"b":2,"c":').a,1);
assert.equal(AopAiParseJson('{"a":1,"').a,1);
assert.equal(AopAiParseJson('{"a":[1,2,3').a.length,3);
assert.equal(AopAiParseJson('{"a":{"b":[{"c":"x').a.b[0].c,'x');

// 3. dangling backslash before the cut
const bs='{"t":"line \\';
const r3=AopAiParseJson(bs); assert.equal(typeof r3.t,'string');

// 4. no trailing comma / valid JSON untouched
const ok='{"title":"t","stages":["a","b"]}';
assert.deepEqual(JSON.parse(JSON.stringify(AopAiParseJson(ok))),JSON.parse(ok));
assert.equal(AopAiParseJson('```json\n{"a":1}\n```').a,1);
// 5. newline inside a string
assert.equal(AopAiParseJson('{"a":"x\ny"}').a,'x\ny');
// 6. syntax error mid-array element still throws a PERSIAN message
const bad='{"a":,}';
assert.throws(()=>AopAiParseJson(bad),/پاسخ هوش.?مصنوعی/);
// 7. engine messages never leak in Persian-facing text
assert.match(AopJsonErrFa(new SyntaxError('Unterminated string in JSON at position 816 (line 1 column 817)')),/^پاسخ هوش.?مصنوعی/);
assert.match(AopJsonErrFa(new SyntaxError('Unexpected token } in JSON at position 4')),/^ساختار پاسخ هوش مصنوعی/);
assert.equal(AopJsonErrFa(new Error('کلید ثبت نشده')), 'کلید ثبت نشده');
console.log('AI JSON repair: all checks passed');
