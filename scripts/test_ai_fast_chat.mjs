/* تست حالت گفت‌وگوی سریع هستهٔ AI (assets/js/ai-fast-chat.js)
 * بدون مرورگر: اسکریپت در vm با fetch/localStorage تقلبی بارگذاری می‌شود.
 * اجرا: node scripts/test_ai_fast_chat.mjs
 */
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../assets/js/ai-fast-chat.js', import.meta.url), 'utf8');
const skillsSource = await readFile(new URL('../assets/js/ai-skills.js', import.meta.url), 'utf8');
const appSource = await readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8');

/* درخواست‌های واقعی مغز قدیمی (بدون احتساب تلاش پل آرمان) */
const net = (calls) => calls.filter((c) => !String(c.url).includes('/api/v1/arman/'));

function makeEnv({ sse = null, fetchImpl = null } = {}) {
  const store = new Map();
  const calls = [];
  const dom = { created: [], inserted: [], body: null };
  const streamFactory = typeof sse === 'function' ? sse : (() => sse);
  const sandbox = {
    console,
    CustomEvent: class { constructor(type, opts) { this.type = type; this.detail = opts && opts.detail; } },
    Response,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    TextDecoder,
    AbortController,
    ReadableStream,
    performance: { now: () => 100 },
    fetch: fetchImpl ? async (url, init) => { calls.push({ url: String(url), init }); return fetchImpl(String(url), init, calls); } : async (url, init) => {
      calls.push({ url: String(url), init });
      /* پل آرمان: در حالت پیش‌فرض آرمان در دسترس نیست → مسیر قدیمی باید ادامه یابد */
      if (String(url).includes('/api/v1/arman/')) return new Response(JSON.stringify({ error: 'brain_unavailable' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
      const body = streamFactory();
      if (body) return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'پاسخ مدل' } }] }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    },
    document: {
      readyState: 'complete',
      body: {
        appendChild: (el) => { dom.inserted.push(el); return el; },
        isConnected: true,
      },
      head: { appendChild: () => {} },
      createElement: (tag) => {
        const el = {
          tagName: tag, className: '', children: [], attrs: {}, style: {},
          setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; },
          appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
          remove() { this.removed = true; },
          addEventListener() {},
          insertBefore(c, ref) { this.children.unshift(c); c.parentNode = this; return c; },
          isConnected: true,
          querySelector(sel) {
            if (sel === '.aop-stream-body') return this.children.find((c) => c.className === 'aop-stream-body') || null;
            return null;
          },
        };
        Object.defineProperty(el, 'textContent', {
          get() { return this._text || ''; },
          set(v) { this._text = String(v); },
        });
        dom.created.push(el);
        return el;
      },
      querySelector: (sel) => (sel === '.aop-msgs' ? { scrollHeight: 0, scrollTop: 0, clientHeight: 0 } : null),
      querySelectorAll: () => [],
    },
    dispatchEvent: () => true,
    addEventListener: () => {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(skillsSource, sandbox, { filename: 'ai-skills.js' });
  vm.runInContext(source, sandbox, { filename: 'ai-fast-chat.js' });
  return { api: sandbox.AOPFastChat, calls, store, sandbox, dom };
}

const { api, calls } = makeEnv();
assert.ok(api, 'AOPFastChat باید ساخته شود');
const chatPrompt = api.chatSystemPrompt();
assert.match(chatPrompt, /دستیار هوشمند سایت «لالاموز»/);
assert.match(chatPrompt, /همیشه پاسخ را به فارسی معیار، درست و روان بنویس/);
assert.match(chatPrompt, /نیم‌فاصله‌ها را بازبینی کن/);
assert.match(appSource, /دستیار هوشمند سایت «لالاموز»/);
assert.match(appSource, /همیشه پاسخ را به فارسی معیار، درست و روان بنویس/);
assert.match(appSource, /aop-skill-starter/);
assert.ok(appSource.includes('skill:selectedSkill?.title'));

// ── طبقه‌بندی: آنی (سلام/ممنون/خداحافظی خالص) ──
for (const t of ['سلام', 'سلام خوبی؟', 'درود', 'hello', 'hi', 'صبح بخیر', 'سلام سلام']) {
  assert.equal(api.classify(t).kind, 'instant', `greeting should be instant: ${t}`);
}
for (const t of ['ممنون', 'مرسی', 'thanks', 'خداحافظ', 'بای', 'bye', 'چطوری؟', 'خوبی؟', 'how are you']) {
  assert.equal(api.classify(t).kind, 'instant', `smalltalk should be instant: ${t}`);
}

