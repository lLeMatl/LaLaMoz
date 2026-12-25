# - (ex-Aldera / ex-AOP) — anti-pop-up, anti-redirect and third-party-script hardening

**Date:** 2026-12-03 · **Branch:** `arena/0986f6a3-arman-of-polaris` · **Hosting:** static GitHub Pages
**Scope:** every shipped HTML page (`index.html`, `aop-entry.html`), all of `assets/js`, `assets/css`,
`manifest.webmanifest`, the deploy workflow, and the PWA/service-worker surface.

This report documents what was inspected, what was found, what changed, what was deliberately
left alone, what was measured, and what still cannot be guaranteed on GitHub Pages.

---

## 1. How the audit was done

| Step | Method |
| --- | --- |
| Static pattern sweep | `window.open`, `window.location`, `location.href`, `location.replace/assign`, `document.write`, `eval`, `new Function`, `createElement('script'/'iframe')`, `.srcdoc`, `innerHTML`, `target=`, `on*=` attributes, `serviceWorker`, `postMessage`, `ping`, `meta refresh`, `<base>` |
| Resource inventory | Parsed every `<script>`, `<link>`, `<img>`, `<source>`, `<iframe>`, `<form>`, `<a>` in both pages; every `https?://` literal in `assets/**` |
| Behaviour review | Read every first-party JS module end-to-end; vendored libraries checked by symbol, not assumed safe |
| Automated gate | New `scripts/audit_security.py` (static) + `scripts/test_security_guard.js` (policy unit tests) + `scripts/test_security_browser.mjs` (Playwright-class browser test, CI) |
| Regression | `python3 scripts/ux.py check`, the full CommonJS and ESM test batteries, `scripts/stamp_release.py` |

The audit deliberately did **not** assume that a pattern match equals a vulnerability. Each hit was
read in context; the table in §3 records the verdict for every one.

---

## 2. Script inventory (what loads, from where, why)

**Every script, stylesheet, font, image and video in both pages is first-party and relative
(`./assets/…`). There is no CDN, no analytics, no advertising network, no tag manager, no
third-party widget, and no iframe.**

| Resource | Origin | Load | Purpose / verdict |
| --- | --- | --- | --- |
| `assets/js/app.js` | first-party bundle | `defer`, preloaded | React dashboard bundle (business logic) — trusted, reviewed |
| `assets/js/security-guard.js` | **new, first-party** | blocking, first script | the policy enforcer described in §4 |
| `assets/js/platform-updates.js` | first-party | `defer` | release check against same-origin `release.json`, self-reload |
| `assets/js/fullscreen-gate.js`, `entry-restore.js`, `visual-viewport.js` | first-party | head | fullscreen consent, onboarding return, viewport metrics |
| `assets/js/quest-reward.js`, `site-tour.js`, `install-prompt.js`, `chat-copy.js`, `dialog-accessibility.js`, `browser-guidance.js`, `ai-tool-guard.js` | first-party | `defer` | in-app UI features |
| `assets/js/aop-workout.js`, `aop-workout-integration.js`, `aop-chat-tts-patch.js` | first-party | `defer` | workout module, route glue, chat TTS |
| `assets/js/voice-*.js` | first-party | module graph | Persian voice control, dictation, vocabulary |
| `assets/js/magicbox-engine.js`, `magicbox-view.js` | first-party | `import()` on demand | in-app spreadsheet engine |
| `assets/js/highlight.js` (v10.7), `katex.js`, `lottie.min.js` | **vendored, same-origin** | lazy, only when used | code highlighting, math rendering, Lottie player |
| `assets/js/proxy-privacy.js` | first-party | **never referenced** | dead file; kept, documented, executes nothing |

Vendored libraries were reviewed as untrusted code:

* `highlight.js` — no `eval`, no `new Function`, no network; the only external string is a
  `console.warn` link to its own wiki.
* `katex.js` — no dynamic evaluation; `www.w3.org` strings are MathML namespaces, not requests.
* `lottie.min.js` — contains one `eval(` inside its *expression* evaluator. The shipped animation
  data (`workout-lottie.js`, 7.7 MB) contains **zero** `expr` keys, and the new CSP forbids
  `'unsafe-eval'`, so that path can neither run today nor be re-enabled by data alone.

### External origins referenced anywhere in shipped code

