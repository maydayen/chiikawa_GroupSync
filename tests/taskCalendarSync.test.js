import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createPinia, setActivePinia } from 'pinia'
import {
  encodeTaskLinkNote,
  extractTaskLinkNote,
  syncTaskNoteAssignee,
  resolveTaskAssignee,
  isTaskAssignedToUser,
  findTaskForEvent,
  findEventsForTask,
  buildLinkedTaskEventView,
  isLinkedTaskEvent,
  areCalendarEventsEquivalent,
  detectDuplicateTaskEvents,
  buildSafeDuplicateCleanupPlan
} from '../src/utils/taskCalendarSync.js'
import { taskToDb, taskFromDb, eventToDb, eventFromDb } from '../src/stores/supabaseMaps.js'
import { useCalendarStore } from '../src/stores/calendar.js'
import { useProjectStore } from '../src/stores/project.js'
import { writeWithColumnFallback } from '../src/services/supabase.js'

const MEMBERS = [
  { id: 'u-may', name: 'May Yan', email: 'may@example.edu', initials: 'MY', color: '#5c79a4' },
  { id: 'u-toh', name: 'Toh Shee Thong', email: 'toh@example.edu', initials: 'TS', color: '#9a85b6' },
  { id: 'u-jun', name: 'Jun Wei', email: 'jun@example.edu', initials: 'JW', color: '#629a91' },
  { id: 'u-jun-senior', name: 'Jun Wei Tan', email: 'juntan@example.edu', initials: 'JT', color: '#c69a5c' }
]

const MEMBER_BY_ID = Object.fromEntries(MEMBERS.map((m) => [m.id, m]))
const MEMBER_ID_BY_NAME = Object.fromEntries(MEMBERS.map((m) => [m.name, m.id]))

test('1. Reassigning a task updates assignee metadata and AI notes while preserving user-written notes', () => {
  const originalNote =
    '[AI] Recommended by AI · Toh Shee Thong · 2h total\nUser note: Remember to include architecture diagram and DB ERD.'
  const syncedNote = syncTaskNoteAssignee(originalNote, 'Jun Wei')

  assert.match(syncedNote, /^\[AI\] Recommended by AI · Jun Wei · 2h total/)
  assert.ok(syncedNote.includes('User note: Remember to include architecture diagram and DB ERD.'))
  assert.ok(!syncedNote.includes('Toh Shee Thong'))

  // Also works for AI working session / AI-allocated / AI replanned prefixes
  assert.equal(
    syncTaskNoteAssignee('AI working session · Toh Shee Thong · 3h', 'Jun Wei'),
    'AI working session · Jun Wei · 3h'
  )
  assert.equal(
    syncTaskNoteAssignee('AI-allocated · Toh Shee Thong · 1.5h', 'Jun Wei'),
    'AI-allocated · Jun Wei · 1.5h'
  )
  assert.equal(
    syncTaskNoteAssignee('AI replanned session · Toh Shee Thong', 'Jun Wei'),
    'AI replanned session · Jun Wei'
  )

  // Plain user-written notes without AI header remain untouched
  assert.equal(
    syncTaskNoteAssignee('Discussed with Toh Shee Thong during lab', 'Jun Wei'),
    'Discussed with Toh Shee Thong during lab'
  )
})

