import { z } from 'zod';
import { RouteWithCardSchema, RouteCostSchema } from './route.js';

function addIssue(ctx, path, code, message) {
  ctx.addIssue({ code: z.ZodIssueCode.custom, path, params: { code }, message });
}

export const EVIDENCE_KINDS = ['file', 'artifact', 'git', 'test'];
export const ACTORS = ['agent', 'human', 'system'];
export const SHA256_RE = /^[0-9a-f]{64}$/;

const EventIdSchema = z.string().min(1).optional();

/**
 * Evidence pointer attached to a claim. It is a *pointer*, never a copy of
 * the data: the referenced file / commit / command exit code must be
 * independently re-checkable.
 */
export const EvidenceSchema = z
  .object({
    kind: z.enum(EVIDENCE_KINDS),
    /** file / artifact: path relative to the project root */
    path: z.string().min(1).optional(),
    /** git: commit-ish (resolved to a full sha at claim time) */
    commit: z.string().min(1).optional(),
    /** test: command string as run by the claimant (never re-executed by verify) */
    cmd: z.string().min(1).optional(),
    /** test: exit code observed by the claimant */
    exit: z.number().int().optional(),
    /** file / artifact: sha256 snapshot taken at claim time */
    sha256: z.string().regex(SHA256_RE, 'sha256 must be 64 lowercase hex chars').optional(),
    note: z.string().optional(),
  })
  .strict()
  .superRefine((ev, ctx) => {
    if (ev.kind === 'file' || ev.kind === 'artifact') {
      if (ev.path === undefined) {
        addIssue(ctx, ['path'], 'invalid-evidence', `${ev.kind} evidence requires "path"`);
      }
    } else if (ev.kind === 'git') {
      if (ev.commit === undefined) {
        addIssue(ctx, ['commit'], 'invalid-evidence', 'git evidence requires "commit"');
      }
    } else if (ev.kind === 'test') {
      if (ev.cmd === undefined) {
        addIssue(ctx, ['cmd'], 'invalid-evidence', 'test evidence requires "cmd"');
      }
      if (ev.exit === undefined) {
        addIssue(ctx, ['exit'], 'invalid-evidence', 'test evidence requires "exit" (integer exit code)');
      }
    }
  });

export const ClaimEventSchema = z
  .object({
    type: z.literal('claim'),
    ts: z.string().optional(),
    id: EventIdSchema,
    claim_id: z.string().min(1).optional(),
    node: z.string().min(1),
    text: z.string().min(1),
    evidence: z.array(EvidenceSchema).default([]),
    route: z.string().min(1).optional(),
    actor: z.enum(ACTORS).default('agent'),
    /** Optional team member id (e.g. a subagent name) when actor is just the role. */
    member: z.string().min(1).max(64).optional(),
    /** Optional host session id of the subagent that made this claim (team -> mascot link). */
    member_session: z.string().min(1).max(200).optional(),
  })
  .strict();

/**
 * Observation event (v1 shape `{ node?, kind, summary, data? }`).
 * `node` may be omitted or point at a node that is not in the plan — the
 * event is then collected into the off-plan bucket and never lights a node.
 * `text` and `evidence` are accepted as W1 aliases for backward compatibility.
 */
export const ObservationEventSchema = z
  .object({
    type: z.literal('observation'),
    ts: z.string().optional(),
    id: EventIdSchema,
    node: z.string().min(1).optional(),
    kind: z.string().min(1).default('note'),
    summary: z.string().min(1).optional(),
    /** W1 alias of summary */
    text: z.string().min(1).optional(),
    /** W1 fields, ignored by W2 derivation */
    evidence: z.array(EvidenceSchema).default([]),
    data: z.record(z.unknown()).optional(),
    actor: z.enum(ACTORS).default('agent'),
    member: z.string().min(1).max(64).optional(),
    member_session: z.string().min(1).max(200).optional(),
  })
  .strict();

/** Anchor: bind a node to a git commit (full sha; CLI normalises short refs). */
export const AnchorEventSchema = z
  .object({
    type: z.literal('anchor'),
    ts: z.string().optional(),
    id: EventIdSchema,
    node: z.string().min(1).optional(),
    commit: z.string().min(1),
    note: z.string().optional(),
    actor: z.enum(ACTORS).default('agent'),
  })
  .strict();

export const PlanImportEventSchema = z
  .object({
    type: z.literal('plan.import'),
    ts: z.string().optional(),
    id: EventIdSchema,
    version: z.number().int().positive(),
    sha256: z.string().regex(SHA256_RE),
    reason: z.string().optional(),
  })
  .strict();

/** Human sign-off on an imported plan version (matches the import sha256). */
export const PlanApproveEventSchema = z
  .object({
    type: z.literal('plan.approve'),
    ts: z.string().optional(),
    id: EventIdSchema,
    version: z.number().int().positive(),
    sha256: z.string().regex(SHA256_RE),
    actor: z.literal('human').default('human'),
  })
  .strict();

/** goal.update is only accepted from a human (agent/system writes are invalid). */
export const GoalUpdateEventSchema = z
  .object({
    type: z.literal('goal.update'),
    ts: z.string().optional(),
    id: EventIdSchema,
    sha256: z.string().regex(SHA256_RE),
    actor: z.literal('human').default('human'),
  })
  .strict();

/** Add an alternative route (with a complete card) without bumping the plan version. */
export const RouteAddEventSchema = z
  .object({
    type: z.literal('route.add'),
    ts: z.string().optional(),
    id: EventIdSchema,
    route: RouteWithCardSchema,
    actor: z.enum(ACTORS).default('agent'),
  })
  .strict();

