# ADR-003：证据绑定与状态机

- 状态：已接受
- 日期：2026-12-25
- 决策人：goalnav 项目

## 背景

没有证据的"我做完了"只是声称。GoalNav 的核心卖点是：进度状态必须由证据派生，
且证据失效后状态能自动降级。问题在于：证据怎么校验？哪些证据算数？claim、节点、标准、目标
之间怎么联动？

## 决策：证据与状态的确定性规则

### 证据 kind

| kind | 字段 | 校验 | 通过后状态 |
|---|---|---|---|
| `file` / `artifact` | `path`（必填），`sha256`（可选快照） | 文件存在则计算 sha256；claim 自带 `sha256` 或已记录快照与当前不符 → `stale` | `verified` |
| `git` | `commit`（必填，支持 `HEAD`），`path`（可选） | `git rev-parse` 解析为完整 sha；`git cat-file -e <sha>^{commit}`；带 path 时查 `<sha>:<path>`；失败 → `invalid` | `verified` |
| `test` | `cmd`（字符串）、`exit`（数字） | 不执行命令！只记录；`exit === 0` → `recorded`，非 0 → `invalid` | `recorded` |

- **相对路径基准**：统一以**调用 CLI 时的 cwd** 为基准（`claim` / `verify` 都一样），写死并测试。
- **快照**：`claim` 时若文件证据未带 `sha256`，CLI 立即计算并写入事件；
  之后 `verify` 复算并与事件里的快照比对。这就是"hash 变更后可失效"的机制。
- **不执行任意命令**：`verify` 永远只读，不执行 `test.cmd`；`--rerun` 留给 W2 且必须人工显式触发。
- **git 证据**：`claim` 时把可解析的 `commit`（如 `HEAD`）归一化为完整 sha 再落盘，避免之后 HEAD 漂移误判。

### claim 状态

对每条 claim 重新核验全部 evidence：

1. 任一证据 `stale` → claim `stale`；
2. 否则任一证据 `invalid` → claim `unverified`（证据链不完整，不算数）；
3. 否则证据全部有效（`verified`/`recorded`）且至少一条 `verified` → claim `verified`；
4. 否则仅有 `recorded` 证据 → claim `linked`；
5. 无证据 → claim `unverified`。

`rechecked` 预留给 W2 的人工重跑（test 经人工复核后可升级），W1 不产生。

### 节点状态（派生，不手写）

- `start`：计划导入后 `done`。
- `goal`：所有 `required` 成功标准都被落在该节点（或任意节点）上的 `verified` claim 覆盖 → `done`；
  部分覆盖 → `active`；否则 `pending`。
- `step` / `milestone` / `decision`：
  1. 有 `verified` claim → `done`；
  2. 曾有 verified 证据但现已失效（claim `stale`，或带 sha 快照的文件证据变为 `invalid`）→ `stale`；
  3. 有 `linked` / `unverified` claim 或 `observation` → `active`；
  4. 否则 `pending`。
- 无匹配节点的事件 → `offplan` 区，不计入任何路线进度（W2 完善计数，W1 保证不报错）。

### 标准覆盖与目标状态

- 只有 `claim.status === "verified"` 且 claim 所在节点 `criteria` 引用了该标准，才算 `covered`；
- `covered_by` 记录 claim id（按事件顺序）；
- `goal` 状态：required 全覆盖 → `done`，部分覆盖 → `active`，否则 `pending`。

### "没有证据不算完成"

- 无证据 claim 也被接受（不阻塞 agent），但 claim `unverified`、节点不点亮、标准不覆盖。
- `test` 证据只记录不执行，因此 test-only claim 为 `linked`：节点 `active`，不覆盖标准、不点亮目标。

## 已知限制

- 文件被**删除**时证据 `invalid`；节点判定为 `stale` 依赖事件里留有 sha 快照（CLI 创建的 file 证据都有）。
  手工直接写入 events 的 file 证据若从未有快照，删除后只能识别为 `invalid → unverified → active`。
- git commit 对象消失（如历史被重写）时按 `invalid` 处理，不回溯"曾 verified"；W2 会记录复核状态。
- 本 ADR 的规则只覆盖 W1；方向判定（advance/detour/drift/uncertain）见 W3，不在本周实现。

## 影响

- 正面：状态可重放、可测试、可解释；证据变化对状态的影响完全由规则决定。
- 负面：需要精确处理"快照"与"失效"的边界；W2 需要扩展 recheck 状态与 offplan 计数。

## 实现位置

- 证据校验：`src/core/evidence.js`
- 状态派生：`src/core/state.js`
- 事件 schema：`src/schema/event.js`
