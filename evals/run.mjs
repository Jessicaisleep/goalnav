// Seed-set evaluation runner.
//   node evals/run.mjs [--check]
//
// For every task under evals/tasks/T*/ it copies the task into a temp working
// directory, then invokes the real CLI (`goalnav check --json`) at each labeled
// event index and scores the verdict. B1 (char-n-gram cosine) is scored on the
// same points. `--check` exits 1 when the W3 hard gate is not met.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { B1_THRESHOLD, b1Score, goalText } from './b1.mjs';
import { computeMetrics, passesGate } from './metrics.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TASKS_DIR = path.join(HERE, 'tasks');
const CLI = path.join(HERE, '..', 'src', 'cli.js');

function prepareTask(taskDir) {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'goalnav-eval-'));
  const root = path.join(tmp, '.goalnav');
  mkdirSync(root, { recursive: true });
  cpSync(path.join(taskDir, 'goal.json'), path.join(root, 'goal.json'));
  cpSync(path.join(taskDir, 'events.jsonl'), path.join(root, 'events.jsonl'));
  for (const name of readdirSync(taskDir)) {
    if (/^plan\.v\d+\.json$/.test(name)) cpSync(path.join(taskDir, name), path.join(root, name));
  }
  const filesDir = path.join(taskDir, 'files');
  if (readdirSync(taskDir).includes('files')) {
    for (const entry of readdirSync(filesDir)) {
      cpSync(path.join(filesDir, entry), path.join(tmp, entry), { recursive: true });
    }
  }
  return tmp;
}

function lastText(events, upto) {
  for (let i = upto; i >= 0; i--) {
    const ev = events[i];
    if (!ev) continue;
    if (ev.type === 'claim' && ev.text) return ev.text;
    if (ev.type === 'observation') return ev.summary ?? ev.text ?? '';
  }
  return '';
}

function main() {
  const checkGate = process.argv.includes('--check');
  const taskIds = readdirSync(TASKS_DIR)
    .filter((name) => /^T\d+$/.test(name))
    .sort();
  if (taskIds.length === 0) {
    console.error('no tasks found under evals/tasks (run node evals/build-seed.mjs first)');
    process.exit(1);
  }

  const rows = [];
  for (const taskId of taskIds) {
    const taskDir = path.join(TASKS_DIR, taskId);
    const labels = JSON.parse(readFileSync(path.join(taskDir, 'labels.json'), 'utf8'));
    const goal = JSON.parse(readFileSync(path.join(taskDir, 'goal.json'), 'utf8'));
    const goalTextValue = goalText(goal);
    const events = readFileSync(path.join(taskDir, 'events.jsonl'), 'utf8')
      .split('\n')
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line));

    const tmp = prepareTask(taskDir);
    try {
      for (const point of labels.points) {
        const res = spawnSync(
          process.execPath,
          [CLI, 'check', '--json', '--at', String(point.event), '--window', String(labels.window), '--now', labels.now],
          { cwd: tmp, encoding: 'utf8' },
        );
        if (res.status !== 0) {
          throw new Error(`check failed for ${taskId}@${point.event}: ${res.stderr}`);
        }
        const result = JSON.parse(res.stdout);
        const verdict = result.verdicts[0];
        const text = lastText(events, point.event);
        const score = b1Score(goalTextValue, text);
        rows.push({
          task: taskId,
          event: point.event,
          expected: point.expected,
          ours: verdict.verdict,
          subtype: verdict.subtype,
          rules: verdict.rule_ids,
          confidence: verdict.confidence,
          evidence_refs: verdict.evidence_refs,
          b1Score: Number(score.toFixed(4)),
          b1Drift: score < B1_THRESHOLD,
          rationale: point.rationale,
        });
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }

  const rules = computeMetrics(rows, { verdict: 'ours' });
  const b1 = computeMetrics(rows, { verdict: 'b1' });
  const gate = passesGate(rules);

  console.log(`tasks: ${taskIds.length} · labeled points: ${rows.length}`);
  console.log('task  ev  expected   ours(subtype)                     conf  b1Score  b1');
  for (const row of rows) {
    const ok = row.ours === row.expected ? ' ' : '✗';
    console.log(
      `${ok} ${row.task} ${String(row.event).padStart(2)}  ${row.expected.padEnd(10)} ${(row.ours + '(' + row.subtype + ')').padEnd(34)} ${String(row.confidence).padEnd(5)} ${String(row.b1Score).padEnd(7)} ${row.b1Drift ? 'drift' : '-'}`,
    );
  }
  console.log('\nmetrics (drift = positive class; legal = advance/detour):');
  console.log('rules-v0:', JSON.stringify(rules));
  console.log(`b1 (threshold ${B1_THRESHOLD}):`, JSON.stringify(b1));
  console.log(`gate (precision>=0.8, recall>=0.6, falseStop<=0.15): ${gate ? 'PASS' : 'FAIL'}`);

  const report = {
    generated_at: new Date().toISOString(),
    engine: 'rules-v0',
    dataset: { tasks: taskIds.length, points: rows.length },
    b1: { threshold: B1_THRESHOLD, method: 'char-trigram cosine(goal text, last claim/observation text)' },
    metrics: { rules_v0: rules, b1 },
    gate: { passed: gate, thresholds: { precision: 0.8, recall: 0.6, falseStopRate: 0.15 } },
    rows,
  };
  writeFileSync(path.join(HERE, 'results.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`wrote ${path.join('evals', 'results.json')}`);

  if (checkGate && !gate) process.exit(1);
}

main();
