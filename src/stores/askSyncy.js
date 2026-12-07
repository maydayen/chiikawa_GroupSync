import { defineStore } from 'pinia'
import { supabase, isDemoMode } from '../services/supabase.js'
import {
  askSyncyUnified,
  requestTaskDistributionReport,
  executeAskSyncyAction,
  cancelAskSyncyAction,
  fetchAskSyncyActionLogs
} from '../services/ilmuService.js'
import { useAuthStore } from './auth.js'
import { useProductivityPreferencesStore } from './productivityPreferences.js'
import { preferredTimeZone } from '../utils/dateTime.js'

const REPORT_STORAGE_PREFIX = 'synkita:td-reports:'
let _loadedHistoryKeys = new Set()
let _inFlightHistory = {}

function loadLocalReports(projectId) {
  if (typeof window === 'undefined' || !projectId) return []
  try {
    const raw = window.localStorage.getItem(`${REPORT_STORAGE_PREFIX}${projectId}`)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function saveLocalReports(projectId, reports) {
  if (typeof window === 'undefined' || !projectId) return
  try {
    window.localStorage.setItem(`${REPORT_STORAGE_PREFIX}${projectId}`, JSON.stringify((reports || []).slice(0, 15)))
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function isUuid(val) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val || ''))
}

export function buildAuthorizedWorkspacePayload({
  projectStore,
  calendarStore,
  availabilityStore,
  meetingsStore,
  githubStore,
  gdocsStore
}) {
  const pid = projectStore.selected
  const gh = githubStore?.current || {}
  const gd = gdocsStore?.current || {}

  let memberPreferences = {}
  try {
    const prodStore = useProductivityPreferencesStore()
    const authStore = useAuthStore()
    const uid = authStore.user?.id || ''
    memberPreferences = { ...(prodStore.teamPrefsByUserId || {}) }
    if (uid) memberPreferences[uid] = { ...prodStore.prefs }
    if (authStore.displayName) memberPreferences[authStore.displayName] = { ...prodStore.prefs }
    memberPreferences.You = { ...prodStore.prefs }
  } catch { /* Optional in isolated store tests */ }

  return {
    project: {
      id: pid,
      name: projectStore.project?.name || 'Project',
      course: projectStore.project?.course || '',
      due: projectStore.project?.due || 'TBD',
      budget: Number(projectStore.project?.budget) || 0,
      status: projectStore.project?.status || 'To do'
    },
    today: projectStore.today,
    timeZone: preferredTimeZone(),
    members: projectStore.members.map(m => ({
      id: m.id,
      name: m.name,
      email: m.email || '',
      role: m.role || 'member',
      skills: m.skills || []
    })),
    memberPreferences,
    tasks: projectStore.projectTasks.map(t => ({
      id: t.id,
      title: t.title,
      description: t.description || '',
      owner: t.owner || 'Unassigned',
      due: t.due || '',
      targetDate: t.targetDate || '',
      revisedTargetDate: t.revisedTargetDate || '',
      estimatedHours: t.estimatedHours ?? null,
      dependsOnTaskIds: Array.isArray(t.dependsOnTaskIds) ? t.dependsOnTaskIds : [],
      status: t.status || 'To do',
      priority: t.priority || 'Medium',
      effort: t.effort || ''
    })),
    currentDistributionTasks: (projectStore.distributedTasks || []).map(t => ({
      id: t.id,
      title: t.title,
      description: t.description || '',
      owner: t.owner || 'You',
      priority: t.priority || 'Medium',
      due: t.due || '',
      effort: t.effort || '2h'
    })),
    expenses: projectStore.projectExpenses.map(e => ({
      id: e.id,
      name: e.name,
      owner: e.owner,
      amount: e.amount,
      date: e.date,
      category: e.category || '',
      quantity: e.quantity || 1,
      unitPrice: e.unitPrice || e.amount,
      purchaseStatus: e.purchaseStatus || 'purchased'
    })),
    events: (calendarStore?.events || []).filter(e => e.project === pid).map(e => ({
      id: e.id,
      title: e.title,
      date: e.date,
      start: e.start,
      end: e.end,
      kind: e.kind,
      location: e.location || '',
      note: e.note || ''
    })),
    availability: availabilityStore ? availabilityStore.forProject(pid) : [],
    meetings: meetingsStore ? meetingsStore.forProject(pid) : [],
    rubric: {
      fileName: projectStore.contributionDoc?.fileName || '',
      content: String(projectStore.contributionDoc?.content || '').slice(0, 8000)
    },
    uploadedLinks: {
      github: gh.uploadedLinks || [],
      gdocs: gd.uploadedLinks || []
    },
    github: {
      connectionStatus: gh.connectionStatus || 'Disconnected',
      completionPercent: githubStore?.completionPercent ?? 0,
      repository: gh.repository || null,
      recentCommits: (gh.commits || []).slice(0, 20),
      pullRequests: (gh.pullRequests || []).slice(0, 15)
    },
    gdocs: {
      connectionStatus: gd.connectionStatus || 'Disconnected',
      completionPercent: gdocsStore?.completionPercent ?? 0,
      documents: (gd.documents || []).slice(0, 10),
      recentRevisions: (gd.revisions || []).slice(0, 20)
    }
  }
}

export const useAskSyncyStore = defineStore('askSyncy', {
  state: () => ({
    messagesByProject: {},
    conversationIdByProject: {},
    reportsByProject: {},
    auditLogsByProject: {},
    activeReportId: null,
    loading: false,
    reportLoading: false,
    actionExecutingId: '',
    error: '',
    reportError: '',
    lastUserMessage: ''
  }),
  getters: {
    messagesFor: (s) => (projectId) => s.messagesByProject[projectId] || [],
    reportsFor: (s) => (projectId) => s.reportsByProject[projectId] || [],
    auditLogsFor: (s) => (projectId) => s.auditLogsByProject[projectId] || [],
    activeReportFor: (s) => (projectId) => {
      if (!s.activeReportId) return null
      return (s.reportsByProject[projectId] || []).find(r => r.id === s.activeReportId) || null
    },
    latestProposalMessageFor: (s) => (projectId) => {
      const list = s.messagesByProject[projectId] || []
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i]?.proposal?.allocations?.length && list[i].proposal.status !== 'discarded') {
          return list[i]
        }
      }
      return null
    }
  },
  actions: {
    ensureProjectArray(projectId) {
      if (!this.messagesByProject[projectId]) {
        this.messagesByProject[projectId] = []
      }
      return this.messagesByProject[projectId]
    },

    async loadHistory(projectId, { force = false } = {}) {
      if (isDemoMode || !isUuid(projectId)) return
      const auth = useAuthStore()
      const uid = auth.user?.id || ''
      if (!uid) return
      const cacheKey = `${uid}:${projectId}`
      if (!force && _loadedHistoryKeys.has(cacheKey)) return
      if (_inFlightHistory[cacheKey]) return _inFlightHistory[cacheKey]
      const run = (async () => {
        try {
          const { data: conv } = await supabase
            .from('ai_conversations')
            .select('id')
            .eq('user_id', uid)
            .eq('project_id', projectId)
            .order('updated_at', { ascending: false })
            .limit(1)
            .maybeSingle()
          _loadedHistoryKeys.add(cacheKey)
          if (!conv) return
          this.conversationIdByProject[projectId] = conv.id
          const { data: rows } = await supabase
            .from('ai_messages')
            .select('id,role,intent,pipeline,content,sources,proposal,created_at')
            .eq('conversation_id', conv.id)
            .order('created_at', { ascending: true })
          if (Array.isArray(rows) && rows.length) {
            this.messagesByProject[projectId] = rows.map(r => ({
              id: r.id,
              role: r.role,
              intent: r.intent || '',
              pipeline: r.pipeline || '',
              text: r.content,
              sources: Array.isArray(r.sources) ? r.sources : [],
              proposal: r.proposal || null
            }))
          }
        } catch {
          // Ignore gracefully if migration-rag.sql has not been applied yet
        } finally {
          delete _inFlightHistory[cacheKey]
        }
      })()
      _inFlightHistory[cacheKey] = run
      return run
    },

    async startNewConversation(projectId) {
      this.messagesByProject[projectId] = []
      this.error = ''
      this.lastUserMessage = ''
      delete this.conversationIdByProject[projectId]

      if (isDemoMode || !isUuid(projectId)) return
      const auth = useAuthStore()
      if (!auth.user?.id) return
      try {
        const { data } = await supabase
          .from('ai_conversations')
          .insert({ user_id: auth.user.id, project_id: projectId, title: 'Ask Syncy' })
          .select('id')
          .single()
        if (data?.id) this.conversationIdByProject[projectId] = data.id
      } catch { /* Optional DB persistence */ }
    },

    async persistMessage(projectId, msg) {
      if (isDemoMode || !isUuid(projectId)) return
      const auth = useAuthStore()
      if (!auth.user?.id) return
      try {
        let convId = this.conversationIdByProject[projectId]
        if (!convId) {
          const { data: conv } = await supabase
            .from('ai_conversations')
            .insert({ user_id: auth.user.id, project_id: projectId, title: 'Ask Syncy' })
            .select('id')
            .single()
          if (!conv?.id) return
          convId = conv.id
          this.conversationIdByProject[projectId] = convId
        }
        await supabase.from('ai_messages').insert({
          conversation_id: convId,
          project_id: projectId,
          role: msg.role,
          intent: msg.intent || '',
          pipeline: msg.pipeline || '',
          content: msg.text,
          sources: msg.sources || [],
          proposal: msg.proposal || null
        })
        await supabase
          .from('ai_conversations')
          .update({ updated_at: new Date().toISOString() })
          .eq('id', convId)
      } catch { /* Optional DB persistence */ }
    },

    async sendMessage({
      message,
      projectStore,
      calendarStore,
      availabilityStore,
      meetingsStore,
      githubStore,
      gdocsStore
    }) {
      const clean = String(message || '').trim()
      const projectId = projectStore.selected
      if (!clean || this.loading || !projectId) return null

      const list = this.ensureProjectArray(projectId)
      const userMsg = {
        id: `u-${Date.now()}`,
        role: 'user',
        text: clean
      }
      list.push(userMsg)
      this.lastUserMessage = clean
      this.error = ''
      this.loading = true

      this.persistMessage(projectId, userMsg)

      try {
        const workspace = buildAuthorizedWorkspacePayload({
          projectStore,
          calendarStore,
          availabilityStore,
          meetingsStore,
          githubStore,
          gdocsStore
        })
        const auth = useAuthStore()
        const result = await askSyncyUnified({
          message: clean,
          projectId,
          userId: auth.user?.id || 'demo-user',
          history: list.slice(-8).map(m => ({ role: m.role, text: m.text })),
          workspace
        })
        const assistantMsg = {
          id: `a-${Date.now()}`,
          role: 'assistant',
          intent: result.intent || '',
          pipeline: result.pipeline || '',
          text: result.reply || '',
          sources: Array.isArray(result.sources) ? result.sources : [],
          proposal: result.proposal || null,
          pendingAction: result.pendingAction || null,
          clarificationNeeded: Boolean(result.clarificationNeeded)
        }
        list.push(assistantMsg)
        this.persistMessage(projectId, assistantMsg)
        return assistantMsg
      } catch (err) {
        this.error = err?.message || 'Ask Syncy could not complete the request. Please try again.'
        return null
      } finally {
        this.loading = false
      }
    },

    ensureReportsArray(projectId) {
      if (!this.reportsByProject[projectId]) {
        this.reportsByProject[projectId] = []
      }
      return this.reportsByProject[projectId]
    },

    openReportPreview(projectId, reportId) {
      if (!projectId || !reportId) return
      this.activeReportId = reportId
    },

    closeReportPreview() {
      this.activeReportId = null
    },

    async loadReportHistory(projectId) {
      if (!projectId) return
      if (isDemoMode || !isUuid(projectId)) {
        const local = loadLocalReports(projectId)
        if (local.length) this.reportsByProject[projectId] = local
        return
      }
      const auth = useAuthStore()
      if (!auth.user?.id) return
      try {
        const { data, error } = await supabase
          .from('task_distribution_reports')
          .select('id,approval_status,approved_by_name,approved_at,generated_at,proposal_snapshot,approved_allocations,report_data')
          .eq('project_id', projectId)
          .order('generated_at', { ascending: false })
          .limit(12)
        if (error || !Array.isArray(data)) return
        this.reportsByProject[projectId] = data.map(row => ({
          ...(row.report_data || {}),
          id: row.report_data?.id || row.id,
          dbId: row.id,
          meta: {
            ...(row.report_data?.meta || {}),
            approvalStatus: row.approval_status || row.report_data?.meta?.approvalStatus || 'draft',
            approvalStatusLabel: row.approval_status === 'approved'
              ? 'Confirmed & Applied'
              : row.approval_status === 'discarded'
                ? 'Discarded'
                : 'Pending User Confirmation',
            approvedAt: row.approved_at || row.report_data?.meta?.approvedAt || null,
            approvedBy: row.approved_by_name || row.report_data?.meta?.approvedBy || '',
            generatedAt: row.generated_at || row.report_data?.meta?.generatedAt || ''
          }
        }))
      } catch {
        // Ignore gracefully if migration-task-distribution-reports.sql has not been applied yet
      }
    },

    async persistReportRecord(projectId, report, proposal = null) {
      if (!projectId || !report) return
      const reports = this.ensureReportsArray(projectId)
      const existingIdx = reports.findIndex(r => r.id === report.id)
      if (existingIdx >= 0) {
        reports.splice(existingIdx, 1, report)
      } else {
        reports.unshift(report)
      }

      if (isDemoMode || !isUuid(projectId)) {
        saveLocalReports(projectId, reports)
        return
      }

      const auth = useAuthStore()
      if (!auth.user?.id || !supabase) return

      const dbStatus = report.meta?.approvalStatus === 'confirmed'
        ? 'approved'
        : report.meta?.approvalStatus === 'discarded'
          ? 'discarded'
          : 'draft'

      const dbRow = {
        project_id: projectId,
        created_by: auth.user.id,
        approved_by: dbStatus === 'approved' ? auth.user.id : null,
        approved_by_name: report.meta?.approvedBy || '',
        approval_status: dbStatus,
        project_name: report.meta?.projectName || 'Project',
        report_title: report.meta?.reportTitle || 'AI Task Distribution Report',
        generated_at: report.meta?.generatedAt || new Date().toISOString(),
        approved_at: report.meta?.approvedAt || null,
        proposal_snapshot: proposal || {},
        approved_allocations: dbStatus === 'approved' ? (report.allocations || []) : [],
        report_data: report,
        updated_at: new Date().toISOString()
      }

      try {
        if (report.dbId) {
          await supabase
            .from('task_distribution_reports')
            .update({
              approved_by: dbRow.approved_by,
              approved_by_name: dbRow.approved_by_name,
              approval_status: dbRow.approval_status,
              approved_at: dbRow.approved_at,
              proposal_snapshot: dbRow.proposal_snapshot,
              approved_allocations: dbRow.approved_allocations,
              report_data: dbRow.report_data,
              updated_at: dbRow.updated_at
            })
            .eq('id', report.dbId)
        } else {
          const { data } = await supabase
            .from('task_distribution_reports')
            .insert(dbRow)
            .select('id')
            .single()
          if (data?.id) {
            report.dbId = data.id
          }
        }
      } catch {
        // Ignore gracefully if migration-task-distribution-reports.sql has not been applied yet
      }
    },

    async generateDistributionReport({
      projectId,
      msgId = null,
      proposalOverride = null,
      projectStore,
      calendarStore,
      availabilityStore,
      meetingsStore,
      githubStore,
      gdocsStore
    }) {
      const targetProjectId = projectId || projectStore?.selected
      if (!targetProjectId || this.reportLoading) return null
      const list = this.ensureProjectArray(targetProjectId)
      const msg = msgId ? list.find(m => m.id === msgId) : null
      const sourceProposal = proposalOverride || msg?.proposal
      if (!sourceProposal?.allocations?.length) return null

      this.reportLoading = true
      this.reportError = ''

      try {
        const auth = useAuthStore()
        const generatedBy = auth.user?.user_metadata?.full_name || auth.user?.email || 'Team Member'
        const workspace = buildAuthorizedWorkspacePayload({
          projectStore,
          calendarStore,
          availabilityStore,
          meetingsStore,
          githubStore,
          gdocsStore
        })

        // Mark any user-edited items accurately before sending for audit
        const auditedProposal = {
          ...sourceProposal,
          allocations: sourceProposal.allocations.map(a => ({
            ...a,
            editedByUser: Boolean(a.editedByUser) || (Boolean(a.initialOwner) && a.initialOwner !== a.owner)
          }))
        }

        const report = await requestTaskDistributionReport({
          projectId: targetProjectId,
          proposal: auditedProposal,
          workspace,
          generatedBy
        })

        if (msg?.proposal) {
          report.sourceMsgId = msgId
          msg.proposal.reportId = report.id
        }
        await this.persistReportRecord(targetProjectId, report, auditedProposal)
        this.activeReportId = report.id
        return report
      } catch (err) {
        this.reportError = err?.message || 'Could not generate task distribution report. Please try again.'
        return null
      } finally {
        this.reportLoading = false
      }
    },

    /**
     * Explicit user confirmation required before applying AI task allocations
     * to the project's tasks board or Task Distribution draft.
     */
    async confirmProposal({ projectId, msgId, projectStore }) {
      const list = this.ensureProjectArray(projectId)
      const msg = list.find(m => m.id === msgId)
      if (!msg?.proposal || msg.proposal.status === 'confirmed') return false

      const allocations = Array.isArray(msg.proposal.allocations) ? msg.proposal.allocations : []
      if (!allocations.length) return false

      // Update distribution draft list strictly with finalized allocations (removing superseded drafts)
      projectStore.distributedTasks = allocations.map((a, i) => ({
        id: a.id || `ai-${Date.now()}-${i}`,
        title: a.title,
        description: a.description || '',
        owner: a.owner || 'You',
        priority: a.priority || 'Medium',
        due: a.officialDeadline || a.due || projectStore.today,
        targetDate: a.targetDate || '',
        estimatedHours: a.estimatedHours ?? null,
        dependsOnTaskIds: Array.isArray(a.dependsOnTaskIds) ? a.dependsOnTaskIds : [],
        effort: a.effort && a.effort !== 'Not specified' ? a.effort : '2h'
      }))

      // Match finalized allocations against existing board tasks; remove any previous
      // first-generated or superseded tasks that are not part of the finalized list.
      const existingTasks = [...projectStore.projectTasks]
      const matchedExistingIds = new Set()
      const matchedPairs = allocations.map((a) => {
        const match = existingTasks.find((t) =>
          !matchedExistingIds.has(t.id) && (
            t.id === a.id ||
            String(t.title || '').trim().toLowerCase() === String(a.title || '').trim().toLowerCase()
          )
        )
        if (match) matchedExistingIds.add(match.id)
        return { alloc: a, existing: match || null }
      })

      for (const oldTask of existingTasks) {
        if (!matchedExistingIds.has(oldTask.id)) {
          await projectStore.deleteTask(oldTask.id)
        }
      }

      for (const { alloc: a, existing } of matchedPairs) {
        if (existing) {
          await projectStore.updateTask(existing.id, {
            title: a.title,
            description: a.description ?? existing.description,
            owner: a.owner,
            priority: a.priority,
            due: a.officialDeadline || a.due || existing.due,
            ...(a.targetDate ? { targetDate: a.targetDate } : {}),
            ...(a.estimatedHours ? { estimatedHours: a.estimatedHours } : {}),
            effort: a.effort && a.effort !== 'Not specified' ? a.effort : existing.effort
          })
        } else {
          await projectStore.addTask({
            title: a.title,
            description: a.description || '',
            owner: a.owner,
            priority: a.priority || 'Medium',
            due: a.officialDeadline || a.due || projectStore.today,
            ...(a.targetDate ? { targetDate: a.targetDate } : {}),
            ...(a.estimatedHours ? { estimatedHours: a.estimatedHours } : {}),
            effort: a.effort && a.effort !== 'Not specified' ? a.effort : '2h'
          })
        }
      }

      const auth = useAuthStore()
      const approvedAt = new Date().toISOString()
      const approvedBy = auth.user?.user_metadata?.full_name || auth.user?.email || 'Team Member'

      msg.proposal.status = 'confirmed'
      // Keep the linked Task Distribution Report in sync: confirmation flips
      // its approval status and re-labels allocations as confirmed.
      const linkedReportId = msg.proposal.reportId
      const linkedReport = (this.reportsByProject[projectId] || [])
        .find(r => r.id === linkedReportId || r.sourceMsgId === msgId)
      if (linkedReport) {
        linkedReport.meta = { ...linkedReport.meta, approvalStatus: 'confirmed', approvedAt, approvedBy }
        linkedReport.allocations = (linkedReport.allocations || []).map((a, i) => ({
          ...a,
          assignmentState: a.assignmentState?.includes('User-Modified')
            ? 'Confirmed (User-Modified & Applied)'
            : `Confirmed (AI Plan Applied)${approvedBy ? ` by ${approvedBy}` : ''}`
        }))
        this.persistReportRecord(projectId, linkedReport, msg.proposal).catch(() => {})
      }
      // Re-run the schedule planner so AI work blocks match the updated tasks
      const { useCalendarStore } = await import('./calendar.js')
      const { planTaskEvents } = await import('./planner.js')
      const calendarStore = useCalendarStore()
      const { planned, atRiskTasks: plannerRiskTasks } = planTaskEvents({
        tasks: projectStore.projectTasks.filter(t => t.project === projectId),
        projectId,
        events: calendarStore.events.filter(e => e.project === projectId && !e.id.startsWith('ai-task-') && !(e.note || '').startsWith('[AI]')),
        today: projectStore.today
      })
      await calendarStore.addPlannedTaskEvents({ project: projectId, events: planned })
      // Surface (never silently drop) tasks whose remaining effort could not fit
      // before their official deadline, without overwriting a more specific risk.
      for (const risk of plannerRiskTasks) {
        const task = projectStore.projectTasks.find(t => String(t.id) === risk.taskId)
        if (task && !task.schedulingRisk) task.schedulingRisk = risk.reason
      }
      projectStore.notify(`Applied ${allocations.length} confirmed task allocation${allocations.length === 1 ? '' : 's'} — schedule updated with ${planned.length} work blocks.`)
      return true
    },

    discardProposal({ projectId, msgId }) {
      const list = this.ensureProjectArray(projectId)
      const msg = list.find(m => m.id === msgId)
      if (!msg?.proposal) return
      msg.proposal.status = 'discarded'
    },

    async loadActionAuditLogs(projectId) {
      if (!projectId) return []
      try {
        const res = await fetchAskSyncyActionLogs({ projectId })
        if (Array.isArray(res?.logs)) {
          this.auditLogsByProject[projectId] = res.logs
          return res.logs
        }
      } catch { /* ignore cleanly */ }
      return this.auditLogsByProject[projectId] || []
    },

    applyVerifiedClientSync({ projectId, clientSync, projectStore, meetingsStore, githubStore, gdocsStore, calendarStore }) {
      if (!clientSync || !projectStore) return
      const type = clientSync.type

      if (type === 'update_project_status') {
        if (projectStore.project) projectStore.project.status = clientSync.status
      } else if (type === 'update_project_budget') {
        if (projectStore.project) projectStore.project.budget = clientSync.budget
      } else if (type === 'update_project_details') {
        if (projectStore.project) {
          if (clientSync.name) projectStore.project.name = clientSync.name
          if (clientSync.course !== undefined) projectStore.project.course = clientSync.course
          if (clientSync.due) projectStore.project.due = clientSync.due
        }
      } else if (type === 'github_link' && githubStore) {
        const ghState = githubStore.ensureProjectState(projectId)
        if (clientSync.mode === 'replace') ghState.uploadedLinks = [clientSync.url]
        else if (!ghState.uploadedLinks.includes(clientSync.url)) ghState.uploadedLinks.unshift(clientSync.url)
        if (githubStore.accountConnected) {
          githubStore.linkAndSyncRepository(clientSync.url).catch(() => {})
        }
      } else if (type === 'gdocs_link' && gdocsStore) {
        const gdState = gdocsStore.ensureProjectState(projectId)
        if (clientSync.mode === 'replace') gdState.uploadedLinks = [clientSync.url]
        else if (!gdState.uploadedLinks.includes(clientSync.url)) gdState.uploadedLinks.unshift(clientSync.url)
        if (gdocsStore.accountConnected) {
          gdocsStore.linkAndSyncDocument(clientSync.url).catch(() => {})
        }
      } else if (type === 'create_meeting' && meetingsStore && clientSync.meeting) {
        const exists = meetingsStore.meetings.some(m => m.id === clientSync.meeting.id)
        if (!exists) meetingsStore.meetings.push(clientSync.meeting)
        if (calendarStore) {
          calendarStore.events.push({
            id: `mtg-${clientSync.meeting.id}`,
            project: projectId,
            title: clientSync.meeting.title,
            date: clientSync.meeting.date,
            start: clientSync.meeting.start,
            end: clientSync.meeting.end,
            kind: 'meeting',
            location: '',
            note: 'Scheduled via Ask Syncy'
          })
        }
      } else if (type === 'update_meeting' && meetingsStore) {
        const mtg = meetingsStore.meetings.find(m => m.id === clientSync.id)
        if (mtg) {
          mtg.title = clientSync.title
          mtg.date = clientSync.date
          mtg.start = clientSync.start
          mtg.end = clientSync.end
          mtg.status = 'proposed'
        }
      } else if (type === 'create_budget_item' && clientSync.expense) {
        const exists = projectStore.expenses.some(e => e.id === clientSync.expense.id)
        if (!exists) projectStore.expenses.push(clientSync.expense)
      } else if (type === 'update_budget_item') {
        const item = projectStore.expenses.find(e => e.id === clientSync.id)
        if (item) {
          item.amount = clientSync.amount
          item.quantity = clientSync.quantity
          item.unitPrice = clientSync.unitPrice
        }
      } else if (type === 'create_task' && clientSync.task) {
        const exists = projectStore.tasks.some(t => t.id === clientSync.task.id)
        if (!exists) projectStore.tasks.push({ ...clientSync.task, project: projectId })
      } else if (type === 'update_task') {
        const task = projectStore.tasks.find(t => t.id === clientSync.id)
        if (task) {
          task.owner = clientSync.owner
          task.status = clientSync.status
          task.priority = clientSync.priority
          task.due = clientSync.due
        }
      }
    },

    async executePendingAction({
      projectId,
      msgId,
      projectStore,
      calendarStore,
      availabilityStore,
      meetingsStore,
      githubStore,
      gdocsStore
    }) {
      const list = this.ensureProjectArray(projectId)
      const msg = list.find(m => m.id === msgId)
      const pending = msg?.pendingAction
      if (!pending?.id || pending.status !== 'PENDING' || this.actionExecutingId) return false

      this.actionExecutingId = pending.id
      this.error = ''
      try {
        const auth = useAuthStore()
        const workspace = buildAuthorizedWorkspacePayload({
          projectStore,
          calendarStore,
          availabilityStore,
          meetingsStore,
          githubStore,
          gdocsStore
        })
        const res = await executeAskSyncyAction({
          pendingActionId: pending.id,
          projectId,
          userId: auth.user?.id || 'demo-user',
          workspace
        })

        pending.status = 'EXECUTED'
        pending.resultMessage = res.resultMessage || 'Action completed successfully.'
        this.applyVerifiedClientSync({
          projectId,
          clientSync: res.clientSync,
          projectStore,
          meetingsStore,
          githubStore,
          gdocsStore,
          calendarStore
        })

        if (res.auditEntry) {
          const logs = this.auditLogsByProject[projectId] || []
          logs.unshift(res.auditEntry)
          this.auditLogsByProject[projectId] = logs.slice(0, 50)
        }
        projectStore.notify(res.resultMessage.replace(/\*\*/g, ''))
        return true
      } catch (err) {
        const errMsg = err?.message || 'Could not execute action.'
        pending.errorMessage = errMsg
        if (/expired/i.test(errMsg)) pending.status = 'EXPIRED'
        else if (/already|changed/i.test(errMsg)) pending.status = 'FAILED'
        this.error = errMsg
        return false
      } finally {
        this.actionExecutingId = ''
      }
    },

    async cancelPendingAction({ projectId, msgId }) {
      const list = this.ensureProjectArray(projectId)
      const msg = list.find(m => m.id === msgId)
      const pending = msg?.pendingAction
      if (!pending?.id || pending.status !== 'PENDING') return false

      try {
        const auth = useAuthStore()
        await cancelAskSyncyAction({
          pendingActionId: pending.id,
          projectId,
          userId: auth.user?.id || 'demo-user'
        })
      } catch {
        // Still cancel locally if backend token cleared
      }
      pending.status = 'CANCELLED'
      return true
    },

    resetForSession() {
      _loadedHistoryKeys = new Set()
      _inFlightHistory = {}
      this.messagesByProject = {}
      this.conversationIdByProject = {}
      this.reportsByProject = {}
      this.auditLogsByProject = {}
      this.activeReportId = null
      this.loading = false
      this.reportLoading = false
      this.actionExecutingId = ''
      this.error = ''
      this.reportError = ''
      this.lastUserMessage = ''
    }
  }
})
