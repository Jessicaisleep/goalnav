import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  appendClaim,
  approvePlan,
  buildSummary,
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

test('handoff edge into a route resumes at the linked node, skipping that route’s earlier nodes', () => {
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
      entry_node: 'b',
      edge: { from: 'a', to: 'b' },
    });
    // 新计划版本需要重新批准，旧路线的后续（a2）不再被排进 next。
    const beforeApprove = buildSummary({ cwd });
    assert.equal(Boolean(beforeApprove.plan_approved), false);
    assert.equal(beforeApprove.routing.selected_route.route, 'r-b');
    assert.equal(beforeApprove.routing.selected_route.entry_node, 'b');

    approvePlan({ cwd });
    const after = buildSummary({ cwd });
    assert.deepEqual(after.next.map((n) => n.id), ['b']);
    assert.equal(after.next[0].route, 'r-b');
    assert.deepEqual(after.routing.routes.find((r) => r.id === 'r-b').node_ids, ['read', 'b0', 'b', 'verify']);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('handoff from an in-progress node finishes that blocker first, then resumes at the linked node', () => {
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
    assert.equal(replan.route_switch?.entry_node, 'b');
    approvePlan({ cwd });

    const first = buildSummary({ cwd });
    assert.deepEqual(first.next.map((n) => n.id), ['a']);
    assert.equal(first.next[0].route, undefined);

    done(cwd, 'a');
    const second = buildSummary({ cwd });
    assert.deepEqual(second.next.map((n) => n.id), ['b']);
    assert.equal(second.next[0].route, 'r-b');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('selectRoute accepts an explicit entry_node without touching git', () => {
  const cwd = setup();
  try {
    done(cwd, 'read');
    const res = selectRoute({ cwd, route: 'r-b', entry_node: 'b', git: false, actor: 'human' });
    assert.equal(res.route.id, 'r-b');
    assert.equal(res.git.switched, false);
    const summary = buildSummary({ cwd });
    assert.equal(summary.routing.selected_route.route, 'r-b');
    assert.equal(summary.routing.selected_route.entry_node, 'b');
    assert.deepEqual(summary.next.map((n) => n.id), ['b']);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
