import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import {
  classifyIntentDeterministic,
  handleAskSyncyPayload,
  INTENTS,
  PIPELINES
} from '../server/askSyncy.js'
import {
  prepareProjectAction,
  executePendingAction,
  cancelPendingAction,
  fetchActionAuditLogs,
  parseGithubRepoUrl,
  parseGoogleDocsUrl,
  detectScheduleConflicts,
  normalizeWorkflowStatus
} from '../server/actions.js'
import { useAskSyncyStore } from '../src/stores/askSyncy.js'
import { useProjectStore } from '../src/stores/project.js'
import { useMeetingsStore } from '../src/stores/meetings.js'

function makeWorkspace(overrides = {}) {
  return {
    today: '2026-12-06',
    project: { id: 'proj-alpha', name: 'Project Alpha', course: 'SKEE3732', due: '2026-12-20', budget: 500, status: 'To do' },
    members: [
      { id: 'u1', name: 'Alice', role: 'Lead', skills: ['Vue', 'Control'] },
      { id: 'u2', name: 'Bob', role: 'Hardware', skills: ['Electronics'] }
    ],
    tasks: [
      { id: 't1', title: 'Setup Motor Rig', owner: 'Bob', status: 'In progress', priority: 'High', due: '2026-12-10' }
    ],
    expenses: [
      { id: 'exp-1', name: 'Motor Controller', owner: 'Bob', amount: 150, date: '2026-12-02', quantity: 1, unitPrice: 150 }
    ],
    meetings: [
      { id: 'mtg-1', title: 'Weekly Sync', date: '2026-12-08', start: '14:00', end: '15:00', status: 'proposed' }
    ],
    events: [],
    availability: [
      { id: 'av-1', member: 'Alice', date: '2026-12-11', start: '15:00', end: '17:00', kind: 'busy', note: 'Lab Session' }
    ],
    uploadedLinks: { github: [], gdocs: [] },
    github: {},
    gdocs: {},
    ...overrides
  }
}

test('Ask Syncy 3-mode router separates RAG reads, Task Distribution, Project Actions, and General Chat', () => {
  assert.equal(classifyIntentDeterministic('What links are connected to my project?').intent, INTENTS.PROJECT_INFORMATION)
  assert.equal(classifyIntentDeterministic('How much is our remaining budget?').intent, INTENTS.PROJECT_INFORMATION)
  assert.equal(classifyIntentDeterministic('Distribute tasks among our members').intent, INTENTS.TASK_DISTRIBUTION)
  assert.equal(classifyIntentDeterministic('Move our project from Undo to Review').intent, INTENTS.PROJECT_ACTION)
  assert.equal(classifyIntentDeterministic('Move our project from Undo to Review').pipeline, PIPELINES.PROJECT_ACTION)
  assert.equal(classifyIntentDeterministic('Add this GitHub repo: https://github.com/acme/synckita').intent, INTENTS.PROJECT_ACTION)
  assert.equal(classifyIntentDeterministic('Schedule a meeting on Friday at 3 PM').intent, INTENTS.PROJECT_ACTION)
  assert.equal(classifyIntentDeterministic('Add RM200 for motor controller').intent, INTENTS.PROJECT_ACTION)
  assert.equal(classifyIntentDeterministic('Increase our project budget to RM1,000').intent, INTENTS.PROJECT_ACTION)
  assert.equal(classifyIntentDeterministic('Change the motor controller price to RM250').intent, INTENTS.PROJECT_ACTION)
})

