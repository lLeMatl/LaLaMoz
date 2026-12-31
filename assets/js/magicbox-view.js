/* LaLaMoz — مینی اکسل / جعبهٔ جادویی (نمای صفحه)
   ------------------------------------------------------------------
   فقط UI است: هیچ کلید ذخیره‌سازی مشترکی با aop.state.v1 ندارد و از
   AopH/xe/G/Z/A/bt میزبانی می‌گیرد. منطق در magicbox-engine.js است.
   حسابی که با AI یا فرمول ساخته می‌شود پیش از اعمال اعتبارسنجی می‌شود و
   اجرای هیچ متنی به‌عنوان کد ممکن نیست.

   امکانات حرفه‌ای: نوارابزار، نوار فرمول و جعبهٔ نشانی، شمارهٔ ردیف،
   انتخاب تک/بازه، پیمایش و ویرایش با صفحه‌کلید، کپی/برش/چسبندگی با
   جابه‌جایی نسبی ارجاع‌ها، دستگیرهٔ پر کردن، تاریخچهٔ undo/redo،
   جستجو/جایگزینی، قالب‌بندی، مرتب‌سازی، درج/حذف، واردات/صادرات CSV. */

export const AOP_MAGICBOX_CSS = "__AOP_MAGICBOX_CSS__";

const LOCKED_HINTS = [
  "برنامهٔ سالانه", "بودجه", "سفر", "مهارت", "کتاب", "پروژهٔ شخصی",
  "سلامت بلندمدت", " خانواده", "مالی", "تحصیل", "شغل", "عادت‌ها",
  "یادگیری", "ایده‌ها", "زمان‌بندی", "اهداف ماهانه", "روتین", "شبکهٔ ارتباطی",
  "آرشیو",
];

const EMPTY = [];
const NUM_LABELS = { general: "عمومی", number: "عدد", percent: "درصد", currency: "ارز", date: "تاریخ" };
const ALIGN_LABELS = { start: "راست", center: "وسط", end: "چپ" };
const ALIGN_ORDER = ["start", "center", "end"];
const RIBBON_TABS = [
  { id: "home", label: "خانه", english: "Home" },
  { id: "formulas", label: "فرمول‌ها", english: "Formulas" },
  { id: "data", label: "داده", english: "Data" },
  { id: "view", label: "نمایش", english: "View" },
  { id: "about", label: "درباره", english: "About" },
];
const FONT_CHOICES = [
  ["inherit", "پیش‌فرض"], ["Vazirmatn", "وزیرمتن"], ["Vazir", "وزیر"],
  ["Arial", "Arial"], ["Tahoma", "Tahoma"], ["Lato", "Lato"], ["monospace", "Monospace"],
];
const FONT_SIZE_CHOICES = [12, 14, 16, 18, 20, 24, 28, 32];
const FORMULA_TEMPLATES = [
  ["SUM", "=SUM(A1:A5)", "جمع بازه"],
  ["AVERAGE", "=AVERAGE(A1:A5)", "میانگین بازه"],
  ["MIN", "=MIN(A1:A5)", "کمینه"],
  ["MAX", "=MAX(A1:A5)", "بیشینه"],
  ["COUNT", "=COUNT(A1:A5)", "شمارش اعداد"],
  ["IF", '=IF(A1>0,"بله","خیر")', "شرط"],
  ["IFERROR", "=IFERROR(A1/B1,0)", "مدیریت خطا"],
  ["ROUND", "=ROUND(A1,2)", "گرد کردن"],
];
const FORMAT_ALIGNS = new Set(["start", "center", "end"]);
const FORMAT_FONT_SIZES = new Set([12, 14, 16, 18, 20, 24, 28, 32]);
const FORMAT_FONT_FAMILIES = new Set(["inherit", "Vazirmatn", "Vazir", "Arial", "Tahoma", "Lato", "monospace"]);
const FORMAT_BORDERS = new Set(["none", "all", "top", "bottom", "left", "right", "horizontal", "vertical"]);
const SAFE_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

function SafeStore() {
  try { if (typeof localStorage !== "undefined") return localStorage; } catch (e) {}
  return { getItem: () => null, setItem: () => {} };
}

const parseSelection = (text, E) => {
  const s = String(text || "").trim().toUpperCase().replace(/^\$/, "");
  if (!s) return null;
  if (/^[A-Z]+$/.test(s)) {
    const c = E.laneIndex(s);
    return c < 0 ? null : { c1: c, r1: 1, c2: c, r2: Infinity };
  }
  if (/^\d+$/.test(s)) {
    const r = Number(s);
    return r < 1 ? null : { c1: 0, r1: r, c2: Infinity, r2: r };
  }
  const parts = s.split(":");
  if (parts.length > 2) return null;
  const a = E.parseRef(parts[0]), b = E.parseRef(parts[1] || parts[0]);
  if (!a || !b) return null;
  return {
    c1: Math.min(a.col, b.col), r1: Math.min(a.row, b.row),
    c2: Math.max(a.col, b.col), r2: Math.max(a.row, b.row),
  };
};
const selectionToText = (sel, lanes, E) => {
  if (!sel) return "";
  const c2 = Math.min(sel.c2, lanes.length - 1);
  const r2 = Math.min(sel.r2, Math.max(1, ...lanes.map((l) => l.blocks.length)));
  const c1 = Math.min(sel.c1, c2), r1 = Math.min(sel.r1, r2);
  const a = E.cellRef(c1, r1 - 1), b = E.cellRef(c2, r2 - 1);
  return a === b ? a : a + ":" + b;
};
const clampSel = (sel, lanes) => {
  if (!sel || !lanes.length) return null;
  const maxC = lanes.length - 1;
  const maxR = Math.max(1, ...lanes.map((l) => l.blocks.length));
  const c1 = Math.max(0, Math.min(sel.c1, maxC)), c2 = Math.max(0, Math.min(sel.c2, maxC));
  const r1 = Math.max(1, Math.min(sel.r1, maxR)), r2 = Math.max(1, Math.min(sel.r2, maxR));
  return { c1, r1, c2, r2 };
};
const isSameSel = (a, b) => !!a && !!b && a.c1 === b.c1 && a.r1 === b.r1 && a.c2 === b.c2 && a.r2 === b.r2;
const inSel = (sel, col, row) => !!sel && col >= Math.min(sel.c1, sel.c2) && col <= Math.max(sel.c1, sel.c2) && row + 1 >= Math.min(sel.r1, sel.r2) && row + 1 <= Math.max(sel.r1, sel.r2);

/* Only whitelisted values reach inline styles. This keeps imported JSON and AI
   output from becoming a CSS/HTML injection channel. */
function cellStyle(fmt) {
  const f = fmt && typeof fmt === "object" ? fmt : {};
  const style = {};
  if (FORMAT_ALIGNS.has(f.align)) style.textAlign = f.align;
  if (f.bold === true) style.fontWeight = 700;
  if (f.italic === true) style.fontStyle = "italic";
  if (f.underline === true) style.textDecorationLine = "underline";
  if (FORMAT_FONT_SIZES.has(f.fontSize)) style.fontSize = f.fontSize + "px";
  if (typeof f.fontName === "string" && FORMAT_FONT_FAMILIES.has(f.fontName) && f.fontName !== "inherit") style.fontFamily = f.fontName;
  if (typeof f.color === "string" && SAFE_COLOR.test(f.color)) style.color = f.color;
  if (typeof f.background === "string" && (SAFE_COLOR.test(f.background) || f.background === "transparent")) style.background = f.background;
  if (typeof f.border === "string" && FORMAT_BORDERS.has(f.border)) {
    if (f.border === "none") style.borderStyle = "none";
    else {
      style.borderStyle = "solid";
      style.borderWidth = "1px";
      if (f.border === "top") { style.borderBottom = "0"; style.borderLeft = "0"; style.borderRight = "0"; }
      if (f.border === "bottom") { style.borderTop = "0"; style.borderLeft = "0"; style.borderRight = "0"; }
      if (f.border === "left") { style.borderTop = "0"; style.borderBottom = "0"; style.borderRight = "0"; }
      if (f.border === "right") { style.borderTop = "0"; style.borderBottom = "0"; style.borderLeft = "0"; }
      if (f.border === "horizontal") { style.borderLeft = "0"; style.borderRight = "0"; }
      if (f.border === "vertical") { style.borderTop = "0"; style.borderBottom = "0"; }
    }
  }
  return style;
}

/* ---------- یک خانه (کارت کامل) ---------- */
function MagicCard({ React, AopH, engine, a, laneId, block, cellRef: ref, label, resultText, resultOk, busy, editing, linking, pickable, canRemove, outKey, depKey, flash, col, row, minHeight, selected, inRange, active, fmt, canTabNext, canTabPrev, onPickCell, onStartFill }) {
  const out = outKey ? JSON.parse(outKey) : EMPTY;
  const deps = depKey ? depKey.split(",") : EMPTY;
  const raw = block.raw || "";
  const inputRef = React.useRef(null);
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
    let alive = true;
    if (typeof document !== "undefined" && document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (alive) fitInput(); });
    return () => { alive = false; if (observer) observer.disconnect(); if (typeof g.removeEventListener === "function") g.removeEventListener("resize", resize); };
  }, [fitInput, block.type]);

  const command = engine.isCommand(raw);
  const cls = "aop-magic-card" +
    (block.type === "formula" ? " is-formula" : "") +
    (block.type === "live" ? " is-live" : "") +
    (editing ? " is-editing" : "") +
    (linking ? " is-linking" : "") +
    (pickable ? " is-pickable" : "") +
    (flash ? " is-flash" : "") +
    (selected ? " is-selected" : "") +
    (inRange ? " is-in-range" : "") +
    (busy ? " is-busy" : "");
  const stop = (fn) => (ev) => { ev.stopPropagation(); fn(); };
  const pick = () => a.pick(block.id);
  const align = fmt && fmt.align ? fmt.align : "start";
  return AopH(
    "li",
    { className: "aop-magic-step" },
    AopH(
      "div",
      {
        className: cls,
        "data-cell": block.id,
        "data-ref": ref,
        "data-col": col,
        "data-row": row,
        tabIndex: pickable ? 0 : undefined,
        role: pickable ? "button" : "group",
        "aria-label": pickable ? "وصل کردن به " + ref : "سلول " + ref,
        style: cellStyle(fmt),
        onClick: (ev) => {
          if (pickable) { ev.stopPropagation(); pick(); return; }
          if (linking) return;
          onPickCell(col, row, ev);
        },
        onPointerDown: (ev) => {
          if (pickable || linking) return;
          if (ev.target && ev.target.tagName === "TEXTAREA") return;
          onPickCell(col, row, ev);
        },
        onKeyDown: (ev) => { if (ev.target === ev.currentTarget && (ev.key === "Enter" || ev.key === " ")) { ev.preventDefault(); if (pickable) pick(); else onPickCell(col, row, ev); } },
      },
      AopH(
        "div",
        { className: "aop-magic-card-head" },
        AopH("span", { className: "aop-magic-slot", title: "نشانی این خانه در شبکه" }, ref),
        label && AopH("span", { className: "aop-magic-label" }, label)
      ),

      block.type === "live" && AopH("p", { className: "aop-magic-result is-live", role: "status" }, resultText),
      block.type !== "live" && (block.type !== "formula" || raw) && AopH("textarea", {
        className: "aop-magic-input",
        ref: inputRef,
        value: raw,
        rows: 1,
        placeholder: "",
        "aria-label": ref + " — متن سلول",
        style: { ...cellStyle(fmt), textAlign: align },
        onFocus: () => a.focus(block.id, col, row),
        onBlur: () => a.blur(),
        onChange: (ev) => a.input(block.id, ev.target.value),
        onKeyDown: (ev) => {
          if (ev.key === "ArrowDown" || ev.key === "ArrowUp" || ev.key === "Enter" || ev.key === "Tab" || ev.key === "Escape") {
            ev.stopPropagation();
            if (ev.key === "Enter") { ev.preventDefault(); a.moveSelection(0, ev.shiftKey ? -1 : 1, true); }
            else if (ev.key === "Tab") {
              if (ev.shiftKey ? canTabPrev : canTabNext) { ev.preventDefault(); a.moveSelection(ev.shiftKey ? -1 : 1, 0, true); }
              else return;
            }
            else if (ev.key === "Escape") { ev.currentTarget.blur(); }
            else return;
          }
        },
      }),

      block.type === "formula" && AopH("p", {
        className: "aop-magic-result" + (resultOk ? "" : " is-error"), role: "status", title: block.formula,
        style: cellStyle(fmt),
      }, resultText),

      (command || (out.length > 0 && out.some((x) => !x[2])) || deps.length > 0) && AopH("div", { className: "aop-mb-rel", "aria-hidden": "true" },
        deps.map((d) => AopH("span", { key: "d" + d, className: "aop-mb-rel-deps" }, "← " + d)),
        out.filter((x) => !x[2]).map((x) => AopH("span", { key: "o" + x[0], className: "aop-mb-rel-out" }, "→ " + x[1]))
      ),

      active && !pickable && AopH("span", {
        className: "aop-mb-fillhandle",
        title: "کشیدن برای پر کردن سلول‌های هم‌ردیف یا هم‌ستون",
        "aria-hidden": "true",
        onPointerDown: stop(() => onStartFill(col, row)),
      }),
      canRemove && AopH("button", {
        type: "button",
        className: "aop-mb-cell-del",
        title: "حذف این خانه",
        "aria-label": "حذف خانهٔ " + ref,
        onClick: stop(() => a.remove(laneId, block.id)),
      }, "×")
    )
  );
}

