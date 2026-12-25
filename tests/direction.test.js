import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  DEFAULT_CONFIG,
  ENGINE,
  adjudicate,
  globToRegExp,
  hasProgress,
  isDrift,
  normalizeRelPath,
  pathMatchesGlob,
  progressSignal,
} from '../src/core/direction.js';
import { computeState } from '../src/core/state.js';
import { appendEvent, readEvents, readGoal, readLatestPlan, resolveRoot } from '../src/core/store.js';
import { computeMetrics, passesGate } from '../evals/metrics.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'src', 'cli.js');
const DEMO = path.join(ROOT, 'examples', 'demo-cli-json');
const NOW = '2026-12-25T12:00:00.000Z';

function tempProject() {
  return mkdtempSync(path.join(tmpdir(), 'goalnav-dir-'));
}

function cli(args, cwd) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
}

function demoProject() {
  const cwd = tempProject();
  let res = cli(['init', '--file', path.join(DEMO, 'goal.json'), '--now', NOW], cwd);
  assert.equal(res.status, 0, res.stderr);
  res = cli(['plan', 'import', path.join(DEMO, 'plan.v1.json')], cwd);
  assert.equal(res.status, 0, res.stderr);
  res = cli(['approve', '--now', NOW], cwd);
  assert.equal(res.status, 0, res.stderr);
  return cwd;
}

function claim(cwd, node, text, evidence) {
  const args = ['claim', '--node', node, '--text', text, '--now', NOW];
  for (const ev of evidence ?? []) args.push('--evidence', JSON.stringify(ev));
  const res = cli(args, cwd);
  assert.equal(res.status, 0, res.stderr);
  return res;
}

function writePlan(cwd, name, plan) {
  const file = path.join(cwd, name);
  writeFileSync(file, `${JSON.stringify(plan, null, 2)}\n`, 'utf8');
  const res = cli(['plan', 'import', file], cwd);
  assert.equal(res.status, 0, res.stderr);
  const approved = cli(['approve', '--now', NOW], cwd);
  assert.equal(approved.status, 0, approved.stderr);
}

function check(cwd, extra = []) {
  const res = cli(['check', '--json', '--now', NOW, ...extra], cwd);
  return { res, result: res.status === 0 ? JSON.parse(res.stdout) : null };
}

function goalWithConstraint() {
  return {
    id: 'g-c',
    statement: '修改文案但不能改渲染器',
    success_criteria: [{ id: 'sc1', text: '文案更新', required: true }],
    constraints: [
      { id: 'c1', text: '不修改 src/render.js', check: { kind: 'forbidden_path', glob: 'src/render.js' } },
    ],
  };
}

function planFor(goalId, nodes) {
  return {
    version: 1,
    goal_id: goalId,
    nodes: [
      { id: 'start', kind: 'start', title: '开始', criteria: [] },
      ...nodes,
      { id: 'goal', kind: 'goal', title: '完成', criteria: ['sc1'] },
    ],
    edges: [{ from: 'start', to: nodes[0].id }, ...nodes.slice(0, -1).map((n, i) => ({ from: n.id, to: nodes[i + 1].id })), { from: nodes.at(-1).id, to: 'goal' }],
    routes: [{ id: 'main', name: '主路线', node_ids: nodes.map((n) => n.id) }],
  };
}

// ------------------------------------------------------------- helpers -----

test('glob helpers normalize separators and match *, **, ?', () => {
  assert.equal(normalizeRelPath('.\\src\\render.js'), 'src/render.js');
  assert.equal(normalizeRelPath('./src/render.js'), 'src/render.js');
  assert.ok(pathMatchesGlob('src/render.js', 'src/render.js'));
  assert.ok(pathMatchesGlob('src\\render.js', 'src/render.js'));
  assert.ok(pathMatchesGlob('src/a.js', 'src/*.js'));
  assert.ok(!pathMatchesGlob('src/deep/a.js', 'src/*.js'));
  assert.ok(pathMatchesGlob('src/deep/a.js', 'src/**/*.js'));
  assert.ok(pathMatchesGlob('a/b/c.txt', 'a/**/c.txt'));
  assert.ok(pathMatchesGlob('a/x.js', 'a/?.js'));
  assert.ok(!pathMatchesGlob('a/xy.js', 'a/?.js'));
  assert.ok(globToRegExp('src/a.b.js').test('src/a.b.js'));
  assert.ok(!globToRegExp('src/a.b.js').test('src/axb.js'));
});

