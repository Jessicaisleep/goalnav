import { z } from 'zod';
import { RouteWithCardSchema } from './route.js';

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
    actor: z.enum(ACTORS).default('agent'),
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
  ])
  .superRefine((ev, ctx) => {
    if (ev.type === 'observation' && ev.summary === undefined && ev.text === undefined) {
      addIssue(ctx, ['summary'], 'invalid-observation', 'observation requires "summary"');
    }
  });

export function parseEvent(input) {
  return EventSchema.safeParse(input);
}
