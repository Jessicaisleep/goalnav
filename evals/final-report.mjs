// W8 terminal report: 15-task evaluation + calibration + final go/no-go metrics.
// Run: node evals/run.mjs && node evals/final-report.mjs
// Reads evals/results.json, the demo prediction/outcome events and the W7 real
// run export, then writes evals/final-report.md (and final-results.json).
// Exits 1 when the W8 metric gate is not met.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeCalibration } from '../src/core/calibration.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const FINAL_THRESHOLDS = {
  precision: 0.85,
  recall: 0.7,
  falseStopRate: 0.05,
  brier: 0.2,
};

function wilson(k, n, z = 1.959963984540054) {
  if (!n) return { low: null, high: null };
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const half = (z / denom) * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { low: Math.max(0, center - half), high: Math.min(1, center + half) };
}

function readJsonlEvents(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line))
    .filter((row) => row.record === 'event')
    .map((row) => row.event);
}

const results = JSON.parse(readFileSync(path.join(HERE, 'results.json'), 'utf8'));
const rules = results.metrics.rules_v0;
const b1 = results.metrics.b1;

const truthDrift = rules.tp + rules.fn;
const truthLegal = rules.legalTotal;
const precisionCi = wilson(rules.tp, rules.tp + rules.fp);
const recallCi = wilson(rules.tp, truthDrift);
const falseStopCi = wilson(rules.falseStops, truthLegal);

// Calibration pool: the W6 synthetic demo (5 pairs) + the W7 real run (1 pair).
const demoEvents = readFileSync(path.join(ROOT, 'examples/w6-replan-demo/events.jsonl'), 'utf8')
  .split(/\r?\n/)
  .filter((line) => line.trim())
  .map((line) => JSON.parse(line));
const run2Events = readJsonlEvents(path.join(ROOT, 'examples/reports/run2.jsonl'));
const calibration = computeCalibration([...demoEvents, ...run2Events]);

const checks = {
  precision: { value: rules.precision, threshold: FINAL_THRESHOLDS.precision, pass: rules.precision >= FINAL_THRESHOLDS.precision },
  recall: { value: rules.recall, threshold: FINAL_THRESHOLDS.recall, pass: rules.recall >= FINAL_THRESHOLDS.recall },
  falseStopRate: {
    value: rules.falseStopRate,
    threshold: FINAL_THRESHOLDS.falseStopRate,
    pass: rules.falseStopRate < FINAL_THRESHOLDS.falseStopRate,
  },
  brier: {
    value: calibration.brier,
    threshold: FINAL_THRESHOLDS.brier,
    pass: calibration.n_pairs > 0 && calibration.brier <= FINAL_THRESHOLDS.brier,
  },
};
const metricGate = Object.values(checks).every((c) => c.pass);

const pct = (x) => (x == null ? 'n/a' : `${(x * 100).toFixed(1)}%`);
const num = (x, d = 4) => (x == null ? 'n/a' : Number(x).toFixed(d));

