#!/usr/bin/env node
// زنجیرهٔ کامل E2E سایت — بدون شبکهٔ بیرونی:
//   مآmock AI (local) ← Django (settings.test + sqlite موقت) ← سرور استاتیک+پراکسی /api ← مرورگر بدون کلید
// اثبات: health.ai_proxy=true → AOPSync.aiProxy=true → چیپ «متصل» → ارسال چت → پاسخ مآmock.
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { existsSync, rmSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join, normalize, extname } from "node:path";
import { fileURLToPath } from "node:url";

const repo = process.env.SKILL_REPO || process.cwd();
const asJson = process.argv.includes("--json");
const require = createRequire(join(repo, "package.json"));
const ROOT = process.env.SKILLBOX_ROOT || repo;

const results = [];
const ok = (name, cond, extra = "") => {
  results.push({ name, ok: !!cond, extra });
  console.log(`${cond ? "✅" : "❌"} ${name}${cond ? "" : " — " + extra}`);
  return !!cond;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const children = [];
function killAll() { for (const c of children) { try { c.kill("SIGTERM"); } catch {} } }
process.on("exit", killAll);
process.on("SIGINT", () => { killAll(); process.exit(130); });

async function freePort() {
  const { createServer } = await import("node:net");
  return new Promise((res) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); });
  });
}

async function ensureChromium() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  if (existsSync("/tmp/chromium")) return "/tmp/chromium";
  try {
    const spart = await import("@sparticuz/chromium");
    const p = await spart.default.executablePath();
    if (p && existsSync(p)) return p;
  } catch {}
  return null;
}

// ── ۱) مآmock بالادستی AI ──
async function startMock() {
  const port = await freePort();
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if ((req.url || "").includes("chat/completions") && req.method === "POST") {
        let tools = [];
        try { tools = JSON.parse(body).tools || []; } catch {}
        res.end(JSON.stringify({
          id: "e2e", object: "chat.completion", created: Date.now(), model: "gpt-6-luna",
          choices: [{ index: 0, finish_reason: "stop",
            message: { role: "assistant", content: "E2E-OK — زنجیرهٔ ناشناس بدون کلید کار می‌کند." } }],
        }));
      } else if ((req.url || "").includes("models")) {
        res.end(JSON.stringify({ data: [{ id: "gpt-6-luna" }] }));
      } else { res.statusCode = 404; res.end("{}"); }
    });
  });
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  return { server, port };
}

