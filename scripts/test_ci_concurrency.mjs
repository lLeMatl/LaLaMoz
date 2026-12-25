/* چرا این تست هست: `concurrency: group: pages, cancel-in-progress: true` در سطح
   workflow باعث شد اجرای «Static checks» روی main بی‌دلیل با یک اجرای دیگر لغو
   شود (سه‌بار تکرار شد: 47793871873، 47794960030 و اجرای برنچ خواهر). نتیجه:
   merge سبز، ولی بدون پوشش UI/UX. تست متنی است و در همان workflow اجرا می‌شود. */

import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

const path = new URL('../.github/workflows/deploy-pages.yml', import.meta.url);
const raw = await readFile(path, 'utf8');
/* کامنت‌ها حذف می‌شوند تا توضیح‌ها (که خودشان عبارت ممنوعه را نقل می‌کنند) تست را
   الکی قرمز نکنند؛ فقط YAML واقعی سنجیده می‌شود. */
const text = raw
  .split('\n')
  .filter((line) => !/^\s*#/.test(line))
  .join('\n');

/* 1) هیچ گروه هم‌زمانی در سطح workflow نباشد */
const topLevel = text.split(/\njobs:\s*\n/)[0];
assert.doesNotMatch(topLevel, /^concurrency:/m,
  'workflow-level concurrency cancels sibling runs of other branches; move it into a job');

/* 2) هیچ‌جا cancel-in-progress: true نباشد (لغو اجراهای لازم = CI کاذب) */
assert.doesNotMatch(text, /cancel-in-progress:\s*true/,
  'cancel-in-progress: true silently cancels required test runs');

/* 3) job تست باید گروه مخصوص خودش را داشته باشد و لغو‌ناپذیر باشد */
const testJob = text.match(/\n {2}test:\n([\s\S]*?)\n {2}[a-z-]+:\n/);
assert.ok(testJob, 'the `test` job is missing');
const testGroup = testJob[1].match(/concurrency:\s*\n\s*group:[ \t]*([^\n]+)[ \t]*\n\s*cancel-in-progress:[ \t]*([^\n#]+)/);
assert.ok(testGroup, 'the `test` job has no per-job concurrency block');
assert.match(testGroup[1], /static-checks/, 'the test job group must be distinct from the pages group');
assert.equal(testGroup[2].trim(), 'false', 'the test job must not cancel its own runs');

/* 4) دیپلوی Pages تنها جایی است که گروه `pages` را نگه می‌دارد */
const deployGroup = text.match(/group:\s*pages/);
assert.ok(deployGroup, 'the pages deploy group is gone');
assert.equal((text.match(/group:\s*pages/g) || []).length, 1,
  'group: pages may appear exactly once (the deploy job)');

/* 5) تست‌ها روی main و شاخه‌های تعمیر/توسعهٔ arena و نیز همهٔ PRها اجرا شوند. */
assert.match(text, /on:\s*\n\s*push:\s*\n\s*branches:\s*\[\s*main,\s*"arena\/\*\*"\s*\]/,
  'the workflow must run on main and arena branch pushes');
assert.match(text, /pull_request:/, 'the workflow must keep running on pull requests');

console.log('PASS — CI concurrency: test runs are never cancelled by sibling branches');
