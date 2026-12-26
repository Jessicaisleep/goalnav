# 开发日志（W1–W3）

模板：日期 / 做了什么 / 怎么验证 / 阻塞

## 2026-12-25 · D1 立项与骨架

- 做了什么：`git init`；`.gitignore`（node_modules/、.goalnav/、*.log、.DS_Store）、MIT LICENSE、`package.json`；
  `pnpm add zod @dagrejs/dagre`（zod 3.25.76、@dagrejs/dagre 1.1.8）；建立 src/tests/evals/examples/docs/scripts 目录；
  `src/cli.js` 骨架（parseArgs、`--help` 列出 init/plan/claim/verify/status/open、`--version` 输出 0.0.1、未知命令退出码 1）；
  4 篇 ADR（001 技术栈、002 DAG+事件溯源、003 证据绑定、004 复用边界）。
- 怎么验证：`node --version` v24.22.3、`pnpm --version` 11.28.5、`git --version` 2.55.0；
  `node src/cli.js --help`、`node src/cli.js --version`、`node src/cli.js nope`（退出码 1）的输出见提交记录。
- 阻塞：无。（笔记：`pnpm install` 首次因无法创建项目注册 symlink 报 EPERM，随后 `pnpm add` 正常完成安装；
  依赖已可用、ESM import 验证通过。）

## 2026-12-25 · D2 schema 与计划校验

- 做了什么：`src/schema/goal.js`（GoalSchema：statement / success_criteria≥1 / constraints / budget）、`src/schema/plan.js`
  （PlanSchema + superRefine：环、悬挂边、重复 id、未知 criteria、无 start/goal、孤立节点等）、`src/core/validate-plan.js`
  （`validatePlan(plan, goal) → { valid, errors, warnings }`）；`plan validate` 子命令（退出 0/2）；4 个非法 fixture
  + 1 个有效 fixture；`tests/schema.test.js`。
- 怎么验证：`node --test` 全绿；四类坏计划分别命中对应 code 且 CLI 退出码 2；valid 计划 warnings 为空。
- 阻塞：无。

## 2026-12-25 · D3 存储、init / plan import / status

- 做了什么：`src/core/store.js`（原子写 tmp+rename、版本递增 plan.vN.json、events.jsonl 追加、读取最新计划/goal/events）；
  `src/schema/event.js` 最小事件集；`init`（--file / --goal 快速模式、`g-<yyyymmdd-hhmmss>` 缺省 id、重复 init 报错需 `--force`）；
  `plan import`（校验 goal_id 匹配、写版本、append `plan.import`）；`status [--json]` 最小派生；demo 数据
  `examples/demo-cli-json/`（7 节点）；`tests/store.test.js` + `tests/cli.test.js`。
- 怎么验证：`node --test` 全绿（store 往返/版本递增/事件顺序 + CLI 临时目录 e2e：init → import → status --json 断言 7 节点、
  start=done、其余 pending）；`git commit 18fda14`。
- 阻塞：无。

## 2026-12-25 · D4 事件、证据校验与派生状态

- 做了什么：`event.js` 补 observation / plan.import / goal.update 与 discriminatedUnion；`src/core/evidence.js`
  （file/artifact 存在 + sha256 快照比对→verified/stale/invalid；git rev-parse + cat-file→verified/invalid；
  test 只记录不重跑→recorded/invalid）；`state.js` 完整派生（claim 状态链、节点状态、criteria covered_by、goal 完成门槛、
  off-plan 归集、drift）；CLI `claim`（证据快照、多 `--evidence`、JSON 校验）/ `verify [--strict]`（有 drift 退出码 4）；
  `tests/evidence.test.js` + `tests/state.test.js`。
- 怎么验证：`node --test` 49 pass / 0 fail；手验改文件 → verify --strict 退出 4 且节点/claim 变 stale、goal 回退；
  `git commit 2b3a572`。
- 阻塞：无。

## 2026-12-25 · D5 HTML 视图、冒烟与 v0.0.1

- 做了什么：`src/view/layout.js`（dagre BT 布局）、`src/view/render.js`（单文件 HTML：内联 CSS + 原生 JS + SVG，
  状态色/图例/顶部摘要/侧栏证据/键盘聚焦、`data` JSON 内嵌、`--now` 确定性）；`open [--out] [--no-open]`
  （默认 `.goalnav/view.html`，尝试系统浏览器打开）；`scripts/smoke.mjs`；README / AGENTS 片段 / 评测种子 10 题；
  `tests/view.test.js`；截图 `docs/screenshot-w1.png`。
- 怎么验证：`node --test` 53 pass / 0 fail；`node scripts/smoke.mjs` 11/11 退出 0；浏览器打开 view.html 截图肉眼检查
  7 节点、done/active/pending 三态、侧栏显示 file 证据与 sha256；改样式让 SVG 适配视口后重新截图复查。
  `git tag v0.0.1`。
- 阻塞：无。

## W1 复盘（5 行）

- 砍了什么：W1 明确不做 serve/watch、方向判定（走 W3）、多路线 UI、任何拖拽/动画；只保留 `init → plan import → claim → verify → open` 一条竖切闭环。
- 意外发现：HTML 视图默认按图原尺寸渲染时，7 节点 DAG 就会超出视口把 start 节点裁掉；需要让 SVG 在 `.canvas` flex 容器里
  `width/height:100%` + `preserveAspectRatio="meet"` 才能一屏看全（已改并重截图）。另：`claim` 无证据只到 active，不能到 done，这一条直接决定了 demo 的截图状态分布。
- W2 第一件事：补 `observe`、证据 re-check（test 可重跑）与确定性重放 fixture；把 W1 临时派生的 `warnings`/`counts` 字段固定成契约并加回放测试。
- 遗留风险：`state.json` 与视图都是派生物，当前没有单独记录派生耗时；视图无交互式筛选（W2 再做）。
- 交付物核对：README、4 ADR、AGENTS 片段、seed.md、log.md、截图、53 测试、smoke 11/11、tag v0.0.1 —— 与第一周任务一致。

## 2026-12-25 · W2 D1 事件 schema v1 扩展

- 做了什么：`src/schema/event.js` 增 observation（kind/summary/data，兼容旧 text 别名、legacy evidence 忽略）/ anchor / plan.approve，plan.import 加可选 reason；goal.update 收紧为 human；所有事件加可选 id；store `appendEvent` 按 id 幂等。observation 的 summary 必填下沉到 union 的 superRefine（zod discriminatedUnion 成员不能是 ZodEffects）。
- 怎么验证：`tests/w2.test.js` schema + store 用例通过（默认值、必填、actor 约束、id 去重）。
- 阻塞：无。

## 2026-12-25 · W2 D2 状态派生与 off-plan 归集

- 做了什么：`src/core/state.js` 输出 observations/anchors/plan_approved/offplan_counts；observation 与 anchor 只触发 active；off-plan 的 claim/observation/anchor 统一进 offplan 并单列计数；goal.update 非 human 记 invalid-event 警告；drift 文案对 off-plan anchor/observation 细分且保持旧正则兼容。
- 怎么验证：`tests/state.test.js` 旧 53 用例未改动通过；`tests/w2.test.js` 新增状态用例（observation 不覆盖标准、off-plan 计数、approve sha 绑定、invalid actor）。
- 阻塞：无。

## 2026-12-25 · W2 D3 CLI observe / anchor / approve

- 做了什么：`src/cli.js` 新增 observe（summary 必填、--data 必须对象、--id 幂等）、anchor（resolveCommit 归一 40 位 sha，未知 commit 退出 2）、approve（绑定最新/指定计划 sha，幂等）；`deriveState`/`deriveAndPersist` 抽离。
- 怎么验证：临时项目跑 observe 已知/未知节点、anchor HEAD、approve 两次；对应 CLI 用例全过。
- 阻塞：无。

## 2026-12-25 · W2 D4 证据 re-check（test 可重跑）

- 做了什么：`src/core/evidence.js` 增 `runTestCommand`（shell spawnSync，超时 124、启动失败 127）与 `verifyTestEvidence`；`verify --rerun [--timeout]` 重跑 test 证据并本次展示，state.json 保持纯投影；`state.js computeState` 接受 rerun Map，逐证据标 `rechecked`。
- 怎么验证：重跑成功/失败用例（strict 退出 4），并断言 state.json 中证据仍为 recorded 而展示为 verified。
- 阻塞：无。

## 2026-12-25 · W2 D5 重放、serve、实时视图、收尾

