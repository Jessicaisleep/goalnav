# dsh-goalnav

DeepSeek Harness 的 GoalNav 薄壳：六个 Agent 工具 + 一个只读设置面板。

- 工具：`goalnav_init` / `goalnav_submit_plan` / `goalnav_claim` / `goalnav_observe` / `goalnav_status` / `goalnav_next`
- 面板：设置 → GoalNav 导航仪，输入项目根目录，5 秒轮询 `/goalnav/summary`
- 路由：`GET /goalnav/summary?root=...`（同源校验，只读 JSON）

详细说明见 [docs/DETAIL.md](docs/DETAIL.md)。

安装：DSH → Plugins → Add plugin → 选择本目录（本地链接安装；依赖上游 goalnav 仓库的 `src/core/session.js`）。
