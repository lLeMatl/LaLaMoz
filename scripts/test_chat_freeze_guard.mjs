#!/usr/bin/env node
/* نگهبان رگرسیون «قفل شدن صفحه هنگام باز کردن چت».
 *
 * چرا این تست: باگ گزارش‌شده این بود که کلیک روی Chat کل سایت را فریز می‌کرد.
 * علت ریشه‌ای (ثبت‌شده در QA-BACKLOG، ورودی ۲۰۲۶-۱۲-۰۶) حلقهٔ بی‌پایان
 * MutationObserver در ai-fast-chat.js بود که با هر paint دوباره خودش را
 * فعال می‌کرد و thread اصلی را می‌بست.
 *
 * این تست سه چیز را روی Chromium واقعی می‌سنجد:
 *   1) کادر چت واقعاً باز می‌شود (.aop-composer + .aop-chat-scroll).
 *   2) thread اصلی قفل نمی‌شود: بیشترین فاصلهٔ فریم (frame gap) زیر آستانه.
 *   3) تغییرات DOM در بازهٔ بازشدن از سقف منطقی عبور نمی‌کند (نشانهٔ حلقهٔ observer).
 *
 * بدون puppeteer/Chromium → SKIP صریح (هرگز PASS ساختگی). وضعیت‌ها فقط:
 * PASS / FAIL / SKIP(BLOCKED).
 *
 * اجرا:  node scripts/test_chat_freeze_guard.mjs [--url http://127.0.0.1:8000/index.html]
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2",
  ".mp4": "video/mp4", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml",
};

const argUrl = (() => {
  const index = process.argv.indexOf("--url");
  return index > 0 ? process.argv[index + 1] : "";
})();

async function loadPuppeteer() {
  const candidates = ["puppeteer", "puppeteer-core"];
  for (const spec of candidates) {
    try { const mod = await import(spec); return { mod: mod.default || mod, spec }; } catch { /* ادامه */ }
  }
  for (const base of ["/tmp/pwtest/package.json", "/tmp/package.json"]) {
    try {
      const { createRequire } = await import("node:module");
      const req = createRequire(base);
      return { mod: req("puppeteer-core"), spec: base };
    } catch { /* ادامه */ }
  }
  return null;
}

async function chromiumPath() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  if (existsSync("/tmp/chromium")) return "/tmp/chromium";
  return "";
}

function serve() {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      let rel = decodeURIComponent(url.pathname);
      if (rel.endsWith("/")) rel += "index.html";
      const abs = normalize(join(ROOT, rel));
      if (!abs.startsWith(normalize(ROOT + sep)) && abs !== normalize(ROOT)) { res.writeHead(403).end(); return; }
      const body = await readFile(abs);
      res.writeHead(200, { "Content-Type": MIME[extname(abs)] || "application/octet-stream" });
      res.end(body);
    } catch { res.writeHead(404).end("not found"); }
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

function report(status, detail, extra = {}) {
  console.log(JSON.stringify({ test: "chat-freeze-guard", status, detail, ...extra }, null, 2));
  process.exit(status === "PASS" ? 0 : status === "SKIP" ? 0 : 1);
}

const loaded = await loadPuppeteer();
if (!loaded) report("SKIP", "puppeteer/puppeteer-core نصب نیست", { reason: "BLOCKED" });
const exe = await chromiumPath();
if (!exe) report("SKIP", "Chromium در دسترس نیست (CHROME_PATH یا /tmp/chromium)", { reason: "BLOCKED" });

let server = null;
let base = argUrl;
if (!base) {
  server = await serve();
  base = `http://127.0.0.1:${server.address().port}/index.html`;
}

