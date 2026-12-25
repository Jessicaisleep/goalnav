#!/usr/bin/env node
// End-to-end smoke test for goalnav W1:
//   mkdtemp → placeholder src/cli.js → init → plan import → claim n1 (file)
//   → verify → open --no-open → assertions on the generated view.html
// Exit 0 when every check passes, 1 otherwise. The temp path is printed.

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'src', 'cli.js');
const GOAL_FILE = path.join(REPO, 'examples', 'demo-cli-json', 'goal.json');
const PLAN_FILE = path.join(REPO, 'examples', 'demo-cli-json', 'plan.v1.json');

function run(args, cwd) {
  const res = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
  if (res.status !== 0) {
    console.error(`FAILED: goalnav ${args.join(' ')} (exit ${res.status})`);
    console.error(res.stderr.trim());
    process.exit(1);
  }
  return res;
}

const tmp = mkdtempSync(path.join(tmpdir(), 'goalnav-smoke-'));
const project = path.join(tmp, 'project');
mkdirSync(path.join(project, 'src'), { recursive: true });
writeFileSync(path.join(project, 'src', 'cli.js'), "console.log('placeholder cli');\n", 'utf8');

run(['init', '--file', GOAL_FILE, '--now', '2026-12-25T10:00:00.000Z'], project);
run(['plan', 'import', PLAN_FILE], project);
run(['approve', '--version', '1', '--now', '2026-12-25T10:00:30.000Z'], project);
run(
  [
    'claim', '--node', 'n1', '--text', '读了 src/cli.js',
    '--evidence', JSON.stringify({ kind: 'file', path: 'src/cli.js' }),
    '--now', '2026-12-25T10:01:00.000Z',
  ],
  project,
);
run(['verify', '--now', '2026-12-25T10:02:00.000Z'], project);
const viewPath = path.join(tmp, 'view.html');
run(['open', '--no-open', '--out', viewPath, '--now', '2026-12-25T10:03:00.000Z'], project);

const html = readFileSync(viewPath, 'utf8');
const plan = JSON.parse(readFileSync(PLAN_FILE, 'utf8'));
const goal = JSON.parse(readFileSync(GOAL_FILE, 'utf8'));

const checks = [];
function check(name, ok) {
  checks.push({ name, ok });
  if (!ok) console.log(`FAIL ${name}`);
}

// Every plan node title is rendered in the SVG (decision nodes get a ◇ prefix,
// which still contains the plain title).
check('all 7 node titles rendered', plan.nodes.every((n) => html.includes(n.title)));
check('7 node groups rendered', (html.match(/class="node /g) ?? []).length === 7);
check('done status class present', html.includes('status-done'));
check('active status class present', html.includes('status-active'));
check('pending status class present', html.includes('status-pending'));
check('goal statement present', html.includes(goal.statement));
check('evidence file name present', html.includes('src/cli.js'));
check('plan version present', html.includes('plan v1'));
check('no external script/link', !/(<script[^>]+\ssrc=)|(<link[^>]+\shref=)|(@import)|(url\(\s*["']?https?:)/i.test(html));
check('inline data payload parses', (() => {
  try {
    const match = html.match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/);
    if (!match) return false;
    const payload = JSON.parse(match[1]);
    return payload.nodes.length === 7 && payload.goal.statement === goal.statement;
  } catch {
    return false;
  }
})());
check('client script is inline and references the data payload', html.includes('JSON.parse(document.getElementById(\'data\')'));

const failed = checks.filter((c) => !c.ok);
console.log(`smoke: ${checks.length - failed.length}/${checks.length} checks passed`);
console.log(`temp project: ${project}`);
console.log(`view: ${viewPath}`);
process.exit(failed.length === 0 ? 0 : 1);
