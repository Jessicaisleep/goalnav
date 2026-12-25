import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  SessionError,
  appendAcceptance,
  appendClaim,
  appendObservation,
  appendOutcome,
  appendPrediction,
  approvePlan,
  buildSummary,
  calibrate,
  handoffRoute,
  initProject,
  replanProject,
  selectRoute,
  submitPlan,
} from '../../core/session.js';

const PACKAGE_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version;
  } catch {
    return '0.1.0';
  }
})();

const rootArg = z
  .string()
  .optional()
  .describe('Project directory (defaults to the MCP server working directory / GOALNAV_ROOT).');

const goalInput = z
  .object({
    id: z.string().optional().describe('Goal id; auto-generated when omitted.'),
    statement: z.string().min(1).describe('One-sentence statement of what the user wants.'),
    success_criteria: z
      .array(
        z.union([
          z.string().min(1),
          z
            .object({
              id: z.string().optional(),
              text: z.string().min(1),
              required: z.boolean().optional(),
            })
            .passthrough(),
        ]),
      )
      .min(1)
      .describe('How we know the goal is done. Strings get ids sc1..scN and required=true.'),
    constraints: z
      .array(
        z.union([
          z.string().min(1),
          z
            .object({
              id: z.string().optional(),
              text: z.string().min(1),
              check: z.unknown().optional(),
            })
            .passthrough(),
        ]),
      )
      .optional()
      .describe('What must not be violated. Optional.'),
    budget: z.record(z.unknown()).optional(),
  })
  .passthrough();

