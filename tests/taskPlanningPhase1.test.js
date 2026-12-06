import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import {
  DEFAULT_PRODUCTIVITY_PREFS,
  TASK_TARGET_STATUSES,
  applyTargetRevision,
  classifyTaskStatus,
  computeRecommendedTargetDate,
  normalizeProductivityPrefs,
  productivityPrefsFromDb,
  productivityPrefsToDb,
  resolvePreferredBufferHours
} from '../src/utils/taskPlanning.js'
import {
  useProductivityPreferencesStore,
  readUserProductivityCache
} from '../src/stores/productivityPreferences.js'
import { taskFromDb, taskToDb } from '../src/stores/supabaseMaps.js'

function createMemoryStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: (k) => { map.delete(k) },
    clear: () => { map.clear() }
  }
}

function createFakeSupabase(initialRows = [], { missingTable = false } = {}) {
  const rows = new Map(initialRows.map((r) => [r.user_id, { ...r }]))
  return {
    rows,
    from(table) {
      assert.equal(table, 'user_productivity_preferences')
      return {
        select() {
          return {
            eq(col, val) {
              assert.equal(col, 'user_id')
              return {
                async maybeSingle() {
                  if (missingTable) return { data: null, error: { code: '42P01', message: 'relation does not exist' } }
                  return { data: rows.get(val) || null, error: null }
                }
              }
            },
            in(col, ids) {
              assert.equal(col, 'user_id')
              return Promise.resolve(
                missingTable
                  ? { data: null, error: { code: '42P01', message: 'relation does not exist' } }
                  : { data: ids.map((id) => rows.get(id)).filter(Boolean), error: null }
              )
            }
          }
        },
        upsert(payload) {
          return {
            select() {
              return {
                async single() {
                  if (missingTable) return { data: null, error: { code: '42P01', message: 'relation does not exist' } }
                  const saved = { ...payload, updated_at: '2026-12-07T00:00:00Z' }
                  rows.set(payload.user_id, saved)
                  return { data: saved, error: null }
                }
              }
            }
          }
        }
      }
    }
  }
}

test('Working style buffers default to Balanced (24h) and map Early Planner (48h), Deadline-Focused (5h), and Custom', () => {
  assert.equal(resolvePreferredBufferHours(null), 24)
  assert.equal(resolvePreferredBufferHours({}), 24)
  assert.equal(resolvePreferredBufferHours({ workingStyle: 'balanced' }), 24)
  assert.equal(resolvePreferredBufferHours({ workingStyle: 'early_planner' }), 48)
  assert.equal(resolvePreferredBufferHours({ workingStyle: 'deadline_focused' }), 5)
  assert.equal(resolvePreferredBufferHours({ workingStyle: 'custom', customBufferHours: 72 }), 72)

  // Invalid / out-of-range inputs normalize safely
  const clamped = normalizeProductivityPrefs({
    workingStyle: 'custom',
    customBufferHours: 999,
    preferredSessionMinutes: 5,
    maxDailyWorkloadHours: 30,
    skills: 'Frontend,  Research , frontend, '
  })
  assert.equal(clamped.customBufferHours, 336)
  assert.equal(clamped.preferredSessionMinutes, 15)
  assert.equal(clamped.maxDailyWorkloadHours, 16)
  assert.deepEqual(clamped.skills, ['Frontend', 'Research', 'frontend'])
})

