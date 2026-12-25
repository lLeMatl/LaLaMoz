/* AOP — جعبهٔ جادویی (نمای صفحه)
   ------------------------------------------------------------------
   فقط UI است: هیچ کلید ذخیره‌سازی مشترکی با aop.state.v1 ندارد و از
   AopH/xe/G/Z/A/bt میزبانی می‌گیرد. منطق در magicbox-engine.js است.
   حسابی که با AI ساخته می‌شود پیش از اعمال اعتبارسنجی می‌شود و اجرای
   هیچ متنی به‌عنوان کد ممکن نیست.

   آینده‌نگری یک شبکهٔ ستون × سطر است: ستون‌ها کنار هم (با اسکرول افقی،
   بدون دکمهٔ انتخاب تعداد ستون)، سطرها زیر هم با فلش ، و خط‌های نقشهٔ
   ذهنی برای اتصال بین خانه‌ها. */

export const AOP_MAGICBOX_CSS = "__AOP_MAGICBOX_CSS__";

/* برچسب‌های فارسی خانه‌های قفل‌شده (فقط برای نمایش هاله/راهنمای آینده) */
const LOCKED_HINTS = [
  "برنامهٔ سالانه", "بودجه", "سفر", "مهارت", "کتاب", "پروژهٔ شخصی",
  "سلامت بلندمدت", " خانواده", "مالی", "تحصیل", "شغل", "عادت‌ها",
  "یادگیری", "ایده‌ها", "زمان‌بندی", "اهداف ماهانه", "روتین", "شبکهٔ ارتباطی",
  "آرشیو",
];

const EMPTY = [];
/* ---------- یک خانه (کارت کامل) ---------- */
function MagicCard({ React, AopH, engine, a, laneId, block, cellRef, label, resultText, resultOk, busy, editing, linking, pickable, first, last, canRemove, outKey, depKey, flash, col, row, minHeight }) {
  const out = outKey ? JSON.parse(outKey) : EMPTY;
  const deps = depKey ? depKey.split(",") : EMPTY;
  const raw = block.raw || "";
  const inputRef = React.useRef(null);
  // Grow and shrink with the content, including after loading saved text.
  const fitInput = React.useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    const border = el.offsetHeight - el.clientHeight;
    el.style.height = (el.scrollHeight + border) + "px";
  }, []);
  React.useLayoutEffect(() => { fitInput(); }, [fitInput, raw, block.type, minHeight]);
  React.useEffect(() => {
    const el = inputRef.current;
    if (!el) return undefined;
    const g = typeof globalThis !== "undefined" ? globalThis : {};
    let width = el.getBoundingClientRect().width;
    const resize = () => { const next = el.getBoundingClientRect().width; if (next !== width) { width = next; fitInput(); } };
    const observer = typeof g.ResizeObserver === "function" ? new g.ResizeObserver(resize) : null;
    if (observer) observer.observe(el);
    if (typeof g.addEventListener === "function") g.addEventListener("resize", resize);
    let active = true;
    if (typeof document !== "undefined" && document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (active) fitInput(); });
    return () => { active = false; if (observer) observer.disconnect(); if (typeof g.removeEventListener === "function") g.removeEventListener("resize", resize); };
  }, [fitInput, block.type]);
  const command = engine.isCommand(raw);
  const cls =
    "aop-magic-card" +
    (block.type === "formula" ? " is-formula" : "") +
    (block.type === "live" ? " is-live" : "") +
    (editing ? " is-editing" : "") +
    (linking ? " is-linking" : "") +
    (pickable ? " is-pickable" : "") +
    (flash ? " is-flash" : "");
  const stop = (fn) => (ev) => { ev.stopPropagation(); fn(); };
  const pick = () => a.pick(block.id);
  return AopH(
    "li",
    { className: "aop-magic-step" },
    AopH(
      "div",
      {
        className: cls,
        "data-cell": block.id,
        "data-ref": cellRef,
        "data-col": col,
        "data-row": row,
        tabIndex: pickable ? 0 : undefined,
        role: pickable ? "button" : undefined,
        "aria-label": pickable ? "وصل کردن به " + cellRef : "سلول " + cellRef,
        onClick: pickable ? pick : undefined,
        onKeyDown: (ev) => { if (ev.target === ev.currentTarget && (ev.key === "Enter" || ev.key === " ")) { ev.preventDefault(); if (pickable) pick();  } },
      },
      AopH(
        "div",
        { className: "aop-magic-card-head" },
        AopH("span", { className: "aop-magic-slot", title: "نشانی این خانه در شبکه" }, cellRef),
        label && AopH("span", { className: "aop-magic-label" }, label)
      ),

      block.type === "live" && AopH("p", { className: "aop-magic-result is-live", role: "status" }, resultText),
      block.type !== "live" && (block.type !== "formula" || raw) && AopH("textarea", {
        className: "aop-magic-input",
        ref: inputRef,
        value: raw,
        rows: 1,
        placeholder: "",
        "aria-label": cellRef + " — متن سلول",
        onFocus: () => a.focus(block.id),
        onBlur: () => a.blur(),
        onChange: (ev) => {
          const next = ev.target.value;
          if (block.type === "formula") a.patch(block.id, { raw: next });
          else a.patch(block.id, { raw: next, value: engine.isCommand(next) ? "" : next });
        },
      }),

      block.type === "formula" && AopH("p", { className: "aop-magic-result" + (resultOk ? "" : " is-error"), role: "status", title:block.formula }, resultText),

    ),


  );
}

/* Move only the grid, not the whole document, when following a connection. */
function revealInGrid(board, target, smooth) {
  if (!board || !target || typeof board.scrollBy !== "function") return;
  const b = board.getBoundingClientRect(), t = target.getBoundingClientRect();
  const pad = 14, head = board.querySelector(".aop-fs-lane-head");
  const top = b.top + (head ? head.getBoundingClientRect().height : 0) + pad;
  let dx = 0, dy = 0;
  if (t.right > b.right - pad) dx = t.right - (b.right - pad);
  else if (t.left < b.left + pad) dx = t.left - (b.left + pad);
  if (t.top < top || t.height > b.bottom - top) dy = t.top - top;
  else if (t.bottom > b.bottom - pad) dy = t.bottom - (b.bottom - pad);
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  board.scrollBy({ left: dx, top: dy, behavior: smooth && !reduce ? "smooth" : "auto" });
}

