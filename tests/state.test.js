import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { computeDrift, computeState } from '../src/core/state.js';
import { sha256File } from '../src/core/hash.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const readDemo = (name) => JSON.parse(readFileSync(path.join(ROOT, 'examples/demo-cli-json', name), 'utf8'));
const demoGoal = readDemo('goal.json');
const demoPlan = readDemo('plan.v1.json');
const NOW = '2026-12-25T10:00:00.000Z';
const GOAL_FILE = path.join(ROOT, 'examples/demo-cli-json', 'goal.json');
const PLAN_FILE = path.join(ROOT, 'examples/demo-cli-json', 'plan.v1.json');

function tempProject() {
  const cwd = mkdtempSync(path.join(tmpdir(), 'goalnav-state-'));
  writeFileSync(path.join(cwd, 'src-cli.js'), 'console.log("hi")\n', 'utf8');
  writeFileSync(path.join(cwd, 'tests.txt'), 'ok\n', 'utf8');
  return cwd;
}

function claim(node, text, evidence = [], extra = {}) {
  return { type: 'claim', ts: NOW, node, text, evidence, actor: 'agent', ...extra };
}

function derive(cwd, events) {
  return computeState({ goal: demoGoal, plan: demoPlan, events, cwd, now: NOW });
}

function runCli(cwd, args) {
  return spawnSync(process.execPath, [path.join(ROOT, 'src/cli.js'), ...args], { cwd, encoding: 'utf8' });
}

function initProject(cwd) {
  const init = runCli(cwd, ['init', '--file', GOAL_FILE, '--now', NOW]);
  assert.equal(init.status, 0, init.stderr);
  const imported = runCli(cwd, ['plan', 'import', PLAN_FILE]);
  assert.equal(imported.status, 0, imported.stderr);
  const approved = runCli(cwd, ['approve', '--now', NOW]);
  assert.equal(approved.status, 0, approved.stderr);
}

// ------------------------------------------------------------------ pure ----

test('a verified file claim marks its node done and covers its criterion', () => {
  const cwd = tempProject();
  const sha = sha256File(path.join(cwd, 'src-cli.js'));
  const state = derive(cwd, [claim('n3', '实现 --json', [{ kind: 'file', path: 'src-cli.js', sha256: sha }])]);

  const [c] = state.claims;
  assert.equal(c.id, 'c-001');
  assert.equal(c.status, 'verified');
  assert.equal(state.nodes.n3, 'done');
  assert.equal(state.goal.criteria.sc1.covered, true);
  assert.deepEqual(state.goal.criteria.sc1.covered_by, ['c-001']);
  assert.equal(state.nodes.goal, 'active');
  assert.equal(state.counts.done, 2); // start + n3
});

test('test evidence alone yields a linked claim and an active node without coverage', () => {
  const cwd = tempProject();
  const state = derive(cwd, [claim('n4', '跑测试', [{ kind: 'test', cmd: 'node --test', exit: 0 }])]);

  assert.equal(state.claims[0].status, 'linked');
  assert.equal(state.claims[0].evidence[0].status, 'recorded');
  assert.equal(state.nodes.n4, 'active');
  assert.equal(state.goal.criteria.sc2.covered, false);
});

test('editing a file after the claim makes it stale on the next derive', () => {
  const cwd = tempProject();
  const sha = sha256File(path.join(cwd, 'src-cli.js'));
  const events = [claim('n1', '读代码', [{ kind: 'file', path: 'src-cli.js', sha256: sha }])];

  assert.equal(derive(cwd, events).nodes.n1, 'done');

  writeFileSync(path.join(cwd, 'src-cli.js'), 'console.log("changed")\n', 'utf8');
  const state = derive(cwd, events);
  assert.equal(state.claims[0].status, 'stale');
  assert.equal(state.claims[0].evidence[0].status, 'stale');
  assert.equal(state.nodes.n1, 'stale');
  assert.equal(state.goal.criteria.sc1.covered, false);
  assert.equal(computeDrift(state).length, 1);
});

