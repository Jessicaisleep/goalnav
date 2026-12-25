import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { RouteSchema, RouteWithCardSchema } from '../schema/route.js';
import { buildAdjacency, reachable } from '../schema/plan.js';

// ------------------------------------------------------------------ route validation

function issueFromZod(error) {
  return (error.issues ?? []).map((i) => ({
    path: i.path.join('.') || '(root)',
    code: i.params?.code ?? i.code,
    message: i.message,
  }));
}

/**
 * Validate one route against a plan: schema, node references, connectivity
 * (start → first waypoint, last waypoint → goal) and no duplicate waypoints.
 * `requireCard` (default true) demands the complete W5 route card.
 *
 * @returns {{valid:boolean, errors:{path:string,code:string,message:string}[], route:object|null}}
 */
export function validateRouteAgainstPlan(plan, input, { requireCard = true } = {}) {
  const schema = requireCard ? RouteWithCardSchema : RouteSchema;
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    return { valid: false, errors: issueFromZod(parsed.error), route: null };
  }
  const route = parsed.data;
  const errors = [];
  const nodes = Array.isArray(plan?.nodes) ? plan.nodes : [];
  const nodeIds = new Set(nodes.map((n) => n.id));
  const seen = new Set();
  route.node_ids.forEach((nodeId, j) => {
    if (!nodeIds.has(nodeId)) {
      errors.push({
        path: `node_ids.${j}`,
        code: 'unknown-route-node',
        message: `route "${route.id}" references unknown node "${nodeId}"`,
      });
    }
    if (seen.has(nodeId)) {
      errors.push({
        path: `node_ids.${j}`,
        code: 'duplicate-route-node',
        message: `route "${route.id}" lists node "${nodeId}" more than once`,
      });
    }
    seen.add(nodeId);
  });
  const start = nodes.find((n) => n.kind === 'start');
  const goal = nodes.find((n) => n.kind === 'goal');
  const adjacency = buildAdjacency(plan, nodeIds);
  const first = route.node_ids[0];
  const last = route.node_ids[route.node_ids.length - 1];
  if (start && nodeIds.has(first) && !reachable(adjacency, start.id, first)) {
    errors.push({
      path: 'node_ids.0',
      code: 'route-not-connected',
      message: `route "${route.id}" cannot be reached from start "${start.id}"`,
    });
  }
  if (goal && nodeIds.has(last) && !reachable(adjacency, last, goal.id)) {
    errors.push({
      path: `node_ids.${route.node_ids.length - 1}`,
      code: 'route-not-connected',
      message: `route "${route.id}" cannot reach goal "${goal.id}"`,
    });
  }
  return { valid: errors.length === 0, errors, route };
}

// ------------------------------------------------------------------ route skeletons

/**
 * Deterministic candidate routes for `goalnav plan route --out`:
 * up to `max` start→goal paths from the DAG, distinct by waypoint set.
 * When the DAG has fewer paths than `max`, shorter variants of the main path
 * are derived. Cards are left empty for the host agent to fill in.
 */
export function generateRouteSkeletons(plan, { max = 3 } = {}) {
  const nodes = Array.isArray(plan?.nodes) ? plan.nodes : [];
  const start = nodes.find((n) => n.kind === 'start');
  const goal = nodes.find((n) => n.kind === 'goal');
  if (!start || !goal) return [];
  const adjacency = buildAdjacency(plan, new Set(nodes.map((n) => n.id)));
  const paths = [];
  const limit = 500;
  const walk = (id, acc) => {
    if (paths.length >= limit) return;
    if (id === goal.id) {
      paths.push([...acc]);
      return;
    }
    for (const next of adjacency.get(id) ?? []) {
      if (acc.includes(next)) continue;
      acc.push(next);
      walk(next, acc);
      acc.pop();
      if (paths.length >= limit) return;
    }
  };
  walk(start.id, [start.id]);
  const toWaypoints = (p) => {
    const mids = p.filter((id) => id !== start.id && id !== goal.id);
    return mids.length > 0 ? mids : [goal.id];
  };
  paths.sort((a, b) => a.length - b.length || a.join('\u0000').localeCompare(b.join('\u0000')));
  const chosen = [];
  const seen = new Set();
  const add = (ids) => {
    const key = ids.join('\u0000');
    if (seen.has(key)) return false;
    seen.add(key);
    chosen.push(ids);
    return true;
  };
  for (const p of paths) {
    add(toWaypoints(p));
    if (chosen.length >= max) break;
  }
  if (chosen.length === 0) chosen.push([goal.id]);
  if (chosen.length < max) {
    const base = chosen[0];
    for (let i = 0; i < base.length && chosen.length < max; i++) {
      const variant = base.filter((_, idx) => idx !== i);
      add(variant.length > 0 ? variant : [goal.id]);
    }
  }
  while (chosen.length < max) {
    if (!add([goal.id])) break;
  }
  const existing = new Set((plan?.routes ?? []).map((r) => r.id));
  const out = [];
  for (const nodeIds of chosen.slice(0, max)) {
    let n = out.length + 1;
    while (existing.has(`r${n}`)) n += 1;
    existing.add(`r${n}`);
    out.push({
      id: `r${n}`,
      name: `路线候选 ${out.length + 1}（示意，待填写卡片）`,
      node_ids: nodeIds,
      card: null,
    });
  }
  return out;
}

