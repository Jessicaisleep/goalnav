import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { replayState } from '../src/core/replay.js';
import { buildReportData, buildVerdictTimeline, formatReportMarkdown } from '../src/core/report.js';
import {
  EXPORT_SCHEMA,
  buildJsonlExport,
  buildJsonlRecords,
  buildOtelExport,
  formatJsonl,
  formatOtelJson,
} from '../src/core/export.js';
import { renderHtml } from '../src/view/render.js';
import { computeState } from '../src/core/state.js';
import { readEvents, readGoal, readPlanVersion } from '../src/core/store.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'src', 'cli.js');
const DEMO = path.join(ROOT, 'examples', 'w6-replan-demo');
const NOW = '2026-12-25T14:00:00.000Z';

/** Assemble examples/w6-replan-demo into a temp project with .goalnav/. */
function assembleDemo() {
  const dir = mkdtempSync(path.join(tmpdir(), 'goalnav-w7-'));
  const project = path.join(dir, 'project');
  const gn = path.join(project, '.goalnav');
  mkdirSync(gn, { recursive: true });
  for (const f of ['goal.json', 'plan.v1.json', 'plan.v2.json', 'events.jsonl']) {
    copyFileSync(path.join(DEMO, f), path.join(gn, f));
  }
  cpSync(path.join(DEMO, 'work'), path.join(project, 'work'), { recursive: true });
  return { dir, project, root: gn };
}

function cli(args, cwd) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
}

// -------------------------------------------------------------- replay ------

test('replay at every event index equals the state derived from that prefix (W7 acceptance)', () => {
  const { project, root } = assembleDemo();
  const goal = readGoal(root);
  const events = readEvents(root);
  assert.equal(events.length, 15);
  for (let k = 0; k < events.length; k++) {
    const state = replayState({ root, cwd: project, at: k, now: NOW });
    const prefix = events.slice(0, k + 1);
    let version = null;
    for (const ev of prefix) {
      if ((ev.type === 'plan.import' || ev.type === 'replan') && Number.isInteger(ev.version)) version = ev.version;
    }
    const plan = version === null ? null : readPlanVersion(root, version);
    const direct = computeState({ goal, plan, events: prefix, cwd: project, now: NOW });
    assert.deepEqual(state, direct, `state mismatch at event ${k}`);
    assert.equal(state.generated_at, NOW);
  }
  // deterministic repeat + stale state at prefix 3
  const a = replayState({ root, cwd: project, at: 2, now: NOW });
  const b = replayState({ root, cwd: project, at: 2, now: NOW });
  assert.deepEqual(a, b);
  assert.equal(a.plan_version, 1);
  assert.equal(a.replan_history.length, 0);
  const at14 = replayState({ root, cwd: project, at: 14, now: NOW });
  assert.equal(at14.plan_version, 2);
  assert.equal(at14.replan_history.length, 1);
});

test('replay rejects out-of-range and non-integer indexes', () => {
  const { project, root } = assembleDemo();
  assert.throws(() => replayState({ root, cwd: project, at: -1, now: NOW }), RangeError);
  assert.throws(() => replayState({ root, cwd: project, at: 15, now: NOW }), RangeError);
  assert.throws(() => replayState({ root, cwd: project, at: 1.5, now: NOW }), RangeError);
});

// -------------------------------------------------------------- report ------

test('buildVerdictTimeline / buildReportData follow the prefix and stay deterministic', () => {
  const { project, root } = assembleDemo();
  const timeline = buildVerdictTimeline({ root, cwd: project, now: NOW, at: 3 });
  assert.equal(timeline.length, 4);
  assert.deepEqual(timeline.map((t) => t.index), [0, 1, 2, 3]);
  assert.equal(timeline[3].event_type, 'replan');
  assert.equal(timeline[3].verdict, 'detour');
  assert.equal(timeline[3].subtype, 'replan');
  for (const t of timeline) {
    assert.ok(Array.isArray(t.rule_ids));
    assert.ok(t.attribution && typeof t.attribution.level === 'string');
  }
  const data = buildReportData({ root, cwd: project, now: NOW, at: 14 });
  assert.equal(data.at, 14);
  assert.equal(data.event_count, 15);
  assert.equal(data.plan_version, 2);
  assert.equal(data.verdict_timeline.length, 15);
  assert.equal(data.calibration.n_pairs, 5);
  assert.ok(Math.abs(data.calibration.brier - 0.092) < 1e-9);
  assert.ok(data.risks.some((r) => r.kind === 'direction'));
  assert.deepEqual(buildReportData({ root, cwd: project, now: NOW, at: 14 }), data);
  const early = buildReportData({ root, cwd: project, now: NOW, at: 2 });
  assert.equal(early.plan_version, 1);
  assert.equal(early.event_count, 3);
});

