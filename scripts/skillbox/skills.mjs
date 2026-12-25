// کشف و اعتبارسنجی «مهارت‌ها» (Skills) برای محیط محلی skillbox.
// منابع (به ترتیب اولویت هم‌نام، بعدی بازنویسی می‌کند):
//   1) <ریپوی میزبان>/scripts/skillbox/../../scripts/skills/*/skill.json  (built-in)
//   2) <ریپوی میزبان>/.skills/*/skill.json                                (هر ریپویی می‌تواند مهارت خودش را بیاورد)
// قرارداد skill.json:
//   { name, title, description, version, entry, accepts?[], needs?[] }
//   - name:    [a-z0-9-]+  (نام یکتا؛ در ریپوی میزبان روی هم‌نامِ built-in می‌نشیند)
//   - entry:   فایل نسبت به پوشهٔ خود مهارت (پیش‌فرض run.mjs)
//   - accepts: فهرست آرگومان‌های پشتیبانی‌شده (اسناد/اعتبارسنجی)
//   - needs:   نیازمندی‌های محیطی ['node'|'python'|'chromium'|'git']
import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

function readSkill(dir) {
  const file = join(dir, "skill.json");
  if (!existsSync(file)) return null;
  let raw;
  try { raw = JSON.parse(readFileSync(file, "utf8")); }
  catch (e) { throw new Error(`skill.json نامعتبر در ${file}: ${e.message}`); }
  if (!raw || typeof raw !== "object") throw new Error(`skill.json شیء نیست: ${file}`);
  const name = typeof raw.name === "string" && NAME_RE.test(raw.name) ? raw.name : null;
  if (!name) throw new Error(`name نامعتبر در ${file}`);
  const entry = typeof raw.entry === "string" && raw.entry ? raw.entry : "run.mjs";
  const entryPath = join(dir, entry);
  if (!existsSync(entryPath)) throw new Error(`entry پیدا نشد: ${entryPath}`);
  return {
    name,
    title: typeof raw.title === "string" ? raw.title : name,
    description: typeof raw.description === "string" ? raw.description : "",
    version: Number.isFinite(raw.version) ? raw.version : 1,
    entry: entryPath,
    accepts: Array.isArray(raw.accepts) ? raw.accepts.filter((x) => typeof x === "string") : [],
    needs: Array.isArray(raw.needs) ? raw.needs.filter((x) => typeof x === "string") : [],
    source: dir,
  };
}

function scanDir(root) {
  if (!existsSync(root)) return [];
  const out = [];
  for (const ent of readdirSync(root, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const s = readSkill(join(root, ent.name));
    if (s) out.push(s);
  }
  return out;
}

/**
 * کشف مهارت‌ها.
 * @param {{repo?: string, builtinRoot?: string}} opts
 *   repo: ریپوی میزبان (پیش‌فرض cwd) — `.skills/` آن خوانده می‌شود.
 *   builtinRoot: پوشهٔ مهارت‌های داخلی (پیش‌فرض: scripts/skills نسبت به این فایل).
 * @returns {Array} فهرست مهارت‌ها (built-in سپس repo؛ هم‌نام = repo برنده)
 */
export function discover(opts = {}) {
  const here = new URL(".", import.meta.url).pathname;
  const builtinRoot = opts.builtinRoot || resolve(here, "..", "skills");
  const repo = opts.repo ? resolve(opts.repo) : process.cwd();
  const builtins = scanDir(builtinRoot);
  const local = scanDir(join(repo, ".skills"));
  const byName = new Map();
  for (const s of builtins) byName.set(s.name, s);
  for (const s of local) byName.set(s.name, s);
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function getSkill(name, opts = {}) {
  const all = discover(opts);
  return all.find((s) => s.name === name) || null;
}

export function isRepo(path) {
  try { return statSync(resolve(path)).isDirectory(); } catch { return false; }
}
