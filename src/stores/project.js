import { clock } from './clock.js'
import { daysBetween, isDateOnly } from '../utils/dateTime.js'
import { demoDay } from './demoDates.js'
import { defineStore } from 'pinia'
import { progress, overdue, mascotState } from './metrics.js'
import { useCalendarStore } from './calendar.js'
import { useAvailabilityStore } from './availability.js'
import { planTaskEvents } from './planner.js'
import { hasValidAllocation, parseTime, formatTime, suggestMissingAllocations } from './allocation.js'
import { supabase, isDemoMode, writeWithColumnFallback } from '../services/supabase.js'
import { analyzeDocumentForTasks } from '../services/ilmuService.js'
import { preferredTimeZone } from '../utils/dateTime.js'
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
import { getWorkspacePermissions, isWorkspacePendingStatus } from './workspacePermissions.js'
import {
  LEAVE_REQUEST_STATUS,
  canCreateProjectInWorkspace,
  canReviewLeaveRequest,
  canWithdrawLeaveRequest,
  groupProjectsByWorkspace,
  inspectWorkspaceProjectAssociations,
  partitionWorkspaceParticipants,
  projectsForWorkspace,
  validateLeaveRequestSubmission
} from './workspaceHierarchy.js'
import { applyTargetRevision, buildPlanningHistoryEntry, parseEffortHours } from '../utils/taskPlanning.js'
import {
  findEventsForTask,
  resolveMember,
  isValidSlotTime,
  reconcileProposedSessions,
  detectMemberScheduleConflicts,
  normalizeTitleKey,
  computeNonOverlappingMinutes,
  computePlannedCompletionFromSessions
} from '../utils/taskCalendarSync.js'

const WS_LINKS_PREFIX = 'synkita-ws-project-links:'
const LEAVE_REQ_PREFIX = 'synkita-ws-leave-requests:'
const ANALYSIS_CTX_PREFIX = 'synkita:analysis-ctx:'
const MAX_PERSISTED_BASE64_CHARS = 350_000

function emptyContributionDoc() {
  return { fileName: '', fileSize: 0, fileMimeType: '', fileBase64: '', content: '' }
}

export function computeDocumentFingerprint(doc = {}) {
  const fileName = String(doc?.fileName || '').trim()
  const fileSize = Number(doc?.fileSize || 0)
  const content = String(doc?.content || '').trim()
  const b64Len = String(doc?.fileBase64 || '').length
  if (!fileName && !content && !b64Len) return ''
  return `${fileName}|${fileSize}|${content.length}|${b64Len}|${content.slice(0, 80)}|${content.slice(-80)}`
}

function analysisCtxStorageKey(scope, projectId) {
  return `${ANALYSIS_CTX_PREFIX}${scope || 'demo'}:${projectId}`
}

