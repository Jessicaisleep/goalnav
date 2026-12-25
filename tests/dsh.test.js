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

test('dsh-goalnav registers 10 tools and the summary + plan routes', () => {
  const { tools, routes } = makeHost();
  assert.deepEqual(
    [...tools.keys()].sort(),
    [
      'goalnav_accept',
      'goalnav_approve',
      'goalnav_claim',
      'goalnav_handoff',
      'goalnav_init',
      'goalnav_next',
      'goalnav_observe',
      'goalnav_select_route',
      'goalnav_status',
      'goalnav_submit_plan',
    ],
  );
  assert.equal(routes.length, 10);
  assert.deepEqual(
    routes.map((r) => r.path),
    [
      '/goalnav/summary',
      '/goalnav/plan',
      '/goalnav/approve',
      '/goalnav/accept',
      '/goalnav/route',
      '/goalnav/asset/dafeiyu/idle.webm',
      '/goalnav/asset/dafeiyu/work.webm',
      '/goalnav/asset/dafeiyu/done.webm',
      '/goalnav/asset/dafeiyu/blocked.webm',
      '/goalnav/asset/dafeiyu/think.webm',
    ],
  );
  assert.ok(routes.every((r) => r.kind === 'exact'));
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

    const blocked = await tools.get('goalnav_claim').execute({ root: project, node: 'n1', text: '未审批' }, {});
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, 'APPROVAL_REQUIRED');

    const approve = await tools.get('goalnav_approve').execute({ root: project }, {});
    assert.equal(approve.ok, true, JSON.stringify(approve));
    assert.equal(approve.summary.plan_approved, true);
    assert.equal(approve.summary.approval.approved_version, 1);

    writeFileSync(join(project, 'out.txt'), 'hello\n');
    const claim = await tools.get('goalnav_claim').execute(
      { root: project, node: 'n1', text: '写了 out.txt', evidence: [{ kind: 'file', path: 'out.txt' }], member: '研究员' },
      { agent: { id: 'child-session-1' } },
    );
    assert.equal(claim.ok, true, JSON.stringify(claim));
    assert.equal(claim.nodeStatus, 'done');
    assert.equal(claim.claim.member_session, 'child-session-1');
    assert.equal(claim.summary.progress.percent, 100);
    const memberRow = claim.summary.team.find((m) => m.label === '研究员');
    assert.ok(memberRow, 'team should list the claiming member');
    assert.equal(memberRow.node, 'n1');
    assert.equal(memberRow.kind, 'claim');

    const accept = await tools.get('goalnav_accept').execute(
      { root: project, node: 'n1', passed: true, note: '人工核对通过', member: '验收员' },
      {},
    );
    assert.equal(accept.ok, true, JSON.stringify(accept));
    assert.equal(accept.check.passed, true);
    assert.equal(accept.acceptance.status, 'passed');
    assert.ok(accept.summary.team.some((m) => m.label === '验收员' && m.kind === 'acceptance'));

    const reject = await tools.get('goalnav_accept').execute(
      { root: project, node: 'n1', passed: false, note: '复核失败' },
      {},
    );
    assert.equal(reject.ok, true, JSON.stringify(reject));
    assert.equal(reject.check.passed, false);
    assert.equal(reject.acceptance.status, 'failed');
    assert.ok(reject.state.traceback.chains.length >= 1);
    assert.ok(reject.summary.traceback.chains.length >= 1);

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

test('dsh-goalnav serves the mascot asset same-origin only', async () => {
  const { routes } = makeHost();
  const asset = routes.find((r) => r.path === '/goalnav/asset/dafeiyu/idle.webm');
  assert.ok(asset);
  const ok = await invokeRoute(asset, {
    method: 'GET',
    url: '/goalnav/asset/dafeiyu/idle.webm',
    headers: { host: '127.0.0.1:65523', 'sec-fetch-site': 'same-origin' },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers['content-type'], 'video/webm');
  assert.deepEqual([...ok.raw.subarray(0, 4)], [0x1a, 0x45, 0xdf, 0xa3]);
  assert.ok(ok.raw.length > 1000);

  const cross = await invokeRoute(asset, {
    method: 'GET',
    url: '/goalnav/asset/dafeiyu/idle.webm',
    headers: { host: '127.0.0.1:65523', origin: 'http://evil.example' },
  });
  assert.equal(cross.status, 403);

  const post = await invokeRoute(asset, {
    method: 'POST',
    url: '/goalnav/asset/dafeiyu/idle.webm',
    headers: { host: '127.0.0.1:65523', 'sec-fetch-site': 'same-origin' },
  });
  assert.equal(post.status, 405);
});

test('dsh-goalnav client helpers: team badges and mascot post', async () => {
  const prev = globalThis.window;
  let def = null;
  globalThis.window = { __ModuleLoader__: { load(d) { def = d; } } };
  try {
    await import(`../src/adapters/dsh/client.js?t=${Date.now()}`);
  } finally {
    if (prev === undefined) delete globalThis.window;
    else globalThis.window = prev;
  }
  assert.ok(def, 'client module registers itself');
  const plugin = def.factory((name) => (name === 'react' ? { createElement() {} } : {}));
  const { actorColor, actorInitial, memberLabel, teamByNode, fishNodeId, mascotState } = plugin._internal;

  assert.equal(actorInitial('研究员'), '研');
  assert.equal(actorInitial(''), 'A');
  assert.match(actorColor('研究员'), /^#[0-9a-f]{6}$/i);
  assert.equal(memberLabel({ actor: 'agent', member: '研究员', label: '研究员' }), '研究员');
  assert.equal(memberLabel({ actor: 'system', member: null }), 'system');

  const summary = {
    nodes: {
      active: [{ id: 'n2' }],
      pending: [{ id: 'start' }, { id: 'n3' }],
    },
    team: [
      { label: '研究员', node: 'n1', kind: 'claim' },
      { label: '验收员', node: 'n2', kind: 'acceptance' },
    ],
  };
  const plan = { nodes: [{ id: 'start', kind: 'start' }, { id: 'n2', kind: 'step' }] };
  assert.deepEqual(Object.keys(teamByNode(summary)).sort(), ['n1', 'n2']);
  // 活跃节点上有团队成员 → 大肥鱼落在该活跃节点
  assert.equal(fishNodeId(summary, plan), 'n2');
  // 没有活跃节点 → 落在第一个非 start 待办
  assert.equal(
    fishNodeId({ nodes: { active: [], pending: [{ id: 'start' }, { id: 'n3' }] }, team: [] }, plan),
    'n3',
  );
  // 什么都没了 → 回退到 start
  assert.equal(
    fishNodeId({ nodes: { active: [], pending: [] }, team: [] }, plan),
    'start',
  );
  // 大肥鱼动画状态
  assert.equal(mascotState({ nodes: { done: [{ id: 'n1' }], active: [], pending: [], stale: [], failed: [] }, plan_approved: {} }), 'done');
  assert.equal(mascotState({ nodes: { failed: [{ id: 'n2' }], done: [], active: [], pending: [] } }), 'blocked');
  assert.equal(mascotState({ nodes: { active: [{ id: 'n1' }], done: [], pending: [] }, plan_approved: {} }), 'work');
  assert.equal(
    mascotState({ nodes: { pending: [{ id: 'n3', kind: 'step' }], done: [], active: [] }, approval: { ready: false }, plan_approved: null }),
    'think',
  );
  assert.equal(
    mascotState({ nodes: { pending: [{ id: 'start', kind: 'start' }], done: [], active: [] }, approval: { ready: true }, plan_approved: { version: 1 } }),
    'idle',
  );
});

test('dsh sidebar 桌宠：每个活跃节点一条鱼，带成员名字与状态动画', async () => {
  globalThis.window = { __ModuleLoader__: { load(def) { globalThis.__dshDef = def } } };
  let def;
  const prev = globalThis.__dshDef;
  try {
    await import(`../src/adapters/dsh/client.js?t=${Date.now()}`);
    def = globalThis.__dshDef;
  } finally {
    if (prev === undefined) delete globalThis.__dshDef;
  }
  const plugin = def.factory((name) => (name === 'react' ? { createElement() {} } : {}));
  const { mascotMembers, mascotMemberAnim } = plugin._internal;
  const plan = {
    nodes: [
      { id: 'start', kind: 'start' },
      { id: 'n1', kind: 'step' },
      { id: 'n2', kind: 'step' },
      { id: 'goal', kind: 'goal' },
    ],
  };
  const summary = {
    nodes: {
      active: [{ id: 'n1' }, { id: 'n2' }],
      pending: [{ id: 'goal', kind: 'goal' }],
      done: [{ id: 'start' }],
      stale: [],
      failed: [],
    },
    team: [
      { label: '研究员', member: '研究员', actor: 'subagent', node: 'n1', kind: 'claim' },
      { label: '旧研究员', member: '旧研究员', actor: 'subagent', node: 'n1', kind: 'claim' },
      { label: '验收员', member: '验收员', actor: 'subagent', node: 'n2', kind: 'acceptance' },
    ],
  };
  const fishes = mascotMembers(summary, plan);
  assert.deepEqual(
    fishes.map((f) => [f.node, f.label]),
    [
      ['n1', '旧研究员'],
      ['n2', '验收员'],
    ],
  );
  assert.equal(fishes.every((f) => f.anim === 'work'), true);
  assert.match(fishes[0].color, /^#[0-9a-f]{6}$/i);

  // 没有活跃节点 → 退化为一条鱼：落点按 fishNodeId，标签取该节点最近成员，没有则「大肥鱼」
  const idle = mascotMembers(
    {
      nodes: { active: [], pending: [{ id: 'n1', kind: 'step' }], done: [{ id: 'start' }], stale: [], failed: [] },
      team: [{ label: '研究员', member: '研究员', node: 'n1', kind: 'claim' }],
    },
    plan,
  );
  assert.equal(idle.length, 1);
  assert.equal(idle[0].node, 'n1');
  assert.equal(idle[0].label, '研究员');
  assert.equal(idle[0].owner, true);

  assert.equal(
    mascotMembers(
      { nodes: { active: [], pending: [{ id: 'n1', kind: 'step' }], done: [], stale: [], failed: [] }, team: [] },
      plan,
    )[0].label,
    '大肥鱼',
  );

  // 子智能体目录：递归取 catalog；标签取任务短名；inactive 且未正常完成 → 异常中断提示。
  const { subagentDirectory } = plugin._internal;
  const snapshot = {
    byId: {
      c1: { sessionId: 'c1', running: true, projectionValues: { subagentTiming: { lastTurnCompleted: false } } },
      c2: { sessionId: 'c2', running: false, projectionValues: { subagentTiming: { lastTurnCompleted: true } } },
      c3: { sessionId: 'c3', running: false, projectionValues: {} },
      c4: { sessionId: 'c4', running: false, projectionValues: {} },
    },
    projectionsBySession: {
      parent: {
        values: {
          subagentCatalog: [
            { id: 'c1', name: 'researcher', label: '查资料', mode: 'continuable' },
            { id: 'c2', name: 'checker', label: '核对数字', mode: 'continuable' },
          ],
        },
      },
      c1: {
        values: {
          subagentCatalog: [{ id: 'c3', name: 'worker', label: '深层子任务', mode: 'one-shot' }],
        },
      },
    },
  };
  const dir = subagentDirectory(snapshot, 'parent');
  assert.deepEqual([...dir.keys()].sort(), ['c1', 'c2', 'c3']);
  assert.equal(dir.get('c1').abnormal, false);
  assert.equal(dir.get('c2').abnormal, false);
  assert.equal(dir.get('c3').abnormal, true);
  assert.equal(dir.get('c3').parentId, 'c1');

  const tagged = mascotMembers(
    {
      nodes: { active: [{ id: 'n1' }, { id: 'n2' }], pending: [], done: [], stale: [], failed: [] },
      team: [
        { label: '研究员', member: '研究员', actor: 'subagent', node: 'n1', kind: 'claim', session: 'c1' },
        { label: '验收员', member: '验收员', actor: 'subagent', node: 'n2', kind: 'claim', session: 'c3' },
      ],
    },
    plan,
    dir,
  );
  assert.deepEqual(
    tagged.map((f) => [f.label, f.tagged, f.session, f.mode, f.abnormal]),
    [
      ['查资料', true, 'c1', 'continuable', false],
      ['深层子任务', true, 'c3', 'one-shot', true],
    ],
  );
  assert.equal(tagged[1].hint, '会话异常中断');

  // 没有 member_session 的成员（主智能体）不出名字框。
  const plain = mascotMembers(summary, plan, dir);
  assert.equal(plain.every((f) => f.tagged === false), true);

  // 单个成员的动画：节点失败/受阻 → blocked；完成/验收通过 → done；待审批 → think；干活 → work
  assert.equal(mascotMemberAnim({ node: 'n1' }, { nodes: { failed: [{ id: 'n1' }] } }), 'blocked');
  assert.equal(mascotMemberAnim({ node: 'n1' }, { nodes: { done: [{ id: 'n1' }] } }), 'done');
  assert.equal(
    mascotMemberAnim(
      { node: 'n1', status: 'verified' },
      { nodes: { active: [{ id: 'n1' }] } },
    ),
    'done',
  );
  assert.equal(
    mascotMemberAnim(
      { node: 'n1' },
      { nodes: { active: [{ id: 'n1' }] }, approval: { ready: true }, plan_approved: null },
    ),
    'think',
  );
  assert.equal(
    mascotMemberAnim({ node: 'n1' }, { nodes: { active: [{ id: 'n1' }] }, plan_approved: { version: 1 } }),
    'work',
  );
});

test('dsh-goalnav：人在侧栏画 A→B 的连线后，模型从连线落点继续（HTTP 端到端）', async () => {
  const { tools, routes } = makeHost();
  const { dir, project } = makeProject();
  try {
    const plan = {
      goal_id: 'g-h',
      nodes: [
        { id: 'start', kind: 'start', title: '开始' },
        { id: 'read', kind: 'step', title: '读题', criteria: ['sc1'] },
        { id: 'a', kind: 'step', title: '方法A', criteria: ['sc1'] },
        { id: 'b', kind: 'step', title: '方法B', criteria: ['sc1'] },
        { id: 'verify', kind: 'step', title: '验证', criteria: ['sc1'] },
        { id: 'goal', kind: 'goal', title: '完成' },
      ],
      edges: [
        { from: 'start', to: 'read' },
        { from: 'read', to: 'a' },
        { from: 'a', to: 'verify' },
        { from: 'read', to: 'b' },
        { from: 'b', to: 'verify' },
        { from: 'verify', to: 'goal' },
      ],
      routes: [
        { id: 'r-a', name: '路线A', node_ids: ['read', 'a', 'verify'] },
        { id: 'r-b', name: '路线B', node_ids: ['read', 'b', 'verify'] },
      ],
    };
    const init = await tools
      .get('goalnav_init')
      .execute({ root: project, goal: { id: 'g-h', statement: '交接续跑', success_criteria: ['交付正确'] }, plan }, {});
    assert.equal(init.ok, true, JSON.stringify(init));
    assert.equal((await tools.get('goalnav_approve').execute({ root: project }, {})).ok, true);

    writeFileSync(join(project, 'out.txt'), 'ok\n');
    const ev = [{ kind: 'file', path: 'out.txt' }];
    assert.equal((await tools.get('goalnav_claim').execute({ root: project, node: 'read', text: '读完', evidence: ev }, {})).ok, true);
    assert.equal(
      (await tools.get('goalnav_claim').execute({ root: project, node: 'a', route: 'r-a', text: 'A 完成', evidence: ev }, {})).ok,
      true,
    );

    const planPost = routes.find((r) => r.path === '/goalnav/plan');
    const headers = { host: '127.0.0.1:65523', 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
    const saved = await invokeRoute(planPost, {
      method: 'POST',
      url: '/goalnav/plan',
      headers,
      body: JSON.stringify({
        root: project,
        reason: '人把路线 A 的 a 连到路线 B 的 b',
        plan: { ...plan, edges: [...plan.edges, { from: 'a', to: 'b' }] },
      }),
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.deepEqual(saved.json.saved.route_switch, {
      from: 'r-a',
      to: 'r-b',
      pending: true,
      edge: { from: 'a', to: 'b' },
    });
    // 连线只是发起交接请求：旧路线保持活动，等人/模型审查后确认。
    assert.equal(saved.json.summary.routing.selected_route.route, 'r-a');
    assert.equal(saved.json.summary.routing.selected_route.pending, true);
    assert.equal(saved.json.summary.handoff.status, 'pending');

    // 新版本重新审批后仍不能直接开新工作：必须先审查旧路线再 handoff。
    assert.equal((await tools.get('goalnav_approve').execute({ root: project }, {})).ok, true);
    const pendingNext = await tools.get('goalnav_next').execute({ root: project }, {});
    assert.deepEqual(pendingNext.next, []);
    assert.match(pendingNext.hint, /goalnav_handoff/);
    const blockedB = await tools.get('goalnav_claim').execute({ root: project, node: 'b', route: 'r-b', text: '抢跑' }, {});
    assert.equal(blockedB.ok, false);
    assert.equal(blockedB.code, 'HANDOFF_REVIEW_REQUIRED');

    const handoff = await tools.get('goalnav_handoff').execute(
      {
        root: project,
        route: 'r-b',
        entry_node: 'b',
        reviewed: ['read', 'a'],
        reason: '审查了 read 与 a：A 已完成，改从 B 的 b 继续',
      },
      {},
    );
    assert.equal(handoff.ok, true, JSON.stringify(handoff));
    assert.equal(handoff.handoff.status, 'accepted');
    assert.equal(handoff.handoff.entry_node, 'b');
    const next = await tools.get('goalnav_next').execute({ root: project }, {});
    assert.deepEqual(next.next.map((n) => [n.id, n.route]), [['b', 'r-b']]);

    // 侧栏路线芯片：POST /goalnav/route 不碰 git；当前活动路线 r-b 上只有共享的 read 有工作，
    // 没有独有节点的未完成工作，所以人切回 r-a 是允许的（pending=false）。
    const routePost = routes.find((r) => r.path === '/goalnav/route');
    const switched = await invokeRoute(routePost, {
      method: 'POST',
      url: '/goalnav/route',
      headers,
      body: JSON.stringify({ root: project, route: 'r-a' }),
    });
    assert.equal(switched.status, 200, JSON.stringify(switched.json));
    assert.equal(switched.json.summary.routing.selected_route.route, 'r-a');
    assert.equal(Boolean(switched.json.summary.routing.selected_route.pending), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function invokeRoute(route, request) {
  if (request.body !== undefined) {
    const buffer = Buffer.isBuffer(request.body) ? request.body : Buffer.from(String(request.body));
    request[Symbol.asyncIterator] = async function* () {
      yield buffer;
    };
  }
  let resolveEnd;
  const done = new Promise((r) => (resolveEnd = r));
  let status = 0;
  let headers = {};
  let raw = Buffer.alloc(0);
  const response = {
    writeHead(s, h) {
      status = s;
      headers = h ?? {};
    },
    end(text) {
      raw = text === undefined ? Buffer.alloc(0) : Buffer.isBuffer(text) ? text : Buffer.from(String(text));
      resolveEnd();
    },
  };
  await route.handler(request, response);
  await done;
  const text = raw.toString('utf8');
  let json = null;
  if (text !== '') {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  return { status, headers, raw, json };
}
