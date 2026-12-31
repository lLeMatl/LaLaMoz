/* LaLaMoz مینی اکسل حرفه‌ای — تست جامع موتور، امنیت و رابط کاربری.
   بخش موتور همیشه اجرا می‌شود؛ بخش رابط با React + jsdom (اگر در محیط باشد)
   واقعاً رندر می‌شود و هیچ‌وقت «سبز دروغین» نمی‌دهد. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import * as E from "../assets/js/magicbox-engine.js";

const mem = () => { const d = new Map(); return { d, getItem: (k) => d.get(k) ?? null, setItem: (k, v) => d.set(k, String(v)) }; };
const sample = (values = {}) => {
  let r = E.resizeGrid(E.newRegion(), 4, 5);
  for (const [ref, v] of Object.entries(values)) r = E.setCellInput(r, ref, v);
  return r;
};

/* ---------- ۱) زبان فرمول اکسل ---------- */

test("Pratt parser: precedence, power, percent, concat, comparisons", () => {
  const v = { A1: "2", B1: "3", C1: "4" };
  assert.equal(E.evalFormula("A1+B1*C1", v).value, 14);
  assert.equal(E.evalFormula("(A1+B1)*C1", v).value, 20);
  assert.equal(E.evalFormula("2^3^2", v).value, 64); // left-associative, Excel
  assert.equal(E.evalFormula("-2^2", v).value, 4);     // prefix binds tighter than power
  assert.equal(E.evalFormula("50%*A1", v).value, 1);
  assert.equal(E.evalFormula('"تست"&"۱"', v).value, "تست1");
  assert.equal(E.evalFormula("A1=B1", v).value, false);
  assert.equal(E.evalFormula("A1<>B1", v).value, true);
  assert.equal(E.evalFormula("B1>=A1", v).value, true);
  assert.equal(E.evalFormula("A1<1", v).value, false);
  assert.equal(E.evalFormula("A1/0", v).error, "div0");
  assert.equal(E.evalFormula("A1/0", v).code, "#DIV/0!");
  assert.equal(E.evalFormula("TRUE+2", v).value, 3);
  assert.equal(E.evalFormula("۱۲ + ۳", v).value, 15);
});

test("35 safe functions, lazy IF / IFERROR / AND / OR", () => {
  assert.equal(E.SUPPORTED_FUNCTIONS.length, 35);
  const v = { A1: "10", A2: "20", A3: "30", B1: "متن", B2: "5" };
  assert.equal(E.evalFormula("SUM(A1:A3)", v).value, 60);
  assert.equal(E.evalFormula("AVG(A1:A3)", v).value, 20);
  assert.equal(E.evalFormula("AVERAGE(A1:A3)", v).value, 20);
  assert.equal(E.evalFormula("MIN(A1:A3)", v).value, 10);
  assert.equal(E.evalFormula("MAX(A1:A3)", v).value, 30);
  assert.equal(E.evalFormula("COUNT(A1:B2)", v).value, 3);
  assert.equal(E.evalFormula("COUNTA(A1:B2)", v).value, 4);
  assert.equal(E.evalFormula("MEDIAN(A1:A3)", v).value, 20);
  assert.equal(E.evalFormula("ABS(-7)", v).value, 7);
  assert.equal(E.evalFormula("SQRT(9)", v).value, 3);
  assert.equal(E.evalFormula("MOD(10,3)", v).value, 1);
  assert.equal(E.evalFormula("POWER(2,10)", v).value, 1024);
  assert.equal(E.evalFormula("ROUND(3.14159,2)", v).value, 3.14);
  assert.equal(E.evalFormula("ROUNDUP(3.141,2)", v).value, 3.15);
  assert.equal(E.evalFormula("ROUNDDOWN(3.149,2)", v).value, 3.14);
  assert.equal(E.evalFormula("INT(3.9)", v).value, 3);
  assert.equal(E.evalFormula("PRODUCT(A1,A2)", v).value, 200);
  assert.equal(E.evalFormula('COUNTIF(A1:A3,">15")', v).value, 2);
  assert.equal(E.evalFormula('SUMIF(A1:A3,">15")', v).value, 50);
  assert.equal(E.evalFormula('CONCAT(B1,"-",A1)', v).value, "متن-10");
  assert.equal(E.evalFormula("LEN(B1)", v).value, 3);
  assert.equal(E.evalFormula("UPPER(\"abc\")", v).value, "ABC");
  assert.equal(E.evalFormula("LEFT(\"سلام دنیا\",4)", v).value, "سلام");
  assert.equal(E.evalFormula("RIGHT(\"12345\",2)", v).value, "45");
  assert.equal(E.evalFormula("IF(A1>5,\"بله\",\"خیر\")", v).value, "بله");
  assert.equal(E.evalFormula("IF(A1>50,1/0,A1*2)", v).value, 20); // lazy branch
  assert.equal(E.evalFormula("IFERROR(A1/0,0)", v).value, 0);
  assert.equal(E.evalFormula("AND(A1>0,A2>0)", v).value, true);
  assert.equal(E.evalFormula("AND(A1>0,A1/0>0)", v).error, "div0");
  assert.equal(E.evalFormula("OR(A1>0,A1/0>0)", v).value, true); // short-circuit
  assert.equal(E.evalFormula("NOT(FALSE)", v).value, true);
});

