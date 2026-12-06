import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildDeterministicFallbackPlan,
  extractMandatoryRequirements,
  validateAndRepairPlan
} from '../server/planValidator.js'
import { analyzeDocumentForTasks } from '../server/ilmu.js'

const MEMBERS = [
  { id: 'u-early', name: 'Aina', role: 'Backend', skills: ['API', 'SQL'] },
  { id: 'u-bal', name: 'Wei', role: 'Frontend', skills: ['Vue', 'CSS'] },
  { id: 'u-df', name: 'Farah', role: 'Research', skills: ['Writing', 'Testing'] }
]

const MEMBER_PREFS = {
  'u-early': { workingStyle: 'early_planner', preferredWorkStart: '09:00', preferredWorkEnd: '18:00', preferredSessionMinutes: 90, maxDailyWorkloadHours: 4 },
  'u-bal': { workingStyle: 'balanced', preferredWorkStart: '09:00', preferredWorkEnd: '20:00', preferredSessionMinutes: 90, maxDailyWorkloadHours: 4 },
  'u-df': { workingStyle: 'deadline_focused', preferredWorkStart: '10:00', preferredWorkEnd: '22:00', preferredSessionMinutes: 90, maxDailyWorkloadHours: 4 }
}

test('validateAndRepairPlan personalizes target dates per working style and keeps targets separate from official deadline', () => {
  const res = validateAndRepairPlan({
    today: '2026-12-07',
    projectDeadline: '2026-12-16',
    members: MEMBERS,
    memberPreferences: MEMBER_PREFS,
    tasks: [
      { id: 't1', title: 'Build API schema', owner: 'Aina', ownerUserId: 'u-early', priority: 'High', due: '2026-12-16', estimatedHours: 3 },
      { id: 't2', title: 'Design dashboard UI', owner: 'Wei', ownerUserId: 'u-bal', priority: 'Medium', due: '2026-12-16', estimatedHours: 3 },
      { id: 't3', title: 'Compile bibliography', owner: 'Farah', ownerUserId: 'u-df', priority: 'Low', due: '2026-12-16', estimatedHours: 2 }
    ]
  })

  assert.equal(res.valid, true)
  const aina = res.tasks.find((t) => t.id === 't1')
  const wei = res.tasks.find((t) => t.id === 't2')
  const farah = res.tasks.find((t) => t.id === 't3')

  // Early Planner (Dec 14) < Balanced (Dec 15) < Deadline-Focused (Dec 16 with ~5h buffer)
  assert.equal(aina.targetDate, '2026-12-14')
  assert.equal(wei.targetDate, '2026-12-15')
  assert.equal(farah.targetDate, '2026-12-16')
  assert.equal(aina.officialDeadline, '2026-12-16')
  assert.equal(wei.officialDeadline, '2026-12-16')
  assert.ok(aina.suggestedSessions.length >= 1)
  assert.ok(res.assumptions.some((a) => /confirmed availability/i.test(a)))
})

test('validateAndRepairPlan enforces dependencies overriding personal working styles and detects cycles & unresolved refs', () => {
  // Farah is Deadline-Focused, but Aina (Early Planner, target Dec 14) depends on Farah -> Farah must finish by Dec 13
  const depRes = validateAndRepairPlan({
    today: '2026-12-07',
    projectDeadline: '2026-12-16',
    members: MEMBERS,
    memberPreferences: MEMBER_PREFS,
    tasks: [
      { id: 't-research', title: 'Requirements spec', owner: 'Farah', ownerUserId: 'u-df', priority: 'High', due: '2026-12-16', estimatedHours: 2 },
      { id: 't-api', title: 'Implement API', owner: 'Aina', ownerUserId: 'u-early', priority: 'High', due: '2026-12-16', estimatedHours: 3, dependsOn: ['t-research'] }
    ]
  })
  const research = depRes.tasks.find((t) => t.id === 't-research')
  const api = depRes.tasks.find((t) => t.id === 't-api')
  assert.ok(research.targetDate < api.targetDate, `Expected prerequisite ${research.targetDate} < dependent ${api.targetDate}`)

  // Circular dependency + unresolved dependency trigger requiresRevision
  const cycleRes = validateAndRepairPlan({
    today: '2026-12-07',
    projectDeadline: '2026-12-16',
    members: MEMBERS,
    memberPreferences: MEMBER_PREFS,
    tasks: [
      { id: 'c1', title: 'Task A', owner: 'Aina', due: '2026-12-14', dependsOn: ['c2', 'nonexistent-task'] },
      { id: 'c2', title: 'Task B', owner: 'Wei', due: '2026-12-15', dependsOn: ['c1'] }
    ]
  })
  assert.equal(cycleRes.valid, false)
  assert.equal(cycleRes.requiresRevision, true)
  assert.ok(cycleRes.errors.some((e) => e.code === 'CIRCULAR_DEPENDENCY'))
  assert.ok(cycleRes.errors.some((e) => e.code === 'UNRESOLVED_DEPENDENCY'))
})

