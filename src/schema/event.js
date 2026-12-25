import { z } from 'zod';

function addIssue(ctx, path, code, message) {
  ctx.addIssue({ code: z.ZodIssueCode.custom, path, params: { code }, message });
}

export const EVIDENCE_KINDS = ['file', 'artifact', 'git', 'test'];
export const ACTORS = ['agent', 'human'];
export const SHA256_RE = /^[0-9a-f]{64}$/;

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
    /** test: command string as run by the claimant (never re-executed) */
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
    claim_id: z.string().min(1).optional(),
    node: z.string().min(1),
    text: z.string().min(1),
    evidence: z.array(EvidenceSchema).default([]),
    route: z.string().min(1).optional(),
    actor: z.enum(ACTORS).default('agent'),
  })
  .strict();

export const ObservationEventSchema = z
  .object({
    type: z.literal('observation'),
    ts: z.string().optional(),
    node: z.string().min(1),
    text: z.string().min(1),
    evidence: z.array(EvidenceSchema).default([]),
    actor: z.enum(ACTORS).default('agent'),
  })
  .strict();

export const PlanImportEventSchema = z
  .object({
    type: z.literal('plan.import'),
    ts: z.string().optional(),
    version: z.number().int().positive(),
    sha256: z.string().regex(SHA256_RE),
  })
  .strict();

export const GoalUpdateEventSchema = z
  .object({
    type: z.literal('goal.update'),
    ts: z.string().optional(),
    sha256: z.string().regex(SHA256_RE),
    actor: z.enum(ACTORS).default('human'),
  })
  .strict();

export const EventSchema = z.discriminatedUnion('type', [
  ClaimEventSchema,
  ObservationEventSchema,
  PlanImportEventSchema,
  GoalUpdateEventSchema,
]);

export function parseEvent(input) {
  return EventSchema.safeParse(input);
}
