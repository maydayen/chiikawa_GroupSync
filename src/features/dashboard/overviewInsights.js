// Syncy Insights: derived strictly from real project state. Never fabricates.
// Only returns an insight when there is actual evidence for it (max 3, most
// important first). tone: 'alert' | 'warn' | 'calm'.
import { effortHours } from '../../stores/planner.js'

function hoursFor(task) {
  return effortHours(task?.effort)
}

export function syncyInsights({ tasks = [], today = '', events = [], members = [], hasDue = false, rubricReady = false, budget = 0, spent = 0 } = {}) {
  const insights = []
  const open = tasks.filter((t) => t.status !== 'Done')
  const overdue = open.filter((t) => t.due && t.due < today)
  const unassigned = open.filter((t) => !t.owner || t.owner === 'Unassigned')

  // 1. Overdue work — the most actionable signal.
  if (overdue.length) {
    const first = overdue[0]
    insights.push({
      id: 'overdue',
      tone: 'alert',
      title: `${overdue.length} overdue ${overdue.length === 1 ? 'task' : 'tasks'}`,
      text: `"${first.title}" (${first.owner}) was due ${first.due}. A quick check-in could get it moving again.`
    })
  }

  // 2. Upcoming deadline within the next 7 days (task or project).
  const horizon = new Date(`${today}T12:00:00Z`)
  horizon.setUTCDate(horizon.getUTCDate() + 7)
  const soon = open
    .filter((t) => t.due && t.due >= today && t.due <= horizon.toISOString().slice(0, 10))
    .sort((a, b) => a.due.localeCompare(b.due))
  if (soon.length) {
    insights.push({
      id: 'upcoming',
      tone: 'calm',
      title: `${soon.length} ${soon.length === 1 ? 'deadline' : 'deadlines'} this week`,
      text: `Next up: "${soon[0].title}" — ${soon[0].owner}, due ${soon[0].due}.`
    })
  }

  // 3. Unassigned open tasks.
  if (unassigned.length) {
    insights.push({
      id: 'unassigned',
      tone: 'warn',
      title: `${unassigned.length} unassigned ${unassigned.length === 1 ? 'task' : 'tasks'}`,
      text: `"${unassigned[0].title}" has no owner yet. Assign it so nothing slips through.`
    })
  }

  // 4. Workload imbalance (only meaningful with 2+ members and open tasks).
  const memberNames = members.map((m) => m?.name).filter(Boolean)
  if (memberNames.length >= 2 && open.length >= memberNames.length) {
    const loads = memberNames.map((name) => ({
      name,
      hours: open.filter((t) => t.owner === name).reduce((sum, t) => sum + hoursFor(t), 0)
    }))
    const busiest = loads.reduce((a, b) => (b.hours > a.hours ? b : a))
    const lightest = loads.reduce((a, b) => (b.hours < a.hours ? b : a))
    if (busiest.hours > 0 && busiest.hours >= lightest.hours * 2 && busiest.hours - lightest.hours >= 2) {
      insights.push({
        id: 'imbalance',
        tone: 'warn',
        title: 'Workload imbalance',
        text: `${busiest.name} carries ${busiest.hours}h while ${lightest.name} has ${lightest.hours}h. Rebalancing could help.`
      })
    }
  }

  // 5. No project deadline set.
  if (!hasDue && tasks.length) {
    insights.push({
      id: 'no-deadline',
      tone: 'calm',
      title: 'No project deadline',
      text: 'Set a deadline in project settings so the team can pace the remaining work.'
    })
  }

  // 6. Rubric/brief missing (feasibility concern).
  if (tasks.length && !rubricReady) {
    insights.push({
      id: 'no-rubric',
      tone: 'calm',
      title: 'No assignment brief',
      text: 'Add your rubric or brief so requirements can be verified against the work.'
    })
  }

  // 7. Schedule conflicts: overlapping AI/personal blocks on the same day.
  const seen = new Map()
  for (const e of events) {
    if (!e.date || !e.start || !e.end) continue
    const key = e.date
    if (!seen.has(key)) seen.set(key, [])
    seen.get(key).push(e)
  }
  for (const [date, dayEvents] of seen) {
    const sorted = [...dayEvents].sort((a, b) => a.start.localeCompare(b.start))
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1]
      const cur = sorted[i]
      const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m }
      if (toMin(cur.start) < toMin(prev.end)) {
        insights.push({
          id: `conflict-${date}`,
          tone: 'warn',
          title: 'Schedule conflict',
          text: `"${cur.title}" overlaps "${prev.title}" on ${date}.`
        })
        break
      }
    }
    if (insights.some((i) => i.id.startsWith('conflict-'))) break
  }

  // 8. Budget overrun.
  if (budget > 0 && spent > budget) {
    insights.push({
      id: 'over-budget',
      tone: 'alert',
      title: 'Over budget',
      text: `RM ${Math.round((spent - budget) * 100) / 100} over the RM ${budget} allocation.`
    })
  }

  // Steady state — only when real data supports it.
  if (!insights.length && tasks.length) {
    insights.push({
      id: 'steady',
      tone: 'calm',
      title: 'Looking steady',
      text: 'No overdue tasks, conflicts, or gaps — the team has room to focus.'
    })
  }

  return insights.slice(0, 3)
}
