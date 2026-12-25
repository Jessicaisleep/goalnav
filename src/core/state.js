import { EventSchema } from '../schema/event.js';
import { verifyEvidence } from './evidence.js';
import { deriveAcceptance, deriveApproval, deriveTraceback } from './acceptance.js';

/**
 * Derived node state, ordered by precedence:
 *   done    a verified claim (or, for the goal node, fully covered required criteria)
 *   stale   a claim whose evidence stopped matching its snapshot
 *   failed  a claim whose evidence is invalid, and nothing verified
 *   active  linked / unverified claims, an observation, or an anchor
 *   pending nothing happened yet
 */
export const NODE_STATUSES = ['pending', 'active', 'done', 'stale', 'failed'];
export const CLAIM_STATUSES = ['verified', 'linked', 'unverified', 'stale', 'invalid'];
export const OFFLAN_TYPES = ['claim', 'observation', 'anchor'];

function countStatuses(items, statuses) {
  const tally = {};
  for (const s of statuses) tally[s] = 0;
  for (const item of items) {
    if (tally[item.status] !== undefined) tally[item.status] += 1;
  }
  return tally;
}

function countTypes(items, types) {
  const tally = { total: items.length };
  for (const t of types) tally[t] = 0;
  for (const item of items) {
    if (tally[item.type] !== undefined) tally[item.type] += 1;
  }
  return tally;
}

/**
 * Routes = plan.routes merged with `route.add` events (same id ignored),
 * plus the last valid route decision as the selected route.
 *
 * Route decisions:
 *   - route.select: plain choice; clears any pending handoff.
 *   - handoff.request: switch requested but not reviewed yet; the active route
 *     stays `from_route` and `selected.pending` becomes true.
 *   - handoff: reviewed switch accepted at `entry_node` (with reusable results
 *     covering earlier nodes of the new route).
 * Invalid events are skipped (callers that need warnings use computeState).
 */
export function deriveRoutes(plan, events = []) {
  const routeMap = new Map((plan?.routes ?? []).map((r) => [r.id, { ...r }]));
  let selected = null;
  let handoff = null;
  for (const raw of events) {
    const res = EventSchema.safeParse(raw);
    if (!res.success) continue;
    const ev = res.data;
    if (ev.type === 'route.add') {
      if (!routeMap.has(ev.route.id)) routeMap.set(ev.route.id, ev.route);
    } else if (ev.type === 'route.select') {
      if (routeMap.has(ev.route)) {
        selected = {
          route: ev.route,
          branch: ev.branch ?? null,
          entry_node: ev.entry_node ?? null,
          auto: ev.auto === true,
          ts: ev.ts ?? null,
          actor: ev.actor,
        };
        handoff = null;
      }
    } else if (ev.type === 'handoff.request') {
      if (routeMap.has(ev.from_route) && routeMap.has(ev.route)) {
        const current = selected?.route === ev.from_route ? selected : null;
        selected = {
          route: ev.from_route,
          branch: current?.branch ?? null,
          entry_node: null,
          auto: false,
          ts: ev.ts ?? null,
          actor: ev.actor,
          pending: true,
          pending_route: ev.route,
          handoff_edge: ev.edge ?? null,
        };
        handoff = {
          status: 'pending',
          from_route: ev.from_route,
          route: ev.route,
          edge: ev.edge ?? null,
          ts: ev.ts ?? null,
          actor: ev.actor,
        };
      }
    } else if (ev.type === 'handoff') {
      if (routeMap.has(ev.route)) {
        selected = {
          route: ev.route,
          branch: null,
          entry_node: ev.entry_node,
          auto: false,
          ts: ev.ts ?? null,
          actor: ev.actor,
          from_route: ev.from_route,
          reviewed: ev.reviewed,
          reusable: ev.reusable,
        };
        handoff = {
          status: 'accepted',
          from_route: ev.from_route,
          route: ev.route,
          entry_node: ev.entry_node,
          reviewed: ev.reviewed,
          reusable: ev.reusable,
          reason: ev.reason,
          ts: ev.ts ?? null,
          actor: ev.actor,
        };
      }
    }
  }
  if (!selected && routeMap.size > 0) {
    const first = routeMap.values().next().value;
    selected = { route: first.id, branch: null, entry_node: null, auto: false, ts: null, actor: null, default: true };
  }
  return { routes: [...routeMap.values()], selected, handoff };
}

/**
 * Recompute the whole state from goal + plan + append-only events.
 * Never trusts anything stored in state.json: state is a pure projection.
 *
 * @param {object} input
 * @param {object} input.goal
 * @param {object|null} [input.plan]
 * @param {object[]} [input.events]
 * @param {string} [input.cwd]
 * @param {string} [input.now]
 * @param {Map<string,{exit:number}>|null} [input.rerun]  explicit re-execution results
 *        keyed `${claim.id}:${evidenceIndex}` (only passed by `verify --rerun`)
 */
