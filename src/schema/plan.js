import { z } from 'zod';

function addIssue(ctx, path, code, message) {
  ctx.addIssue({
    code: z.ZodIssueCode.custom,
    path,
    params: { code },
    message,
  });
}

export const NODE_KINDS = ['start', 'goal', 'step', 'milestone', 'decision'];

export const PlanNodeSchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum(NODE_KINDS),
    title: z.string().min(1),
    criteria: z.array(z.string().min(1)).default([]),
  })
  .strict();

export const PlanEdgeSchema = z
  .object({
    from: z.string().min(1),
    to: z.string().min(1),
  })
  .strict();

export const PlanRouteSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    node_ids: z.array(z.string().min(1)).min(1),
  })
  .strict();

function buildAdjacency(plan, nodeIds) {
  const adjacency = new Map();
  for (const id of nodeIds) adjacency.set(id, []);
  for (const edge of plan.edges) {
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) continue;
    adjacency.get(edge.from).push(edge.to);
  }
  return adjacency;
}

function reachable(adjacency, from, to) {
  if (from === to) return true;
  const visited = new Set([from]);
  const queue = [from];
  while (queue.length > 0) {
    const current = queue.shift();
    for (const next of adjacency.get(current) ?? []) {
      if (next === to) return true;
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

/**
 * Plan DAG: nodes, dependency edges, named routes. Version is assigned by the
 * store on import; the file carries the version it was written as.
 */
export const PlanSchema = z
  .object({
    version: z.number().int().positive(),
    goal_id: z.string().min(1),
    nodes: z.array(PlanNodeSchema).min(1),
    edges: z.array(PlanEdgeSchema).default([]),
    routes: z.array(PlanRouteSchema).default([]),
  })
  .strict()
  .superRefine((plan, ctx) => {
    // --- node ids -----------------------------------------------------
    const nodeIds = new Set();
    plan.nodes.forEach((node, i) => {
      if (nodeIds.has(node.id)) {
        addIssue(ctx, ['nodes', i, 'id'], 'dup-node-id', `duplicate node id "${node.id}"`);
      }
      nodeIds.add(node.id);
    });

    // --- exactly one start and one goal --------------------------------
    const starts = plan.nodes.filter((n) => n.kind === 'start');
    const goals = plan.nodes.filter((n) => n.kind === 'goal');
    if (starts.length === 0) {
      addIssue(ctx, ['nodes'], 'missing-start', 'plan must contain a node with kind "start"');
    } else if (starts.length > 1) {
      addIssue(ctx, ['nodes'], 'multiple-start', `plan must contain exactly one start node (found ${starts.length})`);
    }
    if (goals.length === 0) {
      addIssue(ctx, ['nodes'], 'missing-goal', 'plan must contain a node with kind "goal"');
    } else if (goals.length > 1) {
      addIssue(ctx, ['nodes'], 'multiple-goal', `plan must contain exactly one goal node (found ${goals.length})`);
    }

    // --- edges ----------------------------------------------------------
    const edgeKeys = new Set();
    plan.edges.forEach((edge, i) => {
      const hasFrom = nodeIds.has(edge.from);
      const hasTo = nodeIds.has(edge.to);
      if (!hasFrom || !hasTo) {
        const missing = [!hasFrom ? edge.from : null, !hasTo ? edge.to : null].filter(Boolean);
        addIssue(
          ctx,
          ['edges', i],
          'dangling-edge',
          `edge ${edge.from} -> ${edge.to} references missing node(s): ${missing.join(', ')}`,
        );
      }
      if (edge.from === edge.to) {
        addIssue(ctx, ['edges', i], 'self-loop', `self-loop on node "${edge.from}"`);
      }
      const key = `${edge.from}\u0000${edge.to}`;
      if (edgeKeys.has(key)) {
        addIssue(ctx, ['edges', i], 'duplicate-edge', `duplicate edge ${edge.from} -> ${edge.to}`);
      }
      edgeKeys.add(key);
    });

    // --- cycle detection (Kahn) ----------------------------------------
    const adjacency = buildAdjacency(plan, nodeIds);
    const indegree = new Map();
    for (const id of nodeIds) indegree.set(id, 0);
    for (const [from, targets] of adjacency) {
      for (const to of targets) {
        if (from === to) continue;
        indegree.set(to, indegree.get(to) + 1);
      }
    }
    const queue = [];
    for (const [id, degree] of indegree) {
      if (degree === 0) queue.push(id);
    }
    let visited = 0;
    while (queue.length > 0) {
      const current = queue.shift();
      visited += 1;
      for (const next of adjacency.get(current) ?? []) {
        if (next === current) continue;
        const remaining = indegree.get(next) - 1;
        indegree.set(next, remaining);
        if (remaining === 0) queue.push(next);
      }
    }
    if (visited < nodeIds.size) {
      const involved = [...nodeIds].filter((id) => (indegree.get(id) ?? 0) > 0);
      addIssue(
        ctx,
        ['edges'],
        'cycle',
        `plan contains a cycle (nodes involved: ${involved.join(', ')})`,
      );
    }

    // --- routes ---------------------------------------------------------
    const routeIds = new Set();
    const singleStart = starts.length === 1 ? starts[0].id : null;
    const singleGoal = goals.length === 1 ? goals[0].id : null;
    plan.routes.forEach((route, i) => {
      if (routeIds.has(route.id)) {
        addIssue(ctx, ['routes', i, 'id'], 'dup-route-id', `duplicate route id "${route.id}"`);
      }
      routeIds.add(route.id);

      route.node_ids.forEach((nodeId, j) => {
        if (!nodeIds.has(nodeId)) {
          addIssue(
            ctx,
            ['routes', i, 'node_ids', j],
            'unknown-route-node',
            `route "${route.id}" references unknown node "${nodeId}"`,
          );
        }
      });

      const first = route.node_ids[0];
      const last = route.node_ids[route.node_ids.length - 1];
      if (singleStart && nodeIds.has(first) && !reachable(adjacency, singleStart, first)) {
        addIssue(
          ctx,
          ['routes', i, 'node_ids', 0],
          'route-not-connected',
          `route "${route.id}" cannot be reached from start "${singleStart}"`,
        );
      }
      if (singleGoal && nodeIds.has(last) && !reachable(adjacency, last, singleGoal)) {
        addIssue(
          ctx,
          ['routes', i, 'node_ids', route.node_ids.length - 1],
          'route-not-connected',
          `route "${route.id}" cannot reach goal "${singleGoal}"`,
        );
      }
    });
  });

export { buildAdjacency, reachable };
