// W7: generate two reports from two real (tiny) coding tasks run end-to-end
// through the GoalNav CLI. Deterministic timestamps; work happens in temp dirs.
//   examples/reports/report-run1.md
//   examples/reports/report-run2.md, run2.jsonl, run2.otel.json
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'src', 'cli.js');
const OUT = path.join(ROOT, 'examples', 'reports');
const NOW = '2026-12-25T15:00:00.000Z';
const TS = (s) => `2026-12-25T14:00:${String(s).padStart(2, '0')}.000Z`;

function run(args, cwd) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`goalnav ${args.join(' ')} failed (${r.status}): ${r.stderr}`);
  }
  return r.stdout;
}

function write(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text, 'utf8');
}

function tmpProject(tag) {
  const dir = mkdtempSync(path.join(tmpdir(), `goalnav-w7-${tag}-`));
  return dir;
}

function initGoal(cwd, goal, plan, at = 0) {
  write(path.join(cwd, 'goal.json'), `${JSON.stringify(goal, null, 2)}\n`);
  write(path.join(cwd, 'plan.json'), `${JSON.stringify(plan, null, 2)}\n`);
  run(['init', '--file', path.join(cwd, 'goal.json'), '--now', TS(at)], cwd);
  run(['plan', 'import', path.join(cwd, 'plan.json')], cwd);
}

function linearPlan(goalId, version, nodes, routeName) {
  return {
    version,
    goal_id: goalId,
    nodes,
    edges: nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id })),
    routes: [{ id: 'main', name: routeName, node_ids: nodes.slice(1, -1).map((n) => n.id) }],
  };
}

// ---------------------------------------------------------------- run 1: wc-cli

function run1() {
  const cwd = tmpProject('run1');
  const goal = {
    id: 'g-w7-wc',
    statement: '实现 wc-cli：统计行/词/字符，并有通过的测试',
    success_criteria: [
      { id: 'sc1', text: '行/词/字符统计对示例正确', required: true },
      { id: 'sc2', text: 'node --test 全部通过', required: true },
    ],
    constraints: [{ id: 'c1', text: '零依赖，只用 Node 内置模块' }],
  };
  const plan = linearPlan(goal.id, 1, [
    { id: 'start', kind: 'start', title: '开始', criteria: [] },
    { id: 'n1', kind: 'step', title: '实现 wcCount', criteria: ['sc1'] },
    { id: 'n2', kind: 'step', title: '写测试并跑通', criteria: ['sc1', 'sc2'] },
    { id: 'goal', kind: 'goal', title: 'wc-cli 可用且测试通过', criteria: ['sc1', 'sc2'] },
  ], '实现并测试');
  initGoal(cwd, goal, plan);

  write(path.join(cwd, 'src', 'wc.js'), `export function wcCount(text) {
  const lines = text === '' ? 0 : text.split('\\n').length - (text.endsWith('\\n') ? 1 : 0);
  const words = text.trim() === '' ? 0 : text.trim().split(/\\s+/).length;
  return { lines, words, chars: text.length };
}
`);
  write(path.join(cwd, 'test', 'wc.test.js'), `import test from 'node:test';
import assert from 'node:assert/strict';
import { wcCount } from '../src/wc.js';

test('counts lines, words and chars', () => {
  assert.deepEqual(wcCount('a b\\nc d\\n'), { lines: 2, words: 4, chars: 8 });
  assert.deepEqual(wcCount(''), { lines: 0, words: 0, chars: 0 });
});
`);
  write(path.join(cwd, 'package.json'), `${JSON.stringify({ type: 'module', scripts: { test: 'node --test' } }, null, 2)}\n`);
  const t = spawnSync(process.execPath, ['--test'], { cwd, encoding: 'utf8' });
  if (t.status !== 0) throw new Error(`run1 real test failed: ${t.stderr}`);

  run(['claim', '--node', 'n1', '--text', '实现 wcCount 并通过示例', '--evidence', JSON.stringify({ kind: 'file', path: 'src/wc.js' }), '--now', TS(2)], cwd);
  run(['claim', '--node', 'n2', '--text', '测试覆盖空输入与多行输入', '--evidence', JSON.stringify({ kind: 'file', path: 'test/wc.test.js' }), '--evidence', JSON.stringify({ kind: 'test', cmd: 'node --test', exit: 0 }), '--now', TS(3)], cwd);
  run(['verify', '--strict', '--now', NOW], cwd);
  const report = path.join(OUT, 'report-run1.md');
  run(['report', '--now', NOW, '--out', report], cwd);
  return path.basename(report);
}

// ------------------------------------------------ run 2: bugfix + replan + calibration