const planInput = z
  .object({
    version: z.number().int().positive().optional(),
    goal_id: z.string().optional(),
    nodes: z
      .array(
        z
          .object({
            id: z.string().min(1),
            kind: z.enum(['start', 'goal', 'step', 'milestone', 'decision']),
            title: z.string().min(1),
            criteria: z.array(z.string()).optional(),
          })
          .passthrough(),
      )
      .min(1),
    edges: z.array(z.object({ from: z.string().min(1), to: z.string().min(1) }).passthrough()).optional(),
    routes: z
      .array(
        z
          .object({
            id: z.string().min(1),
            name: z.string().min(1),
            node_ids: z.array(z.string()).min(1),
          })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough();

const evidenceItem = z
  .object({
    kind: z.enum(['file', 'artifact', 'git', 'test']),
    path: z.string().optional().describe('file/artifact: path relative to the project directory.'),
    commit: z.string().optional().describe('git: commit ref; resolved to a full sha at claim time.'),
    cmd: z.string().optional().describe('test: command string the claimant ran.'),
    exit: z.number().int().optional().describe('test: observed exit code.'),
    sha256: z.string().optional().describe('file/artifact: optional snapshot; computed when omitted.'),
    note: z.string().optional(),
  })
  .describe('Evidence pointer. file/artifact need path; git needs commit; test needs cmd+exit.');

function ok(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function fail(err) {
  const code = err?.code ? ` [${err.code}]` : '';
  const details = err?.details ? `\n${JSON.stringify(err.details, null, 2)}` : '';
  return {
    isError: true,
    content: [{ type: 'text', text: `GoalNav error${code}: ${err?.message ?? String(err)}${details}` }],
  };
}

function guard(handler) {
  return async (args, extra) => {
    try {
      return ok(await handler(args ?? {}, extra));
    } catch (err) {
      if (err instanceof SessionError) return fail(err);
      return fail(err);
    }
  };
}

/**
 * Create an MCP server exposing the GoalNav tool set.
 * @param {{defaultRoot?: string}} [options]
 */
export function createGoalnavServer({ defaultRoot } = {}) {
  const baseRoot = defaultRoot ?? process.env.GOALNAV_ROOT ?? process.cwd();
  const resolveArgs = (args) => ({ root: args.root ?? baseRoot, cwd: process.cwd() });
  const server = new McpServer({ name: 'goalnav', version: PACKAGE_VERSION });

  server.registerTool(
    'goalnav_init',
    {
      title: 'Initialize GoalNav project',
      description:
        'Initialize GoalNav in the project directory: writes the goal charter (goal.json) and an audited goal.update event. Optionally submits the first plan. Fails if already initialized unless force=true (which resets .goalnav).',
      inputSchema: {
        goal: goalInput.describe('Goal charter: { statement, success_criteria, constraints? }.'),
        plan: planInput.optional().describe('Initial plan (optional).'),
        force: z.boolean().optional().describe('Reset existing .goalnav first.'),
        root: rootArg,
      },
    },
    guard(async (args) => {
      const { root, cwd } = resolveArgs(args);
      const { goal, plan, force } = args;
      return initProject({ cwd, root, goal, plan: plan ?? null, force: Boolean(force) });
    }),
  );

  server.registerTool(
    'goalnav_submit_plan',
    {
      title: 'Submit a plan',
      description:
        'Validate and store a new plan version (auto-incremented) and append a plan.import event. Plan: { goal_id?, nodes:[{id,kind,title,criteria?}], edges:[{from,to}], routes?:[{id,name,node_ids}] }. Must be acyclic, contain exactly one start and one goal node, and reference only existing criteria.',
      inputSchema: {
        plan: planInput.describe('Plan DAG.'),
        root: rootArg,
      },
    },
    guard(async (args) => {
      const { root, cwd } = resolveArgs(args);
      return submitPlan({ cwd, root, plan: args.plan });
    }),
  );

  server.registerTool(
    'goalnav_replan',
    {
      title: 'Replan (new plan version + replan event)',
      description:
        'Validate and store the next plan version, append a replan event (old plan.vN.json files stay on disk) and return the structural diff against the previous version.',
      inputSchema: {
        plan: planInput.describe('Replacement plan (nodes, edges, routes).'),
        reason: z.string().optional().describe('Why the plan changed.'),
        actor: z.enum(['agent', 'human', 'system']).optional(),
        root: rootArg,
      },
    },
    guard(async (args) => {
      const { root, cwd } = resolveArgs(args);
      return replanProject({ cwd, root, plan: args.plan, reason: args.reason, actor: args.actor ?? 'agent' });
    }),
  );

  server.registerTool(
    'goalnav_select_route',
    {
      title: 'Switch the active route',
      description:
        'Make a route the active solution path. If the current route already has work on nodes the target route does not share, a plain switch is refused (HANDOFF_REVIEW_REQUIRED): call goalnav_handoff with entry_node, reviewed, reusable and reason instead. When a human links a node of the current route into another route during a replan, the switch is recorded as a pending request until goalnav_handoff accepts it. git defaults to true here (branch switch); pass git:false to only record the selection.',
      inputSchema: {
        route: z.string().min(1).describe('Route id from the current plan.'),
        git: z.boolean().optional().describe('Allow switching a git branch (default true).'),
        actor: z.enum(['agent', 'human', 'system']).optional(),
        root: rootArg,
      },
    },
    guard(async (args) => {
      const { root, cwd } = resolveArgs(args);
      return selectRoute({
        cwd,
        root,
        route: args.route,
        git: args.git !== false,
        actor: args.actor ?? 'agent',
      });
    }),
  );

  server.registerTool(
    'goalnav_handoff',
    {
      title: 'Reviewed route handoff',
      description:
        'Switch from the active route to another route at entry_node after reviewing the old route. reviewed lists old-route nodes that were inspected. Every earlier non-done node of the new route must be covered by a reusable result {from_node, note, covers} taken from the old route; from_node must belong to the old route and covers only new-route nodes before entry_node. reason is required. Resolves a pending handoff request or a HANDOFF_REVIEW_REQUIRED error.',
      inputSchema: {
        route: z.string().min(1).describe('Target route id.'),
        entry_node: z.string().min(1).describe('New-route node where work resumes.'),
        reviewed: z.array(z.string().min(1)).min(1).describe('Old-route node ids that were inspected.'),
        reusable: z
          .array(
            z
              .object({
                from_node: z.string().min(1),
                note: z.string().min(1),
                covers: z.array(z.string().min(1)).min(1),
              })
              .strict(),
          )
          .optional()
          .describe('Reusable old-route results covering earlier new-route nodes.'),
        reason: z.string().min(1).describe('What was reviewed and why the switch is justified.'),
        from_route: z.string().min(1).optional().describe('Old route id (defaults to the active route).'),
        actor: z.enum(['agent', 'human', 'system']).optional(),
        root: rootArg,
      },
    },
    guard(async (args) => {
      const { root, cwd } = resolveArgs(args);
      return handoffRoute({
        cwd,
        root,
        route: args.route,
        entry_node: args.entry_node,
        from_route: args.from_route,
        reviewed: args.reviewed ?? [],
        reusable: args.reusable ?? [],
        reason: args.reason,
        actor: args.actor ?? 'agent',
      });
    }),
  );

  const costInput = z
    .object({
      steps: z.object({ min: z.number().nonnegative(), max: z.number().nonnegative() }),
      tokens: z.object({ min: z.number().nonnegative(), max: z.number().nonnegative() }),
      time: z.object({ min: z.number().nonnegative(), max: z.number().nonnegative() }),
    })
    .strict();

  server.registerTool(
    'goalnav_predict',
    {
      title: 'Record a route success prediction',
      description:
        'Record a prediction event: probability p (0-1) that route succeeds before the outcome is known, plus optional cost estimate and validation method. Outcomes pair by prediction id or the latest prediction of the same route.',
      inputSchema: {
        route: z.string().min(1).describe('Route id from the current plan.'),
        p: z.number().min(0).max(1).describe('Predicted probability of success.'),
        cost: costInput.optional().describe('Promised cost range {steps, tokens, time}.'),
        validation: z.string().optional().describe('How success will be judged.'),
        note: z.string().optional(),
        id: z.string().optional(),
        actor: z.enum(['agent', 'human', 'system']).optional(),
        member: z.string().min(1).max(64).optional().describe('Optional team member id (e.g. subagent name) shown in the team view.'),
        root: rootArg,
      },
    },
    guard(async (args) => {
      const { root, cwd } = resolveArgs(args);
      return appendPrediction({ cwd, root, ...args, actor: args.actor ?? 'agent' });
    }),
  );

  server.registerTool(
    'goalnav_outcome',
    {
      title: 'Record a route outcome',
      description: 'Record the observed result of taking a route (success true/false); pairs with a prediction for calibration.',
      inputSchema: {
        route: z.string().min(1).describe('Route id from the current plan.'),
        success: z.boolean(),
        prediction_id: z.string().optional(),
        cost: costInput.optional(),
        note: z.string().optional(),
        id: z.string().optional(),
        actor: z.enum(['agent', 'human', 'system']).optional(),
        root: rootArg,
      },
    },
    guard(async (args) => {
      const { root, cwd } = resolveArgs(args);
      return appendOutcome({ cwd, root, ...args, actor: args.actor ?? 'agent' });
    }),
  );

  server.registerTool(
    'goalnav_calibrate',
    {
      title: 'Prediction calibration (Brier score)',
      description: 'Pair prediction and outcome events and report Brier score, reliability buckets and per-route stats.',
      inputSchema: { root: rootArg },
    },
    guard(async (args) => {
      const { root, cwd } = resolveArgs(args);
      return calibrate({ cwd, root });
    }),
  );

  server.registerTool(
    'goalnav_approve',
    {
      title: 'Put a plan up for review and approve it',
      description:
        'Approve a plan version (defaults to the latest) with a human decision. Plans need acceptance criteria on every stage node first — submit a new plan version fixing readiness blockers before approving. Recorded as plan.approve {version, sha256, actor:"human"}; claims are refused until the latest plan has a valid approval.',
      inputSchema: {
        version: z.number().int().positive().optional().describe('Plan version to approve; defaults to latest.'),
        id: z.string().optional(),
        root: rootArg,
      },
    },
    guard(async (args) => {
      const { root, cwd } = resolveArgs(args);
      return approvePlan({ cwd, root, version: args.version, id: args.id });
    }),
  );

  server.registerTool(
    'goalnav_accept',
    {
      title: 'Record a stage acceptance check',
      description:
        'Record an acceptance check for a stage: {node, criterion?, passed, cmd?, note?, evidence?}. Omitting criterion applies the check to every criterion of the node. A failed check marks the node (and its acceptance) failed and returns a traceback chain from the failed node back toward the root-cause ancestor, with a re-climb path.',
      inputSchema: {
        node: z.string().min(1).describe('Stage node id.'),
        criterion: z.string().optional().describe('Criterion id to check; omit for all criteria of the node.'),
        passed: z.boolean().describe('true = accepted, false = rejected.'),
        cmd: z.string().optional().describe('Optional command used to verify.'),
        note: z.string().optional(),
        evidence: z.array(evidenceItem).optional(),
        id: z.string().optional(),
        actor: z.enum(['agent', 'human', 'system']).optional(),
        root: rootArg,
      },
    },
    guard(async (args) => {
      const { root, cwd } = resolveArgs(args);
      return appendAcceptance({
        cwd,
        root,
        node: args.node,
        criterion: args.criterion,
        passed: args.passed,
        cmd: args.cmd,
        note: args.note,
        evidence: args.evidence ?? [],
        actor: args.actor ?? 'agent',
        member: args.member,
        id: args.id,
      });
    }),
  );

  server.registerTool(
    'goalnav_claim',
    {
      title: 'Record a verified claim on a plan node',
      description:
        'Record that a plan node is done, with evidence pointers that are snapshotted at claim time (file sha256, git full sha; test exit code is recorded, never re-executed by default). A node becomes done only when its criteria are covered by claims with valid evidence. After claiming, call goalnav_status to see derived state, drift and next nodes.',
      inputSchema: {
        node: z.string().min(1).describe('Target node id from the current plan.'),
        text: z.string().min(1).describe('What was done, stated as a verifiable fact.'),
        evidence: z.array(evidenceItem).optional().describe('Evidence pointers backing the claim.'),
        route: z.string().optional().describe('Optional route id the claim belongs to.'),
        actor: z.enum(['agent', 'human', 'system']).optional(),
        member: z.string().min(1).max(64).optional().describe('Optional team member id (e.g. subagent name) shown in the team view.'),
        id: z.string().optional().describe('Optional event id for idempotent retries.'),
        root: rootArg,
      },
    },
    guard(async (args) => {
      const { root, cwd } = resolveArgs(args);
      return appendClaim({
        cwd,
        root,
        node: args.node,
        text: args.text,
        evidence: args.evidence ?? [],
        route: args.route,
        actor: args.actor ?? 'agent',
        member: args.member,
        id: args.id,
      });
    }),
  );

  server.registerTool(
    'goalnav_observe',
    {
      title: 'Record an observation',
      description:
        'Append an observation event to the audit log, optionally attached to a plan node (an unknown node is collected as off-plan and never lights it). Use it to record test reruns (kind "test.rerun" with data {claim_id, evidence_index, cmd, exit}) and notable facts.',
      inputSchema: {
        summary: z.string().min(1).describe('What was observed.'),
        node: z.string().optional().describe('Node id (optional; unknown ids become off-plan).'),
        kind: z.string().optional().describe('Observation kind (default "note"; "test.rerun" is recognised by verify --rerun).'),
        data: z.record(z.unknown()).optional(),
        actor: z.enum(['agent', 'human', 'system']).optional(),
        member: z.string().min(1).max(64).optional().describe('Optional team member id (e.g. subagent name) shown in the team view.'),
        id: z.string().optional(),
        root: rootArg,
      },
    },
    guard(async (args) => {
      const { root, cwd } = resolveArgs(args);
      return appendObservation({
        cwd,
        root,
        node: args.node,
        kind: args.kind ?? 'note',
        summary: args.summary,
        data: args.data,
        actor: args.actor ?? 'agent',
        member: args.member,
        id: args.id,
      });
    }),
  );

  server.registerTool(
    'goalnav_status',
    {
      title: 'GoalNav status',
      description:
        'Return the derived project state: goal, criteria coverage, node statuses, counts, drift warnings, latest direction verdict and event count.',
      inputSchema: { root: rootArg },
    },
    guard(async (args) => {
      const { root, cwd } = resolveArgs(args);
      return buildSummary({ cwd, root });
    }),
  );

  server.registerTool(
    'goalnav_next',
    {
      title: 'GoalNav next steps',
      description:
        'Return the next actionable plan nodes (not done, all predecessors done; active first) together with drift warnings and the latest direction verdict.',
      inputSchema: { root: rootArg },
    },
    guard(async (args) => {
      const { root, cwd } = resolveArgs(args);
      const summary = buildSummary({ cwd, root });
      let hint;
      if (!summary.plan) {
        hint = 'No plan yet: call goalnav_submit_plan with the DAG before claiming work.';
      } else if (summary.next.length === 0) {
        hint = summary.progress.percent >= 100
          ? 'All required criteria look covered. Verify evidence and remaining warnings with goalnav_status.'
          : 'No node is currently actionable; check goalnav_status for failed/stale nodes or stalled predecessors.';
      } else {
        const first = summary.next[0];
        hint = `Work on node "${first.id}" (${first.title}), then record a goalnav_claim with evidence.`;
      }
      return {
        root: summary.root,
        goal: summary.goal,
        progress: summary.progress,
        next: summary.next,
        drift: summary.drift,
        direction: summary.direction,
        hint,
      };
    }),
  );

  return server;
}

/** Start the stdio MCP server (used by the `goalnav-mcp` bin). */
export async function startMcpServer(options = {}) {
  const server = createGoalnavServer(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();

if (isMain) {
  startMcpServer().catch((err) => {
    process.stderr.write(`goalnav-mcp fatal: ${err?.stack ?? err}\n`);
    process.exitCode = 1;
  });
}
