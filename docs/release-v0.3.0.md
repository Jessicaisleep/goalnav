# GoalNav v0.3.0 Release Notes（M4 终版，实验性）

- 日期：2026-12-25
- 包：`goalnav@0.3.0`（npm，MIT）；DSH 薄壳源码：`src/adapters/dsh/`（`dsh-goalnav` 0.3.0，未单独发布 npm）
- 定位：**实验性开源工具**；W8 go/no-go = **NO-GO（不推广）**，原因见 [`docs/go-no-go.md`](go-no-go.md)。

## 这一版有什么

- **W5 多路线与分支后果**：`route add/list/select`、路线卡片（预期证据/成本/风险/可逆性/证伪信号/验证方式）、`route→git branch`（`goalnav/<goal>/<route>`，切换前自动 commit WIP，events/证据保留）、HTML 多路线与卡片。
- **W6 可达性、归因、重规划、校准**：
  - `current node → goal` 可达性（图搜索）与 `route_infeasible` 归因（`attribution: route`）；
  - 路线级失败（同一路线累计无效 claim / 失败 outcome ≥2）；
  - `replan` 事件 + 新计划版本（旧版本保留）+ diff；
  - `prediction` / `outcome` 事件与 `calibrate`（Brier、可靠性分桶、按路线、配对/未配对计数）；
  - MCP 工具扩到 10 个（+ `goalnav_replan` / `goalnav_predict` / `goalnav_outcome` / `goalnav_calibrate`）。
- **W7 回放、报告、导出**：
  - `replay --at n --out view.html`（带判定时间线）；
  - `report`（markdown/JSON，事实 + 判定时间线 + 校准 + 未解决风险）；
  - `export --format jsonl|otel`（`goalnav.export/1` 与 OTLP/JSON trace）；
  - 视图：证据抽屉开关、stale 药丸、判定时间线。
- **W8 终验**：
  - 15 题 / 59 点终评（T11–T15：证据过期、路线偏离、死路不可达、路线累计失败、选路推进）；
  - `evals/final-report.mjs` 终评 + 校准报告（Wilson 95% CI）；
  - `scripts/demo-30s.mjs`（实测 2.9s）；
  - 故障排查文档与 MCP/DSH 安装说明。

## 终评数字（2026-12-25，自建合成集）

| 指标 | 实测 | 备注 |
|---|---|---|
| precision（drift 正类） | 100%（14/14） | Wilson 95% 下界 78.5% |
| recall | 100%（14/14） | Wilson 95% 下界 78.5% |
| 误停率 | 0%（0/45） | Wilson 95% 上界 7.9% |
| uncertain 比例 | 8.5%（5/59） | 单独报告 |
| Brier | 0.0783（6 对） | 5 对合成 demo + 1 对真实 run2 |
| B1 基线 | P 24.4% / R 71.4% / 误停 68.9% | char-trigram 余弦 |

> 声明：合成集、标注与规则同轮定义、非第三方独立评测；样本小，区间不满足对门槛的统计证明。真实 pilot：**0/3 未达成**（见 `docs/pilot-feedback.md`）。

## 已知限制

- 真实用户证据缺失（pilot 0/3）；go/no-go 为 NO-GO（不推广）；
- `dsh-goalnav` 仍只注册 W4 的 6 个核心工具（完整能力走 CLI / MCP 10 工具）；
- 校准样本仅 6 对；路线成本为估算区间，不做 LLM 成本预测；
- GitHub Release 未创建（本地仓库无 remote、无 `gh`）；有远端后：`gh release create v0.3.0 -F docs/release-v0.3.0.md`；
- 路线级失败阈值、可达性判定本次已覆盖 T13/T14，但仍是合成场景。

## 安装与 30 秒 demo

```bash
npx -y goalnav@0.3.0 --help
# 或
npm i -g goalnav@0.3.0
```

```bash
node scripts/demo-30s.mjs --out docs/demo-30s   # 2.9s：init→plan→claim→verify --rerun→predict/outcome→check→open→report
```

## 复现与验证

```bash
pnpm install
node --test                  # 149 pass
node scripts/smoke.mjs       # 11/11
node evals/build-seed.mjs && node evals/run.mjs --check
node evals/final-report.mjs
```

干净环境记录见 [`docs/final-verification.md`](final-verification.md)。
