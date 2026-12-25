import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  DEFAULT_CONFIG,
  adjudicate,
  analyzeReachability,
  shortestPathToGoal,
} from '../src/core/direction.js';
import { computeState, deriveRoutes } from '../src/core/state.js';
import { computeCalibration } from '../src/core/calibration.js';
import { diffPlans, formatDiffText } from '../src/core/replan.js';
import { appendEvent, readEvents, readGoal, readLatestPlan } from '../src/core/store.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'src', 'cli.js');
const DEMO = path.join(ROOT, 'examples', 'demo-cli-json');
const GOAL = path.join(DEMO, 'goal.json');
const PLAN = path.join(DEMO, 'plan.v1.json');
const NOW = '2026-12-25T14:00:00.000Z';
const COST = JSON.stringify({
  steps: { min: 1, max: 2 },
  tokens: { min: 100, max: 200 },
  time: { min: 1, max: 2 },
});

function tempProject() {
  return mkdtempSync(path.join(tmpdir(), 'goalnav-w6-'));
}

function cli(args, cwd) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
}

function initDemo(cwd) {
  assert.equal(cli(['init', '--file', GOAL, '--now', NOW], cwd).status, 0);
  assert.equal(cli(['plan', 'import', PLAN], cwd).status, 0);
}

function demoPlan() {
  return JSON.parse(readFileSync(PLAN, 'utf8'));
}

// ---------------------------------------------------------------- reachability

test('shortestPathToGoal: reachable path, self at goal, unreachable dead-end, alternate shorter path', () => {
  const plan = demoPlan();
  assert.deepEqual(shortestPathToGoal(plan, 'n2'), ['n2', 'n3', 'n4', 'n5', 'goal']);
  assert.deepEqual(shortestPathToGoal(plan, 'goal'), ['goal']);
  assert.equal(shortestPathToGoal(plan, 'missing'), null);

  const branchy = {
    nodes: [
      { id: 'start', kind: 'start', title: 's' },
      { id: 'a', kind: 'step', title: 'a' },
      { id: 'b', kind: 'step', title: 'b' },
      { id: 'c', kind: 'step', title: 'c' },
      { id: 'dead', kind: 'step', title: 'd' },
      { id: 'goal', kind: 'goal', title: 'g' },
    ],
    edges: [
      { from: 'start', to: 'a' },
      { from: 'a', to: 'b' },
      { from: 'b', to: 'goal' },
      { from: 'a', to: 'c' },
      { from: 'c', to: 'goal' },
      { from: 'start', to: 'dead' },
    ],
  };
  assert.deepEqual(shortestPathToGoal(branchy, 'a'), ['a', 'b', 'goal']); // shortest wins
  assert.equal(shortestPathToGoal(branchy, 'dead'), null);
  assert.equal(shortestPathToGoal(null, 'a'), null);
  assert.equal(shortestPathToGoal(branchy, undefined), null);
});

test('analyzeReachability: reports current node, path and an estimated cost interval', () => {
  const goal = JSON.parse(readFileSync(GOAL, 'utf8'));
  const plan = demoPlan();
  const events = [
    { type: 'plan.import', ts: NOW, version: 1, sha256: 'a'.repeat(64) },
    { type: 'claim', ts: NOW, node: 'n1', text: '读代码', evidence: [], actor: 'agent' },
  ];
  const state = computeState({ goal, plan, events, cwd: tempProject(), now: NOW });
  const reach = analyzeReachability(state, events, events.length - 1);
  assert.equal(reach.current_node, 'n1');
  assert.equal(reach.goal_node, 'goal');
  assert.equal(reach.reachable, true);
  assert.deepEqual(reach.path, ['n1', 'n2', 'n3', 'n4', 'n5', 'goal']);
  assert.equal(reach.cost_estimate.estimated, true);
  assert.equal(reach.cost_estimate.steps.min, 5);
  assert.ok(reach.cost_estimate.steps.max >= reach.cost_estimate.steps.min);
  assert.equal(reach.cost_estimate.method, 'graph-shortest-path');
});

