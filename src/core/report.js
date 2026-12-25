import { readEvents, readGoal } from './store.js';
import { computeDrift } from './state.js';
import { computeNext } from './session.js';
import { replayState } from './replay.js';
import { adjudicate } from './direction.js';
import { computeCalibration } from './calibration.js';

function notInitialized() {
  const err = new Error('not initialized: run "goalnav init ..." first');
  err.code = 'NOT_INITIALIZED';
  return err;
}

function noEvents() {
  const err = new Error('no events to report: append events first');
  err.code = 'NO_EVENTS';
  return err;
}

function clampIndex(at, total) {
  if (at === undefined) return total - 1;
  if (!Number.isInteger(at) || at < 0 || at >= total) {
    throw new RangeError(`--at must be an event index between 0 and ${total - 1}`);
  }
  return at;
}

/**
 * Direction verdict timeline: one verdict per event index 0..at (inclusive).
 * Deterministic for a fixed `now` and read-only (never writes events/state).
 *
 * @param {{root: string, cwd?: string, now?: string, at?: number}} input
 */
export function buildVerdictTimeline({ root, cwd = process.cwd(), now, at } = {}) {
  const goal = readGoal(root);
  if (!goal) throw notInitialized();
  const events = readEvents(root);
  if (events.length === 0) throw noEvents();
  const last = clampIndex(at, events.length);
  const timeline = [];
  for (let i = 0; i <= last; i += 1) {
    const result = adjudicate({ root, cwd, ...(now !== undefined ? { now } : {}), at: i });
    const v = result.verdicts?.[0] ?? null;
    timeline.push({
      index: i,
      ts: events[i]?.ts ?? null,
      event_type: events[i]?.type ?? null,
      verdict: v?.verdict ?? null,
      subtype: v?.subtype ?? null,
      rule_ids: v?.rule_ids ?? [],
      attribution: v?.attribution ?? null,
      reasons: v?.reasons ?? [],
      suggestion: v?.suggestion ?? null,
    });
  }
  return timeline;
}

/**
 * Structured report data (facts + verdicts only; no prose narrative).
 * State is derived as of the requested event index; `--at` replays the prefix.
 *
 * @param {{root: string, cwd?: string, now?: string, at?: number}} input
 */
