import { todayKey } from '../src/utils/dateTime.js'
import { productivityPrefsFromDb } from '../src/utils/taskPlanning.js'
import crypto from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { createChatCompletionWithFallback, createIlmuEmbedding, getServerApiKey, HttpError, parseJsonResponse } from './ilmu.js'

const PGVECTOR_DIMS = 768

export const SYNCKITA_PLATFORM_GUIDE = [
  {
    sourceType: 'platform_guide',
    sourceId: 'overview',
    title: 'SyncKita Platform Overview & Navigation',
    content: [
      'SyncKita is a collaborative group project workspace with five main sections:',
      '1. Overview (/dashboard): Project completion percentage, task stats, upcoming schedule preview, team contributions summary, and quick actions.',
      '2. Project Setup (/setup): Create new projects, upload project briefs/rubrics (PDF, DOCX, TXT, MD), set team size, and invite teammates by email.',
      '3. Task Distribution (/distribution): Stage 1 reviews AI-distributed tasks (with Save to overview); Stage 2 provides Board (To Do, In Progress, Review, Complete), List, and Calendar views with drag-and-drop and inline task creation.',
      '4. Schedule (/meetings): Team calendar grid, Day/Week/Month/Full-24h views, My Availability busy/free blocks, AI Timetable Image Extraction, and Meeting Proposal + AI Best-Slot Finder with RSVP and Attendance tracking.',
      '5. Budget (/budget): Project budget tracker, total spent vs remaining budget, member expense shares, and receipt/expense logging.',
      '6. Syncy Assistant (/assistant): Workspace risk scan & teammate reminder drafts, Upload Project Link (GitHub & Google Docs), completion percentages for GitHub & Google Docs, Formal AI Performance & Task Distribution Report (PDF, Word, Markdown, CSV, JSON), plus detailed GitHub and Google Docs contribution dashboards.',
      '7. Ask Syncy (unified floating assistant): Combines RAG-based project Q&A/analysis (reads live database + knowledge base) with General AI Task Distribution (recommends fair, skill- and availability-aware task allocations for user review and confirmation).'
    ].join('\n')
  },
  {
    sourceType: 'platform_guide',
    sourceId: 'task_distribution_guide',
    title: 'How Task Distribution Works in SyncKita',
    content: [
      'Task Distribution in SyncKita analyzes project briefs, tasks, team roles/skills, workload, deadlines, and schedule availability to propose fair task allocations.',
      'Proposals are never applied automatically: users review the proposed assignments table, adjust assignees, priorities, efforts, or due dates if needed, and explicitly click Confirm & Apply to save them to the board and Supabase.'
    ].join('\n')
  }
]

const RAG_RESPONSE_FORMAT = {
  type: 'text',
  mime_type: 'application/json',
  schema: {
    type: 'object',
    properties: {
      reply: {
        type: 'string',
        description: 'Clear, well-structured Markdown answer using tables or bullet points where helpful. Separate verified facts from recommendations.'
      },
      citedSourceIds: {
        type: 'array',
        items: { type: 'string' },
        description: 'IDs of the context sources actually used to answer the question.'
      }
    },
    required: ['reply']
  }
}

export function createUserSupabaseClient({ supabaseUrl, supabaseAnonKey, accessToken } = {}) {
  const url = String(supabaseUrl || '').trim()
  const key = String(supabaseAnonKey || '').trim()
  const token = String(accessToken || '').trim()
  if (!url || !key || !token) return null
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } }
  })
}

function hashText(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex')
}

export function chunkDocumentText(text, maxChars = 750, overlapChars = 90) {
  const clean = String(text || '').trim()
  if (!clean) return []
  if (clean.length <= maxChars) return [clean]

  const lines = clean.split(/\n+/)
  const chunks = []
  let current = ''

  for (const line of lines) {
    if ((current ? `${current}\n${line}` : line).length <= maxChars) {
      current = current ? `${current}\n${line}` : line
    } else {
      if (current) chunks.push(current)
      if (line.length <= maxChars) {
        const tail = current ? current.slice(-overlapChars).trim() : ''
        current = tail && `${tail}\n${line}`.length <= maxChars ? `${tail}\n${line}` : line
      } else {
        for (let i = 0; i < line.length; i += Math.max(200, maxChars - overlapChars)) {
          chunks.push(line.slice(i, i + maxChars))
        }
        current = ''
      }
    }
  }
  if (current) chunks.push(current)
  return chunks
}