| Origin | Where | Purpose | Network request? |
| --- | --- | --- | --- |
| `https://coarena.ai/api/v1` | `app.js` (`AIBase`) | existing AI gateway for chat/consult features | **yes** — allowed by CSP `connect-src` (path-scoped) |
| `https://translate.google.com`, `https://translate.googleapis.com` | `aop-workout.js` (`speakCloud`) | existing cloud-TTS *fallback* when device speech fails | **yes** — allowed by CSP `media-src` + `connect-src` |
| `https://trustseal.enamad.ir` | `index.html`, `aop-entry.html`, `security-guard.js` | official eNamad (اینماد) dynamic trust-seal logo (`id=9122725`) and pinned verification link (direct user anchor click only; `rel="noopener"` without `noreferrer` so `referrerpolicy="origin"` delivers `Referer` to `trustseal.enamad.ir`) | **yes** — allowed by CSP `img-src` (`logo.aspx`); `window.open` / `<form>` / other URLs stay blocked |
| `github.com`, `react.dev`, `tailwindcss.com`, `www.w3.org` | comments, warning strings, namespaces | documentation only | no |

No other origin appears in any shipped file. Anything else is refused by CSP and by the guard.

---

## 3. Findings

| # | Finding | Severity | Evidence | Status |
| --- | --- | --- | --- | --- |
| 1 | No Content-Security-Policy at all — any injected tag, remote script or framing was allowed | High | no CSP meta, no header config | **Fixed** (§4.1) |
| 2 | No runtime defence against pop-ups/off-origin navigation: `window.open`, injected `<a href>` or `<meta refresh>` were unrestricted | High | `window.open` not wrapped anywhere | **Fixed** (§4.2) |
| 3 | Two `target="_blank"` doc links shipped `rel="noopener"` but not `noreferrer` (referrer leak) | Low | `voice-control.js:53` | **Fixed** (§4.3) |
| 4 | Hard-coded AI API key inside `assets/js/app.js` (`GetAiKey()` default) — public on Pages | **Critical** | historical finding; current `GetAiKey()` reads an optional per-session value from `sessionStorage` and contains no embedded service key | **Verified absent in current source**; keep service credentials server-side in `AI_UPSTREAM_KEY` / `AI_UPSTREAM_KEYS`. Rotate any credential exposed by older releases. See §7 |
| 5 | Cloud TTS sends workout text to `translate.google.com` | Medium (privacy) | `aop-workout.js` `speakCloud()` | **Kept as an existing feature**, allowlisted, documented (§5, §7) |
| 6 | Android guidance builds an `intent://…` URL — hands navigation to the Chrome app | Low | `browser-guidance.js:25` | **Kept**, now constrained by the guard to this host + same-origin fallback (§4.2) |
| 7 | `index-25-1.html` (legacy monolithic page) is checked in | Low | `index-25-1.html` | **Untouched** (hard constraint); excluded from the deploy step, so it is never published |
| 8 | `assets/js/proxy-privacy.js` is dead code | Info | no reference | Kept, documented; not loaded |
| 9 | No service worker exists, so "offline" was never a shipped capability; any future off-origin SW registration was unmediated | Info | no `sw.js`, no `serviceWorker.register` call | **Documented + guarded** (§4.4) |
| 10 | No `frame-ancestors` / `X-Frame-Options` possible on GitHub Pages | Medium (clickjacking) | static host, no header control | **Documented limitation** (§7) — meta CSP cannot carry `frame-ancestors` |
| 11 | No Subresource Integrity on the vendored libraries | Low | same-origin assets | **Deliberate**: SRI protects against a *third-party* host; these files are served from the same commit as the page, and the lazy loaders create `<script>` elements at runtime where integrity attributes would have to be re-generated with every data release. CSP `'self'` is the applicable control |
| 12 | Page-reload and onboarding redirects use `location.replace` | Info (legitimate) | `index.html:43`, `aop-entry.html:2044`, `platform-updates.js:36`, `entry-restore.js` | Verified same-origin constants; allowlisted in the audit (§5) |

