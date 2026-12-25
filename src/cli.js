#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { validatePlan } from './core/validate-plan.js';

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

function reportValidation(result, okLine) {
  for (const w of result.warnings) {
    process.stdout.write(`warning [${w.code}] ${w.path}: ${w.message}\n`);
  }
  if (!result.valid) {
    for (const e of result.errors) {
      process.stderr.write(`error [${e.code}] ${e.path}: ${e.message}\n`);
    }
    process.stdout.write(`invalid: ${result.errors.length} error(s)\n`);
    return EXIT.VALIDATION;
  }
  process.stdout.write(`${okLine}\n`);
  if (result.warnings.length > 0) {
    process.stdout.write(`${result.warnings.length} warning(s)\n`);
  }
  return EXIT.OK;
}

// ---------------------------------------------------------------- plan ------

function cmdPlan(argv) {
  const parsed = parse(argv, { goal: { type: 'string' } });
  const [sub, ...rest] = parsed.positionals;
  if (sub === 'validate') return planValidate(rest, parsed.values);
  if (sub === 'import') throw new CliError('command "plan import" is not implemented yet', EXIT.USAGE);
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
  return reportValidation(result, `plan "${path.basename(planPath)}" is valid`);
}

// ------------------------------------------------------------ placeholders --

function notImplemented(name) {
  return () => {
    throw new CliError(`command "${name}" is not implemented yet`, EXIT.USAGE);
  };
}

const COMMANDS = {
  init: notImplemented('init'),
  plan: cmdPlan,
  claim: notImplemented('claim'),
  verify: notImplemented('verify'),
  status: notImplemented('status'),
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
    throw err;
  }
}

process.exitCode = main(process.argv.slice(2));
