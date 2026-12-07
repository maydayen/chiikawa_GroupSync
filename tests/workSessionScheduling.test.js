import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createPinia, setActivePinia } from 'pinia'
import { planTaskEvents } from '../src/stores/planner.js'
import { taskScheduledHours, clashesWithEvents, suggestMissingAllocations } from '../src/stores/allocation.js'
import {
  computeNonOverlappingMinutes,
  computeTaskSessionSummary,
  detectMemberScheduleConflicts,
  reconcileProposedSessions,
  detectDuplicateTaskEvents
} from '../src/utils/taskCalendarSync.js'
import { useProjectStore } from '../src/stores/project.js'
import { useCalendarStore } from '../src/stores/calendar.js'

const MEMBERS = [
  { id: 'u-may', name: 'May Yan', email: 'may@example.edu', initials: 'MY', color: '#5c79a4' },
  { id: 'u-toh', name: 'Toh Shee Thong', email: 'toh@example.edu', initials: 'TS', color: '#9a85b6' },
  { id: 'u-jun', name: 'Jun Wei', email: 'jun@example.edu', initials: 'JW', color: '#629a91' }
]

test('1. A 4-hour task divides into two non-overlapping 2-hour sessions and partial existing sessions are respected', () => {
  const task = {
    id: 'task-setup',
    title: 'Project Setup and Initial Architecture',
    owner: 'Jun Wei',
    assigneeId: 'u-jun',
    due: '2026-12-15',
    effort: '4h',
    estimatedHours: 4
  }
  const { planned, atRiskTasks } = planTaskEvents({
    tasks: [task],
    projectId: 'proj-1',
    events: [],
    members: MEMBERS,
    today: '2026-12-10',
    now: Date.parse('2026-12-10T00:00:00Z')
  })

  assert.equal(planned.length, 2, '4h task with 2h max block should split into two 2h sessions')
  assert.equal(computeNonOverlappingMinutes(planned), 240)
  assert.ok(planned.every((e) => e.sourceTaskId === 'task-setup' && e.kind === 'team-tasks'))
  assert.ok(planned.every((e) => e.date <= '2026-12-15'))

  // Ensure the two generated sessions do NOT overlap
  const check = detectMemberScheduleConflicts({
    candidate: planned[1],
    projectEvents: [planned[0]],
    tasks: [task],
    members: MEMBERS
  })
  assert.equal(check.hasConflict, false)

  // If 2h is already scheduled, re-running planner only schedules the remaining 2h (not another 4h)
  const { planned: topUp } = planTaskEvents({
    tasks: [task],
    projectId: 'proj-1',
    events: [planned[0]],
    members: MEMBERS,
    today: '2026-12-10',
    now: Date.parse('2026-12-10T00:00:00Z')
  })
  assert.equal(topUp.length, 1)
  assert.equal(computeNonOverlappingMinutes([planned[0], ...topUp]), 240)
})