export function buildReportData({ root, cwd = process.cwd(), now = new Date().toISOString(), at } = {}) {
  const goal = readGoal(root);
  if (!goal) throw notInitialized();
  const events = readEvents(root);
  if (events.length === 0) throw noEvents();
  const atIndex = clampIndex(at, events.length);
  const prefix = events.slice(0, atIndex + 1);
  const state = replayState({ root, cwd, at: atIndex, now });
  const timeline = buildVerdictTimeline({ root, cwd, now, at: atIndex });
  const calibration = computeCalibration(prefix);

  const criteria = Object.values(state.goal.criteria ?? {}).map((c) => ({
    id: c.id,
    text: c.text,
    required: Boolean(c.required),
    covered: Boolean(c.covered),
    claimed_by: c.claimed_by ?? null,
    covered_by: c.covered_by ?? null,
  }));
  const required = criteria.filter((c) => c.required);
  const coveredRequired = required.filter((c) => c.covered).length;
  const nodes = (state.plan?.nodes ?? []).map((n) => ({
    id: n.id,
    kind: n.kind,
    title: n.title,
    status: state.nodes[n.id] ?? 'pending',
  }));
  const next = computeNext(state).map((n) => ({ id: n.id, title: n.title, kind: n.kind }));
  const drift = computeDrift(state);
  const warnings = state.warnings ?? [];

  const risks = [];
  for (const d of drift) risks.push({ kind: 'drift', detail: d });
  for (const w of warnings) risks.push({ kind: 'warning', detail: `${w.code}: ${w.message ?? ''}` });
  for (const c of criteria) {
    if (c.required && !c.covered) risks.push({ kind: 'uncovered_criterion', detail: `${c.id}: ${c.text}` });
  }
  for (const claim of state.claims ?? []) {
    if (claim.status === 'stale' || claim.status === 'invalid' || claim.status === 'unverified') {
      risks.push({ kind: `claim_${claim.status}`, detail: `claim ${claim.id} on node ${claim.node}: ${claim.text}` });
    }
  }
  const offplan = state.offplan ?? [];
  if (offplan.length > 0) {
    risks.push({ kind: 'offplan', detail: `${offplan.length} event(s) outside the plan` });
  }
  const latestVerdict = timeline.at(-1) ?? null;
  if (latestVerdict && latestVerdict.verdict && latestVerdict.verdict !== 'advance') {
    risks.push({
      kind: 'direction',
      detail: `latest verdict ${latestVerdict.verdict}(${latestVerdict.subtype ?? '-'}) at event ${latestVerdict.index}`,
    });
  }
  if (calibration.n_pairs === 0) {
    risks.push({ kind: 'calibration', detail: 'no paired prediction/outcome events (Brier unavailable)' });
  }

  return {
    generated_at: now,
    at: atIndex,
    event_count: prefix.length,
    goal: {
      id: state.goal.id,
      statement: state.goal.statement,
      criteria,
      constraints: state.goal.constraints ?? [],
      budget: state.goal.budget ?? null,
    },
    plan_version: state.plan_version ?? null,
    plan_approved: state.plan_approved ?? null,
    selected_route: state.selected_route ?? null,
    routes: (state.routes ?? []).map((r) => ({ id: r.id, name: r.name, node_ids: r.node_ids })),
    progress: {
      nodes_done: state.counts.done,
      nodes_total: state.counts.total,
      counts: state.counts,
      covered_required: coveredRequired,
      required_total: required.length,
    },
    criteria,
    nodes,
    claims: state.claims ?? [],
    observations: state.observations ?? [],
    anchors: state.anchors ?? [],
    offplan,
    offplan_counts: state.offplan_counts ?? null,
    warnings,
    drift,
    risks,
    next,
    replan_history: state.replan_history ?? [],
    predictions: state.predictions ?? [],
    outcomes: state.outcomes ?? [],
    verdict_timeline: timeline,
    latest_verdict: latestVerdict,
    calibration,
  };
}

const mdCell = (value) =>
  String(value ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\|/g, '\\|');