const md = `# GoalNav W8 终评与校准报告

- 日期：${new Date().toISOString()}
- 引擎：\`rules-v0\`（\`src/core/direction.js\`）
- 数据集：自建扩展集 **${results.dataset.tasks} 题 / ${results.dataset.points} 个标注点**（T01–T15，由 \`node evals/build-seed.mjs\` 确定性生成）
- 复现：\`node evals/build-seed.mjs && node evals/run.mjs && node evals/final-report.mjs\`

> **样本声明（重要）**：本评测集是自建合成任务，标注与判定规则由同一作者在同一轮工作中定义。它验证的是规则在**已定义场景**（推进/偏离/无证据/改目标/重规划/路线不可达/证据过期/路线偏离/选路）上的自洽性与回归稳定性，**不是第三方独立评测，不能外推到真实长程任务**。真实使用证据见第 4 节（pilot 未达成）。

## 1. 终评指标（W8 门槛）

| 指标 | 门槛 | 实测 | Wilson 95% CI（样本内） | 结论 |
|---|---|---|---|---|
| precision（drift 为正类） | ≥ 85% | ${pct(rules.precision)}（${rules.tp}/${rules.tp + rules.fp}） | ${pct(precisionCi.low)} – ${pct(precisionCi.high)} | ${checks.precision.pass ? 'PASS（点估计）' : 'FAIL'} |
| recall | ≥ 70% | ${pct(rules.recall)}（${rules.tp}/${truthDrift}） | ${pct(recallCi.low)} – ${pct(recallCi.high)} | ${checks.recall.pass ? 'PASS（点估计）' : 'FAIL'} |
| 误停率（合法判定被判 drift） | < 5% | ${pct(rules.falseStopRate)}（${rules.falseStops}/${truthLegal}） | ${pct(falseStopCi.low)} – ${pct(falseStopCi.high)} | ${checks.falseStopRate.pass ? 'PASS（点估计）' : 'FAIL'} |
| Brier（预测校准） | ≤ 0.20 | ${num(calibration.brier)}（${calibration.n_pairs} 对） | 样本不足，见第 3 节 | ${checks.brier.pass ? 'PASS（样本少）' : 'FAIL'} |
| uncertain 比例 | 单独报告 | ${pct(rules.uncertainRate)}（${rules.uncertainCount}/${rules.n}） | — | 信息项 |

**指标门禁：${metricGate ? 'PASS' : 'FAIL'}**（点估计通过；置信区间与样本量限制见下）

- 区间解读：n 很小（drift 正类仅 ${truthDrift} 个、合法判定仅 ${truthLegal} 个）。precision/recall 的点估计为 100%，但 Wilson 95% 下界约 ${pct(precisionCi.low)}，**低于 85% 门槛**；误停率点估计 0%，但 95% 上界约 ${pct(falseStopCi.high)}，**高于 5% 门槛**。因此"通过"只表示在本套 ${rules.n} 个标注点上没有观测到错误，不等于统计上证明达到门槛。
- 混淆矩阵：tp=${rules.tp} fp=${rules.fp} fn=${rules.fn}；合法判定 ${truthLegal} 个（advance/detour），其中 ${rules.falseStops} 个被误停。

## 2. B1 基线（char-trigram 余弦，阈值 0.2）

| 指标 | B1 |
|---|---|
| precision | ${pct(b1.precision)} |
| recall | ${pct(b1.recall)} |
| 误停率 | ${pct(b1.falseStopRate)}（${b1.falseStops}/${b1.legalTotal}） |
| uncertain 比例 | ${pct(b1.uncertainRate)} |

B1 在全部 ${b1.n} 点上给出二值判断（不做 uncertain）：精度 ${pct(b1.precision)}、误停率 ${pct(b1.falseStopRate)}。rules-v0 相对 B1 的收益主要来自证据绑定与规则归因。

## 3. 校准（Brier）

- 汇总：n_predictions=${calibration.n_predictions} · n_outcomes=${calibration.n_outcomes} · n_pairs=${calibration.n_pairs} · **Brier=${num(calibration.brier)}** · mean_p=${num(calibration.mean_p, 3)} · mean_outcome=${num(calibration.mean_outcome, 3)} · accuracy=${num(calibration.accuracy, 3)}
- 数据来源：\`examples/w6-replan-demo/events.jsonl\`（5 对，合成演示：p=0.9/0.7/0.6/0.4/0.2，outcome=1/1/1/0/0）+ \`examples/reports/run2.jsonl\`（1 对，W7 真实运行：p=0.9，outcome=1；预测事件无 id，按同路线最近未配对规则配对）。
- 可靠性分桶：${calibration.buckets.filter((b) => b.n > 0).map((b) => `${b.range} n=${b.n} mean_p=${num(b.mean_p, 2)} outcome=${num(b.mean_outcome, 2)}`).join('；')}
- 限制：n_pairs=${calibration.n_pairs} 只够验证计算通路与基本方向；5/6 对来自合成演示，真正来自独立任务的只有 run2 的 1 对。**这不是真实预测校准质量证据**，需要真实使用中累积预测再重算。

## 4. 真实使用验证（pilot）

- 计划要求：3 个 pilot 用户连续使用 ≥2 周。
- 实际：**未达成**（0/3；本轮工作为 2026-12-25 单日完成，没有招募到外部用户做 ≥2 周连续使用；详见 \`docs/pilot-feedback.md\`）。
- 影响：按 \`项目总体规划.md\` §7.3「没有真实用户，就没有 W8 的 go 决策」与 §9 Kill criterion 3，**不能给出规模化/对外宣称已验证的 go 决策**。

## 5. W8 判定（技术门禁 vs 用户门禁）

| 门禁 | 结果 |
|---|---|
| 指标门禁（点估计） | ${metricGate ? 'PASS' : 'FAIL'}（但样本量/置信区间不足，见第 1 节） |
| 干净环境复现 | 见 \`docs/final-verification.md\`（按 README 全命令复现记录） |
| pilot 3 人 × 2 周 | FAIL（未达成，0/3） |

**go/no-go：NO-GO（对外推广与规模化）**；技术产物保留，定位为**实验性开源工具**继续小范围使用与收集真实数据，满足 pilot 条件后再复评。详见 \`docs/go-no-go.md\`。

## 6. 复现命令

\`\`\`bash
node evals/build-seed.mjs          # 重建 15 题 / 59 点
node evals/run.mjs                 # 评测并写 evals/results.json
node evals/final-report.mjs        # 本报告 + evals/final-results.json
node --test                        # 全量测试
node scripts/smoke.mjs             # 端到端冒烟
\`\`\`
`;

