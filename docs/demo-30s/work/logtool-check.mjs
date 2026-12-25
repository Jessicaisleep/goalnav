import assert from 'node:assert/strict';
import test from 'node:test';
import { formatJson, formatLine } from './logtool.js';

test('text output unchanged', () => {
  assert.equal(formatLine('info', 'hi'), 'info: hi');
});

test('json output is valid JSON', () => {
  assert.deepEqual(JSON.parse(formatJson('info', 'hi')), { level: 'info', msg: 'hi' });
});
