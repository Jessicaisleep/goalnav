# GoalNav

给长时程 AI agent 的 **GPS 导航仪**：锚定目标的 DAG 计划 + 绑定可校验证据的进度 + 离线单文件 HTML 视图。  
（Goal-anchored DAG · evidence-bound progress · offline HTML view）

> 当前状态：**v0.5.1（实验性）**。W8 完成 15 题 / 59 点终评（rules-v0：P 100% / R 100% / 误停 0%，Wilson 95% 下界 78.5%；Brier 0.0783，n=6）、30 秒 demo、干净环境复现；**pilot 0/3 未达成**，按 go/no-go 结论不对外推广，详见 [docs/go-no-go.md](docs/go-no-go.md) 与 [evals/final-report.md](evals/final-report.md)。
> 已包含：W3 方向判定（rules-v0 + 种子集评测）、W4 MCP server + DSH 薄壳 + Claude Code 模板 + 5 次 dogfood + npm 发布、W5 多路线与分支后果、W6 可达性/归因/重规划/校准、W7 回放/报告/JSONL/OTel 导出/视图时间线。
> v0.4.0 追加：**阶段验收标准 + 审批门禁 + 失败沿拓扑倒查**（`acceptance`/`traceback`）、**DSH 右侧栏 GoalNav 拓扑编辑器**（节点/边/分支增删改、拖拽翻转边）、**团队视图**（成员徽章 + 团队条 + 大肥鱼进度工位）、**GitHub Issues 同步**（把目标/计划/任务快照成 Issues + 子任务 + 依赖）。
> v0.5.0 追加：**单路线执行门禁**（一次只走活动路线，跨路线 claim/accept 被 `ROUTE_NOT_ACTIVE`/`ROUTE_MISMATCH` 拒绝）、**审查式路线交接**（人画跨路线连线只登记待审批 `handoff.request`，`goalnav_handoff` 审查旧路线成果、声明 reusable covers 后从选定入口续跑；MCP 14 / DSH 10 工具）、桌宠名字/点击打开子会话/异常中断红框提示、审批横幅可关闭并可一键定位缺失验收标准的阶段。
> v0.5.1：仅补 `repository` 元数据并升版本（功能同 0.5.0），用于 awesome-dsh-plugin 目录按仓库自动关联 `dsh-goalnav` 的 npm 包，从而进入 dsh-market 插件市场。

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
node src/cli.js approve                                                       # 人类批准当前计划（批准后才能 claim/accept）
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

### MCP 配置

**MCP server（stdio）**：`goalnav mcp`（或 `npx -y goalnav mcp`）暴露 14 个工具：
`goalnav_init` / `goalnav_submit_plan` / `goalnav_replan` / `goalnav_claim` / `goalnav_observe` / `goalnav_predict` / `goalnav_outcome` / `goalnav_calibrate` / `goalnav_status` / `goalnav_next` / `goalnav_approve` / `goalnav_accept` / `goalnav_select_route` / `goalnav_handoff`。
每个工具都接受可选 `root`（缺省为 server cwd 或 `GOALNAV_ROOT`）。

```json
{
  "mcpServers": {
    "goalnav": { "command": "npx", "args": ["-y", "goalnav", "mcp"] }
  }
}
```

- 工具调用时可选 `root`；缺省依次取 `GOALNAV_ROOT`、server 的 cwd。每个项目的状态落在 `<root>/.goalnav/`。
- 本地开发可用 `{"command":"node","args":["<repo>/src/cli.js","mcp"]}`。

### DSH 安装

