# GoalNav

给长时程 AI agent 的 **GPS 导航仪**：锚定目标的 DAG 计划 + 绑定可校验证据的进度 + 离线单文件 HTML 视图。  
（Goal-anchored DAG · evidence-bound progress · offline HTML view）

> 当前状态：**v0.2.0 / M3**（W6：可达性与归因、重规划、预测与 Brier 校准；W7：回放、报告、导出与视图时间线；叠加 W5 多路线与分支后果）。
> W4 加了 MCP server + DSH 薄壳 + Claude Code 模板 + 5 次 dogfood + npm 发布；W3 的方向判定（rules-v0 + 种子集评测）仍在。

## 安装

需要 Node.js ≥ 24 与 pnpm。发布后可直接 `npx -y goalnav ...` 或 `npm i -g goalnav`。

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

事件流与实时视图（W2）：

```bash
node src/cli.js observe --node n1 --kind reading --summary "读了 src/cli.js"   # 只点亮，不完成
node src/cli.js approve                                                       # 人类批准当前计划
node src/cli.js serve --port 3199                                             # http://127.0.0.1:3199/
node src/cli.js replay --at 5 --json                                          # 重放第 5 条事件后的状态
node src/cli.js verify --rerun --strict                                       # 重跑 test 证据，drift 退出 4
```

回放、报告与导出（W7）：

```bash
node src/cli.js replay --at 14 --out view.html      # 第 14 条事件后的离线 HTML（含判定时间线）
node src/cli.js report --out report.md              # 事实型 markdown（--json 可机器读）
node src/cli.js export --out run.jsonl              # JSONL 账本（goalnav.export/1）
node src/cli.js export --format otel --out run.otel.json   # OTLP/JSON trace
```

方向判定与评测（W3）：

```bash
node src/cli.js check                       # 打印方向判定（要机器可读加 --json）
node src/cli.js check --json --at 5 --window 10
node src/cli.js check --strict              # 判 drift 时退出码 4
pnpm run eval                               # 重建后的种子集评测，过不了硬门禁就退出 1
```

## 接入真实 coding agent（MCP / DSH / Claude Code）

**MCP server（stdio）**：`goalnav mcp`（或 `npx -y goalnav mcp`）暴露 10 个工具：
`goalnav_init` / `goalnav_submit_plan` / `goalnav_replan` / `goalnav_claim` / `goalnav_observe` / `goalnav_predict` / `goalnav_outcome` / `goalnav_calibrate` / `goalnav_status` / `goalnav_next`。
每个工具都接受可选 `root`（缺省为 server cwd 或 `GOALNAV_ROOT`）。

```json
{
  "mcpServers": {
    "goalnav": { "command": "npx", "args": ["-y", "goalnav", "mcp"] }
  }
}
```

- **Claude Code**：模板见 [src/adapters/claude-code/README.md](src/adapters/claude-code/README.md)（`.mcp.json` + `hooks.json` 的 SessionStart 注入 `goalnav hook context`）+ [docs/AGENTS.snippet.md](docs/AGENTS.snippet.md)。
- **DeepSeek Harness**：本地插件薄壳 [src/adapters/dsh](src/adapters/dsh/)（`dsh-goalnav`）：6 个 Agent 工具 + 设置页只读面板（`settings.section`，5s 轮询 `/goalnav/summary`）。以本地目录方式安装（Plugins → Add plugin 选 `src/adapters/dsh`）。
- **触发式上下文**：`goalnav hook context [--root <dir>]` 打印当前目标/进度/下一步/方向判定，供 SessionStart hook 注入；未初始化时静默退出 0。

**Dogfood**：5 次真实 MCP 运行记录见 [docs/dogfood.md](docs/dogfood.md)（4 真实任务 + 1 受控偏航，advance ×4 + detour→advance ×1）；与 Overture 的同任务对照见 [docs/comparison-overture.md](docs/comparison-overture.md)。

## 命令