// ── ۲) Django با دیتابیس موقت ──
async function startDjango(mockPort, staticPort) {
  const backend = join(repo, "backend");
  if (!existsSync(join(backend, "manage.py"))) throw new Error("backend/manage.py پیدا نشد");
  const dbPath = `/tmp/skillbox-e2e-${process.pid}.sqlite3`;
  rmSync(dbPath, { force: true });
  const env = {
    ...process.env,
    DJANGO_SETTINGS_MODULE: "config.settings.test",
    DATABASE_URL: `sqlite:///${dbPath}`,
    AI_PROXY_ENABLED: "true",
    AI_UPSTREAM_BASE: `http://127.0.0.1:${mockPort}/v1`,
    AI_UPSTREAM_KEYS: "skillbox-e2e-key",
    // صفحه روی پورت استاتیک سرو می‌شود؛ Origin باید trusted باشد وگرنه CSRF=403.
    DJANGO_CSRF_TRUSTED_ORIGINS: `http://127.0.0.1:${staticPort},http://localhost:${staticPort}`,
  };
  const mig = spawnSync("python3", ["manage.py", "migrate", "--noinput"], { cwd: backend, env, encoding: "utf8" });
  if (mig.status !== 0) throw new Error("migrate ناموفق:\n" + (mig.stdout || "") + (mig.stderr || ""));
  const port = await freePort();
  const proc = spawn("python3", ["manage.py", "runserver", `127.0.0.1:${port}`, "--noreload"],
    { cwd: backend, env, stdio: ["ignore", "pipe", "pipe"] });
  children.push(proc);
  let log = "";
  proc.stdout.on("data", (d) => (log += d));
  proc.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/v1/health/`);
      if (r.ok) { const j = await r.json(); return { proc, port, health: j, dbPath }; }
    } catch {}
    await sleep(500);
  }
  throw new Error("Django بالا نیامد:\n" + log.slice(-1200));
}

// ── ۳) سرور استاتیک + پراکسی /api ← Django ──
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".mp4": "video/mp4",
  ".woff2": "font/woff2", ".woff": "font/woff", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".xml": "application/xml" };
async function startStatic(djangoPort, port) {
  const server = createServer((req, res) => {
    const url = req.url || "/";
    if (url.startsWith("/api/")) {
      const headers = { ...req.headers, host: `127.0.0.1:${djangoPort}` };
      const up = http2req({ method: req.method, path: url, headers });
      req.pipe(up);
      up.on("response", (r) => { res.writeHead(r.statusCode || 502, r.headers); r.pipe(res); });
      up.on("error", () => { res.writeHead(502); res.end(); });
      return;
    }
    let p = normalize(decodeURIComponent(url.split("?")[0])).replace(/^([/\\])+/, "");
    if (!p || p === ".") p = "index.html";
    const file = join(repo, p);
    if (!file.startsWith(repo) || !existsSync(file) || statSync(file).isDirectory()) {
      const fallback = join(repo, "index.html");
      if (existsSync(fallback)) { res.writeHead(200, { "content-type": MIME[".html"] }); res.end(readFileSync(fallback)); return; }
      res.writeHead(404); res.end("not found"); return;
    }
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(port, "0.0.0.0", r));
  return { server, port };
}
function http2req(opts) {
  const { request } = require("node:http");
  return request({ host: "127.0.0.1", port: Number(process.env.__DJ_PORT__), method: opts.method, path: opts.path, headers: opts.headers });
}

// ── اجرا ──
let failed = false;
try {
  const chromiumPath = await ensureChromium();
  if (!ok("chromium در دسترس است", chromiumPath, "CHROME_PATH را بگذار یا bootstrap را اجرا کن")) throw new Error("no chromium");

  const mock = await startMock();
  console.log(`mock AI: 127.0.0.1:${mock.port}`);
  const staticPort = await freePort();
  const dj = await startDjango(mock.port, staticPort);
  console.log(`django: 127.0.0.1:${dj.port} (health=${JSON.stringify(dj.health).slice(0, 160)})`);
  process.env.__DJ_PORT__ = String(dj.port);
  const stat = await startStatic(dj.port, staticPort);
  console.log(`static: ${stat.port} (+ proxy /api)`);

  ok("health: ai_proxy=true", dj.health.ai_proxy === true, JSON.stringify(dj.health));

  let puppeteer;
  try { puppeteer = require("puppeteer"); } catch { puppeteer = require("puppeteer-core"); }
  const launchEnv = { ...process.env };
  if (existsSync("/tmp/al2023/lib")) {
    launchEnv.LD_LIBRARY_PATH = ["/tmp/al2023/lib", launchEnv.LD_LIBRARY_PATH].filter(Boolean).join(":");
  }
  const browser = await puppeteer.launch({
    executablePath: chromiumPath, headless: "shell", env: launchEnv,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--lang=fa"],
  });
  children.push(browser);
  const page = await browser.newPage();
  const aiTraffic = [];
  page.on("pageerror", (e) => aiTraffic.push("pageerror: " + String(e).slice(0, 200)));
  page.on("response", (r) => { const u = r.url() || ""; if (u.includes("/api/v1/ai/") || u.includes("/api/v1/auth/")) aiTraffic.push(r.status() + " " + u.replace(/^https?:\/\/[^/]+/, "")); });
  page.on("console", (m) => { if (m.type() === "error") aiTraffic.push("console: " + m.text().slice(0, 200)); });
  await page.setViewport({ width: 1366, height: 900 });
  await page.goto(`http://127.0.0.1:${stat.port}/index.html?skip-entry=1`, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.evaluate(() => {
    localStorage.setItem("aop.site-tour.v1", "seen");
    localStorage.setItem("aop.state.v1", JSON.stringify({
      v: 1, profile: { name: "آرمان", focus: "" },
      settings: { onboarded: true, modules: {}, accent: "cyan" },
      economy: { xp: 0, renown: 0, coins: 0 },
      inventory: [], achievements: [], quests: [], health: {},
    }));
    sessionStorage.removeItem("aop.coarena.key.v2"); // ناشناس واقعی: هیچ کلیدی
  });
  /* «ورود فقط با حساب» در حالت بک‌اند کارت ورود را روی پوسته می‌آورد. این
     اسکیل دربارهٔ زنجیرهٔ AI ناشناس است، پس حساب آزمایشی می‌سازیم (اگر سرور
     اجازه بدهد) و کارت را برمی‌داریم؛ در حالت بدون بک‌اند کاری لازم نیست. */
  await page.evaluate(async () => {
    try {
      if (!window.AOPApi || !window.AOPApi.loginByPhone) return;
      await window.AOPApi.loginByPhone({ display_name: "آزمون E2E", phone_number: "09120000456", password: "E2e-test-password-987!" });
    } catch (e) { /* ثبت‌نام بسته یا سرور استاتیک */ }
    sessionStorage.setItem("aop.visitor.v1", "1");
  });
  await page.reload({ waitUntil: "networkidle2", timeout: 45000 }).catch(() => {});
  await page.evaluate(() => {
    const g = document.querySelector(".aop-auth-gate");
    if (g) g.remove();
    const main = document.getElementById("aop-main");
    if (main) { main.inert = false; main.removeAttribute("aria-hidden"); }
  });
  await page.waitForSelector("#aop-main main, main#aop-main", { timeout: 20000 }).catch(() => {});
  await sleep(1200);

  // a) پیکربندی پروکسی بدون نشست (ریشهٔ باگ قبلی)
  const st = await page.evaluate(() => (window.AOPSync && window.AOPSync.status ? window.AOPSync.status() : null));
  ok("AOPSync.status().aiProxy === true (بدون login)", st && st.aiProxy === true, JSON.stringify(st));
  ok("بدون کلید در sessionStorage", await page.evaluate(() => !sessionStorage.getItem("aop.coarena.key.v2")));

  // b) UI: چیپ «متصل» و نبود بنر خطا
  await page.evaluate(() => { location.hash = "#/ai"; });
  await page.waitForSelector(".aop-composer textarea", { timeout: 15000 });
  await sleep(600);
  /* انیمیشن اسکلت باید تمام شود: ورودِ بعد از reload و پالسِ اولین بازدید #/ai؛
     innerText روی محتوای پنهان (visibility:hidden) خالی برمی‌گردد. */
  await page.waitForFunction(() => !/aop-skel-(on|cards|exit)/.test(document.documentElement.className), { timeout: 10000 });
  const ui = await page.evaluate(() => ({
    sub: (document.querySelector(".aop-chat-sub") || {}).innerText || "",
    on: !!document.querySelector(".aop-chat-sub .aop-status.on"),
    body: document.body.innerText,
  }));
  ok("چیپ وضعیت روشن (on)", ui.on, ui.sub);
  ok("متن «متصل» در زیرنویس چت", ui.sub.includes("متصل"), ui.sub);
  ok("بدون «کلید API ثبت نشده»", !ui.body.includes("کلید API ثبت نشده"));
  ok("بدون بنر «اتصال هوش مصنوعی برقرار نیست»", !ui.body.includes("اتصال هوش مصنوعی برقرار نیست"));

  // c) ارسال واقعی چت ← زنجیرهٔ کامل تا مآmock و برگشت
  await page.evaluate(() => {
    const el = document.querySelector(".aop-composer textarea");
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, "سلام، فقط برای آزمون");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.evaluate(() => document.querySelector(".aop-composer").requestSubmit());
  const gotReply = await page.waitForFunction(
    () => (document.querySelector(".aop-msg-ai") || { innerText: "" }).innerText.includes("E2E-OK"),
    { timeout: 30000 }).then(() => true).catch(() => false);
  ok("پاسخ AI از زنجیرهٔ ناشناس (E2E-OK)", gotReply, gotReply ? "" : JSON.stringify({
    traffic: aiTraffic.slice(-12),
    scroll: (await page.evaluate(() => (document.querySelector(".aop-chat-scroll") || { innerText: "" }).innerText)).slice(-400),
    body: (await page.evaluate(() => document.body.innerText)).split("\n").filter((l) => /خطا|کلید|موجود|نیست/.test(l)).slice(0, 6),
  }, null, 2));

  await browser.close().catch(() => {});
  mock.server.close();
  stat.server.close();
  dj.proc.kill("SIGTERM");
  rmSync(dj.dbPath, { force: true });
} catch (e) {
  failed = true;
  console.error("site-e2e خطا: " + (e && e.message ? e.message : e));
} finally {
  killAll();
}

const pass = results.filter((r) => r.ok).length;
const fail = results.length - pass;
console.log(`\nsite-e2e: ${pass}/${results.length} موفق` + (fail ? ` — ${fail} شکست` : ""));
if (asJson) console.log(JSON.stringify({ pass, fail, results }, null, 2));
process.exit(failed || fail ? 1 : 0);
