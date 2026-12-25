import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../src/adapters/dsh/index.js';

function makeHost() {
  const tools = new Map();
  const routes = [];
  const ctx = {
    tools: {
      register(def) {
        tools.set(def.name, def);
        return () => tools.delete(def.name);
      },
    },
    effect(fn) {
      fn();
    },
    inject(_names, cb) {
      cb({
        get(name) {
          if (name !== 'webServer') return undefined;
          return {
            register(route) {
              routes.push(route);
              return () => {
                const i = routes.indexOf(route);
                if (i >= 0) routes.splice(i, 1);
              };
            },
          };
        },
        effect(fn) {
          fn();
        },
      });
    },
  };
  apply(ctx);
  return { tools, routes };
}

function makeProject() {
  const dir = mkdtempSync(join(tmpdir(), 'goalnav-dsh-'));
  const project = join(dir, 'proj');
  mkdirSync(project, { recursive: true });
  return { dir, project };
}

const PLAN = {
  goal_id: 'g-dsh',
  nodes: [
    { id: 'start', title: '开始', kind: 'start' },
    { id: 'n1', title: '写文件', kind: 'step', criteria: ['sc1'] },
    { id: 'goal', title: '完成', kind: 'goal' },
  ],
  edges: [
    { from: 'start', to: 'n1' },
    { from: 'n1', to: 'goal' },
  ],
};

test('dsh-goalnav registers 6 tools and the summary route', () => {
  const { tools, routes } = makeHost();
  assert.deepEqual(
    [...tools.keys()].sort(),
    ['goalnav_claim', 'goalnav_init', 'goalnav_next', 'goalnav_observe', 'goalnav_status', 'goalnav_submit_plan'],
  );
  assert.equal(routes.length, 1);
  assert.equal(routes[0].path, '/goalnav/summary');
  assert.equal(routes[0].kind, 'exact');
});

test('dsh-goalnav tools run a full loop through session layer', async () => {
  const { tools } = makeHost();
  const { dir, project } = makeProject();
  try {
    const init = await tools.get('goalnav_init').execute(
      {
        root: project,
        goal: { id: 'g-dsh', statement: '演示目标', success_criteria: ['写文件'] },
        plan: PLAN,
      },
      {},
    );
    assert.equal(init.ok, true);
    assert.equal(init.summary.progress.percent, 0);

    const next = await tools.get('goalnav_next').execute({ root: project }, {});
    assert.equal(next.ok, true);
    assert.equal(next.next[0].id, 'n1');

    writeFileSync(join(project, 'out.txt'), 'hello\n');
    const claim = await tools.get('goalnav_claim').execute(
      { root: project, node: 'n1', text: '写了 out.txt', evidence: [{ kind: 'file', path: 'out.txt' }] },
      {},
    );
    assert.equal(claim.ok, true, JSON.stringify(claim));
    assert.equal(claim.nodeStatus, 'done');
    assert.equal(claim.summary.progress.percent, 100);

    const observe = await tools.get('goalnav_observe').execute(
      { root: project, summary: '测试通过', node: 'n1', kind: 'note' },
      {},
    );
    assert.equal(observe.ok, true);

    const status = await tools.get('goalnav_status').execute({ root: project }, {});
    assert.equal(status.ok, true);
    assert.equal(status.summary.progress.covered, 1);

    const rendered = tools.get('goalnav_status').output.render({}, status);
    assert.equal(rendered[0].type, 'text');
    assert.match(rendered[0].text, /"ok": true/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('dsh-goalnav route serves same-origin summary JSON', async () => {
  const { tools, routes } = makeHost();
  const { dir, project } = makeProject();
  try {
    // 未初始化 → 200 {initialized:false}
    const out1 = await invokeRoute(routes[0], { method: 'GET', url: `/goalnav/summary?root=${encodeURIComponent(project)}`, headers: { host: '127.0.0.1:65523', 'sec-fetch-site': 'same-origin' } });
    assert.equal(out1.status, 200);
    assert.equal(out1.json.initialized, false);

    await tools.get('goalnav_init').execute(
      { root: project, goal: { id: 'g-dsh', statement: '演示目标', success_criteria: ['写文件'] }, plan: PLAN },
      {},
    );

    const out2 = await invokeRoute(routes[0], { method: 'GET', url: `/goalnav/summary?root=${encodeURIComponent(project)}`, headers: { host: '127.0.0.1:65523', 'sec-fetch-site': 'same-origin' } });
    assert.equal(out2.status, 200);
    assert.equal(out2.json.initialized, true);
    assert.equal(out2.json.summary.goal.statement, '演示目标');

    // 跨站被拒
    const out3 = await invokeRoute(routes[0], { method: 'GET', url: '/goalnav/summary', headers: { host: '127.0.0.1:65523', origin: 'http://evil.example' } });
    assert.equal(out3.status, 403);

    // 非 GET 被拒
    const out4 = await invokeRoute(routes[0], { method: 'POST', url: '/goalnav/summary', headers: { host: '127.0.0.1:65523', 'sec-fetch-site': 'same-origin' } });
    assert.equal(out4.status, 405);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function invokeRoute(route, request) {
  let resolveEnd;
  const done = new Promise((r) => (resolveEnd = r));
  let status = 0;
  let body = '';
  const response = {
    writeHead(s, _headers) {
      status = s;
    },
    end(text) {
      body = String(text ?? '');
      resolveEnd();
    },
  };
  await route.handler(request, response);
  await done;
  return { status, json: body === '' ? null : JSON.parse(body) };
}
