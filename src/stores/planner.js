import { todayKey, zonedParts, preferredTimeZone, eventsOnDay } from '../utils/dateTime.js'
import { minutes, shiftDay } from '../features/meetings/calendar.js'

const WORK_START = 540  // 09:00
const WORK_END = 1080   // 18:00
const MAX_BLOCK_MINUTES = 120
const MAX_LOOKBACK_DAYS = 7

export function effortHours(effort) {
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

// Plans recommended work blocks for tasks in free calendar slots between today
// (or the deadline, whichever is later scope) and the deadline, avoiding busy times.
export function planTaskEvents({ tasks, projectId, events, today = todayKey(), now = Date.now(), timeZone = preferredTimeZone() }) {
  const planned = []
  const busy = [...events]

  for (const [index, task] of tasks.entries()) {
    const due = task.due || today
    const lookbackStart = shiftDay(due, -(MAX_LOOKBACK_DAYS - 1))
    const startDay = lookbackStart < today ? today : lookbackStart
    // Overdue tasks (due before today) still get blocks, starting today
    const endDay = due < startDay ? startDay : due

    let remaining = effortHours(task.effort) * 60
    const current=zonedParts(now,timeZone)
    let day = startDay
    while (remaining > 0 && day <= endDay) {
      const gaps = freeGaps(eventsOnDay(busy,day))
      for (const [gapStart, gapEnd] of gaps) {
        if (remaining <= 0) break
        const cutoff=day===current.date?Math.ceil((Number(current.time.slice(0,2))*60+Number(current.time.slice(3))+1)/15)*15:0
        let cursor = Math.max(gapStart,cutoff)
        if(day<current.date)continue
        while (remaining > 0 && gapEnd - cursor >= 60) {
          const block = Math.min(MAX_BLOCK_MINUTES, remaining, gapEnd - cursor)
          planned.push({
            id: `ai-task-${projectId}-${index}-${planned.length}-${task.id}`,
            project: projectId,
            title: task.title.trim() || `Task ${index + 1}`,
            date: day,
            timeZone,
            start: toTime(cursor),
            end: toTime(cursor + block),
            kind: 'team-tasks',
            location: '',
            note: `[AI] Recommended by AI · ${task.owner || 'Unassigned'} · ${task.effort || '2h'} total`,
            owner: task.owner || '',
            assigneeId: task.assigneeId || '',
            sourceTaskId: String(task.id)
          })
          busy.push(planned[planned.length - 1])
          remaining -= block
          cursor += block
        }
      }
      day = shiftDay(day, 1)
    }
  }
  return planned
}

