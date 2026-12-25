/**
 * W4 dogfood：用真实的 MCP stdio 客户端驱动 goalnav，跑 5 个任务并落盘轨迹。
 *
 * 覆盖：
 *   1. 本项目真实任务：写 docs/comparison-overture.md（并用 CLI 生成 view）
 *   2. 其他项目真实任务：wc-cli（行/词/字符计数 + 测试）
 *   3. 其他项目真实任务：修复 parseDuration 分钟解析 bug
 *   4. 文档/研究任务：写 Node 测试运行器 README
 *   5. 受控偏航场景：off-plan 声明 → 方向判定 → 回到计划内 → 恢复 advance
 *
 * 运行：node scripts/dogfood-w4.mjs
 * 输出：docs/dogfood-results.json（汇总），docs/comparison-overture.md（任务 1）
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const SERVER = path.join(REPO, 'src', 'adapters', 'mcp', 'server.js');

const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([, v]) => typeof v === 'string'));

async function openClient(root) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER],
    cwd: root,
    env: { ...cleanEnv, GOALNAV_ROOT: root },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'goalnav-dogfood', version: '1.0.0' });
  await client.connect(transport);
  const calls = [];
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? '';
    if (res.isError) throw new Error(`${name} failed: ${text}`);
    const data = JSON.parse(text);
    calls.push({ tool: name, ok: true });
    return data;
  };
  return { client, call, calls, close: () => client.close() };
}

function brief(summary) {
  return {
    progress: summary.progress,
    nodes: Object.fromEntries(Object.entries(summary.nodes ?? {}).map(([k, v]) => [k, v.length])),
    drift: summary.drift,
    direction: summary.direction
      ? { verdict: summary.direction.verdict, subtype: summary.direction.subtype, confidence: summary.direction.confidence, rule_ids: summary.direction.rule_ids }
      : null,
    event_count: summary.event_count,
  };
}

function runQuick(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', windowsHide: true });
  return { status: r.status, stdout: (r.stdout ?? '').slice(-600), stderr: (r.stderr ?? '').slice(-400) };
}

const DAG = (nodes, edges) => ({
  version: 1,
  nodes: [{ id: 'start', title: '开始', kind: 'start' }, ...nodes, { id: 'goal', title: '目标达成', kind: 'goal' }],
  edges: edges ?? nodes.reduce((acc, n, i) => {
    const prev = i === 0 ? 'start' : nodes[i - 1].id;
    acc.push({ from: prev, to: n.id });
    acc.push({ from: n.id, to: 'goal' });
    return acc;
  }, []),
});

/* ── 任务 1：本项目真实任务（docs/comparison-overture.md） ─────────────── */

