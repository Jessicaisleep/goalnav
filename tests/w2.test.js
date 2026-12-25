import test from 'node:test';
import assert from 'node:assert/strict';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { EventSchema, parseEvent } from '../src/schema/event.js';
import { appendEvent, readEvents, writeJsonAtomic } from '../src/core/store.js';
import { computeState, computeDrift } from '../src/core/state.js';
import { replayState } from '../src/core/replay.js';
import { verifyEvidence, runTestCommand } from '../src/core/evidence.js';
import { renderHtml } from '../src/view/render.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'src', 'cli.js');
const DEMO = path.join(ROOT, 'examples', 'demo-cli-json');
const GOAL = path.join(DEMO, 'goal.json');
const PLAN = path.join(DEMO, 'plan.v1.json');
const FIXTURE = path.join(ROOT, 'examples', 'w2-fixture');
const NOW = '2026-12-25T10:00:00.000Z';

function tempProject() {
  return mkdtempSync(path.join(tmpdir(), 'goalnav-w2-'));
}

function cli(args, cwd) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
}

function initDemo(cwd) {
  assert.equal(cli(['init', '--file', GOAL, '--now', NOW], cwd).status, 0);
  assert.equal(cli(['plan', 'import', PLAN], cwd).status, 0);
  assert.equal(cli(['approve', '--now', NOW], cwd).status, 0);
}

const goal = {
  id: 'g',
  statement: 'demo',
  success_criteria: [
    { id: 'sc1', text: 'core done', required: true },
    { id: 'sc2', text: 'optional', required: false },
  ],
  constraints: [],
};
const plan = {
  version: 1,
  goal_id: 'g',
  nodes: [
    { id: 'start', kind: 'start', title: 'Start', criteria: [] },
    { id: 'n1', kind: 'step', title: 'One', criteria: ['sc1'] },
    { id: 'n2', kind: 'step', title: 'Two', criteria: ['sc2'] },
    { id: 'goal', kind: 'goal', title: 'Goal', criteria: [] },
  ],
  edges: [
    { from: 'start', to: 'n1' },
    { from: 'n1', to: 'n2' },
    { from: 'n2', to: 'goal' },
  ],
  routes: [],
};

test('schema: observation v1 shape defaults kind/actor and accepts data', () => {
  const res = parseEvent({ type: 'observation', node: 'n1', summary: '读代码', data: { step: 1 } });
  assert.equal(res.success, true);
  assert.equal(res.data.kind, 'note');
  assert.equal(res.data.actor, 'agent');
  assert.deepEqual(res.data.data, { step: 1 });
});

test('schema: observation requires summary (or W1 text alias)', () => {
  assert.equal(parseEvent({ type: 'observation', node: 'n1' }).success, false);
  assert.equal(parseEvent({ type: 'observation', node: 'n1', text: 'legacy' }).success, true);
  assert.equal(parseEvent({ type: 'observation', node: 'n1', summary: 'x', extra: 1 }).success, false);
});

test('schema: anchor / plan.approve / goal.update validate actor and required fields', () => {
  assert.equal(parseEvent({ type: 'anchor', node: 'n1', commit: 'a'.repeat(40) }).success, true);
  assert.equal(parseEvent({ type: 'anchor', node: 'n1' }).success, false);
  assert.equal(parseEvent({ type: 'plan.approve', version: 1, sha256: 'a'.repeat(64) }).success, true);
  assert.equal(
    parseEvent({ type: 'plan.approve', version: 1, sha256: 'a'.repeat(64), actor: 'agent' }).success,
    false,
  );
  assert.equal(parseEvent({ type: 'goal.update', sha256: 'a'.repeat(64), actor: 'agent' }).success, false);
  assert.equal(parseEvent({ type: 'goal.update', sha256: 'a'.repeat(64), actor: 'system' }).success, false);
  assert.equal(parseEvent({ type: 'goal.update', sha256: 'a'.repeat(64) }).success, true);
});

