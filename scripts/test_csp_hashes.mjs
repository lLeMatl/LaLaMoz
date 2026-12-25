/* هش‌های CSP باید با محتوای واقعی اسکریپت‌های inline بخوانند
 *
 * باگ واقعی که این تست از آن محافظت می‌کند: `aop-entry.html` شش بلوک
 * <script> inline دارد و CSP با هش sha256 هر بلوک اعلام می‌شود. با یک ویرایش
 * معمولی در یکی از این بلوک‌ها، هش کهنه می‌شود و مرورگر **بی‌صدا** اجرای همان
 * بلوک را مسدود می‌کند. نتیجه: `$ is not defined` و از کار افتادن ناوبری و
 * صفحهٔ پایانی — بدون هیچ خطای بیلد.
 *
 * اصلاح: بعد از هر تغییر در script inline باید
 *   python3 scripts/audit_security.py --write-csp
 * اجرا شود. CI هم همین را اجرا می‌کند.
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const ROOT = new URL('..', import.meta.url);

for (const file of ['index.html', 'aop-entry.html']) {
  const html = readFileSync(new URL(file, ROOT), 'utf8');

  /* بدنهٔ هر <script> بدون src (inline) */
  const bodies = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(bodies.length > 0, `${file}: expected inline scripts`);

  /* هش‌های اعلام‌شده در meta CSP */
  const meta = html.match(/Content-Security-Policy"\s+content="([^"]+)"/);
  assert.ok(meta, `${file}: CSP meta tag missing`);
  const declared = new Set([...meta[1].matchAll(/'(sha256-[A-Za-z0-9+/=]+)'/g)].map((m) => m[1]));
  assert.ok(declared.size > 0, `${file}: no sha256 hashes in CSP`);

  const missing = [];
  for (const body of bodies) {
    const hash = 'sha256-' + createHash('sha256').update(body, 'utf8').digest('base64');
    if (!declared.has(hash)) missing.push(hash);
  }

  assert.deepEqual(
    missing,
    [],
    `${file}: ${missing.length} inline script hash(es) stale — run: python3 scripts/audit_security.py --write-csp`,
  );
}

console.log('CSP hashes: OK — every inline script hash matches its body');