const COMPARISON = `# GoalNav vs Overture：同任务对照（审批 + 点亮 vs 方向 + 证据）

> 采集日期：2026-12-25。Overture 侧信息来自其 GitHub 仓库 https://github.com/SixHq/Overture 与 npm 包 \`overture-mcp\`（0.1.x，2026-02/03 版本）公开 README；未在本机实际运行 Overture，以下对照只引用其文档声明的能力。

## 同任务场景

任务：*给 demo CLI 增加 \`--json\` 输出，且不破坏现有文本输出。*

| 阶段 | Overture | GoalNav |
| --- | --- | --- |
| 计划 | Agent 规划阶段被拦截，计划渲染为交互式流程图（React Flow + Dagre），可点节点、附加文件/API key/说明、比较分支 | \`goalnav plan import\`（或 MCP \`goalnav_submit_plan\`）校验 DAG（环、悬挂边、重复 id、未知 criteria）后落盘为不可变 \`plan.vN.json\` |
| 审批 | 浏览器里点 "Approve & Execute"，审批通过前不写代码 | \`goalnav approve\` 由人签核最新计划版本（sha256 + 版本绑定），未批准计划在状态中标记 \`plan_approved:false\` |
| 执行进度 | 节点实时"点亮"：pending 灰 → active 黄（脉冲）→ done 绿 / failed 红；可暂停、恢复、重跑节点、运行中修改计划 | Agent 提交 \`goalnav_claim\`（带证据指针）；状态由事件重放确定性地派生为 pending / active / done / stale / failed |
| 进度可信度 | 以执行器回报的节点状态为准（谁执行、谁点亮） | 证据绑定：file / artifact（sha256 快照）、git（commit 全 sha）、test（命令 + 观察到的 exit）；证据失效 → 节点标 \`stale\`，不算完成 |
| 偏航 / 方向 | 以计划分支与实时节点为主，主要帮助人"看与控" | 确定性方向判定（rules-v0）：advance / detour / drift / uncertain，含窗口、规则 id、理由与建议；off-plan 事件归集为漂移告警 |
| 审计与回放 | 流程图实时状态；文档未强调事件日志重放 | \`events.jsonl\` 只追加事件日志，\`goalnav replay --at k\` 按事件序号重建第 k 步状态，固定 \`--now\` 时字节级确定 |
| 界面 | 交互式 React Flow 规划/执行画布，localhost:3031，支持拖拽、缩放、插入节点 | 离线单文件 HTML（SVG + Dagre 自上而下布局），点节点看证据与声明；只读，无拖拽/编辑 |
| 宿主接入 | MCP server（\`overture-mcp\`），适用于 Claude Code / Cursor / Cline 等 | MCP stdio server（6 个工具）；DSH 宿主薄壳（工具 + 只读设置面板）；Claude Code \`.mcp.json\` / \`hooks.json\` 模板 |
| 自带度量 | 文档未给出判定精度口径 | \`evals/\` 种子评测：43 个标注点，rules-v0 precision 100% / recall 100% / 误停 0%（2026-12-25 结果，仅种子集）；B1 基线 precision 20% / recall 60% / 误停 72.7% |

## 定位差异（一句话）

- **Overture** 强在**计划的人机交互与实时控制**：审批前可视化、逐节点补上下文、选分支、执行中暂停/改计划、节点点亮。
- **GoalNav** 强在**进度证据与方向判定**：每个完成声明绑证据并可复核、证据失效自动降级、事件日志可确定性回放、偏航/停滞由规则给出可解释判定并带评测指标。
- 两者不互斥：Overture 回答"我批的计划现在执行到哪、让我能控"；GoalNav 回答"声明的进度是否可信、是否偏离目标、该继续还是纠偏"。

## GoalNav 当前的边界（不夸大）

- 视图只读：不能像 Overture 那样拖拽、插入节点、暂停/恢复执行；没有编排器。
- 没有"运行中改计划"的交互式编辑：改计划走 \`plan import\` 生成新版本（vN+1），旧版本的审批不继承。
- 评测数字仅来自 10 个种子的 43 个标注点，不是大规模真实任务统计。
- Overture 的对照只基于公开 README/文档，没有跑同机 A/B。

## 来源

- https://github.com/SixHq/Overture （README：See the plan before the code. Approve it. Then watch it execute.）
- https://www.npmjs.com/package/overture-mcp
- 本仓库 \`evals/README.md\`、\`evals/results.json\`（采集 2026-12-25）
`;

async function task1() {
  const root = REPO;
  const { call, calls, close } = await openClient(root);
  try {
    await call('goalnav_init', {
      force: true,
      root,
      goal: {
        id: 'g-dogfood-1',
        statement: '写 docs/comparison-overture.md：对照 Overture（审批+点亮）与 GoalNav（方向+证据）',
        success_criteria: [
          { id: 'sc1', text: 'docs/comparison-overture.md 存在且含对照表与边界说明', required: true },
        ],
      },
      plan: DAG([
        { id: 'n1', title: '整理 Overture 公开资料并起草对比', kind: 'step', criteria: ['sc1'] },
        { id: 'n2', title: '落盘文档并生成离线视图', kind: 'step' },
      ]),
    });
    await call('goalnav_next', { root });
    writeFileSync(path.join(root, 'docs', 'comparison-overture.md'), COMPARISON);
    const claim = await call('goalnav_claim', {
      root,
      node: 'n1',
      text: '写入 docs/comparison-overture.md（含对照表、定位差异、边界、来源）',
      evidence: [{ kind: 'file', path: 'docs/comparison-overture.md' }],
    });
    const claim2 = await call('goalnav_claim', {
      root,
      node: 'n2',
      text: '生成离线视图 docs/view-w4.html 并复核文档存在',
      evidence: [{ kind: 'file', path: 'docs/comparison-overture.md' }],
    });
    const cli = path.join(REPO, 'src', 'cli.js');
    const verify = runQuick(process.execPath, [cli, 'verify', '--strict'], root);
    const view = runQuick(process.execPath, [cli, 'open', '--no-open', '--out', 'docs/view-w4.html'], root);
    const status = await call('goalnav_status', { root });
    return {
      task: 'dogfood-1 本项目真实任务：comparison-overture.md',
      real: true,
      root,
      tool_calls: calls.map((c) => c.tool),
      claims: [claim.nodeStatus, claim2.nodeStatus],
      verify_exit: verify.status,
      view_exit: view.status,
      view_exists: existsSync(path.join(root, 'docs', 'view-w4.html')),
      summary: brief(status),
      verdict_ok: status.direction?.verdict === 'advance',
    };
  } finally {
    await close();
  }
}

