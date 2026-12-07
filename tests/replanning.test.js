import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import {
  assessReplanningTriggers,
  computeReplanFingerprint,
  runAdaptiveReplanning
} from '../server/replanning.js'
import { useProjectStore } from '../src/stores/project.js'

const MEMBERS = [
  { id: 'u1', name: 'Aina', role: 'Backend', skills: ['API'] },
  { id: 'u2', name: 'Wei', role: 'Frontend', skills: ['Vue'] }
]

const PREFS = {
  u1: { workingStyle: 'early_planner', preferredWorkStart: '09:00', preferredWorkEnd: '18:00', preferredSessionMinutes: 90, maxDailyWorkloadHours: 4 },
  u2: { workingStyle: 'balanced', preferredWorkStart: '09:00', preferredWorkEnd: '20:00', preferredSessionMinutes: 90, maxDailyWorkloadHours: 4 }
}

test('Missed personal target triggers replanning, finds alternative sessions, and preserves official deadline without unnecessary redistribution', async () => {
  const workspace = {
    project: { id: 'p1', name: 'CampusPulse', due: '2026-12-16' },
    today: '2026-12-10',
    members: MEMBERS,
    memberPreferences: PREFS,
    tasks: [
      {
        id: 't1',
        title: 'Build reservation API',
        owner: 'Aina',
        status: 'In progress',
        priority: 'High',
        due: '2026-12-16',
        targetDate: '2026-12-09', // missed yesterday, official deadline still 6 days away!
        estimatedHours: 3,
        remainingHours: 3
      }
    ],
    events: [],
    availability: [],
    rubric: { content: 'Must include atomic reservation locking.' }
  }

  const res = await runAdaptiveReplanning({ projectId: 'p1', workspace })
  assert.equal(res.needsReplanning, true)
  assert.equal(res.skipped, false)
  assert.ok(res.triggers.some((tr) => tr.code === 'TARGET_MISSED'))
  assert.equal(res.proposal.requiresConfirmation, true)
  assert.equal(res.proposal.feasible, true)

  const ch = res.proposal.changes[0]
  assert.equal(ch.officialDeadline, '2026-12-16') // NEVER postponed
  assert.equal(ch.originalTargetDate, '2026-12-09')
  assert.ok(ch.revisedTargetDate >= '2026-12-10' && ch.revisedTargetDate <= '2026-12-16')
  assert.equal(ch.redistributed, false) // Aina still has plenty of capacity, so no unnecessary reassignment!
  assert.equal(ch.suggestedOwner, 'Aina')
  assert.ok(ch.suggestedSessions.length >= 1)
})

test('assessReplanningTriggers detects effort overrun, delayed prerequisite cascading, availability conflict, and requirement changes', () => {
  const assessment = assessReplanningTriggers({
    today: '2026-12-10',
    projectDeadline: '2026-12-18',
    members: MEMBERS,
    memberPreferences: PREFS,
    tasks: [
      {
        id: 't-prereq',
        title: 'Database schema',
        owner: 'Aina',
        status: 'In progress',
        due: '2026-12-15',
        targetDate: '2026-12-09', // missed!
        estimatedHours: 2,
        remainingHours: 4 // effort overrun!
      },
      {
        id: 't-dep',
        title: 'Frontend integration',
        owner: 'Wei',
        status: 'To do',
        due: '2026-12-17',
        targetDate: '2026-12-12',
        estimatedHours: 3,
        dependsOnTaskIds: ['t-prereq']
      }
    ],
    calendarEvents: [
      { id: 'ai-task-p1-t-dep', sourceTaskId: 't-dep', title: 'Frontend integration', date: '2026-12-11', start: '10:00', end: '12:00' }
    ],
    availability: [
      { member: 'Wei', userId: 'u2', date: '2026-12-11', start: '10:30', end: '11:30', kind: 'busy' }
    ],
    requirementsChanged: true
  })

  assert.equal(assessment.needsReplanning, true)
  const codes = new Set(assessment.triggers.map((t) => t.code))
  assert.ok(codes.has('TARGET_MISSED'))
  assert.ok(codes.has('EFFORT_OVERRUN'))
  assert.ok(codes.has('PREREQUISITE_DELAYED'))
  assert.ok(codes.has('AVAILABILITY_CONFLICT'))
  assert.ok(codes.has('REQUIREMENTS_CHANGED'))
  assert.ok(assessment.affectedTaskIds.includes('t-prereq'))
  assert.ok(assessment.affectedTaskIds.includes('t-dep'))
})

