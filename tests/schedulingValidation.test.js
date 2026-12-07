import test from 'node:test'
import assert from 'node:assert/strict'
import { validateAndRepairPlan } from '../server/planValidator.js'
import { planTaskEvents } from '../src/stores/planner.js'
import {
  computePlannedCompletionFromSessions,
  computeTaskSessionSummary,
  detectMemberScheduleConflicts,
  reconcileProposedSessions
} from '../src/utils/taskCalendarSync.js'
import { suggestMissingAllocations } from '../src/stores/allocation.js'

test('1. AI-generated work sessions never exceed official deadline and planned completion is clamped', () => {
  const result = validateAndRepairPlan({
    today: '2026-12-06',
    projectDeadline: '2026-12-08',
    members: [{ id: 'u1', name: 'May', role: 'member' }],
    tasks: [
      {
        id: 't1',
        title: 'Finalize report',
        owner: 'May',
        due: '2026-12-08',
        officialDeadline: '2026-12-08',
        targetDate: '2026-12-12',
        estimatedHours: 2,
        effort: '2h',
        suggestedSessions: [
          { date: '2026-12-09', start: '09:00', end: '11:00' },
          { date: '2026-12-12', start: '14:00', end: '16:00' }
        ]
      }
    ]
  })

  const task = result.tasks[0]
  assert.equal(task.officialDeadline, '2026-12-08')
  assert.ok(task.targetDate <= '2026-12-08', `Expected targetDate <= 2026-12-08, got ${task.targetDate}`)
  assert.ok(task.suggestedSessions.length > 0, 'Should reschedule feasible session before deadline')
  for (const sess of task.suggestedSessions) {
    assert.ok(sess.date <= '2026-12-08', `Session ${sess.date} exceeded official deadline 2026-12-08`)
  }
  assert.equal(task.scheduledHours, 2)
})

test('2. Total AI scheduled duration matches estimated effort (2h task never gets 8h of sessions)', () => {
  const result = validateAndRepairPlan({
    today: '2026-12-05',
    projectDeadline: '2026-12-08',
    members: [{ id: 'u1', name: 'May', role: 'member' }],
    tasks: [
      {
        id: 't2',
        title: 'Design slides',
        owner: 'May',
        due: '2026-12-08',
        officialDeadline: '2026-12-08',
        estimatedHours: 2,
        effort: '2h',
        suggestedSessions: [
          { date: '2026-12-05', start: '09:00', end: '11:00' },
          { date: '2026-12-06', start: '09:00', end: '11:00' },
          { date: '2026-12-07', start: '09:00', end: '11:00' },
          { date: '2026-12-08', start: '09:00', end: '11:00' }
        ]
      }
    ]
  })

  const task = result.tasks[0]
  assert.equal(task.estimatedHours, 2)
  assert.equal(task.scheduledHours, 2, `Expected 2h scheduled, got ${task.scheduledHours}h`)
  assert.equal(task.suggestedSessions.length, 1)
})

test('3. Insufficient availability before deadline flags task at risk with alternatives instead of scheduling past deadline', () => {
  const result = validateAndRepairPlan({
    today: '2026-12-07',
    projectDeadline: '2026-12-08',
    members: [{ id: 'u1', name: 'May', role: 'member' }],
    availability: [
      { member: 'May', userId: 'u1', date: '2026-12-07', start: '00:00', end: '23:59', kind: 'busy' },
      { member: 'May', userId: 'u1', date: '2026-12-08', start: '00:00', end: '23:59', kind: 'busy' }
    ],
    tasks: [
      {
        id: 't3',
        title: 'Urgent architecture doc',
        owner: 'May',
        due: '2026-12-08',
        officialDeadline: '2026-12-08',
        estimatedHours: 3,
        effort: '3h',
        suggestedSessions: [
          { date: '2026-12-09', start: '10:00', end: '13:00' }
        ]
      }
    ]
  })

  const task = result.tasks[0]
  assert.equal(task.suggestedSessions.length, 0, 'Must not schedule sessions past 2026-12-08')
  assert.equal(task.scheduledHours, 0)
  assert.equal(task.unscheduledHours, 3)
  assert.match(task.schedulingRisk, /lacks 3h/i)
  assert.match(task.schedulingRisk, /reassigning|freeing availability|adjusting scope/i)
  assert.ok(result.warnings.some((w) => w.code === 'INSUFFICIENT_WORKING_HOURS'))
})

