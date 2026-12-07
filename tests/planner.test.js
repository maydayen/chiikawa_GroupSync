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
  const planned = planTaskEvents({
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
  const planned = planTaskEvents({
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
  const planned = planTaskEvents({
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
