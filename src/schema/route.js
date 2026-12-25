import { z } from 'zod';

function addIssue(ctx, path, code, message) {
  ctx.addIssue({ code: z.ZodIssueCode.custom, path, params: { code }, message });
}

/** Closed range [min, max] used by a route card's cost estimates. */
export const CostRangeSchema = z
  .object({
    min: z.number().nonnegative(),
    max: z.number().nonnegative(),
  })
  .strict()
  .superRefine((range, ctx) => {
    if (range.max < range.min) {
      addIssue(ctx, ['max'], 'cost-range', `max (${range.max}) must be >= min (${range.min})`);
    }
  });

export const REVERSIBILITY = ['easy', 'moderate', 'hard'];

/** The three cost ranges carried by a route card (steps / tokens / minutes). */
export const RouteCostSchema = z
  .object({
    steps: CostRangeSchema,
    tokens: CostRangeSchema,
    time: CostRangeSchema,
  })
  .strict();

/**
 * Route card (W5): what a candidate route promises before you take it.
 * Cost ranges: steps (agent steps), tokens, time (minutes).
 * `expected_evidence` is the evidence increment the route claims to add;
 * `falsification` is the signal that proves the route wrong;
 * `validation` is how the route's result is verified.
 */
export const RouteCardSchema = z
  .object({
    expected_evidence: z.string().min(1),
    cost: RouteCostSchema,
    risk: z.string().min(1),
    reversibility: z.enum(REVERSIBILITY),
    falsification: z.string().min(1),
    validation: z.string().min(1),
  })
  .strict();

const routeBase = {
  id: z.string().min(1),
  name: z.string().min(1),
  node_ids: z.array(z.string().min(1)).min(1),
};

/** A route as it appears in a plan: card optional for backward compatibility. */
export const RouteSchema = z
  .object({
    ...routeBase,
    card: RouteCardSchema.optional(),
  })
  .strict();

/** A route added through `route.add`: the complete card is mandatory. */
export const RouteWithCardSchema = z
  .object({
    ...routeBase,
    card: RouteCardSchema,
  })
  .strict();
