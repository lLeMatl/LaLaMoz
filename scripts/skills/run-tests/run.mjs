#!/usr/bin/env node
// اجرای تست‌های ریپوی میزبان با تشخیص خودکار الگو:
//   1) scripts/run_tests.sh | scripts/run-tests.sh
//   2) package.json با scripts.test
//   3) node --test روی scripts/test_*.{mjs,js} (الگوی همین ریپو)
//   4) Django: manage.py یا backend/manage.py (settings.test در صورت وجود)
// فیلتر: --only <substring> → --test-name-pattern / django -k.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const repo = process.env.SKILL_REPO || process.cwd();
const argv = process.argv.slice(2);
const onlyIdx = argv.indexOf("--only");
const only = onlyIdx >= 0 ? argv[onlyIdx + 1] : null;
const asJson = argv.includes("--json");

function run(cmd, args, cwd = repo, env = {}) {
  const r = spawnSync(cmd, args, { cwd, env: { ...process.env, ...env }, encoding: "utf8" });
  return { code: r.status ?? 1, out: (r.stdout || "") + (r.stderr || "") };
}

const sh = ["scripts/run_tests.sh", "scripts/run-tests.sh", "run_tests.sh", "run-tests.sh"]
  .map((p) => join(repo, p)).find(existsSync);
const pkgPath = join(repo, "package.json");
const manageRoot = join(repo, "manage.py");
const manageBack = join(repo, "backend", "manage.py");

let result = null;
let strategy = null;

if (sh) {
  strategy = sh.slice(repo.length + 1);
  result = run("bash", [sh, ...(only ? [only] : [])]);
} else if (existsSync(pkgPath)) {
  let pkg = {};
  try { pkg = JSON.parse(readFileSync(pkgPath, "utf8")); } catch {}
  if (pkg.scripts && pkg.scripts.test) {
    strategy = "npm test";
    result = run(process.platform === "win32" ? "npm.cmd" : "npm", ["test", "--", ...(only ? [only] : [])]);
  }
}
if (!result) {
  const scriptsDir = join(repo, "scripts");
  if (existsSync(scriptsDir)) {
    const files = readdirSync(scriptsDir)
      .filter((f) => /^test_.+\.(mjs|js)$/.test(f))
      .sort()
      .map((f) => join("scripts", f));
    if (files.length) {
      strategy = `node --test (${files.length} فایل)`;
      const args = [];
      if (only) args.push(`--test-name-pattern=${only}`);
      args.push(...files);
      result = run(process.execPath, args);
    }
  }
}
if (!result) {
  const manage = existsSync(manageRoot) ? manageRoot : existsSync(manageBack) ? manageBack : null;
  if (manage) {
    const cwd = manage === manageBack ? join(repo, "backend") : repo;
    const testPy = join(cwd, "config", "settings", "test.py");
    strategy = "django test" + (existsSync(testPy) ? " (settings.test)" : "");
    const env = existsSync(testPy) ? { DJANGO_SETTINGS_MODULE: "config.settings.test" } : {};
    result = run(process.execPath, [manage, "test", ...(only ? ["-k", only] : [])], cwd, env);
  }
}
if (!result) {
  console.error("الگوی تستی در این ریپو پیدا نشد (run_tests.sh / npm test / node --test / manage.py).");
  process.exit(2);
}

const failMatch = result.out.match(/# fail (\d+)/);
const passMatch = result.out.match(/# pass (\d+)/);
const summary = { strategy, exit: result.code,
  pass: passMatch ? Number(passMatch[1]) : null,
  fail: failMatch ? Number(failMatch[1]) : null };
if (asJson) {
  console.log(JSON.stringify({ ...summary, tail: result.out.split("\n").slice(-30).join("\n") }, null, 2));
} else {
  console.log(`استراتژی: ${strategy} — exit=${result.code}` +
    (summary.pass != null ? ` pass=${summary.pass} fail=${summary.fail}` : ""));
  console.log(result.out.split("\n").slice(-40).join("\n"));
}
process.exit(result.code);
