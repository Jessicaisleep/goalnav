# ADR-004：复用、借鉴与原创的边界

- 状态：已接受
- 日期：2026-12-25
- 决策人：goalnav 项目

## 背景

"目标锚定 + 证据链 + 方向判定 + 路线决策"这个组合没有人做完过，但每个单项附近都有现成项目。
需要明确：哪些直接依赖、哪些只借鉴形态、哪些必须自研，避免陷入"重造轮子"或"复制别人的产品"。

## 决策

### 直接复用（只调用，不改上游源码）

- Node 24 内置：`node:test`、`node:util`、`node:crypto`、`node:fs`、`node:child_process`。
- `zod`（MIT）：goal / plan / event 的运行期校验。
- `@dagrejs/dagre`（MIT）：DAG 布局，仅配置为 `rankdir: BT` + `nodesep 32` + `ranksep 56`。
- 系统 `git` CLI：只读调用 `rev-parse` / `cat-file` 做证据校验；W5 起用于路线分支。
- （W4）`@modelcontextprotocol/sdk`（MIT）与 DSH 插件运行时。

### 只借鉴，不复制代码

| 项目 | 借鉴什么 | 不做什么 | 理由 |
|---|---|---|---|
| [Overture](https://github.com/SixHq/Overture) | "计划图 → 审批 → 点亮"的交互形态 | 不 fork、不依赖 | 定位是审批+执行监视，MIT 许可但我们要的是判定层；只做对照基线 |
| [vibe-map](https://github.com/xnoetic/vibe-map) | `.vmap` + 单文件 HTML、agent 维护 DAG 的形态 | 不复制代码 | 许可证未核实；只借鉴形态 |
| Progress Ledger 论文 | "证据指针 + 时间戳 + 验证状态 + 未解决风险"的协议思想 | 不照搬论文数据结构 | 改为我们的 JSON 事件 schema |
| embedding 距离（dsh-goal-ledger 思路） | 作为 B1 基线参与评测 | 不当判定器 | 词近答错、长技术任务天然漂移；只可排序 |
| 纯 LLM judge（agent-goal-compass 思路） | 作为 B2 可选基线 | 不当唯一判定 | 小样本误停 3/7、不可复现 |
| Dhruva | "回滚保留知识"思想 | 不复制 | 只作 W5–W7 的对照 |
| AIES 2025 / ProgressBench | 评测任务/干扰的设置思路 | 不下载或复制其数据 | 自建 10–20 个 fixture 与标注 |

### 必须原创

目标锚定（goal charter）、计划 DAG 模型与校验、统一事件模型、证据绑定状态机、
四态方向判定与归因、路线模型与切换、分支卡片与预测校准、回放、离线 HTML 渲染器、
评测集与指标脚本、agent 协作协议（AGENTS 片段）。这些是产品本身，没有可替代的现成实现。

### 明确不做

- 不自研 git（只调 CLI）、不自研 LLM（W1–W3 核心不联网、不调用 LLM）。
- 不用 embedding 当判定器；不用纯 LLM judge 当唯一判定。
- 不把 LangGraph Studio / rlmflow / AIPOM 当内核。

## 后果

- 依赖极少（W1 仅 zod + dagre），安装快、审计面小。
- 形态借鉴有明确来源记录，避免许可证风险。
- 原创部分集中在 `src/core/*`、`src/view/*`、`evals/*`，边界与架构设计一致。
