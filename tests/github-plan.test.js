import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildMermaid,
  dependencyPairs,
  issueDrafts,
  nodeMarkerOf,
  mermaidId,
} from '../src/core/github-plan.js';

const goal = JSON.parse(fs.readFileSync(new URL('../tasks/v0.4.0/goal.json', import.meta.url), 'utf8'));
const plan = JSON.parse(fs.readFileSync(new URL('../tasks/v0.4.0/plan.json', import.meta.url), 'utf8'));

test('issueDrafts: one issue per non-start node, goal is the epic', () => {
  const drafts = issueDrafts(plan, goal, { version: 'v0.4.0' });
  assert.equal(drafts.length, plan.nodes.length - 1);
  assert.equal(drafts.filter((d) => d.isGoal).length, 1);
  const goalDraft = drafts.find((d) => d.isGoal);
  assert.match(goalDraft.title, /^\[v0\.4\.0\]/);
  assert.match(goalDraft.body, /goalnav:node=goal/);
  assert.ok(goalDraft.labels.includes('kind:goal') && goalDraft.labels.includes('node:goal'));
});

test('issueDrafts: step bodies carry their acceptance criteria texts and markers', () => {
  const drafts = issueDrafts(plan, goal);
  const approval = drafts.find((d) => d.nodeId === 'approval-gate');
  assert.ok(approval.body.includes('sc-approval'));
  assert.ok(approval.body.includes('sc-traceback'));
  assert.ok(approval.body.includes('审批门禁'));
  assert.ok(approval.body.includes('失败倒查'));
  assert.equal(nodeMarkerOf(approval.body), 'approval-gate');
});

test('issueDrafts: blocked-by hints list only non-start predecessors', () => {
  const drafts = issueDrafts(plan, goal);
  const testsDraft = drafts.find((d) => d.nodeId === 'tests');
  assert.ok(testsDraft.body.includes('blocked by: `approval-gate`'));
  assert.ok(testsDraft.body.includes('blocked by: `dsh-ui`'));
  const baseline = drafts.find((d) => d.nodeId === 'baseline');
  assert.ok(!baseline.body.includes('blocked by: `start`'));
});

test('dependencyPairs: start edges are skipped, goal edges are kept', () => {
  const pairs = dependencyPairs(plan);
  assert.ok(!pairs.some((p) => p.from === 'start'));
  assert.ok(pairs.some((p) => p.from === 'docs-release' && p.to === 'goal'));
  assert.ok(pairs.some((p) => p.from === 'approval-gate' && p.to === 'dsh-ui'));
});

test('buildMermaid: node ids are sanitized and all edges present', () => {
  const text = buildMermaid(plan);
  assert.match(text, /^flowchart LR/);
  assert.ok(text.includes('start(["开始"])'));
  assert.ok(text.includes('goal(["目标达成（v0.4.0）"])'));
  assert.ok(text.includes('approval_gate --> dsh_ui'));
  assert.equal(mermaidId('a-b.c'), 'a_b_c');
  for (const edge of plan.edges) {
    assert.ok(text.includes(`${mermaidId(edge.from)} --> ${mermaidId(edge.to)}`), `edge ${edge.from}->${edge.to}`);
  }
});

test('buildMermaid: statuses append suffixes', () => {
  const text = buildMermaid(plan, { statuses: { tests: '✅' } });
  assert.ok(text.includes('全量回归 ✅"]'));
});
