import { defineStore } from 'pinia'
import { progress, overdue, mascotState } from './metrics.js'
import { useCalendarStore } from './calendar.js'
import { planTaskEvents } from './planner.js'
import { supabase, isDemoMode } from '../services/supabase.js'
import { useAuthStore } from './auth.js'
import {
  taskToDb, taskFromDb, expenseToDb, expenseFromDb,
  colorForUser, initialsFor, initialsForEmail, normalizeEmail
} from './supabaseMaps.js'

const BASE_MEMBERS = [
  { name: 'You', initials: 'YL', color: '#5c79a4' },
  { name: 'Amelia', initials: 'AT', color: '#9a85b6' },
  { name: 'Marcus', initials: 'ML', color: '#629a91' },
  { name: 'Sarah', initials: 'SK', color: '#c69a5c' }
]
const EXTRA_COLORS = ['#7c8ea6', '#947e9e', '#6a8f7b', '#b58863', '#5f8596', '#8f7b72', '#7185a8', '#a68378']

function buildMembers(count) {
  const n = Math.max(1, Math.min(12, Number(count) || 4))
  return Array.from({ length: n }, (_, i) => {
    if (i < BASE_MEMBERS.length) return { ...BASE_MEMBERS[i] }
    const num = i + 1
    return {
      name: `Member ${num}`,
      initials: `M${num}`,
      color: EXTRA_COLORS[(i - BASE_MEMBERS.length) % EXTRA_COLORS.length]
    }
  })
}

function dbError(action) {
  return `Could not ${action} in the shared workspace. Check your connection and try again.`
}

