/* یک صفحهٔ آنبوردینگ هرگز نباید «همیشه نمایان» بماند.
 *
 * باگ واقعی (که کاربر دید): قاعدهٔ `.screen--welcome{display:flex}` پس از
 * `.screen{display:none}` آمده بود. specificity برابر، ولی source-order دیرتر →
 * صفحهٔ خوش‌آمد در همهٔ مرحله‌ها نمایان می‌ماند، صفحهٔ بعدی یک صفحه پایین‌تر
 * می‌افتاد، سند اسکرول می‌شد و مرورگر «یهو» به آن عنصر پرش می‌کرد.
 *
 * این تست همان کلاس خطا را می‌گیرد: هر انتخابی از شکل `.screen--X` (یا
 * `.screen.X`) که `display` را در حالت غیرفعال ست کند، رد می‌شود.
 */
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

const html = await readFile(new URL('../aop-entry.html', import.meta.url), 'utf8');
const css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n');
assert(css.length > 5000, 'inline stylesheet not found');

// strip comments, then walk selectors in source order
const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [];
const re = /([^{}]+)\{([^{}]*)\}/g;
let m;
while ((m = re.exec(clean))) {
  const sel = m[1].trim().replace(/\s+/g, ' ');
  const body = m[2];
  if (!/^(@|$)/.test(sel) && !sel.includes('@')) rules.push({sel, body, at: m.index});
}

// 1) no per-screen class may declare `display` on its own
const offenders = [];
for (const r of rules) {
  for (const part of r.sel.split(',')) {
    const s = part.trim();
    // `.screen--x{...}` or `.screen.x{...}` without `.active`
    const isScreenVariant = /\.screen--[a-z-]+$/.test(s) || /\.screen\.[a-z-]+$/.test(s);
    const isActive = s.includes('.active');
    if (isScreenVariant && !isActive && /(^|;)\s*display\s*:/.test(r.body)) {
      offenders.push(`${s} { ${r.body.trim().slice(0, 60)} }`);
    }
  }
}
assert.deepEqual(offenders, [],
  `per-screen CSS must not set display outside .active — it re-shows a hidden screen:\n  ${offenders.join('\n  ')}`);

// 2) the base rules that own visibility must exist and stay in this order
const noneIdx = rules.findIndex(r => /^\.screen(\s|,|$)/.test(r.sel) && /display\s*:\s*none/.test(r.body));
const activeIdx = rules.findIndex(r => r.sel.includes('.screen.active') && /display\s*:\s*flex/.test(r.body));
assert(noneIdx >= 0, '.screen{display:none} missing');
assert(activeIdx >= 0, '.screen.active{display:flex} missing');
assert(noneIdx < activeIdx, '.screen.active must come after .screen{none}');

// 3) the shell must be a definite-height frame, otherwise flex items grow with
//    content and the DOCUMENT scrolls (the "sudden jump" symptom)
const appRule = rules.find(r => r.sel.startsWith('#app{') || /^#app(\s|,|$)/.test(r.sel));
assert(appRule, '#app rule missing');
assert(/height\s*:\s*(100dvh|100vh)/.test(appRule.body),
  '#app needs a definite height (100dvh), not only min-height — otherwise the document scrolls');
assert(/overflow\s*:\s*hidden/.test(appRule.body), '#app must clip so the document cannot scroll');

// 4) onboarding content scrolls inside #screens, never the document
const screensRule = rules.find(r => /^#screens(\s|,|$)/.test(r.sel) || r.sel.startsWith('#screens{'));
assert(screensRule && /overflow-y\s*:\s*auto/.test(screensRule.body),
  '#screens must be the scroll container (overflow-y:auto)');

console.log('layout cascade (onboarding screens): OK — hidden screens stay hidden, shell cannot scroll the document');

/* ── ۵) هیچ‌جا نوار/محور اسکرول در آنبوردینگ دیده نمی‌شود ──
 * تصمیم محصول: آنبوردینگ «بدون اسکرول» است. دو چیز باید همیشه برقرار باشد:
 *   الف) ریل اسکرول در هیچ نقطه‌ای از استایل کشیده نمی‌شود (scrollbar-width:none
 *        و ::-webkit-scrollbar{display:none}) — نه اسکین ۹pxی قبلی.
 *   ب) محتوای هر مرحله با پله‌های فشرده‌سازی (data-fit) جا می‌شود؛ بنابراین
 *        منبعِ حقیقت، تابع fitScreen است که overflow را می‌بندد.
 */
assert(/scrollbar-width\s*:\s*none/.test(css), 'scrollbar-width:none missing — a scrollbar rail would be drawn');
assert(/::-webkit-scrollbar\s*\{[^}]*display\s*:\s*none/.test(css),
  '::-webkit-scrollbar{display:none} missing — WebKit would paint a 9px rail');
{
  const visibleWidths = [...css.matchAll(/([^{}]+)::-webkit-scrollbar\s*\{([^}]*)\}/g)]
    .filter((m) => /width\s*:\s*[1-9]/.test(m[2]))
    .map((m) => `${m[1].trim()}:: -webkit-scrollbar{${m[2].trim()}}`);
  assert.deepEqual(visibleWidths, [], `a visible scrollbar rail is painted again:\n  ${visibleWidths.join('\n  ')}`);
}

assert(/const TIERS\s*=\s*\[0,\s*1,\s*2,\s*3\]/.test(html), 'fitScreen compaction tiers missing');
assert(/function microFit\(/.test(html), 'microFit (sub-pixel compensation) missing');
assert(/sc\.style\.overflowY\s*=\s*"hidden"/.test(html),
  'fitScreen must close the scroll axis when content fits');
assert(!/\.screen\.is-long \.cta-area\{position:fixed/.test(css),
  'the sticky CTA is gone by design: a floating CTA hides real overflow from measurement');

console.log('no-scrollbar policy (onboarding): OK — no rail is drawn, every step fits without scrolling');
