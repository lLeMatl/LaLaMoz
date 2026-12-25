#!/usr/bin/env node
// ممیزی بصری: اگر ریپو scripts/visual_check.mjs دارد اجرا می‌کند؛
// وگرنه می‌تواند فایل همسان دیگری با --entry بگیرد. خروجی همان خروجی ابزار است.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const repo = process.env.SKILL_REPO || process.cwd();
const argv = process.argv.slice(2);
const asJson = argv.includes("--json");
const entryIdx = argv.indexOf("--entry");
const entry = entryIdx >= 0 ? argv[entryIdx + 1] : "scripts/visual_check.mjs";
const skip = new Set(["--json"]);
if (entryIdx >= 0) { skip.add(entryIdx); skip.add(entryIdx + 1); }
const extra = argv.filter((a, i) => !skip.has(i));

const path = join(repo, entry);
if (!existsSync(path)) {
  const msg = `ممیزی بصری در این ریپو تعریف نشده (${entry} پیدا نشد).`;
  console.log(asJson ? JSON.stringify({ status: "skip", message: msg }) : msg);
  process.exit(0);
}
const r = spawnSync(process.execPath, [path, ...extra], { cwd: repo, encoding: "utf8", env: process.env });
const out = (r.stdout || "") + (r.stderr || "");
if (asJson) console.log(JSON.stringify({ status: r.status === 0 ? "ok" : "fail", exit: r.status ?? 1, tail: out.split("\n").slice(-30).join("\n") }, null, 2));
else console.log(out);
process.exit(r.status ?? 1);