test('formatReportMarkdown has goal, coverage, timeline, calibration and risk sections', () => {
  const { project, root } = assembleDemo();
  const data = buildReportData({ root, cwd: project, now: NOW });
  const md = formatReportMarkdown(data);
  assert.match(md, /^# GoalNav 报告 — /);
  for (const heading of ['## 目标契约', '## 进度', '## 判定时间线', '## 证据', '## 预测与校准']) {
    assert.ok(md.includes(heading), `missing heading ${heading}`);
  }
  assert.ok(md.includes('Brier'));
  assert.ok(md.includes('detour'));
  assert.ok(md.includes('replan'));
  // no raw markdown table break from pipes in goal text
  const piped = structuredClone(data);
  piped.goal.statement = 'a | b';
  const md2 = formatReportMarkdown(piped);
  assert.ok(md2.includes('a \\| b'));
});

// -------------------------------------------------------------- export ------

test('JSONL export: record sequence, schema, prefix plan versions, deterministic and valid lines', () => {
  const { project, root } = assembleDemo();
  const records = buildJsonlRecords({ root, cwd: project, now: NOW });
  assert.equal(records[0].record, 'header');
  assert.equal(records[0].schema, EXPORT_SCHEMA);
  assert.equal(records[0].goal_id, 'g-w6-replan');
  assert.equal(records[0].at, 14);
  assert.equal(records[0].event_count, 15);
  assert.equal(records[1].record, 'goal');
  assert.deepEqual(records.filter((r) => r.record === 'plan').map((r) => r.version), [1, 2]);
  const events = records.filter((r) => r.record === 'event');
  assert.equal(events.length, 15);
  assert.deepEqual(events.map((e) => e.index), Array.from({ length: 15 }, (_, i) => i));
  const last = records.at(-1);
  assert.equal(last.record, 'state');
  assert.equal(last.state.plan_version, 2);
  const text = formatJsonl(records);
  assert.ok(text.endsWith('\n'));
  assert.equal(text.trim().split('\n').length, records.length);
  for (const line of text.trim().split('\n')) JSON.parse(line);
  assert.equal(buildJsonlExport({ root, cwd: project, now: NOW }), text);
  // early prefix has only v1 and fewer events
  const early = buildJsonlRecords({ root, cwd: project, now: NOW, at: 2 });
  assert.deepEqual(early.filter((r) => r.record === 'plan').map((r) => r.version), [1]);
  assert.equal(early.filter((r) => r.record === 'event').length, 3);
  assert.equal(early.at(-1).state.plan_version, 1);
});

test('OTLP export: resource/scope shape, root + per-event spans, deterministic trace ids', () => {
  const { project, root } = assembleDemo();
  const otlp = buildOtelExport({ root, cwd: project, now: NOW });
  const rs = otlp.resourceSpans;
  assert.equal(rs.length, 1);
  assert.equal(rs[0].resource.attributes.find((a) => a.key === 'service.name').value.stringValue, 'goalnav');
  const spans = rs[0].scopeSpans[0].spans;
  assert.equal(spans.length, 16);
  const rootSpan = spans[0];
  assert.equal(rootSpan.name, 'goalnav.run');
  assert.match(rootSpan.traceId, /^[0-9a-f]{32}$/);
  assert.match(rootSpan.spanId, /^[0-9a-f]{16}$/);
  assert.equal(spans.filter((s) => s.parentSpanId === rootSpan.spanId).length, 15);
  const claimSpan = spans.find((s) => s.name === 'goalnav.claim');
  assert.ok(claimSpan);
  assert.equal(claimSpan.attributes.find((a) => a.key === 'goalnav.event_index').value.doubleValue, 2);
  assert.equal(spans.find((s) => s.name === 'goalnav.replan').attributes.find((a) => a.key === 'goalnav.verdict').value.stringValue, 'detour');
  // deterministic
  assert.deepEqual(buildOtelExport({ root, cwd: project, now: NOW }), otlp);
  // JSON form parses
  const parsed = JSON.parse(formatOtelJson(otlp));
  assert.equal(parsed.resourceSpans[0].scopeSpans[0].spans.length, 16);
  // at=3 → 4 child spans
  const early = buildOtelExport({ root, cwd: project, now: NOW, at: 2 });
  assert.equal(early.resourceSpans[0].scopeSpans[0].spans.length, 4);
});

test('export/report on empty or uninitialized project fail with clear errors', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'goalnav-w7-empty-'));
  const emptyRoot = path.join(dir, '.goalnav');
  assert.throws(() => buildJsonlRecords({ root: emptyRoot, cwd: dir, now: NOW }), /not initialized/);
  // init-only project: goal exists + one goal.update event, no plan
  const proj = path.join(dir, 'p');
  mkdirSync(proj, { recursive: true });
  const goalFile = path.join(ROOT, 'examples', 'demo-cli-json', 'goal.json');
  assert.equal(cli(['init', '--file', goalFile, '--now', NOW], proj).status, 0);
  const root = path.join(proj, '.goalnav');
  const records = buildJsonlRecords({ root, cwd: proj, now: NOW });
  assert.deepEqual(records.map((r) => r.record), ['header', 'goal', 'event', 'state']);
  assert.equal(records[0].event_count, 1);
  assert.equal(cli(['report', '--now', NOW], proj).status, 0);
});

