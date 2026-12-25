# AGENTS.md — agent contract (display name: “LaLaMoz”)

For any agent (Arena, Claude Code, Cursor, …) working on this repository.
Human owner: armannia125-ship-it. Deployment: Django + PostgreSQL backend on a VPS
(Ubuntu 24.04), with GitHub Pages kept as a static/local fallback. Language: Persian (fa-IR), RTL.

## What this project is

The product’s display name is **LaLaMoz** (it shipped earlier as “-”, “Aldera”, and before that
“AOP — Arman of Polaris”) — a Persian, AI-assisted life/quest management app (fitness, workout,
goals). **The brand logo is removed**: no mark images in the UI (text wordmark only). Internal
identifiers keep the historical `AOP`/`aop-` prefix so storage keys and tests stay valid.
Two entry surfaces: `index.html` (dashboard) + `aop-entry.html` (onboarding).
The **frontend** has no build step, no framework tooling, and no new runtime dependencies;
it stays Vanilla HTML/CSS/JS (the bundled React app inside `app.js` is untouched).
The **backend** (`backend/`) is Django 5.2 + DRF + PostgreSQL, served by Gunicorn behind Nginx.
Frontend connects via `assets/js/api-client.js`, `backend-sync.js`, `account-sync.js` (Session + CSRF).

**Language rule (2026-12-08) — one policy, all surfaces.** Text replies, voice replies
(spoken and written), dictation targets and AI-generated content are **Persian (fa-IR) by
default**. Another language is used only when the user *explicitly* asks for the reply or the
conversation in that language; the language of the incoming message, an English word, or a
request to translate one phrase is **not** such a request. The single sources of truth are
`assets/js/reply-lang.js` (client: `window.AopReplyLang` / `AopLang`) and
`backend/apps/core/fa_policy.py` (server, injected into every proxied chat and the Arman
persona). Do not re-declare a per-file language table or a language `<select>`; call the
shared policy and keep the spoken language equal to the language of the reply text.
Tests: `node scripts/test_reply_language.mjs` (+ `scripts/test_voice_local.mjs`).

**Workout coach voice (2026-12-08).** In «ورزش با وزن بدن» the spoken guidance is a
Persian sentence whose *movement name is English* (`«تمرین بعدی. بخش اصلی. PLANK. سی ثانیه»`),
because that is how the movement names are written everywhere in the UI. Numbers/units in a
spoken cue are Persian **words** (a Latin name makes the engine read «۳۰» as “thirty”), and
`coachRuns()` splits the cue so the Latin name plays through the English voice while the rest
keeps the Persian voice (`tts.say(cue, {segments})`). The animation still starts on the first
`onstart`. Test: `node scripts/test_workout_voice_language.mjs`.
**Signing in requires an account** (2026-12-08): the dashboard shell asks for one through
`assets/js/auth-ui.js` when `/api/v1/auth/me/` says there is no session (it stays inert until the
session exists; a backend-less/static host is never locked). **Signup == onboarding**
(`aop-entry.html`): display name + mobile number + password → `POST /api/v1/auth/login-phone/`.
The password is hashed server-side and never saved in browser storage; phone + password select
an account, and a successful login updates its display name to the submitted name. There is no
one-time-code/SMS step or account chip. See `docs/backend/` for architecture, API, deployment,
security and test reports.

## Hard constraints (violating these = broken deliverable)

1. **Never** open/modify/trace values from private keys. There is no key material in the bundle
   any more (the old `coa_…` literal was removed); a user's own key lives only in
   `sessionStorage` (`aop.coarena.key.v2`, via `assets/js/ai-key-store.js`) and the server key
   only in `AI_UPSTREAM_KEY`. Never print key literals into logs/diffs; verify by hash only.
2. **Never** touch `index-25-1.html` (excluded artifact). The unused `assets/data/workout.json`
   and the byte-identical `.json` twins of the workout datasets were deleted during the
   "ready for VPS" cleanup — the single shipped copy is `assets/data/workout-core.js`
   (plans + exercises; part images are the files in `assets/images/parts/`). Exercise
   animations ship as `assets/data/workout-lottie/` (index + balanced shards); regenerate
   with `node scripts/perf_shard_workout_lottie.mjs` and bump `LOTTIE_DATA_VERSION` to the
   hash it prints. Do not re-inline images or re-merge the shards: see
   `docs/performance/load-speed.md`.
3. Frontend: no build tooling, no new frameworks, no new runtime dependencies.
   Backend deps live only in `backend/requirements.txt` (Django/DRF/psycopg/gunicorn/httpx/environ).
4. Relative asset paths only (`./assets/...`) — GitHub Pages subpath hosting.
   API calls are same-origin relative (`/api/v1/...`); never hardcode a backend host in the frontend.
5. Persian RTL + `lang="fa" dir="rtl"` preserved everywhere.
6. Business logic, storage keys (`aop.state.v1`), localStorage schema, workout algorithms,
   calculations, navigation destinations, state management: **do not change**.
   HTML/CSS/JS changes must be UI-only and demonstrably safe (see Definition of Done).