- 插件源码在 [src/adapters/dsh](src/adapters/dsh/)（`dsh-goalnav`）。**两种安装方式**：
   1. **插件市场 / npm**：dsh-market 收录后，在其「插件市场」页搜索 `GoalNav` 并安装 `dsh-goalnav@0.5.1`；目录收录前可用实验性索引源 `https://raw.githubusercontent.com/Jessicaisleep/goalnav-market/main/index.json`（公开镜像仓库 [goalnav-market](https://github.com/Jessicaisleep/goalnav-market)，与主仓库 `market/index.json` 同源），或直接 `plugin_manager install_bundle` target `dsh-goalnav@0.5.1`。npm 形态会一并安装核心包 `goalnav@0.5.1` 作为依赖（`index.js` 优先 `import('goalnav/src/core/session.js')`）。
  2. **本地链接（开发）**：DSH 的 Plugins → Add plugin 面板选 `src/adapters/dsh`；此时 `import('goalnav/...')` 解析不到，会自动回退到相对路径 `../../core/session.js`。
- 插件注册 10 个核心 Agent 工具（`init/submit_plan/claim/observe/status/next/approve/accept/select_route/handoff`），设置页 `GoalNav` 区块 5s 轮询 `/goalnav/summary`，**右侧栏标签页「GoalNav」**是完整的拓扑编辑器（点击节点/边选中；底部检查器改标题、类型、标准；＋节点/＋连线/拖动 ⇄ 翻转边/删除；每次改动走 `POST /goalnav/plan`）。拓扑上显示**团队成员徽章**（按 `member` 区分，如子智能体名）与**大肥鱼**：每个活跃节点一条鱼，**名字框取子智能体的任务短名**（查 DSH `subagentCatalog`，非子智能体不显示名字框）；**点鱼打开对应子智能体会话**（`uiWorkspace.openSession`）；子会话异常中断（inactive 且 `lastTurnCompleted !== true`）时名字框红描边并在名字下方红字提示；会话 id 随 claim/accept/observe 以 `member_session` 记录。头部显示**路线芯片**（点击走 `POST /goalnav/route`），选中路线带「从 X 续跑」提示。审批横幅未就绪时给出阻断原因与「定位」按钮，并提供「去修正」直达缺标准的节点；已就绪时直接「批准并开工」；横幅可点 ✕ 收起（顶部仍显示待审批标签），换版本/改阻断项后会重新出现。路由/预测/导出等完整能力走 CLI 或 MCP 的 14 工具。侧栏视觉采用 shadcn/ui 语义 token（映射 DSH 主题变量）+ Lucide 内联图标；大肥鱼按状态播放 5 段透明 webm（待命 / 干活 / 完成 / 受阻 / 思考）；5 段视频以 data URI 内嵌在 client.js（约 1.1 MB，不依赖宿主资产路由，旧宿主进程也能显示），同源 `/goalnav/asset/dafeiyu/<state>.webm` 路由仍保留（素材署名见 [assets/NOTICE.md](src/adapters/dsh/assets/NOTICE.md)）；预览截图 [docs/screenshot-sidebar.png](docs/screenshot-sidebar.png)。
- 需要 `engines.dsh` 兼容（`>=0.2.1-rc.1 <0.4.0-0`）；不兼容时请升级 DSH 或改用 MCP。

### Claude Code / 其他宿主

- **Claude Code**：模板见 [src/adapters/claude-code/README.md](src/adapters/claude-code/README.md)（`.mcp.json` + `hooks.json` 的 SessionStart 注入 `goalnav hook context`）+ [docs/AGENTS.snippet.md](docs/AGENTS.snippet.md)。
- **DeepSeek Harness**：本地插件薄壳 [src/adapters/dsh](src/adapters/dsh/)（`dsh-goalnav`）：10 个 Agent 工具 + 设置页面板 + 右侧栏 GoalNav 拓扑编辑器（`sidebarRightTabs` + `slots`）。从插件市场/ npm 安装 `dsh-goalnav@0.5.1`，或以本地目录 `link:` 方式安装（Plugins → Add plugin 选 `src/adapters/dsh`）。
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
| `route select <routeId> [--actor <a>] [--skip-git]` | 选路（`route.select`）；在 git 仓库里自动 `git checkout -b goalnav/<goal>/<route>`，有未提交改动先做 WIP 提交；`.goalnav` 被 git 跟踪时拒绝。已开工后不能直接切换：agent 调用被 `HANDOFF_REVIEW_REQUIRED` 拒绝；人调用只登记待审批的 `handoff.request` |
| `handoff --route <routeId> --entry-node <node> --reviewed <id,...> --reason <text> [--reusable <json>] [--from-route <id>]` | 审查旧路线后的路线交接（`handoff` 事件）：`reviewed` 列出已检查的旧路线节点，`reusable` 声明可复用成果及 `covers`（新路线入口之前的节点）；成功后 `next` 从 `entry_node` 起按新路线续跑；入口之前节点未被完成或复用覆盖会拒绝 |
| `claim --node <id> --text <text> [--evidence <json> …] [--route <id>] [--actor agent\|human] [--member <name>] [--id <id>]` | 追加一条进度声明，证据可多选；需当前计划已批准（否则退出 2 APPROVAL_REQUIRED） |
| `observe [--node <id>] [--kind <kind>] --summary <text> [--data <json>] [--actor <a>] [--member <name>] [--id <id>]` | 追加一条观察（`observation`）；无/未知节点进 off-plan；只让节点 active |
| `accept --node <id> [--criterion <id>] --pass\|--fail [--cmd <check>] [--note <why>] [--evidence <json> …] [--actor <a>] [--member <name>]` | 记录阶段验收结果（`acceptance`）；`--fail` 把节点置 failed 并返回从节点沿拓扑倒查的根因链与重验路径 |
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

### 阶段验收、审批门禁与失败倒查（v0.4.0）

1. **确立标准**：`goal.success_criteria` 是目标级验收标准；计划里每个阶段节点（`kind: step`）必须带 `criteria`（引用 goal 的标准 id 或节点自有标准），`goal` 节点汇合全部必需标准。缺标准时 `plan validate` / 提交会报 `STAGE_NO_CRITERIA` / `UNREFERENCED_CRITERION`。
2. **用户审批**：`goalnav approve`（或 MCP/DSH `goalnav_approve`）把批准绑定到 `plan.version + sha256`；未批准时 `claim` / `accept` 被门禁拒绝（`APPROVAL_REQUIRED`）。重规划后需重新批准。
3. **开工与验收**：`claim` 产出证据，`verify` 复验；`accept --pass` 记为通过，`accept --fail` 记为失败。验收失败会把节点标红，并给出 `traceback.chains`：`backward`（从失败节点逆着依赖往回找根因）与 `forward`（从根因重新爬回终点的最少重验路径）。
4. **团队视图**：事件里的 `member`（或在 DSH 工具里传的 `member`，如子智能体名）用于在侧栏给节点画成员徽章、列出团队在哪个节点、以及大肥鱼的工位；缺省 `member` 时回退到 `actor`（agent/human/system）。

### GitHub Issues 同步（v0.4.0）

`scripts/github-sync.mjs` 把 `tasks/<version>/{goal.json,plan.json,github-map.json}` 同步为 GitHub 仓库的 Issues：goal 为题、阶段节点为子任务（sub-issues）、`blocked_by` 依赖映射为本体依赖，并把计划拓扑贴进汇总 Issue。需要 `GITHUB_TOKEN`（或 GitHub 凭据管理器里的 token）与仓库 `owner/repo` 参数；详见 [docs/github-issues.md](docs/github-issues.md)。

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
4. `goalnav route select <id>`：写 `route.select` 并（在 git 仓库中；`--skip-git` / MCP `git:false` 可关）切到 `goalnav/<goalId>/<routeId>` 分支；工作区不干净先做 WIP 提交保留全部改动；`.goalnav` 必须未被 git 跟踪（否则拒绝并提示 `git rm -r --cached .goalnav`）。路线一旦开始工作，切换需要交接：agent 调 `route select` 会被 `HANDOFF_REVIEW_REQUIRED` 拒绝；人调 `route select` 只登记 `handoff.request`（待审批），旧路线保持活动。
5. 路线选择是事件流的一部分：`state.selected_route` 派生、视图高亮当前路线、`check` 的 R3 按选中（或默认第一条）路线判偏离。
6. **人工连线交接**：在 DSH 侧栏把当前路线 A 的一个节点连到路线 B 的节点 `b` 并保存（`POST /goalnav/plan`）→ `detectRouteHandoff` 判定为路线切换请求，`saved.route_switch = {from, to, pending: true, edge}`，写 `handoff.request`：**旧路线保持活动，B 不会自动开始**。之后由人/模型先审查旧路线成果，再执行 `goalnav handoff --route r-b --entry-node <节点> --reviewed <旧路线节点> --reason "<为什么从这继续>" [--reusable '[{"from_node":"a","note":"...","covers":["b0"]}]']`（MCP/DSH `goalnav_handoff`）：确认后 `next` 从 `entry_node` 起按 B 续跑（不是重走 B 起点、也不是继续 A 后续）；入口之前的 B 节点必须已完成或被旧路线成果覆盖，否则拒绝——入口因此可能选 B 起点，也可能选中间节点。交接确认前，`next` 只允许推进旧路线里已开始的节点。有路线时必须择一执行：非当前路线节点的 `claim`/`accept` 被拒绝（`ROUTE_NOT_ACTIVE` / `ROUTE_MISMATCH`）。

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

- [项目总体规划](项目总体规划.md) · [终评与校准报告](evals/final-report.md) · [go/no-go 结论](docs/go-no-go.md) · [pilot 反馈](docs/pilot-feedback.md) · [干净环境复现](docs/final-verification.md)
- [架构设计](架构设计.md)（含 ADR 索引在 [docs/ADR-001-stack.md](docs/ADR-001-stack.md)、[ADR-002-dag-events.md](docs/ADR-002-dag-events.md)、[ADR-003-evidence-bound.md](docs/ADR-003-evidence-bound.md)、[ADR-004-reuse.md](docs/ADR-004-reuse.md)）
- [周计划](周计划.md) · [第一周任务](第一周任务.md) · [第二周任务](第二周任务.md) · [第三周任务](第三周任务.md) · [第四周任务](第四周任务.md) · [第五周任务](第五周任务.md) · [第六周任务](第六周任务.md) · [第七周任务](第七周任务.md) · [第八周任务](第八周任务.md) · [开发日志](docs/log.md) · [W3 评测报告](evals/report.md)
- [导出规范与桥接](docs/export.md) · [对比 Overture](docs/comparison-overture.md) · [对比 Overture / vibe-map](docs/comparison-vibe-map.md) · [MCP/Claude 适配说明](src/adapters/claude-code/README.md) · [DSH 薄壳](src/adapters/dsh/README.md)

## 开发

```bash
node --test              # 单元 + 端到端（149 个用例）
node scripts/smoke.mjs   # 端到端冒烟：init → plan import → claim → verify → open
node scripts/demo-30s.mjs    # 30 秒端到端 demo（init→claim→verify --rerun→predict/outcome→check→open→report）
node scripts/make-w2-fixture.mjs   # 重建 examples/w2-fixture（确定性）
node scripts/make-w6-fixtures.mjs  # 重建 examples/w6-fixture 与 examples/w6-replan-demo
node scripts/make-w7-reports.mjs   # 两次真实运行 → examples/reports/（report / JSONL / OTel）
node evals/build-seed.mjs          # 重建 evals/tasks/T01..T15（15 题 / 59 点，确定性）
node evals/run.mjs --check         # 种子集评测，W3 门禁失败则退出 1
node evals/final-report.mjs        # W8 终评 + 校准报告（evals/final-report.md / final-results.json），W8 门禁失败则退出 1
node scripts/dogfood-w4.mjs        # 5 次 MCP dogfood 运行（写 docs/dogfood-results.json）
```

demo 数据在 `examples/demo-cli-json/`（7 节点 DAG，`--json` 输出任务；含 3 条带完整卡片的候选路线：`main` / `fast` / `docs-first`）。
W2 重放 fixture 在 `examples/w2-fixture/`（8 节点，执行到第 4 个节点，`manifest.json` 指向 `at`）。
W6 fixture 在 `examples/w6-fixture/`（不可达归因）与 `examples/w6-replan-demo/`（replan 旧版本保留 + 5 条预测，Brier 0.092）。
W7 真实运行产物在 `examples/reports/`（`report-run1.md`、`report-run2.md`、`run2.jsonl`、`run2.otel.json`）；可打开的演示视图是 `docs/view-w7.html`（截图 `docs/screenshot-w7.png`）。
W8 终版产物：`docs/demo-30s/`（demo 的项目文件 `goal.json` / `plan.v1.json` / `work/`、`view.html`、`report.md`、`transcript.txt`；`.goalnav/` 被 `.gitignore` 忽略，由脚本每次生成；实测约 3 秒）、`evals/final-report.md`、`docs/go-no-go.md`、`docs/pilot-feedback.md`、`docs/final-verification.md`。

## 故障排查

| 现象 | 原因 / 处理 |
|---|---|
| `goalnav: command not found` | 用 `npx -y goalnav@0.5.1 ...` 或 `node src/cli.js ...`；或 `npm i -g goalnav` |
| 提示 `.goalnav` 未找到 | 所有命令以**当前目录**为项目根（根 = `cwd/.goalnav`），请 cd 到已 `init` 的目录；MCP 工具可显式传 `root` |
| `claim` 报 `Option '--text' argument is ambiguous` | 文本以 `-` 开头时用 `--text=--xxx`（等号形式），不要用空格分隔 |
| `check` 一直 `drift(off-plan ...)` 或 `stale` | 旧事件不会消失：off-plan 事件/失效证据会保留在事件流；修复后写入新 claim 并 `verify`，不要手改 `events.jsonl` |
| `verify --rerun` 需要重新跑测试 | 默认只校验 sha256；`--rerun` 才实际执行 `test` 证据的 `cmd`，`--timeout <ms>` 可调（默认 120000） |
| `verify --strict` 退出 4 | 表示当前存在 drift；查看 `check --json` 的 `rule_ids/evidence_refs` |
| 视图不刷新 | `open` 生成的是离线静态快照；实时请 `serve`（每 2s 轮询 `/version`，页面隐藏时暂停） |
| DSH 设置页无 GoalNav 方块 | 确认 DSH 版本满足插件 `engines.dsh`，以本地目录（`src/adapters/dsh`）安装后重新加载 DSH 页面 |
| MCP 工具看不到数据 | 确认调用参数 `root` 或 `GOALNAV_ROOT` 指向项目根；server 默认 cwd |
| `node --test` 变慢或报 eval 样例失败 | eval 的 `files/` 下不要放 `*.test.js`（Node 测试发现规则会捡走）；本项目评测样例统一用非测试文件名 |
| 指标与旧文档不一致 | 以 `evals/final-report.md` / `evals/final-results.json` 为准；W3 报告 `evals/report.md` 是 10 题历史记录 |
| `pnpm install` 报 `[EPERM] EPERM ... symlink ... \.pnpm-store\v11\projects\...` | 本机默认 store 在 `Program Files` 下权限受限/被杀软拦截；改用临时 store 并复制：`pnpm install --store-dir "$env:TEMP\pnpm-store-goalnav" --package-import-method copy`（偶发需重试一次）；已实测成功后测试/评测全通过 |

## 许可

MIT
