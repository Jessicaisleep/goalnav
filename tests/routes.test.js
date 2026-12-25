import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { CostRangeSchema, RouteCardSchema, RouteSchema } from '../src/schema/route.js';
import { readEvents, readLatestPlan } from '../src/core/store.js';
import { generateRouteSkeletons, validateRouteAgainstPlan } from '../src/core/routes.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'src', 'cli.js');
const DEMO = path.join(ROOT, 'examples', 'demo-cli-json');
const GOAL = path.join(DEMO, 'goal.json');
const PLAN = path.join(DEMO, 'plan.v1.json');
const NOW = '2026-12-25T10:00:00.000Z';

function tempProject() {
  return mkdtempSync(path.join(tmpdir(), 'goalnav-routes-'));
}

function cli(args, cwd) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
}

function git(args, cwd) {
  return spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    cwd,
    encoding: 'utf8',
  });
}

function initDemo(cwd) {
  assert.equal(cli(['init', '--file', GOAL, '--now', NOW], cwd).status, 0);
  const imp = cli(['plan', 'import', PLAN], cwd);
  assert.equal(imp.status, 0, imp.stderr);
}

function card(overrides = {}) {
  return {
    expected_evidence: '新增测试文件与通过的测试输出',
    cost: {
      steps: { min: 3, max: 5 },
      tokens: { min: 1000, max: 3000 },
      time: { min: 5, max: 15 },
    },
    risk: '低',
    reversibility: 'easy',
    falsification: '测试失败',
    validation: '运行 node --test',
    ...overrides,
  };
}

test('route card schema validates cost ranges and required fields', () => {
  const good = card();
  assert.equal(RouteCardSchema.safeParse(good).success, true);
  const badRange = RouteCardSchema.safeParse({
    ...good,
    cost: { ...good.cost, steps: { min: 5, max: 2 } },
  });
  assert.equal(badRange.success, false);
  assert.ok(badRange.error.issues.some((i) => i.params?.code === 'cost-range'));
  assert.equal(CostRangeSchema.safeParse({ min: 1, max: 1 }).success, true);
  assert.equal(RouteCardSchema.safeParse({ expected_evidence: 'x', cost: good.cost }).success, false);
  assert.equal(RouteSchema.safeParse({ id: 'r', name: 'n', node_ids: ['a'] }).success, true);
});

test('validateRouteAgainstPlan catches unknown nodes, duplicates and disconnected routes', () => {
  const plan = JSON.parse(readFileSync(PLAN, 'utf8'));
  assert.equal(
    validateRouteAgainstPlan(plan, { id: 'x', name: 'x', node_ids: ['n1', 'n2'], card: card() }).valid,
    true,
  );
  const unknown = validateRouteAgainstPlan(plan, {
    id: 'x', name: 'x', node_ids: ['n1', 'ghost'], card: card(),
  });
  assert.equal(unknown.valid, false);
  assert.ok(unknown.errors.some((e) => e.code === 'unknown-route-node'));
  const dup = validateRouteAgainstPlan(plan, {
    id: 'x', name: 'x', node_ids: ['n1', 'n1'], card: card(),
  });
  assert.equal(dup.valid, false);
  assert.ok(dup.errors.some((e) => e.code === 'duplicate-route-node'));
  const mini = {
    nodes: [
      { id: 's', kind: 'start', title: 's', criteria: [] },
      { id: 'a', kind: 'step', title: 'a', criteria: [] },
      { id: 'g', kind: 'goal', title: 'g', criteria: [] },
    ],
    edges: [{ from: 's', to: 'g' }],
    routes: [],
  };
  const disconnected = validateRouteAgainstPlan(mini, {
    id: 'x', name: 'x', node_ids: ['a'], card: card(),
  });
  assert.equal(disconnected.valid, false);
  assert.ok(disconnected.errors.some((e) => e.code === 'route-not-connected'));
  const noCard = validateRouteAgainstPlan(plan, { id: 'x', name: 'x', node_ids: ['n1'] });
  assert.equal(noCard.valid, false);
});

test('generateRouteSkeletons yields 2–3 distinct start→goal candidates without cards', () => {
  const plan = JSON.parse(readFileSync(PLAN, 'utf8'));
  const routes = generateRouteSkeletons(plan);
  assert.ok(routes.length >= 2 && routes.length <= 3);
  const ids = new Set(routes.map((r) => r.id));
  assert.equal(ids.size, routes.length);
  for (const r of routes) {
    assert.equal(r.card, null);
    assert.ok(r.node_ids.length > 0);
  }
  assert.notDeepEqual(routes[0].node_ids, routes[1].node_ids);
});

