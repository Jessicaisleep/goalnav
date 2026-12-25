import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  appendClaim,
  approvePlan,
  buildSummary,
  handoffRoute,
  initProject,
  replanProject,
  selectRoute,
} from '../src/core/session.js';

const GOAL = {
  id: 'g-handoff',
  statement: '验证路线交接续跑',
  success_criteria: ['方法 A 交付', '方法 B 交付'],
};

const NODES = [
  { id: 'start', kind: 'start', title: '开始' },
  { id: 'read', kind: 'step', title: '读题', criteria: ['sc1'] },
  { id: 'a', kind: 'step', title: '方法A', criteria: ['sc1'] },
  { id: 'a2', kind: 'step', title: 'A 收尾', criteria: ['sc1'] },
  { id: 'b0', kind: 'step', title: 'B 第一步', criteria: ['sc2'] },
  { id: 'b', kind: 'step', title: 'B 第二步', criteria: ['sc2'] },
  { id: 'verify', kind: 'step', title: '验证', criteria: ['sc1', 'sc2'] },
  { id: 'goal', kind: 'goal', title: '完成' },
];

const EDGES = [
  { from: 'start', to: 'read' },
  { from: 'read', to: 'a' },
  { from: 'a', to: 'a2' },
  { from: 'a2', to: 'verify' },
  { from: 'read', to: 'b0' },
  { from: 'b0', to: 'b' },
  { from: 'b', to: 'verify' },
  { from: 'verify', to: 'goal' },
];

const ROUTES = [
  { id: 'r-a', name: '路线A', node_ids: ['read', 'a', 'a2', 'verify'] },
  { id: 'r-b', name: '路线B', node_ids: ['read', 'b0', 'b', 'verify'] },
];

function setup() {
  const cwd = mkdtempSync(path.join(tmpdir(), 'goalnav-handoff-'));
  writeFileSync(path.join(cwd, 'step.txt'), 'step ok\n', 'utf8');
  initProject({
    cwd,
    goal: GOAL,
    plan: { goal_id: 'g-handoff', nodes: NODES, edges: EDGES, routes: ROUTES },
  });
  approvePlan({ cwd });
  return cwd;
}

function done(cwd, node, route) {
  return appendClaim({
    cwd,
    node,
    text: `${node} done`,
    route,
    evidence: [{ kind: 'file', path: 'step.txt' }],
  });
}

function linked(cwd, node, route) {
  return appendClaim({ cwd, node, text: `${node} in progress`, route });
}

function assertCode(fn, code) {
  assert.throws(fn, (err) => {
    assert.equal(err.code, code, `expected ${code}, got ${err.code}: ${err.message}`);
    return true;
  });
}