test('2. Different team members can work simultaneously while same-member overlaps and busy availability are blocked', () => {
  const tasks = [
    { id: 't-jun', title: 'Backend API', owner: 'Jun Wei', assigneeId: 'u-jun', due: '2026-12-12', effort: '2h' },
    { id: 't-may', title: 'UI Design', owner: 'May Yan', assigneeId: 'u-may', due: '2026-12-12', effort: '2h' }
  ]
  const availability = [
    { user_id: 'u-jun', date: '2026-12-10', start_time: '09:00', end_time: '11:00', kind: 'busy', note: 'Lecture' }
  ]
  const { planned, atRiskTasks } = planTaskEvents({
    tasks,
    projectId: 'proj-1',
    events: [],
    members: MEMBERS,
    availability,
    today: '2026-12-10',
    now: Date.parse('2026-12-10T00:00:00Z')
  })

  const junBlock = planned.find((e) => e.sourceTaskId === 't-jun')
  const mayBlock = planned.find((e) => e.sourceTaskId === 't-may')
  assert.ok(junBlock && mayBlock)
  // Jun avoids his 09:00-11:00 busy lecture -> starts at 11:00
  assert.equal(junBlock.start, '11:00')
  assert.equal(junBlock.end, '13:00')
  // May is free at 09:00-11:00 -> works simultaneously during Jun's lecture / unaffected by Jun
  assert.equal(mayBlock.start, '09:00')
  assert.equal(mayBlock.end, '11:00')

  // Parallel work at the exact same time by TWO DIFFERENT members has ZERO conflict
  const parallelCheck = detectMemberScheduleConflicts({
    candidate: { date: '2026-12-10', start: '11:00', end: '13:00', owner: 'May Yan', assigneeId: 'u-may', sourceTaskId: 't-may' },
    projectEvents: [junBlock],
    tasks,
    members: MEMBERS,
    availabilityRows: availability
  })
  assert.equal(parallelCheck.hasConflict, false)

  // Overlapping work for the SAME member (different task) IS caught
  const sameMemberCheck = detectMemberScheduleConflicts({
    candidate: { date: '2026-12-10', start: '12:00', end: '14:00', owner: 'Jun Wei', assigneeId: 'u-jun', sourceTaskId: 't-other' },
    projectEvents: [junBlock],
    tasks,
    members: MEMBERS,
    availabilityRows: availability
  })
  assert.equal(sameMemberCheck.hasConflict, true)
  assert.equal(sameMemberCheck.hasMemberOverlap, true)

  // Overlapping work for the SAME task IS caught
  const sameTaskCheck = detectMemberScheduleConflicts({
    candidate: { date: '2026-12-10', start: '11:30', end: '13:30', owner: 'Jun Wei', assigneeId: 'u-jun', sourceTaskId: 't-jun' },
    projectEvents: [junBlock],
    tasks,
    members: MEMBERS
  })
  assert.equal(sameTaskCheck.hasSameTaskOverlap, true)

  // Team meeting blocks EVERY member
  const teamMeeting = { id: 'm1', date: '2026-12-10', start: '14:00', end: '15:00', kind: 'team', title: 'Sprint Review' }
  const meetingClash = detectMemberScheduleConflicts({
    candidate: { date: '2026-12-10', start: '14:30', end: '16:00', owner: 'May Yan', assigneeId: 'u-may', sourceTaskId: 't-may' },
    projectEvents: [teamMeeting],
    tasks,
    members: MEMBERS
  })
  assert.equal(meetingClash.hasConflict, true)
  assert.equal(meetingClash.conflicts[0].type, 'team_meeting')

  // allocation.js clashesWithEvents & suggestMissingAllocations allow parallel teammates
  assert.equal(clashesWithEvents({ ...tasks[1], allocatedDate: '2026-12-10', allocatedStart: '11:00', allocatedEnd: '13:00' }, [junBlock], MEMBERS), false)
  const autoAllocated = suggestMissingAllocations(
    [
      { id: 'a1', title: 'T1', owner: 'Jun Wei', assigneeId: 'u-jun', due: '2026-12-15', effort: '2h' },
      { id: 'a2', title: 'T2', owner: 'May Yan', assigneeId: 'u-may', due: '2026-12-15', effort: '2h' }
    ],
    [],
    MEMBERS
  )
  assert.equal(autoAllocated[0].allocatedStart, '09:00')
  assert.equal(autoAllocated[1].allocatedStart, '09:00', 'Different members can be allocated concurrently')
})

test('3. Workload summary computes accurate Session X/Y labels, avoids double-counting overlaps, and preserves task estimate', () => {
  const parentTask = {
    id: 'task-arch',
    project: 'p1',
    title: 'Project Setup and Initial Architecture',
    owner: 'Jun Wei',
    assigneeId: 'u-jun',
    due: '2026-12-18',
    estimatedHours: 4
  }

  // Two overlapping sessions on Dec 10 (09:00-11:00 and 10:00-12:00 -> union is 3h, NOT 4h!)
  // plus one clean session on Dec 12 (14:00-16:00 -> 2h). Total non-overlapping = 5h (> 4h estimate -> +1h over-scheduled).
  const events = [
    { id: 's1', project: 'p1', title: parentTask.title, date: '2026-12-10', start: '09:00', end: '11:00', kind: 'team-tasks', sourceTaskId: 'task-arch' },
    { id: 's2', project: 'p1', title: parentTask.title, date: '2026-12-10', start: '10:00', end: '12:00', kind: 'team-tasks', sourceTaskId: 'task-arch' },
    { id: 's3', project: 'p1', title: parentTask.title, date: '2026-12-12', start: '14:00', end: '16:00', kind: 'team-tasks', sourceTaskId: 'task-arch' }
  ]

  const summary = computeTaskSessionSummary(parentTask, events, MEMBERS, 'p1', [parentTask])
  assert.equal(summary.sessionCount, 3)
  assert.deepEqual(summary.sessions.map((s) => s.sessionLabel), ['Session 1 of 3', 'Session 2 of 3', 'Session 3 of 3'])
  assert.equal(summary.estimatedHours, 4, 'Task estimate must never be overwritten')
  assert.equal(summary.rawScheduledHours, 6)
  assert.equal(summary.scheduledHours, 5, 'Overlapping 09:00-11:00 + 10:00-12:00 must count as 3h, not 4h')
  assert.equal(summary.unscheduledHours, 0)
  assert.equal(summary.overScheduledHours, 1, 'Intentional over-scheduling (+1h) is reported explicitly')
  assert.equal(summary.internalOverlaps.length, 1)

  // allocation.js taskScheduledHours also avoids double-counting overlaps
  const allocHours = taskScheduledHours({
    ...parentTask,
    suggestedSessions: [
      { date: '2026-12-10', start: '09:00', end: '11:00' },
      { date: '2026-12-10', start: '10:00', end: '12:00' }
    ]
  })
  assert.equal(allocHours, 3)

  // Read-only duplicate report also flags overlapping obsolete sessions without deleting DB records
  const diag = detectDuplicateTaskEvents(events, [parentTask], 'p1')
  assert.equal(diag.overlappingSessions.length, 1)
  assert.equal(diag.overlappingSessions[0].firstEventId, 's1')
  assert.equal(diag.overlappingSessions[0].secondEventId, 's2')
})

