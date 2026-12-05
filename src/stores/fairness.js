import { minutes } from '../features/meetings/calendar.js'

/* Fairness helpers: effort-point estimation and workload snapshots
   shared by the task-distribution flow. Runs in the background —
   the UI intentionally does not surface these details. */

const EFFORT_HOURS = { 1: 2, 2: 5, 3: 9 }

export function effortPointsFor(task) {
  if ([1, 2, 3].includes(Number(task?.effortPoints))) return Number(task.effortPoints)
  const effort = String(task?.effort || '').toLowerCase()
  const hourMatch = /(\d+(?:\.\d+)?)\s*h/.exec(effort)
  if (hourMatch) {
    const hours = Number(hourMatch[1])
    if (hours <= 3) return 1
    if (hours <= 7) return 2
    return 3
  }
  const dayMatch = /(\d+(?:\.\d+)?)\s*d/.exec(effort)
  if (dayMatch) return Number(dayMatch[1]) >= 1.5 ? 3 : Number(dayMatch[1]) >= 0.5 ? 2 : 1
  if (/quick|light|small|review\b|email|call/i.test(effort + ' ' + (task?.title || ''))) return 1
  if (/heavy|complex|large|build|implement|design/i.test(effort + ' ' + (task?.title || ''))) return 3
  return 2
}

function statusWeight(task) {
  if (task.status === 'Done') return 0
  return task.status === 'In progress' ? 1 : 0.6 // To do / Review count partially
}

/* Snapshot of each member's current burden: open effort points, overdue count,
   and busy calendar hours in the next 7 days. */
export function buildWorkloadSnapshot({ tasks = [], members = [], events = [], today }) {
  const weekEnd = new Date(`${today}T12:00:00Z`)
  weekEnd.setUTCDate(weekEnd.getUTCDate() + 7)
  const weekEndKey = weekEnd.toISOString().slice(0, 10)

  return members.map((m) => {
    const mine = tasks.filter((t) => t.owner === m.name && t.status !== 'Done')
    const openPoints = mine.reduce((sum, t) => sum + effortPointsFor(t) * statusWeight(t), 0)
    const overdue = mine.filter((t) => t.due < today)
    const overduePoints = overdue.reduce((sum, t) => sum + effortPointsFor(t), 0)
    const busyHours = events
      .filter((e) => e.date >= today && e.date <= weekEndKey)
      .filter((e) => e.owner === m.name || e.title?.includes(m.name) || e.kind === 'team')
      .reduce((sum, e) => sum + (minutes(e.end) - minutes(e.start)) / 60, 0)
    return {
      member: m.name,
      openTasks: mine.length,
      openEffortPoints: Math.round(openPoints * 10) / 10,
      overdueCount: overdue.length,
      overduePoints,
      busyHoursNext7Days: Math.round(busyHours * 10) / 10,
      openTaskTitles: mine.slice(0, 5).map((t) => t.title),
      overdueTitles: overdue.slice(0, 3).map((t) => t.title)
    }
  })
}

/* One-click rebalance helper (kept available for future use). */
export function rebalanceOnce({ tasks, memberWorkloads }) {
  if (!tasks.length) return null
  const totals = new Map()
  for (const w of memberWorkloads) totals.set(w.member, w.previousPoints + w.assignedPoints)
  for (const t of tasks) totals.set(t.owner, (totals.get(t.owner) || 0) + effortPointsFor(t))
  if (!totals.size) return null
  const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1])
  const heaviest = sorted[0]
  const lightest = sorted[sorted.length - 1]
  if (heaviest[0] === lightest[0]) return null
  if (heaviest[1] - lightest[1] <= 1) return null
  const movable = tasks
    .filter((t) => t.owner === heaviest[0])
    .sort((a, b) => effortPointsFor(a) - effortPointsFor(b))[0]
  if (!movable) return null
  const nextTasks = tasks.map((t) =>
    t === movable
      ? { ...t, owner: lightest[0], reason: `Rebalanced: ${heaviest[0]} was over cap (${heaviest[1]} pts) — moved to ${lightest[0]} (${lightest[1]} pts, lightest load)` }
      : t
  )
  return { nextTasks, from: heaviest[0], to: lightest[0], points: effortPointsFor(movable) }
}