// ------------------------------------------------------------------ git branches

function git(workdir, args) {
  const res = spawnSync('git', ['-C', workdir, ...args], { encoding: 'utf8', windowsHide: true });
  if (res.error) {
    return { ok: false, status: null, stdout: '', stderr: res.error.message };
  }
  return {
    ok: res.status === 0,
    status: res.status,
    stdout: (res.stdout ?? '').trim(),
    stderr: (res.stderr ?? '').trim(),
  };
}

export function sanitizeRefPart(value) {
  const cleaned = String(value ?? '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 48);
  return cleaned || 'route';
}

/** Branch name policy: goalnav/<goalId>/<routeId>. */
export function routeBranchName(goalId, routeId) {
  return `goalnav/${sanitizeRefPart(goalId)}/${sanitizeRefPart(routeId)}`;
}

export function gitRepoInfo(workdir) {
  const inside = git(workdir, ['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok || inside.stdout !== 'true') return { repo: false };
  const branchRes = git(workdir, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  const status = git(workdir, ['status', '--porcelain']);
  return {
    repo: true,
    branch: branchRes.ok ? branchRes.stdout : null,
    dirty: status.ok && status.stdout.length > 0,
  };
}

function ensureLedgerExcluded(workdir) {
  const tracked = git(workdir, ['ls-files', '--', '.goalnav']);
  if (tracked.ok && tracked.stdout.length > 0) {
    const err = new Error(
      'the goalnav ledger (.goalnav) is tracked by git; untrack it and ignore it before switching branches ' +
        '(git rm -r --cached .goalnav && add ".goalnav/" to .gitignore) so events survive branch switches',
    );
    err.code = 'LEDGER_TRACKED';
    throw err;
  }
  const ignored = git(workdir, ['check-ignore', '-q', '.goalnav']);
  if (ignored.ok) return;
  const excludeRes = git(workdir, ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude']);
  if (!excludeRes.ok || excludeRes.stdout === '') return;
  const excludePath = excludeRes.stdout;
  let content = '';
  try {
    content = readFileSync(excludePath, 'utf8');
  } catch {
    content = '';
  }
  if (!content.split(/\r?\n/).includes('.goalnav/')) {
    mkdirSync(path.dirname(excludePath), { recursive: true });
    appendFileSync(excludePath, `${content.length > 0 && !content.endsWith('\n') ? '\n' : ''}.goalnav/\n`);
  }
}

/**
 * Switch to the route's git branch, committing WIP first so nothing is lost.
 * The .goalnav ledger is kept out of git (never checked out over) so events
 * and evidence remain intact across branch switches.
 *
 * @returns {{repo:boolean, branch:string|null, from:string|null, created:boolean,
 *            switched:boolean, wipCommit:string|null}}
 */
export function switchRouteBranch({ workdir, goalId, routeId, now = new Date().toISOString() }) {
  const info = gitRepoInfo(workdir);
  if (!info.repo) {
    return { repo: false, branch: null, from: null, created: false, switched: false, wipCommit: null };
  }
  const target = routeBranchName(goalId, routeId);
  const from = info.branch;
  if (from === target) {
    return { repo: true, branch: target, from, created: false, switched: false, wipCommit: null };
  }
  ensureLedgerExcluded(workdir);

  let wipCommit = null;
  const statusBefore = git(workdir, ['status', '--porcelain']);
  if (!statusBefore.ok) {
    throw new Error(`git status failed: ${statusBefore.stderr || statusBefore.stdout}`);
  }
  if (statusBefore.stdout.length > 0) {
    const add = git(workdir, ['add', '-A']);
    if (!add.ok) throw new Error(`git add failed: ${add.stderr || add.stdout}`);
    const staged = git(workdir, ['diff', '--cached', '--quiet']);
    if (staged.status === 1) {
      const commit = git(workdir, [
        '-c',
        'user.name=GoalNav',
        '-c',
        'user.email=goalnav@local',
        'commit',
        '-m',
        `goalnav: WIP before switching to ${target} (${now})`,
      ]);
      if (!commit.ok) {
        throw new Error(`git commit (WIP) failed: ${commit.stderr || commit.stdout}`);
      }
      wipCommit = git(workdir, ['rev-parse', 'HEAD']).stdout || null;
    }
    const leftover = git(workdir, ['status', '--porcelain']);
    if (leftover.ok && leftover.stdout.length > 0) {
      throw new Error(`working tree is not clean after staging:\n${leftover.stdout}`);
    }
  }

  const exists = git(workdir, ['rev-parse', '--verify', '--quiet', `refs/heads/${target}`]).ok;
  const checkout = git(workdir, exists ? ['checkout', target] : ['checkout', '-b', target]);
  if (!checkout.ok) {
    throw new Error(`git checkout ${target} failed: ${checkout.stderr || checkout.stdout}`);
  }
  const statusAfter = git(workdir, ['status', '--porcelain']);
  if (!statusAfter.ok || statusAfter.stdout.length > 0) {
    throw new Error(`working tree is not clean after switching to ${target}:\n${statusAfter.stdout || statusAfter.stderr}`);
  }
  return { repo: true, branch: target, from, created: !exists, switched: true, wipCommit };
}

// ------------------------------------------------------------------ optional LLM

function stripCodeFence(text) {
  const trimmed = String(text ?? '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return fenced ? fenced[1].trim() : trimmed;
}

/**
 * Optional LLM endpoint (OpenAI chat-completions compatible) that proposes
 * routes; the CLI still validates and registers them via `plan route --file`.
 */
export async function requestRoutesFromLlm({
  endpoint,
  model = 'gpt-4o-mini',
  apiKey,
  goal,
  plan,
  max = 3,
} = {}) {
  const nodeSummary = (plan?.nodes ?? []).map((n) => `${n.id} (${n.kind}): ${n.title}`).join('\n');
  const edgeSummary = (plan?.edges ?? []).map((e) => `${e.from} -> ${e.to}`).join('\n');
  const prompt = [
    'You are planning candidate routes for a long-horizon agent task.',
    `Produce 2-${max} candidate routes through the plan DAG below.`,
    'Respond with ONLY a JSON array of route objects (no prose, no code fence). Each route:',
    '{"id":"r1","name":"...","node_ids":["<node id>", ...],"card":{"expected_evidence":"...","cost":{"steps":{"min":1,"max":3},"tokens":{"min":100,"max":300},"time":{"min":1,"max":5}},"risk":"...","reversibility":"easy|moderate|hard","falsification":"...","validation":"..."}}',
    'Rules: node_ids must reference existing non-start nodes; the first must be reachable from start; the last must reach the goal; card fields are mandatory; keep it concise; write in the goal\'s language.',
    '',
    `Goal: ${goal?.statement ?? ''}`,
    `Success criteria:\n${(goal?.success_criteria ?? []).map((c) => `- [${c.id}] ${c.text}`).join('\n')}`,
    `Plan nodes:\n${nodeSummary}`,
    `Plan edges:\n${edgeSummary}`,
  ].join('\n');
  let res;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
  } catch (err) {
    throw new Error(`LLM endpoint ${endpoint} unreachable: ${err.message}`);
  }
  if (!res.ok) {
    throw new Error(`LLM endpoint ${endpoint} returned HTTP ${res.status}`);
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content ?? data?.content ?? data?.routes;
  if (typeof content === 'string') {
    try {
      return JSON.parse(stripCodeFence(content));
    } catch (err) {
      throw new Error(`LLM response is not valid JSON: ${err.message}`);
    }
  }
  if (Array.isArray(content)) return content;
  throw new Error('LLM response has no routes (expected choices[0].message.content)');
}
