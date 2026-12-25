import { createServer } from 'node:http';
import { statSync } from 'node:fs';
import path from 'node:path';
import { readEvents, readGoal, readLatestPlan, resolveRoot } from './store.js';
import { computeState } from './state.js';
import { renderHtml } from '../view/render.js';
import { buildVerdictTimeline } from './report.js';

/**
 * Filesystem fingerprint used by the live view poller (架构设计.md §6.5).
 * @param {string} root  .goalnav directory
 */
export function versionInfo(root) {
  let eventsMtime = 0;
  let eventsSize = 0;
  try {
    const st = statSync(path.join(root, 'events.jsonl'));
    eventsMtime = st.mtimeMs;
    eventsSize = st.size;
  } catch {
    // no events yet: keep zeros
  }
  let planVersion = null;
  try {
    planVersion = readLatestPlan(root)?.version ?? null;
  } catch {
    // unreadable plan: report null, the / request will surface the error
  }
  return { eventsMtime, eventsSize, planVersion };
}

/**
 * Read-only local HTTP server: GET / derives fresh state and renders HTML;
 * GET /version returns the change fingerprint. No write endpoints, no CORS.
 *
 * @param {{cwd?: string, root?: string, now?: string}} [options]
 * @returns {import('node:http').Server}
 */
export function createGoalnavServer({ cwd = process.cwd(), root, now } = {}) {
  const dir = root ?? resolveRoot(cwd);
  return createServer((req, res) => {
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
      res.end('method not allowed\n');
      return;
    }
    let pathname;
    try {
      pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('bad request\n');
      return;
    }
    if (pathname === '/version') {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(method === 'HEAD' ? undefined : JSON.stringify(versionInfo(dir)));
      return;
    }
    if (pathname === '/' || pathname === '/index.html') {
      try {
        const goal = readGoal(dir);
        if (!goal) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('goalnav not initialized\n');
          return;
        }
        const plan = readLatestPlan(dir);
        const events = readEvents(dir);
        const state = computeState({
          goal,
          plan,
          events,
          cwd,
          ...(now !== undefined ? { now } : {}),
        });
        const timeline = events.length
          ? buildVerdictTimeline({ root: dir, cwd, now: state.generated_at, at: events.length - 1 })
          : [];
        const html = renderHtml(state, { live: true, timeline });
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(method === 'HEAD' ? undefined : html);
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`error: ${err.message}\n`);
      }
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('not found\n');
  });
}

/**
 * Start listening on 127.0.0.1 (or an explicit host) and resolve with the
 * bound server once ready.
 */
export function startGoalnavServer({ cwd = process.cwd(), root, host = '127.0.0.1', port = 3199, now } = {}) {
  const server = createGoalnavServer({ cwd, root, now });
  return new Promise((resolve, reject) => {
    const onError = (err) => reject(err);
    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      resolve(server);
    });
  });
}
