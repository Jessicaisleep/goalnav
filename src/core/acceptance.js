/**
 * Stage acceptance, plan-approval readiness and failure traceback.
 *
 * Pure projections over the parsed event log + plan + derived node statuses:
 *   - deriveAcceptance: per-node acceptance status. A criterion is satisfied
 *     by the latest explicit `acceptance` check, or (legacy) by a verified
 *     claim on that node. Any criterion whose latest check failed makes the
 *     node acceptance 'failed'.
 *   - deriveApproval: whether the current plan is ready for a human sign-off.
 *     Every non-start stage must carry at least one acceptance criterion and
 *     every required goal criterion must be referenced by some node.
 *   - deriveTraceback: when acceptance fails, walk backwards along the DAG
 *     from the failed node, nearest first, to find the first suspect ancestor
 *     (failed / evidence drift / not done / missing criteria), then compute the
 *     forward path from that root cause back to the goal for re-verification.
 */

/** Deterministic topological order (Kahn); fall back to plan order on cycles. */
export function topoOrder(plan) {
  const nodes = plan?.nodes ?? [];
  const indegree = new Map(nodes.map((n) => [n.id, 0]));
  const adjacency = new Map(nodes.map((n) => [n.id, []]));
  for (const edge of plan?.edges ?? []) {
    if (!adjacency.has(edge.from) || !adjacency.has(edge.to)) continue;
    adjacency.get(edge.from).push(edge.to);
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
  }
  const queue = nodes.filter((n) => (indegree.get(n.id) ?? 0) === 0).map((n) => n.id);
  const order = [];
  const seen = new Set();
  while (queue.length > 0) {
    const id = queue.shift();
    if (seen.has(id)) continue;
    seen.add(id);
    order.push(id);
    for (const to of adjacency.get(id) ?? []) {
      indegree.set(to, (indegree.get(to) ?? 1) - 1);
      if ((indegree.get(to) ?? 0) === 0) queue.push(to);
    }
  }
  for (const n of nodes) if (!seen.has(n.id)) order.push(n.id);
  return order;
}

function buildGraph(plan) {
  const nodes = plan?.nodes ?? [];
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const forward = new Map(nodes.map((n) => [n.id, []]));
  const reverse = new Map(nodes.map((n) => [n.id, []]));
  for (const edge of plan?.edges ?? []) {
    if (!forward.has(edge.from) || !reverse.has(edge.to)) continue;
    forward.get(edge.from).push(edge.to);
    reverse.get(edge.to).push(edge.from);
  }
  for (const list of forward.values()) list.sort((a, b) => (index.get(a) ?? 0) - (index.get(b) ?? 0));
  for (const list of reverse.values()) list.sort((a, b) => (index.get(a) ?? 0) - (index.get(b) ?? 0));
  return { index, forward, reverse };
}

/**
 * Per-node acceptance. Returns `{ checks, nodes, warnings }`.
 * `globalCriteria` is state.goal.criteria (coverage table).
 */
