/**
 * dsh-goalnav — GoalNav 在 DeepSeek Harness 里的本地薄壳（Host 部分）。
 *
 * 做什么：
 *   1. 把 GoalNav 的 6 个核心操作注册成 Agent 工具，直接读写 goalnav 项目的
 *      .goalnav/（目标、计划、事件、证据）。
 *   2. 挂一条同源只读 HTTP 路由 GET /goalnav/summary，给设置页的面板拉状态。
 *
 * 这里刻意只放「胶水」：状态派生、校验、事件追加全部复用 goalnav 自己的
 * src/core/session.js，绝不在插件里复制一份逻辑。薄壳以本地目录方式安装
 * （DSH Plugins > Add plugin 选本目录），符号链接解析回 goalnav 仓库后，
 * `../../core/session.js` 与其依赖 zod 都能正常解析。
 *
 * 宿主契约（来自 dsh-doc，踩过的坑不再改）：
 *   - 顶层 `inject = ['tools']` 只写必需服务；`webServer` 是可选服务，必须
 *     放在 `ctx.inject(['webServer'], ...)` 子 fiber 里，否则无头组合起不来。
 *   - 工具输出必须是 lossless JSON：undefined / NaN / Class 实例会被宿主判定
 *     为 `value is not lossless JSON`，整次调用失败 —— 出口统一洗一遍。
 *   - 命名导出只保留 `apply` / `inject` / `name`，不混用默认导出。
 */

import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// 两种安装形态共用一份核心逻辑（不复制）：
//   - npm 安装：包依赖 goalnav，`goalnav/src/core/session.js` 就是同一份代码；
//   - 本地链接（仓库内开发）：相对路径 `../../core/session.js`。
let sessionModule;
try {
  sessionModule = await import('goalnav/src/core/session.js');
} catch (npmErr) {
  try {
    sessionModule = await import('../../core/session.js');
  } catch (localErr) {
    throw new Error(`dsh-goalnav 无法加载核心模块：npm(${npmErr.message})；local(${localErr.message})`);
  }
}
const {
  appendAcceptance,
  buildGraph,
  buildSummary,
  approvePlan,
  handoffRoute,
  initProject,
  locateGoalnavProject,
  replanProject,
  selectRoute,
  submitPlan,
  appendClaim,
  appendObservation,
  SessionError,
} = sessionModule;

export const name = 'dsh-goalnav';
export const inject = ['tools'];

/* ── lossless JSON 出口 ─────────────────────────────────────────────────── */

function toLossless(value) {
  if (value === undefined) return null;
  if (value === null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'bigint') return String(value);
  if (typeof value === 'function' || typeof value === 'symbol') return null;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(toLossless);
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return String(value);
  const out = {};
  for (const key of Object.keys(value)) out[key] = toLossless(value[key]);
  return out;
}

function renderResult(_args, value) {
  const text = JSON.stringify(toLossless(value), null, 2);
  return [{ type: 'text', text: text.length > 8000 ? `${text.slice(0, 8000)}\n…（截断）` : text }];
}

const OUTPUT = { schema: { type: 'object' }, render: renderResult };

function guard(handler) {
  return async (args, exec) => {
    try {
      return toLossless(await handler(args ?? {}, exec ?? {}));
    } catch (error) {
      if (error instanceof SessionError) {
        return { ok: false, code: error.code, error: error.message };
      }
      return { ok: false, code: 'ERROR', error: error instanceof Error ? error.message : String(error) };
    }
  };
}

/* ── 根目录解析 ─────────────────────────────────────────────────────────── */

/**
 * 工具参数 root 优先；其次宿主执行上下文里的 cwd（不同宿主版本字段名
 * 不完全一致，做保守兼容）；最后退回 GOALNAV_ROOT / 进程 cwd。
 */
function rootOf(args, exec) {
  const explicit = typeof args.root === 'string' ? args.root.trim() : '';
  if (explicit !== '') return path.resolve(explicit);
  const candidate =
    exec.cwd ||
    exec.workdir ||
    exec.session?.cwd ||
    exec.agent?.cwd ||
    process.env.GOALNAV_ROOT ||
    process.cwd();
  return locateGoalnavProject(String(candidate));
}