test('4. Reconciling regenerated schedules preserves completed/manual sessions, personal events, meetings, and flags replacements', () => {
  const tasks = [
    { id: 't1', project: 'p1', title: 'Setup', owner: 'Jun Wei', assigneeId: 'u-jun', due: '2026-12-20', estimatedHours: 4 }
  ]
  const existingEvents = [
    // Completed past session (must be preserved!)
    { id: 'ev-past', project: 'p1', title: 'Setup', date: '2026-12-08', start: '09:00', end: '11:00', kind: 'team-tasks', sourceTaskId: 't1', note: 'AI working session · Jun Wei · 4h' },
    // Future manually edited session (must be preserved when preserveManualEdits=true!)
    { id: 'ev-manual', project: 'p1', title: 'Setup', date: '2026-12-12', start: '14:00', end: '16:00', kind: 'team-tasks', sourceTaskId: 't1', note: 'Booked room with professor', location: 'Lab 3', color: '#DCFCE7' },
    // Future unmodified AI session (candidate for replacement!)
    { id: 'ev-future-ai', project: 'p1', title: 'Setup', date: '2026-12-13', start: '09:00', end: '11:00', kind: 'team-tasks', sourceTaskId: 't1', note: 'AI working session · Jun Wei · 4h' },
    // Personal event & team meeting (must always be preserved!)
    { id: 'ev-personal', project: 'p1', title: 'Gym', date: '2026-12-14', start: '09:00', end: '10:00', kind: 'personal', owner: 'Jun Wei' },
    { id: 'ev-meeting', project: 'p1', title: 'Weekly Sync', date: '2026-12-14', start: '11:00', end: '12:00', kind: 'team' }
  ]

  const proposedSessions = [
    // Valid non-conflicting replacement session
    { id: 'ai-new-1', project: 'p1', title: 'Setup', date: '2026-12-15', start: '09:00', end: '11:00', kind: 'team-tasks', sourceTaskId: 't1', owner: 'Jun Wei', assigneeId: 'u-jun', note: 'AI working session · Jun Wei · 4h' },
    // Conflicting proposed session overlapping the team meeting (must be rejected deterministically!)
    { id: 'ai-new-clash', project: 'p1', title: 'Setup', date: '2026-12-14', start: '11:00', end: '13:00', kind: 'team-tasks', sourceTaskId: 't1', owner: 'Jun Wei', assigneeId: 'u-jun', note: 'AI working session · Jun Wei · 4h' }
  ]

  const result = reconcileProposedSessions({
    existingEvents,
    proposedSessions,
    targetTaskIds: ['t1'],
    tasks,
    members: MEMBERS,
    today: '2026-12-10',
    preserveManualEdits: true
  })

  assert.equal(result.requiresConfirmation, true)
  assert.deepEqual(result.toReplace.map((e) => e.id), ['ev-future-ai'])
  assert.ok(result.preserved.some((e) => e.id === 'ev-past'))
  assert.ok(result.preserved.some((e) => e.id === 'ev-manual'))
  assert.ok(result.preserved.some((e) => e.id === 'ev-personal'))
  assert.ok(result.preserved.some((e) => e.id === 'ev-meeting'))
  assert.deepEqual(result.toAdd.map((e) => e.date), ['2026-12-15'])
  assert.equal(result.rejectedConflicts.length, 1)
  assert.equal(result.rejectedConflicts[0].session.id, 'ai-new-clash')
})

