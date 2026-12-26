# dsh-goalnav

DeepSeek Harness 的 GoalNav 插件：10 个 Agent 工具 + 设置页进度面板 + 可编辑右侧栏拓扑（团队成员、可点击的大肥鱼桌宠、路线交接）。

- 工具：`goalnav_init` / `goalnav_submit_plan` / `goalnav_claim` / `goalnav_observe` / `goalnav_status` / `goalnav_next` / `goalnav_approve` / `goalnav_accept` / `goalnav_select_route` / `goalnav_handoff`
- 右侧栏「GoalNav 导航仪」：计划拓扑的查看与手工编辑（加节点/加边/删边/反向/改标题/撤销），节点与路线的审批、验收状态，失败倒查链；每个活动节点旁有一只大肥鱼，点鱼打开对应的子智能体会话，异常中断的会话用红框和提示标出。
- 设置 → GoalNav 导航仪：输入项目根目录，查看目标进度、方向告警与下一步。
- 路由：`GET /goalnav/summary?root=...`、`POST /goalnav/plan`、`POST /goalnav/approve`、`POST /goalnav/accept`（同源校验，JSON）。

## 安装

- **插件市场 / npm**：`dsh-goalnav` 已发布到 npm。装好后在 DSH 的插件页启用；本包会一并安装 `goalnav` 依赖作为核心逻辑。
- **本地链接（仓库内开发）**：DSH → Plugins → Add plugin → 选择本目录（`src/adapters/dsh`）。此时走相对路径加载 `../../core/session.js`。

## 要求

- DSH：`>=0.2.1-rc.1 <0.4.0-0`（在 0.3.0-rc.5 上验证）
- Node：`>=22`（核心包 goalnav 要求 `>=24`）

## 用法

1. 在目标项目里初始化：`goalnav_init`（可带 plan）或直接用 CLI `goalnav init`。
2. 典型循环：`goalnav_submit_plan`（审批通过前 `claim` 会被拒）→ `goalnav_next` → 干活 → `goalnav_claim`（附证据）→ 有需要就 `goalnav_accept` / `goalnav_observe` / `goalnav_select_route` / `goalnav_handoff` → `goalnav_status`。
3. 右侧栏打开「GoalNav 导航仪」：选择当前会话目录（含 `.goalnav/`），即可看到拓扑、路线、团队成员和审批/验收横幅；点大肥鱼跳到对应子智能体会话；用工具栏按钮编辑计划节点与连线。
4. 插件市场详情页的预览图见 [docs/DETAIL.md](docs/DETAIL.md)（中文版 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)）。

## 数据与限制

- 数据只读写目标项目里的 `.goalnav/` 目录；插件不向任何外部服务发送项目内容。
- 完整说明见 [docs/DETAIL.md](docs/DETAIL.md)。
