#!/usr/bin/env node
// یادداشت انتشار: commitهای اخیر ریپوی میزبان → پیش‌نویس فارسی گروه‌بندی‌شده.
import { spawnSync } from "node:child_process";

const repo = process.env.SKILL_REPO || process.cwd();
const argv = process.argv.slice(2);
const get = (flag, dflt) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : dflt; };
const since = get("--since", null);
const limit = Number(get("--limit", "20")) || 20;
const asJson = argv.includes("--json");

const args = ["log", `-${limit}`, "--no-merges", "--format=%h\t%s"];
if (since) args.push(`${since}..HEAD`);
const r = spawnSync("git", args, { cwd: repo, encoding: "utf8" });
if (r.status !== 0) { console.error("git log ناموفق: " + (r.stderr || "")); process.exit(2); }

const rows = r.stdout.split("\n").filter(Boolean).map((l) => {
  const [hash, ...rest] = l.split("\t");
  return { hash, subject: rest.join("\t") };
});
const groups = { fix: [], feat: [], chore: [], docs: [], other: [] };
for (const c of rows) {
  const m = c.subject.match(/^(fix|feat|chore|docs|test|refactor|perf|style)(\(.*?\))?!\s*:\s*(.*)$/);
  if (m) groups[m[1] === "test" || m[1] === "refactor" || m[1] === "perf" ? "chore" : m[1]].push(c);
  else groups.other.push(c);
}
const fa = { fix: "رفع اشکال", feat: "قابلیت جدید", chore: "نگهداری", docs: "مستندات", other: "سایر" };
const out = { repo, since: since || `${limit} commit اخیر`, sections: [] };
for (const key of ["feat", "fix", "chore", "docs", "other"]) {
  if (groups[key].length) out.sections.push({ title: fa[key], commits: groups[key] });
}
if (asJson) console.log(JSON.stringify(out, null, 2));
else {
  console.log(`# یادداشت انتشار — ${out.since}`);
  for (const s of out.sections) {
    console.log(`\n## ${s.title}`);
    for (const c of s.commits) console.log(`- ${c.subject} (${c.hash})`);
  }
}
