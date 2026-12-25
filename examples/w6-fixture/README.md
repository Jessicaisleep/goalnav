# w6-fixture — 不可达节点归因

- 计划：start → n1 → goal；另有 start → dead（dead 没有任何边指向 goal，属于合法但不可达的分支）
- 事件：goal.update、plan.import、在 dead 上的一条 claim（file 证据）
- 期望：`goalnav check --json` 给出 `drift / route_infeasible`，`attribution.level = "route"`，
  `reachability.reachable = false`，而不是把 agent 判成 drift（off-plan）
- 复现：把 `goal.json` → `.goalnav/goal.json`、`plan.json` → `.goalnav/plan.v1.json`、
  `events.jsonl` → `.goalnav/events.jsonl`、`work/` 复制到项目根，然后：

```bash
goalnav check --json --now 2026-12-25T14:00:00.000Z
```

输出应与 `expected-verdict.json` 一致。