// ── طبقه‌بندی: ابزار (سوگیری امن) ──
for (const t of [
  'برام یه ماموریت بساز', 'امروز چی کار کنم؟', 'وضعیتم چطوره؟',
  'خوردم ۲۰۰ گرم برنج', 'داده‌های سلامت امروزم را تحلیل کن',
  'برنامه‌ام چیه؟', 'چند تا ماموریت دارم؟', 'سلام، برام ماموریت بساز',
]) {
  assert.equal(api.classify(t).kind, 'tool', `work request should be tool: ${t}`);
}

// ── طبقه‌بندی: گفت‌وگو ──
for (const t of [
  'به نظرت بهترین کتاب چیه؟', 'دلم گرفته', 'قصه بگو', 'جوک بگو',
  'what is the meaning of life', 'حرف بزنیم', 'نظر تو دربارهٔ فیلم چیه؟',
]) {
  assert.equal(api.classify(t).kind, 'chat', `chat should be chat: ${t}`);
}

// ── پیام‌های عادی و سؤال‌های عمومی نباید به ابزار منحرف شوند ──
for (const t of [
  'هدف زندگی چیه؟', 'پروژه یعنی چی؟', 'یه گزارش خوب چه ویژگی‌هایی داره؟',
  'امروز حالم خوب نیست', 'یه چیزی می‌خواستم بپرسم', 'کمکم می‌کنی؟',
  'این ایده به نظرت خوبه؟', 'I have a simple question',
]) {
  assert.equal(api.classify(t).kind, 'chat', `ordinary message must stay chat: ${t}`);
}

// ── سؤال‌های زمانی/جست‌وجو باید به ابزار بروند (پاسخ درست از ابزار می‌آید) ──
for (const t of [
  'امروز چندمه؟', 'تاریخ امروز چنده؟', 'الان ساعت چنده؟', 'امروز چه روزیه؟',
  'چیزی دربارهٔ قهوه برام جستجو کن', "what's the date today?", 'what time is it?',
]) {
  assert.equal(api.classify(t).kind, 'tool', `lookup question should use tools: ${t}`);
}

// ── عبارت‌های فعال‌ساز مهارت‌ها باید به مسیر ابزار بروند تا مهارت واقعاً فعال شود ──
for (const t of ['مرور هفتگی', 'نقشهٔ ذهنی‌ام رو بررسی کن', 'ماموریت‌های امروز']) {
  assert.equal(api.classify(t).kind, 'tool', `skill trigger should use the tool path: ${t}`);
}

// ── پرامپت گفت‌وگوی بدون ابزار هم تاریخ واقعی دارد ──
assert.match(api.chatSystemPrompt(), /\(20\d\d-\d\d-\d\d\)/, 'chat prompt must carry the real date');

// ── جست‌وجوی وب: در رجیستری، در مسیر اجرا، و روتینگ عبارت‌های اینترنتی ──
assert.ok(/name:"web_search"/.test(appSource), 'core registry offers web_search');
assert.ok(appSource.includes('if(t==="web_search")return AopWebSearch(a);'), 'web_search is executed');
assert.ok(appSource.includes('/api/v1/ai/web_search/'), 'web_search calls the server search endpoint');
for (const t of ['اینترنت رو بگرد', 'در وب دنبال آخرین اخبار بگرد', 'آنلاین سرچ کن']) {
  assert.equal(api.classify(t).kind, 'tool', `web request should use tools: ${t}`);
}

// ── ابزارهای lookup در رجیستری هسته ثبت و در مسیر اجرا مسیریابی شده‌اند ──
assert.ok(/name:"current_datetime"/.test(appSource), 'core registry offers current_datetime');
assert.ok(/name:"search"/.test(appSource), 'core registry offers search');
assert.ok(appSource.includes('if(t==="current_datetime")return AopCurrentDateTime();'), 'current_datetime is executed');
assert.ok(appSource.includes('if(t==="search")return AopSearchSite(a);'), 'search is executed');

