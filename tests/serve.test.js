import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { startGoalnavServer } from '../src/core/serve.js';
import { readEvents } from '../src/core/store.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI = path.join(ROOT, 'src', 'cli.js');
const DEMO = path.join(ROOT, 'examples', 'demo-cli-json');
const NOW = '2026-12-25T10:00:00.000Z';

function cli(args, cwd) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
}

test('serve: GET / renders live HTML, GET /version returns the fingerprint, writes are refused', async () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'goalnav-serve-'));
  assert.equal(cli(['init', '--file', path.join(DEMO, 'goal.json'), '--now', NOW], cwd).status, 0);
  assert.equal(cli(['plan', 'import', path.join(DEMO, 'plan.v1.json')], cwd).status, 0);
  const server = await startGoalnavServer({ cwd, host: '127.0.0.1', port: 0, now: NOW });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    assert.equal(page.headers.get('cache-control'), 'no-store');
    const html = await page.text();
    assert.match(html, /<!doctype html>/i);
    assert.match(html, /\/version/);
    assert.match(html, /setInterval/);

    const version = await fetch(`${base}/version`);
    assert.equal(version.status, 200);
    const before = await version.json();
    assert.deepEqual(Object.keys(before).sort(), ['eventsMtime', 'eventsSize', 'planVersion']);
    assert.equal(before.planVersion, 1);

    assert.equal(cli(['observe', '--node', 'n1', '--kind', 'note', '--summary', 'live', '--now', NOW], cwd).status, 0);
    const after = await (await fetch(`${base}/version`)).json();
    assert.equal(after.planVersion, 1);
    assert.ok(after.eventsSize > before.eventsSize, 'fingerprint must change after an append');

    const rendered = await (await fetch(`${base}/`)).text();
    assert.match(rendered, /live/);

    const post = await fetch(`${base}/`, { method: 'POST', body: 'x' });
    assert.equal(post.status, 405);
    const missing = await fetch(`${base}/nope`);
    assert.equal(missing.status, 404);
    const head = await fetch(`${base}/version`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');

    const eventsBefore = readEvents(path.join(cwd, '.goalnav')).length;
    assert.equal(cli(['status', '--json', '--now', NOW], cwd).status, 0);
    assert.equal(readEvents(path.join(cwd, '.goalnav')).length, eventsBefore);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('serve: uninitialized project answers 404 instead of 500', async () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'goalnav-serve-empty-'));
  const server = await startGoalnavServer({ cwd, host: '127.0.0.1', port: 0, now: NOW });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 404);
    assert.match(await page.text(), /not initialized/);
    const version = await fetch(`${base}/version`);
    assert.equal(version.status, 200);
    assert.deepEqual(await version.json(), { eventsMtime: 0, eventsSize: 0, planVersion: null });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(cwd, { recursive: true, force: true });
  }
});