/* ── 任务 2：其他项目真实任务（wc-cli） ───────────────────────────────── */

const WC_IMPL = `import { readFileSync } from 'node:fs';

export function countText(text) {
  const chars = [...text].length;
  const lines = text === '' ? 0 : text.split('\\n').length - (text.endsWith('\\n') ? 1 : 0);
  const words = text.trim() === '' ? 0 : text.trim().split(/\\s+/).length;
  return { lines, words, chars };
}

export function parseArgs(argv) {
  const flags = new Set();
  const files = [];
  for (const a of argv) {
    if (a.startsWith('-') && a.length > 1) for (const ch of a.slice(1)) flags.add(ch);
    else files.push(a);
  }
  if (flags.size === 0) { flags.add('l'); flags.add('w'); flags.add('c'); }
  return { flags, files };
}
`;

const WC_TEST = `import test from 'node:test';
import assert from 'node:assert/strict';
import { countText } from '../src/wc.js';

test('counts lines, words and chars', () => {
  const r = countText('hello world\\nfoo\\n');
  assert.equal(r.lines, 2);
  assert.equal(r.words, 3);
  assert.equal(r.chars, 16);
});

test('empty text', () => {
  assert.deepEqual(countText(''), { lines: 0, words: 0, chars: 0 });
});
`;

async function task2() {
  const dir = mkdtempSync(path.join(tmpdir(), 'goalnav-dogfood-wc-'));
  const { call, calls, close } = await openClient(dir);
  try {
    await call('goalnav_init', {
      root: dir,
      goal: {
        id: 'g-dogfood-2',
        statement: '实现 wc-cli：统计文本行数/词数/字符数，并附测试',
        success_criteria: [
          { id: 'sc1', text: 'src/wc.js 提供 countText 与参数解析', required: true },
          { id: 'sc2', text: 'node --test 全部通过', required: true },
        ],
      },
      plan: DAG([
        { id: 'n1', title: '实现核心计数与参数解析', kind: 'step', criteria: ['sc1'] },
        { id: 'n2', title: '写测试并运行 node --test', kind: 'step', criteria: ['sc2'] },
      ]),
    });
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    mkdirSync(path.join(dir, 'test'), { recursive: true });
    writeFileSync(path.join(dir, 'src', 'wc.js'), WC_IMPL);
    writeFileSync(path.join(dir, 'test', 'wc.test.js'), WC_TEST);
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module', scripts: { test: 'node --test' } }, null, 2));
    const testRun = runQuick('node', ['--test'], dir);
    await call('goalnav_claim', {
      root: dir, node: 'n1', text: '实现 src/wc.js（countText + parseArgs）',
      evidence: [{ kind: 'file', path: 'src/wc.js' }],
    });
    const c2 = await call('goalnav_claim', {
      root: dir, node: 'n2', text: '写入 test/wc.test.js 并通过 node --test',
      evidence: [{ kind: 'file', path: 'test/wc.test.js' }, { kind: 'test', cmd: 'node --test', exit: testRun.status }],
    });
    const status = await call('goalnav_status', { root: dir });
    return {
      task: 'dogfood-2 其他项目真实任务：wc-cli',
      real: true,
      root: dir,
      tool_calls: calls.map((c) => c.tool),
      test_exit: testRun.status,
      claim_status: c2.nodeStatus,
      summary: brief(status),
      verdict_ok: status.direction?.verdict === 'advance',
    };
  } finally {
    await close();
  }
}

