import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  SessionError,
  appendClaim,
  appendObservation,
  approvePlan,
  buildSummary,
  computeNext,
  initProject,
  projectRoot,
  submitPlan,
} from '../src/core/session.js';
import { readEvents, readPlanVersion } from '../src/core/store.js';
import { sha256File } from '../src/core/hash.js';

function tempDir(prefix) {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

function git(cwd, ...args) {
  const res = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    cwd,
    encoding: 'utf8',
  });
  assert.equal(res.status, 0, `git ${args.join(' ')} failed: ${res.stderr}`);
  return res;
}

const GOAL = {
  statement: 'Ship a tested feature',
  success_criteria: ['feature works', 'tests pass'],
};

const PLAN = {
  nodes: [
    { id: 'start', kind: 'start', title: 'Start', criteria: [] },
    { id: 'n1', kind: 'step', title: 'Implement', criteria: ['sc1'] },
    { id: 'n2', kind: 'step', title: 'Test', criteria: ['sc2'] },
    { id: 'goal', kind: 'goal', title: 'Done', criteria: ['sc1', 'sc2'] },
  ],
  edges: [
    { from: 'start', to: 'n1' },
    { from: 'n1', to: 'n2' },
    { from: 'n2', to: 'goal' },
  ],
};

test('initProject normalizes string criteria and records an audited goal.update', () => {
  const cwd = tempDir('goalnav-sess-init-');
  const result = initProject({ cwd, goal: GOAL });
  assert.equal(result.goal.id.startsWith('g-'), true);
  assert.deepEqual(result.goal.success_criteria[0], { id: 'sc1', text: 'feature works', required: true });
  assert.equal(existsSync(path.join(cwd, '.goalnav', 'goal.json')), true);
  const events = readEvents(path.join(cwd, '.goalnav'));
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'goal.update');
  assert.equal(events[0].actor, 'human');
  assert.match(events[0].sha256, /^[0-9a-f]{64}$/);
});

test('initProject accepts a plain string goal (DSH tool goalnav_init string form)', () => {
  const cwd = tempDir('goalnav-sess-strgoal-');
  const result = initProject({ cwd, goal: 'ship the feature' });
  assert.equal(result.goal.statement, 'ship the feature');
  assert.equal(result.goal.id.startsWith('g-'), true);
  assert.deepEqual(result.goal.success_criteria, [{ id: 'sc1', text: '目标达成', required: true }]);
});

test('initProject refuses a second run without force and resets with force', () => {
  const cwd = tempDir('goalnav-sess-reinit-');
  initProject({ cwd, goal: GOAL });
  assert.throws(() => initProject({ cwd, goal: GOAL }), (err) => err instanceof SessionError && err.code === 'USAGE');
  const again = initProject({ cwd, goal: GOAL, force: true });
  assert.equal(readEvents(path.join(cwd, '.goalnav')).length, 1);
  assert.equal(again.plan, null);
});

test('initProject accepts an inline plan and rejects invalid goals', () => {
  const cwd = tempDir('goalnav-sess-plan-');
  const result = initProject({ cwd, goal: GOAL, plan: PLAN });
  assert.equal(result.plan.version, 1);
  assert.equal(result.plan.nodes, 4);
  const stored = readPlanVersion(path.join(cwd, '.goalnav'), 1);
  assert.equal(stored.goal_id, result.goal.id);
  assert.throws(
    () => initProject({ cwd: tempDir('goalnav-sess-bad-'), goal: { statement: 'x', success_criteria: [] } }),
    (err) => err instanceof SessionError && err.code === 'VALIDATION',
  );
});

test('submitPlan auto-assigns the next version and validates the DAG', () => {
  const cwd = tempDir('goalnav-sess-v-');
  initProject({ cwd, goal: GOAL, plan: PLAN });
  const second = submitPlan({ cwd, plan: PLAN });
  assert.equal(second.plan.version, 2);
  const root = path.join(cwd, '.goalnav');
  assert.equal(readEvents(root).filter((e) => e.type === 'plan.import').length, 2);
});

test('submitPlan rejects cyclic plans with a VALIDATION error', () => {
  const cwd = tempDir('goalnav-sess-cycle-');
  initProject({ cwd, goal: GOAL });
  const cyclic = {
    nodes: PLAN.nodes,
    edges: [
      { from: 'start', to: 'n1' },
      { from: 'n1', to: 'n2' },
      { from: 'n2', to: 'n1' },
      { from: 'n2', to: 'goal' },
    ],
  };
  assert.throws(
    () => submitPlan({ cwd, plan: cyclic }),
    (err) => err instanceof SessionError && err.code === 'VALIDATION' && /cycle/i.test(err.message),
  );
});