function normalizeStatusLabel(raw) {
  const map = { todo: 'To do', in_progress: 'In progress', review: 'Review', done: 'Done' }
  const s = String(raw || '').trim()
  return map[s] || s || 'To do'
}

export async function fetchLiveProjectSnapshot({
  projectId,
  workspace = {},
  supabaseClient = null
} = {}) {
  const base = {
    project: workspace.project || { id: projectId || '', name: 'Project', course: '', due: 'TBD', budget: 0 },
    today: workspace.today || todayKey(),
    members: Array.isArray(workspace.members) ? workspace.members : [],
    memberPreferences: workspace.memberPreferences && typeof workspace.memberPreferences === 'object'
      ? workspace.memberPreferences
      : {},
    tasks: Array.isArray(workspace.tasks) ? workspace.tasks : [],
    expenses: Array.isArray(workspace.expenses) ? workspace.expenses : [],
    events: Array.isArray(workspace.events) ? workspace.events : [],
    availability: Array.isArray(workspace.availability) ? workspace.availability : [],
    meetings: Array.isArray(workspace.meetings) ? workspace.meetings : [],
    rubric: workspace.rubric || {},
    github: workspace.github || {},
    gdocs: workspace.gdocs || {},
    uploadedLinks: workspace.uploadedLinks || {}
  }

  if (!supabaseClient || !projectId || !/^[0-9a-f-]{36}$/i.test(String(projectId))) {
    return { ...base, dataSource: 'workspace_session' }
  }

  // Live RLS-enforced Supabase queries: verifies project access and reads up-to-date numerical data.
  let verifiedUserId = ''
  if (typeof supabaseClient.auth?.getUser === 'function') {
    const { data: authData, error: authErr } = await supabaseClient.auth.getUser()
    verifiedUserId = authData?.user?.id || ''
    if (authErr || !verifiedUserId) {
      throw new HttpError(401, 'You must be signed in to access this project.')
    }
  }

  const [projRes, memRes, taskRes, expRes, evtRes, availRes, mtgRes] = await Promise.all([
    supabaseClient.from('projects').select('id,name,course,due_date,budget,currency,owner_id').eq('id', projectId).maybeSingle(),
    supabaseClient.from('project_members').select('user_id,role,title_role,skills').eq('project_id', projectId),
    supabaseClient.from('tasks').select('id,title,assignee_id,due_date,status,priority,created_at,updated_at').eq('project_id', projectId).order('created_at', { ascending: true }),
    supabaseClient.from('expenses').select('id,description,amount,spent_on,paid_by').eq('project_id', projectId).order('spent_on'),
    supabaseClient.from('calendar_events').select('id,title,date,start_time,end_time,kind,location,note').eq('project_id', projectId).order('date'),
    supabaseClient.from('availability').select('id,user_id,date,start_time,end_time,kind,note').eq('project_id', projectId).order('date'),
    supabaseClient.from('meetings').select('id,title,date,start_time,end_time,status').eq('project_id', projectId).order('date')
  ])

  if (projRes.error || !projRes.data) {
    if (verifiedUserId) {
      throw new HttpError(403, 'You do not have permission to access this project.')
    }
    return { ...base, dataSource: 'workspace_session' }
  }

  if (verifiedUserId) {
    const isOwner = Boolean(projRes.data.owner_id && String(projRes.data.owner_id) === verifiedUserId)
    const isMember = Array.isArray(memRes.data) && memRes.data.some((m) => String(m.user_id) === verifiedUserId)
    if (!isOwner && !isMember) {
      throw new HttpError(403, 'You do not have permission to access this project.')
    }
  }

  const userIds = (memRes.data || []).map(m => m.user_id).filter(Boolean)
  const profileMap = {}
  const dbMemberPreferences = { ...base.memberPreferences }
  if (userIds.length) {
    const { data: profiles } = await supabaseClient.from('profiles').select('id,display_name,email').in('id', userIds)
    for (const p of profiles || []) profileMap[p.id] = p
    // Phase 1/2: load per-user productivity preferences (gracefully ignored if SQL migration is pending)
    try {
      const { data: prefRows } = await supabaseClient
        .from('user_productivity_preferences')
        .select('*')
        .in('user_id', userIds)
      for (const row of prefRows || []) {
        if (row?.user_id) dbMemberPreferences[row.user_id] = productivityPrefsFromDb(row)
      }
    } catch { /* Optional user_productivity_preferences table not provisioned yet */ }
  }

  const dbMembers = (memRes.data || []).map((m, i) => {
    const prof = profileMap[m.user_id] || {}
    return {
      id: m.user_id,
      name: prof.display_name || prof.email || `Member ${i + 1}`,
      email: prof.email || '',
      role: m.title_role || m.role || 'member',
      skills: Array.isArray(m.skills) ? m.skills : []
    }
  })
  const nameById = Object.fromEntries(dbMembers.map(m => [m.id, m.name]))

  const dbTasks = (taskRes.data || []).map(t => ({
    id: t.id,
    title: t.title,
    owner: (t.assignee_id && nameById[t.assignee_id]) || 'Unassigned',
    due: t.due_date || '',
    status: normalizeStatusLabel(t.status),
    priority: t.priority ? t.priority[0].toUpperCase() + t.priority.slice(1) : 'Medium',
    updatedAt: t.updated_at || t.created_at || ''
  }))

  const dbExpenses = (expRes.data || []).map(e => ({
    id: e.id,
    name: e.description,
    owner: nameById[e.paid_by] || 'Member',
    amount: Number(e.amount) || 0,
    date: e.spent_on
  }))

  const dbEvents = (evtRes.data || []).map(e => ({
    id: e.id,
    title: e.title,
    date: e.date,
    start: e.start_time,
    end: e.end_time,
    kind: e.kind,
    location: e.location || '',
    note: e.note || ''
  }))

  const dbAvailability = (availRes.data || []).map(a => ({
    id: a.id,
    member: nameById[a.user_id] || a.user_id,
    date: a.date,
    start: a.start_time,
    end: a.end_time,
    kind: a.kind,
    note: a.note || ''
  }))

  // Optional GitHub / Google Docs DB tables (gracefully ignored if migration wasn't run)
  let dbGithub = base.github
  try {
    const { data: repo } = await supabaseClient.from('github_repositories').select('*').eq('project_id', projectId).maybeSingle()
    if (repo) {
      const [{ data: commits }, { data: prs }] = await Promise.all([
        supabaseClient.from('github_commits').select('sha,message,author_name,author_username,committed_at,additions,deletions').eq('project_id', projectId).order('committed_at', { ascending: false }).limit(20),
        supabaseClient.from('github_pull_requests').select('pr_number,title,creator_username,status,updated_at_github').eq('project_id', projectId).order('updated_at_github', { ascending: false }).limit(15)
      ])
      dbGithub = {
        ...base.github,
        repository: { fullName: repo.full_name, htmlUrl: repo.html_url, defaultBranch: repo.default_branch, lastSyncedAt: repo.last_synced_at },
        recentCommits: commits || base.github?.recentCommits || [],
        pullRequests: prs || base.github?.pullRequests || []
      }
    }
  } catch { /* Optional GitHub DB tables not installed */ }

  let dbGdocs = base.gdocs
  try {
    const { data: docs } = await supabaseClient.from('google_documents').select('document_id,title,document_url,owner_name,last_synced_at').eq('project_id', projectId)
    if (docs?.length) {
      const [{ data: revs }, { data: secs }] = await Promise.all([
        supabaseClient.from('google_doc_revisions').select('document_id,editor_name,section_name,change_type,modified_at,summary').eq('project_id', projectId).order('modified_at', { ascending: false }).limit(20),
        supabaseClient.from('google_doc_section_contributions').select('section_name,contributor_name,activity_type,last_activity_at').eq('project_id', projectId)
      ])
      dbGdocs = {
        ...base.gdocs,
        documents: docs,
        recentRevisions: revs || base.gdocs?.recentRevisions || [],
        sectionContributions: secs || base.gdocs?.sectionContributions || []
      }
    }
  } catch { /* Optional GDocs DB tables not installed */ }

  return {
    ...base,
    dataSource: 'supabase_live',
    project: {
      id: projRes.data.id,
      name: projRes.data.name,
      course: projRes.data.course || '',
      due: projRes.data.due_date || 'TBD',
      budget: Number(projRes.data.budget) || 0,
      currency: projRes.data.currency || 'MYR'
    },
    members: dbMembers.length ? dbMembers : base.members,
    memberPreferences: dbMemberPreferences,
    tasks: dbTasks,
    expenses: dbExpenses,
    events: dbEvents,
    availability: dbAvailability,
    meetings: mtgRes.data || base.meetings,
    github: dbGithub,
    gdocs: dbGdocs
  }
}