test('w6-fixture: unreachable node is attributed to the route, not agent drift', () => {
  const FIXTURE = path.join(ROOT, 'examples', 'w6-fixture');
  const manifest = JSON.parse(readFileSync(path.join(FIXTURE, 'manifest.json'), 'utf8'));
  const expected = JSON.parse(readFileSync(path.join(FIXTURE, 'expected-verdict.json'), 'utf8'));
  const cwd = tempProject();
  const nav = path.join(cwd, '.goalnav');
  mkdirSync(nav, { recursive: true });
  copyFileSync(path.join(FIXTURE, 'goal.json'), path.join(nav, 'goal.json'));
  copyFileSync(path.join(FIXTURE, 'plan.json'), path.join(nav, 'plan.v1.json'));
  copyFileSync(path.join(FIXTURE, 'events.jsonl'), path.join(nav, 'events.jsonl'));
  cpSync(path.join(FIXTURE, 'work'), path.join(cwd, 'work'), { recursive: true });

  const res = cli(['check', '--json', '--now', manifest.now], cwd);
  assert.equal(res.status, 0, res.stderr);
  const actual = JSON.parse(res.stdout);
  assert.deepEqual(actual, expected);
  assert.equal(actual.verdicts[0].verdict, 'drift');
  assert.equal(actual.verdicts[0].subtype, 'route_infeasible');
  assert.equal(actual.attribution.level, 'route');
  assert.equal(actual.attribution.target, 'dead');
  assert.equal(actual.reachability.reachable, false);
  assert.equal(actual.reachability.current_node, 'dead');
  assert.ok(actual.verdicts[0].rule_ids.includes('reachability'));
  assert.equal(cli(['check', '--strict', '--now', manifest.now], cwd).status, 4);
});

test('repeated failures of the active route are marked route_infeasible (route-level, not agent)', () => {
  const cwd = tempProject();
  initDemo(cwd);
  assert.equal(cli(['route', 'select', 'fast', '--skip-git', '--now', NOW], cwd).status, 0);
  for (let i = 0; i < DEFAULT_CONFIG.N_route_failures; i++) {
    const r = cli(['outcome', '--route', 'fast', '--success', 'false', '--now', NOW], cwd);
    assert.equal(r.status, 0, r.stderr);
  }
  const res = cli(['check', '--json', '--now', NOW], cwd);
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  const v = out.verdicts[0];
  assert.equal(v.subtype, 'route_infeasible');
  assert.deepEqual(out.attribution, { level: 'route', target: 'fast' });
  assert.ok(v.rule_ids.includes('route_failure'));
  assert.match(v.reasons.join(' '), /attributed to the route, not to the agent/);
});

// ---------------------------------------------------------------- replan

test('replan keeps the old plan file, records a replan event and returns the diff', () => {
  const cwd = tempProject();
  initDemo(cwd);
  const v2 = demoPlan();
  v2.nodes[2].title = '选择实现方式（改为新文件）';
  v2.nodes.push({ id: 'n6', kind: 'step', title: '补充变更说明', criteria: ['sc2'] });
  const fromIdx = v2.edges.findIndex((e) => e.to === 'goal');
  v2.edges.splice(fromIdx, 0, { from: 'n5', to: 'n6' }, { from: 'n6', to: 'goal' });
  const file = path.join(cwd, 'plan2.json');
  writeFileSync(file, `${JSON.stringify(v2, null, 2)}\n`, 'utf8');

  const res = cli(['replan', file, '--reason', '新增变更说明', '--now', NOW], cwd);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /plan v1 -> v2/);
  assert.match(res.stdout, /\+ node n6/);
  assert.match(res.stdout, /~ node n2: title/);
  assert.match(res.stdout, /replan recorded: plan v2 imported \(previous v1\)/);

  const nav = path.join(cwd, '.goalnav');
  assert.equal(existsSync(path.join(nav, 'plan.v1.json')), true, 'old version stays on disk');
  assert.equal(existsSync(path.join(nav, 'plan.v2.json')), true);
  const oldPlan = JSON.parse(readFileSync(path.join(nav, 'plan.v1.json'), 'utf8'));
  assert.equal(oldPlan.nodes.length, 7, 'v1 content is untouched');
  const newPlan = JSON.parse(readFileSync(path.join(nav, 'plan.v2.json'), 'utf8'));
  assert.equal(newPlan.version, 2);
  assert.equal(newPlan.nodes.length, 8);

  const events = readEvents(nav);
  const replans = events.filter((e) => e.type === 'replan');
  assert.equal(replans.length, 1);
  assert.equal(replans[0].version, 2);
  assert.equal(replans[0].from_version, 1);
  assert.equal(replans[0].reason, '新增变更说明');
  assert.equal(replans[0].actor, 'agent');

  const status = JSON.parse(cli(['status', '--json', '--now', NOW], cwd).stdout);
  assert.equal(status.plan_version, 2);
  assert.equal(status.replan_history.length, 1);
  assert.equal(status.replan_history[0].version, 2);
  assert.equal(status.replan_history[0].from_version, 1);

  // diff command prints the same structure between arbitrary versions
  const diff = cli(['diff', '--from', '1', '--to', '2', '--json'], cwd);
  assert.equal(diff.status, 0, diff.stderr);
  const parsed = JSON.parse(diff.stdout);
  assert.equal(parsed.diff.nodes.added[0].id, 'n6');
  assert.equal(parsed.diff.nodes.changed[0].id, 'n2');
  assert.deepEqual(parsed.diff.edges.added, ['n5 -> n6', 'n6 -> goal']);
  assert.equal(cli(['diff', '--from', '9'], cwd).status, 2);
});

