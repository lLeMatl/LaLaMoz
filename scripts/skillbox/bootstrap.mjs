#!/usr/bin/env node
// آماده‌سازی محیط اجرای مهارت‌ها (بدون دست زدن به dependencyهای هیچ ریپویی):
//   node scripts/skillbox/bootstrap.mjs --check     → گزارش
//   node scripts/skillbox/bootstrap.mjs --repair    → ترمیم (inflate al2023 + استخراج chromium)
// نیازها: node ≥18، python3، puppeteer/puppeteer-core (در ریپوی میزبان یا skillbox)، chromium.
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";

const mode = process.argv.includes("--repair") ? "repair" : "check";
const ROOT = resolve(new URL(".", import.meta.url).pathname, "..", "..");

async function detectChromium() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return { path: process.env.CHROME_PATH, src: "env" };
  if (existsSync("/tmp/chromium")) return { path: "/tmp/chromium", src: "/tmp" };
  try {
    const { createRequire } = await import("node:module");
    let req;
    try { req = createRequire(join(ROOT, "package.json")); } catch { req = createRequire(import.meta.url); }
    let spart = null;
    try { spart = req("@sparticuz/chromium"); } catch {}
    if (spart && spart.executablePath) {
      const p = await spart.executablePath();
      if (p && existsSync(p)) return { path: p, src: "sparticuz" };
    }
  } catch {}
  return null;
}

async function repair() {
  const out = [];
  // al2023 libs
  if (!existsSync("/tmp/al2023/lib/libnspr4.so")) {
    try {
      const { createRequire } = await import("node:module");
      let req;
      try { req = createRequire(join(ROOT, "package.json")); } catch { req = createRequire(import.meta.url); }
      const { inflate } = req("@sparticuz/chromium");
      await inflate("/tmp/al2023");
      out.push("al2023 inflate: ok");
    } catch (e) { out.push("al2023 inflate: FAIL — " + e.message); }
  } else out.push("al2023: موجود");
  const c = await detectChromium();
  if (c) out.push(`chromium: ${c.path} (${c.src})`);
  else {
    try {
      const { createRequire } = await import("node:module");
      let req;
      try { req = createRequire(join(ROOT, "package.json")); } catch { req = createRequire(import.meta.url); }
      const spart = req("@sparticuz/chromium");
      const p = await spart.executablePath();
      out.push("chromium: " + p);
    } catch (e) { out.push("chromium: FAIL — " + e.message); }
  }
  return out;
}

const report = { node: process.version, python: null, puppeteer: null, chromium: null, al2023: null, problems: [] };
try {
  report.python = execFileSync("python3", ["--version"], { encoding: "utf8" }).trim();
} catch { report.problems.push("python3 پیدا نشد"); }

try {
  const { createRequire } = await import("node:module");
  let req;
  try { req = createRequire(join(ROOT, "package.json")); } catch { req = createRequire(import.meta.url); }
  for (const p of ["puppeteer", "puppeteer-core"]) { try { req.resolve(p); report.puppeteer = p; break; } catch {} }
  if (!report.puppeteer) report.problems.push("puppeteer/puppeteer-core نصب نیست");
} catch {}

report.al2023 = existsSync("/tmp/al2023/lib/libnspr4.so");
if (!report.al2023) report.problems.push("کتابخانه‌های al2023 نیست (--repair)");

const c = await detectChromium();
report.chromium = c ? c.path : null;
if (!report.chromium) report.problems.push("chromium نیست (--repair)");

if (mode === "repair") {
  console.log((await repair()).join("\n"));
  const c2 = await detectChromium();
  report.chromium = c2 ? c2.path : null;
  report.al2023 = existsSync("/tmp/al2023/lib/libnspr4.so");
  report.problems = report.problems.filter((p) => !(p.startsWith("chromium") && c2) && !(p.startsWith("کتابخانه") && report.al2023));
}

console.log(JSON.stringify(report, null, 2));
process.exit(report.problems.length ? 1 : 0);