test('Project status actions validate workflow statuses, allow Undo-to-Review transition, support cancel, and audit success', async () => {
  const workspace = makeWorkspace()

  // Invalid target status rejected cleanly with valid options
  const invalidRes = await handleAskSyncyPayload({
    message: 'Move project status to BlockedStatus',
    projectId: 'proj-alpha',
    userId: 'u1',
    workspace
  })
  assert.equal(invalidRes.intent, INTENTS.PROJECT_ACTION)
  assert.equal(invalidRes.clarificationNeeded, true)
  assert.equal(invalidRes.pendingAction, null)
  assert.match(invalidRes.reply, /To do.*In progress.*Review.*Done/)
  assert.equal(normalizeWorkflowStatus('completed'), 'Done')

  // Prepare "Move project from Undo to Review" (Undo mentioned -> compares against current 'To do')
  const prep = await handleAskSyncyPayload({
    message: 'Move Project Alpha from Undo to Review',
    projectId: 'proj-alpha',
    userId: 'u1',
    workspace
  })
  assert.equal(prep.clarificationNeeded, false)
  assert.equal(prep.pendingAction.actionType, 'update_project_status')
  assert.equal(prep.pendingAction.status, 'PENDING')
  assert.equal(prep.pendingAction.proposedChanges.status, 'Review')

  // Execute with confirmation
  const exec = await executePendingAction({
    pendingActionId: prep.pendingAction.id,
    projectId: 'proj-alpha',
    authUserId: 'u1',
    workspace
  })
  assert.equal(exec.status, 'EXECUTED')
  assert.equal(exec.clientSync.status, 'Review')

  // Cancel test
  const prepCancel = await prepareProjectAction({
    message: 'Move project to Done',
    projectId: 'proj-alpha',
    authUserId: 'u1',
    workspace
  })
  const cancelled = await cancelPendingAction({
    pendingActionId: prepCancel.pendingAction.id,
    projectId: 'proj-alpha',
    authUserId: 'u1'
  })
  assert.equal(cancelled.status, 'CANCELLED')

  const logs = await fetchActionAuditLogs({ projectId: 'proj-alpha' })
  assert.ok(logs.logs.some(l => l.action_status === 'EXECUTED' && l.action_type === 'update_project_status'))
  assert.ok(logs.logs.some(l => l.action_status === 'CANCELLED'))
})

test('GitHub and Google Docs resource actions validate URLs, block duplicates & XSS, and execute cleanly', async () => {
  assert.equal(parseGithubRepoUrl('javascript:alert(1)'), null)
  assert.equal(parseGoogleDocsUrl('https://evil.com/doc/123'), null)
  assert.equal(parseGithubRepoUrl('https://github.com/acme/project-alpha').fullName, 'acme/project-alpha')
  assert.equal(parseGoogleDocsUrl('https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit').documentId, '1AbCdEfGhIjKlMnOpQrStUvWxYz')

  const workspace = makeWorkspace()

  // Add valid GitHub link
  const ghPrep = await prepareProjectAction({
    message: 'Add this GitHub repository to our project: https://github.com/acme/project-alpha',
    projectId: 'proj-alpha',
    authUserId: 'u1',
    workspace
  })
  assert.equal(ghPrep.clarificationNeeded, false)
  assert.equal(ghPrep.pendingAction.proposedChanges.fullName, 'acme/project-alpha')
  const ghExec = await executePendingAction({ pendingActionId: ghPrep.pendingAction.id, projectId: 'proj-alpha', authUserId: 'u1', workspace })
  assert.equal(ghExec.clientSync.type, 'github_link')

  // Duplicate link rejected cleanly
  const dupWorkspace = makeWorkspace({ uploadedLinks: { github: ['https://github.com/acme/project-alpha'], gdocs: [] } })
  const dupPrep = await prepareProjectAction({
    message: 'Add GitHub repo https://github.com/acme/project-alpha',
    projectId: 'proj-alpha',
    authUserId: 'u1',
    workspace: dupWorkspace
  })
  assert.equal(dupPrep.clarificationNeeded, true)
  assert.match(dupPrep.reply, /already linked/i)

  // Add Google Docs link
  const docPrep = await prepareProjectAction({
    message: 'Add Google Docs link https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit',
    projectId: 'proj-alpha',
    authUserId: 'u1',
    workspace
  })
  assert.equal(docPrep.clarificationNeeded, false)
  const docExec = await executePendingAction({ pendingActionId: docPrep.pendingAction.id, projectId: 'proj-alpha', authUserId: 'u1', workspace })
  assert.equal(docExec.clientSync.type, 'gdocs_link')
})