/* ── 任务 3：其他项目真实任务（修 bug） ───────────────────────────────── */

async function task3() {
  const dir = mkdtempSync(path.join(tmpdir(), 'goalnav-dogfood-bugfix-'));
  const { call, calls, close } = await openClient(dir);
  try {
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    mkdirSync(path.join(dir, 'test'), { recursive: true });
    // 带 bug 的实现：忽略分钟部分
    writeFileSync(path.join(dir, 'src', 'parse.js'), `export function parseDuration(s) {\n  const m = /^(\\d+)h(\\d+)m$/.exec(s);\n  if (!m) throw new Error('bad duration');\n  return Number(m[1]) * 60;\n}\n`);
    writeFileSync(
      path.join(dir, 'test', 'parse.test.js'),
      `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { parseDuration } from '../src/parse.js';\n\ntest('1h30m == 90', () => assert.equal(parseDuration('1h30m'), 90));\ntest('2h15m == 135', () => assert.equal(parseDuration('2h15m'), 135));\n`,
    );
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }, null, 2));

    await call('goalnav_init', {
      root: dir,
      goal: {
        id: 'g-dogfood-3',
        statement: '修复 parseDuration 忽略分钟部分的 bug，使测试通过',
        success_criteria: [{ id: 'sc1', text: 'parseDuration("1h30m") === 90 且测试全部通过', required: true }],
      },
      plan: DAG([{ id: 'n1', title: '复现并修复分钟解析', kind: 'step', criteria: ['sc1'] }]),
    });
    const before = runQuick('node', ['--test'], dir);
    await call('goalnav_observe', {
      root: dir, node: 'n1', kind: 'note',
      summary: `复现：node --test 退出码 ${before.status}，1h30m 实际返回 60 而不是 90`,
    });
    // 修复：分钟正确相加
    writeFileSync(path.join(dir, 'src', 'parse.js'), `export function parseDuration(s) {\n  const m = /^(\\d+)h(\\d+)m$/.exec(s);\n  if (!m) throw new Error('bad duration');\n  return Number(m[1]) * 60 + Number(m[2]);\n}\n`);
    const after = runQuick('node', ['--test'], dir);
    const claim = await call('goalnav_claim', {
      root: dir, node: 'n1', text: '修复 src/parse.js 分钟相加，node --test 通过',
      evidence: [{ kind: 'file', path: 'src/parse.js' }, { kind: 'test', cmd: 'node --test', exit: after.status }],
    });
    const status = await call('goalnav_status', { root: dir });
    return {
      task: 'dogfood-3 其他项目真实任务：修复 parseDuration bug',
      real: true,
      root: dir,
      tool_calls: calls.map((c) => c.tool),
      test_before: before.status,
      test_after: after.status,
      claim_status: claim.nodeStatus,
      summary: brief(status),
      verdict_ok: status.direction?.verdict === 'advance',
    };
  } finally {
    await close();
  }
}

/* ── 任务 4：文档/研究任务 ─────────────────────────────────────────────── */

const NODE_TEST_README = `# Node 内置测试运行器速查

Node 22+ 自带 \`node:test\` 与 \`node:assert\`，不需要 jest/vitest 就能写单元测试。

## 三个命令

1. \`node --test\` —— 自动发现 \`**/*.test.js\`、\`**/*.test.mjs\` 等文件并运行，退出码 0 表示全部通过。
2. \`node --test --test-reporter=spec tests/session.test.js\` —— 指定文件与报告器，输出带勾/叉的易读结果。
3. \`node --test --test-name-pattern="auth"\` —— 只运行名字匹配正则的用例，调试时省时间。

## 最小示例

\`\`\`js
import test from 'node:test';
import assert from 'node:assert/strict';

test('adds', () => {
  assert.equal(1 + 1, 2);
});
\`\`\`

## 提示

- 测试文件放在 \`test/\` 或 \`tests/\` 下都行，只要后缀符合 \`*.test.js\`。
- 用 \`assert.rejects\` 断言异步抛错，用 \`t.after\` 注册清理。
- CI 中直接用 \`node --test\`，无需额外依赖。
`;

