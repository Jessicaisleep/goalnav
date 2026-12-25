# GoalNav 导出规范与接入说明（W7）

本文档说明如何把 GoalNav 的事件账本导出为 **JSONL**（本项目的规范）与 **OTLP/JSON trace**（给可观测性后端），以及把结果送进 Langfuse / LangSmith 的最短路径。所有命令在 Windows PowerShell 与 Linux/macOS 下等价，示例用 bash 引号。

## 0. 准备

```bash
cd goalnav
pnpm install                       # 仅首次
mkdir -p demo-proj exports && cd demo-proj   # 所有命令都在含 .goalnav 的项目目录里执行
node ../src/cli.js init --file ../examples/demo-cli-json/goal.json
node ../src/cli.js plan import ../examples/demo-cli-json/plan.v1.json
node ../src/cli.js observe --node n1 --kind reading --summary "读代码"
node ../src/cli.js export --out ../exports/demo.jsonl
node ../src/cli.js export --format otel --out ../exports/demo.otel.json
```

> 导出/报告/replay 与其它命令一样，从**当前工作目录**的 `.goalnav/` 读取项目（向上不查找）。`--at <n>` 是 **0-based 事件索引（含第 n 条）**；省略则导出全部事件。导出是只读操作，不会改 `.goalnav/`。

## 1. 命令

| 命令 | 产物 |
|---|---|
| `goalnav export [--format jsonl\|otel] [--at <n>] [--now <iso>] [--out <file>]` | 默认 `jsonl`，stdout 输出文本；`--out` 写文件（UTF-8） |
| `goalnav report [--at <n>] [--json] [--now <iso>] [--out <file>]` | markdown 事实报告（或 JSON 数据） |
| `goalnav replay --at <n> [--out <file>] [--now <iso>] [--json]` | 第 n 条事件后的离线 HTML（带判定时间线）或 JSON 状态 |

`--now` 只影响派生状态里的 `generated_at`（`report` / `export` 的时间戳），固定 `--now` 可让产物逐字节可复现。

## 2. JSONL 规范 `goalnav.export/1`

UTF-8，每行一个紧凑 JSON 对象，行尾 `\n`。记录出现顺序固定：

| 顺序 | `record` | 字段 |
|---|---|---|
| 1 | `header` | `schema: "goalnav.export/1"`、`exported_at`、`goal_id`、`at`（导出到的最后一个事件索引）、`event_count`（前缀事件数） |
| 2 | `goal` | `goal`：完整 `goal.json` 对象（statement、success_criteria、constraints、budget） |
| 3.. | `plan` | 每个在事件前缀里被 `plan.import` / `replan` 引用的计划版本一条：`version`、`plan`（完整 DAG） |
| 之后 | `event` | 按顺序每条：`index`（0-based）、`event`（原始事件对象，含 event schema 版本） |
| 最后 | `state` | `at`、`state`（`replayState` 派生结果：节点/声明/证据/路线/告警等） |

要点：

- 记录之间没有外键，`event.index` 就是时间顺序；`state` 是冗余快照，方便消费方跳过重算（重算请用 `replayState`，见 `src/core/replay.js`）。
- `at` 前缀只包含该前缀引用到的计划版本与事件；之后的计划/事件不会出现。
- 文件没有 BOM；不要对行做换行折行。消费方按 `record` 字段分派即可，未知字段忽略。

**自检**（Node ≥ 24）：

```bash
node -e "const l=require('fs').readFileSync('../exports/demo.jsonl','utf8').trim().split('\n').map(JSON.parse); console.log(l.map(r=>r.record).join(' '), l.length)"
# 期望：header goal plan ... event ... state <总行数>
```

## 3. OTLP/JSON trace

`--format otel` 输出标准 **OTLP/JSON `resourceSpans`**（字段为 camelCase，`*UnixNano` 为字符串纳秒时间戳）。结构：

