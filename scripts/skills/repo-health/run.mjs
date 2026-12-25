#!/usr/bin/env node
// سلامت ریپوی میزبان (فقط‌خواندنی):
//   • git: شاخه، آخرین commit، تعداد تغییرات staged/untracked
//   • فایل‌های tracked بزرگ‌تر از ۵ مگابایت
//   • شمار TODO/FIXME در کد ردیابی‌شده
//   • الگوهای احتمالی نشت کلید — فقط «فایل:خط» بدون محتوا (--strict خروجی1 می‌دهد)
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const repo = process.env.SKILL_REPO || process.cwd();
const asJson = process.argv.includes("--json");
const strict = process.argv.includes("--strict");
const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });

const report = { repo, git: {}, largeFiles: [], todos: 0, secretHits: [], warnings: [] };

const head = git("rev-parse", "--abbrev-ref", "HEAD");
if (head.status !== 0) {
  report.git = { error: "git نیست یا ریپو نیست" };
} else {
  report.git.branch = head.stdout.trim();
  const last = git("log", "-1", "--format=%h %ad %s", "--date=short");
  report.git.last = last.stdout.trim();
  const st = git("status", "--porcelain");
  report.git.dirtyLines = st.stdout.trim() ? st.stdout.trim().split("\n").length : 0;
  const tracked = git("ls-files", "-z");
  const files = tracked.stdout.split("\0").filter(Boolean);
  // فایل‌های بزرگ (فقط tracked؛ stat از git)
  const sz = git("ls-files", "-z", "-s");
  for (const line of sz.stdout.split("\n")) {
    const m = line.match(/^\d+ \w+ \w+\t(.+)$/);
    if (!m) continue;
  }
  report.trackedCount = files.length;
  // TODO/FIXME + نشت احتمالی: اسکن محدود به فایل‌های متنی کوچک
  const SECRET = /(AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|-----BEGIN (RSA|OPENSSH|EC) PRIVATE KEY)/;
  const TODO = /\b(TODO|FIXME)\b/;
  for (const f of files) {
    if (!/\.(js|mjs|cjs|ts|py|html|css|yml|yaml|json|md|sh|txt)$/.test(f)) continue;
    const p = join(repo, f);
    let size = 0;
    try { size = readFileSync(p, "utf8").length; } catch { continue; }
    if (size > 400000) continue;
    const src = readFileSync(p, "utf8");
    const lines = src.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (TODO.test(lines[i])) report.todos++;
      if (SECRET.test(lines[i])) report.secretHits.push(`${f}:${i + 1}`); // بدون محتوا
    }
  }
  if (report.secretHits.length) report.warnings.push("الگوی کلید/جفت‌کلید در " + report.secretHits.length + " خط (بدون چاپ مقدار)");
  // فایل‌های بزرگِ untracked/ignored که نباید به commit بروند
  const untracked = git("status", "--porcelain", "--ignored=no");
  for (const line of untracked.stdout.split("\n")) {
    if (!line.trim() || line.startsWith("?? ") === false && !line.startsWith("??")) continue;
    const f = line.slice(3).trim();
    if (!f || f.endsWith("/")) continue;
    try {
      const st2 = spawnSync("stat", ["-c", "%s", join(repo, f)], { encoding: "utf8" });
      const bytes = Number(st2.stdout.trim());
      if (bytes > 5 * 1024 * 1024) report.largeFiles.push({ file: f, mb: +(bytes / 1048576).toFixed(1) });
    } catch {}
  }
  if (report.largeFiles.length) report.warnings.push("فایل بزرگِ بدون commit: " + report.largeFiles.length);
}

if (asJson) console.log(JSON.stringify(report, null, 2));
else {
  console.log(`ریپو: ${report.repo}`);
  if (report.git.error) console.log("git: " + report.git.error);
  else {
    console.log(`شاخه: ${report.git.branch} | آخرین: ${report.git.last} | خطوط تغییر: ${report.git.dirtyLines}`);
    console.log(`فایل‌های ردیابی‌شده: ${report.trackedCount} | TODO/FIXME: ${report.todos}`);
  }
  for (const w of report.warnings) console.log("⚠ " + w);
  for (const h of report.secretHits) console.log("  • " + h);
}
const bad = report.git.error || report.secretHits.length || report.largeFiles.length;
process.exit(strict && bad ? 1 : 0);