test('2. Linked task calendar event never defaults to authenticated user personal calendar and reflects live assignee', () => {
  const task = taskFromDb(
    {
      id: 'task-103',
      project_id: 'proj-1',
      title: 'Project Setup and Initial Architecture',
      assignee_id: 'u-jun',
      due_date: '2026-12-10',
      status: 'in_progress',
      priority: 'high'
    },
    MEMBER_BY_ID
  )
  assert.equal(task.owner, 'Jun Wei')
  assert.equal(task.assigneeId, 'u-jun')

  // Simulate a legacy DB calendar row originally saved with kind='focus' (personal) and old owner in AI note
  const legacyDbRow = {
    id: 'ev-103',
    project_id: 'proj-1',
    title: 'Project Setup and Initial Architecture',
    date: '2026-12-10',
    start_time: '10:00',
    end_time: '12:00',
    kind: 'focus',
    location: 'Lab 2',
    note: '[AI] Recommended by AI · Toh Shee Thong · 2h total',
    color: '#DBEAFE',
    created_by: 'u-may'
  }
  const mapped = eventFromDb(legacyDbRow)
  assert.equal(mapped.kind, 'team-tasks', 'Legacy AI task block must normalize to team-tasks, never personal')

  const view = buildLinkedTaskEventView(mapped, task, MEMBERS)
  assert.equal(view.kind, 'team-tasks')
  assert.equal(view.owner, 'Jun Wei')
  assert.equal(view.assigneeId, 'u-jun')
  assert.equal(view.initials, 'JW')
  assert.equal(view.sourceTaskId, 'task-103')
  assert.equal(view.note, '[AI] Recommended by AI · Jun Wei · 2h total')
  assert.equal(view.color, '#DBEAFE')
  assert.equal(view.location, 'Lab 2')
})

test('3. Personal Tasks filter uses authoritative member IDs (prevents substring collisions & updates on reassignment)', () => {
  const taskAssignedToToh = { id: 't1', title: 'Setup', owner: 'Toh Shee Thong', assigneeId: 'u-toh' }
  const taskAssignedToJun = { id: 't1', title: 'Setup', owner: 'Jun Wei', assigneeId: 'u-jun' }

  const userToh = { id: 'u-toh', name: 'Toh Shee Thong', email: 'toh@example.edu' }
  const userJun = { id: 'u-jun', name: 'Jun Wei', email: 'jun@example.edu' }
  const userJunSenior = { id: 'u-jun-senior', name: 'Jun Wei Tan', email: 'juntan@example.edu' }
  const userMay = { id: 'u-may', name: 'May Yan', email: 'may@example.edu' }

  // Before reassignment: visible to Toh, not Jun, not May
  assert.equal(isTaskAssignedToUser(taskAssignedToToh, userToh, MEMBERS), true)
  assert.equal(isTaskAssignedToUser(taskAssignedToToh, userJun, MEMBERS), false)
  assert.equal(isTaskAssignedToUser(taskAssignedToToh, userMay, MEMBERS), false)

  // After reassignment to Jun Wei: removed from Toh, added to Jun, NOT leaked to Jun Wei Tan or May
  assert.equal(isTaskAssignedToUser(taskAssignedToJun, userToh, MEMBERS), false)
  assert.equal(isTaskAssignedToUser(taskAssignedToJun, userJun, MEMBERS), true)
  assert.equal(isTaskAssignedToUser(taskAssignedToJun, userJunSenior, MEMBERS), false)
  assert.equal(isTaskAssignedToUser(taskAssignedToJun, userMay, MEMBERS), false)

  // taskToDb maps reassigned owner to new assignee_id even if stale assigneeId was left on object
  const dbRow = taskToDb(
    { title: 'Setup', owner: 'Jun Wei', assigneeId: 'u-toh', due: '2026-12-10', status: 'To do', priority: 'High' },
    MEMBER_ID_BY_NAME,
    { members: MEMBERS }
  )
  assert.equal(dbRow.assignee_id, 'u-jun')
})

