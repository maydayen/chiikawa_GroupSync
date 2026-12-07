import test from 'node:test'
import assert from 'node:assert/strict'
import { effortHours, planTaskEvents } from '../src/stores/planner.js'

test('effort parses hours and day estimates with a sane fallback', () => {
  assert.equal(effortHours('2h'), 2)
  assert.equal(effortHours('1d'), 6)
  assert.equal(effortHours('3.5h'), 3.5)
  assert.equal(effortHours(''), 2)
  assert.equal(effortHours('nonsense'), 2)
})

test('plans work blocks before the deadline avoiding busy calendar slots', () => {
  const events = [{ id: 'busy', project: 'campus', title: 'Class', date: '2026-12-02', start: '09:00', end: '11:00' }]
  const { planned, atRiskTasks } = planTaskEvents({
    tasks: [{ id: 't1', title: 'Write report', owner: 'You', due: '2026-12-03', effort: '3h' }],
    projectId: 'campus',
    events,
    today: '2026-12-01', now: Date.parse('2026-12-01T00:00:00Z')
  })
  // 3h -> one 2h block + one 1h block on Dec 1 (free) or Dec 2 after the busy slot
  assert.equal(planned.reduce((sum, e) => sum + (Number(e.end.slice(0, 2)) * 60 + Number(e.end.slice(3))) - (Number(e.start.slice(0, 2)) * 60 + Number(e.start.slice(3))), 0), 180)
  assert.ok(planned.every(e => e.date <= '2026-12-03'))
  assert.ok(planned.every(e => e.kind === 'team-tasks'))
  // no overlap with the busy 09:00-11:00 class on Dec 2
  const onBusyDay = planned.filter(e => e.date === '2026-12-02')
  assert.ok(onBusyDay.every(e => e.start >= '11:00' || e.end <= '09:00'))
})

test('blocks cap at two hours and spill across multiple days when full', () => {
  // Two 6h tasks due the same day: schedule is full Dec 1-2, so blocks spill backward/forward within the window
  const { planned, atRiskTasks } = planTaskEvents({
    tasks: [{ id: 'a', title: 'Big one', owner: 'You', due: '2026-12-02', effort: '1d' }],
    projectId: 'campus',
    events: [],
    today: '2026-12-01', now: Date.parse('2026-12-01T00:00:00Z')
  })
  const total = planned.reduce((sum, e) => sum + (Number(e.end.slice(0, 2)) * 60 + Number(e.end.slice(3))) - (Number(e.start.slice(0, 2)) * 60 + Number(e.start.slice(3))), 0)
  assert.equal(total, 360)
  assert.ok(planned.every(e => (Number(e.end.slice(0, 2)) * 60 + Number(e.end.slice(3))) - (Number(e.start.slice(0, 2)) * 60 + Number(e.start.slice(3))) <= 120))
  assert.ok(planned.every(e => e.date >= '2026-11-26' && e.date <= '2026-12-02'))
})

test('regenerating a distribution replaces previous AI blocks only', () => {
  const store = {
    events: [
      { id: 'manual-1', project: 'campus', title: 'Manual event', date: '2026-12-01', start: '09:00', end: '10:00' },
      { id: 'ai-task-campus-0-old', project: 'campus', title: 'Old AI block', date: '2026-12-01', start: '12:00', end: '13:00' },
      { id: 'ai-task-studio-0-old', project: 'studio', title: 'Other project AI block', date: '2026-12-01', start: '14:00', end: '15:00' }
    ],
    addPlannedTaskEvents({ project, events: planned }) {
      this.events = [...this.events.filter(e => !e.id.startsWith('ai-task-') || e.project !== project), ...planned]
    }
  }
  const { planned, atRiskTasks } = planTaskEvents({
    tasks: [{ id: 'x', title: 'New block', owner: 'You', due: '2026-12-01', effort: '1h' }],
    projectId: 'campus',
    events: store.events.filter(e => e.project === 'campus' && !e.id.startsWith('ai-task-')),
    today: '2026-12-01', now: Date.parse('2026-12-01T00:00:00Z')
  })
  store.addPlannedTaskEvents({ project: 'campus', events: planned })
  assert.ok(store.events.some(e => e.id === 'manual-1'))
  assert.ok(store.events.some(e => e.project === 'studio' && e.id.startsWith('ai-task-')))
  assert.ok(!store.events.some(e => e.title === 'Old AI block'))
  assert.ok(store.events.some(e => e.title === 'New block'))
})

