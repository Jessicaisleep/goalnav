import { layoutGraph } from './layout.js';

/**
 * Visual encoding for each derived node status (架构设计.md §6.3):
 * color + fill + symbol + text label, always more than color alone.
 */
export const VIEW_STATUS = {
  pending: { label: '待办', symbol: '○', color: '#9ca3af', fill: '#ffffff', text: '#374151', dash: false, bar: false },
  active: { label: '进行中', symbol: '◐', color: '#f59e0b', fill: '#fffbeb', text: '#92400e', dash: false, bar: true },
  done: { label: '完成·已验证', symbol: '✓', color: '#10b981', fill: '#ecfdf5', text: '#065f46', dash: false, bar: false },
  failed: { label: '失败', symbol: '✗', color: '#ef4444', fill: '#fef2f2', text: '#991b1b', dash: false, bar: false },
  stale: { label: '证据失效', symbol: '⚠', color: '#f97316', fill: '#fff7ed', text: '#9a3412', dash: true, bar: false },
};

const KIND_MARK = { decision: '◇ ', milestone: '⚑ ' };
const displayTitle = (node) => `${KIND_MARK[node.kind] ?? ''}${node.title}`;

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function renderSvg(state) {
  const nodes = state.plan?.nodes ?? [];
  const edges = state.plan?.edges ?? [];
  if (nodes.length === 0) {
    return '<p class="empty">尚未导入计划：先运行 <code>goalnav plan import &lt;plan.json&gt;</code>。</p>';
  }
  const layout = layoutGraph({
    nodes: nodes.map((n) => ({ id: n.id, title: displayTitle(n) })),
    edges,
  });
  const placed = new Map(layout.nodes.map((n) => [n.id, n]));

  const edgePaths = layout.edges
    .map((edge) => {
      const d = edge.points.length === 0 ? '' : `M ${edge.points.map((p) => `${p.x} ${p.y}`).join(' L ')}`;
      return `<path class="edge" d="${d}" marker-end="url(#arrow)" />`;
    })
    .join('\n');

  const selectedRoute = state.selected_route?.route ?? null;
  const route = (state.routes ?? []).find((r) => r.id === selectedRoute);
  const onRoute = new Set(route?.node_ids ?? []);
  const nodeGroups = nodes
    .map((node) => {
      const pos = placed.get(node.id);
      if (!pos) return '';
      const status = state.nodes[node.id] ?? 'pending';
      const meta = VIEW_STATUS[status] ?? VIEW_STATUS.pending;
      const x = pos.x - pos.width / 2;
      const y = pos.y - pos.height / 2;
      const classes = ['node', `status-${status}`, `kind-${node.kind}`, onRoute.has(node.id) ? 'on-route' : '']
        .filter(Boolean).join(' ');
      const strokeWidth = node.kind === 'goal' ? 3.5 : 1.8;
      const dash = meta.dash ? ' stroke-dasharray="6 4"' : '';
      const bar = meta.bar
        ? `<rect class="bar" x="${x}" y="${y}" width="6" height="${pos.height}" rx="3" fill="${meta.color}" />`
        : '';
      return [
        `<g class="${classes}" data-id="${esc(node.id)}" tabindex="0" role="button" aria-label="${esc(node.title)} — ${esc(meta.label)}">`,
        `  <rect class="box" x="${x}" y="${y}" width="${pos.width}" height="${pos.height}" rx="10" fill="${meta.fill}" stroke="${meta.color}" stroke-width="${strokeWidth}"${dash} />`,
        `  ${bar}`,
        `  <text class="title" x="${pos.x}" y="${pos.y - 3}" text-anchor="middle" font-size="12" font-weight="600" fill="#111827">${esc(displayTitle(node))}</text>`,
        `  <text class="state-text" x="${pos.x}" y="${pos.y + 14}" text-anchor="middle" font-size="11" fill="${meta.text}">${meta.symbol} ${esc(meta.label)}</text>`,
        '</g>',
      ].join('\n');
    })
    .join('\n');

  return `<svg id="graph" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${layout.width} ${layout.height}" width="${layout.width}" height="${layout.height}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="计划 DAG">
  <defs>
    <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M0,0 L8,4 L0,8 z" fill="#94a3b8" />
    </marker>
  </defs>
${edgePaths}
${nodeGroups}
</svg>`;
}