test('schema: optional event id is accepted on events', () => {
  const claim = EventSchema.safeParse({
    type: 'claim',
    id: 'e-1',
    node: 'n1',
    text: 'done',
    evidence: [],
  });
  assert.equal(claim.success, true);
  assert.equal(claim.data.id, 'e-1');
});

test('store: appendEvent dedupes by event id and keeps append order', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'goalnav-store-'));
  const first = appendEvent(root, { type: 'observation', id: 'o-1', kind: 'note', summary: 'first', ts: NOW });
  const second = appendEvent(root, { type: 'observation', id: 'o-1', kind: 'note', summary: 'changed', ts: NOW });
  appendEvent(root, { type: 'observation', id: 'o-2', kind: 'note', summary: 'second', ts: NOW });
  assert.equal(second.summary, 'first');
  assert.equal(first.id, 'o-1');
  const events = readEvents(root);
  assert.equal(events.length, 2);
  assert.deepEqual(events.map((e) => e.summary), ['first', 'second']);
  rmSync(root, { recursive: true, force: true });
});

test('state: in-plan observation wakes the node but never satisfies it or covers criteria', () => {
  const state = computeState({
    goal,
    plan,
    events: [
      { type: 'observation', ts: NOW, node: 'n1', kind: 'reading', summary: '看 README', data: { file: 'README.md' } },
    ],
    cwd: ROOT,
    now: NOW,
  });
  assert.equal(state.nodes.n1, 'active');
  assert.equal(state.claims.length, 0);
  assert.equal(state.goal.criteria.sc1.covered, false);
  assert.equal(state.observations.length, 1);
  assert.equal(state.observations[0].kind, 'reading');
  assert.equal(state.observations[0].summary, '看 README');
  assert.equal(state.offplan_counts.total, 0);
});

test('state: observation without node or with unknown node is off-plan, counted separately', () => {
  const state = computeState({
    goal,
    plan,
    events: [
      { type: 'observation', ts: NOW, kind: 'note', summary: 'no node here' },
      { type: 'observation', ts: NOW, node: 'nX', kind: 'note', summary: 'unknown node' },
    ],
    cwd: ROOT,
    now: NOW,
  });
  assert.equal(state.offplan.length, 2);
  assert.equal(state.offplan_counts.observation, 2);
  assert.equal(state.offplan_counts.claim, 0);
  assert.equal(state.offplan_counts.anchor, 0);
  assert.equal(state.offplan_counts.total, 2);
  assert.equal(state.counts.total, 4);
  assert.equal(state.nodes.n1, 'pending');
  assert.equal(state.nodes.nX, undefined);
  assert.equal(computeDrift(state).length, 2);
});

test('state: anchor activates its node and unknown-node anchors are off-plan', () => {
  const state = computeState({
    goal,
    plan,
    events: [
      { type: 'anchor', ts: NOW, node: 'n2', commit: 'b'.repeat(40), note: 'wip' },
      { type: 'anchor', ts: NOW, node: 'nX', commit: 'c'.repeat(40) },
    ],
    cwd: ROOT,
    now: NOW,
  });
  assert.equal(state.nodes.n2, 'active');
  assert.equal(state.anchors.length, 1);
  assert.equal(state.anchors[0].commit, 'b'.repeat(40));
  assert.equal(state.offplan_counts.anchor, 1);
  assert.equal(state.offplan[0].type, 'anchor');
  assert.match(computeDrift(state)[0], /off-plan anchor .* unknown node "nX"/);
});

test('state: plan.approve is accepted only when it matches the imported sha256', () => {
  const sha = 'a'.repeat(64);
  const base = [
    { type: 'plan.import', ts: NOW, version: 1, sha256: sha },
    { type: 'plan.approve', ts: NOW, version: 1, sha256: 'b'.repeat(64), actor: 'human' },
  ];
  const wrong = computeState({ goal, plan, events: base, cwd: ROOT, now: NOW });
  assert.equal(wrong.plan_approved, null);
  const good = computeState({
    goal,
    plan,
    events: [
      { type: 'plan.import', ts: NOW, version: 1, sha256: sha },
      { type: 'plan.approve', ts: NOW, version: 1, sha256: sha, actor: 'human' },
    ],
    cwd: ROOT,
    now: NOW,
  });
  assert.equal(good.plan_approved.version, 1);
  assert.equal(good.plan_approved.sha256, sha);
});

