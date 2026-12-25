import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const source=await readFile(new URL('../assets/js/app.js',import.meta.url),'utf8');
const deploy=await readFile(new URL('../.github/workflows/deploy-vps.yml',import.meta.url),'utf8');
const settings=await readFile(new URL('../backend/config/settings/base.py',import.meta.url),'utf8');
const secretInventory=await readFile(new URL('../deploy/ci/secret_inventory.py',import.meta.url),'utf8');
assert(source.includes('var R4="/api/v1/ai",'));
assert.equal(source.includes('coarena.ai'), false, 'app.js must not depend on an external AI origin');
assert(source.includes('`${P?P.base:AIBase()}/chat/completions`'));
assert(source.includes('pe=()=>"gemini-3-8-flash"'));
// Production routes every shared AI feature through the server-side Ahura
// provider first; Coarena's secret becomes the first fallback-pool key.
assert.match(settings,/AI_BASE_URL\s*=\s*env\("AI_BASE_URL", default="https:\/\/ahura\.site\/v1"\)/);
assert.match(settings,/AI_MODEL\s*=\s*env\("AI_MODEL", default="puta"\)/);
assert.match(deploy,/AI_API_KEY:\s*\$\{\{\s*secrets\.AI_API_KEY\s*\}\}/);
assert.match(deploy,/AI_BASE_URL:\s*https:\/\/ahura\.site\/v1/);
assert.match(deploy,/AI_MODEL:\s*puta/);
assert.match(deploy,/COARENA_API_KEY:\s*\$\{\{\s*secrets\.COARENA_API_KEY\s*\}\}/);
assert(deploy.includes('UPSTREAM_KEYS="$COARENA_KEY_CLEAN,$UPSTREAM_KEYS"'), 'Coarena key must lead the fallback pool');
assert.match(deploy,/AI_UPSTREAM_BASE:\s*https:\/\/coarena\.ai\/api\/v1/);
assert(secretInventory.includes('"secret", "COARENA_API_KEY"'));
assert(!source.includes('COARENA_API_KEY'), 'the server-only fallback secret must never be exposed in app.js');
const start=source.indexOf('function O4('),end=source.indexOf('var Hx=',start);
assert(start>=0&&end>start);
const context=vm.createContext({Dt:class extends Error{constructor(code,message,status){super(message);this.code=code;this.status=status}}});
const classify=vm.runInContext(source.slice(start,end)+';O4',context);
assert.equal(classify(404,'Not Found').code,'ENDPOINT');
assert.equal(classify(404,'model not found').code,'MODEL');
assert.equal(classify(400,'unknown model').code,'MODEL');
assert.equal(classify(401,'unauthorized').code,'AUTH');
assert.equal(classify(402,'insufficient balance').code,'PAY');
assert.equal(classify(429,'rate limited').code,'RATE');
// کدهای سهمیهٔ سرور → QUOTA (نمایش بدون retry تا درخواست بیشتر نزند)
const q=(code,detail)=>classify(429,JSON.stringify({code,detail,retry_after:30}));
assert.equal(q('rate_limited','ظرفیت پر شد').code,'QUOTA');
assert.equal(q('daily_limit','سهمیه روز تمام شد').code,'QUOTA');
assert.equal(q('quota_exceeded','سهمیه سراسری تمام شد').code,'QUOTA');
assert.equal(q('duplicate_request','درخواست تکراری').code,'QUOTA');
// پیام کاربر همان detail فارسی سرور است
assert.equal(q('daily_limit','سهمیه روز تمام شد').message,'سهمیه روز تمام شد');
// خطای «همهٔ کلیدها» در بک‌اند 503 است → SERVER (retry)، نه QUOTA
assert.equal(classify(503,JSON.stringify({code:'ai_all_keys_failed'})).code,'SERVER');
// جزئیات واقعی بک‌اند (فارسی و قابل‌اقدام) نباید پشت پیام عمومی پنهان شود
assert.equal(classify(503,JSON.stringify({code:'ai_all_keys_failed',detail:'همهٔ کلیدها در استراحت'})).message,'همهٔ کلیدها در استراحت');
assert.equal(classify(502,JSON.stringify({code:'ai_upstream_error',detail:'اتصال به سرویس هوش مصنوعی برقرار نشد.'})).message,'اتصال به سرویس هوش مصنوعی برقرار نشد.');
// پاسخ غیر-JSON (مثلاً 502 خامِ nginx) → همان پیام عمومی قبلی حفظ می‌شود
assert.equal(classify(502,'<html>502</html>').code,'SERVER');
assert.equal(classify(502,'<html>502</html>').message,'سرور AI موقتاً در دسترس نیست. دوباره تلاش کنید.');
// پروکسی: مسیر هم‌مبدأ و آدرس origin به‌جای رشتهٔ خالی
assert(source.includes('${k}/api/v1/ai/chat/completions'));
assert(source.includes('W1=()=>typeof location<"u"&&location.origin||""'));
console.log('Coarena endpoint and error classification: OK');
