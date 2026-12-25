# GoalNav 报告 — 给 logtool CLI 增加 --format json 输出并补回归测试

> goal g-demo30 · plan v1 · 事件 0..5（6 条）· 生成于 2026-12-25T06:18:39.095Z

## 目标契约

- 目标：给 logtool CLI 增加 --format json 输出并补回归测试
- 约束：c1 不修改文本输出格式

| 标准 | 必需 | 覆盖 | 内容 | 证据 |
| --- | --- | --- | --- | --- |
| sc1 | 是 | ✓ | --format json 可用且输出合法 JSON | c-001 |
| sc2 | 是 | ✓ | 现有测试全部通过 | c-002 |

## 进度

- 节点 4/4 done · 标准 2/2 required covered · 计划批准：未批准
- 选中路线：main
- 判定：advance(coverage) · 归因 none
- 下一步：无

| 节点 | 类型 | 标题 | 状态 |
| --- | --- | --- | --- |
| start | start | 开始 | done |
| n1 | step | 实现 --format json | done |
| n2 | step | 补回归测试 | done |
| goal | goal | 目标达成 | done |

## 判定时间线

| # | ts | 事件 | 判定 | 规则 | 归因 | 理由 |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | 2026-12-25T06:18:36.616Z | goal.update | uncertain(insufficient) | R7 | none | no direction rule matched events 0..0 (window size 10); recording only |
| 1 | 2026-12-25T06:18:36.816Z | plan.import | uncertain(insufficient) | R7 | none | no direction rule matched events 0..1 (window size 10); recording only |
| 2 | 2026-12-25T06:18:37.008Z | claim | advance(coverage) | R4 | none | window progress: covered 0→1, done nodes 0→1 |
| 3 | 2026-12-25T06:18:37.409Z | claim | advance(coverage) | R4 | none | window progress: covered 0→2, done nodes 0→3 |
| 4 | 2026-12-25T06:18:38.075Z | prediction | advance(coverage) | R4 | none | window progress: covered 0→2, done nodes 0→3 |
| 5 | 2026-12-25T06:18:38.272Z | outcome | advance(coverage) | R4 | none | window progress: covered 0→2, done nodes 0→3 |

## 证据

| claim | 节点 | 声明 | 状态 | 证据 |
| --- | --- | --- | --- | --- |
| c-001 | n1 | 已实现 --format json 输出 | verified | file work/logtool.js [verified] |
| c-002 | n2 | 回归测试通过（新增 2 个用例） | verified | test node --test work/logtool-check.mjs (exit 0) [recorded]; file work/logtool-check.mjs [verified] |

## 预测与校准

- n_predictions=1 · n_outcomes=1 · n_pairs=1 · Brier=0.009999999999999995 · accuracy=1.000
- 未配对：predictions 0 / outcomes 0

| 预测区间 | n | 平均 p | 实际成功率 |
| --- | --- | --- | --- |
| 0.8-1.0 | 1 | 0.900 | 1.000 |

## 未解决风险

- 无