test('Idempotency fingerprint prevents repeated replanning assessments when project conditions are unchanged', async () => {
  const workspace = {
    project: { id: 'p1', name: 'CampusPulse', due: '2026-12-16' },
    today: '2026-12-10',
    members: MEMBERS,
    memberPreferences: PREFS,
    tasks: [
      { id: 't1', title: 'API', owner: 'Aina', status: 'In progress', due: '2026-12-16', targetDate: '2026-12-09', estimatedHours: 2 }
    ],
    availability: [],
    events: []
  }

  const first = await runAdaptiveReplanning({ projectId: 'p1', workspace })
  assert.equal(first.skipped, false)
  assert.ok(first.fingerprint)

  // Calling again with same fingerprint -> skipped without re-running!
  const second = await runAdaptiveReplanning({ projectId: 'p1', workspace, lastFingerprint: first.fingerprint })
  assert.equal(second.skipped, true)
  assert.equal(second.unchanged, true)
  assert.equal(second.proposal, null)

  // Updating remaining effort changes the fingerprint -> runs again!
  workspace.tasks[0].remainingHours = 5
  const fpChanged = computeReplanFingerprint({ tasks: workspace.tasks, today: '2026-12-10', projectDeadline: '2026-12-16' })
  assert.notEqual(fpChanged, first.fingerprint)
  const third = await runAdaptiveReplanning({ projectId: 'p1', workspace, lastFingerprint: first.fingerprint })
  assert.equal(third.skipped, false)
  assert.equal(third.needsReplanning, true)
})

test('Replanning suggests workload redistribution ONLY when current owner lacks capacity, and flags infeasible recovery with mandatory rubric advice', async () => {
  // Case A: Aina is completely booked Dec 10–11, Wei is free -> suggests reassigning to Wei
  const redistRes = await runAdaptiveReplanning({
    projectId: 'p1',
    workspace: {
      project: { id: 'p1', name: 'CampusPulse', due: '2026-12-11' },
      today: '2026-12-10',
      members: MEMBERS,
      memberPreferences: PREFS,
      tasks: [
        { id: 't1', title: 'Urgent module', owner: 'Aina', status: 'In progress', due: '2026-12-11', targetDate: '2026-12-09', estimatedHours: 4, remainingHours: 4 }
      ],
      availability: [
        { member: 'Aina', userId: 'u1', date: '2026-12-10', start: '09:00', end: '18:00', kind: 'busy' },
        { member: 'Aina', userId: 'u1', date: '2026-12-11', start: '09:00', end: '18:00', kind: 'busy' }
      ],
      events: []
    }
  })
  assert.equal(redistRes.proposal.feasible, true)
  assert.equal(redistRes.proposal.changes[0].redistributed, true)
  assert.equal(redistRes.proposal.changes[0].suggestedOwner, 'Wei')

  // Case B: Infeasible recovery (25h remaining with only 2 days left across 2 members capped at 4h/day)
  const infeasibleRes = await runAdaptiveReplanning({
    projectId: 'p1',
    workspace: {
      project: { id: 'p1', name: 'CampusPulse', due: '2026-12-11' },
      today: '2026-12-10',
      members: MEMBERS,
      memberPreferences: PREFS,
      tasks: [
        { id: 't-huge', title: 'Full system rewrite', owner: 'Aina', status: 'To do', due: '2026-12-11', targetDate: '2026-12-09', estimatedHours: 25, remainingHours: 25 }
      ],
      availability: [],
      events: [],
      rubric: { content: '- Must deliver atomic reservation endpoint.\n- Required deliverable: 5-minute demo video.' }
    }
  })
  assert.equal(infeasibleRes.proposal.feasible, false)
  assert.equal(infeasibleRes.proposal.changes[0].officialDeadline, '2026-12-11') // NEVER silently postponed!
  assert.ok(infeasibleRes.proposal.priorityAdvice.some((p) => /mandatory|prioritise/i.test(p)))
  assert.ok(infeasibleRes.proposal.mandatoryRubricItems.length >= 1)
})