test('the goal node is done only when every required criterion is covered', () => {
  const cwd = tempProject();
  const events = [
    claim('n3', '实现 --json', [{ kind: 'file', path: 'src-cli.js', sha256: sha256File(path.join(cwd, 'src-cli.js')) }]),
    claim('n4', '跑测试', [{ kind: 'file', path: 'tests.txt', sha256: sha256File(path.join(cwd, 'tests.txt')) }]),
  ];
  const state = derive(cwd, events);

  assert.equal(state.goal.criteria.sc1.covered, true);
  assert.equal(state.goal.criteria.sc2.covered, true);
  assert.equal(state.nodes.goal, 'done');
  assert.equal(state.counts.done, 4); // start, n3, n4, goal
});

test('a claim without evidence stays unverified and only wakes its node', () => {
  const cwd = tempProject();
  const state = derive(cwd, [claim('n2', '选了新文件方案')]);

  assert.equal(state.claims[0].status, 'unverified');
  assert.equal(state.nodes.n2, 'active');
  assert.equal(state.goal.criteria.sc1.covered, false);
});

test('an observation activates its node without creating claims', () => {
  const cwd = tempProject();
  const state = derive(cwd, [
    { type: 'observation', ts: NOW, node: 'n5', text: '在看 README', evidence: [], actor: 'agent' },
  ]);

  assert.equal(state.claims.length, 0);
  assert.equal(state.nodes.n5, 'active');
});

test('claims for nodes outside the plan are kept as off-plan and do not change node counts', () => {
  const cwd = tempProject();
  const state = derive(cwd, [claim('nX', '额外工作')]);

  assert.equal(state.nodes.nX, undefined);
  assert.equal(state.offplan.length, 1);
  assert.equal(state.offplan[0].type, 'claim');
  assert.equal(state.offplan[0].node, 'nX');
  assert.equal(state.counts.total, 7);
  assert.match(computeDrift(state)[0], /off-plan claim .* unknown node "nX"/);
});

test('invalid claims fail their node while stale evidence dominates a mixed claim', () => {
  const cwd = tempProject();
  const staleFile = path.join(cwd, 'stale.txt');
  writeFileSync(staleFile, 'old\n', 'utf8');
  const oldSha = sha256File(staleFile);
  writeFileSync(staleFile, 'new\n', 'utf8');

  const failed = derive(cwd, [claim('n5', '写文档', [{ kind: 'file', path: 'missing.md' }])]);
  assert.equal(failed.claims[0].status, 'invalid');
  assert.equal(failed.nodes.n5, 'failed');

  const mixed = derive(cwd, [
    claim('n1', '读代码', [
      { kind: 'file', path: 'stale.txt', sha256: oldSha },
      { kind: 'file', path: 'src-cli.js', sha256: sha256File(path.join(cwd, 'src-cli.js')) },
    ]),
  ]);
  assert.equal(mixed.claims[0].status, 'stale');
  assert.equal(mixed.nodes.n1, 'stale');
});

// ------------------------------------------------------------------- CLI ----

test('CLI claim snapshots the file digest, status reflects it, strict verify fails after an edit', () => {
  const cwd = tempProject();
  initProject(cwd);

  const r = runCli(cwd, [
    'claim', '--node', 'n3', '--text', '实现 --json',
    '--evidence', JSON.stringify({ kind: 'file', path: 'src-cli.js' }),
    '--route', 'main', '--now', NOW,
  ]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /claim c-001 on node "n3": verified/);
  assert.match(r.stdout, /node "n3": done/);

  const before = JSON.parse(runCli(cwd, ['status', '--json']).stdout);
  assert.equal(before.nodes.n3, 'done');
  assert.equal(before.goal.criteria.sc1.covered, true);
  assert.match(before.claims[0].evidence[0].sha256, /^[0-9a-f]{64}$/);
  assert.equal(before.claims[0].route, 'main');

  writeFileSync(path.join(cwd, 'src-cli.js'), 'console.log("changed")\n', 'utf8');

  const strict = runCli(cwd, ['verify', '--strict', '--now', NOW]);
  assert.equal(strict.status, 4, strict.stderr);
  assert.match(strict.stdout, /claim c-001 on node n3 is stale/);
  assert.match(strict.stdout, /strict: 1 drift item\(s\)/);

  const after = JSON.parse(runCli(cwd, ['status', '--json']).stdout);
  assert.equal(after.claims[0].status, 'stale');
  assert.equal(after.nodes.n3, 'stale');
  assert.equal(after.goal.criteria.sc1.covered, false);

  const lenient = runCli(cwd, ['verify']);
  assert.equal(lenient.status, 0, lenient.stderr);
  assert.match(lenient.stdout, /1 stale/);
});

