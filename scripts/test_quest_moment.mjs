#!/usr/bin/env node
/* Contract for mission-complete feedback: it must ride the existing public hook,
   stay non-destructive, be announced politely, and be dismissible at >=44px. */
import { readFileSync } from "node:fs";
import assert from "node:assert";

const js = readFileSync("assets/js/quest-moment.js", "utf8");
const css = readFileSync("assets/css/premium.css", "utf8");
const html = readFileSync("index.html", "utf8");

assert.ok(/AopQuestReward/.test(js), "wraps the existing reward hook instead of replacing it");
assert.ok(/original\(state\)/.test(js), "calls the original reward flow first");
assert.ok(!/localStorage\.setItem/.test(js), "writes no storage keys");
assert.ok(/aria-live/.test(js) && /polite/.test(js), "announced politely");
assert.ok(/prefers-reduced-motion/.test(js), "respects reduced motion");
assert.ok(/aop-moment-close/.test(css) && /min-inline-size|inline-size: 44px/.test(css), "dismiss control sized >=44px");
assert.ok(/quest-moment\.js\?v=\d+/.test(html), "wired with a cache version");
console.log("PASS mission-complete stamp: hooks the reward flow, no new keys, polite, dismissible");