test('4. Stable task-to-calendar link survives DB round-trip, page reload, and task rename without duplicating events', () => {
  const dbEvent = eventToDb({
    title: 'Project Setup and Initial Architecture',
    date: '2026-12-10',
    start: '14:00',
    end: '16:00',
    kind: 'personal', // Should be normalized to milestone/team-tasks because sourceTaskId is set
    location: 'Room 4',
    note: '[AI] Recommended by AI · Jun Wei · 2h total\nCustom note',
    color: '#DCFCE7',
    sourceTaskId: 'task-103'
  })

  assert.equal(dbEvent.kind, 'milestone')
  assert.ok(dbEvent.note.includes('[synkita-task:task-103]'))

  // Round-trip via eventFromDb strips the link tag from visible note and restores sourceTaskId
  const hydrated = eventFromDb({
    id: 'uuid-ev-1',
    project_id: 'proj-1',
    ...dbEvent
  })
  assert.equal(hydrated.sourceTaskId, 'task-103')
  assert.equal(hydrated.kind, 'team-tasks')
  assert.equal(hydrated.note, '[AI] Recommended by AI · Jun Wei · 2h total\nCustom note')
  assert.equal(hydrated.color, '#DCFCE7')

  // Even if the task is renamed later, stable ID still resolves the exact same task and event
  const renamedTasks = [{ id: 'task-103', title: 'Completely Renamed Task', owner: 'Jun Wei', assigneeId: 'u-jun' }]
  assert.equal(findTaskForEvent(hydrated, renamedTasks)?.id, 'task-103')
  assert.equal(findEventsForTask(renamedTasks[0], [hydrated], 'proj-1').length, 1)
  assert.equal(isLinkedTaskEvent(hydrated), true)

  // Encoding is idempotent (never stacks duplicate link tags)
  const twice = encodeTaskLinkNote(encodeTaskLinkNote('Hello', 'task-103'), 'task-103')
  assert.equal(twice, 'Hello\n[synkita-task:task-103]')
  assert.deepEqual(extractTaskLinkNote(twice), { note: 'Hello', sourceTaskId: 'task-103' })
})

test('5. Realtime CDC applies task and calendar time updates immediately without page refresh and isolates projects', () => {
  setActivePinia(createPinia())
  const project = useProjectStore()
  const calendar = useCalendarStore()

  project.selected = 'proj-a'
  project.members = MEMBERS
  project.tasks = [
    {
      id: 'task-103',
      project: 'proj-a',
      title: 'Project Setup',
      owner: 'Toh Shee Thong',
      assigneeId: 'u-toh',
      due: '2026-12-10',
      startTime: '09:00',
      endTime: '10:00',
      status: 'In progress',
      priority: 'High'
    }
  ]
  calendar.events = [
    {
      id: 'ev-103',
      project: 'proj-a',
      title: 'Project Setup',
      date: '2026-12-10',
      start: '09:00',
      end: '10:00',
      kind: 'team-tasks',
      sourceTaskId: 'task-103',
      note: '[AI] Recommended by AI · Toh Shee Thong · 2h total',
      color: ''
    }
  ]

  // Teammate reassigns task + changes scheduled time to 15:00-17:00 & picks color #EDE9FE
  const taskApplied = project.applyTaskRealtimeChange('proj-a', {
    eventType: 'UPDATE',
    new: {
      id: 'task-103',
      project_id: 'proj-a',
      title: 'Project Setup',
      assignee_id: 'u-jun',
      due_date: '2026-12-10',
      status: 'in_progress',
      priority: 'high'
    }
  })
  assert.equal(taskApplied, true)
  assert.equal(project.tasks[0].owner, 'Jun Wei')
  assert.equal(project.tasks[0].assigneeId, 'u-jun')
  // Hydrated startTime/endTime preserved across task realtime patch
  assert.equal(project.tasks[0].startTime, '09:00')
  assert.equal(project.tasks[0].endTime, '10:00')

  const calApplied = calendar.applyRealtimeEvent('proj-a', {
    eventType: 'UPDATE',
    new: {
      id: 'ev-103',
      project_id: 'proj-a',
      title: 'Project Setup',
      date: '2026-12-11',
      start_time: '15:00',
      end_time: '17:00',
      kind: 'milestone',
      location: '',
      note: '[AI] Recommended by AI · Jun Wei · 2h total\n[synkita-task:task-103]',
      color: '#EDE9FE'
    }
  })
  assert.equal(calApplied.handled, true)
  project.syncTaskSlotsFromCalendar('proj-a')

  assert.equal(calendar.events.length, 1)
  assert.equal(calendar.events[0].start, '15:00')
  assert.equal(calendar.events[0].end, '17:00')
  assert.equal(calendar.events[0].date, '2026-12-11')
  assert.equal(calendar.events[0].color, '#EDE9FE')
  assert.equal(calendar.events[0].note, '[AI] Recommended by AI · Jun Wei · 2h total')
  // Task slot updated immediately AND official deadline (`due`) stayed untouched!
  assert.equal(project.tasks[0].startTime, '15:00')
  assert.equal(project.tasks[0].endTime, '17:00')
  assert.equal(project.tasks[0].due, '2026-12-10')

  // Cross-project realtime isolation: event for proj-b must NOT enter proj-a
  calendar.applyRealtimeEvent('proj-a', {
    eventType: 'INSERT',
    new: {
      id: 'ev-foreign',
      project_id: 'proj-b',
      title: 'Other project secret',
      date: '2026-12-11',
      start_time: '11:00',
      end_time: '12:00',
      kind: 'team',
      note: ''
    }
  })
  project.applyTaskRealtimeChange('proj-a', {
    eventType: 'INSERT',
    new: {
      id: 'task-foreign',
      project_id: 'proj-b',
      title: 'Other project task',
      assignee_id: 'u-may',
      due_date: '2026-12-12',
      status: 'todo',
      priority: 'low'
    }
  })
  assert.equal(calendar.events.some((e) => e.id === 'ev-foreign'), false)
  assert.equal(project.tasks.some((t) => t.id === 'task-foreign'), false)
})