/**
 * 宿主会话 id：DSH 的 Agent 暴露只读 id（根会话与子会话共用同一个 SessionId 空间）。
 * 团队视图靠它把每条 claim/accept/observe 对应到具体的子智能体与鱼的名字框。
 */
function sessionOf(exec) {
  const id = exec?.agent?.id ?? exec?.sessionId;
  return typeof id === 'string' && id.trim() !== '' ? id.trim() : undefined;
}

const ROOT_PROP = {
  type: 'string',
  description: 'GoalNav 项目根目录（含 .goalnav 的那个目录）。缺省依次取当前执行目录、GOALNAV_ROOT、进程 cwd。',
};

/* ── 工具定义 ───────────────────────────────────────────────────────────── */

function buildToolDefinitions() {
  return [
    {
      name: 'goalnav_init',
      description:
        'Initialize a GoalNav project root: write the goal (and optionally a plan) under .goalnav/, then derive state. Call once per project before other goalnav_* tools. Use force:true to re-initialize an existing project.',
      parameters: {
        type: 'object',
        properties: {
          goal: {
            anyOf: [{ type: 'string' }, { type: 'object' }],
            description: '目标文本，或完整 goal 对象（含 success_criteria / constraints / budget）。',
          },
          plan: {
            type: 'object',
            description: '可选的计划对象（nodes / edges / routes），格式同 goalnav 的 PlanSchema。',
          },
          force: { type: 'boolean', description: '项目已存在时是否重置（默认 false）。' },
          root: ROOT_PROP,
        },
        required: ['goal'],
      },
      output: OUTPUT,
      execute: guard(async (args, exec) => {
        const root = rootOf(args, exec);
        initProject({
          root,
          cwd: exec.cwd ?? process.cwd(),
          goal: args.goal,
          plan: args.plan,
          force: args.force === true,
        });
        return { ok: true, root, summary: buildSummary({ root, window: 2 }) };
      }),
    },
    {
      name: 'goalnav_submit_plan',
      description:
        'Submit a new plan version for the GoalNav project. The plan must be fully specified: start/goal nodes, criteria, edges. Versions increment automatically; validate errors return code VALIDATION with details.',
      parameters: {
        type: 'object',
        properties: {
          plan: { type: 'object', description: '完整计划对象（nodes / edges / routes，可选 version）。' },
          root: ROOT_PROP,
        },
        required: ['plan'],
      },
      output: OUTPUT,
      execute: guard(async (args, exec) => {
        const root = rootOf(args, exec);
        const result = submitPlan({ root, cwd: exec.cwd ?? process.cwd(), plan: args.plan });
        return {
          ok: true,
          root,
          plan: result.plan,
          warnings: result.warnings,
          summary: buildSummary({ root, window: 2 }),
        };
      }),
    },
    {
      name: 'goalnav_select_route',
      description:
        'Switch the active route (solution path). If the current route already has work on nodes the target route does not share, a plain switch is refused (HANDOFF_REVIEW_REQUIRED): review the old route and call goalnav_handoff with entry_node, reviewed nodes, reusable results and a reason. When the human links a node of the current route to a route node during a replan, a handoff request is recorded and stays pending until goalnav_handoff is accepted. Defaults to git:false: no branch switching.',
      parameters: {
        type: 'object',
        properties: {
          route: { type: 'string', description: '目标 route id。' },
          git: { type: 'boolean', description: '是否切换 git 分支（默认 false）。' },
          actor: { enum: ['agent', 'human', 'system'], description: '默认 agent。' },
          root: ROOT_PROP,
        },
        required: ['route'],
      },
      output: OUTPUT,
      execute: guard(async (args, exec) => {
        const root = rootOf(args, exec);
        const result = selectRoute({
          root,
          cwd: exec.cwd ?? process.cwd(),
          route: args.route,
          entry_node: args.entry_node,
          git: args.git === true,
          actor: args.actor ?? 'agent',
        });
        return {
          ok: true,
          root,
          route: result.route,
          branch: result.branch,
          git: result.git,
          pending: result.pending === true,
          handoff: result.handoff ?? null,
          summary: buildSummary({ root, window: 2 }),
        };
      }),
    },
    {
      name: 'goalnav_handoff',
      description:
        'Reviewed switch from the active route to another route at entry_node. First inspect the old route\'s results (reviewed = old-route node ids). The new route may resume at entry_node only if every earlier node of the new route is either done or explicitly covered by a reusable result {from_node, note, covers:[nodeId]} taken from the old route (reusable.from_node is an old-route node). reason is required. This resolves a pending handoff request (human linked the routes during a replan) or a HANDOFF_REVIEW_REQUIRED error. Returns the active route, the recorded handoff and the new next nodes.',
      parameters: {
        type: 'object',
        properties: {
          route: { type: 'string', description: '目标 route id。' },
          entry_node: { type: 'string', description: '新路线的入口节点：从该节点开始执行新路线，之前的节点必须有已完成或可复用的进度。' },
          reviewed: { type: 'array', items: { type: 'string' }, description: '审查过的旧路线节点 id（至少一个）。' },
          reusable: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                from_node: { type: 'string' },
                note: { type: 'string' },
                covers: { type: 'array', items: { type: 'string' } },
              },
              required: ['from_node', 'note', 'covers'],
            },
            description: '旧路线中可复用的成果：from_node 旧路线节点，note 说明，covers 被覆盖的新路线入口前节点。',
          },
          reason: { type: 'string', description: '必填：审查了什么、为什么这样切换。' },
          from_route: { type: 'string', description: '可选：离开的旧路线 id（默认当前活动路线；有待审批请求时必须是请求里的 from_route）。' },
          root: ROOT_PROP,
        },
        required: ['route', 'entry_node', 'reviewed', 'reason'],
      },
      output: OUTPUT,
      execute: guard(async (args, exec) => {
        const root = rootOf(args, exec);
        const result = handoffRoute({
          root,
          cwd: exec.cwd ?? process.cwd(),
          route: args.route,
          entry_node: args.entry_node,
          from_route: args.from_route,
          reviewed: args.reviewed ?? [],
          reusable: args.reusable ?? [],
          reason: args.reason,
          actor: 'agent',
        });
        return {
          ok: true,
          root,
          handoff: result.handoff,
          route: result.route,
          from_route: result.from_route,
          next: result.next,
          summary: buildSummary({ root, window: 2 }),
        };
      }),
    },
    {
      name: 'goalnav_approve',
      description:
        'Approve a plan version as a human decision (defaults to the latest version). Every stage node needs acceptance criteria before the plan is ready; when readiness blockers exist the call returns code VALIDATION with blockers. Claims are refused until the latest plan has a matching approval.',
      parameters: {
        type: 'object',
        properties: {
          version: { type: 'integer', description: '可选，要批准的计划版本（默认最新版本）。' },
          id: { type: 'string', description: '可选自定义事件 id。' },
          root: ROOT_PROP,
        },
        required: [],
      },
      output: OUTPUT,
      execute: guard(async (args, exec) => {
        const root = rootOf(args, exec);
        const result = approvePlan({
          root,
          cwd: exec.cwd ?? process.cwd(),
          version: args.version,
          id: args.id,
          actor: 'human',
        });
        return { ok: true, root, ...result, summary: buildSummary({ root, window: 2 }) };
      }),
    },
    {
      name: 'goalnav_accept',
      description:
        'Record a stage acceptance check (passed true/false). Omit criterion to apply the check to every criterion of the node. A failed check marks the stage failed and returns the traceback chain (backward root-cause search + forward re-climb path) across the plan topology.',
      parameters: {
        type: 'object',
        properties: {
          node: { type: 'string', description: '阶段节点 id。' },
          criterion: { type: 'string', description: '可选，该节点的某条验收标准 id；省略则整节点检查。' },
          passed: { type: 'boolean', description: 'true=通过，false=失败。' },
          cmd: { type: 'string', description: '可选：验证所用的命令。' },
          note: { type: 'string', description: '可选备注。' },
          evidence: { type: 'array', items: { type: 'object' }, description: '可选证据指针数组。' },
          actor: { enum: ['agent', 'human', 'system'], description: '默认 agent。' },
          member: { type: 'string', description: '可选团队成员 id（如子智能体名），用于团队视图。' },
          id: { type: 'string', description: '可选自定义事件 id。' },
          root: ROOT_PROP,
        },
        required: ['node', 'passed'],
      },
      output: OUTPUT,
      execute: guard(async (args, exec) => {
        const root = rootOf(args, exec);
        const result = appendAcceptance({
          root,
          cwd: exec.cwd ?? process.cwd(),
          node: args.node,
          criterion: args.criterion,
          passed: args.passed === true,
          cmd: args.cmd,
          note: args.note,
          evidence: args.evidence ?? [],
          actor: args.actor ?? 'agent',
          member: args.member,
          member_session: sessionOf(exec),
          id: args.id,
        });
        return { ok: true, root, ...result, summary: buildSummary({ root, window: 2 }) };
      }),
    },
    {
      name: 'goalnav_claim',
      description:
        'Record a claim of progress on one plan node, with evidence. Prefer file/artifact evidence with sha256 (omitted sha256 is computed from the file), git evidence with a real commit, or test evidence with the exact command. Claims whose evidence does not verify will still be recorded but derive as stale/unverified.',
      parameters: {
        type: 'object',
        properties: {
          node: { type: 'string', description: '计划节点 id。' },
          text: { type: 'string', description: '声称完成了什么（一句话）。' },
          evidence: {
            type: 'array',
            items: { type: 'object' },
            description: '证据数组：{kind:"file",path,sha256?} | {kind:"artifact",path,sha256?} | {kind:"git",commit} | {kind:"test",cmd}。',
          },
          route: { type: 'string', description: '可选 route id。' },
          actor: { enum: ['agent', 'human', 'system'], description: '默认 agent。' },
          member: { type: 'string', description: '可选团队成员 id（如子智能体名），用于团队视图。' },
          id: { type: 'string', description: '可选自定义事件 id。' },
          root: ROOT_PROP,
        },
        required: ['node', 'text'],
      },
      output: OUTPUT,
      execute: guard(async (args, exec) => {
        const root = rootOf(args, exec);
        const result = appendClaim({
          root,
          cwd: exec.cwd ?? process.cwd(),
          node: args.node,
          text: args.text,
          evidence: args.evidence ?? [],
          route: args.route,
          actor: args.actor ?? 'agent',
          member: args.member,
          member_session: sessionOf(exec),
          id: args.id,
        });
        return {
          ok: true,
          root,
          claim: result.claim,
          nodeStatus: result.nodeStatus,
          summary: buildSummary({ root, window: 2 }),
        };
      }),
    },
    {
      name: 'goalnav_observe',
      description:
        'Append a non-claim observation to the trail: a note, a discovery, a dead end, a test re-run result, etc. Attach it to a plan node when the observation belongs to one; otherwise it is recorded as an off-plan trace that feeds direction analysis.',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: '观察内容（一句话）。' },
          node: { type: 'string', description: '可选，关联的计划节点 id。' },
          kind: { type: 'string', description: 'note | discovery | dead-end | test.rerun | ... 默认 note。' },
          data: { type: 'object', description: '可选的结构化数据。' },
          actor: { enum: ['agent', 'human', 'system'], description: '默认 agent。' },
          member: { type: 'string', description: '可选团队成员 id（如子智能体名），用于团队视图。' },
          id: { type: 'string', description: '可选自定义事件 id。' },
          root: ROOT_PROP,
        },
        required: ['summary'],
      },
      output: OUTPUT,
      execute: guard(async (args, exec) => {
        const root = rootOf(args, exec);
        const result = appendObservation({
          root,
          cwd: exec.cwd ?? process.cwd(),
          node: args.node,
          kind: args.kind ?? 'note',
          summary: args.summary,
          data: args.data,
          actor: args.actor ?? 'agent',
          member: args.member,
          member_session: sessionOf(exec),
          id: args.id,
        });
        return { ok: true, root, observation: result.observation, summary: buildSummary({ root, window: 2 }) };
      }),
    },
    {
      name: 'goalnav_status',
      description:
        'Read the current GoalNav summary: goal, plan version, criteria progress, node statuses, next actionable nodes, drift warnings and deterministic direction verdict. Read-only; safe to call any time.',
      parameters: {
        type: 'object',
        properties: { root: ROOT_PROP },
        required: [],
      },
      output: OUTPUT,
      execute: guard(async (args, exec) => {
        const root = rootOf(args, exec);
        return { ok: true, root, summary: buildSummary({ root, window: 2 }) };
      }),
    },
    {
      name: 'goalnav_next',
      description:
        'Ask GoalNav what to work on next: returns the actionable frontier (nodes whose predecessors are all done). If no plan exists yet it tells you to submit one; if all required criteria are covered it says so.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'integer', description: '最多返回几个候选（默认 3）。' },
          root: ROOT_PROP,
        },
        required: [],
      },
      output: OUTPUT,
      execute: guard(async (args, exec) => {
        const root = rootOf(args, exec);
        const summary = buildSummary({ root, window: 2 });
        const next = summary.next.slice(0, Math.max(1, Math.min(20, Number(args.limit) || 3)));
        let hint = '按 next 顺序推进；每个节点完成后用 goalnav_claim 附证据提交。';
        if (summary.handoff?.status === 'pending') {
          hint =
            `换路线请求待审批（${summary.handoff.from_route} -> ${summary.handoff.route}）：先审查旧路线的结果，` +
            '再调用 goalnav_handoff（entry_node / reviewed / reusable / reason）确认；确认前只能推进当前路线里已开始的节点。';
        } else if (summary.plan_approved?.version !== summary.plan?.version) {
          hint = '最新计划版本尚未获人工批准：先请用户批准（goalnav approve / goalnav_approve），批准后才能 claim 与 accept。';
        } else if (summary.progress.percent >= 100) {
          hint = '所有必需 criteria 已覆盖：可以用 `goalnav verify --strict` 复核并把 view/report 交给用户。';
        }
        return { ok: true, root, next, hint, progress: summary.progress, direction: summary.direction };
      }),
    },
  ];
}