- 做了什么：`src/core/replay.js`（前缀重放、按前缀内最新 plan 版本、不落盘）；`src/core/serve.js`（GET / 现场派生 live HTML、GET /version 指纹、只读无 CORS、405/404/500）；render.js payload/侧栏/页头更新，live 模式每 2s 轮询且页面隐藏时暂停；`examples/w2-fixture` 8 节点 fixture + 确定性生成脚本；serve/w2 测试；README/周计划/第二周任务/log 更新；package 升 0.0.2。
- 怎么验证：`node --test` 79 pass / 0 fail；`node scripts/smoke.mjs` 11/11；fixture 重放两次 stdout 一致并与 expected-state.json 深比较相等。
- 阻塞：无。

## W2 复盘（5 行）

- 砍了什么：没做 `open --watch`（按二选一选 `serve`）；replay 只输出不落盘；off-plan 的 `claim` 仍被 `claim` 命令的“节点必须存在”拒绝，游离 claim 仅支持外部写入事件流后由派生归集。
- 意外发现：zod discriminatedUnion 成员不能含 ZodEffects（superRefine 会炸成 `Cannot read properties of undefined (reading 'type')`），观察的 summary 必填只能放到 union 后再 refine；另外 `state.claims` 保留全部 claim（含 off-plan），路线仅通过 claimsByNode 与 nodeById 隔离，测试断言需按此语义写。
- 可复用的点：所有追加命令都走「校验 → append → derive → 写 state.json」，派生的 now 统一用事件 ts，保证两次派生字节一致。
- 遗留风险：serve 无鉴权（仅 127.0.0.1 默认绑定，--host 0.0.0.0 需自担）；replay 版 `replayState` 不读旧 plan.vN 中已删版本（版本缺失时报错/空 plan 分支待 W3+ 校验）。
- W3 第一件事：落 `src/core/direction.js` 四态规则 + `goalnav check` + goal 哈希篡改监测 + 10 题评测种子与 metrics 脚本（硬门禁 precision≥80%/recall≥60%/误停≤15%）。

## 2026-12-25 · W3 D1 方向规则骨架与 goal 哈希监测

- 做了什么：`src/schema/goal.js` 约束加可选 `check`（`forbidden_path` glob | `manual`）；新建 `src/core/direction.js`（`globToRegExp`/`pathMatchesGlob`/`progressSignal`/`hasProgress`/`adjudicate`/`isDrift`），R1 读取前缀内最后一条 human `goal.update.sha256` 与 `goal.json` 原文哈希比对，不符即 `drift(goal_substitution)`；verdict 含 `rule_ids`/`evidence_refs`/`reasons`/`suggestion`，`engine: rules-v0`。
- 怎么验证：`tests/direction.test.js` R1、R7 用例通过。
- 阻塞：无。

## 2026-12-25 · W3 D2 四态规则 + `goalnav check`

- 做了什么：R2 约束违反（file 证据路径 glob）；R3 偏离（replan / offplan / route）与 stalled，**replan 后进展从新计划起算**；R4 `advance(coverage)`；R5 无证据进展（`N_unverified` 可配置）；R6 invalid/stale → `uncertain(evidence_contradiction)`；`cli.js` 新增 `check`（`--json`/`--strict`/`--at`/`--window`/`--now`），写 `.goalnav/verdicts.json` 与派生 `state.json`，不追加事件；`--strict` 判 drift 退出 4。
- 怎么验证：`tests/direction.test.js` R2–R6、determinism/前缀窗口、CLI check 用例通过。
- 阻塞：发现 R3 在 plan v1→v2 后用 covered/done 计数比较会把合法 replan 进展误判为无进展（T04@4），已改为 replan 时以偏离事件时刻为基线。

## 2026-12-25 · W3 D3 评测种子集

- 做了什么：`evals/build-seed.mjs` 确定性生成 `evals/tasks/T01..T10/`（goal/plan/events/files/labels，43 个标注点，固定 ts=2026-12-25）；任务覆盖正常推进、修 bug 后推进、补齐漏验证、replan、off-plan、备选路由、stalled、目标替换、约束违反、连续无证据 claim。
- 怎么验证：`node evals/build-seed.mjs` → `built 10 tasks, 43 labeled points`。发现 T03 的 `work/regression.test.js` 会被 `node --test` 当测试执行导致失败，改名为 `work/regression-cases.js` 并重建/删旧文件。
- 阻塞：无。

## 2026-12-25 · W3 D4 指标脚本与 B1 基线

- 做了什么：`evals/metrics.mjs`（precision/recall/误停率/uncertain 占比/accuracy、`passesGate`）；`evals/run.mjs`（逐点复制到临时目录并调真实 CLI `check --json`，写 `evals/results.json`，`--check` 门禁失败退出 1）；`evals/b1.mjs`（字符 3-gram 余弦，阈值 0.2，纯本地）；`package.json` version 0.0.3、加 `eval` 脚本。
- 怎么验证：`node evals/run.mjs --check` → rules-v0 precision 100%（10/10）/ recall 100%（10/10）/ 误停 0%（0/33）/ uncertain 2.33%（1/43）；B1 precision 20% / recall 60% / 误停 72.73%（24/33）；gate PASS。
- 阻塞：无。

## 2026-12-25 · W3 D5 文档与收尾

- 做了什么：`evals/tasks/labeling-guide.md`、`evals/report.md`、`第三周任务.md`；README 更新（v0.0.3、check 命令与 R1–R7 规则表、评测数字、测试数 99）；`tests/direction.test.js` 20 用例。
- 怎么验证：`node --test` 99 pass / 0 fail；`node scripts/smoke.mjs` 11/11；`node evals/run.mjs --check` PASS。
- 阻塞：无。

## W3 复盘（5 行）

- 砍了什么：CLI 未暴露 `N_unverified`/`N_stalled`/自定义窗口长度配置（`adjudicate` 内部可配）；不做多路线与 LLM 判官。
- 意外发现：replan 后跨计划的 covered/done 计数不可直接相减（v1 的 n1 与 v2 的 r1 覆盖同一标准），必须以偏离事件时刻为基线重算进展；fixture 里 `.test.js` 文件会被 `node --test` 自动发现。
- 可复用的点：所有派生判定都基于 `stateAt(index)` 前缀重放，同一输入重复调用字节一致；规则 id 与 evidence refs 进 verdict 便于评测核对。
- 遗留风险：10 题 43 点是同轮自标注、非独立标注，小样本结果不能外推；B1 基线很弱（字面相似度），不能当强 baseline；规则仍为启发式。
- W4 第一件事：MCP stdio server（init/submit_plan/claim/observe/status/next）+ DSH 薄壳 + Claude Code 模板，找一个真实任务由 agent 经 MCP 跑通并生成 view/report，再发 v0.1.0。

## 2026-12-25 · W4 D1 共享操作层 + MCP stdio server

- 做了什么：`src/core/session.js`（init/submitPlan/appendClaim/appendObservation/buildSummary；goal 归一化、plan 自动补 version=1、证据 sha256 快照、claim 幂等、observation off-plan、computeNext）；`src/adapters/mcp/server.js`（`McpServer`+`StdioServerTransport`，6 个工具，zod inputSchema，错误转 isError）；`package.json` v0.1.0 + bin `goalnav-mcp` + `@modelcontextprotocol/sdk@1.32.3`；`tests/session.test.js`（10）+ `tests/mcp.test.js`（真实 stdio 2）。
- 怎么验证：`node --test tests/session.test.js tests/mcp.test.js` → 12 pass / 0 fail。
- 阻塞：无。

## 2026-12-25 · W4 D2 CLI 扩展 + Claude Code 适配模板

- 做了什么：`src/cli.js` 加 `mcp`（--root）与 `hook context [--root]`（未初始化静默 0）；`src/adapters/claude-code/{.mcp.json,hooks.json,README.md}`；`docs/AGENTS.snippet.md` 重写（CLI/MCP 接法、证据要求）。
- 怎么验证：临时项目 init --goal → hook context 打印目标/进度/无计划提示/uncertain；未初始化目录 hook 静默退出 0。注意 CLI init 只接受 `--goal <statement>`，plan 需 `plan import` 且文件要带 version。
- 阻塞：无。

## 2026-12-25 · W4 D3 DSH 薄壳 dsh-goalnav

- 做了什么：`src/adapters/dsh/`：package.json（`dsh.bundle.patch`/`dsh.client`/exports/files/engines.dsh）、cordis.patch.yml、index.js（tools 6 定义 + `/goalnav/summary` 同源 GET 路由 + lossless JSON 清洗）、client.js（ModuleLoader + settings.section 面板，5s 轮询，localStorage root）、icon.svg、locale/en|zh.json、docs/DETAIL.md、README.md；`tests/dsh.test.js` 3 用例。修两处：证据字段 `kind` 非 `type`；sameOrigin 测试 host/origin 构造。
- 怎么验证：`node --test tests/dsh.test.js` → 3 pass；全量 114 pass；smoke 11/11；eval gate PASS。
- 阻塞：无。安装需用户侧 Plugins → Add plugin（本会话无 plugin_manager 工具）。

