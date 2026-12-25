import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { GoalSchema } from '../schema/goal.js';
import {
  AcceptanceEventSchema,
  ClaimEventSchema,
  EvidenceSchema,
  HandoffEventSchema,
  HandoffRequestEventSchema,
  HandoffReusableSchema,
  ObservationEventSchema,
  OutcomeEventSchema,
  PlanApproveEventSchema,
  PredictionEventSchema,
  ReplanEventSchema,
  RouteSelectEventSchema,
} from '../schema/event.js';
import { validatePlan } from './validate-plan.js';
import { deriveApproval } from './acceptance.js';
import {
  appendEvent,
  goalPath,
  listPlanVersions,
  readEvents,
  readGoal,
  readLatestPlan,
  readPlanVersion,
  resetProject,
  resolveRoot,
  writeGoal,
  writeJsonAtomic,
  writePlanVersion,
} from './store.js';
import { sha256File, sha256Text } from './hash.js';
import { resolveCommit } from './evidence.js';
import { computeState, computeDrift, deriveRoutes } from './state.js';
import { adjudicate } from './direction.js';
import { switchRouteBranch, validateRouteAgainstPlan } from './routes.js';
import { diffPlans } from './replan.js';
import { computeCalibration } from './calibration.js';

/**
 * Shared operation layer for the CLI, MCP server, Claude Code hooks and the
 * DSH plugin. Every mutation goes through the same store primitives, so the
 * audit log and derived state stay identical no matter which adapter is used.
 */
export class SessionError extends Error {
  constructor(message, code = 'ERROR', details = undefined) {
    super(message);
    this.name = 'SessionError';
    this.code = code;
    this.details = details;
  }
}

/** goal id for the quick path: g-<yyyymmdd-hhmmss> (UTC). */
export function defaultGoalId(now = new Date()) {
  const iso = new Date(now).toISOString();
  const [date, time] = iso.split('T');
  const clock = time.split('.')[0].replaceAll(':', '');
  return `g-${date.replaceAll('-', '')}-${clock}`;
}

function validationError(label, error) {
  const issues = (error.issues ?? []).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
  return new SessionError(`${label} invalid: ${issues.join('; ')}`, 'VALIDATION', { issues });
}

/**
 * Resolve a project directory argument to the `.goalnav` root.
 * `root` is the *project directory* (absolute, or relative to cwd); passing
 * `.goalnav` itself is also accepted for convenience.
 */
export function projectRoot({ cwd = process.cwd(), root } = {}) {
  if (root === undefined || root === null || root === '') return resolveRoot(path.resolve(cwd));
  const dir = path.isAbsolute(root) ? root : path.resolve(cwd, root);
  const base = path.basename(dir);
  if (base === '.goalnav') return dir;
  return resolveRoot(dir);
}

/**
 * Locate a GoalNav project starting from an arbitrary directory: the
 * directory itself, then a single `goalnav/` child, then one level of
 * sub-directories. Used by UI adapters where the "session cwd" is often the
 * workspace parent rather than the project directory. Returns the project
 * directory (the one holding `.goalnav`), or the resolved input when nothing
 * is found so callers still get a meaningful path to report.
 */
export function locateGoalnavProject(cwd = process.cwd()) {
  const base = path.resolve(String(cwd || process.cwd()));
  const hasProject = (dir) => existsSync(path.join(dir, '.goalnav'));
  if (hasProject(base)) return base;
  const named = path.join(base, 'goalnav');
  if (hasProject(named)) return named;
  let entries = [];
  try {
    entries = readdirSync(base, { withFileTypes: true });
  } catch {
    return base;
  }
  const children = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules')
    .map((entry) => path.join(base, entry.name))
    .sort();
  for (const child of children) {
    if (hasProject(child)) return child;
  }
  return base;
}

function requireGoal(root) {
  let goal;
  try {
    goal = readGoal(root);
  } catch (err) {
    throw new SessionError(err.message, 'STORE');
  }
  if (!goal) throw new SessionError(`not initialized: ${path.join(root, 'goal.json')} not found`, 'NOT_INITIALIZED');
  return goal;
}

function normalizeGoalInput(input, nowIso) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new SessionError('goal must be an object: { statement, success_criteria }', 'VALIDATION');
  }
  const goal = { ...input };
  if (goal.id === undefined || goal.id === '') goal.id = defaultGoalId(new Date(nowIso));
  if (Array.isArray(goal.success_criteria)) {
    goal.success_criteria = goal.success_criteria.map((sc, i) =>
      typeof sc === 'string' ? { id: `sc${i + 1}`, text: sc, required: true } : sc,
    );
  }
  if (Array.isArray(goal.constraints)) {
    goal.constraints = goal.constraints.map((c, i) =>
      typeof c === 'string' ? { id: `c${i + 1}`, text: c } : c,
    );
  }
  const parsed = GoalSchema.safeParse(goal);
  if (!parsed.success) throw validationError('goal', parsed.error);
  return parsed.data;
}

function snapshotEvidence(items, workdir) {
  if (items === undefined || items === null) return [];
  if (!Array.isArray(items)) throw new SessionError('evidence must be an array', 'VALIDATION');
  return items.map((item, i) => {
    const parsed = EvidenceSchema.safeParse(item);
    if (!parsed.success) throw validationError(`evidence[${i}]`, parsed.error);
    const ev = { ...parsed.data };
    if ((ev.kind === 'file' || ev.kind === 'artifact') && ev.sha256 === undefined) {
      try {
        ev.sha256 = sha256File(path.resolve(workdir, ev.path));
      } catch (err) {
        throw new SessionError(`evidence[${i}]: cannot read ${ev.path}: ${err.message}`, 'VALIDATION');
      }
    }
    if (ev.kind === 'git') {
      const resolved = resolveCommit(ev.commit, workdir);
      if (resolved === null) {
        throw new SessionError(`evidence[${i}]: cannot resolve git commit "${ev.commit}"`, 'VALIDATION');
      }
      ev.commit = resolved;
    }
    return ev;
  });
}

/** Recompute state.json from the log and return the fresh state. */
export function deriveAndPersist(root, { now = new Date().toISOString(), cwd = path.dirname(root) } = {}) {
  let goal;
  let plan;
  let events;
  try {
    goal = readGoal(root);
    plan = readLatestPlan(root);
    events = readEvents(root);
  } catch (err) {
    throw new SessionError(err.message, 'STORE');
  }
  if (!goal) throw new SessionError('not initialized: run init first', 'NOT_INITIALIZED');
  const state = computeState({ goal, plan, events, cwd, now });
  writeJsonAtomic(path.join(root, 'state.json'), state);
  return state;
}

/**
 * Team layer: which actor (subagent / claim author / acceptance checker) is
 * currently where. The last event per actor wins; default actor is "agent".
 * Derived purely from the event log so it stays deterministic on replay.
 */