// -------------------------------------------------------------- CLI ------

test('CLI report/export/replay --out write files and renderHtml carries the timeline', () => {
  const { project } = assembleDemo();
  let r = cli(['report', '--now', NOW, '--out', 'report.md'], project);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /wrote /);
  assert.ok(readFileSync(path.join(project, 'report.md'), 'utf8').includes('## 判定时间线'));

  r = cli(['report', '--json', '--now', NOW], project);
  assert.equal(r.status, 0, r.stderr);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.at, 14);
  assert.equal(parsed.verdict_timeline.length, 15);

  r = cli(['export', '--now', NOW, '--out', 'export.jsonl'], project);
  assert.equal(r.status, 0, r.stderr);
  const lines = readFileSync(path.join(project, 'export.jsonl'), 'utf8').trim().split('\n');
  assert.equal(JSON.parse(lines[0]).record, 'header');
  assert.equal(JSON.parse(lines.at(-1)).record, 'state');

  r = cli(['export', '--format', 'otel', '--now', NOW, '--out', 'trace.json'], project);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(readFileSync(path.join(project, 'trace.json'), 'utf8')).resourceSpans[0].scopeSpans[0].spans.length, 16);

  r = cli(['export', '--format', 'bad'], project);
  assert.equal(r.status, 1);

  r = cli(['replay', '--at', '2', '--json', '--now', NOW, '--out', 'view2.html'], project);
  assert.equal(r.status, 0, r.stderr);
  const html = readFileSync(path.join(project, 'view2.html'), 'utf8');
  assert.ok(html.includes('判定时间线'));
  const payload = JSON.parse(html.match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/)[1].replace(/\\u003c/g, '<'));
  assert.equal(payload.verdict_timeline.length, 3);
  assert.equal(payload.plan_version, 1);

  r = cli(['open', '--no-open', '--at', '14', '--out', 'view14.html'], project);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(path.join(project, 'view14.html')));
});

// -------------------------------------------------------------- view ------

test('renderHtml embeds verdict_timeline payload and timeline section; stale pill appears', () => {
  const { project, root } = assembleDemo();
  const state = replayState({ root, cwd: project, now: NOW, at: 14 });
  const timeline = buildVerdictTimeline({ root, cwd: project, now: NOW });
  const html = renderHtml(state, { timeline });
  assert.ok(html.includes('判定时间线'));
  assert.ok(html.includes('id="timeline-list"'));
  const payload = JSON.parse(html.match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/)[1].replace(/\\u003c/g, '<'));
  assert.equal(payload.verdict_timeline.length, 15);
  assert.ok(html.includes('panel-toggle'));
  // without options timeline is empty
  const plain = renderHtml(state);
  const plainPayload = JSON.parse(plain.match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(plainPayload.verdict_timeline, []);
  // stale claim triggers warn pill
  const staleState = structuredClone(state);
  staleState.claims[0].status = 'stale';
  staleState.nodes[staleState.claims[0].node] = 'stale';
  assert.ok(renderHtml(staleState, { timeline }).includes('证据失效'));
});

test('view test fixture still renders deterministically with timeline passed', () => {
  const { project, root } = assembleDemo();
  const state = replayState({ root, cwd: project, now: NOW, at: 2 });
  const timeline = buildVerdictTimeline({ root, cwd: project, now: NOW, at: 2 });
  const a = renderHtml(state, { timeline });
  const b = renderHtml(state, { timeline });
  assert.equal(a, b);
  assert.ok(a.includes('plan v1'));
  assert.ok(!a.includes('<script src') && !a.includes('<link '));
});