test('4. planTaskEvents never silently schedules AI blocks past an expired official deadline', () => {
  const { planned: blocks } = planTaskEvents({
    projectId: 'p1',
    today: '2026-12-09',
    now: new Date('2026-12-09T01:00:00Z').getTime(),
    timeZone: 'Asia/Kuala_Lumpur',
    members: [{ id: 'u1', name: 'May' }],
    tasks: [
      { id: 't4', title: 'Late task', owner: 'May', assigneeId: 'u1', due: '2026-12-08', estimatedHours: 2 }
    ]
  })
  assert.equal(blocks.length, 0)
})

test('5. reconcileProposedSessions rejects past-deadline AI sessions, duplicate/overlapping assignee slots, and effort overruns', () => {
  const tasks = [
    { id: 't5', title: 'Write summary', owner: 'May', assigneeId: 'u1', due: '2026-12-08', estimatedHours: 2 }
  ]
  const members = [{ id: 'u1', name: 'May' }]
  const rec = reconcileProposedSessions({
    existingEvents: [],
    targetTaskIds: ['t5'],
    tasks,
    members,
    today: '2026-12-06',
    enforceEffortCap: true,
    proposedSessions: [
      { id: 's1', project: 'p1', title: 'Write summary', date: '2026-12-07', start: '09:00', end: '11:00', kind: 'team-tasks', owner: 'May', assigneeId: 'u1', sourceTaskId: 't5' },
      // Overlapping duplicate for same assignee
      { id: 's2', project: 'p1', title: 'Write summary', date: '2026-12-07', start: '10:00', end: '12:00', kind: 'team-tasks', owner: 'May', assigneeId: 'u1', sourceTaskId: 't5' },
      // Excess session beyond 2h estimate
      { id: 's3', project: 'p1', title: 'Write summary', date: '2026-12-08', start: '09:00', end: '11:00', kind: 'team-tasks', owner: 'May', assigneeId: 'u1', sourceTaskId: 't5' },
      // Past official deadline (9 Dec > 8 Dec)
      { id: 's4', project: 'p1', title: 'Write summary', date: '2026-12-09', start: '09:00', end: '11:00', kind: 'team-tasks', owner: 'May', assigneeId: 'u1', sourceTaskId: 't5' }
    ]
  })

  assert.equal(rec.toAdd.length, 1)
  assert.equal(rec.toAdd[0].id, 's1')
  assert.equal(rec.rejectedConflicts.length, 3)
  assert.ok(rec.rejectedConflicts.some((r) => r.conflicts.some((c) => c.type === 'same_task_overlap')))
  assert.ok(rec.rejectedConflicts.some((r) => r.conflicts.some((c) => c.type === 'exceeds_effort_estimate')))
  assert.ok(rec.rejectedConflicts.some((r) => r.conflicts.some((c) => c.type === 'past_deadline')))
})