| 命令 | 作用 |
| --- | --- |
| `init [--file goal.json \| --goal <json>] [--force]` | 写 `.goalnav/goal.json`（已有则拒绝，除非 `--force`） |
| `plan import <plan.json>` / `plan validate <plan.json> [--goal <id>]` | 校验并导入 DAG 计划（环 / 悬挂边 / 重复 id / 未知标准 → 退出码 2） |
| `plan route --out <file>` / `--file <routes.json>` / `--llm <endpoint>` | 产出 2–3 条候选路线骨架并填卡片模板；校验并登记宿主 agent 写的路线（`route.add`，不改计划版本）；可选 OpenAI 兼容端点代拟 |
| `route add --file <route.json>` 或 `--id --name --nodes n1,n2 --card <json>` | 追加一条带完整卡片的候选路线（`route.add`） |
| `route list [--json]` | 列出全部候选路线、卡片与当前选中路线（未选时默认第一条） |
| `route select <routeId> [--actor <a>] [--skip-git]` | 选路（`route.select`）；在 git 仓库里自动 `git checkout -b goalnav/<goal>/<route>`，有未提交改动先做 WIP 提交；`.goalnav` 被 git 跟踪时拒绝 |
| `claim --node <id> --text <text> [--evidence <json> …] [--route <id>] [--actor agent\|human] [--id <id>]` | 追加一条进度声明，证据可多选 |
| `observe [--node <id>] [--kind <kind>] --summary <text> [--data <json>] [--actor <a>] [--id <id>]` | 追加一条观察（`observation`）；无/未知节点进 off-plan；只让节点 active |
| `anchor --node <id> --commit <rev> [--note <text>] [--actor <a>] [--id <id>]` | 把节点锚定到一次 git 提交（`anchor`）；未知 commit 退出 2 |
| `approve [--version <n>]` | 记录人类对最新（或指定）计划版本的批准（`plan.approve`，绑定计划 sha256）；幂等 |
| `verify [--strict] [--rerun] [--timeout <ms>]` | 重新校验全部证据，写 `.goalnav/state.json`；`--strict` 有 drift 时退出码 4；`--rerun` 重跑 `test` 证据（不影响 state.json 的纯投影） |
| `replay --at <n> [--json] [--now <iso>] [--out <file>]` | 重放前 n+1 条事件后的状态（0-based，含第 n 条），不落盘；`--out` 写出带判定时间线的离线 HTML |
| `report [--at <n>] [--json] [--now <iso>] [--out <file>]` | 事实型 markdown 报告：目标、进度与覆盖、判定时间线、证据、校准、未解决风险 |
| `export [--format jsonl\|otel] [--at <n>] [--now <iso>] [--out <file>]` | 导出 JSONL 账本（`goalnav.export/1`）或 OTLP/JSON trace；规范与桥接见 [docs/export.md](docs/export.md) |
| `serve [--port <n>] [--host <h>] [--now <iso>]` | 本地只读 HTTP 视图（默认 `127.0.0.1:3199`）；`GET /` 现场派生 HTML，`GET /version` 指纹；页面每 2s 轮询自动刷新 |
| `check [--json] [--strict] [--at <n>] [--window <n>] [--now <iso>]` | 方向判定（rules-v0）：`advance` / `detour` / `drift` / `uncertain`；只读，不改事件流；`--strict` 判 drift 时退出码 4 |
| `replan <plan.json> [--reason <text>] [--actor <a>]` | 导入重规划后的新版本：写 `plan.vN.json`（旧版本保留）、追加 `replan` 事件，返回与上一版的 diff 摘要 |
| `diff [--from <n>] [--to <n>] [--json]` | 比较两个已存计划版本的结构差异（节点/边/路线增删改） |
| `predict --route <id> --p <0..1> [--cost <json>] [--validation <text>] [--id <id>]` | 记录路线成功概率预测（`prediction`，可带成本区间与验证方式） |
| `outcome --route <id> --success true\|false [--prediction-id <id>] [--id <id>]` | 记录路线实际结果（`outcome`），与预测配对用于校准 |
| `calibrate [--json]` | 输出预测校准：Brier 分数、可靠性分桶、按路线统计（未配对预测/结果单独计数） |
| `open [--out <path>] [--no-open] [--now <iso>]` | 生成并打开离线 HTML 视图（默认 `.goalnav/view.html`） |
| `mcp` | 启动 stdio MCP server（`goalnav_init` / `goalnav_submit_plan` / `goalnav_replan` / `goalnav_claim` / `goalnav_observe` / `goalnav_predict` / `goalnav_outcome` / `goalnav_calibrate` / `goalnav_status` / `goalnav_next`）；可选 `--root <dir>` |
| `hook context [--root <dir>]` | 为 SessionStart hook 打印当前目标/进度/下一步/方向上下文；未初始化时静默退出 0 |
| `status [--json] [--now <iso>]` | 打印文／JSON 进度摘要、标准覆盖、告警 |
| `plan validate` | 只校验计划不落盘 |

