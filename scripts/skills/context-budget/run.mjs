#!/usr/bin/env node
// context-budget — کپسول شواهد (Evidence Capsule) برای کنترل Context.
//
// اصول (برگرفته از token-skill با قرارداد skillbox):
//   • «Context را کم کن، نه شواهد را» — هر خط حذف‌شده در اصلِ بایگانی‌شده باقی می‌ماند.
//   • خطوط شکست (error/fail/…) همیشه عیناً در کپسول می‌مانند.
//   • آمار = بایت اندازه‌گیری‌شده (sha256)؛ هیچ معادل توکن مدل اعلام نمی‌شود.
//
// مصرف:
//   node scripts/skillbox/run.mjs run context-budget -- --compress <file|-> [--max-chars N] [--json]
//   node scripts/skillbox/run.mjs run context-budget -- --stats <file|->
//   node scripts/skillbox/run.mjs run context-budget -- --retrieve <sha> [--lines A-B]
//
// نوشتن فقط در: <ریپو>/.skills/capsules/  (همان استثنای scaffold — هیچ فایل دیگری تغییر نمی‌کند)
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";

const repo = process.env.SKILL_REPO || process.cwd();
const capsuleDir = join(repo, ".skills", "capsules");

const FAILURE_RE =
  /(^|[\s:;|])(error|errors|failed|failure|failures|failing|fatal|exception|traceback|assertionerror|refused|refusing|denied|timed[ -]?out|timeout|critical|panic|segfault|corrupt|not ok|npm err!|err_[a-z0-9]+|e\d{3,}|fail|✗|×|⚠|failures?)([\s:;]|$)/i;
const DEFAULT_MAX = 8000;

function usage(msg) {
  console.error(msg);
  console.error(
    "usage: context-budget --compress <file|-> [--max-chars N] [--json] | --stats <file|-> | --retrieve <sha> [--lines A-B]",
  );
  return 2;
}

function readInput(arg) {
  if (!arg) throw new Error("فایل ورودی را بده (یا - برای stdin)");
  if (arg === "-") return readFileSync(0, "utf8");
  const p = resolve(repo, arg);
  if (!existsSync(p)) throw new Error("پیدا نشد: " + p);
  return readFileSync(p, "utf8");
}

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** فشرده‌سازی قطعی: شکست‌ها عینی، تکرارها جمع، وسطِ امن حذف‌شدنی. */
function capsule(text, maxChars) {
  const lines = text.split("\n");
  const total = Buffer.byteLength(text, "utf8");
  const isFail = (l) => FAILURE_RE.test(l);

  // ۱) یک گذار: شکست‌ها همیشه عینی؛ تکرارهای متوالیِ غیرشکست جمع؛ حداکثر یک خط خالی
  const staged = [];
  let blanks = 0;
  for (const l of lines) {
    if (isFail(l)) {
      staged.push({ kind: "raw", text: l });
      blanks = 0;
      continue;
    }
    if (l === "") {
      blanks++;
      if (blanks > 1) continue;
      staged.push({ kind: "raw", text: "" });
      continue;
    }
    blanks = 0;
    const last = staged[staged.length - 1];
    if (last && (last.kind === "line" || last.kind === "dup" || last.kind === "long") && last.full === l) {
      if (last.kind === "dup") last.count++;
      else staged[staged.length - 1] = { kind: "dup", text: last.text, full: l, count: 2 };
      continue;
    }
    // خطِ بلندِ غیرشکست: سر در کپسول، تمام در آرشیو (شواهد از بین نمی‌رود)
    if (l.length > 600) {
      staged.push({ kind: "long", text: l.slice(0, 500) + `…[+${l.length - 500} نویسه؛ کامل در آرشیو]`, full: l });
      continue;
    }
    staged.push({ kind: "line", text: l, full: l });
  }

  // ۲) مونتاژ
  const out = [];
  for (const s of staged) {
    if (s.kind === "dup") out.push(s.text, `… ×${s.count - 1} تکرار (جمع‌شده)`);
    else out.push(s.text);
  }

  // ۳) اگر هنوز از سقف گذشت: خطوط میانیِ غیرشکست را با نشانگر بازیابی جایگزین کن
  let body = out.join("\n");
  if (Buffer.byteLength(body, "utf8") > maxChars) {
    const parts = body.split("\n");
    const kept = [];
    let omitted = 0;
    parts.forEach((l, i) => {
      const essential =
        i < 3 || i >= parts.length - 3 || isFail(l) || l.startsWith("… ×") || l.startsWith("… [") || l.includes("…[+");
      if (essential) kept.push(l);
      else omitted++;
    });
    if (omitted) {
      const marker = `… [${omitted} خط غیرشکست حذف شد — اصل با sha256 کامل بازیابی می‌شود]`;
      kept.splice(Math.min(3, kept.length), 0, marker);
    }
    body = kept.join("\n");
  }

  const bytesOut = Buffer.byteLength(body, "utf8");
  return { body, total, bytesOut, linesIn: lines.length };
}

