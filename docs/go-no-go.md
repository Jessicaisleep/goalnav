# GoalNav W8 go/no-go 结论

- 日期：2026-12-25
- 版本：v0.3.0（M4 终版）
- 依据：`evals/final-report.md`、`evals/final-results.json`、`docs/pilot-feedback.md`、`docs/final-verification.md`、`项目总体规划.md` §7.3 / §9

## 结论

**NO-GO（不进入对外推广 / 规模化阶段）**。

GoalNav 保留为**实验性开源工具**：npm 上的 `goalnav@0.3.0` 可安装、可试用，技术能力（证据绑定进度、方向判定、路线/重规划、回放/报告/导出）已闭环；但在补齐真实用户证据之前，不对外宣称"已验证"、不推广、不扩展范围。

## 理由

1. **指标门禁：点估计通过，但证据强度不足。** 15 题 / 59 点自建集上 rules-v0：precision 100%（14/14）、recall 100%（14/14）、误停 0%（0/45）、Brier 0.0783（6 对预测）。但：
   - 训练与评测同源：评测任务与判定规则在同一轮工作中由同一作者定义，属于自建合成集，不是第三方独立评测；
   - 样本小：drift 正类只有 14 个、合法判定 45 个；precision/recall 的 Wilson 95% 下界为 78.5%（低于 85% 门槛），误停率 95% 上界为 7.9%（高于 5% 门槛）；
   - 校准样本 6 对，其中 5 对是合成演示，只有 1 对来自独立运行（run2）。
2. **Pilot 门禁：未达成（0/3）。** 计划要求 3 个 pilot 用户连续使用 ≥2 周；实际没有招募到外部用户，记录见 `docs/pilot-feedback.md`。按 `项目总体规划.md` §7.3「没有真实用户，就没有 W8 的 go 决策」与 §9 Kill criterion 3，不能给出 go。
3. **技术侧未发现致命缺陷。** 全量 `node --test` 149 通过；`smoke` 11/11；`evals/run.mjs --check` PASS；`evals/final-report.mjs` 指标门禁 PASS（点估计）；npm 发布 `goalnav@0.3.0` 成功；干净目录按 README 复现通过（见 `docs/final-verification.md`）。
4. **工程发布限制（未阻塞技术结论）。** GitHub Release 未发布：本仓库没有 git remote，本机也没有安装 `gh`；发布说明已写在 `docs/release-v0.3.0.md`，有远端后可照做。`dsh-goalnav` 插件包留在源码目录 `src/adapters/dsh/`，未单独发布到 npm。

## 后续复评条件（建议时间盒：2 周）

- 招募 ≥3 个真实 coding agent 用户（DSH / Claude Code 等），连续使用 ≥2 周；
- 记录真实任务轨迹与预测/结果对（目标：≥10 条预测对，用于重算 Brier）；
- 做一次人工复核抽查（抽 ≥10 个 verdict）与用户反馈表（`docs/pilot-feedback.md` 模板）；
- 以上都满足后再做一次 go/no-go 评审。若 2 周后仍 0 个用户：按 `项目总体规划.md` §9 Kill criterion 3 处理——由项目拥有者决定转向「证据约束的进度报告器 / 研究产物」，或结束项目。

## 现在不做什么

- 不对外宣称"生产可用 / 已验证"；不做商业化与规模化推广；
- 不继续扩展功能（v0.3.0 为冻结范围，之后只修 bug 与补测试/文档）；
- 不把合成集指标当作真实场景证据引用。
