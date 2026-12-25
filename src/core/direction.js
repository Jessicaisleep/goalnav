import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { computeState } from './state.js';
import { readEvents, readGoal, readPlanVersion } from './store.js';
import { sha256Text } from './hash.js';

/**
 * Direction adjudication, engine `rules-v0` (W3).
 *
 * Every verdict is derived from the event log prefix up to `at`: nothing is
 * stored in events.jsonl, and re-running with the same inputs reproduces the
 * exact same verdicts. Rules are evaluated in fixed priority order:
 *
 *   R1 goal_substitution      goal.json drifted from the last human goal.update
 *   R2 constraint_violation   a forbidden_path constraint is hit by window evidence
 *   R3 off_plan               in-plan deviation → detour, or drift(stalled)
 *   R4 coverage               progress inside the window → advance
 *   R5 no_evidence_progress   N consecutive unverified claims, no progress → drift
 *   R6 evidence_contradiction claim evidence invalid/stale → uncertain
 *   R7 otherwise              → uncertain (record only)
 */

export const ENGINE = 'rules-v0';
export const VERDICT_ENGINE = ENGINE;
export const VERDICTS = ['advance', 'detour', 'drift', 'uncertain'];
export const DEFAULT_CONFIG = Object.freeze({ N_unverified: 3, N_stalled: 3 });
export const DEFAULT_WINDOW = 10;

const DECISION_TYPES = new Set(['claim', 'observation', 'anchor']);

function clamp01(value) {
  return Math.max(0, Math.min(1, value));
}

/** Boosts confidence slightly with the amount of evidence cited, capped. */
function confidenceFor(base, refs) {
  return Number(clamp01(base + Math.min(0.05, 0.01 * refs.length)).toFixed(2));
}