## 2026-12-25 · W4 D4 Dogfood ×5 + 对比文档

- 做了什么：`scripts/dogfood-w4.mjs`（真实 MCP stdio 客户端 5 任务）；`docs/dogfood.md` + `docs/dogfood-results.json`；`docs/comparison-overture.md`；`docs/view-w4.html`。任务 1 本项目（verify --strict 退出 0，open --out 退出 0）；2/3/4 真实项目任务；5 受控偏航 detour→advance。修脚本问题：spawn shell 拆分带空格 node 路径（去掉 shell），off-plan claim 被 appendClaim 拒绝（改用 observe）。
- 怎么验证：5 任务全 ok（advance×4，任务 5 mid detour/end advance）；任务 5 verify --strict 退出 4（drift 保留）。
- 阻塞：无。

## 2026-12-25 · W4 D5 文档与发布

- 做了什么：README（v0.1.0、接入说明、命令表、114 测试、dogfood 脚本）；第四周任务.md；本日志；周计划 W4 行；commit + tag v0.1.0 + npm publish + 干净目录安装验证。
- 怎么验证：全量 `node --test` 114 pass；smoke 11/11；eval --check PASS；临时目录 `npm i goalnav@0.1.0` 后 `goalnav --help` 与 `init` 成功。
- 阻塞：无。

## W4 复盘（5 行）

- 砍了什么：DSH 面板只读（无写操作/无拖拽UI）；Claude Code adapter 只给模板与说明，未自动写用户配置；CLI 未统一 `--root`。
- 意外发现：`goalnav_claim` 拒绝未知节点，off-plan 轨迹只能靠 observe 或 replan 后遗留；DSH 工具输出必须清洗为 lossless JSON；evidence 字段是 `kind`。
- 可复用的点：session.js 统一操作层让 CLI / MCP / DSH 三处零重复；dogfood 脚本可重复跑（任务 1 force init）；test 证据带 exit 即被记录，`verify --rerun` 才重跑。
- 遗留风险：DSH 插件未在真实 DSH 界面安装验证（仅单测驱动假 ctx）；npm 包名 goalnav 首次发布；DSH 面板 5s 轮询在无数据时仍请求。
- W5 第一件事：按周计划做多路线与分支后果（route 生成、分支卡片、选路、git 分支、切换保留工作）。

## 2026-12-25 · W5 D1 路线卡片 schema 与事件

- 做了什么：`src/schema/route.js`（`CostRangeSchema` 带 `cost-range` 校验、`RouteCardSchema` 六字段 strict、`RouteSchema` 兼容旧计划、`RouteWithCardSchema` 新路线必带卡片）；`src/schema/event.js` 新增 `route.add` / `route.select`；`src/schema/plan.js` 路线复用 `RouteSchema`。
- 怎么验证：`tests/routes.test.js` schema 用例通过（成本区间倒置、缺字段、reversibility 枚举）。
- 阻塞：无。

## 2026-12-25 · W5 D2 路线校验、生成与状态派生

- 做了什么：`src/core/routes.js`（`validateRouteAgainstPlan`、`generateRouteSkeletons`、`routeBranchName`）；`src/core/state.js` 新增 `deriveRoutes` 与 computeState 4b 段合并路线，未选路线默认第一条；`direction.js` R3 用选中路线（无则计划第一条）。
- 怎么验证：重生成 `examples/w2-fixture` 后重放 fixture 一致；既有 114 用例通过。
- 阻塞：无。

## 2026-12-25 · W5 D3 `plan route` 与 `route` CLI

- 做了什么：CLI 新增 `plan route --out/--file/--llm`（模板写入、2–3 条校验、逐条报错、登记 `route.add` 不改计划版本）；新增 `route add/list/select` 与 `--json`；session 层新增 `addRoute(s)`、`listRoutes`、`selectRoute`。
- 怎么验证：`tests/routes.test.js` 的 CLI 用例通过（模板→拒收空卡片→登记 2 条；数量不足/重复 id 退出 2；`route add`；`route select` 记录事件）。
- 阻塞：无。

## 2026-12-25 · W5 D4 git 分支切换与不丢工作

- 做了什么：`switchRouteBranch`：拒绝被 git 跟踪的 `.goalnav`；补 `.goalnav/` 到 `info/exclude`；脏工作区先 `git add -A` + WIP 提交；`checkout -b goalnav/<goal>/<route>`；切后要求工作区干净；`branch` 写入 `route.select`。
- 怎么验证：`tests/routes.test.js` git 两用例通过：切到 `goalnav/g-demo/fast`、WIP 提交、工作文件保留且 `git status --porcelain` 为空、`.goalnav` 未被跟踪；`.goalnav` 被跟踪时拒绝且分支不变。
- 阻塞：无。

## 2026-12-25 · W5 D5 视图、demo 与 v0.2.0

- 做了什么：`render.js` 增加路线卡片侧栏（成本 / 可逆性 / 证伪默认可见，`<details>` 展开）、选中路线 `.on-route` 高亮、节点面板「所在路线」、页头路线 pill；demo 计划新增 `main` / `fast` / `docs-first` 三条带卡片路线；README / `第五周任务.md` / 本日志 / 周计划更新；版本 0.2.0。
- 怎么验证：全量 `node --test` 125 pass / 0 fail；`smoke` 11/11；`evals/run.mjs --check` PASS；`tests/routes.test.js` 12 用例通过（含 3 路线切换与不丢工作）。
- 阻塞：无。

## W5 复盘（5 行）

- 砍了什么：`plan route` 只产出候选骨架；卡片内容由宿主 agent / 人填写（`--llm` 仅可选 OpenAI 兼容端点，无内置模型）；路线间差异没有自动度量，只靠卡片文字。
- 意外发现：demo 计划一旦带卡片，`tests/fixtures/valid-plan.json` 需同步（schema 测试要求字节一致）；`status --json` 输出的是完整派生状态（含 `routes` / `selected_route`），紧凑摘要走 session `summarizeState`；Windows 默认 git 分支名可能是 `main`，测试不能写死 `master`。
- 可复用的点：路线完全走事件流（`route.add` / `route.select`），派生层与视图零特判；`deriveRoutes` 负责路线合并，默认第一条；git 切换先 WIP 提交再切，切后断言干净。
- 遗留风险：多条路线共享同一工作区时，route A 的未完成改动会随 WIP 提交带入 route B 的工作树（按分支隔离，但合并需人工）；`.goalnav` 被 git 跟踪的项目必须先 `git rm -r --cached .goalnav` 才能用选路。
- W6 第一件事：按周计划做可达性、归因、重规划与校准（不可达用例、路线级/agent 级归因、`replan`、预测记录 + Brier、v0.3.0）。

## 2026-12-25 · W6 D1 可达性与成本估计

- 做了什么：`src/core/direction.js` 新增 `shortestPathToGoal`（BFS，返回最短路径或 null，自身为 goal 时返回空路径）与 `analyzeReachability`（current_node / goal_node / reachable / path / 剩余成本区间，带 `estimated: true`，不参与硬阈值）。
- 怎么验证：`tests/w6.test.js` 前 2 个用例通过（可达路径、自身即 goal、死路不可达、更短备选路径；成本区间与估计标记）。
- 阻塞：无。

## 2026-12-25 · W6 D2 归因规则（route_infeasible）

- 做了什么：`direction.js` 增补 `R2r route_infeasible`（当前节点不可达 goal → `attribution: route`、`suggestion: switch_route`，不判 agent drift）；选中路线累计失败超阈值同样判路线不可行；每条 verdict 附带 `route_reachability`。
- 怎么验证：`examples/w6-fixture` 的单测（dead 节点归因 route，不是 drift）；重复失败判 `route_infeasible` 的单测通过。
- 阻塞：无。

## 2026-12-25 · W6 D3 重规划（replan / diff）

- 做了什么：`session.replanProject`（校验 → 写 `plan.vN.json` 保留旧版本 → 追加 `replan` 事件 → 返回 diff 与摘要状态）；`diffPlans` / `formatDiffText`；CLI `replan`、`diff`；MCP `goalnav_replan`；MCP/CLI 传入未带 version 的计划时自动取「上一版本 + 1」。
- 怎么验证：`tests/w6.test.js` replan/diff 3 个用例通过；`tests/mcp.test.js` 的 MCP 流程用例通过（init → predict → outcome → calibrate → replan v2）。
- 阻塞：无。

## 2026-12-25 · W6 D4 预测与校准