/* ── 同源校验（给 HTTP 路由用） ────────────────────────────────────────── */

function sameOrigin(request) {
  const site = request.headers['sec-fetch-site'];
  if (typeof site === 'string') return site === 'same-origin' || site === 'none';
  const origin = request.headers.origin;
  const host = request.headers.host;
  if (typeof origin === 'string' && origin !== '') {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  if (typeof host === 'string' && host !== '') {
    const name = host.split(':')[0];
    return name === '127.0.0.1' || name === 'localhost' || name === '[::1]' || name === '::1';
  }
  return false;
}

function sendJson(response, status, body) {
  const text = JSON.stringify(toLossless(body));
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  response.end(text);
}

const ASSET_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets');

/**
 * 大肥鱼动画（来自桌宠 dsh-pet 内置素材，VP9 alpha webm；已裁掉两侧留白并缩到
 * 160×165 以控制体积）。按工作状态选动画：待命 / 干活 / 完成 / 受阻 / 等审批。
 */
const MASCOT_ANIMATIONS = {
  idle: 'dafeiyu-idle.webm',
  work: 'dafeiyu-work.webm',
  done: 'dafeiyu-done.webm',
  blocked: 'dafeiyu-blocked.webm',
  think: 'dafeiyu-think.webm',
};

/** Static mascot asset (大肥鱼) for the sidebar progress marker. */
function handleAssetRequest(request, response, file, contentType) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    sendJson(response, 405, { error: 'method not allowed' });
    return;
  }
  if (!sameOrigin(request)) {
    sendJson(response, 403, { error: 'cross-origin request refused' });
    return;
  }
  let data;
  try {
    data = readFileSync(path.join(ASSET_DIR, file));
  } catch {
    sendJson(response, 404, { error: 'asset not found' });
    return;
  }
  response.writeHead(200, {
    'content-type': contentType,
    'content-length': String(data.length),
    'cache-control': 'private, max-age=86400',
    'x-content-type-options': 'nosniff',
  });
  response.end(request.method === 'HEAD' ? undefined : data);
}

