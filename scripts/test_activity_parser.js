// Regression checks for the offline Persian activity parser in the shipped bundle.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const bundle = fs.readFileSync('assets/js/app.js', 'utf8');
const start = bundle.indexOf('function AopActivityParse(');
const end = bundle.indexOf('function AopActivityCard(', start);
assert.ok(start >= 0 && end > start, 'activity parser not found');
const parse = vm.runInNewContext(bundle.slice(start, end) + '\nAopActivityParse');

for (const [text, activity, minutes] of [
  ['۳۰ دقیقه جاروبرقی کشیدم', 'جاروبرقی', 30],
  ['سی و پنج دقیقه پیاده‌روی کردم', 'پیاده‌روی', 35],
  ['یک ساعت و نیم جاروبرقی کشیدم', 'جاروبرقی', 90],
  ['نیم ساعت دوچرخه سواری', 'دوچرخه‌سواری', 30],
]) {
  const result = parse(text);
  assert.equal(result.found?.name, activity, text);
  assert.equal(result.minutes, minutes, text);
}
assert.equal(parse('۳۰ دقیقه پیاده روی و دویدن').ambiguous, true);
assert.equal(parse('۳۰ دقیقه جاروبرقی و ۲۰ دقیقه دیگر').ambiguous, true);
assert.equal(parse('یک ساعت و ۳۰ دقیقه جاروبرقی').minutes, 90);
assert.equal(parse('۲۰ دقیقه فعالیت ناشناخته').ambiguous, false);
assert.equal(parse('۲۰ دقیقه فعالیت ناشناخته').found, null);
assert.equal(parse('جاروبرقی کشیدم').minutes, 0);
console.log('Activity parser: all checks passed');
