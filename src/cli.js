#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { GoalSchema } from './schema/goal.js';
import {
  AnchorEventSchema,
  ClaimEventSchema,
  EvidenceSchema,
  ObservationEventSchema,
  PlanApproveEventSchema,
} from './schema/event.js';
import { validatePlan, formatZodIssues } from './core/validate-plan.js';
import { resolveCommit, runTestCommand } from './core/evidence.js';
import {
  StoreError,
  appendEvent,
  readEvents,
  readGoal,
  readLatestPlan,
  readPlanVersion,
  resetProject,
  resolveRoot,
  writeJsonAtomic,
  writeGoal,
  writePlanVersion,
} from './core/store.js';
import { computeDrift, computeState } from './core/state.js';
import { replayState } from './core/replay.js';
import { adjudicate, isDrift } from './core/direction.js';
import { startGoalnavServer } from './core/serve.js';
import { sha256File, sha256Text } from './core/hash.js';
import { renderHtml } from './view/render.js';
import {
  addRoute,
  addRoutes,
  appendAcceptance,
  appendClaim,
  appendOutcome,
  appendPrediction,
  approvePlan,
  buildSummary,
  calibrate,
  handoffRoute,
  listRoutes,
  planDiff,
  projectRoot,
  replanProject,
  selectRoute,
  SessionError,
} from './core/session.js';
import { formatDiffText } from './core/replan.js';
import { buildReportData, buildVerdictTimeline, formatReportMarkdown } from './core/report.js';
import { buildJsonlExport, buildOtelExport, formatOtelJson } from './core/export.js';
import {
  generateRouteSkeletons,
  requestRoutesFromLlm,
  validateRouteAgainstPlan,
} from './core/routes.js';

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

export const EXIT = { OK: 0, USAGE: 1, VALIDATION: 2, DRIFT: 4, STORE: 5 };

const HELP = `goalnav ${VERSION} — GPS navigator for long-horizon AI agents
goal-anchored DAG · evidence-bound progress · offline HTML view

Usage:
  goalnav <command> [options]

Commands:
  init      Initialize .goalnav/ from a goal charter
  plan      Validate, import or generate routes (plan validate | plan import | plan route)
  route     Manage candidate routes (route add | route list | route select)
  handoff   Review the old route and switch routes at an entry node (--route --entry-node --reviewed --reason)
  claim     Append a progress claim bound to evidence
  accept    Record a stage acceptance check (--node --criterion --pass|--fail)
  observe   Append an observation event (off-plan when node is missing/unknown)
  anchor    Bind a plan node to a git commit
  approve   Human sign-off on the latest imported plan version
  verify    Re-verify all evidence and write state.json (--rerun re-runs test cmds)
  status    Show derived progress (--json for machine output)
  open      Render and open the offline HTML view
  replay    Rebuild state as of an event index (--at <eventIndex>) [--out <file>]
  report    Print a markdown report as of an event index (--at, --json, --out)
  export    Export evidence records as JSONL or OTLP trace JSON (--format jsonl|otel, --out)
  serve     Read-only local UI with live reload (127.0.0.1:3199)
  check     Adjudicate direction: advance | detour | drift | uncertain
  replan    Import a replanned version (keeps old plan.vN.json + diff view)
  diff      Show the structural diff between two stored plan versions
  predict   Record a route success prediction (p in [0,1]) for calibration
  outcome   Record an observed route outcome (success true|false)
  calibrate Show prediction calibration (Brier score, reliability buckets)
  mcp       Start the stdio MCP server (for Claude Code / other MCP clients)
  hook      Print agent context for hooks (hook context [--root <dir>])

Options:
  -h, --help       Show this help
  -v, --version    Show version
`;

export class CliError extends Error {
  constructor(message, exitCode = EXIT.USAGE) {
    super(message);
    this.name = 'CliError';
    this.exitCode = exitCode;
  }
}

function parse(argv, options) {
  try {
    return parseArgs({ args: argv, options, allowPositionals: true, strict: true });
  } catch (err) {
    throw new CliError(`invalid arguments: ${err.message}`, EXIT.USAGE);
  }
}

/** Read and parse a JSON file; throws CliError with a stable exit code. */
export function readJsonFile(file, label = 'file') {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    throw new CliError(`cannot read ${label} "${file}": ${err.message}`, EXIT.USAGE);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new CliError(`${label} "${file}" is not valid JSON: ${err.message}`, EXIT.VALIDATION);
  }
}

/** Parse an inline JSON option value (e.g. --cost '{"steps":{"min":1,"max":2},...}'). */
function parseJsonOption(value, label) {
  if (value === undefined) return undefined;
  try {
    return JSON.parse(value);
  } catch (err) {
    throw new CliError(`--${label} must be valid JSON: ${err.message}`, EXIT.VALIDATION);
  }
}

/** goal id for the quick path: g-<yyyymmdd-hhmmss> (UTC). */
export function defaultGoalId(now = new Date()) {
  const iso = new Date(now).toISOString();
  const [date, time] = iso.split('T');
  const clock = time.split('.')[0].replaceAll(':', '');
  return `g-${date.replaceAll('-', '')}-${clock}`;
}

const STATUS_SYMBOL = { done: '✓', active: '◐', pending: '○', stale: '⚠', failed: '✗' };