/* ---------- لایهٔ خط‌های نقشهٔ ذهنی ---------- */
function route(a, b) {
  const n = (v) => Math.round(v * 10) / 10;
  const y1 = n(a.y + a.h / 2), y2 = n(b.y + b.h / 2);
  if (b.col === a.col) {
    /* همان ستون: کمانی در سمت چپ ستون، بیرون از کارت‌ها */
    const x = n(a.x);
    const bulge = n(Math.min(30, 16 + Math.abs(y2 - y1) * 0.06));
    return "M" + x + " " + y1 + " C" + n(x - bulge) + " " + y1 + " " + n(x - bulge) + " " + y2 + " " + x + " " + y2;
  }
  /* ستون دیگر: از لبهٔ کناری کارتِ مبدأ به لبهٔ کارتِ مقصد (ستون‌های بعدی سمت چپ‌اند) */
  const left = b.col > a.col;
  const x1 = n(left ? a.x : a.x + a.w);
  const x2 = n(left ? b.x + b.w : b.x);
  const dx = n(Math.max(24, Math.abs(x2 - x1) * 0.45));
  const c1 = n(left ? x1 - dx : x1 + dx), c2 = n(left ? x2 + dx : x2 - dx);
  return "M" + x1 + " " + y1 + " C" + c1 + " " + y1 + " " + c2 + " " + y2 + " " + x2 + " " + y2;
}

function LinksLayer({ React, AopH, links, version, onRemove }) {
  const svgRef = React.useRef(null);
  const sigRef = React.useRef("");
  const [paths, setPaths] = React.useState(EMPTY);

  const measure = React.useCallback(() => {
    const svg = svgRef.current;
    const canvas = svg && svg.parentElement;
    if (!canvas || typeof canvas.getBoundingClientRect !== "function") return;
    const base = canvas.getBoundingClientRect();
    if (!base.width && !base.height) return; // محیط بدون چیدمان (jsdom)
    const box = (id) => {
      const el = canvas.querySelector('[data-cell="' + id + '"]');
      if (!el || typeof el.getBoundingClientRect !== "function") return null;
      const r = el.getBoundingClientRect();
      if (!r.width) return null;
      return { x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height, col: Number(el.getAttribute("data-col") || 0) };
    };
    const next = [];
    for (const k of links) {
      const a = box(k.from), b = box(k.to);
      if (!a || !b) continue;
      next.push({ key: k.key, id: k.id, auto: k.auto, title: k.title, d: route(a, b) });
    }
    const sig = next.map((p) => p.key + "|" + p.d).join(";");
    if (sig === sigRef.current) return;
    sigRef.current = sig;
    setPaths(next);
  }, [links]);

  React.useLayoutEffect(() => { measure(); }, [measure, version]);
  React.useEffect(() => {
    const g = typeof globalThis !== "undefined" ? globalThis : {};
    if (typeof g.addEventListener !== "function") return undefined;
    const onResize = () => measure();
    g.addEventListener("resize", onResize);
    let ro = null;
    if (typeof g.ResizeObserver === "function" && svgRef.current && svgRef.current.parentElement) {
      ro = new g.ResizeObserver(onResize);
      ro.observe(svgRef.current.parentElement);
      svgRef.current.parentElement.querySelectorAll(".aop-fs-lane").forEach((lane) => ro.observe(lane));
    }
    return () => { g.removeEventListener("resize", onResize); if (ro) ro.disconnect(); };
  }, [measure]);

  const marker = (id, cls) => AopH(
    "marker",
    { id, viewBox: "0 0 10 10", refX: "9", refY: "5", markerWidth: "6", markerHeight: "6", orient: "auto" },
    AopH("path", { d: "M0 0L10 5L0 10z", className: cls })
  );
  return AopH(
    "svg",
    { ref: svgRef, className: "aop-fs-links", "aria-hidden": "true", focusable: "false" },
    AopH("defs", null, marker("aop-fs-arrow", "aop-fs-arrowhead"), marker("aop-fs-arrow-auto", "aop-fs-arrowhead is-auto")),
    paths.map((p) => AopH(
      "g",
      { key: p.key, className: "aop-fs-linkgroup" + (p.auto ? " is-auto" : "") },
      AopH("title", null, p.title),
      AopH("path", { className: "aop-fs-link" + (p.auto ? " is-auto" : ""), d: p.d, markerEnd: p.auto ? "url(#aop-fs-arrow-auto)" : "url(#aop-fs-arrow)" }),
      !p.auto && AopH("path", { className: "aop-fs-link is-hit", d: p.d, onClick: () => onRemove(p.id) })
    ))
  );
}