export function deriveTeam(state) {
  const planNodes = new Set((state.plan?.nodes ?? []).map((n) => n.id));
  const statusOf = (id) => state.nodes?.[id] ?? 'pending';
  const byActor = new Map();
  const touch = (rawActor, rawMember, rawSession, node, status, ts, kind) => {
    if (!node || !planNodes.has(node)) return;
    const actor = String(rawActor || 'agent');
    const member = rawMember ? String(rawMember) : null;
    const session = rawSession ? String(rawSession) : null;
    const key = session ?? member ?? actor;
    const prev =
      byActor.get(key) ??
      {
        actor,
        member,
        session,
        label: member ?? actor,
        node: null,
        status: null,
        ts: null,
        kind: null,
        claim_count: 0,
        acceptance_count: 0,
      };
    prev.node = node;
    prev.status = status;
    if (ts !== undefined && ts !== null) prev.ts = ts;
    prev.kind = kind;
    if (session !== null) prev.session = session;
    if (kind === 'claim') prev.claim_count += 1;
    else if (kind === 'acceptance') prev.acceptance_count += 1;
    byActor.set(key, prev);
  };
  const items = [];
  for (const claim of state.claims ?? []) {
    items.push({
      actor: claim.actor,
      member: claim.member,
      session: claim.member_session,
      node: claim.node,
      status: claim.status,
      ts: claim.ts,
      kind: 'claim',
    });
  }
  for (const check of state.acceptance?.checks ?? []) {
    items.push({
      actor: check.actor,
      member: check.member,
      session: check.member_session,
      node: check.node,
      status: check.passed ? 'passed' : 'failed',
      ts: check.ts,
      kind: 'acceptance',
    });
  }
  for (const observation of state.observations ?? []) {
    if (observation?.node) {
      items.push({
        actor: observation.actor,
        member: observation.member,
        session: observation.member_session,
        node: observation.node,
        status: 'note',
        ts: observation.ts,
        kind: 'observation',
      });
    }
  }
  items.sort((a, b) => String(a.ts ?? '').localeCompare(String(b.ts ?? '')));
  for (const item of items) touch(item.actor, item.member, item.session, item.node, item.status, item.ts, item.kind);
  return [...byActor.values()].map((entry) => ({ ...entry, node_status: statusOf(entry.node) }));
}

/** Compact, agent-friendly summary of derived state. */
export function summarizeState(state) {
  const criteria = Object.values(state.goal?.criteria ?? {});
  const required = criteria.filter((c) => c.required);
  const covered = required.filter((c) => c.covered).length;
  const nodesById = new Map((state.plan?.nodes ?? []).map((n) => [n.id, n]));
  const groups = { pending: [], active: [], done: [], stale: [], failed: [] };
  for (const [id, status] of Object.entries(state.nodes ?? {})) {
    if (status === 'pending' && id === 'start') continue;
    const list = groups[status] ?? (groups[status] = []);
    const n = nodesById.get(id);
    list.push(n ? { id, title: n.title, kind: n.kind } : { id });
  }
  return {
    goal: state.goal
      ? { id: state.goal.id, statement: state.goal.statement }
      : null,
    plan: state.plan
      ? {
          version: state.plan.version,
          nodes: state.plan.nodes.length,
          edges: state.plan.edges.length,
          routes: (state.plan.routes ?? []).map((r) => ({ id: r.id, name: r.name, has_card: Boolean(r.card) })),
          selected_route: state.selected_route?.route ?? null,
        }
      : null,
    plan_approved: Boolean(state.plan_approved),
    routes: (state.routes ?? state.plan?.routes ?? []).map((r) => ({
      id: r.id,
      name: r.name,
      node_ids: r.node_ids,
      card: r.card ?? null,
    })),
    selected_route: state.selected_route ?? null,
    handoff: state.handoff ?? null,
    progress: {
      required: required.length,
      covered,
      percent: required.length === 0 ? 0 : Math.round((covered / required.length) * 100),
    },
    criteria: criteria.map((c) => ({
      id: c.id,
      text: c.text,
      required: c.required,
      covered: Boolean(c.covered),
      claimed_by: c.claimed_by ?? null,
      covered_by: c.covered_by ?? null,
    })),
    nodes: groups,
    counts: state.counts,
    offplan: state.offplan_counts ?? { claim: 0, observation: 0, anchor: 0, total: 0 },
    drift: computeDrift(state),
    approval: state.approval ?? null,
    acceptance: state.acceptance ?? null,
    traceback: state.traceback ?? { triggers: [], chains: [] },
    team: deriveTeam(state),
    verdicts: state.verdicts ?? null,
  };
}

/**
 * Candidate next nodes.
 *
 * When routes exist the agent executes ONLY the selected route, in its node
 * order. A reviewed handoff may resume at `selected_route.entry_node`; nodes
 * of that route before the entry count as satisfied only when they are done or
 * explicitly covered by a reusable result of the handoff. Predecessors outside
 * the active route count as satisfied only after a reviewed handoff (their
 * dependencies were part of the review); otherwise the route is blocked.
 *
 * While a handoff is pending review, only already-started (`active`) nodes of
 * the current route remain actionable; otherwise nothing is.
 *
 * Without routes this falls back to the graph frontier: active nodes first,
 * then plan order.
 */
export function computeNext(state, limit = 3) {
  const plan = state?.plan;
  if (!plan) return [];
  const status = state.nodes ?? {};
  const preds = new Map(plan.nodes.map((n) => [n.id, []]));
  for (const edge of plan.edges ?? []) {
    if (preds.has(edge.to)) preds.get(edge.to).push(edge.from);
  }
  const statusOf = (id) => status[id] ?? 'pending';
  const nodeById = new Map(plan.nodes.map((n) => [n.id, n]));

  const routeList = Array.isArray(state.routes) ? state.routes : plan.routes ?? [];
  const selected = state.selected_route ?? null;
  const activeRoute = selected ? routeList.find((r) => r && r.id === selected.route) : null;
  if (activeRoute && Array.isArray(activeRoute.node_ids) && activeRoute.node_ids.length > 0) {
    if (selected?.pending === true || state.handoff?.status === 'pending') {
      // A review is pending: let an in-progress node of the current route
      // finish, but do not start anything new.
      return activeRoute.node_ids
        .map((id) => nodeById.get(id))
        .filter((n) => n && n.kind !== 'start' && n.kind !== 'goal' && statusOf(n.id) === 'active')
        .slice(0, limit)
        .map((n) => ({
          id: n.id,
          title: n.title,
          kind: n.kind,
          status: statusOf(n.id),
          criteria: n.criteria ?? [],
          route: activeRoute.id,
          in_progress: true,
        }));
    }
    const ids = activeRoute.node_ids.filter((id) => nodeById.has(id));
    let entryIdx = 0;
    if (selected?.from_route && selected?.entry_node) {
      const idx = ids.indexOf(selected.entry_node);
      if (idx >= 0) entryIdx = idx;
    }
    const pos = new Map(ids.map((id, i) => [id, i]));
    const covers = new Set(
      Array.isArray(selected?.reusable)
        ? selected.reusable.flatMap((item) => (Array.isArray(item?.covers) ? item.covers : []))
        : [],
    );
    const isHandoff = Boolean(selected?.from_route);
    const satisfied = (p) => {
      if (statusOf(p) === 'done') return true;
      if (pos.has(p)) {
        // Before the entry point: only reusable results cover the gap.
        if (pos.get(p) < entryIdx) return isHandoff && covers.has(p);
        return false;
      }
      // Dependencies outside the active route are only satisfied by a reviewed handoff.
      return isHandoff;
    };
    const toItem = (n, extra) => ({
      id: n.id,
      title: n.title,
      kind: n.kind,
      status: statusOf(n.id),
      criteria: n.criteria ?? [],
      ...extra,
    });
    let target = null;
    for (let i = entryIdx; i < ids.length; i += 1) {
      const n = nodeById.get(ids[i]);
      const st = statusOf(n.id);
      if (n.kind === 'start' || st === 'done' || st === 'failed') continue;
      target = n;
      break;
    }
    if (!target) return [];
    // Surface actionable blockers that live on the active route first.
    const seen = new Set();
    const blockers = [];
    const collectBlockers = (nodeId) => {
      for (const p of preds.get(nodeId) ?? []) {
        if (satisfied(p) || seen.has(p)) continue;
        const pn = nodeById.get(p);
        if (!pn) continue;
        seen.add(p);
        const pPreds = preds.get(p) ?? [];
        if (pPreds.every((pp) => satisfied(pp))) {
          if (pos.has(p)) blockers.push(pn);
        } else {
          collectBlockers(p);
        }
      }
    };
    collectBlockers(target.id);
    if (blockers.length > 0) {
      return blockers.slice(0, limit).map((n) => toItem(n, { route: activeRoute.id }));
    }
    const directReady = (preds.get(target.id) ?? []).every((p) => satisfied(p));
    if (!directReady) return [];
    return [toItem(target, { route: activeRoute.id })];
  }

  const candidates = [];
  for (const n of plan.nodes) {
    const st = statusOf(n.id);
    if (n.kind === 'start' || st === 'done' || st === 'failed') continue;
    const ps = preds.get(n.id) ?? [];
    if (!ps.every((p) => status[p] === 'done')) continue;
    candidates.push({ id: n.id, title: n.title, kind: n.kind, status: st, criteria: n.criteria ?? [] });
  }
  candidates.sort((a, b) => (a.status === b.status ? 0 : a.status === 'active' ? -1 : b.status === 'active' ? 1 : 0));
  return candidates.slice(0, limit);
}

