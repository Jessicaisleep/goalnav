import { GoalSchema } from '../schema/goal.js';
import { PlanSchema, buildAdjacency } from '../schema/plan.js';

/**
 * Turn a ZodError into our structured error list: { path, code, message }.
 * Custom checks put their domain code in issue.params.code.
 */
export function formatZodIssues(error, prefix = '') {
  return error.issues.map((issue) => {
    const path = [prefix, ...issue.path].filter((part) => part !== '').join('.');
    return {
      path,
      code: issue.params?.code ?? issue.code,
      message: issue.message,
    };
  });
}

/**
 * Validate a plan against a goal charter.
 *
 * Structural checks (ids, edges, cycles, routes) live in PlanSchema; this
 * function adds the cross-document checks (goal_id, criteria references) and
 * the non-blocking warnings.
 *
 * @returns {{ valid: boolean, errors: Array<{path:string, code:string, message:string}>, warnings: Array<{path:string, code:string, message:string}> }}
 */
export function validatePlan(planInput, goalInput) {
  const errors = [];
  const warnings = [];

  const goalResult = GoalSchema.safeParse(goalInput);
  if (!goalResult.success) {
    errors.push(...formatZodIssues(goalResult.error, 'goal'));
  }
  const planResult = PlanSchema.safeParse(planInput);
  if (!planResult.success) {
    errors.push(...formatZodIssues(planResult.error, 'plan'));
  }
  if (errors.length > 0) {
    return { valid: false, errors, warnings };
  }

  const goal = goalResult.data;
  const plan = planResult.data;

  if (plan.goal_id !== goal.id) {
    errors.push({
      path: 'goal_id',
      code: 'goal-mismatch',
      message: `plan.goal_id "${plan.goal_id}" does not match goal.id "${goal.id}"`,
    });
  }

  const criterionIds = new Set(goal.success_criteria.map((c) => c.id));
  const referenced = new Set();
  plan.nodes.forEach((node, i) => {
    node.criteria.forEach((criterion, j) => {
      referenced.add(criterion);
      if (!criterionIds.has(criterion)) {
        errors.push({
          path: `nodes.${i}.criteria.${j}`,
          code: 'unknown-criteria',
          message: `node "${node.id}" references unknown success criterion "${criterion}"`,
        });
      }
    });
  });

  if (errors.length > 0) {
    return { valid: false, errors, warnings };
  }

  // --- warnings (non-blocking) ------------------------------------------
  goal.success_criteria.forEach((criterion, i) => {
    if (criterion.required && !referenced.has(criterion.id)) {
      warnings.push({
        path: `success_criteria.${i}`,
        code: 'unreferenced-required-criteria',
        message: `required success criterion "${criterion.id}" is not referenced by any plan node`,
      });
    }
  });

  const nodeIds = new Set(plan.nodes.map((n) => n.id));
  const adjacency = buildAdjacency(plan, nodeIds);
  const goalNode = plan.nodes.find((n) => n.kind === 'goal');
  if (goalNode) {
    // reverse reachability from the goal node
    const reverse = new Map();
    for (const id of nodeIds) reverse.set(id, []);
    for (const [from, targets] of adjacency) {
      for (const to of targets) reverse.get(to).push(from);
    }
    const canReachGoal = new Set([goalNode.id]);
    const queue = [goalNode.id];
    while (queue.length > 0) {
      const current = queue.shift();
      for (const prev of reverse.get(current) ?? []) {
        if (!canReachGoal.has(prev)) {
          canReachGoal.add(prev);
          queue.push(prev);
        }
      }
    }
    plan.nodes.forEach((node, i) => {
      if (!canReachGoal.has(node.id)) {
        warnings.push({
          path: `nodes.${i}`,
          code: 'dead-end-node',
          message: `node "${node.id}" cannot reach goal "${goalNode.id}" via any edge`,
        });
      }
    });
  }

  return { valid: true, errors, warnings };
}