test('5. applyDistributedTasksToProject links sessions to real persisted task IDs and prevents overlapping re-analysis appends', async () => {
  setActivePinia(createPinia())
  const project = useProjectStore()
  const calendar = useCalendarStore()

  project.selected = 'campus'
  project.members = MEMBERS
  project.tasks = []
  calendar.events = [
    { id: 'mtg-1', project: 'campus', title: 'Kickoff', date: '2026-12-12', start: '09:00', end: '10:00', kind: 'team' }
  ]

  project.distributedTasks = [
    {
      title: 'Project Setup and Initial Architecture',
      owner: 'Jun Wei',
      due: '2026-12-16',
      priority: 'High',
      effort: '4h',
      estimatedHours: 4,
      suggestedSessions: [
        { date: '2026-12-12', start: '10:00', end: '12:00' },
        { date: '2026-12-13', start: '10:00', end: '12:00' },
        // Deliberate AI overlap against session 1 (must be rejected deterministically!)
        { date: '2026-12-12', start: '11:00', end: '13:00' }
      ]
    }
  ]

  await project.applyDistributedTasksToProject({ mode: 'replace' })

  const savedTask = project.tasks.find((t) => t.project === 'campus' && t.title === 'Project Setup and Initial Architecture')
  assert.ok(savedTask, 'Parent task must exist as a single board item')
  const taskSessions = calendar.events.filter((e) => e.project === 'campus' && e.kind === 'team-tasks')
  assert.equal(taskSessions.length, 2, 'Overlapping AI session must be dropped; 2 valid non-overlapping 2h sessions saved')
  assert.ok(taskSessions.every((e) => String(e.sourceTaskId) === String(savedTask.id)), 'Every session must reference the real persisted parent task ID')
  // Team meeting untouched
  assert.ok(calendar.events.some((e) => e.id === 'mtg-1'))

  // Re-applying in merge mode does NOT blindly append duplicate sessions
  await project.applyDistributedTasksToProject({ mode: 'merge' })
  const afterReapply = calendar.events.filter((e) => e.project === 'campus' && e.kind === 'team-tasks')
  assert.equal(afterReapply.length, 2)
})

test('6. Schedule UI renders compact Session X/Y badge, parent task & workload breakdown, and conflict override controls', () => {
  const meetingsVue = readFileSync(new URL('../src/features/meetings/MeetingsPage.vue', import.meta.url), 'utf8')
  const distVue = readFileSync(new URL('../src/features/analysis/TaskDistributionPage.vue', import.meta.url), 'utf8')

  assert.match(meetingsVue, /sessionInfoForEvent\(event\)\?\.sessionLabel/)
  assert.match(meetingsVue, /draftSessionSummary\.parentTitle/)
  assert.match(meetingsVue, /draftSessionSummary\.sessionLabel/)
  assert.match(meetingsVue, /draftScheduleConflict\.hasConflict/)
  assert.match(meetingsVue, /Save anyway \(override conflict\)/)
  assert.match(distVue, /futureTaskSessionCount/)
  assert.match(distVue, /detectMemberScheduleConflicts/)
})

test('7. At-risk flagging and cross-view session numbering stay consistent after scheduling changes', () => {
  // The shared planner surfaces (not silently drops) infeasible workloads.
  const { planned, atRiskTasks } = planTaskEvents({
    tasks: [{ id: 't-risk', title: 'Impossible load', owner: 'Jun Wei', assigneeId: 'u-jun', due: '2026-12-10', estimatedHours: 40 }],
    projectId: 'proj-1',
    events: [],
    members: MEMBERS,
    today: '2026-12-08',
    now: Date.parse('2026-12-08T00:00:00Z')
  })
  // Some sessions fit before the deadline; the remainder is flagged, never scheduled past it.
  assert.ok(planned.length > 0)
  assert.ok(planned.every((e) => e.date <= '2026-12-10'))
  assert.equal(computeNonOverlappingMinutes(planned) < 40 * 60, true, 'less than the full 40h estimate fits before the deadline')
  const risk = atRiskTasks.find((r) => r.taskId === 't-risk')
  assert.ok(risk, 'task whose effort exceeds pre-deadline availability must be flagged')
  assert.match(risk.reason, /Insufficient availability before official deadline/)

  // Overview must deduplicate exact-slot duplicates before numbering sessions,
  // matching the Schedule page behaviour.
  const dashSource = readFileSync(new URL('../src/features/dashboard/DashboardPage.vue', import.meta.url), 'utf8')
  assert.match(dashSource, /detectDuplicateTaskEvents/, 'Overview session lookup must canonicalize duplicates')
})