export function deriveAcceptance({ plan, goal, events = [], claims = [], globalCriteria = {} }) {
  const warnings = [];
  const nodesOut = {};
  if (!plan) return { checks: [], nodes: {}, warnings };
  const nodeById = new Map(plan.nodes.map((n) => [n.id, n]));
  const requiredGoalCriteria = (goal?.success_criteria ?? []).filter((c) => c.required !== false).map((c) => c.id);

  const checks = [];
  const checksByNode = new Map();
  for (const ev of events) {
    if (ev.type !== 'acceptance') continue;
    if (!nodeById.has(ev.node)) {
      warnings.push({
        code: 'acceptance-off-plan',
        path: `events.${ev._index}`,
        message: `acceptance check targets unknown node "${ev.node}" (ignored)`,
      });
      continue;
    }
    const check = {
      index: ev._index,
      node: ev.node,
      criterion: ev.criterion ?? null,
      passed: ev.passed,
      cmd: ev.cmd ?? null,
      note: ev.note ?? null,
    ts: ev.ts ?? null,
    actor: ev.actor ?? 'agent',
    member: ev.member ?? null,
    member_session: ev.member_session ?? null,
    };
    checks.push(check);
    if (!checksByNode.has(ev.node)) checksByNode.set(ev.node, []);
    checksByNode.get(ev.node).push(check);
  }

  for (const node of plan.nodes) {
    if (node.kind === 'start') {
      nodesOut[node.id] = { status: 'passed', criteria: [] };
      continue;
    }
    let criteriaIds;
    if (node.kind === 'goal') {
      const union = [...new Set([...requiredGoalCriteria, ...(node.criteria ?? [])])];
      criteriaIds = union.length > 0 ? union : Object.keys(globalCriteria);
    } else {
      criteriaIds = [...(node.criteria ?? [])];
    }
    const nodeClaims = claims.filter((c) => c.node === node.id);
    const verifyClaims = nodeClaims.filter((c) => c.status === 'verified');
    const nodeChecks = checksByNode.get(node.id) ?? [];

    const criteria = criteriaIds.map((cid) => {
      const latest = [...nodeChecks].reverse().find((chk) => chk.criterion === null || chk.criterion === cid) ?? null;
      let state;
      let source;
      if (latest) {
        state = latest.passed ? 'passed' : 'failed';
        source = 'check';
      } else if (node.kind === 'goal') {
        // Goal acceptance falls back to global criterion coverage (verified
        // claims on any node that reference the criterion).
        if (globalCriteria[cid]?.covered === true) {
          state = 'passed';
          source = 'covered';
        } else if (verifyClaims.some((c) => (nodeById.get(c.node)?.criteria ?? []).includes(cid))) {
          state = 'passed';
          source = 'claim';
        } else {
          state = 'pending';
          source = null;
        }
      } else if (verifyClaims.length > 0) {
        state = 'passed';
        source = 'claim';
      } else {
        state = 'pending';
        source = null;
      }
      return {
        id: cid,
        state,
        source,
        check: latest
    ? {
        passed: latest.passed,
        ts: latest.ts,
        cmd: latest.cmd,
        note: latest.note,
        actor: latest.actor,
        member: latest.member ?? null,
      }
          : null,
      };
    });

    let status;
    if (criteriaIds.length === 0) status = 'no_criteria';
    else if (criteria.some((c) => c.state === 'failed')) status = 'failed';
    else if (criteria.every((c) => c.state === 'passed')) status = 'passed';
    else status = 'pending';

    nodesOut[node.id] = { status, criteria };
  }

  return { checks, nodes: nodesOut, warnings };
}

/**
 * Is the current plan ready for a human sign-off? Returns blockers and
 * warnings; `approved` only reflects a human `plan.approve` matching the
 * current plan version + sha256.
 */
export function deriveApproval({ goal, plan, planApproved = null }) {
  const blockers = [];
  const warnings = [];
  if (!plan) {
    return {
      approved: false,
      ready: false,
      approved_at: null,
      approved_version: null,
      blockers: [{ code: 'NO_PLAN', message: 'no plan imported yet; submit a plan first' }],
      warnings,
    };
  }
  const referenced = new Set();
  for (const node of plan.nodes) {
    for (const cid of node.criteria ?? []) referenced.add(cid);
  }
  for (const c of goal?.success_criteria ?? []) {
    if (c.required !== false && !referenced.has(c.id)) {
      blockers.push({
        code: 'UNREFERENCED_CRITERION',
        criterion: c.id,
        message: `required success criterion "${c.id}" (${c.text}) is not referenced by any plan node`,
      });
    }
  }
  for (const node of plan.nodes) {
    // start has no acceptance work; goal is accepted via the goal's own
    // success_criteria (enforced by UNREFERENCED_CRITERION above).
    if (node.kind === 'start' || node.kind === 'goal') continue;
    if (!Array.isArray(node.criteria) || node.criteria.length === 0) {
      blockers.push({
        code: 'STAGE_NO_CRITERIA',
        node: node.id,
        message: `stage "${node.id}" (${node.title}) has no acceptance criteria`,
      });
    }
  }
  const approved = Boolean(
    planApproved && planApproved.version === plan.version && planApproved.sha256,
  );
  if (approved && blockers.length > 0) {
    warnings.push({
      code: 'APPROVED_BUT_NOT_READY',
      message: 'this plan version was approved before the stage-criteria rule; re-plan and re-approve',
    });
  }
  return {
    approved,
    ready: blockers.length === 0,
    approved_at: approved ? planApproved.ts ?? null : null,
    approved_version: approved ? planApproved.version : null,
    blockers,
    warnings,
  };
}

function suspectReason(node, nodeStatus, acceptanceNode) {
  if (acceptanceNode?.status === 'failed') return 'acceptance-failed';
  if (nodeStatus === 'failed') return 'evidence-invalid';
  if (nodeStatus === 'stale') return 'evidence-stale';
  if (nodeStatus !== 'done') return 'not-done';
  if (node.kind !== 'start' && node.kind !== 'goal' && (node.criteria ?? []).length === 0) return 'no-criteria';
  return null;
}