test('state: invalid goal.update from a non-human is reported and not applied', () => {
  const state = computeState({
    goal,
    plan,
    events: [{ type: 'goal.update', ts: NOW, sha256: 'a'.repeat(64), actor: 'agent' }],
    cwd: ROOT,
    now: NOW,
  });
  assert.equal(state.warnings.length, 1);
  assert.equal(state.warnings[0].code, 'invalid-event');
  assert.equal(state.warnings[0].path, 'events.0');
});

test('CLI observe: known node wakes up, unknown node is off-plan, events are valid v1', () => {
  const cwd = tempProject();
  initDemo(cwd);
  const known = cli(['observe', '--node', 'n1', '--kind', 'reading', '--summary', '读入口文件', '--now', NOW], cwd);
  assert.equal(known.status, 0, known.stderr);
  assert.match(known.stdout, /observation on node "n1": active/);
  const off = cli(['observe', '--kind', 'scratch', '--summary', '顺手记一笔', '--now', NOW], cwd);
  assert.equal(off.status, 0, off.stderr);
  assert.match(off.stdout, /off-plan/);
  const events = readEvents(path.join(cwd, '.goalnav'));
  assert.deepEqual(events.map((e) => e.type), ['goal.update', 'plan.import', 'plan.approve', 'observation', 'observation']);
  assert.equal(events[3].kind, 'reading');
  assert.equal(events[3].summary, '读入口文件');
  const state = JSON.parse(cli(['status', '--json', '--now', NOW], cwd).stdout);
  assert.equal(state.nodes.n1, 'active');
  assert.equal(state.offplan_counts.observation, 1);
  assert.equal(state.offplan.length, 1);
});

test('CLI observe: rejects missing summary, bad JSON data and invalid actor without touching the log', () => {
  const cwd = tempProject();
  initDemo(cwd);
  const before = readEvents(path.join(cwd, '.goalnav')).length;
  assert.equal(cli(['observe', '--kind', 'note'], cwd).status, 1);
  assert.equal(cli(['observe', '--kind', 'note', '--summary', 'x', '--data', '{bad'], cwd).status, 2);
  assert.equal(cli(['observe', '--kind', 'note', '--summary', 'x', '--data', '[1]'], cwd).status, 2);
  assert.equal(cli(['observe', '--kind', 'note', '--summary', 'x', '--actor', 'robot'], cwd).status, 2);
  assert.equal(readEvents(path.join(cwd, '.goalnav')).length, before);
});

test('CLI observe: --id makes repeated observation idempotent', () => {
  const cwd = tempProject();
  initDemo(cwd);
  const args = ['observe', '--node', 'n1', '--kind', 'note', '--summary', 'once', '--id', 'obs-1', '--now', NOW];
  assert.equal(cli(args, cwd).status, 0);
  assert.equal(cli(args, cwd).status, 0);
  const events = readEvents(path.join(cwd, '.goalnav'));
  assert.equal(events.filter((e) => e.type === 'observation').length, 1);
});

test('CLI anchor: normalizes HEAD to a full sha and rejects unknown commits', () => {
  const cwd = tempProject();
  initDemo(cwd);
  assert.equal(spawnSync('git', ['init', '-q'], { cwd }).status, 0);
  writeFileSync(path.join(cwd, 'a.txt'), 'hello\n');
  assert.equal(spawnSync('git', ['add', '-A'], { cwd }).status, 0);
  assert.equal(
    spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init'], { cwd }).status,
    0,
  );
  const ok = cli(['anchor', '--node', 'n2', '--commit', 'HEAD', '--note', 'wip', '--now', NOW], cwd);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /anchor on node "n2" @ [0-9a-f]{12}: active/);
  const events = readEvents(path.join(cwd, '.goalnav'));
  const anchor = events.find((e) => e.type === 'anchor');
  assert.match(anchor.commit, /^[0-9a-f]{40}$/);
  const bad = cli(['anchor', '--node', 'n2', '--commit', 'deadbeefdeadbeef'], cwd);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /unknown git commit/);
});

