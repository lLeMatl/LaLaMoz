#!/usr/bin/env node
/**
 * محیط بررسی بصری محلی LaLaMoz — رندر واقعی + اسکرین‌شات + اندازه‌گیری هندسه.
 *
 * راه‌اندازی (بدون build، بدون وابستگیِ ثبت‌شده در مخزن — فقط dev محلی):
 *   npm install --no-save --no-audit --no-fund puppeteer-core@23 @sparticuz/chromium
 *   node scripts/visual_check.mjs
 *
 * خروجی:
 *   visual-shots/<W>x<H>__<screen>.png   — اسکرین‌شات برای بازبینی چشمی
 *   visual-shots/report.json             — اندازه‌گیری‌های هندسی + نقض‌ها
 *   خلاصهٔ کنسول + exit code: ۱ اگر نقض سخت باشد
 *
 * نکته: باینری @sparticuz/chromium روی این سیستم به کتابخانه‌های al2023 نیاز
 * دارد (extract دستی al2023.tar.br + LD_LIBRARY_PATH) — همین‌جا انجام می‌شود.
 * ویدئوی H.264 در این باینری ممکن است decode نشود (بدون کدک اختصاصی)؛ پخش
 * واقعی ویدئو در CI (chrome-headless-shell) پوشش داده می‌شود، اینجا چیدمان.
 */
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "visual-shots");

const VIEWPORTS = [
  { name: "390x844", width: 390, height: 844 },   // گوشی عمودی
  { name: "844x390", width: 844, height: 390 },   // گوشی افقی (تمام‌صفحه)
  { name: "1440x900", width: 1440, height: 900 }, // دسکتاپ
];
const SCREENS = [
  "welcome", "gender", "age", "height", "weight", "activity", "goal",
  "pace", "target", "diet", "work", "mind", "rest", "habits", "social",
  "name", "done",
];

const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg",
  ".svg": "image/svg+xml", ".woff": "font/woff", ".woff2": "font/woff2",
  ".ttf": "font/ttf", ".mp4": "video/mp4", ".webp": "image/webp",
  ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8",
};

