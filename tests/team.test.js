import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  initProject,
  approvePlan,
  appendClaim,
  appendAcceptance,
  appendObservation,
  buildSummary,
} from '../src/core/session.js';

const GOAL = {
  id: 'g-team',
  statement: '团队可视化测试目标',
  success_criteria: [{ id: 'sc1', text: '产出结果文件', required: true }],
};

const PLAN = {
  goal_id: 'g-team',
  version: 1,
  nodes: [
    { id: 'start', title: '开始', kind: 'start' },
    { id: 'n1', title: '产出结果', kind: 'step', criteria: ['sc1'] },
    { id: 'goal', title: '完成', kind: 'goal' },
  ],
  edges: [
    { from: 'start', to: 'n1' },
    { from: 'n1', to: 'goal' },
  ],
};

test('team layer: member ids are tracked per last event and sorted by time', () => {
  const dir = mkdtempSync(join(tmpdir(), 'goalnav-team-'));
  const root = join(dir, 'proj');
  try {
    initProject({ cwd: dir, root, goal: GOAL, plan: PLAN });
    approvePlan({ cwd: dir, root });
    writeFileSync(join(root, 'out.txt'), 'hello\n');

    // 研究员认领 n1
    appendClaim({
      cwd: dir,
      root,
      node: 'n1',
      text: '写了 out.txt',
      evidence: [{ kind: 'file', path: 'out.txt' }],
      member: '研究员',
      now: '2026-01-01T00:00:01.000Z',
    });
    // 验收员验收失败
    appendAcceptance({
      cwd: dir,
      root,
      node: 'n1',
      passed: false,
      note: '内容不对',
      member: '验收员',
      now: '2026-01-01T00:00:02.000Z',
    });
    // 研究员随后又观察了一条（时间更晚 → 覆盖其为 observation）
    appendObservation({
      cwd: dir,
      root,
      node: 'n1',
      kind: 'note',
      summary: '正在重做',
      member: '研究员',
      now: '2026-01-01T00:00:03.000Z',
    });
    // 无 member 的事件退化为 actor
    appendObservation({
      cwd: dir,
      root,
      node: 'n1',
      kind: 'note',
      summary: '系统巡检',
      actor: 'system',
      now: '2026-01-01T00:00:04.000Z',
    });

    const summary = buildSummary({ cwd: dir, root });
    const team = summary.team;
    assert.ok(Array.isArray(team));
    const byLabel = Object.fromEntries(team.map((m) => [m.label, m]));

    assert.equal(byLabel['研究员'].kind, 'observation');
    assert.equal(byLabel['研究员'].status, 'note');
    assert.equal(byLabel['研究员'].node, 'n1');
    assert.equal(byLabel['研究员'].claim_count, 1);
    assert.equal(byLabel['验收员'].kind, 'acceptance');
    assert.equal(byLabel['验收员'].status, 'failed');
    assert.equal(byLabel['验收员'].acceptance_count, 1);
    assert.equal(byLabel['system'].kind, 'observation');
    assert.equal(byLabel['system'].member, null);

    // next: 仍停在 n1（有未完成验收）
    assert.equal(summary.acceptance.nodes.n1.status, 'failed');
    assert.ok(summary.traceback.chains.length >= 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
