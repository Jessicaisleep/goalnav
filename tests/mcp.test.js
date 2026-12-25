import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const SERVER = fileURLToPath(new URL('../src/adapters/mcp/server.js', import.meta.url));

function parseResult(res) {
  assert.ok(res.content?.[0]?.type === 'text', 'tool result must carry text content');
  return JSON.parse(res.content[0].text);
}

async function connect(cwd) {
  const client = new Client({ name: 'goalnav-test', version: '0.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER],
    cwd,
    env: { ...process.env, GOALNAV_ROOT: cwd },
    stderr: 'pipe',
  });
  await client.connect(transport);
  return { client, transport };
}

test('MCP server lists the GoalNav tools and runs the full workflow over stdio', async () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'goalnav-mcp-'));
  const { client, transport } = await connect(cwd);
  try {
    const listed = await client.listTools();
    const names = listed.tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      'goalnav_accept',
      'goalnav_approve',
      'goalnav_calibrate',
      'goalnav_claim',
      'goalnav_handoff',
      'goalnav_init',
      'goalnav_next',
      'goalnav_observe',
      'goalnav_outcome',
      'goalnav_predict',
      'goalnav_replan',
      'goalnav_select_route',
      'goalnav_status',
      'goalnav_submit_plan',
    ]);

    const goal = {
      statement: 'Ship a tested feature',
      success_criteria: ['feature works', 'tests pass'],
    };
    const plan = {
      nodes: [
        { id: 'start', kind: 'start', title: 'Start', criteria: [] },
        { id: 'n1', kind: 'step', title: 'Implement', criteria: ['sc1'] },
        { id: 'n2', kind: 'step', title: 'Test', criteria: ['sc2'] },
        { id: 'goal', kind: 'goal', title: 'Done', criteria: ['sc1', 'sc2'] },
      ],
      edges: [
        { from: 'start', to: 'n1' },
        { from: 'n1', to: 'n2' },
        { from: 'n2', to: 'goal' },
      ],
    };

    const init = parseResult(
      await client.callTool({ name: 'goalnav_init', arguments: { goal, plan } }),
    );
    assert.equal(init.plan.version, 1);
    assert.equal(init.state.progress.covered, 0);

    const next1 = parseResult(await client.callTool({ name: 'goalnav_next', arguments: {} }));
    assert.deepEqual(next1.next.map((n) => n.id), ['n1']);
    assert.match(next1.hint, /n1/);

    const blocked = await client.callTool({
      name: 'goalnav_claim',
      arguments: { node: 'n1', text: 'before approval' },
    });
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0].text, /APPROVAL_REQUIRED/);

    const approved = parseResult(await client.callTool({ name: 'goalnav_approve', arguments: {} }));
    assert.equal(approved.version, 1);
    assert.equal(approved.already, false);
    assert.equal(approved.state.plan_approved, true);
    assert.equal(approved.state.approval.approved_version, 1);

    writeFileSync(path.join(cwd, 'feature.js'), 'export const ok = true;\n', 'utf8');
    const claim1 = parseResult(
      await client.callTool({
        name: 'goalnav_claim',
        arguments: { node: 'n1', text: 'feature works', evidence: [{ kind: 'file', path: 'feature.js' }] },
      }),
    );
    assert.equal(claim1.claim.status, 'verified');
    assert.equal(claim1.nodeStatus, 'done');

    const obs = parseResult(
      await client.callTool({
        name: 'goalnav_observe',
        arguments: { node: 'n1', kind: 'note', summary: 'manual check looked good' },
      }),
    );
    assert.equal(obs.observation.known, true);

    writeFileSync(path.join(cwd, 'test.log'), 'ok\n', 'utf8');
    const claim2 = parseResult(
      await client.callTool({
        name: 'goalnav_claim',
        arguments: { node: 'n2', text: 'tests pass', evidence: [{ kind: 'file', path: 'test.log' }] },
      }),
    );
    assert.equal(claim2.nodeStatus, 'done');

    const accepted = parseResult(
      await client.callTool({ name: 'goalnav_accept', arguments: { node: 'n2', passed: true, note: 'tests look right' } }),
    );
    assert.equal(accepted.check.passed, true);
    assert.equal(accepted.acceptance.status, 'passed');

    const status = parseResult(await client.callTool({ name: 'goalnav_status', arguments: {} }));
    assert.equal(status.progress.percent, 100);
    assert.equal(status.direction.verdict, 'advance');
    assert.deepEqual(status.drift, []);

    const next2 = parseResult(await client.callTool({ name: 'goalnav_next', arguments: {} }));
    assert.deepEqual(next2.next, []);
    assert.match(next2.hint, /covered/i);

    const bad = await client.callTool({
      name: 'goalnav_claim',
      arguments: { node: 'ghost', text: 'oops' },
    });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /unknown node "ghost"/);

    const again = await client.callTool({ name: 'goalnav_init', arguments: { goal } });
    assert.equal(again.isError, true);
    assert.match(again.content[0].text, /already initialized/);

    const plan2 = parseResult(
      await client.callTool({
        name: 'goalnav_submit_plan',
        arguments: { plan: { ...plan, nodes: [...plan.nodes, { id: 'n3', kind: 'step', title: 'Docs', criteria: [] }], edges: [...plan.edges, { from: 'n2', to: 'n3' }] } },
      }),
    );
    assert.equal(plan2.plan.version, 2);
  } finally {
    await client.close();
    await transport.close();
  }
});

