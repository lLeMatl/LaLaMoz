/* اسکرین‌شات صفحات آنبوردینگ برای ممیزی بصری (ابزار محلی؛ خروجی در .tmp-shots/entry/).
 * اجرا: CHROME_PATH=/tmp/chromium LD_LIBRARY_PATH=/tmp/al2023/lib node scripts/shot_entry.mjs
 * پارامترها: SHOT_VIEWPORTS=390x844,1280x800 (پیش‌فرض هر دو) · SHOT_ONLY=welcome,done */
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join, extname, normalize } from "node:path";

const ROOT = process.cwd();
const OUT = process.env.SHOT_OUT || join(ROOT, ".tmp-shots", "entry");
mkdirSync(OUT, { recursive: true });
const require = createRequire(join(ROOT, "package.json"));
const VIEWPORTS = (process.env.SHOT_VIEWPORTS || "390x844,1280x800").split(",").map((v) => {
  const [w, h] = v.split("x").map(Number); return { w, h, tag: `${w}x${h}` };
});
const ONLY = process.env.SHOT_ONLY ? process.env.SHOT_ONLY.split(",").map((s) => s.trim()) : null;
const SCREENS = [
  "welcome", "gender", "age", "height", "weight", "activity", "goal",
  "game-math", "game-memory", "game-reaction", "game-focus", "optional-gate",
  "pace", "target", "diet", "work", "mind", "rest", "habits", "social", "name", "done",
].filter((s) => !ONLY || ONLY.includes(s));

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".webp": "image/webp", ".mp4": "video/mp4", ".woff2": "font/woff2",
  ".woff": "font/woff", ".json": "application/json", ".ico": "image/x-icon" };
const server = createServer((req, res) => {
  let p = normalize(decodeURIComponent((req.url || "/").split("?")[0])).replace(/^([/\\])+/, "");
  if (!p) p = "aop-entry.html";
  const file = join(ROOT, p);
  if (!file.startsWith(ROOT) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

let browserLib;
let browserEngine;
try { browserLib = require("playwright-core"); browserEngine = "playwright"; }
catch {
  try { browserLib = require("playwright"); browserEngine = "playwright"; }
  catch {
    try { browserLib = require("puppeteer"); browserEngine = "puppeteer"; }
    catch { browserLib = require("puppeteer-core"); browserEngine = "puppeteer"; }
  }
}
const executablePath = process.env.CHROME_PATH || (browserEngine === "puppeteer" && browserLib.executablePath
  ? (() => { try { return browserLib.executablePath(); } catch { return undefined; } })()
  : undefined);
const env = { ...process.env };
if (existsSync("/tmp/al2023/lib")) env.LD_LIBRARY_PATH = ["/tmp/al2023/lib", env.LD_LIBRARY_PATH].filter(Boolean).join(":");
const launch = browserEngine === "playwright" ? browserLib.chromium.launch({ executablePath, headless: true,
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--lang=fa",
    "--autoplay-policy=no-user-gesture-required"] }) : browserLib.launch({ executablePath, headless: "shell", env,
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--lang=fa",
    "--autoplay-policy=no-user-gesture-required"] });
const browser = await launch;

let count = 0;
for (const vp of VIEWPORTS) {
  const page = await browser.newPage();
  if (browserEngine === "playwright") await page.setViewportSize({ width: vp.w, height: vp.h });
  else await page.setViewport({ width: vp.w, height: vp.h, deviceScaleFactor: 2 });
  const idle = browserEngine === "playwright" ? "networkidle" : "networkidle2";
  await page.goto(`${base}/aop-entry.html`, { waitUntil: idle, timeout: 45000 });
  await page.evaluate(() => { localStorage.setItem("aop.site-tour.v1", "seen"); });
  await page.reload({ waitUntil: idle, timeout: 45000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, 800));
  const dismiss = async () => {
    await page.evaluate(() => {
      const skip = document.querySelector("#aop-fullscreen-skip");
      if (skip) skip.click();
      const tour = document.querySelector("[data-tour-dismiss], .vc-consent-dismiss");
      if (tour) tour.click();
    });
    await new Promise((r) => setTimeout(r, 250));
  };
  await dismiss();
  for (const screen of SCREENS) {
    await dismiss();
    await page.evaluate((s) => {
      if (typeof S === "object" && S) {
        S.gender = S.gender || "female";
        S.age = 27;
        S.height = 170;
        S.weight = 68;
        S.goal = "lose";
        S.pace = "mid";
        S.targetWeight = 62;
        if (["game-math", "game-memory", "game-reaction", "game-focus"].includes(s)) S.gamesStarted = true;
        if (["pace", "target", "diet", "work", "mind", "rest", "habits", "social"].includes(s)) S.optionalStarted = true;
      }
      if (typeof restoreUI === "function") restoreUI();
      if (s === "done") location.hash = "#step=done&demo=1&qaHold=1";
      if (typeof go === "function") go(s);
      else location.hash = "#step=" + s + "&demo=1";
    }, screen);
    if (screen === "done") {
      // The final video starts with opacity:0 and reveals itself only on the
      // `playing` event. A fixed 1.4s delay occasionally captured the intended
      // black transition before Chromium had decoded its first frame.
      await page.waitForFunction(() => {
        const video = document.querySelector("#onboardingVideo");
        return video?.classList.contains("is-visible") && video.readyState >= 2 && video.videoWidth > 0;
      }, null, { timeout: 10000 });
      await new Promise((r) => setTimeout(r, 250));
    } else {
      await new Promise((r) => setTimeout(r, 550));
    }
    await page.screenshot({ path: join(OUT, `${screen}-${vp.tag}.png`) });
    count++;
  }
  await page.close();
}
await browser.close();
server.close();
console.log(`entry shots: ${count} → ${OUT}`);
