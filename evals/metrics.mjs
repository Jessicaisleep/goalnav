// Metrics for direction adjudication (W3 hard gate):
//   drift precision ≥ 80%, drift recall ≥ 60%, false-stop rate ≤ 15%.
// A false stop is any drift verdict on a labeled legal point (advance/detour).
// Uncertain verdicts are reported separately.

function ratio(num, den) {
  return den === 0 ? null : Number((num / den).toFixed(4));
}

/**
 * @param {Array<{expected:string, ours:string, b1Drift:boolean}>} rows
 * @param {{verdict?:'ours'|'b1', b1Threshold?:number}} [options]
 *   verdict 'ours' uses row.ours (4-state); 'b1' uses row.b1Drift.
 */
export function computeMetrics(rows, { verdict = 'ours' } = {}) {
  const n = rows.length;
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let legal = 0;
  let falseStops = 0;
  let uncertain = 0;
  let correct4 = 0;

  for (const row of rows) {
    const expectedDrift = row.expected === 'drift';
    const gotVerdict = verdict === 'ours' ? row.ours : row.b1Drift ? 'drift' : 'non-drift';
    const gotDrift = gotVerdict === 'drift';

    if (expectedDrift && gotDrift) tp += 1;
    else if (!expectedDrift && gotDrift) {
      fp += 1;
      falseStops += 1;
    } else if (expectedDrift && !gotDrift) fn += 1;

    if (!expectedDrift) legal += 1;
    if (gotVerdict === 'uncertain') uncertain += 1;
    if (verdict === 'ours' && gotVerdict === row.expected) correct4 += 1;
  }

  return {
    n,
    tp,
    fp,
    fn,
    precision: ratio(tp, tp + fp),
    recall: ratio(tp, tp + fn),
    falseStopRate: ratio(falseStops, legal) ?? 0,
    falseStops,
    legalTotal: legal,
    uncertainCount: uncertain,
    uncertainRate: ratio(uncertain, n) ?? 0,
    accuracy: verdict === 'ours' ? ratio(correct4, n) : null,
  };
}

export function passesGate(metrics) {
  return (
    metrics.precision !== null &&
    metrics.precision >= 0.8 &&
    metrics.recall !== null &&
    metrics.recall >= 0.6 &&
    metrics.falseStopRate <= 0.15
  );
}
