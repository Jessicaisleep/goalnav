# w2-fixture

固定 fixture：8 节点计划执行到第 4 个节点（n4，claim `c-004`）时的状态与前缀重放一致。

- 计划：start → n1 → n2 → n3 → n4 → n5 → n6 → goal（8 节点，7 条边）
- 事件：goal.update、plan.import、5 条 claim（前 4 条是快照点，第 5 条 n5 在快照之后）
- 快照：`manifest.json` 的 `at` 是第 4 条 claim 的 0-based 事件 index；`now` 是固定生成时间
- 复现：把 `goal.json` 复制为 `.goalnav/goal.json`、`plan.json` 复制为 `.goalnav/plan.v1.json`、`events.jsonl` 复制为 `.goalnav/events.jsonl`、`work/` 复制到项目根，然后：

```bash
goalnav replay --at 5 --json --now 2026-12-25T12:00:00.000Z
```

输出应与 `expected-state.json` 字节一致。完整事件（不截断）下 n5 也应为 done。