// ── سؤال دربارهٔ دادهٔ واقعی و درخواست روشن همچنان به ابزار می‌رود ──
for (const t of [
  'وضعیت من چطوره؟', 'پیشرفتم رو نشون بده', 'برنامه‌ام چیه؟',
  'چند تا ماموریت دارم؟', 'امروز چی کار کنم؟',
  'برایم یک مأموریت بساز', 'این مورد را ثبت کن',
]) {
  assert.equal(api.classify(t).kind, 'tool', `system data/action must use tools: ${t}`);
}

// ── دستورهای تغییر حالت ──
{
  const env = makeEnv();
  const d = env.api.classify('حالت چت');
  assert.equal(d.kind, 'instant');
  assert.equal(d.mode, 'chat');
  const d2 = env.api.classify('حالت ابزار');
  assert.equal(d2.mode, 'tool');
  const d3 = env.api.classify('حالت خودکار');
  assert.equal(d3.mode, 'auto');
}

// ── fetch: آنی هیچ درخواستی نمی‌زند ──
{
  const env = makeEnv();
  const res = await env.sandbox.fetch('/api/v1/ai/chat/completions', {
    method: 'POST',
    body: JSON.stringify({ model: 'gemini-3-8-flash', tools: [{ type: 'function', function: { name: 'create_quest' } }], messages: [{ role: 'user', content: 'سلام' }] }),
  });
  assert.equal(env.calls.length, 0, 'greeting must not hit the network');
  const data = JSON.parse(await res.text());
  assert.ok(data.choices[0].message.content.length > 0, 'instant reply must carry content');
}

// ── fetch: گفت‌وگو بدون tools و با پرامپت کوتاه ──
{
  const env = makeEnv();
  await env.sandbox.fetch('/api/v1/ai/chat/completions', {
    method: 'POST',
    body: JSON.stringify({
      model: 'gemini-3-8-flash', max_tokens: 1800,
      tools: [{ type: 'function', function: { name: 'create_quest' } }],
      messages: [
        { role: 'system', content: 'تو «هستهٔ» هستی.' },
        { role: 'user', content: 'به نظرت بهترین کتاب چیه؟' },
      ],
    }),
  });
  assert.equal(net(env.calls).length, 1, 'legacy chat must be reached when arman is unavailable');
  const sent = JSON.parse(net(env.calls)[0].init.body);
  assert.equal(sent.tools, undefined, 'chat path must drop tools');
  assert.ok(sent.max_tokens <= 2000 && sent.max_tokens >= 256, `chat max_tokens out of range, got ${sent.max_tokens}`);
  assert.ok(!sent.messages[0].content.includes('SNAPSHOT'), 'chat path must use the short prompt');
  assert.equal(sent.messages.at(-1).content, 'به نظرت بهترین کتاب چیه؟');
}

// ── fetch: ابزار ابزارها را نگه می‌دارد و snapshot را سبک می‌کند ──
{
  const env = makeEnv();
  const snap = JSON.stringify({ shop: ['a:1'], ranks: ['E'], achievementsLocked: ['x'], mindNodes: [{ id: '1' }], openQuests: [{ id: 'q' }] });
  await env.sandbox.fetch('/api/v1/ai/chat/completions', {
    method: 'POST',
    body: JSON.stringify({
      model: 'gemini-3-8-flash', max_tokens: 1800,
      tools: [{ type: 'function', function: { name: 'create_quest' } }],
      messages: [
        { role: 'system', content: `تو «هستهٔ» هستی — مدیر مرکزی.\nSNAPSHOT وضعیت فعلی (JSON):\n${snap}` },
        { role: 'user', content: 'برام یه ماموریت بساز' },
      ],
    }),
  });
  assert.equal(net(env.calls).length, 1, 'legacy chat must be reached when arman is unavailable');
  const sent = JSON.parse(net(env.calls)[0].init.body);
  assert.equal(sent.tools.length, 1, 'tool path must keep tools');
  assert.ok(!sent.messages[0].content.includes('"shop"'), 'snapshot must drop shop');
  assert.ok(sent.messages[0].content.includes('بدون فراخوانی ابزار'), 'tool path must allow pure chat replies');
}