- 做了什么：`prediction` / `outcome` 事件与 schema；`appendPrediction` / `appendOutcome` 校验坏概率/未知路线/坏成本/坏 success；`computeCalibration`（按 prediction_id 或同路线最近未配对预测 pairing，Brier、可靠性分桶、按路线统计、未配对计数）；CLI `predict` / `outcome` / `calibrate`；MCP 对应 4 个工具（共 10 个）。
- 怎么验证：`tests/w6.test.js` CLI/demo/computeCalibration 用例通过；`examples/w6-replan-demo` 的 `calibrate --json` 与 `expected-calibration.json` 一致（n_pairs = 5，brier = 0.092）。
- 阻塞：无。

## 2026-12-25 · W6 D5 fixture、文档与门禁

- 做了什么：`scripts/make-w6-fixtures.mjs` 重建 `examples/w6-fixture` 与 `examples/w6-replan-demo`；MCP 工具名测试更新为 10 个并新增 W6 流程测试；README（W6 能力、命令表、MCP 10 工具、139 测试）、`第六周任务.md`、本日志、`周计划.md`（W6 ✅）更新。
- 怎么验证：全量 `node --test` 139 pass / 0 fail；`scripts/smoke.mjs` 11/11；`node evals/run.mjs --check` PASS（rules-v0 P100% R100% 误停 0% / uncertain 2.33%，B1 P20% R60% 误停 72.73%），指标不下降。
- 阻塞：无。注：DSH 薄壳仍只暴露 6 个核心工具（W6 4 个 MCP 新工具尚未同步到 dsh 适配器）；v0.2.0 tag 已在 W5 打出，W6 里程碑不重复打 tag。

## W6 复盘（5 行）

- 砍了什么：成本估计只给区间并标 `estimated`，不做 LLM 成本预测、不参与硬阈值；校准只做 Brier + 分桶，不做概率图校准。
- 意外发现：MCP 传来的 plan 不带 `version`/`goal_id`，`replanProject` 需要像 `submitPlan` 一样先补全版本号再校验，否则报 `plan.version: Required`；`replanProject` 返回的 `state` 是 `summarizeState` 结构（计划版本在 `state.plan.version`）。
- 可复用的点：归因以 `attribution` + `route_reachability` 随每条 verdict 输出，R2r 与路线级失败复用同一套 `route_infeasible` 语义；预测配对显式 id 优先、否则同路线最近未配对。
- 遗留风险：预测样本只有 demo 的 5 对（n_pairs=5），Brier 0.092 只证明计算通路，不代表真实校准质量；路线级失败阈值与可达性判定尚无评测集覆盖。
- W7 第一件事：按周计划做回放、report.md、JSONL/OTel 导出与视图改进，并同步 DSH 薄壳的新工具。

## 2026-12-25 · W7 D1 前缀回放与 `--out`

- 做了什么：`replay --at <n> --out <file>` 写出带判定时间线的离线 HTML；`cmdOpen` 加 `--at`；`buildVerdictTimeline` 逐事件前缀跑 `check`。
- 怎么验证：`tests/w7.test.js` 遍历 w6-replan-demo 全部事件索引，`replayState(at=i)` 与 `computeState(前缀)` 深一致；越界抛 `RangeError`；CLI `replay --out` 生成含时间线的 HTML。
- 阻塞：无。

## 2026-12-25 · W7 D2 报告（markdown）与时间线

- 做了什么：`src/core/report.js` 的 `buildVerdictTimeline` / `buildReportData` / `formatReportMarkdown`；风险清单覆盖 drift、告警、未覆盖必需标准、stale/invalid/unverified/recorded 声明、off-plan、最近非 advance 判定与校准样本为 0；CLI `report [--json] [--out] [--at] [--now]`。
- 怎么验证：`tests/w7.test.js` 报告用例（固定前缀确定性、表格 `|` 转义、init-only 项目退出 0）；`examples/reports/report-run1.md` 与 `report-run2.md` 由真实运行生成。
- 阻塞：无。

## 2026-12-25 · W7 D3 导出（JSONL 规范 + OTel）

- 做了什么：`src/core/export.js`（`goalnav.export/1` JSONL 记录顺序 header→goal→plan×→event×→state；OTLP/JSON `resourceSpans`，root `goalnav.run` + 每事件 child span，确定性 traceId/spanId）；CLI `export --format jsonl|otel`。
- 怎么验证：`tests/w7.test.js` 导出用例；`examples/reports/run2.jsonl`（6152 B，15 事件）与 `run2.otel.json`（18841 B，16 spans）；`docs/export.md` 的从零步骤在临时目录实测通过（init → plan import → observe → export 两种格式）。
- 阻塞：无。注：OTel 导出里 `service.version` 仍写 `0.2.0`（v0.3.0 发布前更新）。

## 2026-12-25 · W7 D4 视图改进

- 做了什么：`render.js` 侧栏拆成 `#node-detail` + 静态区（路线/告警/时间线），加 `#panel-toggle` 收起/展开、`stale` 计数药丸、`verdict_timeline` 列表；`serve` 同样注入时间线。
- 怎么验证：`tests/view.test.js` / `tests/w7.test.js`；用 Edge 无头截图 `docs/screenshot-w7.png`（w6-replan-demo 重放视图：5 节点、计划外计数、15 条判定时间线）。
- 阻塞：无。

## 2026-12-25 · W7 D5 真实运行报告、对比文档与门禁

- 做了什么：`scripts/make-w7-reports.mjs` 两次真实任务运行（run1 严格校验通过；run2 观察失败→修复→replan→claim→预测/结果→verify，h2 成为 off-plan 风险故非 strict）；`docs/comparison-vibe-map.md`；`第七周任务.md`；README / 周计划更新。
- 怎么验证：`node --test` 149 pass / 0 fail；`scripts/smoke.mjs` 11/11；`node evals/run.mjs --check` PASS（P100% R100% 误停 0% / uncertain 2.33%）。
- 阻塞：无。

## W7 复盘（5 行）

- 砍了什么：报告只列事实、判定与风险，不做长篇分析；OTel 只导出 trace，不做 metrics/logs；第三方桥接只给最短 curl 路径，未做自动重试/批量。
- 意外发现：w6-replan-demo 的 `work/` 与 `.goalnav/` 分离，演示视图需要先把 fixture（goal / plan.v1 / plan.v2 / events.jsonl）复制进临时项目的 `.goalnav`、把 `work/` 复制到项目根，再 `verify` + `replay`；仓库根 `.goalnav/` 里遗留的旧事件含 `note` 字段会在视图里出现 unrecognized_keys 告警，演示视图改用干净的 fixture 项目生成。
- 可复用的点：时间线与报告都从同一份 `buildVerdictTimeline` 产出，`replay` / `report` / `export` / `serve` 共用前缀语义；`--now` 固定后产物逐字节可复现。
- 遗留风险：两次运行是脚本化的真实 CLI 操作，不是独立 agent 长任务；第三方 OTLP 端点未实际发送；DSH 薄壳仍是 W4 的 6 个工具，尚未同步 W5/W6 新增工具。
- W8 第一件事：做 15–20 任务终评（扩充标注）、校准报告、3 pilot 或明确记录未达成、npm/GitHub Release/v0.3.0、go/no-go 文档。

## 2026-12-25 · W8 D1 终评扩题（T11–T15）

- 做了什么：`evals/build-seed.mjs` 增加 5 个任务（T11 证据 sha256 过期→uncertain；T12 非选中路线空转 claim→detour；T13 死路节点→drift(route_infeasible, attribution=route)；T14 选中路线累计失败 2 次→drift(route_infeasible)；T15 route.select 后在新路线推进→advance），共 **15 题 / 59 个标注点**；`fileEvHash` 辅助（claim 记录旧 sha256）。
- 怎么验证：`node evals/build-seed.mjs` → "built 15 tasks, 59 labeled points"；`node evals/run.mjs` 逐点核对 59/59 标签一致；rules-v0：P 100%（14/14）、R 100%（14/14）、误停 0%（0/45）、uncertain 8.5%（5/59）；B1 基线：P 24.4%、R 71.4%、误停 68.9%。
- 阻塞：无。

## 2026-12-25 · W8 D2 终评报告与校准

- 做了什么：`evals/final-report.mjs`（读 results.json + W6 demo events + W7 run2 JSONL，合并校准；Wilson 95% 区间；W8 门槛 P≥85%、R≥70%、误停<5%、Brier≤0.20）→ `evals/final-report.md` / `final-results.json`；版本升至 0.3.0（`package.json`、`src/core/export.js` service.version/scope、`src/adapters/dsh/package.json`）；`evals/build-seed.mjs` 头部注释更新。
- 怎么验证：`node evals/final-report.mjs` → 指标门禁 PASS（点估计）；precision/recall 95% CI 78.5%–100%、误停率 0%–7.9%；Brier 0.0783（6 对 = 5 合成 demo + 1 真实 run2）。报告明确：自建合成集、标注与规则同轮定义、非独立评测。
- 阻塞：无。