**退出码**：`0` 成功 · `1` 一般错误/用法错误 · `2` 计划或证据非法 · `4` `verify --strict` 发现 drift（stale / off-plan 声明），或 `check --strict` 判 drift。

### 方向判定（rules-v0）

`check` 只看 `--at` 前缀内的事件（默认最后一条）与窗口，不落盘、不写事件，同输入结果一致。规则按固定优先级：

| 规则 | 触发 | 判定 |
| --- | --- | --- |
| R1 | `goal.json` 与最后一条人类 `goal.update` 的 sha256 不符 | `drift(goal_substitution)` |
| R2 | 窗口内 claim 的 file 证据路径命中约束 `check: {kind:"forbidden_path", glob}` | `drift(constraint_violation)` |
| R3 | 偏离主线：换计划（`plan.import` 版本递增）、off-plan 节点、非主路由 | 未见进展 → `detour(replan\|offplan)`；连续无进展 ≥ `N_stalled` → `drift(stalled)` |
| R4 | 窗口内覆盖标准或完成节点数增加 | `advance(coverage)` |
| R5 | 末尾连续 ≥ `N_unverified` 条无有效证据的 claim 且窗口无进展 | `drift(no_evidence_progress)` |
| R6 | 当前 claim 证据为 `invalid` / `stale` | `uncertain(evidence_contradiction)` |
| R7 | 其他 | `uncertain(insufficient)` |

默认 `N_unverified=3`、`N_stalled=3`；每条 verdict 都带 `rule_ids` 与 `evidence_refs`。换计划后（replan）进展从新计划起算。

**评测**：`evals/` 有 10 题 / 43 标注点种子集、标注指南与报告。[evals/report.md](evals/report.md) 记录实测：
rules-v0 precision 100%（10/10）、recall 100%（10/10）、误停 0%（0/33）、uncertain 2.33%（1/43）；
B1（字符三元组余弦，阈值 0.2）precision 20%、recall 60%、误停 72.73%（24/33）。样本小且非独立标注，不外推。

### 多路线与路线卡片（W5）

1. `goalnav plan route --out routes.json`：为当前计划枚举 2–3 条 start→goal 候选骨架（`card: null`）并写卡片字段模板。
2. 由宿主 agent 填写每条的 `card`：`expected_evidence`、`cost.{steps,tokens,time}.{min,max}`、`risk`、`reversibility`（easy/moderate/hard）、`falsification`、`validation`。
3. `goalnav plan route --file routes.json`：要求 2–3 条、卡片完整、节点存在且首尾可达 start/goal，校验通过后逐条写 `route.add` 事件（计划版本不变；旧计划里的无卡片路线按 legacy 兼容）。
4. `goalnav route select <id>`：写 `route.select` 并（在 git 仓库中）切到 `goalnav/<goalId>/<routeId>` 分支；工作区不干净先做 WIP 提交保留全部改动；`.goalnav` 必须未被 git 跟踪（否则拒绝并提示 `git rm -r --cached .goalnav`）。
5. 路线选择是事件流的一部分：`state.selected_route` 派生、视图高亮当前路线、`check` 的 R3 按选中（或默认第一条）路线判偏离。

