# w6-replan-demo — replan 保留旧版本 + 预测校准

- 计划 v1：start → n1 → n2 → goal（route `main` = [n1, n2]）
- 事件 3 是 `replan`：导入 v2（n2 改标题、新增 n3 发布说明、route `main` 更新），v1 文件保留在磁盘
- 事件 5–14：5 条 prediction（p = 0.9, 0.7, 0.6, 0.4, 0.2）+ 5 条 outcome（T, T, T, F, F），
  Brier = 0.092
- 复现：把 `goal.json` → `.goalnav/goal.json`、`plan.v1.json` / `plan.v2.json` →
  `.goalnav/plan.v1.json` / `.goalnav/plan.v2.json`、`events.jsonl` → `.goalnav/events.jsonl`、
  `work/` 复制到项目根，然后：

```bash
goalnav status --json --now 2026-12-25T14:00:00.000Z
goalnav diff --from 1 --to 2
goalnav calibrate --json
```

`calibrate --json` 应与 `expected-calibration.json` 一致（n_pairs = 5，brier = 0.092）。
