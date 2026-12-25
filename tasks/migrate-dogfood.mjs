import { readFileSync } from 'node:fs'
import { submitPlan, approvePlan, buildSummary } from '../src/core/session.js'

const cwd = process.cwd()
const plan = JSON.parse(readFileSync('.goalnav/plan.v1.json', 'utf8'))
const n2 = plan.nodes.find((n) => n.id === 'n2')
if (!n2) throw new Error('n2 not found')
if (!Array.isArray(n2.criteria) || n2.criteria.length === 0) n2.criteria = ['sc1']
delete plan.version
const submitted = submitPlan({ cwd, plan })
console.log('submitted v' + submitted.plan.version)
const approved = approvePlan({ cwd })
console.log('approved', JSON.stringify(approved.approval ?? approved.state?.approval ?? null))
const summary = buildSummary({ cwd })
console.log('plan_approved', Boolean(summary.plan_approved), 'approval.ready', summary.approval?.ready, 'approval.approved', summary.approval?.approved)
console.log('nodes', JSON.stringify(Object.fromEntries(Object.entries(summary.nodes).map(([k, v]) => [k, v.map((n) => n.id)]))))
