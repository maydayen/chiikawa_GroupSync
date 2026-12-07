import { zonedParts, preferredTimeZone, isDateOnly } from '../utils/dateTime.js'
import { parseEffortHours } from '../utils/taskPlanning.js'
import { computeNonOverlappingMinutes, memberIdentityMatches } from '../utils/taskCalendarSync.js'

// ===== Allocated time-slot & deterministic workload helpers =====

const TIME_RE = /^(\d{1,2}):(\d{2})$/

function round1(value) {
  return Math.round((Number(value) || 0) * 10) / 10
}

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

export function taskEstimatedHours(task) {
  const parsed = parseEffortHours(task?.estimatedHours ?? task?.effort, 2)
  return round1(parsed > 0 ? parsed : 2)
}

export function taskSessions(task) {
  const rawSessions = Array.isArray(task?.suggestedSessions) ? task.suggestedSessions : []
  const valid = rawSessions
    .map((sess) => {
      const date = String(sess?.date || '').trim()
      const start = parseTime(sess?.start)
      const end = parseTime(sess?.end)
      if (!isDateOnly(date) || start === null || end === null || end <= start) return null
      return { date, start: formatTime(start), end: formatTime(end), startMin: start, endMin: end }
    })
    .filter(Boolean)

  if (valid.length) return valid

  if (hasValidAllocation(task)) {
    const date = task.allocatedDate || task.targetDate || task.due || ''
    const start = parseTime(task.allocatedStart)
    const end = parseTime(task.allocatedEnd)
    if (isDateOnly(date) && start !== null && end !== null && end > start) {
      return [{ date, start: formatTime(start), end: formatTime(end), startMin: start, endMin: end }]
    }
  }
  return []
}

export function taskScheduledHours(task) {
  const sessions = taskSessions(task)
  if (!sessions.length) return 0
  // Merge overlapping intervals per day so overlapping sessions are NEVER double-counted
  const mins = computeNonOverlappingMinutes(sessions)
  return round1(mins / 60)
}

export function taskUnscheduledHours(task) {
  const est = taskEstimatedHours(task)
  const sched = taskScheduledHours(task)
  return round1(Math.max(0, est - sched))
}

export function hasValidAllocation(task) {
  const start = parseTime(task?.allocatedStart)
  const end = parseTime(task?.allocatedEnd)
  return start !== null && end !== null && end > start
}

function eventAppliesToTaskOwner(ev, task, members = []) {
  if (!ev) return false
  if (ev.kind === 'team' || ev.kind === 'meeting') return true
  if (task?.id && ev.sourceTaskId && String(ev.sourceTaskId) === String(task.id)) return true
  const taskHasOwner = Boolean(task?.assigneeId || (task?.owner && String(task.owner).toLowerCase() !== 'unassigned'))
  const evHasOwner = Boolean(ev.assigneeId || ev.createdById || ev.owner)
  if (!taskHasOwner || !evHasOwner) return true
  return memberIdentityMatches(
    { assigneeId: task?.assigneeId || '', owner: task?.owner || '' },
    { assigneeId: ev.assigneeId || ev.createdById || '', owner: ev.owner || '' },
    members
  )
}

// Does any allocated window overlap an existing calendar event for this member (or team meeting)?
// Explicitly allows different team members to work simultaneously.
export function clashesWithEvents(task, events = [], members = []) {
  const sessions = taskSessions(task)
  if (!sessions.length) return false
  return sessions.some((sess) =>
    events.some((e) => {
      if (e.date !== sess.date) return false
      if (!eventAppliesToTaskOwner(e, task, members)) return false
      const eStart = parseTime(e.start)
      const eEnd = parseTime(e.end)
      if (eStart === null || eEnd === null) return false
      return sess.startMin < eEnd && eStart < sess.endMin
    })
  )
}

// Suggest a free work block on the task's due date using free-gap logic.
export function suggestSlot({ due, effort, events = [], defaultStart = 540, now = Date.now(), timeZone = preferredTimeZone() }) {
  const duration = Math.max(30, Math.min(240, Math.round(parseEffortHours(effort, 2) * 60)))
  const WORK_END = 20 * 60
  const busy = events
    .filter((e) => e.date === due)
    .map((e) => [parseTime(e.start), parseTime(e.end)])
    .filter(([s, e]) => s !== null && e !== null)
    .sort((a, b) => a[0] - b[0])

  const current = zonedParts(now, timeZone)
  if (due < current.date) return null
  let cursor = Math.max(defaultStart, due === current.date ? Math.ceil((parseTime(current.time) + 1) / 15) * 15 : 0)
  for (const [bStart, bEnd] of busy) {
    if (cursor + duration <= bStart) break
    cursor = Math.max(cursor, bEnd)
  }
  if (cursor + duration > WORK_END) return null
  return { start: formatTime(cursor), end: formatTime(cursor + duration) }
}

