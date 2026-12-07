import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computed, ref } from 'vue'
import { useTeamAvailability } from '../src/features/meetings/useTeamAvailability.js'

function setup() {
  const rows = ref([
    { userId: 'a', date: '2026-12-01', start: '09:00', end: '12:00', kind: 'busy', note: 'Class' },
    { userId: 'a', date: '2026-12-01', start: '14:00', end: '18:00', kind: 'available', note: 'Free pm' },
    { userId: 'b', date: '2026-12-01', start: '13:00', end: '17:00', kind: 'busy', note: 'Job' },
    { userId: 'c', date: '2026-12-01', start: '14:00', end: '16:00', kind: 'available', note: '' }
  ])
  const events = ref([
    { date: '2026-12-01', start: '10:00', end: '11:00', kind: 'team' },
    { date: '2026-12-01', start: '11:00', end: '11:30', kind: 'busy' }
  ])
  const members = ref([
    { id: 'a', name: 'Amelia', initials: 'AT' },
    { id: 'b', name: 'Marcus', initials: 'ML' },
    { id: 'c', name: 'Sarah', initials: 'SK' }
  ])
  return useTeamAvailability(rows, events, members)
}

test('memberHourState classifies busy/available/none per hour', () => {
  const t = setup()
  assert.equal(t.memberHourState('a', '2026-12-01', 9), 'busy')   // 09:00-12:00 busy
  assert.equal(t.memberHourState('a', '2026-12-01', 12), 'none')  // gap
  assert.equal(t.memberHourState('a', '2026-12-01', 14), 'available')
  assert.equal(t.memberHourState('a', '2026-12-01', 18), 'none')  // after end
  assert.equal(t.memberHourState('b', '2026-12-01', 15), 'busy')
  assert.equal(t.memberHourState('c', '2026-12-01', 9), 'none')
})

test('freeMembers excludes busy members and calendar-busy hours', () => {
  const t = setup()
  // 9:00 — Amelia busy (class); calendar event 10-11 doesn't affect 9
  assert.deepEqual(t.freeMembers('2026-12-01', 9).map(m => m.id), ['b', 'c'])
  // 10:00 — Amelia busy + calendar event covers everyone
  assert.deepEqual(t.freeMembers('2026-12-01', 10), [])
  // 14:00 — Amelia available, Sarah available, Marcus busy
  assert.deepEqual(t.freeMembers('2026-12-01', 14).map(m => m.id), ['a', 'c'])
})

test('hasExplicitFree detects explicit availability', () => {
  const t = setup()
  assert.equal(t.hasExplicitFree('2026-12-01', '14:00', '15:00'), true)
  assert.equal(t.hasExplicitFree('2026-12-01', '09:00', '10:00'), false)
})

test('daySummary lists entries or Free all day', () => {
  const t = setup()
  assert.equal(t.daySummary('a', '2026-12-01'), 'Busy 09:00–12:00 (Class), Free 14:00–18:00 (Free pm)')
  assert.equal(t.daySummary('b', '2026-12-02'), 'Free all day')
})

test('personal events only mark their creator busy, not teammates', () => {
  const rows = ref([])
  const events = ref([
    { date: '2026-12-02', start: '09:00', end: '10:00', kind: 'personal', createdById: 'a', owner: 'Amelia' }
  ])
  const members = ref([
    { id: 'a', name: 'Amelia', initials: 'AT' },
    { id: 'b', name: 'Marcus', initials: 'ML' },
    { id: 'c', name: 'Sarah', initials: 'SK' }
  ])
  const t = useTeamAvailability(rows, events, members)
  assert.deepEqual(t.freeMembers('2026-12-02', 9).map(m => m.id), ['b', 'c'])
})