test('Replanning degrades gracefully when ILMU returns malformed JSON or throws, and enriches cleanly when ILMU succeeds', async () => {
  const baseWorkspace = {
    project: { id: 'p1', name: 'CampusPulse', due: '2026-12-16' },
    today: '2026-12-10',
    members: MEMBERS,
    memberPreferences: PREFS,
    tasks: [
      { id: 't1', title: 'API', owner: 'Aina', status: 'In progress', due: '2026-12-16', targetDate: '2026-12-09', remainingHours: 2 }
    ],
    availability: [],
    events: []
  }

  // Malformed ILMU JSON -> deterministic plan still returned cleanly
  const badAi = await runAdaptiveReplanning({
    projectId: 'p1',
    workspace: baseWorkspace,
    apiKey: 'test-key',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async text() { return JSON.stringify({ choices: [{ message: { content: 'NOT JSON' } }] }) }
    })
  })
  assert.equal(badAi.proposal.aiEnhanced, false)
  assert.equal(badAi.proposal.feasible, true)

  // Valid ILMU JSON -> enriches summary & explanation
  const goodAi = await runAdaptiveReplanning({
    projectId: 'p1',
    workspace: baseWorkspace,
    apiKey: 'test-key',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                summary: 'Calm recovery plan shifts Aina to Dec 10 while keeping Dec 16 official deadline safe.',
                taskExplanations: [{ taskId: 't1', explanation: 'Moved target to Dec 10 with 6 days of buffer.' }]
              })
            }
          }]
        })
      }
    })
  })
  assert.equal(goodAi.proposal.aiEnhanced, true)
  assert.match(goodAi.proposal.summary, /Calm recovery plan/i)
  assert.match(goodAi.proposal.changes[0].explanation, /Dec 10/)
})

test('applyReplanProposal preserves official deadline and original target while appending planningHistory', async () => {
  setActivePinia(createPinia())
  const store = useProjectStore()
  const pid = store.selected

  await store.addTask({
    title: 'Prototype ranking',
    owner: 'You',
    due: '2026-12-20',
    targetDate: '2026-12-12',
    estimatedHours: 3,
    priority: 'High'
  })
  const task = store.projectTasks.find((t) => t.title === 'Prototype ranking')
  assert.ok(task)

  store.replanProposalsByProject = {
    ...store.replanProposalsByProject,
    [pid]: {
      id: 'replan-1',
      status: 'pending',
      feasible: true,
      fingerprint: 'fp-123',
      changes: [
        {
          taskId: String(task.id),
          title: task.title,
          officialDeadline: '2026-12-20',
          originalTargetDate: '2026-12-12',
          previousTargetDate: '2026-12-12',
          revisedTargetDate: '2026-12-16',
          currentOwner: 'You',
          suggestedOwner: 'You',
          redistributed: false,
          explanation: 'Recovered after missed target with 4 days review buffer.',
          suggestedSessions: [{ date: '2026-12-15', start: '10:00', end: '11:30' }]
        }
      ]
    }
  }

  const ok = await store.applyReplanProposal()
  assert.equal(ok, true)
  assert.equal(task.due, '2026-12-20') // Official deadline strictly preserved!
  assert.equal(task.targetDate, '2026-12-12') // Original target preserved!
  assert.equal(task.revisedTargetDate, '2026-12-16') // Revised target applied!
  assert.ok(task.planningHistory.some((h) => h.type === 'replan' && h.newTarget === '2026-12-16'))
  assert.equal(store.activeReplanProposal, null)
})