// ── مهارت‌ها: مسیر API اصلی حفظ می‌شود و فقط ابزارهای مجاز مهارت ارسال می‌شوند ──
{
  const env = makeEnv();
  const names = ['read_site_section', 'current_datetime', 'search', 'web_search', 'save_report', 'add_suggestion', 'spend_coins'];
  const tools = names.map((name) => ({ type: 'function', function: { name, description: name, parameters: { type: 'object', properties: {} } } }));
  await env.sandbox.fetch('/api/v1/ai/chat/completions', {
    method: 'POST',
    body: JSON.stringify({
      model: 'configured-main-api-model', max_tokens: 1800, tools,
      messages: [
        { role: 'system', content: 'تو هستهٔ LaLaMoz هستی.' },
        { role: 'user', content: 'مرور هفتگی: عملکرد هفته‌ام رو از داده‌های واقعی بررسی کن، یک گزارش کوتاه ذخیره کن و دو اقدام مشخص برای هفتهٔ بعد پیشنهاد بده.' },
      ],
    }),
  });
  const sent = JSON.parse(net(env.calls)[0].init.body);
  assert.equal(sent.model, 'configured-main-api-model', 'skill routing must not replace the configured AI model');
  assert.deepEqual(sent.tools.map((tool) => tool.function.name), ['read_site_section', 'current_datetime', 'search', 'web_search', 'save_report', 'add_suggestion']);
  assert.match(sent.messages[0].content, /مهارت فعال: مرورگر هفتگی/);
  assert.match(sent.messages[0].content, /محدودیت اجرا/);
}

// ── fetch: درخواست غیر-AI دست‌نخورده می‌ماند ──
{
  const env = makeEnv();
  const body = JSON.stringify({ hello: 'world' });
  await env.sandbox.fetch('/api/v1/state/', { method: 'POST', body });
  assert.equal(env.calls.length, 1);
  assert.equal(env.calls[0].init.body, body);
}

// ── حالت دستی: chat اجباری / tool اجباری ──
{
  const env = makeEnv();
  env.api.setMode('chat');
  assert.equal(env.api.classify('برام ماموریت بساز').kind, 'chat', 'forced chat must win');
  env.api.setMode('tool');
  assert.equal(env.api.classify('به نظرت بهترین کتاب چیه؟').kind, 'tool', 'forced tool must win');
  assert.equal(env.api.getMode(), 'tool');
  env.api.setMode('auto');
  assert.equal(env.api.getMode(), 'auto');
}

// ── سرویس‌های ساختاری (جعبهٔ جادویی، تحلیل تمرین) دست‌نخورده می‌مانند ──
{
  const env = makeEnv();
  const gridMessages = [
    { role: 'system', content: "You edit a Persian planning grid from the user prompt. Return ONLY JSON {\"cells\":[]}." },
    { role: 'user', content: JSON.stringify({ instruction: 'ستون A تا A10 بشه سلام و سطون B متناظر با سطر های A ترجمه انگلیسی بشه', targets: ['B1','B2'], context: [] }) },
  ];
  await env.sandbox.fetch('/api/v1/ai/chat/completions', {
    method: 'POST',
    body: JSON.stringify({ model: 'gemini-3-8-flash', max_tokens: 4000, messages: gridMessages }),
  });
  assert.equal(env.calls.length, 1, 'magicbox request must reach the network');
  const sent = JSON.parse(env.calls[0].init.body);
  assert.equal(sent.messages.length, gridMessages.length, 'magicbox messages must not be rewritten');
  assert.deepEqual(sent.messages, gridMessages, 'magicbox prompt must stay byte-identical');
  assert.equal(sent.max_tokens, 4000, 'magicbox token budget must stay untouched');
}
{
  const env = makeEnv();
  const plan = [
    { role: 'system', content: 'فقط JSON معتبر بدون markdown برگردان. یک ماموریت ویژه چندطبقه بساز.' },
    { role: 'user', content: 'برای من یک ماموریت ویژه بساز' },
  ];
  await env.sandbox.fetch('/api/v1/ai/chat/completions', {
    method: 'POST',
    body: JSON.stringify({ model: 'gemini-3-8-flash', max_tokens: 1600, messages: plan }),
  });
  assert.deepEqual(JSON.parse(env.calls[0].init.body).messages, plan, 'special-quest JSON prompt must stay untouched');
}
{
  const env = makeEnv();
  assert.equal(env.api.isCoreChat({ messages: [{ role: 'user', content: '{"a":1}' }] }), false, 'raw JSON user input is not core chat');
  assert.equal(env.api.isCoreChat({ messages: [{ role: 'system', content: 'تو «هستهٔ» هستی.' }, { role: 'user', content: 'سلام' }] }), true);
  // سرویس ساختاری است، حتی اگر tools هم داشته باشد
  assert.equal(env.api.isCoreChat({ tools: [{ type: 'function', function: { name: 'x' } }], messages: [{ role: 'system', content: 'You fill a Persian planning spreadsheet. Return ONLY JSON.' }, { role: 'user', content: 'x' }] }), false, 'JSON service must stay untouched even with tools');
  assert.equal(env.api.isCoreChat({ tools: [{ type: 'function', function: { name: 'create_quest' } }], messages: [{ role: 'system', content: 'تو «هستهٔ» هستی.' }, { role: 'user', content: 'برام ماموریت بساز' }] }), true, 'tool-capable core chat is still core chat');
  assert.equal(env.api.isCoreChat({ tools: [{ type: 'function', function: { name: 'x' } }], messages: [{ role: 'user', content: 'سلام' }] }), true, 'tool list without system prompt = core chat');
  assert.equal(env.api.isCoreChat({ messages: [{ role: 'user', content: 'سلام' }] }), false, 'no system and no tools = unknown service, leave untouched');
}

