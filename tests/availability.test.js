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

test('meetings propose directly schedules an active confirmed meeting with attendees (no RSVP)', async () => {
  setActivePinia(createPinia())
  const meetings = useMeetingsStore()
  const meeting = await meetings.propose({
    project: 'campus',
    title: 'Sprint planning',
    date: '2026-12-05',
    start: '14:00',
    end: '15:00',
    attendees: ['You', 'Amelia', 'Marcus'],
    organizerName: 'You'
  })
  // Direct scheduling: the meeting is immediately active — no pending state,
  // and no RSVP rows are seeded on anyone's behalf.
  assert.equal(meeting.status, 'confirmed')
  assert.deepEqual([...meeting.attendees].sort(), ['Amelia', 'Marcus', 'You'])
  assert.equal(meetings.responsesFor(meeting.id).length, 0)

  // Rescheduling keeps the meeting active and preserves attendees.
  await meetings.reschedule(meeting.id, '2026-12-06', '10:00')
  const rescheduled = meetings.meetings.find((m) => m.id === meeting.id)
  assert.equal(rescheduled.status, 'confirmed')
  assert.equal(rescheduled.date, '2026-12-06')
  assert.equal(rescheduled.start, '10:00')
  assert.deepEqual([...rescheduled.attendees].sort(), ['Amelia', 'Marcus', 'You'])

  // Cancelling still works and cancelled meetings are not reactivated.
  await meetings.cancel(meeting.id)
  assert.equal(meetings.meetings.find((m) => m.id === meeting.id).status, 'cancelled')
  await meetings.reschedule(meeting.id, '2026-12-07', '09:00')
  assert.equal(meetings.meetings.find((m) => m.id === meeting.id).status, 'cancelled')
})

test('meeting cancel sets cancelled status', async () => {
  setActivePinia(createPinia())
  const meetings = useMeetingsStore()
  const meeting = await meetings.propose({ project: 'campus', title: 'Quick sync', date: '2026-12-06', start: '10:00', end: '11:00' })
  await meetings.cancel(meeting.id)
  assert.equal(meetings.meetings.find((m) => m.id === meeting.id).status, 'cancelled')
})
