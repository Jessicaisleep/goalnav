#!/usr/bin/env node
/**
 * Sync a GoalNav goal + plan to GitHub Issues.
 *
 *   GITHUB_TOKEN=... node scripts/github-sync.mjs \
 *     --goal tasks/v0.4.0/goal.json --plan tasks/v0.4.0/plan.json \
 *     --repo owner/name [--dry-run] [--update]
 *
 * - creates/updates one issue per plan node (marker <!-- goalnav:node=ID -->)
 * - links the goal issue -> step issues as sub-issues
 * - adds blocked_by dependencies for plan edges (blocker -> task)
 * - includes a Mermaid flowchart in the goal issue body (GitHub renders it)
 * - writes a node -> issue mapping json next to the plan (github-map.json)
 *
 * Token is read from --token or GITHUB_TOKEN; never printed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { validatePlan } from '../src/core/validate-plan.js';
import {
  buildMermaid,
  dependencyPairs,
  issueDrafts,
  nodeMarkerOf,
} from '../src/core/github-plan.js';

const API = 'https://api.github.com';
const PREVIEW = 'application/vnd.github+json';

function parseArgs(argv) {
  const args = { dryRun: false, update: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--dry-run') args.dryRun = true;
    else if (a === '--update') args.update = true;
    else if (a === '--goal') args.goal = next();
    else if (a === '--plan') args.plan = next();
    else if (a === '--repo') args.repo = next();
    else if (a === '--token') args.token = next();
    else if (a === '--map') args.map = next();
    else if (a === '--version') args.version = next();
    else throw new Error(`unknown argument: ${a}`);
  }
  return args;
}

function repoFromOrigin() {
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
    const m = /github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?$/.exec(url);
    if (m) return `${m[1]}/${m[2]}`;
  } catch {
    // fall through
  }
  return null;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(token, method, route, body, { allow = [] } = {}) {
  const maxAttempts = 5;
  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let res;
    let text;
    try {
      res = await fetch(`${API}${route}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: PREVIEW,
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json',
          'User-Agent': 'goalnav-github-sync',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      });
      text = await res.text();
    } catch (err) {
      // GitHub connectivity is intermittently reset on this network: retry.
      lastError = err;
      if (attempt < maxAttempts) {
        await sleep(800 * attempt);
        continue;
      }
      throw new Error(`${method} ${route} -> ${err.cause?.code ?? err.message}`);
    }
    if (res.status === 204) return null;
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (res.status >= 500 && attempt < maxAttempts) {
      lastError = new Error(`HTTP ${res.status}`);
      await sleep(800 * attempt);
      continue;
    }
    if (!res.ok && !allow.includes(res.status)) {
      const detail = data && typeof data === 'object' ? data.message ?? JSON.stringify(data) : String(data);
      throw new Error(`${method} ${route} -> HTTP ${res.status}: ${detail}`);
    }
    return res.ok ? data : null;
  }
  throw new Error(`${method} ${route} -> ${lastError?.message ?? 'unknown error'}`);
}

async function listAllIssues(token, repo) {
  const all = [];
  for (let page = 1; page <= 20; page += 1) {
    const batch = await request(token, 'GET', `/repos/${repo}/issues?state=all&per_page=100&page=${page}`);
    if (!batch || batch.length === 0) break;
    all.push(...batch.filter((issue) => !issue.pull_request));
    if (batch.length < 100) break;
  }
  return all;
}

async function main() {
  const cwd = process.cwd();
  const args = parseArgs(process.argv.slice(2));
  const goalPath = path.resolve(cwd, args.goal ?? 'tasks/v0.4.0/goal.json');
  const planPath = path.resolve(cwd, args.plan ?? 'tasks/v0.4.0/plan.json');
  const repo = args.repo ?? repoFromOrigin();
  if (!repo) throw new Error('no --repo and no GitHub origin remote');
  const goal = readJson(goalPath);
  const plan = readJson(planPath);
  const planVersion = args.version ?? `v${JSON.parse(fs.readFileSync(path.resolve(cwd, 'package.json'), 'utf8')).version}`;

  const check = validatePlan(plan, goal);
  if (!check.valid) {
    console.error('plan validation failed:');
    for (const e of check.errors) console.error(`  [${e.code}] ${e.path}: ${e.message}`);
    process.exit(1);
  }

  const drafts = issueDrafts(plan, goal, { version: planVersion });
  const deps = dependencyPairs(plan);
  const mermaid = buildMermaid(plan);
  const goalDraft = drafts.find((d) => d.isGoal);
  if (goalDraft) {
    goalDraft.body = `${goalDraft.body.replace('\n## 验收标准', `\n## 拓扑图\n\n\`\`\`mermaid\n${mermaid}\n\`\`\`\n\n## 验收标准`)}`;
  }

  if (args.dryRun) {
    for (const d of drafts) {
      console.log(`--- ${d.nodeId} (${d.kind}) ${d.title}`);
      console.log(`labels: ${d.labels.join(', ')}`);
    }
    console.log('--- mermaid ---');
    console.log(mermaid);
    console.log('--- dependencies (to blocked_by from) ---');
    for (const d of deps) console.log(`  ${d.to} blocked_by ${d.from}`);
    return;
  }

  const token = args.token ?? process.env.GITHUB_TOKEN;
  if (!token) throw new Error('missing token: set GITHUB_TOKEN or pass --token');
  const me = await request(token, 'GET', '/user');
  console.log(`token ok: ${me.login} -> ${repo}`);

  // labels (ignore 422 = already exists)
  const labelColors = {
    goalnav: '1d76db',
    'kind:goal': '0e8a16',
    'kind:step': '5319e7',
    'kind:milestone': 'bfd4f2',
    'kind:decision': 'fbca04',
  };
  const needed = new Set(drafts.flatMap((d) => d.labels));
  for (const name of needed) {
    await request(token, 'POST', `/repos/${repo}/labels`, { name, color: labelColors[name] ?? 'd4c5f9' }, { allow: [422] });
  }

  // existing issues by marker
  const issues = await listAllIssues(token, repo);
  const byNode = new Map();
  for (const issue of issues) {
    const marker = nodeMarkerOf(issue.body);
    if (marker) byNode.set(marker, issue);
  }

  const map = {};
  for (const draft of drafts) {
    const existing = byNode.get(draft.nodeId);
    let issue;
    if (existing) {
      issue = existing;
      if (args.update && (existing.title !== draft.title || existing.body !== draft.body)) {
        issue = await request(token, 'PATCH', `/repos/${repo}/issues/${existing.number}`, {
          title: draft.title,
          body: draft.body,
        });
      }
      console.log(`exists #${issue.number} ${draft.nodeId}`);
    } else {
      issue = await request(token, 'POST', `/repos/${repo}/issues`, {
        title: draft.title,
        body: draft.body,
        labels: draft.labels,
      });
      console.log(`created #${issue.number} ${draft.nodeId}`);
    }
    map[draft.nodeId] = { number: issue.number, id: issue.id, title: issue.title, url: issue.html_url };
  }

  // sub-issues: goal issue as parent, every other issue as sub-issue
  if (map.goal) {
    const parent = map.goal;
    for (const draft of drafts) {
      if (draft.isGoal) continue;
      const child = map[draft.nodeId];
      await request(
        token,
        'POST',
        `/repos/${repo}/issues/${parent.number}/sub_issues`,
        { sub_issue_id: child.id, replace_parent: false },
        { allow: [422] },
      );
    }
  }

  // dependencies: to blocked_by from
  for (const dep of deps) {
    const from = map[dep.from];
    const to = map[dep.to];
    if (!from || !to) continue;
    await request(
      token,
      'POST',
      `/repos/${repo}/issues/${to.number}/dependencies/blocked_by`,
      { issue_id: from.id },
      { allow: [422] },
    );
  }

  const mapPath = path.resolve(cwd, args.map ?? path.join(path.dirname(planPath), 'github-map.json'));
  fs.writeFileSync(mapPath, `${JSON.stringify({ repo, synced_at: new Date().toISOString(), issues: map, dependencies: deps }, null, 2)}\n`);
  console.log(`synced ${drafts.length} issues, ${deps.length} dependencies -> ${mapPath}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