const CSS = `
:root { --border:#e5e7eb; --muted:#6b7280; --ink:#111827; --bg:#f8fafc; }
* { box-sizing: border-box; }
body { margin:0; font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; color:var(--ink); background:#fff; }
header { display:flex; align-items:flex-start; gap:14px; padding:12px 20px; border-bottom:1px solid var(--border); background:var(--bg); }
.brand { font-weight:700; font-size:15px; letter-spacing:-0.02em; white-space:nowrap; }
.titles { min-width:0; }
h1 { font-size:16px; margin:0 0 4px; overflow-wrap:anywhere; }
.meta { margin:0; font-size:12px; color:var(--muted); }
.summary { margin-left:auto; display:flex; gap:8px; flex-wrap:wrap; justify-content:flex-end; }
.pill { font-size:12px; border:1px solid var(--border); border-radius:999px; padding:3px 10px; background:#fff; white-space:nowrap; }
.pill.warn { border-color:#f97316; color:#9a3412; background:#fff7ed; }
main { display:flex; height: calc(100vh - 128px); min-height:0; }
.canvas { flex:1; min-width:0; overflow:auto; padding:10px; background:#fff; display:flex; align-items:center; justify-content:center; }
svg#graph { display:block; width:100%; height:100%; min-width:0; min-height:0; }
aside#panel { width:360px; flex:none; border-left:1px solid var(--border); padding:14px 18px; overflow:auto; background:#fff; }
.legend { border-top:1px solid var(--border); padding:8px 20px; display:flex; flex-wrap:wrap; gap:6px 14px; font-size:12px; color:var(--muted); background:var(--bg); }
.lg i { display:inline-block; width:12px; height:12px; border:1.5px solid; border-radius:3px; margin-right:4px; vertical-align:-2px; }
.node { cursor:pointer; outline:none; }
.node:hover .box, .node:focus-visible .box { stroke-width:3; }
.node.selected .box { stroke-width:4; }
.node.selected .title { text-decoration:underline; }
.node.on-route .box { stroke-width:2.8; }
.route { border:1px solid var(--border); border-radius:8px; padding:6px 8px; margin:6px 0; font-size:13px; }
.route.sel { border-color:#2563eb; background:#eff6ff; }
.route details { margin-top:4px; }
.route summary { cursor:pointer; color:var(--muted); font-size:12px; }
.edge { stroke:#94a3b8; stroke-width:1.6; fill:none; }
h2 { font-size:16px; margin:0 0 4px; overflow-wrap:anywhere; }
h3 { font-size:12px; letter-spacing:0.04em; color:var(--muted); margin:16px 0 6px; }
.muted { color:var(--muted); font-size:12px; }
.state { font-weight:600; font-size:13px; margin:8px 0; }
.st-done { color:#065f46; } .st-active { color:#92400e; } .st-pending { color:#6b7280; } .st-stale { color:#9a3412; } .st-failed { color:#991b1b; }
ul { margin:6px 0; padding-left:18px; font-size:13px; }
li { margin:4px 0; overflow-wrap:anywhere; }
.claim { border:1px solid var(--border); border-radius:8px; padding:8px 10px; margin:8px 0; }
.claim p { margin:6px 0; font-size:13px; }
.claim-head { font-size:12px; }
.ev { font-size:11px; border-radius:999px; padding:1px 7px; border:1px solid; }
.ev-verified { color:#065f46; border-color:#10b981; background:#ecfdf5; }
.ev-recorded { color:#1e40af; border-color:#3b82f6; background:#eff6ff; }
.ev-invalid { color:#991b1b; border-color:#ef4444; background:#fef2f2; }
.ev-stale { color:#9a3412; border-color:#f97316; background:#fff7ed; }
code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size:12px; }
.empty { color:var(--muted); padding:24px; }
aside#panel.closed { display:none; }
button.pill { cursor:pointer; }
#timeline-list { padding-left:0; margin:0; }
.tl-item { list-style:none; border-left:3px solid var(--border); padding:4px 0 4px 8px; margin:6px 0; font-size:12px; overflow-wrap:anywhere; }
.tl-advance { border-left-color:#10b981; }
.tl-detour { border-left-color:#f59e0b; }
.tl-drift { border-left-color:#ef4444; }
.tl-uncertain { border-left-color:#94a3b8; }
.tl-ts { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size:11px; color:var(--muted); }
`;

