import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { resolveCommit, verifyEvidence } from '../src/core/evidence.js';
import { sha256File } from '../src/core/hash.js';

function tempDir(prefix) {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

function git(cwd, ...args) {
  const res = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    cwd,
    encoding: 'utf8',
  });
  assert.equal(res.status, 0, `git ${args.join(' ')} failed: ${res.stderr}`);
  return res;
}

test('file evidence is verified when the file exists and the snapshot matches', () => {
  const cwd = tempDir('goalnav-ev-file-');
  writeFileSync(path.join(cwd, 'a.txt'), 'hello\n', 'utf8');
  const sha = sha256File(path.join(cwd, 'a.txt'));

  const plain = verifyEvidence({ kind: 'file', path: 'a.txt' }, cwd);
  assert.equal(plain.status, 'verified');
  assert.equal(plain.actual_sha256, sha);

  const snapshot = verifyEvidence({ kind: 'file', path: 'a.txt', sha256: sha }, cwd);
  assert.equal(snapshot.status, 'verified');
  assert.equal(snapshot.actual_sha256, sha);
});

test('file evidence is invalid when missing and stale when the digest changed', () => {
  const cwd = tempDir('goalnav-ev-stale-');
  const file = path.join(cwd, 'a.txt');
  writeFileSync(file, 'first\n', 'utf8');
  const oldSha = sha256File(file);

  assert.equal(verifyEvidence({ kind: 'file', path: 'missing.txt' }, cwd).status, 'invalid');
  assert.equal(verifyEvidence({ kind: 'file', path: '.' }, cwd).status, 'invalid');

  writeFileSync(file, 'second\n', 'utf8');
  const res = verifyEvidence({ kind: 'file', path: 'a.txt', sha256: oldSha }, cwd);
  assert.equal(res.status, 'stale');
  assert.notEqual(res.actual_sha256, oldSha);
});

test('git evidence verifies HEAD and a path inside that commit', () => {
  const repo = tempDir('goalnav-ev-git-');
  git(repo, 'init', '-q');
  writeFileSync(path.join(repo, 'a.txt'), 'hello\n', 'utf8');
  git(repo, 'add', 'a.txt');
  git(repo, 'commit', '-q', '-m', 'init');

  const full = resolveCommit('HEAD', repo);
  assert.match(full, /^[0-9a-f]{40}$/);
  assert.equal(resolveCommit('nope-not-a-ref', repo), null);

  const head = verifyEvidence({ kind: 'git', commit: 'HEAD' }, repo);
  assert.equal(head.status, 'verified');
  assert.equal(head.commit, full);

  const withPath = verifyEvidence({ kind: 'git', commit: 'HEAD', path: 'a.txt' }, repo);
  assert.equal(withPath.status, 'verified');
  assert.equal(withPath.commit, full);

  assert.equal(verifyEvidence({ kind: 'git', commit: 'HEAD', path: 'missing.txt' }, repo).status, 'invalid');
  assert.equal(
    verifyEvidence({ kind: 'git', commit: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef' }, repo).status,
    'invalid',
  );
});

test('test evidence records exit 0, rejects non-zero, and never executes the command', () => {
  const cwd = tempDir('goalnav-ev-test-');
  const marker = path.join(cwd, 'ran.txt');
  const cmd = `node -e "require('fs').writeFileSync(process.argv[1],'x')" "${marker}"`;

  const ok = verifyEvidence({ kind: 'test', cmd, exit: 0 }, cwd);
  assert.equal(ok.status, 'recorded');
  assert.equal(existsSync(marker), false);

  assert.equal(verifyEvidence({ kind: 'test', cmd, exit: 1 }, cwd).status, 'invalid');
  assert.equal(verifyEvidence({ kind: 'test', cmd: '', exit: 0 }, cwd).status, 'invalid');
  assert.equal(verifyEvidence({ kind: 'test', cmd }, cwd).status, 'invalid');
});