/* Move only the grid, not the whole document, when following a connection. */
function revealInGrid(board, target, smooth) {
  if (!board || !target || typeof board.scrollBy !== "function") return;
  const b = board.getBoundingClientRect(), t = target.getBoundingClientRect();
  const pad = 14, head = board.querySelector(".aop-fs-lane-head, .aop-ows-colhead");
  const top = b.top + (head ? head.getBoundingClientRect().height : 0) + pad;
  let dx = 0, dy = 0;
  if (t.right > b.right - pad) dx = t.right - (b.right - pad);
  else if (t.left < b.left + pad) dx = t.left - (b.left + pad);
  if (t.top < top || t.height > b.bottom - top) dy = t.top - top;
  else if (t.bottom > b.bottom - pad) dy = t.bottom - (b.bottom - pad);
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  board.scrollBy({ left: dx, top: dy, behavior: smooth && !reduce ? "smooth" : "auto" });
}

export function AopMagicBoxView({
  AopH, React, G, Z, A, bt, toast,
  engine, aiCall, aiReady, E, X,
}) {
  const [instruction, setInstruction] = React.useState("");
  const [notice, setNotice] = React.useState("");
  const [layout, setLayout] = React.useState(() => {
    try { const p = JSON.parse(SafeStore().getItem("aop.foresight.layout.v2") || "{}"); return { width: Math.min(800, Math.max(120, Number(p.width) || 240)), height: Math.min(800, Math.max(44, Number(p.height) || 44)) }; } catch (_) { return { width: 240, height: 44 }; }
  });
  const requestRef = React.useRef(0);
  const [region, setRegion] = React.useState(() => engine.loadRegion(SafeStore()));
  const [gridMode, setGridMode] = React.useState(() => engine.hasMerges(region));
  const [view, setView] = React.useState("board");
  const [compact, setCompact] = React.useState(() => {
    if (typeof globalThis.matchMedia !== "function") return false;
    return globalThis.matchMedia("(max-width: 1200px)").matches;
  });
  const [advancedOpen, setAdvancedOpen] = React.useState(false);
  const [ribbonTab, setRibbonTab] = React.useState("home");
  const [busy, setBusy] = React.useState("");
  const [error, setError] = React.useState("");
  const [editing, setEditing] = React.useState("");
  const [linking, setLinking] = React.useState("");
  const [flash, setFlash] = React.useState("");
  const [tick, setTick] = React.useState(0);
  const [armed, setArmed] = React.useState("");
  const [sel, setSel] = React.useState(null);
  const [findOpen, setFindOpen] = React.useState(false);
  const [findQuery, setFindQuery] = React.useState("");
  const [replaceText, setReplaceText] = React.useState("");
  const [findCursor, setFindCursor] = React.useState(0);
  const [nameDraft, setNameDraft] = React.useState("");
  const [formulaDraft, setFormulaDraft] = React.useState("");
  const [saveState, setSaveState] = React.useState("saved");

  const instructionRef = React.useRef(null);
  const pageRef = React.useRef(null);
  const boardRef = React.useRef(null);
  const fileRef = React.useRef(null);
  const historyRef = React.useRef(null);
  if (!historyRef.current) historyRef.current = engine.createHistory(region);
  const clipboardRef = React.useRef(null);
  const dragRef = React.useRef(null);

  React.useLayoutEffect(() => {
    if (view !== "region" || !boardRef.current || gridMode) return;
    const board = boardRef.current;
    let frame, alive = true;
    const align = () => {
      const cards = [...board.querySelectorAll(".aop-magic-card")];
      cards.forEach((el) => { el.style.height = "auto"; });
      const heights = new Map();
      cards.forEach((el) => {
        const row = el.dataset.row;
        heights.set(row, Math.max(heights.get(row) || 0, el.getBoundingClientRect().height));
      });
      cards.forEach((el) => { el.style.height = Math.ceil(heights.get(el.dataset.row)) + "px"; });
      const railHeads = [...board.querySelectorAll(".aop-fs-rowhead")];
      const rail = board.querySelector(".aop-mb-rowrail");
      if (rail) {
        const railTop = rail.getBoundingClientRect().top;
        railHeads.forEach((el, i) => {
          const first = board.querySelector('.aop-fs-lane .aop-magic-card[data-row="' + i + '"]');
          if (!first) return;
          const r = first.getBoundingClientRect();
          el.style.top = Math.round(r.top - railTop) + "px";
          el.style.height = Math.ceil(r.height) + "px";
        });
      }
    };
    const raf = (f) => (globalThis.requestAnimationFrame || ((fn) => setTimeout(fn, 16)))(f);
    const caf = (id) => (globalThis.cancelAnimationFrame || clearTimeout)(id);
    const schedule = () => { if (!alive) return; caf(frame); frame = raf(align); };
    align();
    let width = board.clientWidth;
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => { if (board.clientWidth !== width) { width = board.clientWidth; schedule(); } }) : null;
    observer?.observe(board);
    globalThis.addEventListener?.("resize", schedule);
    globalThis.document?.fonts?.ready?.then?.(schedule);
    return () => { alive = false; caf(frame); observer?.disconnect(); globalThis.removeEventListener?.("resize", schedule); };
  }, [region, view, layout, gridMode]);

  React.useEffect(() => {
    if (engine.hasMerges(region)) setGridMode(true);
  }, [region, engine]);

  const saved = React.useRef(false);
  const timers = React.useRef({});
  const host = React.useRef(null);
  host.current = { engine, aiCall, aiReady, E, toast };
  const regionRef = React.useRef(region);
  regionRef.current = region;
  const selRef = React.useRef(sel);
  selRef.current = sel;
  const armedRef = React.useRef("");
  armedRef.current = armed;
  const runRef = React.useRef(null);
  const pickRef = React.useRef(null);
  const gotoRef = React.useRef(null);
  const Card = React.useMemo(() => (React.memo ? React.memo(MagicCard) : MagicCard), [React]);

  React.useEffect(() => {
    if (typeof globalThis.addEventListener !== "function") return undefined;
    const go = () => setView("board");
    globalThis.addEventListener("aop:magicbox-board", go);
    return () => globalThis.removeEventListener("aop:magicbox-board", go);
  }, []);

  React.useEffect(() => {
    const media = typeof globalThis.matchMedia === "function" ? globalThis.matchMedia("(max-width: 1200px)") : null;
    const fit = () => setCompact(!!media?.matches);
    fit();
    media?.addEventListener?.("change", fit);
    if (typeof globalThis.addEventListener !== "function") return () => media?.removeEventListener?.("change", fit);
    globalThis.addEventListener("resize", fit);
    return () => { globalThis.removeEventListener("resize", fit); media?.removeEventListener?.("change", fit); };
  }, []);

  React.useEffect(() => {
    const fit = () => {
      const el = instructionRef.current;
      if (!el) return;
      const base = compact ? 64 : 44;
      el.style.height = base + "px";
      el.style.height = (el.value ? Math.min(80, Math.max(base, el.scrollHeight + 2)) : base) + "px";
    };
    fit();
    if (typeof globalThis.addEventListener !== "function") return undefined;
    globalThis.addEventListener("resize", fit);
    return () => globalThis.removeEventListener("resize", fit);
  }, [view, compact]);

  const hasLive = React.useMemo(() => region.lanes.some((l) => l.blocks.some((b) => b.type === "live")), [region.lanes]);
  React.useEffect(() => {
    if (!hasLive) return undefined;
    const g = typeof globalThis !== "undefined" ? globalThis : {};
    if (typeof g.setInterval !== "function") return undefined;
    const id = g.setInterval(() => setTick((n) => n + 1), 30000);
    return () => g.clearInterval(id);
  }, [hasLive]);

  React.useEffect(() => {
    if (!saved.current) { saved.current = true; return; }
    const ok = host.current.engine.saveRegion(SafeStore(), region);
    setSaveState(ok ? "saved" : "error");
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
      out.push({ key: "m" + k.id, id: k.id, from: k.from, to: k.to, auto: false });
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
        if (at && at[0] === li) continue;
        seen.add(pair);
        out.push({ key: "a" + b.id + "<" + ref, id: "", from, to: b.id, auto: true });
      }
    }));
    return out;
  }, [region.lanes, region.links, depMap, idIndex, refIndex, posIndex]);

  /* Commit any structural/content change to React + history atomically. */
  const commit = React.useCallback((fn, coalesceKey = "") => {
    let result = null;
    setRegion((prev) => {
      const next = fn(prev) || prev;
      if (next !== prev) {
        result = next;
        historyRef.current.push(next, coalesceKey);
      }
      return next;
    });
    return result;
  }, []);

  const mutate = React.useCallback((fn) => { commit(fn); }, [commit]);

  React.useEffect(() => {
    if (!sel) return;
    const clamped = clampSel(sel, region.lanes);
    if (!isSameSel(clamped, sel)) setSel(clamped);
  }, [region.lanes, sel]);

  const activeRef = sel ? sel.c1 + ":" + sel.r1 : "";
  const activeBlock = React.useMemo(() => {
    if (!sel) return null;
    const ref = engine.cellRef(Math.min(sel.c1, sel.c2), Math.min(sel.r1, sel.r2) - 1);
    const p = engine.parseRef(ref);
    const merge = p && typeof engine.mergeMap === "function"
      ? engine.mergeMap(region).find((m) => p.col >= m.c1 && p.col <= m.c2 && p.row >= m.r1 && p.row <= m.r2)
      : null;
    const anchor = merge ? engine.cellRef(merge.c1, merge.r1 - 1) : ref;
    const id = refIndex.get(anchor);
    return id ? engine.findBlock(region, id)?.block : null;
  }, [sel, refIndex, region, engine]);

  React.useEffect(() => { setNameDraft(sel ? selectionToText(sel, region.lanes, engine) : ""); }, [sel, region.lanes]);
  React.useEffect(() => { setFormulaDraft(activeBlock ? (activeBlock.raw || "") : ""); }, [activeBlock]);

  const stats = React.useMemo(() => engine.selectionStats(region, sel), [region, sel]);
  const clampedSel = React.useMemo(() => clampSel(sel, region.lanes), [sel, region.lanes]);

  const later = React.useCallback((key, fn, ms) => {
    const g = typeof globalThis !== "undefined" ? globalThis : {};
    if (typeof g.setTimeout !== "function") return;
    if (timers.current[key]) g.clearTimeout(timers.current[key]);
    timers.current[key] = g.setTimeout(fn, ms);
  }, []);

  const revealCell = React.useCallback((c, r) => {
    const board = boardRef.current;
    const ref = engine.cellRef(c, r - 1);
    const id = refIndex.get(ref);
    const el = board && id ? board.querySelector('[data-cell="' + id + '"]') : null;
    if (el) revealInGrid(board, el, true);
  }, [refIndex]);

  const moveSelection = React.useCallback((dc, dr, focusEditor = false) => {
    const base = clampSel(selRef.current || { c1: 0, r1: 1, c2: 0, r2: 1 }, regionRef.current.lanes);
    const c = Math.max(0, Math.min(regionRef.current.lanes.length - 1, base.c1 + dc));
    const maxR = Math.max(1, ...regionRef.current.lanes.map((l) => l.blocks.length));
    const r = Math.max(1, Math.min(maxR, base.r1 + dr));
    const next = { c1: c, r1: r, c2: c, r2: r };
    setSel(next);
    setTimeout(() => revealCell(c, r), 0);
    if (focusEditor) {
      const id = engine.indexRefs(regionRef.current.lanes).get(engine.cellRef(c, r - 1));
      if (id) {
        const el = boardRef.current?.querySelector('[data-cell="' + id + '"] textarea');
        if (el) el.focus({ preventScroll: true });
      }
    }
  }, [engine, revealCell]);

  const actions = React.useMemo(() => {
    const cap = () => {
      const e = host.current.engine;
      if (e.countCells(regionRef.current.lanes) >= e.MAGICBOX_MAX_CELLS) {
        setError("سقف ایمنی خانه پر شده است؛ برای افزودن، اول خانه‌ای را حذف کن.");
        return true;
      }
      return false;
    };
    const setCellByRef = (ref, raw, coalesce = "") => {
      try {
        commit((prev) => host.current.engine.setCellInput(prev, ref, raw), coalesce);
        setError("");
        return true;
      } catch (ex) { setError(ex.message || "ویرایش ممکن نشد."); return false; }
    };
    const currentSel = () => clampSel(selRef.current || { c1: 0, r1: 1, c2: 0, r2: 1 }, regionRef.current.lanes);
    return {
      patch: (id, patch) => mutate((prev) => host.current.engine.patchBlock(prev, id, patch)),
      merge: () => {
        const s = currentSel();
        try {
          const next = host.current.engine.mergeRegion(regionRef.current, s);
          commit(() => next);
          setSel(s);
          setGridMode(true);
          setError("");
        } catch (ex) { setError(ex.message || "ادغام ممکن نشد."); }
      },
      unmerge: () => {
        const s = currentSel();
        const next = host.current.engine.unmergeRegion(regionRef.current, s);
        if (next === regionRef.current) { setError("سلول انتخاب‌شده ادغام نیست."); return; }
        commit(() => next);
        setError("");
      },
      input: (id, raw) => {
        const hit = host.current.engine.findBlock(regionRef.current, id);
        if (!hit) return;
        const ref = engine.cellRef(hit.li, hit.ri);
        setCellByRef(ref, raw, "input:" + id);
      },
      move: (laneId, id, dir) => mutate((prev) => host.current.engine.moveBlock(prev, id, dir)),
      remove: (laneId, id) => {
        mutate((prev) => host.current.engine.removeBlock(prev, id));
        setSel(null);
      },
      insertAfter: (laneId, id) => { if (cap()) return; setError(""); mutate((prev) => host.current.engine.addBlock(prev, laneId, id)); },
      addBlock: (laneId) => { if (cap()) return; setError(""); mutate((prev) => host.current.engine.addBlock(prev, laneId)); },
      addLane: () => { if (cap()) return; setError(""); mutate((prev) => host.current.engine.addLane(prev)); },
      rename: (laneId, name) => mutate((prev) => host.current.engine.renameLane(prev, laneId, name), "lane:" + laneId),
      removeLane: (laneId) => {
        if (armedRef.current === laneId) {
          setArmed(""); mutate((prev) => host.current.engine.removeLane(prev, laneId)); setSel(null); return;
        }
        setArmed(laneId);
        later("armed", () => setArmed(""), 3500);
      },
      clear: (id) => mutate((prev) => host.current.engine.clearBlock(prev, id)),
      run: (laneId, id) => { if (runRef.current) runRef.current(laneId, id); },
      focus: (id, col, row) => { setEditing(id); setSel({ c1: col, r1: row + 1, c2: col, r2: row + 1 }); },
      blur: () => setEditing(""),
      link: (id) => { setError(""); setLinking((prev) => (prev === id ? "" : id)); },
      pick: (id) => { if (pickRef.current) pickRef.current(id); },
      unlink: (linkId) => mutate((prev) => host.current.engine.removeLink(prev, linkId)),
      goto: (ref) => { if (gotoRef.current) gotoRef.current(ref); },
      moveSelection,
      undo: () => { const p = historyRef.current.undo(); if (p !== regionRef.current) { setRegion(p); setError(""); } },
      redo: () => { const p = historyRef.current.redo(); if (p !== regionRef.current) { setRegion(p); setError(""); } },
      format: (patch, clear = false) => {
        const s = currentSel();
        const e = host.current.engine;
        const refs = e.selectionCells(regionRef.current, s);
        if (!refs.length) return;
        const ids = new Set(refs.map((r) => e.indexRefs(regionRef.current.lanes).get(r)));
        mutate((prev) => {
          let next = prev;
          for (const id of ids) {
            const hit = e.findBlock(next, id);
            if (!hit) continue;
            next = e.patchBlock(next, id, { fmt: clear ? undefined : { ...(hit.block.fmt || {}), ...patch } });
          }
          return next;
        });
      },
      clearFormat: () => actions.format({}, true),
      rowOp: (kind) => {
        const s = currentSel(), e = host.current.engine;
        const row = Math.min(s.r1, s.r2);
        const fn = kind === "insert" ? e.insertRow : e.deleteRow;
        try { mutate((prev) => fn(prev, row)); setError(""); } catch (ex) { setError(ex.message); }
      },
      colOp: (kind) => {
        const s = currentSel(), e = host.current.engine;
        const col = Math.min(s.c1, s.c2);
        mutate((prev) => (kind === "insert" ? e.insertColumn(prev, col) : e.deleteColumn(prev, col)));
      },
      sort: (desc) => {
        const s = currentSel(), e = host.current.engine;
        mutate((prev) => e.sortRange(prev, s, s.c1, desc));
      },
      deleteSelection: () => {
        const s = currentSel(), e = host.current.engine;
        const ids = new Set(e.selectionCells(regionRef.current, s).map((r) => e.indexRefs(regionRef.current.lanes).get(r)));
        mutate((prev) => {
          let next = prev;
          for (const id of ids) if (id && e.findBlock(next, id)) next = e.clearBlock(next, id);
          return next;
        });
      },
      copySelection: async (cut) => {
        const s = currentSel(), e = host.current.engine;
        const cols = Math.max(s.c1, s.c2) - Math.min(s.c1, s.c2) + 1;
        const rows = Math.max(s.r1, s.r2) - Math.min(s.r1, s.r2) + 1;
        if (cols * rows > e.MAGICBOX_MAX_SELECTION_CELLS) return;
        const matrix = [];
        for (let r = Math.min(s.r1, s.r2); r <= Math.max(s.r1, s.r2); r++) {
          const line = [];
          for (let c = Math.min(s.c1, s.c2); c <= Math.max(s.c1, s.c2); c++) {
            const ref = engine.cellRef(c, r - 1);
            const id = e.indexRefs(regionRef.current.lanes).get(ref);
            const b = id && e.findBlock(regionRef.current, id)?.block;
            line.push(b ? (b.type === "formula" ? "=" + b.formula : (b.raw || "")) : "");
          }
          matrix.push(line);
        }
        clipboardRef.current = { anchor: { c1: s.c1, r1: s.r1, c2: s.c1, r2: s.r1 }, matrix };
        const text = e.regionToDelimited(e.matrixToRegion(matrix), "\t", { computed: false });
        try {
          if (typeof globalThis.navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
          }
        } catch (_) {}
        if (cut) actions.deleteSelection();
        if (host.current.toast) host.current.toast(cut ? "بریده شد." : "کپی شد.", "ok");
      },
      paste: async (clipText) => {
        const s = currentSel(), e = host.current.engine;
        const anchor = engine.cellRef(Math.min(s.c1, s.c2), Math.min(s.r1, s.r2) - 1);
        try {
          if (clipboardRef.current) {
            const next = e.pasteMatrix(regionRef.current, anchor, clipboardRef.current.matrix);
            commit(() => next);
            setError("");
            return;
          }
          if (typeof clipText !== "string" || !clipText.trim()) return;
          const matrix = e.parseDelimited(clipText);
          const next = e.pasteMatrix(regionRef.current, anchor, matrix);
          commit(() => next);
          setError("");
        } catch (ex) { setError(ex.message || "چسباندن ممکن نشد."); }
      },
      fill: (source, bounds) => {
        try {
          const next = host.current.engine.fillRange(regionRef.current, source, bounds);
          commit(() => next);
          setSel(bounds);
          setError("");
        } catch (ex) { setError(ex.message || "پر کردن ممکن نشد."); }
      },
      importFile: async (file) => {
        if (!file) return;
        const e = host.current.engine;
        if (file.size > e.MAGICBOX_MAX_IMPORT_BYTES) { setError("فایل بزرگ‌تر از ۲ مگابایت است."); return; }
        try {
          const text = await file.text();
          let next;
          if (/\.ows$/i.test(file.name)) next = e.regionFromOws(text);
          else if (/\.json$/i.test(file.name) || text.trim().startsWith("{")) {
            const data = JSON.parse(text);
            next = data && Array.isArray(data.sheets) ? e.regionFromOws(data) : e.normalizeRegion(data);
          } else next = e.matrixToRegion(e.parseDelimited(text));
          if (!globalThis.confirm("واردات، شبکهٔ فعلی را جایگزین می‌کند. ادامه می‌دهید؟")) return;
          historyRef.current.reset(next);
          setRegion(next);
          setSel(null);
          setError("");
          if (host.current.toast) host.current.toast("فایل با موفقیت وارد شد.", "ok");
        } catch (ex) { setError("فایل قابل خواندن نبود؛ هیچ تغییری اعمال نشد."); }
      },
      download: (delimiter, ext) => {
        const e = host.current.engine;
        const text = e.regionToDelimited(regionRef.current, delimiter);
        const blob = new Blob(["\uFEFF" + text], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "lalamoz-mini-excel." + ext;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      downloadOws: () => {
        const e = host.current.engine;
        const blob = new Blob([JSON.stringify(e.regionToOws(regionRef.current))], { type: "application/json;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "lalamoz-mini-excel.ows";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
    };
  }, [commit, mutate, later, moveSelection, revealCell]);

  /* ---------- اجرای متن کاربر ---------- */
  function interpret(laneId, blockId) {
    const h = host.current;
    const e = h.engine;
    const hit = e.findBlock(regionRef.current, blockId);
    if (!hit) return;
    const raw = hit.block.raw || "";
    if (!e.isCommand(raw)) {
      setError("این متن دستی است، نه دستور. برای دستور، متن را با «دستور» شروع کن یا با «=» فرمول بنویس.");
      return;
    }
    setError("");
    const instruction = e.stripCommandWord(raw);
    const ctx = e.spokenContext(regionRef.current.lanes, laneId);
    setBusy(blockId);

    Promise.resolve()
      .then(async () => {
        if (e.wantsLiveClock(instruction)) return { source: "LOCAL", plan: [{ name: "", blocks: [{ type: "live" }] }] };
        const quick = e.spokenToFormula(instruction, ctx);
        if (quick) return { source: "LOCAL", plan: [{ name: "", blocks: [{ type: "formula", formula: quick }] }] };
        if (h.aiReady && typeof h.aiCall === "function") {
          try {
            const res = await h.aiCall(e.planPrompt(instruction, regionRef.current.lanes), {
              maxTokens: 700,
              signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined,
            });
            const text = String((res && res.content) || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
            const parsed = e.validateAiPlan(h.E(JSON.parse, text));
            if (parsed && parsed.lanes) return { source: "AI", plan: parsed.lanes };
          } catch (err) { /* شبکه بسته یا پاسخ نامعتبر */ }
        }
        return { error: "formula" };
      })
      .then((out) => {
        setBusy("");
        if (!out || out.error) {
          setError("از این دستور فرمول یا ساعت درنیامد. دستورهای پشتیبانی‌شده: «دستور ساعت»، محاسبه با ارجاع خانه‌ها مثل «دستور ضرب محتوای شماره یک در محتوای شماره دو» یا «دستور جمع محتوای یک تا پنج»، و ارجاع بین ستون‌ها مثل «دستور جمع A1 با B2». برای دستورهای آزادتر، هوش مصنوعی را در تنظیمات وصل کن.");
          return;
        }
        commit((prev) => e.applyPlan(prev, blockId, out.plan));
        if (h.toast) h.toast(out.source === "AI" ? "دستور با هوش مصنوعی به فرمول تبدیل شد." : "دستور به‌صورت محلی تبدیل شد.", "ok");
      })
      .catch(() => { setBusy(""); setError("اجرای دستور ممکن نشد؛ دوباره تلاش کن."); });
  }
  runRef.current = interpret;

  function completeLink(targetId) {
    const from = linking;
    if (!from) return;
    setLinking("");
    if (from === targetId) return;
    const h = host.current, e = h.engine;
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
    later("flash", () => setFlash(""), 1400);
  }
  gotoRef.current = gotoCell;

  React.useEffect(() => {
    if (!linking) return undefined;
    const g = typeof globalThis !== "undefined" ? globalThis : {};
    if (typeof g.addEventListener !== "function") return undefined;
    const onKey = (ev) => { if (ev.key === "Escape") setLinking(""); };
    g.addEventListener("keydown", onKey);
    return () => g.removeEventListener("keydown", onKey);
  }, [linking]);

  /* Global pointerup ends drag-select / fill-handle drag. */
  React.useEffect(() => {
    const endDrag = () => {
      const d = dragRef.current;
      if (!d) return;
      dragRef.current = null;
      if (d.kind === "fill" && d.source && d.bounds) actions.fill(d.source, d.bounds);
    };
    globalThis.addEventListener?.("pointerup", endDrag);
    return () => globalThis.removeEventListener?.("pointerup", endDrag);
  }, [actions]);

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
    const mainEl = pageRef.current && pageRef.current.closest("main#aop-main-content");
    const shellEl = mainEl && mainEl.closest("#aop-main");
    if (mainEl) mainEl.classList.add("aop-main-fs-active");
    if (shellEl) shellEl.classList.add("aop-main-fs-active");
    const clearVars = () => {
      if (rootEl && rootEl.style && rootEl.style.removeProperty) {
        rootEl.style.removeProperty("--aop-fs-top");
        rootEl.style.removeProperty("--aop-fs-h");
        rootEl.style.removeProperty("--aop-fs-bottom");
      }
      if (mainEl) mainEl.classList.remove("aop-main-fs-active");
      if (shellEl) shellEl.classList.remove("aop-main-fs-active");
    };
    if ((g.scrollY || 0) > 0 && typeof g.scrollTo === "function") { try { g.scrollTo(0, 0); } catch (e) {} }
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
      if (res.error) return { ok: false, text: engine.formatErrorFa(res.error) + (res.ref ? " " + res.ref : "") };
      const formatted = engine.formatCellValue(res.value, b.fmt, now);
      return { ok: true, text: formatted || engine.faDigits(String(Math.round(res.value * 1e9) / 1e9)) };
    }
    const fmt = engine.formatCellValue(grid.typed[ref], b.fmt, now);
    return { ok: true, text: fmt || "" };
  }

  const outKeyOf = (id) => { const arr = linksByFrom.get(id); return arr ? JSON.stringify(arr) : ""; };
  const depKeyOf = (id) => { const arr = depMap.get(id); return arr ? arr.join(",") : ""; };

  React.useEffect(() => {
    try { SafeStore().setItem("aop.foresight.layout.v2", JSON.stringify(layout)); } catch (_) {}
  }, [layout]);
  React.useEffect(() => () => { requestRef.current++; }, []);

  async function fillCells() {
    if (busy || !instruction.trim()) return;
    setError(""); setNotice("");
    const h = host.current, snapshot = regionRef.current, token = ++requestRef.current;
    try {
      if (!h.aiReady || typeof h.aiCall !== "function") throw new Error("هوش مصنوعی در دسترس نیست؛ تنظیمات اتصال را بررسی کنید.");
      setBusy("grid");
      const result = await h.aiCall(h.engine.promptRequest(instruction, snapshot), {
        maxTokens: 4000, signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(60000) : undefined,
      });
      if (token !== requestRef.current) return;
      if (regionRef.current !== snapshot) throw new Error("هنگام دریافت پاسخ، شبکه ویرایش شد؛ برای حفظ تغییرات شما پاسخ اعمال نشد.");
      const text = String(result?.content || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
      const response = JSON.parse(text);
      if (response.delete && !globalThis.confirm("سلول‌ها یا ستون‌های مشخص‌شده واقعاً حذف می‌شوند؛ ادامه می‌دهید؟")) return;
      if (response.grid) {
        const { columns, rows } = response.grid;
        if (!Number.isSafeInteger(columns) || !Number.isSafeInteger(rows) || columns < 0 || rows < 0 || !Number.isSafeInteger(columns * rows)) throw new Error("ابعاد پیشنهادی معتبر نیست.");
        if (columns * rows > 10000 && !globalThis.confirm("ابعاد پیشنهادی بیش از ده هزار سلول دارد و ممکن است مرورگر کند شود. ادامه می‌دهید؟")) return;
        if ((columns < snapshot.lanes.length || snapshot.lanes.some((l) => l.blocks.length > rows)) && !globalThis.confirm("این درخواست سلول‌های بیرون از ابعاد جدید را حذف می‌کند. ادامه می‌دهید؟")) return;
      }
      if (!response.grid) {
        const extent = h.engine.promptExtent(instruction, snapshot);
        if (extent.columns * extent.rows > 10000 && !globalThis.confirm("این محدوده بسیار بزرگ است و ممکن است مرورگر کند شود. ادامه می‌دهید؟")) return;
      }
      const plan = h.engine.applyPromptPlan(snapshot, response, instruction);
      historyRef.current.push(plan.region);
      setRegion(plan.region);
      if (plan.layout) setLayout(plan.layout);
      setNotice("درخواست روی شبکه اعمال شد؛ نتیجه را بررسی کنید.");
    } catch (err) {
      if (token === requestRef.current) setError(err instanceof SyntaxError ? "پاسخ AI قابل خواندن نبود؛ هیچ تغییری اعمال نشد." : err.message || "دریافت پاسخ ناموفق بود.");
    } finally { if (token === requestRef.current) setBusy(""); }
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
      cells.push(AopH("button", {
        key: "cell" + i, type: "button",
        className: "aop-magic-cell" + (isOpen ? " is-open" : " is-locked"),
        disabled: !isOpen, "aria-disabled": !isOpen,
        "aria-label": isOpen ? "مینی اکسل — برنامه‌ریزی کلی" : "خانهٔ قفل‌شده: " + LOCKED_HINTS[i - 1] + " — به‌زودی",
        title: isOpen ? "مینی اکسل" : "قفل است",
        onClick: isOpen ? () => setView("region") : undefined,
      },
      AopH("span", { className: "aop-magic-cell-icon", "aria-hidden": "true" },
        isOpen ? "◈" : AopH("svg", { width: 24, height: 24, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round" },
          AopH("rect", { x: 5, y: 10, width: 14, height: 11, rx: 2 }), AopH("path", { d: "M8 10V7a4 4 0 0 1 8 0v3" }), AopH("path", { d: "M12 14v3" }))),
      isOpen && AopH("span", { className: "aop-magic-cell-title" }, "مینی اکسل"),
      isOpen && AopH("span", { className: "aop-magic-cell-hint" }, "برنامه‌ریزی کلی")
      ));
    }
    return AopH("div", { className: "space-y-4 aop-magicbox aop-magic-panel" },
      AopH("div", { className: "flex flex-wrap items-end justify-between gap-3" },
        AopH("div", null,
          AopH("div", { className: "tech text-[12px] text-cyan" }, "MAGIC BOX · PLANNING GRID"),
          AopH("h2", { className: "text-xl font-extrabold text-ink" }, "جعبهٔ جادویی"),
          AopH("p", { className: "mt-1 max-w-[62ch] text-[12.5px] leading-7 text-mute" }, "خانه‌های برنامه‌ریزی در یک شبکهٔ ۲×۱۰. فعلاً فقط «مینی اکسل» باز است؛ بقیه با آمدنشان باز می‌شوند.")),
        AopH(A, { variant: "ghost", onClick: () => setView("guide") }, "آموزش کامل")),
      error && AopH("p", { className: "aop-magic-error", role: "alert" }, error),
      AopH("div", { className: "aop-magic-board", role: "group", "aria-label": "خانه‌های جعبهٔ جادویی" }, cells)
    );
  }

  /* ---------- OpenWebSheet-style ribbon, backed by the safe LaLaMoz engine ---------- */
  function ribbon() {
    const activeFmt = activeBlock?.fmt || {};
    const button = (key, label, title, fn, disabled = false, active = false) => AopH("button", {
      key, type: "button", className: "aop-mb-btn aop-ows-button" + (active ? " is-active" : ""),
      "data-aop-action": key, title, "aria-label": title, "aria-pressed": active || undefined,
      disabled: !!disabled, onClick: fn,
    }, label);
    const select = (key, label, value, onChange, options) => AopH("select", {
      key, className: "aop-mb-select aop-ows-select", "aria-label": label, value,
      onChange: (ev) => onChange(ev.target.value),
    }, options.map(([v, text]) => AopH("option", { key: String(v), value: String(v) }, text)));
    const insertFormula = (formula) => {
      const s = clampedSel;
      if (!s) { setError("ابتدا یک سلول انتخاب کنید."); return; }
      const id = activeBlock?.id || refIndex.get(engine.cellRef(Math.min(s.c1, s.c2), Math.min(s.r1, s.r2) - 1));
      if (!id) { setError("سلول مقصد در شبکه وجود ندارد."); return; }
      actions.input(id, formula);
    };
    const colorValue = (value, fallback) => /^#[0-9a-f]{6}$/i.test(value || "") ? value : fallback;
    const home = AopH("div", { className: "aop-ows-panel-row" },
      AopH("div", { className: "aop-ows-group" },
        AopH("span", { className: "aop-ows-group-label" }, "قلم"),
        AopH("div", { className: "aop-ows-controls" },
          select("font", "خانواده قلم", activeFmt.fontName || "inherit", (v) => actions.format({ fontName: v }), FONT_CHOICES),
          select("font-size", "اندازه قلم", String(activeFmt.fontSize || 16), (v) => actions.format({ fontSize: Number(v) }), FONT_SIZE_CHOICES.map((n) => [n, engine.faDigits(n)])))),
      AopH("div", { className: "aop-ows-group" },
        AopH("span", { className: "aop-ows-group-label" }, "سبک متن"),
        AopH("div", { className: "aop-ows-controls" },
          button("bold-ribbon", "B", "پررنگ", () => actions.format({ bold: !activeFmt.bold }), false, !!activeFmt.bold),
          button("italic", "I", "ایتالیک", () => actions.format({ italic: !activeFmt.italic }), false, !!activeFmt.italic),
          button("underline", "U", "زیرخط", () => actions.format({ underline: !activeFmt.underline }), false, !!activeFmt.underline),
          select("align-ribbon", "تراز متن", activeFmt.align || "start", (v) => actions.format({ align: v }), ALIGN_ORDER.map((k) => [k, ALIGN_LABELS[k]])))),
      AopH("div", { className: "aop-ows-group" },
        AopH("span", { className: "aop-ows-group-label" }, "رنگ و حاشیه"),
        AopH("div", { className: "aop-ows-controls" },
          AopH("label", { className: "aop-ows-color", title: "رنگ متن" }, "رنگ متن",
            AopH("input", { type: "color", "aria-label": "رنگ متن سلول", value: colorValue(activeFmt.color, "#000000"), onChange: (ev) => actions.format({ color: ev.target.value }) })),
          AopH("label", { className: "aop-ows-color", title: "رنگ پس‌زمینه" }, "پس‌زمینه",
            AopH("input", { type: "color", "aria-label": "رنگ پس‌زمینه سلول", value: colorValue(activeFmt.background, "#ffffff"), onChange: (ev) => actions.format({ background: ev.target.value }) })),
          select("border", "حاشیه سلول", activeFmt.border || "all", (v) => actions.format({ border: v }), [
            ["all", "همه"], ["top", "بالا"], ["bottom", "پایین"], ["left", "چپ"], ["right", "راست"],
            ["horizontal", "افقی"], ["vertical", "عمودی"], ["none", "بدون"],
          ]))),
      AopH("div", { className: "aop-ows-group" },
        AopH("span", { className: "aop-ows-group-label" }, "ساختار"),
        AopH("div", { className: "aop-ows-controls" },
          button("merge", activeBlock?.merge ? "تفکیک سلول" : "ادغام سلول", activeBlock?.merge ? "تفکیک ادغام انتخاب‌شده" : "ادغام بازهٔ انتخاب‌شده", activeBlock?.merge ? actions.unmerge : actions.merge),
          button("clear-format", "پاک کردن قالب", "حذف قالب‌بندی سلول‌های انتخاب‌شده", actions.clearFormat)))
    );
    const formulas = AopH("div", { className: "aop-ows-panel-row" },
      AopH("div", { className: "aop-ows-group aop-ows-group-wide" },
        AopH("span", { className: "aop-ows-group-label" }, "الگوهای فرمول — فقط توابع امن موتور"),
        AopH("div", { className: "aop-ows-controls aop-ows-formula-grid" }, FORMULA_TEMPLATES.map(([name, formula, label]) => AopH("button", {
          key: name, type: "button", className: "aop-mb-btn aop-ows-button", "data-ows-formula": name,
          title: label + " — " + formula, "aria-label": label + " — " + formula,
          onClick: () => insertFormula(formula),
        }, name)))),
      AopH("div", { className: "aop-ows-group" },
        AopH("span", { className: "aop-ows-group-label" }, "دستیار هوشمند"),
        AopH("div", { className: "aop-ows-controls" },
          button("ai-fill", "پر کردن با AI", "انتقال فوکوس به درخواست هوشمند", () => document.getElementById("aop-fs-instruction")?.focus()),
          button("formula-guide", "راهنمای فرمول", "آموزش فرمول‌های پشتیبانی‌شده", () => setView("guide")))));
    const data = AopH("div", { className: "aop-ows-panel-row" },
      AopH("div", { className: "aop-ows-group" },
        AopH("span", { className: "aop-ows-group-label" }, "سطر و ستون"),
        AopH("div", { className: "aop-ows-controls" },
          button("row-insert-ribbon", "+ سطر", "درج سطر", () => actions.rowOp("insert")),
          button("row-delete-ribbon", "− سطر", "حذف سطر", () => actions.rowOp("delete")),
          button("col-insert-ribbon", "+ ستون", "درج ستون", () => actions.colOp("insert")),
          button("col-delete-ribbon", "− ستون", "حذف ستون", () => actions.colOp("delete")))),
      AopH("div", { className: "aop-ows-group" },
        AopH("span", { className: "aop-ows-group-label" }, "مرتب‌سازی و جستجو"),
        AopH("div", { className: "aop-ows-controls" },
          button("sort-asc-ribbon", "↑ صعودی", "مرتب‌سازی صعودی", () => actions.sort(false)),
          button("sort-desc-ribbon", "↓ نزولی", "مرتب‌سازی نزولی", () => actions.sort(true)),
          button("find-ribbon", "⌕ جستجو", "جستجو و جایگزینی", () => setFindOpen((v) => !v)))),
      AopH("div", { className: "aop-ows-group" },
        AopH("span", { className: "aop-ows-group-label" }, "پرونده"),
        AopH("div", { className: "aop-ows-controls" },
          button("import-ribbon", "واردات", "واردات CSV/TSV/JSON", () => fileRef.current?.click()),
          button("export-csv-ribbon", "CSV", "صادرات CSV", () => actions.download(",", "csv")),
          button("export-tsv-ribbon", "TSV", "صادرات TSV", () => actions.download("\t", "tsv")),
          button("export-ows-ribbon", "OWS", "صادرات سند OpenWebSheet", actions.downloadOws))));
    const viewPanel = AopH("div", { className: "aop-ows-panel-row" },
      AopH("div", { className: "aop-ows-group" },
        AopH("span", { className: "aop-ows-group-label" }, "چیدمان"),
        AopH("div", { className: "aop-ows-controls" },
          button("grid-view", gridMode ? "نمای کارت‌ها" : "نمای شبکه", "تغییر بین شبکهٔ حرفه‌ای و کارت‌های مینی اکسل", () => setGridMode((v) => !v), false, gridMode),
          button("find-view", "جستجو", "باز کردن جستجو", () => setFindOpen(true)))));
    const about = AopH("div", { className: "aop-ows-about" },
      AopH("strong", null, "OpenWebSheet · الگوی رابط حرفه‌ای"),
      AopH("span", null, "این نمای RTL توسط LaLaMoz و با موتور فرمول امن موجود ساخته شده است؛ کد eval بالادست استفاده نمی‌شود."),
      AopH("a", { href: "./docs/openwebsheet-integration.md" }, "OpenWebSheet · MIT"));
    return AopH("div", { className: "aop-ows-ribbon" },
      AopH("div", { className: "aop-ows-tabs", role: "tablist", "aria-label": "تب‌های نوار مینی اکسل" },
        RIBBON_TABS.map((tab) => AopH("button", {
          key: tab.id, type: "button", role: "tab", className: "aop-ows-tab" + (ribbonTab === tab.id ? " is-active" : ""),
          "data-ows-tab": tab.id, "aria-selected": ribbonTab === tab.id, "aria-label": tab.label + " — " + tab.english,
          onClick: () => setRibbonTab(tab.id),
        }, tab.label))),
      AopH("div", { className: "aop-ows-panel", role: "tabpanel", "aria-label": "ابزارهای " + RIBBON_TABS.find((t) => t.id === ribbonTab)?.label },
        ribbonTab === "home" && home,
        ribbonTab === "formulas" && formulas,
        ribbonTab === "data" && data,
        ribbonTab === "view" && viewPanel,
        ribbonTab === "about" && about));
  }

  /* ---------- نوارابزار حرفه‌ای ---------- */
  function toolbar() {
    const btn = (key, label, title, fn, disabled) => AopH("button", {
      key, type: "button", className: "aop-mb-btn", "data-aop-action": key,
      title, "aria-label": title, disabled: !!disabled, onClick: fn,
    }, label);
    const activeFmt = activeBlock?.fmt || {};
    return AopH("div", { className: "aop-mb-desktop" },
      ribbon(),
      AopH("div", { className: "aop-mb-toolbar", role: "toolbar", "aria-label": "ابزارهای سریع مینی اکسل" },
      btn("undo", "↶ واگرد", "واگرد (Ctrl+Z)", actions.undo, !historyRef.current.canUndo),
      btn("redo", "↷ بازگرد", "بازگرد (Ctrl+Y)", actions.redo, !historyRef.current.canRedo),
      AopH("span", { className: "aop-mb-sep", key: "s1", "aria-hidden": "true" }),
      btn("bold", "B", "پررنگ کردن سلول‌های انتخاب‌شده", () => actions.format({ bold: !activeFmt.bold })),
      AopH("select", {
        key: "align", className: "aop-mb-select", "aria-label": "تراز متن",
        value: activeFmt.align || "start",
        onChange: (ev) => actions.format({ align: ev.target.value }),
      }, ALIGN_ORDER.map((k) => AopH("option", { key: k, value: k }, ALIGN_LABELS[k]))),
      AopH("select", {
        key: "numfmt", className: "aop-mb-select", "aria-label": "قالب عددی",
        value: activeFmt.num || "general",
        onChange: (ev) => actions.format({ num: ev.target.value }),
      }, Object.entries(NUM_LABELS).map(([k, v]) => AopH("option", { key: k, value: k }, v))),
      AopH("span", { className: "aop-mb-sep", key: "s2", "aria-hidden": "true" }),
      btn("row-insert", "+ سطر", "درج سطر بالا", () => actions.rowOp("insert")),
      btn("row-delete", "− سطر", "حذف سطر", () => actions.rowOp("delete")),
      btn("col-insert", "+ ستون", "درج ستون چپ", () => actions.colOp("insert")),
      btn("col-delete", "− ستون", "حذف ستون", () => actions.colOp("delete")),
      AopH("span", { className: "aop-mb-sep", key: "s3", "aria-hidden": "true" }),
      btn("sort-asc", "↑ مرتب", "مرتب‌سازی صعودی ستون انتخاب‌شده", () => actions.sort(false)),
      btn("sort-desc", "↓ مرتب", "مرتب‌سازی نزولی ستون انتخاب‌شده", () => actions.sort(true)),
      btn("find", "⌕ جستجو", "جستجو و جایگزینی", () => setFindOpen((v) => !v)),
      AopH("span", { className: "aop-mb-sep", key: "s4", "aria-hidden": "true" }),
      btn("import", "واردات", "واردات فایل CSV/TSV/JSON", () => fileRef.current?.click()),
      btn("export-csv", "CSV", "صادرات به CSV (مقادیر محاسبه‌شده)", () => actions.download(",", "csv")),
      btn("export-tsv", "TSV", "صادرات به TSV برای اکسل", () => actions.download("\t", "tsv")),
      btn("export-ows", "OWS", "صادرات سند OpenWebSheet", actions.downloadOws),
      btn("guide", "؟ راهنما", "آموزش و میان‌برها", () => setView("guide"))
      ));
  }

  function toolGroup(title, controls) {
    return AopH("fieldset", { className: "aop-mb-toolgroup" },
      AopH("legend", { className: "aop-mb-toolgroup-label" }, title), controls);
  }

  function mobileToolbar() {
    if (!compact) return toolbar();
    const tool = (key, label, title, disabled, fn, extra = {}) => AopH("button", {
      key, type: "button", className: "aop-mb-btn", "data-aop-action": key,
      title, "aria-label": title, disabled: !!disabled, onClick: fn, ...extra,
    }, label);
    const activeFmt = activeBlock?.fmt || {};
    return AopH("div", { className: "aop-mb-mobile" },
      AopH("div", { className: "aop-mb-mobile-primary", role: "toolbar", "aria-label": "ابزارهای اصلی مینی اکسل" },
        tool("undo", "↶ واگرد", "واگرد (Ctrl+Z)", !historyRef.current.canUndo, actions.undo),
        tool("redo", "↷ بازگرد", "بازگرد (Ctrl+Y)", !historyRef.current.canRedo, actions.redo),
        tool("find", "⌕ جستجو", "جستجو و جایگزینی", false, () => setFindOpen((v) => !v)),
        tool("advanced", compact && !advancedOpen ? "⚙ ابزارها" : "× بستن",
          compact && !advancedOpen ? "نمایش همهٔ ابزارهای مینی اکسل" : "بستن ابزارهای پیشرفته",
          false, () => setAdvancedOpen((value) => !value), { "aria-expanded": advancedOpen, "aria-controls": "aop-mb-advanced-panel" })),
      advancedOpen && AopH("div", { id: "aop-mb-advanced-panel", className: "aop-mb-mobile-advanced", role: "region", "aria-label": "ابزارهای پیشرفته مینی اکسل" },
        ribbon(),
        toolGroup("سطر و ستون", AopH("div", { className: "aop-mb-toolrow" },
          tool("row-insert", "+ سطر", "درج سطر بالا", false, () => actions.rowOp("insert")),
          tool("row-delete", "− سطر", "حذف سطر", false, () => actions.rowOp("delete")),
          tool("col-insert", "+ ستون", "درج ستون چپ", false, () => actions.colOp("insert")),
          tool("col-delete", "− ستون", "حذف ستون", false, () => actions.colOp("delete")))),
        toolGroup("فرمت و مرتب‌سازی", AopH("div", { className: "aop-mb-toolrow" },
          tool("bold", "B", "پررنگ کردن سلول‌های انتخاب‌شده", false, () => actions.format({ bold: !activeFmt.bold })),
          AopH("select", { key: "align", className: "aop-mb-select", "aria-label": "تراز متن",
            value: activeFmt.align || "start", onChange: (ev) => actions.format({ align: ev.target.value }) },
            ALIGN_ORDER.map((k) => AopH("option", { key: k, value: k }, ALIGN_LABELS[k]))),
          AopH("select", { key: "numfmt", className: "aop-mb-select", "aria-label": "قالب عددی",
            value: activeFmt.num || "general", onChange: (ev) => actions.format({ num: ev.target.value }) },
            Object.entries(NUM_LABELS).map(([k, v]) => AopH("option", { key: k, value: k }, v))),
          tool("sort-asc", "↑ مرتب", "مرتب‌سازی صعودی ستون انتخاب‌شده", false, () => actions.sort(false)),
          tool("sort-desc", "↓ مرتب", "مرتب‌سازی نزولی ستون انتخاب‌شده", false, () => actions.sort(true)))),
        toolGroup("پرونده و راهنما", AopH("div", { className: "aop-mb-toolrow" },
          tool("import", "واردات", "واردات فایل CSV/TSV/JSON", false, () => fileRef.current?.click()),
          tool("export-csv", "CSV", "صادرات به CSV (مقادیر محاسبه‌شده)", false, () => actions.download(",", "csv")),
          tool("export-tsv", "TSV", "صادرات به TSV برای اکسل", false, () => actions.download("\t", "tsv")),
          tool("export-ows", "OWS", "صادرات سند OpenWebSheet", false, actions.downloadOws),
          tool("guide", "؟ راهنما", "آموزش و میان‌برها", false, () => setView("guide")))))
    );
  }

  /* ---------- نوار فرمول و جعبهٔ نشانی ---------- */
  function formulaBar() {
    return AopH("div", { className: "aop-mb-formbar" },
      AopH("input", {
        className: "aop-fs-namebox", value: nameDraft,
        "aria-label": "نشانی سلول یا بازه (مثل A1 یا A1:B5)",
        placeholder: "A1", dir: "ltr",
        onChange: (ev) => setNameDraft(ev.target.value),
        onKeyDown: (ev) => {
          if (ev.key === "Enter") {
            ev.preventDefault();
            const parsed = parseSelection(nameDraft, engine);
            if (parsed) {
              const c = clampSel(parsed, region.lanes);
              setSel(c);
              revealCell(c.c1, c.r1);
              setError("");
            } else setError("نشانی معتبر نیست؛ نمونه: A1 یا A1:B5");
          } else if (ev.key === "Escape") { setNameDraft(clampedSel ? selectionToText(clampedSel, region.lanes, engine) : ""); ev.currentTarget.blur(); }
        },
      }),
      AopH("span", { className: "aop-mb-fx", "aria-hidden": "true" }, "fx"),
      AopH("input", {
        className: "aop-fs-formulainput", value: formulaDraft,
        "aria-label": "محتوا یا فرمول سلول (با = شروع شود)",
        placeholder: "محتوا یا فرمول…",
        onChange: (ev) => {
          const v = ev.target.value;
          setFormulaDraft(v);
          if (activeBlock && (!v.startsWith("=") || engine.isValidFormula(v.slice(1)))) {
            setError("");
            actions.input(activeBlock.id, v);
          }
        },
        onKeyDown: (ev) => {
          if (ev.key === "Enter") {
            ev.preventDefault();
            if (formulaDraft.startsWith("=") && !engine.isValidFormula(formulaDraft.slice(1))) { setError("فرمول نامعتبر است."); return; }
            actions.moveSelection(0, 1, false);
          } else if (ev.key === "Escape") { setFormulaDraft(activeBlock ? activeBlock.raw || "" : ""); setError(""); ev.currentTarget.blur(); }
        },
      }),
      AopH("input", {
        ref: fileRef, type: "file", className: "aop-mb-file",
        accept: ".csv,.tsv,.txt,.json,.ows,text/csv,text/plain,application/json",
        "aria-label": "انتخاب فایل برای واردات",
        onChange: (ev) => { const f = ev.target.files?.[0]; if (f) actions.importFile(f); ev.target.value = ""; },
      })
    );
  }

  /* ---------- جستجو و جایگزینی ---------- */
  function findBar() {
    if (!findOpen) return null;
    const matches = engine.findInRegion(region, findQuery);
    return AopH("div", { className: "aop-mb-findbar", role: "search" },
      AopH("label", null, "جستجو", AopH("input", {
        value: findQuery, placeholder: "عبارت مورد نظر…",
        onChange: (ev) => { setFindQuery(ev.target.value); setFindCursor(0); },
        onKeyDown: (ev) => {
          if (ev.key === "Enter" && matches.length) {
            const ref = matches[findCursor % matches.length];
            const p = engine.parseRef(ref);
            setSel({ c1: p.col, r1: p.row, c2: p.col, r2: p.row });
            revealCell(p.col, p.row);
            setFindCursor((n) => n + 1);
          }
        },
      })),
      AopH("label", null, "جایگزین", AopH("input", {
        value: replaceText, placeholder: "متن جدید…",
        onChange: (ev) => setReplaceText(ev.target.value),
      })),
      AopH("button", {
        type: "button", className: "aop-mb-btn", onClick: () => {
          const ref = matches[findCursor % matches.length];
          if (!ref) return;
          const p = engine.parseRef(ref);
          const id = refIndex.get(ref);
          if (id) commit((prev) => {
            let parsed;
            try { parsed = engine.parseCellInput(replaceText); } catch (_) { return prev; }
            return engine.patchBlock(prev, id, {
              type: parsed.type, raw: parsed.raw,
              value: parsed.type === "text" ? parsed.value : "",
              formula: parsed.type === "formula" ? parsed.formula : "",
            });
          });
          setFindCursor((n) => n + 1);
        },
      }, "جایگزین"),
      AopH("button", {
        type: "button", className: "aop-mb-btn", onClick: () => {
          if (!matches.length) return;
          commit((prev) => {
            let next = prev;
            let parsed;
            try { parsed = engine.parseCellInput(replaceText); } catch (_) { return prev; }
            const patch = {
              type: parsed.type, raw: parsed.raw,
              value: parsed.type === "text" ? parsed.value : "",
              formula: parsed.type === "formula" ? parsed.formula : "",
            };
            for (const ref of matches) {
              const id = refIndex.get(ref);
              if (id) next = engine.patchBlock(next, id, patch);
            }
            return next;
          });
        },
      }, "همه"),
      AopH("span", { className: "aop-mb-findcount" }, engine.faDigits(matches.length) + " نتیجه"),
      AopH("button", { type: "button", className: "aop-mb-btn", "aria-label": "بستن جستجو", onClick: () => setFindOpen(false) }, "×")
    );
  }

  /* ---------- ۲) مینی اکسل: شبکهٔ ستون × سطر ---------- */
  function regionPage() {
    const lanes = region.lanes;
    const linkFrom = linking ? idIndex.get(linking) : "";
    const maxRows = Math.max(0, ...lanes.map((l) => l.blocks.length));
    return AopH("div", {
      className: "aop-fs-page" + (gridMode ? " aop-fs-grid-mode" : ""), ref: pageRef, "aria-label": "مینی اکسل", dir: "rtl", lang: "fa",
      style: { "--aop-lane-w": layout.width + "px", "--aop-cell-min-h": layout.height + "px" },
    },
    mobileToolbar(),
    formulaBar(),
    composer(),
    findBar(),
    notice && AopH("p", { className: "aop-fs-notice", role: "status" }, notice),
    error && AopH("p", { className: "aop-magic-error aop-fs-error", role: "alert" }, error),
    linking && AopH("div", { className: "aop-fs-linkbar", role: "status" },
      AopH("span", null, "اتصال از " + linkFrom + " — خانهٔ مقصد را انتخاب کن."),
      AopH("button", { type: "button", className: "aop-fs-tool", onClick: () => setLinking("") }, "لغو")),

    AopH("div", {
      className: "aop-fs-scroll", ref: boardRef, tabIndex: 0, role: "region",
      "aria-label": "شبکهٔ مینی اکسل؛ پیمایش افقی و عمودی",
      onKeyDown: onGridKeyDown,
      onPaste: (ev) => {
        const text = ev.clipboardData?.getData?.("text/plain");
        if (text) { ev.preventDefault(); actions.paste(text); }
      },
    },
    AopH("div", { className: "aop-fs-canvas" },
      gridMode ? spreadsheetGrid() : AopH("div", { className: "aop-fs-lanes", role: "group", "aria-label": "شبکهٔ مینی اکسل" },
        AopH("div", { className: "aop-mb-rowrail", role: "group", "aria-label": "شمارهٔ ردیف‌ها" },
          AopH("div", { className: "aop-mb-railhead", "aria-hidden": "true" }, "#"),
          Array.from({ length: maxRows }, (_, i) => AopH("button", {
            key: "r" + i, type: "button", className: "aop-fs-rowhead",
            "aria-label": "انتخاب سطر " + (i + 1),
            onClick: () => setSel({ c1: 0, r1: i + 1, c2: lanes.length - 1, r2: i + 1 }),
          }, engine.faDigits(i + 1)))
        ),
        lanes.map((lane, li) => laneView(lane, li)),
        AopH("button", { type: "button", className: "aop-fs-lane-new", onClick: actions.addLane, title: "افزودن ستون تازه" }, "+ ستون تازه")))),

    AopH("div", { className: "aop-fs-status", role: "status", "aria-live": "polite" },
      AopH("span", { className: "aop-mb-stat-sel" }, clampedSel ? selectionToText(clampedSel, lanes, engine) : "بدون انتخاب"),
      AopH("span", null, "سلول: " + engine.faDigits(stats.count)),
      stats.numeric > 0 && AopH("span", null,
        "جمع: " + engine.faDigits(String(Math.round(stats.sum * 1e6) / 1e6)) +
        " · میانگین: " + engine.faDigits(String(Math.round(stats.avg * 1e6) / 1e6)) +
        " · کمینه: " + engine.faDigits(String(Math.round(stats.min * 1e6) / 1e6)) +
        " · بیشینه: " + engine.faDigits(String(Math.round(stats.max * 1e6) / 1e6))),
      AopH("span", { className: "aop-mb-stat-save" }, saveState === "saved" ? "ذخیره‌شده" : "ذخیره نشد"))
    );
  }

  function onGridKeyDown(ev) {
    if (ev.altKey || ev.ctrlKey || ev.metaKey) {
      const k = ev.key.toLowerCase();
      if (k === "c" || k === "x") { ev.preventDefault(); actions.copySelection(k === "x"); return; }
      if (k === "v") { ev.preventDefault(); return; } // محتوا از رویداد paste خوانده می‌شود
      if (k === "z") { ev.preventDefault(); if (ev.shiftKey) actions.redo(); else actions.undo(); return; }
      if (k === "y") { ev.preventDefault(); actions.redo(); return; }
      if (k === "a") { ev.preventDefault(); setSel({ c1: 0, r1: 1, c2: region.lanes.length - 1, r2: Math.max(1, ...region.lanes.map((l) => l.blocks.length)) }); return; }
      return;
    }
    if (ev.key === "Delete" || ev.key === "Backspace") { ev.preventDefault(); actions.deleteSelection(); return; }
    if (ev.key === "F2") { ev.preventDefault(); actions.moveSelection(0, 0, true); return; }
    if (ev.target === ev.currentTarget && (ev.key === "Tab" || ev.key === "Enter")) return; // اجازهٔ خروج از شبکه با Tab
    const s = clampSel(selRef.current || { c1: 0, r1: 1, c2: 0, r2: 1 }, regionRef.current.lanes);
    const extend = ev.shiftKey;
    const map = {
      ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
      Tab: [1, 0], Enter: [0, 1],
    };
    const d = map[ev.key];
    if (d) {
      ev.preventDefault();
      if (extend) {
        const maxC = region.lanes.length - 1;
        const maxR = Math.max(1, ...region.lanes.map((l) => l.blocks.length));
        setSel({
          c1: s.c1, r1: s.r1,
          c2: Math.max(0, Math.min(maxC, s.c2 + d[0])),
          r2: Math.max(1, Math.min(maxR, s.r2 + d[1])),
        });
      } else {
        actions.moveSelection(d[0], d[1], ev.key === "Enter" || ev.key === "Tab");
      }
      return;
    }
    if (ev.target !== ev.currentTarget) return;
    const grid = ev.currentTarget;
    const keys = { ArrowLeft: [-80, 0], ArrowRight: [80, 0], ArrowUp: [0, -80], ArrowDown: [0, 80], PageUp: [0, -grid.clientHeight * .8], PageDown: [0, grid.clientHeight * .8] };
    const delta = keys[ev.key];
    if (!delta || (delta[0] && grid.scrollWidth <= grid.clientWidth) || (delta[1] && grid.scrollHeight <= grid.clientHeight)) return;
    ev.preventDefault();
    grid.scrollBy({ left: delta[0], top: delta[1], behavior: "auto" });
  }

  function onPickCell(col, row, ev) {
    const d = dragRef.current;
    if (d && d.kind === "select") {
      setSel({ c1: d.anchor.c, r1: d.anchor.r, c2: col, r2: row + 1 });
      return;
    }
    if (d && d.kind === "fill") {
      const source = engine.parseRef(d.source);
      d.bounds = {
        c1: Math.min(source.col, col), r1: Math.min(source.row, row + 1),
        c2: Math.max(source.col, col), r2: Math.max(source.row, row + 1),
      };
      setSel(d.bounds);
      return;
    }
    if (ev && ev.shiftKey && selRef.current) {
      const s = selRef.current;
      setSel({ c1: Math.min(s.c1, col), r1: Math.min(s.r1, row + 1), c2: Math.max(s.c2, col), r2: Math.max(s.r2, row + 1) });
      return;
    }
    setSel({ c1: col, r1: row + 1, c2: col, r2: row + 1 });
    if (ev && ev.pointerType !== "touch" && ev.target?.tagName !== "TEXTAREA") {
      dragRef.current = { kind: "select", anchor: { c: col, r: row + 1 } };
    }
  }

  function onStartFill(col, row) {
    const ref = engine.cellRef(col, row);
    dragRef.current = { kind: "fill", source: ref, bounds: null };
    setSel({ c1: col, r1: row + 1, c2: col, r2: row + 1 });
  }

  function composer() {
    return AopH("section", { className: "aop-fs-composer", "aria-label": "دستیار مینی اکسل" },
      AopH("form", { className: "aop-fs-request", "aria-busy": busy === "grid", onSubmit: (ev) => { ev.preventDefault(); fillCells(); } },
        AopH("label", { htmlFor: "aop-fs-instruction" }, "چه چیزی می‌خواهید بسازید؟"),
        AopH("textarea", {
          id: "aop-fs-instruction", ref: instructionRef, rows: 1, maxLength: 6000, value: instruction,
          onChange: (ev) => {
            setInstruction(ev.target.value);
            const el = ev.target;
            const base = compact ? 64 : 44;
            el.style.height = base + "px";
            el.style.height = (el.value ? Math.min(80, Math.max(base, el.scrollHeight + 2)) : base) + "px";
          },
          placeholder: "درخواست خود را بنویسید…",
        }),
        AopH("div", { className: "aop-fs-request-actions" },
          AopH("button", { type: "submit", className: "aop-fs-submit", disabled: !!busy || !instruction.trim(), title: "شرح و محتوای شبکه برای AI ارسال می‌شود" }, busy === "grid" ? "در حال انجام…" : "پر کردن با AI"),
          busy === "grid" && AopH("button", { type: "button", className: "aop-fs-tool", onClick: () => { requestRef.current++; setBusy(""); setNotice("درخواست لغو شد؛ پاسخ احتمالی اعمال نمی‌شود."); } }, "لغو درخواست"))));
  }

  /* A rectangular CSS-grid surface is used when the OpenWebSheet-style view
     is selected. It shares the exact same Card/actions as the legacy lane view,
     so formulas, AI, clipboard, persistence and keyboard behavior do not fork. */
  function spreadsheetGrid() {
    const lanes = region.lanes;
    const maxRows = Math.max(1, ...lanes.map((l) => l.blocks.length));
    const merges = engine.mergeMap(region);
    const mergeById = new Map(merges.map((m) => [m.id, m]));
    const covered = engine.mergeCoveredIds(region);
    const cells = [];
    cells.push(AopH("div", { key: "ows-corner", className: "aop-ows-corner", style: { gridColumn: 1, gridRow: 1 }, "aria-hidden": "true" }, "#"));
    lanes.forEach((lane, li) => {
      const key = engine.laneKey(li);
      cells.push(AopH("div", { key: "ows-head-" + lane.id, className: "aop-ows-colhead", style: { gridColumn: li + 2, gridRow: 1 } },
        AopH("button", {
          type: "button", className: "aop-fs-colhead", title: "انتخاب ستون " + key,
          "aria-label": "انتخاب ستون " + key,
          onClick: () => setSel({ c1: li, r1: 1, c2: li, r2: maxRows }),
        }, key),
        AopH("input", {
          className: "aop-fs-lane-name", value: lane.name, maxLength: 60,
          placeholder: "ستون " + key, "aria-label": "نام ستون " + key, title: "نام ستون " + key,
          onChange: (ev) => actions.rename(lane.id, ev.target.value),
        })));
    });
    for (let ri = 0; ri < maxRows; ri++) {
      cells.push(AopH("button", {
        key: "ows-row-" + ri, type: "button", className: "aop-fs-rowhead aop-ows-rowhead",
        style: { gridColumn: 1, gridRow: ri + 2 }, "aria-label": "انتخاب سطر " + (ri + 1),
        onClick: () => setSel({ c1: 0, r1: ri + 1, c2: Math.max(0, lanes.length - 1), r2: ri + 1 }),
      }, engine.faDigits(ri + 1)));
      lanes.forEach((lane, li) => {
        const block = lane.blocks[ri];
        if (!block || covered.has(block.id)) return;
        const key = engine.laneKey(li), ref = key + (ri + 1);
        const res = resultOf(block, ref);
        const m = mergeById.get(block.id);
        const active = !!clampedSel && clampedSel.c1 === li && clampedSel.r1 === ri + 1 && clampedSel.c2 === li && clampedSel.r2 === ri + 1;
        const card = AopH(Card, {
          // The rectangular surface has its own compact row rhythm. Reusing
          // the lane editor's saved height makes spreadsheet rows unnecessarily tall.
          key: "card-" + block.id, React, AopH, engine, a: actions, laneId: lane.id, minHeight: 56,
          block, cellRef: ref, col: li, row: ri,
          label: block.label && !/^زمینهٔ /.test(block.label) ? block.label : "",
          resultText: res.text, resultOk: res.ok, busy: busy === block.id, editing: editing === block.id,
          linking: linking === block.id, pickable: !!linking && linking !== block.id,
          canRemove: lane.blocks.length > 1, outKey: outKeyOf(block.id), depKey: depKeyOf(block.id), flash: flash === block.id,
          selected: active, inRange: inSel(clampedSel, li, ri), active, fmt: block.fmt,
          canTabNext: !(li === lanes.length - 1 && ri === maxRows - 1), canTabPrev: !(li === 0 && ri === 0),
          onPickCell, onStartFill,
        });
        cells.push(AopH("div", {
          key: "wrap-" + block.id, className: "aop-ows-cell-wrap" + (m ? " is-merged" : ""),
          style: {
            gridColumn: (li + 2) + " / span " + (m ? m.c2 - m.c1 + 1 : 1),
            gridRow: (ri + 2) + " / span " + (m ? m.r2 - m.r1 + 1 : 1),
          },
        }, card));
      });
    }
    return AopH("div", {
      className: "aop-ows-grid", role: "grid", "aria-label": "شبکهٔ حرفه‌ای مینی اکسل",
      style: {
        gridTemplateColumns: "44px repeat(" + Math.max(1, lanes.length) + ", minmax(120px, var(--aop-lane-w, 240px)))",
        gridTemplateRows: "44px repeat(" + maxRows + ", minmax(var(--aop-ows-cell-min-h, 56px), auto))",
      },
    }, cells);
  }

  function laneView(lane, li) {
    const key = engine.laneKey(li);
    const n = lane.blocks.length;
    return AopH("section", { key: lane.id, className: "aop-fs-lane", "aria-label": "ستون " + key + (lane.name ? " — " + lane.name : "") },
      AopH("header", { className: "aop-fs-lane-head" },
        AopH("button", {
          type: "button", className: "aop-fs-colhead", title: "انتخاب ستون " + key,
          "aria-label": "انتخاب ستون " + key,
          onClick: () => setSel({ c1: li, r1: 1, c2: li, r2: Math.max(1, ...region.lanes.map((l) => l.blocks.length)) }),
        }, key),
        AopH("input", {
          className: "aop-fs-lane-name", value: lane.name, maxLength: 60,
          placeholder: "ستون " + key, "aria-label": "نام ستون " + key, title: "نام ستون " + key,
          onChange: (ev) => actions.rename(lane.id, ev.target.value),
          onKeyDown: (ev) => { if (ev.key === "Enter" && ev.currentTarget && ev.currentTarget.blur) ev.currentTarget.blur(); },
        })),
      AopH("ol", { className: "aop-magic-chain", "aria-label": "خانه‌های ستون " + key },
        lane.blocks.map((b, i) => {
          const ref = key + (i + 1);
          const res = resultOf(b, ref);
          const active = clampedSel && clampedSel.c1 === li && clampedSel.r1 === i + 1 && clampedSel.c2 === li && clampedSel.r2 === i + 1;
          return AopH(Card, {
            key: b.id,
            React, AopH, engine, a: actions, laneId: lane.id, minHeight: layout.height,
            block: b, cellRef: ref, col: li, row: i,
            label: b.label && !/^زمینهٔ /.test(b.label) ? b.label : "",
            resultText: res.text, resultOk: res.ok,
            busy: busy === b.id, editing: editing === b.id,
            linking: linking === b.id, pickable: !!linking && linking !== b.id,
            canRemove: n > 1,
            outKey: outKeyOf(b.id), depKey: depKeyOf(b.id), flash: flash === b.id,
            selected: active, inRange: inSel(clampedSel, li, i), active,
            fmt: b.fmt, canTabNext: !(li === region.lanes.length - 1 && i === n - 1),
            canTabPrev: !(li === 0 && i === 0), onPickCell, onStartFill,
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
      "دستور جمع محتوای یک تا محتوای چهار",
      "دستور میانگین محتوای یک و محتوای دو و محتوای سه",
      "دستور جمع A1 با B2",
      "دستور جمع ستون ۲ شمارهٔ ۳ با محتوای یک",
      "دستور ساعت لحظه‌ای",
    ];
    const shortcuts = [
      ["=SUM(A1:A5)", "نوشتن مستقیم فرمول در سلول یا نوار فرمول"],
      ["فلش‌های جهت", "جابه‌جایی سلول؛ Shift+فلش برای گسترش انتخاب"],
      ["Tab / Enter", "سلول بعدی در همان سطر / سطر بعدی"],
      ["Ctrl+C / X / V", "کپی، برش و چسباندن (با جابه‌جایی نسبی فرمول)"],
      ["Ctrl+Z / Ctrl+Y", "واگرد و بازگرد"],
      ["Ctrl+A / Delete", "انتخاب همه / پاک کردن محتوای انتخاب"],
      ["F2", "ویرایش سلول انتخاب‌شده"],
    ];
    return AopH("div", { className: "space-y-4 aop-magicbox aop-magic-panel" },
      AopH("div", { className: "flex flex-wrap items-center gap-2" },
        AopH(A, { variant: "ghost", onClick: () => setView("region") }, " بازگشت به مینی اکسل"),
        AopH("div", { className: "flex-1" },
          AopH("div", { className: "tech text-[12px] text-cyan" }, "MAGIC BOX · GUIDE"),
          AopH("h1", { className: "text-xl font-extrabold text-ink" }, "آموزش جعبهٔ جادویی"))),
      AopH("section", { className: "aop-magic-guide" },
        AopH("h2", null, "۱) جعبه چیست؟"),
        AopH("p", null, "جعبهٔ جادویی از «انبار» باز می‌شود. بیست خانه دارد در دو ستون و ده سطر. خانه‌های قفل‌شده فعلاً بسته‌اند. تنها خانهٔ باز، «مینی اکسل» است که برای برنامه‌ریزی کلی است."),
        AopH("h2", null, "۲) مینی اکسل: ستون و سطر"),
        AopH("p", null, "مینی اکسل یک صفحهٔ کامل است، نه یک پنجرهٔ کوچک. صفحه یک شبکه است: هر ستون یک نام دارد و سطرهای خودش را دارد که با ستون‌های دیگر هم‌ردیف می‌مانند. شمارهٔ سطرها در سمت راست و حرف ستون‌ها بالای هر ستون دیده می‌شود. تعداد ستون و سطر محدودیتی ندارد."),
        AopH("p", null, "نوار حرفه‌ای با تب‌های خانه، فرمول‌ها، داده، نمایش و درباره در دسترس است. در تب نمایش می‌توانید شبکهٔ مستطیلی OpenWebSheet-style را انتخاب کنید؛ ادغام سلول‌ها فقط نمای شبکه را تغییر می‌دهد و محتوای خانه‌های پوشیده برای فرمول‌ها و ذخیره‌سازی حفظ می‌شود."),
        AopH("ul", { className: "aop-magic-cases" },
          AopH("li", null, AopH("b", null, "ستون تازه: "), "دکمهٔ «+ ستون تازه» در انتهای ستون‌ها."),
          AopH("li", null, AopH("b", null, "خانهٔ تازه: "), "از دکمهٔ «+ خانه» یا ابزار درج سطر."),
          AopH("li", null, AopH("b", null, "حذف ستون: "), "دکمهٔ «حذف ستون» در پایین ستون؛ برای اطمینان دو بار بزن.")),
        AopH("h2", null, "۳) نشانی خانه‌ها"),
        AopH("p", null, "هر خانه یک نشانی دارد مثل A1 یا B3: حرف = ستون، عدد = سطر. در جعبهٔ نشانی بالای شبکه می‌توانی A1 یا A1:B5 را تایپ کنی و Enter بزنی تا همان جا بروی."),
        AopH("h2", null, "۴) دو حالت نوشتن"),
        AopH("p", null, "اگر فقط بنویسی، متن خودت ذخیره می‌شود. با «=» فرمول اکسل می‌نویسی، و با «دستور» یا محاسبات فارسی می‌نویسی:"),
        AopH("ul", { className: "aop-magic-cases" },
          AopH("li", null, AopH("b", null, "دستی: "), "«خرید خانه تا پنج سال دیگر»"),
          AopH("li", null, AopH("b", null, "فرمول: "), "«=SUM(A1:A5)*2»"),
          AopH("li", null, AopH("b", null, "دستور: "), "«دستور ضرب محتوای شمارهٔ یک در محتوای شمارهٔ دو»")),
        AopH("h2", null, "۵) فرمول و توابع"),
        AopH("p", null, "چهار عمل اصلی، توان (^)، درصد (%)، الحاق متن (&)، مقایسه، پرانتز، ارجاع مطلق ($A$1)، بازه (A1:A5) و ۳۵ تابع امن از جمله SUM، AVERAGE، MIN، MAX، COUNT، IF، IFERROR، ROUND، ABS، MOD، SUMIF، COUNTIF، CONCAT و LEN پشتیبانی می‌شوند. لازم نیست فرمول اکسل یاد بگیری؛ متن فارسی را می‌نویسی و سیستم آن را به فرمول تبدیل می‌کند."),
        AopH("ul", { className: "aop-magic-cases" }, demo.map((d, i) => AopH("li", { key: "d" + i }, AopH("code", null, d)))),
        AopH("h2", null, "۶) هم‌ترازی سطرها و پر کردن"),
        AopH("p", null, "خانه‌های هم‌ردیف در همهٔ ستون‌ها کنار هم می‌مانند و متن بلند ارتفاع همان سطر را در همهٔ ستون‌ها هم‌زمان بالا می‌برد. دستگیرهٔ گوشهٔ سلول active را به سمت پایین یا کنار بکش تا فرمول با ارجاع نسبی پر شود."),
        AopH("h2", null, "۷) ساعت لحظه‌ای"),
        AopH("p", null, "اگر جایی «ساعت لحظه‌ای» بنویسی، همان خانه ساعت جاری را نشان می‌دهد و هر نیم دقیقه به‌روز می‌شود."),
        AopH("h2", null, "۸) محاسبه و خطاها"),
        AopH("p", null, "برای اینکه فرمول کار کند، خانه‌های ارجاع‌داده‌شده باید عدد داشته باشند. اگر خالی باشند، کنار فرمول می‌نویسد «منتظر مقدار A1». «تقسیم بر صفر» و «ارجاع حلقوی» به فارسی گزارش می‌شوند. خطاها در صادرات CSV هم به فارسی نمایش داده می‌شوند."),
        AopH("h2", null, "۹) میان‌برهای صفحه‌کلید"),
        AopH("ul", { className: "aop-magic-cases" }, shortcuts.map(([k, v], i) => AopH("li", { key: "k" + i }, AopH("code", null, k), " — ", v))),
        AopH("h2", null, "۱۰) هوش مصنوعی و واردات/صادرات"),
        AopH("p", null, "هوش مصنوعی فقط دستور تو را به ساختار تبدیل می‌کند و پیش از اعمال اعتبارسنجی می‌شود. می‌توانی فایل CSV/TSV/JSON/OWS وارد کنی یا شبکه را به CSV/TSV/OWS صادر کنی؛ هنگام صدور سلول‌هایی که با =، +، - یا @ شروع می‌شوند در برابر تزریق فرمول محافظت می‌شوند."),
        AopH("h2", null, "۱۱) محدودهٔ امنیت"),
        AopH("p", null, "فرمول فقط می‌تواند عدد، متن، ارجاع و توابع مجاز را ارزیابی کند. هیچ متن، اسکریپت یا تابع دلخواهی اجرا نمی‌شود.")
      ));
  }
}