function startServer() {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      let p = decodeURIComponent(url.pathname);
      if (p.endsWith("/")) p += "index.html";
      const file = path.join(ROOT, p);
      if (!file.startsWith(ROOT + path.sep) && file !== ROOT) {
        res.writeHead(403); res.end("forbidden"); return;
      }
      const data = await readFile(file);
      res.writeHead(200, {
        "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
        "Cache-Control": "no-store",
      });
      res.end(data);
    } catch {
      res.writeHead(404); res.end("not found");
    }
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function launchBrowser() {
  const { default: chromium } = await import("@sparticuz/chromium");
  const puppeteer = await import("puppeteer-core");
  // کتابخانه‌های al2023 (فقط روی سیستم‌های غیر-AL2023 دستی extract می‌شوند)
  const binDir = path.join(ROOT, "node_modules", "@sparticuz", "chromium", "bin");
  const al2023 = path.join("/tmp", "al2023");
  if (!existsSync(path.join(al2023, "lib", "libnspr4.so"))) {
    const { inflate } = await import("@sparticuz/chromium");
    await inflate(path.join(binDir, "al2023.tar.br"));
  }
  const executablePath = await chromium.executablePath();
  return puppeteer.launch({
    args: [...chromium.args, "--no-sandbox"],
    executablePath,
    headless: "shell",
    env: { ...process.env, LD_LIBRARY_PATH: [al2023 + "/lib", process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") },
  });
}

/** اندازه‌گیری‌های هندسی داخل رندر واقعی — هر آنچه report.json نامش را می‌برد. */
function measurePage(screenName) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const active = document.querySelector("#screens .screen.active");
  const app = document.getElementById("app");
  const screens = document.getElementById("screens");
  const out = {
    screen: active ? active.dataset.screen : null,
    fit: app ? app.getAttribute("data-fit") : null,
    viewport: { w: vw, h: vh },
    violations: [],
    warnings: [],
    metrics: {},
  };
  const viol = (code, detail) => out.violations.push({ code, ...detail });
  const warn = (code, detail) => out.warnings.push({ code, ...detail });
  if (!active || active.dataset.screen !== screenName) {
    viol("wrong-screen", { expected: screenName, got: active ? active.dataset.screen : null });
    return out;
  }
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height) };
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.display !== "none" && cs.visibility !== "hidden" && Number(cs.opacity) > 0.01;
  };

  // ۱) overflow محتوا (فقط وقتی اسکرولِ واقعی نیست = overflow پنهانِ بریده)
  const scrollable = screens.classList.contains("is-long") || getComputedStyle(screens).overflowY === "auto";
  if (active.scrollHeight > active.clientHeight + 2 && !scrollable) {
    viol("clipped-content", { scrollH: active.scrollHeight, clientH: active.clientHeight });
  }
  if (screens.scrollHeight > screens.clientHeight + 2 && !scrollable) {
    viol("clipped-screens", { scrollH: screens.scrollHeight, clientH: screens.clientHeight });
  }
  // المان‌های بیرون از viewport (راست/چپ/پایین) — فقط اگر واقعاً رندر شوند:
  // اگر والدِ overflow:hidden/:auto داشته باشد و المان داخل جعبهٔ او باشد، بریده شده و نامرئی است
  // (مثلاً tickهای خط‌کش افقی داخل .scale-rail)؛ خودِ والدِ بزرگ اگر از viewport بیرون زده باشد جداگانه ثبت می‌شود.
  const hasClippingAncestor = (el) => {
    let p = el.parentElement;
    while (p && p !== active && p !== document.body) {
      const o = getComputedStyle(p);
      if (o.overflowX !== "visible" || o.overflowY !== "visible") return true;
      p = p.parentElement;
    }
    return false;
  };
  for (const el of active.querySelectorAll("*")) {
    if (!visible(el)) continue;
    if (el.closest(".sr-only") || el.classList.contains("sr-only")) continue;
    const r = el.getBoundingClientRect();
    if (r.bottom > vh + 1 || r.left < -1 || r.right > vw + 1) {
      if (!scrollable && !hasClippingAncestor(el)) {
        viol("out-of-viewport", {
          el: el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : ""),
          rect: { bottom: Math.round(r.bottom), right: Math.round(r.right), left: Math.round(r.left) },
        });
      }
    }
  }

  // ۲) تیتر و زیرعنوان + تعادل فضای آزاد (ریشهٔ شکایت «فضای خالی بی‌قاعده»)
  const title = active.querySelector(".q-title, h1:not(.sr-only)");
  const cta = active.querySelector(".cta-area");
  if (title && visible(title)) {
    const r = rect(title);
    out.metrics.title = r;
    out.metrics.titleTopGap = r.top;
    if (r.top < 4) viol("title-at-top", { top: r.top });
    if (cta && visible(cta)) {
      const c = cta.getBoundingClientRect();
      // آخرین محتوای غیر-CTA — خالی‌بودن زیرش = همان فضای ولِ قدیمی
      let last = null;
      for (const el of active.children) {
        if (el === cta || !visible(el) || el.classList.contains("sr-only")) continue;
        const b = el.getBoundingClientRect();
        if (!last || b.bottom > last.bottom) last = b;
      }
      const voidBelow = last ? Math.round(c.top - last.bottom) : 0;
      const header = document.getElementById("topbar");
      const aboveTitle = Math.round(r.top - (header && visible(header) ? header.getBoundingClientRect().bottom : 0));
      out.metrics.balance = { aboveTitle, voidBelowContent: voidBelow, ctaBottomGap: Math.round(vh - c.bottom) };
      if (screenName !== "height" && screenName !== "weight" && screenName !== "welcome") {
        const total = aboveTitle + voidBelow;
        if (total > 80 && voidBelow > 0.6 * total) {
          warn("space-dumped-below-content", { aboveTitle, voidBelowContent: voidBelow });
        }
        if (aboveTitle < 24 && voidBelow > 80) {
          warn("title-glued-top", { aboveTitle, voidBelowContent: voidBelow });
        }
      }
    }
  }
  const sub = active.querySelector(".q-sub");
  // phantom-pass: صفحهٔی که باید زیرعنوان داشته باشد و ندارد = نقض، نه «موردی برای بررسی نبود»
  const SUBLESS = new Set(["done", "welcome"]);
  if (!sub && !SUBLESS.has(screenName)) {
    viol("sub-missing", { screen: screenName });
  } else if (sub) {
    const r = sub.getBoundingClientRect();
    const cs = getComputedStyle(sub);
    out.metrics.sub = { display: cs.display, visible: visible(sub), top: Math.round(r.top), bottom: Math.round(r.bottom) };
    if (cs.display === "none" || !visible(sub)) viol("sub-hidden", { display: cs.display });
    else if (r.bottom > vh + 1 && !scrollable) viol("sub-out-of-viewport", { bottom: Math.round(r.bottom) });
  }

  // ۳) اهداف لمسی ≥44px و متن ≥12px
  const targets = active.querySelectorAll("button, [role=button], .opt, .chip, .pace-card, .goal-card, input, select, .icon-btn, .num");
  const small = [];
  for (const el of targets) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.height < 43.5 || r.width < 43.5) {
      small.push({ el: el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/)[0] : ""), w: Math.round(r.width), h: Math.round(r.height) });
    }
  }
  if (small.length) viol("target-under-44", { items: small.slice(0, 8) });
  const tiny = [];
  for (const el of active.querySelectorAll("*")) {
    if (!visible(el)) continue;
    if (el.children.length) continue; // فقط متن‌برگ
    if (!el.textContent.trim()) continue;
    const fs = parseFloat(getComputedStyle(el).fontSize);
    if (fs < 11.9) tiny.push({ el: el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/)[0] : ""), fs });
  }
  if (tiny.length) viol("font-under-12", { items: tiny.slice(0, 8) });

  // ۴) شمارندهٔ مرحله (برای مقایسهٔ عرض بین صفحه‌ها)
  const counter = document.getElementById("stepCount");
  if (counter) {
    const r = counter.getBoundingClientRect();
    out.metrics.stepCount = { w: Math.round(r.width), h: Math.round(r.height), text: counter.textContent };
  }

  // ۵) صفحهٔ ویدئو: مشکی، ویدئو مرکز، هیچ المان دیده‌شدهٔ اضافه
  if (screenName === "done") {
    const sec = active;
    const bg = getComputedStyle(sec).backgroundColor;
    const video = document.getElementById("onboardingVideo");
    out.metrics.done = { bg, video: video ? rect(video) : null };
    if (bg !== "rgb(0, 0, 0)") viol("done-not-black", { bg });
    if (video) {
      const r = video.getBoundingClientRect();
      const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
      if (Math.abs(cx - vw / 2) > 8 || Math.abs(cy - vh / 2) > 8) {
        viol("done-video-not-centered", { centerX: Math.round(cx), centerY: Math.round(cy), vw, vh });
      }
    } else viol("done-no-video", {});
    // هیچ دکمه/متن دیده‌شده‌ای جز ویدئو و پنل پشتیبانِ مخفی نباید باشد
    for (const el of active.querySelectorAll("button, p, h1, h2, span")) {
      if (!visible(el)) continue;
      if (el.closest("#doneFallback")) continue; // مخفی است
      if (el.classList.contains("sr-only")) continue;
      viol("done-visible-chrome", { el: el.tagName.toLowerCase() + (el.id ? "#" + el.id : "." + String(el.className).split(/\s+/)[0]) });
    }
  }
  return out;
}