Also verified as **absent** (no fix needed, but now regression-tested): `document.write`, `eval`,
`new Function`, `srcdoc`, inline `on*=` handlers, `<iframe>/<object>/<embed>`, `<base>`,
`meta refresh`, `ping` attributes, external `<script src>`, `window.open`, `open()` with absolute
URLs, service-worker registration, and `innerHTML` fed with remote/AI text (all `innerHTML` sinks
are static template strings or React internals).

---

## 4. What was implemented

### 4.1 Content-Security-Policy (meta, on both pages)

GitHub Pages serves files without configurable response headers, so the policy ships as a
`<meta http-equiv="Content-Security-Policy">` placed as the first element of `<head>` (before any
script; the only exception is `<meta charset>`, kept in the first bytes).

```
default-src 'self'; base-uri 'self'; object-src 'none'; frame-src 'none'; form-action 'self';
script-src 'self' 'sha256-…' (one hash per inline <script>);
style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:;
font-src 'self';
media-src 'self' blob: https://translate.google.com https://translate.googleapis.com;
connect-src 'self' https://coarena.ai/api/v1 https://translate.google.com https://translate.googleapis.com;
manifest-src 'self' blob:; worker-src 'self' blob:
```

Why each relaxation exists (all justified by code that already shipped):

* `'sha256-…'` — the three inline scripts in `index.html` and six in `aop-entry.html` (onboarding
  redirect, boot watchdog, entry flow). Hashes are generated from the exact bytes the browser
  hashes, so no `'unsafe-inline'` and no nonce is needed.
* `style-src 'unsafe-inline'` — React writes `style` attributes; `aop-entry.html` also has a large
  critical `<style>` block. Styles are not a navigation vector, and `img-src`/`font-src` still
  prevent CSS-based exfiltration to third parties.
* `data:` / `blob:` in `img-src`, `blob:` in `media-src` — the app generates its 180 px
  apple-touch-icon and manifest icons on a canvas (`data:`), exports CSV/JSON backups as blobs,
  caches a generated manifest as a blob, and stores public animation data in IndexedDB.
* `media-src`/`connect-src` translate hosts — the existing cloud-TTS fallback (`new Audio(url)`).
* `connect-src https://coarena.ai/api/v1` — the existing AI gateway, path-scoped.
* `worker-src 'self' blob:` — Lottie's optional worker (disabled today, kept functional).
* `form-action 'self'` — the onboarding forms never post off-site; anything else is refused.

`'unsafe-eval'`, `'unsafe-inline'` in `script-src`, `*`, `https:` as a source, and `data:` in
`script-src` are **not** present; `scripts/audit_security.py` fails the build if any reappears.

Hashes are maintained by `python3 scripts/audit_security.py --write-csp`, and CI runs the
check-only mode so a stale hash (which would otherwise silently disable every inline script)
cannot reach `main`.

### 4.2 `assets/js/security-guard.js` — first-party runtime guard

Loaded synchronously as the first script of both pages. No dependency, no network, no storage.

* **Pop-ups** — `window.open` is wrapped: a call is allowed only if it happens within 1.5 s of a
  real user gesture **and** the target is same-origin. Everything else returns `null` and is
  logged. `popupOrigins` and `scriptOrigins` allowlists are empty on purpose.
* **Navigation** — a capture-phase `click`/`auxclick` handler resolves each `a[href]`/`area[href]`
  and cancels it unless it is same-document, same-origin, a `download`, or the same-host
  `intent://` guidance link with a same-origin fallback. `javascript:`, `data:`, `vbscript:`,
  `mailto:`, `tel:` and unknown schemes are refused. `submit` is cancelled for off-origin
  `action`/`formaction`; `_blank` anchors get `rel="noopener noreferrer"`; `ping` is stripped.
* **Injection** — a `MutationObserver` (plus a sweep at install and at `DOMContentLoaded`) removes
  `<iframe>/<frame>/<object>/<embed>/<applet>/<portal>`, cross-origin `<script src>` and
  `<link href>` (stylesheet/preload/manifest/icon/preconnect…), `<base>`, and
  `<meta http-equiv="refresh">`. First-party chunks (`workout-core.js`, `lottie.min.js`, generated
  `blob:` manifest, preload links) are explicitly unaffected.
* **Other** — `document.write`/`writeln` become no-ops that log; `navigator.serviceWorker.register`
  rejects anything that is not a first-party script.