test('Early Planner, Balanced, and Deadline-Focused produce appropriately ordered target dates separate from official deadline', () => {
  const today = '2026-12-07'
  const officialDeadline = '2026-12-15'

  const early = computeRecommendedTargetDate({
    officialDeadline,
    prefs: { workingStyle: 'early_planner' },
    today,
    estimatedHours: 3
  })
  const balanced = computeRecommendedTargetDate({
    officialDeadline,
    prefs: { workingStyle: 'balanced' },
    today,
    estimatedHours: 3
  })
  const deadlineFocused = computeRecommendedTargetDate({
    officialDeadline,
    prefs: { workingStyle: 'deadline_focused' },
    today,
    estimatedHours: 3
  })

  assert.equal(early.feasible, true)
  assert.equal(early.targetDate, '2026-12-13')
  assert.equal(early.officialDeadline, officialDeadline)

  assert.equal(balanced.feasible, true)
  assert.equal(balanced.targetDate, '2026-12-14')
  assert.notEqual(balanced.targetDate, balanced.officialDeadline)

  assert.equal(deadlineFocused.feasible, true)
  assert.equal(deadlineFocused.targetDate, '2026-12-15')
  assert.equal(deadlineFocused.bufferHoursApplied, 5)
  assert.ok(early.targetDate < balanced.targetDate && balanced.targetDate < deadlineFocused.targetDate)
})

test('Dependencies override personal working style preferences when necessary', () => {
  const today = '2026-12-07'
  const officialDeadline = '2026-12-15'

  // Deadline-Focused user has a downstream task scheduled for Dec 12 -> must finish by Dec 11
  const constrained = computeRecommendedTargetDate({
    officialDeadline,
    prefs: { workingStyle: 'deadline_focused' },
    today,
    estimatedHours: 2,
    downstreamTargets: ['2026-12-12']
  })
  assert.equal(constrained.overriddenByDependency, true)
  assert.equal(constrained.targetDate, '2026-12-11')
  assert.equal(constrained.feasible, true)

  // Early Planner cannot finish before prerequisite completes on Dec 14
  const delayedByPrereq = computeRecommendedTargetDate({
    officialDeadline,
    prefs: { workingStyle: 'early_planner' },
    today,
    estimatedHours: 3,
    prerequisiteTargets: ['2026-12-14']
  })
  assert.equal(delayedByPrereq.overriddenByDependency, true)
  assert.equal(delayedByPrereq.targetDate, '2026-12-14')
  assert.equal(delayedByPrereq.officialDeadline, officialDeadline)
})

test('Infeasible plans are detected and reported without mutating official deadline', () => {
  const today = '2026-12-07'
  const officialDeadline = '2026-12-08'

  // 20 hours of work across 2 days at 4h/day cap (max 8h) -> infeasible
  const overloaded = computeRecommendedTargetDate({
    officialDeadline,
    prefs: { workingStyle: 'balanced', maxDailyWorkloadHours: 4 },
    today,
    estimatedHours: 20
  })
  assert.equal(overloaded.feasible, false)
  assert.equal(overloaded.officialDeadline, officialDeadline)
  assert.match(overloaded.schedulingRisk || '', /exceeds realistic capacity/i)

  // Official deadline already passed
  const passed = computeRecommendedTargetDate({
    officialDeadline: '2026-12-05',
    prefs: DEFAULT_PRODUCTIVITY_PREFS,
    today,
    estimatedHours: 2
  })
  assert.equal(passed.feasible, false)
  assert.match(passed.schedulingRisk || '', /already passed/i)
})