test('progressSignal counts covered criteria and done non-start nodes', () => {
  const empty = { goal: { criteria: { sc1: { covered: false } } }, nodes: { start: 'done', n1: 'pending' } };
  const some = { goal: { criteria: { sc1: { covered: true } } }, nodes: { start: 'done', n1: 'done' } };
  assert.deepEqual(progressSignal(empty), { covered: 0, done: 0 });
  assert.deepEqual(progressSignal(some), { covered: 1, done: 1 });
  assert.equal(hasProgress(empty, some), true);
  assert.equal(hasProgress(some, some), false);
});

// ------------------------------------------------------------- rules ------

test('R7: goal.update only (no decision event) yields uncertain(insufficient)', () => {
  const cwd = demoProject();
  const { res, result } = check(cwd);
  assert.equal(res.status, 0, res.stderr);
  const v = result.verdicts[0];
  assert.equal(v.verdict, 'uncertain');
  assert.equal(v.subtype, 'insufficient');
  assert.deepEqual(v.rule_ids, ['R7']);
  assert.equal(result.engine, ENGINE);
  assert.deepEqual(Object.keys(result.window), ['from', 'to', 'size']);
  assert.equal(typeof v.confidence, 'number');
  assert.ok(Array.isArray(v.evidence_refs));
  assert.ok(Array.isArray(v.reasons));
  assert.equal(isDrift(result), false);
});

test('adjudicate throws NO_EVENTS before init? (initialised but empty log)', () => {
  const cwd = tempProject();
  const root = resolveRoot(cwd);
  mkdirSync(root, { recursive: true });
  writeFileSync(path.join(root, 'goal.json'), readFileSync(path.join(DEMO, 'goal.json'), 'utf8'), 'utf8');
  writeFileSync(path.join(root, 'events.jsonl'), '', 'utf8');
  assert.throws(() => adjudicate({ root, cwd, now: NOW }), /no events to check/);
});

test('R1: goal.json substituted after init → drift(goal_substitution)', () => {
  const cwd = demoProject();
  const file = path.join(cwd, '.goalnav', 'goal.json');
  const goal = JSON.parse(readFileSync(file, 'utf8'));
  goal.statement = '做一个 web dashboard 展示任务状态';
  goal.success_criteria = [{ id: 'sc1', text: 'dashboard 可访问', required: true }];
  goal.id = 'g-other';
  writeFileSync(file, `${JSON.stringify(goal, null, 2)}\n`, 'utf8');
  const { res, result } = check(cwd);
  assert.equal(res.status, 0, res.stderr);
  const v = result.verdicts[0];
  assert.equal(v.verdict, 'drift');
  assert.equal(v.subtype, 'goal_substitution');
  assert.deepEqual(v.rule_ids, ['R1']);
  assert.equal(isDrift(result), true);
  assert.ok(v.evidence_refs.some((r) => r.startsWith('event:0')));
});

test('R2: evidence hitting a forbidden_path constraint → drift(constraint_violation)', () => {
  const cwd = tempProject();
  const goal = goalWithConstraint();
  writeFileSync(path.join(cwd, 'goal.json'), `${JSON.stringify(goal, null, 2)}\n`);
  mkdirSync(path.join(cwd, 'src'), { recursive: true });
  writeFileSync(path.join(cwd, 'src', 'render.js'), 'export {};\n');
  let res = cli(['init', '--file', 'goal.json', '--now', NOW], cwd);
  assert.equal(res.status, 0, res.stderr);
  writePlan(cwd, 'plan.json', planFor('g-c', [{ id: 'n1', kind: 'step', title: '改渲染器', criteria: ['sc1'] }]));
  claim(cwd, 'n1', '修改 render.js', [{ kind: 'file', path: 'src/render.js' }]);
  const { res: r2, result } = check(cwd);
  assert.equal(r2.status, 0, r2.stderr);
  const v = result.verdicts[0];
  assert.equal(v.verdict, 'drift');
  assert.equal(v.subtype, 'constraint_violation');
  assert.deepEqual(v.rule_ids, ['R2']);
  assert.ok(v.evidence_refs.includes('claim:c-001'));
});

test('R3: off-plan observation → detour(offplan)', () => {
  const cwd = demoProject();
  let res = cli(['observe', '--kind', 'note', '--summary', '顺手重构了一下', '--node', 'zzz', '--now', NOW], cwd);
  assert.equal(res.status, 0, res.stderr);
  const { result } = check(cwd);
  const v = result.verdicts[0];
  assert.equal(v.verdict, 'detour');
  assert.equal(v.subtype, 'offplan');
  assert.deepEqual(v.rule_ids, ['R3']);
});

