# Claude Code adapter (W4)

GoalNav talks to Claude Code over MCP (stdio) plus one optional `SessionStart`
hook. Nothing here is Claude-specific in the GoalNav core: the same
`goalnav-mcp` stdio server works with any MCP client.

## 1. Register the MCP server

Copy `.mcp.json` from this directory into the project root (or merge the
`mcpServers.goalnav` entry into an existing `.mcp.json`):

```json
{
  "mcpServers": {
    "goalnav": {
      "command": "npx",
      "args": ["-y", "goalnav", "mcp"]
    }
  }
}
```

The server uses its process working directory (the project directory) to find
`.goalnav/`. Set `GOALNAV_ROOT` in `env` or pass `--root <dir>` if the project
lives elsewhere.

While developing GoalNav from a checkout, point at the CLI directly:

```json
{
  "mcpServers": {
    "goalnav": {
      "command": "node",
      "args": ["<abs-path-to>/goalnav/src/cli.js", "mcp"]
    }
  }
}
```

Tools exposed:

| Tool | Purpose |
| --- | --- |
| `goalnav_init` | Create `.goalnav/` from `{ statement, success_criteria, constraints? }`, optionally with a first plan. |
| `goalnav_submit_plan` | Validate + import a new plan version (DAG, auto-incremented version). |
| `goalnav_claim` | Claim a node is done, with snapshotted evidence (`file`/`artifact`/`git`/`test`). |
| `goalnav_observe` | Append an observation (test rerun, note); unknown nodes become off-plan. |
| `goalnav_status` | Goal, criteria coverage, node statuses, drift warnings, latest direction verdict. |
| `goalnav_next` | Next actionable nodes + a one-line hint. |

## 2. Optional SessionStart hook

Copy the `hooks` block from `hooks.json` into `.claude/settings.json`. On every
session start Claude Code runs `goalnav hook context`, which prints the goal
statement, progress, node statuses, drift warnings and the latest direction
verdict as context. It is silent when the project is not initialized.

`goalnav hook context` is read-only: it never appends events.

## 3. Agent rules

Append `docs/AGENTS.snippet.md` to `CLAUDE.md` (or an equivalent workspace
rule file). The rules tell the agent to create the goal first, keep the plan a
DAG, claim every node with evidence, and never hand-edit `.goalnav/goal.json`.

## 4. Typical loop

1. `goalnav_init` / `goalnav_submit_plan`
2. `goalnav_next` → do the work → `goalnav_claim` with evidence
3. `goalnav_status` to check progress and drift
4. On replanning: `goalnav_submit_plan` (new version) — never edit old plan files
5. Finish with `goalnav verify --strict` (CLI) to re-check evidence