### 可达性、归因与校准（W6）

- **可达性**：`check` 先用 BFS 求当前节点到 goal 的最短路径；不可达时触发 `R2r route_infeasible`，`attribution: "route"`、`suggestion: "switch_route"`，不判成 agent drift；verdict 附带 `route_reachability`（路径 / 剩余成本区间，`estimated: true`，不参与硬阈值）。
- **路线级失败**：选中路线累计失败达到阈值 → `route_infeasible`（归因 route，不是 agent）。
- **重规划**：`goalnav replan plan.v2.json --reason "..."` 写入新版本并追加 `replan` 事件，旧 `plan.v1.json` 保留；`goalnav diff --from 1 --to 2` 看结构差异；MCP 用 `goalnav_replan`。
- **预测与校准**：`goalnav predict --route main --p 0.75 --validation "node --test"` → 执行后 `goalnav outcome --route main --success true` → `goalnav calibrate --json` 输出 Brier 与可靠性分桶（按预测 id 或同路线最近未配对预测配对）。
- **fixture**：`examples/w6-fixture`（不可达 dead 分支 → route 归因）；`examples/w6-replan-demo`（replan 保留旧版本 + 5 条预测/结果，Brier 0.092）。

### 证据种类

| kind | 字段 | 校验方式 | 状态 |
| --- | --- | --- | --- |
| `file` / `artifact` | `path`（必填）、`sha256`（可选） | 文件存在且为普通文件；带 sha256 时比对快照，变了 → `stale` | `verified` / `stale` / `invalid` |
| `git` | `commit`（必填，任意 rev）、`path`（可选） | `git rev-parse` 出提交；带 path 时 `git cat-file -e <commit>:<path>` | `verified` / `invalid` |
| `test` | `cmd`、`exit`（整数） | 默认只记录不重跑：exit 0 → `recorded`，非 0 → `invalid`；`verify --rerun` 重跑命令：exit 0 → `verified`，非 0 → `invalid` | `recorded` / `invalid` / `verified`(rerun) |

**声明状态**（一个节点可有多条声明，取最差）：  
`verified`（有 verified 证据）> `linked`（只有 recorded）> `unverified`（无证据）· `stale`（证据失效）· `invalid`（证据无效）。  
**节点状态**：`done`（证据 verified；`start` 恒 done）· `active` · `pending` · `stale` · `failed`。  
**目标状态**：所有 required 成功标准被 verified 覆盖才 `done`。

## 视图说明

`open` 生成**单文件离线 HTML**：`@dagrejs/dagre` 在 Node 端算好布局（`rankdir: BT`，起点在下、目标在上），页面内联 CSS + 原生 JS + SVG，无 CDN、无外部请求。

- 节点色：pending `#9ca3af` · active `#f59e0b` · done `#10b981` · failed `#ef4444` · stale `#f97316`（虚线描边）；目标节点粗描边；决策 `◇`、里程碑 `⚑`。
- 顶部摘要：goal.statement、计划版本、`done/total`、标准覆盖 `covered/required`、生成时间。
- 点击（或 Tab 聚焦 + 回车）节点 → 右侧栏显示标题、成功标准、claims（状态/文本/时间/证据状态与路径/commit），`#<nodeId>` 可作为链接直达。
- 侧栏同时列出该节点的观察（`observation`）与锚定（`anchor`）记录；计划已获人类批准时页头显示「已批准」。
- 侧栏列出候选路线与卡片：默认显示成本、可逆性、证伪三项，`<details>` 展开预期证据 / 风险 / 验证；选中路线在图中加粗描边，节点面板显示「所在路线」。
- 计划外声明、校验告警以告警条列出；`offplan_counts` 在摘要与告警条中单独计数。
- 实时模式：`open` 产物是纯离线快照；`serve` 每次请求现场派生并注入 `/version` 轮询，文件不变时安静。
- 证据抽屉与判定时间线（W7）：页头「收起/展开面板」切换右侧栏；页头 `证据失效 N` 药丸统计 stale claim + stale 节点；侧栏底部列出每个事件的判定（规则 id / 归因 / 摘要），`open`、`serve` 与 `replay --out` 一致。