## 2026-12-25 · W8 D3 30 秒 demo 与文档

- 做了什么：`scripts/demo-30s.mjs`（init→plan import→file claim→verify→test+file claim→verify --rerun 重跑 `node --test`→predict/outcome→check→status→open→report→calibrate；默认临时目录、`--out` 保留；超 30s 退出非 0）；实测 **2.9 秒**，产物留存 `docs/demo-30s/`（`goal.json`、`plan.v1.json`、`work/`、`view.html`、`report.md`、`transcript.txt`；`.goalnav/` 被 `.gitignore` 忽略、由脚本每次生成）；README 增 MCP 配置、DSH 安装、故障排查、W8 状态；新增 `docs/go-no-go.md`（NO-GO 不推广，保留实验性工具 + 2 周复评条件）、`docs/pilot-feedback.md`（0/3、0 天，原因与复评模板）、`docs/release-v0.3.0.md`；更新 `项目总体规划.md`（§2.1/§7.3/§9/§12）、`周计划.md`（当前状态 + W8 ✅）。
- 怎么验证：`node scripts/demo-30s.mjs --out docs/demo-30s` 退出 0、done in 2.9s；`docs/demo-30s/transcript.txt` 记录 13 步全部成功；`view.html` 与 `report.md` 存在。
- 阻塞：GitHub Release 未做——本仓库无 git remote、本机无 `gh`；发布说明已写入 `docs/release-v0.3.0.md`。`dsh-goalnav` 仅以源码目录形式交付，未单独 npm publish。

## 2026-12-25 · W8 D4 发布、干净复现与决策

- 做了什么：npm publish `goalnav@0.3.0`（38 文件，unpacked 299.8 kB，shasum b5a2761c4cdf1192d26583d015c69567b0989df5）；tag v0.3.0 → `d746646`；干净目录按 README 复现（clone 本地仓库 `C:\Users\26035\AppData\Local\Temp\goalnav-clean-25f918c9` → pnpm install → node --test → smoke → eval → final-report → demo-30s）；`docs/final-verification.md`；`第八周任务.md`；go/no-go 写入文档（NO-GO，pilot 0/3 未达成）；git commit。
- 怎么验证：干净 clone 中 `node --test` 149 pass / 0 fail；`scripts/smoke.mjs` 11/11；`evals/build-seed.mjs` 15 题 59 点、`evals/run.mjs --check` PASS（rules-v0 P/R 1、误停 0、uncertain 5/59）；`evals/final-report.mjs` 指标门禁 PASS（Brier 0.0783，6 对）；`demo-30s` 2.9s；`npm view goalnav@0.3.0 version` → `0.3.0`；`npx -y goalnav@0.3.0 --help` 输出 `goalnav 0.3.0`。本机 `pnpm install` 默认 store 报 `[EPERM] symlink ...\.pnpm-store\v11\projects\...`，改用 `--store-dir %TEMP%\pnpm-store-goalnav --package-import-method copy` 后成功（Done in 11.6s；偶发需重试），已写入 README 故障排查与最终验证文档。
- 阻塞：无（GitHub Release 记录为未做，不影响 npm/技术门禁）。

## W8 复盘（5 行）

- 砍了什么：不做真实 pilot 招募（本会话无法跨越 2 周）；未做 GitHub Release（无 remote/gh）；不做新功能与 UI 重做；不做 DSH 工具扩展（保持 6 工具）。
- 意外发现：`--text` 值以 `-` 开头会被 CLI 解析器当作选项（`--format json 已实现` 报 ambiguous），改写为不以 `-` 开头（或 `--text=...`）；Node 测试发现会捡走 eval 任务 `files/` 下名为 `*.test.js` 的样例（T03 回归样例因此改名为 `regression-cases.js`）。
- 可复用的点：终评脚本把「评测指标 + 校准」放一份报告并同时算 Wilson 区间，能诚实表达小样本限制；demo-30s 作为端到端可复现演示，不需要额外依赖即可 3 秒跑完。
- 遗留风险：合成集 P/R 点估计 100% 但 Wilson 下界 78.5% 低于 85%；误停上界 7.9% 高于 5%；Brier 仅 6 对且 5 对来自演示；真实用户 0/3 → 不能作为 go 依据。
- W9/后续第一件事：按 `docs/go-no-go.md` 的 2 周时间盒招募 ≥3 pilot（DSH/Claude Code）连续使用 ≥2 周，收集真实任务、预测对与人工复核 verdict，再复评（未达成则按 §9 Kill criterion 3 转向或结束）。

## 2026-12-25 · 扩展 v0.4.0（W8 之后）

- 做了什么：① 阶段验收标准归属（goal `success_criteria` + 阶段节点 `criteria`，`UNREFERENCED_CRITERION`/`STAGE_NO_CRITERIA`/`NO_PLAN` 阻断项）+ `approval` 事件绑定 `plan.version+sha256` + `acceptance` 事件 + `traceback.chains`（backward 逆依赖找根因 / forward 根因到终点最少重验路径），CLI `approve`/`accept`、MCP `goalnav_approve`/`goalnav_accept`、DSH 工具与路由 `POST /goalnav/approve`、`POST /goalnav/accept` 全部接入，claim/accept 在未批准时被 `APPROVAL_REQUIRED` 门禁拒绝；② DSH 右侧栏 GoalNav 拓扑编辑器（`sidebarRightTabs` + `slots`，节点/边增删改、拖动反转边、分支），`GET/POST /goalnav/plan`（sameOrigin、1MB 限制）；③ 团队可视化：事件 `member` 字段（claim/observe/acceptance，缺省回退 actor），`deriveTeam` 团队条 + 节点成员徽章 + 大肥鱼 GIF 工位（`/goalnav/asset/dafeiyu`）；④ GitHub Issues 同步：`src/core/github-plan.js` 纯函数 + `scripts/github-sync.mjs`，v0.4.0 的 10 节点已同步为 `Jessicaisleep/goalnav` Issue #1–#10（sub-issues、blocked_by 依赖、Mermaid 拓扑）。README、`docs/github-issues.md`、`src/adapters/dsh/assets/NOTICE.md`、`周计划.md` 更新；版本 0.4.0。
- 怎么验证：`node --test` → 158 tests / 158 pass / 0 fail；`npm run smoke` → 11/11；`tests/dsh.test.js` 覆盖 5 条路由（含 asset same-origin 限制）与 client 纯函数；`tests/github-plan.test.js` 纯函数；`tests/team.test.js` 团队/失败倒查；GitHub 同步实测 issue 数与依赖已写入。
- 阻塞：DSH 桌面对自身窗口的输入操作返回 `HOST_INPUT_DENIED`，因此侧栏真机点击验收未能自动化完成（只能提供单元测试与路由级验证）；真实 DSH 页面打开后的渲染截图仍需人工/允许的输入通道确认。

## 2026-12-25 · v0.4.0 发布落地

- 做了什么：`git push origin main`（a096ef3）、tag `v0.4.0` 推送、GitHub Release `v0.4.0` 创建、`npm publish goalnav@0.4.0`（42 文件 / 216.7 kB / shasum 55f548db…）并等 registry 生效（`dist-tags.latest = 0.4.0`）；`docs/release-v0.4.0.md`；GitHub Issues #2/#3/#5/#6/#7/#8/#9 评论并关闭，#4（DSH 侧栏真机验收）与 #10（父目标）保留开启。
- 怎么验证：`npx -y goalnav@0.4.0 --version` → `0.4.0`；`npm view goalnav dist-tags versions --json` 含 0.4.0 且 latest=0.4.0；GitHub Release URL 可访问；#4/#10 的阻塞原因已写入评论。
- 阻塞：`GET http://127.0.0.1:55462/goalnav/summary` 直连返回 401（需要 DSH 会话鉴权），无法在会话外完成侧栏实测；GCM 在非交互环境取凭据会挂起（已改用 Credential Manager P/Invoke 读取，凭据未打印）。

## 2026-12-25 · 侧栏 UI 重做与大肥鱼破图修复