export function formatStatusText(state) {
  const lines = [];
  lines.push(`Goal: ${state.goal.statement}`);
  const parts = [`plan v${state.plan_version ?? '-'}`, `${state.counts.total} nodes`, `${state.counts.done} done`];
  if (state.counts.active > 0) parts.push(`${state.counts.active} active`);
  parts.push(`${state.counts.pending} pending`);
  if (state.counts.stale > 0) parts.push(`${state.counts.stale} stale`);
  if (state.counts.failed > 0) parts.push(`${state.counts.failed} failed`);
  lines.push(parts.join(' · '));
  const required = Object.values(state.goal.criteria).filter((c) => c.required);
  const covered = required.filter((c) => c.covered).length;
  lines.push(`Criteria: ${covered}/${required.length} required covered`);
  const op = state.offplan_counts ?? { total: (state.offplan ?? []).length };
  if (op.total > 0) {
    lines.push(
      `Off-plan: ${op.total} event(s) (claim ${op.claim ?? 0}, observation ${op.observation ?? 0}, anchor ${op.anchor ?? 0})`,
    );
  }
  if (state.plan_approved && state.plan_approved.version === state.plan_version) {
    lines.push(`Plan approved: v${state.plan_approved.version} (human, ${state.plan_approved.sha256.slice(0, 12)}…)`);
  }

  const nodes = state.plan?.nodes ?? [];
  if (nodes.length > 0) {
    lines.push('');
    const width = Math.max(...nodes.map((n) => n.id.length));
    for (const node of nodes) {
      const status = state.nodes[node.id] ?? 'pending';
      lines.push(`  ${STATUS_SYMBOL[status] ?? '?'} ${node.id.padEnd(width)}  ${status.padEnd(7)} ${node.title}`);
    }
  }
  if (state.claims.length > 0) {
    lines.push('');
    const tally = state.claim_counts ?? {};
    const tallyText = Object.entries(tally)
      .filter(([, n]) => n > 0)
      .map(([status, n]) => `${n} ${status}`)
      .join(', ');
    lines.push(`Claims: ${state.claims.length}${tallyText ? ` (${tallyText})` : ''}`);
    for (const claim of state.claims) {
      lines.push(`  ${claim.id} ${claim.node} ${claim.status} — ${claim.text}`);
      for (const ev of claim.evidence) {
        const target = ev.kind === 'git' ? ev.commit : ev.kind === 'test' ? ev.cmd : ev.path;
        lines.push(`      ${ev.kind} ${target ?? '-'} — ${ev.status}`);
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

function printIssues(result) {
  for (const w of result.warnings) {
    process.stdout.write(`warning [${w.code}] ${w.path}: ${w.message}\n`);
  }
  if (!result.valid) {
    for (const e of result.errors) {
      process.stderr.write(`error [${e.code}] ${e.path}: ${e.message}\n`);
    }
    process.stdout.write(`invalid: ${result.errors.length} error(s)\n`);
  }
}

// ---------------------------------------------------------------- init ------

function cmdInit(argv) {
  const parsed = parse(argv, {
    file: { type: 'string' },
    goal: { type: 'string' },
    force: { type: 'boolean' },
    now: { type: 'string' },
  });
  const { file, goal: statement, force } = parsed.values;
  if ((file === undefined) === (statement === undefined)) {
    throw new CliError(
      'usage: goalnav init --file <goal.json> | goalnav init --goal "<statement>" [--force]',
      EXIT.USAGE,
    );
  }
  const nowIso = parsed.values.now ?? new Date().toISOString();
  const cwd = process.cwd();
  const root = resolveRoot(cwd);

  let rawGoal;
  if (file !== undefined) {
    rawGoal = readJsonFile(path.resolve(cwd, file), 'goal file');
    if (rawGoal === null || typeof rawGoal !== 'object' || Array.isArray(rawGoal)) {
      throw new CliError('goal file must contain a JSON object', EXIT.VALIDATION);
    }
    if (!rawGoal.id) rawGoal = { ...rawGoal, id: defaultGoalId(nowIso) };
  } else {
    rawGoal = {
      id: defaultGoalId(nowIso),
      statement,
      success_criteria: [{ id: 'sc1', text: '目标达成', required: true }],
      constraints: [],
    };
  }

  const goalParsed = GoalSchema.safeParse(rawGoal);
  if (!goalParsed.success) {
    for (const issue of formatZodIssues(goalParsed.error, 'goal')) {
      process.stderr.write(`error [${issue.code}] ${issue.path}: ${issue.message}\n`);
    }
    process.stdout.write(`invalid goal: ${goalParsed.error.issues.length} error(s)\n`);
    return EXIT.VALIDATION;
  }
  const goal = goalParsed.data;

  if (existsSync(path.join(root, 'goal.json')) && !force) {
    throw new CliError(`already initialized at ${root}; use --force to reinitialize`, EXIT.VALIDATION);
  }
  if (force) resetProject(root);

  mkdirSync(root, { recursive: true });
  writeGoal(root, goal);
  writeFileSync(path.join(root, 'events.jsonl'), '', { flag: 'a' });
  const sha256 = sha256Text(readFileSync(path.join(root, 'goal.json'), 'utf8'));
  appendEvent(root, { type: 'goal.update', ts: nowIso, sha256, actor: 'human' });

  process.stdout.write(`initialized ${root}\n`);
  process.stdout.write(`  goal: ${goal.id} — ${goal.statement}\n`);
  process.stdout.write(
    `  criteria: ${goal.success_criteria.map((c) => `${c.id}${c.required ? '' : ' (optional)'}`).join(', ')}\n`,
  );
  process.stdout.write('next: goalnav plan import <plan.json>\n');
  return EXIT.OK;
}

// ---------------------------------------------------------------- plan ------

async function cmdPlan(argv) {
  const parsed = parse(argv, {
    goal: { type: 'string' },
    out: { type: 'string' },
    file: { type: 'string' },
    llm: { type: 'string' },
    model: { type: 'string' },
    now: { type: 'string' },
  });
  const [sub, ...rest] = parsed.positionals;
  if (sub === 'validate') return planValidate(rest, parsed.values);
  if (sub === 'import') return planImport(rest);
  if (sub === 'route') return planRoute(rest, parsed.values);
  throw new CliError('usage: goalnav plan <validate|import|route> ...', EXIT.USAGE);
}

function asCliError(err) {
  if (err instanceof CliError) return err;
  if (err instanceof SessionError) {
    return new CliError(err.message, err.code === 'VALIDATION' ? EXIT.VALIDATION : EXIT.USAGE);
  }
  return err;
}

/**
 * `goalnav plan route`:
 *   --out <file>  write 2–3 candidate route skeletons (+ card template) for
 *                 the host agent to fill in
 *   --file <f>    validate host-agent-produced routes (2–3, complete cards)
 *                 and register them as route.add events
 *   --llm <url>   optional OpenAI-compatible endpoint proposes the routes
 */
async function planRoute(rest, values) {
  if (rest.length > 0) {
    throw new CliError('usage: goalnav plan route (--out <file> | --file <routes.json> | --llm <endpoint>)', EXIT.USAGE);
  }
  const cwd = process.cwd();
  const root = resolveRoot(cwd);
  const goal = readGoal(root);
  if (!goal) {
    throw new CliError('not initialized: run "goalnav init --file <goal.json>" first', EXIT.USAGE);
  }
  const plan = readLatestPlan(root);
  if (!plan) {
    throw new CliError('no plan imported yet: run "goalnav plan import <plan.json>" first', EXIT.USAGE);
  }
  const now = values.now ?? new Date().toISOString();
  if (values.out) {
    const routes = generateRouteSkeletons(plan);
    const template = {
      format: 'goalnav.routes/1',
      goal: { id: goal.id, statement: goal.statement },
      plan_version: plan.version,
      instructions:
        'Fill in card for each route (keep 2–3 routes), then run: goalnav plan route --file <this file>. ' +
        'Card fields: expected_evidence, cost {steps,tokens,time each {min,max}}, risk, reversibility (easy|moderate|hard), falsification, validation.',
      card_schema: {
        expected_evidence: 'string — 预期证据增量（新增/更新的证据）',
        cost: 'steps / tokens / time（分钟）三个区间，各 { min, max }',
        risk: 'string',
        reversibility: 'easy | moderate | hard',
        falsification: 'string — 证伪信号',
        validation: 'string — 验证方式',
      },
      routes,
    };
    const outPath = path.resolve(cwd, values.out);
    writeFileSync(outPath, `${JSON.stringify(template, null, 2)}\n`, 'utf8');
    process.stdout.write(`wrote ${routes.length} candidate route(s) to ${outPath}\n`);
    process.stdout.write('fill in each card (keep 2-3 routes), then run: goalnav plan route --file <file>\n');
    return EXIT.OK;
  }
  let routes;
  if (values.file) {
    const data = readJsonFile(path.resolve(cwd, values.file), 'routes file');
    routes = Array.isArray(data) ? data : data?.routes;
    if (!Array.isArray(routes)) {
      throw new CliError('routes file must be an array or { routes: [...] }', EXIT.VALIDATION);
    }
  } else if (values.llm) {
    try {
      routes = await requestRoutesFromLlm({
        endpoint: values.llm,
        model: values.model,
        apiKey: process.env.GOALNAV_LLM_API_KEY,
        goal,
        plan,
      });
    } catch (err) {
      throw new CliError(err.message, EXIT.USAGE);
    }
    if (!Array.isArray(routes)) throw new CliError('LLM did not return a routes array', EXIT.VALIDATION);
  } else {
    throw new CliError('usage: goalnav plan route (--out <file> | --file <routes.json> | --llm <endpoint>)', EXIT.USAGE);
  }
  if (routes.length < 2 || routes.length > 3) {
    throw new CliError(`expected 2–3 candidate routes (got ${routes.length})`, EXIT.VALIDATION);
  }
  const issues = [];
  const seen = new Set();
  routes.forEach((route, i) => {
    const res = validateRouteAgainstPlan(plan, route);
    if (!res.valid) {
      for (const issue of res.errors) {
        issues.push(`${i}.${issue.path || '(root)'} [${issue.code}]: ${issue.message}`);
      }
      return;
    }
    if (seen.has(res.route.id)) {
      issues.push(`${i}.id [dup-route-id]: duplicate route id "${res.route.id}"`);
    }
    seen.add(res.route.id);
  });
  if (issues.length > 0) {
    for (const line of issues) process.stderr.write(`  ${line}\n`);
    throw new CliError(`routes invalid (${issues.length} issue(s))`, EXIT.VALIDATION);
  }
  let result;
  try {
    result = addRoutes({ cwd, root, routes, now });
  } catch (err) {
    throw asCliError(err);
  }
  process.stdout.write(
    `registered ${result.routes.length} route(s): ${result.routes.map((r) => `${r.id} (${r.name})`).join(', ')}\n`,
  );
  process.stdout.write(`plan v${result.state.plan?.version ?? plan.version} unchanged; choose one with: goalnav route select <routeId>\n`);
  return EXIT.OK;
}

// ---------------------------------------------------------------- route -----

function cmdRoute(argv) {
  const parsed = parse(argv, {
    file: { type: 'string' },
    id: { type: 'string' },
    name: { type: 'string' },
    nodes: { type: 'string' },
    card: { type: 'string' },
    json: { type: 'boolean' },
    actor: { type: 'string' },
    now: { type: 'string' },
    'skip-git': { type: 'boolean' },
    'entry-node': { type: 'string' },
  });
  const [sub, ...rest] = parsed.positionals;
  const values = parsed.values;
  const cwd = process.cwd();
  const root = resolveRoot(cwd);
  const now = values.now ?? new Date().toISOString();

  if (sub === 'list') {
    let result;
    try {
      result = listRoutes({ cwd, root });
    } catch (err) {
      throw asCliError(err);
    }
    if (values.json) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return EXIT.OK;
    }
    if (result.routes.length === 0) {
      process.stdout.write('no routes defined yet\n');
      return EXIT.OK;
    }
    const selected = result.selected_route?.route ?? null;
    process.stdout.write(`routes (${result.routes.length})${selected ? `, selected: ${selected}` : ''}\n`);
    for (const r of result.routes) {
      process.stdout.write(`  ${r.id === selected ? '*' : ' '} ${r.id} — ${r.name}\n`);
      process.stdout.write(`      nodes: ${r.node_ids.join(' -> ')}\n`);
      if (r.card) {
        const c = r.card;
        process.stdout.write(
          `      card: evidence="${c.expected_evidence}" | cost steps ${c.cost.steps.min}-${c.cost.steps.max}, ` +
            `tokens ${c.cost.tokens.min}-${c.cost.tokens.max}, time ${c.cost.time.min}-${c.cost.time.max}m | ` +
            `risk="${c.risk}" | reversibility=${c.reversibility} | falsification="${c.falsification}" | validation="${c.validation}"\n`,
        );
      } else {
        process.stdout.write('      card: (none — legacy plan route)\n');
      }
    }
    return EXIT.OK;
  }

  if (sub === 'add') {
    let route;
    if (values.file) {
      const data = readJsonFile(path.resolve(cwd, values.file), 'route file');
      route = data && typeof data === 'object' && !Array.isArray(data) && data.route ? data.route : data;
    } else {
      if (!values.id || !values.name || !values.nodes) {
        throw new CliError(
          'usage: goalnav route add --id <id> --name <name> --nodes n1,n2 --card <json>  (or --file <route.json>)',
          EXIT.USAGE,
        );
      }
      let card;
      if (values.card !== undefined) {
        try {
          card = JSON.parse(values.card);
        } catch (err) {
          throw new CliError(`--card is not valid JSON: ${err.message}`, EXIT.VALIDATION);
        }
      }
      route = {
        id: values.id,
        name: values.name,
        node_ids: values.nodes.split(',').map((s) => s.trim()).filter(Boolean),
      };
      if (card !== undefined) route.card = card;
    }
    let result;
    try {
      result = addRoute({ cwd, root, route, now, actor: values.actor ?? 'agent' });
    } catch (err) {
      throw asCliError(err);
    }
    process.stdout.write(
      `added route "${result.route.id}" — ${result.route.name} (${result.route.node_ids.join(' -> ')}), card complete\n`,
    );
    process.stdout.write(`select it with: goalnav route select ${result.route.id}\n`);
    return EXIT.OK;
  }

  if (sub === 'select') {
    const routeId = rest[0] ?? values.id;
    if (!routeId || rest.length > 1) {
      throw new CliError(
        'usage: goalnav route select <routeId> [--actor human] [--skip-git]  (reviewed cross-route switch: goalnav handoff)',
        EXIT.USAGE,
      );
    }
    let result;
    try {
      result = selectRoute({
        cwd,
        root,
        route: routeId,
        entry_node: values['entry-node'],
        actor: values.actor ?? 'agent',
        git: values['skip-git'] !== true,
        now,
      });
    } catch (err) {
      throw asCliError(err);
    }
    process.stdout.write(`selected route "${routeId}" (${result.route.name})\n`);
    if (result.pending) {
      process.stdout.write(
        `handoff requested: ${result.handoff?.from_route} -> ${result.handoff?.route} (pending review; the active route is unchanged)\n` +
          `next: review the old route, then run: goalnav handoff --route ${result.handoff?.route} --entry-node <id> --reviewed <old nodes> --reason "<why>"\n`,
      );
      return EXIT.OK;
    }
    if (result.git?.repo) {
      if (result.git.switched) {
        process.stdout.write(
          `git: switched ${result.git.from ?? '(detached)'} -> ${result.git.branch}${result.git.created ? ' (created)' : ''}` +
            `${result.git.wipCommit ? `, WIP committed ${result.git.wipCommit.slice(0, 12)}` : ''}\n`,
        );
      } else {
        process.stdout.write(`git: already on ${result.git.branch} (no switch)\n`);
      }
    } else {
      process.stdout.write('git: not a repository (branch switch skipped)\n');
    }
    return EXIT.OK;
  }

  throw new CliError('usage: goalnav route <add|list|select> ...', EXIT.USAGE);
}

// -------------------------------------------------------------- handoff -----

function cmdHandoff(argv) {
  const parsed = parse(argv, {
    route: { type: 'string' },
    'entry-node': { type: 'string' },
    'from-route': { type: 'string' },
    reviewed: { type: 'string' },
    reusable: { type: 'string' },
    reason: { type: 'string' },
    actor: { type: 'string' },
    now: { type: 'string' },
    json: { type: 'boolean' },
  });
  const values = parsed.values;
  if (!values.route || !values['entry-node'] || !values.reviewed || !values.reason) {
    throw new CliError(
      'usage: goalnav handoff --route <id> --entry-node <node> --reviewed <old-node,...> --reason "<why>" [--reusable \'[{"from_node":"a","note":"...","covers":["b"]}]\'] [--from-route <id>] [--json]',
      EXIT.USAGE,
    );
  }
  const reviewed = values.reviewed.split(',').map((s) => s.trim()).filter(Boolean);
  const reusable = values.reusable !== undefined ? parseJsonOption(values.reusable, 'reusable') : [];
  let result;
  try {
    result = handoffRoute({
      cwd: process.cwd(),
      route: values.route,
      entry_node: values['entry-node'],
      from_route: values['from-route'],
      reviewed,
      reusable,
      reason: values.reason,
      actor: values.actor ?? 'agent',
      now: values.now,
    });
  } catch (err) {
    throw asCliError(err);
  }
  if (values.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return EXIT.OK;
  }
  process.stdout.write(
    `handoff recorded: route "${result.handoff.from_route}" -> "${result.handoff.route}" at "${result.handoff.entry_node}" ` +
      `(reviewed: ${result.handoff.reviewed.join(', ')}; reusable: ${result.handoff.reusable.length})\n`,
  );
  if (result.next.length > 0) process.stdout.write(`next: ${result.next.map((n) => n.id).join(', ')}\n`);
  return EXIT.OK;
}

function planValidate(rest, values) {
  if (rest.length !== 1) {
    throw new CliError('usage: goalnav plan validate <plan.json> [--goal <goal.json>]', EXIT.USAGE);
  }
  const planPath = path.resolve(rest[0]);
  const plan = readJsonFile(planPath, 'plan file');
  const goalPath = values.goal
    ? path.resolve(values.goal)
    : path.join(path.dirname(planPath), 'goal.json');
  if (!existsSync(goalPath)) {
    const hint = values.goal ? '' : '; pass --goal <goal.json>';
    throw new CliError(`goal file not found: ${goalPath}${hint}`, EXIT.USAGE);
  }
  const goal = readJsonFile(goalPath, 'goal file');
  const result = validatePlan(plan, goal);
  printIssues(result);
  if (!result.valid) return EXIT.VALIDATION;
  process.stdout.write(`plan "${path.basename(planPath)}" is valid\n`);
  if (result.warnings.length > 0) process.stdout.write(`${result.warnings.length} warning(s)\n`);
  return EXIT.OK;
}

function planImport(rest) {
  if (rest.length !== 1) throw new CliError('usage: goalnav plan import <plan.json>', EXIT.USAGE);
  const cwd = process.cwd();
  const root = resolveRoot(cwd);
  const plan = readJsonFile(path.resolve(cwd, rest[0]), 'plan file');
  const goal = readGoal(root);
  if (!goal) {
    throw new CliError('not initialized: run "goalnav init --file <goal.json>" first', EXIT.USAGE);
  }
  const result = validatePlan(plan, goal);
  printIssues(result);
  if (!result.valid) return EXIT.VALIDATION;

  const stored = writePlanVersion(root, plan);
  const written = readFileSync(path.join(root, `plan.v${stored.version}.json`), 'utf8');
  appendEvent(root, { type: 'plan.import', version: stored.version, sha256: sha256Text(written) });
  process.stdout.write(
    `imported plan v${stored.version}: ${stored.nodes.length} nodes, ${stored.edges.length} edges, ${stored.routes.length} routes\n`,
  );
  if (result.warnings.length > 0) process.stdout.write(`${result.warnings.length} warning(s)\n`);
  return EXIT.OK;
}

// -------------------------------------------------------------- status ------

/**
 * Recompute state from goal + plan + events and persist it to state.json.
 * Every command that reports progress goes through here; state.json is
 * always a pure projection of the append-only log.
 */
function deriveState(root, { now, rerun = null } = {}) {
  const goal = readGoal(root);
  if (!goal) throw new CliError('not initialized: run "goalnav init ..." first', EXIT.USAGE);
  const plan = readLatestPlan(root);
  return computeState({
    goal,
    plan,
    events: readEvents(root),
    cwd: process.cwd(),
    ...(now !== undefined ? { now } : {}),
    rerun,
  });
}

function deriveAndPersist(root, { now } = {}) {
  const state = deriveState(root, { now });
  writeJsonAtomic(path.join(root, 'state.json'), state);
  return state;
}

function cmdStatus(argv) {
  const parsed = parse(argv, { json: { type: 'boolean' }, now: { type: 'string' } });
  const root = resolveRoot(process.cwd());
  const state = deriveAndPersist(root, { now: parsed.values.now });
  if (parsed.values.json) {
    process.stdout.write(`${JSON.stringify(state, null, 2)}\n`);
    return EXIT.OK;
  }
  process.stdout.write(formatStatusText(state));
  return EXIT.OK;
}

// ---------------------------------------------------------------- claim -----

function parseEvidenceInputs(rawList) {
  const items = [];
  for (const raw of rawList ?? []) {
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new CliError(`invalid --evidence JSON: ${err.message}`, EXIT.VALIDATION);
    }
    const list = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of list) {
      const res = EvidenceSchema.safeParse(item);
      if (!res.success) {
        const detail = res.error.issues
          .map((issue) => `[${issue.params?.code ?? issue.code}] ${issue.path.join('.') || '(root)'}: ${issue.message}`)
          .join('; ');
        throw new CliError(`invalid evidence: ${detail}`, EXIT.VALIDATION);
      }
      items.push(res.data);
    }
  }
  return items;
}

/** Snapshot what is cheap to snapshot now: file digests and full commit shas. */
function snapshotEvidence(items, cwd) {
  return items.map((item) => {
    const ev = { ...item };
    if ((ev.kind === 'file' || ev.kind === 'artifact') && ev.sha256 === undefined) {
      try {
        const abs = path.resolve(cwd, ev.path);
        if (existsSync(abs) && statSync(abs).isFile()) ev.sha256 = sha256File(abs);
      } catch {
        // let verify report it as invalid
      }
    }
    if (ev.kind === 'git') {
      const full = resolveCommit(ev.commit, cwd);
      if (full) ev.commit = full;
    }
    return ev;
  });
}

function cmdClaim(argv) {
  const parsed = parse(argv, {
    node: { type: 'string' },
    text: { type: 'string' },
    evidence: { type: 'string', multiple: true },
    route: { type: 'string' },
    actor: { type: 'string' },
    member: { type: 'string' },
    id: { type: 'string' },
    now: { type: 'string' },
  });
  const { node, text, route } = parsed.values;
  if (!node || !text) {
    throw new CliError(
      'usage: goalnav claim --node <id> --text "<claim>" [--evidence <json>]... [--route <id>]',
      EXIT.USAGE,
    );
  }
  const cwd = process.cwd();
  const root = resolveRoot(cwd);
  let result;
  try {
    result = appendClaim({
      cwd,
      root,
      node,
      text,
      evidence: parseEvidenceInputs(parsed.values.evidence),
      route,
      actor: parsed.values.actor ?? 'agent',
      member: parsed.values.member,
      id: parsed.values.id,
      now: parsed.values.now ?? new Date().toISOString(),
    });
  } catch (err) {
    throw asCliError(err);
  }
  const claim = result.claim;
  process.stdout.write(`claim ${claim?.id ?? '?'} on node "${node}": ${claim?.status ?? 'unknown'}\n`);
  if (claim.evidence.length === 0) {
    process.stdout.write('  (no evidence)\n');
  } else {
    for (const ev of claim.evidence) {
      const target = ev.kind === 'git' ? ev.commit : ev.kind === 'test' ? ev.cmd : ev.path;
      process.stdout.write(`  ${ev.kind} ${target ?? '-'} — ${ev.status} (${ev.detail})\n`);
    }
  }
  process.stdout.write(`node "${node}": ${result.nodeStatus ?? 'unknown'}\n`);
  return EXIT.OK;
}

// --------------------------------------------------------------- verify -----

function cmdVerify(argv) {
  const parsed = parse(argv, {
    strict: { type: 'boolean' },
    rerun: { type: 'boolean' },
    timeout: { type: 'string' },
    now: { type: 'string' },
  });
  const root = resolveRoot(process.cwd());
  const baseState = deriveAndPersist(root, { now: parsed.values.now });
  let state = baseState;

  if (parsed.values.rerun) {
    const timeoutMs = parsed.values.timeout === undefined ? 120000 : Number(parsed.values.timeout);
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new CliError('--timeout must be a positive number of milliseconds', EXIT.USAGE);
    }
    const rerun = new Map();
    const lines = [];
    let passed = 0;
    let total = 0;
    for (const claim of baseState.claims) {
      claim.evidence.forEach((ev, index) => {
        if (ev.kind !== 'test' || typeof ev.cmd !== 'string' || ev.cmd.trim() === '') return;
        total += 1;
        const result = runTestCommand(ev.cmd, process.cwd(), timeoutMs);
        rerun.set(`${claim.id}:${index}`, { exit: result.exit });
        if (result.exit === 0) passed += 1;
        const tail = result.output.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? '';
        lines.push(
          `recheck ${claim.id} [test] "${ev.cmd}" → re-executed exit ${result.exit}${tail ? ` (${tail})` : ''}`,
        );
      });
    }
    state = deriveState(root, { now: parsed.values.now, rerun });
    process.stdout.write(`recheck: ${passed}/${total} test command(s) passed\n`);
    for (const line of lines) process.stdout.write(`${line}\n`);
    if (total === 0) process.stdout.write('recheck: no test evidence recorded in any claim\n');
    // state.json keeps the pure projection (re-execution results are transient:
    // the next plain `status`/`verify` must not silently show them as verified).
  }
  const c = state.counts;
  process.stdout.write(
    `plan v${state.plan_version ?? '-'}: ${c.total} nodes — ${c.done} done, ${c.active} active, ${c.pending} pending, ${c.stale} stale, ${c.failed} failed\n`,
  );
  const tally = state.claim_counts ?? {};
  const tallyText = Object.entries(tally)
    .filter(([, n]) => n > 0)
    .map(([status, n]) => `${n} ${status}`)
    .join(', ');
  process.stdout.write(`claims: ${state.claims.length}${tallyText ? ` (${tallyText})` : ''}\n`);
  const required = Object.values(state.goal.criteria).filter((cc) => cc.required);
  const covered = required.filter((cc) => cc.covered).length;
  process.stdout.write(`criteria: ${covered}/${required.length} required covered\n`);
  const drift = computeDrift(state);
  for (const line of drift) process.stdout.write(`drift: ${line}\n`);
  if (parsed.values.strict && drift.length > 0) {
    process.stdout.write(`strict: ${drift.length} drift item(s)\n`);
    return EXIT.DRIFT;
  }
  return EXIT.OK;
}