export function computeLiveMetrics(snapshot) {
  const tasks = Array.isArray(snapshot.tasks) ? snapshot.tasks : []
  const today = snapshot.today || todayKey()
  const members = Array.isArray(snapshot.members) ? snapshot.members : []
  const expenses = Array.isArray(snapshot.expenses) ? snapshot.expenses : []

  const doneTasks = tasks.filter(t => t.status === 'Done')
  const inProgressTasks = tasks.filter(t => t.status === 'In progress')
  const reviewTasks = tasks.filter(t => t.status === 'Review')
  const todoTasks = tasks.filter(t => t.status === 'To do')
  const incompleteTasks = tasks.filter(t => t.status !== 'Done')
  const overdueTasks = tasks.filter(t => t.status !== 'Done' && Boolean(t.due) && t.due < today)
  const completionPercent = tasks.length ? Math.round((doneTasks.length / tasks.length) * 100) : 0

  const spent = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0)
  const budget = Number(snapshot.project?.budget) || 0

  const ghCommits = snapshot.github?.recentCommits || snapshot.github?.commits || []
  const ghPrs = snapshot.github?.pullRequests || []
  const gdRevs = snapshot.gdocs?.recentRevisions || snapshot.gdocs?.revisions || []

  const memberNames = new Set(members.map(m => m.name).filter(Boolean))
  for (const t of tasks) if (t.owner) memberNames.add(t.owner)

  const workloadByMember = [...memberNames].map(name => {
    const owned = tasks.filter(t => t.owner === name)
    const done = owned.filter(t => t.status === 'Done').length
    const overdue = owned.filter(t => t.status !== 'Done' && Boolean(t.due) && t.due < today).length
    const commits = ghCommits.filter(c => {
      const a = String(c.author_name || c.authorName || c.author_username || c.authorUsername || '').toLowerCase()
      return a && (a === name.toLowerCase() || a.includes(name.toLowerCase()))
    }).length
    const docEdits = gdRevs.filter(r => {
      const e = String(r.editor_name || r.editorName || '').toLowerCase()
      return e && (e === name.toLowerCase() || e.includes(name.toLowerCase()))
    }).length
    return {
      member: name,
      totalTasks: owned.length,
      completedTasks: done,
      incompleteTasks: owned.length - done,
      overdueTasks: overdue,
      githubCommits: commits,
      gdocsRevisions: docEdits
    }
  })

  return {
    today,
    totalTasks: tasks.length,
    doneCount: doneTasks.length,
    inProgressCount: inProgressTasks.length,
    reviewCount: reviewTasks.length,
    todoCount: todoTasks.length,
    incompleteCount: incompleteTasks.length,
    overdueCount: overdueTasks.length,
    overdueTasks: overdueTasks.map(t => ({ title: t.title, owner: t.owner, due: t.due, priority: t.priority })),
    completionPercent,
    budget,
    spent: Math.round(spent * 100) / 100,
    remainingBudget: Math.round((budget - spent) * 100) / 100,
    expenseCount: expenses.length,
    eventCount: (snapshot.events || []).length,
    meetingCount: (snapshot.meetings || []).length,
    availabilityCount: (snapshot.availability || []).length,
    githubCommitCount: ghCommits.length,
    githubPrCount: ghPrs.length,
    gdocsCount: (snapshot.gdocs?.documents || []).length,
    gdocsRevisionCount: gdRevs.length,
    workloadByMember
  }
}