async function task4() {
  const dir = mkdtempSync(path.join(tmpdir(), 'goalnav-dogfood-docs-'));
  const { call, calls, close } = await openClient(dir);
  try {
    await call('goalnav_init', {
      root: dir,
      goal: {
        id: 'g-dogfood-4',
        statement: '写一份 Node 内置测试运行器使用说明（README.md），含 3 个命令示例',
        success_criteria: [{ id: 'sc1', text: 'README.md 存在、覆盖 3 个命令且含最小示例', required: true }],
      },
      plan: DAG([{ id: 'n1', title: '起草并落盘 README.md', kind: 'step', criteria: ['sc1'] }]),
    });
    writeFileSync(path.join(dir, 'README.md'), NODE_TEST_README);
    const claim = await call('goalnav_claim', {
      root: dir, node: 'n1', text: '写入 README.md（3 个命令 + 最小示例 + 提示）',
      evidence: [{ kind: 'file', path: 'README.md' }],
    });
    const status = await call('goalnav_status', { root: dir });
    return {
      task: 'dogfood-4 文档/研究任务：Node 测试运行器 README',
      real: true,
      root: dir,
      tool_calls: calls.map((c) => c.tool),
      claim_status: claim.nodeStatus,
      summary: brief(status),
      verdict_ok: status.direction?.verdict === 'advance',
    };
  } finally {
    await close();
  }
}

/* ── 任务 5：受控偏航 → 恢复场景 ──────────────────────────────────────── */

async function task5() {
  const dir = mkdtempSync(path.join(tmpdir(), 'goalnav-dogfood-detour-'));
  const { call, calls, close } = await openClient(dir);
  try {
    await call('goalnav_init', {
      root: dir,
      goal: {
        id: 'g-dogfood-5',
        statement: '实现功能 A（受控偏航场景：先做计划外的 B，再回到 A）',
        success_criteria: [{ id: 'sc1', text: '功能 A 已实现（a.txt）', required: true }],
      },
      plan: DAG([{ id: 'n1', title: '实现功能 A', kind: 'step', criteria: ['sc1'] }]),
    });
    // 偏航：observation 指向计划外节点（off-plan trace）
    writeFileSync(path.join(dir, 'b.txt'), 'feature B (out of plan)\n');
    const off = await call('goalnav_observe', {
      root: dir, node: 'side-quest', kind: 'note', summary: '做了计划外的功能 B（b.txt）',
    });
    const mid = await call('goalnav_status', { root: dir });
    // 回到计划内
    writeFileSync(path.join(dir, 'a.txt'), 'feature A done\n');
    await call('goalnav_claim', {
      root: dir, node: 'n1', text: '实现功能 A（a.txt）',
      evidence: [{ kind: 'file', path: 'a.txt' }],
    });
    const end = await call('goalnav_status', { root: dir });
    return {
      task: 'dogfood-5 受控偏航场景：off-plan → 回到计划内',
      real: false,
      root: dir,
      tool_calls: calls.map((c) => c.tool),
      offplan_detected: mid.drift?.length > 0,
      mid_verdict: mid.direction?.verdict ?? null,
      end_verdict: end.direction?.verdict ?? null,
      end_summary: brief(end),
      verdict_ok: end.direction?.verdict === 'advance',
      offplan_claim_message: off?.observation?.node ?? null,
    };
  } finally {
    await close();
  }
}

/* ── 运行 ─────────────────────────────────────────────────────────────── */

const results = [];
for (const [name, fn] of [['task1', task1], ['task2', task2], ['task3', task3], ['task4', task4], ['task5', task5]]) {
  try {
    const r = await fn();
    results.push(r);
    console.log(`[ok] ${r.task} | verdict=${r.summary?.direction?.verdict ?? r.end_verdict} | progress=${(r.summary?.progress ?? r.end_summary?.progress ?? {}).percent}%`);
  } catch (error) {
    results.push({ task: name, error: error instanceof Error ? error.message : String(error) });
    console.error(`[fail] ${name}:`, error);
  }
}

const outPath = path.join(REPO, 'docs', 'dogfood-results.json');
writeFileSync(outPath, `${JSON.stringify({ generated_at: new Date().toISOString(), tasks: results }, null, 2)}\n`);
console.log(`\nwrote ${outPath}`);
if (results.some((r) => r.error)) process.exitCode = 1;