test('validateAndRepairPlan flags invalid owners, targets past official deadlines, session conflicts, workload imbalance, and missing rubric items', () => {
  const res = validateAndRepairPlan({
    today: '2026-12-07',
    projectDeadline: '2026-12-12',
    members: MEMBERS,
    memberPreferences: MEMBER_PREFS,
    existingTasks: [
      { id: 'ex1', title: 'Existing heavy module', owner: 'Aina', status: 'In progress', estimatedHours: 8, due: '2026-12-12' }
    ],
    availability: [
      { member: 'Wei', userId: 'u-bal', date: '2026-12-08', start: '10:00', end: '12:00', kind: 'available' },
      { member: 'Wei', userId: 'u-bal', date: '2026-12-09', start: '14:00', end: '16:00', kind: 'busy' }
    ],
    calendarEvents: [
      { date: '2026-12-08', start: '10:00', end: '11:00', title: 'Lecture' }
    ],
    rubricRequirements: ['System architecture diagram', 'Security testing report'],
    tasks: [
      {
        id: 't1',
        title: 'Unknown user task',
        owner: 'GhostUser',
        ownerUserId: 'u-fake',
        priority: 'High',
        due: '2026-12-12',
        targetDate: '2026-12-15', // later than official deadline!
        estimatedHours: 2
      },
      {
        id: 't2',
        title: 'Frontend layout',
        owner: 'Wei',
        ownerUserId: 'u-bal',
        priority: 'Medium',
        due: '2026-12-12',
        estimatedHours: 2,
        suggestedSessions: [
          { date: '2026-12-08', start: '10:00', end: '11:00' }, // clashes with Lecture
          { date: '2026-12-10', start: '14:00', end: '16:00' }  // outside confirmed availability
        ]
      }
    ]
  })

  // Invalid owner detected & reassigned to least loaded (not Aina who already has 8h existing workload!)
  assert.ok(res.errors.some((e) => e.code === 'INVALID_OWNER'))
  const t1 = res.tasks.find((t) => t.id === 't1')
  assert.notEqual(t1.owner, 'GhostUser')
  assert.notEqual(t1.owner, 'Aina')

  // Target past deadline caught and repaired without modifying official deadline
  assert.ok(res.errors.some((e) => e.code === 'TARGET_AFTER_DEADLINE'))
  assert.equal(t1.officialDeadline, '2026-12-12')
  assert.ok(t1.targetDate <= '2026-12-12')

  // Session conflict + unavailable member detected
  assert.ok(res.warnings.some((w) => w.code === 'SESSION_CONFLICT'))
  assert.ok(res.warnings.some((w) => w.code === 'UNAVAILABLE_MEMBER'))

  // Effort-based workload imbalance detected (Aina has 8h existing vs Farah/Wei)
  assert.ok(res.warnings.some((w) => w.code === 'WORKLOAD_IMBALANCE'))

  // Missing mandatory rubric requirements detected
  assert.ok(res.warnings.some((w) => w.code === 'MISSING_RUBRIC_REQUIREMENT'))
  assert.ok(res.missingRubricItems.includes('Security testing report'))
})

test('extractMandatoryRequirements extracts mandatory deliverables from brief text', () => {
  const reqs = extractMandatoryRequirements(`
    Assignment Brief:
    - Students must include a database ERD diagram.
    - Required deliverable: working REST API prototype.
    - General note: have fun!
  `)
  assert.equal(reqs.length, 2)
  assert.match(reqs[0], /database ERD/i)
  assert.match(reqs[1], /REST API prototype/i)
})