/** BFS distances/order backwards from `start` over reverse edges. */
function walkBackward(graph, start) {
  const order = [];
  const distance = new Map([[start, 0]]);
  const queue = [start];
  while (queue.length > 0) {
    const id = queue.shift();
    for (const prev of graph.reverse.get(id) ?? []) {
      if (distance.has(prev)) continue;
      distance.set(prev, distance.get(id) + 1);
      queue.push(prev);
      order.push(prev);
    }
  }
  return order;
}

/** Shortest path from `from` to `to` along forward edges; deterministic. */
function shortestPath(graph, from, to) {
  if (from === to) return [from];
  const prev = new Map([[from, null]]);
  const queue = [from];
  while (queue.length > 0) {
    const id = queue.shift();
    for (const next of graph.forward.get(id) ?? []) {
      if (prev.has(next)) continue;
      prev.set(next, id);
      if (next === to) {
        const path = [to];
        let cur = id;
        while (cur !== null && cur !== undefined) {
          path.unshift(cur);
          cur = prev.get(cur);
        }
        return path;
      }
      queue.push(next);
    }
  }
  return null;
}

/**
 * Traceback chains for every node whose acceptance failed. Each chain walks
 * backwards from the failed node to the first suspect ancestor (root cause),
 * then forwards from the root cause through the failed node to the goal.
 */
export function deriveTraceback({ plan, nodes = {}, acceptance = { nodes: {} }, goal }) {
  if (!plan) return { triggers: [], chains: [] };
  const graph = buildGraph(plan);
  const nodeById = new Map(plan.nodes.map((n) => [n.id, n]));
  const goalNode = plan.nodes.find((n) => n.kind === 'goal') ?? null;
  const chains = [];
  const triggers = [];

  for (const failedNode of plan.nodes) {
    const acc = acceptance.nodes?.[failedNode.id];
    if (!acc || acc.status !== 'failed') continue;
    const latestFailedCheck = [...(acceptance.checks ?? [])]
      .reverse()
      .find((chk) => chk.node === failedNode.id && chk.passed === false);
    triggers.push({
      node: failedNode.id,
      criterion: latestFailedCheck?.criterion ?? null,
      ts: latestFailedCheck?.ts ?? null,
      cmd: latestFailedCheck?.cmd ?? null,
      note: latestFailedCheck?.note ?? null,
    });

    const backwardOrder = walkBackward(graph, failedNode.id);
    const backward = [
      {
        node: failedNode.id,
        title: failedNode.title,
        status: nodes[failedNode.id] ?? null,
        acceptance: acc.status,
        reason: 'acceptance-failed',
      },
    ];
    let rootCause = { node: failedNode.id, title: failedNode.title, reason: 'own-acceptance', status: nodes[failedNode.id] ?? null };
    let culpritIndex = -1;
    for (let i = 0; i < backwardOrder.length; i += 1) {
      const id = backwardOrder[i];
      const node = nodeById.get(id);
      if (!node) continue;
      const reason = suspectReason(node, nodes[id] ?? null, acceptance.nodes?.[id]);
      backward.push({
        node: id,
        title: node.title,
        status: nodes[id] ?? null,
        acceptance: acceptance.nodes?.[id]?.status ?? null,
        reason: reason ?? 'ok',
      });
      if (reason !== null && culpritIndex === -1) {
        culpritIndex = i;
        rootCause = { node: id, title: node.title, reason, status: nodes[id] ?? null };
      }
    }
    // Keep backward readable: if a culprit was found, stop the walk at it.
    if (culpritIndex !== -1) backward.length = 1 + 1 + culpritIndex;

    // Forward path: root cause -> failed node -> goal.
    let forwardIds = [];
    if (rootCause.node === failedNode.id) {
      forwardIds = [failedNode.id];
    } else {
      const toFailed = shortestPath(graph, rootCause.node, failedNode.id) ?? [rootCause.node, failedNode.id];
      forwardIds = [...toFailed];
    }
    if (goalNode && forwardIds.at(-1) !== goalNode.id) {
      const toGoal = shortestPath(graph, forwardIds.at(-1), goalNode.id);
      if (toGoal) forwardIds.push(...toGoal.slice(1));
    }
    const forward = forwardIds.map((id) => {
      const node = nodeById.get(id);
      return {
        node: id,
        title: node?.title ?? id,
        status: nodes[id] ?? null,
        acceptance: acceptance.nodes?.[id]?.status ?? null,
      };
    });

    chains.push({
      failed_node: failedNode.id,
      failure: {
        criterion: latestFailedCheck?.criterion ?? null,
        ts: latestFailedCheck?.ts ?? null,
        cmd: latestFailedCheck?.cmd ?? null,
        note: latestFailedCheck?.note ?? null,
      },
      root_cause: rootCause,
      backward,
      forward,
    });
  }

  return { triggers, chains };
}
