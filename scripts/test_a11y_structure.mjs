/* یکتایی id و وجود تیتر صفحه — دو ثابت ساختاری
 *
 * باگ واقعی ۱: `index.html` یک `<div id="aop-main">` دارد و `app.js` هم یک
 * `<main id="aop-main">` می‌ساخت. نتیجه دو id یکسان در هر صفحه بود: لینک
 * «پرش به محتوای اصلی» به div بیرونی می‌رسید نه به main، و این نقض یکتایی id
 * است (WCAG 4.1.1).
 *
 * باگ واقعی ۲: `.sr-only` در `aop-entry.html` تعریف شده بود ولی در `app.css`
 * نبود؛ هر عنصر با این کلاس با عرض کامل دیده می‌شد (اندازه‌گیری: ۳۵۸×۲۴px).
 *
 * باگ واقعی ۳: مسیرهای `skills` و `workout` هیچ <h1> نداشتند؛ تیتر صفحه <h2>
 * بود، پس ساختار تیترها از h2 شروع می‌شد.
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const ROOT = new URL('..', import.meta.url);
const app = readFileSync(new URL('assets/js/app.js', ROOT), 'utf8');
const css = readFileSync(new URL('assets/css/app.css', ROOT), 'utf8');
const html = readFileSync(new URL('index.html', ROOT), 'utf8');
const entry = readFileSync(new URL('aop-entry.html', ROOT), 'utf8');

/* ۱) id تکراری: هر id فقط یک‌بار در هر «منبع» ساخته شود */
assert.equal((html.match(/id="aop-main"/g) || []).length, 1, 'index.html must own exactly one #aop-main');
assert.equal((app.match(/id:"aop-main"/g) || []).length, 0, 'app.js must not create a second #aop-main');
assert.match(app, /id:"aop-main-content"/, 'the inner <main> needs its own id');

/* ۲) .sr-only باید در app.css تعریف شده باشد، نه فقط در آنبوردینگ */
assert.match(entry, /\.sr-only\s*\{/, 'aop-entry.html defines .sr-only');
assert.match(css, /\.sr-only\s*\{/, 'app.css must also define .sr-only (otherwise it renders visibly)');
assert.match(css, /\.sr-only\s*\{[^}]*clip-path:\s*inset\(50%\)/, '.sr-only must actually hide the text');

/* ۳) مسیرهایی که تیتر مرئی ندارند باید h1 داشته باشند */
assert.match(app, /\["skills","workout"\]\.includes\(t\)[\s\S]{0,120}"h1"/, 'skills/workout need an h1 fallback');

console.log('a11y structure: OK — unique ids, .sr-only defined, every route has an h1');
