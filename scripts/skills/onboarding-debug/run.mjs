#!/usr/bin/env node
/**
 * مهارت onboarding-debug: دیباگ چند-ایجنتی فرانت آنبوردینگ با کرومیوم محلی.
 * ۵ ایجنت تخصصی:
 *   1. copy-rtl              — متن فارسی، علامت سؤال تکراری (؟؟)، چسبندگی جملات، جهت پروگرس و سلکتورها
 *   2. css-floor             — کف فونت ۱۲px/0.75rem، انیمیشن rise بدون تغییر ارتفاع، فلکس ستونی pace در افقی
 *   3. flow-skip             — قرارداد سوالات اجباری/اختیاری، حذف name از SKIPPABLE، کارکرد رد کردن در pace/target/diet
 *   4. chromium-geometry     — بررسی واقعی fitScreen در کرومیوم (عدم قفل روی fit=3/is-long، پهنای #progress، تراز target/habits)
 *   5. chromium-interactions — بررسی عدم برخورد تیک .check با .pace-kg در همهٔ ابعاد، کلیک واقعی #btnSkip در pace و خط‌کش‌ها
 */
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";

const repo = resolve(process.env.SKILL_REPO || process.cwd());
const argv = process.argv.slice(2);
const asJson = argv.includes("--json");
const noBrowser = argv.includes("--no-browser");
const agentIdx = argv.indexOf("--agent");
const onlyAgent = agentIdx >= 0 ? argv[agentIdx + 1] : null;

const entryPath = join(repo, "aop-entry.html");
const cssPath = join(repo, "assets/css/onboarding.css");

if (!existsSync(entryPath) || !existsSync(cssPath)) {
  const msg = "صفحهٔ آنبوردینگ (aop-entry.html / assets/css/onboarding.css) در این ریپو وجود ندارد (SKIP).";
  console.log(asJson ? JSON.stringify({ status: "skip", message: msg }) : msg);
  process.exit(0);
}

const html = readFileSync(entryPath, "utf8");
const css = readFileSync(cssPath, "utf8");

const agents = [];
const record = (agent, title, checks) => {
  const failed = checks.filter((c) => !c.ok);
  agents.push({
    agent,
    title,
    status: failed.length === 0 ? "ok" : "fail",
    passed: checks.length - failed.length,
    failed: failed.length,
    checks,
  });
};

// ── Agent 1: copy-rtl ──
if (!onlyAgent || onlyAgent === "copy-rtl") {
  const checks = [];
  const dupQ = [...html.matchAll(/<h1[^>]*class="q-title"[^>]*>[^<]*؟\s*<span class="accent">؟<\/span>/g)];
  checks.push({
    id: "no-duplicate-question-marks",
    ok: dupQ.length === 0,
    detail: dupQ.length === 0 ? "هیچ تیتر با «؟؟» تکراری وجود ندارد" : `${dupQ.length} تیتر دارای «؟؟» تکراری است`,
  });

  const bodyConfirmSpaced = /list\.join\("، "\)\s*\+\s*"\.\s+برنامهٔ کالری/.test(html);
  checks.push({
    id: "body-confirm-punctuation",
    ok: bodyConfirmSpaced,
    detail: bodyConfirmSpaced ? "جملهٔ تأیید سن/قد/وزن با نقطه و فاصله جدا شده است" : "چسبندگی متن در showBodyConfirm",
  });

  const progressOriginLeft = /#progress\s+i::after\s*\{[^}]*transform-origin:\s*left\s+center/s.test(css);
  checks.push({
    id: "progress-ltr-transform-origin",
    ok: progressOriginLeft,
    detail: progressOriginLeft ? "جهت پرشدن #progress با چیدمان LTR هماهنگ است (left center)" : "ناسازگاری transform-origin در #progress",
  });

  const stalePhoneSelector = /\[data-screen="phone"\]/.test(css) || /\[data-screen="phone"\]/.test(html);
  checks.push({
    id: "no-stale-phone-selector",
    ok: !stalePhoneSelector,
    detail: !stalePhoneSelector ? "همهٔ سلکتورها به [data-screen=\"name\"] مهاجرت کرده‌اند" : "سلکتور قدیمی [data-screen=\"phone\"] جا مانده است",
  });

  record("copy-rtl", "ایجنت متن فارسی، نگارش و RTL", checks);
}