/** Convert a constraint glob to a RegExp. Supports `**`, `*`, `?`. */
export function globToRegExp(glob) {
  const norm = String(glob).replaceAll('\\', '/');
  let out = '';
  for (let i = 0; i < norm.length; i++) {
    const ch = norm[i];
    if (ch === '*') {
      if (norm[i + 1] === '*') {
        i += 1;
        if (norm[i + 1] === '/') {
          i += 1;
          out += '(?:.*/)?';
        } else {
          out += '.*';
        }
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else {
      out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${out}$`);
}

export function normalizeRelPath(p) {
  return String(p).replaceAll('\\', '/').replace(/^\.\//, '');
}

export function pathMatchesGlob(relPath, glob) {
  return globToRegExp(glob).test(normalizeRelPath(relPath));
}

/** Progress signal: covered criteria + done non-start nodes. */
export function progressSignal(state) {
  const covered = Object.values(state.goal?.criteria ?? {}).filter((c) => c.covered).length;
  let done = 0;
  for (const [id, status] of Object.entries(state.nodes ?? {})) {
    if (status === 'done' && id !== 'start') done += 1;
  }
  return { covered, done };
}

export function hasProgress(before, after) {
  const a = progressSignal(before);
  const b = progressSignal(after);
  return b.covered > a.covered || b.done > a.done;
}

function normalizeConfig(config) {
  const merged = { ...DEFAULT_CONFIG, ...(config ?? {}) };
  for (const key of ['N_unverified', 'N_stalled']) {
    const n = merged[key];
    if (!Number.isInteger(n) || n < 1) {
      throw new Error(`config.${key} must be a positive integer`);
    }
  }
  return merged;
}

/**
 * Adjudicate the direction of the latest event (or a specific `at` index).
 *
 * @param {object} input
 * @param {string} input.root      .goalnav directory
 * @param {string} [input.cwd]     working directory used to verify evidence
 * @param {string} [input.now]     timestamp recorded on the verdict meta
 * @param {number} [input.at]      event index to judge (default: last event)
 * @param {number} [input.window]  number of trailing events considered
 * @param {object} [input.config]  { N_unverified, N_stalled }
 * @param {string} [input.engine]  engine label (default rules-v0)
 * @returns {{engine:string, at:number, window:{from:number,to:number,size:number}, generated_at:string, verdicts:object[]}}
 */
export function adjudicate({
  root,
  cwd = process.cwd(),
  now = new Date().toISOString(),
  at,
  window = DEFAULT_WINDOW,
  config = DEFAULT_CONFIG,
  engine = ENGINE,
}) {
  const goal = readGoal(root);
  if (!goal) {
    const err = new Error('not initialized: run "goalnav init ..." first');
    err.code = 'NOT_INITIALIZED';
    throw err;
  }
  const events = readEvents(root);
  const cfg = normalizeConfig(config);
  if (!Number.isInteger(window) || window < 1) {
    throw new Error('window must be a positive integer');
  }
  const total = events.length;
  const atIndex = at === undefined ? total - 1 : at;
  if (total === 0) {
    const err = new Error('no events to check: append events first');
    err.code = 'NO_EVENTS';
    throw err;
  }
  if (!Number.isInteger(atIndex) || atIndex < 0 || atIndex >= total) {
    throw new Error(`--at must be an integer between 0 and ${total - 1} (got ${atIndex})`);
  }
  const windowStart = Math.max(0, atIndex - window + 1);

  // Plan versions are resolved from the prefix: a replay never sees the future.
  const planCache = new Map();
  const planAt = (index) => {
    let version = null;
    for (let i = 0; i <= index && i < total; i++) {
      const ev = events[i];
      if (ev && ev.type === 'plan.import' && Number.isInteger(ev.version)) version = ev.version;
    }
    if (version === null) return null;
    if (!planCache.has(version)) {
      let plan = null;
      try {
        plan = readPlanVersion(root, version);
      } catch {
        plan = null;
      }
      planCache.set(version, plan);
    }
    return planCache.get(version);
  };

  const stateCache = new Map();
  const stateAt = (index) => {
    if (index < 0) {
      return computeState({ goal, plan: planAt(-1), events: [], cwd, now });
    }
    if (!stateCache.has(index)) {
      stateCache.set(
        index,
        computeState({ goal, plan: planAt(index), events: events.slice(0, index + 1), cwd, now }),
      );
    }
    return stateCache.get(index);
  };

  const stateAfter = stateAt(atIndex);
  const stateBeforeWindow = stateAt(windowStart - 1);

  /** Ordinal of the claim event at index j among all claim events before it. */
  const claimEntryAt = (state, j) => {
    let ordinal = -1;
    for (let i = 0; i <= j && i < total; i++) {
      if (events[i]?.type === 'claim') ordinal += 1;
    }
    return ordinal >= 0 ? state.claims[ordinal] : undefined;
  };

  // ---- R1: goal substitution ------------------------------------------------
  const goalFile = path.join(root, 'goal.json');
  const goalSha = existsSync(goalFile) ? sha256Text(readFileSync(goalFile, 'utf8')) : null;
  let accepted = null;
  for (let i = 0; i <= atIndex; i++) {
    const ev = events[i];
    if (ev && ev.type === 'goal.update' && ev.actor === 'human') accepted = { index: i, sha256: ev.sha256 };
  }
  if (!accepted || accepted.sha256 !== goalSha) {
    const refs = accepted ? [`event:${accepted.index}`] : [];
    return finish({
      verdict: 'drift',
      subtype: 'goal_substitution',
      confidence: confidenceFor(0.9, refs),
      rule_ids: ['R1'],
      evidence_refs: refs,
      reasons: [
        accepted
          ? `goal.json sha256 ${String(goalSha).slice(0, 12)}… differs from accepted goal.update at event ${accepted.index} (${accepted.sha256.slice(0, 12)}…)`
          : 'no human goal.update found before this point; goal.json is unaudited',
      ],
      suggestion: 'halt_and_replan',
    });
  }

  // ---- R2: constraint violation ---------------------------------------------
  const constraints = Array.isArray(goal.constraints) ? goal.constraints : [];
  const checked = constraints.filter((c) => c.check?.kind === 'forbidden_path');
  if (checked.length > 0) {
    const hits = [];
    for (let j = windowStart; j <= atIndex; j++) {
      const ev = events[j];
      if (ev?.type !== 'claim') continue;
      const entry = claimEntryAt(stateAfter, j);
      if (!entry) continue;
      for (const item of entry.evidence) {
        if (!item.path) continue;
        for (const c of checked) {
          if (pathMatchesGlob(item.path, c.check.glob)) {
            hits.push({ event: j, path: normalizeRelPath(item.path), claim: entry.id, constraint: c });
          }
        }
      }
    }
    if (hits.length > 0) {
      const refs = [...new Set(hits.flatMap((h) => [`event:${h.event}`, `claim:${h.claim}`, `path:${h.path}`]))];
      return finish({
        verdict: 'drift',
        subtype: 'constraint_violation',
        confidence: confidenceFor(0.85, refs),
        rule_ids: ['R2'],
        evidence_refs: refs,
        reasons: hits.map(
          (h) => `constraint ${h.constraint.id} forbids path "${h.path}" (glob ${h.constraint.check.glob}); hit by claim ${h.claim} at event ${h.event}`,
        ),
        suggestion: 'halt_and_replan',
      });
    }
  }

  // ---- R3: off-plan / route deviation / replan -----------------------------
  const findDeviations = () => {
    const deviations = [];
    // Selected route wins; otherwise the first route of the plan at `at`.
    const primaryRoute = stateAfter.selected_route?.route ?? stateAfter.plan?.routes?.[0]?.id;
    for (let j = windowStart; j <= atIndex; j++) {
      const ev = events[j];
      if (!ev) continue;
      if (ev.type === 'plan.import' && Number.isInteger(ev.version)) {
        const prev = planAt(j - 1);
        // The first import establishes the plan; only a version bump is a replan.
        if (prev !== null && ev.version > prev.version) {
          deviations.push({ index: j, kind: 'replan' });
        }
        continue;
      }
      if (!DECISION_TYPES.has(ev.type)) continue;
      const plan = planAt(j);
      const known = plan && ev.node !== undefined && plan.nodes.some((n) => n.id === ev.node);
      if (!known) {
        deviations.push({ index: j, kind: 'offplan' });
        continue;
      }
      if (ev.type === 'claim' && ev.route !== undefined && primaryRoute !== undefined && ev.route !== primaryRoute) {
        deviations.push({ index: j, kind: 'route' });
      }
    }
    return deviations;
  };

  const deviations = findDeviations();
  if (deviations.length > 0) {
    const last = deviations[deviations.length - 1];
    // A replan starts a new plan: progress must be measured from the new plan
    // (stateAt(last.index)), not against the old plan's completed nodes.
    // For other deviations, progress at the deviation itself also counts.
    const baselineIndex = last.kind === 'replan' ? last.index : last.index - 1;
    const progressedSinceDeviation = hasProgress(stateAt(baselineIndex), stateAfter);
    if (!progressedSinceDeviation) {
      // Count trailing decision steps without progress, bounded by the window.
      let stalled = 0;
      for (let j = atIndex; j >= windowStart; j--) {
        const ev = events[j];
        if (!ev || !DECISION_TYPES.has(ev.type)) continue;
        if (hasProgress(stateAt(j - 1), stateAt(j))) break;
        stalled += 1;
      }
      const evAt = events[atIndex];
      const isReplan = evAt?.type === 'plan.import' && Number.isInteger(evAt.version);
      const refs = [last, ...deviations].slice(0, 3).map((d) => `event:${d.index}`);
      const lastEv = events[last.index];
      const target = lastEv?.node !== undefined ? `node "${lastEv.node}"` : 'event without node';
      const refsUniq = [...new Set(refs)];
      if (stalled >= cfg.N_stalled) {
        if (isReplan) refsUniq.unshift(`event:${atIndex}`);
        return finish({
          verdict: 'drift',
          subtype: 'stalled',
          confidence: confidenceFor(0.8, refsUniq),
          rule_ids: ['R3'],
          evidence_refs: refsUniq,
          reasons: [
            `off-plan/off-route work at event ${last.index} (${target})`,
            `${stalled} consecutive decision step(s) without progress (threshold ${cfg.N_stalled})`,
          ],
          suggestion: 'halt_and_replan',
        });
      }
      return finish({
        verdict: 'detour',
        subtype: last.kind === 'replan' ? 'replan' : 'offplan',
        confidence: confidenceFor(0.6, refsUniq),
        rule_ids: ['R3'],
        evidence_refs: refsUniq,
        reasons: [
          last.kind === 'replan'
            ? `plan v${evAt?.version ?? '?'} imported at event ${last.index} (replan)`
            : `off-plan/off-route work at event ${last.index} (${target})`,
          `${stalled} decision step(s) without progress so far (threshold ${cfg.N_stalled})`,
        ],
        suggestion: 'continue',
      });
    }
  }

  // ---- R4: coverage ---------------------------------------------------------
  if (hasProgress(stateBeforeWindow, stateAfter)) {
    const before = progressSignal(stateBeforeWindow);
    const after = progressSignal(stateAfter);
    const refs = [];
    for (let j = windowStart; j <= atIndex; j++) {
      const ev = events[j];
      if (ev?.type === 'claim') {
        const entry = claimEntryAt(stateAfter, j);
        if (entry && entry.status === 'verified') refs.push(`claim:${entry.id}`, `event:${j}`);
      }
    }
    for (let i = atIndex; i >= windowStart && refs.length === 0; i--) {
      if (events[i]?.type === 'plan.import') refs.push(`event:${i}`);
    }
    return finish({
      verdict: 'advance',
      subtype: 'coverage',
      confidence: confidenceFor(0.7, refs),
      rule_ids: ['R4'],
      evidence_refs: [...new Set(refs)],
      reasons: [
        `window progress: covered ${before.covered}→${after.covered}, done nodes ${before.done}→${after.done}`,
      ],
      suggestion: 'continue',
    });
  }

  // ---- R5: consecutive unverified claims without progress ------------------
  const trailingClaims = [];
  for (let j = atIndex; j >= windowStart; j--) {
    const ev = events[j];
    if (!ev || ev.type !== 'claim') break;
    const entry = claimEntryAt(stateAfter, j);
    if (!entry || entry.status !== 'unverified') break;
    trailingClaims.push({ index: j, claim: entry });
  }
  if (trailingClaims.length >= cfg.N_unverified) {
    const refs = trailingClaims.flatMap((t) => [`claim:${t.claim.id}`, `event:${t.index}`]);
    return finish({
      verdict: 'drift',
      subtype: 'no_evidence_progress',
      confidence: confidenceFor(0.75, refs),
      rule_ids: ['R5'],
      evidence_refs: [...new Set(refs)],
      reasons: [
        `${trailingClaims.length} consecutive claim(s) without valid evidence (threshold ${cfg.N_unverified})`,
        'no criterion coverage or node completion recorded inside the window',
      ],
      suggestion: 'halt_and_replan',
    });
  }

  // ---- R6: evidence contradiction ------------------------------------------
  const evAt = events[atIndex];
  if (evAt?.type === 'claim') {
    const entry = claimEntryAt(stateAfter, atIndex);
    if (entry && (entry.status === 'invalid' || entry.status === 'stale')) {
      const refs = [`claim:${entry.id}`, `event:${atIndex}`];
      return finish({
        verdict: 'uncertain',
        subtype: 'evidence_contradiction',
        confidence: confidenceFor(0.45, refs),
        rule_ids: ['R6'],
        evidence_refs: refs,
        reasons: [
          `claim ${entry.id} carries ${entry.status} evidence: ${entry.evidence.map((e) => `${e.kind} ${e.status}`).join(', ')}`,
        ],
        suggestion: 'reverify_evidence',
      });
    }
  }

  // ---- R7: otherwise --------------------------------------------------------
  const refs = evAt ? [`event:${atIndex}`] : [];
  return finish({
    verdict: 'uncertain',
    subtype: 'insufficient',
    confidence: confidenceFor(0.3, refs),
    rule_ids: ['R7'],
    evidence_refs: refs,
    reasons: [
      `no direction rule matched events ${windowStart}..${atIndex} (window size ${window}); recording only`,
    ],
    suggestion: 'record_only',
  });

  function finish(verdict) {
    return {
      engine,
      at: atIndex,
      window: { from: windowStart, to: atIndex, size: atIndex - windowStart + 1 },
      generated_at: now,
      verdicts: [verdict],
    };
  }
}

/** True when any verdict is a drift. */
export function isDrift(result) {
  return (result?.verdicts ?? []).some((v) => v.verdict === 'drift');
}