// Plain vanilla JS for the drawer. Kept in sync with the payload below.
const CLIENT_JS = `
(function () {
  var data = JSON.parse(document.getElementById('data').textContent);
  var graph = document.getElementById('graph');
  var panel = document.getElementById('panel');
  var detail = document.getElementById('node-detail');
  var STATUS = {
    pending: ['○', '待办'], active: ['◐', '进行中'], done: ['✓', '完成·已验证'],
    failed: ['✗', '失败'], stale: ['⚠', '证据失效']
  };
  var byId = {};
  data.nodes.forEach(function (n) { byId[n.id] = n; });
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function evidence(e) {
    var target = e.kind === 'git' ? e.commit : e.kind === 'test' ? e.cmd + ' (exit ' + e.exit + ')' : e.path;
    var sha = e.sha256 ? '<br><span class="muted">sha256 ' + esc(e.sha256) + '</span>' : '';
    return '<li><span class="ev ev-' + esc(e.status) + '">' + esc(e.status) + '</span> ' + esc(e.kind) +
      ' <code>' + esc(target) + '</code>' + sha + '</li>';
  }
  function show(id) {
    var node = byId[id];
    if (!node) return;
    if (graph) {
      graph.querySelectorAll('.node').forEach(function (el) {
        el.classList.toggle('selected', el.getAttribute('data-id') === id);
      });
    }
    var st = STATUS[node.status] || [node.status, node.status];
    var crit = node.criteria.map(function (cid) {
      var c = data.goal.criteria[cid];
      return c ? '<li>' + (c.covered ? '✓' : '○') + ' ' + esc(c.text) + '</li>' : '<li>' + esc(cid) + '</li>';
    }).join('');
    var claims = node.claims.map(function (c) {
      var ev = c.evidence.length ? c.evidence.map(evidence).join('') : '<li class="muted">（无证据）</li>';
      return '<div class="claim"><div class="claim-head"><span class="ev ev-' + esc(c.status) + '">' + esc(c.status) +
        '</span> ' + esc(c.id) + (c.ts ? ' · ' + esc(c.ts.slice(0, 19).replace('T', ' ')) : '') + '</div><p>' +
        esc(c.text) + '</p><ul>' + ev + '</ul></div>';
    }).join('');
    var obs = (node.observations || []).map(function (o) {
      return '<li><code>' + esc(o.kind) + '</code> ' + esc(o.summary) +
        (o.ts ? ' <span class="muted">· ' + esc(o.ts.slice(0, 19).replace('T', ' ')) + '</span>' : '') + '</li>';
    }).join('');
    var anchors = (node.anchors || []).map(function (a) {
      return '<li><code>' + esc(a.commit.slice(0, 12)) + '</code>' +
        (a.note ? ' ' + esc(a.note) : '') + '</li>';
    }).join('');
    var selRoute = data.selected_route && data.selected_route.route;
    var inRoutes = (data.routes || []).filter(function (r) { return r.node_ids instanceof Array && r.node_ids.indexOf(id) >= 0; });
    var routeHtml = inRoutes.map(function (r) {
      return '<li>' + (r.id === selRoute ? '★ ' : '') + esc(r.id) + ' — ' + esc(r.name) + '</li>';
    }).join('');
    detail.innerHTML = '<h2>' + esc(node.title) + '</h2><p class="muted">节点 ' + esc(node.id) + ' · 类型 ' + esc(node.kind) + '</p>' +
      '<p class="state st-' + esc(node.status) + '">' + st[0] + ' ' + st[1] + '</p>' +
      (crit ? '<h3>成功标准</h3><ul>' + crit + '</ul>' : '') +
      (routeHtml ? '<h3>所在路线</h3><ul>' + routeHtml + '</ul>' : '') +
      '<h3>声明与证据（' + node.claims.length + '）</h3>' +
      (claims || '<p class="muted">还没有声明（claim）。</p>') +
      (obs ? '<h3>观察（' + node.observations.length + '）</h3><ul>' + obs + '</ul>' : '') +
      (anchors ? '<h3>锚定（' + node.anchors.length + '）</h3><ul>' + anchors + '</ul>' : '');
    panel.scrollTop = 0;
  }
  function renderTimeline() {
    var host = document.getElementById('timeline-list');
    if (!host) return;
    var items = data.verdict_timeline || [];
    if (items.length === 0) {
      host.innerHTML = '<p class="muted">（暂无判定记录）</p>';
      return;
    }
    host.innerHTML = items.map(function (it) {
      var att = it.attribution;
      var attText = att ? (typeof att === 'string' ? att : (att.level || '') + (att.target ? ':' + att.target : '')) : '';
      return '<li class="tl-item tl-' + esc(it.verdict) + '"><span class="tl-ts">#' + esc(it.index) + ' ' +
        esc((it.ts || '').slice(11, 19)) + '</span> <b>' + esc(it.verdict) + '</b> <span class="muted">' +
        esc(it.subtype) + '</span>' + (it.event_type ? ' · <code>' + esc(it.event_type) + '</code>' : '') +
        '<div class="muted">' + esc((it.rule_ids || []).join(', ')) +
        (attText ? ' — ' + esc(attText) : '') + '</div></li>';
    }).join('');
  }
  if (graph) {
    graph.addEventListener('click', function (ev) {
      var el = ev.target.closest('.node');
      if (el) show(el.getAttribute('data-id'));
    });
    graph.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      var el = ev.target.closest('.node');
      if (!el) return;
      ev.preventDefault();
      show(el.getAttribute('data-id'));
    });
  }
  var initial = decodeURIComponent(location.hash.slice(1));
  if (initial && byId[initial]) show(initial);
  renderTimeline();
  var toggle = document.getElementById('panel-toggle');
  if (toggle) {
    toggle.addEventListener('click', function () {
      panel.classList.toggle('closed');
      toggle.textContent = panel.classList.contains('closed') ? '展开面板' : '收起面板';
    });
  }
})();
`;

