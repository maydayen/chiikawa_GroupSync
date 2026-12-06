import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { useAvailabilityStore } from '../src/stores/availability.js'
import { useMeetingsStore } from '../src/stores/meetings.js'

// The stores use isDemoMode (no Supabase env in tests), so actions run locally.

test('availability store saves and removes entries in demo mode', () => {
  setActivePinia(createPinia())
  const store = useAvailabilityStore()
  const before = store.rows.length
  store.save({ id: null, project: 'p1', userId: 'u1', date: '2026-12-04', start: '14:00', end: '16:00', kind: 'busy', note: 'Class' })
  assert.equal(store.rows.length, before + 1)
  const added = store.rows.at(-1)
  assert.equal(added.kind, 'busy')
  assert.equal(added.start, '14:00')

  store.remove(added.id)
  assert.equal(store.rows.length, before)
})

test('availability mine getter filters by project and user', () => {
  setActivePinia(createPinia())
  const store = useAvailabilityStore()
  store.save({ id: null, project: 'p1', userId: 'u1', date: '2026-12-04', start: '09:00', end: '10:00', kind: 'available', note: '' })
  store.save({ id: null, project: 'p1', userId: 'u2', date: '2026-12-04', start: '11:00', end: '12:00', kind: 'busy', note: '' })
  const mine = store.mine('p1', 'u1')
  assert.equal(mine.length, 1)
  assert.equal(mine[0].kind, 'available')
})

test('meetings propose seeds pending responses and confirm/reject updates them', async () => {
  setActivePinia(createPinia())
  const meetings = useMeetingsStore()
  const { useProjectStore } = await import('../src/stores/project.js')
  const project = useProjectStore()
  // Seed team members so the proposal can fan out responses to attendees.
  project.members = [
    { id: 'u1', name: 'You', initials: 'YL', color: '#25316D' },
    { id: 'u2', name: 'Amelia', initials: 'AT', color: '#A78BFA' },
    { id: 'u3', name: 'Marcus', initials: 'ML', color: '#34D399' }
  ]
  const meeting = await meetings.propose({ project: 'campus', title: 'Sprint planning', date: '2026-12-05', start: '14:00', end: '15:00' })
  assert.equal(meeting.status, 'proposed')
  const responses = meetings.responsesFor(meeting.id)
  assert.ok(responses.length >= 1)
  assert.ok(responses.every((r) => r.response === 'pending'))

  await meetings.respond(meeting.id, 'confirmed')
  const mine = meetings.responses.find((r) => r.meetingId === meeting.id && r.userId === 'You')
  assert.ok(mine, 'a response row exists for the acting user')
  assert.equal(mine.response, 'confirmed')

  await meetings.markAttendance(meeting.id, mine.userId, true)
  assert.equal(mine.attended, true)
})

test('meeting cancel sets cancelled status', async () => {
  setActivePinia(createPinia())
  const meetings = useMeetingsStore()
  const meeting = await meetings.propose({ project: 'campus', title: 'Quick sync', date: '2026-12-06', start: '10:00', end: '11:00' })
  await meetings.cancel(meeting.id)
  assert.equal(meetings.meetings.find((m) => m.id === meeting.id).status, 'cancelled')
})
