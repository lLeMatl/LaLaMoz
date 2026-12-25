import assert from 'node:assert/strict';
import { withDeadline } from './lib/async-deadline.mjs';

assert.equal(await withDeadline(() => Promise.resolve('ok'), 1000, 'resolved'), 'ok');
await assert.rejects(withDeadline(() => Promise.reject(new Error('original failure')), 1000, 'rejected'), /original failure/);
await assert.rejects(withDeadline(() => new Promise(() => {}), 20, '390x844 goal: fonts ready'), /390x844 goal: fonts ready timed out after 20ms/);
console.log('PASS — browser test deadlines preserve results, errors and identify stalled operations');