export function buildProjectKnowledgeDocuments(snapshot, metrics) {
  const docs = []
  const project = snapshot.project || {}

  docs.push({
    sourceType: 'project_overview',
    sourceId: String(project.id || 'current'),
    title: `Project Overview: ${project.name || 'Workspace'}`,
    content: [
      `Project Name: ${project.name || 'Unnamed project'}`,
      `Course / Tag: ${project.course || 'None specified'}`,
      `Deadline: ${project.due || 'TBD'} (Today: ${metrics.today})`,
      `Completion: ${metrics.completionPercent}% (${metrics.doneCount}/${metrics.totalTasks} tasks complete)`,
      `Overdue Tasks: ${metrics.overdueCount}`,
      `Budget: RM ${metrics.budget.toFixed(2)} | Spent: RM ${metrics.spent.toFixed(2)} | Remaining: RM ${metrics.remainingBudget.toFixed(2)}`,
      `Uploaded Links: GitHub=${JSON.stringify(snapshot.uploadedLinks?.github || [])}, GoogleDocs=${JSON.stringify(snapshot.uploadedLinks?.gdocs || [])}`
    ].join('\n')
  })

  if (snapshot.rubric?.fileName || snapshot.rubric?.content) {
    docs.push({
      sourceType: 'rubric_brief',
      sourceId: snapshot.rubric.fileName || 'brief',
      title: `Assignment Brief / Rubric: ${snapshot.rubric.fileName || 'Pasted Brief'}`,
      content: String(snapshot.rubric.content || `Uploaded brief file: ${snapshot.rubric.fileName}`).slice(0, 6000)
    })
  }

  docs.push({
    sourceType: 'team_members',
    sourceId: 'roster',
    title: 'Team Members & Current Workload',
    content: [
      ...snapshot.members.map(m =>
        `- ${m.name} (${m.role || 'member'})${m.skills?.length ? ` | Skills: ${m.skills.join(', ')}` : ''}${m.email ? ` | Email: ${m.email}` : ''}`
      ),
      '',
      'Workload Summary:',
      ...metrics.workloadByMember.map(w =>
        `- ${w.member}: ${w.totalTasks} tasks (${w.completedTasks} done, ${w.incompleteTasks} open, ${w.overdueTasks} overdue), GitHub commits=${w.githubCommits}, Google Docs revisions=${w.gdocsRevisions}`
      )
    ].join('\n')
  })

  if (snapshot.tasks.length) {
    docs.push({
      sourceType: 'tasks',
      sourceId: 'task_list',
      title: `Project Tasks (${snapshot.tasks.length} total)`,
      content: snapshot.tasks
        .map(t => `- [${t.status}] "${t.title}" | Owner: ${t.owner} | Priority: ${t.priority} | Due: ${t.due || 'No due date'}`)
        .join('\n')
    })
  }

  if (snapshot.events.length || snapshot.meetings.length || snapshot.availability.length) {
    docs.push({
      sourceType: 'meetings_schedule',
      sourceId: 'schedule',
      title: 'Schedule, Meetings & Member Availability',
      content: [
        'Calendar Events:',
        ...(snapshot.events.length
          ? snapshot.events.map(e => `- ${e.date} ${e.start}-${e.end} [${e.kind}] ${e.title}${e.location ? ` @ ${e.location}` : ''}${e.note ? ` — ${e.note}` : ''}`)
          : ['- No calendar events recorded.']),
        '',
        'Meetings:',
        ...(snapshot.meetings.length
          ? snapshot.meetings.map(m => `- ${m.date} ${m.start_time || m.start || ''}-${m.end_time || m.end || ''} [${m.status}] ${m.title}`)
          : ['- No meetings proposed.']),
        '',
        'Availability Blocks:',
        ...(snapshot.availability.length
          ? snapshot.availability.map(a => `- ${a.member || a.userId}: ${a.date} ${a.start}-${a.end} (${a.kind}) ${a.note || ''}`)
          : ['- No availability blocks recorded.'])
      ].join('\n')
    })
  }

  if (snapshot.expenses.length || metrics.budget > 0) {
    docs.push({
      sourceType: 'budget_expenses',
      sourceId: 'budget',
      title: 'Budget & Recorded Expenses',
      content: [
        `Total Budget: RM ${metrics.budget.toFixed(2)} | Total Spent: RM ${metrics.spent.toFixed(2)} | Remaining: RM ${metrics.remainingBudget.toFixed(2)}`,
        ...(snapshot.expenses.length
          ? snapshot.expenses.map(e => `- ${e.date}: "${e.name}" — RM ${Number(e.amount).toFixed(2)} (paid by ${e.owner})`)
          : ['- No expenses recorded yet.'])
      ].join('\n')
    })
  }

  const gh = snapshot.github || {}
  if (gh.repository || (gh.recentCommits || []).length || (gh.pullRequests || []).length) {
    const commits = gh.recentCommits || gh.commits || []
    const prs = gh.pullRequests || []
    docs.push({
      sourceType: 'github_activity',
      sourceId: gh.repository?.fullName || 'github',
      title: `GitHub Activity (${gh.repository?.fullName || 'Repository'})`,
      content: [
        `Repository: ${gh.repository?.fullName || 'Connected'} (${gh.repository?.htmlUrl || ''})`,
        `Completion estimate: ${gh.completionPercent ?? 'N/A'}% | Commits: ${commits.length} | PRs: ${prs.length}`,
        'Recent Commits:',
        ...commits.slice(0, 15).map(c => `- ${String(c.sha || '').slice(0, 7)} by ${c.author_username || c.authorUsername || c.author_name || c.authorName || 'Unknown'}: ${c.message || ''} (${c.committed_at || c.date || ''})`),
        'Pull Requests:',
        ...prs.slice(0, 10).map(p => `- PR #${p.pr_number || p.number} [${p.status}] "${p.title}" by ${p.creator_username || p.creator || ''}`)
      ].join('\n')
    })
  }

  const gd = snapshot.gdocs || {}
  if ((gd.documents || []).length || (gd.recentRevisions || []).length) {
    const docList = gd.documents || []
    const revs = gd.recentRevisions || []
    docs.push({
      sourceType: 'google_docs_activity',
      sourceId: docList[0]?.document_id || docList[0]?.documentId || 'gdocs',
      title: 'Google Docs Activity & Revisions',
      content: [
        'Connected Google Docs (note: Google Drive API reports revision timestamps and known editor metadata only; anonymous/unpublished revisions may appear as Unknown Editor):',
        ...docList.map(d => `- "${d.title}" (${d.document_url || d.url || ''}) Owner: ${d.owner_name || d.ownerName || 'Unknown'}`),
        'Recent Revisions:',
        ...revs.slice(0, 15).map(r => `- ${r.modified_at || r.modifiedTime || ''} | Editor: ${r.editor_name || r.editorName || 'Unknown Editor'} | Section: ${r.section_name || r.sectionName || 'General'} | ${r.summary || r.change_type || r.changeType || 'modified'}`),
        'Section Contributions:',
        ...(gd.sectionContributions || []).slice(0, 15).map(sc => `- ${sc.section_name || sc.sectionName}: ${sc.contributor_name || sc.contributorName} (${sc.activity_type || sc.activityType || 'modified'})`)
      ].join('\n')
    })
  }

  for (const guide of SYNCKITA_PLATFORM_GUIDE) {
    docs.push(guide)
  }

  return docs.map(d => ({ ...d, content_hash: hashText(`${d.title}\n${d.content}`) }))
}