test('Meeting & schedule actions create meetings, detect availability conflicts, and reschedule without duplicating', async () => {
  const workspace = makeWorkspace()

  // Conflict detection (2026-12-06 is Sunday -> next Friday is 2026-12-11 where Alice is busy 15:00-17:00)
  const conflictCheck = detectScheduleConflicts({ date: '2026-12-11', start: '15:00', end: '16:00', snapshot: workspace })
  assert.ok(conflictCheck.warnings.some(w => w.includes('Alice')))
  assert.ok(conflictCheck.alternatives.length > 0)

  const createPrep = await prepareProjectAction({
    message: 'Schedule a team meeting on Friday at 3 PM for 1 hour',
    projectId: 'proj-alpha',
    authUserId: 'u1',
    workspace
  })
  assert.equal(createPrep.pendingAction.actionType, 'create_meeting')
  assert.equal(createPrep.pendingAction.proposedChanges.date, '2026-12-11')
  assert.ok(createPrep.pendingAction.warnings.some(w => w.includes('Alice')))

  const createExec = await executePendingAction({ pendingActionId: createPrep.pendingAction.id, projectId: 'proj-alpha', authUserId: 'u1', workspace })
  assert.equal(createExec.clientSync.type, 'create_meeting')

  // Reschedule existing meeting ('Weekly Sync' on 2026-12-08) -> uses update_meeting with original ID
  const updatePrep = await prepareProjectAction({
    message: 'Change Weekly Sync meeting to tomorrow at 4 PM',
    projectId: 'proj-alpha',
    authUserId: 'u1',
    workspace
  })
  assert.equal(updatePrep.pendingAction.actionType, 'update_meeting')
  assert.equal(updatePrep.pendingAction.targetRecordId, 'mtg-1')
  assert.equal(updatePrep.pendingAction.proposedChanges.date, '2026-12-07')
  assert.equal(updatePrep.pendingAction.proposedChanges.start, '16:00')
})

test('Budget actions add items, modify prices, update total budget, and compute deterministic RM totals', async () => {
  const workspace = makeWorkspace() // budget RM500, spent RM150 (remaining RM350)

  // Add RM200 new expense
  const addPrep = await prepareProjectAction({
    message: 'Add RM200 for Servo Shield',
    projectId: 'proj-alpha',
    authUserId: 'u1',
    workspace
  })
  assert.equal(addPrep.pendingAction.actionType, 'create_budget_item')
  assert.equal(addPrep.pendingAction.proposedChanges.amount, 200)
  assert.ok(addPrep.pendingAction.rows.some(r => r.field === 'Updated Expenditure' && r.proposed === 'RM 350.00'))
  assert.ok(addPrep.pendingAction.rows.some(r => r.field === 'Remaining Budget' && r.proposed === 'RM 150.00'))

  // Modify existing Motor Controller price (RM150 -> RM250)
  const modPrep = await prepareProjectAction({
    message: 'Change the Motor Controller price to RM250',
    projectId: 'proj-alpha',
    authUserId: 'u1',
    workspace
  })
  assert.equal(modPrep.pendingAction.actionType, 'update_budget_item')
  assert.equal(modPrep.pendingAction.targetRecordId, 'exp-1')
  assert.equal(modPrep.pendingAction.proposedChanges.amount, 250)
  assert.ok(modPrep.pendingAction.rows.some(r => r.field === 'Remaining Budget' && r.proposed === 'RM 250.00'))

  // Update overall budget to RM1,000
  const budPrep = await prepareProjectAction({
    message: 'Increase our project budget to RM1,000',
    projectId: 'proj-alpha',
    authUserId: 'u1',
    workspace
  })
  assert.equal(budPrep.pendingAction.actionType, 'update_project_budget')
  assert.equal(budPrep.pendingAction.proposedChanges.budget, 1000)
  const budExec = await executePendingAction({ pendingActionId: budPrep.pendingAction.id, projectId: 'proj-alpha', authUserId: 'u1', workspace })
  assert.equal(budExec.clientSync.budget, 1000)
})