/** Initialize a project: write goal.json + audited goal.update, optionally plan. */
export function initProject({
  cwd = process.cwd(),
  root: rootArg,
  goal,
  plan = null,
  force = false,
  now = new Date().toISOString(),
} = {}) {
  const root = projectRoot({ cwd, root: rootArg });
  if (typeof goal === 'string' && goal.trim() !== '') {
    goal = {
      id: defaultGoalId(new Date(now)),
      statement: goal.trim(),
      success_criteria: [{ id: 'sc1', text: '目标达成', required: true }],
      constraints: [],
    };
  }
  if (!goal || typeof goal !== 'object') {
    throw new SessionError('goal is required: { statement, success_criteria }', 'USAGE');
  }
  if (force) resetProject(root);
  else if (existsSync(goalPath(root))) {
    throw new SessionError(`project already initialized: ${root} (use force=true to reset)`, 'USAGE');
  }
  const normalized = normalizeGoalInput(goal, now);
  let stored;
  try {
    stored = writeGoal(root, normalized);
  } catch (err) {
    throw new SessionError(err.message, 'VALIDATION');
  }
  const goalSha = sha256Text(readFileSync(goalPath(root), 'utf8'));
  appendEvent(root, { type: 'goal.update', ts: now, actor: 'human', sha256: goalSha, note: 'init' });
  let planResult = null;
  if (plan !== null && plan !== undefined) {
    planResult = submitPlan({ root, plan, now });
  }
  const state = deriveAndPersist(root, { now });
  return {
    root,
    goal: stored,
    plan: planResult ? planResult.plan : null,
    warnings: planResult ? planResult.warnings : [],
    state: summarizeState(state),
  };
}

/** Validate and store a new plan version, appending a plan.import event. */
export function submitPlan({ cwd = process.cwd(), root: rootArg, plan, now = new Date().toISOString() } = {}) {
  const root = projectRoot({ cwd, root: rootArg });
  const goal = requireGoal(root);
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    throw new SessionError('plan is required: { nodes, edges, routes }', 'VALIDATION');
  }
  const raw = { ...plan };
  if (raw.goal_id === undefined) raw.goal_id = goal.id;
  if (raw.version === undefined) raw.version = 1;
  const result = validatePlan(raw, goal);
  const fmtIssue = (issue) =>
    typeof issue === 'string'
      ? issue
      : `${issue.path ? `${issue.path}: ` : ''}${issue.message}${issue.code ? ` [${issue.code}]` : ''}`;
  if (!result.valid) {
    throw new SessionError(`plan invalid: ${result.errors.map(fmtIssue).join('; ')}`, 'VALIDATION', {
      errors: result.errors,
      warnings: result.warnings,
    });
  }
  let stored;
  try {
    stored = writePlanVersion(root, raw);
  } catch (err) {
    throw new SessionError(err.message, 'VALIDATION');
  }
  const file = path.join(root, `plan.v${stored.version}.json`);
  const sha256 = sha256Text(readFileSync(file, 'utf8'));
  appendEvent(root, { type: 'plan.import', ts: now, version: stored.version, sha256 });
  const state = deriveAndPersist(root, { now });
  return {
    plan: {
      version: stored.version,
      nodes: stored.nodes.length,
      edges: stored.edges.length,
      routes: stored.routes.length,
      sha256,
    },
    warnings: result.warnings,
    state: summarizeState(state),
  };
}

function claimOrdinal(events, index) {
  let ordinal = -1;
  for (let i = 0; i <= index && i < events.length; i++) {
    if (events[i]?.type === 'claim') ordinal += 1;
  }
  return ordinal;
}

/**
 * Route gate shared by the work-recording paths (claim / acceptance).
 * When routes exist, only the selected route's nodes may be worked. While a
 * handoff request is pending review, only already-started nodes of the current
 * route remain claimable; acceptance checks on the current route stay allowed
 * (that is how the old route's results get inspected before a handoff).
 */
function assertNodeAllowedByRoute({ routing, state, plan, node, route, action }) {
  const { routes, selected } = routing;
  if (!Array.isArray(routes) || routes.length === 0) return;
  const active = selected ? routes.find((r) => r.id === selected.route) : null;
  if (!active) return;
  const nodeIds = Array.isArray(active.node_ids) ? active.node_ids : [];
  if (selected?.pending === true) {
    if (!nodeIds.includes(node)) {
      throw new SessionError(
        `route switch to "${selected.pending_route}" is pending review; cannot ${action} node "${node}" outside the current route "${active.id}" until the handoff is reviewed (goalnav_handoff)`,
        'HANDOFF_REVIEW_REQUIRED',
        { from_route: active.id, to_route: selected.pending_route, node, next: 'goalnav_handoff' },
      );
    }
    if (action === 'claim' && (state?.nodes?.[node] ?? 'pending') !== 'active') {
      throw new SessionError(
        `route switch to "${selected.pending_route}" is pending review; only already-started nodes of "${active.id}" can be finished before recording the reviewed handoff (goalnav_handoff)`,
        'HANDOFF_REVIEW_REQUIRED',
        { from_route: active.id, to_route: selected.pending_route, node, next: 'goalnav_handoff' },
      );
    }
    return;
  }
  const nodeDef = plan.nodes.find((n) => n.id === node);
  if (nodeDef && (nodeDef.kind === 'start' || nodeDef.kind === 'goal')) return;
  if (!nodeIds.includes(node)) {
    throw new SessionError(
      `node "${node}" is not on the active route "${active.id}" (active nodes: ${nodeIds.join(', ') || 'none'}). Only the selected route may be worked; switching routes requires a reviewed handoff (goalnav_handoff) or the human selecting another route.`,
      'ROUTE_NOT_ACTIVE',
      { active_route: active.id, node, routes: routes.map((r) => r.id), next: 'goalnav_status' },
    );
  }
  if (route !== undefined && route !== active.id) {
    throw new SessionError(
      `claim route "${route}" does not match the active route "${active.id}"`,
      'ROUTE_MISMATCH',
      { active_route: active.id, route, node },
    );
  }
}