async function main() {
  const onlyScreens = process.argv.includes("--screens")
    ? process.argv[process.argv.indexOf("--screens") + 1].split(",")
    : SCREENS;
  const onlyViewports = process.argv.includes("--viewports")
    ? process.argv[process.argv.indexOf("--viewports") + 1].split(",")
    : VIEWPORTS.map((v) => v.name);

  if (!existsSync(path.join(ROOT, "node_modules", "puppeteer-core"))) {
    console.error("پیش‌نیاز نصب نیست:\n  npm install --no-save --no-audit --no-fund puppeteer-core@23 @sparticuz/chromium");
    process.exit(2);
  }
  await mkdir(OUT_DIR, { recursive: true });
  const server = await startServer();
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const browser = await launchBrowser();
  const report = {
    generated: new Date().toISOString(),
    meta: { ua: await browser.version(), node: process.version, platform: process.platform },
    base,
    viewports: [],
    summary: { violations: 0, warnings: 0, shots: 0 },
  };
  const pageErrors = [];

  try {
    for (const vp of VIEWPORTS.filter((v) => onlyViewports.includes(v.name))) {
      const page = await browser.newPage();
      await page.setViewport({ width: vp.width, height: vp.height, deviceScaleFactor: 1 });
      page.on("pageerror", (e) => pageErrors.push(`${vp.name}: ${e.message}`));
      const vpReport = { viewport: vp.name, screens: [] };
      for (const name of onlyScreens) {
        // ts= بارگذاری کامل می‌دهد (وگرنه تغییر فقط hash = همان سند، بدون اجرای دوبارهٔ boot)
        await page.goto(`${base}/aop-entry.html?ts=${Date.now()}#step=${name}&demo=1`, { waitUntil: "load", timeout: 20000 });
        // دروازهٔ تمام‌صفحه در رندر محلی همیشه باز می‌شود — یک‌بار «ادامه بدون تمام‌صفحه»
        // می‌زنیم (sessionStorage همان تب را نگه می‌دارد و بارگذاری‌های بعدی خودکار عبور می‌کنند)
        await page.evaluate(() => { const s = document.getElementById("aop-fullscreen-skip"); if (s) s.click(); });
        await page.evaluate(() => document.fonts && document.fonts.ready);
        // تصویرهای داخل صفحهٔ فعال (تا refit انجام شود)
        await page.evaluate(async () => {
          const imgs = [...document.querySelectorAll(".screen.active img")];
          await Promise.all(imgs.map((i) => i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 1500); })));
        });
        // نشستِ fit: زنجیرهٔ نشستِ اپ (600ms بعد از آخرین trigger) باید اجرا شود؛
        // زودتر اندازه بگیریم = حالت میانیِ fit3 با فشردگی بی‌دلیل.
        await new Promise((r) => setTimeout(r, 1600));
        const m = await page.evaluate(measurePage, name);
        const shot = path.join(OUT_DIR, `${vp.name}__${name}.png`);
        await page.screenshot({ path: shot });
        report.summary.shots++;
        vpReport.screens.push(m);
        report.summary.violations += m.violations.length;
        report.summary.warnings += m.warnings.length;
        const flag = m.violations.length ? "❌" : m.warnings.length ? "⚠️" : "✅";
        console.log(`${flag} ${vp.name} / ${name}  fit=${m.fit ?? "-"}  v=${m.violations.length} w=${m.warnings.length}`);
        for (const v of m.violations) console.log(`     - ${v.code} ${JSON.stringify(v).slice(0, 160)}`);
      }
      report.viewports.push(vpReport);
      await page.close();
    }
    if (pageErrors.length) report.pageErrors = pageErrors;
    await writeFile(path.join(OUT_DIR, "report.json"), JSON.stringify(report, null, 2));
    console.log(`\nshots: ${report.summary.shots} → visual-shots/ | violations: ${report.summary.violations} | warnings: ${report.summary.warnings}`);
    if (pageErrors.length) console.log("PAGE ERRORS:", pageErrors.join(" | "));
    process.exitCode = report.summary.violations > 0 || pageErrors.length > 0 ? 1 : 0;
  } finally {
    await browser.close().catch(() => {});
    server.close();
  }
}

main().catch((e) => { console.error(e); process.exit(2); });