const args = ["--no-sandbox", "--disable-dev-shm-usage", "--font-render-hinting=none"];
const puppeteer = loaded.mod;
// کتابخانه‌های al2023 (اگر bootstrap اجرا شده باشد) برای اجرای Chromium در سندباکس
const libDir = existsSync("/tmp/al2023/lib/libnspr4.so") ? "/tmp/al2023/lib" : "";
const env = libDir ? { ...process.env, LD_LIBRARY_PATH: [libDir, process.env.LD_LIBRARY_PATH || ""].join(":") } : process.env;
let browser;
try {
  browser = await puppeteer.launch({ executablePath: exe, headless: "shell", args, env, timeout: 60000 });
} catch (error) {
  server?.close();
  report("SKIP", "مرورگر بالا نیامد: " + String(error.message).slice(0, 160), { reason: "BLOCKED" });
}

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error).slice(0, 200)));

  await page.goto(`${base}?skip-entry=1`, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.evaluate(() => {
    sessionStorage.setItem("aop.fs.skip", "1");
    localStorage.setItem("aop.site-tour.v1", "seen");
    localStorage.setItem("aop.state.v1", JSON.stringify({
      v: 1, profile: { name: "آرمان", focus: "" },
      settings: { onboarded: true, modules: {}, accent: "cyan" },
      economy: { xp: 0, renown: 0, coins: 0 },
      inventory: [], achievements: [], quests: [], health: {},
    }));
  });
  await page.reload({ waitUntil: "domcontentloaded", timeout: 45000 });
  await new Promise((resolve) => setTimeout(resolve, 2500));

  // بستن روپوش‌های آغازین (تمام‌صفحه / تور)
  for (let i = 0; i < 8; i += 1) {
    const clicked = await page.evaluate(() => {
      const options = ["ادامه بدون تمام‌صفحه", "بعداً", "فعلاً", "رد این بخش"];
      const button = [...document.querySelectorAll("button")]
        .find((candidate) => options.some((text) => candidate.innerText.includes(text))
          && candidate.getBoundingClientRect().width > 0);
      if (button) { button.click(); return true; }
      return false;
    });
    if (!clicked) break;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  const trigger = await page.evaluate(() => !!document.querySelector(".aop-ai-header-trigger"));
  if (!trigger) throw new Error("دکمهٔ چت در هدر پیدا نشد (منتظر .aop-ai-header-trigger)");

  // شمارش تغییرات DOM و سنجش frame gap هم‌زمان با کلیک
  await page.evaluate(() => {
    window.__maMutations = 0;
    window.__maObserver = new MutationObserver((records) => { window.__maMutations += records.length; });
    window.__maObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  const baseline = await page.evaluate(() => window.__maMutations);

  const measure = page.evaluate(() => new Promise((resolve) => {
    const gaps = [];
    let last = performance.now();
    let frames = 0;
    const timeout = setTimeout(() => resolve({ gaps, frames, stalled: true }), 6000);
    const tick = () => {
      const now = performance.now();
      gaps.push(now - last);
      last = now;
      frames += 1;
      if (frames < 60) requestAnimationFrame(tick);
      else { clearTimeout(timeout); resolve({ gaps, frames, stalled: false }); }
    };
    requestAnimationFrame(tick);
  }));

  await page.evaluate(() => document.querySelector(".aop-ai-header-trigger").click());
  const result = await measure;
  await new Promise((resolve) => setTimeout(resolve, 800));

  const opened = await page.evaluate(() => ({
    composer: !!document.querySelector(".aop-composer textarea"),
    scroll: !!document.querySelector(".aop-chat-scroll"),
    hash: location.hash,
    mutations: window.__maMutations,
    gateVisible: !!document.querySelector(".aop-fs-btn"),
  }));

  const worstGap = Math.round(Math.max(...result.gaps));
  const mutations = opened.mutations - baseline;

  // آستانه‌ها: قبلاً قفل کامل = gap بی‌نهایت/چند ثانیه. حلقهٔ observer = هزاران mutation.
  const problems = [];
  if (!opened.composer || !opened.scroll) problems.push("کادر چت باز نشد");
  if (result.stalled || worstGap > 1500) problems.push(`thread اصلی قفل شد (worst frame gap ${worstGap}ms)`);
  if (mutations > 3000) problems.push(`تغییرات DOM بیش از سقف (${mutations}) — نشانهٔ حلقهٔ MutationObserver`);
  if (errors.length) problems.push(`خطای صفحه: ${errors[0]}`);

  await page.screenshot({ path: "/tmp/reports/chat-freeze-guard.png" }).catch(() => {});
  const detail = {
    url: base, worstFrameGapMs: worstGap, frames: result.frames, domMutationsDuringClick: mutations,
    chatOpened: opened.composer && opened.scroll, hashAfterClick: opened.hash,
    fullscreenGateStillVisible: opened.gateVisible, pageErrors: errors.slice(0, 3),
    thresholds: { worstFrameGapMs: 1500, domMutations: 3000 },
  };
  if (problems.length) report("FAIL", problems.join(" | "), detail);
  report("PASS", "باز کردن چت بدون قفل thread و بدون حلقهٔ observer", detail);
} catch (error) {
  report("FAIL", String(error.message).slice(0, 300));
} finally {
  await browser.close().catch(() => {});
  server?.close();
}
