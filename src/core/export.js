import { readEvents, readGoal, readPlanVersion } from './store.js';
import { sha256Text } from './hash.js';
import { replayState } from './replay.js';
import { buildVerdictTimeline } from './report.js';

export const EXPORT_SCHEMA = 'goalnav.export/1';
const PLATFORM = 'goalnav';

function notInitialized() {
  const err = new Error('not initialized: run "goalnav init ..." first');
  err.code = 'NOT_INITIALIZED';
  return err;
}

function noEvents() {
  const err = new Error('no events to export: append events first');
  err.code = 'NO_EVENTS';
  return err;
}

function resolvePrefix(root, at) {
  const goal = readGoal(root);
  if (!goal) throw notInitialized();
  const events = readEvents(root);
  if (events.length === 0) throw noEvents();
  let atIndex = at;
  if (atIndex === undefined) {
    atIndex = events.length - 1;
  } else if (!Number.isInteger(atIndex) || atIndex < 0 || atIndex >= events.length) {
    throw new RangeError(`--at must be an event index between 0 and ${events.length - 1}`);
  }
  return { goal, events, prefix: events.slice(0, atIndex + 1), atIndex };
}

function planVersionsInPrefix(prefix) {
  const versions = new Set();
  for (const ev of prefix) {
    if (ev && (ev.type === 'plan.import' || ev.type === 'replan') && Number.isInteger(ev.version)) {
      versions.add(ev.version);
    }
  }
  return [...versions].sort((a, b) => a - b);
}

/**
 * Canonical JSONL export records (schema goalnav.export/1):
 * header, goal, one plan record per plan version referenced by the prefix,
 * one event record per event in order, then the derived state snapshot.
 *
 * @param {{root: string, cwd?: string, now?: string, at?: number}} input
 */
export function buildJsonlRecords({ root, cwd = process.cwd(), now = new Date().toISOString(), at } = {}) {
  const { goal, prefix, atIndex } = resolvePrefix(root, at);
  const records = [];
  records.push({
    record: 'header',
    schema: EXPORT_SCHEMA,
    exported_at: now,
    goal_id: goal.id,
    at: atIndex,
    event_count: prefix.length,
  });
  records.push({ record: 'goal', goal });
  for (const version of planVersionsInPrefix(prefix)) {
    const plan = readPlanVersion(root, version);
    records.push({ record: 'plan', version, plan });
  }
  prefix.forEach((event, index) => {
    records.push({ record: 'event', index, event });
  });
  const state = replayState({ root, cwd, at: atIndex, now });
  records.push({ record: 'state', at: atIndex, state });
  return records;
}

/** JSONL text: one compact JSON object per line, UTF-8, LF-terminated. */
export function formatJsonl(records) {
  return `${records.map((r) => JSON.stringify(r)).join('\n')}\n`;
}

export function buildJsonlExport({ root, cwd, now, at } = {}) {
  return formatJsonl(buildJsonlRecords({ root, cwd, now, at }));
}

function msOf(ts, fallback) {
  const parsed = Date.parse(ts ?? '');
  return Number.isFinite(parsed) ? parsed : fallback;
}

function ns(ms) {
  return (BigInt(ms) * 1_000_000n).toString();
}

function attrs(pairs) {
  const out = [];
  for (const [key, value] of pairs) {
    if (value === undefined || value === null) continue;
    if (typeof value === 'boolean') out.push({ key, value: { boolValue: value } });
    else if (typeof value === 'number') out.push({ key, value: { doubleValue: value } });
    else if (Array.isArray(value)) out.push({ key, value: { arrayValue: { values: value.map((v) => ({ stringValue: String(v) })) } } });
    else out.push({ key, value: { stringValue: String(value) } });
  }
  return out;
}