## 设计原则（3 行）

1. **目标不可篡改**：`goal.json` 是目标契约（statement / 成功标准 / 约束 / 预算）；它被改动且与最后一条人类 `goal.update` 的哈希不符时，`check` 判 `drift(goal_substitution)`，不会悄悄放行。
2. **进度必须绑定可校验证据**：没有证据的声明只能让节点进入 `active`，不会变成 `done`；证据失效会回退 `stale`。
3. **一切派生可重算**：`events.jsonl` 是唯一事实来源；`state.json`、视图、判定与告警全部由事件 + 计划 + 目标重算得到。

## 文档

- [项目总体规划](项目总体规划.md)
- [架构设计](架构设计.md)（含 ADR 索引在 [docs/ADR-001-stack.md](docs/ADR-001-stack.md)、[ADR-002-dag-events.md](docs/ADR-002-dag-events.md)、[ADR-003-evidence-bound.md](docs/ADR-003-evidence-bound.md)、[ADR-004-reuse.md](docs/ADR-004-reuse.md)）
- [周计划](周计划.md) · [第一周任务](第一周任务.md) · [第二周任务](第二周任务.md) · [第三周任务](第三周任务.md) · [第四周任务](第四周任务.md) · [第五周任务](第五周任务.md) · [第六周任务](第六周任务.md) · [第七周任务](第七周任务.md) · [开发日志](docs/log.md) · [评测报告](evals/report.md)
- [导出规范与桥接](docs/export.md) · [对比 Overture](docs/comparison-overture.md) · [对比 Overture / vibe-map](docs/comparison-vibe-map.md) · [MCP/Claude 适配说明](src/adapters/claude-code/README.md) · [DSH 薄壳](src/adapters/dsh/README.md)

## 开发

```bash
node --test              # 单元 + 端到端（149 个用例）
node scripts/smoke.mjs   # 端到端冒烟：init → plan import → claim → verify → open
node scripts/make-w2-fixture.mjs   # 重建 examples/w2-fixture（确定性）
node scripts/make-w6-fixtures.mjs  # 重建 examples/w6-fixture 与 examples/w6-replan-demo
node scripts/make-w7-reports.mjs   # 两次真实运行 → examples/reports/（report / JSONL / OTel）
node evals/build-seed.mjs          # 重建 evals/tasks/T01..T10（确定性）
node evals/run.mjs --check         # 种子集评测，硬门禁失败则退出 1
node scripts/dogfood-w4.mjs        # 5 次 MCP dogfood 运行（写 docs/dogfood-results.json）
```

demo 数据在 `examples/demo-cli-json/`（7 节点 DAG，`--json` 输出任务；含 3 条带完整卡片的候选路线：`main` / `fast` / `docs-first`）。
W2 重放 fixture 在 `examples/w2-fixture/`（8 节点，执行到第 4 个节点，`manifest.json` 指向 `at`）。
W6 fixture 在 `examples/w6-fixture/`（不可达归因）与 `examples/w6-replan-demo/`（replan 旧版本保留 + 5 条预测，Brier 0.092）。
W7 真实运行产物在 `examples/reports/`（`report-run1.md`、`report-run2.md`、`run2.jsonl`、`run2.otel.json`）；可打开的演示视图是 `docs/view-w7.html`（截图 `docs/screenshot-w7.png`）。

## 许可

MIT
