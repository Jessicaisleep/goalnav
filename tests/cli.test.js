import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readEvents, listPlanVersions } from '../src/core/store.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'src', 'cli.js');
const DEMO = path.join(ROOT, 'examples', 'demo-cli-json');
const GOAL = path.join(DEMO, 'goal.json');
const PLAN = path.join(DEMO, 'plan.v1.json');
const INVALID_CYCLE = path.join(ROOT, 'tests', 'fixtures', 'invalid', 'cycle.json');

function tempProject() {
  return mkdtempSync(path.join(tmpdir(), 'goalnav-cli-'));
}

function cli(args, cwd) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
}

test('help and version work', () => {
  const pkgVersion = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const version = cli(['--version'], ROOT);
  assert.equal(version.status, 0);
  assert.equal(version.stdout.trim(), pkgVersion);
  const help = cli(['--help'], ROOT);
  assert.equal(help.status, 0);
  assert.ok(help.stdout.includes(`goalnav ${pkgVersion}`));
  const unknown = cli(['frobnicate'], ROOT);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /unknown command/);
});

test('init → plan import → status --json on the demo project', () => {
  const cwd = tempProject();
  const init = cli(['init', '--file', GOAL], cwd);
  assert.equal(init.status, 0, init.stderr);
  assert.ok(existsSync(path.join(cwd, '.goalnav', 'goal.json')));
  assert.ok(existsSync(path.join(cwd, '.goalnav', 'events.jsonl')));

  const imp = cli(['plan', 'import', PLAN], cwd);
  assert.equal(imp.status, 0, imp.stderr);
  assert.match(imp.stdout, /imported plan v1: 7 nodes/);
  assert.ok(existsSync(path.join(cwd, '.goalnav', 'plan.v1.json')));

  const status = cli(['status', '--json'], cwd);
  assert.equal(status.status, 0, status.stderr);
  const state = JSON.parse(status.stdout);
  assert.equal(state.plan_version, 1);
  assert.equal(state.goal_id, 'g-demo');
  assert.equal(state.counts.total, 7);
  assert.equal(state.nodes.start, 'done');
  assert.equal(state.nodes.n1, 'pending');
  assert.equal(state.nodes.goal, 'pending');
  assert.equal(state.claims.length, 0);
  assert.equal(state.plan.nodes.length, 7);

  const events = readEvents(path.join(cwd, '.goalnav'));
  assert.deepEqual(events.map((e) => e.type), ['goal.update', 'plan.import']);
  assert.equal(events[1].version, 1);
  assert.match(events[1].sha256, /^[0-9a-f]{64}$/);

  const human = cli(['status'], cwd);
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /Goal: 给 demo CLI 增加 --json 输出/);
  assert.match(human.stdout, /✓ start/);
  assert.match(human.stdout, /○ n1/);
});

test('init is refused twice unless --force resets the project', () => {
  const cwd = tempProject();
  assert.equal(cli(['init', '--file', GOAL], cwd).status, 0);
  assert.equal(cli(['plan', 'import', PLAN], cwd).status, 0);

  const again = cli(['init', '--file', GOAL], cwd);
  assert.equal(again.status, 2);
  assert.match(again.stderr, /already initialized/);
  assert.deepEqual(listPlanVersions(path.join(cwd, '.goalnav')), [1]);

  const forced = cli(['init', '--file', GOAL, '--force'], cwd);
  assert.equal(forced.status, 0, forced.stderr);
  assert.deepEqual(listPlanVersions(path.join(cwd, '.goalnav')), []);
  assert.deepEqual(readEvents(path.join(cwd, '.goalnav')).map((e) => e.type), ['goal.update']);
});