test('replan rejects a missing plan / invalid plan with usage or validation errors', () => {
  const empty = tempProject();
  assert.equal(cli(['init', '--file', GOAL, '--now', NOW], empty).status, 0);
  const noPlan = path.join(empty, 'p.json');
  writeFileSync(noPlan, JSON.stringify(demoPlan()), 'utf8');
  const res = cli(['replan', noPlan], empty);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /no plan imported yet/);

  const cwd = tempProject();
  initDemo(cwd);
  const bad = path.join(cwd, 'bad.json');
  const plan = demoPlan();
  plan.edges.push({ from: 'n1', to: 'ghost' });
  writeFileSync(bad, JSON.stringify(plan), 'utf8');
  const badRes = cli(['replan', bad], cwd);
  assert.equal(badRes.status, 2);
  assert.match(badRes.stderr, /dangling-edge|references missing node/);
  assert.equal(existsSync(path.join(cwd, '.goalnav', 'plan.v2.json')), false, 'invalid replan writes no plan file');
});

test('diffPlans + formatDiffText: added/removed nodes, edges, routes and no-change case', () => {
  const v1 = {
    version: 1,
    nodes: [
      { id: 'a', kind: 'step', title: 'A' },
      { id: 'b', kind: 'step', title: 'B' },
    ],
    edges: [{ from: 'a', to: 'b' }],
    routes: [{ id: 'r', name: 'R', node_ids: ['a'] }],
  };
  const v2 = {
    version: 2,
    nodes: [
      { id: 'a', kind: 'step', title: 'A changed' },
      { id: 'c', kind: 'step', title: 'C' },
    ],
    edges: [{ from: 'a', to: 'c' }],
    routes: [{ id: 'r2', name: 'R2', node_ids: ['a', 'c'] }],
  };
  const diff = diffPlans(v1, v2);
  assert.deepEqual(diff.nodes.added.map((n) => n.id), ['c']);
  assert.deepEqual(diff.nodes.removed.map((n) => n.id), ['b']);
  assert.deepEqual(diff.nodes.changed, [{ id: 'a', fields: ['title'] }]);
  assert.deepEqual(diff.edges.added, ['a -> c']);
  assert.deepEqual(diff.edges.removed, ['a -> b']);
  assert.deepEqual(diff.routes.added.map((r) => r.id), ['r2']);
  assert.deepEqual(diff.routes.removed.map((r) => r.id), ['r']);
  assert.ok(diff.summary.total > 0);
  const text = formatDiffText(diff);
  assert.match(text, /plan v1 -> v2/);
  assert.match(text, /\+ node c/);
  assert.match(text, /- node b/);
  const same = diffPlans(v1, { ...v1, version: 2 });
  assert.match(formatDiffText(same), /no structural changes/);
  assert.equal(same.summary.total, 0);
});

