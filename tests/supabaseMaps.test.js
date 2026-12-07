import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  statusToDb, statusFromDb, priorityToDb, priorityFromDb,
  normalizeEmail, colorForUser, initialsFor,
  taskToDb, taskFromDb, expenseToDb, expenseFromDb, eventToDb, eventFromDb
} from '../src/stores/supabaseMaps.js'

test('status mapping round-trips all four labels', () => {
  for (const label of ['To do', 'In progress', 'Review', 'Done']) {
    assert.equal(statusFromDb(statusToDb(label)), label)
  }
})

test('unknown status falls back safely', () => {
  assert.equal(statusToDb('Whatever'), 'todo')
  assert.equal(statusFromDb('whatever'), 'To do')
})

test('priority mapping round-trips', () => {
  for (const label of ['Low', 'Medium', 'High']) {
    assert.equal(priorityFromDb(priorityToDb(label)), label)
  }
  assert.equal(priorityToDb('Urgent'), 'medium')
})

test('normalizeEmail lowercases and validates', () => {
  assert.equal(normalizeEmail('  Team.Mate@Gmail.COM '), 'team.mate@gmail.com')
  assert.equal(normalizeEmail('not-an-email'), null)
  assert.equal(normalizeEmail(''), null)
})

test('colorForUser is deterministic and in palette', () => {
  const a = colorForUser('uuid-1')
  assert.equal(a, colorForUser('uuid-1'))
  assert.notEqual(a, colorForUser('uuid-2'))
  assert.match(a, /^#[0-9a-f]{6}$/)
})

test('initialsFor builds standardized two-letter initials (shared getInitials)', () => {
  // Multi-word names: first letter of first word + first letter of last word
  assert.equal(initialsFor('Amelia Tan'), 'AT')
  assert.equal(initialsFor('Jun wei'), 'JW')
  assert.equal(initialsFor('May Yan'), 'MY')
  assert.equal(initialsFor('JS Chew'), 'JC')
  assert.equal(initialsFor('Toh SheeThong'), 'TS')
  // Single-word: first two characters (camelCase words split internally)
  assert.equal(initialsFor('cher'), 'CH')
  assert.equal(initialsFor('Amelia'), 'AM')
  assert.equal(initialsFor('SheeThong'), 'ST')
  // Emails: local part, separators as word boundaries
  assert.equal(initialsFor('mayyanlee3004@gmail.com'), 'MA')
  assert.equal(initialsFor('john.doe@x.com'), 'JD')
  // Empty/unknown: fallback
  assert.equal(initialsFor(''), '?')
})

test('taskToDb maps owner name to member id and enums', () => {
  const db = taskToDb(
    { title: ' Draft report ', owner: 'Amelia', due: '2026-12-04', status: 'In progress', priority: 'High' },
    { Amelia: 'uuid-a' }
  )
  assert.deepEqual(db, {
    title: 'Draft report',
    assignee_id: 'uuid-a',
    due_date: '2026-12-04',
    status: 'in_progress',
    priority: 'high'
  })
})

test('taskFromDb falls back to Unassigned for unknown members', () => {
  const ui = taskFromDb(
    { id: 't1', project_id: 'p1', title: 'Review', assignee_id: 'gone', due_date: null, status: 'done', priority: 'low' },
    {}
  )
  assert.equal(ui.owner, 'Unassigned')
  assert.equal(ui.status, 'Done')
  assert.equal(ui.due, '')
})

test('expenseFromDb maps paid_by to member name', () => {
  const ui = expenseFromDb(
    { id: 'e1', project_id: 'p1', description: 'Printing', paid_by: 'uuid-a', amount: '32.5', spent_on: '2026-11-29' },
    { 'uuid-a': { name: 'Marcus' } }
  )
  assert.equal(ui.owner, 'Marcus')
  assert.equal(ui.amount, 32.5)
})

test('expenseToDb resolves member id case-insensitively and falls back to signed-in user id', () => {
  assert.deepEqual(
    expenseToDb({ name: ' Lab supplies ', owner: 'marcus', amount: 18.456, date: '2026-12-06' }, { Marcus: 'uuid-m' }, 'uuid-auth'),
    { description: 'Lab supplies', paid_by: 'uuid-m', amount: 18.46, spent_on: '2026-12-06', category: 'Other' }
  )
  assert.deepEqual(
    expenseToDb({ name: 'Snacks', owner: 'You', amount: 12, date: '2026-12-06' }, { Thomas: 'uuid-t' }, 'uuid-auth'),
    { description: 'Snacks', paid_by: 'uuid-auth', amount: 12, spent_on: '2026-12-06', category: 'Other' }
  )
})

test('eventFromDb maps snake_case row to UI event', () => {
  const ui = eventFromDb({
    id: 'ev1', project_id: 'p1', title: 'Check-in', date: '2026-12-01',
    start_time: '09:00', end_time: '10:00', kind: 'team', location: 'Library', note: ''
  })
  assert.equal(ui.start, '09:00')
  assert.equal(ui.project, 'p1')
})

test('eventToDb persists valid created_by UUID and round-trips createdById for personal events', () => {
  const creatorId = '11111111-2222-3333-4444-555555555555'
  const db = eventToDb({
    title: 'Solo study',
    date: '2026-12-15',
    start: '09:00',
    end: '10:00',
    kind: 'personal',
    createdById: creatorId
  })
  assert.equal(db.kind, 'focus')
  assert.equal(db.created_by, creatorId)

  const ui = eventFromDb({
    id: 'ev-p1',
    project_id: 'p1',
    ...db
  })
  assert.equal(ui.kind, 'personal')
  assert.equal(ui.createdById, creatorId)

  const nonUuidDb = eventToDb({
    title: 'Demo solo',
    date: '2026-12-15',
    start: '09:00',
    end: '10:00',
    kind: 'personal',
    createdById: 'demo-user'
  })
  assert.equal('created_by' in nonUuidDb, false)
})