test("absolute/mixed refs and formula shifting on copy/paste", () => {
  assert.equal(E.parseAbsRef("$B$7").absCol, true);
  assert.equal(E.parseAbsRef("$B$7").absRow, true);
  assert.equal(E.parseAbsRef("B$7").absCol, false);
  assert.equal(E.shiftFormula("A1+$B$2+C$3+$D4", 2, 1), "B3+$B$2+D$3+$D6");
  assert.equal(E.shiftFormula("A1", 0, -1), "#REF!");
  assert.equal(E.shiftFormula('"A1"+A1', 1, 1), '"A1"+B2');
});

test("topological dependency evaluation and cycle recovery", () => {
  let r = sample({ A1: "4", A2: "6", B1: "=SUM(A1:A2)", C1: "=B1*2", B2: "=AVG(A1:C1)" });
  let g = E.evaluateGrid(r.lanes);
  assert.equal(g.values.B1, 10);
  assert.equal(g.values.C1, 20);
  assert.equal(Math.round(g.values.B2 * 100) / 100, 11.33);
  assert.throws(() => E.setCellInput(r, "A1", "=C1+1"), /حلقوی/);
  assert.equal(E.evaluateGrid(r.lanes).values.C1, 20);
  r = E.setCellInput(r, "A1", "4");
  assert.equal(E.evaluateGrid(r.lanes).values.C1, 20);
});

/* ---------- ۲) ویرایش، انتخاب، کپی/پیست، پر کردن، مرتب‌سازی ---------- */

test("direct =formula entry, Persian command and live clock", () => {
  let r = sample({ A1: "10", A2: "20" });
  r = E.setCellInput(r, "A3", "=SUM(A1:A2)");
  assert.equal(r.lanes[0].blocks[2].type, "formula");
  assert.equal(E.evaluateGrid(r.lanes).values.A3, 30);
  r = E.setCellInput(r, "B1", "دستور ساعت لحظه‌ای");
  assert.equal(r.lanes[1].blocks[0].type, "live");
  assert.throws(() => E.setCellInput(r, "B2", "=eval(1)"));
  assert.throws(() => E.setCellInput(r, "B2", "=A1+"));
});

test("selection stats, paste matrix with relative refs, fill range", () => {
  let r = sample({ A1: "10", A2: "20", A3: "=A1+A2" });
  const stats = E.selectionStats(r, { c1: 0, r1: 1, c2: 0, r2: 3 });
  assert.equal(stats.count, 3);
  assert.equal(stats.numeric, 3);
  assert.equal(stats.sum, 60);
  assert.equal(stats.avg, 20);
  r = E.pasteMatrix(r, "B1", [["=$A1*2"], ["=$A2*2"]]);
  assert.equal(E.evaluateGrid(r.lanes).values.B1, 20);
  assert.equal(E.evaluateGrid(r.lanes).values.B2, 40);
  r = E.fillRange(r, "A3", { c1: 0, r1: 4, c2: 0, r2: 4 });
  assert.equal(E.evaluateGrid(r.lanes).values.A4, 50); // shifted A2+A3
  const found = E.findInRegion(r, "20");
  assert.ok(found.includes("A2"));
});