/** Append a claim with snapshotted evidence pointers. */
export function appendClaim({
  cwd = process.cwd(),
  root: rootArg,
  node,
  text,
  evidence = [],
  route,
  actor = 'agent',
  member,
  member_session,
  id,
  now = new Date().toISOString(),
} = {}) {
  const root = projectRoot({ cwd, root: rootArg });
  const workdir = path.dirname(root);
  const goal = requireGoal(root);
  const plan = readLatestPlan(root);
  if (!plan) throw new SessionError('no plan imported yet: submit a plan first', 'USAGE');
  const known = plan.nodes.map((n) => n.id);
  if (typeof node !== 'string' || !known.includes(node)) {
    throw new SessionError(
      `unknown node "${String(node)}" in plan v${plan.version} (known: ${known.join(', ')})`,
      'VALIDATION',
    );
  }
  if (route !== undefined) {
    const routes = deriveRoutes(plan, readEvents(root)).routes.map((r) => r.id);
    if (!routes.includes(route)) {
      throw new SessionError(
        `unknown route "${route}" in plan v${plan.version} (known: ${routes.join(', ') || 'none'})`,
        'VALIDATION',
      );
    }
  }
  if (typeof text !== 'string' || text.length === 0) {
    throw new SessionError('claim text is required', 'VALIDATION');
  }
  const snapped = snapshotEvidence(evidence, workdir);
  const draft = { type: 'claim', ts: now, node, text, evidence: snapped, actor };
  if (member !== undefined && member !== '') draft.member = String(member);
  if (member_session !== undefined && member_session !== '') draft.member_session = String(member_session);
  if (route !== undefined) draft.route = route;
  if (id !== undefined) draft.id = id;
  const parsed = ClaimEventSchema.safeParse(draft);
  if (!parsed.success) throw validationError('claim', parsed.error);
  assertPlanApproved({ root, workdir, goal, plan, now });
  const eventsBefore = readEvents(root);
  const routing = deriveRoutes(plan, eventsBefore);
  const gateState =
    routing.selected?.pending === true
      ? computeState({ goal, plan, events: eventsBefore, cwd: workdir, now })
      : null;
  assertNodeAllowedByRoute({ routing, state: gateState, plan, node, route, action: 'claim' });
  const event = appendEvent(root, parsed.data);
  const state = deriveAndPersist(root, { now: event.ts ?? now, cwd: workdir });
  const events = readEvents(root);
  let idx = events.length - 1;
  if (event.id !== undefined) {
    const found = events.map((e) => e.id).lastIndexOf(event.id);
    if (found >= 0) idx = found;
  }
  const claim = state.claims[claimOrdinal(events, idx)] ?? null;
  return { claim, nodeStatus: claim ? (state.nodes[claim.node] ?? 'unknown') : null, state: summarizeState(state) };
}

/**
 * Work may begin only after a human approved the current plan version and the
 * plan is ready (every stage carries acceptance criteria).
 */
function assertPlanApproved({ root, workdir, goal, plan, now }) {
  const events = readEvents(root);
  const state = computeState({ goal, plan, events, cwd: workdir, now });
  const approval = state.approval ?? deriveApproval({ goal, plan, planApproved: state.plan_approved });
  if (approval.approved) return;
  const blockers = (approval.blockers ?? []).map((b) => b.message);
  const reason =
    blockers.length > 0
      ? `plan v${plan.version} is not ready for approval: ${blockers.join('; ')}`
      : `plan v${plan.version} has not been approved by a human${state.plan_approved ? ` (approved version is v${state.plan_approved.version})` : ''}`;
  throw new SessionError(
    `${reason}. Ask the human to approve it first (DSH sidebar or \`goalnav approve\`).`,
    'APPROVAL_REQUIRED',
    { plan_version: plan.version, blockers: approval.blockers ?? [] },
  );
}

/**
 * Human sign-off on a plan version (default: latest). Refuses plans that are
 * not ready: every non-start stage needs acceptance criteria and every
 * required goal criterion must be referenced by some node.
 */
export function approvePlan({
  cwd = process.cwd(),
  root: rootArg,
  version,
  id,
  now = new Date().toISOString(),
} = {}) {
  const root = projectRoot({ cwd, root: rootArg });
  const workdir = path.dirname(root);
  const goal = requireGoal(root);
  let plan;
  if (version !== undefined) {
    const v = Number(version);
    if (!Number.isInteger(v) || v < 1) throw new SessionError('version must be a positive integer', 'USAGE');
    plan = readPlanVersion(root, v);
    if (!plan) throw new SessionError(`plan v${v} not found`, 'VALIDATION');
  } else {
    plan = readLatestPlan(root);
    if (!plan) throw new SessionError('no plan imported yet: submit a plan first', 'USAGE');
  }
  const readiness = deriveApproval({ goal, plan, planApproved: null });
  if (!readiness.ready) {
    const blockers = readiness.blockers ?? [];
    throw new SessionError(
      `plan v${plan.version} is not ready for approval: ${blockers.map((b) => b.message).join('; ')}`,
      'VALIDATION',
      { blockers },
    );
  }
  const file = path.join(root, `plan.v${plan.version}.json`);
  const sha256 = sha256Text(readFileSync(file, 'utf8'));
  const events = readEvents(root);
  const existing = events.find(
    (ev) => ev && ev.type === 'plan.approve' && ev.version === plan.version && ev.sha256 === sha256,
  );
  if (existing) {
    const state = deriveAndPersist(root, { now, cwd: workdir });
    return {
      approved: true,
      already: true,
      version: plan.version,
      sha256,
      approved_at: existing.ts ?? null,
      state: summarizeState(state),
    };
  }
  const draft = { type: 'plan.approve', ts: now, version: plan.version, sha256, actor: 'human' };
  if (id !== undefined) draft.id = id;
  const parsed = PlanApproveEventSchema.safeParse(draft);
  if (!parsed.success) throw validationError('approval', parsed.error);
  appendEvent(root, parsed.data);
  const state = deriveAndPersist(root, { now, cwd: workdir });
  return { approved: true, already: false, version: plan.version, sha256, approved_at: now, state: summarizeState(state) };
}

/**
 * Record the result of checking a node's acceptance criterion. `passed:false`
 * turns the node red and produces a traceback chain along the DAG; a later
 * `passed:true` clears it.
 */
export function appendAcceptance({
  cwd = process.cwd(),
  root: rootArg,
  node,
  criterion,
  passed,
  cmd,
  evidence = [],
  note,
  actor = 'agent',
  member,
  member_session,
  id,
  now = new Date().toISOString(),
} = {}) {
  const root = projectRoot({ cwd, root: rootArg });
  const workdir = path.dirname(root);
  const goal = requireGoal(root);
  const plan = readLatestPlan(root);
  if (!plan) throw new SessionError('no plan imported yet: submit a plan first', 'USAGE');
  const nodeDef = plan.nodes.find((n) => n.id === node);
  if (!nodeDef) {
    throw new SessionError(
      `unknown node "${String(node)}" in plan v${plan.version} (known: ${plan.nodes.map((n) => n.id).join(', ')})`,
      'VALIDATION',
    );
  }
  if (typeof passed !== 'boolean') {
    throw new SessionError('acceptance passed must be a boolean', 'VALIDATION');
  }
  if (criterion !== undefined) {
    const known = new Set(goal.success_criteria.map((c) => c.id));
    if (!known.has(criterion)) {
      throw new SessionError(
        `unknown success criterion "${criterion}" (known: ${[...known].join(', ')})`,
        'VALIDATION',
      );
    }
    const nodeCriteria =
      nodeDef.kind === 'goal'
        ? goal.success_criteria.filter((c) => c.required !== false).map((c) => c.id)
        : (nodeDef.criteria ?? []);
    if (!nodeCriteria.includes(criterion)) {
      throw new SessionError(
        `criterion "${criterion}" is not an acceptance criterion of node "${node}" (known: ${nodeCriteria.join(', ') || 'none'})`,
        'VALIDATION',
      );
    }
  } else if ((nodeDef.criteria ?? []).length === 0 && nodeDef.kind !== 'goal') {
    throw new SessionError(`node "${node}" has no acceptance criteria`, 'VALIDATION');
  }
  {
    const eventsBefore = readEvents(root);
    const routing = deriveRoutes(plan, eventsBefore);
    const gateState =
      routing.selected?.pending === true
        ? computeState({ goal, plan, events: eventsBefore, cwd: workdir, now })
        : null;
    assertNodeAllowedByRoute({ routing, state: gateState, plan, node, action: 'accept' });
  }
  const snapped = Array.isArray(evidence) && evidence.length > 0 ? snapshotEvidence(evidence, workdir) : [];
  const draft = { type: 'acceptance', ts: now, node, passed, evidence: snapped, actor };
  if (member !== undefined && member !== '') draft.member = String(member);
  if (member_session !== undefined && member_session !== '') draft.member_session = String(member_session);
  if (criterion !== undefined) draft.criterion = criterion;
  if (cmd !== undefined && cmd !== '') draft.cmd = String(cmd);
  if (note !== undefined && note !== '') draft.note = String(note);
  if (id !== undefined) draft.id = id;
  const parsed = AcceptanceEventSchema.safeParse(draft);
  if (!parsed.success) throw validationError('acceptance', parsed.error);
  appendEvent(root, parsed.data);
  const state = deriveAndPersist(root, { now, cwd: workdir });
  return {
    check: {
      node,
      criterion: criterion ?? null,
      passed,
      cmd: draft.cmd ?? null,
      note: draft.note ?? null,
      ts: now,
      actor,
      member: draft.member ?? null,
      member_session: draft.member_session ?? null,
    },
    nodeStatus: state.nodes[node] ?? null,
    acceptance: state.acceptance?.nodes?.[node] ?? null,
    traceback: state.traceback ?? { triggers: [], chains: [] },
    state: summarizeState(state),
  };
}