/**
 * OTLP/JSON trace export (tracesData shape: resourceSpans → scopeSpans → spans).
 * One root span `goalnav.run` per goal + one child span per event in the prefix.
 * Deterministic for a fixed prefix and `now` fallback.
 *
 * @param {{root: string, cwd?: string, now?: string, at?: number}} input
 */
export function buildOtelExport({ root, cwd = process.cwd(), now = new Date().toISOString(), at } = {}) {
  const { goal, prefix, atIndex } = resolvePrefix(root, at);
  const timeline = buildVerdictTimeline({ root, cwd, now, at: atIndex });
  const nowMs = msOf(now, Date.now());
  const firstMs = msOf(prefix[0]?.ts, nowMs);
  const lastMs = Math.max(firstMs, msOf(prefix[prefix.length - 1]?.ts, firstMs));
  const traceKey = sha256Text(`${goal.id}\n${JSON.stringify(prefix)}`);
  const traceId = traceKey.slice(0, 32);
  const rootSpanId = sha256Text(`${traceKey}:root`).slice(0, 16);
  const lastVerdict = timeline.at(-1) ?? null;

  const rootSpan = {
    traceId,
    spanId: rootSpanId,
    name: 'goalnav.run',
    kind: 1,
    startTimeUnixNano: ns(firstMs),
    endTimeUnixNano: ns(lastMs),
    attributes: attrs([
      ['goalnav.goal_id', goal.id],
      ['goalnav.goal_statement', goal.statement],
      ['goalnav.plan_version', replayState({ root, cwd, at: atIndex, now }).plan_version],
      ['goalnav.event_count', prefix.length],
      ['goalnav.final_verdict', lastVerdict?.verdict],
      ['goalnav.final_verdict_subtype', lastVerdict?.subtype],
    ]),
    status: { code: lastVerdict?.verdict === 'drift' ? 2 : 1 },
  };

  const spans = [rootSpan];
  prefix.forEach((ev, index) => {
    const start = msOf(ev.ts, firstMs + index);
    const end = start + 1;
    const tl = timeline[index];
    const evidence = Array.isArray(ev.evidence) ? ev.evidence : [];
    spans.push({
      traceId,
      spanId: sha256Text(`${traceKey}:event:${index}`).slice(0, 16),
      parentSpanId: rootSpanId,
      name: `goalnav.${ev.type}`,
      kind: 1,
      startTimeUnixNano: ns(start),
      endTimeUnixNano: ns(end),
      attributes: attrs([
        ['goalnav.event_index', index],
        ['goalnav.event_type', ev.type],
        ['goalnav.event_ts', ev.ts],
        ['goalnav.actor', ev.actor],
        ['goalnav.node', ev.node],
        ['goalnav.route', ev.route],
        ['goalnav.claim_id', ev.claim_id ?? (ev.type === 'claim' ? ev.id : undefined)],
        ['goalnav.version', ev.version],
        ['goalnav.evidence_count', evidence.length || undefined],
        ['goalnav.evidence_kinds', evidence.map((e) => e.kind)],
        ['goalnav.p', ev.p],
        ['goalnav.success', typeof ev.success === 'boolean' ? ev.success : undefined],
        ['goalnav.verdict', tl?.verdict],
        ['goalnav.verdict_subtype', tl?.subtype],
        ['goalnav.rule_ids', tl?.rule_ids?.length ? tl.rule_ids : undefined],
      ]),
      status: { code: tl?.verdict === 'drift' ? 2 : 1 },
    });
  });

  return {
    resourceSpans: [
      {
        resource: {
          attributes: attrs([
            ['service.name', PLATFORM],
            ['service.version', '0.2.0'],
            ['goalnav.goal_id', goal.id],
          ]),
        },
        scopeSpans: [
          {
            scope: { name: PLATFORM, version: '0.2.0' },
            spans,
          },
        ],
      },
    ],
  };
}

export function formatOtelJson(otlp) {
  return `${JSON.stringify(otlp, null, 2)}\n`;
}