// ----------------------------------------------------------------- open -----

/** Open a file with the platform default handler; errors are only a warning. */
function openInBrowser(target) {
  let child;
  if (process.platform === 'win32') {
    child = spawn('cmd', ['/c', 'start', '', target], { detached: true, stdio: 'ignore', windowsHide: true });
  } else if (process.platform === 'darwin') {
    child = spawn('open', [target], { detached: true, stdio: 'ignore' });
  } else {
    child = spawn('xdg-open', [target], { detached: true, stdio: 'ignore' });
  }
  child.on('error', (err) => {
    process.stderr.write(`warning: could not open a browser (${err.message}); open ${target} manually\n`);
  });
  child.unref();
}

function cmdOpen(argv) {
  const parsed = parse(argv, {
    out: { type: 'string' },
    'no-open': { type: 'boolean' },
    now: { type: 'string' },
    at: { type: 'string' },
  });
  const cwd = process.cwd();
  const root = resolveRoot(cwd);
  let state;
  let timeline = [];
  if (parsed.values.at !== undefined) {
    const at = Number(parsed.values.at);
    state = replayState({ root, cwd, at, now: parsed.values.now });
    timeline = buildVerdictTimeline({ root, cwd, now: state.generated_at, at });
  } else {
    state = deriveAndPersist(root, { now: parsed.values.now });
    timeline = buildTimelineSafe(root, cwd, state.generated_at);
  }
  const outPath = parsed.values.out ? path.resolve(cwd, parsed.values.out) : path.join(root, 'view.html');
  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, renderHtml(state, { timeline }), 'utf8');
  process.stdout.write(`wrote ${outPath}\n`);
  if (!parsed.values['no-open']) openInBrowser(outPath);
  return EXIT.OK;
}

