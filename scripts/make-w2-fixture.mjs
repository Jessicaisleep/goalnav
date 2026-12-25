// Deterministically (re)generate examples/w2-fixture.
// The fixture is self-contained: copy goal.json + plan.json + work/ + events.jsonl
// into a project, put goal.json / plan.v1.json / events.jsonl under .goalnav/,
// then `goalnav replay --at <manifest.at> --json --now <manifest.now>` must
// equal expected-state.json byte-for-byte on repeated runs.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { computeState } from '../src/core/state.js';

const OUT = path.resolve(import.meta.dirname, '..', 'examples', 'w2-fixture');
const NOW = '2026-12-25T12:00:00.000Z';
const TS = (n) => `2026-12-25T11:00:${String(n).padStart(2, '0')}.000Z`;

const jsonText = (value) => `${JSON.stringify(value, null, 2)}\n`;
const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

const goal = {
  id: 'g-w2-fixture',
  statement: '8 节点计划执行到第 4 个节点时可确定性重放',
  success_criteria: [
    { id: 'sc1', text: '前四步产物落地', required: true },
    { id: 'sc2', text: '第五步也已开始', required: true },
  ],
  constraints: [{ id: 'c1', text: '不修改历史事件' }],
};

const nodes = [
  { id: 'start', kind: 'start', title: '开始', criteria: [] },
  { id: 'n1', kind: 'step', title: '采集需求', criteria: ['sc1'] },
  { id: 'n2', kind: 'step', title: '设计方案', criteria: ['sc1'] },
  { id: 'n3', kind: 'step', title: '实现核心', criteria: ['sc1'] },
  { id: 'n4', kind: 'step', title: '编写测试', criteria: ['sc1'] },
  { id: 'n5', kind: 'step', title: '集成验证', criteria: ['sc2'] },
  { id: 'n6', kind: 'step', title: '收尾发布', criteria: ['sc2'] },
  { id: 'goal', kind: 'goal', title: '目标达成', criteria: [] },
];
const edges = [
  ['start', 'n1'],
  ['n1', 'n2'],
  ['n2', 'n3'],
  ['n3', 'n4'],
  ['n4', 'n5'],
  ['n5', 'n6'],
  ['n6', 'goal'],
].map(([from, to]) => ({ from, to }));

const plan = { version: 1, goal_id: goal.id, nodes, edges, routes: [] };

rmSync(OUT, { recursive: true, force: true });
mkdirSync(path.join(OUT, 'work'), { recursive: true });

const goalText = jsonText(goal);
writeFileSync(path.join(OUT, 'goal.json'), goalText, 'utf8');
const planText = jsonText(plan);
writeFileSync(path.join(OUT, 'plan.json'), planText, 'utf8');

const workTexts = {
  step1: '需求清单：目标、成功标准与约束。\n',
  step2: '设计方案：事件流驱动状态派生。\n',
  step3: '核心实现：computeState 纯函数。\n',
  step4: '测试：fixture 前缀重放一致性。\n',
  step5: '集成验证：serve 与 observe 命令。\n',
};
for (const [name, text] of Object.entries(workTexts)) {
  writeFileSync(path.join(OUT, 'work', `${name}.txt`), text, 'utf8');
}

const events = [];
events.push({ type: 'goal.update', ts: TS(0), sha256: sha256(goalText), actor: 'human' });
events.push({ type: 'plan.import', ts: TS(1), version: 1, sha256: sha256(planText) });

const claimNodes = ['n1', 'n2', 'n3', 'n4', 'n5'];
claimNodes.forEach((node, i) => {
  const name = `step${i + 1}`;
  const text = workTexts[name];
  events.push({
    type: 'claim',
    ts: TS(10 + i),
    claim_id: `c-${String(i + 1).padStart(3, '0')}`,
    node,
    text: `${node} 完成：${text.trim()}`,
    evidence: [
      {
        kind: 'file',
        path: `work/${name}.txt`,
        sha256: sha256(text),
      },
    ],
    actor: 'agent',
  });
});
// Snapshot point: right after the 4th claim (node n4), before n5's claim.
const at = events.findIndex((e) => e.claim_id === 'c-004');

const eventsText = `${events.map((e) => JSON.stringify(e)).join('\n')}\n`;
writeFileSync(path.join(OUT, 'events.jsonl'), eventsText, 'utf8');

const prefix = events.slice(0, at + 1);
const expected = computeState({ goal, plan, events: prefix, cwd: OUT, now: NOW });
writeFileSync(path.join(OUT, 'expected-state.json'), `${JSON.stringify(expected, null, 2)}\n`, 'utf8');
writeFileSync(
  path.join(OUT, 'manifest.json'),
  jsonText({ at, now: NOW, snapshot: 'expected-state.json', description: 'state right after 4th claim (node n4)' }),
  'utf8',
);
writeFileSync(
  path.join(OUT, 'README.md'),
  `# w2-fixture

固定 fixture：8 节点计划执行到第 4 个节点（n4，claim \`c-004\`）时的状态与前缀重放一致。

- 计划：start → n1 → n2 → n3 → n4 → n5 → n6 → goal（8 节点，7 条边）
- 事件：goal.update、plan.import、5 条 claim（前 4 条是快照点，第 5 条 n5 在快照之后）
- 快照：\`manifest.json\` 的 \`at\` 是第 4 条 claim 的 0-based 事件 index；\`now\` 是固定生成时间
- 复现：把 \`goal.json\` 复制为 \`.goalnav/goal.json\`、\`plan.json\` 复制为 \`.goalnav/plan.v1.json\`、\`events.jsonl\` 复制为 \`.goalnav/events.jsonl\`、\`work/\` 复制到项目根，然后：

\`\`\`bash
goalnav replay --at 5 --json --now 2026-12-25T12:00:00.000Z
\`\`\`

输出应与 \`expected-state.json\` 字节一致。完整事件（不截断）下 n5 也应为 done。
`,
  'utf8',
);

process.stdout.write(`wrote ${OUT} (${events.length} events, snapshot at event index ${at})\n`);
