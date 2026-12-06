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
  computeLiveMetrics,
  buildProjectKnowledgeDocuments,
  chunkDocumentText,
  retrieveHybridContext,
  createUserSupabaseClient
} from '../server/rag.js'
import {
  normalizeAllocationProposal,
  runTaskDistributionAssistant
} from '../server/taskDistribution.js'
import {
  parseDurationHoursStrict,
  buildTaskDistributionReportContext,
  generateTaskDistributionReport
} from '../server/taskDistributionReport.js'
import { buildTaskDistributionReportHtml } from '../src/utils/taskDistributionReportPdf.js'
import { useAskSyncyStore } from '../src/stores/askSyncy.js'
import { useProjectStore } from '../src/stores/project.js'
import { renderMarkdown } from '../src/utils/markdown.js'

// ===== Routing Tests =====
test('Ask Syncy intent router separates factual RAG, analysis RAG, task distribution, general, and ambiguous queries', () => {
  assert.deepEqual(
    [classifyIntentDeterministic('Who is assigned to Task A?').intent, classifyIntentDeterministic('Who is assigned to Task A?').pipeline],
    [INTENTS.PROJECT_INFORMATION, 'rag']
  )
  assert.deepEqual(
    [classifyIntentDeterministic('Assign Task A to someone suitable').intent, classifyIntentDeterministic('Assign Task A to someone suitable').pipeline],
    [INTENTS.TASK_DISTRIBUTION, 'task_distribution']
  )
  assert.deepEqual(
    [classifyIntentDeterministic('How many tasks are incomplete?').intent, classifyIntentDeterministic('How many tasks are incomplete?').pipeline],
    [INTENTS.PROJECT_INFORMATION, 'rag']
  )
  assert.deepEqual(
    [classifyIntentDeterministic('Rebalance the team workload').intent, classifyIntentDeterministic('Rebalance the team workload').pipeline],
    [INTENTS.TASK_DISTRIBUTION, 'task_distribution']
  )
  assert.deepEqual(
    [classifyIntentDeterministic('Give me a project overview').intent, classifyIntentDeterministic('Give me a project overview').pipeline],
    [INTENTS.PROJECT_INFORMATION, 'rag']
  )
  assert.deepEqual(
    [classifyIntentDeterministic('Are we on track?').intent, classifyIntentDeterministic('Are we on track?').pipeline],
    [INTENTS.PROJECT_ANALYSIS, 'rag']
  )
  assert.deepEqual(
    [classifyIntentDeterministic('Who contributes the most?').intent, classifyIntentDeterministic('Who contributes the most?').pipeline],
    [INTENTS.PROJECT_ANALYSIS, 'rag']
  )
  assert.deepEqual(
    [classifyIntentDeterministic('Hello Syncy').intent, classifyIntentDeterministic('Hello Syncy').pipeline],
    [INTENTS.GENERAL_CONVERSATION, 'general']
  )
  assert.deepEqual(
    [classifyIntentDeterministic('Explain how Task Distribution works').intent, classifyIntentDeterministic('Explain how Task Distribution works').pipeline],
    [INTENTS.GENERAL_CONVERSATION, 'general']
  )
  assert.equal(classifyIntentDeterministic('tasks?').intent, INTENTS.AMBIGUOUS)
})

test('handleAskSyncyPayload asks for clarification on ambiguous messages without running RAG or task distribution', async () => {
  const res = await handleAskSyncyPayload({ message: 'help' })
  assert.equal(res.intent, INTENTS.AMBIGUOUS)
  assert.equal(res.pipeline, PIPELINES.AMBIGUOUS)
  assert.equal(res.clarificationNeeded, true)
  assert.equal(res.proposal, null)
  assert.match(res.reply, /clarify/i)
})