const localEmbeddingCache = new Map()

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length) return 0
  let dot = 0, normA = 0, normB = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    normA += a[i] * a[i]
    normB += b[i] * b[i]
  }
  return normA && normB ? dot / (Math.sqrt(normA) * Math.sqrt(normB)) : 0
}

async function embedChunkCached(apiKey, text) {
  const key = hashText(text)
  if (localEmbeddingCache.has(key)) return localEmbeddingCache.get(key)
  const vec = await embedTextSafely(apiKey, text)
  if (vec) {
    if (localEmbeddingCache.size > 400) {
      const oldest = localEmbeddingCache.keys().next().value
      localEmbeddingCache.delete(oldest)
    }
    localEmbeddingCache.set(key, vec)
  }
  return vec
}

function keywordScore(query, text) {
  const tokens = String(query || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 2)
  if (!tokens.length) return 0
  const lower = String(text || '').toLowerCase()
  let hits = 0
  for (const tok of tokens) {
    if (lower.includes(tok)) hits += 1
  }
  return hits / tokens.length
}

export async function embedTextSafely(apiKeyOrClient, text) {
  const resolvedKey = typeof apiKeyOrClient === 'string' ? apiKeyOrClient : (apiKeyOrClient?.apiKey || process.env.ILMU_API_KEY || '')
  if (!resolvedKey || !String(text || '').trim()) return null
  try {
    return await createIlmuEmbedding(text, { apiKey: resolvedKey })
  } catch {
    return null
  }
}