- 做了什么：① 侧栏视觉重构为 shadcn/ui 语义 token（OKLCH 状态色 + DSH 变量回退）+ Lucide 风格内联 SVG 图标（`ICONS` / `Icon` 组件，26 个图标路径，无外部依赖）；重排头部（品牌图标 + 版本/审批/覆盖/推进 pill）、目标覆盖进度条、根目录输入行、批准/验收/倒查 banner、工具栏（＋节点 / 连线）、拓扑图、图例、团队条、页脚。② 大肥鱼改为内嵌 base64 data URI（64x64、10 帧、100ms，32 KB；原 96x96x20 帧 104 KB），SVG `<image>` 不再依赖 `/goalnav/asset/dafeiyu`，修复破图。③ 检查器按钮统一加图标（通过/未通过/保存/删除/翻转/分支/关闭）。④ `docs/screenshot-sidebar.png`、`docs/screenshot-sidebar-inspector.png` 为无头 Edge + React UMD 渲染真实 `GET /goalnav/plan` 负载的独立预览截图。
- 怎么验证：`node --check src/adapters/dsh/client.js` 通过；`node --test` → 158 tests / 158 pass / 0 fail（21s）；独立预览（390/500px 宽 + 380px 侧栏）渲染了 v1 计划的头部/审批 banner/4 节点拓扑/大肥鱼/团队/页脚，点击节点后检查器渲染出标题/类型/成功标准/验收按钮/保存/删除/分支；未发现 JSX 运行时错误。
- 阻塞/说明：独立预览不能替代 DSH 真机；DSH 桌面窗口输入仍被拒，真机由用户刷新页面后确认。预览中 live 项目仍显示 `stage "n2" … has no acceptance criteria`（数据问题，用户在侧栏给 n2 勾 sc1 保存或跑 `goalnav accept` 即可）。

## 2026-12-25 · 大肥鱼改为桌宠五态透明动画

- 做了什么：用户指出侧栏大肥鱼 GIF 不行，要求用 `E:\DSHWORK\桌宠调研\01-独立端桌宠-3只` 里的大肥鱼动画。从 dsh-pet 0.7.0 `resources/app.asar` 的 `assets/webm/` 导出 5 段动画（待机呼吸休闲、忙碌点按、雀跃庆祝、垂头叹气冒汗、思考冒泡），ffmpeg 裁剪 160x165 @24fps → VP9 + ALPHA_MODE=1（CRF 36，约 77–192 KB，共 806 KB），落盘 `src/adapters/dsh/assets/dafeiyu-{idle,work,done,blocked,think}.webm`，删旧 GIF。`index.js` 改为 5 条同源路由 `/goalnav/asset/dafeiyu/<state>.webm`；`client.js` 删内嵌 GIF，新增 `mascotState(summary)`（失败→受阻；全完成→完成；未批准→思考；活跃/有待办→干活；否则待命）并用 SVG `<foreignObject><video autoplay loop muted playsinline>` 播放；页头、`_internal` 导出同步更新。`tests/dsh.test.js` 覆盖 9 条路由、webm 魔数/类型与五态判定。NOTICE.md 更新为 dsh-pet 来源与 CC BY-NC-SA 4.0 署名；README 描述更新；重生成 `docs/screenshot-sidebar.png`（560x1200 独立预览）。
- 怎么验证：`node --check src/adapters/dsh/client.js` 与 `index.js` 通过；`node --test` → 158 tests / 158 pass / 0 fail（20.4 s）；ffprobe 确认 5 段均 VP9 160x165 24fps ALPHA_MODE=1；无头 Edge（`--headless=old`）经本地静态预览（http://127.0.0.1:8765，模拟 `/goalnav/asset/dafeiyu/*.webm`）渲染，截图里大肥鱼透明显示在节点右上角、无破图、无黑底。
- 阻塞/说明：独立预览不能替代 DSH 真机（桌面窗口输入仍被拒）；DSH 刷新后请用户确认。预览数据仍是旧 v1（n2 缺验收标准），红 banner 属数据非 UI bug。
- 补充（同日）：实测运行中的 DSH（55462）host 仍是旧插件进程，`/goalnav/asset/dafeiyu/*.webm` 返回 404，若只刷新页面会再次破图；因此 5 段 webm 以 base64 data URI 内嵌进 client.js（108 KB → 1.15 MB），`<video src>` 改用 `MASCOT_SRC[mascotAnim]`，宿主资产路由保留备用。`node --test` 仍 158/158；无头预览在把资产路由指向不存在目录（全 404）时渲染结果与有路由时逐字节一致（同 hash，76513 B）。

## 2026-12-25 · 大肥鱼移出节点框：浮在节点上方并留足顶部空间

- 用户反馈：先指出截图里大肥鱼头顶被裁掉一截，又明确「不能放框里，放框外面，框里会盖住文字」。此前鱼以 `fishPos.y - 50` 定位、上探出 SVG viewBox（首行节点 y=MARGIN=20 时鱼顶在 -30），导致顶部被裁。
- 做了什么：`client.js` 顶部新增 `MASCOT_W=68`、`MASCOT_H=70`、`TOP_MARGIN=MASCOT_H+6`；`layoutGraph` 首行 `y` 从 `MARGIN` 改为 `TOP_MARGIN`；鱼定位改为 `translate(fishPos.x + fishPos.w - MASCOT_W, fishPos.y - MASCOT_H - 4)`，即完全浮在节点框上方 4px、右对齐节点右缘，不进入节点框、不遮文字；`foreignObject` 尺寸改用常量。未改节点宽度/文字换行/评分标准位置，也未采纳节点内右侧工位方案（用户否决）。
- 怎么验证：`node --check src/adapters/dsh/client.js` 通过；`node --test` → 158 tests / 158 pass / 0 fail（20.5s）；同步到独立无头 Edge 预览（560x1200，`preview-wide.html`，`--headless=old` + `--virtual-time-budget=5000`）重渲染 `preview-fish-outside.png`（79696 B），目视确认大肥鱼完整显示在顶部节点框上方、无裁切、不遮挡节点内任何文字；截图已覆盖 `docs/screenshot-sidebar.png`。
- 说明：独立预览仍不能替代 DSH 真机，真机效果需用户在 DSH 刷新后确认。

## 2026-12-25 · 侧栏迭代：大肥鱼移到节点右侧、节点原文编辑/删除、连线删除、多节点滚动

- 用户反馈（m05537 等）：大肥鱼不能放在节点框里（会盖住文字），也不能放在节点上方（上下相邻节点时 AI 到底在哪个节点分不清），要放节点框外左侧或右侧；另外节点里的文字是缩写，点节点要看原文并修改、删除；连线既然能连也要能删；步骤多了保持节点大小 + 滚动，不要缩放。
- 做了什么：`src/adapters/dsh/client.js`
  - `MASCOT_W=68`、`MASCOT_H=70`、`MASCOT_PAD=MASCOT_W+8`；`layoutGraph` 画布宽 `contentW + MARGIN*2 + MASCOT_PAD`，节点水平居中于 `MARGIN + (usableW-rowW)/2`；鱼定位 `translate(fishPos.x + fishPos.w + 4, fishPos.y + (fishPos.h-MASCOT_H)/2)`，在节点框右侧、垂直居中、不进框不遮字。
  - 图容器 `.gn-graph-wrap` 改 `overflow:auto`，`.gn-graph` 显式 `width/height`（`max-width:none`），节点固定 176px 宽不随容器缩放，多节点滚动查看（19 节点预览验证）。
  - 节点检查器：标题由 `<input>` 改为 `<textarea>`（完整原文自动换行显示、可改；label「节点原文（标题；节点框内为缩略显示）」），保存修改/删除节点保留（start/goal 不可删、二次确认 armed）；边通过 `gn-edge-hit`（stroke-width 18）点选，检查器提供「翻转方向」「删除边」（二次确认）；工具栏提示改「点选改删 · 拖 ⇄ 翻转」。
  - 检查器改底部浮层：`.gn-insp{position:absolute;left:10px;right:10px;bottom:10px;z-index:6;max-height:58%;overflow:auto}`，移除打开时 `scrollIntoView` 的 effect —— 之前检查器是 `.gn-side-body` 的 flex 兄弟，打开后把图挤到只剩工具栏高度。
  - `ensureStyle()`：页面里已有 `<style id="gn-style">` 时若 `textContent !== CSS` 就覆盖更新 —— 修复 HMR 热重载后旧 CSS 残留（旧 `width:100%` 把 SVG 拉伸约 1.86 倍、鱼被裁）。
- 怎么验证：`node --check src/adapters/dsh/client.js` 通过；`node --test` → 158 tests / 158 pass / 0 fail（21.3s）；真机 DSH（pid 6528，hwnd 1771714，maximum 后 2560x1390）Ctrl+R 刷新后截图目视：大肥鱼在节点框右侧完整显示、节点尺寸固定、图正常；点击边 start→n1 弹出浮层检查器「边 start → n1 / 翻转方向 / 删除边」且图仍可见；点击节点 n2 弹出浮层检查器，textarea 显示完整原文「落盘文档并生成离线视图」，成功标准 sc1、阶段验收、保存修改/删除节点均可见。真机截图裁剪保存为 `docs/screenshot-sidebar-inspector.png`（600x839）。
- 备注：真机点击期间窗口被最大化为 2560x1390（屏幕缩放 0.625），坐标换算按最大化后为准；独立预览数据仍是旧 v1 计划（n2 缺验收标准），红 banner 为数据问题非 UI bug。

## 2026-12-26 · 真机实测：子智能体用插件做多解法数理化题