test("insert/delete row and column keep formulas and links consistent", () => {
  let r = sample({ A1: "2", A2: "3", B1: "=A1+1" });
  const idA1 = r.lanes[0].blocks[0].id, idB1 = r.lanes[1].blocks[0].id;
  r = E.addLink(r, idA1, idB1);
  assert.equal(E.findBlock(r, idB1).block.formula, "A1+1");
  const rowsBeforeInsert = Math.max(...r.lanes.map((lane) => lane.blocks.length));
  r = E.insertRow(r, 1);
  assert.ok(r.lanes.every((lane) => lane.blocks.length === rowsBeforeInsert + 1), "insertRow adds exactly one rectangular row");
  assert.equal(E.findBlock(r, idB1).block.formula, "A2+1");
  r = E.deleteRow(r, 1);
  assert.ok(r.lanes.every((lane) => lane.blocks.length === rowsBeforeInsert), "deleteRow removes exactly one rectangular row");
  assert.equal(E.findBlock(r, idB1).block.formula, "A1+1");
  r = E.insertColumn(r, 0);
  assert.equal(E.findBlock(r, idB1).block.formula, "B1+1");
  r = E.deleteColumn(r, 0);
  assert.equal(E.findBlock(r, idB1).block.formula, "A1+1");
  assert.equal(r.links.length, 1);
  assert.equal(E.evaluateGrid(r.lanes).values.B1, 3);

  let uneven = E.resizeGrid(E.newRegion(), 2, 4);
  uneven.lanes[1].blocks = uneven.lanes[1].blocks.slice(0, 2);
  uneven = E.insertRow(uneven, 2);
  assert.deepEqual(uneven.lanes.map((lane) => lane.blocks.length), [5, 5], "row insertion keeps a rectangular grid");
});

test("sortRange reorders values and shifts same-row formulas", () => {
  let r = sample({ A1: "30", A2: "10", A3: "20", B1: "=A1*2", B2: "=A2*2", B3: "=A3*2" });
  r = E.sortRange(r, { c1: 0, r1: 1, c2: 1, r2: 3 }, 0, false);
  const g = E.evaluateGrid(r.lanes);
  assert.equal(g.values.A1, 10);
  assert.equal(g.values.A2, 20);
  assert.equal(g.values.A3, 30);
  assert.equal(g.values.B1, 20);
  assert.equal(g.values.B2, 40);
  assert.equal(g.values.B3, 60);
});

/* ---------- ۳) CSV / فرمت / History ---------- */