export async function syncKnowledgeDocumentsToSupabase({
  supabaseClient,
  projectId,
  documents,
  apiKey = '',
  ai = null
}) {
  const resolvedKey = apiKey || (typeof ai === 'string' ? ai : ai?.apiKey || process.env.ILMU_API_KEY || '')
  if (!supabaseClient || !projectId || !/^[0-9a-f-]{36}$/i.test(String(projectId))) {
    return { synced: 0, skipped: documents.length }
  }

  try {
    const { data: existingRows, error } = await supabaseClient
      .from('knowledge_documents')
      .select('id,source_type,source_id,content_hash')
      .eq('project_id', projectId)
    if (error) return { synced: 0, skipped: documents.length }

    const existingMap = new Map(
      (existingRows || []).map(r => [`${r.source_type}:${r.source_id}`, r])
    )
    let synced = 0
    let skipped = 0

    for (const doc of documents) {
      if (doc.sourceType === 'platform_guide') continue
      const key = `${doc.sourceType}:${doc.sourceId}`
      const prev = existingMap.get(key)
      if (prev && prev.content_hash === doc.content_hash) {
        skipped += 1
        continue
      }

      const { data: savedDoc, error: docErr } = await supabaseClient
        .from('knowledge_documents')
        .upsert({
          project_id: projectId,
          source_type: doc.sourceType,
          source_id: doc.sourceId,
          title: doc.title,
          content: doc.content,
          content_hash: doc.content_hash,
          metadata: { title: doc.title, sourceType: doc.sourceType },
          updated_at: new Date().toISOString()
        }, { onConflict: 'project_id,source_type,source_id' })
        .select('id')
        .single()

      if (docErr || !savedDoc) continue

      await supabaseClient.from('knowledge_chunks').delete().eq('document_id', savedDoc.id)
      const chunks = chunkDocumentText(doc.content)
      const chunkRows = []
      for (let i = 0; i < chunks.length; i++) {
        const vector = await embedTextSafely(resolvedKey, `${doc.title}\n${chunks[i]}`)
        chunkRows.push({
          document_id: savedDoc.id,
          project_id: projectId,
          chunk_index: i,
          chunk_content: chunks[i],
          embedding: vector && vector.length === PGVECTOR_DIMS ? `[${vector.join(',')}]` : null,
          metadata: { title: doc.title, sourceType: doc.sourceType }
        })
      }
      if (chunkRows.length) {
        await supabaseClient.from('knowledge_chunks').insert(chunkRows)
      }
      synced += 1
    }
    return { synced, skipped }
  } catch {
    return { synced: 0, skipped: documents.length }
  }
}

