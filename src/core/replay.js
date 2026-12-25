import { readEvents, readGoal, readPlanVersion } from './store.js';
import { computeState } from './state.js';

/**
 * Deterministic prefix replay: state as it was after events[0..at] (0-based,
 * inclusive). The plan used is the one imported last within that prefix, not
 * the latest plan on disk. Nothing is written to disk.
 *
 * @param {{root: string, cwd?: string, at: number, now?: string}} input
 */
export function replayState({ root, cwd = process.cwd(), at, now }) {
  const goal = readGoal(root);
  if (!goal) {
    throw new Error('not initialized: run "goalnav init ..." first');
  }
  const events = readEvents(root);
  if (events.length === 0) {
    throw new RangeError('no events to replay');
  }
  if (!Number.isInteger(at) || at < 0 || at >= events.length) {
    throw new RangeError(`--at must be an event index between 0 and ${events.length - 1}`);
  }
  const prefix = events.slice(0, at + 1);
  let version = null;
  for (const ev of prefix) {
    if (ev && (ev.type === 'plan.import' || ev.type === 'replan') && Number.isInteger(ev.version)) version = ev.version;
  }
  const plan = version === null ? null : readPlanVersion(root, version);
  return computeState({
    goal,
    plan,
    events: prefix,
    cwd,
    ...(now !== undefined ? { now } : {}),
  });
}
