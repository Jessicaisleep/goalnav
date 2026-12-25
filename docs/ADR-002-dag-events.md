# ADR-002：DAG 计划与事件溯源

- 状态：已接受
- 日期：2026-12-25
- 决策人：goalnav 项目

## 背景

长程 agent 的计划不是一条线性步骤列表：一个里程碑可能依赖多个前置步骤，两个分支可以并行推进，
一条路线失败后需要显式重规划而不是偷偷改图。进度也不能只存"当前状态"——那样无法回答
"它是怎么走到这里的""当时证据是什么"。

## 决策一：计划是 DAG，不是树

- `plan.vN.json` 包含 `nodes`（`start` / `goal` / `step` / `milestone` / `decision`）、`edges`（有向依赖）、
  `routes`（命名路线，引用节点序列）。
- 节点可以有多个父节点（例如 n4 跑测试同时依赖 n3 实现和 n2 决策）；树无法表达这种多父依赖。
- 校验在 schema 层完成：节点 id 唯一、边端点存在、无重复边、无自环、Kahn 判环、route 节点存在且首尾分别可由
  start 到达 / 可到达 goal；`goal criteria` 引用必须存在于 goal.json。
- 非法计划整体拒绝（退出码 2），不落盘半成品。
- 计划版本只增不改：`plan.v1.json`、`plan.v2.json` …；旧版本永久保留，供回放与 diff 使用。

## 决策二：`events.jsonl` 是唯一事实来源

- 事件只有追加，不改写；每行一个 JSON，文件顺序即时间序。
- W1 最小事件集：`claim`、`observation`、`plan.import`（另记录 `goal.update` 以保存 goal 初建哈希）。
- `state.json`、`view.html` 全是派生结果，可随时删除重建；派生函数 `deriveState` 输入 events + goal + 最新 plan。
- 判定（verdict）不入事件流——它是带引擎版本的派生结果，避免机器判断污染事实。
- 所有派生按事件顺序稳定输出；`--now` 注入时间，便于测试与重放。

## 被否决的替代方案

| 方案 | 否决原因 |
|---|---|
| 树形计划 | 无法表达多父/并行依赖；跨分支共享里程碑会迫使复制节点 |
| 只存 state.json | 丢失历史，无法回放、无法审计证据；状态不可重建 |
| 可编辑的图数据库 | 违背"计划版本只增不改"；用户/agent 可静默改图绕过审批 |
| 事件流中存 verdict | 规则升级后历史判定无法重算；机器判断与事实混淆 |

## 后果

- 正面：任何时刻状态可重放；replan 只需追加新 plan 版本 + 事件；视图与报告可重新生成。
- 负面：事件 schema 需要向前兼容（W1 冻结，后续只加可选字段）；派生函数需要稳定排序与注入式时间。
- 对 W1 的约束：`plan import` 必须校验通过才能写盘；`verify` 必须重算全部 claim 的证据。

## 实现位置

- 事件 schema：`src/schema/event.js`
- 计划校验：`src/schema/plan.js`、`src/core/validate-plan.js`
- 存储：`src/core/store.js`
- 状态派生：`src/core/state.js`