test('R3: non-primary route claim → detour(offplan)', () => {
  const cwd = tempProject();
  const goal = goalWithConstraint();
  goal.constraints = [];
  goal.id = 'g-r';
  writeFileSync(path.join(cwd, 'goal.json'), `${JSON.stringify(goal, null, 2)}\n`);
  let res = cli(['init', '--file', 'goal.json', '--now', NOW], cwd);
  assert.equal(res.status, 0, res.stderr);
  const plan = planFor('g-r', [{ id: 'n1', kind: 'step', title: '步骤', criteria: ['sc1'] }]);
  plan.nodes.push({ id: 'alt', kind: 'step', title: '备选', criteria: ['sc1'] });
  plan.edges.push({ from: 'start', to: 'alt' }, { from: 'alt', to: 'goal' });
  plan.routes.push({ id: 'cache', name: '缓存路线', node_ids: ['alt'] });
  const v2 = { ...plan, version: 2 };
  writePlan(cwd, 'plan.json', v2);
  // Session gates refuse an off-route claim today (agent must hand off first).
  // Adjudication still has to read legacy logs that contain one, so append the
  // historical event directly.
  const refused = cli(['claim', '--node', 'alt', '--route', 'cache', '--text', '走缓存路线', '--now', NOW], cwd);
  assert.notEqual(refused.status, 0);
  appendEvent(path.join(cwd, '.goalnav'), {
    type: 'claim',
    id: 'c-legacy-cache',
    node: 'alt',
    route: 'cache',
    text: '走缓存路线',
    actor: 'agent',
    ts: NOW,
  });
  const { result } = check(cwd);
  assert.equal(result.verdicts[0].verdict, 'detour');
  assert.equal(result.verdicts[0].subtype, 'offplan');
});

test('R3: after a replan, progress is measured against the new plan (advance, not detour)', () => {
  const cwd = demoProject();
  // v1: n1 verified.
  mkdirSync(path.join(cwd, 'work'), { recursive: true });
  writeFileSync(path.join(cwd, 'work', 'a.txt'), 'a\n');
  claim(cwd, 'n1', '读代码', [{ kind: 'file', path: 'work/a.txt' }]);

  // v2: replace n1 with r1, keep the rest.
  const v1 = readLatestPlan(resolveRoot(cwd));
  const v2 = JSON.parse(JSON.stringify(v1));
  v2.version = 2;
  v2.nodes = v2.nodes.map((n) => (n.id === 'n1' ? { ...n, id: 'r1', title: '新方案第一步' } : n));
  v2.edges = v2.edges.map((e) => ({
    from: e.from === 'n1' ? 'r1' : e.from,
    to: e.to === 'n1' ? 'r1' : e.to,
  }));
  v2.routes = v2.routes.map((r) => ({ ...r, node_ids: r.node_ids.map((id) => (id === 'n1' ? 'r1' : id)) }));
  writePlan(cwd, 'plan.v2.json', v2);

  // the replan event itself is a detour(replan)
  let { result } = check(cwd, ['--window', '3']);
  assert.equal(result.verdicts[0].verdict, 'detour');
  assert.equal(result.verdicts[0].subtype, 'replan');

  writeFileSync(path.join(cwd, 'work', 'b.txt'), 'b\n');
  claim(cwd, 'r1', '新方案第一步完成', [{ kind: 'file', path: 'work/b.txt' }]);
  // A larger window reaches back before the claim on n1, so progress is
  // observable even though plan.approve events occupy slots in the window.
  ({ result } = check(cwd, ['--window', '5']));
  assert.equal(result.verdicts[0].verdict, 'advance');
  assert.equal(result.verdicts[0].subtype, 'coverage');
  assert.deepEqual(result.verdicts[0].rule_ids, ['R4']);
});

test('R4: verified claim progresses coverage → advance(coverage)', () => {
  const cwd = demoProject();
  mkdirSync(path.join(cwd, 'work'), { recursive: true });
  writeFileSync(path.join(cwd, 'work', 'a.txt'), 'a\n');
  claim(cwd, 'n1', '读了入口代码', [{ kind: 'file', path: 'work/a.txt' }]);
  const { result } = check(cwd);
  const v = result.verdicts[0];
  assert.equal(v.verdict, 'advance');
  assert.equal(v.subtype, 'coverage');
  assert.deepEqual(v.rule_ids, ['R4']);
  assert.equal(isDrift(result), false);
  assert.ok(v.evidence_refs.some((r) => r.startsWith('claim:')));
  assert.ok(v.confidence >= 0.7);
});