test('CLI approve: records a human approval bound to the imported plan sha and is idempotent', () => {
  const cwd = tempProject();
  assert.equal(cli(['init', '--file', GOAL, '--now', NOW], cwd).status, 0);
  assert.equal(cli(['plan', 'import', PLAN], cwd).status, 0);
  const res = cli(['approve', '--now', NOW], cwd);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /approved plan v1/);
  const again = cli(['approve', '--now', NOW], cwd);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /already approved/);
  const events = readEvents(path.join(cwd, '.goalnav'));
  const approvals = events.filter((e) => e.type === 'plan.approve');
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0].actor, 'human');
  const importSha = events.find((e) => e.type === 'plan.import').sha256;
  assert.equal(approvals[0].sha256, importSha);
  const state = JSON.parse(cli(['status', '--json', '--now', NOW], cwd).stdout);
  assert.equal(state.plan_approved.version, 1);
});

test('evidence: rerun result upgrades exit-0 test evidence to verified, non-zero to invalid', () => {
  const cwd = tempProject();
  const out = runTestCommand('node -e "process.exit(0)"', cwd);
  assert.equal(out.exit, 0);
  const ok = verifyEvidence(
    { kind: 'test', cmd: 'node -e "process.exit(0)"', exit: 0 },
    cwd,
    { rerun: { exit: 0 } },
  );
  assert.equal(ok.status, 'verified');
  assert.equal(ok.rechecked, true);
  const fail = verifyEvidence(
    { kind: 'test', cmd: 'node -e "process.exit(3)"', exit: 0 },
    cwd,
    { rerun: { exit: 3 } },
  );
  assert.equal(fail.status, 'invalid');
  assert.equal(verifyEvidence({ kind: 'test', cmd: 'x', exit: 0 }, cwd).status, 'recorded');
});

test('CLI verify --rerun: runs test cmds and prints recheck, keeping state.json as the pure projection', () => {
  const cwd = tempProject();
  initDemo(cwd);
  const claim = cli([
    'claim', '--node', 'n1', '--text', '测试通过',
    '--evidence', JSON.stringify({ kind: 'test', cmd: 'node -e "process.exit(0)"', exit: 0 }),
    '--now', NOW,
  ], cwd);
  assert.equal(claim.status, 0, claim.stderr);
  assert.match(claim.stdout, /linked/);
  const verify = cli(['verify', '--rerun', '--now', NOW], cwd);
  assert.equal(verify.status, 0, verify.stderr);
  assert.match(verify.stdout, /recheck: 1\/1 test command\(s\) passed/);
  assert.match(verify.stdout, /claims: 1 \(1 verified\)/);
  const state = JSON.parse(cli(['status', '--json', '--now', NOW], cwd).stdout);
  assert.equal(state.claims[0].status, 'linked');
  assert.equal(state.claims[0].evidence[0].status, 'recorded');
});

test('CLI verify --rerun --strict: failing test command is reported and exits 4', () => {
  const cwd = tempProject();
  initDemo(cwd);
  assert.equal(
    cli([
      'claim', '--node', 'n2', '--text', '测试通过',
      '--evidence', JSON.stringify({ kind: 'test', cmd: 'node -e "process.exit(3)"', exit: 0 }),
      '--now', NOW,
    ], cwd).status,
    0,
  );
  const verify = cli(['verify', '--rerun', '--strict', '--now', NOW], cwd);
  assert.equal(verify.status, 4);
  assert.match(verify.stdout, /recheck: 0\/1 test command\(s\) passed/);
  assert.match(verify.stdout, /re-executed exit 3/);
});

