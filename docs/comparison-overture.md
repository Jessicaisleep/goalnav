# GoalNav vs Overture：同任务对照（审批 + 点亮 vs 方向 + 证据）

> 采集日期：2026-12-25。Overture 侧信息来自其 GitHub 仓库 https://github.com/SixHq/Overture 与 npm 包 `overture-mcp`（0.1.x，2026-02/03 版本）公开 README；未在本机实际运行 Overture，以下对照只引用其文档声明的能力。

## 同任务场景

任务：*给 demo CLI 增加 `--json` 输出，且不破坏现有文本输出。*

| 阶段 | Overture | GoalNav |
| --- | --- | --- |
| 计划 | Agent 规划阶段被拦截，计划渲染为交互式流程图（React Flow + Dagre），可点节点、附加文件/API key/说明、比较分支 | `goalnav plan import`（或 MCP `goalnav_submit_plan`）校验 DAG（环、悬挂边、重复 id、未知 criteria）后落盘为不可变 `plan.vN.json` |
| 审批 | 浏览器里点 "Approve & Execute"，审批通过前不写代码 | `goalnav approve` 由人签核最新计划版本（sha256 + 版本绑定），未批准计划在状态中标记 `plan_approved:false` |
| 执行进度 | 节点实时"点亮"：pending 灰 → active 黄（脉冲）→ done 绿 / failed 红；可暂停、恢复、重跑节点、运行中修改计划 | Agent 提交 `goalnav_claim`（带证据指针）；状态由事件重放确定性地派生为 pending / active / done / stale / failed |
| 进度可信度 | 以执行器回报的节点状态为准（谁执行、谁点亮） | 证据绑定：file / artifact（sha256 快照）、git（commit 全 sha）、test（命令 + 观察到的 exit）；证据失效 → 节点标 `stale`，不算完成 |
| 偏航 / 方向 | 以计划分支与实时节点为主，主要帮助人"看与控" | 确定性方向判定（rules-v0）：advance / detour / drift / uncertain，含窗口、规则 id、理由与建议；off-plan 事件归集为漂移告警 |
| 审计与回放 | 流程图实时状态；文档未强调事件日志重放 | `events.jsonl` 只追加事件日志，`goalnav replay --at k` 按事件序号重建第 k 步状态，固定 `--now` 时字节级确定 |
| 界面 | 交互式 React Flow 规划/执行画布，localhost:3031，支持拖拽、缩放、插入节点 | 离线单文件 HTML（SVG + Dagre 自上而下布局），点节点看证据与声明；只读，无拖拽/编辑 |
| 宿主接入 | MCP server（`overture-mcp`），适用于 Claude Code / Cursor / Cline 等 | MCP stdio server（6 个工具）；DSH 宿主薄壳（工具 + 只读设置面板）；Claude Code `.mcp.json` / `hooks.json` 模板 |
| 自带度量 | 文档未给出判定精度口径 | `evals/` 种子评测：43 个标注点，rules-v0 precision 100% / recall 100% / 误停 0%（2026-12-25 结果，仅种子集）；B1 基线 precision 20% / recall 60% / 误停 72.7% |

## 定位差异（一句话）

- **Overture** 强在**计划的人机交互与实时控制**：审批前可视化、逐节点补上下文、选分支、执行中暂停/改计划、节点点亮。
- **GoalNav** 强在**进度证据与方向判定**：每个完成声明绑证据并可复核、证据失效自动降级、事件日志可确定性回放、偏航/停滞由规则给出可解释判定并带评测指标。
- 两者不互斥：Overture 回答"我批的计划现在执行到哪、让我能控"；GoalNav 回答"声明的进度是否可信、是否偏离目标、该继续还是纠偏"。

## GoalNav 当前的边界（不夸大）

- 视图只读：不能像 Overture 那样拖拽、插入节点、暂停/恢复执行；没有编排器。
- 没有"运行中改计划"的交互式编辑：改计划走 `plan import` 生成新版本（vN+1），旧版本的审批不继承。
- 评测数字仅来自 10 个种子的 43 个标注点，不是大规模真实任务统计。
- Overture 的对照只基于公开 README/文档，没有跑同机 A/B。

## 来源

- https://github.com/SixHq/Overture （README：See the plan before the code. Approve it. Then watch it execute.）
- https://www.npmjs.com/package/overture-mcp
- 本仓库 `evals/README.md`、`evals/results.json`（采集 2026-12-25）