test('appendClaim snapshots file evidence, lights the node and advances next', () => {
  const cwd = tempDir('goalnav-sess-claim-');
  initProject({ cwd, goal: GOAL, plan: PLAN });
  approvePlan({ cwd });
  writeFileSync(path.join(cwd, 'feature.js'), 'export const ok = true;\n', 'utf8');
  const before = buildSummary({ cwd });
  assert.deepEqual(before.next.map((n) => n.id), ['n1']);

  const res = appendClaim({
    cwd,
    node: 'n1',
    text: 'feature implemented',
    evidence: [{ kind: 'file', path: 'feature.js' }],
  });
  assert.equal(res.claim.status, 'verified');
  assert.equal(res.nodeStatus, 'done');
  assert.equal(res.claim.evidence[0].sha256, sha256File(path.join(cwd, 'feature.js')));
  assert.equal(res.state.progress.covered, 1);

  const after = buildSummary({ cwd });
  assert.deepEqual(after.next.map((n) => n.id), ['n2']);
  assert.equal(after.direction.verdict, 'advance');
});

test('appendClaim rejects unknown nodes, unknown routes and bad evidence', () => {
  const cwd = tempDir('goalnav-sess-badclaim-');
  initProject({ cwd, goal: GOAL, plan: PLAN });
  approvePlan({ cwd });
  assert.throws(
    () => appendClaim({ cwd, node: 'ghost', text: 'x' }),
    (err) => err instanceof SessionError && err.code === 'VALIDATION' && /unknown node "ghost"/.test(err.message),
  );
  assert.throws(
    () => appendClaim({ cwd, node: 'n1', text: 'x', route: 'nope' }),
    (err) => err instanceof SessionError && /unknown route "nope"/.test(err.message),
  );
  assert.throws(
    () => appendClaim({ cwd, node: 'n1', text: 'x', evidence: [{ kind: 'file', path: 'missing.txt' }] }),
    (err) => err instanceof SessionError && err.code === 'VALIDATION',
  );
});

test('appendClaim resolves git refs to full shas and rejects bad refs', () => {
  const cwd = tempDir('goalnav-sess-git-');
  initProject({ cwd, goal: GOAL, plan: PLAN });
  approvePlan({ cwd });
  writeFileSync(path.join(cwd, 'a.txt'), 'hello\n', 'utf8');
  git(cwd, 'init');
  git(cwd, 'add', 'a.txt');
  git(cwd, 'commit', '-m', 'first');
  const res = appendClaim({ cwd, node: 'n1', text: 'commit exists', evidence: [{ kind: 'git', commit: 'HEAD' }] });
  assert.match(res.claim.evidence[0].commit, /^[0-9a-f]{40}$/);
  assert.throws(
    () => appendClaim({ cwd, node: 'n2', text: 'bad ref', evidence: [{ kind: 'git', commit: 'deadbeef' }] }),
    (err) => err instanceof SessionError && err.code === 'VALIDATION' && /cannot resolve git commit/.test(err.message),
  );
});

test('appendObservation records unknown nodes as off-plan drift', () => {
  const cwd = tempDir('goalnav-sess-obs-');
  initProject({ cwd, goal: GOAL, plan: PLAN });
  const known = appendObservation({ cwd, node: 'n1', summary: 'looks fine' });
  assert.equal(known.observation.known, true);
  const ghost = appendObservation({ cwd, node: 'ghost', summary: 'detour note' });
  assert.equal(ghost.observation.known, false);
  const summary = buildSummary({ cwd });
  assert.equal(summary.offplan.observation, 1);
  assert.match(summary.drift.join('\n'), /off-plan observation .* unknown node "ghost"/);
});

test('computeNext returns active nodes first and respects predecessors', () => {
  const cwd = tempDir('goalnav-sess-next-');
  initProject({ cwd, goal: GOAL, plan: PLAN });
  const root = path.join(cwd, '.goalnav');
  const plan = readPlanVersion(root, 1);
  const state = {
    plan,
    nodes: { start: 'done', n1: 'done', n2: 'active', goal: 'pending' },
  };
  const next = computeNext(state);
  assert.deepEqual(next.map((n) => n.id), ['n2']);
});

test('projectRoot accepts a project directory or the .goalnav directory itself', () => {
  const cwd = tempDir('goalnav-sess-root-');
  assert.equal(projectRoot({ cwd, root: cwd }), path.join(cwd, '.goalnav'));
  assert.equal(projectRoot({ cwd, root: path.join(cwd, '.goalnav') }), path.join(cwd, '.goalnav'));
  assert.equal(projectRoot({ cwd }), path.join(cwd, '.goalnav'));
});