/** Append an observation event (optionally tied to a node). */
export function appendObservation({
  cwd = process.cwd(),
  root: rootArg,
  node,
  kind = 'note',
  summary,
  data,
  actor = 'agent',
  member,
  member_session,
  id,
  now = new Date().toISOString(),
} = {}) {
  const root = projectRoot({ cwd, root: rootArg });
  const workdir = path.dirname(root);
  requireGoal(root);
  if (typeof summary !== 'string' || summary.length === 0) {
    throw new SessionError('observation summary is required', 'VALIDATION');
  }
  const plan = readLatestPlan(root);
  const known = Boolean(plan && node !== undefined && plan.nodes.some((n) => n.id === node));
  const draft = { type: 'observation', ts: now, kind, summary, actor };
  if (member !== undefined && member !== '') draft.member = String(member);
  if (member_session !== undefined && member_session !== '') draft.member_session = String(member_session);
  if (node !== undefined) draft.node = node;
  if (data !== undefined) draft.data = data;
  if (id !== undefined) draft.id = id;
  const parsed = ObservationEventSchema.safeParse(draft);
  if (!parsed.success) throw validationError('observation', parsed.error);
  appendEvent(root, parsed.data);
  const state = deriveAndPersist(root, { now, cwd: workdir });
  return {
    observation: { node: node ?? null, known, kind: parsed.data.kind, summary, ts: now },
    state: summarizeState(state),
  };
}

/**
 * Register routes (each needs a complete card) as `route.add` events.
 * No plan version bump: adding alternatives does not change the task graph.
 */
export function addRoutes({
  cwd = process.cwd(),
  root: rootArg,
  routes,
  actor = 'agent',
  now = new Date().toISOString(),
} = {}) {
  const root = projectRoot({ cwd, root: rootArg });
  const workdir = path.dirname(root);
  requireGoal(root);
  const plan = readLatestPlan(root);
  if (!plan) throw new SessionError('no plan imported yet: submit a plan first', 'USAGE');
  if (!Array.isArray(routes) || routes.length === 0) {
    throw new SessionError('routes must be a non-empty array', 'VALIDATION');
  }
  const existing = new Set(deriveRoutes(plan, readEvents(root)).routes.map((r) => r.id));
  const seen = new Set();
  const issues = [];
  const normalized = [];
  routes.forEach((input, i) => {
    const res = validateRouteAgainstPlan(plan, input);
    if (!res.valid) {
      for (const issue of res.errors) {
        issues.push(`${i}.${issue.path || '(root)'} [${issue.code}]: ${issue.message}`);
      }
    } else if (existing.has(res.route.id) || seen.has(res.route.id)) {
      issues.push(`${i}.id [dup-route-id]: route id "${res.route.id}" already exists`);
    } else {
      seen.add(res.route.id);
      normalized.push(res.route);
    }
  });
  if (issues.length > 0) {
    throw new SessionError(`route invalid: ${issues.join('; ')}`, 'VALIDATION', { issues });
  }
  for (const route of normalized) {
    appendEvent(root, { type: 'route.add', ts: now, route, actor });
  }
  const state = deriveAndPersist(root, { now, cwd: workdir });
  return { routes: normalized, state: summarizeState(state) };
}

export function addRoute({ cwd = process.cwd(), root: rootArg, route, now, actor } = {}) {
  const result = addRoutes({ cwd, root: rootArg, routes: [route], now, actor });
  return { route: result.routes[0], state: result.state };
}

/** Routes merged from plan + route.add events, and the selected route. */
export function listRoutes({ cwd = process.cwd(), root: rootArg } = {}) {
  const root = projectRoot({ cwd, root: rootArg });
  requireGoal(root);
  const plan = readLatestPlan(root);
  if (!plan) throw new SessionError('no plan imported yet: submit a plan first', 'USAGE');
  const { routes, selected } = deriveRoutes(plan, readEvents(root));
  return {
    routes: routes.map((r) => ({ id: r.id, name: r.name, node_ids: r.node_ids, card: r.card ?? null })),
    selected_route: selected,
  };
}

/**
 * Select a route: optionally switch to its git branch (WIP commit first, the
 * .goalnav ledger stays untracked so events survive), then append route.select.
 */