// ── رگرسیون: پیام JSON بزرگ هرگز بریده نمی‌شود (خرابی جعبهٔ جادویی) ──
{
  const env = makeEnv();
  const big = JSON.stringify({ instruction: 'x'.repeat(3000), targets: ['A1'], context: [] });
  const out = env.api.transformPayload({
    model: 'm', max_tokens: 4000,
    messages: [
      { role: 'system', content: 'You edit a Persian planning grid. Return ONLY JSON.' },
      { role: 'user', content: big },
    ],
  }, 'tool');
  assert.equal(out.messages.at(-1).content, big, 'JSON payload must not be truncated');
  assert.doesNotThrow(() => JSON.parse(out.messages.at(-1).content), 'JSON payload must stay parseable');
}

// ── استریم SSE: پاسخِ تدریجی، سپس متنِ کامل به app.js ──
{
  const enc = new TextEncoder();
  const frames = [
    'data: {"choices":[{"delta":{"content":"سلام"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":" دنیا"}}]}\n\n',
    'data: [DONE]\n\n',
  ];
  const sse = new ReadableStream({
    start(c) { for (const f of frames) c.enqueue(enc.encode(f)); c.close(); },
  });
  const env = makeEnv({ sse });
  const res = await env.sandbox.fetch('/api/v1/ai/chat/completions', {
    method: 'POST',
    body: JSON.stringify({
      model: 'gemini-3-8-flash', max_tokens: 1800,
      tools: [{ type: 'function', function: { name: 'create_quest' } }],
      messages: [
        { role: 'system', content: 'تو «هستهٔ» هستی.' },
        { role: 'user', content: 'به نظرت بهترین کتاب چیه؟' },
      ],
    }),
  });
  const sent = JSON.parse(net(env.calls)[0].init.body);
  assert.equal(sent.stream, true, 'chat request must ask for SSE');
  assert.equal(sent.tools, undefined, 'chat stream must still drop tools');
  const data = await res.json();
  assert.equal(data.choices[0].message.content, 'سلام دنیا', 'assembled reply must equal concatenated deltas');
  // پیش‌نمایش ساخته و بعد پاک شده باشد
  const preview = env.dom.created.find((el) => el.className === 'aop-stream-preview');
  assert.ok(preview, 'live preview element must be created');
  assert.ok(preview.removed, 'live preview must be removed when the stream ends');
}

// ── استریم خالی/خطا: برگشت بی‌صدا به مسیر عادی ──
{
  const env = makeEnv();
  const res = await env.sandbox.fetch('/api/v1/ai/chat/completions', {
    method: 'POST',
    body: JSON.stringify({
      model: 'gemini-3-8-flash',
      messages: [
        { role: 'system', content: 'تو «هستهٔ» هستی.' },
        { role: 'user', content: 'به نظرت بهترین کتاب چیه؟' },
      ],
    }),
  });
  const data = await res.json();
  assert.equal(data.choices[0].message.content, 'پاسخ مدل', 'JSON fallback must be passed through');
}