export async function retrieveHybridContext({
  query,
  snapshot,
  metrics,
  supabaseClient = null,
  apiKey = '',
  matchCount = 8
}) {
  const documents = buildProjectKnowledgeDocuments(snapshot, metrics)
  const localChunks = []
  for (const doc of documents) {
    const parts = chunkDocumentText(doc.content)
    parts.forEach((chunk, idx) => {
      localChunks.push({
        id: `${doc.sourceType}:${doc.sourceId}#${idx}`,
        sourceType: doc.sourceType,
        title: doc.title,
        chunkContent: chunk
      })
    })
  }

  let queryEmbedding = null
  if (apiKey) {
    queryEmbedding = await embedTextSafely(apiKey, query)
  }

  // 1. Try pgvector hybrid RPC in Supabase when authenticated
  let vectorHits = []
  if (supabaseClient && snapshot.project?.id && /^[0-9a-f-]{36}$/i.test(String(snapshot.project.id))) {
    await syncKnowledgeDocumentsToSupabase({
      supabaseClient,
      projectId: snapshot.project.id,
      documents,
      apiKey
    })
    try {
      const pgVec = queryEmbedding && queryEmbedding.length === PGVECTOR_DIMS
        ? `[${queryEmbedding.join(',')}]`
        : null
      const { data: rpcRows } = await supabaseClient.rpc('match_knowledge_chunks', {
        p_project_id: snapshot.project.id,
        p_query_embedding: pgVec,
        p_query_text: query,
        p_match_count: matchCount
      })
      if (Array.isArray(rpcRows)) {
        vectorHits = rpcRows.map(r => ({
          id: String(r.id),
          sourceType: r.source_type,
          title: r.title,
          chunkContent: r.chunk_content,
          score: Number(r.similarity) || 0.5
        }))
      }
    } catch { /* Fall back to local hybrid scoring if RPC not installed */ }
  }

  // 2. Local hybrid semantic + keyword scoring across all live chunks
  const scoredLocal = []
  for (const ch of localChunks) {
    const kw = keywordScore(query, `${ch.title}\n${ch.chunkContent}`)
    let vecSim = 0
    if (queryEmbedding && !vectorHits.length) {
      const chunkVec = await embedChunkCached(apiKey, `${ch.title}\n${ch.chunkContent}`)
      vecSim = chunkVec ? cosineSimilarity(queryEmbedding, chunkVec) : 0
    }
    // Always prioritize live tasks, team, overview, and integration docs
    const typeBoost = ch.sourceType === 'project_overview' || ch.sourceType === 'team_members' ? 0.12 : 0.04
    scoredLocal.push({ ...ch, score: vecSim * 0.65 + kw * 0.35 + typeBoost })
  }
  scoredLocal.sort((a, b) => b.score - a.score)

  // Merge vector hits + top local keyword hits, deduplicated
  const merged = []
  const seen = new Set()
  for (const item of [...vectorHits, ...scoredLocal.slice(0, matchCount)]) {
    const key = `${item.sourceType}:${item.title}:${item.chunkContent.slice(0, 60)}`
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(item)
    if (merged.length >= matchCount) break
  }

  return merged
}

