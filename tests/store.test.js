import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  StoreError,
  appendEvent,
  readEvents,
  readGoal,
  readJson,
  readLatestPlan,
  resolveRoot,
  writeGoal,
  writeJsonAtomic,
  writePlanVersion,
} from '../src/core/store.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const readFixture = (file) => JSON.parse(readFileSync(file, 'utf8'));
const demoGoal = readFixture(path.join(ROOT, 'examples', 'demo-cli-json', 'goal.json'));
const demoPlan = readFixture(path.join(ROOT, 'examples', 'demo-cli-json', 'plan.v1.json'));

function tempDir() {
  return mkdtempSync(path.join(tmpdir(), 'goalnav-store-'));
}

test('resolveRoot appends .goalnav to the working directory', () => {
  assert.equal(resolveRoot('/tmp/project'), path.join('/tmp/project', '.goalnav'));
});

test('writeJsonAtomic round-trips and leaves no temp files behind', () => {
  const dir = tempDir();
  const file = path.join(dir, 'state.json');
  writeJsonAtomic(file, { a: 1, b: ['x', 'y'] });
  assert.deepEqual(readJson(file), { a: 1, b: ['x', 'y'] });
  assert.deepEqual(readdirSync(dir), ['state.json']);
  writeJsonAtomic(file, { a: 2 });
  assert.deepEqual(readJson(file), { a: 2 });
  assert.deepEqual(readdirSync(dir), ['state.json']);
});

test('readJson returns null for a missing file and throws StoreError on bad JSON', () => {
  const dir = tempDir();
  assert.equal(readJson(path.join(dir, 'nope.json')), null);
  const bad = path.join(dir, 'bad.json');
  writeFileSync(bad, '{ not json', 'utf8');
  assert.throws(() => readJson(bad), (err) => err instanceof StoreError);
});

test('appendEvent stamps ts and readEvents preserves append order', () => {
  const root = path.join(tempDir(), '.goalnav');
  assert.deepEqual(readEvents(root), []);
  const first = appendEvent(root, { type: 'plan.import', version: 1 });
  appendEvent(root, { type: 'claim', node: 'n1', ts: '2026-01-01T00:00:00.000Z' });
  appendEvent(root, { type: 'plan.import', version: 2 });
  assert.equal(typeof first.ts, 'string');
  assert.ok(first.ts.length > 0);
  const events = readEvents(root);
  assert.deepEqual(events.map((e) => e.type), ['plan.import', 'claim', 'plan.import']);
  assert.equal(events[1].ts, '2026-01-01T00:00:00.000Z');
  assert.equal(events[2].version, 2);
});

test('writePlanVersion increments and keeps older versions intact', () => {
  const root = path.join(tempDir(), '.goalnav');
  const v1 = writePlanVersion(root, demoPlan);
  assert.equal(v1.version, 1);
  const edited = structuredClone(demoPlan);
  edited.nodes[1].title = '读代码、测试与构建脚本';
  const v2 = writePlanVersion(root, edited);
  assert.equal(v2.version, 2);

  assert.deepEqual(readdirSync(root).sort(), ['plan.v1.json', 'plan.v2.json']);
  assert.equal(readLatestPlan(root).version, 2);
  assert.equal(readLatestPlan(root).nodes[1].title, '读代码、测试与构建脚本');
  assert.equal(readJson(path.join(root, 'plan.v1.json')).nodes[1].title, '读代码与测试');
});

test('writePlanVersion rejects an invalid plan', () => {
  const root = path.join(tempDir(), '.goalnav');
  const broken = structuredClone(demoPlan);
  broken.edges.push({ from: 'n1', to: 'ghost' });
  assert.throws(() => writePlanVersion(root, broken), (err) => err instanceof StoreError);
});

test('writeGoal / readGoal round-trip; readGoal returns null before init', () => {
  const root = path.join(tempDir(), '.goalnav');
  assert.equal(readGoal(root), null);
  const written = writeGoal(root, demoGoal);
  assert.deepEqual(written, readGoal(root));
});