export function AopMagicBoxView({
  AopH, React, G, Z, A, bt, toast,
  engine, aiCall, aiReady, E, X,
}) {
  const [instruction, setInstruction] = React.useState("");
  const [notice, setNotice] = React.useState("");
  const [layout, setLayout] = React.useState(() => {
    try { const p=JSON.parse(SafeStore().getItem("aop.foresight.layout.v2")||"{}");return {width:Math.min(800,Math.max(120,Number(p.width)||240)),height:Math.min(800,Math.max(44,Number(p.height)||44))}; } catch (_) {return {width:240,height:44};}
  });
  const requestRef = React.useRef(0);
  const [region, setRegion] = React.useState(() => engine.loadRegion(SafeStore()));
  const [view, setView] = React.useState("board"); // board | region | guide
  const [busy, setBusy] = React.useState("");
  const [error, setError] = React.useState("");
  const [editing, setEditing] = React.useState("");
  const [linking, setLinking] = React.useState("");
  const [flash, setFlash] = React.useState("");
  const [tick, setTick] = React.useState(0);
  const [armed, setArmed] = React.useState(""); // شناسهٔ ستونی که منتظر تأیید حذف است

  const instructionRef = React.useRef(null);
  const pageRef = React.useRef(null);
  const boardRef = React.useRef(null);
  React.useLayoutEffect(()=>{
    if(view!=="region"||!boardRef.current)return;
    const board=boardRef.current;let frame,alive=true;
    const align=()=>{
      const cards=[...board.querySelectorAll('.aop-magic-card')];
      cards.forEach(el=>{el.style.height='auto';});
      const heights=new Map();
      cards.forEach(el=>{const row=el.dataset.row;heights.set(row,Math.max(heights.get(row)||0,el.getBoundingClientRect().height));});
      cards.forEach(el=>{el.style.height=Math.ceil(heights.get(el.dataset.row))+'px';});
    };
    const schedule=()=>{if(!alive)return;cancelAnimationFrame(frame);frame=requestAnimationFrame(align);};
    align();
    let width=board.clientWidth;
    const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(()=>{if(board.clientWidth!==width){width=board.clientWidth;schedule();}}):null;
    observer?.observe(board);globalThis.addEventListener?.('resize',schedule);
    document.fonts?.ready.then(schedule);
    return()=>{alive=false;cancelAnimationFrame(frame);observer?.disconnect();globalThis.removeEventListener?.('resize',schedule);};
  },[region,view,layout]);

  const saved = React.useRef(false);
  const timers = React.useRef({});
  const host = React.useRef(null);
  host.current = { engine, aiCall, aiReady, E, toast };
  const regionRef = React.useRef(region);
  regionRef.current = region;
  const armedRef = React.useRef("");
  armedRef.current = armed;
  const runRef = React.useRef(null);
  const pickRef = React.useRef(null);
  const gotoRef = React.useRef(null);

  const Card = React.useMemo(() => (React.memo ? React.memo(MagicCard) : MagicCard), [React]);

  React.useEffect(()=>{
    if(typeof globalThis.addEventListener!=="function")return undefined;
    const go=()=>setView("board");
    globalThis.addEventListener("aop:magicbox-board",go);
    return ()=>globalThis.removeEventListener("aop:magicbox-board",go);
  },[]);

  React.useEffect(()=>{
    const fit=()=>{const el=instructionRef.current;if(!el)return;el.style.height="44px";el.style.height=(el.value?Math.min(80,Math.max(44,el.scrollHeight+2)):44)+"px";};
    fit();
    if(typeof globalThis.addEventListener!=="function")return undefined;
    globalThis.addEventListener("resize",fit);
    return ()=>globalThis.removeEventListener("resize",fit);
  },[view]);

  /* ساعت لحظه‌ای: هر ۳۰ ثانیه یک‌بار، و فقط وقتی چنین خانه‌ای وجود دارد */
  const hasLive = React.useMemo(() => region.lanes.some((l) => l.blocks.some((b) => b.type === "live")), [region.lanes]);
  React.useEffect(() => {
    if (!hasLive) return undefined;
    /* از globalThis استفاده می‌کنیم، نه window: اگر این ماژول در محیطی بدون
       window اجرا شود (تست، SSR) نباید کل صفحه از کار بیفتد. */
    const g = typeof globalThis !== "undefined" ? globalThis : {};
    if (typeof g.setInterval !== "function") return undefined;
    const id = g.setInterval(() => setTick((n) => n + 1), 30000);
    return () => g.clearInterval(id);
  }, [hasLive]);

  /* ذخیره: هر تغییرِ شبکه در کلید جداگانهٔ خودش نوشته می‌شود */
  React.useEffect(() => {
    if (!saved.current) { saved.current = true; return; }
    const ok = host.current.engine.saveRegion(SafeStore(), region);
    if (!ok) setError("ذخیره نشد؛ حافظهٔ مرورگر در دسترس نیست. تغییر در این نشست می‌ماند.");
  }, [region]);

  React.useEffect(() => {
    const g = typeof globalThis !== "undefined" ? globalThis : {};
    const all = timers.current;
    return () => { for (const k of Object.keys(all)) { if (typeof g.clearTimeout === "function") g.clearTimeout(all[k]); } };
  }, []);

  const now = Date.now();
  const grid = React.useMemo(() => engine.evaluateGrid(region.lanes, now), [region.lanes, tick]);
  const idIndex = React.useMemo(() => engine.indexIds(region.lanes), [region.lanes]);
  const refIndex = React.useMemo(() => engine.indexRefs(region.lanes), [region.lanes]);
  const posIndex = React.useMemo(() => {
    const m = new Map();
    region.lanes.forEach((l, li) => l.blocks.forEach((b, ri) => m.set(b.id, [li, ri])));
    return m;
  }, [region.lanes]);
  const linksByFrom = React.useMemo(() => {
    const m = new Map();
    for (const k of region.links) {
      if (!idIndex.has(k.from) || !idIndex.has(k.to)) continue;
      if (!m.has(k.from)) m.set(k.from, []);
      m.get(k.from).push([k.id, idIndex.get(k.to)]);
    }
    for (const arr of m.values()) arr.sort((x, y) => (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0));
    return m;
  }, [region.links, idIndex]);
  const depMap = React.useMemo(() => {
    const m = new Map();
    region.lanes.forEach((lane) => lane.blocks.forEach((b) => {
      if (b.type !== "formula" || !b.formula) return;
      const d = engine.refsOf(b.formula);
      const cells = d.cells.slice();
      for (const r of d.ranges) for (const ref of engine.expandRange(r, region.lanes)) cells.push(ref);
      const uniq = [...new Set(cells)].filter((ref) => refIndex.has(ref)).sort();
      if (uniq.length) m.set(b.id, uniq);
    }));
    return m;
  }, [region.lanes, refIndex, engine]);
  const linkList = React.useMemo(() => {
    const out = [];
    const seen = new Set();
    for (const k of region.links) {
      if (!idIndex.has(k.from) || !idIndex.has(k.to)) continue;
      seen.add(k.from + ">" + k.to);
      out.push({ key: "m" + k.id, id: k.id, from: k.from, to: k.to, auto: false, title: "اتصال " + idIndex.get(k.from) + " به " + idIndex.get(k.to) + " — کلیک = حذف" });
    }
    region.lanes.forEach((lane, li) => lane.blocks.forEach((b, ri) => {
      const deps = depMap.get(b.id);
      if (!deps) return;
      for (const ref of deps) {
        const from = refIndex.get(ref);
        if (!from || from === b.id) continue;
        const pair = from + ">" + b.id;
        if (seen.has(pair)) continue;
        const at = posIndex.get(from);
        if (at && at[0] === li) continue; // درون یک ستون، فلش  و برچسب «از A1» همین را نشان می‌دهند
        seen.add(pair);
        out.push({ key: "a" + b.id + "<" + ref, id: "", from, to: b.id, auto: true, title: idIndex.get(b.id) + " از " + ref + " مقدار می‌گیرد" });
      }
    }));
    return out;
  }, [region.lanes, region.links, depMap, idIndex, refIndex, posIndex]);

  const mutate = React.useCallback((fn) => { setRegion((prev) => fn(prev) || prev); }, []);

  const actions = React.useMemo(() => {
    const g = typeof globalThis !== "undefined" ? globalThis : {};
    const later = (key, fn, ms) => {
      if (typeof g.setTimeout !== "function") return;
      if (timers.current[key]) g.clearTimeout(timers.current[key]);
      timers.current[key] = g.setTimeout(fn, ms);
    };
    const cap = () => {
      const e = host.current.engine;
      if (e.countCells(regionRef.current.lanes) >= e.MAGICBOX_MAX_CELLS) {
        setError("سقف ایمنی " + e.faDigits(e.MAGICBOX_MAX_CELLS) + " خانه پر شده است؛ برای افزودن، اول خانه‌ای را حذف کن.");
        return true;
      }
      return false;
    };
    return {
      patch: (id, patch) => mutate((prev) => host.current.engine.patchBlock(prev, id, patch)),
      move: (laneId, id, dir) => mutate((prev) => host.current.engine.moveBlock(prev, id, dir)),
      remove: (laneId, id) => mutate((prev) => host.current.engine.removeBlock(prev, id)),
      insertAfter: (laneId, id) => { if (cap()) return; setError(""); mutate((prev) => host.current.engine.addBlock(prev, laneId, id)); },
      addBlock: (laneId) => { if (cap()) return; setError(""); mutate((prev) => host.current.engine.addBlock(prev, laneId)); },
      addLane: () => { if (cap()) return; setError(""); mutate((prev) => host.current.engine.addLane(prev)); },
      rename: (laneId, name) => mutate((prev) => host.current.engine.renameLane(prev, laneId, name)),
      removeLane: (laneId) => {
        if (armedRef.current === laneId) { setArmed(""); mutate((prev) => host.current.engine.removeLane(prev, laneId)); return; }
        setArmed(laneId);
        later("armed", () => setArmed(""), 3500);
      },
      clear: (id) => mutate((prev) => host.current.engine.clearBlock(prev, id)),
      run: (laneId, id) => { if (runRef.current) runRef.current(laneId, id); },
      focus: (id) => setEditing(id),
      blur: () => setEditing(""),
      link: (id) => { setError(""); setLinking((prev) => (prev === id ? "" : id)); },
      pick: (id) => { if (pickRef.current) pickRef.current(id); },
      unlink: (linkId) => mutate((prev) => host.current.engine.removeLink(prev, linkId)),
      goto: (ref) => { if (gotoRef.current) gotoRef.current(ref); },
    };
  }, [mutate]);

  /* ---------- اجرای متن کاربر ---------- */
  function interpret(laneId, blockId) {
    const h = host.current;
    const e = h.engine;
    const hit = e.findBlock(regionRef.current, blockId);
    if (!hit) return;
    const raw = hit.block.raw || "";
    if (!e.isCommand(raw)) {
      setError("این متن دستی است، نه دستور. برای دستور، متن را با «دستور» شروع کن.");
      return;
    }
    setError("");
    const instruction = e.stripCommandWord(raw);
    const ctx = e.spokenContext(regionRef.current.lanes, laneId);
    setBusy(blockId);

    Promise.resolve()
      .then(async () => {
        // ۱) مسیر محلی اول: برای دستورهای شناخته‌شده فوری و دقیق است و
        //    هیچ تأخیری از شبکه ندارد. اگر جواب داد، منتظر AI نمی‌مانیم.
        if (e.wantsLiveClock(instruction)) return { source: "LOCAL", plan: [{ name: "", blocks: [{ type: "live" }] }] };
        const quick = e.spokenToFormula(instruction, ctx);
        if (quick) return { source: "LOCAL", plan: [{ name: "", blocks: [{ type: "formula", formula: quick }] }] };
        // ۲) دستورهای پیچیده‌تر: از AI بخواه به ساختار تبدیل کند.
        if (h.aiReady && typeof h.aiCall === "function") {
          try {
            const res = await h.aiCall(e.planPrompt(instruction, regionRef.current.lanes), {
              maxTokens: 700,
              signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined,
            });
            const text = String((res && res.content) || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
            const parsed = e.validateAiPlan(h.E(JSON.parse, text));
            if (parsed && parsed.lanes) return { source: "AI", plan: parsed.lanes };
          } catch (err) {
            /* شبکه بسته یا پاسخ نامعتبر: پایین‌تر پیام می‌دهیم */
          }
        }
        return { error: "formula" };
      })
      .then((out) => {
        setBusy("");
        if (!out || out.error) {
          setError(
            "از این دستور فرمول یا ساعت درنیامد. دستورهای پشتیبانی‌شده: «دستور ساعت»، محاسبه با ارجاع خانه‌ها مثل «دستور ضرب محتوای شماره یک در محتوای شماره دو» یا «دستور جمع محتوای یک تا پنج»، و ارجاع بین ستون‌ها مثل «دستور جمع A1 با B2». برای دستورهای آزادتر، هوش مصنوعی را در تنظیمات وصل کن."
          );
          return;
        }
        mutate((prev) => e.applyPlan(prev, blockId, out.plan));
        if (h.toast) h.toast(out.source === "AI" ? "دستور با هوش مصنوعی به فرمول تبدیل شد." : "دستور به‌صورت محلی تبدیل شد.", "ok");
      })
      .catch(() => {
        setBusy("");
        setError("اجرای دستور ممکن نشد؛ دوباره تلاش کن.");
      });
  }
  runRef.current = interpret;

  function completeLink(targetId) {
    const from = linking;
    if (!from) return;
    setLinking("");
    if (from === targetId) return;
    const h = host.current;
    const e = h.engine;
    if (regionRef.current.links.some((k) => k.from === from && k.to === targetId)) {
      if (h.toast) h.toast("این اتصال از قبل هست.", "err");
      return;
    }
    mutate((prev) => e.addLink(prev, from, targetId));
    if (h.toast) h.toast("اتصال ثبت شد.", "ok");
  }
  pickRef.current = completeLink;

  function gotoCell(ref) {
    const id = refIndex.get(ref);
    if (!id) return;
    const board = boardRef.current;
    const el = board && typeof board.querySelector === "function" ? board.querySelector('[data-cell="' + id + '"]') : null;
    if (el) revealInGrid(board, el, true);
    setFlash(id);
    const g = typeof globalThis !== "undefined" ? globalThis : {};
    if (typeof g.setTimeout === "function") {
      if (timers.current.flash) g.clearTimeout(timers.current.flash);
      timers.current.flash = g.setTimeout(() => setFlash(""), 1400);
    }
  }
  gotoRef.current = gotoCell;

  /* Esc از حالت اتصال بیرون می‌آید */
  React.useEffect(() => {
    if (!linking) return undefined;
    const g = typeof globalThis !== "undefined" ? globalThis : {};
    if (typeof g.addEventListener !== "function") return undefined;
    const onKey = (ev) => { if (ev.key === "Escape") setLinking(""); };
    g.addEventListener("keydown", onKey);
    return () => g.removeEventListener("keydown", onKey);
  }, [linking]);

  /* ارتفاع صفحه: کل ویوپورت منهای هدر چسبان و نوار پایینِ موبایل */
  React.useEffect(() => {
    if (view !== "region") return undefined;
    const g = typeof globalThis !== "undefined" ? globalThis : {};
    const measure = () => {
      const el = pageRef.current;
      if (!el || typeof el.getBoundingClientRect !== "function") return;
      const top = el.getBoundingClientRect().top + (g.scrollY || 0);
      let bottom = 0;
      const doc = typeof document !== "undefined" ? document : null;
      const nav = doc && typeof doc.querySelector === "function" ? doc.querySelector("nav.fixed.bottom-0") : null;
      if (nav && !(el.closest && el.closest(".aop-magic-layer")) && typeof g.getComputedStyle === "function") {
        const cs = g.getComputedStyle(nav);
        if (cs.display !== "none" && cs.visibility !== "hidden") bottom = nav.getBoundingClientRect().height || 0;
      }
      const root = typeof document !== "undefined" ? document.documentElement : null;
      const topPx = Math.max(0, Math.round(top));
      const viewport = g.visualViewport;
      const visibleBottom = viewport && Math.abs(viewport.scale - 1) < .02
        ? (g.scrollY || 0) + viewport.offsetTop + viewport.height
        : (g.innerHeight || 0);
      const hPx = Math.max(120, Math.round(visibleBottom - top - bottom));
      if (root && root.style && root.style.setProperty) {
        root.style.setProperty("--aop-fs-top", topPx + "px");
        root.style.setProperty("--aop-fs-h", hPx + "px");
        root.style.setProperty("--aop-fs-bottom", Math.round(bottom) + "px");
      }
    };
    const rootEl = typeof document !== "undefined" ? document.documentElement : null;
    const mainEl = pageRef.current && pageRef.current.closest("main#aop-main");
    if (mainEl) mainEl.classList.add("aop-main-fs-active");
    const clearVars = () => {
      if (rootEl && rootEl.style && rootEl.style.removeProperty) {
        rootEl.style.removeProperty("--aop-fs-top");
        rootEl.style.removeProperty("--aop-fs-h");
        rootEl.style.removeProperty("--aop-fs-bottom");
      }
      if (mainEl) mainEl.classList.remove("aop-main-fs-active");
    };
    if ((g.scrollY || 0) > 0 && typeof g.scrollTo === "function") { try { g.scrollTo(0, 0); } catch (e) { /* محیط تست */ } }
    measure();
    if (typeof g.addEventListener !== "function") return clearVars;
    g.addEventListener("resize", measure);
    g.addEventListener("aop:viewport-change", measure);
    return () => {
      g.removeEventListener("resize", measure);
      g.removeEventListener("aop:viewport-change", measure);
      clearVars();
    };
  }, [view]);

  /* ستون تازه باید در دید بیاید */
  const laneCount = region.lanes.length;
  const prevLanes = React.useRef(laneCount);
  React.useEffect(() => {
    if (laneCount > prevLanes.current) {
      const board = boardRef.current;
      const last = board && typeof board.querySelector === "function" ? board.querySelector(".aop-fs-lanes > .aop-fs-lane:last-of-type") : null;
      if (last) revealInGrid(board, last.querySelector(".aop-fs-lane-head") || last, false);
    }
    prevLanes.current = laneCount;
  }, [laneCount]);

  function resultOf(b, ref) {
    if (b.type === "live") {
      const d = new Date(now);
      return { ok: true, text: engine.faDigits(d.toLocaleTimeString("fa-IR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })) };
    }
    if (b.type === "formula") {
      const res = grid.results[ref];
      if (!res) return { ok: false, text: "فرمول نامعتبر" };
      if (res.error === "empty") return { ok: false, text: "منتظر مقدار " + (res.ref || "خانه‌های ارجاع‌شده") };
      if (res.error === "div0") return { ok: false, text: "تقسیم بر صفر" };
      if (res.error === "cycle") return { ok: false, text: "ارجاع حلقوی" };
      if (res.error === "ref") return { ok: false, text: "ارجاع حذف‌شده" };
      if (res.error) return { ok: false, text: "فرمول نامعتبر" };
      return { ok: true, text: engine.faDigits(String(Math.round(res.value * 1000) / 1000)) };
    }
    return { ok: true, text: "" };
  }

  const outKeyOf = (id) => { const arr = linksByFrom.get(id); return arr ? JSON.stringify(arr) : ""; };
  const depKeyOf = (id) => { const arr = depMap.get(id); return arr ? arr.join(",") : ""; };

  React.useEffect(() => {
    try {SafeStore().setItem("aop.foresight.layout.v2",JSON.stringify(layout));}catch(_){}
  },[layout]);
  React.useEffect(() => () => {requestRef.current++;},[]);

  async function fillCells() {
    if(busy || !instruction.trim())return;
    setError("");setNotice("");
    const h=host.current, snapshot=regionRef.current, token=++requestRef.current;
    try {
      if(!h.aiReady || typeof h.aiCall!=="function")throw new Error("هوش مصنوعی در دسترس نیست؛ تنظیمات اتصال را بررسی کنید.");

      setBusy("grid");
      const result=await h.aiCall(h.engine.promptRequest(instruction,snapshot),{
        maxTokens:4000,signal:typeof AbortSignal!=="undefined"&&AbortSignal.timeout?AbortSignal.timeout(60000):undefined
      });
      if(token!==requestRef.current)return;
      if(regionRef.current!==snapshot)throw new Error("هنگام دریافت پاسخ، شبکه ویرایش شد؛ برای حفظ تغییرات شما پاسخ اعمال نشد.");
      const text=String(result?.content||"").trim().replace(/^```(?:json)?\s*/i,"").replace(/\s*```$/,"");
      const response=JSON.parse(text);
      if(response.delete&&!globalThis.confirm("سلول‌ها یا ستون‌های مشخص‌شده واقعاً حذف می‌شوند؛ ادامه می‌دهید؟"))return;
      if(response.grid){
        const {columns,rows}=response.grid;
        if(!Number.isSafeInteger(columns)||!Number.isSafeInteger(rows)||columns<0||rows<0||!Number.isSafeInteger(columns*rows))throw new Error("ابعاد پیشنهادی معتبر نیست.");
        if(columns*rows>10000&&!globalThis.confirm("ابعاد پیشنهادی بیش از ده هزار سلول دارد و ممکن است مرورگر کند شود. ادامه می‌دهید؟"))return;
        if((columns<snapshot.lanes.length||snapshot.lanes.some(l=>l.blocks.length>rows))&&!globalThis.confirm("این درخواست سلول‌های بیرون از ابعاد جدید را حذف می‌کند. ادامه می‌دهید؟"))return;
      }
      if(!response.grid){
        const extent=h.engine.promptExtent(instruction,snapshot);
        if(extent.columns*extent.rows>10000&&!globalThis.confirm("این محدوده بسیار بزرگ است و ممکن است مرورگر کند شود. ادامه می‌دهید؟"))return;
      }
      const plan=h.engine.applyPromptPlan(snapshot,response,instruction);
      setRegion(plan.region);if(plan.layout)setLayout(plan.layout);
      setNotice("درخواست روی شبکه اعمال شد؛ نتیجه را بررسی کنید.");
    }catch(err){if(token===requestRef.current)setError(err instanceof SyntaxError?"پاسخ AI قابل خواندن نبود؛ هیچ تغییری اعمال نشد.":err.message||"دریافت پاسخ ناموفق بود.");}
    finally{if(token===requestRef.current)setBusy("");}
  }
  /* ---------- صفحه‌ها ---------- */
  if (view === "guide") return guidePage();
  if (view === "region") return regionPage();

  return boardPage();

  /* ---------- ۱) جعبه: ۲ ستون × ۱۰ سطر ---------- */
  function boardPage() {
    const cells = [];
    for (let i = 0; i < 20; i++) {
      const isOpen = i === 0;
      cells.push(
        AopH(
          "button",
          {
            key: "cell" + i,
            type: "button",
            className: "aop-magic-cell" + (isOpen ? " is-open" : " is-locked"),
            disabled: !isOpen,
            "aria-disabled": !isOpen,
            "aria-label": isOpen ? "آینده‌نگری — برنامه‌ریزی کلی" : "خانهٔ قفل‌شده: " + LOCKED_HINTS[i - 1] + " — به‌زودی",
            title: isOpen ? "آینده‌نگری" : "قفل است",
            onClick: isOpen ? () => setView("region") : undefined,
          },
          AopH("span", { className: "aop-magic-cell-icon", "aria-hidden": "true" },
            isOpen ? "◈" : AopH("svg", {width:24,height:24,viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",strokeWidth:1.7,strokeLinecap:"round",strokeLinejoin:"round"},
              AopH("rect",{x:5,y:10,width:14,height:11,rx:2}),AopH("path",{d:"M8 10V7a4 4 0 0 1 8 0v3"}),AopH("path",{d:"M12 14v3"}))),
          isOpen && AopH("span", { className: "aop-magic-cell-title" }, "آینده‌نگری"),
          isOpen && AopH("span", { className: "aop-magic-cell-hint" }, "برنامه‌ریزی کلی")
        )
      );
    }
    return AopH(
      "div",
      { className: "space-y-4 aop-magicbox" },
      AopH(
        "div",
        { className: "flex flex-wrap items-end justify-between gap-3" },
        AopH(
          "div",
          null,
          AopH("div", { className: "tech text-[12px] text-cyan" }, "MAGIC BOX · PLANNING GRID"),
          AopH("h1", { className: "text-xl font-extrabold text-ink" }, "جعبهٔ جادویی"),
          AopH("p", { className: "mt-1 max-w-[62ch] text-[12.5px] leading-7 text-mute" },
            "خانه‌های برنامه‌ریزی در یک شبکهٔ ۲×۱۰. فعلاً فقط «آینده‌نگری» باز است؛ بقیه با آمدنشان باز می‌شوند.")
        ),
        AopH(A, { variant: "ghost", onClick: () => setView("guide") }, "آموزش کامل")
      ),
      error && AopH("p", { className: "aop-magic-error", role: "alert" }, error),
      AopH("div", { className: "aop-magic-board", role: "group", "aria-label": "خانه‌های جعبهٔ جادویی" }, cells)
    );
  }

  /* ---------- ۲) آینده‌نگری: شبکهٔ ستون × سطر با نقشهٔ ذهنی ---------- */
  function regionPage() {
    const lanes = region.lanes;
    const linkFrom = linking ? idIndex.get(linking) : "";
    return AopH(
      "div",
      { className: "aop-fs-page", ref: pageRef, "aria-label": "آینده‌نگری", style:{"--aop-lane-w":layout.width+"px","--aop-cell-min-h":layout.height+"px"} },
      composer(),
      notice && AopH("p",{className:"aop-fs-notice",role:"status"},notice),

      error && AopH("p", { className: "aop-magic-error aop-fs-error", role: "alert" }, error),
      linking && AopH("div", { className: "aop-fs-linkbar", role: "status" },
        AopH("span", null, "اتصال از " + linkFrom + " — خانهٔ مقصد را انتخاب کن."),
        AopH("button", { type: "button", className: "aop-fs-tool", onClick: () => setLinking("") }, "لغو")),

      /* بوم شبکه: اسکرول افقی و عمودی در همین کادر */
      AopH("div", { className: "aop-fs-scroll", ref: boardRef, tabIndex: 0, role: "region", "aria-label": "شبکهٔ آینده‌نگری؛ پیمایش افقی و عمودی",
        onKeyDown: (ev) => {
          if (ev.target !== ev.currentTarget || ev.altKey || ev.ctrlKey || ev.metaKey) return;
          const grid = ev.currentTarget;
          const keys = { ArrowLeft: [-80, 0], ArrowRight: [80, 0], ArrowUp: [0, -80], ArrowDown: [0, 80], PageUp: [0, -grid.clientHeight * .8], PageDown: [0, grid.clientHeight * .8] };
          const delta = keys[ev.key];
          if (!delta || (delta[0] && grid.scrollWidth <= grid.clientWidth) || (delta[1] && grid.scrollHeight <= grid.clientHeight)) return;
          ev.preventDefault();
          grid.scrollBy({ left: delta[0], top: delta[1], behavior: "auto" });
        } },
        AopH("div", { className: "aop-fs-canvas" },
          AopH("div", { className: "aop-fs-lanes", role: "group", "aria-label": "شبکهٔ آینده‌نگری" },
            lanes.map((lane, li) => laneView(lane, li)),
            AopH("button", { type: "button", className: "aop-fs-lane-new", onClick: actions.addLane, title: "افزودن ستون تازه" }, "+ ستون تازه"))))
    );
  }

  function composer(){
    return AopH("section",{className:"aop-fs-composer","aria-label":"دستیار آینده‌نگری"},
      AopH("form",{className:"aop-fs-request","aria-busy":busy==="grid",onSubmit:ev=>{ev.preventDefault();fillCells();}},
        AopH("label",{htmlFor:"aop-fs-instruction"},"چه چیزی می‌خواهید بسازید؟"),
        AopH("textarea",{id:"aop-fs-instruction",ref:instructionRef,rows:1,maxLength:6000,value:instruction,onChange:ev=>{setInstruction(ev.target.value);const el=ev.target;el.style.height="44px";el.style.height=(el.value?Math.min(80,Math.max(44,el.scrollHeight+2)):44)+"px";},placeholder:"آنچه می‌خواهید در سلول‌ها بنویسیم، شرح دهید…"}),
        AopH("div",{className:"aop-fs-request-actions"},
          AopH("button",{type:"submit",className:"aop-fs-submit",disabled:!!busy||!instruction.trim(),title:"شرح و محتوای شبکه برای AI ارسال می‌شود"},busy==="grid"?"در حال انجام…":"پر کردن با AI"),
          busy==="grid"&&AopH("button",{type:"button",className:"aop-fs-tool",onClick:()=>{requestRef.current++;setBusy("");setNotice("درخواست لغو شد؛ پاسخ احتمالی اعمال نمی‌شود.");}},"لغو درخواست"))));
  }

  function laneView(lane, li) {
    const key = engine.laneKey(li);
    const n = lane.blocks.length;
    return AopH(
      "section",
      { key: lane.id, className: "aop-fs-lane", "aria-label": "ستون " + key + (lane.name ? " — " + lane.name : "") },
      /* سرستون: فقط نام ستون */
      AopH("header", { className: "aop-fs-lane-head" },
        AopH("input", {
          className: "aop-fs-lane-name",
          value: lane.name,
          maxLength: 60,
          placeholder: "ستون " + key,
          "aria-label": "نام ستون " + key,
          title: "نام ستون " + key,
          onChange: (ev) => actions.rename(lane.id, ev.target.value),
          onKeyDown: (ev) => { if (ev.key === "Enter" && ev.currentTarget && ev.currentTarget.blur) ev.currentTarget.blur(); },
        })),
      AopH("ol", { className: "aop-magic-chain", "aria-label": "خانه‌های ستون " + key },
        lane.blocks.map((b, i) => {
          const ref = key + (i + 1);
          const res = resultOf(b, ref);
          return AopH(Card, {
            key: b.id,
            React, AopH, engine, a: actions, laneId: lane.id, minHeight:layout.height,
            block: b, cellRef: ref, col: li, row: i,
            label: b.label && !/^زمینهٔ /.test(b.label) ? b.label : "",
            resultText: res.text, resultOk: res.ok,
            busy: busy === b.id, editing: editing === b.id,
            linking: linking === b.id, pickable: !!linking && linking !== b.id,
            first: i === 0, last: i === n - 1, canRemove: n > 1,
            outKey: outKeyOf(b.id), depKey: depKeyOf(b.id), flash: flash === b.id,
          });
        })),
      AopH("div", { className: "aop-fs-lane-foot" },
        AopH("button", { type: "button", className: "aop-fs-add", onClick: () => actions.addBlock(lane.id), title: "افزودن خانه به ستون " + key }, "+ خانه"),
        region.lanes.length > 1 && AopH("button", { type: "button", className: "aop-fs-lane-del" + (armed === lane.id ? " is-armed" : ""), onClick: () => actions.removeLane(lane.id), title: "حذف ستون " + key }, armed === lane.id ? "حذف شود؟ دوباره بزن" : "حذف ستون"))
    );
  }

  /* ---------- ۳) آموزش کامل ---------- */
  function guidePage() {
    const demo = [
      "دستور ضرب محتوای شمارهٔ یک در محتوای شمارهٔ دو",
      "دستور جمع محتوای یک تا محتوای پنج",
      "دستور میانگین محتوای یک و محتوای دو و محتوای سه",
      "دستور جمع A1 با B2",
      "دستور جمع ستون ۲ شمارهٔ ۳ با محتوای یک",
      "دستور ساعت لحظه‌ای",
    ];
    return AopH(
      "div",
      { className: "space-y-4 aop-magicbox" },
      AopH("div", { className: "flex flex-wrap items-center gap-2" },
        AopH(A, { variant: "ghost", onClick: () => setView("region") }, " بازگشت به آینده‌نگری"),
        AopH("div", { className: "flex-1" },
          AopH("div", { className: "tech text-[12px] text-cyan" }, "MAGIC BOX · GUIDE"),
          AopH("h1", { className: "text-xl font-extrabold text-ink" }, "آموزش جعبهٔ جادویی"))),

      AopH("section", { className: "aop-magic-guide" },
        AopH("h2", null, "۱) جعبه چیست؟"),
        AopH("p", null, "جعبهٔ جادویی از «انبار» باز می‌شود. بیست خانه دارد در دو ستون و ده سطر. خانه‌های قفل‌شده فعلاً بسته‌اند. تنها خانهٔ باز، «آینده‌نگری» است که برای برنامه‌ریزی کلی است."),

        AopH("h2", null, "۲) آینده‌نگری: ستون و سطر"),
        AopH("p", null, "آینده‌نگری یک صفحهٔ کامل است، نه یک پنجرهٔ کوچک. صفحه یک شبکه است: هر ستون یک نام دارد (فقط اسم؛ رویش بزن و عوضش کن) و سطرهای خودش را دارد که با ستون‌های دیگر هم‌ردیف می‌مانند. تعداد ستون و سطر محدودیتی ندارد. ستون‌ها کنار هم‌اند و با اسکرول افقی (یا کشیدن انگشت روی گوشی) دیده می‌شوند؛ هیچ دکمه‌ای برای عوض کردن تعداد ستون لازم نیست."),
        AopH("ul", { className: "aop-magic-cases" },
          AopH("li", null, AopH("b", null, "ستون تازه: "), "دکمهٔ «+ ستون تازه» در انتهای ستون‌ها."),
          AopH("li", null, AopH("b", null, "خانهٔ تازه: "), "از دکمهٔ «+ خانه» یا شرح پرامپت برای ساخت سطرهای تازه استفاده کنید."),
          AopH("li", null, AopH("b", null, "جابه‌جایی: "), "ترتیب دلخواه خانه‌ها را در پرامپت توضیح دهید."),
          AopH("li", null, AopH("b", null, "حذف ستون: "), "دکمهٔ «حذف ستون» در پایین ستون؛ برای اطمینان دو بار بزن.")),

        AopH("h2", null, "۳) نشانی خانه‌ها"),
        AopH("p", null, "هر خانه یک نشانی دارد مثل A1 یا B3: حرف = ستون، عدد = سطر. ستون اول A است، ستون دوم B و همین‌طور تا Z و بعد AA. نشانی روی هر کارت نوشته شده است."),

        AopH("h2", null, "۴) دو حالت نوشتن"),
        AopH("p", null, "اگر فقط بنویسی، متن خودت ذخیره می‌شود. اگر می‌خواهی سیستم کاری انجام دهد، جمله را با کلمهٔ «دستور» شروع کن:"),
        AopH("ul", { className: "aop-magic-cases" },
          AopH("li", null, AopH("b", null, "دستی: "), "«خرید خانه تا پنج سال دیگر»"),
          AopH("li", null, AopH("b", null, "دستور: "), "«دستور ضرب محتوای شمارهٔ یک در محتوای شمارهٔ دو»")),

        AopH("h2", null, "۵) فرمول و اتصال بین خانه‌ها"),
        AopH("p", null, "در دستور، به هر خانه‌ای در هر ستونی می‌توانی اشاره کنی: با شمارهٔ سطر در ستون خودت («محتوای شمارهٔ دو»)، با نشانی («A1»، «B2»)، یا با نام ستون («ستون بودجه شمارهٔ ۱»). چهار عمل اصلی، پرانتز، عدد، بازه (A1:A5) و توابع SUM، AVG، MIN، MAX و COUNT مجاز است. لازم نیست فرمول اکسل یاد بگیری؛ متن فارسی را می‌نویسی و سیستم آن را به فرمول تبدیل می‌کند."),
        AopH("ul", { className: "aop-magic-cases" }, demo.map((d, i) => AopH("li", { key: "d" + i }, AopH("code", null, d)))),

        AopH("h2", null, "۶) هم‌ترازی سطرها"),
        AopH("p", null, "خانه‌های هم‌ردیف در همهٔ ستون‌ها کنار هم می‌مانند. متن بلند ارتفاع همان سطر را در همهٔ ستون‌ها هماهنگ افزایش می‌دهد. خانهٔ فرمولی فقط نتیجه یا خطا را نشان می‌دهد؛ فرمول با پرامپت قابل تغییر است و روی عنوان نتیجه نیز در دسترس است. اتصال‌ها و نشانگرهای جهت‌دار در جدول نمایش داده نمی‌شوند."),

        AopH("h2", null, "۷) ساعت لحظه‌ای"),
        AopH("p", null, "اگر جایی «ساعت لحظه‌ای» بنویسی، همان خانه ساعت جاری را نشان می‌دهد و هر نیم دقیقه به‌روز می‌شود."),

        AopH("h2", null, "۸) محاسبه و خطاها"),
        AopH("p", null, "برای اینکه فرمول کار کند، خانه‌های ارجاع‌داده‌شده باید عدد داشته باشند. اگر خالی باشند، کنار فرمول می‌نویسد «منتظر مقدار A1». «تقسیم بر صفر» و «ارجاع حلقوی» (دو خانه که به هم وابسته‌اند) هم به‌جای خطای فنی، به فارسی گزارش می‌شوند. اگر خانه‌ای را حذف کنی، ارجاع به آن «ارجاع حذف‌شده» می‌شود."),

        AopH("h2", null, "۹) هوش مصنوعی چه می‌کند؟"),
        AopH("p", null, "هوش مصنوعی فقط دستور تو را به ساختار تبدیل می‌کند؛ هیچ توضیحی اضافه نمی‌کند و آنچه ساخته قبل از اعمال اعتبارسنجی می‌شود. اگر مدل در دسترس نباشد یا پاسخ نامعتبر باشد، همان دستور به‌صورت محلی و با همین قواعد پارس می‌شود."),

        AopH("h2", null, "۱۰) محدودهٔ امنیت"),
        AopH("p", null, "فرمول فقط می‌تواند عدد و چهار عمل و ارجاع خانه داشته باشد. هیچ متن، اسکریپت یا تابع دلخواهی اجرا نمی‌شود.")

      ));
  }
}

function SafeStore() {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch (e) {}
  return { getItem: () => null, setItem: () => {} };
}
