import { clock } from './clock.js'
import { daysBetween, isDateOnly } from '../utils/dateTime.js'
import { demoDay } from './demoDates.js'
import { defineStore } from 'pinia'
import { progress, overdue, mascotState } from './metrics.js'
import { useCalendarStore } from './calendar.js'
import { planTaskEvents } from './planner.js'
import { hasValidAllocation, parseTime, formatTime } from './allocation.js'
import { supabase, isDemoMode } from '../services/supabase.js'
import { useAuthStore } from './auth.js'
import {
  taskToDb, taskFromDb, expenseToDb, expenseFromDb,
  colorForUser, initialsFor, initialsForEmail, normalizeEmail
} from './supabaseMaps.js'
import {
  filterAuthorizedProjects,
  filterAuthorizedWorkspaces,
  hasProjectMembership,
  clearAccountStorageCaches
} from './workspaceAuth.js'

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

const TEAM_WORKSPACES_KEY = 'synkita:team-workspaces'
const SELECTED_PROJECT_KEY = 'synkita:selected-project'

function selectedProjectKey(scope = '') {
  return scope ? `${SELECTED_PROJECT_KEY}:${scope}` : SELECTED_PROJECT_KEY
}

function loadSelectedProject(scope = '') {
  if (typeof window === 'undefined') return ''
  try {
    return window.localStorage.getItem(selectedProjectKey(scope)) || ''
  } catch {
    return ''
  }
}

function saveSelectedProject(id, scope = '') {
  if (typeof window === 'undefined' || !id) return
  try {
    window.localStorage.setItem(selectedProjectKey(scope), String(id))
  } catch {
    // Ignore storage quota errors
  }
}

function clearSelectedProject(scope = '') {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(selectedProjectKey(scope))
  } catch {
    // Ignore storage errors
  }
}

function workspaceStorageKey(scope = '') {
  return scope ? `${TEAM_WORKSPACES_KEY}:${scope}` : TEAM_WORKSPACES_KEY
}

function loadStoredWorkspaces(scope = '') {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(workspaceStorageKey(scope))
    const parsed = raw ? JSON.parse(raw) : null
    return Array.isArray(parsed) && parsed.length ? parsed : null
  } catch {
    return null
  }
}

function saveStoredWorkspaces(list, scope = '') {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(workspaceStorageKey(scope), JSON.stringify(list || []))
  } catch {
    // Ignore storage quota errors
  }
}

function isMissingTableError(err) {
  if (!err) return false
  const msg = String(err.message || err.details || err.hint || '')
  return err.code === 'PGRST205' || err.code === '42P01' || err.status === 404 || /could not find the table|does not exist|schema cache/i.test(msg)
}

function createDefaultDemoWorkspaces() {
  return [
    {
      id: 'ws-campus',
      name: 'Sustainable Campus Team',
      linkedProjectId: 'campus',
      source: 'workspace',
      members: BASE_MEMBERS.map((m, i) => ({
        id: `demo-m-${i + 1}`,
        name: m.name,
        email: m.name === 'You' ? 'you@student.utm.my' : `${m.name.toLowerCase()}@student.utm.my`,
        initials: m.initials,
        color: m.color,
        role: i === 0 ? 'owner' : 'member',
        status: 'active'
      }))
    },
    {
      id: 'ws-studio',
      name: 'Design Studio Squad',
      linkedProjectId: 'studio',
      source: 'workspace',
      members: BASE_MEMBERS.slice(0, 3).map((m, i) => ({
        id: `demo-s-${i + 1}`,
        name: m.name,
        email: m.name === 'You' ? 'you@student.utm.my' : `${m.name.toLowerCase()}@student.utm.my`,
        initials: m.initials,
        color: m.color,
        role: i === 0 ? 'owner' : 'member',
        status: 'active'
      }))
    },
    {
      id: 'ws-pair',
      name: 'Lab Partner Pair',
      linkedProjectId: null,
      source: 'workspace',
      members: [BASE_MEMBERS[0], BASE_MEMBERS[3]].map((m, i) => ({
        id: `demo-p-${i + 1}`,
        name: m.name,
        email: m.name === 'You' ? 'you@student.utm.my' : `${m.name.toLowerCase()}@student.utm.my`,
        initials: m.initials,
        color: m.color,
        role: i === 0 ? 'owner' : 'member',
        status: 'active'
      }))
    }
  ]
}

