/* قرارداد «سوالات ۱ تا۶ اجباری، بقیه اختیاری» در آنبوردینگ + آیکون هستهٔ AI در فهرست ≡.
   تست متنی (بدون مرورگر)؛ در CI هم اجرا می‌شود:
     1) SKIPPABLE نباید هیچ‌کدام از سوالات ۱ تا۶ را شامل شود؛ pace/target اختیاری‌اند.
     2) هندلر «رد کردن»: ردِ هدف وزن → شروع فاز اختیاری؛ شاخهٔ activity حذف شده.
     3) چیپ «الزامی/اختیاری» در topbar + متن همان در aria-valuetext (صفحه‌خوان).
     4) اعلام شفاف در صفحهٔ خوش‌آمد و یادداشت فاز اختیاری روی صفحهٔ رژیم غذایی.
     5) کاشی «هستهٔ AI» در دسترسی سریع (≡) آیکون دارد و نسخهٔ cache-buster بالا رفته. */
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const html = await readFile(new URL('../aop-entry.html', import.meta.url), 'utf8');
const quick = await readFile(new URL('../assets/js/quick-access.js', import.meta.url), 'utf8');
const index = await readFile(new URL('../index.html', import.meta.url), 'utf8');

/* ── 1. SKIPPABLE ── */
const sk = html.match(/const SKIPPABLE = \{([^}]*)\}/);
assert.ok(sk, 'SKIPPABLE must exist');
const skippableKeys = sk[1].split(',').map((s) => s.trim().split(':')[0].trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
for (const required of ['gender', 'age', 'height', 'weight', 'activity', 'goal']) {
  assert.ok(!skippableKeys.includes(required), `سؤال اجباری «${required}» نباید قابل رد شدن باشد`);
}
for (const optional of ['pace', 'target', 'diet', 'work', 'mind', 'rest', 'habits', 'social']) {
  assert.ok(skippableKeys.includes(optional), `گزینهٔ اختیاری «${optional}» باید قابل رد شدن باشد`);
}

/* ── 2. هندلر «رد کردن» ── */
const skipHandler = html.slice(html.indexOf('btnSkip.addEventListener'), html.indexOf('btnSkip.addEventListener') + 700);
assert.ok(/current === "target"\)\s*\{\s*[\s\S]{0,160}openOptionalGate\(\)/.test(skipHandler),
  'رد کردن «هدف وزن» باید صفحهٔ انتخاب ادامه یا ساخت حساب را نشان دهد');
assert.ok(html.includes('data-screen="optional-gate"')
  && html.includes('id="btnContinueOptional"')
  && html.includes('id="btnCreateAccountNow"'),
  'بین سوال‌های اجباری و اختیاری باید انتخاب ادامه یا رفتن به ساخت حساب باشد');
assert.ok(!/current === "activity"/.test(skipHandler), 'شاخهٔ ردِ تحرک باید حذف شده باشد (سوال ۵ اجباری است)');

/* ── 3. چیپ الزامی/اختیاری ── */
assert.ok(html.includes('id="reqChip"'), 'چیپ الزامی/اختیاری باید در topbar باشد');
assert.ok(/const REQUIRED_QUESTIONS = \["gender", "age", "height", "weight", "activity", "goal"\]/.test(html),
  'فهرست سوالات اجباری باید دقیقاً همان ۶ سوال باشد');
assert.ok(html.includes('chip.textContent = kind') && html.includes('"الزامی"') && html.includes('"اختیاری"'),
  'paintProgress باید متن چیپ را الزامی/اختیاری بگذارد');
assert.ok(/aria-valuetext", label \+|` — \$\{kind\}`/.test(html) || html.includes('${kind ? ` — ${kind}` : ""}'),
  'aria-valuetext باید «الزامی/اختیاری» را هم اعلام کند');

/* ── 4. اعلام شفاف ── */
assert.ok(html.includes('wlc-pill--req') && html.includes('۶ سوال اول · الزامی'),
  'صفحهٔ خوش‌آمد باید سیاست «۶ سوال اول الزامی» را اعلام کند');
assert.ok(html.includes('بقیه · اختیاری'), 'صفحهٔ خوش‌آمد باید «بقیه اختیاری» را اعلام کند');
const dietScreen = html.match(/<section class="screen" data-screen="diet">[\s\S]{0,600}/);
assert.ok(dietScreen, 'صفحهٔ diet باید وجود داشته باشد');
assert.ok(dietScreen[0].includes('اختیاری'),
  'شروع فاز اختیاری (رژیم غذایی) باید در متن صفحه اعلام شود (بدون افزودن ارتفاع — قرارداد hit-test)');

/* ── 5. آیکون هستهٔ AI در فهرست ≡ ── */
assert.ok(!/t\.id === 'ai' \? ''/.test(quick), 'کاشی AI نباید دیگر از آیکون محروم شود');
assert.ok(/ICON_OF = \{[\s\S]*?ai: 'ai'/.test(quick), 'ICON_OF باید آیکون ai داشته باشد');
assert.ok(/ai: '<rect width="16"[\s\S]{0,200}rx="2"/.test(quick), 'آیکون svg برای ai باید تعریف شده باشد');
const v = index.match(/quick\.access\.js\?v=(\d+)/) || index.match(/quick-access\.js\?v=(\d+)/);
assert.ok(v && Number(v[1]) >= 12, 'cache-buster quick-access.js باید ≥ 12 باشد (تغییر محتوا)');

/* ── 6. قرارداد: بازی‌ها جداگانه قابل ردند، حساب اجباری است ── */
for (const game of ['game-math', 'game-memory', 'game-reaction', 'game-focus']) {
  assert.ok(skippableKeys.includes(game), `بازی «${game}» باید امکان رد جداگانه داشته باشد`);
}
assert.ok(!skippableKeys.includes('name'), 'مرحلهٔ ساخت حساب نباید قابل رد شدن باشد');
const gate = html.match(/<section class="screen screen--choice" data-screen="optional-gate"[\s\S]*?<\/section>/)?.[0] || '';
assert.match(gate, /بازی‌های ردشده نتیجه‌ای ندارند/, 'باید شفاف باشد که بازی ردشده نتیجه‌ای ثبت نمی‌کند');
assert.doesNotMatch(gate, /آزمون‌های انجام‌شده|آزمون‌های آنبوردینگ کامل شد|آفرین، آزمون‌ها رو تموم کردی|آزمون‌ها رو با موفقیت/,
  'متن انتخاب مسیر نباید نتیجهٔ بازی‌های ردشده را موفقیت‌آمیز جا بزند');
const ov = html.match(/onboarding\.css\?v=(\d+)/);
assert.ok(ov && Number(ov[1]) >= 18, 'cache-buster onboarding.css باید ≥ 18 باشد');

console.log('entry required/optional contract: PASS — سوالات اصلی و حساب اجباری‌اند؛ بازی‌ها و شخصی‌سازی تکمیلی قابل ردند و متن نتیجه گمراه‌کننده نیست.');
