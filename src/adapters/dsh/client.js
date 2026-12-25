/**
 * dsh-goalnav —— 设置页里的 GoalNav 面板（Client 部分）。
 *
 * 只读展示：从同源 HTTP 路由 GET /goalnav/summary?root=... 拉状态，每 5 秒
 * 自动刷新（页面不可见时暂停）。所有写操作都走 Agent 工具（host 侧 index.js）
 * 或 CLI，面板不提供修改入口，避免两套写入口打架。
 *
 * 样式只用 DSH 设计 token（--dsw-*），深浅主题自适应。
 */

window.__ModuleLoader__.load({
  id: 'dsh-goalnav',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const STYLE_ID = 'dsh-goalnav-settings'
    const STORAGE_KEY = 'dsh-goalnav:root'

    const CSS = `
.gn-page{display:flex;flex-direction:column;gap:16px;padding:4px 0 32px;color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family);font-size:13px;line-height:20px}
.gn-head{display:flex;flex-direction:column;gap:4px}
.gn-title{font-size:18px;font-weight:600;line-height:26px;margin:0}
.gn-desc{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;margin:0}
.gn-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.gn-input{flex:1 1 280px;min-width:200px;padding:6px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family);font-size:13px;box-sizing:border-box}
.gn-btn{padding:6px 14px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family);font-size:13px;cursor:pointer;line-height:18px}
.gn-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.gn-btn:disabled{opacity:.5;cursor:default}
.gn-btn.gn-primary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);border-color:transparent}
.gn-btn.gn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover);color:var(--dsw-alias-label-primary-foreground)}
.gn-card{border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-2);padding:12px 14px;display:flex;flex-direction:column;gap:8px}
.gn-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.gn-goal{font-size:15px;font-weight:600;line-height:22px;margin:0}
.gn-meta{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.gn-pill{display:inline-flex;align-items:center;padding:1px 8px;border-radius:999px;font-size:11px;line-height:18px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary);white-space:nowrap}
.gn-pill.gn-done{color:#1a7f37;border-color:rgba(26,127,55,.35);background:rgba(26,127,55,.08)}
.gn-pill.gn-active{color:#0969da;border-color:rgba(9,105,218,.35);background:rgba(9,105,218,.08)}
.gn-pill.gn-stale{color:#9a6700;border-color:rgba(154,103,0,.35);background:rgba(154,103,0,.08)}
.gn-pill.gn-failed{color:#cf222e;border-color:rgba(207,34,46,.35);background:rgba(207,34,46,.08)}
.gn-progress{height:8px;border-radius:999px;background:var(--dsw-alias-bg-layer-3);overflow:hidden}
.gn-progress>div{height:100%;border-radius:999px;background:var(--dsw-alias-button-primary-fill);transition:width .3s}
.gn-list{display:flex;flex-direction:column;gap:4px;margin:0;padding:0;list-style:none}
.gn-list li{display:flex;gap:8px;align-items:baseline}
.gn-check{flex:none;width:16px;text-align:center;color:var(--dsw-alias-label-tertiary)}
.gn-check.gn-on{color:#1a7f37}
.gn-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.gn-group{display:flex;flex-direction:column;gap:6px}
.gn-group-title{font-size:12px;color:var(--dsw-alias-label-secondary);display:flex;gap:6px;align-items:center}
.gn-chip{display:flex;gap:6px;align-items:baseline;padding:4px 8px;border-radius:6px;background:var(--dsw-alias-bg-layer-3);font-size:12px;line-height:18px}
.gn-chip b{font-weight:600;font-size:11px;color:var(--dsw-alias-label-tertiary)}
.gn-banner{padding:8px 10px;border-radius:8px;font-size:12px;line-height:18px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}
.gn-banner.gn-warn{background:rgba(154,103,0,.08);border-color:rgba(154,103,0,.3);color:var(--dsw-alias-label-primary)}
.gn-banner.gn-error{background:rgba(207,34,46,.08);border-color:rgba(207,34,46,.3);color:var(--dsw-alias-label-primary)}
.gn-banner.gn-ok{background:rgba(26,127,55,.08);border-color:rgba(26,127,55,.3);color:var(--dsw-alias-label-primary)}
.gn-verdict{display:flex;gap:8px;align-items:center}
.gn-verdict-badge{font-weight:600;font-size:13px}
.gn-reasons{margin:0;padding-left:18px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.gn-suggestion{font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary)}
.gn-mono{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px}
`

    const NODE_GROUPS = [
      ['done', '已完成', 'gn-done', '✓'],
      ['active', '进行中', 'gn-active', '▶'],
      ['pending', '待办', '', '○'],
      ['stale', '证据失效', 'gn-stale', '!'],
      ['failed', '失败', 'gn-failed', '✕'],
    ]

    const VERDICTS = {
      advance: ['推进中', 'gn-done'],
      detour: ['偏航', 'gn-stale'],
      stall: ['停滞', 'gn-stale'],
      uncertain: ['不确定', ''],
      offplan: ['计划外', 'gn-stale'],
    }

    function apiUrl(root) {
      const q = root && root.trim() !== '' ? `?root=${encodeURIComponent(root.trim())}` : ''
      return `/goalnav/summary${q}`
    }

    function ensureStyle() {
      if (document.getElementById(STYLE_ID)) return
      const tag = document.createElement('style')
      tag.id = STYLE_ID
      tag.textContent = CSS
      document.head.appendChild(tag)
    }

    function Pill({ cls, children }) {
      return h('span', { className: `gn-pill ${cls ?? ''}` }, children)
    }

    function CriteriaList({ criteria }) {
      if (!criteria || criteria.length === 0) return h('div', { className: 'gn-meta' }, '目标没有 success_criteria。')
      return h(
        'ul',
        { className: 'gn-list' },
        criteria.map((c) =>
          h(
            'li',
            { key: c.id },
            h('span', { className: `gn-check ${c.covered ? 'gn-on' : ''}` }, c.covered ? '✓' : '○'),
            h('span', null, c.text || c.id),
            h('span', { className: 'gn-meta' }, c.required ? '必需' : '可选'),
            c.covered_by ? h('span', { className: 'gn-meta gn-mono' }, `← ${c.covered_by}`) : null,
          ),
        ),
      )
    }

    function NodesGrid({ nodes }) {
      return h(
        'div',
        { className: 'gn-grid' },
        NODE_GROUPS.map(([key, label, cls, symbol]) => {
          const list = nodes?.[key] ?? []
          return h(
            'div',
            { key, className: 'gn-group' },
            h(
              'div',
              { className: 'gn-group-title' },
              h('span', { className: `gn-pill ${cls}` }, `${symbol} ${label}`),
              h('span', null, String(list.length)),
            ),
            list.length === 0
              ? h('div', { className: 'gn-meta' }, '—')
              : list.map((n) =>
                  h(
                    'div',
                    { key: n.id, className: 'gn-chip' },
                    h('b', null, n.id),
                    h('span', null, n.title ?? ''),
                  ),
                ),
          )
        }),
      )
    }

    function DirectionCard({ direction }) {
      if (!direction) return ifNoVerdict()
      if (direction.error) {
        return h('div', { className: 'gn-banner gn-warn' }, `方向引擎出错：${direction.error}`)
      }
      const [label, cls] = VERDICTS[direction.verdict] ?? [direction.verdict ?? '未知', '']
      const reasons = Array.isArray(direction.reasons) ? direction.reasons : []
      return h(
        'div',
        { className: 'gn-card' },
        h(
          'div',
          { className: 'gn-verdict' },
          h('span', { className: 'gn-verdict-badge' }, '方向判定'),
          h('span', { className: `gn-pill ${cls}` }, label),
          direction.subtype ? h('span', { className: 'gn-meta' }, direction.subtype) : null,
          typeof direction.confidence === 'number'
            ? h('span', { className: 'gn-meta' }, `置信度 ${Math.round(direction.confidence * 100)}%`)
            : null,
          direction.engine ? h('span', { className: 'gn-meta gn-mono' }, direction.engine) : null,
        ),
        reasons.length > 0
          ? h('ul', { className: 'gn-reasons' }, reasons.map((r, i) => h('li', { key: i }, String(r))))
          : null,
        direction.suggestion ? h('div', { className: 'gn-suggestion' }, `建议：${direction.suggestion}`) : null,
      )
    }

    function ifNoVerdict() {
      return h('div', { className: 'gn-meta' }, '还没有足够的事件来判定方向。')
    }

    function NextList({ next }) {
      if (!next || next.length === 0) return null
      return h(
        'div',
        { className: 'gn-card' },
        h('div', { className: 'gn-group-title' }, '下一步可做'),
        h(
          'div',
          { className: 'gn-row' },
          next.map((n) =>
            h(
              'span',
              { key: n.id, className: 'gn-chip' },
              h('b', null, n.id),
              h('span', null, n.title ?? ''),
              h('span', { className: 'gn-meta' }, n.status === 'active' ? '进行中' : '待办'),
            ),
          ),
        ),
      )
    }

    function SummaryView({ root, summary }) {
      const drift = Array.isArray(summary.drift) ? summary.drift : []
      const progress = summary.progress ?? { percent: 0, covered: 0, required: 0 }
      return h(
        React.Fragment,
        null,
        h(
          'div',
          { className: 'gn-card' },
          h(
            'div',
            { className: 'gn-row' },
            h('span', { className: 'gn-pill gn-done' }, '目标'),
            h('span', { className: 'gn-meta gn-mono' }, summary.goal?.id ?? ''),
            summary.plan
              ? h(
                  'span',
                  { className: 'gn-pill' },
                  `计划 v${summary.plan.version} · ${summary.plan.nodes} 节点 / ${summary.plan.edges} 边`,
                )
              : h('span', { className: 'gn-pill gn-stale' }, '尚无计划'),
            summary.plan && !summary.plan_approved
              ? h('span', { className: 'gn-pill gn-stale' }, '计划未批准')
              : null,
          ),
          h('p', { className: 'gn-goal' }, summary.goal?.statement ?? '（无目标文本）'),
          h(
            'div',
            { className: 'gn-row' },
            h('span', { className: 'gn-meta' }, `必需 criteria 覆盖 ${progress.covered}/${progress.required}`),
            h('span', { className: 'gn-meta gn-mono' }, `${progress.percent}%`),
          ),
          h('div', { className: 'gn-progress' }, h('div', { style: { width: `${Math.max(0, Math.min(100, progress.percent))}%` } })),
        ),
        h(
          'div',
          { className: 'gn-card' },
          h('div', { className: 'gn-group-title' }, '成功标准'),
          h(CriteriaList, { criteria: summary.criteria }),
        ),
        drift.length > 0
          ? h(
              'div',
              { className: 'gn-banner gn-warn' },
              h('div', { style: { fontWeight: 600 } }, `漂移告警 ${drift.length} 条`),
              h('ul', { className: 'gn-reasons', style: { marginTop: '4px' } }, drift.map((d, i) => h('li', { key: i }, typeof d === 'string' ? d : d.message ?? JSON.stringify(d)))),
            )
          : null,
        h(DirectionCard, { direction: summary.direction }),
        h(NextList, { next: summary.next }),
        h(
          'div',
          { className: 'gn-card' },
          h('div', { className: 'gn-group-title' }, '节点状态'),
          h(NodesGrid, { nodes: summary.nodes }),
        ),
        h(
          'div',
          { className: 'gn-meta gn-mono' },
          `root: ${summary.root ?? (root || '(默认)')} · 事件 ${summary.event_count ?? 0} 条 · 生成于 ${summary.generated_at ?? ''}`,
        ),
      )
    }

    function Panel() {
      const [root, setRoot] = React.useState(() => {
        try {
          return window.localStorage.getItem(STORAGE_KEY) ?? ''
        } catch {
          return ''
        }
      })
      const [data, setData] = React.useState(null)
      const [error, setError] = React.useState('')
      const [loading, setLoading] = React.useState(false)
      const [tick, setTick] = React.useState(0)
      const rootRef = React.useRef(root)
      rootRef.current = root

      React.useEffect(() => {
        ensureStyle()
      }, [])

      const load = React.useCallback(async () => {
        setLoading(true)
        try {
          const controller = new AbortController()
          const timer = setTimeout(() => controller.abort(), 8000)
          let response
          try {
            response = await fetch(apiUrl(rootRef.current), { cache: 'no-store', signal: controller.signal })
          } finally {
            clearTimeout(timer)
          }
          const text = await response.text()
          let json
          try {
            json = JSON.parse(text)
          } catch {
            throw new Error(`服务返回的不是 JSON（HTTP ${response.status}）`)
          }
          if (json && json.ok === false) throw new Error(json.error ?? '未知错误')
          setData(json)
          setError('')
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err))
        } finally {
          setLoading(false)
        }
      }, [])

      React.useEffect(() => {
        try {
          window.localStorage.setItem(STORAGE_KEY, root)
        } catch {
          /* 忽略 */
        }
      }, [root])

      React.useEffect(() => {
        void load()
        const id = setInterval(() => {
          if (!document.hidden) void load()
        }, 5000)
        return () => clearInterval(id)
      }, [load, tick])

      const applyRoot = () => setTick((n) => n + 1)
      const initialized = data?.initialized === true

      return h(
        'div',
        { className: 'gn-page' },
        h(
          'div',
          { className: 'gn-head' },
          h('h2', { className: 'gn-title' }, 'GoalNav 导航仪'),
          h(
            'p',
            { className: 'gn-desc' },
            '给长周期 Agent 任务一个锚点：目标、计划 DAG、证据绑定的进度，以及确定性的偏航判定。写操作由 Agent 工具（goalnav_*）或 CLI 完成，这里只读展示。',
          ),
        ),
        h(
          'div',
          { className: 'gn-bar' },
          h('input', {
            className: 'gn-input gn-mono',
            value: root,
            placeholder: '项目根目录（含 .goalnav 的目录；留空 = 服务端默认）',
            onChange: (event) => setRoot(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') applyRoot()
            },
          }),
          h(
            'button',
            { className: 'gn-btn gn-primary', type: 'button', disabled: loading, onClick: applyRoot },
            loading ? '读取中…' : '刷新',
          ),
        ),
        error !== '' ? h('div', { className: 'gn-banner gn-error' }, `读取失败：${error}`) : null,
        data && !initialized && error === ''
          ? h(
              'div',
              { className: 'gn-banner' },
              h('div', { style: { fontWeight: 600 } }, '这个目录还没有 GoalNav 项目'),
              h('div', { className: 'gn-meta', style: { marginTop: '4px' } }, `root: ${data.root ?? (root || '(默认)')}`),
              h(
                'div',
                { className: 'gn-meta', style: { marginTop: '4px' } },
                '让 Agent 调用 goalnav_init，或在项目目录运行 `goalnav init --goal "..."` 初始化后再刷新。',
              ),
            )
          : null,
        initialized ? h(SummaryView, { root, summary: data.summary }) : null,
        h('div', { className: 'gn-meta' }, '每 5 秒自动刷新（页面隐藏时暂停）。'),
      )
    }

    const inject = ['slots']

    function apply(ctx) {
      ctx.effect(() => {
        const off = ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            { name: 'settings.section', id: 'goalnav', order: 43, label: 'GoalNav 导航仪' },
            () => h(Panel),
          ),
        )
        return () => {
          if (typeof off === 'function') off()
        }
      }, 'dsh-goalnav: settings section')
    }

    return { name: 'dsh-goalnav', inject, apply }
  },
})
