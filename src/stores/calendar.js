import { defineStore } from 'pinia'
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
export function planTaskEvents({ tasks, projectId, events, today }) {
  const planned = []
  const busy = [...events]

  for (const [index, task] of tasks.entries()) {
    const due = task.due || today
    const lookbackStart = shiftDay(due, -(MAX_LOOKBACK_DAYS - 1))
    const startDay = lookbackStart < today ? today : lookbackStart

    let remaining = effortHours(task.effort) * 60
    let day = startDay
    while (remaining > 0 && day <= due) {
      const gaps = freeGaps(busy.filter(e => e.date === day))
      for (const [gapStart, gapEnd] of gaps) {
        if (remaining <= 0) break
        let cursor = gapStart
        while (remaining > 0 && gapEnd - cursor >= 60) {
          const block = Math.min(MAX_BLOCK_MINUTES, remaining, gapEnd - cursor)
          planned.push({
            id: `ai-task-${projectId}-${index}-${planned.length}-${task.id}`,
            project: projectId,
            title: task.title.trim() || `Task ${index + 1}`,
            date: day,
            start: toTime(cursor),
            end: toTime(cursor + block),
            kind: 'focus',
            location: '',
            note: `Recommended by AI · ${task.owner || 'You'} · ${task.effort || '2h'} total`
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

export const useCalendarStore=defineStore('calendar',{
 state:()=>({events:[
  {id:'kickoff',project:'campus',title:'Weekly team check-in',date:'2026-12-01',start:'09:00',end:'10:00',kind:'team',location:'Library · Room 2',note:'Share progress and decide the next step.'},
  {id:'focus',project:'campus',title:'Research & writing',date:'2026-12-01',start:'10:30',end:'12:00',kind:'focus',location:'',note:'A quiet block to bring the report together.'},
  {id:'review',project:'campus',title:'Design review',date:'2026-12-03',start:'14:00',end:'15:00',kind:'team',location:'Studio 4',note:'Review the presentation with the team.'},
  {id:'milestone',project:'campus',title:'First draft milestone',date:'2026-12-04',start:'11:00',end:'11:30',kind:'deadline',location:'',note:'Share a draft for team feedback.'}
 ]}),
 actions:{save(event){const index=this.events.findIndex(e=>e.id===event.id);if(index>=0)this.events[index]={...event};else this.events.push({...event,id:crypto.randomUUID()})},remove(id){this.events=this.events.filter(e=>e.id!==id)},addPlannedTaskEvents(planned){this.events=[...this.events.filter(e=>!e.id.startsWith('ai-task-')||e.project!==planned.project),...planned.events]}}
})