test('Security checks enforce project ownership, user authorization, expiry, single-use, and stale-record invalidation', async () => {
  const workspace = makeWorkspace()

  // 1. Expired confirmation fails with 410
  const expiredPrep = await prepareProjectAction({
    message: 'Move project to Review',
    projectId: 'proj-alpha',
    authUserId: 'u1',
    ttlMs: -50,
    workspace
  })
  await assert.rejects(
    () => executePendingAction({ pendingActionId: expiredPrep.pendingAction.id, projectId: 'proj-alpha', authUserId: 'u1', workspace }),
    (err) => err.status === 410 && /expired/i.test(err.message)
  )

  // 2. Unauthorized project & unauthorized user fail with 403
  const validPrep = await prepareProjectAction({
    message: 'Move project to Review',
    projectId: 'proj-alpha',
    authUserId: 'u1',
    workspace
  })
  await assert.rejects(
    () => executePendingAction({ pendingActionId: validPrep.pendingAction.id, projectId: 'other-proj', authUserId: 'u1', workspace }),
    (err) => err.status === 403
  )
  await assert.rejects(
    () => executePendingAction({ pendingActionId: validPrep.pendingAction.id, projectId: 'proj-alpha', authUserId: 'intruder-user', workspace }),
    (err) => err.status === 403
  )

  // 3. Stale underlying record changed between preview and execute -> fails cleanly with 409
  const staleWorkspace = makeWorkspace({ project: { ...workspace.project, status: 'In progress' } })
  await assert.rejects(
    () => executePendingAction({ pendingActionId: validPrep.pendingAction.id, projectId: 'proj-alpha', authUserId: 'u1', workspace: staleWorkspace }),
    (err) => err.status === 409 && /changed/i.test(err.message)
  )

  // 4. Double execution prevented with 409
  const singleUsePrep = await prepareProjectAction({
    message: 'Move project to Review',
    projectId: 'proj-alpha',
    authUserId: 'u1',
    workspace
  })
  const firstRun = await executePendingAction({ pendingActionId: singleUsePrep.pendingAction.id, projectId: 'proj-alpha', authUserId: 'u1', workspace })
  assert.equal(firstRun.status, 'EXECUTED')
  await assert.rejects(
    () => executePendingAction({ pendingActionId: singleUsePrep.pendingAction.id, projectId: 'proj-alpha', authUserId: 'u1', workspace }),
    (err) => err.status === 409
  )

  // 5. Client store sync helper updates reactive project & meeting state without DB mocking leaks
  setActivePinia(createPinia())
  const projectStore = useProjectStore()
  const meetingsStore = useMeetingsStore()
  const askStore = useAskSyncyStore()
  projectStore.selected = 'campus'
  askStore.applyVerifiedClientSync({
    projectId: 'campus',
    clientSync: { type: 'update_project_status', status: 'Review' },
    projectStore,
    meetingsStore
  })
  assert.equal(projectStore.project.status, 'Review')
  askStore.applyVerifiedClientSync({
    projectId: 'campus',
    clientSync: { type: 'create_meeting', meeting: { id: 'm99', project: 'campus', title: 'QA Sync', date: '2026-12-09', start: '10:00', end: '11:00', status: 'proposed' } },
    projectStore,
    meetingsStore
  })
  assert.ok(meetingsStore.meetings.some(m => m.id === 'm99' && m.title === 'QA Sync'))
})