// ── مسیر ابزار هرگز استریم نمی‌شود ──
{
  const env = makeEnv({ sse: new ReadableStream({ start(c) { c.close(); } }) });
  await env.sandbox.fetch('/api/v1/ai/chat/completions', {
    method: 'POST',
    body: JSON.stringify({
      model: 'gemini-3-8-flash', tools: [{ type: 'function', function: { name: 'create_quest' } }],
      messages: [
        { role: 'system', content: 'تو «هستهٔ» هستی.' },
        { role: 'user', content: 'برام یه ماموریت بساز' },
      ],
    }),
  });
  assert.equal(JSON.parse(net(env.calls)[0].init.body).stream, undefined, 'tool path must never request SSE');
}


// ── لغو درخواست: سیگنال بیرونی باید به جریان هم برسد ──
{
  const env = makeEnv({
    sse: () => {
      const enc = new TextEncoder();
      return new ReadableStream({
        start(c) {
          c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"نیمه"}}]}\n\n'));
          c.close();
        },
      });
    },
  });
  const ctrl = new AbortController();
  ctrl.abort();
  const res = await env.sandbox.fetch('/api/v1/ai/chat/completions', {
    method: 'POST', signal: ctrl.signal,
    body: JSON.stringify({
      model: 'gemini-3-8-flash',
      messages: [
        { role: 'system', content: 'تو «هستهٔ» هستی.' },
        { role: 'user', content: 'به نظرت بهترین کتاب چیه؟' },
      ],
    }),
  });
  assert.ok(res, 'aborted stream must still resolve into a usable response');
  assert.ok(net(env.calls).length <= 1, 'cancelled request must not be re-sent');
}

// ── پیش‌نمایش، پس از پایان جریان، پاک می‌شود (بدون باقی‌ماندن «LIVE») ──
{
  const env = makeEnv({
    sse: () => {
      const enc = new TextEncoder();
      return new ReadableStream({
        start(c) { c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"تنها"}}]}\n\n')); c.close(); },
      });
    },
  });
  await env.sandbox.fetch('/api/v1/ai/chat/completions', {
    method: 'POST',
    body: JSON.stringify({
      model: 'gemini-3-8-flash',
      messages: [{ role: 'system', content: 'تو «هستهٔ» هستی.' }, { role: 'user', content: 'یه شعر بگو' }],
    }),
  });
  const alive = env.dom.created.filter((el) => el.className.indexOf('aop-stream-preview') >= 0 && !el.removed);
  assert.equal(alive.length, 0, 'no live preview may survive the end of a stream');
}

