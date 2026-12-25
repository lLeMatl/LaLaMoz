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
Frontend connects via `assets/js/api-client.js`, `backend-sync.js`, `auth-gate.js` (Session + CSRF).
See `docs/backend/` for architecture, API, deployment, security and test reports.

## Hard constraints (violating these = broken deliverable)

1. **Never** open/modify/trace values from private keys. There is no key material in the bundle
   any more (the old `coa_…` literal was removed); a user's own key lives only in
   `sessionStorage` (`aop.coarena.key.v2`, via `assets/js/ai-key-store.js`) and the server key
   only in `AI_UPSTREAM_KEY`. Never print key literals into logs/diffs; verify by hash only.
2. **Never** touch `index-25-1.html` (excluded artifact). The unused `assets/data/workout.json`
   and the byte-identical `.json` twins of the workout datasets were deleted during the
   "ready for VPS" cleanup — the single shipped copy is `assets/data/workout-core.js`.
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

- Persian (fa-IR) RTL; Latin only for small `tech`/`latin` labels. No text under 12px,
  no touch target under 44px, no horizontal scroll down to 320px.
- One gap token per group; same relationship → same gap; padding ≥ the inner gaps;
  nothing within 4px of a frame edge; centre by ink, not by box.
- State belongs to the object (border/rail on the card), not to a floating dot or badge.
- Geometry is measured in a real render (headless Chromium + `getBoundingClientRect`),
  never estimated from screenshots. `prefers-reduced-motion` is honored.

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

## Publishing

- Current branch = session branch; `main` is published via PR only. Never push to `main` directly.
- No PR without explicit human approval; no merge of your own PR without explicit human word.
- After merge: verify Pages deploy AND VPS deploy (`deploy-vps.yml`, gated by `VPS_DEPLOY_ENABLED`),
  run field Lighthouse + real device/SR pass.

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