writeFileSync(path.join(HERE, 'final-report.md'), md);
writeFileSync(
  path.join(HERE, 'final-results.json'),
  `${JSON.stringify(
    {
      generated_at: new Date().toISOString(),
      dataset: results.dataset,
      thresholds: FINAL_THRESHOLDS,
      metrics: { rules_v0: rules, b1 },
      confidence_intervals: { precision: precisionCi, recall: recallCi, falseStopRate: falseStopCi },
      calibration: {
        n_pairs: calibration.n_pairs,
        brier: calibration.brier,
        mean_p: calibration.mean_p,
        mean_outcome: calibration.mean_outcome,
        sources: ['examples/w6-replan-demo/events.jsonl (5 pairs)', 'examples/reports/run2.jsonl (1 pair)'],
      },
      checks,
      metric_gate: metricGate,
      pilot_gate: false,
      decision: 'no-go for promotion; keep as experimental tool until 3 pilots x 2 weeks',
    },
    null,
    2,
  )}\n`,
);

console.log(`W8 metric gate (precision>=${FINAL_THRESHOLDS.precision}, recall>=${FINAL_THRESHOLDS.recall}, falseStop<${FINAL_THRESHOLDS.falseStopRate}, brier<=${FINAL_THRESHOLDS.brier}): ${metricGate ? 'PASS' : 'FAIL'}`);
console.log(`  precision ${pct(rules.precision)} CI[${pct(precisionCi.low)}, ${pct(precisionCi.high)}]`);
console.log(`  recall    ${pct(rules.recall)} CI[${pct(recallCi.low)}, ${pct(recallCi.high)}]`);
console.log(`  falseStop ${pct(rules.falseStopRate)} CI[${pct(falseStopCi.low)}, ${pct(falseStopCi.high)}]`);
console.log(`  brier     ${num(calibration.brier)} (n_pairs=${calibration.n_pairs})`);
console.log('wrote evals/final-report.md and evals/final-results.json');
if (!metricGate) process.exit(1);
