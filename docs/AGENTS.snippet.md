# 宿主 agent 的使用规则（草稿，W4 完善并接入 MCP）

把下面的片段加入宿主 agent 的工作区规则，让它在长任务里用 GoalNav 记进度。

```text
## GoalNav 规则（长任务必读）

1. 接到目标后先建目标契约：`goalnav init --file goal.json`；目标与成功标准不改写。
2. 计划必须是 DAG JSON：节点（start / step / decision / milestone / goal）、有向边、可选路线；
   每个节点用 criteria 引用 goal.success_criteria。改计划走新的 plan.vN.json + `plan import`，不手改旧版。
3. 每完成一步都要写声明，声明必须带证据：
   `goalnav claim --node <id> --text "<做了什么>" --evidence '{"kind":"file","path":"<路径>"}'`
   （file / git / test 三选一；多条可重复 --evidence）。
4. 不得手改 .goalnav/goal.json 或把未验证的事写成完成；没有证据的声明不会让节点完成。
5. 收尾时调用 `goalnav verify`（有未解决漂移时加 `--strict`），并读 `goalnav status --json`：
   目标 done 必须来自全部 required 成功标准的 verified 证据。
```

> 说明：W1 只有 CLI；W4 会把这些规则与 MCP 工具（goalnav_claim / goalnav_verify / goalnav_open 等）一起接入 DSH 薄壳。
