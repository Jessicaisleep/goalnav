# GoalNav

给长时程 AI agent 的 **GPS 导航仪**：锚定目标的 DAG 计划 + 绑定可校验证据的进度 + 离线单文件 HTML 视图。  
（Goal-anchored DAG · evidence-bound progress · offline HTML view）

> 当前状态：**v0.0.1，未发布 npm**（W4 再发）。W1 只做最小闭环：`init → plan import → claim → verify → open`。

## 安装

需要 Node.js ≥ 24 与 pnpm。

```bash
pnpm install
node src/cli.js --help        # 或 pnpm exec goalnav --help
```

首次使用（Windows / Linux 均可）：

```bash
node src/cli.js init --file examples/demo-cli-json/goal.json
node src/cli.js plan import examples/demo-cli-json/plan.v1.json
node src/cli.js claim --node n1 --text "读了 src/cli.js" \
  --evidence '{"kind":"file","path":"src/cli.js"}'
node src/cli.js verify
node src/cli.js open --no-open        # 生成 .goalnav/view.html
```

> `--evidence` 是 JSON，会按当前目录解析文件路径并记录 sha256 快照；`claim` 的文本、证据都进事件日志。

## 5 条命令（+ 2 个辅助）

| 命令 | 作用 |
| --- | --- |
| `init [--file goal.json \| --goal <json>] [--force]` | 写 `.goalnav/goal.json`（已有则拒绝，除非 `--force`） |
| `plan import <plan.json>` / `plan validate <plan.json> [--goal <id>]` | 校验并导入 DAG 计划（环 / 悬挂边 / 重复 id / 未知标准 → 退出码 2） |
| `claim --node <id> --text <text> --evidence <json> [--evidence …] [--route <id>] [--actor agent\|human]` | 追加一条进度声明，证据可多选 |
| `verify [--strict]` | 重新校验全部证据，写 `.goalnav/state.json`；`--strict` 有 drift 时退出码 4 |
| `open [--out <path>] [--no-open] [--now <iso>]` | 生成并打开离线 HTML 视图（默认 `.goalnav/view.html`） |
| `status [--json] [--now <iso>]` | 打印文／JSON 进度摘要、标准覆盖、告警 |
| `plan validate` | 只校验计划不落盘 |

**退出码**：`0` 成功 · `1` 一般错误/用法错误 · `2` 计划或证据非法 · `4` `verify --strict` 发现 drift（stale / off-plan 声明）。

### 证据种类

| kind | 字段 | 校验方式 | 状态 |
| --- | --- | --- | --- |
| `file` / `artifact` | `path`（必填）、`sha256`（可选） | 文件存在且为普通文件；带 sha256 时比对快照，变了 → `stale` | `verified` / `stale` / `invalid` |
| `git` | `commit`（必填，任意 rev）、`path`（可选） | `git rev-parse` 出提交；带 path 时 `git cat-file -e <commit>:<path>` | `verified` / `invalid` |
| `test` | `cmd`、`exit`（整数） | 记录命令与退出码，**不重跑**；exit 0 → `recorded`，非 0 → `invalid` | `recorded` / `invalid` |

**声明状态**（一个节点可有多条声明，取最差）：  
`verified`（有 verified 证据）> `linked`（只有 recorded）> `unverified`（无证据）· `stale`（证据失效）· `invalid`（证据无效）。  
**节点状态**：`done`（证据 verified；`start` 恒 done）· `active` · `pending` · `stale` · `failed`。  
**目标状态**：所有 required 成功标准被 verified 覆盖才 `done`。

## 视图说明

`open` 生成**单文件离线 HTML**：`@dagrejs/dagre` 在 Node 端算好布局（`rankdir: BT`，起点在下、目标在上），页面内联 CSS + 原生 JS + SVG，无 CDN、无外部请求。

- 节点色：pending `#9ca3af` · active `#f59e0b` · done `#10b981` · failed `#ef4444` · stale `#f97316`（虚线描边）；目标节点粗描边；决策 `◇`、里程碑 `⚑`。
- 顶部摘要：goal.statement、计划版本、`done/total`、标准覆盖 `covered/required`、生成时间。
- 点击（或 Tab 聚焦 + 回车）节点 → 右侧栏显示标题、成功标准、claims（状态/文本/时间/证据状态与路径/commit），`#<nodeId>` 可作为链接直达。
- 计划外声明、校验告警以告警条列出。

## 设计原则（3 行）

1. **目标不可篡改**：`goal.json` 是目标契约（statement / 成功标准 / 约束 / 预算），只读；改目标必须走显式流程（W3 判定器），不能悄悄改。
2. **进度必须绑定可校验证据**：没有证据的声明只能让节点进入 `active`，不会变成 `done`；证据失效会回退 `stale`。
3. **一切派生可重算**：`events.jsonl` 是唯一事实来源；`state.json`、视图、判定与告警全部由事件 + 计划 + 目标重算得到。

## 文档

- [项目总体规划](项目总体规划.md)
- [架构设计](架构设计.md)（含 ADR 索引在 [docs/ADR-001-stack.md](docs/ADR-001-stack.md)、[ADR-002-dag-events.md](docs/ADR-002-dag-events.md)、[ADR-003-evidence-bound.md](docs/ADR-003-evidence-bound.md)、[ADR-004-reuse.md](docs/ADR-004-reuse.md)）
- [周计划](周计划.md) · [第一周任务](第一周任务.md) · [开发日志](docs/log.md)

## 开发

```bash
node --test              # 单元 + 端到端（53 个用例）
node scripts/smoke.mjs   # 端到端冒烟：init → plan import → claim → verify → open
```

demo 数据在 `examples/demo-cli-json/`（7 节点 DAG，`--json` 输出任务）。

## 许可

MIT