test('human link A→B is a pending handoff request: old route stays active until the agent reviews it', () => {
  const cwd = setup();
  try {
    done(cwd, 'read');
    done(cwd, 'a', 'r-a');

    const replan = replanProject({
      cwd,
      plan: {
        goal_id: 'g-handoff',
        nodes: NODES,
        edges: [...EDGES, { from: 'a', to: 'b' }],
        routes: ROUTES,
      },
      reason: '人把路线 A 的 a 连到了路线 B 的 b',
      actor: 'human',
    });
    assert.deepEqual(replan.route_switch, {
      from: 'r-a',
      to: 'r-b',
      pending: true,
      edge: { from: 'a', to: 'b' },
    });
    assert.equal(replan.handoff.status, 'pending');
    // 新计划版本需要重新批准；审批前活动路线不变（仍是 r-a）。
    const beforeApprove = buildSummary({ cwd });
    assert.equal(Boolean(beforeApprove.plan_approved), false);
    assert.equal(beforeApprove.routing.selected_route.route, 'r-a');
    assert.equal(beforeApprove.routing.selected_route.pending, true);
    assert.equal(beforeApprove.handoff.status, 'pending');

    approvePlan({ cwd });
    const pending = buildSummary({ cwd });
    // 未审批交接前不能开新工作：旧路线上没有已开始的节点，next 为空；a2 也不能认领。
    assert.deepEqual(pending.next, []);
    assertCode(() => linked(cwd, 'a2', 'r-a'), 'HANDOFF_REVIEW_REQUIRED');
    // 目标路线上的节点在交接确认前不能被认领（待审批期间统一返回 HANDOFF_REVIEW_REQUIRED）。
    assertCode(() => linked(cwd, 'b', 'r-b'), 'HANDOFF_REVIEW_REQUIRED');
    // 没有审查旧路线就不能确认交接。
    assertCode(
      () => handoffRoute({ cwd, route: 'r-b', entry_node: 'b', reviewed: ['a'], reason: 'x' }),
      'VALIDATION',
    );
    // 审查了旧路线 a，并声明 a 的成果覆盖新路线入口前的 b0：可以确认交接，从 b 续跑。
    const res = handoffRoute({
      cwd,
      route: 'r-b',
      entry_node: 'b',
      reviewed: ['a'],
      reusable: [{ from_node: 'a', note: 'A 方法', covers: ['b0'] }],
      reason: '审查 a：结论覆盖 B 第一步，从 b 继续',
    });
    assert.equal(res.handoff.status, 'accepted');
    assert.equal(res.handoff.entry_node, 'b');
    assert.deepEqual(res.next.map((n) => n.id), ['b']);
    const after = buildSummary({ cwd });
    assert.equal(after.routing.selected_route.route, 'r-b');
    assert.equal(after.handoff.status, 'accepted');
    // 旧路线的 a2 已离开活动路线：不能再认领。
    assertCode(() => done(cwd, 'a2', 'r-a'), 'ROUTE_NOT_ACTIVE');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('reviewed handoff with reusable result resumes at the linked node and skips covered nodes', () => {
  const cwd = setup();
  try {
    done(cwd, 'read');
    done(cwd, 'a', 'r-a');
    replanProject({
      cwd,
      plan: {
        goal_id: 'g-handoff',
        nodes: NODES,
        edges: [...EDGES, { from: 'a', to: 'b' }],
        routes: ROUTES,
      },
      reason: '人把路线 A 的 a 连到了路线 B 的 b',
      actor: 'human',
    });
    approvePlan({ cwd });
    const res = handoffRoute({
      cwd,
      route: 'r-b',
      entry_node: 'b',
      reviewed: ['read', 'a'],
      reusable: [{ from_node: 'a', note: 'a 的结果覆盖 B 第一步', covers: ['b0'] }],
      reason: '审查了 read 与 a：a 的结论可直接推出 B 第一步，从 b 继续',
    });
    assert.equal(res.handoff.status, 'accepted');
    assert.equal(res.handoff.entry_node, 'b');
    assert.deepEqual(res.handoff.reusable, [
      { from_node: 'a', note: 'a 的结果覆盖 B 第一步', covers: ['b0'] },
    ]);
    assert.deepEqual(res.next.map((n) => n.id), ['b']);
    const summary = buildSummary({ cwd });
    assert.deepEqual(summary.next.map((n) => n.id), ['b']);
    assert.equal(summary.next[0].route, 'r-b');
    assert.equal(summary.routing.selected_route.route, 'r-b');
    assert.equal(summary.routing.selected_route.entry_node, 'b');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('handoff from an in-progress node finishes that blocker first; pending next only lists active work', () => {
  const cwd = setup();
  try {
    done(cwd, 'read');
    linked(cwd, 'a', 'r-a'); // a 还是 active（未完成）
    const replan = replanProject({
      cwd,
      plan: {
        goal_id: 'g-handoff',
        nodes: NODES,
        edges: [...EDGES, { from: 'a', to: 'b' }],
        routes: ROUTES,
      },
      reason: 'a 未完成时连线到 b',
      actor: 'human',
    });
    assert.equal(replan.route_switch?.pending, true);
    approvePlan({ cwd });

    const first = buildSummary({ cwd });
    assert.deepEqual(first.next.map((n) => n.id), ['a']);
    assert.equal(first.next[0].in_progress, true);

    done(cwd, 'a', 'r-a');
    const res = handoffRoute({
      cwd,
      route: 'r-b',
      entry_node: 'b',
      reviewed: ['a'],
      reusable: [{ from_node: 'a', note: 'a 完成即可覆盖 B 第一步', covers: ['b0'] }],
      reason: 'a 已完成，沿用它的结果跳过 b0',
    });
    assert.deepEqual(res.next.map((n) => n.id), ['b']);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('plain route switch is free before work starts; after work it needs a reviewed handoff; humans raise a pending request', () => {
  const cwd = setup();
  try {
    // 什么都没做：可以直接换路线。
    const free = selectRoute({ cwd, route: 'r-b', git: false, actor: 'agent' });
    assert.equal(free.route.id, 'r-b');
    assert.equal(free.pending, false);
    selectRoute({ cwd, route: 'r-a', git: false, actor: 'agent' });

    done(cwd, 'read');
    done(cwd, 'a', 'r-a');
    // agent 不能凭一句 select 切走：必须先审查旧路线。
    assertCode(() => selectRoute({ cwd, route: 'r-b', git: false, actor: 'agent' }), 'HANDOFF_REVIEW_REQUIRED');
    assertCode(
      () => selectRoute({ cwd, route: 'r-b', entry_node: 'b', git: false, actor: 'agent' }),
      'HANDOFF_REVIEW_REQUIRED',
    );
    // 人被挡住时转为待审批请求，不直接切换。
    const human = selectRoute({ cwd, route: 'r-b', git: false, actor: 'human' });
    assert.equal(human.pending, true);
    assert.equal(human.handoff.status, 'pending');
    assert.equal(buildSummary({ cwd }).routing.selected_route.route, 'r-a');
    // 人再次点当前路线 = 取消该请求。
    const cancel = selectRoute({ cwd, route: 'r-a', git: false, actor: 'human' });
    assert.equal(cancel.pending, false);
    assert.equal(buildSummary({ cwd }).handoff, null);
    // 取消后可以重新发起；确认走 handoff。
    selectRoute({ cwd, route: 'r-b', git: false, actor: 'human' });
    assert.equal(buildSummary({ cwd }).handoff.status, 'pending');
    assertCode(() => selectRoute({ cwd, route: 'r-b', git: false, actor: 'agent' }), 'HANDOFF_REVIEW_REQUIRED');
    const res = handoffRoute({
      cwd,
      route: 'r-b',
      entry_node: 'b',
      reviewed: ['a'],
      reusable: [{ from_node: 'a', note: '复用 a', covers: ['b0'] }],
      reason: '审查旧路线后改走 B',
    });
    assert.deepEqual(res.next.map((n) => n.id), ['b']);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('handoff validation: reviewed/reusable/reason/entry rules', () => {
  const cwd = setup();
  try {
    done(cwd, 'read');
    done(cwd, 'a', 'r-a');
    assertCode(() => handoffRoute({ cwd, route: 'r-b', entry_node: 'b', reviewed: [], reason: 'x' }), 'VALIDATION');
    assertCode(() => handoffRoute({ cwd, route: 'r-b', entry_node: 'b', reviewed: ['b0'], reason: 'x' }), 'VALIDATION');
    assertCode(
      () =>
        handoffRoute({
          cwd,
          route: 'r-b',
          entry_node: 'b',
          reviewed: ['a'],
          reusable: [{ from_node: 'b0', note: 'x', covers: ['b0'] }],
          reason: 'x',
        }),
      'VALIDATION',
    );
    assertCode(
      () =>
        handoffRoute({
          cwd,
          route: 'r-b',
          entry_node: 'b',
          reviewed: ['a'],
          reusable: [{ from_node: 'a', note: 'x', covers: ['verify'] }],
          reason: 'x',
        }),
      'VALIDATION',
    );
    assertCode(() => handoffRoute({ cwd, route: 'r-b', entry_node: 'nope', reviewed: ['a'], reason: 'x' }), 'VALIDATION');
    assertCode(() => handoffRoute({ cwd, route: 'nope', entry_node: 'b', reviewed: ['a'], reason: 'x' }), 'VALIDATION');
    assertCode(
      () =>
        handoffRoute({
          cwd,
          route: 'r-b',
          entry_node: 'b',
          reviewed: ['a'],
          reusable: [{ from_node: 'a', note: 'x', covers: ['b0'] }],
          reason: '  ',
        }),
      'VALIDATION',
    );
    // 目前仍在 r-a 上工作，且 a2 未完成；入口 b 需要 b0 被覆盖 → 不覆盖则拒绝。
    assertCode(
      () =>
        handoffRoute({
          cwd,
          route: 'r-b',
          entry_node: 'b',
          reviewed: ['a'],
          reason: 'x',
        }),
      'VALIDATION',
    );
    // 从 verify 进入：b0、b 都需要 cover；b0 已覆盖，b 未覆盖 → 拒绝。
    assertCode(
      () =>
        handoffRoute({
          cwd,
          route: 'r-b',
          entry_node: 'verify',
          reviewed: ['a'],
          reusable: [{ from_node: 'a', note: 'x', covers: ['b0'] }],
          reason: 'x',
        }),
      'VALIDATION',
    );
    // run 完后补上 b 的覆盖 → 从 verify 进入，next=verify（路线外的 a2 不再阻塞）。
    const res = handoffRoute({
      cwd,
      route: 'r-b',
      entry_node: 'verify',
      reviewed: ['a'],
      reusable: [{ from_node: 'a', note: 'A 与 B 的结果可直接验证', covers: ['b0', 'b'] }],
      reason: 'A 的结论覆盖 B 全程，直接进入验证',
    });
    assert.deepEqual(res.next.map((n) => n.id), ['verify']);
    const summary = buildSummary({ cwd });
    assert.equal(summary.handoff.entry_node, 'verify');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
