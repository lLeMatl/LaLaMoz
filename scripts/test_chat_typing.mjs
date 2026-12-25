import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8');
const start = source.indexOf('xe.useEffect(()=>{if(!c)return;const L=a.chat.find');
const end = source.indexOf('xe.useEffect(()=>{toBottom(!0,!0)}', start);
assert.ok(start >= 0 && end > start, 'assistant typing effect should be present');
const effect = source.slice(start, end);

const stepMatch = effect.match(/const step=Math\.max\((\d+),Math\.ceil\(L\.content\.length\/(\d+)\)\)/);
assert.ok(stepMatch, 'typing chunks must scale with response length');
const minChunk = Number(stepMatch[1]);
const maxFrames = Number(stepMatch[2]);
const intervalMatch = effect.match(/window\.setTimeout\(\(\)=>s\(\{id:c\.id,n:Math\.min\(L\.content\.length,c\.n\+step\)\}\),(\d+)\)/);
assert.ok(intervalMatch, 'the dynamic chunk must drive the rendered character offset');
const intervalMs = Number(intervalMatch[1]);
assert.match(source, /const rm=window\.matchMedia\("\(prefers-reduced-motion: reduce\)"\)\.matches/,
  'reduced-motion users should continue to receive the reply without progressive typing');

function framesFor(length) {
  const chunk = Math.max(minChunk, Math.ceil(length / maxFrames));
  return Math.ceil(length / chunk);
}
for (const length of [1, 4, 50, 95, 96, 97, 120, 240, 1000, 6000]) {
  assert.ok(framesFor(length) <= maxFrames, `${length} chars should use at most ${maxFrames} renders`);
  assert.ok(framesFor(length) * intervalMs <= maxFrames * intervalMs,
    `${length} chars should have a bounded nominal reveal time`);
}
assert.equal(framesFor(1000), 24, 'a 1,000-character reply should finish in 24 updates');
assert.equal(Math.ceil(1000 / 4), 250, 'regression baseline: old 4-character chunks used 250 updates');
assert.ok(framesFor(1000) < Math.ceil(1000 / 4) / 10,
  'the long-reply path should render at least 90% fewer times');

console.log(`Chat typing performance: OK (max ${maxFrames} renders / ${maxFrames * intervalMs}ms nominal; reduced motion retained)`);