test('w6-replan-demo: old version kept, diff available, 5 predictions calibrate to Brier 0.092', () => {
  const FI = path.join(ROOT, 'examples', 'w6-replan-demo');
  const manifest = JSON.parse(readFileSync(path.join(FI, 'manifest.json'), 'utf8'));
  const expected = JSON.parse(readFileSync(path.join(FI, 'expected-calibration.json'), 'utf8'));
  const cwd = tempProject();
  const nav = path.join(cwd, '.goalnav');
  mkdirSync(nav, { recursive: true });
  copyFileSync(path.join(FI, 'goal.json'), path.join(nav, 'goal.json'));
  copyFileSync(path.join(FI, 'plan.v1.json'), path.join(nav, 'plan.v1.json'));
  copyFileSync(path.join(FI, 'plan.v2.json'), path.join(nav, 'plan.v2.json'));
  copyFileSync(path.join(FI, 'events.jsonl'), path.join(nav, 'events.jsonl'));
  cpSync(path.join(FI, 'work'), path.join(cwd, 'work'), { recursive: true });

  const status = JSON.parse(cli(['status', '--json', '--now', manifest.now], cwd).stdout);
  assert.equal(status.plan_version, 2);
  assert.equal(status.replan_history.length, 1);
  assert.equal(status.predictions.length, 5);
  assert.equal(status.outcomes.length, 5);
  assert.equal(existsSync(path.join(nav, 'plan.v1.json')), true);
  assert.equal(existsSync(path.join(nav, 'plan.v2.json')), true);

  const diff = JSON.parse(cli(['diff', '--from', '1', '--to', '2', '--json'], cwd).stdout);
  assert.equal(diff.diff.nodes.added[0].id, 'n3');
  assert.equal(diff.diff.nodes.changed[0].id, 'n2');

  const calRes = cli(['calibrate', '--json'], cwd);
  assert.equal(calRes.status, 0, calRes.stderr);
  const cal = JSON.parse(calRes.stdout);
  assert.equal(cal.n_pairs, 5);
  assert.equal(cal.n_predictions, 5);
  assert.equal(cal.n_outcomes, 5);
  assert.ok(Math.abs(cal.brier - 0.092) < 1e-12, `brier=${cal.brier}`);
  assert.ok(Math.abs(cal.brier - expected.brier) < 1e-12);
  assert.deepEqual(cal.by_route, expected.by_route);
  assert.deepEqual(cal.pairs, expected.pairs);

  const text = cli(['calibrate'], cwd);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /Brier: 0\.0920/);
  assert.match(text.stdout, /pairs: 5/);
});

// ---------------------------------------------------------------- predictions / calibration

test('prediction + outcome CLI: records events, pairs explicitly or by latest route prediction', () => {
  const cwd = tempProject();
  initDemo(cwd);
  const pred = cli(['predict', '--route', 'main', '--p', '0.8', '--cost', COST, '--validation', 'node --test', '--id', 'p1', '--now', NOW], cwd);
  assert.equal(pred.status, 0, pred.stderr);
  assert.match(pred.stdout, /prediction recorded: route main p=0\.8 \(p1\)/);

  const pred2 = cli(['predict', '--route', 'main', '--p', '0.3', '--now', NOW], cwd);
  assert.equal(pred2.status, 0, pred2.stderr);
  const out1 = cli(['outcome', '--route', 'main', '--success', 'true', '--prediction-id', 'p1', '--now', NOW], cwd);
  assert.equal(out1.status, 0, out1.stderr);
  assert.match(out1.stdout, /outcome recorded: route main success=true \(prediction p1\)/);
  // no prediction-id: pairs with the latest still-unpaired prediction of the same route
  const out2 = cli(['outcome', '--route', 'main', '--success', 'false', '--now', NOW], cwd);
  assert.equal(out2.status, 0, out2.stderr);

  const cal = JSON.parse(cli(['calibrate', '--json'], cwd).stdout);
  assert.equal(cal.n_pairs, 2);
  assert.equal(cal.matched_by.prediction_id, 1);
  assert.equal(cal.matched_by.latest_for_route, 1);
  assert.ok(Math.abs(cal.brier - ((0.8 - 1) ** 2 + (0.3 - 0) ** 2) / 2) < 1e-12);

  const events = readEvents(path.join(cwd, '.goalnav'));
  const pEvent = events.find((e) => e.type === 'prediction' && e.id === 'p1');
  assert.equal(pEvent.p, 0.8);
  assert.equal(pEvent.validation, 'node --test');
  assert.deepEqual(pEvent.cost, JSON.parse(COST));
});

test('predict/outcome reject bad probabilities, unknown routes, bad cost JSON and bad success values', () => {
  const cwd = tempProject();
  initDemo(cwd);
  assert.equal(cli(['predict', '--route', 'main', '--p', '1.5'], cwd).status, 2);
  assert.equal(cli(['predict', '--route', 'main', '--p', 'abc'], cwd).status, 2);
  const unknown = cli(['predict', '--route', 'nope', '--p', '0.5'], cwd);
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /unknown route "nope"/);
  assert.equal(cli(['predict', '--route', 'main', '--p', '0.5', '--cost', '{not json'], cwd).status, 2);
  assert.equal(cli(['predict', '--route', 'main'], cwd).status, 1);
  assert.equal(cli(['outcome', '--route', 'main', '--success', 'yes'], cwd).status, 1);
  assert.equal(cli(['outcome', '--route', 'nope', '--success', 'true'], cwd).status, 2);
  assert.equal(cli(['outcome', '--route', 'main'], cwd).status, 1);
});