function writeArchive(text, sha) {
  mkdirSync(capsuleDir, { recursive: true });
  const file = join(capsuleDir, sha.slice(0, 12) + ".log");
  writeFileSync(file, text, "utf8");
  return file;
}

function findArchive(sha) {
  const want = sha.toLowerCase();
  if (!existsSync(capsuleDir)) throw new Error("بایگانی‌ای وجود ندارد: " + capsuleDir);
  const exact = want.length === 64 ? want : null;
  for (const f of readdirSync(capsuleDir)) {
    const base = f.replace(/\.log$/, "");
    if (base === want.slice(0, 12) || (exact && base === exact.slice(0, 12))) {
      return join(capsuleDir, f);
    }
  }
  throw new Error("کپسولی با این sha پیدا نشد: " + sha);
}

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : null;
}

async function main() {
  const argv = process.argv.slice(2);
  if (!argv.length) return usage("یک حالت لازم است");

  if (argv.includes("--retrieve")) {
    const sha = argValue("--retrieve");
    if (!sha) return usage("--retrieve sha می‌خواهد");
    const file = findArchive(sha);
    let text = readFileSync(file, "utf8");
    const spec = argValue("--lines");
    if (spec) {
      const m = /^(\d+)-(\d+)$/.exec(spec);
      if (!m) return usage("--lines مانند 10-20 است");
      const a = Math.max(1, parseInt(m[1], 10));
      const b = parseInt(m[2], 10);
      text = text.split("\n").slice(a - 1, b).join("\n");
    }
    process.stdout.write(text.endsWith("\n") ? text : text + "\n");
    return 0;
  }

  if (argv.includes("--stats")) {
    const src = argValue("--stats");
    const text = readInput(src);
    const sha = sha256(text);
    const failLines = text.split("\n").filter((l) => FAILURE_RE.test(l)).length;
    const stats = {
      source: src,
      sha256: sha,
      bytes: Buffer.byteLength(text, "utf8"),
      lines: text.split("\n").length,
      failureLines: failLines,
      note: "بایت اندازه‌گیری‌شده؛ معادل توکن مدل اعلام نمی‌شود",
    };
    process.stdout.write(JSON.stringify(stats, null, 2) + "\n");
    return 0;
  }

  if (argv.includes("--compress")) {
    const src = argValue("--compress");
    const maxArg = argValue("--max-chars");
    const maxChars = maxArg ? parseInt(maxArg, 10) : DEFAULT_MAX;
    if (!Number.isFinite(maxChars) || maxChars <= 0) return usage("--max-chars عدد مثبت می‌خواهد");
    const text = readInput(src);
    const sha = sha256(text);
    const cap = capsule(text, maxChars);
    const total = cap.total;
    let body = cap.body;
    let bytesOut = cap.bytesOut;
    // ورودیِ کوچک: اگر نشانگرها بزرگ‌ترش کردند، اصل را عیناً خروجی بده (بدون امتیاز منفی).
    if (bytesOut >= total) {
      body = text.endsWith("\n") ? text.slice(0, -1) : text;
      bytesOut = total;
    }
    const linesIn = cap.linesIn;
    const archive = writeArchive(text, sha);
    const rel = archive.startsWith(repo) ? archive.slice(repo.length + 1) : archive;
    const pct = total ? Math.max(0, Math.round((1 - bytesOut / total) * 100)) : 0;
    const head =
      `# CAPSULE sha=${sha.slice(0, 12)} source=${src} lines=${linesIn} ` +
      `bytes=${total}→${bytesOut} (-${pct}%) archive=${rel}\n` +
      `# retrieve: node scripts/skillbox/run.mjs run context-budget -- --retrieve ${sha.slice(0, 12)} [--lines A-B]\n` +
      `# rule: شکست‌ها عیناً حفظ شدند؛ اخطار حذف‌شده در بایگانی کامل است.\n`;
    if (argv.includes("--json")) {
      process.stdout.write(
        JSON.stringify(
          {
            sha256: sha,
            source: src,
            archive: rel,
            bytesIn: total,
            bytesOut,
            reductionPct: pct,
            linesIn,
            capsule: head + "---\n" + body + "\n",
            note: "بایت اندازه‌گیری‌شده؛ معادل توکن مدل اعلام نمی‌شود",
          },
          null,
          2,
        ) + "\n",
      );
    } else {
      process.stdout.write(head + "---\n" + (body.endsWith("\n") ? body : body + "\n"));
    }
    return 0;
  }

  return usage("حالت ناشناخته: " + argv[0]);
}

// exitCode به‌جای exit(): تا flush کامل stdout (کپسول‌های بلند) قبل از خروج.
main().then(
  (rc) => {
    process.exitCode = rc ?? 0;
  },
  (e) => {
    console.error(e.message || String(e));
    process.exitCode = 1;
  },
);
