import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { sha256File } from './hash.js';

/**
 * Evidence kinds:
 *   file / artifact  exists on disk; sha256 snapshot compared when present
 *   git              commit (and optional path inside that commit) via git cat-file
 *   test             recorded command + exit code; exit 0 → recorded, non-zero → invalid
 *                    (verify never executes the command itself)
 *
 * verifyEvidence returns { status, detail, actual_sha256?, commit? } where
 * status is one of: verified | recorded | invalid | stale.
 */

function verifyPathEvidence(ev, cwd, label) {
  const abs = path.resolve(cwd, ev.path);
  if (!existsSync(abs)) {
    return { status: 'invalid', detail: `${label} not found: ${ev.path}` };
  }
  let stat;
  try {
    stat = statSync(abs);
  } catch (err) {
    return { status: 'invalid', detail: `cannot stat ${ev.path}: ${err.message}` };
  }
  if (!stat.isFile()) {
    return { status: 'invalid', detail: `${label} is not a regular file: ${ev.path}` };
  }
  let actual;
  try {
    actual = sha256File(abs);
  } catch (err) {
    return { status: 'invalid', detail: `cannot read ${ev.path}: ${err.message}` };
  }
  if (ev.sha256 !== undefined && ev.sha256.toLowerCase() !== actual) {
    return { status: 'stale', detail: `sha256 mismatch for ${ev.path}`, actual_sha256: actual };
  }
  return { status: 'verified', detail: `${ev.path} sha256 ${actual}`, actual_sha256: actual };
}

function git(cwd, args) {
  try {
    return spawnSync('git', args, { cwd, encoding: 'utf8' });
  } catch (err) {
    return { status: -1, stdout: '', stderr: err.message, error: err };
  }
}

/** Resolve a commit-ish to a full sha, or null when it does not exist. */
export function resolveCommit(ref, cwd = process.cwd()) {
  const res = git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  if (res.error || res.status !== 0) return null;
  const sha = (res.stdout ?? '').trim();
  return /^[0-9a-f]{40}$/.test(sha) ? sha : null;
}

function verifyGitEvidence(ev, cwd) {
  const sha = resolveCommit(ev.commit, cwd);
  if (!sha) {
    return { status: 'invalid', detail: `commit not found: ${ev.commit}` };
  }
  if (ev.path !== undefined) {
    const check = git(cwd, ['cat-file', '-e', `${sha}:${ev.path}`]);
    if (check.error || check.status !== 0) {
      return { status: 'invalid', detail: `path "${ev.path}" is not present in commit ${sha}`, commit: sha };
    }
  }
  return {
    status: 'verified',
    detail: `commit ${sha}${ev.path !== undefined ? ` path ${ev.path}` : ''}`,
    commit: sha,
  };
}

function verifyTestEvidence(ev, rerun) {
  if (typeof ev.cmd !== 'string' || ev.cmd.trim() === '') {
    return { status: 'invalid', detail: 'test evidence requires a non-empty "cmd"' };
  }
  if (!Number.isInteger(ev.exit)) {
    return { status: 'invalid', detail: 'test evidence requires an integer "exit"' };
  }
  if (rerun !== undefined) {
    if (rerun.exit === 0) {
      return {
        status: 'verified',
        detail: `command "${ev.cmd}" re-executed exit 0`,
        rechecked: true,
      };
    }
    return {
      status: 'invalid',
      detail: `command "${ev.cmd}" re-executed exit ${rerun.exit} (claim recorded exit ${ev.exit})`,
      rechecked: true,
    };
  }
  if (ev.exit !== 0) {
    return { status: 'invalid', detail: `command "${ev.cmd}" exited ${ev.exit}` };
  }
  return { status: 'recorded', detail: `command "${ev.cmd}" recorded exit 0 (not re-executed)` };
}

/**
 * Re-execute a recorded test command (only called by an explicit
 * `verify --rerun`; never from state derivation by default).
 * @returns {{exit: number, output: string, error?: string}}
 */
export function runTestCommand(cmd, cwd = process.cwd(), timeoutMs = 120000) {
  let res;
  try {
    res = spawnSync(cmd, { shell: true, cwd, encoding: 'utf8', timeout: timeoutMs, windowsHide: true });
  } catch (err) {
    return { exit: 127, output: err.message, error: err.message };
  }
  if (res.error) {
    const timedOut = res.error.code === 'ETIMEDOUT';
    return {
      exit: timedOut ? 124 : 127,
      output: `${res.stdout ?? ''}${res.stderr ?? ''}`,
      error: timedOut ? `timed out after ${timeoutMs}ms` : res.error.message,
    };
  }
  return { exit: res.status ?? 1, output: `${res.stdout ?? ''}${res.stderr ?? ''}` };
}

/**
 * @param {object} evidence  an object matching EvidenceSchema
 * @param {string} cwd       project root that paths are relative to
 * @param {{rerun?: {exit: number}}} [options]  explicit re-execution result for test evidence
 */
export function verifyEvidence(evidence, cwd = process.cwd(), options = {}) {
  if (evidence === null || typeof evidence !== 'object') {
    return { status: 'invalid', detail: 'evidence must be an object' };
  }
  switch (evidence.kind) {
    case 'file':
      return verifyPathEvidence(evidence, cwd, 'file');
    case 'artifact':
      return verifyPathEvidence(evidence, cwd, 'artifact');
    case 'git':
      return verifyGitEvidence(evidence, cwd);
    case 'test':
      return verifyTestEvidence(evidence, options.rerun);
    default:
      return { status: 'invalid', detail: `unknown evidence kind "${evidence.kind}"` };
  }
}