// Live reload helper (served mode only): poll /version and reload on change.
const LIVE_JS = `
(function () {
  var last = null;
  function tick() {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', '/version', true);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4 || xhr.status !== 200) return;
      if (last !== null && xhr.responseText !== last) {
        location.reload();
        return;
      }
      last = xhr.responseText;
    };
    xhr.send();
  }
  tick();
  setInterval(function () {
    if (!document.hidden) tick();
  }, 2000);
})();
`;

/**
 * Render the offline single-file view for a derived state.
 * No CDN, no external fonts/scripts: CSS, SVG and the data payload are inline.
 *
 * @param {object} state  derived state (see core/state.js computeState)
 * @param {{live?: boolean}} [options]  live=true embeds the /version poller (served mode)
 * @returns {string} complete HTML document
 */
export function renderHtml(state, options = {}) {
  const nodes = state.plan?.nodes ?? [];
  const required = Object.values(state.goal.criteria).filter((c) => c.required);
  const covered = required.filter((c) => c.covered).length;
  const done = state.counts.done;
  const total = state.counts.total;
  const offplan = state.offplan ?? [];
  const warnings = state.warnings ?? [];
  const observations = state.observations ?? [];
  const anchors = state.anchors ?? [];
  const approved = state.plan_approved !== null && state.plan_approved !== undefined
    && state.plan_approved.version === state.plan_version;
  const routes = state.routes ?? [];
  const selectedRoute = state.selected_route?.route ?? null;
  const timeline = options.timeline ?? [];
  const staleClaims = state.claims.filter((c) => c.status === 'stale').length;
  const staleNodes = Object.values(state.nodes ?? {}).filter((s) => s === 'stale').length;

  const payload = {
    goal: { id: state.goal.id, statement: state.goal.statement, criteria: state.goal.criteria },
    plan_version: state.plan_version,
    plan_approved: approved ? state.plan_approved : null,
    generated_at: state.generated_at,
    counts: state.counts,
    criteria: { covered, required: required.length },
    routes,
    selected_route: state.selected_route ?? null,
    nodes: nodes.map((n) => ({
      id: n.id,
      kind: n.kind,
      title: n.title,
      status: state.nodes[n.id] ?? 'pending',
      criteria: n.criteria ?? [],
      claims: state.claims.filter((c) => c.node === n.id),
      observations: observations.filter((o) => o.node === n.id),
      anchors: anchors.filter((a) => a.node === n.id),
    })),
    offplan,
    offplan_counts: state.offplan_counts ?? null,
    warnings,
    verdict_timeline: timeline,
  };
  const json = JSON.stringify(payload).replace(/</g, '\\u003c');

  const legend = Object.values(VIEW_STATUS)
    .map((m) => `<span class="lg"><i style="background:${m.fill};border-color:${m.color}"></i>${m.symbol} ${esc(m.label)}</span>`)
    .join('\n  ');

  const offplanTarget = (o) => {
    if (o.type === 'anchor') {
      return `${esc(o.type)} → ${esc(o.node ?? '（无节点）')}${o.note ? `：${esc(o.note)}` : ''} <code>${esc(o.commit ?? '')}</code>`;
    }
    const text = o.text ?? o.summary ?? '';
    return `${esc(o.type)} → ${esc(o.node ?? '（无节点）')}${text ? `：${esc(text)}` : ''}`;
  };
  const offplanHtml = offplan.length === 0
    ? ''
    : `<h3>计划外（off-plan）${state.offplan_counts ? `：${esc(state.offplan_counts.total)}` : ''}</h3><ul>${offplan.map((o) => `<li>${offplanTarget(o)}</li>`).join('')}</ul>`;
  const warningsHtml = warnings.length === 0
    ? ''
    : `<h3>告警</h3><ul>${warnings.map((w) => `<li>${esc(w.code)}: ${esc(w.message ?? '')}</li>`).join('')}</ul>`;
  const timelineHtml = `<section id="timeline"><h3>判定时间线（${timeline.length}）</h3><div id="timeline-list"></div></section>`;

  const range = (r) => `${r.min}–${r.max}`;
  const routesHtml = routes.length === 0
    ? ''
    : `<h3>候选路线（${routes.length}）${selectedRoute ? ` · 已选 ${esc(selectedRoute)}` : ' · 未选'}</h3><ul>${routes.map((r) => {
      const card = r.card;
      const cardHtml = card
        ? `<div>成本：步骤 ${range(card.cost.steps)} · token ${range(card.cost.tokens)} · 时间 ${range(card.cost.time)} 分钟 · 可逆性：${esc(card.reversibility)} · 证伪：${esc(card.falsification)}</div>`
          + `<details><summary>展开全部</summary><div class="muted">预期证据：${esc(card.expected_evidence)}<br>风险：${esc(card.risk)}<br>验证：${esc(card.validation)}</div></details>`
        : '<div class="muted">（无卡片 — legacy plan route）</div>';
      return `<li><div class="route${r.id === selectedRoute ? ' sel' : ''}"><b>${r.id === selectedRoute ? '★ ' : ''}${esc(r.id)} — ${esc(r.name)}</b><br><span class="muted">${esc(r.node_ids.join(' → '))}</span>${cardHtml}</div></li>`;
    }).join('')}</ul>`;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>GoalNav — ${esc(state.goal.statement)}</title>
<style>${CSS}</style>
</head>
<body>
<header>
  <div class="brand">GoalNav</div>
  <div class="titles">
    <h1>目标：${esc(state.goal.statement)}</h1>
    <p class="meta">plan v${esc(state.plan_version ?? '-')} · 生成于 ${esc(state.generated_at)}</p>
  </div>
  <div class="summary">
    <span class="pill">进度 ${done}/${total}</span>
    <span class="pill">标准 ${covered}/${required.length}</span>
    ${routes.length > 0 ? `<span class="pill">路线 ${selectedRoute ? esc(selectedRoute) : `未选（${routes.length}）`}</span>` : ''}
    ${approved ? '<span class="pill">已批准</span>' : ''}
    ${offplan.length > 0 ? `<span class="pill warn">计划外 ${offplan.length}</span>` : ''}
    ${staleClaims > 0 || staleNodes > 0 ? `<span class="pill warn">证据失效 ${staleClaims + staleNodes}</span>` : ''}
    <button class="pill" id="panel-toggle" type="button">收起面板</button>
  </div>
</header>
<main>
  <div class="canvas">
${renderSvg(state)}
  </div>
  <aside id="panel">
    <div id="node-detail">
      <h2>证据面板</h2>
      <p class="muted">点击图中的节点（或 Tab 聚焦后按回车）查看它的成功标准、声明与证据。</p>
    </div>
    <div id="static-sections">
      ${routesHtml}
      ${offplanHtml}
      ${warningsHtml}
      ${timelineHtml}
    </div>
  </aside>
</main>
<footer class="legend">
  ${legend}
  <span class="lg">粗边 = goal 节点</span>
  <span class="lg">◇ = 决策</span>
  <span class="lg">虚线 = 证据失效</span>
</footer>
<script id="data" type="application/json">${json}</script>
<script>${CLIENT_JS}</script>
${options.live ? `<script>${LIVE_JS}</script>` : ''}
</body>
</html>
`;
}