function readAnalysisContext(scope, projectId) {
  if (!projectId) return null
  try {
    const raw = globalThis.localStorage?.getItem(analysisCtxStorageKey(scope, projectId))
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function writeAnalysisContext(scope, projectId, ctx) {
  if (!projectId || !ctx) return
  try {
    const doc = ctx.contributionDoc || emptyContributionDoc()
    // Keep extracted text and metadata persisted across refreshes; only omit huge raw binary blobs
    // when they would exceed browser storage quotas.
    const persistDoc = {
      fileName: doc.fileName || '',
      fileSize: Number(doc.fileSize || 0),
      fileMimeType: doc.fileMimeType || '',
      content: String(doc.content || '').slice(0, 40000),
      fileBase64: String(doc.fileBase64 || '').length <= MAX_PERSISTED_BASE64_CHARS ? (doc.fileBase64 || '') : ''
    }
    const payload = {
      version: 2,
      projectId,
      teamSize: Number(ctx.teamSize || 1),
      contributionDoc: persistDoc,
      extractedFacts: ctx.extractedFacts || null,
      distributedTasks: Array.isArray(ctx.distributedTasks) ? ctx.distributedTasks : [],
      analysisSummary: String(ctx.analysisSummary || ''),
      analysisMessages: Array.isArray(ctx.analysisMessages) ? ctx.analysisMessages.slice(-20) : [],
      analysisInteractionId: ctx.analysisInteractionId || null,
      planValidation: ctx.planValidation || null,
      analyzedDocFingerprint: String(ctx.analyzedDocFingerprint || ''),
      analysisStatus: ctx.analysisStatus === 'analyzing' ? 'idle' : (ctx.analysisStatus || 'idle'),
      analysisError: String(ctx.analysisError || '')
    }
    globalThis.localStorage?.setItem(analysisCtxStorageKey(scope, projectId), JSON.stringify(payload))
  } catch {
    // Ignore storage quota errors safely
  }
}

function readScopedJson(prefix, scope) {
  try {
    const raw = globalThis.localStorage?.getItem(`${prefix}${scope || 'demo'}`)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function writeScopedJson(prefix, scope, value) {
  try {
    globalThis.localStorage?.setItem(`${prefix}${scope || 'demo'}`, JSON.stringify(value))
  } catch {
    // Storage may be unavailable
  }
}

function isMissingColumnError(error) {
  if (!error) return false
  const code = String(error.code || '')
  const msg = String(error.message || '').toLowerCase()
  return code === '42703' || code === 'PGRST204' || msg.includes('column') && (msg.includes('does not exist') || msg.includes('schema cache'))
}

const PROJECT_CACHE_TTL_MS = 15_000
const TEAM_WORKSPACES_TTL_MS = 30_000
const PROJECTS_FRESH_TTL_MS = 10_000
let _inFlightTeamWorkspaces = null
let _inFlightWorkspaceMembers = {}
let _inFlightLoadWorkspace = null
let _inFlightLoadWorkspaceUid = ''
let _inFlightLoadProjects = null
let _inFlightLoadProjectsUid = ''
let _projectsLoadedFor = ''
let _projectsLoadedAt = 0
let _realtimeDebounceTimers = {}
const _workspaceRealtimeChannels = new Map()
const _notifiedAcceptKeys = new Set()
const _inFlightDocumentAnalysis = new Map()
const _taskMutationSeq = new Map()
const _pendingTaskMutations = new Set()
let _tasksIncludePlanning = true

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

// Classifies a Supabase/PostgREST error into a user-appropriate message.
// Never blames the connection for permission, validation, or schema issues.
function classifyDbError(action, error) {
  const message = String(error?.message || error?.details || error?.hint || '')
  const code = String(error?.code || '')
  // Row-level security / privilege rejection (Postgres 42501, PostgREST 42501 or
  // 'new row violates row-level security policy')
  if (code === '42501' || /row-level security|permission denied|violates row-level/i.test(message)) {
    return 'You do not have permission to update this task. Only workspace members can move shared tasks.'
  }
  // Foreign key / check constraint violations (invalid status value etc.)
  if (code === '23503' || /foreign key/i.test(message)) {
    return 'This task references a member or project that no longer exists. Refresh and try again.'
  }
  if (code === '23514' || /check constraint|invalid input value/i.test(message)) {
    return 'That status is not a valid task status. Refresh the board and try again.'
  }
  // Missing column (schema drift)
  if (/could not find the|does not exist|schema cache/i.test(message)) {
    return 'Your app version is out of sync with the database. Refresh the page to load the latest version.'
  }
  // JWT / session problems
  if (/JWT|session expired|not authenticated/i.test(message)) {
    return 'Your session expired. Sign in again to update shared tasks.'
  }
  // Genuine network failure
  if (error instanceof TypeError || /fetch|network|Failed to fetch/i.test(message)) {
    return `Could not ${action} in the shared workspace. Check your connection and try again.`
  }
  return `Could not ${action} in the shared workspace${message ? `: ${message}` : '. Check your connection and try again.'}`
}

function dbError(action, error) {
  return classifyDbError(action, error)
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
    contributionDoc: emptyContributionDoc(),
    extractedFacts: null,
    planValidation: null,
    analysisStatus: 'idle',
    analysisError: '',
    analyzedDocFingerprint: '',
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
    workspaceProjectLinks: {},
    leaveRequests: [],
    leaveRequestsTableMissing: false,
    replanProposalsByProject: {},
    lastReplanFingerprintByProject: {},
    replanLoading: false,
    workspacesLoaded: false,
    workspacesLoadedAt: 0,
    workspacesLoadedFor: '',
    loadingWorkspaces: false,
    loadingWorkspaceMemberIds: {},
    teamWorkspacesTableMissing: false,
    loadingShared: false,
    switchingProject: false,
    projectLoadSeq: 0,
    projectCache: {},
    profileCache: {},
    realtimeProjectId: '',
    sharedLoadedFor: '',
    realtimeChannel: null,
    notice: '',
    noticeKind: 'success',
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
    workspaceHierarchy: (s) => groupProjectsByWorkspace(s.teamWorkspaces, s.projects),
    pendingLeaveRequestsFor: (s) => (workspaceId) =>
      (s.leaveRequests || []).filter((r) => r.workspaceId === workspaceId && r.status === LEAVE_REQUEST_STATUS.PENDING),
    activeReplanProposal: (s) => s.replanProposalsByProject[s.selected] || null,
    matchingWorkspacesForSize: (s) => (size) => {
      const target = Number(size) || 0
      if (target < 1) return []
      return (s.teamWorkspaces || []).filter((w) => Array.isArray(w.members) && w.members.length === target)
    }
  },
  actions: {
    // ===== Per-project onboarding & analysis context (isolated per project) =====
    currentStorageScope() {
      if (isDemoMode) return 'demo'
      return useAuthStore().user?.id || ''
    },
    documentFingerprint() {
      return computeDocumentFingerprint(this.contributionDoc)
    },
    captureContext() {
      return JSON.parse(JSON.stringify({
        teamSize: this.teamSize,
        members: this.members,
        contributionDoc: this.contributionDoc,
        extractedFacts: this.extractedFacts,
        planValidation: this.planValidation,
        analysisStatus: this.analysisStatus,
        analysisError: this.analysisError,
        analyzedDocFingerprint: this.analyzedDocFingerprint,
        analysisMessages: this.analysisMessages,
        distributedTasks: this.distributedTasks,
        analysisSummary: this.analysisSummary,
        analysisInteractionId: this.analysisInteractionId
      }))
    },
    persistProjectAnalysisContext(projectId = this.selected) {
      if (!projectId) return
      const ctx = this.contexts[projectId] && projectId !== this.selected
        ? this.contexts[projectId]
        : this.captureContext()
      this.contexts[projectId] = ctx
      writeAnalysisContext(this.currentStorageScope(), projectId, ctx)
    },
    restoreProjectAnalysisContext(projectId) {
      if (!projectId) return
      const inMem = this.contexts[projectId]
      const persisted = !inMem ? readAnalysisContext(this.currentStorageScope(), projectId) : null
      const source = inMem || persisted
      if (source) {
        this.contributionDoc = source.contributionDoc ? { ...emptyContributionDoc(), ...source.contributionDoc } : emptyContributionDoc()
        this.extractedFacts = source.extractedFacts || null
        this.planValidation = source.planValidation || null
        this.analysisStatus = source.analysisStatus || 'idle'
        this.analysisError = source.analysisError || ''
        this.analyzedDocFingerprint = source.analyzedDocFingerprint || ''
        this.analysisMessages = Array.isArray(source.analysisMessages) ? source.analysisMessages : []
        this.distributedTasks = Array.isArray(source.distributedTasks) ? source.distributedTasks : []
        this.analysisSummary = source.analysisSummary || ''
        this.analysisInteractionId = source.analysisInteractionId || null
        if (isDemoMode) {
          if (typeof source.teamSize === 'number') this.teamSize = source.teamSize
          if (Array.isArray(source.members)) this.members = source.members
        }
        this.contexts[projectId] = this.captureContext()
      } else {
        this.contributionDoc = emptyContributionDoc()
        this.extractedFacts = null
        this.planValidation = null
        this.analysisStatus = 'idle'
        this.analysisError = ''
        this.analyzedDocFingerprint = ''
        this.analysisMessages = []
        this.distributedTasks = []
        this.analysisSummary = ''
        this.analysisInteractionId = null
        if (isDemoMode) {
          this.teamSize = 1
          this.members = []
        }
      }
    },
    switchContext(previous) {
      if (previous) {
        this.contexts[previous] = this.captureContext()
        writeAnalysisContext(this.currentStorageScope(), previous, this.contexts[previous])
      }
      this.restoreProjectAnalysisContext(this.selected)
      this.overviewStage = this.overviewStages[this.selected] || (this.project?.onboarded ? 'dashboard' : 'setup')
    },
    setOverviewStage(stage) {
      this.overviewStage = stage
      this.overviewStages[this.selected] = stage
    },
    notify(message) {
      this.notice = message
      this.noticeKind = 'success'
    },
    // Failure notifications render with an error icon/colour instead of the
    // green success checkmark.
    notifyError(message) {
      this.notice = message
      this.noticeKind = 'error'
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
      this.unsubscribeWorkspaceRealtime()
      _notifiedAcceptKeys.clear()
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
      this.contributionDoc = emptyContributionDoc()
      this.extractedFacts = null
      this.planValidation = null
      this.analysisStatus = 'idle'
      this.analysisError = ''
      this.analyzedDocFingerprint = ''
      this.analysisMessages = []
      this.distributedTasks = []
      this.analysisSummary = ''
      this.analysisInteractionId = null
      _inFlightDocumentAnalysis.clear()
      this.teamWorkspaces = []
      this.workspaceProjectLinks = {}
      this.leaveRequests = []
      this.replanProposalsByProject = {}
      this.lastReplanFingerprintByProject = {}
      this.replanLoading = false
      this.workspacesLoaded = false
      this.workspacesLoadedAt = 0
      this.workspacesLoadedFor = ''
      this.loadingWorkspaces = false
      this.loadingWorkspaceMemberIds = {}
      this.switchingProject = false
      this.projectLoadSeq += 1
      this.projectCache = {}
      this.profileCache = {}
      this.realtimeProjectId = ''
      _inFlightTeamWorkspaces = null
      _inFlightWorkspaceMembers = {}
      _inFlightLoadWorkspace = null
      _inFlightLoadWorkspaceUid = ''
      _inFlightLoadProjects = null
      _inFlightLoadProjectsUid = ''
      _projectsLoadedFor = ''
      _projectsLoadedAt = 0
      _taskMutationSeq.clear()
      _pendingTaskMutations.clear()
      this.sharedLoadedFor = ''
      this.notifications = []
      this.assistantOpen = false
      this.displayName = ''

      useCalendarStore().resetForSession()
      const [{ useAvailabilityStore }, { useMeetingsStore }, { useAskSyncyStore }, { useProductivityPreferencesStore }] = await Promise.all([
        import('./availability.js'),
        import('./meetings.js'),
        import('./askSyncy.js'),
        import('./productivityPreferences.js')
      ])
      useAvailabilityStore().resetForSession()
      useMeetingsStore().resetForSession()
      useAskSyncyStore().resetForSession()
      useProductivityPreferencesStore().resetForSession()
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

    async loadWorkspace({ force = false } = {}) {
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
      if (force) {
        _projectsLoadedAt = 0
        this.workspacesLoaded = false
        this.workspacesLoadedAt = 0
      }
      // Deduplicate concurrent workspace initialisations (e.g., Login -> App watcher).
      if (!force && _inFlightLoadWorkspace && _inFlightLoadWorkspaceUid === uid) {
        return _inFlightLoadWorkspace
      }
      // Never retain in-memory data when switching between accounts in the same browser.
      if (this.sharedLoadedFor && this.sharedLoadedFor !== uid) {
        await this.clearSessionState({ clearStorage: true })
      }
      this.loadingShared = true
      const run = (async () => {
        let loadedSelected = false
        try {
          // Reuse freshly fetched project list (e.g., fetched milliseconds ago during sign-in)
          // to eliminate duplicate Supabase queries on login-to-dashboard handoff.
          const projectsFresh =
            _projectsLoadedFor === uid &&
            Date.now() - _projectsLoadedAt < PROJECTS_FRESH_TTL_MS &&
            this.projects.length > 0
          if (!projectsFresh) {
            await this.loadProjects()
          }
          if ((auth.user?.id || '') !== uid) return

          // Start team workspaces fetch CONCURRENTLY with active project hydration instead of waiting sequentially.
          const teamWorkspacesPromise = this.loadTeamWorkspaces().catch(() => [])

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
      this.unsubscribeWorkspaceRealtime()
      _notifiedAcceptKeys.clear()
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
          await teamWorkspacesPromise
          if ((auth.user?.id || '') === uid) {
            this.sharedLoadedFor = uid
          }
        } finally {
          this.loadingShared = false
          if (_inFlightLoadWorkspace === run) {
            _inFlightLoadWorkspace = null
            _inFlightLoadWorkspaceUid = ''
          }
        }
        if (this.selected && loadedSelected) this.subscribeRealtime()
      })()
      _inFlightLoadWorkspace = run
      _inFlightLoadWorkspaceUid = uid
      return run
    },

    async loadProjects() {
      const auth = useAuthStore()
      const uid = auth.user?.id || ''
      if (!uid) {
        this.projects = []
        return
      }
      if (_inFlightLoadProjects && _inFlightLoadProjectsUid === uid) {
        return _inFlightLoadProjects
      }
      const run = (async () => {
        try {
          const fullCols = 'id,name,course,due_date,budget,status,owner_id,workspace_id'
          const fallbackCols = 'id,name,course,due_date,budget,status,owner_id'
          const minimalCols = 'id,name,course,due_date,budget,owner_id'
          // Run project_members lookup AND owned projects fetch concurrently (saves 1 full network RTT).
          let [memberRes, ownedRes] = await Promise.all([
            supabase.from('project_members').select('project_id,role').eq('user_id', uid),
            supabase.from('projects').select(fullCols).eq('owner_id', uid)
          ])
          if (memberRes.error) {
            this.notify(dbError('load projects', memberRes.error))
            return
          }
          let cols = fullCols
          if (ownedRes.error && isMissingColumnError(ownedRes.error)) {
            cols = /status/i.test(ownedRes.error.message || '') ? minimalCols : fallbackCols
            ownedRes = await supabase.from('projects').select(cols).eq('owner_id', uid)
            if (ownedRes.error && cols === fallbackCols && /status/i.test(ownedRes.error.message || '')) {
              cols = minimalCols
              ownedRes = await supabase.from('projects').select(cols).eq('owner_id', uid)
            }
          }
          if (ownedRes.error) {
            this.notify(dbError('load projects', ownedRes.error))
            return
          }

          const acceptedIds = new Set((memberRes.data || []).map((m) => m.project_id).filter(Boolean))
          const ownedList = Array.isArray(ownedRes.data) ? ownedRes.data : []
          const ownedIds = new Set(ownedList.map((p) => p.id))
          const extraJoinedIds = [...acceptedIds].filter((id) => !ownedIds.has(id))

          const merged = [...ownedList]
          if (extraJoinedIds.length) {
            let joinedRes = await supabase.from('projects').select(cols).in('id', extraJoinedIds)
            if (joinedRes.error && cols !== minimalCols && isMissingColumnError(joinedRes.error)) {
              joinedRes = await supabase.from('projects').select(minimalCols).in('id', extraJoinedIds)
            }
            if (joinedRes.error) {
              this.notify(dbError('load projects', joinedRes.error))
              return
            }
            if (Array.isArray(joinedRes.data)) merged.push(...joinedRes.data)
          }

          if ((auth.user?.id || '') !== uid) return
          const authorized = filterAuthorizedProjects(merged, uid, acceptedIds)
          const localLinks = readScopedJson(WS_LINKS_PREFIX, uid) || {}
          this.workspaceProjectLinks = localLinks
          const statusMap = { todo: 'To do', in_progress: 'In progress', review: 'Review', done: 'Done' }
          this.projects = authorized.map((p) => ({
            id: p.id,
            ownerId: p.owner_id || null,
            workspaceId: p.workspace_id || localLinks[p.id] || null,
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
          _projectsLoadedFor = uid
          _projectsLoadedAt = Date.now()
        } finally {
          if (_inFlightLoadProjects === run) {
            _inFlightLoadProjects = null
            _inFlightLoadProjectsUid = ''
          }
        }
      })()
      _inFlightLoadProjects = run
      _inFlightLoadProjectsUid = uid
      return run
    },

    invalidateProjectCache(projectId = '') {
      if (!projectId) {
        this.projectCache = {}
        return
      }
      if (this.projectCache[projectId]) {
        const next = { ...this.projectCache }
        delete next[projectId]
        this.projectCache = next
      }
    },

    async hydrateFromProjectCache(projectId, entry) {
      if (!entry || entry.projectId !== projectId) return false
      this.members = entry.members.map((m) => ({ ...m }))
      this.invites = entry.invites.map((i) => ({ ...i }))
      this.tasks = entry.tasks.map((t) => ({ ...t }))
      this.expenses = entry.expenses.map((e) => ({ ...e }))
      const calendar = useCalendarStore()
      calendar.replaceCachedEvents(entry.calendarEvents)
      const [{ useAvailabilityStore }, { useMeetingsStore }] = await Promise.all([
        import('./availability.js'),
        import('./meetings.js')
      ])
      useAvailabilityStore().rows = entry.availabilityRows.map((r) => ({ ...r }))
      const meetingsStore = useMeetingsStore()
      meetingsStore.meetings = entry.meetings.map((m) => ({ ...m }))
      meetingsStore.responses = entry.meetingResponses.map((r) => ({ ...r }))
      return true
    },

    async loadProjectData(projectId, { seq = null, background = false } = {}) {
      const auth = useAuthStore()
      const uid = auth.user?.id || ''
      if (!uid || !projectId) return false
      const requestSeq = seq ?? ++this.projectLoadSeq
      const isStale = () => requestSeq !== this.projectLoadSeq || this.selected !== projectId || (auth.user?.id || '') !== uid
      const targetProject = this.projects.find((p) => p.id === projectId) || null

      // Parallelize ALL project-scoped queries into a single network batch instead of 6 sequential waterfalls.
      const [
        membersRes,
        tasksRes,
        expensesRes,
        invitesRes,
        eventsRes,
        availabilityRes,
        meetingsRes,
        responsesRes,
        availabilityMod,
        meetingsMod
      ] = await Promise.all([
        supabase.from('project_members').select('user_id,role').eq('project_id', projectId),
        supabase.from('tasks').select('*').eq('project_id', projectId).order('created_at', { ascending: true }),
        supabase.from('expenses').select('*').eq('project_id', projectId).order('spent_on'),
        supabase.from('project_invites').select('id,email,status').eq('project_id', projectId),
        supabase.from('calendar_events').select('*').eq('project_id', projectId).order('date'),
        supabase.from('availability').select('*').eq('project_id', projectId).order('date'),
        supabase.from('meetings').select('*').eq('project_id', projectId).order('date'),
        supabase.from('meeting_responses').select('*, meetings!inner(project_id)').eq('meetings.project_id', projectId),
        import('./availability.js'),
        import('./meetings.js')
      ])

      if (isStale()) return false
      if (membersRes.error) {
        if (!background) this.notify(dbError('load the team', membersRes.error))
        return false
      }
      // Defense-in-depth: refuse to load any project where the signed-in user is
      // neither an accepted project member nor the project owner.
      if (!hasProjectMembership(membersRes.data, uid, targetProject?.ownerId)) {
        this.invalidateProjectCache(projectId)
        this.unsubscribeRealtime()
      this.unsubscribeWorkspaceRealtime()
      _notifiedAcceptKeys.clear()
        this.projects = this.projects.filter((p) => p.id !== projectId)
        if (this.selected === projectId) this.selected = ''
        this.members = []
        this.invites = []
        this.tasks = []
        this.expenses = []
        useCalendarStore().resetForSession()
        availabilityMod.useAvailabilityStore().resetForSession()
        meetingsMod.useMeetingsStore().resetForSession()
        return false
      }

      // Fetch only uncached profile rows to avoid redundant round-trips across workspace switches.
      const userIds = (membersRes.data || []).map((m) => m.user_id).filter(Boolean)
      const missingIds = [...new Set(userIds.filter((id) => !this.profileCache[id]))]
      if (missingIds.length) {
        const { data: profiles } = await supabase.from('profiles').select('id,display_name,email,color').in('id', missingIds)
        if (isStale()) return false
        const nextProfiles = { ...this.profileCache }
        for (const prof of profiles || []) nextProfiles[prof.id] = prof
        this.profileCache = nextProfiles
      }

      const mappedMembers = (membersRes.data || []).map((m, i) => {
        const profile = this.profileCache[m.user_id] || {}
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
      const mappedInvites = (invitesRes.data || [])
        .filter((i) => !i.status || i.status === 'pending')
        .map((i) => ({ id: i.id, email: i.email }))
      const byId = Object.fromEntries(mappedMembers.filter((m) => m.id).map((m) => [m.id, m]))
      const mappedTasks = (tasksRes.data || []).map((row) => taskFromDb(row, byId))
      const mappedExpenses = (expensesRes.data || []).map((row) => expenseFromDb(row, byId))

      if (isStale()) return false

      // Restore per-project document & analysis context isolated to `projectId`
      if (!background) {
        this.restoreProjectAnalysisContext(projectId)
      }

      // If no brief is cached locally for this project yet, check existing Supabase knowledge table cleanly
      if (!background && !this.contributionDoc.fileName && !this.contributionDoc.content.trim()) {
        try {
          const { data: kbDoc } = await supabase
            .from('knowledge_documents')
            .select('title,content,source_id')
            .eq('project_id', projectId)
            .eq('source_type', 'rubric_brief')
            .order('updated_at', { ascending: false })
            .limit(1)
            .maybeSingle()
          if (kbDoc?.content && !isStale() && !this.contributionDoc.content.trim()) {
            const recoveredName = kbDoc.source_id && kbDoc.source_id !== 'brief'
              ? kbDoc.source_id
              : String(kbDoc.title || '').replace(/^Assignment Brief \/ Rubric:\s*/i, '').trim()
            this.contributionDoc = {
              fileName: recoveredName === 'Pasted Brief' ? '' : recoveredName,
              fileSize: kbDoc.content.length,
              fileMimeType: 'text/plain',
              fileBase64: '',
              content: kbDoc.content
            }
            this.persistProjectAnalysisContext(projectId)
          }
        } catch {
          // Optional project_knowledge_documents table may not be provisioned yet
        }
      }

      if (isStale()) return false

      this.members = mappedMembers
      this.invites = mappedInvites
      this.tasks = mappedTasks
      this.expenses = mappedExpenses

      const calendar = useCalendarStore()
      if (!eventsRes.error) calendar.hydrateFromRows(projectId, eventsRes.data || [])
      this.syncTaskSlotsFromCalendar(projectId)
      const availabilityStore = availabilityMod.useAvailabilityStore()
      if (!availabilityRes.error) availabilityStore.replaceFromServer(projectId, availabilityRes.data || [])
      const meetingsStore = meetingsMod.useMeetingsStore()
      if (!meetingsRes.error) {
        meetingsStore.replaceFromServer(projectId, meetingsRes.data || [], responsesRes.error ? null : (responsesRes.data || []))
      }

      // Store an isolated snapshot in the per-account in-memory cache for instant repeat switches.
      this.projectCache = {
        ...this.projectCache,
        [projectId]: {
          projectId,
          userId: uid,
          fetchedAt: Date.now(),
          members: mappedMembers.map((m) => ({ ...m })),
          invites: mappedInvites.map((i) => ({ ...i })),
          tasks: mappedTasks.map((t) => ({ ...t })),
          expenses: mappedExpenses.map((e) => ({ ...e })),
          calendarEvents: calendar.events.map((e) => ({ ...e })),
          availabilityRows: availabilityStore.forProject(projectId).map((r) => ({ ...r })),
          meetings: meetingsStore.forProject(projectId).map((m) => ({ ...m })),
          meetingResponses: meetingsStore.responses.map((r) => ({ ...r }))
        }
      }
      return true
    },

    syncTaskSlotsFromCalendar(projectId = this.selected) {
      if (!projectId) return
      const calendar = useCalendarStore()
      const projectTasks = this.tasks.filter((t) => t.project === projectId)
      const slotPersistQueue = []
      for (const task of projectTasks) {
        const linkedId = calendar.getLinkedEventId(projectId, task.id)
        const linked = findEventsForTask(task, calendar.events, projectId, linkedId, projectTasks)
        const primary = linked[0]
        if (primary && isValidSlotTime(primary.start) && isValidSlotTime(primary.end)) {
          if (task.startTime !== primary.start) task.startTime = primary.start
          if (task.endTime !== primary.end) task.endTime = primary.end
          // Persist the derived slot so it survives refresh and is available
          // before any calendar_events sync lands (queued, throttled below).
          if (primary.start !== primary.__persistedStart || !task.__slotPersisted) {
            slotPersistQueue.push({ id: task.id, start: primary.start, end: primary.end })
            task.__slotPersisted = true
          }
        }
        if (linked.length) {
          const planned = computePlannedCompletionFromSessions(linked, {
            officialDeadline: task.due,
            fallbackTargetDate: task.revisedTargetDate || task.targetDate
          })
          if (planned.latestSessionDate) {
            const currentTarget = task.revisedTargetDate || task.targetDate || ''
            const shouldSyncTarget = !currentTarget
              || planned.latestSessionDate > currentTarget
              || (isDateOnly(task.due) && currentTarget > task.due)
            if (shouldSyncTarget) {
              if (task.revisedTargetDate) {
                task.revisedTargetDate = planned.latestSessionDate
              } else {
                task.targetDate = planned.latestSessionDate
              }
            }
          }
          if (planned.exceedsOfficialDeadline) {
            task.schedulingRisk = `Scheduled work sessions extend to ${planned.latestSessionDate}, past the official deadline (${task.due}).`
          } else if (typeof task.schedulingRisk === 'string' && task.schedulingRisk.startsWith('Scheduled work sessions extend to ')) {
            task.schedulingRisk = ''
          }
        }
      }
      // Fire-and-forget persistence; failures are non-fatal (slots re-derive
      // from calendar events on the next sync). Skipped in demo mode, where
      // no Supabase client exists. Uses the column-fallback writer so a
      // not-yet-migrated database silently skips the optional slot columns.
      if (!isDemoMode && slotPersistQueue.length) {
        for (const { id, start, end } of slotPersistQueue) {
          writeWithColumnFallback(
            (payload) => supabase.from('tasks').update(payload).eq('id', id),
            { start_time: start, end_time: end },
            4,
            'tasks:update'
          ).then(({ error }) => {
            if (error) console.warn('[TaskSlots] failed to persist time slot:', error.message)
          })
        }
      }
    },

    applyTaskRealtimeChange(projectId, payload) {
      if (!projectId || this.selected !== projectId || !payload?.eventType) return false
      const type = payload.eventType
      if (type === 'DELETE') {
        const deletedId = payload.old?.id
        if (!deletedId) return false
        if (_pendingTaskMutations.has(String(deletedId))) return true
        this.tasks = this.tasks.filter((t) => String(t.id) !== String(deletedId))
        this.invalidateProjectCache(projectId)
        return true
      }
      if ((type === 'INSERT' || type === 'UPDATE') && payload.new) {
        const row = payload.new
        if (row.project_id && row.project_id !== projectId) return true
        const rowId = String(row.id)
        if (_pendingTaskMutations.has(rowId)) return true
        const mapped = taskFromDb(row, this.memberById)
        const idx = this.tasks.findIndex((t) => String(t.id) === rowId)
        const existing = idx >= 0 ? this.tasks[idx] : null
        // Preserve hydrated schedule time slot (sourced from linked calendar_events)
        const merged = {
          ...mapped,
          ...(existing?.startTime ? { startTime: existing.startTime } : {}),
          ...(existing?.endTime ? { endTime: existing.endTime } : {}),
          ...(existing?.tags?.length ? { tags: existing.tags } : {})
        }
        if (idx >= 0) {
          this.tasks[idx] = merged
        } else {
          this.tasks.push(merged)
        }
        this.syncTaskSlotsFromCalendar(projectId)
        this.invalidateProjectCache(projectId)
        return true
      }
      return false
    },

    subscribeRealtime() {
      if (isDemoMode || !this.selected) return
      if (this.realtimeChannel && this.realtimeProjectId === this.selected) return
      if (this.realtimeChannel) this.unsubscribeRealtime()
      const projectId = this.selected
      const calendar = useCalendarStore()
      // Debounce rapid burst realtime notifications (e.g. batch AI task saves) for fallback refetches.
      const schedule = (key, fn, delay = 180) => {
        if (_realtimeDebounceTimers[key]) clearTimeout(_realtimeDebounceTimers[key])
        _realtimeDebounceTimers[key] = setTimeout(() => {
          delete _realtimeDebounceTimers[key]
          if (this.selected === projectId) fn()
        }, delay)
      }
      const channel = supabase
        .channel(`project-${projectId}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks', filter: `project_id=eq.${projectId}` }, (payload) => {
          if (this.applyTaskRealtimeChange(projectId, payload)) return
          schedule('tasks', async () => {
            const { data } = await supabase.from('tasks').select('*').eq('project_id', projectId).order('created_at', { ascending: true })
            if (data && this.selected === projectId) {
              const prevById = Object.fromEntries(this.tasks.map((t) => [String(t.id), t]))
              this.tasks = data.map((row) => {
                const mapped = taskFromDb(row, this.memberById)
                const prev = prevById[String(mapped.id)]
                return {
                  ...mapped,
                  ...(prev?.startTime ? { startTime: prev.startTime } : {}),
                  ...(prev?.endTime ? { endTime: prev.endTime } : {}),
                  ...(prev?.tags?.length ? { tags: prev.tags } : {})
                }
              })
              this.syncTaskSlotsFromCalendar(projectId)
              this.invalidateProjectCache(projectId)
            }
          })
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses', filter: `project_id=eq.${projectId}` }, () => {
          schedule('expenses', async () => {
            const { data } = await supabase.from('expenses').select('*').eq('project_id', projectId).order('spent_on')
            if (data && this.selected === projectId) {
              this.expenses = data.map((row) => expenseFromDb(row, this.memberById))
              this.invalidateProjectCache(projectId)
            }
          })
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'calendar_events', filter: `project_id=eq.${projectId}` }, (payload) => {
          // Strict active-project scoping: a stale channel from a previously
          // selected workspace must never merge its rows into the active
          // project's calendar (cross-project flooding on #/meetings).
          if (this.selected !== projectId) {
            this.invalidateProjectCache(projectId)
            return
          }
          const result = calendar.applyRealtimeEvent(projectId, payload)
          if (result?.handled) {
            this.syncTaskSlotsFromCalendar(projectId)
            this.invalidateProjectCache(projectId)
            return
          }
          schedule('calendar_events', async () => {
            if (this.selected !== projectId) return
            this.invalidateProjectCache(projectId)
            await calendar.loadFor(projectId)
            this.syncTaskSlotsFromCalendar(projectId)
          })
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'project_invites', filter: `project_id=eq.${projectId}` }, () => {
          schedule('project_invites', async () => {
            const { data } = await supabase.from('project_invites').select('id,email,status').eq('project_id', projectId)
            if (data && this.selected === projectId) {
              this.invites = data
                .filter((i) => !i.status || i.status === 'pending')
                .map((i) => ({ id: i.id, email: i.email }))
              this.invalidateProjectCache(projectId)
            }
          })
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'availability', filter: `project_id=eq.${projectId}` }, () => {
          schedule('availability', async () => {
            const { useAvailabilityStore } = await import('./availability.js')
            const { data } = await supabase.from('availability').select('*').eq('project_id', projectId)
            if (data && this.selected === projectId) {
              useAvailabilityStore().replaceFromServer(projectId, data)
              this.invalidateProjectCache(projectId)
            }
          })
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'meetings', filter: `project_id=eq.${projectId}` }, () => {
          schedule('meetings', async () => {
            const { useMeetingsStore } = await import('./meetings.js')
            this.invalidateProjectCache(projectId)
            useMeetingsStore().loadFor(projectId)
          })
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'meeting_responses' }, () => {
          schedule('meeting_responses', async () => {
            const { useMeetingsStore } = await import('./meetings.js')
            this.invalidateProjectCache(projectId)
            useMeetingsStore().loadFor(projectId)
          }, 250)
        })
        .on('broadcast', { event: 'member_accepted' }, ({ payload }) => {
          if (!payload) return
          const who = payload.userName || payload.userEmail || 'A teammate'
          const label = payload.workspaceName || this.projects.find((p) => p.id === projectId)?.name || 'the workspace'
          const key = `accept:${payload.workspaceId || projectId}:${payload.userId || payload.userEmail || who}`
          this.notifyMemberAcceptedOnce({
            key,
            message: `${who} accepted the invitation and joined "${label}".`,
            workspaceId: payload.workspaceId || '',
            projectId
          })
        })
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'project_members', filter: `project_id=eq.${projectId}` }, (payload) => {
          const joined = payload?.new
          if (!joined?.user_id) return
          schedule('project_members_join', async () => {
            const { data: prof } = await supabase
              .from('profiles')
              .select('display_name,email')
              .eq('id', joined.user_id)
              .maybeSingle()
            const who = prof?.display_name || prof?.email || 'A teammate'
            const projName = this.projects.find((p) => p.id === projectId)?.name || 'the project'
            this.notifyMemberAcceptedOnce({
              key: `accept:${projectId}:${joined.user_id}`,
              message: `${who} accepted the invitation and joined "${projName}".`,
              projectId
            })
          }, 200)
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'team_workspace_members' }, (payload) => {
          const nextRow = payload?.new
          const prevRow = payload?.old
          if (!nextRow?.workspace_id) return
          const becameActive = nextRow.status === 'active' && prevRow?.status !== 'active'
          if (!becameActive) return
          const ws = this.teamWorkspaces.find((w) => w.id === nextRow.workspace_id)
          if (!ws) return
          const who = nextRow.display_name || nextRow.email || 'A teammate'
          this.notifyMemberAcceptedOnce({
            key: `accept:${ws.id}:${nextRow.user_id || nextRow.email || who}`,
            message: `${who} accepted the invitation and joined "${ws.name}".`,
            workspaceId: ws.id
          })
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'team_workspaces' }, (payload) => {
          const updated = payload?.new
          if (!updated?.id || !updated.name) return
          const ws = this.teamWorkspaces.find((w) => w.id === updated.id)
          if (ws && ws.name !== updated.name) {
            ws.name = updated.name
            this.workspacesLoadedAt = Date.now()
          }
        })
        .subscribe()
      this.realtimeChannel = channel
      this.realtimeProjectId = projectId
    },

    unsubscribeRealtime() {
      for (const timer of Object.values(_realtimeDebounceTimers)) {
        clearTimeout(timer)
      }
      _realtimeDebounceTimers = {}
      if (this.realtimeChannel) {
        supabase.removeChannel(this.realtimeChannel)
        this.realtimeChannel = null
        this.realtimeProjectId = ''
      }
    },

    notifyMemberAcceptedOnce({ key, message, workspaceId = '', projectId = '' }) {
      if (!message) return
      const dedupeKey = String(key || message).toLowerCase()
      if (_notifiedAcceptKeys.has(dedupeKey)) return
      _notifiedAcceptKeys.add(dedupeKey)
      setTimeout(() => _notifiedAcceptKeys.delete(dedupeKey), 60_000)
      this.notify(message)
      if (workspaceId) {
        this.ensureWorkspaceMembersLoaded(workspaceId, { force: true }).catch(() => {})
      }
      if (projectId && this.selected === projectId) {
        this.invalidateProjectCache(projectId)
        this.selectProject(projectId).catch(() => {})
      }
    },

    subscribeWorkspaceRealtime() {
      if (isDemoMode || !supabase) return
      const activeIds = new Set()
      for (const ws of this.teamWorkspaces || []) {
        const wsId = String(ws?.id || '').trim()
        if (!wsId || !/^[0-9a-f-]{36}$/i.test(wsId)) continue
        activeIds.add(wsId)
        if (_workspaceRealtimeChannels.has(wsId)) continue
        const ch = supabase
          .channel(`workspace-events:${wsId}`, { config: { broadcast: { self: true } } })
          .on('broadcast', { event: 'member_accepted' }, ({ payload }) => {
            if (!payload) return
            const who = payload.userName || payload.userEmail || 'A teammate'
            const liveWs = this.teamWorkspaces.find((w) => w.id === wsId)
            const wsName = payload.workspaceName || liveWs?.name || 'the workspace'
            this.notifyMemberAcceptedOnce({
              key: `accept:${wsId}:${payload.userId || payload.userEmail || who}`,
              message: `${who} accepted the invitation and joined "${wsName}".`,
              workspaceId: wsId,
              projectId: this.projects.find((p) => p.workspaceId === wsId)?.id || liveWs?.linkedProjectId || ''
            })
          })
          .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'team_workspace_members', filter: `workspace_id=eq.${wsId}` }, (payload) => {
            const nextRow = payload?.new
            const prevRow = payload?.old
            if (!nextRow || nextRow.status !== 'active' || prevRow?.status === 'active') return
            const liveWs = this.teamWorkspaces.find((w) => w.id === wsId)
            const wsName = liveWs?.name || 'the workspace'
            const who = nextRow.display_name || nextRow.email || 'A teammate'
            this.notifyMemberAcceptedOnce({
              key: `accept:${wsId}:${nextRow.user_id || nextRow.email || who}`,
              message: `${who} accepted the invitation and joined "${wsName}".`,
              workspaceId: wsId,
              projectId: this.projects.find((p) => p.workspaceId === wsId)?.id || liveWs?.linkedProjectId || ''
            })
          })
          .subscribe()
        _workspaceRealtimeChannels.set(wsId, ch)
      }
      for (const [wsId, ch] of _workspaceRealtimeChannels.entries()) {
        if (!activeIds.has(wsId)) {
          supabase.removeChannel(ch)
          _workspaceRealtimeChannels.delete(wsId)
        }
      }
    },

    unsubscribeWorkspaceRealtime() {
      for (const ch of _workspaceRealtimeChannels.values()) {
        if (supabase) supabase.removeChannel(ch)
      }
      _workspaceRealtimeChannels.clear()
    },

    async broadcastInviteAccepted({ workspaceId = '', projectId = '', workspaceName = '', userName = '', userEmail = '', userId = '' } = {}) {
      if (isDemoMode || !supabase) return
      const payload = {
        workspaceId,
        projectId,
        workspaceName,
        userName,
        userEmail,
        userId,
        at: Date.now()
      }
      const sendToTopic = async (topic) => {
        const existing = workspaceId && topic === `workspace-events:${workspaceId}`
          ? _workspaceRealtimeChannels.get(workspaceId)
          : null
        if (existing) {
          try {
            await existing.send({ type: 'broadcast', event: 'member_accepted', payload })
            return
          } catch { /* fall through to ephemeral channel */ }
        }
        const tempCh = supabase.channel(topic, { config: { broadcast: { self: false } } })
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 2000)
          tempCh.subscribe((status) => {
            if (status === 'SUBSCRIBED') {
              clearTimeout(timer)
              resolve()
            }
          })
        })
        try {
          await tempCh.send({ type: 'broadcast', event: 'member_accepted', payload })
        } finally {
          setTimeout(() => supabase.removeChannel(tempCh), 400)
        }
      }
      const tasks = []
      if (workspaceId && /^[0-9a-f-]{36}$/i.test(workspaceId)) {
        tasks.push(sendToTopic(`workspace-events:${workspaceId}`))
      }
      if (projectId && /^[0-9a-f-]{36}$/i.test(projectId)) {
        tasks.push(sendToTopic(`project-${projectId}`))
      }
      await Promise.allSettled(tasks)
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
      if (this.selected === id && !this.switchingProject && this.projectCache[id]?.userId === uid) {
        return true
      }

      const seq = ++this.projectLoadSeq
      const previousProject = this.selected
      if (previousProject && previousProject !== id) {
        this.persistProjectAnalysisContext(previousProject)
      }
      this.unsubscribeRealtime()
      this.unsubscribeWorkspaceRealtime()
      _notifiedAcceptKeys.clear()
      this.selected = id
      saveSelectedProject(id, uid)
      if (previousProject !== id) {
        this.restoreProjectAnalysisContext(id)
      }

      const cached = this.projectCache[id]
      const hasValidCache = Boolean(cached && cached.userId === uid)
      if (hasValidCache) {
        // Instantaneous switch from account-isolated cache; zero stale cross-workspace flicker.
        await this.hydrateFromProjectCache(id, cached)
        if (seq !== this.projectLoadSeq || this.selected !== id) return false
        this.switchingProject = false
        this.subscribeRealtime()
        // Silently refresh in background when cache exceeds freshness window.
        if (Date.now() - cached.fetchedAt > PROJECT_CACHE_TTL_MS) {
          this.loadProjectData(id, { seq, background: true })
        }
        return true
      }

      // Cold switch: clear outgoing workspace's visible records immediately so
      // another workspace's members, tasks, budget, or schedule never flash under the new title.
      this.switchingProject = true
      this.members = []
      this.invites = []
      this.tasks = []
      this.expenses = []
      useCalendarStore().replaceCachedEvents([])

      try {
        const ok = await this.loadProjectData(id, { seq })
        if (seq !== this.projectLoadSeq || this.selected !== id) return false
        if (!ok) {
          clearSelectedProject(uid)
          return false
        }
        this.subscribeRealtime()
        return true
      } finally {
        if (seq === this.projectLoadSeq) {
          this.switchingProject = false
        }
      }
    },

    async addProject({
      name,
      course = '',
      due,
      budget = 0,
      workspaceId = '',
      createWorkspaceName = '',
      participantKeys = null,
      inviteEmails = []
    }) {
      const cleanName = String(name || '').trim()
      if (!cleanName) return null
      const auth = useAuthStore()
      const uid = auth.user?.id || ''

      // Resolve parent workspace (Mode A: reuse existing workspace; Mode B: create one new workspace).
      let resolvedWorkspaceId = String(workspaceId || '').trim() || null
      let targetWorkspace = null

      if (resolvedWorkspaceId) {
        if (!this.workspacesLoaded) await this.loadTeamWorkspaces()
        targetWorkspace = this.teamWorkspaces.find((w) => w.id === resolvedWorkspaceId) || null
        if (!targetWorkspace || !canCreateProjectInWorkspace(targetWorkspace, auth.user, { isDemoMode })) {
          this.notify('You do not have permission to create a project in that workspace.')
          return null
        }
      } else if (String(createWorkspaceName || '').trim()) {
        targetWorkspace = await this.createTeamWorkspace({ name: createWorkspaceName })
        if (!targetWorkspace) return null
        resolvedWorkspaceId = targetWorkspace.id
      }

      if (isDemoMode) {
        const id = `project-${crypto.randomUUID()}`
        const { activeMembers } = targetWorkspace
          ? partitionWorkspaceParticipants(targetWorkspace, participantKeys, auth.user?.email)
          : { activeMembers: [] }
        this.projects.push({
          id,
          ownerId: uid || 'demo-self',
          workspaceId: resolvedWorkspaceId,
          name: cleanName,
          course: course || 'Custom project',
          due: due || 'TBD',
          budget: Math.max(0, Math.round(Number(budget) * 100) / 100 || 0),
          onboarded: false
        })
        if (resolvedWorkspaceId) {
          this.workspaceProjectLinks = { ...this.workspaceProjectLinks, [id]: resolvedWorkspaceId }
          writeScopedJson(WS_LINKS_PREFIX, 'demo', this.workspaceProjectLinks)
        }
        // A newly created project starts with a clean slate: no demo tasks,
        // expenses, or events may bleed into it from another project.
        this.switchContext(this.selected)
        this.selected = id
        if (activeMembers.length) {
          this.members = activeMembers.map((m) => ({
            id: m.id,
            name: m.name,
            initials: m.initials || initialsFor(m.name),
            color: m.color || colorForUser(m.id || m.name),
            email: m.email || '',
            role: m.role || 'member'
          }))
          this.teamSize = this.members.length
        }
        this.overviewStages[id] = 'setup'
        this.overviewStage = 'setup'
        this.contributionDoc = { fileName: '', fileSize: 0, fileMimeType: '', fileBase64: '', content: '' }
        this.analysisMessages = []
        this.distributedTasks = []
        this.analysisSummary = ''
        this.analysisInteractionId = null
        // Invite any new emails entered for a newly created workspace
        if (createWorkspaceName && resolvedWorkspaceId && Array.isArray(inviteEmails)) {
          for (const email of inviteEmails) {
            await this.inviteToWorkspace({ workspaceId: resolvedWorkspaceId, email })
          }
        }
        this.notify(
          targetWorkspace
            ? `Created "${cleanName}" inside workspace "${targetWorkspace.name}".`
            : `Created ${cleanName}. Set up the document and team to start.`
        )
        return id
      }

      const baseInsert = {
        name: cleanName,
        course: course || 'Custom project',
        due_date: due || null,
        budget: Math.max(0, Math.round(Number(budget) * 100) / 100 || 0),
        owner_id: auth.user.id
      }
      const isUuidWs = Boolean(resolvedWorkspaceId && /^[0-9a-f-]{36}$/i.test(resolvedWorkspaceId))
      let { data, error } = await supabase
        .from('projects')
        .insert(isUuidWs ? { ...baseInsert, workspace_id: resolvedWorkspaceId } : baseInsert)
        .select('id')
        .single()
      if (error && isMissingColumnError(error)) {
        const retry = await supabase.from('projects').insert(baseInsert).select('id').single()
        data = retry.data
        error = retry.error
      }
      if (error) { this.notify(dbError('create the project', error)); return null }

      // Persist local fallback link so 1:N grouping stays accurate even before SQL migration is applied.
      if (resolvedWorkspaceId) {
        this.workspaceProjectLinks = { ...this.workspaceProjectLinks, [data.id]: resolvedWorkspaceId }
        writeScopedJson(WS_LINKS_PREFIX, uid, this.workspaceProjectLinks)
      }

      const { error: memberError } = await supabase
        .from('project_members')
        .insert({ project_id: data.id, user_id: auth.user.id, role: 'owner' })
      if (memberError) this.notify(dbError('add you to the new project', memberError))

      // Reuse existing active workspace members directly — NO duplicate workspace or re-invitations!
      if (targetWorkspace && !createWorkspaceName) {
        const { activeMemberIds, pendingInviteEmails } = partitionWorkspaceParticipants(
          targetWorkspace,
          participantKeys,
          auth.user?.email
        )
        if (activeMemberIds.length) {
          let addedViaRpc = false
          if (isUuidWs) {
            const { error: rpcErr } = await supabase.rpc('add_workspace_members_to_project', {
              pid: data.id,
              member_user_ids: activeMemberIds
            })
            if (!rpcErr) addedViaRpc = true
          }
          if (!addedViaRpc) {
            // Direct project_members insert allowed for project owners by RLS
            const rows = activeMemberIds.map((memberUid) => ({
              project_id: data.id,
              user_id: memberUid,
              role: 'member'
            }))
            await supabase.from('project_members').upsert(rows, { onConflict: 'project_id,user_id', ignoreDuplicates: true })
          }
        }
        // Only invite still-pending workspace invitees (never already-active members)
        for (const pendingEmail of pendingInviteEmails) {
          await this.inviteToSpecificProject({ projectId: data.id, projectName: cleanName, email: pendingEmail })
        }
      } else if (createWorkspaceName && resolvedWorkspaceId && Array.isArray(inviteEmails)) {
        for (const email of inviteEmails) {
          await this.inviteToWorkspace({ workspaceId: resolvedWorkspaceId, email })
          await this.inviteToSpecificProject({ projectId: data.id, projectName: cleanName, email })
        }
      }

      await this.loadProjects()
      await this.selectProject(data.id)
      await this.loadTeamWorkspaces({ force: true, activeWorkspaceId: resolvedWorkspaceId || '' })
      this.overviewStages[data.id] = 'setup'
      this.overviewStage = 'setup'
      this.notify(
        targetWorkspace
          ? `Created "${cleanName}" inside workspace "${targetWorkspace.name}".`
          : `Created ${cleanName}. Invite your team to start.`
      )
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
      if (this.workspaceProjectLinks[id]) {
        const nextLinks = { ...this.workspaceProjectLinks }
        delete nextLinks[id]
        this.workspaceProjectLinks = nextLinks
        const scope = isDemoMode ? 'demo' : (useAuthStore().user?.id || '')
        if (scope) writeScopedJson(WS_LINKS_PREFIX, scope, nextLinks)
      }
      this.invalidateProjectCache(id)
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
    // All task mutations are optimistic: local state is written synchronously
    // (and the promise resolves immediately) so the UI never waits on the
    // network. Supabase syncs in the background; a failure reverts local state
    // and surfaces an error toast. No refetch — the optimistic state already
    // matches what the save produced.
    async addTask(task) {
      const normalizedStatus = task.status || 'To do'
      const estimatedHours = parseEffortHours(task.estimatedHours ?? task.effort, null)
      const remainingHours = normalizedStatus === 'Done'
        ? 0
        : parseEffortHours(task.remainingHours, estimatedHours)
      const resolvedMember = resolveMember(this.members, {
        assigneeId: task.assigneeId || '',
        owner: task.owner || ''
      })
      const resolvedOwner = resolvedMember?.name || task.owner || 'Unassigned'
      const resolvedAssigneeId = resolvedMember?.id || task.assigneeId || ''
      const enriched = {
        status: normalizedStatus,
        ...task,
        owner: resolvedOwner,
        assigneeId: resolvedAssigneeId,
        ...(task.targetDate !== undefined ? { targetDate: task.targetDate || '' } : {}),
        ...(task.revisedTargetDate !== undefined ? { revisedTargetDate: task.revisedTargetDate || '' } : {}),
        ...(estimatedHours !== null ? { estimatedHours } : {}),
        ...(remainingHours !== null ? { remainingHours } : {}),
        ...(normalizedStatus === 'Done' ? { completedAt: task.completedAt || new Date().toISOString() } : {}),
        ...(task.dependsOnTaskIds !== undefined ? { dependsOnTaskIds: task.dependsOnTaskIds } : {}),
        ...(task.planningHistory !== undefined
          ? { planningHistory: task.planningHistory }
          : (task.targetDate ? {
            planningHistory: [buildPlanningHistoryEntry({
              type: 'target_set',
              newTarget: task.targetDate,
              reason: 'Initial completion target set separately from official deadline.',
              actor: 'user'
            })]
          } : {}))
      }

      const local = { ...enriched, id: Date.now(), project: this.selected }
      this.tasks.push(local)
      if (isDemoMode) {
        this.notify('Task added to the project.')
        return local
      }
      const result = await writeWithColumnFallback(
        (payload) => supabase
          .from('tasks')
          .insert({ project_id: this.selected, ...payload })
          .select('*')
          .single(),
        taskToDb(enriched, this.memberByName, { includePlanning: _tasksIncludePlanning, members: this.members }),
        6,
        'tasks:insert'
      )
      let { data, error } = result
      if (error && isMissingColumnError(error) && _tasksIncludePlanning) {
        _tasksIncludePlanning = false
        const retry = await writeWithColumnFallback(
          (payload) => supabase
            .from('tasks')
            .insert({ project_id: this.selected, ...payload })
            .select('*')
            .single(),
          taskToDb(enriched, this.memberByName, { includePlanning: false, members: this.members }),
          6,
          'tasks:insert'
        )
        data = retry.data
        error = retry.error
      }
      if (error) {
        this.tasks = this.tasks.filter((t) => t !== local)
        this.notify(dbError('add the task'))
        return null
      }
      // Swap the placeholder for the DB row while preserving Phase 1 planning & slot metadata
      const idx = this.tasks.indexOf(local)
      const hydrated = {
        ...taskFromDb(data, this.memberById),
        ...(enriched.startTime ? { startTime: enriched.startTime } : {}),
        ...(enriched.endTime ? { endTime: enriched.endTime } : {}),
        ...(enriched.tags?.length ? { tags: enriched.tags } : {}),
        ...(enriched.targetDate && !data.ai_target_date ? { targetDate: enriched.targetDate } : {}),
        ...(enriched.revisedTargetDate && !data.revised_target_date ? { revisedTargetDate: enriched.revisedTargetDate } : {}),
        ...(enriched.estimatedHours != null && data.estimated_effort_hours == null ? { estimatedHours: enriched.estimatedHours } : {}),
        ...(enriched.remainingHours != null && data.remaining_effort_hours == null ? { remainingHours: enriched.remainingHours } : {}),
        ...(enriched.planningHistory?.length && !Array.isArray(data.planning_history) ? { planningHistory: enriched.planningHistory } : {})
      }
      if (idx > -1) this.tasks[idx] = hydrated
      else if (!this.tasks.some((t) => String(t.id) === String(hydrated.id))) this.tasks.push(hydrated)
      this.invalidateProjectCache(this.selected)
      this.notify('Task added.')
      return idx > -1 ? this.tasks[idx] : hydrated
    },

    async updateTask(id, updates, options = {}) {
      const target = this.tasks.find((t) => String(t.id) === String(id))
      const previous = target ? { ...target } : null
      const patch = { ...updates }

      // Keep authoritative assigneeId and owner name strictly synchronized
      if (patch.owner !== undefined || patch.assigneeId !== undefined) {
        const ownerRaw = patch.owner !== undefined ? String(patch.owner || '').trim() : undefined
        if (ownerRaw !== undefined && (!ownerRaw || ownerRaw.toLowerCase() === 'unassigned')) {
          patch.owner = 'Unassigned'
          patch.assigneeId = ''
        } else {
          const member = resolveMember(this.members, {
            assigneeId: patch.assigneeId !== undefined ? patch.assigneeId : '',
            owner: ownerRaw !== undefined ? ownerRaw : (target?.owner || '')
          })
          if (member) {
            patch.owner = member.name
            patch.assigneeId = member.id || ''
          } else if (patch.assigneeId !== undefined && !ownerRaw) {
            patch.owner = 'Unassigned'
          } else if (ownerRaw !== undefined) {
            patch.owner = ownerRaw
            patch.assigneeId = ''
          }
        }
      }

      if (patch.status === 'Done' && target?.status !== 'Done' && patch.completedAt === undefined) {
        patch.completedAt = new Date().toISOString()
        if (patch.remainingHours === undefined && (target?.estimatedHours != null || target?.remainingHours != null)) {
          patch.remainingHours = 0
        }
      } else if (patch.status && patch.status !== 'Done' && target?.status === 'Done' && patch.completedAt === undefined) {
        patch.completedAt = null
      }
      if (target) Object.assign(target, patch)

      const merged = { ...(target || {}), ...patch }
      const shouldSyncCalendar = options?.syncCalendar !== false && (
        patch.owner !== undefined ||
        patch.assigneeId !== undefined ||
        patch.title !== undefined
      )

      if (isDemoMode) {
        if (shouldSyncCalendar && target) {
          const calendar = useCalendarStore()
          await calendar.syncTaskMetadata(this.selected, target, {
            ownerName: merged.owner,
            assigneeId: merged.assigneeId,
            title: merged.title,
            allTasks: this.projectTasks
          })
        }
        if (!options?.silent) this.notify('Task updated.')
        return true
      }

      const taskKey = String(id)
      const seq = (_taskMutationSeq.get(taskKey) || 0) + 1
      _taskMutationSeq.set(taskKey, seq)
      _pendingTaskMutations.add(taskKey)

      // Status-only changes send the MINIMUM required payload: never rewrite
      // deadlines, planned dates, assignees, or other fields when only the
      // status changed. This also sidesteps any schema drift on columns a
      // status move doesn't need to touch.
      const statusOnly = Object.keys(patch).length === 1 && patch.status !== undefined
      const buildPayload = () => statusOnly
        ? { status: statusToDb(patch.status) }
        : taskToDb(merged, this.memberByName, { includePlanning: _tasksIncludePlanning, members: this.members })

      // Persist through the generic column-fallback writer: if the deployed
      // database lacks any column in the payload (e.g. start_time/end_time or
      // planning columns before their migration is applied), PostgREST's
      // PGRST204/42703 rejection triggers a per-column strip-and-retry, and
      // the missing columns are cached so later writes succeed first try.
      const persistTask = async () => {
        const result = await writeWithColumnFallback(
          (payload) => supabase.from('tasks').update(payload).eq('id', id),
          buildPayload(),
          6,
          'tasks:update'
        )
        // Belt-and-braces: fall back to the legacy planning-strip retry for
        // older error shapes the generic parser may not recognise.
        if (result.error && isMissingColumnError(result.error) && _tasksIncludePlanning && !statusOnly) {
          _tasksIncludePlanning = false
          const retry = await writeWithColumnFallback(
            (payload) => supabase.from('tasks').update(payload).eq('id', id),
            taskToDb(merged, this.memberByName, { includePlanning: false, members: this.members }),
            6,
            'tasks:update'
          )
          return retry.error
        }
        return result.error
      }

      const calendar = useCalendarStore()
      const [error] = await Promise.all([
        persistTask(),
        shouldSyncCalendar && target
          ? calendar.syncTaskMetadata(this.selected, target, {
              ownerName: merged.owner,
              assigneeId: merged.assigneeId,
              title: merged.title,
              allTasks: this.projectTasks
            }).catch((err) => {
              console.warn('Linked calendar metadata sync failed:', err)
            })
          : Promise.resolve()
      ])

      const isLatest = _taskMutationSeq.get(taskKey) === seq
      if (isLatest) _pendingTaskMutations.delete(taskKey)

      if (error) {
        if (isLatest && previous) {
          const idx = this.tasks.findIndex((t) => String(t.id) === taskKey)
          if (idx > -1) this.tasks[idx] = previous
        }
        this.notifyError(dbError('update the task', error))
        return false
      }
      this.invalidateProjectCache(this.selected)
      if (isLatest && !options?.silent) this.notify('Task updated.')
      return true
    },

    // Updates a task's revised target date while strictly preserving the
    // original official deadline (`due`) and appending to `planningHistory`.
    async updateTaskTarget(id, { revisedTargetDate, reason = '', actor = 'user' } = {}) {
      const target = this.tasks.find((t) => t.id === id)
      if (!target) return { ok: false, error: 'Task not found.' }
      let patch
      try {
        patch = applyTargetRevision(target, { revisedTargetDate, reason, actor })
      } catch (err) {
        this.notify(err.message || 'Invalid target date.')
        return { ok: false, error: err.message }
      }
      await this.updateTask(id, patch)
      return { ok: true, patch }
    },

    // ===== Phase 3: Adaptive Replanning & Recovery Workflow =====
    async assessAndSuggestReplan({ force = false, requirementsChanged = false, requirementsVersion = '' } = {}) {
      const pid = this.selected
      if (!pid || this.replanLoading) return null
      this.replanLoading = true
      try {
        const [{ requestAdaptiveReplan }, { useAvailabilityStore }, { useProductivityPreferencesStore }] = await Promise.all([
          import('../services/ilmuService.js'),
          import('./availability.js'),
          import('./productivityPreferences.js')
        ])
        const auth = useAuthStore()
        const calendar = useCalendarStore()
        const availabilityStore = useAvailabilityStore()
        const prodStore = useProductivityPreferencesStore()
        const memberPreferences = { ...(prodStore.teamPrefsByUserId || {}) }
        if (auth.user?.id) memberPreferences[auth.user.id] = { ...prodStore.prefs }
        if (auth.displayName) memberPreferences[auth.displayName] = { ...prodStore.prefs }
        memberPreferences.You = { ...prodStore.prefs }

        const workspace = {
          project: {
            id: pid,
            name: this.project?.name || 'Project',
            course: this.project?.course || '',
            due: this.project?.due || 'TBD'
          },
          today: this.today,
          timeZone: this.timeZone,
          members: this.members.map((m) => ({
            id: m.id,
            name: m.name,
            email: m.email || '',
            role: m.role || 'member',
            skills: m.skills || []
          })),
          memberPreferences,
          tasks: this.projectTasks.map((t) => ({
            id: t.id,
            title: t.title,
            owner: t.owner,
            status: t.status,
            priority: t.priority,
            due: t.due,
            targetDate: t.targetDate || '',
            revisedTargetDate: t.revisedTargetDate || '',
            estimatedHours: t.estimatedHours ?? null,
            remainingHours: t.remainingHours ?? null,
            effort: t.effort || '',
            dependsOnTaskIds: Array.isArray(t.dependsOnTaskIds) ? t.dependsOnTaskIds : []
          })),
          events: calendar.events.filter((e) => e.project === pid),
          availability: availabilityStore.forProject(pid),
          rubric: {
            fileName: this.contributionDoc?.fileName || '',
            content: String(this.contributionDoc?.content || '').slice(0, 8000)
          }
        }

        const res = await requestAdaptiveReplan({
          projectId: pid,
          workspace,
          lastFingerprint: force ? '' : (this.lastReplanFingerprintByProject[pid] || ''),
          force,
          requirementsChanged,
          requirementsVersion
        })

        if (res?.fingerprint) {
          this.lastReplanFingerprintByProject = { ...this.lastReplanFingerprintByProject, [pid]: res.fingerprint }
        }
        if (res?.skipped) {
          this.notify('Conditions have not changed since your last replanning check.')
          return res
        }
        if (!res?.needsReplanning || !res?.proposal) {
          delete this.replanProposalsByProject[pid]
          this.notify(res?.message || 'All open tasks are on track — no replanning required.')
          return res
        }
        this.replanProposalsByProject = { ...this.replanProposalsByProject, [pid]: res.proposal }
        return res
      } catch (err) {
        this.notify(err?.message || 'Could not assess replanning right now.')
        return null
      } finally {
        this.replanLoading = false
      }
    },

    async applyReplanProposal({ acceptedTaskIds = null, customTargets = {}, acceptRedistributions = {} } = {}) {
      const pid = this.selected
      const proposal = this.replanProposalsByProject[pid]
      if (!proposal || !Array.isArray(proposal.changes) || !proposal.changes.length) return false

      const acceptedSet = Array.isArray(acceptedTaskIds) ? new Set(acceptedTaskIds.map(String)) : null
      const calendar = useCalendarStore()
      const newSessions = []
      let appliedCount = 0

      for (const ch of proposal.changes) {
        if (acceptedSet && !acceptedSet.has(String(ch.taskId))) continue
        const task = this.tasks.find((t) => String(t.id) === String(ch.taskId))
        if (!task || task.status === 'Done') continue

        const chosenTarget = isDateOnly(customTargets[ch.taskId]) ? customTargets[ch.taskId] : ch.revisedTargetDate
        if (!isDateOnly(chosenTarget)) continue
        // Never allow replanning to postpone the official deadline (`due`)
        const safeTarget = isDateOnly(task.due) && chosenTarget > task.due ? task.due : chosenTarget

        let revPatch
        try {
          revPatch = applyTargetRevision(task, {
            revisedTargetDate: safeTarget,
            reason: ch.explanation || 'Approved adaptive replanning adjustment.',
            actor: 'syncy-replan'
          })
        } catch {
          continue
        }

        const shouldReassign = Boolean(
          ch.redistributed &&
          ch.suggestedOwner &&
          ch.suggestedOwner !== task.owner &&
          acceptRedistributions[ch.taskId] !== false
        )

        await this.updateTask(task.id, {
          ...revPatch,
          ...(shouldReassign ? { owner: ch.suggestedOwner } : {})
        })
        appliedCount += 1

        if (Array.isArray(ch.suggestedSessions) && ch.suggestedSessions.length) {
          ch.suggestedSessions.forEach((sess, idx) => {
            const sMin = parseTime(sess?.start)
            const eMin = parseTime(sess?.end)
            if (
              isDateOnly(sess?.date) &&
              sMin !== null &&
              eMin !== null &&
              eMin > sMin &&
              (!isDateOnly(task.due) || sess.date <= task.due)
            ) {
              newSessions.push({
                id: `ai-task-${pid}-replan-${task.id}-${idx}`,
                project: pid,
                title: task.title,
                date: sess.date,
                start: formatTime(sMin),
                end: formatTime(eMin),
                kind: 'team-tasks',
                location: '',
                note: `AI replanned session · ${shouldReassign ? ch.suggestedOwner : task.owner}`,
                owner: shouldReassign ? ch.suggestedOwner : task.owner,
                sourceTaskId: String(task.id),
                officialDeadline: task.due || ''
              })
            }
          })
        }
      }

      if (newSessions.length) {
        const { useAvailabilityStore } = await import('./availability.js')
        const availRows = useAvailabilityStore().forProject(pid)
        const existingProjectEvents = calendar.events.filter((e) => e.project === pid)
        const replannedIds = [...new Set(newSessions.map((e) => String(e.sourceTaskId)))]
        const reconciliation = reconcileProposedSessions({
          existingEvents: existingProjectEvents,
          proposedSessions: newSessions,
          targetTaskIds: replannedIds,
          tasks: this.projectTasks,
          members: this.members,
          availabilityRows: availRows,
          today: this.today,
          preserveManualEdits: true,
          allowPastDeadline: false,
          enforceEffortCap: true
        })
        // Replace ONLY future AI sessions of user-approved replanned tasks
        if (reconciliation.toReplace.length) {
          await Promise.all(reconciliation.toReplace.map((ev) => calendar.remove(ev.id).catch(() => {})))
        }
        if (reconciliation.toAdd.length) {
          await calendar.addPlannedTaskEvents({ project: pid, events: reconciliation.toAdd })
        }
        this.syncTaskSlotsFromCalendar(pid)
      }

      this.replanProposalsByProject = { ...this.replanProposalsByProject, [pid]: null }
      this.notify(`Applied adaptive recovery plan to ${appliedCount} ${appliedCount === 1 ? 'task' : 'tasks'}. Official deadlines preserved.`)
      return true
    },

    dismissReplanProposal() {
      const pid = this.selected
      const proposal = this.replanProposalsByProject[pid]
      if (proposal?.fingerprint) {
        this.lastReplanFingerprintByProject = { ...this.lastReplanFingerprintByProject, [pid]: proposal.fingerprint }
      }
      this.replanProposalsByProject = { ...this.replanProposalsByProject, [pid]: null }
    },

    async deleteTask(id) {
      const index = this.tasks.findIndex((t) => String(t.id) === String(id))
      const removed = index > -1 ? this.tasks[index] : null
      if (index > -1) this.tasks.splice(index, 1)
      const calendar = useCalendarStore()
      const projectTasks = this.tasks.filter((t) => t.project === this.selected)
      const linkedEvents = removed
        ? findEventsForTask(removed, calendar.events, this.selected, calendar.getLinkedEventId(this.selected, removed.id), [...projectTasks, removed])
        : []
      if (isDemoMode) {
        await Promise.all(linkedEvents.map((ev) => calendar.remove(ev.id)))
        this.notify('Task removed.')
        return true
      }
      const taskKey = String(id)
      _pendingTaskMutations.add(taskKey)
      const { error } = await supabase.from('tasks').delete().eq('id', id)
      _pendingTaskMutations.delete(taskKey)
      if (error) {
        if (removed) this.tasks.splice(Math.min(index, this.tasks.length), 0, removed)
        this.notify(dbError('remove the task'))
        return false
      }
      if (linkedEvents.length) {
        await Promise.all(linkedEvents.map((ev) => calendar.remove(ev.id).catch(() => {})))
      }
      this.invalidateProjectCache(this.selected)
      this.notify('Task removed.')
      return true
    },

    // ===== Expenses =====
    async addExpense(expense) {
      if (isDemoMode) {
        this.expenses.push({ ...expense, id: Date.now(), project: this.selected })
        this.notify('Expense recorded in local workspace.')
        return
      }
      const fallbackPaidBy = useAuthStore().user?.id || this.members.find((m) => m.id)?.id || null
      const payload = expenseToDb(expense, this.memberByName, fallbackPaidBy)
      if (!payload.paid_by) {
        this.notify('Could not record the expense because no project payer account was found.')
        return
      }
      const { data, error } = await supabase
        .from('expenses')
        .insert({ project_id: this.selected, ...payload })
        .select('*')
        .single()
      if (error) { this.notify(dbError('record the expense')); return }
      this.expenses.push({
        ...expenseFromDb(data, this.memberById),
        ...(expense.category ? { category: expense.category } : {}),
        ...(expense.receiptName ? { receiptName: expense.receiptName } : {}),
        ...(expense.receiptData ? { receiptData: expense.receiptData } : {})
      })
      this.invalidateProjectCache(this.selected)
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
        this.notify('Expense updated.')
        return
      }
      const merged = { ...this.expenses[index], ...changes }
      const fallbackPaidBy = useAuthStore().user?.id || this.members.find((m) => m.id)?.id || null
      const { error } = await supabase.from('expenses').update(expenseToDb(merged, this.memberByName, fallbackPaidBy)).eq('id', id)
      if (error) { this.notify(dbError('update the expense')); return }
      this.expenses[index] = {
        ...this.expenses[index],
        ...changes,
        name: String(changes.name || this.expenses[index].name).trim() || this.expenses[index].name,
        amount: Math.round(Number(changes.amount || this.expenses[index].amount) * 100) / 100
      }
      this.invalidateProjectCache(this.selected)
      this.notify('Expense updated for everyone.')
    },

    async removeExpense(id) {
      this.expenses = this.expenses.filter((e) => e.id !== id)
      if (isDemoMode) { this.notify('Expense removed.'); return }
      const { error } = await supabase.from('expenses').delete().eq('id', id)
      if (!error) this.invalidateProjectCache(this.selected)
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
        this.notify(`Local workspace: sign in to send an email invitation to ${normalized}.`)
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

    // Build an immediate in-memory workspace list from already-loaded store state
    // so opening the modal never waits for a cold network round-trip.
    seedWorkspacesFromStore() {
      if (isDemoMode || this.teamWorkspaces.length) return this.teamWorkspaces
      const auth = useAuthStore()
      const uid = auth.user?.id || ''
      if (!uid || !this.projects.length) return []
      const seeded = []
      for (const p of this.projects) {
        const cached = this.projectCache[p.id]
        const isCurrent = p.id === this.selected && (this.members.length || this.invites.length)
        const baseMembers = isCurrent
          ? this.members
          : (cached && cached.userId === uid ? cached.members : [])
        const baseInvites = isCurrent
          ? this.invites
          : (cached && cached.userId === uid ? cached.invites : [])
        const activeMembers = (baseMembers || []).map((m) => ({
          id: m.id,
          name: m.name,
          email: m.email || '',
          initials: m.initials || initialsFor(m.name),
          color: m.color || colorForUser(m.id || m.name),
          role: m.role || 'member',
          status: 'active'
        }))
        const pending = (baseInvites || [])
          .filter((inv) => inv.email && !activeMembers.some((m) => m.email.toLowerCase() === inv.email.toLowerCase()))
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
        const hasFullRoster = Boolean(isCurrent || (cached && cached.userId === uid))
        seeded.push({
          id: `proj-${p.id}`,
          name: p.name,
          ownerId: p.ownerId || activeMembers.find((m) => m.role === 'owner')?.id || null,
          linkedProjectId: p.id,
          source: 'project',
          members: [...activeMembers, ...pending],
          membersHydrated: hasFullRoster,
          hydratedFor: hasFullRoster ? uid : '',
          membersHydratedAt: hasFullRoster ? Date.now() : 0
        })
      }
      if (seeded.length) this.teamWorkspaces = seeded
      return seeded
    },

    // Lazily load full member profiles & pending invitations for a single workspace on demand.
    async ensureWorkspaceMembersLoaded(workspaceId, { force = false } = {}) {
      if (isDemoMode || !workspaceId) return null
      const auth = useAuthStore()
      const uid = auth.user?.id || ''
      if (!uid) return null

      const ws = this.teamWorkspaces.find((w) => w.id === workspaceId)
      if (!ws || ws.localFallback) return ws || null

      const fresh = Boolean(
        !force &&
        ws.membersHydrated &&
        ws.hydratedFor === uid &&
        Date.now() - (ws.membersHydratedAt || 0) < TEAM_WORKSPACES_TTL_MS
      )
      if (fresh) return ws

      const inflightKey = `${uid}:${workspaceId}`
      if (_inFlightWorkspaceMembers[inflightKey]) return _inFlightWorkspaceMembers[inflightKey]

      this.loadingWorkspaceMemberIds = { ...this.loadingWorkspaceMemberIds, [workspaceId]: true }
      const run = (async () => {
        try {
          if (ws.source === 'project' && ws.linkedProjectId) {
            const pid = ws.linkedProjectId
            // Reuse already-loaded active project or fresh projectCache without extra DB round-trips.
            const cached = !force ? this.projectCache[pid] : null
            const reuseActive = !force && pid === this.selected && this.members.length > 0
            if (reuseActive || (cached && cached.userId === uid && Date.now() - cached.fetchedAt < TEAM_WORKSPACES_TTL_MS)) {
              const srcMembers = reuseActive ? this.members : cached.members
              const srcInvites = reuseActive ? this.invites : cached.invites
              const activeMembers = (srcMembers || []).map((m) => ({
                id: m.id,
                name: m.name,
                email: m.email || '',
                initials: m.initials || initialsFor(m.name),
                color: m.color || colorForUser(m.id || m.name),
                role: m.role || 'member',
                status: 'active'
              }))
              const pending = (srcInvites || [])
                .filter((inv) => inv.email && !activeMembers.some((m) => m.email.toLowerCase() === inv.email.toLowerCase()))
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
              ws.members = [...activeMembers, ...pending]
              ws.ownerId = ws.ownerId || activeMembers.find((m) => m.role === 'owner')?.id || null
              ws.membersHydrated = true
              ws.hydratedFor = uid
              ws.membersHydratedAt = Date.now()
              return ws
            }

            const [{ data: pmRows }, { data: invRows }] = await Promise.all([
              supabase.from('project_members').select('user_id,role').eq('project_id', pid),
              supabase.from('project_invites').select('id,email,status').eq('project_id', pid)
            ])
            if ((auth.user?.id || '') !== uid) return null

            const missingIds = [...new Set((pmRows || []).map((m) => m.user_id).filter((id) => id && !this.profileCache[id]))]
            if (missingIds.length) {
              const { data: profs } = await supabase.from('profiles').select('id,display_name,email,color').in('id', missingIds)
              if ((auth.user?.id || '') !== uid) return null
              const nextProfiles = { ...this.profileCache }
              for (const pr of profs || []) nextProfiles[pr.id] = pr
              this.profileCache = nextProfiles
            }

            const activeMembers = (pmRows || []).map((m, i) => {
              const prof = this.profileCache[m.user_id] || {}
              const name = prof.display_name || prof.email || (m.user_id === uid ? 'You' : `Member ${i + 1}`)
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
            ws.members = [...activeMembers, ...pending]
            ws.ownerId = ws.ownerId || activeMembers.find((m) => m.role === 'owner')?.id || null
            ws.membersHydrated = true
            ws.hydratedFor = uid
            ws.membersHydratedAt = Date.now()
            return ws
          }

          if (ws.source === 'workspace' && !this.teamWorkspacesTableMissing) {
            const { data: memRows, error } = await supabase
              .from('team_workspace_members')
              .select('id,workspace_id,user_id,display_name,email,color,role,status')
              .eq('workspace_id', ws.id)
            if ((auth.user?.id || '') !== uid) return null
            if (!error && Array.isArray(memRows)) {
              ws.members = memRows.map((m) => ({
                id: m.user_id || m.id,
                rowId: m.id,
                name: m.display_name || m.email,
                email: m.email,
                initials: m.display_name ? initialsFor(m.display_name) : initialsForEmail(m.email),
                color: m.color || colorForUser(m.email),
                role: m.role || 'member',
                status: m.status || 'active'
              }))
              ws.membersHydrated = true
              ws.hydratedFor = uid
              ws.membersHydratedAt = Date.now()
            }
          }
          return ws
        } finally {
          const next = { ...this.loadingWorkspaceMemberIds }
          delete next[workspaceId]
          this.loadingWorkspaceMemberIds = next
          delete _inFlightWorkspaceMembers[inflightKey]
        }
      })()

      _inFlightWorkspaceMembers[inflightKey] = run
      return run
    },

    // ===== Reusable Team Workspaces (joined workspaces + invitations) =====
    async loadTeamWorkspaces({ force = false, activeWorkspaceId = '' } = {}) {
      if (isDemoMode) {
        const stored = loadStoredWorkspaces()
        this.teamWorkspaces = stored || createDefaultDemoWorkspaces()
        if (!stored) saveStoredWorkspaces(this.teamWorkspaces)
        this.workspacesLoaded = true
        this.workspacesLoadedAt = Date.now()
        this.workspacesLoadedFor = 'demo'
        return this.teamWorkspaces
      }

      const auth = useAuthStore()
      const uid = auth.user?.id || ''
      if (!uid) return []

      // Serve fresh user-isolated cache with zero Supabase requests on repeated modal opens.
      if (
        !force &&
        this.workspacesLoaded &&
        this.workspacesLoadedFor === uid &&
        Date.now() - this.workspacesLoadedAt < TEAM_WORKSPACES_TTL_MS
      ) {
        if (activeWorkspaceId) this.ensureWorkspaceMembersLoaded(activeWorkspaceId)
        return this.teamWorkspaces
      }
      // Deduplicate concurrent calls triggered by rapid open/close or mount hooks.
      if (_inFlightTeamWorkspaces) return _inFlightTeamWorkspaces

      this.loadingWorkspaces = true
      const run = (async () => {
        try {
          const workspaces = []
          const seenNames = new Set()
          const existingById = Object.fromEntries((this.teamWorkspaces || []).map((w) => [w.id, w]))

          // Only query project_members for projects that are NOT already in store/cache!
          const uncachedProjectIds = (this.projects || [])
            .map((p) => p.id)
            .filter((pid) => {
              if (!pid) return false
              if (!force && pid === this.selected && this.members.length > 0) return false
              const cached = !force ? this.projectCache[pid] : null
              if (cached && cached.userId === uid && Date.now() - cached.fetchedAt < TEAM_WORKSPACES_TTL_MS) return false
              return true
            })

          // Step 1 (parallel): fetch standalone membership IDs + lightweight member rows for uncached projects only.
          // Invites & full profiles for uncached projects are deferred until a workspace is actually selected.
          const [selfMemRes, uncachedPmRes] = await Promise.all([
            this.teamWorkspacesTableMissing
              ? Promise.resolve({ data: null, error: null })
              : supabase
                  .from('team_workspace_members')
                  .select('workspace_id')
                  .eq('user_id', uid)
                  .eq('status', 'active'),
            uncachedProjectIds.length
              ? supabase.from('project_members').select('project_id,user_id,role').in('project_id', uncachedProjectIds)
              : Promise.resolve({ data: [], error: null })
          ])

          if ((auth.user?.id || '') !== uid) return []

          // Step 2: load standalone team_workspaces metadata + member previews in one batched round-trip.
          if (!this.teamWorkspacesTableMissing) {
            if (selfMemRes.error && isMissingTableError(selfMemRes.error)) {
              this.teamWorkspacesTableMissing = true
            } else if (!selfMemRes.error) {
              try {
                const activeWsIds = [...new Set((selfMemRes.data || []).map((m) => m.workspace_id).filter(Boolean))]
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
                    const { data: memRows } = await supabase
                      .from('team_workspace_members')
                      .select('id,workspace_id,user_id,display_name,email,color,role,status')
                      .in('workspace_id', wsRows.map((w) => w.id))
                    if ((auth.user?.id || '') !== uid) return []
                    for (const w of wsRows) {
                      const members = (memRows || [])
                        .filter((m) => m.workspace_id === w.id)
                        .map((m) => ({
                          id: m.user_id || '',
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
                        members,
                        membersHydrated: true,
                        hydratedFor: uid,
                        membersHydratedAt: Date.now()
                      })
                      seenNames.add(String(w.name).toLowerCase())
                    }
                  }
                }
              } catch {
                this.teamWorkspacesTableMissing = true
              }
            }
          }

          // Merge locally persisted standalone workspaces for this signed-in user if table isn't migrated yet.
          const localUserWorkspaces = loadStoredWorkspaces(uid) || []
          for (const lw of localUserWorkspaces) {
            if (lw?.id && !workspaces.some((w) => w.id === lw.id)) {
              workspaces.push({
                ...lw,
                ownerId: lw.ownerId || uid,
                localFallback: true,
                membersHydrated: true,
                hydratedFor: uid,
                membersHydratedAt: Date.now()
              })
              seenNames.add(String(lw.name || '').toLowerCase())
            }
          }

          // Group lightweight project_members rows for uncached projects.
          const pmByProject = {}
          for (const m of uncachedPmRes?.data || []) {
            if (!pmByProject[m.project_id]) pmByProject[m.project_id] = []
            pmByProject[m.project_id].push(m)
          }

          for (const p of this.projects || []) {
            const wsId = `proj-${p.id}`
            // Skip synthesizing a legacy project-workspace when this project already belongs to a real workspace!
            const belongsToWorkspace = Boolean(
              (p.workspaceId && workspaces.some((w) => w.id === p.workspaceId)) ||
              workspaces.some((w) => w.linkedProjectId === p.id)
            )
            if (belongsToWorkspace) continue

            const cachedProj = !force ? this.projectCache[p.id] : null
            const reuseActive = !force && p.id === this.selected && this.members.length > 0
            if (reuseActive || (cachedProj && cachedProj.userId === uid && Date.now() - cachedProj.fetchedAt < TEAM_WORKSPACES_TTL_MS)) {
              const srcMembers = reuseActive ? this.members : cachedProj.members
              const srcInvites = reuseActive ? this.invites : cachedProj.invites
              const activeMembers = (srcMembers || []).map((m) => ({
                id: m.id,
                name: m.name,
                email: m.email || '',
                initials: m.initials || initialsFor(m.name),
                color: m.color || colorForUser(m.id || m.name),
                role: m.role || 'member',
                status: 'active'
              }))
              const pending = (srcInvites || [])
                .filter((inv) => inv.email && !activeMembers.some((m) => m.email.toLowerCase() === inv.email.toLowerCase()))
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
              workspaces.push({
                id: wsId,
                name: p.name,
                ownerId: p.ownerId || activeMembers.find((m) => m.role === 'owner')?.id || null,
                linkedProjectId: p.id,
                source: 'project',
                members: allMembers,
                membersHydrated: true,
                hydratedFor: uid,
                membersHydratedAt: Date.now()
              })
              seenNames.add(String(p.name).toLowerCase())
              continue
            }

            // Preserve already-hydrated details for unchanged project workspaces if still fresh;
            // otherwise populate lightweight roster using cached profiles & hydrate full details on demand.
            const prevWs = existingById[wsId]
            if (!force && prevWs?.membersHydrated && prevWs.hydratedFor === uid && Date.now() - (prevWs.membersHydratedAt || 0) < TEAM_WORKSPACES_TTL_MS) {
              workspaces.push(prevWs)
              seenNames.add(String(p.name).toLowerCase())
              continue
            }

            const pmRows = pmByProject[p.id] || []
            if (!pmRows.length) continue
            const lightMembers = pmRows.map((m, i) => {
              const prof = this.profileCache[m.user_id] || {}
              const name = prof.display_name || prof.email || (m.user_id === uid ? 'You' : `Member ${i + 1}`)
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
            workspaces.push({
              id: wsId,
              name: p.name,
              ownerId: p.ownerId || lightMembers.find((m) => m.role === 'owner')?.id || null,
              linkedProjectId: p.id,
              source: 'project',
              members: lightMembers,
              membersHydrated: false,
              hydratedFor: '',
              membersHydratedAt: 0
            })
            seenNames.add(String(p.name).toLowerCase())
          }

          this.teamWorkspaces = workspaces
          this.workspacesLoaded = true
          this.workspacesLoadedAt = Date.now()
          this.workspacesLoadedFor = uid

          // Hydrate ONLY the currently selected workspace's full details (profiles + pending invites) in the background.
          const targetId = activeWorkspaceId || workspaces.find((w) => w.linkedProjectId === this.selected)?.id || workspaces[0]?.id || ''
          if (targetId) {
            const targetWs = workspaces.find((w) => w.id === targetId)
            if (targetWs && !targetWs.membersHydrated) {
              this.ensureWorkspaceMembersLoaded(targetId)
            }
          }
          this.subscribeWorkspaceRealtime()
          return this.teamWorkspaces
        } finally {
          this.loadingWorkspaces = false
          _inFlightTeamWorkspaces = null
        }
      })()

      _inFlightTeamWorkspaces = run
      return run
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
          const isPermDenied = String(error?.code || '') === '42501' || /permission denied/i.test(String(error?.message || ''))
          if (isMissingTableError(error) || isPermDenied) {
            if (isMissingTableError(error)) this.teamWorkspacesTableMissing = true
            const ws = {
              id: `ws-${Date.now()}`,
              name: cleanName,
              ownerId: auth.user.id,
              linkedProjectId: null,
              source: 'workspace',
              localFallback: true,
              members: [selfMember],
              membersHydrated: true
            }
            this.teamWorkspaces.unshift(ws)
            saveStoredWorkspaces(this.teamWorkspaces.filter((w) => w.localFallback), auth.user?.id)
            this.notify(
              isPermDenied
                ? `Created workspace "${cleanName}" locally — run migration-fix-table-privileges.sql in Supabase to sync workspaces across devices.`
                : `Created workspace "${cleanName}" (saved in browser — run migration-workspaces.sql in Supabase to sync across devices).`
            )
            return ws
          }
          this.notify(dbError('create the workspace', error))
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
          members: [selfMember],
          membersHydrated: true,
          hydratedFor: auth.user.id,
          membersHydratedAt: Date.now()
        }
        this.teamWorkspaces.unshift(ws)
        this.workspacesLoadedAt = Date.now()
        this.workspacesLoadedFor = auth.user.id
        this.subscribeWorkspaceRealtime()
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

      const auth = useAuthStore()
      const perms = getWorkspacePermissions(ws, auth.user, { isDemoMode })
      if (!perms.canInvite) {
        this.notify(`Only the owner of "${ws.name}" can invite new members.`)
        return false
      }

      if (ws.members.some((m) => String(m.email || '').toLowerCase() === normalized)) {
        this.notify(`${normalized} is already in ${ws.name}.`)
        return false
      }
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
        if (ok) {
          this.invalidateProjectCache(ws.linkedProjectId)
          await this.ensureWorkspaceMembersLoaded(ws.id, { force: true })
          this.workspacesLoadedAt = Date.now()
        }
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
        const { data: acceptedWsId, error: rpcErr } = await supabase.rpc('accept_workspace_invite', { invite_member_id: memberRowId })
        let resolvedWsId = acceptedWsId || ''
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
          resolvedWsId = row.workspace_id || ''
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
        // Reload both projects and team workspaces so the joined workspace & its projects immediately appear
        _projectsLoadedAt = 0
        this.workspacesLoaded = false
        this.workspacesLoadedAt = 0
        await this.loadWorkspace({ force: true })
        await this.loadTeamWorkspaces({ force: true, activeWorkspaceId: resolvedWsId || undefined })
        const joinedWs = this.teamWorkspaces.find((w) => w.id === resolvedWsId)
        const targetProj = this.projects.find(
          (p) => (resolvedWsId && p.workspaceId === resolvedWsId) || (joinedWs?.linkedProjectId && p.id === joinedWs.linkedProjectId)
        )
        if (targetProj) {
          await this.selectProject(targetProj.id)
          this.setOverviewStage('dashboard')
        }
        const label = joinedWs?.name ? `workspace "${joinedWs.name}"` : 'the workspace'
        const who = auth.displayName || auth.user?.email || 'A teammate'
        await this.broadcastInviteAccepted({
          workspaceId: resolvedWsId,
          projectId: targetProj?.id || joinedWs?.linkedProjectId || '',
          workspaceName: joinedWs?.name || targetProj?.name || 'the workspace',
          userName: who,
          userEmail: myEmail,
          userId: auth.user?.id || ''
        })
        this.notifyMemberAcceptedOnce({
          key: `accept:${resolvedWsId}:${auth.user?.id || myEmail || who}`,
          message: `${who} accepted the invitation and joined "${joinedWs?.name || 'the workspace'}".`
        })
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
      const auth = useAuthStore()
      const perms = getWorkspacePermissions(ws, auth.user, { isDemoMode })
      const target = ws.members.find((m) => m.email === memberKey || m.id === memberKey || m.rowId === memberKey)
      if (!target) return false
      if (!perms.canRemoveTarget(target)) {
        this.notify(
          target.role === 'owner'
            ? 'The workspace owner cannot be removed.'
            : `Only the owner of "${ws.name}" can remove members or cancel invitations.`
        )
        return false
      }

      const isPending = isWorkspacePendingStatus(target.status)
      const targetEmail = String(target.email || '').toLowerCase()

      // Perform backend deletion FIRST in shared mode so UI never diverges if RLS rejects.
      // Historical tasks, contributions, and financial records are intentionally preserved.
      if (!isDemoMode && !ws.localFallback && !this.teamWorkspacesTableMissing) {
        if (ws.source === 'workspace' && target.rowId) {
          const { error } = await supabase.from('team_workspace_members').delete().eq('id', target.rowId)
          if (error) {
            this.notify(dbError(isPending ? 'cancel the invitation' : 'remove this member'))
            return false
          }
        } else if (ws.source === 'project' && ws.linkedProjectId) {
          if (isPending && target.rowId) {
            const { error } = await supabase.from('project_invites').delete().eq('id', target.rowId)
            if (error) {
              this.notify(dbError('cancel the invitation'))
              return false
            }
          } else if (target.id) {
            const { error } = await supabase
              .from('project_members')
              .delete()
              .eq('project_id', ws.linkedProjectId)
              .eq('user_id', target.id)
            if (error) {
              this.notify(dbError('remove this member'))
              return false
            }
          }
        }
      }

      ws.members = ws.members.filter((m) => m !== target)
      if (ws.linkedProjectId) {
        if (targetEmail) {
          const invite = this.invites.find((i) => String(i.email || '').toLowerCase() === targetEmail)
          if (invite) {
            this.invites = this.invites.filter((i) => i !== invite)
            if (!isDemoMode && ws.source === 'workspace' && invite.id && !String(invite.id).startsWith('invite-')) {
              await supabase.from('project_invites').delete().eq('id', invite.id)
            }
          }
        }
        if (this.selected === ws.linkedProjectId && target.id && !isPending) {
          this.members = this.members.filter((m) => m.id !== target.id)
        }
        this.invalidateProjectCache(ws.linkedProjectId)
      }

      if (isDemoMode) {
        saveStoredWorkspaces(this.teamWorkspaces)
      } else if (ws.localFallback || this.teamWorkspacesTableMissing) {
        saveStoredWorkspaces(this.teamWorkspaces.filter((w) => w.localFallback), auth.user?.id)
      }
      this.workspacesLoadedAt = Date.now()
      this.notify(
        isPending
          ? `Cancelled invitation for ${target.email || target.name}.`
          : `Removed ${target.name} from "${ws.name}".`
      )
      return true
    },

    inspectWorkspaceDuplicates() {
      return inspectWorkspaceProjectAssociations(this.teamWorkspaces, this.projects)
    },

    async renameTeamWorkspace({ workspaceId, name }) {
      const cleanName = String(name || '').trim()
      if (!cleanName) {
        this.notify('Workspace name cannot be empty.')
        return false
      }
      if (cleanName.length > 50) {
        this.notify('Workspace name must be 50 characters or fewer.')
        return false
      }
      const ws = this.teamWorkspaces.find((w) => w.id === workspaceId)
      if (!ws) return false
      const auth = useAuthStore()
      const perms = getWorkspacePermissions(ws, auth.user, { isDemoMode })
      if (!perms.canRenameWorkspace) {
        this.notify(`Only the owner can rename "${ws.name}".`)
        return false
      }
      if (ws.name === cleanName) return true
      // Renaming a workspace NEVER renames associated projects, changes workspace ID,
      // creates another workspace, or modifies membership records.
      if (ws.source === 'project') {
        this.notify('Legacy project-only spaces cannot be renamed separately from their project.')
        return false
      }
      if (!isDemoMode && !ws.localFallback && !this.teamWorkspacesTableMissing) {
        const { error } = await supabase
          .from('team_workspaces')
          .update({ name: cleanName })
          .eq('id', ws.id)
        if (error) {
          this.notify(dbError('rename the workspace'))
          return false
        }
      }
      ws.name = cleanName
      if (isDemoMode) {
        saveStoredWorkspaces(this.teamWorkspaces)
      } else if (ws.localFallback || this.teamWorkspacesTableMissing) {
        saveStoredWorkspaces(this.teamWorkspaces.filter((w) => w.localFallback), auth.user?.id)
      }
      this.workspacesLoadedAt = Date.now()
      this.notify(`Renamed workspace to "${cleanName}".`)
      return true
    },

    async leaveTeamWorkspace(workspaceId) {
      const ws = this.teamWorkspaces.find((w) => w.id === workspaceId)
      if (!ws) return false
      const auth = useAuthStore()
      const uid = auth.user?.id || ''
      const perms = getWorkspacePermissions(ws, auth.user, { isDemoMode })
      if (!perms.canLeaveWorkspace) {
        this.notify(
          perms.isOwner
            ? 'Workspace owners cannot leave their own workspace. Delete the workspace instead.'
            : 'You are not an active member of this workspace.'
        )
        return false
      }

      // Only delete the leaving user's membership rows across the workspace and
      // ALL projects belonging to it; historical tasks, contributions, and
      // financial records remain intact.
      const workspaceProjects = projectsForWorkspace(ws, this.projects)
      const affectedProjectIds = [...new Set([
        ...workspaceProjects.map((p) => p.id),
        ...(ws.linkedProjectId ? [ws.linkedProjectId] : [])
      ].filter(Boolean))]

      if (!isDemoMode && !ws.localFallback && !this.teamWorkspacesTableMissing) {
        if (ws.source === 'workspace') {
          const { error } = await supabase
            .from('team_workspace_members')
            .delete()
            .eq('workspace_id', ws.id)
            .eq('user_id', uid)
          if (error) {
            this.notify(dbError('leave this workspace'))
            return false
          }
        }
        if (affectedProjectIds.length) {
          const { error } = await supabase
            .from('project_members')
            .delete()
            .in('project_id', affectedProjectIds)
            .eq('user_id', uid)
          if (error) {
            this.notify(dbError('leave this workspace'))
            return false
          }
        }
      }

      const leftName = ws.name
      this.teamWorkspaces = this.teamWorkspaces.filter((w) => w.id !== workspaceId)
      if (isDemoMode) {
        saveStoredWorkspaces(this.teamWorkspaces)
      } else if (ws.localFallback || this.teamWorkspacesTableMissing) {
        saveStoredWorkspaces(this.teamWorkspaces.filter((w) => w.localFallback), uid)
      }

      if (affectedProjectIds.length) {
        const affectedSet = new Set(affectedProjectIds)
        for (const pid of affectedProjectIds) {
          this.invalidateProjectCache(pid)
          delete this.contexts[pid]
          delete this.overviewStages[pid]
        }
        this.projects = this.projects.filter((p) => !affectedSet.has(p.id))
        if (affectedSet.has(this.selected)) {
          this.unsubscribeRealtime()
      this.unsubscribeWorkspaceRealtime()
      _notifiedAcceptKeys.clear()
          const nextProj = this.projects[0] || null
          if (nextProj) {
            await this.selectProject(nextProj.id)
          } else {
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
        }
      }

      this.workspacesLoadedAt = Date.now()
      this.notify(`You left "${leftName}".`)
      return true
    },

    // Remove a member from ONE project without removing their parent workspace
    // membership or their participation in sibling projects.
    async removeProjectParticipant(projectId, memberId) {
      if (!projectId || !memberId) return false
      const project = this.projects.find((p) => p.id === projectId)
      if (!project) return false
      const auth = useAuthStore()
      if (!isDemoMode && project.ownerId && auth.user?.id && project.ownerId !== auth.user.id) {
        this.notify('Only the project owner can remove participants from this project.')
        return false
      }
      if (!isDemoMode) {
        const { error } = await supabase
          .from('project_members')
          .delete()
          .eq('project_id', projectId)
          .eq('user_id', memberId)
          .neq('role', 'owner')
        if (error) {
          this.notify(dbError('remove this participant from the project'))
          return false
        }
      }
      if (this.selected === projectId) {
        this.members = this.members.filter((m) => m.id !== memberId)
      }
      this.invalidateProjectCache(projectId)
      this.notify('Removed participant from this project (workspace membership preserved).')
      return true
    },

    // ===== Leave Workspace Request, Approval & Withdrawal Safeguard =====
    async loadLeaveRequests(workspaceId = '') {
      const auth = useAuthStore()
      const uid = isDemoMode ? 'demo' : (auth.user?.id || '')
      if (!uid) return []

      const localReqs = readScopedJson(LEAVE_REQ_PREFIX, uid) || []
      if (isDemoMode || this.leaveRequestsTableMissing) {
        this.leaveRequests = Array.isArray(localReqs) ? localReqs : []
        return workspaceId ? this.leaveRequests.filter((r) => r.workspaceId === workspaceId) : this.leaveRequests
      }

      let query = supabase
        .from('workspace_leave_requests')
        .select('id,workspace_id,user_id,reason,status,reviewed_by,reviewed_at,created_at')
        .order('created_at', { ascending: false })
      if (workspaceId && /^[0-9a-f-]{36}$/i.test(workspaceId)) {
        query = query.eq('workspace_id', workspaceId)
      }
      const { data, error } = await query
      if (error) {
        if (isMissingTableError(error)) {
          this.leaveRequestsTableMissing = true
          this.leaveRequests = Array.isArray(localReqs) ? localReqs : []
        }
        return this.leaveRequests
      }

      const mapped = (data || []).map((row) => {
        const ws = this.teamWorkspaces.find((w) => w.id === row.workspace_id)
        const member = ws?.members?.find((m) => m.id === row.user_id)
        const prof = this.profileCache[row.user_id]
        return {
          id: row.id,
          workspaceId: row.workspace_id,
          userId: row.user_id,
          userName: member?.name || prof?.display_name || prof?.email || 'Workspace member',
          userEmail: member?.email || prof?.email || '',
          reason: row.reason || '',
          status: row.status || LEAVE_REQUEST_STATUS.PENDING,
          reviewedBy: row.reviewed_by || null,
          reviewedAt: row.reviewed_at || null,
          createdAt: row.created_at || new Date().toISOString()
        }
      })

      if (workspaceId) {
        const others = this.leaveRequests.filter((r) => r.workspaceId !== workspaceId)
        this.leaveRequests = [...mapped, ...others]
      } else {
        this.leaveRequests = mapped
      }
      return workspaceId ? mapped : this.leaveRequests
    },

    async requestLeaveWorkspace({ workspaceId, reason = '' }) {
      const ws = this.teamWorkspaces.find((w) => w.id === workspaceId)
      const auth = useAuthStore()
      const check = validateLeaveRequestSubmission({
        workspace: ws,
        user: auth.user,
        existingRequests: this.leaveRequests,
        isDemoMode
      })
      if (!check.ok) {
        this.notify(check.error)
        return { ok: false, error: check.error }
      }

      const uid = isDemoMode ? 'demo-member' : auth.user.id
      const cleanReason = String(reason || '').trim().slice(0, 300)
      const selfName = auth.displayName || auth.user?.email || 'Member'
      const selfEmail = auth.user?.email || ''

      if (!isDemoMode && !ws.localFallback && !this.leaveRequestsTableMissing && ws.source === 'workspace') {
        const { data, error } = await supabase
          .from('workspace_leave_requests')
          .insert({
            workspace_id: workspaceId,
            user_id: uid,
            reason: cleanReason,
            status: LEAVE_REQUEST_STATUS.PENDING
          })
          .select('*')
          .single()
        if (error) {
          if (isMissingTableError(error)) {
            this.leaveRequestsTableMissing = true
          } else {
            this.notify(dbError('submit your leave request', error))
            return { ok: false, error: error.message }
          }
        } else if (data) {
          const reqObj = {
            id: data.id,
            workspaceId: data.workspace_id,
            userId: data.user_id,
            userName: selfName,
            userEmail: selfEmail,
            reason: data.reason || '',
            status: data.status,
            createdAt: data.created_at
          }
          this.leaveRequests.unshift(reqObj)
          this.notify(`Leave request submitted for "${ws.name}". You can withdraw it anytime before owner approval.`)
          return { ok: true, request: reqObj }
        }
      }

      // Demo or pre-migration local fallback
      const localObj = {
        id: `lr-${Date.now()}`,
        workspaceId,
        userId: uid,
        userName: selfName,
        userEmail: selfEmail,
        reason: cleanReason,
        status: LEAVE_REQUEST_STATUS.PENDING,
        createdAt: new Date().toISOString()
      }
      this.leaveRequests.unshift(localObj)
      writeScopedJson(LEAVE_REQ_PREFIX, isDemoMode ? 'demo' : uid, this.leaveRequests)
      this.notify(`Leave request submitted for "${ws.name}". You can withdraw it anytime before owner approval.`)
      return { ok: true, request: localObj }
    },

    async withdrawLeaveRequest(requestId) {
      const req = this.leaveRequests.find((r) => r.id === requestId)
      const auth = useAuthStore()
      if (!canWithdrawLeaveRequest(req, auth.user, { isDemoMode })) {
        this.notify('Only your own pending leave request can be withdrawn.')
        return false
      }

      if (!isDemoMode && !this.leaveRequestsTableMissing && /^[0-9a-f-]{36}$/i.test(String(requestId))) {
        const { error } = await supabase
          .from('workspace_leave_requests')
          .update({ status: LEAVE_REQUEST_STATUS.WITHDRAWN })
          .eq('id', requestId)
          .eq('status', LEAVE_REQUEST_STATUS.PENDING)
        if (error && !isMissingTableError(error)) {
          this.notify(dbError('withdraw your leave request', error))
          return false
        }
      }

      req.status = LEAVE_REQUEST_STATUS.WITHDRAWN
      req.reviewedAt = new Date().toISOString()
      const scope = isDemoMode ? 'demo' : (auth.user?.id || '')
      if (isDemoMode || this.leaveRequestsTableMissing) {
        writeScopedJson(LEAVE_REQ_PREFIX, scope, this.leaveRequests)
      }
      this.notify('Leave request withdrawn. Your workspace membership remains active.')
      return true
    },

    async approveLeaveRequest(requestId) {
      const req = this.leaveRequests.find((r) => r.id === requestId)
      const ws = req ? this.teamWorkspaces.find((w) => w.id === req.workspaceId) : null
      const auth = useAuthStore()
      if (!canReviewLeaveRequest(req, ws, auth.user, { isDemoMode })) {
        this.notify('Only the workspace owner can approve pending leave requests.')
        return false
      }

      const affectedProjectIds = projectsForWorkspace(ws, this.projects).map((p) => p.id)

      if (!isDemoMode && !ws.localFallback && !this.leaveRequestsTableMissing && /^[0-9a-f-]{36}$/i.test(String(requestId))) {
        const { error: rpcErr } = await supabase.rpc('approve_workspace_leave_request', { request_id: requestId })
        if (rpcErr) {
          // Fallback if RPC isn't deployed yet
          const { error: updErr } = await supabase
            .from('workspace_leave_requests')
            .update({ status: LEAVE_REQUEST_STATUS.APPROVED, reviewed_by: auth.user.id, reviewed_at: new Date().toISOString() })
            .eq('id', requestId)
          if (updErr) {
            this.notify(dbError('approve the leave request', updErr))
            return false
          }
          await supabase
            .from('team_workspace_members')
            .delete()
            .eq('workspace_id', ws.id)
            .eq('user_id', req.userId)
            .neq('role', 'owner')
          if (affectedProjectIds.length) {
            await supabase
              .from('project_members')
              .delete()
              .in('project_id', affectedProjectIds)
              .eq('user_id', req.userId)
              .neq('role', 'owner')
          }
        }
      }

      req.status = LEAVE_REQUEST_STATUS.APPROVED
      req.reviewedBy = auth.user?.id || 'owner'
      req.reviewedAt = new Date().toISOString()

      // Remove member from workspace roster and active project roster (historical tasks/expenses preserved!)
      ws.members = (ws.members || []).filter((m) => m.id !== req.userId && (!req.userEmail || m.email?.toLowerCase() !== req.userEmail.toLowerCase()))
      if (affectedProjectIds.includes(this.selected)) {
        this.members = this.members.filter((m) => m.id !== req.userId)
      }
      for (const pid of affectedProjectIds) this.invalidateProjectCache(pid)

      const scope = isDemoMode ? 'demo' : (auth.user?.id || '')
      if (isDemoMode || this.leaveRequestsTableMissing) {
        writeScopedJson(LEAVE_REQ_PREFIX, scope, this.leaveRequests)
        if (isDemoMode) saveStoredWorkspaces(this.teamWorkspaces)
      }
      this.notify(`Approved leave request for ${req.userName}. Historical contributions and financial records are preserved.`)
      return true
    },

    async rejectLeaveRequest(requestId) {
      const req = this.leaveRequests.find((r) => r.id === requestId)
      const ws = req ? this.teamWorkspaces.find((w) => w.id === req.workspaceId) : null
      const auth = useAuthStore()
      if (!canReviewLeaveRequest(req, ws, auth.user, { isDemoMode })) {
        this.notify('Only the workspace owner can decline pending leave requests.')
        return false
      }

      if (!isDemoMode && !this.leaveRequestsTableMissing && /^[0-9a-f-]{36}$/i.test(String(requestId))) {
        const { error } = await supabase
          .from('workspace_leave_requests')
          .update({ status: LEAVE_REQUEST_STATUS.REJECTED, reviewed_by: auth.user.id, reviewed_at: new Date().toISOString() })
          .eq('id', requestId)
          .eq('status', LEAVE_REQUEST_STATUS.PENDING)
        if (error && !isMissingTableError(error)) {
          this.notify(dbError('decline the leave request', error))
          return false
        }
      }

      req.status = LEAVE_REQUEST_STATUS.REJECTED
      req.reviewedBy = auth.user?.id || 'owner'
      req.reviewedAt = new Date().toISOString()
      const scope = isDemoMode ? 'demo' : (auth.user?.id || '')
      if (isDemoMode || this.leaveRequestsTableMissing) {
        writeScopedJson(LEAVE_REQ_PREFIX, scope, this.leaveRequests)
      }
      this.notify(`Declined leave request for ${req.userName}.`)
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
      const perms = getWorkspacePermissions(ws, auth.user, { isDemoMode })
      if (!perms.canDeleteWorkspace) {
        this.notify(`Only the team owner can delete "${ws.name}".`)
        return false
      }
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
    saveContributionSetup({
      fileName = '',
      fileSize = 0,
      fileMimeType = '',
      fileBase64 = '',
      content = '',
      extractedFacts = null,
      teamSize = 4,
      assignedMembers = [],
      enterSpace = false
    }) {
      if (!String(content).trim() && !fileBase64) return false
      this.contributionDoc = { fileName, fileSize, fileMimeType, fileBase64, content }
      this.extractedFacts = extractedFacts || null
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
      this.planValidation = null
      this.analysisStatus = 'idle'
      this.analysisError = ''
      this.analyzedDocFingerprint = ''
      if (enterSpace) {
        if (this.project) this.project.onboarded = true
        this.overviewStage = 'dashboard'
        this.overviewStages[this.selected] = 'dashboard'
      } else {
        this.overviewStage = 'analysis'
        this.overviewStages[this.selected] = 'analysis'
        this.notify(`Starting AI analysis for ${this.teamSize} ${this.teamSize === 1 ? 'person' : 'people'}.`)
      }
      const targetProjectId = this.selected
      this.persistProjectAnalysisContext(targetProjectId)

      // Opportunistically persist extracted brief to Supabase knowledge base when authenticated
      // (non-blocking; gracefully ignored if RAG table is not provisioned)
      if (!isDemoMode && targetProjectId && /^[0-9a-f-]{36}$/i.test(targetProjectId) && String(content || '').trim()) {
        const briefTitle = `Assignment Brief / Rubric: ${fileName || 'Pasted Brief'}`
        const briefSourceId = fileName || 'brief'
        supabase
          .from('knowledge_documents')
          .upsert(
            {
              project_id: targetProjectId,
              source_type: 'rubric_brief',
              source_id: briefSourceId,
              title: briefTitle,
              content: String(content).trim().slice(0, 36000),
              content_hash: computeDocumentFingerprint(this.contributionDoc).slice(0, 64)
            },
            { onConflict: 'project_id,source_type,source_id' }
          )
          .then(() => {})
          .catch(() => {})
      }
      return true
    },

    /**
     * Deduplicated, project-isolated automatic & manual document analysis runner.
     * Prevents duplicate AI calls, isolates results per project ID, prevents stale
     * async responses from overwriting another project, and persists results cleanly.
     */
    async runDocumentAnalysis({
      projectId = this.selected,
      force = false,
      preserveManualEdits = false,
      memberPreferences = null,
      availability = null,
      calendarEvents = null
    } = {}) {
      const targetId = String(projectId || this.selected || '').trim()
      if (!targetId) return null

      const isActiveProject = this.selected === targetId
      const ctx = isActiveProject
        ? this.captureContext()
        : (this.contexts[targetId] || readAnalysisContext(this.currentStorageScope(), targetId))
      const doc = ctx?.contributionDoc || emptyContributionDoc()
      const hasDoc = Boolean(doc.fileName || String(doc.content || '').trim() || doc.fileBase64)
      if (!hasDoc) return null

      const fingerprint = computeDocumentFingerprint(doc)
      if (!force && ctx?.analyzedDocFingerprint === fingerprint && Array.isArray(ctx?.distributedTasks) && ctx.distributedTasks.length > 0) {
        return {
          reused: true,
          tasks: ctx.distributedTasks,
          validation: ctx.planValidation,
          summary: ctx.analysisSummary
        }
      }

      const inFlightKey = `${this.currentStorageScope()}:${targetId}:${fingerprint}`
      if (_inFlightDocumentAnalysis.has(inFlightKey)) {
        return _inFlightDocumentAnalysis.get(inFlightKey)
      }

      if (isActiveProject) {
        this.analysisStatus = 'analyzing'
        this.analysisError = ''
      }

      const targetProject = this.projects.find((p) => p.id === targetId) || this.project || { name: 'Project', due: '' }
      const existingDraftTasks = Array.isArray(ctx?.distributedTasks) ? ctx.distributedTasks : []
      const manualEdits = preserveManualEdits
        ? existingDraftTasks.filter((t) => t?.editedByUser)
        : []

      const taskPromise = (async () => {
        try {
          const auth = useAuthStore()
          const calendar = useCalendarStore()
          let resolvedPrefs = memberPreferences
          let resolvedAvail = availability
          if (!resolvedPrefs || !resolvedAvail) {
            const [{ useAvailabilityStore }, { useProductivityPreferencesStore }] = await Promise.all([
              import('./availability.js'),
              import('./productivityPreferences.js')
            ])
            if (!resolvedAvail) {
              resolvedAvail = useAvailabilityStore().forProject(targetId)
            }
            if (!resolvedPrefs) {
              const prodStore = useProductivityPreferencesStore()
              const uid = auth.user?.id || ''
              const memberList = isActiveProject ? this.teamWithInvites : (ctx?.members || this.teamWithInvites)
              const memberIds = memberList.map((m) => m?.id).filter(Boolean)
              let teamMap = {}
              if (memberIds.length) {
                try { teamMap = await prodStore.loadTeamPreferences(memberIds) } catch { teamMap = {} }
              }
              const activePrefs = { ...prodStore.prefs }
              resolvedPrefs = { ...teamMap }
              if (uid) resolvedPrefs[uid] = activePrefs
              const selfName = auth.displayName || this.displayName || ''
              if (selfName) resolvedPrefs[selfName] = activePrefs
              resolvedPrefs.You = activePrefs
            }
          }

          const membersForProject = isActiveProject
            ? this.teamWithInvites
            : (Array.isArray(ctx?.members) && ctx.members.length ? ctx.members : this.teamWithInvites)
          const eventsForProject = Array.isArray(calendarEvents)
            ? calendarEvents
            : calendar.events.filter((e) => e.project === targetId)
          const existingTasksForProject = this.tasks.filter((t) => t.project === targetId)

          const result = await analyzeDocumentForTasks({
            documentText: doc.content || '',
            fileName: doc.fileName || '',
            fileMimeType: doc.fileMimeType || '',
            fileBase64: doc.fileBase64 || '',
            members: membersForProject,
            memberPreferences: resolvedPrefs || {},
            availability: resolvedAvail || [],
            existingTasks: existingTasksForProject,
            projectName: targetProject.name || 'Project',
            projectDue: targetProject.due && targetProject.due !== 'TBD' ? targetProject.due : '',
            projectStartDate: ctx?.extractedFacts?.officialStartDate || '',
            today: this.today,
            timeZone: preferredTimeZone(),
            calendarEvents: eventsForProject,
            allowFallback: true
          })

          // Check if the target project's document changed while the request was in flight (stale guard)
          const latestCtx = this.selected === targetId
            ? this.captureContext()
            : (this.contexts[targetId] || readAnalysisContext(this.currentStorageScope(), targetId) || {})
          const latestFingerprint = computeDocumentFingerprint(latestCtx.contributionDoc || doc)
          if (latestFingerprint && latestFingerprint !== fingerprint) {
            return null
          }

          // Update extracted text if server decoded PDF/DOCX cleanly
          const updatedDoc = { ...(latestCtx.contributionDoc || doc) }
          if (result?.extractedDocumentText && !String(updatedDoc.content || '').trim()) {
            updatedDoc.content = result.extractedDocumentText
          }
          const finalFingerprint = computeDocumentFingerprint(updatedDoc)

          // Update project due date if document supplied one and project due was TBD/empty
          if (result?.detectedDeadline && targetProject && (!targetProject.due || targetProject.due === 'TBD')) {
            targetProject.due = result.detectedDeadline
            if (!isDemoMode && /^[0-9a-f-]{36}$/i.test(targetId)) {
              supabase.from('projects').update({ due_date: result.detectedDeadline }).eq('id', targetId).then(() => {}).catch(() => {})
            }
          }

          // Handle unreadable / clarification-needed documents honestly without fabricating tasks
          if (result?.needsClarification || result?.unreadableDocument || !Array.isArray(result?.tasks) || !result.tasks.length) {
            const msg = result?.reply || 'No usable tasks could be extracted from this document. Please check the file or paste the requirements.'
            const nextCtx = {
              ...latestCtx,
              contributionDoc: updatedDoc,
              extractedFacts: result?.extractedFacts || latestCtx.extractedFacts || null,
              planValidation: result?.validation || null,
              analysisSummary: result?.summary || '',
              analysisStatus: 'needs_clarification',
              analysisError: msg,
              analyzedDocFingerprint: finalFingerprint
            }
            this.contexts[targetId] = nextCtx
            writeAnalysisContext(this.currentStorageScope(), targetId, nextCtx)
            if (this.selected === targetId) {
              this.contributionDoc = updatedDoc
              this.extractedFacts = nextCtx.extractedFacts
              this.planValidation = nextCtx.planValidation
              this.analysisSummary = nextCtx.analysisSummary
              this.analysisStatus = 'needs_clarification'
              this.analysisError = msg
              this.analyzedDocFingerprint = finalFingerprint
            }
            return result
          }

          // Merge preserved manual edits if requested during re-analysis
          let finalTasks = result.tasks.map((t) => ({ ...t }))
          if (manualEdits.length) {
            const existingTitles = new Set(finalTasks.map((t) => String(t.title || '').trim().toLowerCase()))
            for (const edited of manualEdits) {
              const key = String(edited.title || '').trim().toLowerCase()
              if (!existingTitles.has(key)) {
                finalTasks.push({ ...edited, editedByUser: true })
              }
            }
          }
          suggestMissingAllocations(finalTasks, eventsForProject)

          const nextMessages = [
            ...(Array.isArray(latestCtx.analysisMessages) ? latestCtx.analysisMessages : []),
            {
              id: `a-init-${Date.now()}`,
              role: 'assistant',
              text: `${result.reply || result.summary || `Generated ${finalTasks.length} tasks across your team.`}\n\nTell me here what should be modified (assignee, priority, target date, official deadline, effort, or splitting a task).`
            }
          ].slice(-20)

          const nextCtx = {
            ...latestCtx,
            contributionDoc: updatedDoc,
            extractedFacts: result.extractedFacts || latestCtx.extractedFacts || null,
            planValidation: result.validation || null,
            distributedTasks: finalTasks,
            analysisSummary: result.summary || '',
            analysisInteractionId: result.interactionId || null,
            analysisMessages: nextMessages,
            analysisStatus: 'ready',
            analysisError: '',
            analyzedDocFingerprint: finalFingerprint
          }

          this.contexts[targetId] = nextCtx
          writeAnalysisContext(this.currentStorageScope(), targetId, nextCtx)

          // Persist recovered PDF/DOCX text into Supabase knowledge base if newly extracted
          if (!isDemoMode && /^[0-9a-f-]{36}$/i.test(targetId) && result?.extractedDocumentText) {
            supabase
              .from('knowledge_documents')
              .upsert(
                {
                  project_id: targetId,
                  source_type: 'rubric_brief',
                  source_id: updatedDoc.fileName || 'brief',
                  title: `Assignment Brief / Rubric: ${updatedDoc.fileName || 'Pasted Brief'}`,
                  content: String(updatedDoc.content || '').slice(0, 36000),
                  content_hash: finalFingerprint.slice(0, 64)
                },
                { onConflict: 'project_id,source_type,source_id' }
              )
              .then(() => {})
              .catch(() => {})
          }

          // Only mutate live reactive state if user is STILL viewing `targetId`
          if (this.selected === targetId) {
            this.contributionDoc = updatedDoc
            this.extractedFacts = nextCtx.extractedFacts
            this.planValidation = nextCtx.planValidation
            this.distributedTasks = nextCtx.distributedTasks
            this.analysisSummary = nextCtx.analysisSummary
            this.analysisInteractionId = nextCtx.analysisInteractionId
            this.analysisMessages = nextCtx.analysisMessages
            this.analysisStatus = 'ready'
            this.analysisError = ''
            this.analyzedDocFingerprint = finalFingerprint
          }

          return result
        } catch (err) {
          const errMsg = err?.message || 'Failed to analyze document with ILMU AI.'
          if (this.selected === targetId) {
            this.analysisStatus = 'error'
            this.analysisError = errMsg
          }
          throw err
        } finally {
          _inFlightDocumentAnalysis.delete(inFlightKey)
        }
      })()

      _inFlightDocumentAnalysis.set(inFlightKey, taskPromise)
      return taskPromise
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
    async applyDistributedTasksToProject({ mode = 'replace' } = {}) {
      if (!this.distributedTasks.length) return
      // Mark the project onboarded synchronously: route guards and tests may
      // read the flag before the async persistence steps settle.
      if (this.project) this.project.onboarded = true
      this.overviewStage = 'dashboard'
      this.overviewStages[this.selected] = 'dashboard'
      const isMerge = mode === 'merge'
      const existingForProject = this.tasks.filter((t) => t.project === this.selected)
      const preservedExisting = isMerge ? existingForProject : []
      const preservedTitles = new Set(preservedExisting.map((t) => String(t.title || '').trim().toLowerCase()))

      // Replace only this project's tasks (or merge non-duplicate tasks when mode === 'merge')
      const sourceToInsert = isMerge
        ? this.distributedTasks.filter((t) => !preservedTitles.has(String(t.title || '').trim().toLowerCase()))
        : this.distributedTasks

      const mapped = sourceToInsert.map((t, i) => {
        const est = parseEffortHours(t.estimatedHours ?? t.effort, 2)
        const officialDue = t.officialDeadline || t.due || this.today
        const rawTarget = isDateOnly(t.targetDate) ? t.targetDate : ''
        const targetDate = rawTarget && isDateOnly(officialDue) && rawTarget > officialDue
          ? officialDue
          : rawTarget
        return {
          id: Date.now() + i,
          project: this.selected,
          title: t.title.trim() || `Task ${i + 1}`,
          owner: t.owner || 'You',
          due: officialDue,
          targetDate,
          planningHistory: targetDate
            ? [buildPlanningHistoryEntry({
                type: 'target_set',
                newTarget: targetDate,
                reason: t.explanation || 'AI-planned target set ahead of official deadline.',
                actor: 'syncy'
              })]
            : [],
          estimatedHours: est,
          remainingHours: est,
          dependsOnTaskIds: Array.isArray(t.dependsOnTaskIds) ? t.dependsOnTaskIds : [],
          status: 'To do',
          priority: t.priority || 'Medium',
          effort: t.effort || `${est}h`
        }
      })
      if (isDemoMode) {
        const otherProjects = this.tasks.filter((t) => t.project !== this.selected)
        this.tasks = [...otherProjects, ...preservedExisting, ...mapped]
      } else {
        if (!isMerge) {
          const { error: deleteErr } = await supabase.from('tasks').delete().eq('project_id', this.selected)
          if (deleteErr) { this.notifyError(dbError('replace the previous tasks', deleteErr)); return false }
        }
        if (mapped.length) {
          const buildRows = ({ includePlanning = true, clearAssignee = false } = {}) =>
            mapped.map((t) => {
              const row = { project_id: this.selected, ...taskToDb(t, this.memberByName, { includePlanning, members: this.members, strictUuids: true }) }
              if (clearAssignee) row.assignee_id = null
              return row
            })
          let { error } = await supabase.from('tasks').insert(buildRows({ includePlanning: true }))
          if (error && (String(error.code || '') === '23503' || /assignee_id|foreign key/i.test(String(error.message || '')))) {
            const retryFk = await supabase.from('tasks').insert(buildRows({ includePlanning: true, clearAssignee: true }))
            error = retryFk.error
          }
          if (error && (isMissingColumnError(error) || String(error.code || '') === '22P02')) {
            const retry = await supabase.from('tasks').insert(buildRows({ includePlanning: false }))
            error = retry.error
            if (error && (String(error.code || '') === '23503' || /assignee_id|foreign key/i.test(String(error.message || '')))) {
              const retryBoth = await supabase.from('tasks').insert(buildRows({ includePlanning: false, clearAssignee: true }))
              error = retryBoth.error
            }
          }
          if (error) { this.notifyError(dbError('save the distributed tasks', error)); return false }
        }
        const { data } = await supabase.from('tasks').select('*').eq('project_id', this.selected)
        if (data) {
          this.tasks = data.map((row) => {
            const ui = taskFromDb(row, this.memberById)
            const matched = mapped.find((m) => m.title === ui.title && m.owner === ui.owner)
              || mapped.find((m) => m.title === ui.title)
            return {
              ...ui,
              ...(!row.assignee_id && matched?.owner ? { owner: matched.owner } : {}),
              ...(matched?.targetDate && !ui.targetDate ? { targetDate: matched.targetDate } : {}),
              ...(matched?.estimatedHours && ui.estimatedHours == null ? { estimatedHours: matched.estimatedHours, remainingHours: matched.remainingHours } : {}),
              ...(matched?.planningHistory?.length && !ui.planningHistory?.length ? { planningHistory: matched.planningHistory } : {})
            }
          })
        }
      }
      this.persistProjectAnalysisContext(this.selected)
      const calendar = useCalendarStore()
      const availabilityRows = useAvailabilityStore().forProject(this.selected)
      const existingProjectEvents = calendar.events.filter((e) => e.project === this.selected)

      // CRITICAL: Resolve sessions against the REAL persisted task records (real DB UUIDs in this.tasks),
      // never the pre-insert temporary `mapped` IDs!
      const persistedProjectTasks = this.tasks.filter((t) => t.project === this.selected)
      const usedTaskIds = new Set()
      const persistedPairs = []
      for (const mTask of mapped) {
        const match = persistedProjectTasks.find((pt) =>
          !usedTaskIds.has(String(pt.id)) &&
          normalizeTitleKey(pt.title) === normalizeTitleKey(mTask.title) &&
          String(pt.owner || '').toLowerCase() === String(mTask.owner || '').toLowerCase()
        ) || persistedProjectTasks.find((pt) =>
          !usedTaskIds.has(String(pt.id)) &&
          normalizeTitleKey(pt.title) === normalizeTitleKey(mTask.title)
        ) || mTask
        usedTaskIds.add(String(match.id))
        const source = this.distributedTasks.find(
          (d) => normalizeTitleKey(d.title) === normalizeTitleKey(mTask.title) && String(d.owner || '').toLowerCase() === String(mTask.owner || '').toLowerCase()
        ) || this.distributedTasks.find((d) => normalizeTitleKey(d.title) === normalizeTitleKey(mTask.title))
        persistedPairs.push({ task: match, source, effort: mTask.effort, targetDate: mTask.targetDate })
      }

      const targetTaskIds = persistedPairs.map((p) => String(p.task.id))
      // Non-target / preserved events (personal, team meetings, past/manual sessions, other tasks)
      const baseEvents = isMerge
        ? existingProjectEvents
        : existingProjectEvents.filter((e) => {
            const evTid = String(e.sourceTaskId || '')
            if (!evTid && (e.kind === 'team' || e.kind === 'personal' || e.kind === 'meeting')) return true
            if (e.date && this.today && e.date < this.today) return true
            return false
          })

      const allocated = []
      const unallocated = []
      const atRiskTasks = []
      for (const { task: t, source, effort, targetDate } of persistedPairs) {
        const officialDue = isDateOnly(t.due) ? t.due : ''
        const estHours = parseEffortHours(t.estimatedHours ?? effort ?? t.effort, 2)
        const effortCapMins = Math.max(30, Math.round(estHours * 60))
        const existingForTask = baseEvents.filter((e) => String(e.sourceTaskId || '') === String(t.id))
        let taskScheduledMins = computeNonOverlappingMinutes(existingForTask)

        const sessions = Array.isArray(source?.suggestedSessions)
          ? source.suggestedSessions.filter((s) => isDateOnly(s?.date) && parseTime(s?.start) !== null && parseTime(s?.end) !== null && parseTime(s.end) > parseTime(s.start))
          : []
        if (sessions.length) {
          let acceptedCount = 0
          sessions.forEach((sess, sIdx) => {
            const sMin = parseTime(sess.start)
            const eMin = parseTime(sess.end)
            const dur = eMin - sMin
            if (taskScheduledMins >= effortCapMins || taskScheduledMins + dur > effortCapMins + 15) {
              return
            }
            const candidate = {
              id: `ai-task-${this.selected}-${t.id}-${sIdx}`,
              project: this.selected,
              title: t.title,
              date: sess.date,
              start: formatTime(sMin),
              end: formatTime(eMin),
              kind: 'team-tasks',
              location: '',
              note: `AI working session · ${t.owner} · ${effort || `${estHours}h`}`,
              owner: t.owner,
              assigneeId: t.assigneeId || '',
              sourceTaskId: String(t.id),
              officialDeadline: officialDue
            }
            const conflictCheck = detectMemberScheduleConflicts({
              candidate,
              projectEvents: [...baseEvents, ...allocated],
              tasks: persistedProjectTasks,
              members: this.members,
              availabilityRows
            })
            if (!conflictCheck.pastDeadline && !conflictCheck.conflicts.some((c) => c.severity === 'error')) {
              allocated.push(candidate)
              taskScheduledMins += dur
              acceptedCount += 1
            }
          })
          if (acceptedCount === 0 && taskScheduledMins < effortCapMins) {
            unallocated.push({
              ...t,
              effort: effort || t.effort,
              estimatedHours: estHours,
              officialDeadline: officialDue,
              due: (targetDate && (!officialDue || targetDate <= officialDue)) ? targetDate : officialDue
            })
          }
        } else if (source && hasValidAllocation(source)) {
          const sMin = parseTime(source.allocatedStart)
          const eMin = parseTime(source.allocatedEnd)
          const dur = eMin - sMin
          const rawDate = source.allocatedDate || targetDate || t.targetDate || officialDue
          const candidate = {
            id: `ai-task-${this.selected}-${t.id}-0`,
            project: this.selected,
            title: t.title,
            date: rawDate,
            start: formatTime(sMin),
            end: formatTime(eMin),
            kind: 'team-tasks',
            location: '',
            note: `AI-allocated · ${t.owner} · ${effort || `${estHours}h`}`,
            owner: t.owner,
            assigneeId: t.assigneeId || '',
            sourceTaskId: String(t.id),
            officialDeadline: officialDue
          }
          const conflictCheck = detectMemberScheduleConflicts({
            candidate,
            projectEvents: [...baseEvents, ...allocated],
            tasks: persistedProjectTasks,
            members: this.members,
            availabilityRows
          })
          if (
            !conflictCheck.pastDeadline &&
            !conflictCheck.conflicts.some((c) => c.severity === 'error') &&
            taskScheduledMins + dur <= effortCapMins + 15
          ) {
            allocated.push(candidate)
            taskScheduledMins += dur
          } else if (taskScheduledMins < effortCapMins) {
            unallocated.push({
              ...t,
              effort: effort || t.effort,
              estimatedHours: estHours,
              officialDeadline: officialDue,
              due: (targetDate && (!officialDue || targetDate <= officialDue)) ? targetDate : officialDue
            })
          }
        } else if (taskScheduledMins < effortCapMins) {
          unallocated.push({
            ...t,
            effort: effort || t.effort,
            estimatedHours: estHours,
            officialDeadline: officialDue,
            due: (targetDate && (!officialDue || targetDate <= officialDue)) ? targetDate : officialDue
          })
        }
      }

      const { planned, atRiskTasks: plannerRiskTasks } = planTaskEvents({
        tasks: unallocated,
        projectId: this.selected,
        events: [...baseEvents, ...allocated],
        members: this.members,
        availability: availabilityRows,
        today: this.today
      })
      const proposedAll = [...allocated, ...planned]

      // Reconcile proposed sessions against existing events:
      // - In explicit user-confirmed Replace mode, replace obsolete future AI sessions while preserving
      //   completed/past sessions, personal events, and team meetings.
      // - In Merge mode, preserve all existing confirmed sessions and only add non-conflicting sessions.
      const reconciliation = reconcileProposedSessions({
        existingEvents: existingProjectEvents,
        proposedSessions: proposedAll,
        targetTaskIds: isMerge ? targetTaskIds : [...new Set([...targetTaskIds, ...existingProjectEvents.map((e) => String(e.sourceTaskId || '')).filter(Boolean)])],
        tasks: persistedProjectTasks,
        members: this.members,
        availabilityRows,
        today: this.today,
        preserveManualEdits: isMerge,
        allowPastDeadline: false,
        enforceEffortCap: true
      })

      if (!isMerge && reconciliation.toReplace.length) {
        await Promise.all(reconciliation.toReplace.map((ev) => calendar.remove(ev.id).catch(() => {})))
      }
      if (reconciliation.toAdd.length) {
        await calendar.addPlannedTaskEvents({ project: this.selected, events: reconciliation.toAdd })
      }
      this.syncTaskSlotsFromCalendar(this.selected)

      // Flag any tasks that could not fit their estimated effort before their official deadline
      const finalEvents = calendar.events.filter((e) => e.project === this.selected)
      for (const { task: t } of persistedPairs) {
        const linked = findEventsForTask(t, finalEvents, this.selected, '', persistedProjectTasks)
        const schedMins = computeNonOverlappingMinutes(linked)
        const reqMins = Math.round(parseEffortHours(t.estimatedHours ?? t.effort, 2) * 60)
        if (reqMins - schedMins >= 30 && isDateOnly(t.due)) {
          t.schedulingRisk = `Insufficient availability before official deadline (${t.due}): ${Math.round((schedMins / 60) * 10) / 10}h / ${Math.round((reqMins / 60) * 10) / 10}h scheduled. Consider reassigning or freeing slots.`
          atRiskTasks.push(t.title)
        }
      }
      // Merge at-risk flags from the shared planner (deadline already passed,
      // or partial schedule that reconciliation could not complete).
      for (const risk of plannerRiskTasks) {
        const flagged = persistedPairs.find((p) => String(p.task.id) === risk.taskId)?.task
        if (flagged && !atRiskTasks.includes(flagged.title)) {
          flagged.schedulingRisk = flagged.schedulingRisk || risk.reason
          atRiskTasks.push(flagged.title)
        }
      }

      const riskSuffix = atRiskTasks.length
        ? ` ${atRiskTasks.length} ${atRiskTasks.length === 1 ? 'task needs' : 'tasks need'} attention due to limited availability before the deadline.`
        : ''
      this.notify(`Saved ${persistedPairs.length} distributed tasks with ${reconciliation.unchanged.length + reconciliation.toAdd.length} scheduled work blocks.${riskSuffix}`)
      return true
    },
    leaveDemoWorkspace() { this.assistantOpen = false },
    resetNotice() {
      this.notice = ''
      this.noticeKind = 'success'
    }
  }
})