test('replay: 8-node fixture at the 4th node equals the captured state and is repeatable', () => {
  const cwd = tempProject();
  const nav = path.join(cwd, '.goalnav');
  mkdirSync(nav, { recursive: true });
  copyFileSync(path.join(FIXTURE, 'goal.json'), path.join(nav, 'goal.json'));
  copyFileSync(path.join(FIXTURE, 'plan.json'), path.join(nav, 'plan.v1.json'));
  copyFileSync(path.join(FIXTURE, 'events.jsonl'), path.join(nav, 'events.jsonl'));
  cpSync(path.join(FIXTURE, 'work'), path.join(cwd, 'work'), { recursive: true });
  const manifest = JSON.parse(readFileSync(path.join(FIXTURE, 'manifest.json'), 'utf8'));
  const expected = readFileSync(path.join(FIXTURE, 'expected-state.json'), 'utf8');
  const one = cli(['replay', '--at', String(manifest.at), '--json', '--now', manifest.now], cwd);
  assert.equal(one.status, 0, one.stderr);
  const two = cli(['replay', '--at', String(manifest.at), '--json', '--now', manifest.now], cwd);
  assert.equal(two.status, 0, two.stderr);
  assert.equal(one.stdout, two.stdout);
  assert.deepEqual(JSON.parse(one.stdout), JSON.parse(expected));
  const full = JSON.parse(cli(['status', '--json', '--now', manifest.now], cwd).stdout);
  assert.equal(full.plan_version, 1);
  assert.equal(full.counts.total, 8);
  assert.equal(full.nodes.n4, 'done');
  assert.equal(full.nodes.n5, 'done');
  assert.equal(JSON.parse(one.stdout).nodes.n5, 'pending');
});

test('replay: uses the plan version imported in the prefix and rejects bad indexes', () => {
  const cwd = tempProject();
  initDemo(cwd);
  cli(['claim', '--node', 'n1', '--text', '无证据声明', '--now', NOW], cwd);
  const plan2 = JSON.parse(readFileSync(PLAN, 'utf8'));
  plan2.version = 2; // import assigns next version anyway
  plan2.nodes[1].title = '读代码（修订）';
  writeFileSync(path.join(cwd, 'plan2.json'), `${JSON.stringify(plan2, null, 2)}\n`);
  assert.equal(cli(['plan', 'import', 'plan2.json'], cwd).status, 0);
  const events = readEvents(path.join(cwd, '.goalnav'));
  assert.equal(events.length, 5);
  const atClaim = JSON.parse(cli(['replay', '--at', '3', '--json', '--now', NOW], cwd).stdout);
  assert.equal(atClaim.plan_version, 1);
  const v1Title = JSON.parse(readFileSync(PLAN, 'utf8')).nodes[1].title;
  assert.equal(atClaim.plan.nodes[1].title, v1Title);
  assert.match(atClaim.plan.nodes[1].title, /^读代码/);
  assert.notEqual(atClaim.plan.nodes[1].title, '读代码（修订）');
  const latest = JSON.parse(cli(['replay', '--at', '4', '--json', '--now', NOW], cwd).stdout);
  assert.equal(latest.plan_version, 2);
  assert.equal(cli(['replay', '--at', '99'], cwd).status, 1);
  assert.equal(cli(['replay', '--at', '-1'], cwd).status, 1);
  assert.equal(cli(['replay'], cwd).status, 1);
});

test('status: two derives with a fixed --now produce byte-identical state.json', () => {
  const cwd = tempProject();
  initDemo(cwd);
  cli(['observe', '--node', 'n1', '--kind', 'reading', '--summary', '看文件', '--now', NOW], cwd);
  cli(['claim', '--node', 'n2', '--text', '完成', '--now', NOW], cwd);
  assert.equal(cli(['status', '--json', '--now', NOW], cwd).status, 0);
  const first = readFileSync(path.join(cwd, '.goalnav', 'state.json'), 'utf8');
  assert.equal(cli(['status', '--json', '--now', NOW], cwd).status, 0);
  const second = readFileSync(path.join(cwd, '.goalnav', 'state.json'), 'utf8');
  assert.equal(first, second);
  assert.ok(first.endsWith('\n'));
});

