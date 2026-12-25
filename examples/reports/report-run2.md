# GoalNav 报告 — 修复 parseDuration 的分钟进位 bug，并在回归失败后重规划

> goal g-w7-parse · plan v2 · 事件 0..6（7 条）· 生成于 2026-12-25T15:00:00.000Z

## 目标契约

- 目标：修复 parseDuration 的分钟进位 bug，并在回归失败后重规划
- 约束：c1 保持导出函数签名不变

| 标准 | 必需 | 覆盖 | 内容 | 证据 |
| --- | --- | --- | --- | --- |
| sc1 | 是 | ✓ | parseDuration("1h30m") === 90 | c-001 |

## 进度

- 节点 3/3 done · 标准 1/1 required covered · 计划批准：未批准
- 选中路线：main
- 判定：advance(coverage) · 归因 none
- 下一步：无

| 节点 | 类型 | 标题 | 状态 |
| --- | --- | --- | --- |
| start | start | 开始 | done |
| r1 | step | 按新方案修复并带通过回归测试 | done |
| goal | goal | parseDuration 正确且有回归测试 | done |

## 判定时间线

| # | ts | 事件 | 判定 | 规则 | 归因 | 理由 |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | 2026-12-25T14:00:00.000Z | goal.update | uncertain(insufficient) | R7 | none | no direction rule matched events 0..0 (window size 10); recording only |
| 1 | 2026-12-25T06:09:40.777Z | plan.import | uncertain(insufficient) | R7 | none | no direction rule matched events 0..1 (window size 10); recording only |
| 2 | 2026-12-25T14:00:02.000Z | observation | uncertain(insufficient) | R7 | none | no direction rule matched events 0..2 (window size 10); recording only |
| 3 | 2026-12-25T14:00:04.000Z | replan | detour(replan) | R3 | plan | plan v2 imported at event 3 (replan); 1 decision step(s) without progress so far (threshold 3) |
| 4 | 2026-12-25T14:00:05.000Z | claim | advance(coverage) | R4 | none | window progress: covered 0→1, done nodes 0→2 |
| 5 | 2026-12-25T14:00:06.000Z | prediction | advance(coverage) | R4 | none | window progress: covered 0→1, done nodes 0→2 |
| 6 | 2026-12-25T14:00:07.000Z | outcome | advance(coverage) | R4 | none | window progress: covered 0→1, done nodes 0→2 |

## 证据

| claim | 节点 | 声明 | 状态 | 证据 |
| --- | --- | --- | --- | --- |
| c-001 | r1 | 修复分钟进位并保留回归测试 | verified | file src/parse.js [verified]; file test/parse.test.js [verified]; test node --test (exit 0) [recorded] |

计划外事件：1（claim 0 / observation 1 / anchor 0）

## 预测与校准

- n_predictions=1 · n_outcomes=1 · n_pairs=1 · Brier=0.009999999999999995 · accuracy=1.000
- 未配对：predictions 0 / outcomes 0

| 预测区间 | n | 平均 p | 实际成功率 |
| --- | --- | --- | --- |
| 0.8-1.0 | 1 | 0.900 | 1.000 |

## 重规划

| 版本 | 来自 | 原因 | ts |
| --- | --- | --- | --- |
| 2 | 1 | 旧计划未包含回归测试节点 | 2026-12-25T14:00:04.000Z |

## 未解决风险

- [drift] off-plan observation targets unknown node "n1"
- [offplan] 1 event(s) outside the plan