test('6. Editing a derived-task block links to single canonical event without creating duplicates', async () => {
  setActivePinia(createPinia())
  const calendar = useCalendarStore()
  calendar.events = []

  const first = await calendar.save({
    id: 'derived-task-task-55',
    derivedFromTaskId: 'task-55',
    project: 'campus',
    title: 'Build prototype',
    owner: 'Jun Wei',
    assigneeId: 'u-jun',
    date: '2026-12-12',
    start: '10:00',
    end: '11:30',
    kind: 'team-tasks',
    color: '#CCFBF1'
  })
  assert.equal(first.sourceTaskId, 'task-55')
  assert.equal(first.kind, 'team-tasks')
  assert.equal(first.color, '#CCFBF1')

  // Second save via team-task- prefix or derived-task- prefix updates the SAME event in place
  const second = await calendar.save({
    id: 'team-task-task-55',
    project: 'campus',
    title: 'Build prototype',
    owner: 'Jun Wei',
    date: '2026-12-12',
    start: '13:00',
    end: '15:00',
    kind: 'team-tasks',
    color: '#FEF9C3'
  })
  assert.equal(second.id, first.id)
  assert.equal(calendar.events.filter((e) => e.sourceTaskId === 'task-55').length, 1)
  assert.equal(calendar.events[0].start, '13:00')
  assert.equal(calendar.events[0].end, '15:00')
  assert.equal(calendar.events[0].color, '#FEF9C3')
})

test('7. Rapid consecutive task updates + demo store sync settle cleanly on latest assignee and note', async () => {
  setActivePinia(createPinia())
  const project = useProjectStore()
  const calendar = useCalendarStore()

  project.selected = 'campus'
  project.members = MEMBERS
  project.tasks = [
    {
      id: 't-rapid',
      project: 'campus',
      title: 'Architecture Spec',
      owner: 'Toh Shee Thong',
      assigneeId: 'u-toh',
      due: '2026-12-15',
      status: 'To do',
      priority: 'High'
    }
  ]
  calendar.events = [
    {
      id: 'ev-rapid',
      project: 'campus',
      title: 'Architecture Spec',
      date: '2026-12-15',
      start: '10:00',
      end: '12:00',
      kind: 'team-tasks',
      sourceTaskId: 't-rapid',
      owner: 'Toh Shee Thong',
      note: '[AI] Recommended by AI · Toh Shee Thong · 2h total'
    }
  ]

  await project.updateTask('t-rapid', { owner: 'May Yan' })
  await project.updateTask('t-rapid', { owner: 'Jun Wei' })

  assert.equal(project.tasks[0].owner, 'Jun Wei')
  assert.equal(project.tasks[0].assigneeId, 'u-jun')
  assert.equal(calendar.events[0].owner, 'Jun Wei')
  assert.equal(calendar.events[0].note, '[AI] Recommended by AI · Jun Wei · 2h total')
  assert.equal(calendar.events[0].kind, 'team-tasks')

  // Verify truthful notification copy (never says "for everyone" prematurely in demo or pre-DB)
  assert.ok(!project.notice.includes('for everyone'))

  // Verify deleting the task cleans up its linked calendar event
  await project.deleteTask('t-rapid')
  assert.equal(project.tasks.length, 0)
  assert.equal(calendar.events.length, 0)
})