test('cli plan route --out writes a template, incomplete cards are rejected on registration', () => {
  const cwd = tempProject();
  initDemo(cwd);
  const templatePath = path.join(cwd, 'routes.template.json');
  const out = cli(['plan', 'route', '--out', templatePath], cwd);
  assert.equal(out.status, 0, out.stderr);
  const template = JSON.parse(readFileSync(templatePath, 'utf8'));
  assert.equal(template.format, 'goalnav.routes/1');
  assert.equal(template.plan_version, 1);
  assert.ok(template.routes.length >= 2 && template.routes.length <= 3);
  assert.ok(template.routes.every((r) => r.card === null));

  const bad = cli(['plan', 'route', '--file', templatePath], cwd);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /expected_evidence|invalid_type/);
  assert.equal(readEvents(path.join(cwd, '.goalnav')).filter((e) => e.type === 'route.add').length, 0);
});

test('cli plan route --file registers 2–3 complete routes and leaves the plan version alone', () => {
  const cwd = tempProject();
  initDemo(cwd);
  const routesPath = path.join(cwd, 'routes.json');
  writeFileSync(
    routesPath,
    JSON.stringify({
      format: 'goalnav.routes/1',
      routes: [
        { id: 'r-main', name: '主路线', node_ids: ['n1', 'n2', 'n3', 'n4', 'n5'], card: card() },
        { id: 'r-fast', name: '快路线', node_ids: ['n1', 'n2', 'n3', 'n4'], card: card({ reversibility: 'moderate' }) },
      ],
    }),
    'utf8',
  );
  const out = cli(['plan', 'route', '--file', routesPath], cwd);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /registered 2 route\(s\): r-main \(主路线\), r-fast \(快路线\)/);
  assert.match(out.stdout, /plan v1 unchanged/);
  const plan = readLatestPlan(path.join(cwd, '.goalnav'));
  assert.equal(plan.version, 1);
  assert.equal(plan.routes.length, 3);
  const list = cli(['route', 'list', '--json'], cwd);
  assert.equal(list.status, 0, list.stderr);
  const parsed = JSON.parse(list.stdout);
  assert.equal(parsed.routes.length, 5);
  assert.equal(parsed.routes[0].id, 'main');
  assert.equal(parsed.selected_route.route, 'main');
  assert.equal(parsed.routes.find((r) => r.id === 'r-fast').card.reversibility, 'moderate');
  const evs = readEvents(path.join(cwd, '.goalnav')).filter((e) => e.type === 'route.add');
  assert.deepEqual(evs.map((e) => e.route.id), ['r-main', 'r-fast']);
});

test('cli plan route rejects wrong candidate counts and duplicate route ids', () => {
  const cwd = tempProject();
  initDemo(cwd);
  const single = path.join(cwd, 'single.json');
  writeFileSync(single, JSON.stringify([{ id: 'a', name: 'A', node_ids: ['n1'], card: card() }]), 'utf8');
  const one = cli(['plan', 'route', '--file', single], cwd);
  assert.equal(one.status, 2);
  assert.match(one.stderr, /expected 2–3 candidate routes/);

  const dup = path.join(cwd, 'dup.json');
  writeFileSync(
    dup,
    JSON.stringify([
      { id: 'a', name: 'A', node_ids: ['n1', 'n2'], card: card() },
      { id: 'a', name: 'B', node_ids: ['n2', 'n3'], card: card() },
    ]),
    'utf8',
  );
  const dupe = cli(['plan', 'route', '--file', dup], cwd);
  assert.equal(dupe.status, 2);
  assert.match(dupe.stderr, /dup-route-id/);
});

test('cli route add with --card JSON and incomplete card rejection', () => {
  const cwd = tempProject();
  initDemo(cwd);
  const good = cli([
    'route', 'add', '--id', 'r-a', '--name', 'A', '--nodes', 'n1,n2,n3', '--card', JSON.stringify(card()),
  ], cwd);
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /added route "r-a"/);
  const missing = cli([
    'route', 'add', '--id', 'r-b', '--name', 'B', '--nodes', 'n1,n2',
    '--card', JSON.stringify({ expected_evidence: 'x' }),
  ], cwd);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /RouteCard|invalid_type/);
  const text = cli(['route', 'list'], cwd);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /selected: main/);
  assert.match(text.stdout, /r-a — A/);
  assert.match(text.stdout, /card: evidence="新增测试文件与通过的测试输出"/);
  assert.match(text.stdout, /reversibility=easy/);
});