test('computeCalibration: 5 predictions/outcomes give exact Brier, buckets and unmatched counts', () => {
  const events = [];
  const ps = [0.9, 0.7, 0.6, 0.4, 0.2];
  const os = [true, true, true, false, false];
  ps.forEach((p, i) => {
    events.push({ type: 'prediction', id: `p${i}`, route: 'main', p, ts: NOW });
    events.push({ type: 'outcome', route: 'main', success: os[i], prediction_id: `p${i}`, ts: NOW });
  });
  events.push({ type: 'prediction', id: 'unused', route: 'main', p: 0.5, ts: NOW });
  events.push({ type: 'outcome', route: 'other', success: true, ts: NOW });
  const cal = computeCalibration(events);
  assert.equal(cal.n_pairs, 5);
  assert.equal(cal.unmatched_predictions, 1);
  assert.equal(cal.unmatched_outcomes, 1);
  assert.ok(Math.abs(cal.brier - 0.092) < 1e-12);
  assert.ok(Math.abs(cal.accuracy - 1) < 1e-12); // p>=0.5 predicts success: all 5 forecasts match their outcomes
  assert.equal(cal.buckets.reduce((n, b) => n + b.n, 0), 5);
  assert.equal(cal.by_route.main.n, 5);
  const empty = computeCalibration([]);
  assert.equal(empty.n_pairs, 0);
  assert.equal(empty.brier, null);
  assert.equal(empty.accuracy, null);
});

test('deriveRoutes / deriveState keep replan, prediction and outcome events without touching nodes', () => {
  const cwd = tempProject();
  initDemo(cwd);
  const before = JSON.parse(cli(['status', '--json', '--now', NOW], cwd).stdout);
  assert.equal(cli(['predict', '--route', 'fast', '--p', '0.6', '--now', NOW], cwd).status, 0);
  assert.equal(cli(['outcome', '--route', 'fast', '--success', 'false', '--now', NOW], cwd).status, 0);
  const after = JSON.parse(cli(['status', '--json', '--now', NOW], cwd).stdout);
  assert.deepEqual(after.nodes, before.nodes);
  assert.equal(after.counts.done, before.counts.done);
  assert.equal(after.predictions.length, 1);
  assert.equal(after.outcomes.length, 1);
  assert.equal(after.predictions[0].route, 'fast');
  assert.equal(after.predictions[0].p, 0.6);
  const routes = deriveRoutes(readLatestPlan(path.join(cwd, '.goalnav')), readEvents(path.join(cwd, '.goalnav')));
  assert.equal(routes.routes.length, 3);
  assert.ok(readGoal(path.join(cwd, '.goalnav')));
});

test('direct adjudicate: unreachable route gives route-level attribution and suggestion switch_route', () => {
  const cwd = tempProject();
  initDemo(cwd);
  const nav = path.join(cwd, '.goalnav');
  // Remove the edge that lets node n4 reach the goal in-memory and derive state on a
  // dead-end variant: reuse the w6 fixture's graph shape via a plan written to disk.
  const plan = demoPlan();
  plan.nodes.push({ id: 'dead', kind: 'step', title: 'dead', criteria: ['sc1'] });
  plan.edges.push({ from: 'n1', to: 'dead' });
  const file = path.join(cwd, 'deadplan.json');
  writeFileSync(file, JSON.stringify(plan), 'utf8');
  assert.equal(cli(['plan', 'import', file], cwd).status, 0);
  assert.equal(cli(['approve', '--now', NOW], cwd).status, 0);
  // A node outside every route cannot be claimed through the session any more
  // (it must be linked into a route first). Adjudication still reads legacy
  // logs, so append the historical claim directly.
  const refused = cli(['claim', '--node', 'dead', '--text', '探索', '--now', NOW], cwd);
  assert.notEqual(refused.status, 0);
  appendEvent(nav, { type: 'claim', id: 'c-legacy-dead', node: 'dead', text: '探索', actor: 'agent', ts: NOW });
  const res = adjudicate({ root: nav, cwd, now: NOW });
  const v = res.verdicts[0];
  assert.equal(v.subtype, 'route_infeasible');
  assert.equal(v.suggestion, 'switch_route');
  assert.equal(res.attribution.level, 'route');
  assert.equal(res.reachability.reachable, false);
});

void readLatestPlan;
void DEFAULT_CONFIG;