- `resource.attributes`：`service.name = goalnav`、`service.version`、`goalnav.goal_id`。
- `scope.name = goalnav`。
- 每个导出前缀一组 span：
  - **root** `goalnav.run`：`start=第一条事件 ts`，`end=最后一条事件 ts`，status `code=2` 当最终判定为 `drift`，否则 `1`。属性：`goalnav.goal_id` / `goal_statement` / `plan_version` / `event_count` / `final_verdict` / `final_verdict_subtype`。
  - **每个事件一个 child span**（`parentSpanId` 指向 root）：`name = goalnav.<event.type>`，起止时间为事件 `ts` 到 `ts+1ms`；属性：`event_index`、`event_type`、`event_ts`、`actor`、`node`、`route`、`claim_id`、`version`、`evidence_count`、`evidence_kinds`、`p`、`success`、`verdict`、`verdict_subtype`、`rule_ids`（空值属性会被省略）；status 同样按该事件判定是否为 `drift`。
- `traceId` = `sha256(goal_id + "\n" + JSON.stringify(事件前缀))` 的前 32 位十六进制；`spanId` = 对 `traceKey:root` / `traceKey:event:<i>` 哈希的前 16 位。固定前缀与 `--now` 下 `traceId` 与所有 `spanId` 稳定（示例 `run2.otel.json` 有 16 个 span = 1 root + 15 事件）。

## 4. 送到 Langfuse（从零照做）

Langfuse 通过 OTLP 接收 trace：endpoint 为 `<host>/api/public/otel/v1/traces`（欧盟云 `https://cloud.langfuse.com/api/public/otel`，美国云 `https://us.cloud.langfuse.com/api/public/otel`，自托管 `<你的地址>/api/public/otel`），只接受 HTTP/protobuf 或 **HTTP/JSON**（本格式），不支持 gRPC；鉴权为 Basic Auth `base64("pk-lf-…:sk-lf-…")`；API v4 直连需带 `x-langfuse-ingestion-version: 4`。

在 `demo-proj/` 里生成文件：`node ../src/cli.js export --format otel --out ../exports/run.otel.json`，然后回到仓库根（`cd ..`）执行：

```bash
export LANGFUSE_AUTH=$(printf '%s:%s' "$LANGFUSE_PUBLIC_KEY" "$LANGFUSE_SECRET_KEY" | base64 | tr -d '\n')
curl -sS -X POST "https://cloud.langfuse.com/api/public/otel/v1/traces" \
  -H "Authorization: Basic $LANGFUSE_AUTH" \
  -H "x-langfuse-ingestion-version: 4" \
  -H "Content-Type: application/json" \
  --data-binary @exports/run.otel.json
```

成功时返回 `{}` 或 200；到 Langfuse 的 Traces 里按 `goalnav.run` 名字能看到一条 trace 与其下事件子 span。官方说明： <https://langfuse.com/integrations/native/opentelemetry> 。

## 5. 送到 LangSmith（从零照做）

LangSmith 同样支持 OpenTelemetry：OTLP base URL 为 `LANGSMITH_ENDPOINT`（默认 `https://api.smith.langchain.com`）加 `/otel`，接口为 `/otel/v1/traces`，鉴权头 `x-api-key`；用 OTel Collector 时可把 Langfuse / LangSmith 配成两个 `otlphttp` exporter 做 fanout。直接 POST 示例：

```bash
node src/cli.js export --format otel --out exports/run.otel.json   # 在项目目录里运行（见上节）
curl -sS -X POST "${LANGSMITH_ENDPOINT:-https://api.smith.langchain.com}/otel/v1/traces" \
  -H "x-api-key: $LANGSMITH_API_KEY" \
  -H "Content-Type: application/json" \
  --data-binary @exports/run.otel.json
```

若用 Collector，把同一个 JSON 交给 collector 的 OTLP receiver 后由 `otlphttp/langsmith` exporter 转发即可；具体头与 project 归属以 LangSmith「Trace with OpenTelemetry」文档为准： <https://docs.langchain.com/langsmith/trace-with-opentelemetry> 。trace 上能看到 `goalnav.<type>` 子 span 与 `goalnav.*` 属性，判定为 drift 的 span 会以 Error 状态出现。

## 6. 常用导出物

- `examples/reports/run2.jsonl`（6152 B）：一次含 replan 的真实运行账本（前缀到 verify 之后）。
- `examples/reports/run2.otel.json`（18841 B）：同一前缀的 OTLP/JSON，16 spans。
- `examples/reports/report-run1.md`、`report-run2.md`：`goalnav report` 生成的真实运行报告。