test('Task status classifier separates Target Missed from Officially Overdue across all 7 states', () => {
  const today = '2026-12-10'

  // 1. Completed
  assert.equal(
    classifyTaskStatus({ status: 'Done', due: '2026-12-01', targetDate: '2026-11-30' }, { today }).status,
    TASK_TARGET_STATUSES.COMPLETED
  )

  // 2. Officially Overdue
  const overdueRes = classifyTaskStatus({ status: 'In progress', due: '2026-12-09', targetDate: '2026-12-08' }, { today })
  assert.equal(overdueRes.status, TASK_TARGET_STATUSES.OFFICIALLY_OVERDUE)
  assert.equal(overdueRes.isOfficiallyOverdue, true)

  // 3. Target Missed (NOT Officially Overdue when official deadline is still ahead!)
  const missedTarget = classifyTaskStatus({ status: 'In progress', due: '2026-12-15', targetDate: '2026-12-09', remainingHours: 2 }, { today })
  assert.equal(missedTarget.status, TASK_TARGET_STATUSES.TARGET_MISSED)
  assert.equal(missedTarget.isTargetMissed, true)
  assert.equal(missedTarget.isOfficiallyOverdue, false)

  // 4. Replanning Required (missed target with imminent deadline or capacity exceeded)
  const replanReq = classifyTaskStatus({ status: 'To do', due: '2026-12-11', targetDate: '2026-12-09', remainingHours: 12 }, { today, maxDailyWorkloadHours: 4 })
  assert.equal(replanReq.status, TASK_TARGET_STATUSES.REPLANNING_REQUIRED)
  assert.equal(replanReq.isOfficiallyOverdue, false)
  assert.equal(replanReq.needsReplanning, true)

  // 5. Replanned
  const replanned = classifyTaskStatus({ status: 'In progress', due: '2026-12-18', targetDate: '2026-12-09', revisedTargetDate: '2026-12-14' }, { today })
  assert.equal(replanned.status, TASK_TARGET_STATUSES.REPLANNED)

  // 6. Target Approaching (within 1 day)
  const approaching = classifyTaskStatus({ status: 'To do', due: '2026-12-15', targetDate: '2026-12-11' }, { today })
  assert.equal(approaching.status, TASK_TARGET_STATUSES.TARGET_APPROACHING)

  // 7. On Track
  const onTrack = classifyTaskStatus({ status: 'To do', due: '2026-12-20', targetDate: '2026-12-18' }, { today })
  assert.equal(onTrack.status, TASK_TARGET_STATUSES.ON_TRACK)
})

test('applyTargetRevision preserves original target, appends history, and rejects targets past official deadline', () => {
  const task = {
    id: 't1',
    due: '2026-12-15',
    targetDate: '2026-12-11',
    planningHistory: []
  }

  const patch = applyTargetRevision(task, {
    revisedTargetDate: '2026-12-13',
    reason: 'Prerequisite design spec delayed by 1 day',
    actor: 'syncy',
    at: '2026-12-12T01:00:00Z'
  })

  assert.equal(patch.targetDate, '2026-12-11')
  assert.equal(patch.revisedTargetDate, '2026-12-13')
  assert.equal(patch.planningHistory.length, 1)
  assert.equal(patch.planningHistory[0].type, 'replan')
  assert.equal(patch.planningHistory[0].previousTarget, '2026-12-11')
  assert.equal(patch.planningHistory[0].newTarget, '2026-12-13')
  assert.equal(task.due, '2026-12-15')

  assert.throws(
    () => applyTargetRevision(task, { revisedTargetDate: '2026-12-16', reason: 'Too late' }),
    /cannot be later than official deadline/i
  )
})

test('Different authenticated users retain independent productivity preferences and session reset clears state', async () => {
  setActivePinia(createPinia())
  const storage = createMemoryStorage()
  const fakeDb = createFakeSupabase()
  const store = useProductivityPreferencesStore()

  // User A saves Early Planner
  await store.loadForUser('user-a', { client: fakeDb, demo: false, storage })
  assert.equal(store.prefs.workingStyle, 'balanced') // default
  const resA = await store.saveForUser('user-a', {
    workingStyle: 'early_planner',
    maxDailyWorkloadHours: 3,
    skills: ['Backend', 'SQL']
  }, { client: fakeDb, demo: false, storage })
  assert.equal(resA.ok, true)
  assert.equal(resA.persistedToSupabase, true)

  // Sign out / switch to User B -> gets Balanced default, NOT User A's Early Planner
  store.resetForSession()
  assert.equal(store.userId, '')
  assert.equal(store.prefs.workingStyle, 'balanced')

  await store.loadForUser('user-b', { client: fakeDb, demo: false, storage })
  assert.equal(store.prefs.workingStyle, 'balanced')
  await store.saveForUser('user-b', {
    workingStyle: 'deadline_focused',
    maxDailyWorkloadHours: 6,
    skills: ['Design']
  }, { client: fakeDb, demo: false, storage })

  // User A's persisted record and cache remain completely untouched
  assert.equal(fakeDb.rows.get('user-a').working_style, 'early_planner')
  assert.equal(fakeDb.rows.get('user-b').working_style, 'deadline_focused')
  assert.equal(readUserProductivityCache('user-a', storage).workingStyle, 'early_planner')
  assert.equal(readUserProductivityCache('user-b', storage).workingStyle, 'deadline_focused')

  // Reloading User A restores User A's Supabase preferences
  store.resetForSession()
  await store.loadForUser('user-a', { client: fakeDb, demo: false, storage })
  assert.equal(store.prefs.workingStyle, 'early_planner')
  assert.deepEqual(store.prefs.skills, ['Backend', 'SQL'])
})

