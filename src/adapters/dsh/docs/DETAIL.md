# GoalNav 导航仪

把 GoalNav 接到 DeepSeek Harness：Agent 用六个工具维护目标、计划、证据与进度，设置页里有一个只读的实时面板。

## 它做什么

- **Agent 工具**（宿主注入 `tools`）：
  | 工具 | 作用 |
  | --- | --- |
  | `goalnav_init` | 初始化项目：写 goal（可带 plan）到 `.goalnav/`，派生状态 |
  | `goalnav_submit_plan` | 提交新版本计划（环 / 悬挂边 / 未知 criteria 校验） |
  | `goalnav_claim` | 对某个节点提交带证据的进度声明（file / artifact / git / test） |
  | `goalnav_observe` | 追加观察 / 死路 / 测试复跑结果等非 claim 轨迹 |
  | `goalnav_status` | 只读状态摘要：进度、节点分组、drift、方向判定 |
  | `goalnav_next` | 返回可做的下一步节点；无计划时会提示先提交计划 |
- **设置面板**（`settings.section`，标签「GoalNav 导航仪」）：输入项目根目录后每 5 秒轮询 `GET /goalnav/summary`，展示目标、成功标准覆盖、计划版本、节点五态、漂移告警、方向判定和下一步。
- **只读路由**：`GET /goalnav/summary?root=...`，同源校验，只返回 JSON。

## 怎么用

1. 本 bundle 依赖 goalnav 仓库源码（`src/core/session.js` 与 zod 依赖），以**本地目录**方式安装：
   DSH → Plugins → Add plugin → 选择本目录 `src/adapters/dsh`（或使用 `plugin_manager` 的 `install_bundle`，`installTarget.spec` 指向该目录）。
2. 工具参数 `root` 传 GoalNav 项目根目录（含 `.goalnav` 的那个目录）；缺省依次取执行上下文 cwd、`GOALNAV_ROOT`、进程 cwd。设置面板里对应的根目录输入框走 `localStorage` 记忆。
3. 典型循环：`goalnav_init` → `goalnav_next` → 做节点 → `goalnav_claim`（附证据）→ `goalnav_observe`（可选）→ `goalnav_status`。
4. 面板里填同一个项目根目录，即可看到进度、drift 与方向判定。

## 限制

- 薄壳是**本地链接安装**的前提：以 npm 包发布后，相对导入 `../../core/session.js` 会解析不到仓库外文件；独立发布时需把共享层一起打包。
- 面板只读；写操作走工具或 CLI。
- DSH 版本要求：`>=0.2.1-rc.1 <0.4.0-0`。
