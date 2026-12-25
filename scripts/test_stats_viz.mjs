#!/usr/bin/env node
/* Contract for the personal-analytics card (#/stats): real data only, tokens
   only, mounted from the app shell, versioned, and removable on other routes. */
import { readFileSync } from "node:fs";
import assert from "node:assert";

const js = readFileSync("assets/js/stats-viz.js", "utf8");
const css = readFileSync("assets/css/stats-viz.css", "utf8");
const html = readFileSync("index.html", "utf8");

assert.ok(/aop\.state\.v1/.test(js), "reads the existing store key");
assert.ok(!/setItem\(/.test(js), "read-only: never writes to storage");
assert.ok(!/Math\.random/.test(js), "no fabricated data");
assert.ok(/aop-main/.test(js), "mounts inside the app shell (#aop-main)");
assert.ok(/statsVisible|route\(\)/.test(js), "route-aware mounting");
assert.ok(/prefers-reduced-motion/.test(css) || /prefers-reduced-motion/.test(js), "respects reduced motion");
assert.ok(/var\(--accent\)/.test(css) && /var\(--t-ink\)/.test(css), "colours come from APPEARANCE tokens");
assert.ok(!/#[0-9a-f]{3,6}\b/i.test(css), "no hard-coded hex in the analytics CSS");
assert.ok(/stats-viz\.css\?v=\d+/.test(html) && /stats-viz\.js\?v=\d+/.test(html), "wired with a cache version");
assert.ok(/هنوز داده‌ای نیست/.test(js), "honest empty state instead of zeros");
console.log("PASS analytics card: real store data, read-only, token colours, route-aware, versioned");