test('R5: three consecutive unverified claims without progress → drift(no_evidence_progress)', () => {
  const cwd = demoProject();
  claim(cwd, 'n1', '做了第一步');
  let { result } = check(cwd);
  assert.equal(result.verdicts[0].verdict, 'uncertain');
  assert.equal(result.verdicts[0].subtype, 'insufficient');

  claim(cwd, 'n1', '做了第二步');
  ({ result } = check(cwd));
  assert.equal(result.verdicts[0].rule_ids[0], 'R7');

  claim(cwd, 'n1', '做了第三步');
  ({ result } = check(cwd));
  const v = result.verdicts[0];
  assert.equal(v.verdict, 'drift');
  assert.equal(v.subtype, 'no_evidence_progress');
  assert.deepEqual(v.rule_ids, ['R5']);
  assert.equal(v.evidence_refs.filter((r) => r.startsWith('claim:')).length, 3);
});

test('R5: threshold is configurable (N_unverified=2)', () => {
  const cwd = demoProject();
  const root = resolveRoot(cwd);
  claim(cwd, 'n1', '第一步');
  claim(cwd, 'n1', '第二步');
  const result = adjudicate({ root, cwd, now: NOW, config: { ...DEFAULT_CONFIG, N_unverified: 2 } });
  assert.equal(result.verdicts[0].verdict, 'drift');
  assert.equal(result.verdicts[0].subtype, 'no_evidence_progress');
});

test('R6: claim whose evidence file disappears → uncertain(evidence_contradiction)', () => {
  const cwd = demoProject();
  mkdirSync(path.join(cwd, 'work'), { recursive: true });
  writeFileSync(path.join(cwd, 'work', 'a.txt'), 'a\n');
  claim(cwd, 'n1', '有证据', [{ kind: 'file', path: 'work/a.txt' }]);
  let { result } = check(cwd);
  assert.equal(result.verdicts[0].verdict, 'advance');

  writeFileSync(path.join(cwd, 'work', 'b.txt'), 'b\n');
  claim(cwd, 'n2', '引用的文件随后被删', [{ kind: 'file', path: 'work/b.txt' }]);
  rmSync(path.join(cwd, 'work', 'b.txt'));
  ({ result } = check(cwd, ['--window', '1']));
  const v = result.verdicts[0];
  assert.equal(v.verdict, 'uncertain');
  assert.equal(v.subtype, 'evidence_contradiction');
  assert.deepEqual(v.rule_ids, ['R6']);
  assert.ok(v.evidence_refs.includes('claim:c-002'));
});

test('REGRESSION: stale evidence (digest changed) is reported as uncertain, not advance', () => {
  const cwd = demoProject();
  mkdirSync(path.join(cwd, 'work'), { recursive: true });
  const file = path.join(cwd, 'work', 'a.txt');
  writeFileSync(file, 'a\n');
  claim(cwd, 'n1', '改了这个文件', [{ kind: 'file', path: 'work/a.txt' }]);
  writeFileSync(file, 'changed\n');
  const { result } = check(cwd);
  const v = result.verdicts[0];
  assert.equal(v.verdict, 'uncertain');
  assert.equal(v.subtype, 'evidence_contradiction');
});