test('CLI claim with recorded test exit is linked and only wakes its node', () => {
  const cwd = tempProject();
  initProject(cwd);

  const r = runCli(cwd, [
    'claim', '--node', 'n4', '--text', '跑测试',
    '--evidence', JSON.stringify({ kind: 'test', cmd: 'node --test', exit: 0 }),
    '--now', NOW,
  ]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /claim c-001 on node "n4": linked/);
  assert.match(r.stdout, /node "n4": active/);

  const state = JSON.parse(runCli(cwd, ['status', '--json']).stdout);
  assert.equal(state.claims[0].status, 'linked');
  assert.equal(state.nodes.n4, 'active');
  assert.equal(state.goal.criteria.sc2.covered, false);
});

test('CLI claim without evidence is accepted as unverified', () => {
  const cwd = tempProject();
  initProject(cwd);

  const r = runCli(cwd, ['claim', '--node', 'n2', '--text', '选了新文件方案']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /claim c-001 on node "n2": unverified/);
  assert.match(r.stdout, /\(no evidence\)/);
  assert.match(r.stdout, /node "n2": active/);

  const state = JSON.parse(runCli(cwd, ['status', '--json']).stdout);
  assert.equal(state.claims[0].status, 'unverified');
  assert.equal(state.nodes.n2, 'active');
});

test('CLI claim rejects unknown node, unknown route and malformed evidence without touching the log', () => {
  const cwd = tempProject();
  initProject(cwd);
  const eventLog = path.join(cwd, '.goalnav', 'events.jsonl');
  const before = readFileSync(eventLog, 'utf8');

  const badNode = runCli(cwd, ['claim', '--node', 'nX', '--text', 't']);
  assert.equal(badNode.status, 2);
  assert.match(badNode.stderr, /unknown node "nX"/);

  const badRoute = runCli(cwd, ['claim', '--node', 'n1', '--text', 't', '--route', 'nope']);
  assert.equal(badRoute.status, 2);
  assert.match(badRoute.stderr, /unknown route "nope"/);

  const badJson = runCli(cwd, ['claim', '--node', 'n1', '--text', 't', '--evidence', '{not json']);
  assert.equal(badJson.status, 2);
  assert.match(badJson.stderr, /invalid --evidence JSON/);

  const badEvidence = runCli(cwd, ['claim', '--node', 'n1', '--text', 't', '--evidence', '{"kind":"file"}']);
  assert.equal(badEvidence.status, 2);
  assert.match(badEvidence.stderr, /requires "path"/);

  assert.equal(readFileSync(eventLog, 'utf8'), before);
});

test('CLI claim accepts git evidence and normalizes it to a full commit sha', () => {
  const cwd = tempProject();
  initProject(cwd);
  const git = (...args) =>
    spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' });
  assert.equal(git('init', '-q').status, 0);
  assert.equal(git('add', 'src-cli.js', 'tests.txt').status, 0);
  assert.equal(git('commit', '-q', '-m', 'work').status, 0);

  const r = runCli(cwd, [
    'claim', '--node', 'n1', '--text', '提交了工作',
    '--evidence', JSON.stringify({ kind: 'git', commit: 'HEAD', path: 'src-cli.js' }),
  ]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /verified/);
  const state = JSON.parse(runCli(cwd, ['status', '--json']).stdout);
  assert.equal(state.claims[0].status, 'verified');
  assert.match(state.claims[0].evidence[0].commit, /^[0-9a-f]{40}$/);
  assert.equal(state.nodes.n1, 'done');
});