export const useProjectStore = defineStore('project', {
  state: () => ({
    displayName: '',
    selected: 'new-project',
    today: '2026-12-01',
    // Onboarding stage tracked PER PROJECT: seeded projects open straight on
    // the dashboard; only newly created ones start in setup.
    overviewStages: { 'new-project': 'setup', campus: 'dashboard', studio: 'dashboard' },
    overviewStage: 'setup',
    teamSize: 4,
    contributionDoc: { fileName: '', fileSize: 0, fileMimeType: '', fileBase64: '', content: '' },
    analysisMessages: [],
    distributedTasks: [],
    analysisSummary: '',
    analysisInteractionId: null,
    members: [],
    invites: [],
    contexts: {},
    projects: [
      { id: 'new-project', name: 'My project', course: 'Custom project', due: 'TBD', budget: 0, status: 'To do', onboarded: false },
      { id: 'campus', demo: true, onboarded: true, name: 'Sustainable Campus', course: 'ENV302 · Group assignment', due: 'Dec 08, 2026', budget: 500, status: 'To do' },
      { id: 'studio', demo: true, onboarded: true, name: 'Design Studio', course: 'DES201 · Team project', due: 'Dec 15, 2026', budget: 200, status: 'In progress' }
    ],    tasks: [
      { id: 1, project: 'campus', title: 'Complete student survey analysis', owner: 'Amelia', due: '2026-11-30', status: 'In progress', priority: 'High' },
      { id: 2, project: 'campus', title: 'Design the final presentation', owner: 'You', due: '2026-12-03', status: 'In progress', priority: 'High' },
      { id: 3, project: 'campus', title: 'Write sustainability recommendations', owner: 'Marcus', due: '2026-12-04', status: 'To do', priority: 'Medium' },
      { id: 4, project: 'campus', title: 'Review report against the rubric', owner: 'Sarah', due: '2026-12-06', status: 'Review', priority: 'Medium' },
      ...['Research campus energy use', 'Draft the project proposal', 'Collect student responses', 'Outline the final report', 'Compare case studies', 'Define project objectives'].map((title, i) => ({
        id: i + 5,
        project: 'campus',
        title,
        owner: ['You', 'Amelia', 'Marcus', 'Sarah'][i % 4],
        due: '2026-11-28',
        status: 'Done',
        priority: 'Medium'
      }))
    ],
    expenses: [
      { id: 1, project: 'campus', name: 'Presentation materials', owner: 'You', amount: 48, date: '2026-11-28' },
      { id: 2, project: 'campus', name: 'Survey printing', owner: 'Marcus', amount: 32, date: '2026-11-29' },
      { id: 3, project: 'campus', name: 'Prototype supplies', owner: 'Sarah', amount: 105, date: '2026-11-30' }
    ],
    meetings: [],
    loadingShared: false,
    realtimeChannel: null,
    notice: '',
    notifications: [],
    assistantOpen: false
  }),
  getters: {
    isShared: () => !isDemoMode,
    project: (s) => s.projects.find((p) => p.id === s.selected) || s.projects[0] || { id: '', name: 'No project yet', course: 'Custom project', due: 'TBD', budget: 0, onboarded: false },
    projectTasks: (s) => s.tasks.filter((t) => t.project === s.selected),
    projectExpenses: (s) => s.expenses.filter((e) => e.project === s.selected),
    memberByName: (s) => Object.fromEntries(s.members.map((m) => [m.name, m.id])),
    memberById: (s) => Object.fromEntries(s.members.filter((m) => m.id).map((m) => [m.id, m])),
    // Full roster for task distribution and previews: active members plus
    // pending invites, so Syncy AI assigns work to invited teammates too.
    teamWithInvites: (s) => [
      ...s.members,
      ...s.invites
        .filter((i) => i.email && !s.members.some((m) => m.email === i.email))
        .map((i) => ({
          id: null,
          name: i.email,
          initials: initialsForEmail(i.email),
          color: EXTRA_COLORS[i.email.length % EXTRA_COLORS.length],
          email: i.email,
          role: 'invited',
          invited: true
        }))
    ],
    completion() {
      return progress(this.projectTasks)
    },
    late() {
      return overdue(this.projectTasks, this.today)
    },
    mood() {
      return mascotState(this.projectTasks, this.today)
    },
    spent() {
      return this.projectExpenses.reduce((sum, e) => sum + e.amount, 0)
    }
  },
  actions: {
    // ===== Per-project onboarding context (upstream feature) =====
    // The stage getter/setter keeps overviewStage in sync with the
    // per-project overviewStages map, so switching projects never leaks
    // one project's stage into another.
    captureContext() {
      return JSON.parse(JSON.stringify({ teamSize: this.teamSize, members: this.members, contributionDoc: this.contributionDoc, analysisMessages: this.analysisMessages, distributedTasks: this.distributedTasks, analysisSummary: this.analysisSummary, analysisInteractionId: this.analysisInteractionId }))
    },
    switchContext(previous) {
      if (previous) this.contexts[previous] = this.captureContext()
      const context = this.contexts[this.selected]
      if (context) Object.assign(this, context)
      else Object.assign(this, { teamSize: 1, members: [], contributionDoc: { fileName: '', fileSize: 0, fileMimeType: '', fileBase64: '', content: '' }, analysisMessages: [], distributedTasks: [], analysisSummary: '', analysisInteractionId: null })
      this.overviewStage = this.overviewStages[this.selected] || (this.project?.onboarded ? 'dashboard' : 'setup')
    },
    setOverviewStage(stage) {
      this.overviewStage = stage
      this.overviewStages[this.selected] = stage
    },
    notify(message) {
      this.notice = message
    },
    pushNotification(message) {
      this.notifications.unshift({ id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random())), message, at: new Date().toISOString(), read: false })
      if (this.notifications.length > 30) this.notifications.length = 30
    },
    markNotificationsRead() {
      this.notifications = this.notifications.map((n) => ({ ...n, read: true }))
    },
    unreadNotifications() {
      return this.notifications.filter((n) => !n.read).length
    },

    // ===== Shared-workspace loading =====
    async loadWorkspace() {
      if (isDemoMode) return
      const auth = useAuthStore()
      if (!auth.user) return
      this.loadingShared = true
      try {
        await this.loadProjects()
        if (this.projects.length) {
          if (!this.projects.some((p) => p.id === this.selected)) {
            this.selected = this.projects[0].id
          }
          await this.loadProjectData(this.selected)
        }
      } finally {
        this.loadingShared = false
      }
      this.subscribeRealtime()
    },

    async loadProjects() {
      // Projects the user belongs to, plus ones they were invited to.
      let res = await supabase
        .from('projects')
        .select('id,name,course,due_date,budget,status,project_members(user_id)')
      if (res.error && /status/i.test(res.error.message || '')) {
        res = await supabase
          .from('projects')
          .select('id,name,course,due_date,budget,project_members(user_id)')
      }
      const { data, error } = res
      if (error) { this.notify(dbError('load projects', error)); return }
      const statusMap = { todo: 'To do', in_progress: 'In progress', review: 'Review', done: 'Done' }
      this.projects = data.map((p) => ({
        id: p.id,
        name: p.name,
        course: p.course || 'Custom project',
        due: p.due_date || 'TBD',
        budget: Number(p.budget) || 0,
        status: statusMap[p.status] || 'To do',
        onboarded: true
      }))
      // Shared projects are always fully onboarded: dashboard stage per project.
      for (const project of this.projects) {
        if (!this.overviewStages[project.id]) this.overviewStages[project.id] = 'dashboard'
      }
    },

    async loadProjectData(projectId) {
      const [membersRes, tasksRes, expensesRes, invitesRes] = await Promise.all([
        // Query members directly (no embedded join) so a missing FK to profiles never breaks the team load.
        supabase.from('project_members').select('user_id,role').eq('project_id', projectId),
        supabase.from('tasks').select('*').eq('project_id', projectId).order('created_at', { ascending: true }),
        supabase.from('expenses').select('*').eq('project_id', projectId).order('spent_on'),
        supabase.from('project_invites').select('id,email').eq('project_id', projectId)
      ])
      if (membersRes.error) { this.notify(dbError('load the team', membersRes.error)); return }
      // Fetch profile details separately and enrich by user_id; fall back to email/placeholder when no profile row exists.
      const userIds = membersRes.data.map((m) => m.user_id).filter(Boolean)
      let profilesById = {}
      if (userIds.length) {
        const { data: profiles } = await supabase.from('profiles').select('id,display_name,email,color').in('id', userIds)
        for (const prof of profiles || []) profilesById[prof.id] = prof
      }
      const auth = useAuthStore()
      this.members = membersRes.data.map((m, i) => {
        const profile = profilesById[m.user_id] || {}
        const name = profile.display_name || profile.email || (m.user_id === auth.user?.id ? 'You' : `Member ${i + 1}`)
        return {
          id: m.user_id,
          name,
          initials: initialsFor(name),
          color: profile.color || colorForUser(m.user_id),
          email: profile.email || '',
          role: m.role
        }
      })
      this.invites = (invitesRes.data || []).map((i) => ({ id: i.id, email: i.email }))
      const byId = this.memberById
      this.tasks = (tasksRes.data || []).map((row) => taskFromDb(row, byId))
      this.expenses = (expensesRes.data || []).map((row) => expenseFromDb(row, byId))
      const calendar = useCalendarStore()
      await calendar.loadFor(projectId)
      const { useAvailabilityStore } = await import('./availability')
      const { useMeetingsStore } = await import('./meetings')
      await useAvailabilityStore().loadFor(projectId)
      await useMeetingsStore().loadFor(projectId)
    },

    subscribeRealtime() {
      if (this.realtimeChannel || isDemoMode) return
      const calendar = useCalendarStore()
      const channel = supabase
        .channel(`project-${this.selected}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks', filter: `project_id=eq.${this.selected}` }, async () => {
          const { data } = await supabase.from('tasks').select('*').eq('project_id', this.selected)
          if (data) this.tasks = data.map((row) => taskFromDb(row, this.memberById))
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses', filter: `project_id=eq.${this.selected}` }, async () => {
          const { data } = await supabase.from('expenses').select('*').eq('project_id', this.selected)
          if (data) this.expenses = data.map((row) => expenseFromDb(row, this.memberById))
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'calendar_events', filter: `project_id=eq.${this.selected}` }, () => {
          calendar.loadFor(this.selected)
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'project_invites', filter: `project_id=eq.${this.selected}` }, () => {
          this.loadProjectData(this.selected)
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'availability', filter: `project_id=eq.${this.selected}` }, async () => {
          const { useAvailabilityStore } = await import('./availability')
          const { data } = await supabase.from('availability').select('*').eq('project_id', this.selected)
          if (data) useAvailabilityStore().replaceFromServer(this.selected, data)
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'meetings', filter: `project_id=eq.${this.selected}` }, async () => {
          const { useMeetingsStore } = await import('./meetings')
          useMeetingsStore().loadFor(this.selected)
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'meeting_responses' }, async () => {
          const { useMeetingsStore } = await import('./meetings')
          useMeetingsStore().loadFor(this.selected)
        })
        .subscribe()
      this.realtimeChannel = channel
    },

    unsubscribeRealtime() {
      if (this.realtimeChannel) {
        supabase.removeChannel(this.realtimeChannel)
        this.realtimeChannel = null
      }
    },

    async selectProject(id) {
      if (isDemoMode) {
        // Save the outgoing project's context first, then select so
        // switchContext restores the target project's own state.
        const previous = this.selected
        if (previous !== id) this.switchContext(previous)
        this.selected = id
        if (previous !== id) this.switchContext(null)
        return
      }
      this.unsubscribeRealtime()
      this.selected = id
      await this.loadProjectData(id)
      this.subscribeRealtime()
    },

    async addProject({ name, course = '', due, budget = 0 }) {
      const cleanName = String(name || '').trim()
      if (!cleanName) return null
      if (isDemoMode) {
        const id = `project-${crypto.randomUUID()}`
        this.projects.push({
          id,
          name: cleanName,
          course: course || 'Custom project',
          due: due || 'TBD',
          budget: Math.max(0, Math.round(Number(budget) * 100) / 100 || 0),
          onboarded: false
        })
        // A newly created project starts with a clean slate: no demo tasks,
        // expenses, or events may bleed into it from the sample workspace.
        this.switchContext(this.selected)
        this.selected = id
        this.overviewStages[id] = 'setup'
        this.overviewStage = 'setup'
        this.contributionDoc = { fileName: '', fileSize: 0, fileMimeType: '', fileBase64: '', content: '' }
        this.analysisMessages = []
        this.distributedTasks = []
        this.analysisSummary = ''
        this.analysisInteractionId = null
        this.notify(`Created ${cleanName}. Set up the document and team to start.`)
        return id
      }
      const auth = useAuthStore()
      const { data, error } = await supabase
        .from('projects')
        .insert({
          name: cleanName,
          course: course || 'Custom project',
          due_date: due || null,
          budget: Math.max(0, Math.round(Number(budget) * 100) / 100 || 0),
          owner_id: auth.user.id
        })
        .select('id')
        .single()
      if (error) { this.notify(dbError('create the project', error)); return null }
      const { error: memberError } = await supabase
        .from('project_members')
        .insert({ project_id: data.id, user_id: auth.user.id, role: 'owner' })
      if (memberError) this.notify(dbError('add you to the new project', memberError))
      await this.loadProjects()
      await this.selectProject(data.id)
      this.overviewStages[data.id] = 'setup'
      this.overviewStage = 'setup'
      this.notify(`Created ${cleanName}. Invite your team to start.`)
      return data.id
    },

    async updateBudget(amount) {
      const value = Math.round(Number(amount) * 100) / 100
      if (!Number.isFinite(value) || value < 0) return false
      this.project.budget = value
      if (!isDemoMode) {
        const { error } = await supabase.from('projects').update({ budget: value }).eq('id', this.selected)
        if (error) { this.notify(dbError('save the budget', error)); return false }
      }
      this.notify(`Project budget set to RM ${value.toFixed(2)}.`)
      return true
    },

    async updateProjectStatus(status) {
      if (!['To do', 'In progress', 'Review', 'Done'].includes(status)) return false
      if (this.project) this.project.status = status
      if (!isDemoMode) {
        const dbStatus = { 'To do': 'todo', 'In progress': 'in_progress', Review: 'review', Done: 'done' }[status]
        const { error } = await supabase.from('projects').update({ status: dbStatus }).eq('id', this.selected)
        if (error) { this.notify(dbError('update project status', error)); return false }
      }
      this.notify(`Project status updated to ${status}.`)
      return true
    },

    async deleteProject(id) {
      const target = this.projects.find((p) => p.id === id)
      if (!target) return false
      if (!isDemoMode) {
        const { error } = await supabase.from('projects').delete().eq('id', id)
        if (error) { this.notify(dbError('delete the project', error)); return false }
      }
      this.projects = this.projects.filter((p) => p.id !== id)
      this.tasks = this.tasks.filter((t) => t.project !== id)
      this.expenses = this.expenses.filter((e) => e.project !== id)
      delete this.contexts[id]
      delete this.overviewStages[id]
      useCalendarStore().events = useCalendarStore().events.filter((e) => e.project !== id)
      if (this.realtimeChannel) this.unsubscribeRealtime()
      if (this.selected === id) {
        const fallback = this.projects[0]
        if (fallback) await this.selectProject(fallback.id)
      }
      this.notify(`Deleted ${target.name}.`)
      return true
    },

    // ===== Tasks =====
    async addTask(task) {
      if (isDemoMode) {
        this.tasks.push({ status: 'To do', ...task, id: Date.now(), project: this.selected })
        this.notify('Task added to the project.')
        return
      }
      const { data, error } = await supabase
        .from('tasks')
        .insert({ project_id: this.selected, ...taskToDb(task, this.memberByName) })
        .select('*')
        .single()
      if (error) { this.notify(dbError('add the task')); return }
      this.tasks.push(taskFromDb(data, this.memberById))
      this.notify('Task added to the shared project.')
    },

    async updateTask(id, updates) {
      const target = this.tasks.find((t) => t.id === id)
      if (target) Object.assign(target, updates)
      if (isDemoMode) { this.notify('Task updated.'); return }
      const { error } = await supabase
        .from('tasks')
        .update(taskToDb({ ...target, ...updates }, this.memberByName))
        .eq('id', id)
      if (error) { this.notify(dbError('update the task')); return }
      this.notify('Task updated for everyone.')
    },

    async deleteTask(id) {
      const index = this.tasks.findIndex((t) => t.id === id)
      if (index > -1) this.tasks.splice(index, 1)
      if (isDemoMode) { this.notify('Task removed.'); return }
      const { error } = await supabase.from('tasks').delete().eq('id', id)
      this.notify(error ? dbError('remove the task') : 'Task removed for everyone.')
    },

    // ===== Expenses =====
    async addExpense(expense) {
      if (isDemoMode) {
        this.expenses.push({ ...expense, id: Date.now(), project: this.selected })
        this.notify('Expense recorded in this demo.')
        return
      }
      const { data, error } = await supabase
        .from('expenses')
        .insert({ project_id: this.selected, ...expenseToDb(expense, this.memberByName) })
        .select('*')
        .single()
      if (error) { this.notify(dbError('record the expense')); return }
      this.expenses.push(expenseFromDb(data, this.memberById))
      this.notify('Expense recorded for the whole team.')
    },

    async updateExpense(id, changes) {
      const index = this.expenses.findIndex((e) => e.id === id)
      if (index < 0) return
      if (isDemoMode) {
        this.expenses[index] = {
          ...this.expenses[index],
          ...changes,
          name: String(changes.name || this.expenses[index].name).trim() || this.expenses[index].name,
          amount: Math.round(Number(changes.amount || this.expenses[index].amount) * 100) / 100
        }
        this.notify('Expense updated in this demo.')
        return
      }
      const merged = { ...this.expenses[index], ...changes }
      const { error } = await supabase.from('expenses').update(expenseToDb(merged, this.memberByName)).eq('id', id)
      if (error) { this.notify(dbError('update the expense')); return }
      this.expenses[index] = {
        ...this.expenses[index],
        ...changes,
        name: String(changes.name || this.expenses[index].name).trim() || this.expenses[index].name,
        amount: Math.round(Number(changes.amount || this.expenses[index].amount) * 100) / 100
      }
      this.notify('Expense updated for everyone.')
    },

    async removeExpense(id) {
      this.expenses = this.expenses.filter((e) => e.id !== id)
      if (isDemoMode) { this.notify('Expense removed from this demo.'); return }
      const { error } = await supabase.from('expenses').delete().eq('id', id)
      this.notify(error ? dbError('remove the expense') : 'Expense removed for everyone.')
    },

    // ===== Invites (add teammates by Gmail) =====
    async inviteMember(email) {
      const normalized = normalizeEmail(email)
      if (!normalized) {
        this.notify('Enter a valid email address to invite a teammate.')
        return false
      }
      if (isDemoMode) {
        if (!this.invites.some((i) => i.email === normalized)) {
          this.invites.push({ id: `invite-${Date.now()}`, email: normalized })
        }
        this.notify(`Demo: ${normalized} would be invited to this project.`)
        return true
      }
      const auth = useAuthStore()
      // If the invitee already has a profile (signed up before), add them as an
      // active member right away instead of leaving the invite pending.
      const { data: existing } = await supabase
        .from('profiles')
        .select('id,display_name,email')
        .eq('email', normalized)
        .maybeSingle()
      if (existing?.id) {
        const { error: memberError } = await supabase
          .from('project_members')
          .insert({ project_id: this.selected, user_id: existing.id, role: 'member' })
        if (memberError) {
          if (memberError.code !== '23505') {
            this.notify(dbError('add the teammate', memberError))
            return false
          }
          // 23505 = already a member; keep going so the roster reloads below.
        }
        await this.loadProjectData(this.selected)
        this.notify(`Added ${existing.display_name || normalized} to the team.`)
        return true
      }
      const { data: inserted, error } = await supabase
        .from('project_invites')
        .insert({ project_id: this.selected, email: normalized, invited_by: auth.user.id })
        .select('id,token')
        .single()
      if (error) {
        this.notify(error.code === '23505' ? `${normalized} is already invited.` : dbError('send the invite', error))
        return false
      }
      this.invites.push({ id: inserted.id, email: normalized })
      // Deliver the real email via the Resend-backed edge function; a delivery
      // failure surfaces in the toast but the pending invite stays valid.
      const { data: fnData, error: fnError } = await supabase.functions.invoke('send-project-invite', {
        body: {
          toEmail: normalized,
          projectName: this.project?.name || 'a shared project',
          inviterName: auth.displayName || auth.user.email,
          token: inserted.token,
          appUrl: window.location.origin + window.location.pathname
        }
      })
      if (fnError || fnData?.error) {
        const reason = fnData?.error || fnError?.message || 'unknown error'
        this.notify(`Saved the invite for ${normalized}, but the email could not be delivered: ${reason}`)
        return false
      }
      this.notify(`Invited ${normalized}. They'll receive an email with an Accept Invitation link.`)
      return true
    },

    async removeInvite(id) {
      this.invites = this.invites.filter((i) => i.id !== id)
      if (isDemoMode) return
      await supabase.from('project_invites').delete().eq('id', id)
    },

    setTeamSize(count) {
      const n = Math.max(1, Math.min(12, Number(count) || 4))
      this.teamSize = n
      if (isDemoMode) this.members = buildMembers(n)
    },
    saveContributionSetup({ fileName = '', fileSize = 0, fileMimeType = '', fileBase64 = '', content = '', teamSize = 4 }) {
      if (!String(content).trim() && !fileBase64) return false
      this.contributionDoc = { fileName, fileSize, fileMimeType, fileBase64, content }
      this.setTeamSize(teamSize)
      this.analysisMessages = []
      this.distributedTasks = []
      this.analysisSummary = ''
      this.analysisInteractionId = null
      this.overviewStage = 'analysis'
      this.overviewStages[this.selected] = 'analysis'
      this.notify(`Starting AI analysis for ${this.teamSize} ${this.teamSize === 1 ? 'person' : 'people'}.`)
      return true
    },
    addDistributedTask() {
      const owner = this.teamWithInvites[this.distributedTasks.length % this.teamWithInvites.length]?.name || 'You'
      this.distributedTasks.push({
        id: `manual-${Date.now()}`,
        title: 'New task',
        description: '',
        owner,
        priority: 'Medium',
        due: this.today,
        effort: '2h'
      })
    },
    removeDistributedTask(id) {
      this.distributedTasks = this.distributedTasks.filter((t) => t.id !== id)
    },
    async applyDistributedTasksToProject() {
      if (!this.distributedTasks.length) return
      // Mark the project onboarded synchronously: route guards and tests may
      // read the flag before the async persistence steps settle.
      if (this.project) this.project.onboarded = true
      this.overviewStage = 'dashboard'
      this.overviewStages[this.selected] = 'dashboard'
      // Replace only this project's tasks: AI-generated tasks must never mix
      // with demo data, and demo tasks must not override generated ones.
      const mapped = this.distributedTasks.map((t, i) => ({
        id: Date.now() + i,
        project: this.selected,
        title: t.title.trim() || `Task ${i + 1}`,
        owner: t.owner || 'You',
        due: t.due || this.today,
        status: 'To do',
        priority: t.priority || 'Medium',
        effort: t.effort || '2h'
      }))
      if (isDemoMode) {
        const remaining = this.tasks.filter((t) => t.project !== this.selected)
        this.tasks = [...remaining, ...mapped]
      } else {
        const { error: deleteErr } = await supabase.from('tasks').delete().eq('project_id', this.selected)
        if (deleteErr) { this.notify(dbError('replace the previous tasks')); return }
        const { error } = await supabase.from('tasks').insert(
          mapped.map((t) => ({ project_id: this.selected, ...taskToDb(t, this.memberByName) }))
        )
        if (error) { this.notify(dbError('save the distributed tasks')); return }
        const { data } = await supabase.from('tasks').select('*').eq('project_id', this.selected)
        if (data) this.tasks = data.map((row) => taskFromDb(row, this.memberById))
      }
      const calendar = useCalendarStore()
      const planned = planTaskEvents({
        tasks: mapped,
        projectId: this.selected,
        events: calendar.events.filter((e) => e.project === this.selected && !e.id.startsWith('ai-task-')),
        today: this.today
      })
      await calendar.addPlannedTaskEvents({ project: this.selected, events: planned })
      this.notify(`Saved ${mapped.length} distributed tasks with ${planned.length} recommended work blocks.`)
    },
    leaveDemoWorkspace() { this.assistantOpen = false },
    resetNotice() {
      this.notice = ''
    }
  }
})