function run2() {
  const cwd = tmpProject('run2');
  const goal = {
    id: 'g-w7-parse',
    statement: '修复 parseDuration 的分钟进位 bug，并在回归失败后重规划',
    success_criteria: [{ id: 'sc1', text: 'parseDuration("1h30m") === 90', required: true }],
    constraints: [{ id: 'c1', text: '保持导出函数签名不变' }],
  };
  const buggy = `export function parseDuration(s) {
  const m = /^(?:(\\d+)h)?(\\d+)?m?$/.exec(s.trim());
  if (!m) return 0;
  return Number(m[1] ?? 0) * 60; // bug: minutes ignored
}
`;
  const testCode = `import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDuration } from '../src/parse.js';

test('parses hours and minutes', () => {
  assert.equal(parseDuration('1h30m'), 90);
  assert.equal(parseDuration('30m'), 30);
});
`;
  write(path.join(cwd, 'src', 'parse.js'), buggy);
  write(path.join(cwd, 'test', 'parse.test.js'), testCode);
  write(path.join(cwd, 'package.json'), `${JSON.stringify({ type: 'module', scripts: { test: 'node --test' } }, null, 2)}\n`);
  const before = spawnSync(process.execPath, ['--test'], { cwd, encoding: 'utf8' });
  if (before.status === 0) throw new Error('run2 expected the buggy test to fail');
  write(path.join(cwd, 'buggy-test-output.txt'), `${before.stdout}\n${before.stderr}\n`);

  const v1 = linearPlan(goal.id, 1, [
    { id: 'start', kind: 'start', title: '开始', criteria: [] },
    { id: 'n1', kind: 'step', title: '修复分钟计算', criteria: ['sc1'] },
    { id: 'goal', kind: 'goal', title: 'parseDuration 正确', criteria: ['sc1'] },
  ], '直接修复');
  initGoal(cwd, goal, v1, 0);
  run(['observe', '--kind', 'test.failure', '--node', 'n1', '--summary', 'node --test 退出 1：1h30m 返回 60 而非 90', '--now', TS(2)], cwd);

  // fix for real
  write(path.join(cwd, 'src', 'parse.js'), `export function parseDuration(s) {
  const m = /^(?:(\\d+)h)?(?:(\\d+)m)?$/.exec(s.trim());
  if (!m) return 0;
  return Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0);
}
`);
  const after = spawnSync(process.execPath, ['--test'], { cwd, encoding: 'utf8' });
  if (after.status !== 0) throw new Error(`run2 real test still failing: ${after.stderr}`);

  // replan: v2 explicitly says the fix must carry a passing regression test
  write(path.join(cwd, 'plan.v2.json'), `${JSON.stringify(linearPlan(goal.id, 2, [
    { id: 'start', kind: 'start', title: '开始', criteria: [] },
    { id: 'r1', kind: 'step', title: '按新方案修复并带通过回归测试', criteria: ['sc1'] },
    { id: 'goal', kind: 'goal', title: 'parseDuration 正确且有回归测试', criteria: ['sc1'] },
  ], '修复+回归'), null, 2)}\n`);
  run(['replan', path.join(cwd, 'plan.v2.json'), '--reason', '旧计划未包含回归测试节点', '--now', TS(4)], cwd);
  run(['claim', '--node', 'r1', '--text', '修复分钟进位并保留回归测试', '--evidence', JSON.stringify({ kind: 'file', path: 'src/parse.js' }), '--evidence', JSON.stringify({ kind: 'file', path: 'test/parse.test.js' }), '--evidence', JSON.stringify({ kind: 'test', cmd: 'node --test', exit: 0 }), '--now', TS(5)], cwd);
  run(['predict', '--route', 'main', '--p', '0.9', '--note', '修复后测试通过', '--now', TS(6)], cwd);
  run(['outcome', '--route', 'main', '--success', 'true', '--now', TS(7)], cwd);
  // The replan retires n1, so its earlier observation is off-plan history:
  // the report is expected to surface it as an unresolved risk, hence no --strict.
  run(['verify', '--now', NOW], cwd);
  const report = path.join(OUT, 'report-run2.md');
  run(['report', '--now', NOW, '--out', report], cwd);
  run(['export', '--now', NOW, '--out', path.join(OUT, 'run2.jsonl')], cwd);
  run(['export', '--format', 'otel', '--now', NOW, '--out', path.join(OUT, 'run2.otel.json')], cwd);
  return path.basename(report);
}

mkdirSync(OUT, { recursive: true });
const r1 = run1();
const r2 = run2();
const check = (file) => {
  const text = readFileSync(path.join(OUT, file), 'utf8');
  const ok = text.includes('## 判定时间线') && text.includes('## 未解决风险');
  if (!ok) throw new Error(`${file} missing expected report sections`);
  return { file, bytes: text.length };
};
console.log(JSON.stringify({ ok: true, run1: check(r1), run2: check(r2) }));
