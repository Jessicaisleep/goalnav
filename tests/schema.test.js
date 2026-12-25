import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { GoalSchema } from '../src/schema/goal.js';
import { PlanSchema } from '../src/schema/plan.js';
import { validatePlan } from '../src/core/validate-plan.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = (...parts) => path.join(ROOT, 'tests', 'fixtures', ...parts);
const demoPath = (...parts) => path.join(ROOT, 'examples', 'demo-cli-json', ...parts);
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const clone = (value) => structuredClone(value);
const goal = readJson(demoPath('goal.json'));
const validPlan = readJson(fixturePath('valid-plan.json'));

function codes(result) {
  return result.errors.map((e) => e.code);
}

function runCli(args, cwd = ROOT) {
  return spawnSync(process.execPath, ['src/cli.js', ...args], { cwd, encoding: 'utf8' });
}

// ------------------------------------------------------------- goal schema --

test('goal schema accepts the demo goal and fills defaults', () => {
  const parsed = GoalSchema.parse({
    id: 'g1',
    statement: 'ship it',
    success_criteria: [{ id: 'sc1', text: 'it works' }],
  });
  assert.equal(parsed.success_criteria[0].required, true);
  assert.deepEqual(parsed.constraints, []);
  assert.equal(GoalSchema.safeParse(goal).success, true);
});

test('goal schema rejects empty criteria, missing statement and duplicate ids', () => {
  const mutations = [
    (g) => { g.success_criteria = []; },
    (g) => { delete g.statement; },
    (g) => { g.success_criteria.push({ id: 'sc1', text: 'dup criterion' }); },
    (g) => { g.constraints.push({ id: 'sc1', text: 'collides with criterion id' }); },
  ];
  for (const mutate of mutations) {
    const candidate = clone(goal);
    mutate(candidate);
    assert.equal(GoalSchema.safeParse(candidate).success, false, JSON.stringify(candidate));
  }
  const dup = clone(goal);
  dup.success_criteria.push({ id: 'sc1', text: 'dup' });
  const result = GoalSchema.safeParse(dup);
  assert.equal(result.success, false);
  assert.ok(result.error.issues.some((i) => i.params?.code === 'dup-criterion-id'));
});

// ------------------------------------------------------------- plan schema --

test('valid demo plan passes with no errors and no warnings', () => {
  const result = validatePlan(validPlan, goal);
  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
});

test('fixture valid-plan.json is byte-identical to examples/demo-cli-json/plan.v1.json', () => {
  assert.equal(
    readFileSync(fixturePath('valid-plan.json'), 'utf8'),
    readFileSync(demoPath('plan.v1.json'), 'utf8'),
  );
});

test('plan schema rejects missing start/goal nodes', () => {
  const noStart = clone(validPlan);
  noStart.nodes = noStart.nodes.filter((n) => n.kind !== 'start');
  const r1 = validatePlan(noStart, goal);
  assert.equal(r1.valid, false);
  assert.ok(codes(r1).includes('missing-start'));

  const noGoal = clone(validPlan);
  noGoal.nodes = noGoal.nodes.filter((n) => n.kind !== 'goal');
  const r2 = validatePlan(noGoal, goal);
  assert.equal(r2.valid, false);
  assert.ok(codes(r2).includes('missing-goal'));
});

test('plan schema rejects self-loops, duplicate edges and duplicate node ids', () => {
  const selfLoop = clone(validPlan);
  selfLoop.edges.push({ from: 'n1', to: 'n1' });
  assert.ok(codes(validatePlan(selfLoop, goal)).includes('self-loop'));

  const dupEdge = clone(validPlan);
  dupEdge.edges.push({ from: 'n1', to: 'n2' });
  assert.ok(codes(validatePlan(dupEdge, goal)).includes('duplicate-edge'));

  const dupNode = clone(validPlan);
  dupNode.nodes.push({ id: 'n1', kind: 'step', title: 'dup', criteria: [] });
  assert.ok(codes(validatePlan(dupNode, goal)).includes('dup-node-id'));
});