test('analyzeDocumentForTasks runs 1 targeted revision retry on circular dependencies and falls back safely on invalid JSON or API outage', async () => {
  // 1. Structural error -> triggers 1 revision call -> succeeds cleanly
  let callCount = 0
  const revisionFetch = async () => {
    callCount += 1
    const payload = callCount === 1
      ? {
          reply: 'Initial plan',
          summary: 'Draft',
          tasks: [
            { id: 'a', title: 'Draft spec', owner: 'Aina', ownerUserId: 'u-early', priority: 'High', due: '2026-12-15', targetDate: '2026-12-13', estimatedHours: 2, dependsOn: ['b'], explanation: 'Spec' },
            { id: 'b', title: 'Build UI', owner: 'Wei', ownerUserId: 'u-bal', priority: 'High', due: '2026-12-15', targetDate: '2026-12-14', estimatedHours: 3, dependsOn: ['a'], explanation: 'UI' }
          ]
        }
      : {
          reply: 'Fixed dependency order',
          summary: 'Validated plan',
          tasks: [
            { id: 'a', title: 'Draft spec', owner: 'Aina', ownerUserId: 'u-early', priority: 'High', due: '2026-12-15', targetDate: '2026-12-12', estimatedHours: 2, dependsOn: [], explanation: 'Early planner starts spec first' },
            { id: 'b', title: 'Build UI', owner: 'Wei', ownerUserId: 'u-bal', priority: 'High', due: '2026-12-15', targetDate: '2026-12-14', estimatedHours: 3, dependsOn: ['a'], explanation: 'Depends on spec' }
          ]
        }
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({ id: `cmpl-${callCount}`, choices: [{ message: { content: JSON.stringify(payload) } }] })
      }
    }
  }

  const revisedRes = await analyzeDocumentForTasks({
    documentText: 'Must deliver Draft spec and Build UI.',
    members: MEMBERS,
    memberPreferences: MEMBER_PREFS,
    projectName: 'Synkita Demo',
    projectDue: '2026-12-15',
    today: '2026-12-07',
    apiKey: 'test-key',
    fetchImpl: revisionFetch
  })
  assert.equal(callCount, 2)
  assert.equal(revisedRes.validation.valid, true)
  assert.equal(revisedRes.tasks.length, 2)

  // 2. Malformed ILMU response -> degrades safely to deterministic validated plan
  const malformedRes = await analyzeDocumentForTasks({
    documentText: 'Required deliverable: research report and prototype.',
    members: MEMBERS,
    memberPreferences: MEMBER_PREFS,
    projectName: 'Synkita Demo',
    projectDue: '2026-12-15',
    today: '2026-12-07',
    apiKey: 'test-key',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({ id: 'bad-1', choices: [{ message: { content: 'NOT VALID JSON AT ALL' } }] })
      }
    })
  })
  assert.equal(malformedRes.usedFallback, true)
  assert.ok(malformedRes.tasks.length >= 1)
  assert.ok(malformedRes.tasks.every((t) => t.targetDate <= t.officialDeadline))

  // 3. API outage with allowFallback: true -> continues functioning safely
  const outageRes = await analyzeDocumentForTasks({
    documentText: 'Mandatory deliverable: final pitch deck.',
    members: MEMBERS,
    memberPreferences: MEMBER_PREFS,
    projectName: 'Synkita Demo',
    projectDue: '2026-12-15',
    today: '2026-12-07',
    allowFallback: true,
    apiKey: 'test-key',
    fetchImpl: async () => { throw new Error('ECONNREFUSED') }
  })
  assert.equal(outageRes.usedFallback, true)
  assert.ok(outageRes.tasks.length >= 1)
})

test('buildDeterministicFallbackPlan balances assignments by effort capacity rather than task count alone', () => {
  const fb = buildDeterministicFallbackPlan({
    existingTasks: [
      { id: '1', title: 'Big backend engine', estimatedHours: 6, due: '2026-12-16', priority: 'High' },
      { id: '2', title: 'Small copy edit', estimatedHours: 1, due: '2026-12-16', priority: 'Low' },
      { id: '3', title: 'Small test tweak', estimatedHours: 1, due: '2026-12-16', priority: 'Low' },
      { id: '4', title: 'Small styling fix', estimatedHours: 1, due: '2026-12-16', priority: 'Low' }
    ],
    members: [
      { id: 'u1', name: 'Aina', skills: [] },
      { id: 'u2', name: 'Wei', skills: [] }
    ],
    memberPreferences: {
      u1: { workingStyle: 'balanced', maxDailyWorkloadHours: 4 },
      u2: { workingStyle: 'balanced', maxDailyWorkloadHours: 4 }
    },
    projectDeadline: '2026-12-16',
    today: '2026-12-07'
  })

  // Aina takes the 6h task (1 task = 6h); Wei takes all three 1h tasks (3 tasks = 3h) instead of splitting 2-vs-2 by count!
  const aina = fb.validation.workloadSummary.find((w) => w.member === 'Aina')
  const wei = fb.validation.workloadSummary.find((w) => w.member === 'Wei')
  assert.equal(aina.taskCount, 1)
  assert.equal(aina.plannedHours, 6)
  assert.equal(wei.taskCount, 3)
  assert.equal(wei.plannedHours, 3)
})