// Fill in missing/invalid allocations only for unvalidated tasks without server-computed sessions
// or explicit schedulingRisk (never silently override availability/infeasibility flags).
export function suggestMissingAllocations(tasks = [], events = [], members = []) {
  const virtualEvents = [...events]
  for (const task of tasks) {
    const officialDeadline = isDateOnly(task.officialDeadline)
      ? task.officialDeadline
      : (isDateOnly(task.due) ? task.due : '')

    // Drop any stale AI sessions that exceed the official deadline before reusing
    const existingSessions = taskSessions(task).filter(
      (s) => !officialDeadline || s.date <= officialDeadline
    )
    if (existingSessions.length && !clashesWithEvents(task, virtualEvents, members)) {
      for (const s of existingSessions) {
        virtualEvents.push({
          date: s.date,
          start: s.start,
          end: s.end,
          title: task.title,
          owner: task.owner,
          assigneeId: task.assigneeId || '',
          sourceTaskId: task.id ? String(task.id) : ''
        })
      }
      if (!hasValidAllocation(task)) {
        task.allocatedDate = existingSessions[0].date
        task.allocatedStart = existingSessions[0].start
        task.allocatedEnd = existingSessions[0].end
      }
      continue
    }
    // If server validator explicitly left a task unscheduled due to availability/capacity infeasibility,
    // do not fabricate a conflicting slot on the client!
    if (task.schedulingRisk || (typeof task.unscheduledHours === 'number' && task.unscheduledHours >= 0.5 && Array.isArray(task.suggestedSessions))) {
      continue
    }
    const rawSlotDate = task.allocatedDate || task.suggestedSessions?.[0]?.date || task.targetDate || task.due
    const slotDate = officialDeadline && isDateOnly(rawSlotDate) && rawSlotDate > officialDeadline
      ? officialDeadline
      : rawSlotDate
    if (!isDateOnly(slotDate)) continue
    const memberEvents = virtualEvents.filter((e) => eventAppliesToTaskOwner(e, task, members))
    const slot = suggestSlot({ due: slotDate, effort: task.estimatedHours ?? task.effort, events: memberEvents })
    if (slot) {
      task.allocatedDate = slotDate
      task.allocatedStart = slot.start
      task.allocatedEnd = slot.end
      if (!Array.isArray(task.suggestedSessions) || !task.suggestedSessions.length) {
        task.suggestedSessions = [{ date: slotDate, start: slot.start, end: slot.end }]
      }
      virtualEvents.push({
        date: slotDate,
        start: slot.start,
        end: slot.end,
        title: task.title,
        owner: task.owner,
        assigneeId: task.assigneeId || '',
        sourceTaskId: task.id ? String(task.id) : ''
      })
    } else {
      task.allocatedStart = ''
      task.allocatedEnd = ''
    }
  }
  return tasks
}

// Per-member & project totals computed deterministically directly from actual structured tasks.
export function memberWorkloadSummary(tasks = [], members = []) {
  const map = new Map()
  for (const m of members) {
    if (m?.name) {
      map.set(m.name, {
        name: m.name,
        color: m.color || '#64748b',
        taskCount: 0,
        hours: 0,
        estimatedHours: 0,
        scheduledHours: 0,
        unscheduledHours: 0
      })
    }
  }
  for (const t of tasks) {
    const owner = t.owner || 'Unassigned'
    const entry = map.get(owner) || {
      name: owner,
      color: '#64748b',
      taskCount: 0,
      hours: 0,
      estimatedHours: 0,
      scheduledHours: 0,
      unscheduledHours: 0
    }
    const est = taskEstimatedHours(t)
    const sched = taskScheduledHours(t)
    const unsched = round1(Math.max(0, est - sched))
    entry.taskCount += 1
    entry.estimatedHours = round1(entry.estimatedHours + est)
    entry.hours = entry.estimatedHours
    entry.scheduledHours = round1(entry.scheduledHours + sched)
    entry.unscheduledHours = round1(entry.unscheduledHours + unsched)
    map.set(owner, entry)
  }
  const list = [...map.values()].filter((m) => m.taskCount > 0)
  const maxHours = Math.max(1, ...list.map((m) => m.estimatedHours))
  const totals = {
    totalTasks: tasks.length,
    totalEstimatedHours: round1(list.reduce((sum, m) => sum + m.estimatedHours, 0)),
    totalScheduledHours: round1(list.reduce((sum, m) => sum + m.scheduledHours, 0)),
    totalUnscheduledHours: round1(list.reduce((sum, m) => sum + m.unscheduledHours, 0))
  }
  return { list, maxHours, totals }
}

// Daily chronological preview of ALL scheduled sessions across tasks (not just the first block).
export function dailyTimeBlocks(tasks = []) {
  const byDate = new Map()
  for (const t of tasks) {
    const sessions = taskSessions(t)
    for (const s of sessions) {
      if (!byDate.has(s.date)) byDate.set(s.date, [])
      byDate.get(s.date).push({
        taskId: t.id,
        title: t.title,
        owner: t.owner,
        start: s.startMin,
        end: s.endMin,
        durationHours: round1((s.endMin - s.startMin) / 60),
        startLabel: prettyTime(s.start),
        endLabel: prettyTime(s.end)
      })
    }
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, blocks]) => ({
      date,
      blocks: blocks.sort((a, b) => a.start - b.start)
    }))
}
