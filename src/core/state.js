export const NODE_STATUSES = ['pending', 'active', 'done', 'stale', 'failed'];

/**
 * Derive state from facts: goal.json + latest plan + events.jsonl.
 *
 * This is a pure function: the same inputs always produce the same state.
 * Evidence evaluation (claim / verify) is layered on in the next iteration;
 * for now node status comes from the plan shape alone.
 *
 * @param {{ goal: object, plan: object|null, events?: object[], now?: string }} input
 */
export function computeState({ goal, plan, events = [], now = new Date().toISOString() }) {
  const criteria = {};
  for (const criterion of goal.success_criteria) {
    criteria[criterion.id] = {
      id: criterion.id,
      text: criterion.text,
      required: criterion.required,
      covered: false,
      covered_by: [],
      claimed_by: [],
    };
  }

  const nodes = {};
  const planNodes = plan?.nodes ?? [];
  for (const node of planNodes) {
    nodes[node.id] = node.kind === 'start' ? 'done' : 'pending';
  }

  const counts = { pending: 0, active: 0, done: 0, stale: 0, failed: 0, total: planNodes.length };
  for (const status of Object.values(nodes)) counts[status] += 1;

  return {
    goal_id: goal.id,
    plan_version: plan?.version ?? null,
    generated_at: now,
    goal: {
      id: goal.id,
      statement: goal.statement,
      criteria,
      constraints: goal.constraints ?? [],
      budget: goal.budget ?? null,
    },
    plan: plan
      ? {
          version: plan.version,
          goal_id: plan.goal_id,
          nodes: planNodes,
          edges: plan.edges,
          routes: plan.routes,
        }
      : null,
    nodes,
    claims: [],
    offplan: [],
    verdicts: [],
    counts,
  };
}
