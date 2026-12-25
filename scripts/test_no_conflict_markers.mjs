#!/usr/bin/env node
/* Guard: a merge/cherry-pick conflict once shipped literal "=======" markers inside
   index.html. They rendered as visible text (and added 147px of page height), which
   only surfaced later as a browser-test failure. Fail fast instead. */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
  .split("\0")
  .filter(f => /\.(html|css|js|mjs|json|md|py|yml|yaml|txt|cjs)$/.test(f));

const MARK = /^(<{7} |={7}$|>{7} )/m;
const bad = [];
for (const f of files) {
  if (f.startsWith("assets/data/voice-inventory.json")) continue;
  let text;
  try { text = readFileSync(f, "utf8"); } catch { continue; }
  if (text.includes("<<<<<<<") && MARK.test(text)) bad.push(f);
}
if (bad.length) {
  console.error("FAIL conflict markers shipped in: " + bad.join(", "));
  process.exit(1);
}
console.log(`PASS no conflict markers in ${files.length} tracked source files`);
