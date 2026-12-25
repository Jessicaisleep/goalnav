# 宿主 agent 的 GoalNav 使用规则（W4）

把下面的片段加入宿主 agent 的工作区规则（Claude Code 的 `CLAUDE.md`、DSH 的
工作区指令等），让它在长任务里用 GoalNav 记进度。两种接法任选其一：
CLI（任何 agent 都能跑命令）或 MCP 工具（`goalnav-mcp` / `npx goalnav mcp`）。

```text
## GoalNav 规则（长任务必读）

1. 接到目标后先建目标契约：`goalnav init ...` 或 MCP `goalnav_init`
   （入参 `{ statement, success_criteria, constraints? }`）；目标与成功标准不改写。
2. 计划必须是 DAG JSON：节点（start / step / decision / milestone / goal）、有向边、可选路线；
   每个节点用 criteria 引用 goal.success_criteria。改计划必须走新的 plan 版本
   （`goalnav plan import` / MCP `goalnav_submit_plan`），不手改旧版 plan 文件。
3. 每完成一步都要写声明，声明必须带证据（file / artifact / git / test）：
   CLI：`goalnav claim --node <id> --text "<做了什么>" --evidence '{"kind":"file","path":"<路径>"}'`
   MCP：`goalnav_claim { node, text, evidence: [{ kind: "file", path: "<路径>" }] }`
   证据在声明时快照（file 取 sha256，git 解析成完整 sha）；没有有效证据的声明不会让节点完成。
4. 不得手改 `.goalnav/goal.json` 或把未验证的事写成完成；
   观察/测试重跑用 `goalnav observe` / `goalnav_observe`（kind `test.rerun` 可记录重跑结果）。
5. 每次行动前调用 `goalnav_status` / `goalnav_next`（或 CLI `goalnav status --json` / `goalnav check --json`）
   看当前节点、漂移告警与方向判定；报告 verdict 而不是凭感觉继续。
6. 收尾时运行 `goalnav verify --strict`（CLI），再读 `goalnav status --json`：
   目标 done 必须来自全部 required 成功标准的 verified 证据；有漂移就停下先与用户对齐。
```

> 说明：MCP server 位于 `goalnav-mcp`（或 `goalnav mcp`），stdio 传输；Claude Code
> 的 `.mcp.json` 与 hooks 模板见 `src/adapters/claude-code/`。DSH 可通过
> `dsh-goalnav` 薄壳直接注册同名工具并在设置面板查看进度/告警。
