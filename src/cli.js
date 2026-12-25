#!/usr/bin/env node
import { parseArgs } from 'node:util';

const VERSION = '0.0.1';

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

function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (err) {
    process.stderr.write(`error: ${err.message}\n`);
    process.stderr.write('Run "goalnav --help" for usage.\n');
    return 1;
  }

  const { values, positionals } = parsed;
  if (values.version) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (values.help || positionals.length === 0) {
    process.stdout.write(HELP);
    return 0;
  }

  const [command] = positionals;
  if (!['init', 'plan', 'claim', 'verify', 'status', 'open'].includes(command)) {
    process.stderr.write(`error: unknown command "${command}"\n`);
    process.stderr.write('Run "goalnav --help" for usage.\n');
    return 1;
  }
  process.stderr.write(`error: command "${command}" is not implemented yet\n`);
  return 1;
}

process.exitCode = main(process.argv.slice(2));