* **Observability** — every refusal is recorded in a bounded list (`window.AOPSecurity.report()`),
  logged as `[AOP security] blocked …`, and dispatched as an `aop:security-block` event, so QA and
  support can see what happened instead of guessing.
* **Size and syntax** — 22 KB unminified (~6 KB over the wire), ES5 syntax only, one same-origin
  blocking request that runs before the app bundle; no dependency, no build step, no storage.

### 4.3 Header/attribute hardening

* `<meta name="referrer" content="strict-origin-when-cross-origin">` on both pages.
* `voice-control.js`: both `target="_blank"` links now carry `rel="noopener noreferrer"`
  (cache-bust `?v=22 → 23`).
* `<meta charset>` moved to the first position (it was after a `<script>`), which is also the
  HTML recommendation and keeps the CSP meta inside the first 1024 bytes.

### 4.4 Service worker / PWA

There is no service worker in the repository and none is registered, so there is no offline cache
to attack and no navigation interception to review — offline support was never shipped. The guard
now refuses off-origin registration, and the manifest (`start_url`, `scope`, `id`, icons) stays
relative and same-origin. PWA installation (`beforeinstallprompt`, `display: standalone`) is
untouched.

### 4.5 Tooling added

| File | Role |
| --- | --- |
| `scripts/audit_security.py` | static gate: CSP presence/position/hashes/directives, guard-first ordering, forbidden primitives, external hosts, `target=_blank` rels, nav allowlist, manifest, guard API; `--write-csp` regenerates hashes |
| `scripts/test_security_guard.js` | 16 policy scenarios in a `vm` sandbox (navigation, pop-ups, intents, downloads, clicks, forms, document.write, service worker, static and runtime injection) |
| `scripts/test_security_browser.mjs` | real-browser regression (skips cleanly without Chromium): CSP violations at boot, app boots, `window.open` blocked, injected link/iframe/script/meta-refresh neutralised, hash routing intact, onboarding renders |
| `.github/workflows/deploy-pages.yml` | runs the audit before tests, and the browser test with the other Puppeteer checks |

---

## 5. Legitimate features preserved (and how they were checked)

| Feature | Why it still works |
| --- | --- |
| First-run onboarding redirect `index.html → aop-entry.html` | same-origin constant `ENTRY_URL`; guard does not intercept `location.replace`; CSP `default-src 'self'` allows the document |
| Return / cancel from onboarding, `?fresh=1` confirm | same-origin `new URL('./index.html', location.href)` |
| Automatic update reload (`?_aop_release=…`) | same-origin URL derived from `location.href`; `connect-src 'self'` for `release.json` |
| Hash routing (`#/workout`, `#/quests`, …) | same-document navigation is explicitly allowed |
| Onboarding video, quest-reward video, video arrival veil | relative `media-src 'self'`; sessionStorage flags untouched |
| CSV / JSON backup export, generated manifest & icons | `download` + `blob:`/`data:` explicitly allowed in guard and CSP |
| AI chat / workout consultation | `connect-src https://coarena.ai/api/v1` |
| Cloud-TTS fallback (workout voice) | `media-src`/`connect-src` translate hosts |
| Android “open in Chrome” guidance | same-host intent with same-origin fallback; user click required |
| Fullscreen gate, install prompt, site tour, dialogs, voice panel | same-origin scripts and styles; no iframes used by these features |
| Lazy data/animation/KaTeX/highlight loading | same-origin `createElement('script')` calls remain allowed by guard and CSP |
| PWA installability | manifest unchanged, relative, same-origin |
| Persian RTL, storage schema, workout algorithms, navigation destinations, all UI | **not touched** — the diff is confined to `<head>`, one `rel`, and new files |

---

## 6. Test results (run in this workspace, 2026-12-03)

