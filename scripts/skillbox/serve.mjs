#!/usr/bin/env node
// رابط محلی «مهارت‌ها» — مثل محیط مرورگر محلیِ قبلی:
//   node scripts/skillbox/serve.mjs [--port 4173] [--repo <path>]
//   → http://0.0.0.0:4173  (در پیش‌نمایش Arena هم قابل باز است)
// فقط‌خواندنی نسبت به ریپوها؛ خروجی هر اجرا با SSE جریان می‌شود.
import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { discover } from "./skills.mjs";
import { join, resolve } from "node:path";

const argv = process.argv.slice(2);
const get = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
const PORT = Number(get("--port", process.env.SKILLBOX_PORT || 4173));
const HOST = get("--host", process.env.SKILLBOX_HOST || "127.0.0.1");
if (!["127.0.0.1", "localhost", "::1"].includes(HOST)) {
  throw new Error("امنیت: skillbox فقط روی loopback اجرا می‌شود؛ bind عمومی ممنوع است.");
}
const SESSION_TOKEN = randomBytes(32).toString("hex");
const ROOT = resolve(new URL(".", import.meta.url).pathname, "..", "..");
const defaultRepo = get("--repo", process.cwd());

const runs = new Map(); // id -> {log:[], subs:Set, code}
let seq = 0;

function startRun(skill, repo) {
  const id = ++seq;
  const rec = { id, skill, repo, log: [], subs: new Set(), code: null, started: Date.now() };
  runs.set(id, rec);
  const child = spawn(process.execPath, [join(ROOT, "scripts", "skillbox", "run.mjs"), "run", skill, "--repo", repo], {
    cwd: ROOT, env: process.env, stdio: ["ignore", "pipe", "pipe"],
  });
  const push = (chunk) => {
    const text = chunk.toString();
    rec.log.push(text);
    for (const res of rec.subs) res.write(`data: ${JSON.stringify({ text })}\n\n`);
  };
  child.stdout.on("data", push);
  child.stderr.on("data", push);
  child.on("close", (code) => {
    rec.code = code ?? 1;
    const done = JSON.stringify({ done: true, code: rec.code });
    for (const res of rec.subs) res.write(`data: ${done}\n\n`);
    for (const res of rec.subs) res.end();
    rec.subs.clear();
  });
  return rec;
}

function loopbackHost(value) {
  try { return ["localhost", "127.0.0.1", "::1"].includes(new URL(`http://${value}`).hostname.replace(/^\[|\]$/g, "")); }
  catch { return false; }
}
function authorized(req) {
  const host = String(req.headers.host || "");
  if (!loopbackHost(host)) return false;
  const origin = req.headers.origin;
  if (origin) {
    try { if (new URL(origin).host !== host) return false; }
    catch { return false; }
  }
  const token = String(req.headers.cookie || "").split(";").map((x) => x.trim()).find((x) => x.startsWith("skillbox="))?.slice(9) || "";
  const a = Buffer.from(token); const b = Buffer.from(SESSION_TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}
function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(body);
}

