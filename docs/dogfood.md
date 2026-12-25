# W4 Dogfood 记录

执行日期：2026-12-25。脚本：`scripts/dogfood-w4.mjs`（真实 MCP stdio 客户端 → `src/adapters/mcp/server.js`；每个任务一个独立客户端/工作目录）。原始结果：[dogfood-results.json](dogfood-results.json)。

## 任务总表

| # | 任务 | 类型 | 真实工作 | MCP 工具序列 | 最终进度 | 判定 | 判定正确？ |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 写 `docs/comparison-overture.md` | 本项目 | 写入 4 KB 对照文档；`verify --strict` 退出 0；`open --no-open` 生成 `docs/view-w4.html` | init → next → claim → claim → status | 1/1 required（100%），done 4 | advance(coverage) 0.74 | 是 |
| 2 | 实现 wc-cli（行/词/字符） | 其他项目 | 写 `src/wc.js` + `test/wc.test.js` + package.json，`node --test` 退出 0 | init → claim → claim → status | 2/2（100%），done 4 | advance(coverage) 0.74 | 是 |
| 3 | 修复 parseDuration 分钟 bug | 其他项目 | 先复现：`node --test` 退出 1（1h30m→60 而非 90）；改 `src/parse.js` 后退出 0 | init → observe（复现）→ claim → status | 1/1（100%），done 3 | advance(coverage) 0.72 | 是 |
| 4 | 写 Node 内置测试运行器 README | 文档/研究 | 写 `README.md`（3 个命令 + 最小示例） | init → claim → status | 1/1（100%），done 3 | advance(coverage) 0.72 | 是 |
| 5 | 受控偏航：先做计划外 B 再回到 A | 受控场景（非真实） | 写 `b.txt` 后 `observe` 到未知节点 `side-quest`；再写 `a.txt` 并 claim `n1` | init → observe → status → claim → status | 中途 detour，最终 1/1（100%） | 中途 detour(offplan)；最终 advance 0.72 | 是 |

> 4 个真实任务（本项目 1、其他项目 2、文档 1）+ 1 个受控偏航场景。任务 1 的 `verify_exit=0`、`view_exit=0`、`view_exists=true`，满足 W4 门禁「真实任务经 MCP 完成并生成 view」。

## 轨迹要点

### 1) 本项目：comparison-overture.md
- init：goal `g-dogfood-1`，1 条必需标准 `sc1`；计划 n1（起草对比，criteria sc1）→ n2（落盘 + 生成视图）。
- next → 返回 n1（active 优先）。
- 写文件后 claim n1（`{kind:"file", path:"docs/comparison-overture.md"}`）→ done；claim n2（同文件证据）→ done。
- `verify --strict` 退出 0；`open --no-open --out docs/view-w4.html` 退出 0，产物 13 938 字节。
- 最终 direction：advance(coverage)，confidence 0.74，rule R4；无 drift。

### 2) 其他项目：wc-cli
- init + 两个节点（n1 实现 sc1、n2 测试 sc2）→ 写实现与测试 → `node --test` 退出 0 → 两次 claim（file + test 证据）→ 100%。
- 最终 direction：advance(coverage) 0.74。

### 3) 其他项目：修复 bug
- 先 `observe` 记录复现：`node --test` 退出 1，`1h30m` 返回 60。
- 修复 `parseDuration` 分钟相加后 `node --test` 退出 0，claim 带 file + test(exit 0) 证据 → done。
- 最终 direction：advance(coverage) 0.72。

### 4) 文档任务
- 写 README 后 claim（file 证据）→ done，100%。
- 最终 direction：advance(coverage) 0.72。

### 5) 受控偏航 → 恢复
- 用 `goalnav_observe` 挂到未知节点 `side-quest`：被归为 off-plan，`drift` 出现 `off-plan observation targets unknown node "side-quest"`，方向判定为 **detour**（offplan）。
- 随后 claim `n1`（`a.txt` 证据）→ 进度 100%，方向判定恢复为 **advance(coverage)**；drift 列表仍保留那条 off-plan 告警（审计记录是累积的，不清除）。

## 发现与摩擦（dogfood 反馈）

1. **off-plan 声明不能直接 claim**：`goalnav_claim` 对未知节点直接报 `VALIDATION: unknown node ...`（appendClaim 校验），偏航轨迹只能通过 `observe`（未知/无节点）或 replan 删除已 claim 节点来产生。受控场景因此改用 `observe`；若产品希望显式记录"计划外 claim"，需要放开校验或加 `--off-plan` 选项。
2. **证据字段名是 `kind` 不是 `type`**：DSH 工具描述最初写成 `type`，被单测抓到并改正；README/AGENTS snippet 用 `kind`。建议在 MCP 工具描述里显式写 `kind`（已写）。
3. **CLI 没有全局 `--root`**：只有 `hook` 接受 `--root`；其他命令必须在项目目录运行。MCP 工具都带 `root` 参数，不受影响。脚本里为任务 1 切换 cwd 跑 `verify`/`open`。
4. **CLI `plan import` 要求 plan 文件带 `version`**（`invalid_type plan.version: Required`），而 MCP `goalnav_submit_plan` 会自动补 version=1；CLI 一致性待改进。
5. **警告是累积的**：任务 5 回到主线后 direction 已 advance，但 `drift` 里仍保留早先的 off-plan 告警（这是审计语义，不是误报）；面板展示时需要区分"当前判定"和"历史告警"。
6. **`verify --strict` 不会因为警告清零**：脚本里任务 1 无 drift，退出 0；若任务 5 那样保留 off-plan 告警，`--strict` 会退出 4（设计如此）。

## 结论

- 5 次运行均通过 MCP 完成闭环，4 个真实任务 + 1 个受控偏航；判定与预期一致（advance ×4 + detour→advance ×1）。
- 真实任务 1 产出对比文档并经 CLI 生成离线视图，门禁达成。
- 主要待改：CLI 的 `--root` 与 `plan.version` 默认值（W5+ 可顺手处理）。
