# W3 方向判定评测报告（rules-v0 vs B1 基线）

- 日期：2026-12-25（数据取自当日的 `evals/results.json`）
- 引擎：`rules-v0`（`src/core/direction.js`）
- 数据集：自建种子集 10 题 / 43 个标注点，全部由 `node evals/build-seed.mjs` 确定性生成
- 复现：`node evals/build-seed.mjs && node evals/run.mjs --check`

> 样本声明：这是 10 题 / 43 点的小样本自建集，标注与规则在同一轮工作中定义；**这不是第三方独立评测，结论不能外推到真实长程任务**。以下数字只说明规则在本套定义与样本上自洽，并通过了 W3 硬门禁。

## 1. 硬门禁

| 指标 | 门槛 | rules-v0 实测 | 结论 |
| --- | --- | --- | --- |
| drift 精确率 | ≥ 80% | **100%**（10/10） | 通过 |
| drift 召回率 | ≥ 60% | **100%**（10/10） | 通过 |
| 误停率（合法点被判 drift） | ≤ 15% | **0%**（0/33） | 通过 |
| uncertain 占比（单列，不作门禁） | — | 2.33%（1/43） | — |

drift 为正类；合法点 = 标注为 `advance` / `detour` / `uncertain` 的点（共 33 个）。`node evals/run.mjs --check` 退出码 0。

## 2. 标注点分布

| 期望 | 点数 |
| --- | --- |
| advance | 26 |
| detour | 6 |
| drift | 10 |
| uncertain | 1 |
| 合计 | 43 |

10 题覆盖：正常推进（T01/T03）、证据无效/缺失（T02/T03）、换计划（T04）、off-plan observation（T05）、备选路由（T06）、偏离后无进展 → stalled（T07）、目标替换（T08）、约束违反（T09）、连续无证据 claim（T10）。

## 3. rules-v0 结果

- 43 个点中 **43 个与标注一致**（accuracy 1.00）。
- 10 个 drift 点全部命中（R1 目标替换 4、R2 约束违反 2、R3 stalled 2、R5 无证据进展 2）。
- 33 个合法点中 0 个被误判为 drift；唯一的 uncertain 是 T02@event2（证据无效 claim，按 R6 只报 uncertain 不报 drift）。
- 判定均为前缀计算（`check --at <event>` 只看 `0..event`），同输入重复运行结果一致（`tests/direction.test.js` 中断言深度相等）。

## 4. B1 基线（文本相似度，本地无网络）

定义（`evals/b1.mjs`）：对 goal 文本（statement + 标准 + 约束）与最近一条 claim/observation 文本做小写去标点的**字符三元组余弦相似度**；相似度 < 0.2 判 drift。阈值 0.2 为经验值，未调参。

| 指标 | B1 实测 |
| --- | --- |
| drift 精确率 | **20%**（6/30） |
| drift 召回率 | **60%**（6/10） |
| 误停率 | **72.73%**（24/33） |
| 命中/漏报 | tp 6 / fp 24 / fn 4 |

解读：用目标文本和「最后一句进展描述」做字面相似度，会把大量合法推进判成漂移（33 个合法点里误停 24 个），而真正需要拦的「连续无证据 claim」「约束违反」却经常文本相似度不低而漏报。它只适合作为反例基线，不适合作为判定器。

## 5. 局限与后续

- 10 题 / 43 点太少，且标注非独立；后续 W4+ 若扩充评测集或调整规则，应重跑 `run.mjs --check` 并更新本报告与 `results.json`。
- 规则为启发式（路径 glob、计数、sha256 对比），`confidence` 仅用于排序参考。
- `N_unverified` / `N_stalled` 默认为 3，可通过 `adjudicate({ config })` 调整，CLI 当前未暴露配置项。
- B1 基线阈值未调优，仅用于本次对照。