// ===== RAG & Live Metrics Tests =====
test('RAG computeLiveMetrics and knowledge documents reflect live DB updates and multi-module integrations accurately', async () => {
  const snapshot = {
    dataSource: 'supabase_live',
    today: '2026-12-06',
    project: { id: 'p1', name: 'Sustainable Campus', course: 'ENV302', due: '2026-12-10', budget: 500 },
    members: [
      { id: 'u1', name: 'Alice', role: 'Frontend', skills: ['Vue', 'CSS'] },
      { id: 'u2', name: 'Bob', role: 'Backend', skills: ['Postgres', 'Node'] }
    ],
    tasks: [
      { id: 't1', title: 'Build UI', owner: 'Alice', due: '2026-12-04', status: 'In progress', priority: 'High' },
      { id: 't2', title: 'Setup DB', owner: 'Bob', due: '2026-12-03', status: 'Done', priority: 'High' },
      { id: 't3', title: 'Write QA tests', owner: 'Alice', due: '2026-12-09', status: 'To do', priority: 'Medium' }
    ],
    expenses: [{ id: 'e1', name: 'Cloud credits', owner: 'Bob', amount: 120, date: '2026-12-02' }],
    events: [{ id: 'ev1', title: 'Team Sync', date: '2026-12-07', start: '10:00', end: '11:00', kind: 'team' }],
    availability: [{ id: 'a1', member: 'Alice', date: '2026-12-07', start: '14:00', end: '16:00', kind: 'busy', note: 'Lecture' }],
    meetings: [{ id: 'm1', title: 'Sprint Review', date: '2026-12-08', start_time: '09:00', end_time: '10:00', status: 'confirmed' }],
    github: {
      completionPercent: 60,
      repository: { fullName: 'team/campus', htmlUrl: 'https://github.com/team/campus' },
      recentCommits: [{ sha: 'abc1234', message: 'Add schema', author_name: 'Bob', committed_at: '2026-12-05' }],
      pullRequests: [{ pr_number: 4, title: 'UI Polish', creator_username: 'Alice', status: 'merged' }]
    },
    gdocs: {
      completionPercent: 50,
      documents: [{ document_id: 'doc1', title: 'Final Report', owner_name: 'Alice' }],
      recentRevisions: [{ modified_at: '2026-12-05', editor_name: 'Alice', section_name: 'Methodology', change_type: 'modified' }]
    },
    rubric: { fileName: 'rubric.pdf', content: 'Include methodology, architecture diagram, and budget summary.' }
  }

  const metrics = computeLiveMetrics(snapshot)
  assert.equal(metrics.totalTasks, 3)
  assert.equal(metrics.doneCount, 1)
  assert.equal(metrics.incompleteCount, 2)
  assert.equal(metrics.completionPercent, 33)
  assert.equal(metrics.overdueCount, 1)
  assert.equal(metrics.overdueTasks[0].title, 'Build UI')
  assert.equal(metrics.spent, 120)
  assert.equal(metrics.remainingBudget, 380)
  assert.equal(metrics.githubCommitCount, 1)
  assert.equal(metrics.gdocsRevisionCount, 1)

  const docs = buildProjectKnowledgeDocuments(snapshot, metrics)
  assert.ok(docs.some(d => d.sourceType === 'github_activity' && d.content.includes('Add schema')))
  assert.ok(docs.some(d => d.sourceType === 'google_docs_activity' && d.content.includes('Methodology')))
  assert.ok(docs.some(d => d.sourceType === 'budget_expenses' && d.content.includes('Cloud credits')))

  const chunks = await retrieveHybridContext({
    query: 'Which tasks are overdue and what is our GitHub activity?',
    snapshot,
    metrics,
    matchCount: 5
  })
  assert.ok(chunks.length > 0)
  assert.ok(chunks.some(c => c.sourceType === 'tasks' || c.sourceType === 'github_activity' || c.sourceType === 'project_overview'))

  // Permission guard: no accessToken -> never builds a Supabase client
  assert.equal(createUserSupabaseClient({ supabaseUrl: 'https://example.supabase.co', supabaseAnonKey: 'anon', accessToken: '' }), null)
  assert.ok(chunkDocumentText('a\n'.repeat(1200), 400, 50).length > 1)
})