test('planTaskEvents flags at-risk tasks whose effort cannot fit before the deadline', () => {
  // 12h task due tomorrow with a 4h/day cap: only ~6h fits (today 2h after 20:15 cutoff + full day 9:00-18:00 is 9h window but blocks start after now)
  const today = '2026-12-07'
  const { planned, atRiskTasks } = planTaskEvents({
    tasks: [
      { id: 'big', title: 'Big effort', estimatedHours: 40, owner: 'May', due: '2026-12-09' },
      { id: 'past', title: 'Past task', estimatedHours: 2, owner: 'May', due: '2026-12-01' },
      { id: 'fits', title: 'Fits fine', estimatedHours: 2, owner: 'May', due: '2026-12-20' }
    ],
    projectId: 'p-risk',
    events: [],
    members: [{ id: 'u1', name: 'May' }],
    today,
    now: Date.parse('2026-12-07T20:15:00Z'),
    timeZone: 'UTC'
  })

  // Partially schedulable task keeps the sessions that DO fit before the deadline
  const bigSessions = planned.filter((e) => e.sourceTaskId === 'big')
  assert.ok(bigSessions.length > 0, 'partially schedulable task should keep feasible sessions')
  assert.ok(bigSessions.every((e) => e.date <= '2026-12-09'), 'no session may fall after the deadline')
  const bigRisk = atRiskTasks.find((r) => r.taskId === 'big')
  assert.ok(bigRisk, 'under-scheduled task must be flagged at-risk')
  assert.match(bigRisk.reason, /Insufficient availability before official deadline/)

  // Deadline entirely in the past: nothing scheduled, task flagged
  assert.ok(!planned.some((e) => e.sourceTaskId === 'past'), 'no sessions past an expired deadline')
  const pastRisk = atRiskTasks.find((r) => r.taskId === 'past')
  assert.ok(pastRisk, 'expired-deadline task must be flagged at-risk')
  assert.match(pastRisk.reason, /already passed/)

  // Fully schedulable task is not flagged
  assert.ok(!atRiskTasks.some((r) => r.taskId === 'fits'))
  // No duplicate or overlapping sessions for the same task
  assert.equal(computeNonOverlappingMinutes(bigSessions), bigSessions.reduce((sum, e) => sum + (Date.parse(`2000-01-01T${e.end}Z`) - Date.parse(`2000-01-01T${e.start}Z`)) / 60000, 0))
})

function computeNonOverlappingMinutes(sessions) {
  const byDate = new Map()
  for (const s of sessions) {
    if (!byDate.has(s.date)) byDate.set(s.date, [])
    byDate.get(s.date).push([s.start, s.end])
  }
  let total = 0
  for (const list of byDate.values()) {
    list.sort((a, b) => a[0].localeCompare(b[0]))
    let [cs, ce] = list[0]
    for (let i = 1; i < list.length; i++) {
      if (list[i][0] <= ce) ce = ce < list[i][1] ? list[i][1] : ce
      else { total += Date.parse(`2000-01-01T${ce}Z`) - Date.parse(`2000-01-01T${cs}Z`); cs = list[i][0]; ce = list[i][1] }
    }
    total += Date.parse(`2000-01-01T${ce}Z`) - Date.parse(`2000-01-01T${cs}Z`)
  }
  return total / 60000
}