const PAGE = `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>skillbox — محیط مهارت‌ها</title>
<style>
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:#0b0f14;color:#e7edf3;font:15px/1.7 system-ui,"Segoe UI",Tahoma,sans-serif;min-height:100vh}
header{padding:20px 24px 8px;border-bottom:1px solid #1d2733}
h1{margin:0 0 4px;font-size:20px;letter-spacing:.2px}
header p{margin:0;color:#9fb0c3;font-size:13px}
main{display:grid;grid-template-columns:minmax(280px,360px) 1fr;gap:16px;padding:16px 24px 24px;max-width:1200px;margin:0 auto}
@media(max-width:840px){main{grid-template-columns:1fr}}
section{background:#111823;border:1px solid #1d2733;border-radius:12px;padding:14px}
h2{margin:0 0 10px;font-size:14px;color:#9fb0c3;font-weight:600}
input,select,button{font:inherit;border-radius:8px;border:1px solid #2a3646;background:#0e141d;color:#e7edf3;padding:8px 10px;min-height:44px}
button{cursor:pointer;background:#1769e0;border-color:#1769e0;font-weight:600}
button:disabled{opacity:.5;cursor:not-allowed}
label{display:block;font-size:12px;color:#9fb0c3;margin:8px 0 4px}
.skill{display:flex;gap:10px;align-items:center;padding:10px;border:1px solid #1d2733;border-radius:10px;margin-bottom:8px;background:#0e141d}
.skill b{display:block}
.skill small{color:#9fb0c3}
.skill button{margin-inline-start:auto;white-space:nowrap}
#log{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12.5px;white-space:pre-wrap;word-break:break-word;background:#0a0e14;border:1px solid #1d2733;border-radius:10px;padding:12px;height:420px;overflow:auto;direction:ltr;text-align:left}
#log .meta{color:#6d8097}
.pill{display:inline-block;padding:1px 8px;border-radius:99px;font-size:12px;background:#123;border:#245}
</style></head><body>
<header><h1>skillbox — محیط محلی مهارت‌ها</h1>
<p>اجرای اسکیل‌ها روی ریپازیتوری‌های مختلف، بدون دست زدن به dependencyهای ریپو. <span class="pill" id="repoPill"></span></p></header>
<main>
<section><h2>ریپوی میزبان</h2>
<input id="repo" style="width:100%" value="${defaultRepo.replace(/"/g, "&quot;")}" placeholder="مسیر ریپو">
<label>مهارت</label><div id="skills"></div>
</section>
<section><h2>خروجی زنده</h2><div id="log">…</div></section>
</main>
<script>
const repoInput=document.getElementById('repo');
document.getElementById('repoPill').textContent=repoInput.value;
repoInput.addEventListener('input',()=>document.getElementById('repoPill').textContent=repoInput.value);
async function loadSkills(){
  const res=await fetch('/api/skills?repo='+encodeURIComponent(repoInput.value));
  const list=await res.json();
  const box=document.getElementById('skills');box.innerHTML='';
  for(const s of list){
    const d=document.createElement('div');d.className='skill';
    d.innerHTML='<div><b></b><small></small></div>';
    d.querySelector('b').textContent=s.title;
    d.querySelector('small').textContent=s.description||s.name;
    const b=document.createElement('button');b.textContent='اجرا';
    b.onclick=()=>run(s.name);d.appendChild(b);box.appendChild(d);
  }
}
repoInput.addEventListener('change',loadSkills);
const logEl=document.getElementById('log');
function log(t,cls){const s=document.createElement('span');if(cls)s.className=cls;s.textContent=t;logEl.appendChild(s);logEl.scrollTop=logEl.scrollHeight;}
async function run(name){
  logEl.textContent='';
  const res=await fetch('/api/run',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({skill:name,repo:repoInput.value})});
  const {id,error}=await res.json();
  if(error){log('خطا: '+error,'meta');return;}
  const es=new EventSource('/api/log/'+id);
  es.onmessage=e=>{const d=JSON.parse(e.data);if(d.done){log('\\n— پایان با کد '+d.code+' —\\n','meta');es.close();}else log(d.text);};
  es.onerror=()=>es.close();
}
loadSkills();
</script></body></html>`;

const server = createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/" ) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store",
      "set-cookie": `skillbox=${SESSION_TOKEN}; Path=/; HttpOnly; SameSite=Strict`,
      "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
    res.end(PAGE); return;
  }
  if (u.pathname.startsWith("/api/") && !authorized(req)) {
    sendJson(res, 403, { error: "local session required" }); return;
  }
  if (u.pathname === "/api/skills") {
    const repo = resolve(u.searchParams.get("repo") || defaultRepo);
    if (!existsSync(repo) || !statSync(repo).isDirectory()) { sendJson(res, 400, { error: "repo must be an existing directory" }); return; }
    const list = discover({ repo }).map((s) => ({ name: s.name, title: s.title, description: s.description }));
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(list)); return;
  }
  if (u.pathname === "/api/run" && req.method === "POST") {
    if (req.headers["content-type"]?.split(";")[0] !== "application/json") {
      sendJson(res, 415, { error: "application/json required" }); return;
    }
    let body = "";
    for await (const c of req) {
      body += c;
      if (body.length > 16_384) { sendJson(res, 413, { error: "request too large" }); return; }
    }
    try {
      const { skill, repo } = JSON.parse(body || "{}");
      if (!skill || !repo || typeof repo !== "string" || repo.length > 2000) throw new Error("skill و repo لازم است");
      const resolvedRepo = resolve(repo);
      if (!existsSync(resolvedRepo) || !statSync(resolvedRepo).isDirectory()) throw new Error("repo باید پوشهٔ موجود باشد");
      const rec = startRun(skill, resolvedRepo);
      sendJson(res, 202, { id: rec.id, status: "running" });
    } catch (e) {
      sendJson(res, 400, { error: String(e?.message || "invalid request").slice(0, 300) });
    }
    return;
  }
  const m = u.pathname.match(/^\/api\/log\/(\d+)$/);
  if (m) {
    const rec = runs.get(Number(m[1]));
    if (!rec) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    for (const chunk of rec.log) res.write(`data: ${JSON.stringify({ text: chunk })}\n\n`);
    if (rec.code !== null) { res.write(`data: ${JSON.stringify({ done: true, code: rec.code })}\n\n`); res.end(); return; }
    rec.subs.add(res);
    req.on("close", () => rec.subs.delete(res));
    return;
  }
  res.writeHead(404); res.end("not found");
});

server.listen(PORT, HOST, () => {
  console.log(`skillbox UI: http://${HOST}:${server.address().port} (loopback only; repo: ${defaultRepo})`);
});
