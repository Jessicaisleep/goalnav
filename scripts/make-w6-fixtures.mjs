// Deterministically (re)generate the W6 fixtures:
//   examples/w6-fixture      — unreachable-node attribution (route_infeasible)
//   examples/w6-replan-demo  — replan keeping old plan version + 5 predictions
//                              whose Brier score can be computed
// Both are self-contained: copy goal.json / plan*.json / events.jsonl into
// .goalnav/ and work/ to the project root, then run the commands from README.md.
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { adjudicate } from '../src/core/direction.js';
import { computeCalibration } from '../src/core/calibration.js';

const NOW = '2026-12-25T14:00:00.000Z';
const TS = (n) => `2026-12-25T13:00:${String(n).padStart(2, '0')}.000Z`;
const jsonText = (value) => `${JSON.stringify(value, null, 2)}\n`;
const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

// ---------------------------------------------------------------- fixture 1: unreachable node
function buildUnreachableFixture() {
  const OUT = path.resolve(import.meta.dirname, '..', 'examples', 'w6-fixture');
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(path.join(OUT, 'work'), { recursive: true });

  const goal = {
    id: 'g-w6-fixture',
    statement: '修复 CLI 崩溃，并验证不可达分支的归因',
    success_criteria: [{ id: 'sc1', text: 'CLI 不再崩溃', required: true }],
    constraints: [{ id: 'c1', text: '不改公开 API' }],
  };
  const plan = {
    version: 1,
    goal_id: goal.id,
    nodes: [
      { id: 'start', kind: 'start', title: '开始', criteria: [] },
      { id: 'n1', kind: 'step', title: '修复崩溃', criteria: ['sc1'] },
      { id: 'dead', kind: 'step', title: '无出路的探索分支', criteria: [] },
      { id: 'goal', kind: 'goal', title: 'CLI 不再崩溃', criteria: ['sc1'] },
    ],
    edges: [
      { from: 'start', to: 'n1' },
      { from: 'n1', to: 'goal' },
      { from: 'start', to: 'dead' },
    ],
    routes: [],
  };
  const deadText = '在 dead 分支上做了一次探索，但该分支没有指向 goal 的边。\n';

  const goalText = jsonText(goal);
  const planText = jsonText(plan);
  writeFileSync(path.join(OUT, 'goal.json'), goalText, 'utf8');
  writeFileSync(path.join(OUT, 'plan.json'), planText, 'utf8');
  writeFileSync(path.join(OUT, 'work', 'dead.txt'), deadText, 'utf8');

  const events = [
    { type: 'goal.update', ts: TS(0), sha256: sha256(goalText), actor: 'human' },
    { type: 'plan.import', ts: TS(1), version: 1, sha256: sha256(planText) },
    {
      type: 'claim',
      ts: TS(2),
      claim_id: 'c-dead',
      node: 'dead',
      text: '探索了 dead 分支',
      evidence: [{ kind: 'file', path: 'work/dead.txt', sha256: sha256(deadText) }],
      actor: 'agent',
    },
  ];
  writeFileSync(path.join(OUT, 'events.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`, 'utf8');

  // Compute the expected verdict in a temp project with the fixed `now`.
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'goalnav-w6a-'));
  try {
    const root = path.join(tmp, '.goalnav');
    mkdirSync(root, { recursive: true });
    writeFileSync(path.join(root, 'goal.json'), goalText, 'utf8');
    writeFileSync(path.join(root, 'plan.v1.json'), planText, 'utf8');
    writeFileSync(path.join(root, 'events.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`, 'utf8');
    cpSync(path.join(OUT, 'work'), path.join(tmp, 'work'), { recursive: true });
    const expected = adjudicate({ root, cwd: tmp, now: NOW });
    writeFileSync(path.join(OUT, 'expected-verdict.json'), `${JSON.stringify(expected, null, 2)}\n`, 'utf8');
    writeFileSync(
      path.join(OUT, 'manifest.json'),
      jsonText({ now: NOW, at: events.length - 1, expected: 'expected-verdict.json' }),
      'utf8',
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  writeFileSync(
    path.join(OUT, 'README.md'),
    `# w6-fixture — 不可达节点归因

- 计划：start → n1 → goal；另有 start → dead（dead 没有任何边指向 goal，属于合法但不可达的分支）
- 事件：goal.update、plan.import、在 dead 上的一条 claim（file 证据）
- 期望：\`goalnav check --json\` 给出 \`drift / route_infeasible\`，\`attribution.level = "route"\`，
  \`reachability.reachable = false\`，而不是把 agent 判成 drift（off-plan）
- 复现：把 \`goal.json\` → \`.goalnav/goal.json\`、\`plan.json\` → \`.goalnav/plan.v1.json\`、
  \`events.jsonl\` → \`.goalnav/events.jsonl\`、\`work/\` 复制到项目根，然后：

\`\`\`bash
goalnav check --json --now ${NOW}
\`\`\`

输出应与 \`expected-verdict.json\` 一致。
`,
    'utf8',
  );
  return { out: OUT, events: events.length };
}

// ---------------------------------------------------------------- fixture 2: replan demo + 5 predictions
function buildReplanDemo() {
  const OUT = path.resolve(import.meta.dirname, '..', 'examples', 'w6-replan-demo');
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(path.join(OUT, 'work'), { recursive: true });

  const goal = {
    id: 'g-w6-replan',
    statement: '修复崩溃后按新计划完成收尾（replan demo）',
    success_criteria: [{ id: 'sc1', text: '崩溃修复且测试通过', required: true }],
    constraints: [],
  };
  const planV1 = {
    version: 1,
    goal_id: goal.id,
    nodes: [
      { id: 'start', kind: 'start', title: '开始', criteria: [] },
      { id: 'n1', kind: 'step', title: '定位崩溃', criteria: ['sc1'] },
      { id: 'n2', kind: 'step', title: '写回归测试', criteria: ['sc1'] },
      { id: 'goal', kind: 'goal', title: '崩溃修复且测试通过', criteria: ['sc1'] },
    ],
    edges: [
      { from: 'start', to: 'n1' },
      { from: 'n1', to: 'n2' },
      { from: 'n2', to: 'goal' },
    ],
    routes: [{ id: 'main', name: '主线', node_ids: ['n1', 'n2'] }],
  };
  const planV2 = {
    version: 2,
    goal_id: goal.id,
    nodes: [
      { id: 'start', kind: 'start', title: '开始', criteria: [] },
      { id: 'n1', kind: 'step', title: '定位崩溃', criteria: ['sc1'] },
      { id: 'n2', kind: 'step', title: '写回归测试（覆盖超时分支）', criteria: ['sc1'] },
      { id: 'n3', kind: 'step', title: '补发布说明', criteria: ['sc1'] },
      { id: 'goal', kind: 'goal', title: '崩溃修复且测试通过', criteria: ['sc1'] },
    ],
    edges: [
      { from: 'start', to: 'n1' },
      { from: 'n1', to: 'n2' },
      { from: 'n2', to: 'n3' },
      { from: 'n3', to: 'goal' },
    ],
    routes: [{ id: 'main', name: '主线（含发布说明）', node_ids: ['n1', 'n2', 'n3'] }],
  };
  const workTexts = {
    n1: '定位结果：解析空输入时崩溃。\n',
    n2: '回归测试：空输入与超时分支。\n',
  };
  const goalText = jsonText(goal);
  const p1Text = jsonText(planV1);
  const p2Text = jsonText(planV2);
  writeFileSync(path.join(OUT, 'goal.json'), goalText, 'utf8');
  writeFileSync(path.join(OUT, 'plan.v1.json'), p1Text, 'utf8');
  writeFileSync(path.join(OUT, 'plan.v2.json'), p2Text, 'utf8');
  for (const [name, text] of Object.entries(workTexts)) {
    writeFileSync(path.join(OUT, 'work', `${name}.txt`), text, 'utf8');
  }

  const events = [];
  events.push({ type: 'goal.update', ts: TS(0), sha256: sha256(goalText), actor: 'human' });
  events.push({ type: 'plan.import', ts: TS(1), version: 1, sha256: sha256(p1Text) });
  events.push({
    type: 'claim',
    ts: TS(2),
    claim_id: 'c-001',
    node: 'n1',
    text: '定位崩溃',
    evidence: [{ kind: 'file', path: 'work/n1.txt', sha256: sha256(workTexts.n1) }],
    actor: 'agent',
  });
  events.push({
    type: 'replan',
    ts: TS(3),
    version: 2,
    sha256: sha256(p2Text),
    from_version: 1,
    reason: '原计划漏了发布说明，且回归测试要覆盖超时分支',
    actor: 'agent',
  });
  events.push({
    type: 'claim',
    ts: TS(4),
    claim_id: 'c-002',
    node: 'n2',
    text: '写回归测试（覆盖超时分支）',
    evidence: [{ kind: 'file', path: 'work/n2.txt', sha256: sha256(workTexts.n2) }],
    actor: 'agent',
  });
  const cost = {
    steps: { min: 2, max: 4 },
    tokens: { min: 500, max: 1500 },
    time: { min: 5, max: 15 },
  };
  const predictions = [
    { id: 'pred-1', p: 0.9 },
    { id: 'pred-2', p: 0.7 },
    { id: 'pred-3', p: 0.6 },
    { id: 'pred-4', p: 0.4 },
    { id: 'pred-5', p: 0.2 },
  ];
  const outcomes = [true, true, true, false, false];
  predictions.forEach((pred, i) => {
    events.push({
      type: 'prediction',
      ts: TS(10 + i * 2),
      id: pred.id,
      route: 'main',
      p: pred.p,
      cost,
      validation: 'node --test 通过',
      actor: 'agent',
    });
    events.push({
      type: 'outcome',
      ts: TS(11 + i * 2),
      route: 'main',
      success: outcomes[i],
      prediction_id: pred.id,
      actor: 'agent',
    });
  });

  const eventsText = `${events.map((e) => JSON.stringify(e)).join('\n')}\n`;
  writeFileSync(path.join(OUT, 'events.jsonl'), eventsText, 'utf8');

  const calibration = computeCalibration(JSON.parse(`[${events.map((e) => JSON.stringify(e)).join(',')}]`));
  writeFileSync(path.join(OUT, 'expected-calibration.json'), `${JSON.stringify(calibration, null, 2)}\n`, 'utf8');
  writeFileSync(
    path.join(OUT, 'manifest.json'),
    jsonText({
      now: NOW,
      plan_v1: 'plan.v1.json',
      plan_v2: 'plan.v2.json',
      expected_calibration: 'expected-calibration.json',
      predictions: predictions.length,
      brier: calibration.brier,
    }),
    'utf8',
  );
  writeFileSync(
    path.join(OUT, 'README.md'),
    `# w6-replan-demo — replan 保留旧版本 + 预测校准

- 计划 v1：start → n1 → n2 → goal（route \`main\` = [n1, n2]）
- 事件 3 是 \`replan\`：导入 v2（n2 改标题、新增 n3 发布说明、route \`main\` 更新），v1 文件保留在磁盘
- 事件 5–14：5 条 prediction（p = 0.9, 0.7, 0.6, 0.4, 0.2）+ 5 条 outcome（T, T, T, F, F），
  Brier = 0.092
- 复现：把 \`goal.json\` → \`.goalnav/goal.json\`、\`plan.v1.json\` / \`plan.v2.json\` →
  \`.goalnav/plan.v1.json\` / \`.goalnav/plan.v2.json\`、\`events.jsonl\` → \`.goalnav/events.jsonl\`、
  \`work/\` 复制到项目根，然后：

\`\`\`bash
goalnav status --json --now ${NOW}
goalnav diff --from 1 --to 2
goalnav calibrate --json
\`\`\`

\`calibrate --json\` 应与 \`expected-calibration.json\` 一致（n_pairs = 5，brier = 0.092）。
`,
    'utf8',
  );
  return { out: OUT, events: events.length, brier: calibration.brier };
}

const a = buildUnreachableFixture();
const b = buildReplanDemo();
process.stdout.write(`wrote ${a.out} (${a.events} events)\nwrote ${b.out} (${b.events} events, brier=${b.brier})\n`);
// keep the reads referenced for readers regenerating the fixtures
void readFileSync;