function mdTable(headers, rows) {
  if (rows.length === 0) return '';
  return [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.map(mdCell).join(' | ')} |`),
  ].join('\n');
}

function evidenceText(ev) {
  const target = ev.kind === 'git' ? ev.commit : ev.kind === 'test' ? `${ev.cmd} (exit ${ev.exit})` : ev.path;
  return `${ev.kind} ${target} [${ev.status}]`;
}

/** Pure markdown formatter for report data (facts only, no narrative). */
export function formatReportMarkdown(data) {
  const lines = [];
  lines.push(`# GoalNav 报告 — ${mdCell(data.goal.statement)}`);
  lines.push('');
  lines.push(
    `> goal ${mdCell(data.goal.id)} · plan v${data.plan_version ?? '-'} · 事件 0..${data.at}（${data.event_count} 条）· 生成于 ${data.generated_at}`,
  );
  lines.push('');

  lines.push('## 目标契约');
  lines.push('');
  lines.push(`- 目标：${mdCell(data.goal.statement)}`);
  if (data.goal.constraints?.length) {
    lines.push(`- 约束：${data.goal.constraints.map((c) => mdCell(`${c.id ?? ''} ${c.text ?? ''}`.trim())).join('；')}`);
  }
  if (data.goal.budget) lines.push(`- 预算：${mdCell(JSON.stringify(data.goal.budget))}`);
  lines.push('');
  const critRows = data.criteria.map((c) => [c.id, c.required ? '是' : '否', c.covered ? '✓' : '○', c.text, c.covered_by ?? '']);
  lines.push(mdTable(['标准', '必需', '覆盖', '内容', '证据'], critRows));
  lines.push('');

  lines.push('## 进度');
  lines.push('');
  lines.push(
    `- 节点 ${data.progress.nodes_done}/${data.progress.nodes_total} done · 标准 ${data.progress.covered_required}/${data.progress.required_total} required covered · 计划批准：${data.plan_approved ? `v${data.plan_approved.version ?? data.plan_version}` : '未批准'}`,
  );
  if (data.selected_route) lines.push(`- 选中路线：${mdCell(data.selected_route.route)}${data.selected_route.branch ? `（分支 ${mdCell(data.selected_route.branch)}）` : ''}`);
  lines.push(`- 判定：${data.latest_verdict ? `${data.latest_verdict.verdict}(${data.latest_verdict.subtype ?? '-'}) · 归因 ${data.latest_verdict.attribution?.level ?? '-'}` : '无'}`);
  lines.push(`- 下一步：${data.next.length ? data.next.map((n) => `${n.id} ${n.title ?? ''}`.trim()).join('；') : '无'}`);
  lines.push('');
  const nodeRows = data.nodes.map((n) => [n.id, n.kind, n.title, n.status]);
  lines.push(mdTable(['节点', '类型', '标题', '状态'], nodeRows));
  lines.push('');

  lines.push('## 判定时间线');
  lines.push('');
  const timeRows = data.verdict_timeline.map((t) => [
    t.index,
    t.ts ?? '',
    t.event_type ?? '',
    t.verdict ? `${t.verdict}(${t.subtype ?? '-'})` : '-',
    (t.rule_ids ?? []).join(','),
    t.attribution?.level ?? '-',
    (t.reasons ?? []).join('; '),
  ]);
  lines.push(mdTable(['#', 'ts', '事件', '判定', '规则', '归因', '理由'], timeRows));
  lines.push('');

  lines.push('## 证据');
  lines.push('');
  const claimRows = data.claims.map((c) => [
    c.id,
    c.node,
    c.text,
    c.status,
    (c.evidence ?? []).map(evidenceText).join('; '),
  ]);
  lines.push(mdTable(['claim', '节点', '声明', '状态', '证据'], claimRows));
  if (data.claims.length === 0) lines.push('（暂无声明）');
  if (data.offplan_counts && data.offplan_counts.total > 0) {
    lines.push('');
    lines.push(`计划外事件：${data.offplan_counts.total}（claim ${data.offplan_counts.claim ?? 0} / observation ${data.offplan_counts.observation ?? 0} / anchor ${data.offplan_counts.anchor ?? 0}）`);
  }
  lines.push('');

  lines.push('## 预测与校准');
  lines.push('');
  const cal = data.calibration;
  lines.push(
    `- n_predictions=${cal.n_predictions} · n_outcomes=${cal.n_outcomes} · n_pairs=${cal.n_pairs} · Brier=${cal.brier === null ? 'n/a' : cal.brier} · accuracy=${cal.accuracy === null ? 'n/a' : cal.accuracy.toFixed(3)}`,
  );
  lines.push(`- 未配对：predictions ${cal.unmatched_predictions} / outcomes ${cal.unmatched_outcomes}`);
  const bucketRows = (cal.buckets ?? []).filter((b) => b.n > 0).map((b) => [
    b.range,
    b.n,
    b.mean_p === null ? '-' : b.mean_p.toFixed(3),
    b.mean_outcome === null ? '-' : b.mean_outcome.toFixed(3),
  ]);
  lines.push('');
  lines.push(mdTable(['预测区间', 'n', '平均 p', '实际成功率'], bucketRows));
  lines.push('');

  if ((data.replan_history ?? []).length > 0) {
    lines.push('## 重规划');
    lines.push('');
    lines.push(
      mdTable(
        ['版本', '来自', '原因', 'ts'],
        data.replan_history.map((r) => [r.version, r.from_version ?? '', r.reason ?? '', r.ts ?? '']),
      ),
    );
    lines.push('');
  }

  lines.push('## 未解决风险');
  lines.push('');
  if (data.risks.length === 0) lines.push('- 无');
  else for (const r of data.risks) lines.push(`- [${r.kind}] ${mdCell(r.detail)}`);
  lines.push('');
  return `${lines.join('\n')}`;
}