test('MCP replan, predict, outcome and calibrate tools', async () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'goalnav-mcp-w6-'));
  const { client, transport } = await connect(cwd);
  try {
    const goal = { statement: 'Ship with calibration', success_criteria: ['tests pass'] };
    const plan = {
      nodes: [
        { id: 'start', kind: 'start', title: 'Start', criteria: [] },
        { id: 'n1', kind: 'step', title: 'Implement', criteria: ['sc1'] },
        { id: 'goal', kind: 'goal', title: 'Done', criteria: ['sc1'] },
      ],
      edges: [
        { from: 'start', to: 'n1' },
        { from: 'n1', to: 'goal' },
      ],
      routes: [{ id: 'main', name: 'Main', node_ids: ['n1'], card: {
        expected_evidence: 'test output', cost: {
          steps: { min: 1, max: 2 }, tokens: { min: 100, max: 200 }, time: { min: 1, max: 2 },
        }, risk: 'low', reversibility: 'easy', falsification: 'tests fail', validation: 'node --test',
      } }],
    };
    const init = parseResult(await client.callTool({ name: 'goalnav_init', arguments: { goal, plan } }));
    assert.equal(init.plan.version, 1);

    const pred = parseResult(
      await client.callTool({ name: 'goalnav_predict', arguments: { route: 'main', p: 0.75, validation: 'node --test' } }),
    );
    assert.equal(pred.prediction.route, 'main');
    assert.equal(pred.prediction.p, 0.75);

    const outcome = parseResult(
      await client.callTool({ name: 'goalnav_outcome', arguments: { route: 'main', success: true } }),
    );
    assert.equal(outcome.outcome.success, true);

    const cal = parseResult(await client.callTool({ name: 'goalnav_calibrate', arguments: {} }));
    assert.equal(cal.n_pairs, 1);
    assert.ok(Math.abs(cal.brier - 0.0625) < 1e-12);

    const replan = parseResult(
      await client.callTool({
        name: 'goalnav_replan',
        arguments: {
          reason: 'add docs step',
          plan: {
            ...plan,
            nodes: [...plan.nodes, { id: 'n2', kind: 'step', title: 'Docs', criteria: [] }],
            edges: [{ from: 'start', to: 'n1' }, { from: 'n1', to: 'n2' }, { from: 'n2', to: 'goal' }],
          },
        },
      }),
    );
    assert.equal(replan.plan.version, 2);
    assert.equal(replan.previous_version, 1);
    assert.equal(replan.diff.nodes.added[0].id, 'n2');
    assert.equal(replan.state.plan.version, 2);
  } finally {
    await client.close();
    await transport.close();
  }
});