export function selectRoute({
  cwd = process.cwd(),
  root: rootArg,
  route: routeId,
  actor = 'agent',
  git = true,
  entry_node,
  auto = false,
  now = new Date().toISOString(),
} = {}) {
  const root = projectRoot({ cwd, root: rootArg });
  const workdir = path.dirname(root);
  const goal = requireGoal(root);
  const plan = readLatestPlan(root);
  if (!plan) throw new SessionError('no plan imported yet: submit a plan first', 'USAGE');
  const eventsBefore = readEvents(root);
  const routing = deriveRoutes(plan, eventsBefore);
  const { routes, selected } = routing;
  const found = routes.find((r) => r.id === routeId);
  if (!found) {
    throw new SessionError(
      `unknown route "${String(routeId)}" (known: ${routes.map((r) => r.id).join(', ') || 'none'})`,
      'VALIDATION',
    );
  }
  if (entry_node !== undefined) {
    throw new SessionError(
      `entry_node requires a reviewed handoff: use goalnav handoff --route ${routeId} --entry-node ${String(entry_node)} --reviewed <old-route nodes> --reason "..." (or goalnav_handoff) so the old route's results are checked and reusable parts are recorded`,
      'HANDOFF_REVIEW_REQUIRED',
      { from_route: selected?.route ?? null, to_route: routeId, entry_node: String(entry_node), next: 'goalnav_handoff' },
    );
  }
  const noGit = { repo: false, branch: null, from: null, created: false, switched: false, wipCommit: null };
  const routeInfo = { id: found.id, name: found.name, node_ids: found.node_ids, card: found.card ?? null };
  const active = selected ? routes.find((r) => r.id === selected.route) : null;
  const pending = routing.handoff?.status === 'pending' ? routing.handoff : null;
  if (pending) {
    if (routeId === pending.route) {
      if (actor === 'human') {
        const state = deriveAndPersist(root, { now, cwd: workdir });
        return {
          route: routeInfo,
          branch: selected?.branch ?? null,
          git: { ...noGit, branch: selected?.branch ?? null },
          pending: true,
          handoff: pending,
          state: summarizeState(state),
        };
      }
      throw new SessionError(
        `route "${pending.from_route}" is switching to "${pending.route}" but the handoff is still awaiting review. Inspect the old route's results and call goalnav_handoff with entry_node, reviewed nodes, reusable results and reason`,
        'HANDOFF_REVIEW_REQUIRED',
        { from_route: pending.from_route, to_route: pending.route, next: 'goalnav_handoff' },
      );
    }
    if (actor === 'human' && active && routeId === active.id) {
      // Cancelling a pending request: explicitly re-select the current route.
      const cancel = RouteSelectEventSchema.safeParse({ type: 'route.select', ts: now, route: routeId, actor: 'human' });
      if (!cancel.success) throw validationError('route.select', cancel.error);
      appendEvent(root, cancel.data);
      const state = deriveAndPersist(root, { now, cwd: workdir });
      return {
        route: routeInfo,
        branch: selected?.branch ?? null,
        git: { ...noGit, branch: selected?.branch ?? null },
        pending: false,
        handoff: null,
        state: summarizeState(state),
      };
    }
    throw new SessionError(
      `route switch to "${pending.route}" is pending review (from "${pending.from_route}"); resolve it with goalnav_handoff before choosing "${routeId}"`,
      'HANDOFF_REVIEW_REQUIRED',
      { from_route: pending.from_route, to_route: pending.route, next: 'goalnav_handoff' },
    );
  }
  const stateBefore = computeState({ goal, plan, events: eventsBefore, cwd: workdir, now });
  let workStarted = false;
  if (active && active.id !== routeId) {
    const activeNodes = new Set(Array.isArray(active.node_ids) ? active.node_ids : []);
    const targetNodes = new Set(Array.isArray(found.node_ids) ? found.node_ids : []);
    for (const node of plan.nodes) {
      if (node.kind === 'start' || node.kind === 'goal') continue;
      if (!activeNodes.has(node.id) || targetNodes.has(node.id)) continue;
      if ((stateBefore.nodes?.[node.id] ?? 'pending') !== 'pending') {
        workStarted = true;
        break;
      }
    }
  }
  if (workStarted && actor !== 'human') {
    throw new SessionError(
      `route "${active.id}" already has work on nodes that are not on "${routeId}": switching routes requires checking the old route's results and reusable parts first. Call goalnav_handoff with route="${routeId}", entry_node, reviewed, reusable and reason`,
      'HANDOFF_REVIEW_REQUIRED',
      { from_route: active.id, to_route: routeId, next: 'goalnav_handoff' },
    );
  }
  if (workStarted && actor === 'human') {
    const request = HandoffRequestEventSchema.safeParse({
      type: 'handoff.request',
      ts: now,
      from_route: active.id,
      route: routeId,
      actor: 'human',
    });
    if (!request.success) throw validationError('handoff.request', request.error);
    appendEvent(root, request.data);
    const state = deriveAndPersist(root, { now, cwd: workdir });
    const routingAfter = deriveRoutes(plan, readEvents(root));
    return {
      route: routeInfo,
      branch: state.selected_route?.branch ?? null,
      git: { ...noGit, branch: state.selected_route?.branch ?? null },
      pending: true,
      handoff: routingAfter.handoff,
      state: summarizeState(state),
    };
  }
  let gitResult = noGit;
  if (git) {
    try {
      gitResult = switchRouteBranch({ workdir, goalId: goal.id, routeId, now });
    } catch (err) {
      throw new SessionError(`cannot select route "${routeId}": ${err.message}`, 'GIT');
    }
  }
  const draft = { type: 'route.select', ts: now, route: routeId, actor };
  if (gitResult.branch) draft.branch = gitResult.branch;
  if (auto === true) draft.auto = true;
  const parsed = RouteSelectEventSchema.safeParse(draft);
  if (!parsed.success) throw validationError('route.select', parsed.error);
  appendEvent(root, parsed.data);
  const state = deriveAndPersist(root, { now, cwd: workdir });
  const routingAfter = deriveRoutes(plan, readEvents(root));
  return {
    route: routeInfo,
    branch: gitResult.branch,
    git: gitResult,
    pending: false,
    handoff: routingAfter.handoff,
    state: summarizeState(state),
  };
}

/**
 * Reviewed handoff: switch the active route at `entry_node` after inspecting
 * the old route's results. Before the entry, every non-done node of the new
 * route must be covered by a `reusable` result (`{from_node, note, covers}`);
 * `reviewed` names the old-route nodes that were checked.
 */
export function handoffRoute({
  cwd = process.cwd(),
  root: rootArg,
  route: routeId,
  entry_node,
  from_route,
  reviewed = [],
  reusable = [],
  reason,
  actor = 'agent',
  now = new Date().toISOString(),
} = {}) {
  const root = projectRoot({ cwd, root: rootArg });
  const workdir = path.dirname(root);
  const goal = requireGoal(root);
  const plan = readLatestPlan(root);
  if (!plan) throw new SessionError('no plan imported yet: submit a plan first', 'USAGE');
  const eventsBefore = readEvents(root);
  const routing = deriveRoutes(plan, eventsBefore);
  const { routes, selected } = routing;
  const found = routes.find((r) => r.id === routeId);
  if (!found) {
    throw new SessionError(
      `unknown route "${String(routeId)}" (known: ${routes.map((r) => r.id).join(', ') || 'none'})`,
      'VALIDATION',
    );
  }
  const activeId = selected?.route ?? null;
  if (!activeId) throw new SessionError('no active route to hand off from', 'VALIDATION');
  const pending = routing.handoff?.status === 'pending' ? routing.handoff : null;
  if (pending) {
    if (routeId !== pending.route) {
      throw new SessionError(
        `a handoff from "${pending.from_route}" to "${pending.route}" is pending review: handoff must target "${pending.route}"`,
        'VALIDATION',
        { from_route: pending.from_route, to_route: pending.route },
      );
    }
    if (from_route !== undefined && from_route !== pending.from_route) {
      throw new SessionError(`from_route must be "${pending.from_route}" (the route the pending handoff leaves)`, 'VALIDATION');
    }
  } else {
    if (routeId === activeId) {
      throw new SessionError(`handoff target must differ from the active route "${activeId}"`, 'VALIDATION');
    }
    if (from_route !== undefined && from_route !== activeId) {
      throw new SessionError(`from_route must be the active route "${activeId}"`, 'VALIDATION');
    }
  }
  const fromId = pending ? pending.from_route : activeId;
  const fromRoute = routes.find((r) => r.id === fromId);
  if (!fromRoute) throw new SessionError(`unknown old route "${fromId}"`, 'VALIDATION');
  const fromNodes = new Set(Array.isArray(fromRoute.node_ids) ? fromRoute.node_ids : []);
  if (!Array.isArray(reviewed) || reviewed.length === 0) {
    throw new SessionError(
      'handoff requires reviewed nodes from the old route (what was inspected before switching)',
      'VALIDATION',
      { from_route: fromId },
    );
  }
  for (const nodeId of reviewed) {
    if (typeof nodeId !== 'string' || !fromNodes.has(nodeId)) {
      throw new SessionError(
        `reviewed node "${String(nodeId)}" is not on the old route "${fromId}" (old route nodes: ${[...fromNodes].join(', ')})`,
        'VALIDATION',
      );
    }
  }
  if (typeof reason !== 'string' || reason.trim() === '') {
    throw new SessionError('handoff requires a reason (what was checked from the old route and how it will be reused)', 'VALIDATION');
  }
  const targetNodes = Array.isArray(found.node_ids) ? found.node_ids : [];
  if (typeof entry_node !== 'string' || !targetNodes.includes(entry_node)) {
    throw new SessionError(
      `entry node "${String(entry_node)}" is not on route "${routeId}" (route nodes: ${targetNodes.join(', ')})`,
      'VALIDATION',
    );
  }
  const before = targetNodes.slice(0, targetNodes.indexOf(entry_node));
  const beforeSet = new Set(before);
  if (!Array.isArray(reusable)) {
    throw new SessionError('reusable must be an array of { from_node, note, covers }', 'VALIDATION');
  }
  const covers = new Set();
  const parsedReusable = [];
  for (const item of reusable) {
    const res = HandoffReusableSchema.safeParse(item);
    if (!res.success) throw validationError('handoff.reusable', res.error);
    const entry = res.data;
    if (!fromNodes.has(entry.from_node)) {
      throw new SessionError(
        `reusable.from_node "${entry.from_node}" must be a node of the old route "${fromId}"`,
        'VALIDATION',
      );
    }
    for (const covered of entry.covers) {
      if (!targetNodes.includes(covered)) {
        throw new SessionError(
          `reusable covers "${covered}" but that node is not on the new route "${routeId}"`,
          'VALIDATION',
        );
      }
      if (!beforeSet.has(covered)) {
        throw new SessionError(
          `reusable covers "${covered}" but it is not before the entry node "${entry_node}" on route "${routeId}"`,
          'VALIDATION',
        );
      }
      covers.add(covered);
    }
    parsedReusable.push(entry);
  }
  const stateBefore = computeState({ goal, plan, events: eventsBefore, cwd: workdir, now });
  const missing = [];
  for (const id of before) {
    const node = plan.nodes.find((n) => n.id === id);
    if (!node || node.kind === 'start') continue;
    if ((stateBefore.nodes?.[id] ?? 'pending') === 'done') continue;
    if (covers.has(id)) continue;
    missing.push(id);
  }
  if (missing.length > 0) {
    throw new SessionError(
      `cannot start route "${routeId}" at "${entry_node}" yet: earlier nodes are neither done nor covered by a reusable result: ${missing.join(', ')}. Review the old route's results and record reusable entries with covers for those nodes (or pick an earlier entry node).`,
      'VALIDATION',
      { missing, before },
    );
  }
  const draft = {
    type: 'handoff',
    ts: now,
    from_route: fromId,
    route: routeId,
    entry_node,
    reviewed,
    reusable: parsedReusable,
    reason: reason.trim(),
    actor,
  };
  const parsed = HandoffEventSchema.safeParse(draft);
  if (!parsed.success) throw validationError('handoff', parsed.error);
  appendEvent(root, parsed.data);
  const state = deriveAndPersist(root, { now, cwd: workdir });
  const routingAfter = deriveRoutes(plan, readEvents(root));
  return {
    handoff: routingAfter.handoff,
    route: { id: found.id, name: found.name, node_ids: found.node_ids, card: found.card ?? null },
    from_route: fromId,
    next: computeNext(state),
    state: summarizeState(state),
  };
}