export const useProjectStore = defineStore('project', {
  state: () => ({
    displayName: '',
    selected: isDemoMode ? 'new-project' : '',
    // Onboarding stage tracked PER PROJECT: seeded projects open straight on
    // the dashboard; only newly created ones start in setup.
    overviewStages: isDemoMode ? { 'new-project': 'setup', campus: 'dashboard', studio: 'dashboard' } : {},
    overviewStage: isDemoMode ? 'setup' : 'dashboard',
    teamSize: 4,
    contributionDoc: { fileName: '', fileSize: 0, fileMimeType: '', fileBase64: '', content: '' },
    analysisMessages: [],
    distributedTasks: [],
    analysisSummary: '',
    analysisInteractionId: null,
    members: [],
    invites: [],
    contexts: {},
    projects: isDemoMode
      ? [
          { id: 'new-project', name: 'My project', course: 'Custom project', due: 'TBD', budget: 0, status: 'To do', onboarded: false },
          { id: 'campus', demo: true, onboarded: true, name: 'Sustainable Campus', course: 'ENV302 · Group assignment', due: demoDay(7), budget: 500, status: 'To do' },
          { id: 'studio', demo: true, onboarded: true, name: 'Design Studio', course: 'DES201 · Team project', due: demoDay(14), budget: 200, status: 'In progress' }
        ]
      : [],
    tasks: isDemoMode
      ? [
          { id: 1, project: 'campus', title: 'Complete student survey analysis', owner: 'Amelia', due: demoDay(-1), status: 'In progress', priority: 'High' },
          { id: 2, project: 'campus', title: 'Design the final presentation', owner: 'You', due: demoDay(2), status: 'In progress', priority: 'High' },
          { id: 3, project: 'campus', title: 'Write sustainability recommendations', owner: 'Marcus', due: demoDay(3), status: 'To do', priority: 'Medium' },
          { id: 4, project: 'campus', title: 'Review report against the rubric', owner: 'Sarah', due: demoDay(5), status: 'Review', priority: 'Medium' },
          ...['Research campus energy use', 'Draft the project proposal', 'Collect student responses', 'Outline the final report', 'Compare case studies', 'Define project objectives'].map((title, i) => ({
            id: i + 5,
            project: 'campus',
            title,
            owner: ['You', 'Amelia', 'Marcus', 'Sarah'][i % 4],
            due: demoDay(-3),
            status: 'Done',
            priority: 'Medium'
          }))
        ]
      : [],
    expenses: isDemoMode
      ? [
          { id: 1, project: 'campus', name: 'Presentation materials', owner: 'You', amount: 48, date: demoDay(-3) },
          { id: 2, project: 'campus', name: 'Survey printing', owner: 'Marcus', amount: 32, date: demoDay(-2) },
          { id: 3, project: 'campus', name: 'Prototype supplies', owner: 'Sarah', amount: 105, date: demoDay(-1) }
        ]
      : [],
    meetings: [],
    teamWorkspaces: [],
    workspacesLoaded: false,
    teamWorkspacesTableMissing: false,
    loadingShared: false,
    sharedLoadedFor: '',
    realtimeChannel: null,
    notice: '',
    notifications: [],
    assistantOpen: false
  }),
  getters: {
    today: () => clock.value.date,
    timeZone: () => clock.value.timeZone,
    now: () => clock.value.instant,
    deadlineAlerts: s => s.tasks.filter(t => t.project === s.selected && t.status !== 'Done' && isDateOnly(t.due) && daysBetween(clock.value.date,t.due) <= 3).map(t => ({id:`deadline-${t.id}`,message:`${t.title}: ${t.due < clock.value.date ? 'overdue since' : 'due'} ${t.due}.`})),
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
    },
    joinedWorkspaces: (s) => s.teamWorkspaces,
    matchingWorkspacesForSize: (s) => (size) => {
      const target = Number(size) || 0
      if (target < 1) return []
      return (s.teamWorkspaces || []).filter((w) => Array.isArray(w.members) && w.members.length === target)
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
    async clearSessionState({ clearStorage = true } = {}) {
      this.unsubscribeRealtime()
      this.selected = isDemoMode ? 'new-project' : ''
      this.projects = []
      this.members = []
      this.invites = []
      this.tasks = []
      this.expenses = []
      this.meetings = []
      this.contexts = {}
      this.overviewStages = {}
      this.overviewStage = isDemoMode ? 'setup' : 'dashboard'
      this.contributionDoc = { fileName: '', fileSize: 0, fileMimeType: '', fileBase64: '', content: '' }
      this.analysisMessages = []
      this.distributedTasks = []
      this.analysisSummary = ''
      this.analysisInteractionId = null
      this.teamWorkspaces = []
      this.workspacesLoaded = false
      this.sharedLoadedFor = ''
      this.notifications = []
      this.assistantOpen = false
      this.displayName = ''

      useCalendarStore().resetForSession()
      const [{ useAvailabilityStore }, { useMeetingsStore }, { useAskSyncyStore }] = await Promise.all([
        import('./availability.js'),
        import('./meetings.js'),
        import('./askSyncy.js')
      ])
      useAvailabilityStore().resetForSession()
      useMeetingsStore().resetForSession()
      useAskSyncyStore().resetForSession()
      try {
        const [{ useGithubStore }, { useGdocsStore }] = await Promise.all([
          import('./github.js'),
          import('./gdocs.js')
        ])
        useGithubStore().resetForSession()
        useGdocsStore().resetForSession()
      } catch {
        // Optional integration stores unavailable in bare Node test runtime
      }

      if (clearStorage) clearAccountStorageCaches()
    },

    async loadWorkspace() {
      if (isDemoMode) {
        await this.loadTeamWorkspaces()
        return
      }
      const auth = useAuthStore()
      const uid = auth.user?.id || ''
      if (!uid) {
        await this.clearSessionState({ clearStorage: false })
        return
      }
      // Never retain in-memory data when switching between accounts in the same browser.
      if (this.sharedLoadedFor && this.sharedLoadedFor !== uid) {
        await this.clearSessionState({ clearStorage: true })
      }
      this.loadingShared = true
      let loadedSelected = false
      try {
        await this.loadProjects()
        if (this.projects.length) {
          // Restore the project this specific user was last viewing;
          // fall back to their first authorized project if unavailable.
          const saved = loadSelectedProject(uid)
          if (!this.selected || this.selected === 'new-project' || !this.projects.some((p) => p.id === this.selected)) {
            const restore = saved && this.projects.some((p) => p.id === saved) ? saved : this.projects[0].id
            this.selected = restore
          }
          saveSelectedProject(this.selected, uid)
          loadedSelected = await this.loadProjectData(this.selected)
          if (!loadedSelected && this.projects.length) {
            this.selected = this.projects[0].id
            saveSelectedProject(this.selected, uid)
            loadedSelected = await this.loadProjectData(this.selected)
          }
        }
        if (!this.projects.length || !loadedSelected) {
          this.unsubscribeRealtime()
          this.selected = ''
          this.members = []
          this.invites = []
          this.tasks = []
          this.expenses = []
          useCalendarStore().resetForSession()
          const [{ useAvailabilityStore }, { useMeetingsStore }] = await Promise.all([
            import('./availability.js'),
            import('./meetings.js')
          ])
          useAvailabilityStore().resetForSession()
          useMeetingsStore().resetForSession()
          clearSelectedProject(uid)
        }
        await this.loadTeamWorkspaces()
        this.sharedLoadedFor = uid
      } finally {
        this.loadingShared = false
      }
      if (this.selected && loadedSelected) this.subscribeRealtime()
    },

    async loadProjects() {
      const auth = useAuthStore()
      const uid = auth.user?.id || ''
      if (!uid) {
        this.projects = []
        return
      }
      // Strictly retrieve only projects where the authenticated user is the owner
      // or holds an accepted membership row in project_members (never pending invites).
      const { data: memberRows, error: memberErr } = await supabase
        .from('project_members')
        .select('project_id,role')
        .eq('user_id', uid)
      if (memberErr) {
        this.notify(dbError('load projects', memberErr))
        return
      }
      const acceptedIds = new Set((memberRows || []).map((m) => m.project_id).filter(Boolean))

      const fetchProjects = async (cols) => {
        const queries = [
          supabase.from('projects').select(cols).eq('owner_id', uid)
        ]
        if (acceptedIds.size) {
          queries.push(supabase.from('projects').select(cols).in('id', [...acceptedIds]))
        }
        const results = await Promise.all(queries)
        const firstErr = results.find((r) => r.error)?.error || null
        if (firstErr) return { data: null, error: firstErr }
        const merged = []
        for (const r of results) {
          if (Array.isArray(r.data)) merged.push(...r.data)
        }
        return { data: merged, error: null }
      }

      let res = await fetchProjects('id,name,course,due_date,budget,status,owner_id')
      if (res.error && /status/i.test(res.error.message || '')) {
        res = await fetchProjects('id,name,course,due_date,budget,owner_id')
      }
      const { data, error } = res
      if (error) { this.notify(dbError('load projects', error)); return }
      const authorized = filterAuthorizedProjects(data || [], uid, acceptedIds)
      const statusMap = { todo: 'To do', in_progress: 'In progress', review: 'Review', done: 'Done' }
      this.projects = authorized.map((p) => ({
        id: p.id,
        ownerId: p.owner_id || null,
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
      const auth = useAuthStore()
      const uid = auth.user?.id || ''
      if (!uid || !projectId) return false
      const targetProject = this.projects.find((p) => p.id === projectId) || null
      const [membersRes, tasksRes, expensesRes, invitesRes] = await Promise.all([
        // Query members directly (no embedded join) so a missing FK to profiles never breaks the team load.
        supabase.from('project_members').select('user_id,role').eq('project_id', projectId),
        supabase.from('tasks').select('*').eq('project_id', projectId).order('created_at', { ascending: true }),
        supabase.from('expenses').select('*').eq('project_id', projectId).order('spent_on'),
        supabase.from('project_invites').select('id,email,status').eq('project_id', projectId)
      ])
      if (membersRes.error) { this.notify(dbError('load the team', membersRes.error)); return false }
      // Defense-in-depth: refuse to load any project where the signed-in user is
      // neither an accepted project member nor the project owner.
      if (!hasProjectMembership(membersRes.data, uid, targetProject?.ownerId)) {
        this.unsubscribeRealtime()
        this.projects = this.projects.filter((p) => p.id !== projectId)
        if (this.selected === projectId) this.selected = ''
        this.members = []
        this.invites = []
        this.tasks = []
        this.expenses = []
        useCalendarStore().resetForSession()
        const [{ useAvailabilityStore }, { useMeetingsStore }] = await Promise.all([
          import('./availability.js'),
          import('./meetings.js')
        ])
        useAvailabilityStore().resetForSession()
        useMeetingsStore().resetForSession()
        return false
      }
      // Fetch profile details separately and enrich by user_id; fall back to email/placeholder when no profile row exists.
      const userIds = membersRes.data.map((m) => m.user_id).filter(Boolean)
      let profilesById = {}
      if (userIds.length) {
        const { data: profiles } = await supabase.from('profiles').select('id,display_name,email,color').in('id', userIds)
        for (const prof of profiles || []) profilesById[prof.id] = prof
      }
      this.members = membersRes.data.map((m, i) => {
        const profile = profilesById[m.user_id] || {}
        const name = profile.display_name || profile.email || (m.user_id === uid ? 'You' : `Member ${i + 1}`)
        return {
          id: m.user_id,
          name,
          initials: initialsFor(name),
          color: profile.color || colorForUser(m.user_id),
          email: profile.email || '',
          role: m.role
        }
      })
      this.invites = (invitesRes.data || [])
        .filter((i) => !i.status || i.status === 'pending')
        .map((i) => ({ id: i.id, email: i.email }))
      const byId = this.memberById
      this.tasks = (tasksRes.data || []).map((row) => taskFromDb(row, byId))
      this.expenses = (expensesRes.data || []).map((row) => expenseFromDb(row, byId))
      const calendar = useCalendarStore()
      await calendar.loadFor(projectId)
      const { useAvailabilityStore } = await import('./availability')
      const { useMeetingsStore } = await import('./meetings')
      await useAvailabilityStore().loadFor(projectId)
      await useMeetingsStore().loadFor(projectId)
      return true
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
        saveSelectedProject(id)
        return true
      }
      const auth = useAuthStore()
      const uid = auth.user?.id || ''
      if (!uid || !id || !this.projects.some((p) => p.id === id)) {
        return false
      }
      this.unsubscribeRealtime()
      this.selected = id
      saveSelectedProject(id, uid)
      const ok = await this.loadProjectData(id)
      if (!ok) {
        clearSelectedProject(uid)
        return false
      }
      this.subscribeRealtime()
      return true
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

    async updateProjectDetails({ name, course = '' }) {
      const cleanName = String(name || '').trim()
      const cleanCourse = String(course || '').trim()
      if (!cleanName || !this.project) return false
      this.project.name = cleanName
      this.project.course = cleanCourse
      if (!isDemoMode) {
        const { error } = await supabase
          .from('projects')
          .update({ name: cleanName, course: cleanCourse || 'Custom project' })
          .eq('id', this.selected)
        if (error) {
          this.notify(dbError('update project details', error))
          return false
        }
      }
      this.notify(`Updated "${cleanName}".`)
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

    async sendInviteNotificationEmail({ toEmail, projectName, token }) {
      const auth = useAuthStore()
      const appUrl = typeof window !== 'undefined'
        ? (window.location.origin + window.location.pathname).replace(/\/+$/, '')
        : ''
      if (!appUrl) return { ok: true, skipped: true }
      const { data: fnData, error: fnError } = await supabase.functions.invoke('send-project-invite', {
        body: {
          toEmail,
          projectName: projectName || 'a shared workspace',
          inviterName: auth.displayName || auth.user?.email || 'A teammate',
          token: token || `ws-${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`,
          appUrl
        }
      })
      if (fnError || fnData?.error) {
        return { ok: false, reason: fnData?.error || fnError?.message || 'unknown error' }
      }
      return { ok: true }
    },

    async inviteToSpecificProject({ projectId, projectName, email }) {
      const normalized = normalizeEmail(email)
      if (!normalized) {
        this.notify('Enter a valid email address to invite a teammate.')
        return false
      }
      if (isDemoMode) {
        if (projectId === this.selected && !this.invites.some((i) => i.email === normalized)) {
          this.invites.push({ id: `invite-${Date.now()}`, email: normalized })
        }
        this.notify(`Demo: ${normalized} would be invited to this project.`)
        return true
      }
      const auth = useAuthStore()
      const { data: existing } = await supabase
        .from('profiles')
        .select('id,display_name,email')
        .eq('email', normalized)
        .maybeSingle()
      if (existing?.id) {
        const { data: alreadyMember } = await supabase
          .from('project_members')
          .select('user_id')
          .eq('project_id', projectId)
          .eq('user_id', existing.id)
          .maybeSingle()
        if (alreadyMember?.user_id) {
          this.notify(`${normalized} is already a member of ${projectName || 'this workspace'}.`)
          return false
        }
      }
      let inviteRow = null
      const { data: inserted, error } = await supabase
        .from('project_invites')
        .insert({ project_id: projectId, email: normalized, invited_by: auth.user.id, status: 'pending' })
        .select('id,token')
        .single()
      if (error) {
        if (error.code === '23505') {
          const { data: prev } = await supabase
            .from('project_invites')
            .select('id,token,status')
            .eq('project_id', projectId)
            .eq('email', normalized)
            .maybeSingle()
          if (prev && prev.status === 'accepted') {
            const { data: refreshed } = await supabase
              .from('project_invites')
              .update({ status: 'pending', invited_by: auth.user.id })
              .eq('id', prev.id)
              .select('id,token')
              .single()
            inviteRow = refreshed || prev
          } else {
            this.notify(`${normalized} is already pending confirmation.`)
            return false
          }
        } else {
          this.notify(dbError('send the invite', error))
          return false
        }
      } else {
        inviteRow = inserted
      }
      if (projectId === this.selected && !this.invites.some((i) => i.email === normalized)) {
        this.invites.push({ id: inviteRow.id, email: normalized })
      }
      const mail = await this.sendInviteNotificationEmail({
        toEmail: normalized,
        projectName: projectName || 'a shared workspace',
        token: inviteRow.token
      })
      if (!mail.ok) {
        this.notify(`Saved pending invite for ${normalized}, but the email could not be delivered: ${mail.reason}`)
        return true
      }
      this.notify(`Invited ${normalized} (pending confirmation). Email sent for them to confirm.`)
      return true
    },

    // ===== Invites (add teammates by Gmail) =====
    async inviteMember(email) {
      return this.inviteToSpecificProject({
        projectId: this.selected,
        projectName: this.project?.name || 'a shared project',
        email
      })
    },

    async removeInvite(id) {
      this.invites = this.invites.filter((i) => i.id !== id)
      if (isDemoMode) return
      await supabase.from('project_invites').delete().eq('id', id)
    },

    // ===== Reusable Team Workspaces (joined workspaces + invitations) =====
    async loadTeamWorkspaces() {
      if (isDemoMode) {
        const stored = loadStoredWorkspaces()
        this.teamWorkspaces = stored || createDefaultDemoWorkspaces()
        if (!stored) saveStoredWorkspaces(this.teamWorkspaces)
        this.workspacesLoaded = true
        return this.teamWorkspaces
      }

      const auth = useAuthStore()
      if (!auth.user) return []

      const workspaces = []
      const seenNames = new Set()

      // 1. Load standalone team workspaces ONLY where the signed-in user is owner or active member
      if (!this.teamWorkspacesTableMissing) {
        try {
          const uid = auth.user.id
          const { data: myActiveMemberships, error: memSelfErr } = await supabase
            .from('team_workspace_members')
            .select('workspace_id')
            .eq('user_id', uid)
            .eq('status', 'active')
          if (memSelfErr && isMissingTableError(memSelfErr)) {
            this.teamWorkspacesTableMissing = true
          } else if (!memSelfErr) {
            const activeWsIds = [...new Set((myActiveMemberships || []).map((m) => m.workspace_id).filter(Boolean))]
            const wsQueries = [
              supabase
                .from('team_workspaces')
                .select('id,name,owner_id,linked_project_id,created_at')
                .eq('owner_id', uid)
                .order('created_at', { ascending: false })
            ]
            if (activeWsIds.length) {
              wsQueries.push(
                supabase
                  .from('team_workspaces')
                  .select('id,name,owner_id,linked_project_id,created_at')
                  .in('id', activeWsIds)
                  .order('created_at', { ascending: false })
              )
            }
            const wsResults = await Promise.all(wsQueries)
            const wsErr = wsResults.find((r) => r.error)?.error || null
            if (wsErr && isMissingTableError(wsErr)) {
              this.teamWorkspacesTableMissing = true
            } else if (!wsErr) {
              const rawWsRows = []
              for (const r of wsResults) {
                if (Array.isArray(r.data)) rawWsRows.push(...r.data)
              }
              const wsRows = filterAuthorizedWorkspaces(rawWsRows, uid, activeWsIds)
              if (wsRows.length) {
                const wsIds = wsRows.map((w) => w.id)
                const { data: memRows } = await supabase
                  .from('team_workspace_members')
                  .select('*')
                  .in('workspace_id', wsIds)
                for (const w of wsRows) {
                  const members = (memRows || [])
                    .filter((m) => m.workspace_id === w.id)
                    .map((m) => ({
                      id: m.user_id || m.id,
                      rowId: m.id,
                      name: m.display_name || m.email,
                      email: m.email,
                      initials: m.display_name ? initialsFor(m.display_name) : initialsForEmail(m.email),
                      color: m.color || colorForUser(m.email),
                      role: m.role || 'member',
                      status: m.status || 'active'
                    }))
                  workspaces.push({
                    id: w.id,
                    name: w.name,
                    ownerId: w.owner_id || null,
                    linkedProjectId: w.linked_project_id || null,
                    source: 'workspace',
                    members
                  })
                  seenNames.add(String(w.name).toLowerCase())
                }
              }
            }
          }
        } catch {
          this.teamWorkspacesTableMissing = true
        }
      }

      // 1b. Merge locally persisted standalone workspaces for this signed-in user if table isn't migrated yet
      const localUserWorkspaces = loadStoredWorkspaces(auth.user.id) || []
      for (const lw of localUserWorkspaces) {
        if (lw?.id && !workspaces.some((w) => w.id === lw.id)) {
          workspaces.push({ ...lw, localFallback: true })
          seenNames.add(String(lw.name || '').toLowerCase())
        }
      }

      // 2. Include all projects the user joined previously as team workspaces
      for (const p of this.projects || []) {
        try {
          const [{ data: pmRows }, { data: invRows }] = await Promise.all([
            supabase.from('project_members').select('user_id,role').eq('project_id', p.id),
            supabase.from('project_invites').select('id,email,status').eq('project_id', p.id)
          ])
          const uids = (pmRows || []).map((m) => m.user_id).filter(Boolean)
          let profMap = {}
          if (uids.length) {
            const { data: profs } = await supabase.from('profiles').select('id,display_name,email,color').in('id', uids)
            for (const pr of profs || []) profMap[pr.id] = pr
          }
          const activeMembers = (pmRows || []).map((m, i) => {
            const prof = profMap[m.user_id] || {}
            const name = prof.display_name || prof.email || `Member ${i + 1}`
            return {
              id: m.user_id,
              name,
              email: prof.email || '',
              initials: initialsFor(name),
              color: prof.color || colorForUser(m.user_id),
              role: m.role || 'member',
              status: 'active'
            }
          })
          const pending = (invRows || [])
            .filter((inv) => inv.email && (!inv.status || inv.status === 'pending') && !activeMembers.some((m) => m.email.toLowerCase() === inv.email.toLowerCase()))
            .map((inv) => ({
              id: null,
              rowId: inv.id,
              name: inv.email,
              email: inv.email,
              initials: initialsForEmail(inv.email),
              color: colorForUser(inv.email),
              role: 'member',
              status: 'invited'
            }))
          const allMembers = [...activeMembers, ...pending]
          if (!allMembers.length) continue
          const existingLinked = workspaces.find((w) => w.linkedProjectId === p.id)
          if (!existingLinked && !seenNames.has(String(p.name).toLowerCase())) {
            workspaces.push({
              id: `proj-${p.id}`,
              name: p.name,
              linkedProjectId: p.id,
              source: 'project',
              members: allMembers
            })
            seenNames.add(String(p.name).toLowerCase())
          }
        } catch {
          // Skip inaccessible project cleanly
        }
      }

      this.teamWorkspaces = workspaces
      this.workspacesLoaded = true
      return this.teamWorkspaces
    },

    async createTeamWorkspace({ name }) {
      const cleanName = String(name || '').trim()
      if (!cleanName) return null
      const auth = useAuthStore()
      const selfEmail = auth.user?.email || 'you@student.utm.my'
      const selfName = auth.displayName || (auth.user?.email ? auth.user.email.split('@')[0] : 'You')
      const selfMember = {
        id: auth.user?.id || 'demo-self',
        name: selfName,
        email: selfEmail,
        initials: initialsFor(selfName),
        color: '#25316D',
        role: 'owner',
        status: 'active'
      }

      if (isDemoMode || this.teamWorkspacesTableMissing) {
        if (!this.workspacesLoaded) await this.loadTeamWorkspaces()
        const ws = {
          id: `ws-${Date.now()}`,
          name: cleanName,
          linkedProjectId: null,
          source: 'workspace',
          localFallback: !isDemoMode,
          members: [selfMember]
        }
        this.teamWorkspaces.unshift(ws)
        const scope = isDemoMode ? '' : auth.user?.id
        saveStoredWorkspaces(
          isDemoMode ? this.teamWorkspaces : this.teamWorkspaces.filter((w) => w.localFallback),
          scope
        )
        this.notify(`Created workspace "${cleanName}".`)
        return ws
      }

      try {
        const { data: inserted, error } = await supabase
          .from('team_workspaces')
          .insert({ name: cleanName, owner_id: auth.user.id })
          .select('id,name')
          .single()
        if (error || !inserted) {
          if (isMissingTableError(error)) {
            this.teamWorkspacesTableMissing = true
            const ws = {
              id: `ws-${Date.now()}`,
              name: cleanName,
              linkedProjectId: null,
              source: 'workspace',
              localFallback: true,
              members: [selfMember]
            }
            this.teamWorkspaces.unshift(ws)
            saveStoredWorkspaces(this.teamWorkspaces.filter((w) => w.localFallback), auth.user?.id)
            this.notify(`Created workspace "${cleanName}" (saved in browser — run migration-workspaces.sql in Supabase to sync across devices).`)
            return ws
          }
          this.notify(dbError('create the workspace'))
          return null
        }
        await supabase.from('team_workspace_members').insert({
          workspace_id: inserted.id,
          user_id: auth.user.id,
          email: selfEmail.toLowerCase(),
          display_name: selfName,
          color: '#25316D',
          role: 'owner',
          status: 'active',
          invited_by: auth.user.id
        })
        const ws = {
          id: inserted.id,
          name: inserted.name,
          ownerId: auth.user.id,
          linkedProjectId: null,
          source: 'workspace',
          members: [selfMember]
        }
        this.teamWorkspaces.unshift(ws)
        this.notify(`Created workspace "${cleanName}".`)
        return ws
      } catch {
        this.notify(dbError('create the workspace'))
        return null
      }
    },

    async inviteToWorkspace({ workspaceId, email, name = '' }) {
      const normalized = normalizeEmail(email)
      if (!normalized) {
        this.notify('Enter a valid email address to invite someone to this workspace.')
        return false
      }
      if (!this.workspacesLoaded) await this.loadTeamWorkspaces()
      const ws = this.teamWorkspaces.find((w) => w.id === workspaceId)
      if (!ws) return false

      if (ws.members.some((m) => String(m.email || '').toLowerCase() === normalized)) {
        this.notify(`${normalized} is already in ${ws.name}.`)
        return false
      }

      const auth = useAuthStore()
      const fallbackName = String(name || '').trim() || normalized.split('@')[0]
      const newMember = {
        id: null,
        name: fallbackName,
        email: normalized,
        initials: initialsFor(fallbackName),
        color: colorForUser(normalized),
        role: 'member',
        status: 'invited'
      }

      if (isDemoMode) {
        ws.members.push(newMember)
        saveStoredWorkspaces(this.teamWorkspaces)
        if (ws.linkedProjectId && ws.linkedProjectId === this.selected) {
          if (!this.invites.some((i) => i.email === normalized)) {
            this.invites.push({ id: `invite-${Date.now()}`, email: normalized })
          }
        }
        this.notify(`Invited ${normalized} to ${ws.name} (${ws.members.length} people).`)
        return true
      }

      // If backed by a joined project row without a team_workspaces row, use project invite flow directly (sends notification email!)
      if (ws.source === 'project' && ws.linkedProjectId) {
        const ok = await this.inviteToSpecificProject({
          projectId: ws.linkedProjectId,
          projectName: ws.name,
          email: normalized
        })
        await this.loadTeamWorkspaces()
        return ok
      }

      try {
        const { data: existingProf } = await supabase
          .from('profiles')
          .select('id,display_name,email,color')
          .eq('email', normalized)
          .maybeSingle()

        // Always start as pending ('invited') until the invited user confirms via email or in-app.
        const status = 'invited'
        const displayName = existingProf?.display_name || fallbackName
        const color = existingProf?.color || newMember.color
        const localToken = `ws-local-${ws.id}::${encodeURIComponent(normalized)}`

        if (ws.localFallback || this.teamWorkspacesTableMissing) {
          ws.members.push({
            id: existingProf?.id || `local-${Date.now()}`,
            rowId: `local-${Date.now()}`,
            name: displayName,
            email: normalized,
            initials: initialsFor(displayName),
            color,
            role: 'member',
            status
          })
          saveStoredWorkspaces(this.teamWorkspaces.filter((w) => w.localFallback), auth.user?.id)
          const mail = await this.sendInviteNotificationEmail({
            toEmail: normalized,
            projectName: ws.name,
            token: localToken
          })
          this.notify(
            mail.ok
              ? `Invited ${displayName} to ${ws.name} (pending confirmation). Email sent for them to confirm.`
              : `Saved pending invite for ${displayName} in ${ws.name}, but email delivery failed: ${mail.reason}`
          )
          return true
        }

        const { data: row, error } = await supabase
          .from('team_workspace_members')
          .insert({
            workspace_id: ws.id,
            user_id: existingProf?.id || null,
            email: normalized,
            display_name: displayName,
            color,
            role: 'member',
            status,
            invited_by: auth.user.id
          })
          .select('id')
          .single()
        if (error) {
          if (isMissingTableError(error)) {
            this.teamWorkspacesTableMissing = true
            ws.localFallback = true
            ws.members.push({
              id: existingProf?.id || `local-${Date.now()}`,
              rowId: `local-${Date.now()}`,
              name: displayName,
              email: normalized,
              initials: initialsFor(displayName),
              color,
              role: 'member',
              status
            })
            saveStoredWorkspaces(this.teamWorkspaces.filter((w) => w.localFallback), auth.user?.id)
            const mail = await this.sendInviteNotificationEmail({
              toEmail: normalized,
              projectName: ws.name,
              token: localToken
            })
            this.notify(
              mail.ok
                ? `Invited ${displayName} to ${ws.name} (pending confirmation). Email sent for them to confirm.`
                : `Saved pending invite for ${displayName} in ${ws.name}, but email delivery failed: ${mail.reason}`
            )
            return true
          }
          this.notify(dbError('invite person to workspace'))
          return false
        }
        ws.members.push({
          id: existingProf?.id || row.id,
          rowId: row.id,
          name: displayName,
          email: normalized,
          initials: initialsFor(displayName),
          color,
          role: 'member',
          status
        })
        const mail = await this.sendInviteNotificationEmail({
          toEmail: normalized,
          projectName: ws.name,
          token: `ws-member-${row.id}`
        })
        this.notify(
          mail.ok
            ? `Invited ${displayName} to ${ws.name} (pending confirmation). Email sent for them to confirm.`
            : `Saved pending invite for ${displayName} in ${ws.name}, but email delivery failed: ${mail.reason}`
        )
        return true
      } catch {
        this.notify(dbError('invite person to workspace'))
        return false
      }
    },

    async acceptWorkspaceInvite(token) {
      const raw = String(token || '').trim()
      const auth = useAuthStore()
      const myEmail = String(auth.user?.email || '').trim().toLowerCase()

      if (raw.startsWith('ws-member-')) {
        const memberRowId = raw.slice('ws-member-'.length)
        const { error: rpcErr } = await supabase.rpc('accept_workspace_invite', { invite_member_id: memberRowId })
        if (rpcErr) {
          // Fallback if migration-workspaces.sql RPC isn't deployed yet
          const { data: row, error: fetchErr } = await supabase
            .from('team_workspace_members')
            .select('id,workspace_id,email,display_name,status')
            .eq('id', memberRowId)
            .maybeSingle()
          if (fetchErr || !row) {
            throw new Error(rpcErr.message || 'This workspace invitation is invalid or has already been removed.')
          }
          if (myEmail && String(row.email || '').toLowerCase() !== myEmail) {
            throw new Error(`This invitation was sent to ${row.email} — sign in with that email to confirm it.`)
          }
          const { error: updErr } = await supabase
            .from('team_workspace_members')
            .update({
              status: 'active',
              user_id: auth.user?.id || null,
              display_name: auth.displayName || row.display_name || row.email
            })
            .eq('id', memberRowId)
          if (updErr) throw new Error(updErr.message || 'Could not confirm workspace membership.')
        }
        await this.loadTeamWorkspaces()
        this.notify('Confirmed workspace membership!')
        return true
      }

      if (raw.startsWith('ws-local-')) {
        const rest = raw.slice('ws-local-'.length)
        const sepIdx = rest.indexOf('::')
        const wsId = sepIdx > -1 ? rest.slice(0, sepIdx) : ''
        const invitedEmail = sepIdx > -1 ? decodeURIComponent(rest.slice(sepIdx + 2)).toLowerCase() : ''
        if (!isDemoMode && myEmail && invitedEmail && invitedEmail !== myEmail) {
          throw new Error(`This invitation was sent to ${invitedEmail} — sign in with that email to confirm it.`)
        }
        if (!this.workspacesLoaded) await this.loadTeamWorkspaces()
        const ws = this.teamWorkspaces.find((w) => w.id === wsId)
        if (ws) {
          const target = ws.members.find((m) => String(m.email || '').toLowerCase() === invitedEmail)
          if (target) {
            target.status = 'active'
            if (auth.user?.id) target.id = auth.user.id
            if (auth.displayName) {
              target.name = auth.displayName
              target.initials = initialsFor(auth.displayName)
            }
          }
          saveStoredWorkspaces(
            isDemoMode ? this.teamWorkspaces : this.teamWorkspaces.filter((w) => w.localFallback),
            isDemoMode ? '' : auth.user?.id
          )
          this.notify(`Confirmed! You joined ${ws.name}.`)
        }
        return true
      }

      await this.loadWorkspace()
      return true
    },

    async confirmMyWorkspaceInvite({ workspaceId, member }) {
      const auth = useAuthStore()
      const myEmail = String(auth.user?.email || '').trim().toLowerCase()
      const targetEmail = String(member?.email || '').trim().toLowerCase()
      if (!isDemoMode && (!myEmail || myEmail !== targetEmail)) {
        this.notify('Only the invited user can confirm this invitation.')
        return false
      }
      const ws = this.teamWorkspaces.find((w) => w.id === workspaceId)
      if (!ws) return false
      try {
        if (ws.source === 'project' && ws.linkedProjectId && !isDemoMode) {
          const { data: inv } = await supabase
            .from('project_invites')
            .select('token')
            .eq('project_id', ws.linkedProjectId)
            .eq('email', targetEmail)
            .maybeSingle()
          if (inv?.token) {
            const { error } = await supabase.rpc('accept_invite_by_token', { invite_token: inv.token })
            if (error) throw error
            await this.loadWorkspace()
            this.notify(`Confirmed! You joined ${ws.name}.`)
            return true
          }
        }
        const token = ws.localFallback || isDemoMode || !member?.rowId || this.teamWorkspacesTableMissing
          ? `ws-local-${ws.id}::${encodeURIComponent(targetEmail)}`
          : `ws-member-${member.rowId}`
        return await this.acceptWorkspaceInvite(token)
      } catch (err) {
        this.notify(err?.message || 'Could not confirm your invitation.')
        return false
      }
    },

    async removeWorkspaceMember({ workspaceId, memberKey }) {
      const ws = this.teamWorkspaces.find((w) => w.id === workspaceId)
      if (!ws) return false
      const target = ws.members.find((m) => m.email === memberKey || m.id === memberKey || m.rowId === memberKey)
      if (!target || target.role === 'owner') return false
      ws.members = ws.members.filter((m) => m !== target)
      // Keep task distribution in sync: the roster there is project members +
      // project invites, so drop this person's pending invite for the linked project.
      const targetEmail = String(target.email || '').toLowerCase()
      if (ws.linkedProjectId && targetEmail) {
        const invite = this.invites.find((i) => String(i.email || '').toLowerCase() === targetEmail)
        if (invite) {
          this.invites = this.invites.filter((i) => i !== invite)
          if (!isDemoMode && invite.id && !String(invite.id).startsWith('invite-')) {
            await supabase.from('project_invites').delete().eq('id', invite.id)
          }
        }
        // Reassign tasks that were still assigned to the removed member
        const targetName = String(target.name || '')
        for (const t of this.tasks) {
          if (t.project === ws.linkedProjectId && (t.owner === targetName || (targetEmail && String(t.owner || '').toLowerCase() === targetEmail))) {
            t.owner = 'Unassigned'
            if (!isDemoMode && t.id) {
              await supabase.from('tasks').update({ assignee_id: null }).eq('id', t.id)
            }
          }
        }
        if (this.selected === ws.linkedProjectId) {
          this.distributedTasks = this.distributedTasks.map((t) =>
            (t.owner === targetName || (targetEmail && String(t.owner || '').toLowerCase() === targetEmail))
              ? { ...t, owner: 'Unassigned' }
              : t
          )
        }
      }
      if (isDemoMode) {
        saveStoredWorkspaces(this.teamWorkspaces)
        return true
      }
      if (ws.localFallback || this.teamWorkspacesTableMissing) {
        const auth = useAuthStore()
        saveStoredWorkspaces(this.teamWorkspaces.filter((w) => w.localFallback), auth.user?.id)
        return true
      }
      if (ws.source === 'workspace' && target.rowId) {
        await supabase.from('team_workspace_members').delete().eq('id', target.rowId)
      } else if (ws.source === 'project' && target.status === 'invited' && target.rowId) {
        await supabase.from('project_invites').delete().eq('id', target.rowId)
      }
      return true
    },

    async deleteTeamWorkspace(workspaceId) {
      const ws = this.teamWorkspaces.find((w) => w.id === workspaceId)
      if (!ws) return false
      if (ws.source === 'project') {
        this.notify('Project-linked teams can be deleted from the project menu.')
        return false
      }
      const auth = useAuthStore()
      if (isDemoMode) {
        this.teamWorkspaces = this.teamWorkspaces.filter((w) => w.id !== workspaceId)
        saveStoredWorkspaces(this.teamWorkspaces)
        this.notify(`Deleted team "${ws.name}".`)
        return true
      }
      if (ws.localFallback || this.teamWorkspacesTableMissing) {
        this.teamWorkspaces = this.teamWorkspaces.filter((w) => w.id !== workspaceId)
        saveStoredWorkspaces(this.teamWorkspaces.filter((w) => w.localFallback), auth.user?.id)
        this.notify(`Deleted team "${ws.name}".`)
        return true
      }
      if (ws.ownerId && auth.user?.id && ws.ownerId !== auth.user.id) {
        this.notify(`Only the team owner can delete "${ws.name}".`)
        return false
      }
      const { error } = await supabase.from('team_workspaces').delete().eq('id', ws.id)
      if (error) {
        if (isMissingTableError(error)) {
          this.teamWorkspacesTableMissing = true
          this.teamWorkspaces = this.teamWorkspaces.filter((w) => w.id !== workspaceId)
          saveStoredWorkspaces(this.teamWorkspaces.filter((w) => w.localFallback), auth.user?.id)
          this.notify(`Deleted team "${ws.name}".`)
          return true
        }
        this.notify(dbError('delete the team', error))
        return false
      }
      this.teamWorkspaces = this.teamWorkspaces.filter((w) => w.id !== workspaceId)
      this.notify(`Deleted team "${ws.name}".`)
      return true
    },

    setTeamSize(count) {
      const n = Math.max(1, Math.min(12, Number(count) || 4))
      this.teamSize = n
      if (isDemoMode) this.members = buildMembers(n)
    },
    saveContributionSetup({ fileName = '', fileSize = 0, fileMimeType = '', fileBase64 = '', content = '', teamSize = 4, assignedMembers = [], enterSpace = false }) {
      if (!String(content).trim() && !fileBase64) return false
      this.contributionDoc = { fileName, fileSize, fileMimeType, fileBase64, content }
      this.setTeamSize(teamSize)
      if (Array.isArray(assignedMembers) && assignedMembers.length) {
        this.members = assignedMembers.map((m, idx) => ({
          id: m.id || null,
          name: m.name || m.email || `Member ${idx + 1}`,
          initials: m.initials || (m.email ? initialsForEmail(m.email) : initialsFor(m.name)),
          color: m.color || EXTRA_COLORS[idx % EXTRA_COLORS.length],
          email: m.email || '',
          role: m.role || 'member'
        }))
      }
      this.analysisMessages = []
      this.distributedTasks = []
      this.analysisSummary = ''
      this.analysisInteractionId = null
      if (enterSpace) {
        if (this.project) this.project.onboarded = true
        this.overviewStage = 'dashboard'
        this.overviewStages[this.selected] = 'dashboard'
      } else {
        this.overviewStage = 'analysis'
        this.overviewStages[this.selected] = 'analysis'
        this.notify(`Starting AI analysis for ${this.teamSize} ${this.teamSize === 1 ? 'person' : 'people'}.`)
      }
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
      const projectEvents = calendar.events.filter((e) => e.project === this.selected && !e.id.startsWith('ai-task-'))
      // Tasks with an explicit AI/user allocation keep that exact time window;
      // the rest get planner-suggested free slots as before.
      const allocated = []
      const unallocated = []
      for (const t of mapped) {
        const source = this.distributedTasks.find((d) => d.title === t.title && d.owner === t.owner)
        if (source && hasValidAllocation(source)) {
          allocated.push({
            id: `ai-task-${this.selected}-${t.id}`,
            project: this.selected,
            title: t.title,
            date: t.due,
            start: formatTime(parseTime(source.allocatedStart)),
            end: formatTime(parseTime(source.allocatedEnd)),
            kind: 'personal',
            location: '',
            note: `AI-allocated · ${t.owner} · ${t.effort || '2h'}`
          })
        } else {
          unallocated.push(t)
        }
      }
      const planned = planTaskEvents({
        tasks: unallocated,
        projectId: this.selected,
        events: [...projectEvents, ...allocated.map(({ id, ...e }) => ({ ...e }))],
        today: this.today
      })
      const plannedWithIds = planned.map((e, i) => ({ ...e, id: `ai-task-${this.selected}-${unallocated[i]?.id ?? i}` }))
      await calendar.addPlannedTaskEvents({ project: this.selected, events: [...allocated, ...plannedWithIds] })
      this.notify(`Saved ${mapped.length} distributed tasks with ${allocated.length + planned.length} scheduled work blocks.`)
    },
    leaveDemoWorkspace() { this.assistantOpen = false },
    resetNotice() {
      this.notice = ''
    }
  }
})