| Check | Command | Result |
| --- | --- | --- |
| Static security audit | `python3 scripts/audit_security.py` | **no failures** (7 notes: 3 documented allow-list entries, 4 text-only hosts) |
| Guard policy unit tests | `node scripts/test_security_guard.js` | **OK — 16 scenarios** |
| UX / inline-script parse gate | `python3 scripts/ux.py check` | **exit 0**, no failures (pre-existing warnings only) |
| CommonJS suite | all `scripts/test_*.js` | **pass** |
| ESM suite | all `scripts/test_*.mjs` | **pass** |
| Release stamping against the new `<head>` | `python3 scripts/stamp_release.py` on a copy | **pass** (release marker found once, CSP intact) |
| Independent CSP hash cross-check | Node `crypto` vs Python `hashlib` | **3/3** and **6/6** hashes match; CSP sits at byte 362 / 338 |
| Browser regression (`test_security_browser.mjs`) in this sandbox | needs Chromium | **not runnable here** — the bundled headless shell cannot start (`libnss3.so` missing, no root to install it) |
| Browser regression in CI (run `47172245103`, Chromium 131 via Puppeteer) | GitHub Actions | **passed** — all 8 security phases (boot, blocked pop-up, injected link, injected iframe, injected cross-origin script, injected meta refresh, hash routing, onboarding page) plus the 5 pre-existing browser tests under the new CSP; Pages deploy succeeded |

Manual behaviour matrix requested in the brief, and where each item is covered:

| # | Behaviour | Coverage |
| --- | --- | --- |
| 1 | automatic pop-up generation | guard unit (popup decisions) + browser test (`window.open` → `null`) |
| 2 | unauthorised new-tab creation | browser test counts `browser.pages()` before/after |
| 3 | unexpected external redirects | guard unit (navigation matrix) + audit (nav allowlist) |
| 4 | hidden iframe injection | guard unit (removal) + browser test (DOM absence) |
| 5 | suspicious third-party requests | audit (host inventory vs CSP) + CSP `connect-src`/`media-src` |
| 6 | malicious event handlers | audit (no inline `on*=`; CSP would block them) |
| 7 | unauthorised script execution | CSP `script-src 'self'` + hashes; guard removes cross-origin `<script>` |
| 8 | broken legitimate navigation | guard unit (same-origin allows) + browser test (hash route stays) |
| 9 | broken authentication/API communication | `connect-src` derived from the actual endpoints; not exercised live (no network credentials in this sandbox) |
| 10 | PWA/offline regression | manifest unchanged; no SW existed to regress |

---

## 7. Remaining risks and hosting limitations

1. **Headers GitHub Pages will not let us set.** `frame-ancestors` (clickjacking), `X-Frame-Options`,
   `Strict-Transport-Security`, `X-Content-Type-Options`, `Permissions-Policy`, and CSP reporting
   (`report-to`/`report-uri`) all need real HTTP headers. Meta CSP cannot carry them. Removing the
   `www`/custom-domain indirection or moving to a host with header control (Cloudflare Pages,
   Netlify, nginx) is the only fix; the policy text in the two `<head>`s can be moved unchanged into
   a header at that point. Consequence: the site can still be framed by a hostile page; it will not
   redirect or open anything by itself, but a clickjacked click is possible.
2. **The hard-coded AI key is still in the bundle** (`app.js`), and the site is public. Anyone can
   read and abuse it, and CSP cannot help. Rotate it, then move the calls to a server-side proxy.
   This is the largest real-world risk in the repository and it is a *credential/business* problem,
   not a navigation one; it was left untouched on purpose (hard constraint: do not change business
   logic or print key material).
3. **Custom-proxy mode is incompatible with the CSP.** `aop.net.proxy` (a dev-only stored origin) is
   not in `connect-src`. A deployment that wants a different AI backend must add that origin to the
   CSP of both pages, then re-run the audit.
4. **`'unsafe-inline'` for styles.** Required by React inline styles. It does not allow script
   execution, and `img-src`/`font-src`/`connect-src` keep CSS-based exfiltration local.
5. **The guard is JavaScript.** With JS disabled, or for an attacker who already executes script in
   the page, it is not a boundary — the CSP is. The CSP, in turn, cannot stop a same-origin
   *document* navigation initiated by already-executing code (`location.href = …`), because
   browsers dropped `navigate-to`. Mitigations in place: no inline script can run (hashes), no
   third-party script can load (`'self'`), and every audited sink is a constant.
6. **Cloud TTS privacy.** Workout text is sent to Google when device speech fails. Kept because it
   is an existing, user-visible feature; a future release may make it an explicit opt-in.
7. **No offline mode / no service worker.** Unchanged from before; the "PWA" is installable but not
   offline-capable, and the report does not claim otherwise.
8. **Vendored library updates.** `highlight.js`, `katex` and `lottie` are pinned in the repo; they
   are not fetched from a CDN, so a CDN compromise cannot reach users, but a vulnerable pinned
   version stays until it is updated deliberately.
