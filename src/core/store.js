import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { GoalSchema } from '../schema/goal.js';
import { PlanSchema } from '../schema/plan.js';

/**
 * Store-level failure (unreadable, corrupt, or unwritable .goalnav/ files).
 * The CLI maps this to exit code 5.
 */
export class StoreError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = 'StoreError';
    this.cause = cause;
  }
}

export function resolveRoot(cwd = process.cwd()) {
  return path.join(cwd, '.goalnav');
}

export function goalPath(root) {
  return path.join(root, 'goal.json');
}

export function writeJsonAtomic(file, value) {
  const dir = path.dirname(file);
  try {
    mkdirSync(dir, { recursive: true });
  } catch (err) {
    throw new StoreError(`cannot create directory ${dir}: ${err.message}`, err);
  }
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    renameSync(tmp, file);
  } catch (err) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // best effort cleanup
    }
    throw new StoreError(`cannot write ${file}: ${err.message}`, err);
  }
}

/** Read and parse JSON; returns null when the file does not exist. */
export function readJson(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw new StoreError(`cannot read ${file}: ${err.message}`, err);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new StoreError(`cannot parse ${file}: ${err.message}`, err);
  }
}

/** Append one event to events.jsonl, stamping ts when it is missing. */
export function appendEvent(root, event) {
  const stamped = { ...event };
  if (typeof stamped.ts !== 'string' || stamped.ts === '') {
    stamped.ts = new Date().toISOString();
  }
  try {
    mkdirSync(root, { recursive: true });
    if (typeof stamped.id === 'string' && stamped.id !== '') {
      const existing = readEvents(root).find((ev) => ev && ev.id === stamped.id);
      if (existing) return existing; // idempotent: same id is never appended twice
    }
    appendFileSync(path.join(root, 'events.jsonl'), `${JSON.stringify(stamped)}\n`, 'utf8');
  } catch (err) {
    throw new StoreError(`cannot append event: ${err.message}`, err);
  }
  return stamped;
}

/** Read events.jsonl in file order; returns [] when the file does not exist. */
export function readEvents(root) {
  const file = path.join(root, 'events.jsonl');
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw new StoreError(`cannot read ${file}: ${err.message}`, err);
  }
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .map((line, i) => {
      try {
        return JSON.parse(line);
      } catch (err) {
        throw new StoreError(`events.jsonl line ${i + 1} is not valid JSON: ${err.message}`, err);
      }
    });
}

function zodMessage(error) {
  return error.issues
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('; ');
}

export function readGoal(root) {
  const file = goalPath(root);
  if (!existsSync(file)) return null;
  const parsed = GoalSchema.safeParse(readJson(file));
  if (!parsed.success) throw new StoreError(`invalid goal.json: ${zodMessage(parsed.error)}`);
  return parsed.data;
}

export function writeGoal(root, goal) {
  const parsed = GoalSchema.safeParse(goal);
  if (!parsed.success) throw new StoreError(`invalid goal: ${zodMessage(parsed.error)}`);
  writeJsonAtomic(goalPath(root), parsed.data);
  return parsed.data;
}

/** Existing plan versions in .goalnav/, ascending (e.g. [1, 2]). */
export function listPlanVersions(root) {
  if (!existsSync(root)) return [];
  const versions = [];
  for (const name of readdirSync(root)) {
    const match = /^plan\.v(\d+)\.json$/.exec(name);
    if (match) versions.push(Number(match[1]));
  }
  return versions.sort((a, b) => a - b);
}

/** Write the plan as the next available version (never overwrites older ones). */
export function writePlanVersion(root, plan) {
  const parsed = PlanSchema.safeParse(plan);
  if (!parsed.success) throw new StoreError(`invalid plan: ${zodMessage(parsed.error)}`);
  const version = (listPlanVersions(root).at(-1) ?? 0) + 1;
  const stored = { ...parsed.data, version };
  writeJsonAtomic(path.join(root, `plan.v${version}.json`), stored);
  return stored;
}

export function readPlanVersion(root, version) {
  const file = path.join(root, `plan.v${version}.json`);
  const raw = readJson(file);
  if (raw === null) return null;
  const parsed = PlanSchema.safeParse(raw);
  if (!parsed.success) {
    throw new StoreError(`invalid plan.v${version}.json: ${zodMessage(parsed.error)}`);
  }
  return parsed.data;
}

export function readLatestPlan(root) {
  const versions = listPlanVersions(root);
  if (versions.length === 0) return null;
  return readPlanVersion(root, versions.at(-1));
}

/** Remove every file goalnav owns inside .goalnav/ (used by init --force). */
export function resetProject(root) {
  for (const name of ['goal.json', 'events.jsonl', 'state.json', 'view.html']) {
    rmSync(path.join(root, name), { force: true });
  }
  for (const version of listPlanVersions(root)) {
    rmSync(path.join(root, `plan.v${version}.json`), { force: true });
  }
}