7. Never hide defects with `overflow: hidden`, or trade usability for appearance.
   Honor `prefers-reduced-motion`. WCAG 2.2 AA target.
8. Cache-bust `?v=N` must be bumped when CSS/JS assets change, or the CDN serves stale bytes.

## UI/UX work — design rules (no vendored skills)

External design skills were removed from this repo (they were vendored temporarily and are
not part of the product). `.claude/skills/` no longer exists; the helper stays but degrades:

```bash
python3 scripts/ux.py check     # deterministic pre-flight (exit 1 on FAIL) — still required
python3 scripts/ux.py doctor    # reports "no skills installed" and exits 0
python3 scripts/ux.py route "…" # prints the built-in rule summary instead of a skill list
```

Design without the skills, using these standing rules:

- **Loading = skeleton, not a blank page** (2026-12-09). Every screen starts as a
  skeleton *of itself* (header buttons + main cards at the measured geometry):
  `assets/css/skeleton.css` + `assets/js/skeleton.js`, the pre-paint shell inside
  `#root` in `index.html`, and `AOP.Skeleton.mark/release/template` for regions
  whose data arrives later (auth check, lazy chunks, workout data). Tokens only
  (theme-safe), `aria-hidden` geometry, one live sentence, `prefers-reduced-motion`
  honoured. Contract + limits: `docs/skeleton-loading.md`; test:
  `node scripts/test_skeleton.mjs`.
- Persian (fa-IR) RTL; Latin only for small `tech`/`latin` labels. No text under 12px,
  no touch target under 44px, no horizontal scroll down to 320px.
- One gap token per group; same relationship → same gap; padding ≥ the inner gaps;
  nothing within 4px of a frame edge; centre by ink, not by box.
- State belongs to the object (border/rail on the card), not to a floating dot or badge.
- Geometry is measured in a real render (headless Chromium + `getBoundingClientRect`),
  never estimated from screenshots. `prefers-reduced-motion` is honored.
- Bottom-anchored surfaces never hard-code the bottom navigation's height: they read
  `--aop-nav-h` (measured at runtime by `appearance.js` → `syncNavHeight`, CSS fallback
  64px below 1024px, 0 when the nav is hidden). The tabs wrap on a 320px phone
  (73px, not 58px), so a fixed `bottom: 84px`-style offset is always wrong somewhere.
  Verify with `node scripts/test_bottom_nav_overlap.mjs`, which hit-tests the paint
  order via `elementsFromPoint` — reading CSS `z-index` values is not evidence.
- `elementsFromPoint` proves *stack membership*, not tappability: a translucent sticky
  layer (`bg-void/92`) leaves the element underneath still in the list, so "is it in the
  stack?" is always green. A single `elementFromPoint` at one scroll offset is equally
  weak the other way — content passing under the header looks like a conflict.
  Reachability is therefore scroll geometry: the element's required shift
  (`bottom - navTop … top - headerBottom`) must intersect the summed scroll range of the
  root plus every scrollable ancestor, and the element must be shorter than the free band.
  `node scripts/test_ui_metrics.mjs` measures that (plus touch targets, ≥12px text,
  accessible names and clipped text) across all routes; it is proven sensitive by
  reconstructing the #247 bug (`nav` 560px + no bottom padding → 44 unreachable, exit 1).

Rules of engagement:
- Report WHAT was measured and WHAT changed; say explicitly what was not verified.
- Never design from memory when a real measurement is possible.

## Definition of Done for UI/UX changes

1. `python3 scripts/ux.py check` → exit 0 (warnings are tolerated, failures are not).
2. Entry inline scripts parse (`node --check`, also covered by `ux.py check`).
3. Relevant QA battery passes (Playwright harness in /tmp/aop-test when present; else keyboard + overflow probes): `qa-entry`, `qa-final-check`, `qa-workout-matrix`, `qa-keyboard`, `qa-keyboard2`, `qa-zoom-landscape`.
4. Protected regions verified by hash, never by eyeballing; excluded files show zero diff.
5. Screenshots before/after at 390×844 and 1280×800 (visual reference).
6. `?v=N` bumped or change documented as Pages-stale-risk.
7. Outstanding field work is tracked in `QA-BACKLOG.md` — do not claim production-readiness until its P0 items pass on real devices.

## Backend rules

- `AppState.data` is the single source of truth (the `aop.state.v1` document). Projection tables
  (`Quest`/`Goal`/`HealthDay`/`MindNode`/`MindEdge`) are **derived** — rebuild them only through
  `apps/appstate/services.py` in the same transaction; never edit projections directly.
- Do not change the frontend state schema or storage keys; the sync layer hydrates via the app's
  own `storage` event / `window.AOP.store`. Business logic in `app.js` stays untouched.
- Every query must be scoped to `request.user`; never accept a user id from the client.
- CSRF is enforced for unsafe methods even for anonymous (login/register). Keep it that way.
- AI keys live only in server env (`AI_UPSTREAM_KEY`); never put secrets in the frontend or repo.
- Migrations are additive; a deployment must never drop user data. `deploy/update.sh` backs up
  before migrate and rolls back code on health-check failure.
