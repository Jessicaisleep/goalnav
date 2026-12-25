# 同任务对比：Overture / vibe-map / GoalNav（1 页）

> 数据获取日期：2026-12-25。Overture 与 vibe-map 的信息来自公开 README / 文档（链接见文末），**未在本机运行**；GoalNav 的能力与读数为同日本机实测（README / 测试 / 评测报告）。三个项目都在「给 agent 的计划/进度加结构」，但解决的问题不同，下表不做优劣排名。

## 同一个任务

> 「给 demo CLI 增加 `--json` 输出，且不破坏现有文本输出。」
> 要求：先读代码与测试 → 选实现方式 → 实现 → 跑测试 → 更新文档，有两条可替代路线（fast / docs-first）。

| 维度 | Overture | vibe-map | GoalNav |
|---|---|---|---|
| 一句话定位 | 计划审批与节点执行的交互层（human-in-the-loop） | coding agent 的 goal DAG 维护 + 自审计（`.vmap` CLI + skills） | 长时程 agent 的「GPS 导航仪」：目标锚定 + 证据绑定进度 + 方向判定 |
| 产物 | 程序化 DAG 计划；节点逐条获批后点亮；可暂停 / 返回改计划 | 仓库内 `.vmap/` 状态 + 单文件 `vibe-map.html` 实时图（完成 / 下一步 / 阻塞 / 下一版会破坏什么） | `.goalnav/goal.json` + `plan.vN.json` + `events.jsonl` + 离线 HTML（DAG / 证据 / 判定时间线） |
| 组织方式 | 人确认计划后执行 | goal → task 树/DAG；goal 经 seed → obligation → scoped → public → bridged → mature 单调推进；`vmap audit` 校验 tests/docs 支撑 | 目标契约（statement / required 标准 / 约束 / 预算）+ 带路线卡片的 DAG + 追加式事件日志；`plan.approve` 记录人类批准 |
| 进度如何成立 | 节点被标记完成（由人或 agent 推进） | 状态同步 + audit 检查支撑 | **证据绑定**：`claim` 必须带 file / git / test 证据；文件哈希变化 → `stale`；测试可 `--rerun`；无证据只到 `unverified` |
| 方向对不对 | 不主要回答；靠人看计划与进度 | audit 反向检查测试/文档支撑，偏「防回退」 | 四态 `advance / detour / drift / uncertain`（R1–R7）；goal 被非人类改写 → `drift(goal_substitution)`；连续无证据/无进展 → `drift`；路线不可达归因到 route 而不是 agent |
| 计划变更 | 可在执行中暂停、改计划 | 维护 DAG 状态，可加 task/goal | `replan` 写新 `plan.vN.json`（旧版本保留）+ 事件 + diff；判定 R3 把换计划视为偏离，有进展前算 detour |
| 多路线 | 分支选择是核心交互之一 | 以目标和任务为主 | 路线卡片（成本区间/风险/可逆性/证伪信号/验证方式）+ 选路事件 + git 分支保留 WIP（`goalnav/<goal>/<route>`） |
| 回放 / 审计 | 面向当时的交互状态 | 当前状态视图 | `replay --at n` 前缀重放与当时 state 一致（测试）；`report` 事实型 markdown；JSONL / OTLP 导出 |
| 校准 | 无 | 无 | `prediction` / `outcome` 事件 + Brier / 可靠性分桶（`calibrate`） |
| 宿主接入 | 有自己的运行形态 | CLI + skills 包 | 核心零宿主依赖：CLI、MCP server（10 工具）、DSH 面板插件、Claude Code 模板 + hook 上下文 |
| 适合谁 | 想让人把关每步执行的团队 | 重度用 coding agent、要仓库内自维护目标图的团队 | 想让长时程 agent 的「进度可信、偏离可发现」可度量、可导出、可审计的团队 |

## 同任务上各自会怎么跑

1. **Overture**：先产出计划并逐节点审批；人（或 agent 通过它）在节点上补上下文、选分支；执行中节点逐个点亮，方向是否正确由人看。适合「审批 + 点亮」。
2. **vibe-map**：在仓库里维护 goal/task 图，agent 用 `vmap` 命令更新状态；`audit` 检查每个 goal 是否有测试/文档支撑，HTML 实时回答「现在到哪、下一步、下一版会破坏什么」。适合「目标图 + 防回退」。
3. **GoalNav**：`init` 写目标契约 → `plan import` 校验 DAG、选路线 → 每个 `claim` 带证据，`verify` 校验；`check` 每次回答「继续 / 绕路 / 偏航 / 信息不足」，并给出规则 id 与证据引用；偏离可 `replan`、可 `replay`、可 `report` / 导出。适合「方向 + 证据」。

三者不互斥：Overture 的审批、vibe-map 的仓库内自维护、GoalNav 的证据与方向判定可以叠加；GoalNav 视图是只读的，不负责编排或驱动 agent 执行。

## 链接

- Overture：<https://github.com/SixHq/Overture>（npm `overture-mcp`，细节见 [comparison-overture.md](comparison-overture.md)）
- vibe-map：<https://github.com/xnoetic/vibe-map> · <https://mooncakes.io/docs/eanzhao/vibe-map@0.5.2> · <https://skills.rest/skill/vibe-map>
- GoalNav 实测证据：[../README.md](../README.md)、[../evals/report.md](../evals/report.md)、[export.md](export.md)
