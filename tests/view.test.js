import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { computeState } from '../src/core/state.js';
import { layoutGraph, nodeWidth, NODE_HEIGHT, NODE_MIN_WIDTH } from '../src/view/layout.js';
import { renderHtml } from '../src/view/render.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const readDemo = (name) => JSON.parse(readFileSync(path.join(ROOT, 'examples/demo-cli-json', name), 'utf8'));
const demoGoal = readDemo('goal.json');
const demoPlan = readDemo('plan.v1.json');
const NOW = '2026-12-25T10:00:00.000Z';

function derive(cwd, events = []) {
  return computeState({ goal: demoGoal, plan: demoPlan, events, cwd, now: NOW });
}

test('nodeWidth keeps the 160px minimum and grows with title length', () => {
  assert.equal(nodeWidth('开始'), NODE_MIN_WIDTH);
  assert.ok(nodeWidth('选择实现方式（新文件 / 改现有）') > NODE_MIN_WIDTH);
  assert.equal(nodeWidth('12345678901234567890'), 12 * 20 + 40);
});

test('layoutGraph puts the start below the goal and every edge gets a polyline', () => {
  const layout = layoutGraph({
    nodes: demoPlan.nodes.map((n) => ({ id: n.id, title: n.title })),
    edges: demoPlan.edges,
  });
  const byId = new Map(layout.nodes.map((n) => [n.id, n]));
  assert.equal(layout.nodes.length, 7);
  assert.equal(layout.edges.length, 6);
  assert.ok(layout.width > 0 && layout.height > 0);
  for (const n of layout.nodes) assert.equal(n.height, NODE_HEIGHT);
  for (const e of layout.edges) assert.ok(e.points.length >= 2, `edge ${e.from}->${e.to} has no points`);
  // rankdir BT: start at the bottom (larger y), goal at the top (smaller y)
  assert.ok(byId.get('start').y > byId.get('goal').y);
  // the first point of edge start->n1 belongs to start, the last to n1
  const first = layout.edges.find((e) => e.from === 'start' && e.to === 'n1');
  assert.ok(Math.abs(first.points[0].y - byId.get('start').y) < byId.get('start').height);
  assert.ok(Math.abs(first.points.at(-1).y - byId.get('n1').y) < byId.get('n1').height);
});

test('renderHtml is deterministic and self-contained', () => {
  const state = derive(process.cwd(), [
    { type: 'claim', ts: NOW, node: 'n1', text: '读代码', evidence: [], actor: 'agent' },
  ]);
  const html = renderHtml(state);
  assert.equal(html, renderHtml(state));
  assert.match(html, /^<!DOCTYPE html>/);
  assert.equal((html.match(/class="node /g) ?? []).length, 7);
  assert.ok(html.includes('status-active')); // n1 has an unverified claim
  assert.ok(html.includes('status-done')); // start
  assert.ok(html.includes('status-pending'));
  assert.ok(html.includes('给 demo CLI 增加 --json 输出，且不破坏现有文本输出'));
  assert.ok(html.includes('plan v1'));
  assert.ok(!/(<script[^>]+\ssrc=)|(<link[^>]+\shref=)/i.test(html));
  const payload = JSON.parse(html.match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(payload.nodes.length, 7);
  assert.equal(payload.nodes.find((n) => n.id === 'n1').claims.length, 1);
  assert.equal(payload.goal.criteria.sc1.covered, false);
});

test('renderHtml escapes html-looking claim text inside the JSON payload', () => {
  const cwd = path.resolve(ROOT, 'examples', 'demo-cli-json');
  const state = derive(cwd, [
    {
      type: 'claim', ts: NOW, node: 'n3', text: '实现 <script>alert(1)</script>',
      evidence: [{ kind: 'file', path: 'plan.v1.json' }],
      actor: 'agent',
    },
  ]);
  const html = renderHtml(state);
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('\\u003cscript>alert(1)\\u003c/script>'));
  const payload = JSON.parse(html.match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  const n3 = payload.nodes.find((n) => n.id === 'n3');
  assert.equal(n3.status, 'done');
  assert.equal(n3.claims[0].text, '实现 <script>alert(1)</script>');
});