- 用户要求（m05668）：开子智能体用 GoalNav 插件做多解法数学/物理/化学题，做几次真机实测。
- 做了什么：子智能体 `solver-e2e` 全程用 DSH 插件工具（`goalnav_init/submit_plan/approve/claim/accept/observe/status`）在 `E:\DSHWORK\Agent导航仪\解题实测\{math-01,physics-01,chemistry-01}` 建三个 GoalNav 项目；CLI 只用于插件未暴露的 `verify` / `verify --rerun` / `status --json` / `report`。实测发现 `goalnav_init` 的 string goal 参数与核心 `initProject` 不一致（核心只收对象）→ `src/core/session.js` 的 `initProject` 现接受非空字符串（生成 `g-` 开头 id、`statement`、`success_criteria: [{id:'sc1',text:'目标达成',required:true}]`），并补 `tests/session.test.js` 用例。
- 结果：三题各 7 节点/8 边/3 路线（r-a/r-b/r-c），progress 3/3，approval approved，acceptance 全 pass，traceback 空，claims 5/5 verified，events 分别 16/12/12。math：a²+b²=25（恒等变形 / 解一元二次方程 / 差平方对称式）；physics：t=2 s、x=20 m、v=10√5≈22.36 m/s、θ=arctan2≈63.43° 斜向下（运动分解 / 机械能守恒 / 轨迹+矢量）；chemistry：m(CO₂)=4.4 g、STP 下 V=2.24 L（方程式质量比 / 物质的量 / 碳守恒）。数学先提交缺 stage criteria 且未引用 sc-verify 的 plan v1，`approve` 返回 VALIDATION 阻断（STAGE_NO_CRITERIA、UNREFERENCED_CRITERION），修正 v2 后通过；对 n-b 先 pass 再 fail，traceback 给出 root_cause=n-b、backward [n-b→n-read→start]、forward [n-b→n-verify→goal]，纠正后清空。
- 怎么验证：父会话独立重跑三项目 `node verify.mjs`、`node src/cli.js verify --rerun`、`status --json`（均 7 done/7、criteria 3/3、approved true、traceback 0/0、claims 5 verified），`git status --short` 改动前为空；`node --test` → 159 tests / 159 pass / 0 fail（21.6s，含新增字符串 goal 用例）。
- 发现：accept pass 不直接让 step 节点 done（done 依赖 verified claim 的文件证据）；test 证据在 claim/verify 中默认 recorded，真重跑靠 `verify --rerun`；`status --json` 无 progress/event_count 字段（插件 summary 才有 progress，event 数看 `events.jsonl` 行数）。

## 2026-12-26 · 侧栏审批横幅与多智能体桌宠（用户反馈修复）

- 用户反馈（m06152）：① 审批未就绪时 banner 里是灰掉的「未就绪」按钮，点不了也不知道去哪修；② banner 关不掉；③ 节点显示已完成但计划还写着待审批，自相矛盾；④ 大肥鱼没有名字，多个智能体同时干活时分不清谁是谁。
- 做了什么：`src/adapters/dsh/client.js`
  - 审批横幅：新增 `approvalDismissed` 状态与 `approvalSig`（`plan.version + blockers[code:node]`），✕ 关闭后同签名不再出现、版本/阻断项变化自动重现；未就绪原因每条附「定位 node」按钮；`fixApproval()` 把用户带到首个缺标准的阶段节点；待审批说明「下方 N 个节点已完成」明确为审批前/旧版本的历史认领，并排除 start 常驻完成节点。
  - 多智能体桌宠：新增 `mascotMemberAnim(member, summary)`、`mascotMembers(summary, plan)`；每个活跃节点一条鱼，同一节点取最新触达成员，无活跃节点退化为单鱼（fishNodeId，全完成后落 goal）；鱼下方画 `.gn-fish-tag` 圆角名字框（成员色、≤6 字截断）；`_internal` 导出这两个纯函数。
  - 测试：`tests/dsh.test.js` 新增「dsh sidebar 桌宠：每个活跃节点一条鱼，带成员名字与状态动画」；全套 160 tests / 160 pass。
  - 数据：`tasks/migrate-dogfood.mjs` 把仓库自带 `.goalnav` 的 v1 计划 n2 补上 criteria ['sc1'] → 提交 v2 → 审批，修复本地「已完成但待审批」的真实数据。
- 怎么验证：`node --check src/adapters/dsh/client.js` 通过；`node --test` → 160 tests / 160 pass / 0 fail（20.6s）；独立无头 Edge 预览（`C:\Users\26035\AppData\Local\Temp\gn-preview`，560x1200）用真实 `buildGraph` 负载渲染：两条活跃鱼名字框「研究员」「验收员」清晰、待审批 banner 按钮「批准并开工」+ ✕ 正常、start 节点不再被误算进已完成说明。截图 `C:\Users\26035\AppData\Local\Temp\gn-preview\preview-two.png`、`preview-pending.png`。
- 说明：真机 DSH 侧栏需用户 Ctrl+R 刷新后确认（本会话桌面输入仍被拒 HOST_INPUT_DENIED）。README 已同步。

## 2026-12-26 · 桌宠名字/点击子会话/异常提示 + 多路线切换交接（用户 m06627）
> 注：本节记录的「replan 自动 route.select（auto:true）」「route select --entry-node」「DSH 9 工具 / MCP 13 工具」等已被当日 m07698 的交接语义取代（见文末最新一节）：跨路线连线只登记待审批的 `handoff.request`，由 `goalnav_handoff` 审查后从选定入口续跑。

- 用户要求：① 大肥鱼名字框用子智能体任务短名或成员名，点鱼打开对应子智能体会话，非子智能体不出名字框；会话异常中断时名字下红字提示并在名字框红描边。② 如实汇报上次数学题是否真的开了多分支、哪条路线成功。③ 人在拓扑上画 A 节点 a → B 节点 b 后，模型要正确切方法，不是沿着 A 无用作废；说明从哪继续、位置对不对。
- 做了什么：`src/core/session.js` `computeNext` 重写路线分支：从 `entry_node` 起第一个未完成节点 `target`，其前置只认“已 done 或在 entry 之前”的节点；若有未满足且自身前置都已满足的阻塞节点（在路线内），先返回这些阻塞节点做完再到 `target`，避免 entry 被旧路线活跃节点卡死，也避免重做 B 的入口之前节点。`replanProject` 用 `detectRouteHandoff` 识别 `a→b` 新边（a 在当前路线且 done/active，b 在另一路线）→ `route_switch` 并自动 `route.select`（`auto:true`、`entry_node:b`）。
- `src/adapters/dsh/index.js`：claim/accept/observe 追加 `member_session`（`exec.agent.id`）；新增 `goalnav_select_route` 工具与 `POST /goalnav/route`；plan POST 返回 `saved.route_switch`。MCP 增 `goalnav_select_route`（13 工具）；CLI `route select --entry-node`。
- `src/adapters/dsh/client.js`：`fishSubagent` 仅在 DSH `subagentCatalog` 查到子会话时显示名字框、点击打开该子会话（根会话/非子会话不出框不可点），名字取子智能体 `label`（任务短名）回退成员名；异常中断（inactive 且 `lastTurnCompleted !== true`）名字框红描边 + 名字下红字；头部新增路线芯片（`summary.routing.routes`，点击 `POST /goalnav/route`，显示「从 X 续跑」）。
- 测试：新增 `tests/handoff.test.js` 3 用例（done 节点交接从落点续跑、活跃节点先完成后交接、`entry_node` 不碰 git）；`tests/dsh.test.js` 增 HTTP 端到端（人画 a→b → `route_switch` → 下一步 `b@r-b` → 切回 r-a）和 `member_session` 断言；`examples/w2-fixture/expected-state.json` 重生成（claims 增 `member_session: null`）。
- 真实记录（math-01，`E:\DSHWORK\Agent导航仪\解题实测\math-01\.goalnav`，2026-12-25T15:56:47Z–15:57:52Z）：有 7 节点 8 边 3 路线（r-a/r-b/r-c），但全部 claim 为同一主智能体（`no-member no-session`），依次 claim 了 n-a(r-a)、n-b(r-b)、n-c(r-c)，**没有 `route.select`、没有 `replan`**——三条路线都走了，不是“择一成功”，无法从记录判定哪条失败；也没有截图能证明当时侧栏显示过多分支。
- 怎么验证：`node --test` → **163 tests / 163 pass / 0 fail**；`node scripts/smoke.mjs` → **11/11**；`node evals/run.mjs --check` → precision 1 / recall 1 / falseStopRate 0，gate PASS；`node --check src/adapters/dsh/client.js` 通过。
- 说明：真机 DSH 侧栏桌面输入仍被拒（HOST_INPUT_DENIED），视觉未真机复验；用户刷新页面后确认。README 同步（DSH 9 工具 / MCP 13 工具 / 路线芯片与交接）。

