#!/usr/bin/env node
/* تست واقعی مرورگری «تعهد روزانه» (Chromium + Django/static).
 *
 *چه چیزی را می‌سنجد:
 *  1) مدال معرفی با متن و دو گزینهٔ مأموریت باز می‌شود و کادر چت همچنان باز می‌شود.
 *  2) «رد می‌کنم» هیچ بدهی ایجاد نمی‌کند و چیزی ثبت نمی‌شود (پاسخ سرور).
 *  3) مسیر پذیرش با تأیید صریح، تعهد می‌سازد (اعتبارسنجی اثر انگشت رضایت).
 *  4) صورتحساب روزانه با مبلغ محاسبه‌شدهٔ سرور نمایش داده می‌شود (سقف ۵۰٬۰۰۰).
 *  5) بدون اسکرول افقی در 320/390 و Modal مرکزی در 1280.
 *
 *بدون puppeteer/Chromium → SKIP صریح. بدون سرور → SKIP با راهنمای اجرا.
 *اجرا:  node scripts/test_commitment_ui.mjs --url http://127.0.0.1:8000/
 */
import { existsSync, readFileSync } from "node:fs";

const argIndex = process.argv.indexOf("--url");
const base = argIndex > 0 ? process.argv[argIndex + 1] : "http://127.0.0.1:8000/";

async function loadPuppeteer() {
  for (const spec of ["puppeteer", "puppeteer-core"]) {
    try { const mod = await import(spec); return mod.default || mod; } catch { /* next */ }
  }
  for (const cwd of ["/tmp/pwtest/package.json", "/tmp/package.json"]) {
    try {
      const { createRequire } = await import("node:module");
      return createRequire(cwd)("puppeteer-core");
    } catch { /* next */ }
  }
  return null;
}

const result = (status, detail, extra = {}) => {
  console.log(JSON.stringify({ test: "commitment-ui", status, detail, ...extra }, null, 2));
  process.exit(status === "PASS" ? 0 : status === "SKIP" ? 0 : 1);
};

const puppeteer = await loadPuppeteer();
if (!puppeteer) result("SKIP", "puppeteer نصب نیست", { reason: "BLOCKED" });
const exe = process.env.CHROME_PATH || (existsSync("/tmp/chromium") ? "/tmp/chromium" : "");
if (!exe) result("SKIP", "Chromium در دسترس نیست", { reason: "BLOCKED" });

let health;
try {
  const response = await fetch(base.replace(/\/?$/, "/") + "api/v1/health/");
  health = response.status;
} catch {
  result("SKIP", `سرور لالاموز روی ${base} در دسترس نیست (Django را اجرا کن)`, { reason: "BLOCKED" });
}
if (health !== 200) result("SKIP", `health=${health}`, { reason: "BLOCKED" });

const launchOptions = {
  executablePath: exe, headless: "shell", defaultViewport: { width: 390, height: 844 },
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
};
if (existsSync("/tmp/al2023/lib/libnspr4.so")) {
  launchOptions.env = { ...process.env, LD_LIBRARY_PATH: ["/tmp/al2023/lib", process.env.LD_LIBRARY_PATH || ""].join(":") };
}
const browser = await puppeteer.launch(launchOptions);