test('plan schema rejects routes with unknown or disconnected nodes', () => {
  const unknown = clone(validPlan);
  unknown.routes[0].node_ids.push('nZ');
  assert.ok(codes(validatePlan(unknown, goal)).includes('unknown-route-node'));

  const isolated = clone(validPlan);
  isolated.nodes.push({ id: 'n9', kind: 'step', title: '孤立节点', criteria: [] });
  isolated.routes.push({ id: 'bad', name: '坏路线', node_ids: ['n9'] });
  const r = validatePlan(isolated, goal);
  assert.equal(r.valid, false);
  assert.ok(codes(r).includes('route-not-connected'));
});

test('plan schema rejects unknown fields and bad node kinds', () => {
  const extra = clone(validPlan);
  extra.surprise = true;
  assert.equal(PlanSchema.safeParse(extra).success, false);

  const badKind = clone(validPlan);
  badKind.nodes[1].kind = 'chore';
  assert.equal(PlanSchema.safeParse(badKind).success, false);
});

// --------------------------------------------------------- cross-documents --

test('invalid fixtures are rejected by validatePlan with their expected code', () => {
  const expected = [
    ['cycle', 'cycle'],
    ['dup-id', 'dup-node-id'],
    ['dangling-edge', 'dangling-edge'],
    ['unknown-criteria', 'unknown-criteria'],
  ];
  for (const [name, code] of expected) {
    const result = validatePlan(readJson(fixturePath('invalid', `${name}.json`)), goal);
    assert.equal(result.valid, false, name);
    assert.ok(codes(result).includes(code), `${name}: ${JSON.stringify(result.errors)}`);
  }
});

test('cycle fixture names the nodes involved in the cycle', () => {
  const result = validatePlan(readJson(fixturePath('invalid', 'cycle.json')), goal);
  const cycleError = result.errors.find((e) => e.code === 'cycle');
  assert.ok(cycleError.message.includes('n1') && cycleError.message.includes('n2'));
});

test('plan.goal_id must match goal.id', () => {
  const otherGoal = clone(goal);
  otherGoal.id = 'g-other';
  const result = validatePlan(validPlan, otherGoal);
  assert.equal(result.valid, false);
  assert.ok(codes(result).includes('goal-mismatch'));
});

test('warnings: required criterion not referenced by any node', () => {
  const plan = clone(validPlan);
  for (const node of plan.nodes) {
    node.criteria = node.criteria.filter((c) => c !== 'sc2');
  }
  const result = validatePlan(plan, goal);
  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, []);
  assert.ok(
    result.warnings.some((w) => w.code === 'unreferenced-required-criteria' && w.message.includes('sc2')),
  );
});

test('warnings: node that cannot reach the goal', () => {
  const plan = clone(validPlan);
  plan.nodes.push({ id: 'n9', kind: 'step', title: '孤立节点', criteria: [] });
  const result = validatePlan(plan, goal);
  assert.equal(result.valid, true);
  assert.ok(result.warnings.some((w) => w.code === 'dead-end-node' && w.message.includes('n9')));
});

// ------------------------------------------------------------------- CLI ----

test('CLI: plan validate exits 0 on the valid fixture', () => {
  const r = runCli([
    'plan', 'validate', 'tests/fixtures/valid-plan.json',
    '--goal', 'examples/demo-cli-json/goal.json',
  ]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /is valid/);
});

test('CLI: each invalid fixture exits 2 with a readable error code', () => {
  const expected = [
    ['cycle', 'cycle'],
    ['dup-id', 'dup-node-id'],
    ['dangling-edge', 'dangling-edge'],
    ['unknown-criteria', 'unknown-criteria'],
  ];
  for (const [name, code] of expected) {
    const r = runCli([
      'plan', 'validate', `tests/fixtures/invalid/${name}.json`,
      '--goal', 'examples/demo-cli-json/goal.json',
    ]);
    assert.equal(r.status, 2, `${name}: ${r.stderr}`);
    assert.ok(r.stderr.includes(`[${code}]`), `${name}: ${r.stderr}`);
  }
});

test('CLI: missing goal file is a usage error (exit 1)', () => {
  const r = runCli([
    'plan', 'validate',
    path.join(ROOT, 'tests', 'fixtures', 'invalid', 'cycle.json'),
  ]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /goal file not found/);
});