/** Timeline for the current view; empty when there are no events yet. */
function buildTimelineSafe(root, cwd, now) {
  try {
    return buildVerdictTimeline({ root, cwd, now });
  } catch (err) {
    if (err?.code === 'NO_EVENTS') return [];
    throw err;
  }
}

function zodIssues(error) {
  return error.issues
    .map((issue) => `[${issue.params?.code ?? issue.code}] ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('; ');
}

// ------------------------------------------------------------- observe ------

function cmdObserve(argv) {
  const parsed = parse(argv, {
    node: { type: 'string' },
    kind: { type: 'string' },
    summary: { type: 'string' },
    text: { type: 'string' },
    data: { type: 'string' },
    actor: { type: 'string' },
    member: { type: 'string' },
    id: { type: 'string' },
    now: { type: 'string' },
  });
  const summary = parsed.values.summary ?? parsed.values.text;
  if (!summary) {
    throw new CliError(
      'usage: goalnav observe --kind <kind> --summary "<text>" [--node <id>] [--data <json>]',
      EXIT.USAGE,
    );
  }
  const cwd = process.cwd();
  const root = resolveRoot(cwd);
  const goal = readGoal(root);
  if (!goal) throw new CliError('not initialized: run "goalnav init ..." first', EXIT.USAGE);
  let data;
  if (parsed.values.data !== undefined) {
    try {
      data = JSON.parse(parsed.values.data);
    } catch (err) {
      throw new CliError(`invalid --data JSON: ${err.message}`, EXIT.VALIDATION);
    }
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      throw new CliError('--data must be a JSON object', EXIT.VALIDATION);
    }
  }
  const ts = parsed.values.now ?? new Date().toISOString();
  const draft = {
    type: 'observation',
    ts,
    kind: parsed.values.kind ?? 'note',
    summary,
    actor: parsed.values.actor ?? 'agent',
    ...(parsed.values.member !== undefined ? { member: parsed.values.member } : {}),
    ...(parsed.values.node !== undefined ? { node: parsed.values.node } : {}),
    ...(data !== undefined ? { data } : {}),
    ...(parsed.values.id !== undefined ? { id: parsed.values.id } : {}),
  };
  const checked = ObservationEventSchema.safeParse(draft);
  if (!checked.success) {
    throw new CliError(`invalid observation: ${zodIssues(checked.error)}`, EXIT.VALIDATION);
  }
  appendEvent(root, checked.data);
  const state = deriveAndPersist(root, { now: ts });
  const node = parsed.values.node;
  const known = node !== undefined && state.plan?.nodes?.some((n) => n.id === node) === true;
  if (known) {
    process.stdout.write(`observation on node "${node}": ${state.nodes[node]}\n`);
  } else {
    process.stdout.write(`observation collected as off-plan${node !== undefined ? ` (unknown node "${node}")` : ''}\n`);
  }
  return EXIT.OK;
}

// -------------------------------------------------------------- anchor ------

function cmdAnchor(argv) {
  const parsed = parse(argv, {
    node: { type: 'string' },
    commit: { type: 'string' },
    note: { type: 'string' },
    actor: { type: 'string' },
    id: { type: 'string' },
    now: { type: 'string' },
  });
  const { node, commit } = parsed.values;
  if (!node || !commit) {
    throw new CliError('usage: goalnav anchor --node <id> --commit <ref> [--note "<text>"]', EXIT.USAGE);
  }
  const cwd = process.cwd();
  const root = resolveRoot(cwd);
  const goal = readGoal(root);
  if (!goal) throw new CliError('not initialized: run "goalnav init ..." first', EXIT.USAGE);
  const full = resolveCommit(commit, cwd);
  if (!full) throw new CliError(`unknown git commit "${commit}"`, EXIT.VALIDATION);
  const ts = parsed.values.now ?? new Date().toISOString();
  const draft = {
    type: 'anchor',
    ts,
    node,
    commit: full,
    ...(parsed.values.note !== undefined ? { note: parsed.values.note } : {}),
    actor: parsed.values.actor ?? 'agent',
    ...(parsed.values.id !== undefined ? { id: parsed.values.id } : {}),
  };
  const checked = AnchorEventSchema.safeParse(draft);
  if (!checked.success) {
    throw new CliError(`invalid anchor: ${zodIssues(checked.error)}`, EXIT.VALIDATION);
  }
  appendEvent(root, checked.data);
  const state = deriveAndPersist(root, { now: ts });
  const known = state.plan?.nodes?.some((n) => n.id === node) === true;
  if (known) {
    process.stdout.write(`anchor on node "${node}" @ ${full.slice(0, 12)}: ${state.nodes[node]}\n`);
  } else {
    process.stdout.write(`anchor collected as off-plan (unknown node "${node}") @ ${full.slice(0, 12)}\n`);
  }
  return EXIT.OK;
}

// ------------------------------------------------------------- approve ------

function cmdApprove(argv) {
  const parsed = parse(argv, {
    version: { type: 'string' },
    id: { type: 'string' },
    now: { type: 'string' },
  });
  const cwd = process.cwd();
  const root = resolveRoot(cwd);
  let result;
  try {
    result = approvePlan({
      cwd,
      root,
      version: parsed.values.version,
      id: parsed.values.id,
      now: parsed.values.now ?? new Date().toISOString(),
    });
  } catch (err) {
    throw asCliError(err);
  }
  if (result.already) {
    process.stdout.write(`already approved plan v${result.version}${result.approved_at ? ` at ${result.approved_at}` : ''}\n`);
  } else {
    process.stdout.write(`approved plan v${result.version} (sha256 ${result.sha256.slice(0, 12)}…)\n`);
  }
  return EXIT.OK;
}

// --------------------------------------------------------------- accept -----

function cmdAccept(argv) {
  const parsed = parse(argv, {
    node: { type: 'string' },
    criterion: { type: 'string' },
    pass: { type: 'boolean' },
    fail: { type: 'boolean' },
    cmd: { type: 'string' },
    note: { type: 'string' },
    evidence: { type: 'string', multiple: true },
    actor: { type: 'string' },
    member: { type: 'string' },
    id: { type: 'string' },
    now: { type: 'string' },
    json: { type: 'boolean' },
  });
  const { node, criterion } = parsed.values;
  let passed;
  if (parsed.values.pass === true && parsed.values.fail !== true) passed = true;
  else if (parsed.values.fail === true && parsed.values.pass !== true) passed = false;
  if (!node || passed === undefined) {
    throw new CliError(
      'usage: goalnav accept --node <id> [--criterion <id>] --pass|--fail [--cmd "<check>"] [--note "<why>"] [--evidence <json>]...',
      EXIT.USAGE,
    );
  }
  const cwd = process.cwd();
  const root = resolveRoot(cwd);
  let result;
  try {
    result = appendAcceptance({
      cwd,
      root,
      node,
      criterion,
      passed,
      cmd: parsed.values.cmd,
      note: parsed.values.note,
      evidence: parseEvidenceInputs(parsed.values.evidence),
      actor: parsed.values.actor ?? 'agent',
      member: parsed.values.member,
      id: parsed.values.id,
      now: parsed.values.now ?? new Date().toISOString(),
    });
  } catch (err) {
    throw asCliError(err);
  }
  if (parsed.values.json) {
    process.stdout.write(
      `${JSON.stringify({ check: result.check, nodeStatus: result.nodeStatus, acceptance: result.acceptance, traceback: result.traceback }, null, 2)}\n`,
    );
    return EXIT.OK;
  }
  const label = criterion ? `${node} [${criterion}]` : node;
  process.stdout.write(`acceptance ${label}: ${passed ? 'passed' : 'failed'} (node "${node}": ${result.nodeStatus})\n`);
  if (criterion === undefined) process.stdout.write('(node-wide check: applies to every criterion of the node)\n');
  for (const chain of result.traceback?.chains ?? []) {
    if (chain.failed_node !== node) continue;
    process.stdout.write(`traceback from "${chain.failed_node}" -> ${chain.root_cause.node} (${chain.root_cause.reason})\n`);
    process.stdout.write(`  backward:  ${chain.backward.map((s) => `${s.node}:${s.reason}`).join(' <- ')}\n`);
    process.stdout.write(`  re-climb:  ${chain.forward.map((s) => s.node).join(' -> ')}\n`);
  }
  return EXIT.OK;
}

// -------------------------------------------------------------- replay ------

function cmdReplay(argv) {
  const parsed = parse(argv, {
    at: { type: 'string' },
    json: { type: 'boolean' },
    now: { type: 'string' },
    out: { type: 'string' },
  });
  if (parsed.values.at === undefined) {
    throw new CliError('usage: goalnav replay --at <eventIndex> [--json] [--now <iso>]', EXIT.USAGE);
  }
  const at = Number(parsed.values.at);
  const cwd = process.cwd();
  const root = resolveRoot(cwd);
  let state;
  try {
    state = replayState({ root, cwd, at, now: parsed.values.now });
  } catch (err) {
    if (err instanceof RangeError) throw new CliError(err.message, EXIT.USAGE);
    if (err instanceof Error && err.message.startsWith('not initialized')) {
      throw new CliError(err.message, EXIT.USAGE);
    }
    throw err;
  }
  if (parsed.values.json) {
    process.stdout.write(`${JSON.stringify(state, null, 2)}\n`);
  } else {
    process.stdout.write(formatStatusText(state));
  }
  if (parsed.values.out) {
    const timeline = buildVerdictTimeline({ root, cwd, now: state.generated_at, at });
    const outPath = path.resolve(cwd, parsed.values.out);
    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, renderHtml(state, { timeline }), 'utf8');
    process.stdout.write(`wrote ${outPath}\n`);
  }
  return EXIT.OK;
}

// ------------------------------------------------------------- report ------

function cmdReport(argv) {
  const parsed = parse(argv, {
    at: { type: 'string' },
    json: { type: 'boolean' },
    out: { type: 'string' },
    now: { type: 'string' },
  });
  const cwd = process.cwd();
  const root = resolveRoot(cwd);
  const at = parsed.values.at === undefined ? undefined : Number(parsed.values.at);
  const now = parsed.values.now ?? new Date().toISOString();
  let data;
  try {
    data = buildReportData({ root, cwd, now, at });
  } catch (err) {
    throw new CliError(err.message, EXIT.USAGE);
  }
  const text = parsed.values.json ? `${JSON.stringify(data, null, 2)}\n` : formatReportMarkdown(data);
  if (parsed.values.out) {
    const outPath = path.resolve(cwd, parsed.values.out);
    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, text, 'utf8');
    process.stdout.write(`wrote ${outPath}\n`);
  } else {
    process.stdout.write(text);
  }
  return EXIT.OK;
}

// ------------------------------------------------------------- export ------

function cmdExport(argv) {
  const parsed = parse(argv, {
    format: { type: 'string' },
    at: { type: 'string' },
    out: { type: 'string' },
    now: { type: 'string' },
  });
  const format = parsed.values.format ?? 'jsonl';
  if (format !== 'jsonl' && format !== 'otel') {
    throw new CliError('--format must be "jsonl" or "otel"', EXIT.USAGE);
  }
  const cwd = process.cwd();
  const root = resolveRoot(cwd);
  const at = parsed.values.at === undefined ? undefined : Number(parsed.values.at);
  const now = parsed.values.now ?? new Date().toISOString();
  let text;
  try {
    text = format === 'otel'
      ? formatOtelJson(buildOtelExport({ root, cwd, now, at }))
      : buildJsonlExport({ root, cwd, now, at });
  } catch (err) {
    throw new CliError(err.message, EXIT.USAGE);
  }
  if (parsed.values.out) {
    const outPath = path.resolve(cwd, parsed.values.out);
    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, text, 'utf8');
    process.stdout.write(`wrote ${outPath}\n`);
  } else {
    process.stdout.write(text);
  }
  return EXIT.OK;
}

// --------------------------------------------------------------- serve ------

async function cmdServe(argv) {
  const parsed = parse(argv, {
    port: { type: 'string' },
    host: { type: 'string' },
    now: { type: 'string' },
  });
  const cwd = process.cwd();
  const root = resolveRoot(cwd);
  const goal = readGoal(root);
  if (!goal) throw new CliError('not initialized: run "goalnav init ..." first', EXIT.USAGE);
  const host = parsed.values.host ?? '127.0.0.1';
  const port = parsed.values.port === undefined ? 3199 : Number(parsed.values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new CliError('--port must be an integer between 0 and 65535', EXIT.USAGE);
  }
  let server;
  try {
    server = await startGoalnavServer({ cwd, root, host, port, now: parsed.values.now });
  } catch (err) {
    throw new CliError(`cannot listen on ${host}:${port}: ${err.message}`, EXIT.STORE);
  }
  const addr = server.address();
  const actualPort = addr && typeof addr === 'object' ? addr.port : port;
  const displayHost = host === '0.0.0.0' ? '127.0.0.1' : host;
  process.stdout.write(`serving http://${displayHost}:${actualPort}/ (read-only, Ctrl+C to stop)\n`);
  return EXIT.OK;
}

// ---------------------------------------------------------------- check -----

function formatVerdictText(result) {
  const lines = [];
  lines.push(`engine: ${result.engine} · at event ${result.at} · window ${result.window.from}..${result.window.to} (${result.window.size} event(s))`);
  for (const v of result.verdicts) {
    lines.push(`verdict: ${v.verdict} (${v.subtype}) · confidence ${v.confidence} · rules ${v.rule_ids.join(', ')}`);
    for (const reason of v.reasons) lines.push(`  reason: ${reason}`);
    if (v.evidence_refs.length > 0) lines.push(`  evidence: ${v.evidence_refs.join(', ')}`);
    lines.push(`  suggestion: ${v.suggestion}`);
  }
  return `${lines.join('\n')}\n`;
}

function cmdCheck(argv) {
  const parsed = parse(argv, {
    json: { type: 'boolean' },
    strict: { type: 'boolean' },
    window: { type: 'string' },
    at: { type: 'string' },
    now: { type: 'string' },
  });
  const cwd = process.cwd();
  const root = resolveRoot(cwd);
  const now = parsed.values.now ?? new Date().toISOString();
  const window = parsed.values.window === undefined ? undefined : Number(parsed.values.window);
  const at = parsed.values.at === undefined ? undefined : Number(parsed.values.at);
  let result;
  try {
    result = adjudicate({ root, cwd, now, at, window });
  } catch (err) {
    throw new CliError(err.message, EXIT.USAGE);
  }
  // Persist the derived state and the verdict record; the event log is untouched.
  const state = deriveState(root, { now });
  writeJsonAtomic(path.join(root, 'state.json'), state);
  writeJsonAtomic(path.join(root, 'verdicts.json'), result);
  if (parsed.values.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    process.stdout.write(formatVerdictText(result));
  }
  if (parsed.values.strict && isDrift(result)) return EXIT.DRIFT;
  return EXIT.OK;
}

function cmdReplan(argv) {
  const parsed = parse(argv, {
    reason: { type: 'string' },
    actor: { type: 'string' },
    now: { type: 'string' },
    json: { type: 'boolean', default: false },
  });
  const file = parsed.positionals[0];
  if (!file) throw new CliError('usage: goalnav replan <plan-file> [--reason <text>] [--actor agent|human] [--now <iso>] [--json]', EXIT.USAGE);
  const plan = readJsonFile(path.resolve(process.cwd(), file), 'plan file');
  let result;
  try {
    result = replanProject({ cwd: process.cwd(), plan, reason: parsed.values.reason, actor: parsed.values.actor ?? 'agent', now: parsed.values.now });
  } catch (err) {
    throw asCliError(err);
  }
  if (parsed.values.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    const lines = [formatDiffText(result.diff)];
    lines.push(
      `replan recorded: plan v${result.plan.version} imported (previous v${result.previous_version}); ${result.state.progress.covered}/${result.state.progress.required} required criteria covered (${result.state.progress.percent}%).`,
    );
    if (parsed.values.reason) lines.push(`reason: ${parsed.values.reason}`);
    if (result.route_switch) {
      lines.push(
        `handoff requested: ${result.route_switch.from} -> ${result.route_switch.to} (pending review; ` +
          `run: goalnav handoff --route ${result.route_switch.to} --entry-node <id> --reviewed <old nodes> --reason "<why>")`,
      );
    }
    if (result.handoff_cancelled) {
      lines.push(`pending handoff cancelled (its edge was removed): ${result.handoff_cancelled.from} -> ${result.handoff_cancelled.to}`);
    }
    process.stdout.write(`${lines.join('\n')}\n`);
  }
  return EXIT.OK;
}

function cmdDiff(argv) {
  const parsed = parse(argv, {
    from: { type: 'string' },
    to: { type: 'string' },
    json: { type: 'boolean', default: false },
  });
  let result;
  try {
    result = planDiff({ cwd: process.cwd(), from: parsed.values.from, to: parsed.values.to });
  } catch (err) {
    throw asCliError(err);
  }
  if (parsed.values.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else process.stdout.write(`${formatDiffText(result.diff)}\n`);
  return EXIT.OK;
}

function cmdPredict(argv) {
  const parsed = parse(argv, {
    route: { type: 'string' },
    p: { type: 'string' },
    cost: { type: 'string' },
    validation: { type: 'string' },
    note: { type: 'string' },
    id: { type: 'string' },
    actor: { type: 'string' },
    now: { type: 'string' },
    json: { type: 'boolean', default: false },
  });
  if (parsed.values.route === undefined || parsed.values.p === undefined) {
    throw new CliError('usage: goalnav predict --route <id> --p <0..1> [--cost <text>] [--validation <text>] [--note <text>] [--json]', EXIT.USAGE);
  }
  const p = Number(parsed.values.p);
  let result;
  try {
    result = appendPrediction({
      cwd: process.cwd(),
      route: parsed.values.route,
      p,
      cost: parseJsonOption(parsed.values.cost, 'cost'),
      validation: parsed.values.validation,
      note: parsed.values.note,
      id: parsed.values.id,
      actor: parsed.values.actor ?? 'agent',
      now: parsed.values.now,
    });
  } catch (err) {
    throw asCliError(err);
  }
  if (parsed.values.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else {
    process.stdout.write(
      `prediction recorded: route ${result.prediction.route} p=${result.prediction.p}${result.prediction.id ? ` (${result.prediction.id})` : ''}\n`,
    );
  }
  return EXIT.OK;
}

function cmdOutcome(argv) {
  const parsed = parse(argv, {
    route: { type: 'string' },
    success: { type: 'string' },
    'prediction-id': { type: 'string' },
    cost: { type: 'string' },
    note: { type: 'string' },
    id: { type: 'string' },
    actor: { type: 'string' },
    now: { type: 'string' },
    json: { type: 'boolean', default: false },
  });
  if (parsed.values.route === undefined || parsed.values.success === undefined) {
    throw new CliError('usage: goalnav outcome --route <id> --success true|false [--prediction-id <id>] [--note <text>] [--json]', EXIT.USAGE);
  }
  if (parsed.values.success !== 'true' && parsed.values.success !== 'false') {
    throw new CliError('outcome --success must be "true" or "false"', EXIT.USAGE);
  }
  let result;
  try {
    result = appendOutcome({
      cwd: process.cwd(),
      route: parsed.values.route,
      success: parsed.values.success === 'true',
      prediction_id: parsed.values['prediction-id'],
      cost: parseJsonOption(parsed.values.cost, 'cost'),
      note: parsed.values.note,
      id: parsed.values.id,
      actor: parsed.values.actor ?? 'agent',
      now: parsed.values.now,
    });
  } catch (err) {
    throw asCliError(err);
  }
  if (parsed.values.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else {
    process.stdout.write(
      `outcome recorded: route ${result.outcome.route} success=${result.outcome.success}${result.outcome.prediction_id ? ` (prediction ${result.outcome.prediction_id})` : ''}\n`,
    );
  }
  return EXIT.OK;
}

function formatCalibrationText(result) {
  const lines = [];
  lines.push(`predictions: ${result.n_predictions} · outcomes: ${result.n_outcomes} · pairs: ${result.n_pairs}`);
  if (result.n_pairs > 0) {
    lines.push(`Brier: ${result.brier.toFixed(4)} · mean p: ${result.mean_p.toFixed(3)} · mean outcome: ${result.mean_outcome.toFixed(3)} · accuracy @0.5: ${result.accuracy.toFixed(3)}`);
  } else {
    lines.push('Brier: n/a (no paired prediction/outcome yet)');
  }
  if (result.unmatched_predictions > 0 || result.unmatched_outcomes > 0) {
    lines.push(`unmatched: ${result.unmatched_predictions} prediction(s), ${result.unmatched_outcomes} outcome(s)`);
  }
  for (const [route, stat] of Object.entries(result.by_route ?? {})) {
    lines.push(`  route ${route}: n=${stat.n} brier=${stat.brier.toFixed(4)}`);
  }
  for (const b of result.buckets ?? []) {
    if (b.n > 0) lines.push(`  bucket ${b.range}: n=${b.n} mean_p=${b.mean_p.toFixed(3)} mean_outcome=${b.mean_outcome.toFixed(3)}`);
  }
  return lines.join('\n');
}

function cmdCalibrate(argv) {
  const parsed = parse(argv, {
    json: { type: 'boolean', default: false },
  });
  let result;
  try {
    result = calibrate({ cwd: process.cwd() });
  } catch (err) {
    throw asCliError(err);
  }
  if (parsed.values.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else process.stdout.write(`${formatCalibrationText(result)}\n`);
  return EXIT.OK;
}

async function cmdMcp(argv) {
  const parsed = parse(argv, {
    root: { type: 'string' },
  });
  const root = parsed.values.root === undefined ? undefined : path.resolve(process.cwd(), parsed.values.root);
  const { startMcpServer } = await import('./adapters/mcp/server.js');
  await startMcpServer(root === undefined ? {} : { defaultRoot: root });
  return EXIT.OK;
}

function cmdHook(argv) {
  const [subcommand, ...rest] = argv;
  if (subcommand !== 'context') {
    throw new CliError('usage: goalnav hook context [--root <dir>]', EXIT.USAGE);
  }
  const parsed = parse(rest, { root: { type: 'string' } });
  const cwd = process.cwd();
  let summary;
  try {
    summary = buildSummary({ cwd, root: projectRoot({ cwd, root: parsed.values.root }) });
  } catch (err) {
    if (err?.code === 'NOT_INITIALIZED') return EXIT.OK;
    throw new CliError(err.message, EXIT.USAGE);
  }
  const lines = [];
  lines.push(`GoalNav is active for this project (root: ${summary.root}).`);
  lines.push(
    `Goal: "${summary.goal.statement}" — ${summary.progress.covered}/${summary.progress.required} required criteria covered (${summary.progress.percent}%).`,
  );
  const fmtNodes = (arr) =>
    arr.length ? arr.map((n) => `${n.id}${n.title ? ` (${n.title})` : ''}`).join(', ') : 'none';
  if (summary.plan) {
    lines.push(
      `Nodes — done: ${fmtNodes(summary.nodes.done)}; active: ${fmtNodes(summary.nodes.active)}; pending: ${fmtNodes(summary.nodes.pending)}; failed: ${fmtNodes(summary.nodes.failed)}; stale: ${fmtNodes(summary.nodes.stale)}.`,
    );
    lines.push(
      summary.next.length
        ? `Next actionable: ${fmtNodes(summary.next)}.`
        : 'No actionable node right now; check goalnav_status.',
    );
  } else {
    lines.push('No plan yet: call goalnav_submit_plan.');
  }
  const d = summary.direction;
  if (d && d.verdict) {
    lines.push(
      `Direction (${d.engine}): ${d.verdict} (${d.subtype}) — ${d.reasons?.[0] ?? ''}; suggestion: ${d.suggestion}.`,
    );
  }
  if (summary.drift.length > 0) lines.push(`Drift warnings: ${summary.drift.join(' | ')}`);
  lines.push(
    'Use GoalNav tools (goalnav_status, goalnav_next, goalnav_claim, goalnav_observe, goalnav_submit_plan) to record verified progress. Claims need evidence pointers (file path or git commit).',
  );
  process.stdout.write(`${lines.join('\n')}\n`);
  return EXIT.OK;
}

const COMMANDS = {
  init: cmdInit,
  plan: cmdPlan,
  route: cmdRoute,
  claim: cmdClaim,
  accept: cmdAccept,
  observe: cmdObserve,
  anchor: cmdAnchor,
  approve: cmdApprove,
  verify: cmdVerify,
  status: cmdStatus,
  open: cmdOpen,
  replay: cmdReplay,
  report: cmdReport,
  export: cmdExport,
  serve: cmdServe,
  check: cmdCheck,
  replan: cmdReplan,
  handoff: cmdHandoff,
  diff: cmdDiff,
  predict: cmdPredict,
  outcome: cmdOutcome,
  calibrate: cmdCalibrate,
  mcp: cmdMcp,
  hook: cmdHook,
};

export async function main(argv) {
  if (argv.length === 0 || argv[0] === '-h' || argv[0] === '--help') {
    process.stdout.write(HELP);
    return EXIT.OK;
  }
  if (argv[0] === '-v' || argv[0] === '--version') {
    process.stdout.write(`${VERSION}\n`);
    return EXIT.OK;
  }
  const [command, ...rest] = argv;
  if (!Object.hasOwn(COMMANDS, command)) {
    process.stderr.write(`error: unknown command "${command}"\n`);
    process.stderr.write('Run "goalnav --help" for usage.\n');
    return EXIT.USAGE;
  }
  try {
    return await COMMANDS[command](rest);
  } catch (err) {
    if (err instanceof CliError) {
      process.stderr.write(`error: ${err.message}\n`);
      if (err.exitCode === EXIT.USAGE) {
        process.stderr.write('Run "goalnav --help" for usage.\n');
      }
      return err.exitCode;
    }
    if (err instanceof StoreError) {
      process.stderr.write(`error: ${err.message}\n`);
      return EXIT.STORE;
    }
    throw err;
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    process.stderr.write(`error: ${err?.stack ?? err}\n`);
    process.exitCode = EXIT.STORE;
  },
);