test("CSV/TSV RFC4180, computed export, formula injection guard", () => {
  let r = sample({ A1: "=2+3", B1: "سلام, دنیا", C1: '=" Worksheet "' });
  const csv = E.regionToDelimited(r, ",");
  assert.match(csv, /"سلام، دنیا"|"سلام, دنیا"/);
  assert.ok(!csv.includes("=2+3"), "فرمول به‌صورت مقدار محاسبه‌شده صادر شود");
  const parsed = E.parseDelimited('A,"B ""quoted""",C\r\n1,2,3\r\n');
  assert.deepEqual(parsed[0], ["A", 'B "quoted"', "C"]);
  const tsv = E.regionToDelimited(r, "\t");
  assert.match(tsv, /\t/);
  const inj = E.regionToDelimited(sample({ A1: "=1+1", B1: "+CMD", C1: "@SUM(1)", D1: "-CMD" }), ",");
  assert.match(inj, /'\+CMD/);
  assert.match(inj, /'@SUM\(1\)/);
  assert.match(inj, /'-CMD/);
  assert.ok(inj.startsWith("2,"), "فرمول به مقدار محاسبه‌شده صادر می‌شود، نه کد");
  const round = E.matrixToRegion(E.parseDelimited("x,y\n1,2\n"));
  assert.equal(round.lanes.length, 2);
  assert.equal(round.lanes[0].blocks[0].raw, "x");
});

test("cell formatting and undo/redo history", () => {
  let r = sample({ A1: "0.25", A2: "1500" });
  r = E.patchBlock(r, r.lanes[0].blocks[0].id, { fmt: { num: "percent", dec: 1, align: "center", bold: true } });
  assert.equal(r.lanes[0].blocks[0].fmt.num, "percent");
  assert.match(E.formatCellValue(0.25, r.lanes[0].blocks[0].fmt), /۲۵/);
  assert.equal(E.formatCellValue(1500, { num: "currency" }).includes("﷼"), true);
  const h = E.createHistory(r);
  assert.equal(h.canUndo, false);
  const next = E.setCellInput(r, "A1", "0.5");
  h.push(next, "A1");
  h.push(E.setCellInput(next, "A1", "0.75"), "A1"); // coalesced
  assert.equal(h.undo().lanes[0].blocks[0].value, "0.25");
  assert.equal(h.canRedo, true);
  assert.equal(h.redo().lanes[0].blocks[0].value, "0.75");
  const store = mem();
  assert.equal(E.saveRegion(store, next), true);
  const loaded = E.loadRegion(store);
  assert.equal(loaded.lanes[0].blocks[0].fmt.num, "percent");
});

test("OpenWebSheet-style formatting and non-destructive cell merges", () => {
  let r = E.resizeGrid(E.newRegion(), 3, 4);
  for (const [ref, value] of Object.entries({ A1: "10", B1: "20", A2: "5", B2: "7", C1: "=A1+B1" })) r = E.setCellInput(r, ref, value);
  const a1 = r.lanes[0].blocks[0].id;
  r = E.patchBlock(r, a1, { fmt: {
    bold: true, italic: true, underline: true, fontName: "Vazirmatn", fontSize: 18,
    color: "#112233", background: "#fafafa", border: "all", align: "center",
  } });
  assert.equal(r.lanes[0].blocks[0].fmt.italic, true);
  assert.equal(r.lanes[0].blocks[0].fmt.fontSize, 18);
  r = E.patchBlock(r, a1, { fmt: { ...r.lanes[0].blocks[0].fmt, color: "url(javascript:alert(1)", fontSize: 9999 } });
  assert.equal(r.lanes[0].blocks[0].fmt.color, undefined);
  assert.equal(r.lanes[0].blocks[0].fmt.fontSize, undefined);

  r = E.mergeRegion(r, { c1: 0, r1: 1, c2: 1, r2: 2 });
  assert.equal(E.mergeMap(r).length, 1);
  assert.equal(E.mergeCoveredIds(r).size, 3);
  assert.equal(r.lanes[1].blocks[0].raw, "20", "covered data must remain available to formulas");
  assert.equal(r.lanes[1].blocks[1].raw, "7");
  assert.equal(E.evaluateGrid(r.lanes).values.C1, 30);
  const store = mem();
  assert.equal(E.saveRegion(store, r), true);
  assert.equal(E.hasMerges(E.loadRegion(store)), true, "merge survives persistence");
  assert.throws(() => E.mergeRegion(r, { c1: 1, r1: 2, c2: 2, r2: 3 }), /همپوشانی/);
  r = E.unmergeRegion(r, { c1: 1, r1: 2, c2: 1, r2: 2 });
  assert.equal(E.hasMerges(r), false, "a covered cell can unmerge its anchor");
  assert.equal(r.lanes[1].blocks[0].raw, "20");
});

test("OWS JSON round-trip is safe and preserves formulas, styles and merges", () => {
  let r = E.resizeGrid(E.newRegion(), 2, 3);
  r = E.setCellInput(r, "A1", "8");
  r = E.setCellInput(r, "B1", "=A1*2");
  r = E.setCellInput(r, "A2", "5");
  r = E.setCellInput(r, "B2", "7");
  r = E.patchBlock(r, r.lanes[0].blocks[0].id, { fmt: { bold: true, fontName: "Vazirmatn", color: "#112233" } });
  r = E.mergeRegion(r, { c1: 0, r1: 1, c2: 1, r2: 2 });
  const text = JSON.stringify(E.regionToOws(r));
  const loaded = E.regionFromOws(text);
  assert.equal(E.regionFromOws("\uFEFF" + text).lanes.length, 2, "UTF-8 BOM is accepted");
  assert.equal(E.evaluateGrid(loaded.lanes).values.B1, 16);
  assert.equal(E.hasMerges(loaded), true);
  assert.deepEqual(E.mergeMap(loaded).map(({ c1, r1, c2, r2 }) => ({ c1, r1, c2, r2 })), [{ c1: 0, r1: 1, c2: 1, r2: 2 }], "OWS rowSpan must retain the last row");
  assert.equal(loaded.lanes[0].blocks[1].raw, "5", "covered A2 data survives OWS import");
  assert.equal(loaded.lanes[1].blocks[1].raw, "7", "covered B2 data survives OWS import");
  assert.equal(loaded.lanes[0].blocks[0].fmt.bold, true);
  assert.equal(loaded.lanes[0].blocks[0].fmt.fontName, "Vazirmatn");
  const hostile = E.normalizeRegion({ lanes: [{ blocks: [{ type: "text", raw: "=eval(1)", value: "=eval(1)" }] }] });
  assert.equal(E.regionToOws(hostile).sheets[0].data[0][0]._value.startsWith("'"), true);
  assert.throws(() => E.regionFromOws({ sheets: [{ data: [[{ _value: "=eval(1)" }]] }] }), /معتبر/);
});

/* ---------- ۴) امنیت ---------- */

test("no eval, no prototype pollution, bounded formulas and imports", () => {
  const src = readFileSync(new URL("../assets/js/magicbox-engine.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /\beval\s*\(|\bnew\s+Function\s*\(/);
  for (const bad of ["alert(1)", "window.location", "A1);fetch('x')", "constructor(1)", "A".repeat(500) + "1", "1+" .repeat(500) + "1"]) {
    assert.equal(E.isValidFormula(bad), false, `باید رد شود: ${bad.slice(0, 40)}`);
  }
  const dirty = JSON.parse('{"lanes":[{"id":"l1","name":"x","blocks":[{"id":"b1","type":"text","value":"2","__proto__":{"polluted":true}}]}],"__proto__":{"polluted":true}}');
  const region = E.normalizeRegion(dirty);
  assert.equal(({}).polluted, undefined);
  assert.equal(region.lanes.length, 1);
  assert.ok(E.MAGICBOX_MAX_IMPORT_BYTES <= 4 * 1024 * 1024);
  assert.equal(E.ERROR_CODES.div0, "#DIV/0!");
  // بازهٔ بسیار بزرگ نباید حلقهٔ بی‌پایان یا حافظهٔ انبوه ایجاد کند
  const t0 = Date.now();
  assert.ok(E.expandRange({ c1: 0, r1: 1, c2: 1000, r2: 100000 }, [E.newLane("A", 3)]).length <= 3);
  const r0 = E.setCellInput(E.setCellInput(E.newRegion(), "A1", "4"), "B1", "=SUM(A1:A99999)");
  assert.equal(E.evaluateGrid(r0.lanes).results.B1.value, 4);
  assert.ok(Date.now() - t0 < 2000, "ارزیابی بازهٔ نامحدود باید محدود بماند");
  assert.equal(E.evalFormula("IFERROR(IF(FALSE,1/0,7),3)", {}).value, 7);
  assert.equal(E.evalFormula("IFERROR(1/0,9)", {}).value, 9);
});

/* ---------- ۵) رابط کاربری واقعی (React + jsdom) ---------- */

const JSDOM_PATH = process.env.AOP_JSDOM || "/tmp/browser-env/node_modules/jsdom/lib/api.js";
const hasDom = existsSync(JSDOM_PATH) && existsSync("/tmp/browser-env/node_modules/react/index.js");

test("UI: رندر واقعی نوار ابزار، نوار فرمول، سرستون ردیف، انتخاب و وضعیت", { skip: hasDom ? false : "jsdom/react در این محیط نیست" }, async () => {
  const { JSDOM } = await import(JSDOM_PATH);
  const React = (await import("/tmp/browser-env/node_modules/react/index.js")).default;
  const dom = new JSDOM("<!doctype html><html lang='fa' dir='rtl'><body><div id='root'></div></body></html>", {
    url: "https://aop.test/index.html", pretendToBeVisual: true,
  });
  const g = globalThis;
  const prev = {};
  for (const k of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "Event", "KeyboardEvent", "Element", "Node", "localStorage", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "matchMedia", "ResizeObserver"]) {
    prev[k] = g[k];
  }
  Object.defineProperty(g, "navigator", { value: dom.window.navigator, configurable: true, writable: true });
  g.window = dom.window; g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement; g.HTMLInputElement = dom.window.HTMLInputElement; g.HTMLTextAreaElement = dom.window.HTMLTextAreaElement; g.Event = dom.window.Event; g.KeyboardEvent = dom.window.KeyboardEvent; g.Element = dom.window.Element; g.Node = dom.window.Node;
  g.localStorage = dom.window.localStorage; g.getComputedStyle = dom.window.getComputedStyle;
  g.requestAnimationFrame = (fn) => setTimeout(fn, 0); g.cancelAnimationFrame = clearTimeout;
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.ResizeObserver = class { observe() {} disconnect() {} };
  dom.window.ResizeObserver = g.ResizeObserver;
  dom.window.matchMedia = g.matchMedia;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  const { createRoot } = await import("/tmp/browser-env/node_modules/react-dom/client.js");
  const { AopMagicBoxView } = await import("../assets/js/magicbox-view.js");
  const act = React.act || (await import("/tmp/browser-env/node_modules/react-dom/test-utils.js")).act;
  const root = createRoot(document.getElementById("root"));
  const host = {
    AopH: React.createElement, React, G: () => null, Z: () => null, A: ({ children, onClick }) => React.createElement("button", { type: "button", onClick }, children), bt: () => null,
    toast: () => {}, engine: E, aiCall: async () => ({ content: "{}" }), aiReady: false, E: JSON.parse,
  };
  await act(async () => root.render(React.createElement(AopMagicBoxView, host)));
  // وارد مینی اکسل شو
  await act(async () => document.querySelector(".aop-magic-cell.is-open").click());
  const d = document;
  assert.ok(d.querySelector(".aop-mb-toolbar"), "نوار ابزار حرفه‌ای");
  assert.ok(d.querySelector(".aop-fs-namebox"), "جعبهٔ نشانی");
  assert.ok(d.querySelector(".aop-fs-formulainput"), "نوار فرمول");
  assert.ok(d.querySelector(".aop-fs-rowhead"), "سرستون ردیف");
  assert.ok(d.querySelector(".aop-fs-colhead"), "سرستون ستون");
  assert.ok(d.querySelector(".aop-fs-status"), "نوار وضعیت");
  assert.equal(d.querySelectorAll(".aop-magic-card").length, 3);
  // انتخاب سلول A1 با کلیک
  await act(async () => d.querySelector('[data-ref="A1"]').click());
  assert.equal(d.querySelector(".aop-fs-namebox").value, "A1");
  assert.ok(d.querySelector('[data-ref="A1"]').classList.contains("is-selected"));
  // تایپ مستقیم فرمول در نوار فرمول
  await act(async () => {
    const input = d.querySelector(".aop-fs-formulainput");
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    set.call(input, "=2+3");
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    input.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  assert.equal(E.loadRegion(localStorage).lanes[0].blocks[0].type, "formula");
  assert.match(d.querySelector('[data-ref="A1"] .aop-magic-result').textContent, /۵/);
  // تایپ تدریجی فرمول نباید خطای زودرس نشان دهد
  await act(async () => {
    const input = d.querySelector(".aop-fs-formulainput");
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    set.call(input, "=SUM(");
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  assert.equal(d.querySelector(".aop-fs-error"), null);
  await act(async () => {
    const input = d.querySelector(".aop-fs-formulainput");
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    set.call(input, "=2+3");
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  // چسباندن متن خارجی از رویداد paste
  await act(async () => {
    const board = d.querySelector(".aop-fs-scroll");
    const ev = new dom.window.Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(ev, "clipboardData", { value: { getData: () => "12\t13" } });
    board.dispatchEvent(ev);
  });
  assert.equal(E.loadRegion(localStorage).lanes[0].blocks[1].value, "12");
  assert.equal(E.loadRegion(localStorage).lanes.length, 2);
  // undo تا بازگشت به نخستین حالت متنی
  for (let i = 0; i < 8 && E.loadRegion(localStorage).lanes[0].blocks[0].type !== "text"; i++) {
    await act(async () => d.querySelector('[data-aop-action="undo"]').click());
  }
  assert.equal(E.loadRegion(localStorage).lanes[0].blocks[0].type, "text");
  // The OpenWebSheet ribbon and rectangular view use the same live region.
  await act(async () => d.querySelector('[data-ows-tab="home"]').click());
  await act(async () => d.querySelector('[data-ref="A1"]').click());
  await act(async () => d.querySelector('[data-aop-action="bold-ribbon"]').click());
  assert.equal(E.loadRegion(localStorage).lanes[0].blocks[0].fmt.bold, true, "ribbon formatting is persisted");
  await act(async () => d.querySelector('[data-aop-action="clear-format"]').click());
  assert.equal(E.loadRegion(localStorage).lanes[0].blocks[0].fmt, undefined, "clear formatting removes the format");
  await act(async () => d.querySelector('[data-ows-tab="formulas"]').click());
  assert.ok(d.querySelector('[data-ows-formula="SUM"]'), "formula templates are available");
  await act(async () => d.querySelector('[data-ows-tab="view"]').click());
  await act(async () => d.querySelector('[data-aop-action="grid-view"]').click());
  assert.ok(d.querySelector('.aop-ows-grid'), "rectangular professional grid renders");
  await act(async () => d.querySelector('[data-aop-action="grid-view"]').click());
  assert.equal(d.querySelector('.aop-ows-grid'), null, "compatible cards view can be restored");
  await act(async () => root.unmount());
  for (const [k, v] of Object.entries(prev)) {
    if (v === undefined) delete g[k]; else g[k] = v;
  }
  dom.window.close();
});
