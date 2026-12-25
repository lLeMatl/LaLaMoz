#!/usr/bin/env node
// skillbox — اجرای یکنواخت «مهارت‌ها» روی هر ریپازیتوری.
//
//   node scripts/skillbox/run.mjs list
//   node scripts/skillbox/run.mjs run <skill> [--repo <path>] [--json] [-- <args...>]
//   node scripts/skillbox/run.mjs scaffold <name> [--title "..."] [--repo <path>]
//
// محیط اجرا (به مهارت منتقل می‌شود):
//   SKILL_NAME, SKILL_REPO (مسیر مطلق ریپوی میزبان), SKILLBOX_ROOT
// مهارت‌ها فقط ریپوی میزبان را می‌خوانند؛ هیچ نوشته‌ای در ریپو (جز scaffold صریح).
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { discover, getSkill } from "./skills.mjs";

const ROOT = resolve(new URL(".", import.meta.url).pathname, "..", "..");

function parse(argv) {
  const out = { _: [], repo: process.cwd(), json: false, rest: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") out.json = true;
    else if (a === "--repo") out.repo = argv[++i];
    else if (a.startsWith("--repo=")) out.repo = a.slice(7);
    else if (a === "--") { out.rest = argv.slice(i + 1); break; }
    else out._.push(a);
  }
  return out;
}

function list(opts) {
  const skills = discover({ repo: opts.repo });
  if (opts.json) {
    process.stdout.write(JSON.stringify(skills.map((s) => ({
      name: s.name, title: s.title, description: s.description,
      version: s.version, accepts: s.accepts, needs: s.needs, source: s.source,
    })), null, 2) + "\n");
    return 0;
  }
  if (!skills.length) { console.error("مهارتی پیدا نشد."); return 1; }
  console.log(`مهارت‌های ${opts.repo} (${skills.length}):`);
  for (const s of skills) {
    const src = s.source.startsWith(ROOT) ? "built-in" : "repo";
    console.log(`  • ${s.name.padEnd(16)} ${s.title}  [${src}]`);
    if (s.description) console.log(`      ${s.description.split("\n")[0]}`);
  }
  return 0;
}

function run(opts) {
  const name = opts._[1];
  if (!name) { console.error("نام مهارت را بده: run <skill>"); return 2; }
  const skill = getSkill(name, { repo: opts.repo });
  if (!skill) { console.error(`مهارت «${name}» پیدا نشد.`); return 1; }
  const env = {
    ...process.env,
    SKILL_NAME: skill.name,
    SKILL_REPO: resolve(opts.repo),
    SKILLBOX_ROOT: ROOT,
  };
  const child = spawn(process.execPath, [skill.entry, ...opts.rest], {
    env, cwd: resolve(opts.repo), stdio: ["ignore", "inherit", "inherit"],
  });
  return new Promise((res) => {
    child.on("exit", (code, signal) => {
      const rc = signal ? 1 : (code ?? 1);
      if (opts.json) console.log(JSON.stringify({ skill: skill.name, exit: rc }));
      res(rc);
    });
    child.on("error", (e) => { console.error(e.message); res(1); });
  });
}

function scaffold(opts) {
  const name = opts._[1];
  if (!name || !/^[a-z0-9][a-z0-9-]*$/.test(name)) { console.error("نام مهارت باید [a-z0-9-] باشد"); return 2; }
  const dir = join(resolve(opts.repo), ".skills", name);
  if (existsSync(join(dir, "skill.json"))) { console.error(`از قبل وجود دارد: ${dir}`); return 1; }
  mkdirSync(dir, { recursive: true });
  const title = opts.title || name;
  writeFileSync(join(dir, "skill.json"), JSON.stringify({
    name, title, description: `مهارت ${title} (ایجادشده توسط skillbox scaffold)`,
    version: 1, entry: "run.mjs", accepts: ["--json"], needs: [],
  }, null, 2) + "\n");
  writeFileSync(join(dir, "run.mjs"), `#!/usr/bin/env node
// مهارت ${name} — ریپوی میزبان: process.env.SKILL_REPO
const repo = process.env.SKILL_REPO || process.cwd();
console.log("مهارت ${name} روی " + repo + " اجرا شد (نمونهٔ scaffold).");
process.exit(0);
`);
  console.log(`ساخته شد: ${dir}\nاجرا: node scripts/skillbox/run.mjs run ${name} --repo .`);
  return 0;
}

const opts = parse(process.argv.slice(2));
const cmd = opts._[0];
const main = cmd === "list" ? list(opts)
  : cmd === "run" ? run(opts)
  : cmd === "scaffold" ? scaffold(opts)
  : (console.error("usage: run.mjs list|run <skill>|scaffold <name> [--repo p] [--json]"), 2);
Promise.resolve(main).then((rc) => process.exit(rc ?? 0));