- Run `cd backend && python manage.py test apps` (real PostgreSQL via `dev_db.py` or CI service)
  plus `node --test scripts/test_api_client.mjs scripts/test_backend_sync.mjs` before claiming done.

## Local multi-agent runtime and prompt routing

The developer runtime combines the 9 engineering agents, all **21** `scripts/agents/roles.py` personas, and reusable auto-generated specialists. The local team also uses the Aroman/Api capability catalog: tools are actually executed only when implemented and allowed; unavailable provider/browser/MCP/media capabilities stay clearly disabled.

For every substantive code, API, architecture, security, QA, or documentation request in this repository, consult the local team before making changes and use its skills/tools where relevant:

```bash
python3 multi-agent/scripts/cli.py assist --task "<user's request>" --plan-only  # route/skills/tools without model or file changes
python3 multi-agent/scripts/cli.py assist --task "<user's request>"                 # real specialists; default is advisory only
python3 multi-agent/scripts/cli.py tools
python3 -m unittest discover -s multi-agent/tests -v
```

Do not use `--apply` unless the user explicitly authorizes edits by the local worker. It remains advisory by default; the session agent owns file changes and must run actual project tests. Never merge/publish from this local runtime without explicit human authorization. If credentials or network are blocked, report `BLOCKED`; never substitute mock as real agent work.

The primary model endpoint is `https://ahura.site/v1`, model `puta`; the key is `AI_API_KEY` from the environment/GitHub Secret only. `AI_BASE_URL` / `AI_MODEL` are explicit overrides. Optional `TAVILY_API_KEY` enables external web search. Keys are never printed or stored in repository files. Verify setup with `python3 multi-agent/scripts/cli.py doctor` (the report masks key values).

The separate lightweight CLI remains available for one-off roles:

```bash
python3 scripts/agents/run.py doctor
python3 scripts/agents/run.py roles
git diff | python3 scripts/agents/run.py run --role reviewer --stdin
python3 scripts/agents/test_agents.py
```

External-agent results are **advisory only**. The session agent still runs the real checks (`ux.py check`, QA battery, protected-region hashes) and owns every claim; unrun checks are reported as «not verified».

## Skill environment (`scripts/skillbox/`)

A stdlib-only local runner for **skills** — run tests/audits/E2E/health/release-notes
across *different repositories* with one CLI and one web UI (the local-browser-env
pattern, generalized):

```bash
node scripts/skillbox/run.mjs list                     # what is available
node scripts/skillbox/run.mjs run <skill> --repo <path> [-- args]
node scripts/skillbox/serve.mjs                        # local UI on 127.0.0.1:4173 (loopback + SameSite token)
node scripts/skillbox/bootstrap.mjs --check|--repair   # chromium/al2023 runtime
node scripts/test_skillbox.mjs                         # contracts (CI-wired)
```

Skills live in `scripts/skills/<name>/{skill.json,run.mjs}` (built-in) and
`<repo>/.skills/` (per-repo, overrides same name). Skills get `SKILL_REPO` and must
treat the target repo as **read-only** (only `scaffold` writes, and only into `.skills/`).
Built-ins: `run-tests`, `visual-audit`, `repo-health`, `release-notes`, `site-e2e`
(full anonymous-AI chain: mock upstream + Django + static proxy + headless browser).
New skill = `scaffold` + `skill.json` contract — no build tooling, no new dependencies.

## Publishing

- Current branch = session branch; `main` is published via PR only. Never push to `main` directly.
- No PR without explicit human approval; no merge of your own PR without explicit human word.
- After merge: verify Pages deploy AND VPS deploy (`deploy-vps.yml`, gated by `VPS_DEPLOY_ENABLED`),
  run field Lighthouse + real device/SR pass.

## Context economy (POLARIS)

- Compress long/repetitive tool output before it stays in context:
  `node scripts/skillbox/run.mjs run context-budget -- --compress <file>` — failure lines
  stay verbatim, the full original is archived under `.skills/capsules/` and retrievable
  with `--retrieve <sha> [--lines A-B]`. Stats are measured bytes only; never present
  them as model-token counts.
- Run independent reads/commands in parallel; do not re-read unchanged files or re-run
  commands that already succeeded; keep one short task ledger (objective, constraints,
  changed files, unresolved failures, next action).
- Token savings never outrank correctness, verification depth, or finishing the task.

## Honesty rules (non-negotiable)

- No fabricated runs, screenshots, or "tested" claims. If a check could not run, say so and why.
- Never print private-key material. Mask everything; hashes only.
- Degraded modes are declared, not hidden.

## Local voice vocabulary maintenance

Read `docs/voice-vocabulary.md` before changing UI labels, routes, or voice behavior.
Keep accessible labels meaningful, add only exact scoped aliases to
`assets/js/voice-vocabulary.js`, run `python3 scripts/update_voice_inventory.py`,
and commit the regenerated `assets/data/voice-inventory.json`. Run its `--check`
mode and all `scripts/test_voice_*.mjs` tests. The inventory is documentation,
not authorization to execute. Never add AI calls or silent write chains to voice
interpretation; preserve ambiguity selection and separate confirmation.
