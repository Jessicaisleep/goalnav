#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { GoalSchema } from './schema/goal.js';
import { validatePlan, formatZodIssues } from './core/validate-plan.js';
import {
  StoreError,
  appendEvent,
  readEvents,
  readGoal,
  readLatestPlan,
  resetProject,
  resolveRoot,
  writeGoal,
  writePlanVersion,
} from './core/store.js';
import { computeState } from './core/state.js';
import { sha256Text } from './core/hash.js';

const VERSION = '0.0.1';

export const EXIT = { OK: 0, USAGE: 1, VALIDATION: 2, DRIFT: 4, STORE: 5 };

const HELP = `goalnav ${VERSION} — GPS navigator for long-horizon AI agents
goal-anchored DAG · evidence-bound progress · offline HTML view

Usage:
  goalnav <command> [options]

Commands:
  init      Initialize .goalnav/ from a goal charter
  plan      Validate or import a plan DAG (plan validate | plan import)
  claim     Append a progress claim bound to evidence
  verify    Re-verify all evidence and write state.json
  status    Show derived progress (--json for machine output)
  open      Render and open the offline HTML view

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
    lines.push(`Claims: ${state.claims.length} total`);
    for (const claim of state.claims) {
      lines.push(`  ${claim.id} ${claim.node} ${claim.status} — ${claim.text}`);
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

function cmdPlan(argv) {
  const parsed = parse(argv, { goal: { type: 'string' } });
  const [sub, ...rest] = parsed.positionals;
  if (sub === 'validate') return planValidate(rest, parsed.values);
  if (sub === 'import') return planImport(rest);
  throw new CliError('usage: goalnav plan <validate|import> ...', EXIT.USAGE);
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

function cmdStatus(argv) {
  const parsed = parse(argv, { json: { type: 'boolean' }, now: { type: 'string' } });
  const root = resolveRoot(process.cwd());
  const goal = readGoal(root);
  if (!goal) throw new CliError('not initialized: run "goalnav init ..." first', EXIT.USAGE);
  const plan = readLatestPlan(root);
  const state = computeState({ goal, plan, events: readEvents(root), now: parsed.values.now });
  if (parsed.values.json) {
    process.stdout.write(`${JSON.stringify(state, null, 2)}\n`);
    return EXIT.OK;
  }
  process.stdout.write(formatStatusText(state));
  return EXIT.OK;
}

// ------------------------------------------------------------ placeholders --

function notImplemented(name) {
  return () => {
    throw new CliError(`command "${name}" is not implemented yet`, EXIT.USAGE);
  };
}

const COMMANDS = {
  init: cmdInit,
  plan: cmdPlan,
  claim: notImplemented('claim'),
  verify: notImplemented('verify'),
  status: cmdStatus,
  open: notImplemented('open'),
};

export function main(argv) {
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
    return COMMANDS[command](rest);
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

process.exitCode = main(process.argv.slice(2));
