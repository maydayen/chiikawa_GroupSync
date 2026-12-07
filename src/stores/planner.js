import { todayKey, zonedParts, preferredTimeZone, eventsOnDay } from '../utils/dateTime.js'
import { minutes, shiftDay } from '../features/meetings/calendar.js'
import { computeNonOverlappingMinutes, memberIdentityMatches } from '../utils/taskCalendarSync.js'

const WORK_START = 540  // 09:00
const WORK_END = 1080   // 18:00
const MAX_BLOCK_MINUTES = 120
const MAX_LOOKBACK_DAYS = 7

export function effortHours(effort) {
  if (typeof effort === 'number' && Number.isFinite(effort) && effort > 0) return effort
  const match = /^\s*(\d+(?:\.\d+)?)\s*(h|d)/i.exec(String(effort || ''))
  if (!match) return 2
  const value = Number(match[1])
  return match[2].toLowerCase() === 'd' ? value * 6 : Math.max(1, value)
}

function freeGaps(dayEvents) {
  const busy = dayEvents
    .map(e => [minutes(e.start), minutes(e.end)])
    .filter(([start, end]) => end > WORK_START && start < WORK_END)
    .sort((a, b) => a[0] - b[0])
  const gaps = []
  let cursor = WORK_START
  for (const [start, end] of busy) {
    if (start > cursor) gaps.push([cursor, Math.min(start, WORK_END)])
    cursor = Math.max(cursor, end)
    if (cursor >= WORK_END) break
  }
  if (cursor < WORK_END) gaps.push([cursor, WORK_END])
  return gaps.filter(([start, end]) => end - start >= 60)
}