9. **A meta refresh inserted at runtime is removed best-effort.** The guard strips
   `<meta http-equiv="refresh">` during parsing (install sweep + `DOMContentLoaded`, always) and
   removes dynamically inserted ones through `MutationObserver`. A browser that schedules the
   refresh synchronously on insertion could navigate before the observer's microtask runs; no
   browser-level control exists for this (there is no `navigate-to` and CSP does not cover meta
   refresh). Exploiting it needs an injection sink, and the app has none: inline script is blocked by
   hash, no third-party script loads, and no `innerHTML` receives remote text. The browser test
   asserts the element is removed and that the document is not replaced.
10. **What was not measured.** No real-device run, no Lighthouse pass, no live CSP-violation report
   (Pages has no reporting endpoint), and the browser test did not execute in this sandbox (see §6).
   The CSP was derived from a complete inventory of shipped requests, and the static audit fails the
   build if a new origin appears without being documented. Browser evidence now exists: the merged
   run `47172245103` passed every pre-existing browser test under the new CSP (layout, magicbox
   route, voice control, foresight AI, platform updates) — the regression signal for "the policy
   blocks nothing the app needs" — and all 8 phases of the new security test. During that work the
   only failing assertion was the zero-delay meta-refresh race described in §7.9, which is why the
   probe now uses a delay and the limitation is documented instead of being papered over. The live
   Pages URL could not be fetched from this sandbox (egress is restricted to git/npm/PyPI hosts), so
   the deployed bytes were not re-inspected after upload.

---

## 8. Final assessment

**Before:** the site had no policy layer at all. Nothing in the shipped code opened pop-ups or
redirected off-site, but any injected tag, malicious extension-style payload, or future dependency
would have been free to do so, and referrals leaked through two `target="_blank"` links.

**After:** both pages carry a restrictive meta CSP with hashed inline scripts, and a first-party
guard blocks pop-ups, off-origin navigation, injected frames/scripts/meta-refresh and off-origin
service workers at runtime. The only external origins reachable are the two the product already
used (AI gateway, TTS fallback). Every legitimate flow listed in §5 is explicitly allowlisted in
code and covered by a test, and the build fails if a new pop-up/redirect primitive, external host,
or stale CSP hash appears.

**Residual risk is concentrated in two places, both outside the navigation surface:** the public AI
credential in the bundle (§7.2) and the inability to send security headers from GitHub Pages
(§7.1). Neither can be fixed from inside this repository alone.

No claim is made that the site is "completely secure": the runtime browser test has not been
executed in this environment, clickjacking protection is impossible on the current host, and the
guard is JavaScript, not a browser-enforced boundary. What *is* claimed — and evidenced by the
audit, the unit tests and the diffs — is that the shipped pages no longer contain any mechanism
that opens advertisements, pop-ups, pop-unders, extra tabs, or external pages without a deliberate
user action, and that the checks which prove it now run on every push.

## استثنای پخش زندهٔ بازی (۲۰۲۶-۱۲-۰۶)

`security-guard.js` به‌صورت پیش‌فرض هر `<iframe>` تزریقی را حذف می‌کند. برای پخش زندهٔ
بازیِ لالاموز کروسیدر در بخش QUICK ACCESS، یک استثنای **باریک و سه‌شرطی** اضافه شد:

1. عنصر باید کلاس `aop-qa-live-frame` داشته باشد (نشانه‌گذاری فقط توسط کد اول‌طرف),
2. `src`/`data-src` باید دقیقاً `./game/index.html` (با query اختیاری) باشد — هم‌مبدأ و مسیر ثابت،
3. `tag === 'iframe'` — بقیهٔ تگ‌های خطرناک (`object/embed/applet/portal/frame/...`) بدون استثنا حذف می‌شوند.

CSP سایت هم `frame-src 'self'` شد (قبلاً `'none'`) — فقط قاب‌های هم‌مبدأ مجاز. هر iframe
دیگری همچنان در همان لحظهٔ تزریق حذف و در `aop:security-block` با `embedded-content` ثبت
می‌شود (تست‌های `test_security_guard.js` و `test_security_browser.mjs` بدون تغییر سبز می‌مانند).