test('Productivity preferences degrade gracefully when Phase 1 SQL table is not yet provisioned', async () => {
  setActivePinia(createPinia())
  const storage = createMemoryStorage()
  const missingDb = createFakeSupabase([], { missingTable: true })
  const store = useProductivityPreferencesStore()

  await store.loadForUser('user-c', { client: missingDb, demo: false, storage })
  assert.equal(store.remoteAvailable, false)
  assert.equal(store.prefs.workingStyle, 'balanced')

  const res = await store.saveForUser('user-c', { workingStyle: 'custom', customBufferHours: 36 }, {
    client: missingDb,
    demo: false,
    storage
  })
  assert.equal(res.ok, true)
  assert.equal(res.persistedToSupabase, false)
  assert.equal(res.migrationPending, true)
  assert.equal(readUserProductivityCache('user-c', storage).customBufferHours, 36)
})

test('taskToDb and taskFromDb round-trip Phase 1 planning fields while preserving legacy compatibility', () => {
  // DB conversion helpers for productivity prefs
  const dbPref = productivityPrefsToDb('u1', { workingStyle: 'custom', customBufferHours: 36, skills: ['Vue'] })
  assert.equal(dbPref.working_style, 'custom')
  assert.equal(dbPref.custom_buffer_hours, 36)
  assert.equal(productivityPrefsFromDb(dbPref).customBufferHours, 36)

  // Extended task fields round-trip
  const dbTask = taskToDb({
    title: 'Design ERD',
    owner: 'Amelia',
    due: '2026-12-20',
    targetDate: '2026-12-18',
    revisedTargetDate: '2026-12-19',
    estimatedHours: 4.5,
    remainingHours: 2,
    completedAt: null,
    dependsOnTaskIds: ['dep-1'],
    planningHistory: [{ type: 'replan', previousTarget: '2026-12-18', newTarget: '2026-12-19' }],
    status: 'In progress',
    priority: 'High'
  }, { Amelia: 'uuid-a' })

  assert.equal(dbTask.due_date, '2026-12-20')
  assert.equal(dbTask.ai_target_date, '2026-12-18')
  assert.equal(dbTask.revised_target_date, '2026-12-19')
  assert.equal(dbTask.estimated_effort_hours, 4.5)
  assert.equal(dbTask.remaining_effort_hours, 2)
  assert.deepEqual(dbTask.depends_on_task_ids, ['dep-1'])

  const uiTask = taskFromDb({ id: 't-10', project_id: 'p-1', ...dbTask }, { 'uuid-a': { name: 'Amelia' } })
  assert.equal(uiTask.due, '2026-12-20')
  assert.equal(uiTask.targetDate, '2026-12-18')
  assert.equal(uiTask.revisedTargetDate, '2026-12-19')
  assert.equal(uiTask.estimatedHours, 4.5)
  assert.equal(uiTask.remainingHours, 2)
  assert.deepEqual(uiTask.dependsOnTaskIds, ['dep-1'])
  assert.equal(uiTask.planningHistory.length, 1)

  // Pre-migration fallback mode strips Phase 1 columns cleanly
  const coreOnly = taskToDb({
    title: 'Design ERD',
    owner: 'Amelia',
    due: '2026-12-20',
    targetDate: '2026-12-18',
    status: 'In progress',
    priority: 'High'
  }, { Amelia: 'uuid-a' }, { includePlanning: false })
  assert.deepEqual(Object.keys(coreOnly).sort(), ['assignee_id', 'due_date', 'priority', 'status', 'title'])
})
