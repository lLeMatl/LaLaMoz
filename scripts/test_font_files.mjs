/* فونت‌های اعلام‌شده باید واقعاً وجود داشته باشند
 *
 * باگ واقعی: `fonts.css` وزن ۸۰۰ عربی Vazirmatn را اعلام می‌کرد ولی فایلش در
 * مخزن نبود. نتیجه: در هر بارگذاری صفحه یک 404 و fallback بی‌صدا برای هر متن
 * فارسیِ ExtraBold (تیترهای ۸۰۰).
 *
 * این تست هر `url(...)` داخل `fonts.css` را با فایل واقعی تطبیق می‌دهد.
 */
import { readFileSync, existsSync, statSync } from 'node:fs';
import assert from 'node:assert/strict';

const ROOT = new URL('..', import.meta.url);
const cssPath = new URL('assets/css/fonts.css', ROOT);
const css = readFileSync(cssPath, 'utf8');

const urls = [...css.matchAll(/url\('([^']+)'\)/g)].map((m) => m[1]);
assert.ok(urls.length >= 10, `expected the full font-face set, found ${urls.length}`);

const missing = [];
const empty = [];
for (const rel of urls) {
  const file = new URL(`assets/css/${rel}`, ROOT);
  if (!existsSync(file)) { missing.push(rel); continue; }
  if (statSync(file).size < 1024) empty.push(`${rel} (${statSync(file).size}B)`);
}

assert.deepEqual(missing, [], `font files declared in fonts.css but absent: ${missing.join(', ')}`);
assert.deepEqual(empty, [], `suspiciously small font files: ${empty.join(', ')}`);

/* وزن ۸۰۰ باید هم لاتین و هم عربی داشته باشد؛ نبودِ یکی یعنی fallback بی‌صدا. */
assert.match(css, /vazirmatn-arabic-800\.woff2/, 'weight 800 must declare the Arabic subset');
assert.match(css, /vazirmatn-latin-800\.woff2/, 'weight 800 must declare the Latin subset');

console.log(`Fonts: OK — ${urls.length} declared faces all present`);
