/**
 * Plan diff (W6): compare the previous plan version with the newly replanned
 * version. Pure data in, pure data out; the CLI renders it as a diff view and
 * `goalnav replan` prints it before writing the replan event.
 */

function keyOfEdge(e) {
  return `${e.from} -> ${e.to}`;
}

function changedFields(prev, next) {
  const fields = [];
  const keys = new Set([...Object.keys(prev ?? {}), ...Object.keys(next ?? {})]);
  for (const k of keys) {
    if (JSON.stringify(prev?.[k]) !== JSON.stringify(next?.[k])) fields.push(k);
  }
  return fields;
}

export function diffPlans(prev, next) {
  if (!prev || !next) throw new Error('diffPlans requires two plans');
  const prevNodes = new Map((prev.nodes ?? []).map((n) => [n.id, n]));
  const nextNodes = new Map((next.nodes ?? []).map((n) => [n.id, n]));
  const nodes = { added: [], removed: [], changed: [] };
  for (const n of next.nodes ?? []) {
    if (!prevNodes.has(n.id)) nodes.added.push({ id: n.id, kind: n.kind, title: n.title });
    else if (JSON.stringify(prevNodes.get(n.id)) !== JSON.stringify(n)) {
      nodes.changed.push({ id: n.id, fields: changedFields(prevNodes.get(n.id), n) });
    }
  }
  for (const n of prev.nodes ?? []) {
    if (!nextNodes.has(n.id)) nodes.removed.push({ id: n.id, kind: n.kind, title: n.title });
  }

  const prevEdges = new Set((prev.edges ?? []).map(keyOfEdge));
  const nextEdges = new Set((next.edges ?? []).map(keyOfEdge));
  const edges = {
    added: [...nextEdges].filter((e) => !prevEdges.has(e)),
    removed: [...prevEdges].filter((e) => !nextEdges.has(e)),
  };

  const prevRoutes = new Map((prev.routes ?? []).map((r) => [r.id, r]));
  const nextRoutes = new Map((next.routes ?? []).map((r) => [r.id, r]));
  const routes = { added: [], removed: [], changed: [] };
  for (const r of next.routes ?? []) {
    if (!prevRoutes.has(r.id)) {
      const card = r.card;
      routes.added.push({
        id: r.id,
        name: r.name,
        node_ids: r.node_ids,
        ...(card ? { card: { p_expected_evidence: card.expected_evidence, reversibility: card.reversibility } } : {}),
      });
    } else if (JSON.stringify(prevRoutes.get(r.id)) !== JSON.stringify(r)) {
      routes.changed.push({ id: r.id, fields: changedFields(prevRoutes.get(r.id), r) });
    }
  }
  for (const r of prev.routes ?? []) {
    if (!nextRoutes.has(r.id)) routes.removed.push({ id: r.id, name: r.name });
  }

  const summary = {
    added_nodes: nodes.added.length,
    removed_nodes: nodes.removed.length,
    changed_nodes: nodes.changed.length,
    added_edges: edges.added.length,
    removed_edges: edges.removed.length,
    added_routes: routes.added.length,
    removed_routes: routes.removed.length,
    changed_routes: routes.changed.length,
  };
  summary.total = Object.values(summary).reduce((a, b) => a + b, 0);
  return { from: prev.version, to: next.version, nodes, edges, routes, summary };
}

export function formatDiffText(diff) {
  const lines = [`plan v${diff.from} -> v${diff.to}`];
  if (diff.summary.total === 0) {
    lines.push('  (no structural changes)');
    return lines.join('\n');
  }
  for (const n of diff.nodes.added) lines.push(`  + node ${n.id} (${n.kind}) "${n.title}"`);
  for (const n of diff.nodes.removed) lines.push(`  - node ${n.id} (${n.kind}) "${n.title}"`);
  for (const n of diff.nodes.changed) lines.push(`  ~ node ${n.id}: ${n.fields.join(', ')}`);
  for (const e of diff.edges.added) lines.push(`  + edge ${e}`);
  for (const e of diff.edges.removed) lines.push(`  - edge ${e}`);
  for (const r of diff.routes.added) lines.push(`  + route ${r.id} (${r.name}): ${r.node_ids.join(' -> ')}`);
  for (const r of diff.routes.removed) lines.push(`  - route ${r.id} (${r.name})`);
  for (const r of diff.routes.changed) lines.push(`  ~ route ${r.id}: ${r.fields.join(', ')}`);
  return lines.join('\n');
}