try {
  const page = await browser.newPage();
  /* در این تست فقط، گیت رابط باز می‌شود تا جریان کامل ماژول همچنان رگرسیون‌سنجی شود؛
     آزمون ناوبری جداگانه رفتار قفلِ نسخهٔ واقعی را بررسی می‌کند. */
  const shippedCommitmentUi = readFileSync(new URL("../assets/js/commitment-daily.js", import.meta.url), "utf8");
  const testCommitmentUi = shippedCommitmentUi.replace(
    "var DAILY_COMMITMENT_LOCKED = true;",
    "var DAILY_COMMITMENT_LOCKED = false;",
  );
  if (testCommitmentUi === shippedCommitmentUi) {
    result("FAIL", "گیت رابط تعهد روزانه در فایل اصلی پیدا نشد");
  }
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/assets/js/commitment-daily.js")) {
      request.respond({
        status: 200,
        headers: { "Content-Type": "text/javascript; charset=utf-8" },
        body: testCommitmentUi,
      }).catch(() => {});
      return;
    }
    request.continue().catch(() => {});
  });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error).slice(0, 200)));
  await page.goto(`${base}?skip-entry=1`.replace("??", "?"), { waitUntil: "domcontentloaded", timeout: 45000 });

  // ثبت‌نام واقعی + کاشت فعالیت‌ها در سند کاربر
  const setup = await page.evaluate(async () => {
    const credentials = { username: "commit_ui_probe", password: "Strong-pass-77" };
    const bootstrap = async () => {
      const data = await fetch("/api/v1/auth/csrf/", { credentials: "same-origin" }).then((r) => r.json());
      const token = (document.cookie.match(/csrftoken=([^;]+)/) || [])[1] || data.csrf;
      return token;
    };
    const post = (path, body, token) => fetch(path, {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRFToken": token },
      body: JSON.stringify(body),
    });

    let token = await bootstrap();
    let response = await post("/api/v1/auth/login/", credentials, token);
    let mode = "login";
    if (response.status !== 200) {
      mode = "register";
      response = await post("/api/v1/auth/register/", credentials, token);
      if (response.status === 429) {
        // نرخ ثبت‌نام (۶/ساعت) پر است: این BLOCKED است، نه FAIL
        return { blocked: "rate_limit", detail: "محدودیت ثبت‌نام فعال است و حساب probe هم نیست" };
      }
      if (response.status !== 201) return { error: "register " + response.status };
    }
    token = await bootstrap();
    // اجرای تکرارپذیر: تعهد فعالِ اجرای قبلی را متوقف می‌کنیم تا «رد = بی‌بدهی» سنجیده شود
    const before = await fetch("/api/v1/commitments/status/", { credentials: "same-origin" }).then((r) => r.json());
    if (before.commitment) {
      await fetch("/api/v1/commitments/stop/", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRFToken": token }, body: "{}",
      });
    }
    const state = {
      v: 1, profile: { name: "آرمان", focus: "" }, settings: { onboarded: true, modules: {}, accent: "cyan" },
      economy: { xp: 0, renown: 0, coins: 0 }, inventory: [], achievements: [], health: {},
      quests: [
        { id: "q1", title: "مطالعه", status: "todo", due: "2020-01-01" },
        { id: "q2", title: "تمرین", status: "todo", due: "2020-01-02" },
        { id: "q3", title: "فردا", status: "todo", due: "2099-01-01" },
        { id: "q4", title: "پیاده‌روی", status: "todo", due: "2020-01-03" },
        { id: "q5", title: "آب", status: "todo", due: "2020-01-04" },
        { id: "q6", title: "خواب", status: "todo", due: "2020-01-05" },
        { id: "q7", title: "انجام‌شده", status: "done", due: "2020-01-06" },
      ],
    };
    const current = await fetch("/api/v1/state/", { credentials: "same-origin" }).then((r) => r.json());
    const saved = await fetch("/api/v1/state/save/", {
      method: "PUT", credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRFToken": token },
      body: JSON.stringify({ base_revision: current.revision || 0, data: state }),
    });
    return { auth: mode, authStatus: response.status, save: saved.status, token };
  });
  if (setup.blocked) result("SKIP", setup.detail, { reason: "BLOCKED", setup });
  if (setup.error) result("FAIL", "آماده‌سازی حساب شکست خورد: " + setup.error);

  const problems = [];
  const facts = { setup };

  // ۱) مدال معرفی
  const intro = await page.evaluate(async () => {
    window.AOPCommitment.open();
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const panel = document.querySelector(".aop-commit-panel");
    if (!panel) return { error: "panel missing" };
    return {
      title: panel.querySelector(".aop-commit-title").textContent,
      body: panel.querySelector(".aop-commit-body").textContent,
      buttons: [...panel.querySelectorAll(".aop-commit-btn")].map((b) => b.textContent.trim()),
      heights: [...panel.querySelectorAll(".aop-commit-btn")].map((b) => Math.round(b.getBoundingClientRect().height)),
      stats: [...panel.querySelectorAll(".aop-commit-stat b")].map((b) => b.textContent),
    };
  });
  facts.intro = intro;
  if (intro.error) problems.push("مدال معرفی باز نشد");
  else {
    if (!intro.title.includes("پایبند")) problems.push("عنوان معرفی مطابق متن مأموریت نیست");
    const flat = String(intro.body).replace(/[\u066C,\s]/g, "");
    if (!flat.includes("۱۰۰۰۰") && !flat.includes("10000")) problems.push("متن معرفی مبلغ ۱۰٬۰۰۰ را ندارد");
    if (!intro.buttons.some((t) => t.includes("قبول")) || !intro.buttons.some((t) => t.includes("رد می‌کنم"))) {
      problems.push("دو گزینهٔ مأموریت در مدال نیست");
    }
    if (intro.heights.some((h) => h < 44)) problems.push("هدف لمسی کوچک‌تر از 44px");
  }

  // ۲) رد تعهد → هیچ بدهی (دلتا-محور: کاربر ممکن است از اجرای قبلی صورتحساب پذیرفتهٔ امروز داشته باشد)
  const beforeDecline = await page.evaluate(() =>
    fetch("/api/v1/commitments/status/", { credentials: "same-origin" })
      .then((r) => r.json())
      .then((d) => (d.invoices || []).filter((row) => row.decision === "accepted").length));
  await page.evaluate(() => [...document.querySelectorAll(".aop-commit-btn")].find((b) => b.textContent.includes("رد می‌کنم")).click());
  await new Promise((resolve) => setTimeout(resolve, 900));
  const declined = await page.evaluate(async (beforeAccepted) => {
    const status = await fetch("/api/v1/commitments/status/", { credentials: "same-origin" }).then((r) => r.json());
    const acceptedNow = (status.invoices || []).filter((row) => row.decision === "accepted").length;
    return {
      text: document.querySelector(".aop-commit-status")?.textContent || "",
      commitment: status.commitment,
      acceptedDelta: acceptedNow - beforeAccepted,
      todayPending: !!((status.commitment && status.commitment.invoices || []).find((row) => row.decision === "pending")),
    };
  }, beforeDecline);
  facts.declined = declined;
  if (declined.commitment) problems.push("رد تعهد نباید تعهد فعال بسازد");
  if (declined.acceptedDelta > 0) problems.push("رد تعهد نباید بدهی پذیرفته‌شده بسازد");

  // ۳) پذیرش + تأیید نهایی
  const accepted = await page.evaluate(async () => {
    window.AOPCommitment.close();
    window.AOPCommitment.open();
    await new Promise((resolve) => setTimeout(resolve, 900));
    [...document.querySelectorAll(".aop-commit-btn")].find((b) => b.textContent.includes("قبول می‌کنم")).click();
    await new Promise((resolve) => setTimeout(resolve, 350));
    const finalButton = [...document.querySelectorAll(".aop-commit-btn")].find((b) => b.textContent.includes("تأیید نهایی"));
    if (!finalButton) return { error: "final confirm missing" };
    finalButton.click();
    await new Promise((resolve) => setTimeout(resolve, 1300));
    const status = await fetch("/api/v1/commitments/status/", { credentials: "same-origin" }).then((r) => r.json());
    return { state: document.querySelector(".aop-commit-status")?.dataset.state, commitment: !!status.commitment };
  });
  facts.accepted = accepted;
  if (accepted.error) problems.push(accepted.error);
  else if (!accepted.commitment) problems.push("پس از تأیید نهایی، تعهد فعال ساخته نشد");

  // ۴) صورتحساب با مبلغ سرور
  const invoice = await page.evaluate(async () => {
    const token = document.cookie.match(/csrftoken=([^;]+)/)[1];
    for (const id of ["q1", "q2", "q3", "q4", "q5", "q6", "q7"]) {
      await fetch("/api/v1/commitments/tasks/include/", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRFToken": token },
        body: JSON.stringify({ quest_client_id: id }),
      });
    }
    window.AOPCommitment.close();
    window.AOPCommitment.issueToday();
    await new Promise((resolve) => setTimeout(resolve, 1300));
    const panel = document.querySelector(".aop-commit-panel");
    return {
      title: panel ? panel.querySelector(".aop-commit-title").textContent : "",
      stats: panel ? [...panel.querySelectorAll(".aop-commit-stat b")].map((b) => b.textContent) : [],
      rows: panel ? [...panel.querySelectorAll(".aop-commit-row")].map((r) => r.textContent.trim()) : [],
    };
  });
  facts.invoice = invoice;
  if (!invoice.title.includes("خلاصه")) problems.push("نمای صورتحساب باز نشد");
  const flat = (value) => String(value).replace(/[\u066C,\s]/g, "");
  if (!invoice.stats.some((s) => flat(s).includes("۵۰۰۰۰"))) problems.push("سقف روزانه (۵۰٬۰۰۰) در صورتحساب اعمال نشد");
  if (invoice.rows.length !== 5) problems.push(`تعداد فعالیت‌های مشمول اشتباه است (باید ۵ باشد؛ مهلت آینده و انجام‌شده معاف): ${invoice.rows.length}`);

  // ۵) واکنش‌گرایی
  await page.setViewport({ width: 320, height: 700 });
  await new Promise((resolve) => setTimeout(resolve, 350));
  const narrow = await page.evaluate(() => ({
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    panel: Math.round(document.querySelector(".aop-commit-panel").getBoundingClientRect().width),
  }));
  await page.setViewport({ width: 1280, height: 800 });
  await new Promise((resolve) => setTimeout(resolve, 350));
  const wide = await page.evaluate(() => {
    const rect = document.querySelector(".aop-commit-panel").getBoundingClientRect();
    return { width: Math.round(rect.width), centered: rect.top > 10 };
  });
  facts.responsive = { narrow, wide };
  if (narrow.overflowX > 0) problems.push(`اسکرول افقی در 320px: ${narrow.overflowX}px`);
  if (wide.width > 700 || !wide.centered) problems.push("در دسکتاپ مدال مرکزی/متعادل نیست");

  // ۶) تأیید دومرحله‌ای پذیرش جریمه + پرداخت آزمایشی فقط با تأیید سرور
  const moneyFlow = await page.evaluate(async () => {
    const out = {};
    const btn = (txt) => [...document.querySelectorAll(".aop-commit-btn")].find((b) => b.textContent.includes(txt));
    const getStatus = () => fetch("/api/v1/commitments/status/", { credentials: "same-origin" }).then((r) => r.json());
    /* تاریخ سرور (منطقهٔ تهران) با UTC مرورگر نمی‌خورد → صورتحساب را با id از state پیدا می‌کنیم. */
    const invOf = (s) => (s.invoices || []).find((i) => window.AOPCommitment.state.invoice && i.id === window.AOPCommitment.state.invoice.id);
    const acceptBtn = btn("می‌پذیرم");
    if (!acceptBtn) return { error: "دکمه پذیرش جریمه نیست" };
    acceptBtn.click();
    await new Promise((r) => setTimeout(r, 350));
    if (!btn("تأیید پذیرش جریمه") || !btn("بازگشت")) return { error: "مرحله تأیید پذیرش ساخته نشد" };
    btn("بازگشت").click();
    await new Promise((r) => setTimeout(r, 350));
    let status = await getStatus();
    const pendingInv = invOf(status);
    out.pendingAfterBack = !!pendingInv && pendingInv.decision === "pending";
    btn("می‌پذیرم").click();
    await new Promise((r) => setTimeout(r, 350));
    btn("تأیید پذیرش جریمه").click();
    await new Promise((r) => setTimeout(r, 1100));
    status = await getStatus();
    const inv = invOf(status);
    out.decision = inv && inv.decision;
    const payBtn = btn("پرداخت ");
    if (!payBtn) { out.pay = "missing"; return out; }
    out.payLabel = payBtn.textContent.trim();
    payBtn.click();
    await new Promise((r) => setTimeout(r, 1500));
    status = await getStatus();
    out.paid = (status.payments || []).some((p) => p.state === "paid");
    return out;
  });
  facts.moneyFlow = moneyFlow;
  if (moneyFlow.error) problems.push("جریان پذیرش/پرداخت: " + moneyFlow.error);
  else {
    if (!moneyFlow.pendingAfterBack) problems.push("بازگشت از مرحله تأیید نباید جریمه را ثبت کند");
    if (moneyFlow.decision !== "accepted") problems.push("پس از تأیید نهایی جریمه پذیرفته نشد");
    if (!moneyFlow.paid) problems.push("پرداخت آزمایشی با تأیید سرور ثبت نشد");
  }

  // ۷) داشبورد/تب‌ها/حذف/اعتراض/توقف + فرمان صوتی + کاشی دسترسی سریع
  const dashboard = await page.evaluate(async () => {
    const out = {};
    const btn = (txt) => [...document.querySelectorAll(".aop-commit-btn")].find((b) => b.textContent.includes(txt));
    const tab = (txt) => [...document.querySelectorAll(".aop-commit-tab")].find((b) => b.textContent.includes(txt));
    const getStatus = () => fetch("/api/v1/commitments/status/", { credentials: "same-origin" }).then((r) => r.json());
    window.AOPCommitment.close();
    window.AOPCommitment.open();
    await new Promise((r) => setTimeout(r, 1400));
    if (!document.querySelector(".aop-commit-panel")) return { error: "داشبورد برای تعهد فعال باز نشد" };
    out.title = document.querySelector(".aop-commit-title").textContent;
    out.tabs = [...document.querySelectorAll(".aop-commit-tab")].map((b) => b.textContent.trim());
    tab("فعالیت‌ها").click();
    await new Promise((r) => setTimeout(r, 450));
    out.taskCount = document.querySelectorAll(".aop-commit-task").length;
    const before = await getStatus();
    const beforeN = (before.commitment && before.commitment.tasks.length) || 0;
    const exBtn = [...document.querySelectorAll(".aop-commit-mini")].find((b) => b.textContent.trim() === "حذف");
    if (exBtn) {
      exBtn.click();
      await new Promise((r) => setTimeout(r, 1100));
      const after = await getStatus();
      out.excluded = ((after.commitment && after.commitment.tasks.length) || 0) === beforeN - 1;
    }
    tab("اعتراض‌ها").click();
    await new Promise((r) => setTimeout(r, 1200));
    const reason = document.querySelector("#aop-commit-dispute-reason");
    if (reason) {
      reason.value = "این فعالیت را انجام داده‌ام";
      btn("ثبت اعتراض").click();
      await new Promise((r) => setTimeout(r, 1200));
      out.disputeListed = !!document.querySelector(".aop-commit-chip--warn, .aop-commit-chip--ok");
    } else out.disputeForm = "missing";
    tab("تنظیمات").click();
    await new Promise((r) => setTimeout(r, 450));
    const stopBtn = btn("توقف تعهد");
    out.stopVisible = !!stopBtn;
    if (stopBtn) {
      stopBtn.click();
      await new Promise((r) => setTimeout(r, 1200));
      out.stopped = document.querySelector(".aop-commit-status")?.dataset.state === "success";
      const st = await getStatus();
      out.noCommitment = !st.commitment;
    }
    window.AOPCommitment.close();
    window.dispatchEvent(new CustomEvent("aop:commitment-open"));
    await new Promise((r) => setTimeout(r, 1400));
    out.voiceOpened = !!document.querySelector(".aop-commit-panel");
    window.AOPCommitment.close();
    window.AOPQuickAccess.open();
    await new Promise((r) => setTimeout(r, 400));
    const tile = document.querySelector('.aop-qa [data-go="commitment"]');
    out.qaTile = !!tile;
    if (tile) {
      tile.click();
      await new Promise((r) => setTimeout(r, 1400));
      out.qaOpened = !!document.querySelector(".aop-commit-panel");
      window.AOPCommitment.close();
    }
    window.AOPQuickAccess.close();
    return out;
  });
  facts.dashboard = dashboard;
  if (dashboard.error) problems.push(dashboard.error);
  else {
    if (!dashboard.title || !dashboard.title.includes("داشبورد")) problems.push("داشبورد تعهد باز نشد");
    if (!dashboard.tabs || dashboard.tabs.length !== 5) problems.push("تب‌های داشبورد کامل نیست");
    if (!dashboard.excluded) problems.push("حذف فعالیت از تعهد اعمال نشد");
    if (dashboard.disputeForm === "missing") problems.push("فرم اعتراض نیست");
    else if (!dashboard.disputeListed) problems.push("اعتراض ثبت/نمایش داده نشد");
    if (!dashboard.stopVisible) problems.push("دکمه توقف تعهد نیست");
    if (!dashboard.stopped || !dashboard.noCommitment) problems.push("توقف تعهد اعمال نشد");
    if (!dashboard.voiceOpened) problems.push("رویداد فرمان صوتی پنجره تعهد را باز نکرد");
    if (!dashboard.qaTile) problems.push("کاشی «تعهد روزانه» در دسترسی سریع نیست");
    else if (!dashboard.qaOpened) problems.push("کاشی دسترسی سریع پنجره تعهد را باز نکرد");
  }

  if (pageErrors.length) problems.push("خطای صفحه: " + pageErrors[0]);

  await page.screenshot({ path: "/tmp/reports/commit-ui-final.png" }).catch(() => {});
  if (problems.length) result("FAIL", problems.join(" | "), facts);
  result("PASS", "معرفی/رد بی‌بدهی/پذیرش دومرحله‌ای/پرداخت سروری/داشبورد/حذف/اعتراض/توقف/صوت/کاشی QA/واکنش‌گرایی 320-1280", facts);
} catch (error) {
  result("FAIL", String(error.message).slice(0, 300));
} finally {
  await browser.close().catch(() => {});
}