// ===== Task Distribution & Confirmation Gate Tests =====
test('Task Distribution asks for missing details when no tasks or requirements exist, and never auto-saves proposals', async () => {
  const emptyDist = await runTaskDistributionAssistant({
    message: 'Distribute tasks',
    workspace: { project: { id: 'p2', name: 'Empty Project' }, members: [{ name: 'Alice' }], tasks: [] }
  })
  assert.equal(emptyDist.clarificationNeeded, true)
  assert.equal(emptyDist.proposal, null)

  const proposal = normalizeAllocationProposal({
    summary: 'Balanced 2 tasks across Alice and Bob.',
    allocations: [
      { title: 'Build frontend', owner: 'Alice', priority: 'High', effort: '4h', due: '2026-12-08', reason: 'Strong Vue skills' },
      { title: 'Design API', owner: 'UnknownPerson', priority: 'Medium', effort: '6h', due: '2026-12-09', reason: 'Backend match' }
    ],
    imbalanceNotes: ['Bob carries slightly higher backend hours.'],
    recommendations: ['Pair review before freeze.']
  }, { members: [{ name: 'Alice' }, { name: 'Bob' }], today: '2026-12-06' })

  assert.equal(proposal.requiresConfirmation, true)
  assert.equal(proposal.status, 'pending')
  assert.equal(proposal.allocations[0].owner, 'Alice')
  assert.equal(proposal.allocations[1].owner, 'Bob') // Fallback strictly stays within authorized members
  assert.equal(proposal.stats.totalEstimatedHours, 10)

  // Pinia store confirmation vs discard test (must not overwrite tasks until confirmed!)
  setActivePinia(createPinia())
  const projectStore = useProjectStore()
  // Members start empty for created workspaces — seed one so the proposal has a valid owner
  projectStore.members = [{ name: 'Alice' }]
  const askStore = useAskSyncyStore()
  // Seed first-generated tasks onto the project before redistributing via Ask Syncy
  projectStore.selected = 'campus'
  await projectStore.addTask({ title: 'First Generated Old Task', owner: 'Alice', priority: 'Low', due: '2026-12-07' })
  const countBeforeConfirm = projectStore.projectTasks.length
  assert.ok(projectStore.projectTasks.some(t => t.title === 'First Generated Old Task'))

  askStore.messagesByProject['campus'] = [{
    id: 'msg-1',
    role: 'assistant',
    intent: INTENTS.TASK_DISTRIBUTION,
    pipeline: 'task_distribution',
    text: 'Proposal ready',
    proposal: {
      ...proposal,
      allocations: [
        // Members start empty for new projects; fall back to 'You' so the
        // confirmation flow doesn't depend on a seeded demo roster.
        { id: 'x1', title: 'New QA Verification', owner: projectStore.members[0]?.name || 'You', priority: 'High', effort: '2h', due: '2026-12-09', reason: 'Needs final check' }
      ]
    }
  }]

  // Before confirmation: untouched
  assert.equal(projectStore.projectTasks.length, countBeforeConfirm)

  // Confirm -> deletes superseded/previous first-generated tasks and keeps ONLY finalized allocations
  const confirmed = await askStore.confirmProposal({ projectId: 'campus', msgId: 'msg-1', projectStore })
  assert.equal(confirmed, true)
  assert.equal(askStore.messagesByProject['campus'][0].proposal.status, 'confirmed')
  assert.equal(projectStore.projectTasks.length, 1)
  assert.equal(projectStore.distributedTasks.length, 1)
  assert.equal(projectStore.projectTasks[0].title, 'New QA Verification')
  assert.ok(!projectStore.projectTasks.some(t => t.title === 'First Generated Old Task'))

  // Discard -> status updates and tasks remain untouched
  askStore.messagesByProject['campus'].push({
    id: 'msg-2',
    role: 'assistant',
    text: 'Proposal 2',
    proposal: { status: 'pending', allocations: [{ id: 'x2', title: 'Should not be added', owner: 'You' }] }
  })
  askStore.discardProposal({ projectId: 'campus', msgId: 'msg-2' })
  assert.equal(askStore.messagesByProject['campus'][1].proposal.status, 'discarded')
  assert.ok(!projectStore.projectTasks.some(t => t.title === 'Should not be added'))
})

// ===== Markdown Sanitization Test =====
test('renderMarkdown escapes HTML and renders tables cleanly', () => {
  const html = renderMarkdown('| Member | Hours |\n|---|---|\n| Alice | **6h** |\n\n<script>alert(1)</script>')
  assert.match(html, /<table class="md-table">/)
  assert.match(html, /<strong>6h<\/strong>/)
  assert.ok(!html.includes('<script>'))
})

// ===== AI Task Distribution Report Generator Tests =====
test('parseDurationHoursStrict parses valid durations and never invents missing estimates', () => {
  assert.deepEqual(parseDurationHoursStrict('4h'), { hours: 4, provided: true, unitNote: '4h' })
  assert.deepEqual(parseDurationHoursStrict('1.5d'), { hours: 9, provided: true, unitNote: '1.5d (9h)' })
  assert.deepEqual(parseDurationHoursStrict('30m'), { hours: 0.5, provided: true, unitNote: '30m' })
  assert.equal(parseDurationHoursStrict('').provided, false)
  assert.equal(parseDurationHoursStrict('Not specified').hours, 0)
  assert.equal(parseDurationHoursStrict('Not specified').provided, false)
})