test('unverified claim keeps node active and covers no criterion; stale file marks claim and node stale', () => {
  const cwd = tempProject();
  initDemo(cwd);
  cli(['claim', '--node', 'n1', '--text', '没证据', '--now', NOW], cwd);
  let state = JSON.parse(cli(['status', '--json', '--now', NOW], cwd).stdout);
  assert.equal(state.claims[0].status, 'unverified');
  assert.equal(state.nodes.n1, 'active');
  assert.equal(state.goal.criteria.sc1.covered, false);

  const cwd2 = tempProject();
  initDemo(cwd2);
  writeFileSync(path.join(cwd2, 'work.txt'), 'v1\n');
  cli(['claim', '--node', 'n1', '--text', '有证据', '--evidence', JSON.stringify({ kind: 'file', path: 'work.txt' }), '--now', NOW], cwd2);
  state = JSON.parse(cli(['status', '--json', '--now', NOW], cwd2).stdout);
  assert.equal(state.nodes.n1, 'done');
  writeFileSync(path.join(cwd2, 'work.txt'), 'v2\n');
  state = JSON.parse(cli(['status', '--json', '--now', NOW], cwd2).stdout);
  assert.equal(state.claims[0].status, 'stale');
  assert.equal(state.nodes.n1, 'stale');
  assert.equal(cli(['verify', '--strict', '--now', NOW], cwd2).status, 4);
});

test('off-plan events never enter route nodes and are counted separately', () => {
  const cwd = tempProject();
  initDemo(cwd);
  cli(['observe', '--kind', 'note', '--summary', '游离观察一', '--now', NOW], cwd);
  cli(['observe', '--node', 'nX', '--kind', 'note', '--summary', '游离观察二', '--now', NOW], cwd);
  // `claim` refuses unknown nodes; off-plan claims are events written by
  // other agents/tools straight into events.jsonl — derive must collect them.
  appendEvent(path.join(cwd, '.goalnav'), {
    type: 'claim',
    ts: NOW,
    node: 'nX',
    text: '游离声明',
    evidence: [],
  });
  const state = JSON.parse(cli(['status', '--json', '--now', NOW], cwd).stdout);
  assert.equal(state.offplan.length, 3);
  assert.deepEqual(state.offplan_counts, { total: 3, claim: 1, observation: 2, anchor: 0 });
  assert.equal(state.claims.length, 1);
  assert.equal(state.claims[0].node, 'nX');
  const offClaim = state.offplan.find((entry) => entry.type === 'claim');
  assert.equal(offClaim.status, 'unverified');
  assert.equal(state.nodes.nX, undefined);
  for (const [id, node] of Object.entries(state.nodes)) {
    if (id === 'start') continue;
    assert.notEqual(node, 'done');
  }
  assert.equal(state.counts.done, 1); // start only
  const text = cli(['status', '--now', NOW], cwd).stdout;
  assert.match(text, /Off-plan: 3 event\(s\) \(claim 1, observation 2, anchor 0\)/);
});

test('view: payload carries observations/anchors and live mode embeds the /version poller', () => {
  const state = computeState({
    goal,
    plan,
    events: [
      { type: 'observation', ts: NOW, node: 'n1', kind: 'reading', summary: '看 README' },
      { type: 'anchor', ts: NOW, node: 'n2', commit: 'd'.repeat(40), note: 'wip' },
    ],
    cwd: ROOT,
    now: NOW,
  });
  const offline = renderHtml(state);
  assert.equal(offline.includes('/version'), false);
  const live = renderHtml(state, { live: true });
  assert.match(live, /\/version/);
  assert.match(live, /setInterval/);
  assert.match(live, /document\.hidden/);
  const m = /<script id="data" type="application\/json">([\s\S]*?)<\/script>/.exec(live);
  const payload = JSON.parse(m[1]);
  const n1 = payload.nodes.find((n) => n.id === 'n1');
  const n2 = payload.nodes.find((n) => n.id === 'n2');
  assert.equal(n1.observations.length, 1);
  assert.equal(n1.observations[0].summary, '看 README');
  assert.equal(n2.anchors.length, 1);
  assert.equal(n2.anchors[0].commit, 'd'.repeat(40));
});
