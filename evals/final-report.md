# GoalNav W8 终评与校准报告

- 日期：2026-12-25T06:19:13.992Z
- 引擎：`rules-v0`（`src/core/direction.js`）
- 数据集：自建扩展集 **15 题 / 59 个标注点**（T01–T15，由 `node evals/build-seed.mjs` 确定性生成）
- 复现：`node evals/build-seed.mjs && node evals/run.mjs && node evals/final-report.mjs`

> **样本声明（重要）**：本评测集是自建合成任务，标注与判定规则由同一作者在同一轮工作中定义。它验证的是规则在**已定义场景**（推进/偏离/无证据/改目标/重规划/路线不可达/证据过期/路线偏离/选路）上的自洽性与回归稳定性，**不是第三方独立评测，不能外推到真实长程任务**。真实使用证据见第 4 节（pilot 未达成）。

## 1. 终评指标（W8 门槛）

| 指标 | 门槛 | 实测 | Wilson 95% CI（样本内） | 结论 |
|---|---|---|---|---|
| precision（drift 为正类） | ≥ 85% | 100.0%（14/14） | 78.5% – 100.0% | PASS（点估计） |
| recall | ≥ 70% | 100.0%（14/14） | 78.5% – 100.0% | PASS（点估计） |
| 误停率（合法判定被判 drift） | < 5% | 0.0%（0/45） | 0.0% – 7.9% | PASS（点估计） |
| Brier（预测校准） | ≤ 0.20 | 0.0783（6 对） | 样本不足，见第 3 节 | PASS（样本少） |
| uncertain 比例 | 单独报告 | 8.5%（5/59） | — | 信息项 |

**指标门禁：PASS**（点估计通过；置信区间与样本量限制见下）

- 区间解读：n 很小（drift 正类仅 14 个、合法判定仅 45 个）。precision/recall 的点估计为 100%，但 Wilson 95% 下界约 78.5%，**低于 85% 门槛**；误停率点估计 0%，但 95% 上界约 7.9%，**高于 5% 门槛**。因此"通过"只表示在本套 59 个标注点上没有观测到错误，不等于统计上证明达到门槛。
- 混淆矩阵：tp=14 fp=0 fn=0；合法判定 45 个（advance/detour），其中 0 个被误停。

## 2. B1 基线（char-trigram 余弦，阈值 0.2）

| 指标 | B1 |
|---|---|
| precision | 24.4% |
| recall | 71.4% |
| 误停率 | 68.9%（31/45） |
| uncertain 比例 | 0.0% |

B1 在全部 59 点上给出二值判断（不做 uncertain）：精度 24.4%、误停率 68.9%。rules-v0 相对 B1 的收益主要来自证据绑定与规则归因。

## 3. 校准（Brier）

- 汇总：n_predictions=6 · n_outcomes=6 · n_pairs=6 · **Brier=0.0783** · mean_p=0.617 · mean_outcome=0.667 · accuracy=1.000
- 数据来源：`examples/w6-replan-demo/events.jsonl`（5 对，合成演示：p=0.9/0.7/0.6/0.4/0.2，outcome=1/1/1/0/0）+ `examples/reports/run2.jsonl`（1 对，W7 真实运行：p=0.9，outcome=1；预测事件无 id，按同路线最近未配对规则配对）。
- 可靠性分桶：0.2-0.4 n=1 mean_p=0.20 outcome=0.00；0.4-0.6 n=2 mean_p=0.50 outcome=0.50；0.6-0.8 n=1 mean_p=0.70 outcome=1.00；0.8-1.0 n=2 mean_p=0.90 outcome=1.00
- 限制：n_pairs=6 只够验证计算通路与基本方向；5/6 对来自合成演示，真正来自独立任务的只有 run2 的 1 对。**这不是真实预测校准质量证据**，需要真实使用中累积预测再重算。

## 4. 真实使用验证（pilot）

- 计划要求：3 个 pilot 用户连续使用 ≥2 周。
- 实际：**未达成**（0/3；本轮工作为 2026-12-25 单日完成，没有招募到外部用户做 ≥2 周连续使用；详见 `docs/pilot-feedback.md`）。
- 影响：按 `项目总体规划.md` §7.3「没有真实用户，就没有 W8 的 go 决策」与 §9 Kill criterion 3，**不能给出规模化/对外宣称已验证的 go 决策**。

## 5. W8 判定（技术门禁 vs 用户门禁）

| 门禁 | 结果 |
|---|---|
| 指标门禁（点估计） | PASS（但样本量/置信区间不足，见第 1 节） |
| 干净环境复现 | 见 `docs/final-verification.md`（按 README 全命令复现记录） |
| pilot 3 人 × 2 周 | FAIL（未达成，0/3） |

**go/no-go：NO-GO（对外推广与规模化）**；技术产物保留，定位为**实验性开源工具**继续小范围使用与收集真实数据，满足 pilot 条件后再复评。详见 `docs/go-no-go.md`。

## 6. 复现命令

```bash
node evals/build-seed.mjs          # 重建 15 题 / 59 点
node evals/run.mjs                 # 评测并写 evals/results.json
node evals/final-report.mjs        # 本报告 + evals/final-results.json
node --test                        # 全量测试
node scripts/smoke.mjs             # 端到端冒烟
```
