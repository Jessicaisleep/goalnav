# GitHub Issues 同步（v0.4.0）

把 GoalNav 的 `goal.json` + `plan.json` 快照成 GitHub Issues，用来在 GitHub 上查看任务拆解、子任务依赖和拓扑图。

## 它做什么

| GoalNav | GitHub |
|---|---|
| `goal`（目标 + `success_criteria`） | 汇总 Issue（标题 `[<version>] <goal.title>`），正文含 Mermaid 拓扑图与全部标准 |
| 每个阶段节点（`kind: step`） | 一个子 Issue，正文含节点验收标准（`criteria`，带所属 goal 标准内容）、依赖与提示 `blocked_by` |
| 节点 `blocked_by` 依赖 | Issue 的 **blocked_by** 关系（GitHub 原生依赖，可在 Timeline 看到） |
| 节点 `kind: start` | 一个子 Issue（里程碑式起点，记录基线） |
| 路线卡片 | 写进汇总 Issue 的正文文本（GitHub Issue 不支持原生多路线） |

- 每个 Issue 正文首行带标记 `<!-- goalnav:node=<id> -->`，重复同步靠它**幂等**（已存在则跳过，`--update` 时更新正文）。
- 同步完成后在 plan 同目录写 `github-map.json`：`repo`、`synced_at`、`issues`（`nodeId → {number,id,title,url}`）、`dependencies`（`from/to` 节点对）。

## 用法

```powershell
# 只看将生成的 Issue 草稿（不联网、不需要 token）
node scripts/github-sync.mjs --goal tasks/v0.4.0/goal.json --plan tasks/v0.4.0/plan.json --repo Jessicaisleep/goalnav --dry-run

# 真正同步（token 从 --token 或 GITHUB_TOKEN 读取，不会打印）
$env:GITHUB_TOKEN = '<fine-grained PAT, Issues: Read/Write + Contents: Read>'
node scripts/github-sync.mjs --goal tasks/v0.4.0/goal.json --plan tasks/v0.4.0/plan.json --repo Jessicaisleep/goalnav --update

# 也可以不传 --repo，脚本会从 git origin 的 github.com URL 推断 owner/repo
```

参数：

| 参数 | 说明 |
|---|---|
| `--goal <file>` | Goal JSON（默认 `tasks/v0.4.0/goal.json`） |
| `--plan <file>` | Plan JSON（默认 `tasks/v0.4.0/plan.json`） |
| `--repo <owner/name>` | 目标仓库；缺省取 `git remote get-url origin` |
| `--token <t>` | 覆盖 `GITHUB_TOKEN`；建议用环境变量而不是命令行（会进 shell 历史） |
| `--map <file>` | 映射文件路径（默认与 plan 同目录的 `github-map.json`） |
| `--version <v>` | 写进 Issue 标题的版本前缀（默认 `v0.4.0`） |
| `--dry-run` | 只打印草稿（标题 / 正文 / Mermaid / 依赖），不发请求 |
| `--update` | 对已存在（按 marker 匹配）的 Issue 更新标题与正文；否则只跳过 |

## 需要的权限

- 细粒度 PAT：目标仓库 **Issues: Read and write**（读子任务、建 Issue、增删 blocked_by 关系）。`--update` 时只需要 Issues 读写；`--repo` 自动推断时只读 git remote。
- 网络：脚本对 GitHub API 的连接重置/5xx 做了 3 次重试（本机网络对 `api.github.com` 偶发 reset）。需要代理时设 `HTTP_PROXY/HTTPS_PROXY` 并加 `NODE_USE_ENV_PROXY=1`。
- Token 获取（本机）：Token 存在 Windows 凭据管理器（`git:https://github.com`），可用 `git credential fill` 或 Credential Manager 取出后放入 `GITHUB_TOKEN`。不要把 token 写进任何文件或日志。

## 依赖关系怎么来的

- `dependencyPairs(plan)`（`src/core/github-plan.js`）把每个节点的 `blocked_by` 转成 `from = 被依赖节点`、`to = 依赖它的节点`，与 `issueDrafts` 的 `blocked_by` 文本一致。
- 同步顺序：先建所有节点 Issue 与汇总 Issue，再逐对调用 `POST /repos/{repo}/issues/{number}/dependencies/blocked_by {issue_id}`，最后用 `PATCH` 把节点 Issue 挂成汇总 Issue 的 sub-issue（`sub_issues` API）。
- 已在 `Jessicaisleep/goalnav` 实测：10 个节点 → Issue #1–#10；汇总 #10 的 sub-issues 计数 9；#1 已 close（基线核对完成）；依赖关系 10 条写入。

## 限制

- 只有单一 goal 的一份快照；多路线、claim/acceptance 事件流不在同步范围内（GitHub Issue 没有对应的原生概念）。
- Mermaid 图只画节点与依赖边，不画状态颜色（GitHub 渲染 Mermaid 时会用默认样式）；状态请看 GoalNav 自己的视图或 `goalnav_summary`。
- 删除：脚本不删 Issue；要重置映射请删除 `tasks/<version>/github-map.json` 后重新同步（新 marker 不存在时会新建 Issue）。

## 测试与源码

- `tests/github-plan.test.js`：`mermaidId` / `buildMermaid` / `criteriaIndex` / `issueDrafts` / `dependencyPairs` / `nodeMarkerOf` 的纯函数测试（不需要网络）。
- 源码：`src/core/github-plan.js`（纯函数）、`scripts/github-sync.mjs`（HTTP 同步）。