/**
 * Build the full agent-facing summary used by goalnav_status / goalnav_next
 * and the DSH settings panel. Read-only: writes nothing except derived state
 * via computeState (state.json not touched here).
 */
export function buildSummary({ cwd = process.cwd(), root: rootArg, now = new Date().toISOString(), window } = {}) {
  const root = projectRoot({ cwd, root: rootArg });
  const workdir = path.dirname(root);
  const goal = requireGoal(root);
  const plan = readLatestPlan(root);
  const events = readEvents(root);
  const state = computeState({ goal, plan, events, cwd: workdir, now });
  const summary = summarizeState(state);
  let direction = null;
  if (events.length > 0) {
    try {
      const result = adjudicate({ root, cwd: workdir, now, window });
      const v = result.verdicts?.at(-1) ?? null;
      direction = v
        ? {
            engine: result.engine,
            at: result.at,
            window: result.window,
            verdict: v.verdict,
            subtype: v.subtype,
            confidence: v.confidence,
            rule_ids: v.rule_ids,
            reasons: v.reasons,
            suggestion: v.suggestion,
            attribution: v.attribution ?? null,
            cost_estimate: v.cost_estimate ?? null,
          }
        : null;
    } catch (err) {
      direction = { error: err.message };
    }
  }
  return {
    root,
    goal: summary.goal,
    plan: summary.plan,
    plan_approved: summary.plan_approved,
    approval: summary.approval,
    acceptance: summary.acceptance,
    traceback: summary.traceback,
    team: summary.team,
    progress: summary.progress,
    criteria: summary.criteria,
    nodes: summary.nodes,
    counts: summary.counts,
    offplan: summary.offplan,
    drift: summary.drift,
    direction,
    routing: {
      routes: summary.routes,
      selected_route: summary.selected_route,
      handoff: summary.handoff,
    },
    handoff: summary.handoff,
    replans: state.replan_history ?? [],
    predictions: state.predictions ?? [],
    outcomes: state.outcomes ?? [],
    next: computeNext(state),
    event_count: events.length,
    generated_at: now,
  };
}

/**
 * Read-only payload for graphical explorers (DSH sidebar): the latest plan
 * document plus the derived summary. `root` is the project directory (the one
 * holding `.goalnav`), matching the coordinates the UI edits in.
 */
export function buildGraph({ cwd = process.cwd(), root: rootArg, now = new Date().toISOString(), window } = {}) {
  const root = projectRoot({ cwd, root: rootArg });
  const workdir = path.dirname(root);
  const summary = buildSummary({ cwd: workdir, root: workdir, now, window });
  const plan = readLatestPlan(root);
  return { root: workdir, goal: summary.goal, plan, summary };
}

/**
 * Replan (W6): store the next plan version and append a `replan` event. Older
 * plan.vN.json files stay on disk; the diff against the previous version is
 * returned so callers (CLI / view) can show what changed.
 *
 * A human edit that links a reached node on the active route to a node of a
 * different route is a handoff: the agent must switch to that route and resume
 * at the linked node. Detection is pure (`detectRouteHandoff`) and applied as
 * an automatic `route.select` with `entry_node` + `auto: true`.
 */
export function replanProject({
  cwd = process.cwd(),
  root: rootArg,
  plan,
  reason,
  actor = 'agent',
  now = new Date().toISOString(),
} = {}) {
  const root = projectRoot({ cwd, root: rootArg });
  const workdir = path.dirname(root);
  const goal = requireGoal(root);
  const prev = readLatestPlan(root);
  const eventsBefore = readEvents(root);
  if (!prev) {
    throw new SessionError('no plan imported yet: import a plan first (replan needs a previous version)', 'USAGE');
  }
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    throw new SessionError('plan is required: { nodes, edges, routes }', 'VALIDATION');
  }
  const raw = { ...plan };
  if (raw.goal_id === undefined) raw.goal_id = goal.id;
  if (raw.version === undefined) raw.version = prev.version + 1;
  const result = validatePlan(raw, goal);
  const fmtIssue = (issue) =>
    typeof issue === 'string'
      ? issue
      : `${issue.path ? `${issue.path}: ` : ''}${issue.message}${issue.code ? ` [${issue.code}]` : ''}`;
  if (!result.valid) {
    throw new SessionError(`plan invalid: ${result.errors.map(fmtIssue).join('; ')}`, 'VALIDATION', {
      errors: result.errors,
      warnings: result.warnings,
    });
  }
  let stored;
  try {
    stored = writePlanVersion(root, raw);
  } catch (err) {
    throw new SessionError(err.message, 'VALIDATION');
  }
  const file = path.join(root, `plan.v${stored.version}.json`);
  const sha256 = sha256Text(readFileSync(file, 'utf8'));
  const diff = diffPlans(prev, stored);
  const draft = { type: 'replan', ts: now, version: stored.version, sha256, from_version: prev.version, actor };
  if (reason !== undefined && reason !== '') draft.reason = String(reason);
  const parsed = ReplanEventSchema.safeParse(draft);
  if (!parsed.success) throw validationError('replan', parsed.error);
  const prevState = computeState({ goal, plan: prev, events: eventsBefore, cwd: workdir, now });
  const prevRouting = deriveRoutes(prev, eventsBefore);
  const prevSelected = prevRouting.selected;
  const pendingBefore = prevRouting.handoff?.status === 'pending' ? prevRouting.handoff : null;
  const nextRoutes = deriveRoutes(stored, eventsBefore).routes;
  const handoff = pendingBefore
    ? null
    : detectRouteHandoff({ prevPlan: prev, nextPlan: stored, routes: nextRoutes, selected: prevSelected, prevState });
  appendEvent(root, parsed.data);
  let handoffCancelled = null;
  if (handoff) {
    const request = HandoffRequestEventSchema.safeParse({
      type: 'handoff.request',
      ts: now,
      from_route: handoff.from_route,
      route: handoff.route,
      edge: handoff.edge,
      actor: 'human',
    });
    if (request.success) appendEvent(root, request.data);
  } else if (pendingBefore) {
    const edge = pendingBefore.edge;
    const still = edge && (stored.edges ?? []).some((e) => e.from === edge.from && e.to === edge.to);
    if (!still) {
      const cancel = RouteSelectEventSchema.safeParse({
        type: 'route.select',
        ts: now,
        route: pendingBefore.from_route,
        actor: 'human',
      });
      if (cancel.success) appendEvent(root, cancel.data);
      handoffCancelled = { from: pendingBefore.from_route, to: pendingBefore.route, edge: edge ?? null };
    }
  }
  const state = deriveAndPersist(root, { now, cwd: workdir });
  return {
    plan: {
      version: stored.version,
      nodes: stored.nodes.length,
      edges: stored.edges.length,
      routes: stored.routes.length,
      sha256,
    },
    previous_version: prev.version,
    diff,
    warnings: result.warnings,
    route_switch: handoff
      ? { from: handoff.from_route, to: handoff.route, pending: true, edge: handoff.edge }
      : null,
    handoff_cancelled: handoffCancelled,
    handoff: state.handoff ?? null,
    state: summarizeState(state),
  };
}

