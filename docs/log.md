# 开发日志（W1）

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
