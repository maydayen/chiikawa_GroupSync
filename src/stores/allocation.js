import { zonedParts, preferredTimeZone } from '../utils/dateTime.js'
import { effortHours } from '../stores/planner.js'

// ===== Allocated time-slot helpers for the AI task distribution stage =====

const TIME_RE = /^(\d{1,2}):(\d{2})$/

export function parseTime(value) {
  const m = TIME_RE.exec(String(value || '').trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return null
  return h * 60 + min
}

export function formatTime(totalMinutes) {
  const h = Math.floor(totalMinutes / 60)
  const m = totalMinutes % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

// "08:00" -> "8:00 AM"
export function prettyTime(value) {
  const mins = parseTime(value)
  if (mins === null) return ''
  const h24 = Math.floor(mins / 60)
  const m = mins % 60
  const suffix = h24 >= 12 ? 'PM' : 'AM'
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`
}

export function hasValidAllocation(task) {
  const start = parseTime(task.allocatedStart)
  const end = parseTime(task.allocatedEnd)
  return start !== null && end !== null && end > start
}

// Does the allocated window overlap an existing calendar event on the same day?
export function clashesWithEvents(task, events = []) {
  if (!hasValidAllocation(task)) return false
  const start = parseTime(task.allocatedStart)
  const end = parseTime(task.allocatedEnd)
  const slotDate = task.allocatedDate || task.suggestedSessions?.[0]?.date || task.targetDate || task.due
  return events.some((e) => {
    if (e.date !== slotDate) return false
    const eStart = parseTime(e.start)
    const eEnd = parseTime(e.end)
    if (eStart === null || eEnd === null) return false
    return start < eEnd && eStart < end
  })
}

// Suggest a free work block on the task's due date using the same free-gap
// logic as planner.js: no overlap with `events` (busy times) on that day.
export function suggestSlot({ due, effort, events = [], defaultStart = 540, now=Date.now(), timeZone=preferredTimeZone() }) {
  const duration = Math.max(30, Math.min(240, Math.round(effortHours(effort) * 60)))
  const WORK_END = 20 * 60
  const busy = events
    .filter((e) => e.date === due)
    .map((e) => [parseTime(e.start), parseTime(e.end)])
    .filter(([s, e]) => s !== null && e !== null)
    .sort((a, b) => a[0] - b[0])

  const current=zonedParts(now,timeZone)
  if(due<current.date)return null
  let cursor = Math.max(defaultStart,due===current.date?Math.ceil((parseTime(current.time)+1)/15)*15:0)
  for (const [bStart, bEnd] of busy) {
    if (cursor + duration <= bStart) break
    cursor = Math.max(cursor, bEnd)
  }
  if (cursor + duration > WORK_END) return null
  return { start: formatTime(cursor), end: formatTime(cursor + duration) }
}

// Fill in missing/invalid allocations for every task, in chronological order,
// avoiding clashes with calendar events AND with slots already suggested.
export function suggestMissingAllocations(tasks = [], events = []) {
  const virtualEvents = [...events]
  for (const task of tasks) {
    const slotDate = task.allocatedDate || task.suggestedSessions?.[0]?.date || task.targetDate || task.due
    if (hasValidAllocation(task) && !clashesWithEvents(task, virtualEvents)) {
      virtualEvents.push({ date: slotDate, start: task.allocatedStart, end: task.allocatedEnd, title: task.title })
      continue
    }
    const slot = suggestSlot({ due: slotDate, effort: task.effort, events: virtualEvents })
    if (slot) {
      task.allocatedDate = slotDate
      task.allocatedStart = slot.start
      task.allocatedEnd = slot.end
      virtualEvents.push({ date: slotDate, start: slot.start, end: slot.end, title: task.title })
    } else {
      task.allocatedStart = ''
      task.allocatedEnd = ''
    }
  }
  return tasks
}

// Per-member totals for the workload panel.
export function memberWorkloadSummary(tasks = [], members = []) {
  const map = new Map()
  for (const m of members) {
    if (m?.name) map.set(m.name, { name: m.name, color: m.color || '#64748b', taskCount: 0, hours: 0 })
  }
  for (const t of tasks) {
    const entry = map.get(t.owner) || { name: t.owner, color: '#64748b', taskCount: 0, hours: 0 }
    entry.taskCount += 1
    entry.hours = Math.round((entry.hours + effortHours(t.effort)) * 10) / 10
    map.set(t.owner, entry)
  }
  const list = [...map.values()].filter((m) => m.taskCount > 0)
  const maxHours = Math.max(1, ...list.map((m) => m.hours))
  return { list, maxHours }
}

// Daily chronological preview of allocated blocks.
export function dailyTimeBlocks(tasks = []) {
  const byDate = new Map()
  for (const t of tasks) {
    if (!hasValidAllocation(t)) continue
    const date = t.allocatedDate || t.suggestedSessions?.[0]?.date || t.targetDate || t.due
    if (!date) continue
    if (!byDate.has(date)) byDate.set(date, [])
    byDate.get(date).push({
      title: t.title,
      owner: t.owner,
      start: parseTime(t.allocatedStart),
      end: parseTime(t.allocatedEnd),
      startLabel: prettyTime(t.allocatedStart),
      endLabel: prettyTime(t.allocatedEnd)
    })
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, blocks]) => ({
      date,
      blocks: blocks.sort((a, b) => a.start - b.start)
    }))
}
