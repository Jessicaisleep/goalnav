/**
 * dsh-goalnav —— DSH Web 客户端：设置页摘要面板 + 右侧栏 GoalNav 导航仪。
 *
 * 设置页：只读摘要（原来的能力）。
 * 右侧栏 tab（kind = 'goalnav'）：
 *   - 从同源路由 GET /goalnav/plan?cwd=<会话工作目录> 读计划和派生状态
 *     （会话目录由 slot props 的 useSessions + selectSessionDirectory 得到，
 *     服务端会向子目录查找 .goalnav）。
 *   - 面向计划的 DAG 画布：节点/边/状态着色，点击选中后在底部检查器里改
 *     标题、类型、所挂成功标准；可添加分支/节点、连线、删节点/边、把箭头
 *     手柄朝起点方向拖拽翻转边；每次改动整份 POST /goalnav/plan（服务端走
 *     replanProject：校验 + 版本递增 + replan 事件 + 重新派生状态）。
 *   - 视觉：shadcn/ui 语义 token（映射到 --dsw-*）+ Lucide 图标（内联 SVG）；
 *     大肥鱼按状态播放桌宠内置的 5 段 alpha webm（待命 / 干活 / 完成 / 受阻 / 思考）。
 */

window.__ModuleLoader__.load({
  id: 'dsh-goalnav',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const STYLE_ID = 'dsh-goalnav-settings'
    const STORAGE_KEY = 'dsh-goalnav:root'
    const TAB_ID = 'dsh-goalnav'
    const TAB_KIND = 'goalnav'
    const NODE_W = 176
    const NODE_GAP_X = 20
    const NODE_GAP_Y = 54
    const MARGIN = 20
    const MAX_TITLE_LINES = 3

    /* 大肥鱼（CC BY-NC 4.0，见 assets/NOTICE.md）：内嵌为 data URI，不依赖运行时路由
       原始 GIF 96x96x20 帧，此处压缩为 64x64x10 帧（每 2 帧取 1，时长加倍） */

    /* ── 图标：Lucide（ISC，https://lucide.dev）路径，内联渲染，不依赖外链 ── */
    const ICONS = {
      route: [
        ['path', { d: 'M9 5h8.5a1 1 0 0 1 0 7h-11a1 1 0 0 0 0 7H15' }],
        ['circle', { cx: 18, cy: 19, r: 3 }],
        ['circle', { cx: 6, cy: 5, r: 3 }],
      ],
      plus: [['path', { d: 'M5 12h14' }], ['path', { d: 'M12 5v14' }]],
      link: [
        ['path', { d: 'm11 6 1.5-1.5a5 5 0 0 1 8.415 3.51A5 5 0 0 1 19.5 11.5L18 13' }],
        ['path', { d: 'm13 18-1.5 1.5a5 5 0 0 1-8.415-3.51A5 5 0 0 1 4.5 12.5L6 11' }],
        ['path', { d: 'm9 15 6-6' }],
      ],
      refresh: [
        ['path', { d: 'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8' }],
        ['path', { d: 'M21 3v5h-5' }],
        ['path', { d: 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16' }],
        ['path', { d: 'M8 16H3v5' }],
      ],
      check: [['path', { d: 'M20 6 9 17l-5-5' }]],
      x: [['path', { d: 'M18 6 6 18' }], ['path', { d: 'm6 6 12 12' }]],
      shield: [
        ['path', { d: 'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z' }],
        ['path', { d: 'm9 12 2 2 4-4' }],
      ],
      clock: [
        ['circle', { cx: 12, cy: 12, r: 10 }],
        ['path', { d: 'M12 6v6l4 2' }],
      ],
      spinner: [['path', { d: 'M21 12a9 9 0 1 1-6.219-8.56' }]],
      trash: [
        ['path', { d: 'M10 11v6' }],
        ['path', { d: 'M14 11v6' }],
        ['path', { d: 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6' }],
        ['path', { d: 'M3 6h18' }],
        ['path', { d: 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2' }],
      ],
      flip: [
        ['path', { d: 'M8 3 4 7l4 4' }],
        ['path', { d: 'M4 7h16' }],
        ['path', { d: 'm16 21 4-4-4-4' }],
        ['path', { d: 'M20 17H4' }],
      ],
      branch: [
        ['path', { d: 'M15 6a9 9 0 0 0-9 9V3' }],
        ['circle', { cx: 18, cy: 6, r: 3 }],
        ['circle', { cx: 6, cy: 18, r: 3 }],
      ],
      save: [
        ['path', { d: 'M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z' }],
        ['path', { d: 'M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7' }],
        ['path', { d: 'M7 3v4a1 1 0 0 0 1 1h7' }],
      ],
      list: [
        ['path', { d: 'M13 5h8' }],
        ['path', { d: 'M13 12h8' }],
        ['path', { d: 'M13 19h8' }],
        ['path', { d: 'm3 17 2 2 4-4' }],
        ['path', { d: 'm3 7 2 2 4-4' }],
      ],
      badge: [
        ['path', { d: 'M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76' }],
        ['path', { d: 'm16 9-5.5 5.5L8 12' }],
      ],
      circleCheck: [
        ['circle', { cx: 12, cy: 12, r: 10 }],
        ['path', { d: 'm16 9-5.5 5.5L8 12' }],
      ],
      folder: [
        ['path', { d: 'm6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2' }],
      ],
    }

    function Icon({ name, size = 14, className = '' }) {
      const parts = ICONS[name]
      if (!parts) return null
      return h(
        'svg',
        {
          className: ('gn-ic ' + className).trim(),
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        parts.map(([tag, attrs], i) => h(tag, { key: i, ...attrs })),
      )
    }

    /* ── 常量表 ────────────────────────────────────────────────────────── */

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

    const KIND_LABEL = { start: '开始', goal: '目标', step: '步骤', decision: '决策', milestone: '里程碑' }
    const STATUS_LABEL = { done: '已完成', active: '进行中', pending: '待办', stale: '证据失效', failed: '失败' }
    const STATUS_ORDER = ['done', 'active', 'pending', 'stale', 'failed']
    const ACCEPTANCE_LABEL = { passed: '验收通过', pending: '待验收', failed: '验收未通过', no_criteria: '缺验收标准' }
    const TRACE_REASON = {
      'acceptance-failed': '本节点验收未通过',
      'own-acceptance': '触发节点自身验收未通过',
      'evidence-invalid': '证据失效',
      'evidence-stale': '证据过期',
      'not-done': '尚未完成',
      'no-criteria': '缺验收标准',
      ok: '正常',
    }

    /* ── 纯函数（挂在 _internal 上便于 node:test 单测） ─────────────────── */

    function readStoredRoot() {
      try {
        return window.localStorage.getItem(STORAGE_KEY) ?? ''
      } catch {
        return ''
      }
    }

    function writeStoredRoot(value) {
      try {
        if (value === '') window.localStorage.removeItem(STORAGE_KEY)
        else window.localStorage.setItem(STORAGE_KEY, value)
      } catch {
        /* 忽略 */
      }
    }

    function projectedString(values, key) {
      if (!values) return undefined
      let v
      try {
        v = Reflect.get(values, key)
      } catch {
        return undefined
      }
      return typeof v === 'string' && v.trim() !== '' ? v : undefined
    }

    /**
     * 会话工作目录：与 sidebar-files 的 selectSessionDirectory 同口径
     * （projected workingDirectory → header projectionValues → cwd）。
     */
    function selectSessionDirectory(state, sessionId) {
      if (!state || !sessionId) return undefined
      return (
        projectedString(state.projectionsBySession?.[sessionId]?.values, 'workingDirectory') ??
        projectedString(state.byId?.[sessionId]?.projectionValues, 'workingDirectory') ??
        (typeof state.byId?.[sessionId]?.cwd === 'string' ? state.byId[sessionId].cwd : undefined)
      )
    }

    function graphUrl({ root, cwd } = {}) {
      const params = new URLSearchParams()
      if (root && String(root).trim() !== '') params.set('root', String(root).trim())
      else if (cwd && String(cwd).trim() !== '') params.set('cwd', String(cwd).trim())
      const q = params.toString()
      return `/goalnav/plan${q ? `?${q}` : ''}`
    }

    function apiUrl(root) {
      const q = root && root.trim() !== '' ? `?root=${encodeURIComponent(root.trim())}` : ''
      return `/goalnav/summary${q}`
    }

    async function fetchJson(url, options = {}) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), options.timeout ?? 10000)
      try {
        let response
        try {
          response = await fetch(url, {
            method: options.method ?? 'GET',
            headers: options.headers,
            body: options.body,
            cache: 'no-store',
            signal: controller.signal,
          })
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
        return json
      } catch (err) {
        if (err && err.name === 'AbortError') throw new Error('请求超时')
        throw err
      }
    }

    // —— 计划图纯操作 ——

    function clonePlan(plan) {
      return JSON.parse(JSON.stringify(plan))
    }

    function edgeKey(from, to) {
      return `${from}->${to}`
    }

    function hasEdge(plan, from, to) {
      return (plan.edges ?? []).some((e) => e.from === from && e.to === to)
    }

    function adjacency(plan) {
      const map = new Map()
      for (const n of plan.nodes ?? []) map.set(n.id, [])
      for (const e of plan.edges ?? []) {
        if (map.has(e.from) && map.has(e.to)) map.get(e.from).push(e.to)
      }
      return map
    }

    function reachable(plan, from, to) {
      if (from === to) return true
      const adj = adjacency(plan)
      const seen = new Set([from])
      const queue = [from]
      while (queue.length > 0) {
        const cur = queue.shift()
        for (const nx of adj.get(cur) ?? []) {
          if (nx === to) return true
          if (!seen.has(nx)) {
            seen.add(nx)
            queue.push(nx)
          }
        }
      }
      return false
    }

    /** 去掉节点已不存在、或首末节点不再与 start/goal 连通的路线。 */
    function pruneRoutes(plan) {
      const ids = new Set((plan.nodes ?? []).map((n) => n.id))
      const starts = (plan.nodes ?? []).filter((n) => n.kind === 'start')
      const goals = (plan.nodes ?? []).filter((n) => n.kind === 'goal')
      const start = starts.length === 1 ? starts[0].id : null
      const goal = goals.length === 1 ? goals[0].id : null
      plan.routes = (plan.routes ?? []).filter((route) => {
        const nodeIds = route.node_ids
        if (!Array.isArray(nodeIds) || nodeIds.length === 0) return false
        if (!nodeIds.every((id) => ids.has(id))) return false
        if (start && !reachable(plan, start, nodeIds[0])) return false
        if (goal && !reachable(plan, nodeIds[nodeIds.length - 1], goal)) return false
        return true
      })
      return plan
    }

    /** 客户端预检（镜像 PlanSchema 的结构规则），返回错误文本或 null。 */
    function checkPlan(plan) {
      if (!plan || !Array.isArray(plan.nodes) || plan.nodes.length === 0) return '计划至少需要一个节点'
      const ids = new Set()
      for (const node of plan.nodes) {
        if (!node || typeof node.id !== 'string' || node.id === '') return '节点缺少 id'
        if (ids.has(node.id)) return `节点 id 重复：${node.id}`
        if (typeof node.title !== 'string' || node.title.trim() === '') return `节点 ${node.id} 缺少标题`
        ids.add(node.id)
      }
      const starts = plan.nodes.filter((n) => n.kind === 'start')
      if (starts.length !== 1) return starts.length === 0 ? '计划必须保留一个开始节点' : '计划只能有一个开始节点'
      const goals = plan.nodes.filter((n) => n.kind === 'goal')
      if (goals.length !== 1) return goals.length === 0 ? '计划必须保留一个目标节点' : '计划只能有一个目标节点'
      const keys = new Set()
      for (const e of plan.edges ?? []) {
        if (!ids.has(e.from) || !ids.has(e.to)) return `边 ${e.from} → ${e.to} 指向不存在的节点`
        if (e.from === e.to) return `不能有自环：${e.from}`
        const key = edgeKey(e.from, e.to)
        if (keys.has(key)) return `边 ${e.from} → ${e.to} 已存在`
        keys.add(key)
      }
      const adj = adjacency(plan)
      const indeg = new Map(plan.nodes.map((n) => [n.id, 0]))
      for (const e of plan.edges ?? []) {
        if (ids.has(e.from) && ids.has(e.to) && e.from !== e.to) indeg.set(e.to, indeg.get(e.to) + 1)
      }
      const queue = []
      for (const [id, degree] of indeg) if (degree === 0) queue.push(id)
      let visited = 0
      while (queue.length > 0) {
        const cur = queue.shift()
        visited += 1
        for (const nx of adj.get(cur) ?? []) {
          const degree = indeg.get(nx) - 1
          indeg.set(nx, degree)
          if (degree === 0) queue.push(nx)
        }
      }
      if (visited < ids.size) return '这个改动会让计划出现环（依赖成环）'
      return null
    }

    function newNodeId(plan) {
      const ids = new Set((plan.nodes ?? []).map((n) => n.id))
      let n = 1
      for (const id of ids) {
        const m = /^n(\d+)$/.exec(id)
        if (m) n = Math.max(n, Number(m[1]) + 1)
      }
      while (ids.has(`n${n}`)) n += 1
      return `n${n}`
    }

    function finish(plan, select) {
      pruneRoutes(plan)
      const error = checkPlan(plan)
      return error ? { ok: false, error } : { ok: true, plan, select }
    }

    function addNode(plan, { title = '新节点', kind = 'step' } = {}) {
      const next = clonePlan(plan)
      const id = newNodeId(next)
      next.nodes.push({ id, kind, title: String(title).trim() || '新节点', criteria: [] })
      return finish(next, id)
    }

    function addBranch(plan, parentId, { title, kind = 'step' } = {}) {
      const next = clonePlan(plan)
      const parent = next.nodes.find((n) => n.id === parentId)
      if (!parent) return { ok: false, error: `节点 ${parentId} 不存在` }
      if (parent.kind === 'goal') return { ok: false, error: '目标节点是终点，不能再挂分支' }
      const clean = String(title ?? '').trim()
      if (clean === '') return { ok: false, error: '分支标题不能为空' }
      if (!['step', 'decision', 'milestone'].includes(kind)) return { ok: false, error: '分支类型必须是 step / decision / milestone' }
      const id = newNodeId(next)
      next.nodes.push({ id, kind, title: clean, criteria: [] })
      next.edges.push({ from: parentId, to: id })
      return finish(next, id)
    }

    function addEdge(plan, from, to) {
      const next = clonePlan(plan)
      const a = next.nodes.find((n) => n.id === from)
      const b = next.nodes.find((n) => n.id === to)
      if (!a || !b) return { ok: false, error: '连线端点不存在' }
      if (from === to) return { ok: false, error: '不能连自环' }
      if (a.kind === 'goal') return { ok: false, error: '目标节点是终点，不能再连出' }
      if (b.kind === 'start') return { ok: false, error: '开始节点是起点，不能作为连线终点' }
      if (hasEdge(next, from, to)) return { ok: false, error: `边 ${from} → ${to} 已存在` }
      next.edges.push({ from, to })
      return finish(next, undefined)
    }

    function removeEdge(plan, from, to) {
      const next = clonePlan(plan)
      next.edges = next.edges.filter((e) => !(e.from === from && e.to === to))
      return finish(next, undefined)
    }

    function reverseEdge(plan, from, to) {
      const next = clonePlan(plan)
      const index = next.edges.findIndex((e) => e.from === from && e.to === to)
      if (index === -1) return { ok: false, error: `边 ${from} → ${to} 不存在` }
      if (hasEdge(next, to, from)) return { ok: false, error: `反向边 ${to} → ${from} 已存在，先删除它再翻转` }
      const target = next.nodes.find((n) => n.id === to)
      const source = next.nodes.find((n) => n.id === from)
      if (target && target.kind === 'goal') return { ok: false, error: '目标节点是终点，边不能翻转成从目标连出' }
      if (source && source.kind === 'start') return { ok: false, error: '开始节点是起点，边不能翻转成连入开始节点' }
      next.edges.splice(index, 1)
      next.edges.push({ from: to, to: from })
      return finish(next, undefined)
    }

    function removeNode(plan, id) {
      const next = clonePlan(plan)
      const node = next.nodes.find((n) => n.id === id)
      if (!node) return { ok: false, error: `节点 ${id} 不存在` }
      if (node.kind === 'start' || node.kind === 'goal') return { ok: false, error: '开始 / 目标节点不能删除' }
      next.nodes = next.nodes.filter((n) => n.id !== id)
      next.edges = next.edges.filter((e) => e.from !== id && e.to !== id)
      return finish(next, null)
    }

    function updateNode(plan, id, { title, kind, criteria } = {}) {
      const next = clonePlan(plan)
      const node = next.nodes.find((n) => n.id === id)
      if (!node) return { ok: false, error: `节点 ${id} 不存在` }
      if (title !== undefined) {
        const clean = String(title).trim()
        if (clean === '') return { ok: false, error: '标题不能为空' }
        node.title = clean
      }
      if (kind !== undefined) {
        if (node.kind === 'start' || node.kind === 'goal') {
          if (kind !== node.kind) return { ok: false, error: '开始 / 目标节点的类型固定' }
        } else if (!['step', 'decision', 'milestone'].includes(kind)) {
          return { ok: false, error: '节点类型必须是 step / decision / milestone' }
        } else {
          node.kind = kind
        }
      }
      if (criteria !== undefined) {
        if (!Array.isArray(criteria)) return { ok: false, error: 'criteria 必须是数组' }
        node.criteria = [...new Set(criteria.map((c) => String(c)).filter((c) => c !== ''))]
      }
      return finish(next, undefined)
    }

    function nodeStatusMap(summary) {
      const map = {}
      for (const key of STATUS_ORDER) {
        for (const n of summary?.nodes?.[key] ?? []) map[n.id] = key
      }
      return map
    }

    // —— 团队层：actor -> 节点徽章 / 当前工位的大肥鱼 ——

    const TEAM_COLORS = ['#3b82f6', '#f59e0b', '#22c55e', '#a855f7', '#ec4899', '#14b8a6', '#ef4444', '#6366f1']

    function actorColor(name) {
      let sum = 0
      for (const ch of String(name ?? '')) sum = (sum * 31 + ch.codePointAt(0)) >>> 0
      return TEAM_COLORS[sum % TEAM_COLORS.length]
    }

    function actorInitial(name) {
      const s = String(name ?? '').trim()
      return (s || 'A').slice(0, 1).toUpperCase()
    }

    function memberLabel(member) {
      return String(member?.label ?? member?.member ?? member?.actor ?? 'agent')
    }

    function teamByNode(summary) {
      const map = {}
      for (const member of summary?.team ?? []) {
        if (!member?.node) continue
        ;(map[member.node] ??= []).push(member)
      }
      return map
    }

    // 大肥鱼工位：最新触达的活跃节点优先，其次第一个待办（非 start），再退到起点。
    function fishNodeId(summary, plan) {
      const activeIds = (summary?.nodes?.active ?? []).map((n) => n.id)
      const team = summary?.team ?? []
      if (activeIds.length > 0) {
        for (let i = team.length - 1; i >= 0; i -= 1) {
          if (activeIds.includes(team[i]?.node)) return team[i].node
        }
        return activeIds[0]
      }
      const pending = (summary?.nodes?.pending ?? []).map((n) => n.id).filter((id) => id !== 'start')
      if (pending.length > 0) return pending[0]
      return (plan?.nodes ?? []).find((n) => n.kind === 'start')?.id ?? null
    }

    // 大肥鱼动画状态：失败 -> 受阻；全完成 -> 完成；待审批 -> 思考；有活跃/待办 -> 干活；否则待命。
    function mascotState(summary) {
      const nodes = summary?.nodes ?? {}
      if ((nodes.failed ?? []).length > 0) return 'blocked'
      const total =
        (nodes.done?.length ?? 0) +
        (nodes.active?.length ?? 0) +
        (nodes.pending?.length ?? 0) +
        (nodes.stale?.length ?? 0) +
        (nodes.failed?.length ?? 0)
      if (total > 0 && (nodes.done?.length ?? 0) >= total) return 'done'
      if (summary?.approval && !summary?.plan_approved) return 'think'
      if ((nodes.active ?? []).length > 0) return 'work'
      if ((nodes.pending ?? []).some((n) => n.kind !== 'start' && n.kind !== 'goal')) return 'work'
      if ((nodes.stale ?? []).length > 0) return 'blocked'
      return 'idle'
    }

    // —— 布局：分层（最长路径）+ 层内居中，SVG 坐标系单位 = px-ish ——

    function charWidth(ch, fontSize) {
      return /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(ch)
        ? fontSize
        : fontSize * 0.58
    }

    function wrapTitle(title, maxWidth, fontSize) {
      const text = String(title ?? '')
      const lines = []
      let line = ''
      let width = 0
      for (const ch of Array.from(text)) {
        if (ch === '\n') {
          lines.push(line)
          line = ''
          width = 0
          continue
        }
        const w = charWidth(ch, fontSize)
        if (width + w > maxWidth && line !== '') {
          lines.push(line)
          line = ''
          width = 0
        }
        line += ch
        width += w
      }
      if (line !== '' || lines.length === 0) lines.push(line)
      if (lines.length > MAX_TITLE_LINES) {
        const kept = lines.slice(0, MAX_TITLE_LINES)
        kept[MAX_TITLE_LINES - 1] = `${kept[MAX_TITLE_LINES - 1].slice(0, -1)}…`
        return kept
      }
      return lines
    }

    function measureNode(node, nodeW = NODE_W) {
      const lines = wrapTitle(node.title, nodeW - 24, 12)
      return { lines, h: 54 + lines.length * 16 }
    }

    function layoutGraph(plan, options = {}) {
      const nodeW = options.nodeW ?? NODE_W
      const nodes = plan?.nodes ?? []
      const ids = new Set(nodes.map((n) => n.id))
      const adj = new Map(nodes.map((n) => [n.id, []]))
      const indeg = new Map(nodes.map((n) => [n.id, 0]))
      for (const e of plan?.edges ?? []) {
        if (e.from === e.to || !ids.has(e.from) || !ids.has(e.to)) continue
        adj.get(e.from).push(e.to)
        indeg.set(e.to, indeg.get(e.to) + 1)
      }
      const layered = new Map()
      const queue = nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id)
      for (const id of queue) layered.set(id, 0)
      while (queue.length > 0) {
        const cur = queue.shift()
        for (const nx of adj.get(cur) ?? []) {
          layered.set(nx, Math.max(layered.get(nx) ?? 0, (layered.get(cur) ?? 0) + 1))
          indeg.set(nx, indeg.get(nx) - 1)
          if (indeg.get(nx) === 0) queue.push(nx)
        }
      }
      let maxLayer = 0
      for (const l of layered.values()) maxLayer = Math.max(maxLayer, l)
      const byLayer = new Map()
      for (const node of nodes) {
        const layer = layered.has(node.id) ? layered.get(node.id) : maxLayer + 1
        if (!byLayer.has(layer)) byLayer.set(layer, [])
        byLayer.get(layer).push({ node, ...measureNode(node, nodeW) })
      }
      const layerKeys = [...byLayer.keys()].sort((a, b) => a - b)
      const widths = layerKeys.map((l) => {
        const count = byLayer.get(l).length
        return count * nodeW + Math.max(0, count - 1) * NODE_GAP_X
      })
      const contentW = Math.max(nodeW, ...widths)
      const canvasW = Math.max(360, contentW + MARGIN * 2)
      const positions = {}
      let y = MARGIN
      for (const layer of layerKeys) {
        const row = byLayer.get(layer)
        const rowW = row.length * nodeW + Math.max(0, row.length - 1) * NODE_GAP_X
        let x = (canvasW - rowW) / 2
        let rowH = 0
        for (const item of row) {
          positions[item.node.id] = item
          item.x = x
          item.y = y
          item.w = nodeW
          x += nodeW + NODE_GAP_X
          rowH = Math.max(rowH, item.h)
        }
        y += rowH + NODE_GAP_Y
      }
      const canvasH = Math.max(140, y - NODE_GAP_Y + MARGIN)
      const edges = []
      for (const e of plan?.edges ?? []) {
        const a = positions[e.from]
        const b = positions[e.to]
        if (!a || !b) continue
        const x1 = a.x + a.w / 2
        const y1 = a.y + a.h
        const x2 = b.x + b.w / 2
        const y2 = b.y
        const dy = Math.max(18, (y2 - y1) * 0.45)
        edges.push({
          from: e.from,
          to: e.to,
          key: edgeKey(e.from, e.to),
          x1,
          y1,
          x2,
          y2,
          mx: (x1 + x2) / 2,
          my: (y1 + y2) / 2,
          acy: a.y + a.h / 2,
          bcy: b.y + b.h / 2,
          acx: a.x + a.w / 2,
          bcx: b.x + b.w / 2,
          d: `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`,
        })
      }
      return { width: canvasW, height: canvasH, positions, edges, nodeW, layerCount: layerKeys.length }
    }

    /* ── 样式 ─────────────────────────────────────────────────────────── */

    const CSS = `
/* ── 设计令牌（shadcn/ui 语义 token · OKLCH → DSH 主题变量）─────────────
   组件只引用 --gn-*；浅色/深色跟随 DSH，状态色在深色下自动提亮。 */
.gn-side,.gn-page{
  --gn-bg:var(--dsw-alias-bg-layer-2,#ffffff);
  --gn-card:var(--dsw-alias-bg-layer-2,#ffffff);
  --gn-fg:var(--dsw-alias-label-primary,#171717);
  --gn-muted:var(--dsw-alias-bg-layer-3,#f5f5f5);
  --gn-muted-fg:var(--dsw-alias-label-secondary,#737373);
  --gn-subtle:var(--dsw-alias-label-tertiary,#a3a3a3);
  --gn-border:var(--dsw-alias-border-l2,#e5e5e5);
  --gn-hover:var(--dsw-alias-interactive-bg-hover,#f5f5f5);
  --gn-primary:var(--dsw-alias-button-primary-fill,#171717);
  --gn-primary-fg:var(--dsw-alias-label-primary-foreground,#fafafa);
  --gn-primary-hover:var(--dsw-alias-button-primary-hover,#262626);
  --gn-ring:var(--dsw-alias-button-primary-fill,#a3a3a3);
  --gn-success:oklch(0.55 0.15 152);
  --gn-success-bg:color-mix(in oklab,oklch(0.55 0.15 152) 10%,transparent);
  --gn-warning:oklch(0.55 0.13 70);
  --gn-warning-bg:color-mix(in oklab,oklch(0.55 0.13 70) 12%,transparent);
  --gn-danger:oklch(0.577 0.245 27.325);
  --gn-danger-bg:color-mix(in oklab,oklch(0.577 0.245 27.325) 9%,transparent);
  --gn-info:oklch(0.52 0.16 250);
  --gn-info-bg:color-mix(in oklab,oklch(0.52 0.16 250) 10%,transparent);
  --gn-radius:.625rem;
  --gn-shadow-xs:0 1px 2px 0 oklch(0 0 0/.05);
  --gn-shadow-sm:0 1px 3px 0 oklch(0 0 0/.08),0 1px 2px -1px oklch(0 0 0/.06);
  --gn-shadow-md:0 6px 16px -4px oklch(0 0 0/.12),0 2px 4px -2px oklch(0 0 0/.06);
}
@media (prefers-color-scheme:dark){
  .gn-side,.gn-page{
    --gn-success:oklch(0.72 0.15 152);
    --gn-success-bg:color-mix(in oklab,oklch(0.72 0.15 152) 16%,transparent);
    --gn-warning:oklch(0.77 0.14 70);
    --gn-warning-bg:color-mix(in oklab,oklch(0.77 0.14 70) 18%,transparent);
    --gn-danger:oklch(0.704 0.191 22.216);
    --gn-danger-bg:color-mix(in oklab,oklch(0.704 0.191 22.216) 16%,transparent);
    --gn-info:oklch(0.72 0.14 250);
    --gn-info-bg:color-mix(in oklab,oklch(0.72 0.14 250) 16%,transparent);
  }
}
.gn-page{display:flex;flex-direction:column;gap:16px;padding:4px 0 32px;color:var(--gn-fg);font-family:var(--dsw-font-family);font-size:13px;line-height:20px}
.gn-ic{flex:none;display:inline-block;vertical-align:middle}
.gn-spin{animation:gn-spin 1s linear infinite}
@keyframes gn-spin{to{transform:rotate(360deg)}}
.gn-head{display:flex;flex-direction:column;gap:4px}
.gn-title{font-size:18px;font-weight:650;line-height:26px;margin:0;letter-spacing:-.01em}
.gn-desc{color:var(--gn-muted-fg);font-size:12px;line-height:18px;margin:0}
.gn-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.gn-input{flex:1 1 280px;min-width:200px;height:32px;padding:0 10px;border:1px solid var(--gn-border);border-radius:calc(var(--gn-radius) - 2px);background:var(--gn-card);color:var(--gn-fg);font-family:inherit;font-size:12.5px;box-sizing:border-box;box-shadow:var(--gn-shadow-xs);outline:none;transition:border-color .12s,box-shadow .12s}
.gn-input:focus{border-color:var(--gn-ring);box-shadow:0 0 0 3px color-mix(in oklab,var(--gn-primary) 14%,transparent)}
.gn-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 12px;border-radius:calc(var(--gn-radius) - 2px);border:1px solid var(--gn-border);background:var(--gn-card);color:var(--gn-fg);font-family:inherit;font-size:12.5px;font-weight:500;line-height:1;cursor:pointer;white-space:nowrap;box-shadow:var(--gn-shadow-xs);transition:background .12s,color .12s,border-color .12s,box-shadow .12s;box-sizing:border-box}
.gn-btn:hover:not(:disabled){background:var(--gn-hover)}
.gn-btn:active:not(:disabled){transform:translateY(.5px)}
.gn-btn:focus-visible{outline:none;box-shadow:0 0 0 3px color-mix(in oklab,var(--gn-primary) 20%,transparent)}
.gn-btn:disabled{opacity:.5;cursor:not-allowed}
.gn-btn.gn-primary{background:var(--gn-primary);color:var(--gn-primary-fg);border-color:transparent}
.gn-btn.gn-primary:hover:not(:disabled){background:var(--gn-primary-hover);color:var(--gn-primary-fg)}
.gn-btn.gn-ghost{border-color:transparent;background:transparent;box-shadow:none}
.gn-btn.gn-ghost:hover:not(:disabled){background:var(--gn-hover)}
.gn-btn.gn-danger{color:var(--gn-danger);border-color:color-mix(in oklab,var(--gn-danger) 30%,transparent)}
.gn-btn.gn-on{background:var(--gn-primary);color:var(--gn-primary-fg);border-color:transparent}
.gn-icon-btn{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border-radius:8px;border:1px solid transparent;background:transparent;color:var(--gn-muted-fg);cursor:pointer;flex:none;transition:background .12s,color .12s}
.gn-icon-btn:hover:not(:disabled){background:var(--gn-hover);color:var(--gn-fg)}
.gn-icon-btn:focus-visible{outline:none;box-shadow:0 0 0 3px color-mix(in oklab,var(--gn-primary) 20%,transparent)}
.gn-icon-btn:disabled{opacity:.45;cursor:not-allowed}
.gn-card{border:1px solid var(--gn-border);border-radius:var(--gn-radius);background:var(--gn-card);padding:14px 16px;display:flex;flex-direction:column;gap:10px;box-shadow:var(--gn-shadow-xs)}
.gn-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.gn-goal{font-size:15px;font-weight:600;line-height:22px;margin:0}
.gn-meta{color:var(--gn-muted-fg);font-size:12px;line-height:18px}
.gn-pill{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:500;line-height:16px;border:1px solid var(--gn-border);background:var(--gn-muted);color:var(--gn-muted-fg);white-space:nowrap}
.gn-pill.gn-done{color:var(--gn-success);border-color:color-mix(in oklab,var(--gn-success) 30%,transparent);background:var(--gn-success-bg)}
.gn-pill.gn-active{color:var(--gn-info);border-color:color-mix(in oklab,var(--gn-info) 30%,transparent);background:var(--gn-info-bg)}
.gn-pill.gn-stale{color:var(--gn-warning);border-color:color-mix(in oklab,var(--gn-warning) 35%,transparent);background:var(--gn-warning-bg)}
.gn-pill.gn-failed{color:var(--gn-danger);border-color:color-mix(in oklab,var(--gn-danger) 30%,transparent);background:var(--gn-danger-bg)}
.gn-progress{height:5px;border-radius:999px;background:var(--gn-muted);overflow:hidden}
.gn-progress>div{height:100%;border-radius:999px;background:var(--gn-primary);transition:width .3s}
.gn-list{display:flex;flex-direction:column;gap:4px;margin:0;padding:0;list-style:none}
.gn-list li{display:flex;gap:8px;align-items:baseline}
.gn-check{flex:none;width:16px;text-align:center;color:var(--gn-muted-fg)}
.gn-check.gn-on{color:var(--gn-success)}
.gn-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.gn-group{display:flex;flex-direction:column;gap:6px}
.gn-group-title{font-size:12px;color:var(--gn-muted-fg);display:flex;gap:6px;align-items:center}
.gn-chip{display:flex;gap:6px;align-items:baseline;padding:4px 8px;border-radius:6px;background:var(--gn-muted);font-size:12px;line-height:18px}
.gn-chip b{font-weight:600;font-size:11px;color:var(--gn-muted-fg)}
.gn-banner{display:flex;flex-direction:column;gap:4px;padding:10px 12px;border-radius:var(--gn-radius);font-size:12px;line-height:18px;border:1px solid var(--gn-border);background:var(--gn-card);flex:none;box-shadow:var(--gn-shadow-xs)}
.gn-banner.gn-warn{background:var(--gn-warning-bg);border-color:color-mix(in oklab,var(--gn-warning) 30%,transparent)}
.gn-banner.gn-error{background:var(--gn-danger-bg);border-color:color-mix(in oklab,var(--gn-danger) 30%,transparent)}
.gn-banner.gn-ok{background:var(--gn-success-bg);border-color:color-mix(in oklab,var(--gn-success) 30%,transparent)}
.gn-banner-head{display:flex;align-items:flex-start;gap:8px}
.gn-banner-head>.gn-banner-ic{flex:none;margin-top:2px}
.gn-banner.gn-warn .gn-banner-ic{color:var(--gn-warning)}
.gn-banner.gn-error .gn-banner-ic{color:var(--gn-danger)}
.gn-banner.gn-ok .gn-banner-ic{color:var(--gn-success)}
.gn-banner-body{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:4px}
.gn-verdict{display:flex;gap:8px;align-items:center}
.gn-verdict-badge{font-weight:600;font-size:13px}
.gn-reasons{margin:0;padding-left:18px;color:var(--gn-muted-fg);font-size:12px;line-height:18px}
.gn-suggestion{font-size:12px;line-height:18px;color:var(--gn-fg)}
.gn-mono{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px}
/* ── 右侧栏导航仪 ─────────────────────────────────────────── */
.gn-side{position:relative;display:flex;flex-direction:column;height:100%;min-height:0;font-size:12.5px;line-height:18px;background:var(--gn-bg)}
.gn-side-head{flex:none;display:flex;flex-direction:column;gap:8px;padding:12px 12px 11px;border-bottom:1px solid var(--gn-border);background:var(--gn-card)}
.gn-side-title-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.gn-brand{display:inline-flex;align-items:center;gap:7px;margin-right:auto;min-width:0}
.gn-brand-icon{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:8px;background:var(--gn-primary);color:var(--gn-primary-fg);flex:none;box-shadow:var(--gn-shadow-xs)}
.gn-side-title{margin:0;font-size:13.5px;font-weight:650;line-height:20px;letter-spacing:-.01em;white-space:nowrap}
.gn-side-goal{margin:0;font-size:12px;line-height:17px;color:var(--gn-muted-fg);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.gn-side-root{display:flex;gap:1px;align-items:center;border:1px solid var(--gn-border);border-radius:calc(var(--gn-radius) - 2px);background:var(--gn-card);padding:2px 2px 2px 8px;box-shadow:var(--gn-shadow-xs);transition:border-color .12s,box-shadow .12s}
.gn-side-root:focus-within{border-color:var(--gn-ring);box-shadow:0 0 0 3px color-mix(in oklab,var(--gn-primary) 14%,transparent)}
.gn-side-root-ic{color:var(--gn-subtle);flex:none}
.gn-side-root input{flex:1 1 auto;min-width:0;height:24px;padding:0 4px;border:0;background:transparent;color:var(--gn-fg);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:10.5px;line-height:16px;outline:none;box-shadow:none}
.gn-side-root .gn-sm-btn,.gn-side-root .gn-icon-btn{height:24px;box-shadow:none;border-color:transparent;background:transparent}
.gn-side-root .gn-sm-btn{padding:0 7px;font-size:11px}
.gn-side-progress{display:flex;align-items:center;gap:8px;font-size:11px;line-height:16px;color:var(--gn-muted-fg)}
.gn-side-progress .gn-progress{flex:1 1 auto;height:5px}
.gn-progress-num{font-variant-numeric:tabular-nums;flex:none}
.gn-sm-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:26px;padding:0 9px;border-radius:calc(var(--gn-radius) - 4px);border:1px solid var(--gn-border);background:var(--gn-card);color:var(--gn-fg);font-family:inherit;font-size:11.5px;font-weight:500;line-height:1;cursor:pointer;white-space:nowrap;flex:none;transition:background .12s,color .12s,border-color .12s}
.gn-sm-btn:hover:not(:disabled){background:var(--gn-hover)}
.gn-sm-btn:focus-visible{outline:none;box-shadow:0 0 0 3px color-mix(in oklab,var(--gn-primary) 20%,transparent)}
.gn-sm-btn:disabled{opacity:.45;cursor:not-allowed}
.gn-sm-btn.gn-on{background:var(--gn-primary);color:var(--gn-primary-fg);border-color:transparent}
.gn-sm-btn.gn-danger{color:var(--gn-danger);border-color:color-mix(in oklab,var(--gn-danger) 30%,transparent)}
.gn-sm-btn.gn-danger:hover:not(:disabled){background:var(--gn-danger-bg)}
.gn-sm-btn.gn-danger.gn-armed{background:var(--gn-danger);color:#fff;border-color:transparent}
.gn-side-body{flex:1 1 auto;min-height:0;overflow:auto;padding:10px;display:flex;flex-direction:column;gap:8px}
.gn-toolbar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex:none}
.gn-toolbar .gn-btn{height:30px;padding:0 10px;font-size:12px}
.gn-toolbar-hint{margin-left:auto;color:var(--gn-subtle);font-size:11px;line-height:16px;display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
.gn-graph-wrap{flex:none;border:1px solid var(--gn-border);border-radius:calc(var(--gn-radius) + 4px);overflow:hidden;background:var(--gn-card);box-shadow:var(--gn-shadow-xs)}
.gn-graph{display:block;width:100%;height:auto;user-select:none;touch-action:none}
.gn-edge-line{fill:none;stroke:color-mix(in oklab,var(--gn-muted-fg) 55%,transparent);stroke-width:1.6;transition:stroke .12s,opacity .12s}
.gn-edge-hit{fill:none;stroke:transparent;stroke-width:18;pointer-events:stroke;cursor:pointer}
.gn-edge:hover .gn-edge-line{stroke:var(--gn-fg)}
.gn-edge.gn-sel .gn-edge-line{stroke:var(--gn-primary);stroke-width:2.2}
.gn-edge-handle{cursor:grab;outline:none}
.gn-edge-handle:active{cursor:grabbing}
.gn-handle-bg{fill:var(--gn-card);stroke:var(--gn-border);stroke-width:1.2;filter:drop-shadow(0 1px 2px rgb(0 0 0/.12))}
.gn-edge-handle:hover .gn-handle-bg,.gn-edge-handle.gn-sel .gn-handle-bg{stroke:var(--gn-primary);stroke-width:1.6}
.gn-edge-handle:focus-visible .gn-handle-bg{stroke:var(--gn-primary);stroke-width:1.8}
.gn-handle-icon{fill:var(--gn-muted-fg);font-size:11px;font-weight:600;text-anchor:middle;dominant-baseline:central;pointer-events:none;font-family:var(--dsw-font-family)}
.gn-node{cursor:pointer;outline:none}
.gn-node-box{fill:var(--gn-card);stroke:var(--gn-border);stroke-width:1.4;transition:stroke .12s,stroke-width .12s}
.gn-node:hover .gn-node-box{stroke:color-mix(in oklab,var(--gn-fg) 35%,var(--gn-border))}
.gn-node:focus-visible .gn-node-box{stroke:var(--gn-primary);stroke-width:2}
.gn-node.gn-kind-start .gn-node-box{fill:color-mix(in oklab,var(--gn-success) 7%,var(--gn-card))}
.gn-node.gn-kind-goal .gn-node-box{fill:color-mix(in oklab,var(--gn-info) 8%,var(--gn-card))}
.gn-node.gn-kind-decision .gn-node-box{stroke-dasharray:5 3}
.gn-node.gn-kind-milestone .gn-node-box{stroke-width:2}
.gn-node.gn-status-done .gn-node-box{stroke:var(--gn-success);stroke-opacity:.9}
.gn-node.gn-status-active .gn-node-box{stroke:var(--gn-info);stroke-opacity:.9}
.gn-node.gn-status-stale .gn-node-box{stroke:var(--gn-warning);stroke-opacity:.95;stroke-dasharray:4 2.5}
.gn-node.gn-status-failed .gn-node-box{stroke:var(--gn-danger);stroke-opacity:.95}
.gn-node.gn-sel .gn-node-box{stroke:var(--gn-primary);stroke-width:2.4;stroke-dasharray:none;filter:drop-shadow(0 0 5px color-mix(in oklab,var(--gn-primary) 45%,transparent))}
.gn-node.gn-link-from .gn-node-box{stroke:var(--gn-primary);stroke-width:2.6;stroke-dasharray:none}
.gn-k-kind{font-size:9.5px;font-weight:600;fill:var(--gn-muted-fg);letter-spacing:.06em;pointer-events:none}
.gn-k-title{font-size:12px;font-weight:550;fill:var(--gn-fg);pointer-events:none}
.gn-k-status{font-size:10px;fill:var(--gn-muted-fg);pointer-events:none}
.gn-k-crit{font-size:9.5px;fill:var(--gn-subtle);pointer-events:none;text-anchor:end}
.gn-k-dot{pointer-events:none}
.gn-dot-pending{fill:var(--gn-subtle)}
.gn-dot-done{fill:var(--gn-success)}
.gn-dot-active{fill:var(--gn-info)}
.gn-dot-stale{fill:var(--gn-warning)}
.gn-dot-failed{fill:var(--gn-danger)}
.gn-legend{display:flex;gap:4px 8px;flex-wrap:wrap;font-size:10.5px;line-height:14px;color:var(--gn-muted-fg);align-items:center;padding:0 2px}
.gn-legend span{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
.gn-legend i{display:inline-block;width:6px;height:6px;border-radius:50%}
.gn-fish{pointer-events:none;transition:transform .9s cubic-bezier(.34,1.4,.64,1)}
.gn-fish-fo{pointer-events:none;overflow:visible}
.gn-fish-video{width:100%;height:100%;display:block;object-fit:contain;pointer-events:none;filter:drop-shadow(0 3px 4px rgba(0,0,0,.16))}
.gn-team-badge{pointer-events:none}
.gn-team-circle{stroke:var(--gn-card);stroke-width:1.5}
.gn-team-initial{font-size:9px;font-weight:700;fill:#fff;font-family:var(--dsw-font-family);pointer-events:none}
.gn-team-bar{display:flex;gap:6px;flex-wrap:wrap;align-items:center;font-size:10px;line-height:14px;color:var(--gn-muted-fg);padding:0 2px}
.gn-team-chip{display:inline-flex;gap:4px;align-items:center;padding:2px 6px;border-radius:999px;background:var(--gn-muted)}
.gn-team-chip i{display:inline-block;width:7px;height:7px;border-radius:50%}
.gn-insp{flex:none;margin:0 10px 10px;padding:12px 14px 14px;border:1px solid var(--gn-border);border-radius:calc(var(--gn-radius) + 4px);background:var(--gn-card);display:flex;flex-direction:column;gap:10px;box-shadow:var(--gn-shadow-md);max-height:56%;overflow:auto}
.gn-insp-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.gn-insp-title{font-weight:600;font-size:12.5px;letter-spacing:-.005em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gn-section{display:flex;flex-direction:column;gap:6px}
.gn-section-title{display:flex;align-items:center;gap:6px;font-size:11px;font-weight:600;color:var(--gn-muted-fg);letter-spacing:.02em}
.gn-field{display:flex;flex-direction:column;gap:4px}
.gn-field>label{font-size:11px;font-weight:500;color:var(--gn-muted-fg)}
.gn-field input:not([type="checkbox"]),.gn-field select{height:32px;padding:0 9px;border:1px solid var(--gn-border);border-radius:calc(var(--gn-radius) - 2px);background:var(--gn-card);color:var(--gn-fg);font-family:inherit;font-size:12px;line-height:17px;box-sizing:border-box;width:100%;box-shadow:var(--gn-shadow-xs);outline:none;transition:border-color .12s,box-shadow .12s}
.gn-field input:not([type="checkbox"]):focus,.gn-field select:focus{border-color:var(--gn-ring);box-shadow:0 0 0 3px color-mix(in oklab,var(--gn-primary) 14%,transparent)}
.gn-field input:disabled,.gn-field select:disabled{opacity:.6}
.gn-inline-row{display:flex;gap:6px;align-items:center}
.gn-inline-row input:not([type="checkbox"]){flex:1 1 90px;min-width:0;width:auto}
.gn-inline-row select{flex:none;width:auto}
.gn-crit{display:flex;gap:7px;align-items:flex-start;font-size:11.5px;line-height:16px;cursor:pointer;padding:3px 0}
.gn-crit input{width:13px;height:13px;margin:2px 0 0;flex:none;accent-color:var(--gn-primary)}
.gn-insp-actions{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.gn-divider{height:1px;background:var(--gn-border);margin:2px 0}
.gn-side details.gn-banner summary{cursor:pointer;font-weight:600}
.gn-approval-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:space-between}
.gn-approval-row .gn-btn{height:28px;padding:0 10px;font-size:12px}
.gn-acc-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:2px 0}
.gn-acc-mark{flex:none;width:14px;text-align:center;font-weight:700}
.gn-acc-passed{color:var(--gn-success)}
.gn-acc-failed{color:var(--gn-danger)}
.gn-acc-pending{color:var(--gn-subtle)}
.gn-trace-item{padding:6px 8px;margin-top:6px;border-radius:7px;background:var(--gn-card);border:1px solid var(--gn-border)}
.gn-trace-item>div{word-break:break-word}
.gn-side-foot{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:10.5px;line-height:15px;color:var(--gn-subtle);padding:2px 2px 0}
.gn-side-foot .gn-mono{font-size:10.5px}
`


    function ensureStyle() {
      if (document.getElementById(STYLE_ID)) return
      const tag = document.createElement('style')
      tag.id = STYLE_ID
      tag.textContent = CSS
      document.head.appendChild(tag)
    }

    /* ── 设置页（只读摘要，原功能） ─────────────────────────────────────── */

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

    function Panel({ openSidebar }) {
      const [root, setRoot] = React.useState(() => readStoredRoot())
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
          const json = await fetchJson(apiUrl(rootRef.current), { timeout: 8000 })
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
        writeStoredRoot(root)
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
            '给长周期 Agent 任务一个锚点：目标、计划 DAG、证据绑定的进度，以及确定性的偏航判定。这里展示只读摘要；在右侧栏「GoalNav 导航仪」页里可以直接查看并编辑计划拓扑（节点 / 边 / 分支）。',
          ),
        ),
        h(
          'div',
          { className: 'gn-bar' },
          h('input', {
            className: 'gn-input gn-mono',
            value: root,
            placeholder: '项目根目录（含 .goalnav 的目录；留空 = 自动查找）',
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
          typeof openSidebar === 'function'
            ? h(
                'button',
                { className: 'gn-btn', type: 'button', onClick: () => openSidebar() },
                '打开右侧栏导航仪 →',
              )
            : null,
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

    /* ── 右侧栏：GoalNav 导航仪 ─────────────────────────────────────────── */

    function SidebarPanel(props) {
      const sessionCwd = typeof props?.useSessions === 'function'
        ? props.useSessions((state) => {
            try {
              return selectSessionDirectory(state, props.sessionId) ?? null
            } catch {
              return null
            }
          })
        : null

      const [rootInput, setRootInput] = React.useState(() => readStoredRoot())
      const storedRoot = React.useRef(readStoredRoot())
      const [data, setData] = React.useState(null)
      const [loading, setLoading] = React.useState(false)
      const [saving, setSaving] = React.useState(false)
      const [error, setError] = React.useState('')
      const [toast, setToast] = React.useState(null)
      const [selection, setSelection] = React.useState(null)
      const [draft, setDraft] = React.useState(null)
      const [draftDirty, setDraftDirty] = React.useState(false)
      const [linkMode, setLinkMode] = React.useState(false)
      const [linkFrom, setLinkFrom] = React.useState(null)
      const [drag, setDrag] = React.useState(null)
      const [branchTitle, setBranchTitle] = React.useState('')
      const [branchKind, setBranchKind] = React.useState('step')
      const [armed, setArmed] = React.useState(null)
      const [tick, setTick] = React.useState(0)

      const rootRef = React.useRef(rootInput)
      rootRef.current = rootInput
      const cwdRef = React.useRef(sessionCwd)
      cwdRef.current = sessionCwd

      React.useEffect(() => {
        ensureStyle()
      }, [])

      const dataRef = React.useRef(data)
      dataRef.current = data
      const busyRef = React.useRef(false)
      busyRef.current = saving || drag !== null || draftDirty || linkMode || saving

      const plan = data?.initialized === true ? data.plan : null
      const summary = data?.initialized === true ? data.summary : null
      const layout = React.useMemo(() => (plan ? layoutGraph(plan) : null), [plan])
      const layoutRef = React.useRef(layout)
      layoutRef.current = layout
      const svgRef = React.useRef(null)

      const load = React.useCallback(async (silent = false) => {
        if (!silent) setLoading(true)
        try {
          const r = (rootRef.current ?? '').trim()
          const cwd = cwdRef.current ?? undefined
          const json = await fetchJson(graphUrl({ root: r, cwd }), { timeout: 10000 })
          if (json && json.ok === false) throw new Error(json.error ?? '读取失败')
          setData(json)
          setError('')
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err))
        } finally {
          if (!silent) setLoading(false)
        }
      }, [])

      React.useEffect(() => {
        void load()
        const id = setInterval(() => {
          if (!document.hidden && !busyRef.current) void load(true)
        }, 4000)
        return () => clearInterval(id)
      }, [load, tick])

      React.useEffect(() => {
        if (!toast) return undefined
        const timer = setTimeout(() => setToast(null), 5200)
        return () => clearTimeout(timer)
      }, [toast])

      // 选中项随计划变化同步：节点被删/边被删就清掉；节点仍存在且草稿不脏就重填草稿。
      const selKey =
        selection === null
          ? ''
          : selection.kind === 'node'
            ? `node:${selection.id}`
            : `edge:${selection.from}->${selection.to}`
      const planVersion = plan?.version ?? 0
      React.useEffect(() => {
        if (!plan) return
        if (selection && selection.kind === 'node') {
          const node = plan.nodes.find((n) => n.id === selection.id)
          if (!node) {
            setSelection(null)
            return
          }
          if (!draftDirty) {
            setDraft({ title: node.title ?? '', kind: node.kind, criteria: [...(node.criteria ?? [])] })
          }
        } else if (selection && selection.kind === 'edge') {
          const exists = (plan.edges ?? []).some((e) => e.from === selection.from && e.to === selection.to)
          if (!exists) setSelection(null)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [selKey, planVersion, draftDirty])

      React.useEffect(() => {
        if (selection && selection.kind === 'node' && plan) {
          const node = plan.nodes.find((n) => n.id === selection.id)
          if (node && !draftDirty && (!draft || draft.title === '')) {
            setDraft({ title: node.title ?? '', kind: node.kind, criteria: [...(node.criteria ?? [])] })
          }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [selKey])

      const applyRoot = (value) => {
        const next = String(value === undefined ? rootInput : value).trim()
        setRootInput(next)
        storedRoot.current = next
        writeStoredRoot(next)
        setSelection(null)
        setDraft(null)
        setDraftDirty(false)
        setLinkMode(false)
        setLinkFrom(null)
        setDrag(null)
        setArmed(null)
        setToast(null)
        setError('')
        setData(null)
        setTick((n) => n + 1)
      }

      const clearSelection = () => {
        setSelection(null)
        setDraft(null)
        setDraftDirty(false)
        setArmed(null)
        setBranchTitle('')
        setBranchKind('step')
        setToast(null)
      }

      async function savePlan(nextPlan, message) {
        if (saving || !dataRef.current?.plan) return false
        const problem = checkPlan(nextPlan)
        if (problem) {
          setToast({ kind: 'error', text: problem })
          return false
        }
        setSaving(true)
        setToast(null)
        try {
          const r = (rootRef.current ?? '').trim()
          const cwd = cwdRef.current ?? undefined
          // version 由服务端按“当前最新版本 + 1”分配（replanProject 只在缺省时补），
          // 这里必须剥掉本地持有的旧版本号，否则会重复写入同一版本。
          const payload = JSON.parse(JSON.stringify(nextPlan))
          delete payload.version
          const body = { plan: payload, reason: message }
          if (r !== '') body.root = r
          else if (cwd) body.cwd = cwd
          const res = await fetchJson('/goalnav/plan', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
            timeout: 15000,
          })
          if (!res || res.ok !== true) throw new Error(res?.error ?? '保存失败')
          setData(res)
          setError('')
          const warnings = res.saved?.warnings?.length ?? 0
          setToast({
            kind: warnings > 0 ? 'warn' : 'ok',
            text: `${message} · 已保存为 v${res.plan?.version ?? '?'}${warnings > 0 ? `（${warnings} 条提醒）` : ''}`,
          })
          return true
        } catch (err) {
          setToast({ kind: 'error', text: `保存失败：${err instanceof Error ? err.message : String(err)}` })
          return false
        } finally {
          setSaving(false)
        }
      }

      async function postDecision(urlPath, body, okText) {
        if (saving) return null
        setSaving(true)
        setToast(null)
        try {
          const r = (rootRef.current ?? '').trim()
          const cwd = cwdRef.current ?? undefined
          const payload = { ...body }
          if (r !== '') payload.root = r
          else if (cwd) payload.cwd = cwd
          const res = await fetchJson(urlPath, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
            timeout: 15000,
          })
          if (!res || res.ok !== true) {
            const blockers = Array.isArray(res?.details?.blockers) && res.details.blockers.length > 0
              ? `（${res.details.blockers.map((b) => b.message ?? b.code).join('；')}）`
              : ''
            throw new Error(`${res?.error ?? '操作失败'}${blockers}`)
          }
          setData(res)
          setError('')
          setToast({ kind: 'ok', text: okText(res) })
          return res
        } catch (err) {
          setToast({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
          return null
        } finally {
          setSaving(false)
        }
      }

      async function approveCurrent() {
        if (!plan) return
        await postDecision('/goalnav/approve', { version: plan.version }, (res) =>
          res.decision?.already
            ? `计划 v${res.decision.version} 已批准过`
            : `已批准计划 v${res.decision?.version ?? plan.version}，可以开工`,
        )
      }

      async function recordAcceptance(nodeId, criterion, passed) {
        const body = { node: nodeId, passed }
        if (criterion !== null && criterion !== undefined) body.criterion = criterion
        await postDecision('/goalnav/accept', body, (res) => {
          const ck = res.decision?.check
          if (passed) return `已记录验收通过：${ck?.node ?? nodeId}${ck?.criterion ? ` · ${ck.criterion}` : ''}`
          const chain = (res.decision?.traceback?.chains ?? []).find((c) => c.failed_node === (ck?.node ?? nodeId))
          const rc = chain?.root_cause
          return `验收未通过：${ck?.node ?? nodeId}${rc ? ` · 根本原因 ${rc.node}（${TRACE_REASON[rc.reason] ?? rc.reason ?? ''}）` : ''}`
        })
      }

      async function commit(result, message) {
        if (!result || result.ok !== true) {
          setToast({ kind: 'error', text: result?.error ?? '操作失败' })
          return false
        }
        const ok = await savePlan(result.plan, message)
        if (!ok) return false
        setDraftDirty(false)
        if (result.select === null) {
          setSelection(null)
          setDraft(null)
        } else if (typeof result.select === 'string') {
          setSelection({ kind: 'node', id: result.select })
        }
        if (result.selectEdge) setSelection({ kind: 'edge', from: result.selectEdge.from, to: result.selectEdge.to })
        setLinkMode(false)
        setLinkFrom(null)
        setDrag(null)
        setArmed(null)
        return true
      }

      function toggleLinkMode() {
        setLinkMode((on) => {
          const next = !on
          setLinkFrom(null)
          setSelection(null)
          setDraft(null)
          setDraftDirty(false)
          setArmed(null)
          setToast(next ? { kind: 'ok', text: '连线模式：先点起点节点，再点终点节点' } : null)
          return next
        })
      }

      function onNodeClick(id) {
        if (linkMode) {
          if (linkFrom === null) {
            setLinkFrom(id)
            setToast({ kind: 'ok', text: `起点已选：${id}，请点终点节点` })
          } else if (linkFrom === id) {
            setLinkFrom(null)
            setToast({ kind: 'ok', text: '已取消起点，请重新点起点节点' })
          } else {
            const source = linkFrom
            const result = addEdge(dataRef.current.plan, source, id)
            void commit(result, `连线 ${source} → ${id}`).then((ok) => {
              if (!ok) setLinkFrom(source)
            })
          }
          return
        }
        setSelection({ kind: 'node', id })
        setArmed(null)
        setToast(null)
      }

      function onCanvasClick() {
        if (linkMode) {
          setLinkFrom(null)
          return
        }
        if (drag) return
        if (selection) clearSelection()
      }

      function beginEdgeDrag(event, edge) {
        if (linkMode) return
        if (event.button !== undefined && event.button !== 0) return
        event.preventDefault()
        event.stopPropagation()
        const currentPlan = dataRef.current?.plan
        const layoutNow = layoutRef.current
        if (!currentPlan || !layoutNow) return
        setSelection({ kind: 'edge', from: edge.from, to: edge.to })
        setArmed(null)
        setToast(null)
        const svg = svgRef.current
        const rect = svg?.getBoundingClientRect()
        const scale = rect && rect.width > 0 ? layoutNow.width / rect.width : 1
        const startX = event.clientX
        const startY = event.clientY
        let moved = false
        const id = setTimeout(() => setToast({ kind: 'ok', text: '拖向起点方向并松手，即可翻转这条边' }), 180)
        setDrag({ edge, dx: 0, dy: 0 })
        const move = (e) => {
          const dx = (e.clientX - startX) / scale
          const dy = (e.clientY - startY) / scale
          if (Math.hypot(e.clientX - startX, e.clientY - startY) > 4) moved = true
          setDrag({ edge, dx, dy })
        }
        const finishDrag = (e) => {
          clearTimeout(id)
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', finishDrag)
          window.removeEventListener('pointercancel', finishDrag)
          setDrag(null)
          const ddx = (e.clientX ?? startX) - startX
          const ddy = (e.clientY ?? startY) - startY
          const a = layoutNow.positions[edge.from]
          const b = layoutNow.positions[edge.to]
          if (a && b) {
            // 从终点指向起点的单位向量（在用户坐标系里；SVG 等比缩放，方向不变）
            let vx = a.x + a.w / 2 - (b.x + b.w / 2)
            let vy = a.y + a.h / 2 - (b.y + b.h / 2)
            const len = Math.hypot(vx, vy) || 1
            vx /= len
            vy /= len
            if (ddx * vx + ddy * vy >= 22) {
              const result = reverseEdge(currentPlan, edge.from, edge.to)
              void commit(result, `翻转方向 ${edge.from} → ${edge.to}`)
              return
            }
          }
          if (!moved) setSelection({ kind: 'edge', from: edge.from, to: edge.to })
          else setToast({ kind: 'ok', text: '把箭头手柄朝起点方向拖约 20px 再松手，即可翻转' })
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', finishDrag)
        window.addEventListener('pointercancel', finishDrag)
      }

      async function saveNodeEdit(node) {
        if (!draft || saving) return
        const title = String(draft.title ?? '').trim()
        if (title === '') {
          setToast({ kind: 'error', text: '标题不能为空' })
          return
        }
        const result = updateNode(dataRef.current.plan, node.id, {
          title,
          kind: draft.kind,
          criteria: draft.criteria ?? [],
        })
        await commit(result, `修改节点 ${node.id}`)
      }

      async function addBranchFrom(nodeId) {
        const title = branchTitle.trim()
        if (title === '') return
        const result = addBranch(dataRef.current.plan, nodeId, { title, kind: branchKind })
        if (await commit(result, `从 ${nodeId} 添加分支`)) {
          setBranchTitle('')
          setBranchKind('step')
        }
      }

      function renderGraph() {
        if (!layout) return null
        const teamMap = teamByNode(summary)
        const fishId = fishNodeId(summary, plan)
        const fishPos = fishId ? layout.positions[fishId] : null
        const mascotAnim = mascotState(summary)
        return h(
          'div',
          { className: 'gn-graph-wrap' },
          h(
            'svg',
            {
              ref: svgRef,
              className: 'gn-graph',
              viewBox: `0 0 ${layout.width} ${layout.height}`,
              preserveAspectRatio: 'xMidYMin meet',
              onClick: onCanvasClick,
              role: 'img',
              'aria-label': 'GoalNav 计划 DAG 拓扑图',
            },
            h(
              'defs',
              null,
              h(
                'filter',
                { id: 'gn-node-shadow', x: '-20%', y: '-20%', width: '140%', height: '140%' },
                h('feDropShadow', { dx: 0, dy: 1, stdDeviation: 1.5, 'flood-opacity': 0.1 }),
              ),
              h(
                'marker',
                {
                  id: 'gn-arrow',
                  viewBox: '0 0 10 10',
                  refX: 8.6,
                  refY: 5,
                  markerWidth: 7,
                  markerHeight: 7,
                  orient: 'auto-start-reverse',
                },
                h('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill: 'context-stroke' }),
              ),
            ),
            layout.edges.map((edge) => {
              const sel = selection?.kind === 'edge' && selection.from === edge.from && selection.to === edge.to
              return h(
                'g',
                { key: edge.key, className: `gn-edge ${sel ? 'gn-sel' : ''}` },
                h('path', { className: 'gn-edge-line', d: edge.d, markerEnd: 'url(#gn-arrow)' }),
                h('path', {
                  className: 'gn-edge-hit',
                  d: edge.d,
                  onClick: (event) => {
                    event.stopPropagation()
                    if (linkMode) return
                    setSelection({ kind: 'edge', from: edge.from, to: edge.to })
                    setArmed(null)
                    setToast(null)
                  },
                }),
              )
            }),
            layout.edges.map((edge) => {
              const sel = selection?.kind === 'edge' && selection.from === edge.from && selection.to === edge.to
              const dragging = drag && drag.edge.from === edge.from && drag.edge.to === edge.to
              const mx = dragging ? edge.mx + drag.dx : edge.mx
              const my = dragging ? edge.my + drag.dy : edge.my
              return h(
                'g',
                {
                  key: `${edge.key}:handle`,
                  className: `gn-edge-handle ${sel ? 'gn-sel' : ''}`,
                  transform: `translate(${mx},${my})`,
                  onPointerDown: (event) => beginEdgeDrag(event, edge),
                  onClick: (event) => event.stopPropagation(),
                  role: 'button',
                  tabIndex: 0,
                  'aria-label': `拖动翻转边 ${edge.from} 到 ${edge.to} 的方向`,
                  onKeyDown: (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      setSelection({ kind: 'edge', from: edge.from, to: edge.to })
                    }
                  },
                },
                h('circle', { r: 10, className: 'gn-handle-bg' }),
                h('text', { className: 'gn-handle-icon', y: 0.5 }, '⇄'),
              )
            }),
            (plan?.nodes ?? []).map((node) => {
              const item = layout.positions[node.id]
              if (!item) return null
              const status = STATUS_LABEL[layoutStatus(node.id)] ? layoutStatus(node.id) : 'pending'
              const selected = selection?.kind === 'node' && selection.id === node.id
              return h(
                'g',
                {
                  key: node.id,
                  className: `gn-node gn-kind-${node.kind} gn-status-${status} ${selected ? 'gn-sel' : ''} ${linkMode && linkFrom === node.id ? 'gn-link-from' : ''}`,
                  transform: `translate(${item.x},${item.y})`,
                  role: 'button',
                  tabIndex: 0,
                  'aria-label': `${node.id} ${node.title}（${KIND_LABEL[node.kind] ?? node.kind}，${STATUS_LABEL[status] ?? status}）`,
                  onClick: (event) => {
                    event.stopPropagation()
                    onNodeClick(node.id)
                  },
                  onKeyDown: (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      onNodeClick(node.id)
                    }
                  },
                },
                h('rect', {
                  className: 'gn-node-box',
                  width: item.w,
                  height: item.h,
                  rx: 12,
                  filter: 'url(#gn-node-shadow)',
                }),
                h('text', { className: 'gn-k-kind', x: 12, y: 21 }, KIND_LABEL[node.kind] ?? node.kind),
                (node.criteria ?? []).length > 0
                  ? h('text', { className: 'gn-k-crit', x: item.w - 12, y: 21 }, `标准 ${node.criteria.length}`)
                  : null,
                item.lines.map((line, i) =>
                  h('text', { key: i, className: 'gn-k-title', x: 12, y: 40 + i * 16 }, line),
                ),
                h('circle', { className: `gn-k-dot gn-dot-${status}`, cx: 16, cy: item.h - 14, r: 3.5 }),
                h('text', { className: 'gn-k-status', x: 25, y: item.h - 10 }, STATUS_LABEL[status] ?? status),
                ...(teamMap[node.id] ?? []).slice(0, 4).map((member, idx) =>
                  h(
                    'g',
                    {
                      key: memberLabel(member),
                      className: 'gn-team-badge',
                      transform: `translate(${item.w - 14 - idx * 17}, 0)`,
                    },
                    h(
                      'title',
                      null,
                      `${memberLabel(member)} · ${member.kind === 'acceptance' ? '验收' : member.kind === 'observation' ? '观察' : '认领'} · ${member.status}`,
                    ),
                    h('circle', { r: 8, className: 'gn-team-circle', fill: actorColor(memberLabel(member)) }),
                    h('text', { className: 'gn-team-initial', textAnchor: 'middle', y: 3 }, actorInitial(memberLabel(member))),
                  ),
                ),
              )
            }),
            fishPos
              ? h(
                  'g',
                  {
                    className: 'gn-fish',
                    style: { transform: `translate(${fishPos.x + fishPos.w - 50}px, ${fishPos.y - 50}px)` },
                  },
                  h('title', null, `大肥鱼正在 ${fishId} 干活`),
                  h(
                    'foreignObject',
                    { width: 68, height: 70, x: 0, y: 0, className: 'gn-fish-fo' },
                    h('video', {
                      key: mascotAnim,
                      className: 'gn-fish-video',
                      src: `/goalnav/asset/dafeiyu/${mascotAnim}.webm`,
                      autoPlay: true,
                      loop: true,
                      muted: true,
                      playsInline: true,
                      preload: 'auto',
                      'aria-hidden': true,
                    }),
                  ),
                )
              : null,
          ),
        )
      }

      function layoutStatus(nodeId) {
        return statusMap[nodeId] ?? 'pending'
      }
      const statusMap = React.useMemo(() => nodeStatusMap(summary), [summary])

      function renderInspector() {
        if (!selection || !plan) return null
        if (selection.kind === 'node') {
          const node = plan.nodes.find((n) => n.id === selection.id)
          if (!node) return null
          const isTerminal = node.kind === 'start' || node.kind === 'goal'
          const knownCriteria = summary?.criteria ?? []
          const nodeAcc = summary?.acceptance?.nodes?.[node.id] ?? null
          const draftCriteria = draft?.criteria ?? []
          const dirty =
            draft !== null &&
            (draft.title !== node.title ||
              draft.kind !== node.kind ||
              JSON.stringify([...(draft.criteria ?? [])].sort()) !== JSON.stringify([...(node.criteria ?? [])].sort()))
          return h(
            'div',
            { className: 'gn-insp' },
            h(
              'div',
              { className: 'gn-insp-head' },
              h('span', { className: 'gn-insp-title', title: `${node.id} · ${node.title}` }, `${node.id} · ${KIND_LABEL[node.kind] ?? node.kind}`),
              h('button', { className: 'gn-icon-btn', type: 'button', onClick: clearSelection, 'aria-label': '关闭检查器' }, h(Icon, { name: 'x', size: 14 })),
            ),
            h(
              'div',
              { className: 'gn-field' },
              h('label', null, '标题'),
              h('input', {
                value: draft?.title ?? node.title ?? '',
                disabled: saving,
                'aria-label': '节点标题',
                onChange: (event) => {
                  setDraft({ ...(draft ?? { title: node.title, kind: node.kind, criteria: node.criteria ?? [] }), title: event.target.value })
                  setDraftDirty(true)
                                },
                onKeyDown: (event) => {
                  if (event.key === 'Enter') void saveNodeEdit(node)
                },
              }),
            ),
            h(
              'div',
              { className: 'gn-field' },
              h('label', null, '类型'),
              h(
                'select',
                {
                  value: draft?.kind ?? node.kind,
                  disabled: saving || isTerminal,
                  'aria-label': '节点类型',
                  onChange: (event) => {
                    setDraft({ ...(draft ?? { title: node.title, kind: node.kind, criteria: node.criteria ?? [] }), kind: event.target.value })
                    setDraftDirty(true)
                  },
                },
                (isTerminal ? [node.kind] : ['step', 'decision', 'milestone']).map((k) =>
                  h('option', { key: k, value: k }, KIND_LABEL[k] ?? k),
                ),
              ),
              isTerminal ? h('span', { className: 'gn-meta' }, '开始 / 目标节点是拓扑锚点，类型固定、不可删除。') : null,
            ),
            h(
              'div',
              { className: 'gn-field' },
              h('label', null, '成功标准'),
              knownCriteria.length === 0
                ? h('span', { className: 'gn-meta' }, '目标没有 success_criteria。')
                : knownCriteria.map((c) => {
                    const checked = draftCriteria.includes(c.id)
                    return h(
                      'label',
                      { key: c.id, className: 'gn-crit' },
                      h('input', {
                        type: 'checkbox',
                        checked,
                        disabled: saving,
                        onChange: () => {
                          const base = draft ?? { title: node.title, kind: node.kind, criteria: node.criteria ?? [] }
                          const next = checked ? (base.criteria ?? []).filter((x) => x !== c.id) : [...(base.criteria ?? []), c.id]
                          setDraft({ ...base, criteria: next })
                          setDraftDirty(true)
                        },
                      }),
                      h('span', null, `${c.id} · ${c.text || ''}`),
                      c.covered ? h('span', { className: 'gn-meta gn-mono', style: { marginLeft: 'auto' } }, '✓') : null,
                    )
                  }),
            ),
            node.kind === 'start'
              ? null
              : h(
                  React.Fragment,
                  null,
                  h('div', { className: 'gn-divider' }),
                  h(
                    'div',
                    { className: 'gn-field' },
                    h('label', null, `阶段验收 · ${ACCEPTANCE_LABEL[nodeAcc?.status] ?? '无'}`),
                    nodeAcc && (nodeAcc.criteria ?? []).length > 0
                      ? nodeAcc.criteria.map((c) =>
                          h(
                            'div',
                            { key: c.id, className: 'gn-acc-row' },
                            h(
                              'span',
                              {
                                className: `gn-acc-mark gn-acc-${c.state === 'passed' ? 'passed' : c.state === 'failed' ? 'failed' : 'pending'}`,
                              },
                              c.state === 'passed' ? '✓' : c.state === 'failed' ? '✗' : '○',
                            ),
                            h(
                              'span',
                              { className: 'gn-meta', style: { flex: '1 1 auto', minWidth: '60px' } },
                              `${c.id}${c.source === 'claim' ? ' · claim' : c.source === 'covered' ? ' · 覆盖' : c.source === 'check' ? ' · 检查' : ''}`,
                            ),
                            h(
                              'button',
                              {
                                className: 'gn-sm-btn',
                                type: 'button',
                                disabled: saving,
                                title: `记录 ${c.id} 验收通过`,
                                onClick: () => void recordAcceptance(node.id, c.id, true),
                              },
                              h(Icon, { name: 'check', size: 12 }),
                              '通过',
                            ),
                            h(
                              'button',
                              {
                                className: 'gn-sm-btn gn-danger',
                                type: 'button',
                                disabled: saving,
                                title: `记录 ${c.id} 验收未通过`,
                                onClick: () => void recordAcceptance(node.id, c.id, false),
                              },
                              h(Icon, { name: 'x', size: 12 }),
                              '未通过',
                            ),
                          ),
                        )
                      : h(
                          'span',
                          { className: 'gn-meta' },
                          nodeAcc?.status === 'no_criteria'
                            ? '该阶段还没有验收标准：在上方“成功标准”勾选后保存，再提交审批。'
                            : '暂无验收标准。',
                        ),
                  ),
                ),
            h(
              'div',
              { className: 'gn-insp-actions' },
              h(
                'button',
                {
                  className: 'gn-btn gn-primary',
                  type: 'button',
                  disabled: saving || !dirty,
                  onClick: () => void saveNodeEdit(node),
                },
                saving ? '保存中…' : h(React.Fragment, null, h(Icon, { name: 'save', size: 13 }), '保存修改'),
              ),
              !isTerminal
                ? h(
                    'button',
                    {
                      className: `gn-sm-btn gn-danger ${armed === 'delete-node' ? 'gn-armed' : ''}`,
                      type: 'button',
                      disabled: saving,
                      onClick: () => {
                        if (armed === 'delete-node') {
                          setArmed(null)
                          void commit(removeNode(dataRef.current.plan, node.id), `删除节点 ${node.id}`)
                        } else {
                          setArmed('delete-node')
                          setToast({ kind: 'warn', text: `再点一次确认删除节点 ${node.id}（相关边与失效路线会一并清理）` })
                        }
                      },
                    },
                    armed === 'delete-node' ? '再次点击确认删除' : h(React.Fragment, null, h(Icon, { name: 'trash', size: 12 }), '删除节点'),
                  )
                : null,
            ),
            node.kind !== 'goal'
              ? h(
                  React.Fragment,
                  null,
                  h('div', { className: 'gn-divider' }),
                  h(
                    'div',
                    { className: 'gn-field' },
                    h('label', null, `从 ${node.id} 添加分支`),
                    h(
                      'div',
                      { className: 'gn-inline-row' },
                      h('input', {
                        value: branchTitle,
                        placeholder: '新节点标题',
                        disabled: saving,
                        'aria-label': '分支节点标题',
                        onChange: (event) => setBranchTitle(event.target.value),
                        onKeyDown: (event) => {
                          if (event.key === 'Enter') void addBranchFrom(node.id)
                        },
                      }),
                      h(
                        'select',
                        {
                          value: branchKind,
                          disabled: saving,
                          'aria-label': '分支节点类型',
                          onChange: (event) => setBranchKind(event.target.value),
                        },
                        ['step', 'decision', 'milestone'].map((k) => h('option', { key: k, value: k }, KIND_LABEL[k])),
                      ),
                      h(
                        'button',
                        {
                          className: 'gn-sm-btn',
                          type: 'button',
                          disabled: saving || branchTitle.trim() === '',
                          onClick: () => void addBranchFrom(node.id),
                        },
                        h(Icon, { name: 'plus', size: 12 }),
                        '分支',
                      ),
                    ),
                    h('span', { className: 'gn-meta' }, `从 ${node.id} 连出一条边到新节点，新节点自动选中。`),
                  ),
                )
              : h('div', { className: 'gn-meta' }, '目标节点是终点，不能再挂分支。'),
          )
        }

        const fromNode = plan.nodes.find((n) => n.id === selection.from)
        const toNode = plan.nodes.find((n) => n.id === selection.to)
        return h(
          'div',
          { className: 'gn-insp' },
          h(
            'div',
            { className: 'gn-insp-head' },
            h('span', { className: 'gn-insp-title' }, `边 ${selection.from} → ${selection.to}`),
            h('button', { className: 'gn-icon-btn', type: 'button', onClick: clearSelection, 'aria-label': '关闭检查器' }, h(Icon, { name: 'x', size: 14 })),
          ),
          h('div', { className: 'gn-meta' }, `${fromNode?.title ?? fromNode?.id ?? ''} → ${toNode?.title ?? toNode?.id ?? ''}`),
          h('div', { className: 'gn-meta' }, '也可以直接拖动边中点的 ⇄ 手柄：朝起点方向拖约 20px 再松手即可翻转方向。'),
          h(
            'div',
            { className: 'gn-insp-actions' },
            h(
              'button',
              {
                className: 'gn-btn',
                type: 'button',
                disabled: saving,
                onClick: () =>
                  void commit(reverseEdge(dataRef.current.plan, selection.from, selection.to), `翻转方向 ${selection.from} → ${selection.to}`),
              },
              h(React.Fragment, null, h(Icon, { name: 'flip', size: 13 }), '翻转方向'),
            ),
            h(
              'button',
              {
                className: `gn-sm-btn gn-danger ${armed === 'delete-edge' ? 'gn-armed' : ''}`,
                type: 'button',
                disabled: saving,
                onClick: () => {
                  if (armed === 'delete-edge') {
                    setArmed(null)
                    void commit(removeEdge(dataRef.current.plan, selection.from, selection.to), `删除边 ${selection.from} → ${selection.to}`)
                  } else {
                    setArmed('delete-edge')
                    setToast({ kind: 'warn', text: '再点一次确认删除这条边（失效路线会一并清理）' })
                  }
                },
              },
              armed === 'delete-edge' ? '再次点击确认删除' : h(React.Fragment, null, h(Icon, { name: 'trash', size: 12 }), '删除边'),
            ),
          ),
        )
      }

      const initialized = data?.initialized === true
      const drift = Array.isArray(summary?.drift) ? summary.drift : []
      const verdict = summary?.direction && !summary.direction.error ? summary.direction : null
      const verdictInfo = verdict ? VERDICTS[verdict.verdict] ?? [verdict.verdict ?? '未知', ''] : null
      const progress = summary?.progress ?? null
      const approval = summary?.approval ?? null
      const traceChains = Array.isArray(summary?.traceback?.chains) ? summary.traceback.chains : []

      const pct =
        progress && progress.required > 0
          ? Math.max(0, Math.min(100, Math.round((progress.covered / progress.required) * 100)))
          : 0

      const bannerIcon = (kind) => (kind === 'ok' ? 'circleCheck' : kind === 'warn' ? 'clock' : 'x')

      return h(
        'div',
        { className: 'gn-side' },
        h(
          'div',
          { className: 'gn-side-head' },
          h(
            'div',
            { className: 'gn-side-title-row' },
            h(
              'span',
              { className: 'gn-brand' },
              h('span', { className: 'gn-brand-icon' }, h(Icon, { name: 'route', size: 14 })),
              h('h3', { className: 'gn-side-title' }, 'GoalNav 导航仪'),
            ),
            plan ? h('span', { className: 'gn-pill' }, `v${plan.version}`) : null,
            approval?.approved
              ? h(
                  'span',
                  {
                    className: 'gn-pill gn-done',
                    title: approval.approved_at ? `已审批 · ${approval.approved_at}` : '计划已审批',
                  },
                  h(Icon, { name: 'shield', size: 11 }),
                  '已审批',
                )
              : plan
                ? h('span', { className: 'gn-pill gn-stale' }, h(Icon, { name: 'clock', size: 11 }), '待审批')
                : null,
            progress ? h('span', { className: 'gn-pill' }, `${progress.covered}/${progress.required} 标准`) : null,
            verdictInfo ? h('span', { className: `gn-pill ${verdictInfo[1]}` }, verdictInfo[0]) : null,
            saving ? h(Icon, { name: 'spinner', size: 13, className: 'gn-spin' }) : null,
          ),
          summary?.goal?.statement
            ? h('p', { className: 'gn-side-goal', title: summary.goal.statement }, summary.goal.statement)
            : null,
          h(
            'div',
            { className: 'gn-side-root' },
            h(Icon, { name: 'folder', size: 13, className: 'gn-side-root-ic' }),
            h('input', {
              value: rootInput,
              placeholder: sessionCwd ? `自动：${sessionCwd}` : '项目目录（留空 = 自动查找）',
              disabled: saving,
              title: 'GoalNav 项目根目录（含 .goalnav）。留空则使用当前会话工作目录并向下查找。',
              'aria-label': 'GoalNav 项目根目录',
              onChange: (event) => setRootInput(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter') applyRoot()
              },
              onBlur: () => {
                if (rootInput.trim() !== storedRoot.current.trim()) applyRoot()
              },
            }),
            rootInput.trim() !== ''
              ? h('button', { className: 'gn-sm-btn', type: 'button', disabled: saving, onClick: () => applyRoot('') }, '自动')
              : null,
            h(
              'button',
              {
                className: 'gn-icon-btn',
                type: 'button',
                disabled: loading || saving,
                title: '立即刷新',
                'aria-label': '刷新',
                onClick: () => {
                  setTick((n) => n + 1)
                },
              },
              h(Icon, { name: loading ? 'spinner' : 'refresh', size: 14, className: loading ? 'gn-spin' : '' }),
            ),
          ),
          progress
            ? h(
                'div',
                {
                  className: 'gn-side-progress',
                  title: `必需标准覆盖 ${progress.covered}/${progress.required}`,
                },
                h('span', null, '目标覆盖'),
                h('div', { className: 'gn-progress' }, h('div', { style: { width: `${pct}%` } })),
                h('span', { className: 'gn-progress-num' }, `${progress.covered}/${progress.required} · ${pct}%`),
              )
            : null,
        ),
        h(
          'div',
          { className: 'gn-side-body' },
          toast
            ? h(
                'div',
                {
                  className: `gn-banner ${toast.kind === 'ok' ? 'gn-ok' : toast.kind === 'warn' ? 'gn-warn' : 'gn-error'}`,
                  role: 'status',
                },
                h(
                  'div',
                  { className: 'gn-banner-head' },
                  h(Icon, { name: bannerIcon(toast.kind), size: 14, className: 'gn-banner-ic' }),
                  h('div', { className: 'gn-banner-body' }, toast.text),
                ),
              )
            : null,
          error !== ''
            ? h(
                'div',
                { className: 'gn-banner gn-error' },
                h(
                  'div',
                  { className: 'gn-banner-head' },
                  h(Icon, { name: 'x', size: 14, className: 'gn-banner-ic' }),
                  h(
                    'div',
                    { className: 'gn-banner-body' },
                    h('span', null, `读取失败：${error}`),
                    h(
                      'div',
                      null,
                      h('button', { className: 'gn-sm-btn', type: 'button', onClick: () => setTick((n) => n + 1) }, '重试'),
                    ),
                  ),
                ),
              )
            : null,
          !data && loading ? h('div', { className: 'gn-meta' }, '读取中…') : null,
          data && !initialized && !loading
            ? h(
                'div',
                { className: 'gn-banner' },
                h(
                  'div',
                  { className: 'gn-banner-head' },
                  h(Icon, { name: 'folder', size: 15, className: 'gn-banner-ic' }),
                  h(
                    'div',
                    { className: 'gn-banner-body' },
                    h('strong', null, '这个目录还没有 GoalNav 项目'),
                    h('div', { className: 'gn-meta' }, `root: ${data.root ?? (rootInput || '(自动)')}`),
                    h(
                      'div',
                      { className: 'gn-meta' },
                      '让 Agent 调用 goalnav_init，或在项目目录运行 `goalnav init --goal "..."`。',
                    ),
                  ),
                ),
              )
            : null,
          initialized && !plan && !loading
            ? h(
                'div',
                { className: 'gn-banner' },
                h(
                  'div',
                  { className: 'gn-banner-head' },
                  h(Icon, { name: 'list', size: 15, className: 'gn-banner-ic' }),
                  h(
                    'div',
                    { className: 'gn-banner-body' },
                    h('strong', null, '已有目标，但还没有计划'),
                    h(
                      'div',
                      { className: 'gn-meta' },
                      '用 goalnav_submit_plan 或 `goalnav plan import` 导入计划后，这里就能查看和编辑拓扑。',
                    ),
                  ),
                ),
              )
            : null,
          initialized && plan
            ? h(
                React.Fragment,
                null,
                approval && !approval.approved
                  ? h(
                      'div',
                      { className: `gn-banner ${approval.ready ? 'gn-warn' : 'gn-error'}` },
                      h(
                        'div',
                        { className: 'gn-banner-head' },
                        h(Icon, { name: approval.ready ? 'clock' : 'x', size: 15, className: 'gn-banner-ic' }),
                        h(
                          'div',
                          { className: 'gn-banner-body' },
                          h(
                            'div',
                            { className: 'gn-approval-row' },
                            h('strong', null, `计划 v${plan.version} 待人工审批`),
                            h(
                              'button',
                              {
                                className: 'gn-btn gn-primary',
                                type: 'button',
                                disabled: saving || !approval.ready,
                                onClick: () => void approveCurrent(),
                              },
                              h(Icon, { name: approval.ready ? 'check' : 'clock', size: 13 }),
                              !approval.ready ? '未就绪' : saving ? '审批中…' : '批准并开工',
                            ),
                          ),
                          approval.ready
                            ? h(
                                'div',
                                { className: 'gn-meta' },
                                '每个阶段都有验收标准、目标必达标准均被引用。批准后 Agent 才能记录 claim。',
                              )
                            : h(
                                'ul',
                                { className: 'gn-reasons' },
                                (approval.blockers ?? []).map((b, i) =>
                                  h('li', { key: i }, b.message ?? b.code ?? JSON.stringify(b)),
                                ),
                              ),
                        ),
                      ),
                    )
                  : approval && approval.approved && (approval.warnings ?? []).length > 0
                    ? h(
                        'div',
                        { className: 'gn-banner gn-warn' },
                        h(
                          'div',
                          { className: 'gn-banner-head' },
                          h(Icon, { name: 'clock', size: 15, className: 'gn-banner-ic' }),
                          h(
                            'div',
                            { className: 'gn-banner-body' },
                            `已审批但存在提醒：${approval.warnings.map((w) => w.message ?? w.code).join('；')}`,
                          ),
                        ),
                      )
                    : null,
                traceChains.length > 0
                  ? h(
                      'div',
                      { className: 'gn-banner gn-error', role: 'alert' },
                      h(
                        'div',
                        { className: 'gn-banner-head' },
                        h(Icon, { name: 'shield', size: 15, className: 'gn-banner-ic' }),
                        h(
                          'div',
                          { className: 'gn-banner-body' },
                          h('strong', null, `验收未通过 · 沿拓扑倒查 ${traceChains.length} 条链路`),
                          traceChains.map((c, i) =>
                            h(
                              'div',
                              { key: i, className: 'gn-trace-item' },
                              h(
                                'div',
                                null,
                                `触发节点 ${c.failed_node}${c.failure?.criterion ? ` · 标准 ${c.failure.criterion}` : ''}${c.failure?.note ? `：${c.failure.note}` : ''}`,
                              ),
                              h(
                                'div',
                                { className: 'gn-mono' },
                                `根本原因 ${c.root_cause?.node ?? '?'}（${TRACE_REASON[c.root_cause?.reason] ?? c.root_cause?.reason ?? '?'}）`,
                              ),
                              h(
                                'div',
                                { className: 'gn-mono' },
                                `倒查：${(c.backward ?? []).map((x) => `${x.node}[${TRACE_REASON[x.reason] ?? x.reason}]`).join(' ← ')}`,
                              ),
                              h(
                                'div',
                                { className: 'gn-mono' },
                                `重验路径：${(c.forward ?? []).map((x) => x.node).join(' → ')}`,
                              ),
                            ),
                          ),
                        ),
                      ),
                    )
                  : null,
                h(
                  'div',
                  { className: 'gn-toolbar' },
                  h(
                    'button',
                    {
                      className: 'gn-btn gn-primary',
                      type: 'button',
                      disabled: saving,
                      onClick: () => void commit(addNode(dataRef.current.plan), '添加节点'),
                    },
                    h(Icon, { name: 'plus', size: 13 }),
                    '节点',
                  ),
                  h(
                    'button',
                    {
                      className: `gn-btn ${linkMode ? 'gn-on' : ''}`,
                      type: 'button',
                      disabled: saving,
                      onClick: toggleLinkMode,
                    },
                    h(Icon, { name: 'link', size: 13 }),
                    linkMode ? '结束连线' : '连线',
                  ),
                  h(
                    'span',
                    { className: 'gn-toolbar-hint' },
                    h(Icon, { name: 'flip', size: 11 }),
                    '点选编辑 · 拖 ⇄ 翻转',
                  ),
                ),
                linkMode
                  ? h(
                      'div',
                      { className: 'gn-banner gn-ok' },
                      h(
                        'div',
                        { className: 'gn-banner-head' },
                        h(Icon, { name: 'link', size: 14, className: 'gn-banner-ic' }),
                        h(
                          'div',
                          { className: 'gn-banner-body' },
                          linkFrom
                            ? `连线模式：起点 ${linkFrom} → 请点终点节点（点空白取消起点）`
                            : '连线模式：请点起点节点',
                        ),
                      ),
                    )
                  : null,
                drag
                  ? h(
                      'div',
                      { className: 'gn-banner gn-ok' },
                      h(
                        'div',
                        { className: 'gn-banner-head' },
                        h(Icon, { name: 'flip', size: 14, className: 'gn-banner-ic' }),
                        h('div', { className: 'gn-banner-body' }, '拖向起点方向并松手，翻转这条边的方向'),
                      ),
                    )
                  : null,
                drift.length > 0
                  ? h(
                      'details',
                      { className: 'gn-banner gn-warn' },
                      h('summary', null, `漂移告警 ${drift.length} 条`),
                      h(
                        'ul',
                        { className: 'gn-reasons', style: { marginTop: '4px' } },
                        drift.map((d, i) => h('li', { key: i }, typeof d === 'string' ? d : (d.message ?? JSON.stringify(d)))),
                      ),
                    )
                  : null,
                renderGraph(),
                h(
                  'div',
                  { className: 'gn-legend' },
                  STATUS_ORDER.map((s) =>
                    h('span', { key: s }, h('i', { className: `gn-k-dot gn-dot-${s}` }), STATUS_LABEL[s]),
                  ),
                ),
                (summary?.team ?? []).length > 0
                  ? h(
                      'div',
                      { className: 'gn-team-bar' },
                      h('span', { className: 'gn-meta' }, '团队'),
                      summary.team.map((member) =>
                        h(
                          'span',
                          {
                            key: memberLabel(member),
                            className: 'gn-team-chip',
                            title: `${memberLabel(member)} · ${member.node} · ${member.status} · ${member.kind === 'acceptance' ? '验收' : member.kind === 'observation' ? '观察' : '认领'}`,
                          },
                          h('i', { style: { background: actorColor(memberLabel(member)) } }),
                          `${memberLabel(member)} @ ${member.node}`,
                        ),
                      ),
                    )
                  : null,
                initialized && summary?.offplan?.length
                  ? h('div', { className: 'gn-meta' }, `计划外事件 ${summary.offplan.length} 条（侧栏不显示）`)
                  : null,
                h(
                  'div',
                  { className: 'gn-side-foot' },
                  h('span', { className: 'gn-mono', title: data.root ?? '' }, data.root ?? summary?.root ?? ''),
                  h('span', null, `事件 ${summary?.event_count ?? 0} · 更新 ${summary?.generated_at ?? ''}`),
                ),
              )
            : null,
        ),
        initialized && plan ? renderInspector() : null,
      )
    }

    /* ── 模块导出 ───────────────────────────────────────────────────────── */

    const inject = ['slots', 'sidebarRightTabs', 'sidebarRight']

    function apply(ctx) {
      ctx.effect(() => {
        const disposers = []
        // 1) 右侧栏 tab 类型声明（静态：id / kind / title / guide）。
        try {
          const off = ctx.sidebarRightTabs.register({
            id: TAB_ID,
            kind: TAB_KIND,
            title: () => 'GoalNav 导航仪',
            guide: [
              {
                id: TAB_ID,
                order: 30,
                title: () => 'GoalNav 导航仪',
                description: () => '计划 DAG 拓扑与下一步',
              },
            ],
          })
          if (typeof off === 'function') disposers.push(off)
        } catch (error) {
          console.warn('[dsh-goalnav] sidebar tab register failed:', error?.message ?? error)
        }
        // 2) tab 正文（slot 框架自动注入 sessionId / useSessions 等标准 props）。
        try {
          const off = ctx.slots.inject('sidebar.right.pane.tab', () =>
            ctx.slots.register(
              { name: 'sidebar.right.pane.tab', key: TAB_ID },
              (props) => h(SidebarPanel, props),
            ),
          )
          if (typeof off === 'function') disposers.push(off)
        } catch (error) {
          console.warn('[dsh-goalnav] sidebar tab body register failed:', error?.message ?? error)
        }
        // 3) 设置页入口。
        try {
          const off = ctx.slots.inject('settings.section', () =>
            ctx.slots.register(
              { name: 'settings.section', id: 'goalnav', order: 43, label: 'GoalNav 导航仪' },
              () =>
                h(Panel, {
                  openSidebar: () => {
                    try {
                      ctx.sidebarRight.openTab(TAB_KIND)
                    } catch (error) {
                      console.warn('[dsh-goalnav] openTab failed:', error?.message ?? error)
                    }
                  },
                }),
            ),
          )
          if (typeof off === 'function') disposers.push(off)
        } catch (error) {
          console.warn('[dsh-goalnav] settings section register failed:', error?.message ?? error)
        }
        return () => {
          for (const dispose of disposers) {
            try {
              dispose?.()
            } catch {
              /* 已释放 */
            }
          }
        }
      }, 'dsh-goalnav: ui')
    }

    return {
      name: 'dsh-goalnav',
      inject,
      apply,
      _internal: {
        TAB_ID,
        TAB_KIND,
        layoutGraph,
        wrapTitle,
        checkPlan,
        pruneRoutes,
        newNodeId,
        addNode,
        addBranch,
        addEdge,
        removeEdge,
        reverseEdge,
        removeNode,
        updateNode,
        reachable,
        nodeStatusMap,
        actorColor,
        actorInitial,
        memberLabel,
        teamByNode,
        fishNodeId,
        mascotState,
        selectSessionDirectory,
        graphUrl,
      },
    }
  },
})