test('6. Planned completion recalculates when sessions change and manual past-deadline scheduling warns clearly', () => {
  const before = computePlannedCompletionFromSessions(
    [{ date: '2026-12-06', start: '09:00', end: '11:00' }],
    { officialDeadline: '2026-12-08' }
  )
  assert.equal(before.plannedCompletionDate, '2026-12-06')
  assert.equal(before.exceedsOfficialDeadline, false)

  // User manually drags session to 10 Dec (beyond 8 Dec official deadline)
  const after = computePlannedCompletionFromSessions(
    [{ date: '2026-12-10', start: '09:00', end: '11:00' }],
    { officialDeadline: '2026-12-08' }
  )
  assert.equal(after.plannedCompletionDate, '2026-12-10')
  assert.equal(after.exceedsOfficialDeadline, true)
  assert.equal(after.sessionsAfterDeadline.length, 1)

  const conflict = detectMemberScheduleConflicts({
    candidate: {
      date: '2026-12-10',
      start: '09:00',
      end: '11:00',
      owner: 'May',
      sourceTaskId: 't6',
      officialDeadline: '2026-12-08'
    },
    tasks: [{ id: 't6', title: 'Draft', owner: 'May', due: '2026-12-08' }],
    members: [{ id: 'u1', name: 'May' }]
  })
  assert.equal(conflict.pastDeadline, true)
  assert.ok(conflict.conflicts.some((c) => c.type === 'past_deadline' && c.severity === 'warning'))
})

test('7. suggestMissingAllocations clamps candidate slot date to official deadline', () => {
  const tasks = [
    {
      id: 't7',
      title: 'Check slides',
      owner: 'May',
      due: '2026-12-08',
      officialDeadline: '2026-12-08',
      targetDate: '2026-12-12',
      allocatedDate: '2026-12-12',
      effort: '2h'
    }
  ]
  suggestMissingAllocations(tasks, [], [{ id: 'u1', name: 'May' }])
  if (tasks[0].allocatedDate) {
    assert.ok(tasks[0].allocatedDate <= '2026-12-08', `Expected allocatedDate <= 2026-12-08, got ${tasks[0].allocatedDate}`)
  }
})

test('8. Chronological session labels automatically renumber when sessions are added, removed, or rescheduled', () => {
  const task = { id: 't8', project: 'p1', title: 'Build API', owner: 'May', due: '2026-12-12', estimatedHours: 6 }
  const members = [{ id: 'u1', name: 'May' }]

  // Unsorted input -> chronological Session 1 of 3, 2 of 3, 3 of 3
  const three = computeTaskSessionSummary(task, [
    { id: 'e3', project: 'p1', title: 'Build API', date: '2026-12-11', start: '14:00', end: '16:00', kind: 'team-tasks', sourceTaskId: 't8' },
    { id: 'e1', project: 'p1', title: 'Build API', date: '2026-12-09', start: '09:00', end: '11:00', kind: 'team-tasks', sourceTaskId: 't8' },
    { id: 'e2', project: 'p1', title: 'Build API', date: '2026-12-10', start: '10:00', end: '12:00', kind: 'team-tasks', sourceTaskId: 't8' }
  ], members, 'p1', [task])

  assert.deepEqual(three.sessions.map((s) => [s.eventId, s.sessionLabel]), [
    ['e1', 'Session 1 of 3'],
    ['e2', 'Session 2 of 3'],
    ['e3', 'Session 3 of 3']
  ])
  assert.equal(three.scheduledHours, 6)

  // Reschedule e3 earlier than e1 and remove e2 -> automatically renumbers to 1 of 2 and 2 of 2
  const updated = computeTaskSessionSummary(task, [
    { id: 'e3', project: 'p1', title: 'Build API', date: '2026-12-08', start: '14:00', end: '16:00', kind: 'team-tasks', sourceTaskId: 't8' },
    { id: 'e1', project: 'p1', title: 'Build API', date: '2026-12-09', start: '09:00', end: '11:00', kind: 'team-tasks', sourceTaskId: 't8' }
  ], members, 'p1', [task])

  assert.deepEqual(updated.sessions.map((s) => [s.eventId, s.sessionLabel]), [
    ['e3', 'Session 1 of 2'],
    ['e1', 'Session 2 of 2']
  ])
  assert.equal(updated.scheduledHours, 4)
})