test('8. writeWithColumnFallback caches missing columns to eliminate repeated PGRST204 retry RTTs', async () => {
  let calls = 0
  const runWrite = async (payload) => {
    calls += 1
    if ('legacy_missing_col' in payload) {
      return { error: { message: "Could not find the 'legacy_missing_col' column of 'test_table' in the schema cache" } }
    }
    return { data: { id: 'ok', ...payload }, error: null }
  }

  const first = await writeWithColumnFallback(
    runWrite,
    { title: 'A', legacy_missing_col: 1 },
    4,
    'test_table_cache_check'
  )
  assert.equal(first.error, null)
  assert.equal(calls, 2, 'First write discovers missing column in 2 attempts')

  calls = 0
  const second = await writeWithColumnFallback(
    runWrite,
    { title: 'B', legacy_missing_col: 2 },
    4,
    'test_table_cache_check'
  )
  assert.equal(second.error, null)
  assert.equal(calls, 1, 'Subsequent writes strip cached missing column and succeed on 1st attempt')
})

test('9. Edit Event modal & Block Color selector CSS enforce unified spacing, aligned inputs, non-clipping swatches, responsive layout, and dark-mode parity', () => {
  const expCss = readFileSync(new URL('../src/experience.css', import.meta.url), 'utf8')
  const themesCss = readFileSync(new URL('../src/themes.css', import.meta.url), 'utf8')
  const meetingsVue = readFileSync(new URL('../src/features/meetings/MeetingsPage.vue', import.meta.url), 'utf8')
  const distVue = readFileSync(new URL('../src/features/analysis/TaskDistributionPage.vue', import.meta.url), 'utf8')

  // Unified flex spacing system inside Edit Event form (eliminates uneven field margins)
  assert.match(expCss, /\.event-dialog form\.event-dialog-form\s*\{[^}]*display:\s*flex[^}]*flex-direction:\s*column[^}]*gap:\s*12px/)
  // Date/Calendar and Starts/Ends use aligned 40px controls & responsive 2-column rows
  assert.match(expCss, /\.event-dialog form\.event-dialog-form \.event-form-row\.event-row-date-cal\s*\{[^}]*grid-template-columns:/)
  assert.match(expCss, /\.event-dialog form\.event-dialog-form \.app-select \.as-trigger\s*\{[^}]*height:\s*40px/)
  assert.match(expCss, /@media\s*\(max-width:\s*520px\)/)
  // Swatch row must not clip selection/focus rings and must not have excessive spacing
  assert.match(expCss, /\.color-picker-row\s*\{[^}]*overflow:\s*visible/)
  assert.match(expCss, /\.color-swatch\s*\{[^}]*width:\s*24px[^}]*height:\s*24px/)
  assert.doesNotMatch(expCss, /\.color-swatch(?::hover|\.picked)\s*\{[^}]*transform:\s*scale/)
  assert.match(expCss, /\.color-swatch:focus-visible\s*\{[^}]*outline:/)
  // Dark mode rules exist for modal inputs, AppSelect trigger, task meta, and swatch states
  assert.match(themesCss, /midnight-aurora.*\.event-dialog \.app-select \.as-trigger/)
  assert.match(themesCss, /midnight-aurora.*color-swatch:focus-visible/)
  assert.match(themesCss, /midnight-aurora.*color-swatch\.picked/)
  // Accessible aria-pressed, descriptive labels, and clear Task deadline label
  assert.match(meetingsVue, /:aria-pressed="draft\.color===c\.hex"/)
  assert.match(meetingsVue, /role="group"\s+aria-label="Block color"/)
  assert.match(meetingsVue, /Task deadline/)
  // Passive mount/watcher auto-regeneration must NOT exist in TaskDistributionPage
  assert.doesNotMatch(distVue, /calendar\.addPlannedTaskEvents\([^)]*append:\s*true/)
})

