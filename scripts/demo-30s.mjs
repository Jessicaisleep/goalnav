// 30-second demo: init -> plan import -> evidence-bound claim -> verify --rerun
// -> predict/outcome -> check -> open (offline HTML) -> report.
// Run: node scripts/demo-30s.mjs [--out <dir>]
// Default runs in a temp directory; --out copies the whole project (including
// .goalnav, view.html, report.md, transcript.txt) to <dir> for inspection.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const CLI = path.join(REPO, 'src/cli.js');
const outIdx = process.argv.indexOf('--out');
const outDir = outIdx >= 0 ? path.resolve(process.argv[outIdx + 1]) : null;

const started = performance.now();
const transcript = [];
function log(line) {
  transcript.push(line);
  console.log(line);
}
function run(label, args) {
  const t0 = performance.now();
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
  if (r.status !== 0) {
    console.error(r.stdout);
    console.error(r.stderr);
    throw new Error(`step failed (${label}): exit ${r.status}`);
  }
  log(`[${((performance.now() - started) / 1000).toFixed(1)}s] ${label}`);
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (out) log(out.split(/\r?\n/).map((l) => `    ${l}`).join('\n'));
}

const root = mkdtempSync(path.join(os.tmpdir(), 'goalnav-demo30-'));
writeFileSync(
  path.join(root, 'goal.json'),
  `${JSON.stringify(
    {
      id: 'g-demo30',
      statement: '给 logtool CLI 增加 --format json 输出并补回归测试',
      success_criteria: [
        { id: 'sc1', text: '--format json 可用且输出合法 JSON', required: true },
        { id: 'sc2', text: '现有测试全部通过', required: true },
      ],
      constraints: [{ id: 'c1', text: '不修改文本输出格式' }],
    },
    null,
    2,
  )}\n`,
);
writeFileSync(
  path.join(root, 'plan.v1.json'),
  `${JSON.stringify(
    {
      version: 1,
      goal_id: 'g-demo30',
      nodes: [
        { id: 'start', kind: 'start', title: '开始', criteria: [] },
        { id: 'n1', kind: 'step', title: '实现 --format json', criteria: ['sc1'] },
        { id: 'n2', kind: 'step', title: '补回归测试', criteria: ['sc2'] },
        { id: 'goal', kind: 'goal', title: '目标达成', criteria: [] },
      ],
      edges: [
        { from: 'start', to: 'n1' },
        { from: 'n1', to: 'n2' },
        { from: 'n2', to: 'goal' },
      ],
      routes: [{ id: 'main', name: '主线', node_ids: ['start', 'n1', 'n2', 'goal'] }],
    },
    null,
    2,
  )}\n`,
);
mkdirSync(path.join(root, 'work'), { recursive: true });
writeFileSync(
  path.join(root, 'work', 'logtool.js'),
  `export function formatLine(level, msg) {\n  return \`\${level}: \${msg}\`;\n}\n\nexport function formatJson(level, msg) {\n  return JSON.stringify({ level, msg });\n}\n`,
);
writeFileSync(
  path.join(root, 'work', 'logtool-check.mjs'),
  `import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { formatJson, formatLine } from './logtool.js';\n\ntest('text output unchanged', () => {\n  assert.equal(formatLine('info', 'hi'), 'info: hi');\n});\n\ntest('json output is valid JSON', () => {\n  assert.deepEqual(JSON.parse(formatJson('info', 'hi')), { level: 'info', msg: 'hi' });\n});\n`,
);

log('GoalNav 30-second demo (temp dir: ' + root + ')');
run('init goal', ['init', '--file', 'goal.json']);
run('plan import', ['plan', 'import', 'plan.v1.json']);
run('claim n1 (file evidence)', [
  'claim',
  '--node', 'n1',
  '--text', '已实现 --format json 输出',
  '--evidence', JSON.stringify({ kind: 'file', path: 'work/logtool.js' }),
  '--id', 'c1',
]);
run('verify', ['verify']);
run('claim n2 (test + file evidence)', [
  'claim',
  '--node', 'n2',
  '--text', '回归测试通过（新增 2 个用例）',
  '--evidence', JSON.stringify({ kind: 'test', cmd: 'node --test work/logtool-check.mjs', exit: 0 }),
  '--evidence', JSON.stringify({ kind: 'file', path: 'work/logtool-check.mjs' }),
  '--id', 'c2',
]);
run('verify --rerun (re-executes test cmd)', ['verify', '--rerun']);
run('predict route main p=0.9', ['predict', '--route', 'main', '--p', '0.9', '--note', 'JSON 输出与回归测试']);
run('outcome success=true', ['outcome', '--route', 'main', '--success', 'true']);
run('check direction', ['check', '--json']);
run('status', ['status']);
run('open offline view', ['open', '--no-open', '--out', 'view.html']);
run('report markdown', ['report', '--out', 'report.md']);
run('calibrate', ['calibrate', '--json']);

const elapsed = (performance.now() - started) / 1000;
log(`done in ${elapsed.toFixed(1)}s — view: ${path.join(root, 'view.html')}; report: ${path.join(root, 'report.md')}`);
writeFileSync(path.join(root, 'transcript.txt'), `${transcript.join('\n')}\n`);

if (outDir) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  cpSync(root, outDir, { recursive: true });
  log(`copied project to ${outDir}`);
}
if (elapsed > 30) {
  console.error(`demo exceeded 30s budget: ${elapsed.toFixed(1)}s`);
  process.exit(1);
}
rmSync(root, { recursive: true, force: true });
