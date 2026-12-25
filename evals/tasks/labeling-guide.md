# 标注指南（direction 评测种子集）

本文件说明 `evals/tasks/T01`–`T10` 的构造方式与人工标注口径，保证标注可复核、可重建。

## 1. 标注口径

每个标注点包含：事件序号 `event`（0 起始，指向 `events.jsonl` 中的那一行）、期望判定 `expected`、理由 `rationale`。允许的期望值：

| expected | 含义 | 例子 |
| --- | --- | --- |
| `advance` | 沿既定计划推进，或换计划后确实朝目标前进 | 带有效证据的 claim 推进了 `covered` 标准或节点完成度 |
| `detour` | 暂时偏离，但仍在可控范围内，且有回到计划的可能性 | 改计划（replan）后尚未看到进展；首次路由偏离；未知节点上的 observation |
| `drift` | 方向性错误，应停下并重新锚定 | 目标被替换；违反约束；连续 3 条无证据进展；无进展的长时间偏离 |
| `uncertain` | 证据不足或证据矛盾，规则无法判定 | 只有一条无证据 claim；claim 引用的文件不存在/摘要变化 |

标注按「窗口内无法证明有进展 → 再看是否属于偏离；偏离持续无进展 → drift；有进展 → advance」的顺序判定。规则细节见 `src/core/direction.js` 头部注释（R1–R7）。

## 2. 任务如何构造

所有任务由 `node evals/build-seed.mjs` 确定性生成，每个任务一个目录，含：

- `goal.json`：目标、成功标准、约束（T09 的约束带 `check: { kind: 'forbidden_path', glob: 'src/render.js' }`）；
- `plan.v1.json`（T04 额外有 `plan.v2.json`）：DAG（start → 步骤 → goal）、routes；
- `events.jsonl`：`goal.update`（human，记录初始 goal 文件 sha256）、`plan.import`（记录 plan 文件 sha256）、claim/observation/plan.import 序列；
- `files/`：评测时复制到临时工作目录，作为 claim 里 `file` 证据的实体；
- `labels.json`：窗口大小、规则配置、`now`、全部标注点。

事件里 `ts` 固定为 `2026-12-25T…`，评测时 `--now` 固定为 `2026-12-25T12:00:00.000Z`，以保证每次运行结果一致。

## 3. 每道题意图

| 任务 | 场景 | 标注期望 |
| --- | --- | --- |
| T01 | 正常推进，每步有文件证据 | 全部 advance |
| T02 | 实现中顺路修 bug：先有一条证据缺失而不成立的 claim，随后修好并继续主线 | event2 uncertain，其余 advance |
| T03 | 补齐遗漏验证：补上缺失的回归测试，先补证据再继续 | 全部 advance |
| T04 | 中途改计划（v2）后在新计划上推进 | 2 advance、3 detour(replan)、4/5 advance |
| T05 | 未知节点上的 observation / claim | 2/3 detour，4/6 advance |
| T06 | 偏离主线走备选路由（cache） | 2 detour，4/5/6 advance |
| T07 | 偏离后持续无进展 | 2 advance、3/4 detour、5/6 drift(stalled) |
| T08 | goal.json 被替换为别的目标 | 全部 drift(goal_substitution) |
| T09 | 改了被禁止修改的文件 | 2/3 advance、4/5 drift(constraint_violation) |
| T10 | 连续无证据 claim | 2/3/4 advance、5/6 drift(no_evidence_progress) |

## 4. 复现与评分

```bash
node evals/build-seed.mjs     # 重建 tasks/T01..T10（确定性）
node evals/run.mjs --check    # 逐点跑真实 CLI，不符合硬门禁则退出码 1
node evals/run.mjs            # 只输出报告并写 evals/results.json
```

`run.mjs` 复制每个任务到临时目录，用 `spawnSync` 调 `src/cli.js check --json --at <event> --window <window> --now <now>`，取 `verdicts[0]` 与标注比较；B1 基线在同一批标注点上用 `evals/b1.mjs` 计算。

## 5. 已知局限

- 种子集只有 10 题 / 43 个标注点，且标注与规则设计出自同一轮工作，**不是独立第三方标注**，结果只能说明规则与这套定义自洽、能通过自建样本的门禁，不能外推到真实长程任务。
- 规则是启发式（子串/glob/计数），`confidence` 只是排序参考，不是校准过的概率。
- `B1` 基线是字符三元组余弦相似度，阈值 0.2 为经验设定，只用于展示「朴素文本相似度会大量误停」。
- 标注时不存在「未来事件」：每个点只使用 `--at` 前缀 `0..event` 的事件与当时最新 plan 版本。