test('10. Resolve task assignee handles unassigned tasks cleanly without falling back to current user', () => {
  const unassigned = resolveTaskAssignee({ id: 't-u', title: 'TBD', owner: 'Unassigned', assigneeId: '' }, MEMBERS)
  assert.equal(unassigned.name, 'Unassigned')
  assert.equal(unassigned.initials, 'UN')
  assert.equal(unassigned.id, '')
})

test('11. Repeated assignee changes, time reschedules, and identical saves never create duplicate sessions', async () => {
  setActivePinia(createPinia())
  const project = useProjectStore()
  const calendar = useCalendarStore()

  project.selected = 'campus'
  project.members = MEMBERS
  project.tasks = [
    { id: 'task-1', project: 'campus', title: 'API Architecture', owner: 'Toh Shee Thong', assigneeId: 'u-toh', due: '2026-12-18', status: 'In progress', priority: 'High' }
  ]
  calendar.events = [
    {
      id: '11111111-1111-4111-8111-111111111111',
      project: 'campus',
      title: 'API Architecture',
      date: '2026-12-16',
      start: '09:00',
      end: '11:00',
      kind: 'team-tasks',
      sourceTaskId: 'task-1',
      owner: 'Toh Shee Thong',
      note: '[AI] Recommended by AI · Toh Shee Thong · 2h total'
    }
  ]

  // Repeatedly reassign A -> B -> C -> B
  await project.updateTask('task-1', { owner: 'Jun Wei' })
  await project.updateTask('task-1', { owner: 'May Yan' })
  await project.updateTask('task-1', { owner: 'Jun Wei' })
  assert.equal(calendar.events.length, 1)
  assert.equal(calendar.events[0].owner, 'Jun Wei')
  assert.equal(calendar.events[0].note, '[AI] Recommended by AI · Jun Wei · 2h total')

  // Repeatedly reschedule time: obsolete placement replaced, count stays 1
  await calendar.save({ ...calendar.events[0], start: '13:00', end: '15:00' })
  await calendar.save({ ...calendar.events[0], date: '2026-12-17', start: '15:00', end: '17:00' })
  assert.equal(calendar.events.length, 1)
  assert.equal(calendar.events[0].date, '2026-12-17')
  assert.equal(calendar.events[0].start, '15:00')
  assert.equal(calendar.events[0].end, '17:00')

  // Repeated identical saves are strictly idempotent
  const snapshot = { ...calendar.events[0] }
  assert.equal(areCalendarEventsEquivalent(calendar.events[0], snapshot), true)
  await calendar.save(snapshot)
  await calendar.save(snapshot)
  assert.equal(calendar.events.length, 1)
})

