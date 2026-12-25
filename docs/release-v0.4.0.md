# goalnav v0.4.0 发布说明

日期：2026-12-25 · 类型：实验性扩展版本（不影响 v0.3.0 数据格式，新增可选字段/事件类型）

## 新增

- **阶段验收标准归属**：`goal.success_criteria` + 每个阶段节点 `criteria` 必填；阻断项 `UNREFERENCED_CRITERION` / `STAGE_NO_CRITERIA` / `NO_PLAN`；`goal` 节点汇合全部必需标准。
- **审批门禁**：`event.type = approval` 绑定 `plan.version + sha256`；未批准时 `claim` / `accept` 返回 `APPROVAL_REQUIRED`（退出码 2）；重规划后需重新批准。CLI `approve`、MCP `goalnav_approve`、DSH 工具与 `POST /goalnav/approve`。
- **失败倒查**：`accept --fail`（MCP / DSH `goalnav_accept`、`POST /goalnav/accept`）写 `acceptance` 事件并把节点置为 failed；`traceback.chains` 给出 `backward`（逆依赖找根因）与 `forward`（根因到终点的最少重验路径）。
- **DSH 右侧栏 GoalNav 拓扑编辑器**：节点/边/分支增删改、拖动反转边、撤销；`GET/POST /goalnav/plan`（sameOrigin、1MB）。
- **团队可视化**：事件 `member` 字段（`claim`/`observe`/`acceptance`，缺省回退 `actor`）；`deriveTeam` 团队条、节点成员徽章；大肥鱼 GIF 工位（`/goalnav/asset/dafeiyu`，可在侧栏关闭；素材非商业署名见 `src/adapters/dsh/assets/NOTICE.md`）。
- **GitHub Issues 同步**：`src/core/github-plan.js` + `scripts/github-sync.mjs`；目标/计划 → Issues + sub-issues + blocked_by + Mermaid，见 [github-issues.md](github-issues.md)。

## 验证

- `node --test`：158 pass / 0 fail。
- `npm run smoke`：11/11。
- `node evals/run.mjs --check`：rules-v0 P100% / R100% / 误停 0% PASS。
- `npm view goalnav@0.4.0 version` → 0.4.0；`npx -y goalnav@0.4.0 --version` → 0.4.0。
- GitHub：tag `v0.4.0`；Release https://github.com/Jessicaisleep/goalnav/releases/tag/v0.4.0 ；Issues #1–#10（#2/#3/#5/#6/#7/#8/#9 关闭，#4/#10 保留）。

## 已知限制

- DSH 侧栏真机点击验收尚未完成：当前会话对 DSH 窗口的输入被拒（`HOST_INPUT_DENIED`），仅有路由级与 client 纯函数测试佐证；`GET /goalnav/summary` 直连返回 401（需要 DSH 会话鉴权）。
- pilot 0/3，go/no-go 仍为 NO-GO，见 `docs/go-no-go.md`。
- 再次提醒：`.tools/` 与 `.goalnav/` 不入库；素材 GIF 非商业使用。
