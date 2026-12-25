import { EventSchema } from '../schema/event.js';

/**
 * Prediction calibration (W6): pair `prediction` events with `outcome` events
 * and compute Brier score = mean((p - o)^2), o ∈ {0,1}.
 *
 * Pairing rule (deterministic, event-order based):
 *   1. outcome.prediction_id matches the prediction with that id;
 *   2. otherwise the outcome pairs with the most recent still-unpaired
 *      prediction for the same route that appears before it in the log;
 *   3. an outcome with no matching prediction is reported as unmatched and
 *      never contributes to the Brier mean.
 *
 * Pure: no disk access, same events → same result.
 */
export function computeCalibration(rawEvents = []) {
  const events = [];
  rawEvents.forEach((raw, index) => {
    const res = EventSchema.safeParse(raw);
    if (res.success) events.push({ ...res.data, _index: index });
  });

  const predictions = [];
  const outcomes = [];
  for (const ev of events) {
    if (ev.type === 'prediction') {
      predictions.push({
        id: ev.id ?? `prediction-${predictions.length + 1}`,
        route: ev.route,
        p: ev.p,
        cost: ev.cost ?? null,
        validation: ev.validation ?? null,
        note: ev.note ?? null,
        ts: ev.ts ?? null,
        _index: ev._index,
        _used: false,
      });
    } else if (ev.type === 'outcome') {
      outcomes.push({
        id: ev.id ?? `outcome-${outcomes.length + 1}`,
        route: ev.route,
        success: ev.success,
        prediction_id: ev.prediction_id ?? null,
        note: ev.note ?? null,
        ts: ev.ts ?? null,
        _index: ev._index,
      });
    }
  }

  const pairs = [];
  let matchedExplicit = 0;
  let matchedLatest = 0;
  let unmatchedOutcomes = 0;
  for (const outcome of outcomes) {
    let pred = null;
    let how = null;
    if (outcome.prediction_id !== null) {
      pred = predictions.find((p) => p.id === outcome.prediction_id) ?? null;
      if (pred) how = 'prediction_id';
    }
    if (!pred) {
      for (let i = predictions.length - 1; i >= 0; i--) {
        const p = predictions[i];
        if (!p._used && p.route === outcome.route && p._index < outcome._index) {
          pred = p;
          how = 'latest_for_route';
          break;
        }
      }
    }
    if (!pred) {
      unmatchedOutcomes += 1;
      continue;
    }
    pred._used = true;
    if (how === 'prediction_id') matchedExplicit += 1;
    else matchedLatest += 1;
    const o = outcome.success ? 1 : 0;
    pairs.push({
      prediction_id: pred.id,
      outcome_id: outcome.id,
      route: pred.route,
      p: pred.p,
      outcome: o,
      squared_error: (pred.p - o) ** 2,
      matched_by: how,
      prediction_ts: pred.ts,
      outcome_ts: outcome.ts,
    });
  }
  const unmatchedPredictions = predictions.filter((p) => !p._used).length;

  const n = pairs.length;
  const brier = n > 0 ? pairs.reduce((sum, p) => sum + p.squared_error, 0) / n : null;
  const meanP = n > 0 ? pairs.reduce((sum, p) => sum + p.p, 0) / n : null;
  const meanOutcome = n > 0 ? pairs.reduce((sum, p) => sum + p.outcome, 0) / n : null;

  // Accuracy of the 0.5 threshold on paired points (reported alongside Brier).
  const correct = pairs.filter((p) => (p.p >= 0.5 ? 1 : 0) === p.outcome).length;
  // Reliability buckets: 5 fixed 0.2-wide bins.
  const buckets = [];
  for (let b = 0; b < 5; b++) {
    const lo = b * 0.2;
    const hi = (b + 1) * 0.2;
    const inBin = pairs.filter((p) => (b === 4 ? p.p >= lo && p.p <= hi : p.p >= lo && p.p < hi));
    buckets.push({
      range: `${lo.toFixed(1)}-${hi.toFixed(1)}`,
      n: inBin.length,
      mean_p: inBin.length > 0 ? inBin.reduce((s, p) => s + p.p, 0) / inBin.length : null,
      mean_outcome: inBin.length > 0 ? inBin.reduce((s, p) => s + p.outcome, 0) / inBin.length : null,
    });
  }
  const byRoute = {};
  for (const p of pairs) {
    byRoute[p.route] ??= { n: 0, brier_sum: 0 };
    byRoute[p.route].n += 1;
    byRoute[p.route].brier_sum += p.squared_error;
  }
  const routeStats = {};
  for (const [route, v] of Object.entries(byRoute)) {
    routeStats[route] = { n: v.n, brier: v.brier_sum / v.n };
  }

  return {
    n_predictions: predictions.length,
    n_outcomes: outcomes.length,
    n_pairs: n,
    matched_by: { prediction_id: matchedExplicit, latest_for_route: matchedLatest },
    unmatched_predictions: unmatchedPredictions,
    unmatched_outcomes: unmatchedOutcomes,
    brier,
    mean_p: meanP,
    mean_outcome: meanOutcome,
    accuracy: n > 0 ? correct / n : null,
    buckets,
    by_route: routeStats,
    pairs,
  };
}