test('cli route select records the choice; unknown routes fail with exit 2', () => {
  const cwd = tempProject();
  initDemo(cwd);
  const unknown = cli(['route', 'select', 'nope', '--now', NOW], cwd);
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /unknown route/);

  const ok = cli(['route', 'select', 'fast', '--now', NOW, '--skip-git'], cwd);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /selected route "fast"/);
  assert.match(ok.stdout, /git: not a repository/);
  const state = JSON.parse(cli(['status', '--json', '--now', NOW], cwd).stdout);
  assert.equal(state.selected_route.route, 'fast');
  assert.equal(state.selected_route.branch, null);
  assert.equal(state.selected_route.default, undefined);
  const ev = readEvents(path.join(cwd, '.goalnav')).filter((e) => e.type === 'route.select');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].actor, 'agent');
});

test('route select in a git repo commits WIP, switches branch, keeps .goalnav untracked', () => {
  const cwd = tempProject();
  initDemo(cwd);
  writeFileSync(path.join(cwd, '.gitignore'), '.goalnav/\n', 'utf8');
  writeFileSync(path.join(cwd, 'a.txt'), 'hello\n', 'utf8');
  assert.equal(git(['init', '-q'], cwd).status, 0);
  assert.equal(git(['add', '-A'], cwd).status, 0);
  assert.equal(git(['commit', '-q', '-m', 'init'], cwd).status, 0);
  const headBefore = git(['rev-parse', 'HEAD'], cwd).stdout.trim();
  assert.equal(headBefore.length, 40);
  const initialBranch = git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd).stdout.trim();

  writeFileSync(path.join(cwd, 'a.txt'), 'wip\n', 'utf8');
  const out = cli(['route', 'select', 'fast', '--now', NOW], cwd);
  assert.equal(out.status, 0, out.stderr);
  assert.match(
    out.stdout,
    new RegExp(`git: switched ${initialBranch} -> goalnav/g-demo/fast \\(created\\)`),
  );
  assert.match(out.stdout, /WIP committed/);
  assert.equal(git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd).stdout.trim(), 'goalnav/g-demo/fast');
  assert.equal(git(['status', '--porcelain'], cwd).stdout.trim(), '');
  assert.equal(readFileSync(path.join(cwd, 'a.txt'), 'utf8'), 'wip\n');
  assert.equal(git(['ls-files', '--', '.goalnav'], cwd).stdout.trim(), '');

  const again = cli(['route', 'select', 'fast', '--now', NOW], cwd);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /already on goalnav\/g-demo\/fast/);
  const state = JSON.parse(cli(['status', '--json', '--now', NOW], cwd).stdout);
  assert.equal(state.selected_route.route, 'fast');
  assert.equal(state.selected_route.branch, 'goalnav/g-demo/fast');
});

test('git route select refuses when .goalnav is tracked', () => {
  const cwd = tempProject();
  initDemo(cwd);
  writeFileSync(path.join(cwd, 'a.txt'), 'hello\n', 'utf8');
  assert.equal(git(['init', '-q'], cwd).status, 0);
  assert.equal(git(['add', '-A'], cwd).status, 0);
  assert.equal(git(['commit', '-q', '-m', 'init'], cwd).status, 0);
  assert.ok(git(['ls-files', '--', '.goalnav/events.jsonl'], cwd).stdout.trim().length > 0);
  const branchBefore = git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd).stdout.trim();
  const out = cli(['route', 'select', 'fast', '--now', NOW], cwd);
  assert.notEqual(out.status, 0);
  assert.match(out.stderr, /\.goalnav.*tracked|git rm/);
  assert.equal(git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd).stdout.trim(), branchBefore);
});

test('view payload carries routes/selected route and highlights on-route nodes', () => {
  const cwd = tempProject();
  initDemo(cwd);
  const out = path.join(cwd, 'view.html');
  const res = cli(['open', '--out', out, '--no-open', '--now', NOW], cwd);
  assert.equal(res.status, 0, res.stderr);
  const html = readFileSync(out, 'utf8');
  const payload = JSON.parse(html.match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(payload.routes.length, 3);
  assert.equal(payload.selected_route.route, 'main');
  assert.match(html, /class="node status-pending kind-step on-route"/);
  assert.match(html, /候选路线（3）/);
  assert.match(html, /cost\/steps|成本：步骤 5–6/);
  assert.match(html, /<details><summary>展开全部<\/summary>/);
  const status = JSON.parse(cli(['status', '--json', '--now', NOW], cwd).stdout);
  assert.equal(status.selected_route.route, 'main');
  assert.equal(status.plan.routes.length, 3);
  assert.equal(status.plan.routes.length, 3);
  assert.ok(status.routes[0].card);
  assert.ok(existsSync(out));
});
