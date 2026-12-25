# ADR-001：技术栈与仓库形态

- 状态：已接受
- 日期：2026-12-25
- 决策人：goalnav 项目

## 背景

GoalNav 是一个单机、单人使用、数据量小（单会话几百到几千条事件）的本地优先工具。
它需要：运行时校验用户/agent 提交的 JSON、DAG 自动布局、离线单文件 HTML 视图、可重放的确定性核心。
市面上的可观测/工作流产品要么绑定框架，要么需要服务端与数据库；对 W1 来说都是负担。

## 决策

采用 **Node 24 ESM JavaScript + JSDoc 类型 + zod + @dagrejs/dagre + node:test**，零构建、无打包器、无 TypeScript、无框架。

- 运行时 Node 24：原生 ESM、`node:test`、`node:util.parseArgs`、`node:crypto`、`node:http` 足够覆盖 W1–W2。
- 零构建：不引入 tsc / eslint / bundler，源码即可运行，降低调试与发布成本，也与本机 DSH 插件运行环境一致。
- `zod`：JSON 运行期校验，错误可结构化到 path。
- `@dagrejs/dagre`：只负责 DAG 自动布局（`rankdir: BT`），不引入 React Flow / Cytoscape / Mermaid。
- 视图：手写单文件 HTML + 内联 CSS + 原生 JS + SVG，无 CDN、无外部请求、离线可开。
- 存储：文件系统 `.goalnav/`，`events.jsonl` append-only，`state.json` 可重建；不引入数据库。
- 测试：`node:test` + `node:assert/strict`，CLI 测试用 `spawnSync(process.execPath, …)`，路径全部用 `path.join`。
- 发布：npm 包 `goalnav`（`bin` 指向 `src/cli.js`），MIT 许可。

## 被否决的替代方案

| 方案 | 否决原因 |
|---|---|
| TypeScript + 打包器 | W1 无发布体积与类型发布需求；增加构建步骤与工具链成本 |
| React / React Flow / Cytoscape | 交互只有"点亮 + 点击看证据"；需要构建、体积大、离线不友好 |
| SQLite / Postgres | 数据量小；文件 + JSONL 天然可 diff、可重放、零运维 |
| 云服务 / SaaS | 违反本地优先原则（P5），隐私与离线不可控 |

## 后果

- 正面：`pnpm install && node src/cli.js --help` 即可启动；核心函数可脱离 CLI 单独测试。
- 负面：没有静态类型检查，靠 JSDoc + zod + 测试兜底；后续若代码规模明显增长，再评估 `tsc --checkJs`。

## 版本锁定

- Node：`>=24`（`engines` 字段声明）。
- 依赖：`zod ^3.25.76`、`@dagrejs/dagre ^1.1.8`（以 `pnpm-lock.yaml` 为准）。