test('init --goal takes the quick path with one default criterion', () => {
  const cwd = tempProject();
  const r = cli(['init', '--goal', '让测试全部变绿', '--now', '2026-12-25T10:00:00Z'], cwd);
  assert.equal(r.status, 0, r.stderr);
  const goal = JSON.parse(readFileSync(path.join(cwd, '.goalnav', 'goal.json'), 'utf8'));
  assert.equal(goal.id, 'g-20261225-100000');
  assert.equal(goal.statement, '让测试全部变绿');
  assert.deepEqual(goal.success_criteria, [
    { id: 'sc1', text: '目标达成', required: true },
  ]);
  const events = readEvents(path.join(cwd, '.goalnav'));
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'goal.update');
  assert.equal(events[0].actor, 'human');
  assert.match(events[0].sha256, /^[0-9a-f]{64}$/);
});

test('init requires exactly one of --file / --goal and a valid goal', () => {
  const cwd = tempProject();
  const none = cli(['init'], cwd);
  assert.equal(none.status, 1);
  assert.match(none.stderr, /usage: goalnav init/);
  const both = cli(['init', '--file', GOAL, '--goal', 'x'], cwd);
  assert.equal(both.status, 1);

  const noId = path.join(cwd, 'goal-no-id.json');
  writeFileSync(
    noId,
    JSON.stringify({ statement: '没有 id 但标准齐全', success_criteria: [{ id: 'sc1', text: '完成' }] }),
    'utf8',
  );
  const r = cli(['init', '--file', noId], cwd);
  assert.equal(r.status, 0, r.stderr);
  const goal = JSON.parse(readFileSync(path.join(cwd, '.goalnav', 'goal.json'), 'utf8'));
  assert.match(goal.id, /^g-\d{8}-\d{6}$/);

  const cwd2 = tempProject();
  const noCriteria = path.join(cwd2, 'goal-no-criteria.json');
  writeFileSync(
    noCriteria,
    JSON.stringify({ id: 'g-x', statement: '没有标准', success_criteria: [] }),
    'utf8',
  );
  const r2 = cli(['init', '--file', noCriteria], cwd2);
  assert.equal(r2.status, 2);
  assert.match(r2.stderr, /error \[/);
  assert.ok(!existsSync(path.join(cwd2, '.goalnav', 'goal.json')));
});

test('plan import rejects an invalid plan without writing anything', () => {
  const cwd = tempProject();
  assert.equal(cli(['init', '--file', GOAL], cwd).status, 0);
  const r = cli(['plan', 'import', INVALID_CYCLE], cwd);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /\[cycle\]/);
  assert.deepEqual(listPlanVersions(path.join(cwd, '.goalnav')), []);
  assert.deepEqual(readEvents(path.join(cwd, '.goalnav')).map((e) => e.type), ['goal.update']);
});

test('re-importing a plan creates v2 and keeps v1', () => {
  const cwd = tempProject();
  assert.equal(cli(['init', '--file', GOAL], cwd).status, 0);
  assert.equal(cli(['plan', 'import', PLAN], cwd).status, 0);
  const second = cli(['plan', 'import', PLAN], cwd);
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /imported plan v2/);
  assert.deepEqual(listPlanVersions(path.join(cwd, '.goalnav')), [1, 2]);

  const status = JSON.parse(cli(['status', '--json'], cwd).stdout);
  assert.equal(status.plan_version, 2);
  const events = readEvents(path.join(cwd, '.goalnav'));
  assert.deepEqual(events.map((e) => e.type), ['goal.update', 'plan.import', 'plan.import']);
  assert.deepEqual(events.slice(1).map((e) => e.version), [1, 2]);
});

test('status works before any plan is imported and fails before init', () => {
  const empty = tempProject();
  const notInit = cli(['status'], empty);
  assert.equal(notInit.status, 1);
  assert.match(notInit.stderr, /not initialized/);

  const cwd = tempProject();
  assert.equal(cli(['init', '--file', GOAL], cwd).status, 0);
  const state = JSON.parse(cli(['status', '--json'], cwd).stdout);
  assert.equal(state.plan_version, null);
  assert.equal(state.plan, null);
  assert.deepEqual(state.nodes, {});
  assert.equal(state.counts.total, 0);
});

test('plan import fails cleanly before init', () => {
  const cwd = tempProject();
  const r = cli(['plan', 'import', PLAN], cwd);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not initialized/);
});