// ── Agent 2: css-floor ──
if (!onlyAgent || onlyAgent === "css-floor") {
  const checks = [];
  const badRem = [];
  for (const [label, txt] of [["aop-entry.html", html], ["onboarding.css", css]]) {
    for (const m of txt.matchAll(/font-size\s*:\s*(0?\.\d+)rem/g)) {
      if (parseFloat(m[1]) < 0.75) badRem.push(`${label}:${m[0]}`);
    }
    for (const m of txt.matchAll(/font-size\s*:\s*(\d+(?:\.\d+)?)px/g)) {
      if (parseFloat(m[1]) < 12) badRem.push(`${label}:${m[0]}`);
    }
  }
  checks.push({
    id: "font-floor-12px",
    ok: badRem.length === 0,
    detail: badRem.length === 0 ? "هیچ اندازهٔ قلمی زیر ۱۲px (0.75rem) نیست" : `قلم زیر ۱۲px: ${badRem.join(", ")}`,
  });

  const riseHasTranslate = /@keyframes\s+rise\s*\{[^}]*translateY\(/s.test(html);
  checks.push({
    id: "rise-no-vertical-shift",
    ok: !riseHasTranslate,
    detail: !riseHasTranslate ? "انیمیشن rise بدون translateY است و اندازه‌گیری fitScreen را منحرف نمی‌کند" : "translateY در @keyframes rise باعث سرریز کاذب می‌شود",
  });

  const landscapePaceRecoAuto = /@media\s*\(orientation:\s*landscape\)[\s\S]*?\.pace-card\s+\.reco-row\s*\{[^}]*flex:\s*0\s+0\s+auto/s.test(css);
  checks.push({
    id: "landscape-pace-reco-flex",
    ok: landscapePaceRecoAuto,
    detail: landscapePaceRecoAuto ? "در حالت افقی، .reco-row ارتفاع ۱۰۰٪ ستون را نمی‌بلعد" : "نقص flex: 0 0 100% روی .reco-row در حالت ستونی افقی",
  });

  const cacheBust = /onboarding\.css\?v=\d+/.test(html);
  checks.push({
    id: "onboarding-css-cache-bust",
    ok: cacheBust,
    detail: cacheBust ? "پارامتر کش‌باست onboarding.css?v= فعال است" : "پارامتر ?v= روی onboarding.css یافت نشد",
  });

  record("css-floor", "ایجنت کف فونت ۱۲px، انیمیشن و ساختار CSS", checks);
}

// ── Agent 3: flow-skip ──
if (!onlyAgent || onlyAgent === "flow-skip") {
  const checks = [];
  const skippableMatch = html.match(/const\s+SKIPPABLE\s*=\s*\{([^}]+)\}/);
  const skippableBody = skippableMatch ? skippableMatch[1] : "";
  const nameNotSkippable = Boolean(skippableMatch) && !/\bname\s*:/.test(skippableBody);
  checks.push({
    id: "mandatory-name-not-skippable",
    ok: nameNotSkippable,
    detail: nameNotSkippable ? "صفحهٔ الزامی حساب (name) در SKIPPABLE نیست" : "صفحهٔ حساب (name) به‌خطا در SKIPPABLE قرار دارد",
  });

  const paceSkipHandled = /btnSkip\.addEventListener\("click",\s*\(\)\s*=>\s*\{[\s\S]*?current\s*===\s*"pace"[\s\S]*?go\("target"\)/s.test(html);
  checks.push({
    id: "pace-skip-handler",
    ok: paceSkipHandled,
    detail: paceSkipHandled ? "دکمهٔ «رد این بخش» در مرحلهٔ سرعت (pace) به هدف وزن (target) می‌رود" : "کلیک روی #btnSkip در مرحلهٔ pace بی‌اثر است",
  });

  const dietSkipToAccount = /btnSkip\.addEventListener\("click",\s*\(\)\s*=>\s*\{[\s\S]*?current\s*===\s*"diet"[\s\S]*?else\s+go\("name"\)/s.test(html);
  checks.push({
    id: "diet-skip-preserves-account-step",
    ok: dietSkipToAccount,
    detail: dietSkipToAccount ? "رد شخصی‌سازی در diet کاربر بدون حساب را به مرحلهٔ الزامی name می‌فرستد" : "مسیر رد شخصی‌سازی در diet ناقص است",
  });

  record("flow-skip", "ایجنت جریان مراحل الزامی/اختیاری و دکمهٔ رد کردن", checks);
}

// ── Agent 4 & 5: Chromium Geometry & Interactions ──
async function runBrowserAgents() {
  if (noBrowser) return;
  const needGeo = !onlyAgent || onlyAgent === "chromium-geometry";
  const needInt = !onlyAgent || onlyAgent === "chromium-interactions";
  if (!needGeo && !needInt) return;

  let puppeteer;
  try {
    ({ default: puppeteer } = await import("puppeteer-core"));
  } catch {
    const msg = "puppeteer-core در محیط یافت نشد؛ بخش مرورگر رد شد.";
    if (needGeo) record("chromium-geometry", "ایجنت هندسه و fitScreen در کرومیوم", [{ id: "browser-avail", ok: true, detail: msg }]);
    if (needInt) record("chromium-interactions", "ایجنت تعامل و برخورد المان‌ها در کرومیوم", [{ id: "browser-avail", ok: true, detail: msg }]);
    return;
  }

  const chromePath = process.env.CHROME_PATH || (existsSync("/tmp/chromium") ? "/tmp/chromium" : null);
  if (!chromePath || !existsSync(chromePath)) {
    const msg = "باینری کرومیوم در /tmp/chromium یافت نشد؛ بخش مرورگر رد شد.";
    if (needGeo) record("chromium-geometry", "ایجنت هندسه و fitScreen در کرومیوم", [{ id: "browser-avail", ok: true, detail: msg }]);
    if (needInt) record("chromium-interactions", "ایجنت تعامل و برخورد المان‌ها در کرومیوم", [{ id: "browser-avail", ok: true, detail: msg }]);
    return;
  }

  const MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
    ".mp4": "video/mp4",
  };

  const server = createServer(async (req, res) => {
    try {
      const clean = decodeURIComponent((req.url || "/").split("?")[0]);
      const rel = clean === "/" ? "aop-entry.html" : clean.replace(/^\/+/, "");
      const filePath = join(repo, rel);
      const data = await readFile(filePath);
      res.writeHead(200, { "content-type": MIME[extname(filePath)] || "application/octet-stream" });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end("not found");
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: "new",
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  });

  try {
    const page = await browser.newPage();
    const screens = ["gender", "age", "height", "weight", "activity", "goal", "pace", "target", "diet", "work", "mind", "rest", "habits", "social", "name"];

    if (needGeo) {
      const geoChecks = [];
      for (const [w, h] of [[390, 844], [844, 390], [1440, 900], [320, 568]]) {
        await page.setViewport({ width: w, height: h });
        await page.goto(`${base}/aop-entry.html#step=gender&demo=1`, { waitUntil: "networkidle0" });
        const stats = await page.evaluate((stepList) => {
          const out = { longScreens: [], fit3OnRoomy: [], narrowProgress: [], nameSkipVisible: false };
          for (const sc of stepList) {
            location.hash = `#step=${sc}&demo=1`;
            initFromHash();
            fitScreen();
            const s = document.querySelector(".screen.active");
            const fit = Number(document.getElementById("app").dataset.fit || 0);
            if (s.classList.contains("is-long")) out.longScreens.push(sc);
            if ((window.innerWidth >= 390 && window.innerHeight >= 800) && fit >= 3) out.fit3OnRoomy.push(`${sc}(fit=${fit})`);
            const topbar = document.getElementById("topbar");
            const topbarVisible = topbar && !topbar.classList.contains("hidden") && getComputedStyle(topbar).display !== "none";
            if (topbarVisible) {
              const prog = document.getElementById("progress");
              const pw = prog ? prog.getBoundingClientRect().width : 0;
              const minPw = window.innerWidth <= 340 ? 44 : 80;
              if (pw < minPw) out.narrowProgress.push(`${sc}(${Math.round(pw)}px)`);
            }
            if (sc === "name") {
              const sk = document.getElementById("btnSkip");
              const cs = sk ? getComputedStyle(sk) : null;
              if (sk && !sk.classList.contains("hidden") && cs && cs.display !== "none") out.nameSkipVisible = true;
            }
          }
          return out;
        }, screens);

        geoChecks.push({
          id: `no-is-long-${w}x${h}`,
          ok: stats.longScreens.length === 0,
          detail: stats.longScreens.length === 0 ? `${w}×${h}: تمام ۱۵ مرحله بدون اسکرول جا شدند` : `${w}×${h}: اسکرول در ${stats.longScreens.join(", ")}`,
        });
        if (w >= 390 && h >= 800) {
          geoChecks.push({
            id: `no-false-fit3-${w}x${h}`,
            ok: stats.fit3OnRoomy.length === 0,
            detail: stats.fit3OnRoomy.length === 0 ? `${w}×${h}: هیچ صفحه‌ای به پلهٔ اضطراری fit=3 نیفتاده است` : `${w}×${h}: قفل روی fit=3 در ${stats.fit3OnRoomy.join(", ")}`,
          });
        }
        geoChecks.push({
          id: `progress-bar-width-${w}x${h}`,
          ok: stats.narrowProgress.length === 0,
          detail: stats.narrowProgress.length === 0 ? `${w}×${h}: نوار پیشرفت در تمام مراحل پهنای کافی دارد` : `${w}×${h}: فشردگی #progress در ${stats.narrowProgress.join(", ")}`,
        });
        geoChecks.push({
          id: `name-no-skip-${w}x${h}`,
          ok: !stats.nameSkipVisible,
          detail: !stats.nameSkipVisible ? `${w}×${h}: دکمهٔ رد کردن در صفحهٔ الزامی name پنهان است` : `${w}×${h}: دکمهٔ رد کردن در صفحهٔ name دیده می‌شود`,
        });
      }
      record("chromium-geometry", "ایجنت هندسه، نوار پیشرفت و fitScreen در کرومیوم محلی", geoChecks);
    }

    if (needInt) {
      const intChecks = [];
      for (const [w, h] of [[390, 844], [844, 390], [1440, 900]]) {
        await page.setViewport({ width: w, height: h });
        await page.goto(`${base}/aop-entry.html?vp=${w}x${h}#step=pace&demo=1`, { waitUntil: "networkidle0" });
        const paceAudit = await page.evaluate(() => {
          fitScreen();
          const card = document.querySelector(".pace-card.selected");
          if (!card) return { ok: false, reason: "no selected pace-card" };
          const rCard = card.getBoundingClientRect();
          const rCheck = card.querySelector(".check")?.getBoundingClientRect();
          const rKg = card.querySelector(".pace-kg")?.getBoundingClientRect();
          const rTxt = card.querySelector(".g-txt")?.getBoundingClientRect();
          const overlap = (a, b) => {
            if (!a || !b) return 0;
            const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
            const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
            return ix * iy;
          };
          const inside = (inner, outer) =>
            inner && outer &&
            inner.top >= outer.top - 1 &&
            inner.bottom <= outer.bottom + 1 &&
            inner.left >= outer.left - 1 &&
            inner.right <= outer.right + 1 &&
            inner.width > 10 && inner.height > 10;
          const ovCheckKg = overlap(rCheck, rKg);
          const ovCheckTxt = overlap(rCheck, rTxt);
          const kgInside = inside(rKg, rCard);
          const txtInside = inside(rTxt, rCard);
          return {
            ok: ovCheckKg === 0 && ovCheckTxt === 0 && kgInside && txtInside,
            ovCheckKg: Math.round(ovCheckKg),
            ovCheckTxt: Math.round(ovCheckTxt),
            kgInside,
            txtInside,
          };
        });
        intChecks.push({
          id: `pace-card-no-overlap-${w}x${h}`,
          ok: paceAudit.ok,
          detail: paceAudit.ok
            ? `${w}×${h}: کارت سرعت (.pace-card.selected) بدون برخورد تیک و کاملاً داخل قاب است`
            : `${w}×${h}: نقص هندسهٔ کارت سرعت: ${JSON.stringify(paceAudit)}`,
        });
      }

      // Test clicking #btnSkip on pace screen when S.pace is initially empty
      await page.setViewport({ width: 390, height: 844 });
      await page.goto(`${base}/aop-entry.html?test=skip-pace#step=pace&demo=1`, { waitUntil: "networkidle0" });
      const skipPaceRes = await page.evaluate(() => {
        S.pace = "";
        buildPace();
        document.getElementById("btnSkip").click();
        return { step: current, pace: S.pace };
      });
      intChecks.push({
        id: "pace-skip-click-e2e",
        ok: skipPaceRes.step === "target" && skipPaceRes.pace === "mid",
        detail: skipPaceRes.step === "target" && skipPaceRes.pace === "mid"
          ? "کلیک واقعی روی #btnSkip در صفحهٔ سرعت به target رفت و سرعت پیش‌فرض (mid) ثبت شد"
          : `رفتار نادرست #btnSkip در pace: ${JSON.stringify(skipPaceRes)}`,
      });

      record("chromium-interactions", "ایجنت تعامل، برخورد المان‌ها و ناوبری در کرومیوم محلی", intChecks);
    }
  } finally {
    await browser.close();
    server.close();
  }
}

await runBrowserAgents();

const totalFailed = agents.reduce((acc, a) => acc + a.failed, 0);
const totalPassed = agents.reduce((acc, a) => acc + a.passed, 0);

if (asJson) {
  console.log(JSON.stringify({
    status: totalFailed === 0 ? "ok" : "fail",
    agentsCount: agents.length,
    totalPassed,
    totalFailed,
    agents,
  }, null, 2));
} else {
  console.log(`== دیباگ چند-ایجنتی آنبوردینگ (${agents.length} ایجنت) ==`);
  for (const a of agents) {
    const icon = a.status === "ok" ? "✅" : "❌";
    console.log(`${icon} [${a.agent}] ${a.title} (${a.passed}/${a.passed + a.failed})`);
    for (const c of a.checks) {
      console.log(`   ${c.ok ? "ok  " : "FAIL"} ${c.id}: ${c.detail}`);
    }
  }
  console.log(`\nجمع‌بندی: ${totalPassed} بررسی موفق · ${totalFailed} خطا`);
}

process.exit(totalFailed === 0 ? 0 : 1);