function toTime(totalMinutes) {
  const h = Math.floor(totalMinutes / 60)
  const m = totalMinutes % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function eventBlocksTaskMember(ev, task, members = []) {
  if (!ev) return false
  if (ev.kind === 'team' || ev.kind === 'meeting') return true
  if (task?.id && ev.sourceTaskId && String(ev.sourceTaskId) === String(task.id)) return true
  const taskHasOwner = Boolean(task?.assigneeId || (task?.owner && String(task.owner).toLowerCase() !== 'unassigned'))
  const evHasOwner = Boolean(ev.assigneeId || ev.createdById || ev.owner)
  // Unowned busy events (e.g. generic fixture blocks) block everyone; owned blocks only block the same member
  if (!taskHasOwner || !evHasOwner) return true
  return memberIdentityMatches(
    { assigneeId: task?.assigneeId || '', owner: task?.owner || '' },
    { assigneeId: ev.assigneeId || ev.createdById || '', owner: ev.owner || '' },
    members
  )
}

function busyAvailabilityForTask(availability = [], task, members = []) {
  if (!Array.isArray(availability) || !availability.length) return []
  return availability
    .filter((row) => {
      if (!row || row.kind !== 'busy' || !row.date) return false
      return memberIdentityMatches(
        { assigneeId: task?.assigneeId || '', owner: task?.owner || '' },
        { assigneeId: row.user_id || row.userId || '', owner: row.userName || row.owner || '' },
        members
      )
    })
    .map((row) => ({
      date: row.date,
      start: row.start || row.start_time,
      end: row.end || row.end_time,
      kind: 'personal',
      owner: task?.owner || '',
      assigneeId: task?.assigneeId || ''
    }))
}

// Plans recommended non-overlapping work blocks for tasks in free calendar slots
// between today and the deadline:
// - Allows different team members to work simultaneously.
// - Prevents same-member & same-task overlaps, respecting meetings & busy availability.
// - Accounts for existing persisted sessions of the same task so total scheduled hours
//   match estimated effort instead of repeatedly over-allocating.
// - Partially schedulable tasks keep the sessions that fit before the deadline and
//   return the task flagged as scheduling-risky instead of silently dropping it.
export function planTaskEvents({
  tasks,
  projectId,
  events = [],
  members = [],
  availability = [],
  today = todayKey(),
  now = Date.now(),
  timeZone = preferredTimeZone()
}) {
  const planned = []
  const atRiskTasks = []
  const busy = [...events]
  const current = zonedParts(now, timeZone)

  for (const [index, task] of tasks.entries()) {
    const due = task.officialDeadline || task.due || today
    const lookbackStart = shiftDay(due, -(MAX_LOOKBACK_DAYS - 1))
    const startDay = lookbackStart < today ? today : lookbackStart
    // Never silently schedule AI work sessions after the official deadline.
    // If the deadline has already passed (due < startDay), skip auto-scheduling
    // so the task is surfaced as at-risk rather than placed past its deadline.
    if (due < startDay) {
      atRiskTasks.push({
        taskId: String(task.id ?? index),
        title: task.title || `Task ${index + 1}`,
        reason: `Official deadline (${due}) has already passed; remaining effort cannot be scheduled before it.`
      })
      continue
    }
    const endDay = due

    const totalRequiredMinutes = Math.round(effortHours(task.estimatedHours ?? task.effort) * 60)
    const alreadyScheduled = task?.id
      ? busy.filter((e) => e.project === projectId && String(e.sourceTaskId || '') === String(task.id))
      : []
    const alreadyMinutes = computeNonOverlappingMinutes(alreadyScheduled)
    let remaining = Math.max(0, totalRequiredMinutes - alreadyMinutes)
    if (remaining < 30) continue

    const memberAvailBusy = busyAvailabilityForTask(availability, task, members)
    const requiredMinutes = remaining
    let day = startDay
    let sessionSeq = alreadyScheduled.length
    while (remaining > 0 && day <= endDay) {
      if (day < current.date) {
        day = shiftDay(day, 1)
        continue
      }
      const memberBusyEvents = [
        ...busy.filter((e) => eventBlocksTaskMember(e, task, members)),
        ...memberAvailBusy
      ]
      const gaps = freeGaps(eventsOnDay(memberBusyEvents, day))
      for (const [gapStart, gapEnd] of gaps) {
        if (remaining <= 0) break
        const cutoff = day === current.date
          ? Math.ceil((Number(current.time.slice(0, 2)) * 60 + Number(current.time.slice(3)) + 1) / 15) * 15
          : 0
        let cursor = Math.max(gapStart, cutoff)
        while (remaining > 0 && gapEnd - cursor >= 60) {
          const block = Math.min(MAX_BLOCK_MINUTES, remaining, gapEnd - cursor)
          const blockEvent = {
            id: `ai-task-${projectId}-${task.id ?? index}-${sessionSeq++}`,
            project: projectId,
            title: task.title.trim() || `Task ${index + 1}`,
            date: day,
            timeZone,
            start: toTime(cursor),
            end: toTime(cursor + block),
            kind: 'team-tasks',
            location: '',
            note: `[AI] Recommended by AI · ${task.owner || 'Unassigned'} · ${task.effort || `${Math.round(totalRequiredMinutes / 60 * 10) / 10}h`} total`,
            owner: task.owner || '',
            assigneeId: task.assigneeId || '',
            sourceTaskId: String(task.id)
          }
          planned.push(blockEvent)
          busy.push(blockEvent)
          remaining -= block
          cursor += block
        }
      }
      day = shiftDay(day, 1)
    }
    // A task whose remaining effort did not fully fit before its official
    // deadline is flagged at-risk rather than silently under-scheduled.
    if (remaining > 0) {
      const schedulableHours = Math.round((requiredMinutes - remaining) / 60 * 10) / 10
      const requiredHours = Math.round(requiredMinutes / 60 * 10) / 10
      atRiskTasks.push({
        taskId: String(task.id ?? index),
        title: task.title || `Task ${index + 1}`,
        reason: `Insufficient availability before official deadline (${due}): only ${schedulableHours}h of ${requiredHours}h could be scheduled. Consider reassigning, freeing slots, or extending the deadline.`
      })
    }
  }
  return { planned, atRiskTasks }
}

