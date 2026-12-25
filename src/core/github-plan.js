/**
 * Turn a GoalNav goal + plan into GitHub Issue drafts and a Mermaid flowchart.
 *
 * Pure projection: no network here. `scripts/github-sync.mjs` performs the
 * GitHub REST calls (issues, sub-issues, blocked_by dependencies).
 */

const KIND_LABEL = {
  step: 'kind:step',
  milestone: 'kind:milestone',
  decision: 'kind:decision',
  goal: 'kind:goal',
};

/** Mermaid node ids must be simple; keep plan ids readable but safe. */
export function mermaidId(id) {
  return String(id).replace(/[^A-Za-z0-9_]/g, '_');
}

function escapeLabel(text) {
  return String(text).replace(/"/g, '&quot;').replace(/\n/g, ' ');
}

/**
 * Mermaid flowchart of the plan. Edges follow plan direction (blocker -> task).
 * `statuses` optionally maps node id -> display suffix (e.g. "✅").
 */
export function buildMermaid(plan, { statuses = {} } = {}) {
  const lines = ['flowchart LR'];
  for (const node of plan.nodes) {
    const id = mermaidId(node.id);
    const status = statuses[node.id] ? ` ${statuses[node.id]}` : '';
    const label = escapeLabel(`${node.title}${status}`);
    if (node.kind === 'start' || node.kind === 'goal') {
      lines.push(`  ${id}(["${label}"])`);
    } else {
      lines.push(`  ${id}["${label}"]`);
    }
  }
  for (const edge of plan.edges ?? []) {
    lines.push(`  ${mermaidId(edge.from)} --> ${mermaidId(edge.to)}`);
  }
  lines.push('  classDef start fill:#e8f5e9,stroke:#2e7d32');
  lines.push('  classDef goal fill:#e3f2fd,stroke:#1565c0');
  const starts = plan.nodes.filter((n) => n.kind === 'start').map((n) => mermaidId(n.id));
  const goals = plan.nodes.filter((n) => n.kind === 'goal').map((n) => mermaidId(n.id));
  if (starts.length) lines.push(`  class ${starts.join(',')} start`);
  if (goals.length) lines.push(`  class ${goals.join(',')} goal`);
  return lines.join('\n');
}

/** Acceptance criterion texts keyed by id. */
export function criteriaIndex(goal) {
  const index = new Map();
  for (const sc of goal?.success_criteria ?? []) index.set(sc.id, sc);
  return index;
}

/**
 * Issue drafts for every non-start node. The goal node becomes the parent
 * issue (epic); steps/milestones/decisions become child issues.
 * Each body carries a hidden marker so sync is idempotent.
 */
export function issueDrafts(plan, goal, { version = 'v0.4.0' } = {}) {
  const criteria = criteriaIndex(goal);
  const drafts = [];
  for (const node of plan.nodes) {
    if (node.kind === 'start') continue;
    const isGoal = node.kind === 'goal';
    const lines = [];
    lines.push(`## 目标`);
    lines.push(goal.statement);
    lines.push('');
    lines.push('## 验收标准');
    if (isGoal) {
      for (const sc of goal.success_criteria ?? []) {
        lines.push(`- [ ] **${sc.id}** ${sc.text}`);
      }
    } else {
      const ids = [...new Set(node.criteria ?? [])];
      if (ids.length === 0) {
        lines.push('- （无：需在 plan 中补充阶段验收标准）');
      } else {
        for (const cid of ids) {
          const sc = criteria.get(cid);
          lines.push(`- [ ] **${cid}** ${sc ? sc.text : `（goal 中未定义标准 ${cid}）`}`);
        }
      }
    }
    lines.push('');
    lines.push('## 依赖');
    const blocks = (plan.edges ?? []).filter((e) => e.to === node.id && e.from !== 'start');
    if (blocks.length === 0) {
      lines.push('- 无阻塞依赖（可直接开始）');
    } else {
      for (const e of blocks) lines.push(`- blocked by: \`${e.from}\``);
    }
    lines.push('');
    lines.push(`<!-- goalnav:node=${node.id} -->`);
    lines.push(`<sub>GoalNav plan node \`${node.id}\` · kind \`${node.kind}\` · goal \`${goal.id}\` · ${version}</sub>`);
    drafts.push({
      nodeId: node.id,
      kind: node.kind,
      isGoal,
      title: isGoal ? `[${version}] ${goal.statement.split('：')[0]}` : `[${version}] ${node.title}`,
      body: lines.join('\n'),
      labels: ['goalnav', KIND_LABEL[node.kind] ?? `kind:${node.kind}`, `node:${node.id}`],
    });
  }
  return drafts;
}

/**
 * Blocked-by pairs between issues (steps and the goal). start is not an issue,
 * so edges out of start carry no GitHub dependency. Returns [{from, to}]:
 * `to` is blocked by `from`.
 */
export function dependencyPairs(plan) {
  const byId = new Map(plan.nodes.map((n) => [n.id, n]));
  const pairs = [];
  for (const edge of plan.edges ?? []) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) continue;
    if (from.kind === 'start') continue;
    pairs.push({ from: edge.from, to: edge.to });
  }
  return pairs;
}

/** Parse the hidden marker out of an issue body. */
export function nodeMarkerOf(body) {
  const m = /<!--\s*goalnav:node=([^\s>]+)\s*-->/.exec(body ?? '');
  return m ? m[1] : null;
}