test('Task Distribution Report builds all 9 sections, flags missing info without fabrication, distinguishes proposal vs confirmed, and exports PDF HTML', async () => {
  assert.equal(classifyIntentDeterministic('Generate a task distribution report').intent, INTENTS.TASK_DISTRIBUTION)

  const workspace = {
    today: '2026-12-06',
    project: { id: 'p-rep', name: 'Smart Grid <Lab>', course: 'SKEE3732', due: 'TBD' },
    members: [
      { id: 'u1', name: 'Alice', role: 'Frontend', skills: ['Vue', 'CSS'] },
      { id: 'u2', name: 'Bob', role: 'member', skills: [] } // Missing skills & availability
    ],
    tasks: [
      { id: 't1', title: 'Build UI Dashboard', owner: 'Alice', status: 'In progress', priority: 'High', due: '2026-12-08', effort: '4h' }
    ],
    availability: [
      { id: 'av1', member: 'Alice', date: '2026-12-08', start: '09:00', end: '12:00', kind: 'busy', note: 'Exam' }
    ],
    rubric: { fileName: '', content: '' }
  }

  const proposal = {
    status: 'pending',
    allocations: [
      {
        id: 't1',
        title: 'Build UI Dashboard',
        owner: 'Alice',
        initialOwner: 'Alice',
        priority: 'High',
        due: '2026-12-08',
        effort: '4h',
        sourceEffort: '4h',
        requiredSkills: ['Vue'],
        reason: 'Matches Alice Vue skillset'
      },
      {
        id: 't2',
        title: 'Hardware Testing',
        owner: 'Bob',
        initialOwner: 'Alice',
        editedByUser: true,
        priority: 'Medium',
        due: '',
        effort: 'Not specified',
        requiredSkills: ['Oscilloscope'],
        reason: 'Reassigned to balance workload'
      }
    ],
    recommendations: ['Confirm missing task duration for Hardware Testing.']
  }

  const ctx = buildTaskDistributionReportContext({ snapshot: workspace, proposal, workspace, generatedBy: 'Alice' })

  // Workload strictly sums actual duration (4h) without fabricating missing duration (0h)
  assert.equal(ctx.workload.totalHours, 4)
  assert.equal(ctx.workload.explicitDurationTasks, 1)
  assert.equal(ctx.workload.missingDurationCount, 1)

  // Missing info flags exact gaps without fabrication
  assert.ok(ctx.missingInformation.some(m => m.includes('deadline')))
  assert.ok(ctx.missingInformation.some(m => m.includes('Bob')))
  assert.ok(ctx.missingInformation.some(m => m.includes('Hardware Testing')))

  // Distinguishes AI recommendation vs User-Modified before confirmation
  assert.match(ctx.allocations[0].assignmentState, /AI Recommendation/i)
  assert.match(ctx.allocations[1].assignmentState, /User-Modified/i)

  // Skill check flags Bob's missing skills without guessing
  assert.match(ctx.skillMatching.rows[1].matchStatus, /not recorded/i)

  // Generate full report (deterministic offline fallback without ILMU API key)
  const report = await generateTaskDistributionReport({ proposal, projectId: 'p-rep', workspace, generatedBy: 'Alice' })
  assert.ok(report.narratives.executiveSummary.length > 20)
  assert.equal(report.meta.approvalStatus, 'pending')

  // PDF HTML includes all 9 sections, SVG charts, and escapes project name XSS
  const pdfHtml = buildTaskDistributionReportHtml(report)
  assert.ok(!pdfHtml.includes('<Lab>'))
  assert.ok(pdfHtml.includes('&lt;Lab&gt;'))
  for (let n = 1; n <= 9; n++) {
    assert.ok(pdfHtml.includes(`<h2>${n}. `), `Missing section ${n} in PDF HTML`)
  }
  assert.match(pdfHtml, /<svg[^>]+aria-label="Workload distribution bar chart"/)

  // Store synchronization: confirming proposal marks linked report as confirmed
  setActivePinia(createPinia())
  const projectStore = useProjectStore()
  const askStore = useAskSyncyStore()
  const pid = projectStore.selected
  report.sourceMsgId = 'msg-rep-1'
  askStore.messagesByProject[pid] = [{
    id: 'msg-rep-1',
    role: 'assistant',
    text: 'Allocation proposal',
    proposal: { ...proposal, reportId: report.id }
  }]
  askStore.reportsByProject[pid] = [report]

  const ok = await askStore.confirmProposal({ projectId: pid, msgId: 'msg-rep-1', projectStore })
  assert.equal(ok, true)
  assert.equal(askStore.reportsByProject[pid][0].meta.approvalStatus, 'confirmed')
  assert.match(askStore.reportsByProject[pid][0].allocations[0].assignmentState, /^Confirmed/)
})