/**
 * Resolve the project directory a UI request talks to: explicit `root` first,
 * then `cwd` (the DSH session workspace, which may be a parent of the project),
 * then the env/default process cwd. Uses the same child-directory discovery
 * the agent tools use so the sidebar finds `<cwd>/goalnav/` automatically.
 */
function routeRoot(rawRoot, rawCwd) {
  if (typeof rawRoot === 'string' && rawRoot.trim() !== '') return path.resolve(rawRoot.trim());
  const base =
    typeof rawCwd === 'string' && rawCwd.trim() !== ''
      ? rawCwd.trim()
      : process.env.GOALNAV_ROOT || process.cwd();
  return locateGoalnavProject(base);
}

async function readJsonBody(request, limit = 512 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    size += buf.length;
    if (size > limit) {
      const error = new Error('request body too large');
      error.status = 413;
      error.code = 'PAYLOAD_TOO_LARGE';
      throw error;
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (text.trim() === '') return {};
  try {
    return JSON.parse(text);
  } catch {
    const error = new Error('request body is not valid JSON');
    error.status = 400;
    error.code = 'BAD_JSON';
    throw error;
  }
}

function errorPayload(error, root) {
  const code = error instanceof SessionError ? error.code : error?.code === 'PAYLOAD_TOO_LARGE' || error?.code === 'BAD_JSON' ? error.code : 'ERROR';
  return {
    ok: false,
    initialized: code === 'NOT_INITIALIZED' ? false : undefined,
    root,
    code,
    error: error instanceof Error ? error.message : String(error),
    details: error instanceof SessionError ? error.details : undefined,
  };
}

async function handlePlanRequest(request, response) {
  if (!sameOrigin(request)) {
    sendJson(response, 403, { ok: false, code: 'FORBIDDEN', error: 'cross-origin request refused' });
    return;
  }

  if (request.method === 'GET') {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const root = routeRoot(url.searchParams.get('root'), url.searchParams.get('cwd'));
    try {
      const graph = buildGraph({ cwd: path.dirname(root), root, window: 2 });
      sendJson(response, 200, { ok: true, initialized: true, ...graph });
    } catch (error) {
      if (error instanceof SessionError && error.code === 'NOT_INITIALIZED') {
        sendJson(response, 200, { ok: true, initialized: false, root });
        return;
      }
      sendJson(response, 200, errorPayload(error, root));
    }
    return;
  }

  if (request.method === 'POST') {
    const contentType = String(request.headers['content-type'] ?? '').toLowerCase();
    if (!contentType.includes('application/json')) {
      sendJson(response, 415, { ok: false, code: 'UNSUPPORTED_MEDIA_TYPE', error: 'content-type must be application/json' });
      return;
    }
    let body;
    try {
      body = await readJsonBody(request);
    } catch (error) {
      sendJson(response, error.status ?? 400, errorPayload(error, undefined));
      return;
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      sendJson(response, 400, { ok: false, code: 'VALIDATION', error: 'request body must be a JSON object' });
      return;
    }
    const root = routeRoot(body.root, body.cwd);
    try {
      const saved = replanProject({
        cwd: path.dirname(root),
        root,
        plan: body.plan,
        reason: typeof body.reason === 'string' && body.reason.trim() !== '' ? body.reason.trim() : 'edited in DSH sidebar',
        actor: 'human',
      });
      const graph = buildGraph({ cwd: path.dirname(root), root, window: 2 });
      sendJson(response, 200, {
        ok: true,
        initialized: true,
        ...graph,
        saved: {
          previous_version: saved.previous_version,
          diff: saved.diff,
          warnings: saved.warnings,
          route_switch: saved.route_switch ?? null,
        },
      });
    } catch (error) {
      const code = error instanceof SessionError ? error.code : 'ERROR';
      const status = code === 'VALIDATION' || code === 'USAGE' ? 400 : code === 'HANDOFF_REVIEW_REQUIRED' ? 409 : code === 'NOT_INITIALIZED' ? 404 : 500;
      sendJson(response, status, errorPayload(error, root));
    }
    return;
  }

  sendJson(response, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', error: 'method not allowed' });
}

/**
 * Human decisions from the sidebar: approve the latest/latest-typed plan
 * version, or record a stage acceptance check. Both append events and return
 * the fresh graph payload so the UI can re-render without a second request.
 */
async function handleDecisionRequest(request, response, kind) {
  if (!sameOrigin(request)) {
    sendJson(response, 403, { ok: false, code: 'FORBIDDEN', error: 'cross-origin request refused' });
    return;
  }
  if (request.method !== 'POST') {
    sendJson(response, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', error: 'method not allowed' });
    return;
  }
  const contentType = String(request.headers['content-type'] ?? '').toLowerCase();
  if (!contentType.includes('application/json')) {
    sendJson(response, 415, { ok: false, code: 'UNSUPPORTED_MEDIA_TYPE', error: 'content-type must be application/json' });
    return;
  }
  let body;
  try {
    body = await readJsonBody(request);
  } catch (error) {
    sendJson(response, error.status ?? 400, errorPayload(error, undefined));
    return;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    sendJson(response, 400, { ok: false, code: 'VALIDATION', error: 'request body must be a JSON object' });
    return;
  }
  const root = routeRoot(body.root, body.cwd);
  try {
    let decision;
    if (kind === 'approve') {
      const res = approvePlan({
        cwd: path.dirname(root),
        root,
        version: body.version,
        id: typeof body.id === 'string' && body.id.trim() !== '' ? body.id.trim() : undefined,
      });
      decision = {
        approved: res.approved,
        already: res.already,
        version: res.version,
        sha256: res.sha256,
        approved_at: res.approved_at,
      };
    } else {
      const res = appendAcceptance({
        cwd: path.dirname(root),
        root,
        node: body.node,
        criterion: body.criterion,
        passed: body.passed,
        cmd: body.cmd,
        note: body.note,
        actor: 'human',
        id: typeof body.id === 'string' && body.id.trim() !== '' ? body.id.trim() : undefined,
      });
      decision = {
        check: res.check,
        nodeStatus: res.nodeStatus,
        acceptance: res.acceptance,
        traceback: res.traceback,
      };
    }
    const graph = buildGraph({ cwd: path.dirname(root), root, window: 2 });
    sendJson(response, 200, { ok: true, initialized: true, ...graph, decision });
  } catch (error) {
    const code = error instanceof SessionError ? error.code : 'ERROR';
    const status = code === 'VALIDATION' || code === 'USAGE' ? 400 : code === 'HANDOFF_REVIEW_REQUIRED' ? 409 : code === 'NOT_INITIALIZED' ? 404 : 500;
    sendJson(response, status, errorPayload(error, root));
  }
}

/**
 * Switch the active route from the sidebar (route chips). Never touches git;
 * the host repo branch is not this UI's business.
 */
async function handleRouteRequest(request, response) {
  if (!sameOrigin(request)) {
    sendJson(response, 403, { ok: false, code: 'FORBIDDEN', error: 'cross-origin request refused' });
    return;
  }
  if (request.method !== 'POST') {
    sendJson(response, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', error: 'method not allowed' });
    return;
  }
  const contentType = String(request.headers['content-type'] ?? '').toLowerCase();
  if (!contentType.includes('application/json')) {
    sendJson(response, 415, { ok: false, code: 'UNSUPPORTED_MEDIA_TYPE', error: 'content-type must be application/json' });
    return;
  }
  let body;
  try {
    body = await readJsonBody(request);
  } catch (error) {
    sendJson(response, error.status ?? 400, errorPayload(error, undefined));
    return;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    sendJson(response, 400, { ok: false, code: 'VALIDATION', error: 'request body must be a JSON object' });
    return;
  }
  const root = routeRoot(body.root, body.cwd);
  try {
    const res = selectRoute({
      cwd: path.dirname(root),
      root,
      route: body.route,
      entry_node: typeof body.entry_node === 'string' && body.entry_node.trim() !== '' ? body.entry_node.trim() : undefined,
      git: false,
      actor: 'human',
    });
    const graph = buildGraph({ cwd: path.dirname(root), root, window: 2 });
    sendJson(response, 200, { ok: true, initialized: true, ...graph, route: res.route, decision: { route: res.route.id } });
  } catch (error) {
    const code = error instanceof SessionError ? error.code : 'ERROR';
    const status = code === 'VALIDATION' || code === 'USAGE' ? 400 : code === 'HANDOFF_REVIEW_REQUIRED' ? 409 : code === 'NOT_INITIALIZED' ? 404 : 500;
    sendJson(response, status, errorPayload(error, root));
  }
}

/* ── 宿主入口 ───────────────────────────────────────────────────────────── */

export function apply(ctx) {
  ctx.effect(() => {
    const tools = ctx.tools;
    if (tools === undefined || typeof tools.register !== 'function') return () => {};
    const disposers = [];
    for (const definition of buildToolDefinitions()) {
      try {
        disposers.push(tools.register(definition));
      } catch (error) {
        console.warn('[dsh-goalnav] tool register failed:', error?.message ?? error);
      }
    }
    return () => {
      for (const dispose of disposers) {
        try {
          dispose?.();
        } catch {
          /* 已释放 */
        }
      }
    };
  }, 'dsh-goalnav: tools');

  // 可选服务：只在 webServer 子 fiber 里取，无头组合不依赖它。
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => {
      const webServer = webCtx.get('webServer');
      if (webServer === undefined || typeof webServer.register !== 'function') return () => {};
      const dispose = webServer.register({
        kind: 'exact',
        path: '/goalnav/summary',
        handler: async (request, response) => {
          if (request.method !== 'GET') {
            sendJson(response, 405, { error: 'method not allowed' });
            return;
          }
          if (!sameOrigin(request)) {
            sendJson(response, 403, { error: 'cross-origin request refused' });
            return;
          }
          const url = new URL(request.url ?? '/', 'http://127.0.0.1');
          const root = routeRoot(url.searchParams.get('root'), url.searchParams.get('cwd'));
          try {
            const summary = buildSummary({ root, window: 2 });
            sendJson(response, 200, { ok: true, initialized: true, root, summary });
          } catch (error) {
            if (error instanceof SessionError && error.code === 'NOT_INITIALIZED') {
              sendJson(response, 200, { ok: true, initialized: false, root });
              return;
            }
            sendJson(response, 200, {
              ok: false,
              initialized: false,
              root,
              code: error instanceof SessionError ? error.code : 'ERROR',
              error: error instanceof Error ? error.message : String(error),
            });
          }
        },
      });
      const disposePlan = webServer.register({
        kind: 'exact',
        path: '/goalnav/plan',
        handler: handlePlanRequest,
      });
      const disposeApprove = webServer.register({
        kind: 'exact',
        path: '/goalnav/approve',
        handler: (request, response) => handleDecisionRequest(request, response, 'approve'),
      });
      const disposeAccept = webServer.register({
        kind: 'exact',
        path: '/goalnav/accept',
        handler: (request, response) => handleDecisionRequest(request, response, 'accept'),
      });
      const disposeRoute = webServer.register({
        kind: 'exact',
        path: '/goalnav/route',
        handler: handleRouteRequest,
      });
      const disposeAssets = Object.entries(MASCOT_ANIMATIONS).map(([state, file]) =>
        webServer.register({
          kind: 'exact',
          path: `/goalnav/asset/dafeiyu/${state}.webm`,
          handler: (request, response) => handleAssetRequest(request, response, file, 'video/webm'),
        }),
      );
      console.log(`[dsh-goalnav] mounted GET /goalnav/summary, GET|POST /goalnav/plan, POST /goalnav/approve, POST /goalnav/accept, POST /goalnav/route, GET /goalnav/asset/dafeiyu/{${Object.keys(MASCOT_ANIMATIONS).join(',')}}.webm`);
      return () => {
        for (const dispose of [dispose, disposePlan, disposeApprove, disposeAccept, disposeRoute, ...disposeAssets]) {
          try {
            dispose?.();
          } catch {
            /* 已释放 */
          }
        }
      };
    }, 'dsh-goalnav: http routes');
  });
}