/**
 * Pure handoff detector for a human plan edit. A new edge that leaves a
 * reached (done/active) node on the currently selected route and lands on a
 * node belonging to a different route means "switch to that route and start
 * at the linked node". Returns null when nothing matches.
 */
export function detectRouteHandoff({ prevPlan, nextPlan, routes, selected, prevState }) {
  if (!selected || !Array.isArray(routes) || routes.length === 0) return null;
  const active = routes.find((r) => r && r.id === selected.route);
  if (!active || !Array.isArray(active.node_ids) || active.node_ids.length === 0) return null;
  const oldEdges = new Set((prevPlan?.edges ?? []).map((e) => `${e.from}->${e.to}`));
  const activeSet = new Set(active.node_ids);
  const statuses = prevState?.nodes ?? {};
  for (const edge of nextPlan?.edges ?? []) {
    if (!edge || !edge.from || !edge.to) continue;
    if (oldEdges.has(`${edge.from}->${edge.to}`)) continue;
    if (!activeSet.has(edge.from)) continue;
    if (activeSet.has(edge.to)) continue;
    const st = statuses[edge.from] ?? 'pending';
    if (st !== 'done' && st !== 'active') continue;
    const target = routes.find(
      (r) => r.id !== active.id && Array.isArray(r.node_ids) && r.node_ids.includes(edge.to),
    );
    if (!target) continue;
    return { from_route: active.id, route: target.id, edge: { from: edge.from, to: edge.to } };
  }
  return null;
}

/** Diff between two stored plan versions (default: previous version vs latest). */
export function planDiff({ cwd = process.cwd(), root: rootArg, from, to } = {}) {
  const root = projectRoot({ cwd, root: rootArg });
  requireGoal(root);
  const versions = listPlanVersions(root);
  if (versions.length === 0) throw new SessionError('no plan stored yet', 'USAGE');
  const fromVersion = from !== undefined ? Number(from) : versions.length >= 2 ? versions[versions.length - 2] : versions[versions.length - 1];
  const toVersion = to !== undefined ? Number(to) : versions[versions.length - 1];
  if (!Number.isInteger(fromVersion) || !versions.includes(fromVersion)) {
    throw new SessionError(`unknown plan version ${String(from)} (known: ${versions.join(', ')})`, 'VALIDATION');
  }
  if (!Number.isInteger(toVersion) || !versions.includes(toVersion)) {
    throw new SessionError(`unknown plan version ${String(to)} (known: ${versions.join(', ')})`, 'VALIDATION');
  }
  const prev = readPlanVersion(root, fromVersion);
  const next = readPlanVersion(root, toVersion);
  return { diff: diffPlans(prev, next), from: fromVersion, to: toVersion };
}

/** Append a prediction event (probability that `route` succeeds). */
export function appendPrediction({
  cwd = process.cwd(),
  root: rootArg,
  route,
  p,
  cost,
  validation,
  note,
  actor = 'agent',
  id,
  now = new Date().toISOString(),
} = {}) {
  const root = projectRoot({ cwd, root: rootArg });
  const workdir = path.dirname(root);
  requireGoal(root);
  const plan = readLatestPlan(root);
  if (!plan) throw new SessionError('no plan imported yet: submit a plan first', 'USAGE');
  const routes = deriveRoutes(plan, readEvents(root)).routes.map((r) => r.id);
  if (typeof route !== 'string' || !routes.includes(route)) {
    throw new SessionError(
      `unknown route "${String(route)}" in plan v${plan.version} (known: ${routes.join(', ') || 'none'})`,
      'VALIDATION',
    );
  }
  if (typeof p !== 'number' || !Number.isFinite(p) || p < 0 || p > 1) {
    throw new SessionError('prediction p must be a number between 0 and 1', 'VALIDATION');
  }
  const draft = { type: 'prediction', ts: now, route, p, actor };
  if (cost !== undefined) draft.cost = cost;
  if (validation !== undefined) draft.validation = validation;
  if (note !== undefined) draft.note = note;
  if (id !== undefined) draft.id = id;
  const parsed = PredictionEventSchema.safeParse(draft);
  if (!parsed.success) throw validationError('prediction', parsed.error);
  const event = appendEvent(root, parsed.data);
  const state = deriveAndPersist(root, { now: event.ts ?? now, cwd: workdir });
  return {
    prediction: { id: event.id ?? null, route, p, ts: event.ts ?? now, validation: validation ?? null },
    state: summarizeState(state),
  };
}

/** Append an outcome event (observed success/failure of a route). */
export function appendOutcome({
  cwd = process.cwd(),
  root: rootArg,
  route,
  success,
  prediction_id,
  cost,
  note,
  actor = 'agent',
  id,
  now = new Date().toISOString(),
} = {}) {
  const root = projectRoot({ cwd, root: rootArg });
  const workdir = path.dirname(root);
  requireGoal(root);
  const plan = readLatestPlan(root);
  if (!plan) throw new SessionError('no plan imported yet: submit a plan first', 'USAGE');
  const routes = deriveRoutes(plan, readEvents(root)).routes.map((r) => r.id);
  if (typeof route !== 'string' || !routes.includes(route)) {
    throw new SessionError(
      `unknown route "${String(route)}" in plan v${plan.version} (known: ${routes.join(', ') || 'none'})`,
      'VALIDATION',
    );
  }
  if (typeof success !== 'boolean') {
    throw new SessionError('outcome success must be a boolean', 'VALIDATION');
  }
  const draft = { type: 'outcome', ts: now, route, success, actor };
  if (prediction_id !== undefined) draft.prediction_id = prediction_id;
  if (cost !== undefined) draft.cost = cost;
  if (note !== undefined) draft.note = note;
  if (id !== undefined) draft.id = id;
  const parsed = OutcomeEventSchema.safeParse(draft);
  if (!parsed.success) throw validationError('outcome', parsed.error);
  const event = appendEvent(root, parsed.data);
  const state = deriveAndPersist(root, { now: event.ts ?? now, cwd: workdir });
  return {
    outcome: { id: event.id ?? null, route, success, prediction_id: prediction_id ?? null, ts: event.ts ?? now },
    state: summarizeState(state),
  };
}

/** Calibration: pair predictions with outcomes and compute Brier score. */
export function calibrate({ cwd = process.cwd(), root: rootArg } = {}) {
  const root = projectRoot({ cwd, root: rootArg });
  requireGoal(root);
  const events = readEvents(root);
  return { root, ...computeCalibration(events) };
}
