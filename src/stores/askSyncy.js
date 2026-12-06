import { defineStore } from 'pinia'
import { supabase, isDemoMode } from '../services/supabase.js'
import { askSyncyUnified } from '../services/gemini.js'
import { useAuthStore } from './auth.js'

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

  return {
    project: {
      id: pid,
      name: projectStore.project?.name || 'Project',
      course: projectStore.project?.course || '',
      due: projectStore.project?.due || 'TBD',
      budget: Number(projectStore.project?.budget) || 0
    },
    today: projectStore.today,
    members: projectStore.members.map(m => ({
      id: m.id,
      name: m.name,
      email: m.email || '',
      role: m.role || 'member',
      skills: m.skills || []
    })),
    tasks: projectStore.projectTasks.map(t => ({
      id: t.id,
      title: t.title,
      description: t.description || '',
      owner: t.owner || 'Unassigned',
      due: t.due || '',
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
      date: e.date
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
    loading: false,
    error: '',
    lastUserMessage: ''
  }),
  getters: {
    messagesFor: (s) => (projectId) => s.messagesByProject[projectId] || []
  },
  actions: {
    ensureProjectArray(projectId) {
      if (!this.messagesByProject[projectId]) {
        this.messagesByProject[projectId] = []
      }
      return this.messagesByProject[projectId]
    },

    async loadHistory(projectId) {
      if (isDemoMode || !isUuid(projectId)) return
      const auth = useAuthStore()
      if (!auth.user?.id) return
      try {
        const { data: conv } = await supabase
          .from('ai_conversations')
          .select('id')
          .eq('user_id', auth.user.id)
          .eq('project_id', projectId)
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle()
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
      }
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
        const result = await askSyncyUnified({
          message: clean,
          projectId,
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

      // Update distribution draft list so Task Distribution view reflects confirmed choices
      projectStore.distributedTasks = allocations.map((a, i) => ({
        id: a.id || `ai-${Date.now()}-${i}`,
        title: a.title,
        description: a.description || '',
        owner: a.owner || 'You',
        priority: a.priority || 'Medium',
        due: a.due || projectStore.today,
        effort: a.effort || '2h'
      }))

      // Save confirmed allocations to project tasks (updating existing matches or creating new ones)
      for (const a of allocations) {
        const existing = projectStore.projectTasks.find(
          t => t.title.trim().toLowerCase() === a.title.trim().toLowerCase()
        )
        if (existing) {
          await projectStore.updateTask(existing.id, {
            owner: a.owner,
            priority: a.priority,
            due: a.due || existing.due
          })
        } else {
          await projectStore.addTask({
            title: a.title,
            description: a.description || '',
            owner: a.owner,
            priority: a.priority || 'Medium',
            due: a.due || projectStore.today,
            effort: a.effort || '2h'
          })
        }
      }

      msg.proposal.status = 'confirmed'
      // Re-run the schedule planner so AI work blocks match the updated tasks
      const { useCalendarStore } = await import('./calendar.js')
      const { planTaskEvents } = await import('./planner.js')
      const calendarStore = useCalendarStore()
      const planned = planTaskEvents({
        tasks: projectStore.projectTasks.filter(t => t.project === projectId),
        projectId,
        events: calendarStore.events.filter(e => e.project === projectId && !e.id.startsWith('ai-task-')),
        today: projectStore.today
      })
      await calendarStore.addPlannedTaskEvents({ project: projectId, events: planned })
      projectStore.notify(`Applied ${allocations.length} confirmed task allocation${allocations.length === 1 ? '' : 's'} — schedule updated with ${planned.length} work blocks.`)
      return true
    },

    discardProposal({ projectId, msgId }) {
      const list = this.ensureProjectArray(projectId)
      const msg = list.find(m => m.id === msgId)
      if (!msg?.proposal) return
      msg.proposal.status = 'discarded'
    }
  }
})