export function computeState({
  goal,
  plan = null,
  events = [],
  cwd = process.cwd(),
  now = new Date().toISOString(),
  rerun = null,
}) {
  const warnings = [];

  // 1) Parse events. A malformed event is reported, never applied.
  const parsedEvents = [];
  events.forEach((raw, index) => {
    const res = EventSchema.safeParse(raw);
    if (res.success) {
      parsedEvents.push({ ...res.data, _index: index });
    } else {
      const message = res.error.issues
        .map((issue) => `[${issue.params?.code ?? issue.code}] ${issue.path.join('.')}: ${issue.message}`)
        .join('; ');
      warnings.push({ code: 'invalid-event', path: `events.${index}`, message: `event skipped: ${message}` });
    }
  });

  // 2) Goal criteria table.
  const criteria = {};
  for (const c of goal.success_criteria) {
    criteria[c.id] = {
      id: c.id,
      text: c.text,
      required: c.required !== false,
      covered: false,
      claimed_by: [],
      covered_by: [],
    };
  }

  // 3) Claims: verify every evidence pointer against the working tree.
  const planNodes = Array.isArray(plan?.nodes) ? plan.nodes : [];
  const nodeById = new Map(planNodes.map((node) => [node.id, node]));
  const claims = [];
  const claimsByNode = new Map();
  const offplan = [];
  const usedIds = new Set();
  let claimCounter = 0;

  for (const ev of parsedEvents) {
    if (ev.type !== 'claim') continue;
    claimCounter += 1;
    let id = ev.claim_id ?? `c-${String(claimCounter).padStart(3, '0')}`;
    if (usedIds.has(id)) {
      warnings.push({ code: 'duplicate-claim-id', path: `events.${ev._index}`, message: `claim id "${id}" reused; renamed to "${id}#${claimCounter}"` });
      id = `${id}#${claimCounter}`;
    }
    usedIds.add(id);

    const evidence = ev.evidence.map((item, evIndex) => {
      const rerunResult = rerun instanceof Map ? rerun.get(`${id}:${evIndex}`) : undefined;
      const result = verifyEvidence(item, cwd, { rerun: rerunResult });
      return {
        kind: item.kind,
        path: item.path ?? null,
        commit: result.commit ?? item.commit ?? null,
        cmd: item.cmd ?? null,
        exit: item.exit ?? null,
        sha256: item.sha256 ?? null,
        actual_sha256: result.actual_sha256 ?? null,
        status: result.status,
        detail: result.detail,
        rechecked: result.rechecked === true,
      };
    });
    const counts = countStatuses(evidence, ['verified', 'recorded', 'invalid', 'stale']);
    let status;
    if (counts.stale > 0) status = 'stale';
    else if (counts.invalid > 0) status = 'invalid';
    else if (counts.verified > 0) status = 'verified';
    else if (counts.recorded > 0) status = 'linked';
    else status = 'unverified';

    const claim = {
      id,
      node: ev.node,
      text: ev.text,
      status,
      route: ev.route ?? null,
      actor: ev.actor ?? 'agent',
      member: ev.member ?? null,
      member_session: ev.member_session ?? null,
      ts: ev.ts ?? null,
      evidence,
    };
    claims.push(claim);
    if (nodeById.has(ev.node)) {
      if (!claimsByNode.has(ev.node)) claimsByNode.set(ev.node, []);
      claimsByNode.get(ev.node).push(claim);
    } else {
      offplan.push({
        type: 'claim',
        id,
        node: ev.node,
        text: ev.text,
        status,
        ts: claim.ts,
      });
    }
  }

  // 4) Observations: they can only wake a node up, never satisfy it.
  const observedNodes = new Set();
  const observations = [];
  const anchors = [];
  const anchorsByNode = new Map();
  for (const ev of parsedEvents) {
    if (ev.type === 'observation') {
      const summary = ev.summary ?? ev.text ?? '';
      const kind = ev.kind ?? 'note';
      if (ev.node !== undefined && nodeById.has(ev.node)) {
        observedNodes.add(ev.node);
        observations.push({
          id: ev.id ?? null,
          node: ev.node,
          kind,
          summary,
          data: ev.data ?? null,
          actor: ev.actor ?? 'agent',
          member: ev.member ?? null,
          member_session: ev.member_session ?? null,
          ts: ev.ts ?? null,
        });
      } else {
        offplan.push({
          type: 'observation',
          id: ev.id ?? null,
          node: ev.node ?? null,
          kind,
          text: summary,
          data: ev.data ?? null,
          ts: ev.ts ?? null,
        });
      }
      continue;
    }
    if (ev.type === 'anchor') {
      const anchor = {
        id: ev.id ?? null,
        node: ev.node ?? null,
        commit: ev.commit,
        note: ev.note ?? null,
        actor: ev.actor ?? 'agent',
        ts: ev.ts ?? null,
      };
      if (ev.node !== undefined && nodeById.has(ev.node)) {
        observedNodes.add(ev.node);
        anchors.push(anchor);
        if (!anchorsByNode.has(ev.node)) anchorsByNode.set(ev.node, []);
        anchorsByNode.get(ev.node).push(anchor);
      } else {
        offplan.push({
          type: 'anchor',
          id: ev.id ?? null,
          node: ev.node ?? null,
          commit: ev.commit,
          note: ev.note ?? null,
          ts: ev.ts ?? null,
        });
      }
    }
  }

  // 4b) Routes: plan routes + route.add + route decisions (see deriveRoutes).
  const routing = deriveRoutes(plan, events);
  const selectedRoute = routing.selected;
  const routes = routing.routes;
  const routeIds = new Set((plan?.routes ?? []).map((r) => r.id));
  for (const ev of parsedEvents) {
    if (ev.type === 'route.add') {
      if (routeIds.has(ev.route.id)) {
        warnings.push({
          code: 'duplicate-route-id',
          path: `events.${ev._index}`,
          message: `route id "${ev.route.id}" is already defined; ignored`,
        });
      } else {
        routeIds.add(ev.route.id);
      }
    } else if (ev.type === 'route.select' && !routeIds.has(ev.route)) {
      warnings.push({
        code: 'unknown-route',
        path: `events.${ev._index}`,
        message: `route.select references unknown route "${ev.route}"`,
      });
    } else if (ev.type === 'handoff.request' && (!routeIds.has(ev.from_route) || !routeIds.has(ev.route))) {
      warnings.push({
        code: 'unknown-route',
        path: `events.${ev._index}`,
        message: `handoff.request references unknown route "${routeIds.has(ev.route) ? ev.from_route : ev.route}"`,
      });
    } else if (ev.type === 'handoff' && (!routeIds.has(ev.from_route) || !routeIds.has(ev.route))) {
      warnings.push({
        code: 'unknown-route',
        path: `events.${ev._index}`,
        message: `handoff references unknown route "${routeIds.has(ev.route) ? ev.from_route : ev.route}"`,
      });
    }
  }

  // 4c) Replan history, predictions and outcomes (recorded, never inferred).
  const replanHistory = [];
  const predictions = [];
  const outcomes = [];
  for (const ev of parsedEvents) {
    if (ev.type === 'replan') {
      replanHistory.push({
        version: ev.version,
        from_version: ev.from_version ?? null,
        sha256: ev.sha256,
        reason: ev.reason ?? null,
        ts: ev.ts ?? null,
        actor: ev.actor,
      });
    } else if (ev.type === 'prediction') {
      predictions.push({
        id: ev.id ?? null,
        route: ev.route,
        p: ev.p,
        cost: ev.cost ?? null,
        validation: ev.validation ?? null,
        note: ev.note ?? null,
        ts: ev.ts ?? null,
        actor: ev.actor,
      });
    } else if (ev.type === 'outcome') {
      outcomes.push({
        id: ev.id ?? null,
        route: ev.route,
        success: ev.success,
        prediction_id: ev.prediction_id ?? null,
        cost: ev.cost ?? null,
        ts: ev.ts ?? null,
        actor: ev.actor,
      });
    }
  }

  // 5) Plan approvals: a human sign-off is valid only when it matches the
  //    sha256 recorded by the plan.import / replan of the same version.
  const importShas = new Map();
  const approvals = new Map();
  for (const ev of parsedEvents) {
    if (ev.type === 'plan.import' || ev.type === 'replan') {
      importShas.set(ev.version, ev.sha256);
    } else if (ev.type === 'plan.approve') {
      approvals.set(ev.version, { version: ev.version, sha256: ev.sha256, ts: ev.ts ?? null, actor: ev.actor });
    }
  }
  let planApproved = null;
  for (const [version, approval] of approvals) {
    // Only the currently loaded plan version can be "the approved plan": a
    // replan supersedes the old sign-off and requires a fresh human approval.
    if (plan && version === plan.version && importShas.get(version) === approval.sha256) {
      planApproved = { version, sha256: approval.sha256, ts: approval.ts };
    }
  }

  // 6) Criterion coverage: only verified claims count.
  for (const claim of claims) {
    const node = nodeById.get(claim.node);
    if (!node) continue;
    for (const cid of node.criteria ?? []) {
      const crit = criteria[cid];
      if (!crit) continue;
      crit.claimed_by.push(claim.id);
      if (claim.status === 'verified') {
        crit.covered = true;
        crit.covered_by.push(claim.id);
      }
    }
  }

  // Which claim statuses touch a required criterion (through any plan node)?
  const requiredIds = new Set(Object.values(criteria).filter((c) => c.required).map((c) => c.id));
  const claimsTouchingRequired = claims.filter((claim) => {
    const node = nodeById.get(claim.node);
    return node !== undefined && (node.criteria ?? []).some((cid) => requiredIds.has(cid));
  });

  // 6b) Stage acceptance: explicit checks (or verified claims) per node
  //     criterion. Computed before node statuses so an explicit failure can
  //     turn a node red even when an older claim was verified.
  const acceptance = deriveAcceptance({ plan, goal, events: parsedEvents, claims, globalCriteria: criteria });
  warnings.push(...(acceptance.warnings ?? []));

  // 7) Node statuses.
  const nodes = {};
  for (const node of planNodes) {
    if (node.kind === 'start') {
      nodes[node.id] = 'done';
      continue;
    }
    const nodeClaims = claimsByNode.get(node.id) ?? [];
    const statuses = new Set(nodeClaims.map((c) => c.status));

    if (node.kind === 'goal') {
      const required = goal.success_criteria.filter((c) => c.required !== false);
      const covered = required.filter((c) => criteria[c.id]?.covered === true).length;
      if (required.length > 0 && covered === required.length) {
        nodes[node.id] = 'done';
      } else if (claimsTouchingRequired.some((c) => c.status === 'stale')) {
        nodes[node.id] = 'stale';
      } else if (claimsTouchingRequired.some((c) => c.status === 'invalid')) {
        nodes[node.id] = 'failed';
      } else if (covered > 0 || nodeClaims.length > 0) {
        nodes[node.id] = 'active';
      } else {
        nodes[node.id] = 'pending';
      }
      continue;
    }

    if (statuses.has('verified')) nodes[node.id] = 'done';
    else if (statuses.has('stale')) nodes[node.id] = 'stale';
    else if (statuses.has('invalid')) nodes[node.id] = 'failed';
    else if (statuses.has('linked') || statuses.has('unverified') || observedNodes.has(node.id)) nodes[node.id] = 'active';
    else nodes[node.id] = 'pending';
  }
  for (const node of planNodes) {
    if (acceptance.nodes?.[node.id]?.status === 'failed') nodes[node.id] = 'failed';
  }

  const counts = { pending: 0, active: 0, done: 0, stale: 0, failed: 0, total: planNodes.length };
  for (const status of Object.values(nodes)) counts[status] += 1;

  // 8) Approval readiness + failure traceback chains (pure projections).
  const approval = deriveApproval({ goal, plan, planApproved });
  const traceback = deriveTraceback({ plan, nodes, acceptance, goal });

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
      ? { version: plan.version, goal_id: plan.goal_id, nodes: planNodes, edges: plan.edges, routes }
      : null,
    routes,
    selected_route: selectedRoute,
    handoff: routing.handoff,
    nodes,
    claims,
    observations,
    anchors,
    offplan,
    offplan_counts: countTypes(offplan, OFFLAN_TYPES),
    plan_approved: planApproved,
    approval,
    acceptance: { checks: acceptance.checks, nodes: acceptance.nodes },
    traceback,
    replan_history: replanHistory,
    predictions,
    outcomes,
    verdicts: [],
    counts,
    claim_counts: countStatuses(claims, CLAIM_STATUSES),
    warnings,
  };
}

/** Drift lines used by `verify` and `verify --strict`. */
export function computeDrift(state) {
  const drift = [];
  for (const claim of state.claims) {
    if (claim.status === 'stale') {
      drift.push(`claim ${claim.id} on node ${claim.node} is stale (evidence changed since it was claimed)`);
    } else if (claim.status === 'invalid') {
      drift.push(`claim ${claim.id} on node ${claim.node} has invalid evidence`);
    }
  }
  for (const item of state.offplan ?? []) {
    const label = `off-plan ${item.type}${item.id ? ` ${item.id}` : ''}`;
    if (item.node === null || item.node === undefined) {
      drift.push(`${label} has no node (collected as off-plan)`);
    } else if (item.type === 'anchor') {
      drift.push(`${label} targets unknown node "${item.node}" (commit ${item.commit})`);
    } else {
      drift.push(`${label} targets unknown node "${item.node}"`);
    }
  }
  return drift;
}