test('12. Legitimate multiple work sessions for one task remain intact across edits, reassignment, and realtime updates', async () => {
  setActivePinia(createPinia())
  const project = useProjectStore()
  const calendar = useCalendarStore()

  project.selected = 'campus'
  project.members = MEMBERS
  project.tasks = [
    { id: 'task-multi', project: 'campus', title: 'Frontend Integration', owner: 'Toh Shee Thong', assigneeId: 'u-toh', due: '2026-12-20', status: 'In progress', priority: 'High' }
  ]
  calendar.events = [
    {
      id: '22222222-2222-4222-8222-222222222221',
      project: 'campus',
      title: 'Frontend Integration',
      date: '2026-12-16',
      start: '09:00',
      end: '11:00',
      kind: 'team-tasks',
      sourceTaskId: 'task-multi',
      owner: 'Toh Shee Thong',
      note: 'AI working session · Toh Shee Thong · 4h'
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      project: 'campus',
      title: 'Frontend Integration',
      date: '2026-12-18',
      start: '14:00',
      end: '16:00',
      kind: 'team-tasks',
      sourceTaskId: 'task-multi',
      owner: 'Toh Shee Thong',
      note: 'AI working session · Toh Shee Thong · 4h'
    },
    {
      id: '33333333-3333-4333-8333-333333333333',
      project: 'campus',
      title: 'Weekly Team Standup',
      date: '2026-12-16',
      start: '11:30',
      end: '12:00',
      kind: 'team',
      note: 'Team meeting'
    },
    {
      id: '44444444-4444-4444-8444-444444444444',
      project: 'campus',
      title: 'Dentist Appointment',
      date: '2026-12-17',
      start: '10:00',
      end: '11:00',
      kind: 'personal',
      createdById: 'u-may',
      note: 'Personal'
    }
  ]

  // Reassigning updates BOTH legitimate sessions without collapsing them into one
  await project.updateTask('task-multi', { owner: 'Jun Wei' })
  const multiSessions = calendar.events.filter((e) => e.sourceTaskId === 'task-multi')
  assert.equal(multiSessions.length, 2)
  assert.ok(multiSessions.every((e) => e.owner === 'Jun Wei' && e.note === 'AI working session · Jun Wei · 4h'))

  // Editing session #1 explicitly updates ONLY session #1, keeping session #2 untouched
  await calendar.save({ ...multiSessions[0], start: '10:00', end: '12:00' })
  const afterEdit = calendar.events.filter((e) => e.sourceTaskId === 'task-multi')
  assert.equal(afterEdit.length, 2)
  assert.equal(afterEdit.find((e) => e.id === '22222222-2222-4222-8222-222222222221').start, '10:00')
  assert.equal(afterEdit.find((e) => e.id === '22222222-2222-4222-8222-222222222222').start, '14:00')

  // Realtime UPDATE merges by stable ID without duplicating or removing sibling session
  calendar.applyRealtimeEvent('campus', {
    eventType: 'UPDATE',
    new: {
      id: '22222222-2222-4222-8222-222222222222',
      project_id: 'campus',
      title: 'Frontend Integration',
      date: '2026-12-19',
      start_time: '15:00',
      end_time: '17:00',
      kind: 'milestone',
      note: 'AI working session · Jun Wei · 4h\n[synkita-task:task-multi]',
      color: '#DBEAFE'
    }
  })
  assert.equal(calendar.events.filter((e) => e.sourceTaskId === 'task-multi').length, 2)
  assert.equal(calendar.events.find((e) => e.id === '22222222-2222-4222-8222-222222222222').date, '2026-12-19')
  // Personal events and team meetings remain untouched
  assert.equal(calendar.events.some((e) => e.id === '33333333-3333-4333-8333-333333333333' && e.kind === 'team'), true)
  assert.equal(calendar.events.some((e) => e.id === '44444444-4444-4444-8444-444444444444' && e.kind === 'personal'), true)
})

test('13. Different tasks with identical titles stay completely independent', () => {
  const tasks = [
    { id: 't-alpha', project: 'p1', title: 'Weekly Report', owner: 'Jun Wei', assigneeId: 'u-jun' },
    { id: 't-beta', project: 'p1', title: 'Weekly Report', owner: 'May Yan', assigneeId: 'u-may' }
  ]
  const events = [
    { id: 'ev-alpha', project: 'p1', title: 'Weekly Report', date: '2026-12-16', start: '09:00', end: '10:00', kind: 'team-tasks', sourceTaskId: 't-alpha' }
  ]

  // t-beta must NOT steal ev-alpha even though both tasks have identical title "Weekly Report"
  assert.equal(findEventsForTask(tasks[0], events, 'p1', '', tasks).length, 1)
  assert.equal(findEventsForTask(tasks[1], events, 'p1', '', tasks).length, 0)
  // An event pointing to a deleted task ID must NOT hijack another task with the same title
  assert.equal(findTaskForEvent({ id: 'ev-deleted', title: 'Weekly Report', sourceTaskId: 't-deleted', kind: 'team-tasks' }, tasks), null)
  // An unlinked legacy event with an ambiguous shared title must NOT guess arbitrarily
  assert.equal(findTaskForEvent({ id: 'ev-legacy', title: 'Weekly Report', kind: 'team-tasks' }, tasks), null)
})