export async function runRagAssistant({
  message,
  history = [],
  projectId = '',
  workspace = {},
  supabaseClient = null,
  apiKey
}) {
  const resolvedKey = getServerApiKey(apiKey)
  const snapshot = await fetchLiveProjectSnapshot({ projectId, workspace, supabaseClient })
  const metrics = computeLiveMetrics(snapshot)
  const retrievedChunks = await retrieveHybridContext({
    query: message,
    snapshot,
    metrics,
    supabaseClient,
    apiKey: resolvedKey,
    matchCount: 8
  })

  const sourceList = retrievedChunks.map((c, idx) => ({
    id: `S${idx + 1}`,
    sourceType: c.sourceType,
    title: c.title,
    snippet: c.chunkContent.slice(0, 220) + (c.chunkContent.length > 220 ? '…' : '')
  }))

  const historyText = (Array.isArray(history) ? history : [])
    .slice(-6)
    .map(m => `${m.role === 'user' ? 'User' : 'Ask Syncy'}: ${String(m.text || m.content || '').slice(0, 500)}`)
    .join('\n')

  const prompt = [
    `LIVE DATABASE METRICS (authoritative — use these exact numbers, never guess):`,
    JSON.stringify({
      dataSource: snapshot.dataSource,
      project: snapshot.project,
      metrics
    }, null, 2),
    '',
    'RETRIEVED KNOWLEDGE SOURCES:',
    ...retrievedChunks.map((c, idx) => `[S${idx + 1}] (${c.sourceType}) ${c.title}\n${c.chunkContent}`),
    historyText ? `\nRECENT CONVERSATION:\n${historyText}` : '',
    `\nUSER QUESTION:\n${message}`
  ].filter(Boolean).join('\n\n')

  const completion = await createChatCompletionWithFallback({
    apiKey: resolvedKey,
    systemInstruction: [
      `You are Ask Syncy, the intelligent RAG-grounded assistant inside SyncKita for "${snapshot.project?.name || 'the workspace'}".`,
      'Answer using ONLY the live database metrics and retrieved sources provided below.',
      'Never invent tasks, members, commit counts, doc revisions, expenses, or deadlines.',
      'If requested information (e.g., GitHub commits, Google Docs, or rubrics) is not connected or unavailable, state that clearly.',
      'For contributor comparisons (e.g., "Who contributes the most?"), evaluate completed tasks, open tasks, GitHub commits/PRs, AND Google Docs revisions together, and explicitly explain the limitations of each metric (never rank solely on commit count).',
      'For health checks (e.g., "Are we on track?"), combine deadline, completion %, overdue tasks, workload balance, schedule, and GitHub/Docs activity.',
      'Clearly separate verified Facts from Recommendations.',
      'Format your reply with clean Markdown (headings, bullet lists, or compact Markdown tables where appropriate). Cite source IDs like [S1], [S2] inline when referencing specific records.'
    ].join('\n'),
    prompt,
    responseFormat: RAG_RESPONSE_FORMAT,
    temperature: 0.3
  })

  const parsed = parseJsonResponse(completion.outputText)
  const citedSet = new Set(Array.isArray(parsed.citedSourceIds) ? parsed.citedSourceIds : [])
  const usedSources = citedSet.size
    ? sourceList.filter(s => citedSet.has(s.id))
    : sourceList.slice(0, 4)

  return {
    reply: String(parsed.reply || '').trim(),
    sources: usedSources.length ? usedSources : sourceList.slice(0, 3),
    metrics,
    dataSource: snapshot.dataSource
  }
}
