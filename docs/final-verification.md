# v0.3.0 最终验证记录（W8 D4）

日期：2026-12-25 · 环境：Windows 11 + Node v24.22.3 + pnpm 11.28.5 + Git 2.55.0（PowerShell 7）

## 结论

- **技术门禁全部通过**（本地仓库与干净 clone 均通过）：149/149 测试、smoke 11/11、评测门禁 PASS、终评指标门禁 PASS、30 秒 demo 2.9s 完成。
- **发布完成**：`goalnav@0.3.0` 已发布到 npm（38 files，unpacked 299.8 kB，shasum `b5a2761c4cdf1192d26583d015c69567b0989df5`），`npm view goalnav@0.3.0 version` → `0.3.0`，`npx -y goalnav@0.3.0 --help` 可执行并输出 `goalnav 0.3.0`。tag `v0.3.0` 指向 `d746646`。
- **产品门禁未通过**：pilot 0/3、0 天 → 按 `docs/go-no-go.md` 结论为 **NO-GO（不进入对外推广/规模化）**，保留为实验性工具；复评条件见 go/no-go。

## 一、正式仓库（`E:\DSHWORK\Agent导航仪\goalnav`）

| 检查 | 命令 | 实际读数 |
|---|---|---|
| 单元/集成测试 | `node --test` | tests 149 / pass 149 / fail 0 |
| 端到端 smoke | `node scripts/smoke.mjs` | 11/11 checks passed，退出 0 |
| 评测种子 | `node evals/build-seed.mjs` | built 15 tasks, 59 labeled points |
| 评测门禁 | `node evals/run.mjs --check` | rules-v0：P 100%（14/14）、R 100%（14/14）、误停 0%（0/45）、uncertain 8.47%（5/59）；gate PASS；B1 基线 P 24.39% / R 71.43% / 误停 68.89% |
| 终评报告 | `node evals/final-report.mjs` | W8 metric gate PASS；Brier 0.0783（6 对）；precision/recall Wilson 95% CI 78.5%–100%，误停率 CI 0%–7.9% |
| 30 秒 demo | `node scripts/demo-30s.mjs` | done in 2.9s（临时目录，13 步全成功） |

## 二、干净 clone 复现

位置：`C:\Users\26035\AppData\Local\Temp\goalnav-clean-25f918c9`（`git clone` 自本地仓库）

- `git log --oneline -1` → `d746646 W8: 15-task final eval, calibration report, 30s demo, v0.3.0 docs & release`；`git tag --points-at HEAD` → `v0.3.0`。
- **安装遇到的真实问题**：默认 `pnpm install` 在本机失败，报
  `[EPERM] EPERM: operation not permitted, symlink 'C:\Users\26035\AppData\Local\Temp\goalnav-clean-25f918c9' -> 'D:\Program Files (x86)\DSH_Data\.pnpm-store\v11\projects\ab81ae8a74819a10b36d39b5f155233f'`
  （pnpm `registerProject → prepareStoreDir` 创建 store 项目链接时无权写入 `Program Files` 下的 store）。
- **处理**：`pnpm install --store-dir "$env:TEMP\pnpm-store-goalnav" --package-import-method copy`；本机前两次仍偶发失败，第三次退出 0（`Done in 11.6s using pnpm v11.28.5`，94 包），`node_modules/zod` 存在。已把该条写入 README 故障排查。
- 安装成功后的干净 clone 读数：
  - `node --test` → tests 149 / pass 149 / fail 0
  - `node scripts/smoke.mjs` → smoke: 11/11 checks passed
  - `node evals/build-seed.mjs` → built 15 tasks, 59 labeled points
  - `node evals/run.mjs --check` → rules-v0 P 1 / R 1、误停 0、uncertain 5/59（8.47%）、gate PASS
  - `node evals/final-report.mjs` → W8 metric gate PASS
  - `node scripts/demo-30s.mjs` → done in 2.9s

## 三、发布与外部入口

- npm：`npm publish`（`+ goalnav@0.3.0`，registry `https://registry.npmjs.org`，tag latest）；发布后即刻 `npm view` 曾 404（传播延迟），随后查询返回 `0.3.0`。
- npx：在临时目录 `npx -y goalnav@0.3.0 --help` 成功，输出 `goalnav 0.3.0 — GPS navigator for long-horizon AI agents`。
- `dsh-goalnav` 仅以源码目录形式交付，未单独 npm publish；DSH 适配器保持 6 个核心工具（W7 遗留说明）。
- Git：本仓库无 remote、本机无 `gh`，**GitHub Release 未做**；发布说明已写入 `docs/release-v0.3.0.md`。

## 四、未验证 / 限制（不在门禁内）

- pilot 0/3、0 天：未达成，不得声称真实用户使用过；相关说明见 `docs/pilot-feedback.md`。
- 评测为自建合成集（15 题 59 点），标注与规则同轮定义，非独立盲测；Wilson 置信区间下界低于 85%、误停上界高于 5%，Brier 仅 6 对且 5 对来自演示。
- 主机为 Windows：`pnpm install` 的 EPERM 问题属本机环境限制；未在 Linux/macOS 复测。
- 本次干净 clone 用 `git clone` 本地仓库，未从 GitHub 远端 clone。

## 五、本次收尾说明

tag `v0.3.0` 固定指向已完成干净复现的 `d746646`（npm 包内容也来自该提交）。`docs/final-verification.md`、README 的 pnpm 故障排查行与 `docs/log.md` 的实测读数补正是该提交之后的**纯文档提交**，不改变任何代码、版本号或 npm 包内容。