/** Choose the active route (and, via CLI, switch to its git branch). */
export const RouteSelectEventSchema = z
  .object({
    type: z.literal('route.select'),
    ts: z.string().optional(),
    id: EventIdSchema,
    route: z.string().min(1),
    branch: z.string().min(1).optional(),
    /** Where the agent should resume on the selected route (handoff from a manual edge). */
    entry_node: z.string().min(1).optional(),
    /** True when the switch was derived from a human plan edit rather than chosen by hand. */
    auto: z.boolean().optional(),
    actor: z.enum(ACTORS).default('agent'),
  })
  .strict();

/**
 * Handoff request: asks to leave the active route for another one (the human
 * linked a reached node of the active route into another route, or an agent
 * asked to switch). It records intent only; work keeps following the active
 * route until a reviewed `handoff` event is recorded.
 */
export const HandoffRequestEventSchema = z
  .object({
    type: z.literal('handoff.request'),
    ts: z.string().optional(),
    id: EventIdSchema,
    from_route: z.string().min(1),
    route: z.string().min(1),
    /** The human-drawn edge that triggered the request (absent for a plain switch request). */
    edge: z.object({ from: z.string().min(1), to: z.string().min(1) }).strict().optional(),
    actor: z.enum(ACTORS).default('agent'),
  })
  .strict();

/** One reusable result of the old route, reused on (or covering) nodes before the entry. */
export const HandoffReusableSchema = z
  .object({
    from_node: z.string().min(1),
    note: z.string().min(1),
    covers: z.array(z.string().min(1)).default([]),
  })
  .strict();

/**
 * Reviewed handoff: the agent checked the old route's results and switches to
 * another route at `entry_node`. Nodes of the new route before the entry must
 * be done or covered by a reusable result; `reviewed` lists the old-route
 * nodes that were actually inspected before the switch.
 */
export const HandoffEventSchema = z
  .object({
    type: z.literal('handoff'),
    ts: z.string().optional(),
    id: EventIdSchema,
    from_route: z.string().min(1),
    route: z.string().min(1),
    entry_node: z.string().min(1),
    reviewed: z.array(z.string().min(1)).min(1),
    reusable: z.array(HandoffReusableSchema).default([]),
    reason: z.string().min(1),
    actor: z.enum(ACTORS).default('agent'),
  })
  .strict();

/** Replan: a new plan version supersedes the previous one (old versions stay on disk). */
export const ReplanEventSchema = z
  .object({
    type: z.literal('replan'),
    ts: z.string().optional(),
    id: EventIdSchema,
    version: z.number().int().positive(),
    sha256: z.string().regex(SHA256_RE),
    from_version: z.number().int().positive().optional(),
    reason: z.string().optional(),
    actor: z.enum(ACTORS).default('agent'),
  })
  .strict();

/**
 * Prediction: a forecast about a route before its outcome is known.
 * `p` is the probability (0–1) that the route succeeds; cost is the promised
 * cost range; validation is how success will be judged. Ids are optional but
 * an outcome pairs with the latest prediction of the same route when absent.
 */
export const PredictionEventSchema = z
  .object({
    type: z.literal('prediction'),
    ts: z.string().optional(),
    id: EventIdSchema,
    route: z.string().min(1),
    p: z.number().min(0).max(1),
    cost: RouteCostSchema.optional(),
    validation: z.string().min(1).optional(),
    note: z.string().optional(),
    actor: z.enum(ACTORS).default('agent'),
  })
  .strict();

/** Outcome: the observed result of a route (success true/false), pairing with a prediction. */
export const OutcomeEventSchema = z
  .object({
    type: z.literal('outcome'),
    ts: z.string().optional(),
    id: EventIdSchema,
    route: z.string().min(1),
    success: z.boolean(),
    prediction_id: z.string().min(1).optional(),
    cost: RouteCostSchema.optional(),
    note: z.string().optional(),
    actor: z.enum(ACTORS).default('agent'),
  })
  .strict();

/**
 * Stage acceptance: the observed result of checking one acceptance criterion
 * of a plan node (or, with `criterion` omitted, the node's whole criterion
 * set). `passed:false` makes the node acceptance fail and triggers the
 * topology traceback; a later `passed:true` clears it.
 */
export const AcceptanceEventSchema = z
  .object({
    type: z.literal('acceptance'),
    ts: z.string().optional(),
    id: EventIdSchema,
    node: z.string().min(1),
    criterion: z.string().min(1).optional(),
    passed: z.boolean(),
    cmd: z.string().min(1).optional(),
    evidence: z.array(EvidenceSchema).default([]),
    note: z.string().optional(),
    actor: z.enum(ACTORS).default('agent'),
    member: z.string().min(1).max(64).optional(),
    member_session: z.string().min(1).max(200).optional(),
  })
  .strict();

export const EventSchema = z
  .discriminatedUnion('type', [
    ClaimEventSchema,
    ObservationEventSchema,
    AnchorEventSchema,
    PlanImportEventSchema,
    PlanApproveEventSchema,
    GoalUpdateEventSchema,
    RouteAddEventSchema,
    RouteSelectEventSchema,
    HandoffRequestEventSchema,
    HandoffEventSchema,
    ReplanEventSchema,
    PredictionEventSchema,
    OutcomeEventSchema,
    AcceptanceEventSchema,
  ])
  .superRefine((ev, ctx) => {
    if (ev.type === 'observation' && ev.summary === undefined && ev.text === undefined) {
      addIssue(ctx, ['summary'], 'invalid-observation', 'observation requires "summary"');
    }
  });

export function parseEvent(input) {
  return EventSchema.safeParse(input);
}