test('14. Re-running addPlannedTaskEvents is strictly idempotent and safe duplicate detection never auto-deletes DB rows', async () => {
  setActivePinia(createPinia())
  const calendar = useCalendarStore()
  calendar.events = [
    { id: '55555555-5555-4555-8555-555555555551', project: 'campus', title: 'Task X', date: '2026-12-16', start: '09:00', end: '11:00', kind: 'team-tasks', sourceTaskId: 'tx', note: '[AI] Recommended by AI · Jun Wei · 2h total' }
  ]

  // Calling addPlannedTaskEvents repeatedly with the same session does NOT duplicate
  await calendar.addPlannedTaskEvents({
    project: 'campus',
    events: [
      { id: 'ai-task-campus-tx', project: 'campus', title: 'Task X', date: '2026-12-16', start: '09:00', end: '11:00', kind: 'team-tasks', sourceTaskId: 'tx', note: '[AI] Recommended by AI · Jun Wei · 2h total' }
    ]
  })
  assert.equal(calendar.events.length, 1)
  assert.equal(calendar.events[0].id, '55555555-5555-4555-8555-555555555551')

  // Safe duplicate diagnostics distinguish exact-slot duplicates from legitimate multi-sessions
  const rawDbEvents = [
    // Canonical linked session on Dec 16
    { id: 'ev-keep', project: 'campus', title: 'Task X', date: '2026-12-16', start: '09:00', end: '11:00', kind: 'team-tasks', sourceTaskId: 'tx', note: '[AI] Recommended by AI · Jun Wei · 2h total\nUser note', color: '#DBEAFE' },
    // Exact duplicate on Dec 16 (unmodified AI clone)
    { id: 'ev-dup-auto', project: 'campus', title: 'Task X', date: '2026-12-16', start: '09:00', end: '11:00', kind: 'team-tasks', sourceTaskId: 'tx', note: '[AI] Recommended by AI · Jun Wei · 2h total', color: '' },
    // Exact duplicate on Dec 16 WITH user edits (must be flagged for manual review)
    { id: 'ev-dup-edited', project: 'campus', title: 'Task X', date: '2026-12-16', start: '09:00', end: '11:00', kind: 'team-tasks', sourceTaskId: 'tx', note: 'Custom user note', location: 'Room 2', color: '' },
    // Legitimate second session on Dec 18 (must be preserved as canonical!)
    { id: 'ev-session-2', project: 'campus', title: 'Task X', date: '2026-12-18', start: '14:00', end: '16:00', kind: 'team-tasks', sourceTaskId: 'tx', note: '[AI] Recommended by AI · Jun Wei · 2h total', color: '' }
  ]
  const report = detectDuplicateTaskEvents(rawDbEvents, [{ id: 'tx', title: 'Task X' }], 'campus')
  assert.equal(report.canonicalEvents.length, 2)
  assert.ok(report.canonicalEvents.some((e) => e.id === 'ev-keep'))
  assert.ok(report.canonicalEvents.some((e) => e.id === 'ev-session-2'))
  assert.equal(report.duplicateCandidates.length, 2)

  const plan = buildSafeDuplicateCleanupPlan(report)
  assert.equal(plan.requiresManualApproval, true)
  assert.deepEqual(plan.deleteIds, ['ev-dup-auto'])
  assert.deepEqual(plan.needsUserReviewIds, ['ev-dup-edited'])
})
