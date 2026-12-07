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
  isLinkedTaskEvent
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

test('9. Block Color selector CSS enforces equal swatch size, non-clipping overflow, focus ring, and dark-mode parity', () => {
  const expCss = readFileSync(new URL('../src/experience.css', import.meta.url), 'utf8')
  const themesCss = readFileSync(new URL('../src/themes.css', import.meta.url), 'utf8')
  const meetingsVue = readFileSync(new URL('../src/features/meetings/MeetingsPage.vue', import.meta.url), 'utf8')

  // Swatch row must not clip selection/focus rings and must provide top spacing
  assert.match(expCss, /\.color-picker-row\s*\{[^}]*overflow:\s*visible/)
  assert.match(expCss, /\.color-picker-row\s*\{[^}]*margin-top:\s*8px/)
  // Swatches have fixed identical width/height and no layout-shifting scale transform
  assert.match(expCss, /\.color-swatch\s*\{[^}]*width:\s*24px[^}]*height:\s*24px/)
  assert.doesNotMatch(expCss, /\.color-swatch(?::hover|\.picked)\s*\{[^}]*transform:\s*scale/)
  assert.match(expCss, /\.color-swatch:focus-visible\s*\{[^}]*outline:/)
  // Dark mode rules exist for swatch, hover, focus-visible, and picked states
  assert.match(themesCss, /midnight-aurora.*color-swatch:focus-visible/)
  assert.match(themesCss, /midnight-aurora.*color-swatch\.picked/)
  // Accessible aria-pressed and descriptive labels on swatch buttons
  assert.match(meetingsVue, /:aria-pressed="draft\.color===c\.hex"/)
  assert.match(meetingsVue, /role="group"\s+aria-label="Block color"/)
})

test('10. Resolve task assignee handles unassigned tasks cleanly without falling back to current user', () => {
  const unassigned = resolveTaskAssignee({ id: 't-u', title: 'TBD', owner: 'Unassigned', assigneeId: '' }, MEMBERS)
  assert.equal(unassigned.name, 'Unassigned')
  assert.equal(unassigned.initials, 'UN')
  assert.equal(unassigned.id, '')
})
