import { z } from 'zod';

function addIssue(ctx, path, code, message) {
  ctx.addIssue({
    code: z.ZodIssueCode.custom,
    path,
    params: { code },
    message,
  });
}

export const SuccessCriterionSchema = z
  .object({
    id: z.string().min(1),
    text: z.string().min(1),
    required: z.boolean().default(true),
  })
  .strict();

/**
 * Optional machine-checkable constraint (W3+).
 * `forbidden_path` flags any evidence path matching the glob as a violation;
 * `manual` declares the constraint is human-reviewed only.
 */
export const ConstraintCheckSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('forbidden_path'), glob: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('manual') }).strict(),
]);

export const ConstraintSchema = z
  .object({
    id: z.string().min(1),
    text: z.string().min(1),
    check: ConstraintCheckSchema.optional(),
  })
  .strict();

export const BudgetSchema = z
  .object({
    max_steps: z.number().int().positive().optional(),
  })
  .strict();

/**
 * Goal charter: what we are trying to achieve, how we know it is done,
 * and what must not be violated.
 */
export const GoalSchema = z
  .object({
    id: z.string().min(1),
    statement: z.string().min(1),
    success_criteria: z.array(SuccessCriterionSchema).min(1),
    constraints: z.array(ConstraintSchema).default([]),
    budget: BudgetSchema.optional(),
  })
  .strict()
  .superRefine((goal, ctx) => {
    const seen = new Map();
    goal.success_criteria.forEach((sc, i) => {
      if (seen.has(sc.id)) {
        addIssue(
          ctx,
          ['success_criteria', i, 'id'],
          'dup-criterion-id',
          `duplicate success criterion id "${sc.id}"`,
        );
      }
      seen.set(sc.id, 'success_criterion');
    });
    goal.constraints.forEach((c, i) => {
      if (seen.has(c.id)) {
        addIssue(
          ctx,
          ['constraints', i, 'id'],
          'dup-criterion-id',
          `duplicate id "${c.id}" (already used by a ${seen.get(c.id)})`,
        );
      }
      seen.set(c.id, 'constraint');
    });
  });