// ── پل آرمان: موفق → بدون مراجعه به مغز قدیمی ──
{
  const env = makeEnv({
    fetchImpl: async (url) => {
      if (String(url).includes('/api/v1/arman/message/')) {
        return new Response(JSON.stringify({ reply: 'پاسخ آرمان', session_id: 's-arman', ui_action: null, pending: null }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'قدیمی' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });
  const res = await env.sandbox.fetch('/api/v1/ai/chat/completions', {
    method: 'POST',
    body: JSON.stringify({ messages: [{ role: 'system', content: 'تو «هستهٔ» هستی.' }, { role: 'user', content: 'امروز چه کارهایی دارم؟' }] }),
  });
  const data = JSON.parse(await res.text());
  assert.equal(data.choices[0].message.content, 'پاسخ آرمان', 'core chat must go through ARMAN when available');
  assert.equal(net(env.calls).length, 0, 'legacy brain must NOT be called when ARMAN answers');
  assert.equal(env.sandbox.localStorage.getItem('aop_arman_session'), 's-arman', 'arman session id must be persisted');
}

// ── پل آرمان: ui_action=commitment-open → رویداد باز شدن تعهد ──
{
  let opened = null;
  const env = makeEnv({
    fetchImpl: async (url) => {
      if (String(url).includes('/api/v1/arman/message/')) {
        return new Response(JSON.stringify({ reply: 'ثبت شد', session_id: 's2', ui_action: 'commitment-open', pending: null }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });
  env.sandbox.dispatchEvent = (ev) => { if (ev && ev.type === 'aop:commitment-open') opened = true; return true; };
  await env.sandbox.fetch('/api/v1/ai/chat/completions', {
    method: 'POST',
    body: JSON.stringify({ messages: [{ role: 'system', content: 'تو «هستهٔ» هستی.' }, { role: 'user', content: 'موز قرمز را بردم' }] }),
  });
  assert.equal(opened, true, 'commitment-open ui_action must dispatch the commitment event');
}

// ── پل آرمان: pending → پنل آرمان برای تأیید باز می‌شود ──
{
  let panelOpened = false;
  const env = makeEnv({
    fetchImpl: async (url) => {
      if (String(url).includes('/api/v1/arman/message/')) {
        return new Response(JSON.stringify({ reply: 'تأیید لازم است', session_id: 's3', ui_action: null, pending: { token: 'tk-12345678', summary: 'x', expires_at: null } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });
  env.sandbox.AOPArman = { open: () => { panelOpened = true; }, close: () => {}, isOpen: () => true };
  await env.sandbox.fetch('/api/v1/ai/chat/completions', {
    method: 'POST',
    body: JSON.stringify({ messages: [{ role: 'system', content: 'تو «هستهٔ» هستی.' }, { role: 'user', content: 'بده ثبت کن' }] }),
  });
  assert.equal(panelOpened, true, 'pending confirmation must open the ARMAN panel');
}

// ── پل آرمان: پاسخ نامعتبر → بازگشت بی‌صدا به مسیر قدیمی ──
{
  const env = makeEnv({
    fetchImpl: async (url) => {
      if (String(url).includes('/api/v1/arman/message/')) {
        return new Response(JSON.stringify({ junk: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'قدیمی' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });
  const res = await env.sandbox.fetch('/api/v1/ai/chat/completions', {
    method: 'POST',
    body: JSON.stringify({ messages: [{ role: 'system', content: 'تو «هستهٔ» هستی.' }, { role: 'user', content: 'امروز چه کارهایی دارم؟' }] }),
  });
  const data = JSON.parse(await res.text());
  assert.equal(data.choices[0].message.content, 'قدیمی', 'invalid arman body must fall back to the legacy brain');
  assert.equal(net(env.calls).length, 1, 'legacy call must happen after invalid arman body');
}

// ── هیچ درخواست شبکه‌ای در زمان نصب fetch (پاسخ آنی باید صفر درخواست باشد) ──
{
  const env = makeEnv();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(env.calls.length, 0, 'installing the fetch hook must not probe /health/');
}

// ── خطای «کلید روی سرور نیست» وقتی سرور مغز دارد: پیام صادقانه، نه پاسخ ساختگی ──
{
  const health = { hits: 0 };
  const env2 = makeEnv({
    fetchImpl: async (url) => {
      if (url.indexOf('/health/') >= 0) {
        health.hits += 1;
        return new Response(JSON.stringify({ ai_keys: { total: 1, ready: 1 } }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ detail: 'هیچ کلید بالادستی روی سرور تنظیم نشده است.', code: 'ai_no_keys' }), {
        status: 503, headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  const res = await env2.sandbox.fetch('/api/v1/ai/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'gemini-3-8-flash',
      messages: [{ role: 'system', content: 'تو «هستهٔ» هستی.' }, { role: 'user', content: 'یه سؤال جدی دارم' }],
    }),
  });
  assert.equal(res.status, 200, 'honest message must be a normal chat response');
  const data = JSON.parse(await res.text());
  const content = data.choices[0].message.content;
  assert.ok(/پاسخ این پیام از مدل واقعی گرفته نشد/.test(content), `honest text expected, got: ${content}`);
  assert.equal(health.hits, 1, 'health must be probed exactly once per load');
  // درخواست دوم نباید دوباره health بزند (کش می‌شود)
  await env2.sandbox.fetch('/api/v1/ai/chat/completions', {
    method: 'POST',
    body: JSON.stringify({
      model: 'gemini-3-8-flash',
      messages: [{ role: 'system', content: 'تو «هستهٔ» هستی.' }, { role: 'user', content: 'سؤال دوم من' }],
    }),
  });
  assert.equal(health.hits, 1, 'health result must be cached for the rest of the page');
}

console.log('AI fast-chat: OK (instant / chat / tool classification + fetch transforms)');