## 2026-12-26 · 多路线择一执行 + 人工连线交接审查语义（用户 m07698）

- 用户要求：① 人画 A→B 连线要按「解法 A 做到一半跳解法 B」理解：先审查 A 的成果（中间数字 / 已完成证明能否复用），再根据实际情况选从 B 起点还是中间节点开始；② 计划有 3 条路线，不应三条全走完，应择一执行——缺路线门禁是设计缺陷，修掉并复测；如实汇报旧 math-01 的真相。
- 旧 math-01 真相：7 节点 / 8 边 / 3 路线（r-a、r-b、r-c），日志里没有 `route.select`、没有 `replan`、没有 `handoff`，同一主智能体依次 claim 了 n-a(r-a)、n-b(r-b)、n-c(r-c)——三条路线全部走完。原因是旧 `appendClaim` 只校验节点存在、无活动路线门禁，`computeNext` 也无路线过滤；目标里又写了「至少 3 种独立解法」，但框架本身没有阻止并行 claim 多路线。
- 修复（`src/core/session.js`、`state.js`、`event.js`、`adapters/dsh/index.js`、`adapters/mcp/server.js`、`cli.js`）：
  - 路线门禁：计划定义了 routes 时，`claim` / `accept` 只能针对当前活动路线节点；跨路线报 `ROUTE_NOT_ACTIVE`（节点不在活动路线）/ `ROUTE_MISMATCH`（claim 自带的 route 与活动路线不符）；待审批交接期间，未开工节点不可 claim（`HANDOFF_REVIEW_REQUIRED`），旧路线已开工节点可完成，验收检查照常。`computeNext` 只沿活动路线从 `entry_node` 起走，返回第一个未完成节点（其前置只认已 done 或位于 entry 之前的节点；若有本身前置已满足但会阻塞 target 的路线内节点，先返回它们），不再列出其他路线节点。
  - 交接语义：`replan` 识别到跨路线连线（`detectRouteHandoff`：from 在当前活动路线且 done/active，to 在另一路线）时只写 `handoff.request`，形成 pending `route_switch`（`{from, to, pending:true, edge}`），**不再自动 `route.select`**；旧路线保持活动。`goalnav handoff --route <r-b> --entry-node <id> --reviewed n-read,n-a --reason "<审查结论>" [--reusable '[{"from_node":"n-a","note":"...","covers":["n-b0","n-b1"]}]']`（CLI / MCP `goalnav_handoff` / DSH `goalnav_handoff`）校验入口之前的 r-b 节点已完成或被 reusable 覆盖，通过后才写 `handoff` 事件、切换活动路线并从 entry_node 续跑；入口可为人画边的目标、B 起点或中间节点，由审查者决定。人手动 `route select` 时若当前路线尚未开工直接切换；已开工只登记 pending request。
  - DSH：Agent 工具 10 个（新增 `goalnav_handoff`，`goalnav_select_route` 仍供人手动切路）；claim / accept / observe 带 `member_session`；`POST /goalnav/plan` 返回 `saved.route_switch`；MCP 14 个工具（新增 `goalnav_handoff`）；路由/交接都走共享 `src/core/session.js`。
- 真机复测 math-02（`E:\DSHWORK\Agent导航仪\解题实测\math-02`，子智能体 math-solver-1 + 父会话充当「人」）：
  1. 阶段一（r-a）：`n-read`、`n-a` 两次 claim 成功（`c-001` analysis.md、`c-002` solution-A.md），未碰 n-b* / n-c / n-verify。
  2. 人画连线：`plan-v2.json` 加边 `n-a → n-b1`，`replan --actor human` → diff edges added；状态 pending（from r-a → r-b，edge n-a→n-b1），旧路线仍活动，`next` 无新节点；人再 `approve` v2。
  3. 模型审查 A 的成果：`solution-A.md` 补充校验已明确写出 `a、b 是 t²−7t+12=0 的两根，即 (t−3)(t−4)=0，取 a=3、b=4`，真实覆盖 r-b 的 `n-b0`（构造方程）与 `n-b1`（求根）；未虚报覆盖 `n-b2`。交接命令 `--entry-node n-b2 --reviewed n-read,n-a --reusable covers [n-b0,b1]` 成功（`handoff` 事件 accepted），**入口不是人画的边目标 n-b1，而是其后的 n-b2**，`next: [n-b2]`。
  4. 从 n-b2 续跑：子智能体写 solution-B.md 并 claim `c-003 n-b2`；写 `verify.mjs` 运行 exit 0（路线 A/B/C 与直接代入四条路径一致 `PASS: a² + b² = 25`）并 claim `c-004 n-verify`（file + test 证据）；最终 `sc-answer`、`sc-verify` 2/2 覆盖，goal done；`n-b0`/`n-b1` 未单独 claim，由 reusable 覆盖；`n-c` 始终未碰。
  5. 事件序列（实际日志核对）：`claim`×4、`goal.update`、`handoff`、`handoff.request`、`plan.approve`×2、`plan.import`、`replan`；无 `route.select`。结论：人画连线后模型没有直接沿 A 作废或机械跳边，而是先审查 A、声明可复用证据、从正确的中间节点 n-b2 续跑，也没有并行执行其他路线。
- 怎么验证：`node --test` → **166 tests / 166 pass / 0 fail**（修了 direction R3 与 w6 两个依赖旧「无路线门禁」判例的测试，改为手写历史日志事件）；`node scripts/smoke.mjs` → **11/11**；`node evals/run.mjs --check` → precision 1 / recall 1 / falseStopRate 0，gate PASS；`node E:\DSHWORK\Agent导航仪\goalnav\src\cli.js status --json` 与事件核对如上；`node verify.mjs` exit 0。
- 说明：真机 DSH 侧栏桌面输入仍被拒（HOST_INPUT_DENIED），侧栏视觉未真机复验（刷新 DSH 窗口确认）；README 已同步最新工具数与交接语义。

## 2026-12-26 · v0.5.1 发版与 dsh-market 插件市场上架（用户 m08289 / m08644）

- 用户目标：发 npm，并「插件市场实测」——澄清指 **dsh-market**（profile 内已启用的 `dshmarket@1.88.11`），不是官方实验性 Discover。
- npm：`goalnav@0.5.1`、`dsh-goalnav@0.5.1` 已发布（dsh-goalnav 依赖 `goalnav@0.5.1`）；两个包 `package.json` 补 `repository`（dsh 子包带 `directory: "src/adapters/dsh"`）、`homepage`、`bugs`，`src/core/export.js` 版本串同步 0.5.1；`npm view ... version` 均返回 0.5.1，`dist-tags.latest` 均为 0.5.1。npm 发布时间 2026-12-26T15:22:26Z（dsh-goalnav）。
- dsh-market 上架：其目录来自 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)（第 185 行只允许安装精选列表来源；通常一天内同步）。向该仓库提 PR：fork → 同步 upstream main → 新分支 `add-goalnav` → 新增 `data/plugins/Jessicaisleep__goalnav--src-adapters-dsh.yml`（url 指向子目录，name `Jessicaisleep/goalnav#dsh`，category workflow，description.en/zh），PR: https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/26923 。23:30 CST 复核：`Submission gate` completed/success（title `Entries look good`，summary `All 1 submitted entry passes: dsh.bundle declared, repo old enough, enough commits.`），PR mergeable=True、merge_state=clean、comments=0。合并前 dsh-market 搜不到 GoalNav，必须等维护者合并 + 目录刷新（外部依赖，不是代码问题）。
- 仓库状态：`Jessicaisleep/goalnav` 改为 **public**（已扫 git 历史无 token/secret 模式），加 topics `dsh-plugin`、`dsh`、`goalnav`、`goal-tracking`、`agent-workflow`；`market/index.json` 版本/发布时间戳更新为 0.5.1 / 1798298546，已推送（76977ae 到公开镜像 [goalnav-market](https://github.com/Jessicaisleep/goalnav-market)，raw.githubusercontent.com 复核 version=0.5.1 / ts=1798298546）；主仓库提交 8eb9dac、9c82e83 已推送 origin/main。
- 怎么验证：`node --test` 166 pass / 0 fail；两个 package.json 与 market/index.json JSON 解析通过；`npm publish` 两次均 + 成功；`npm view` 复核版本与 latest；GitHub API 复核仓库 public、topics、PR mergeable=True、changed_files=1、check success。
- 还没做：dsh-market 实测安装/启用要在 PR 合并且目录刷新后才能做（用户 m08973：发布走 Git PR 即可，DSH 里现在查不到、合并要时间）；若维护者返工，按评论改 yml 推同一分支。本地 goalnav 仓库已干净。