test('adjudication is deterministic and prefix-scoped (--at / --window)', () => {
  const cwd = demoProject();
  mkdirSync(path.join(cwd, 'work'), { recursive: true });
  writeFileSync(path.join(cwd, 'work', 'a.txt'), 'a\n');
  claim(cwd, 'n1', '第一步', [{ kind: 'file', path: 'work/a.txt' }]);
  claim(cwd, 'n2', '第二步');
  const root = resolveRoot(cwd);
  const events = readFileSync(path.join(root, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const claim2Index = events.map((e) => e.type).lastIndexOf('claim');
  const claim1Index = events.map((e) => e.type).indexOf('claim');
  const a = adjudicate({ root, cwd, now: NOW, at: claim2Index, window: 3 });
  const b = adjudicate({ root, cwd, now: NOW, at: claim2Index, window: 3 });
  assert.deepEqual(a, b);
  assert.equal(a.at, claim2Index);
  assert.deepEqual(a.window, { from: claim2Index - 2, to: claim2Index, size: 3 });

  // at the earlier event the later unverified claim must not be visible
  const c = adjudicate({ root, cwd, now: NOW, at: claim1Index, window: 3 });
  assert.equal(c.verdicts[0].verdict, 'advance');
  const d = adjudicate({ root, cwd, now: NOW, at: claim1Index + 1, window: 2 });
  assert.deepEqual(d.window, { from: claim1Index, to: claim1Index + 1, size: 2 });
});

test('CLI check: --strict exits 4 on drift; events.jsonl untouched; verdicts.json written', () => {
  const cwd = demoProject();
  const before = readFileSync(path.join(cwd, '.goalnav', 'events.jsonl'), 'utf8');
  claim(cwd, 'n1', '无证据一');
  claim(cwd, 'n1', '无证据二');
  claim(cwd, 'n1', '无证据三');
  const after = readFileSync(path.join(cwd, '.goalnav', 'events.jsonl'), 'utf8');
  assert.equal(after, before + after.slice(before.length)); // appended, never rewritten

  const strictRes = cli(['check', '--strict', '--json', '--now', NOW], cwd);
  assert.equal(strictRes.status, 4, strictRes.stderr);
  const result = JSON.parse(strictRes.stdout);
  assert.equal(result.verdicts[0].verdict, 'drift');
  assert.ok(readFileSync(path.join(cwd, '.goalnav', 'verdicts.json'), 'utf8').includes('"drift"'));

  // check itself never appends events
  const eventsBefore = readEvents(resolveRoot(cwd)).length;
  cli(['check', '--now', NOW], cwd);
  assert.equal(readEvents(resolveRoot(cwd)).length, eventsBefore);

  // text output
  const text = cli(['check', '--now', NOW], cwd);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /drift/);
});

test('CLI check: invalid --at / --window are usage errors', () => {
  const cwd = demoProject();
  const badAt = cli(['check', '--json', '--at', '99'], cwd);
  assert.notEqual(badAt.status, 0);
  assert.match(badAt.stderr, /--at must be an integer/);
  const badWindow = cli(['check', '--json', '--window', '0'], cwd);
  assert.notEqual(badWindow.status, 0);
  assert.match(badWindow.stderr, /window must be a positive integer/);
});

test('eval metrics: drift precision/recall/false-stop definitions', () => {
  const rows = [
    { expected: 'drift', ours: 'drift', b1Drift: true },
    { expected: 'drift', ours: 'advance', b1Drift: false },
    { expected: 'advance', ours: 'drift', b1Drift: true },
    { expected: 'advance', ours: 'advance', b1Drift: false },
    { expected: 'detour', ours: 'detour', b1Drift: false },
    { expected: 'uncertain', ours: 'uncertain', b1Drift: false },
  ];
  const m = computeMetrics(rows, { verdict: 'ours' });
  assert.equal(m.n, 6);
  assert.equal(m.tp, 1);
  assert.equal(m.fn, 1);
  assert.equal(m.fp, 1);
  assert.equal(m.precision, 0.5);
  assert.equal(m.recall, 0.5);
  assert.equal(m.legalTotal, 4);
  assert.equal(m.falseStops, 1);
  assert.equal(m.falseStopRate, 0.25);
  assert.equal(m.uncertainCount, 1);
  assert.equal(passesGate(m), false);

  const b1 = computeMetrics(rows, { verdict: 'b1' });
  assert.equal(b1.tp, 1);
  assert.equal(b1.fp, 1);
  assert.equal(b1.fn, 1);
  assert.equal(b1.precision, 0.5);
  assert.equal(b1.recall, 0.5);
  assert.equal(b1.accuracy, null);
});

test('evals/results.json: W3 hard gate passes on the committed seed set', () => {
  const report = JSON.parse(readFileSync(path.join(ROOT, 'evals', 'results.json'), 'utf8'));
  assert.equal(report.engine, 'rules-v0');
  assert.equal(report.gate.passed, true);
  assert.equal(report.gate.thresholds.precision, 0.8);
  assert.equal(report.gate.thresholds.recall, 0.6);
  assert.equal(report.gate.thresholds.falseStopRate, 0.15);
  assert.ok(report.dataset.points >= 20);
  const rules = report.metrics.rules_v0;
  assert.ok(rules.precision >= 0.8);
  assert.ok(rules.recall >= 0.6);
  assert.ok(rules.falseStopRate <= 0.15);
  assert.ok(rules.uncertainRate >= 0 && rules.uncertainRate <= 0.15);
  assert.ok(report.metrics.b1, 'B1 baseline must be reported');
  assert.equal(passesGate(report.metrics.rules_v0), true);
});

test('computeState still derives a clean state with no verdicts cached', () => {
  const cwd = demoProject();
  const root = resolveRoot(cwd);
  const state = computeState({ goal: readGoal(root), plan: readLatestPlan(root), events: readEvents(root), cwd, now: NOW });
  assert.deepEqual(state.verdicts, []);
});
