<script setup>
defineOptions({ name: 'TaskDistributionPage' })
import { formatDate, isDateOnly, preferredTimeZone } from '../../utils/dateTime.js'
import { computed, nextTick, onActivated, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useProjectStore } from '../../stores/project'
import { useAuthStore } from '../../stores/auth'
import { useCalendarStore } from '../../stores/calendar'
import { useAvailabilityStore } from '../../stores/availability'
import { useProductivityPreferencesStore } from '../../stores/productivityPreferences'
import { useGithubStore } from '../../stores/github'
import { useGdocsStore } from '../../stores/gdocs'
import { taskCodeFor } from '../../stores/githubAnalytics'
import { unlockAnalysisRoute } from '../../stores/analysisRouteLock'
import { getInitials } from '../../utils/getInitials.js'
import { analyzeDocumentForTasks, refineTasksInConversation } from '../../services/ilmuService'
import { effortHours, planTaskEvents } from '../../stores/planner.js'
import {
  findEventsForTask,
  resolveMember,
  syncTaskNoteAssignee,
  isValidSlotTime,
  detectMemberScheduleConflicts,
  isLinkedTaskEvent,
  computeTaskSessionSummary,
  detectDuplicateTaskEvents,
  parseSlotMinutes,
  computeNonOverlappingMinutes
} from '../../utils/taskCalendarSync.js'
import {
  suggestMissingAllocations,
  memberWorkloadSummary,
  dailyTimeBlocks,
  hasValidAllocation,
  prettyTime,
  clashesWithEvents,
  taskEstimatedHours,
  taskScheduledHours,
  taskUnscheduledHours
} from '../../stores/allocation.js'
import Icon from '../../components/Icon.vue'
import ModalDropdown from '../../components/ModalDropdown.vue'
import TimeSlotPicker from '../../components/TimeSlotPicker.vue'
import Otter from '../../components/Otter.vue'
import AppSelect from '../../components/AppSelect.vue'
import { useThemeStore } from '../../stores/theme.js'
import '../analysis/analysis.css'

const s = useProjectStore()
const auth = useAuthStore()
const calendar = useCalendarStore()
const availabilityStore = useAvailabilityStore()
const prodStore = useProductivityPreferencesStore()
const g = useGithubStore()
const gd = useGdocsStore()
const themeStore = useThemeStore()
const router = useRouter()
const route = useRoute()
const planValidation = computed({
  get: () => s.planValidation,
  set: (val) => { s.planValidation = val }
})
const showSaveConfirm = ref(false)
const savingPlan = ref(false)
const refining = ref(false)

async function collectMemberPreferences() {
  const uid = auth.user?.id || ''
  const memberIds = s.teamWithInvites.map((m) => m?.id).filter(Boolean)
  let teamMap = {}
  if (memberIds.length) {
    try {
      teamMap = await prodStore.loadTeamPreferences(memberIds)
    } catch {
      teamMap = {}
    }
  }
  const activePrefs = { ...prodStore.prefs }
  const map = { ...teamMap }
  if (uid) map[uid] = activePrefs
  const selfName = auth.displayName || s.displayName || ''
  if (selfName) map[selfName] = activePrefs
  map.You = activePrefs
  return map
}

const hasDocument = computed(() => Boolean(s.contributionDoc.fileName || String(s.contributionDoc.content || '').trim() || s.contributionDoc.fileBase64))

/* Stage: 'analysis' (distribution result) → 'board' (after Save to overview).
   Only an explicit ?stage=analysis deep-link opens the analysis stage; the
   plain Task distribution tab always lands on the Task Progress board. */
const stage = ref(
  route.query.stage === 'analysis'
    ? 'analysis'
    : 'board'
)

watch(
  stage,
  (val) => {
    s.distributionStage = val
  },
  { immediate: true }
)

// Sidebar "Task distribution" tab clears the store flag while we're already
// mounted (same-route click skips navigation) — mirror that back to the view.
watch(
  () => s.distributionStage,
  (val) => {
    if (!val && stage.value === 'analysis') stage.value = 'board'
  }
)

onUnmounted(() => {
  s.distributionStage = ''
})

/* ===== Analysis conversation & refinement ===== */
const loading = computed(() => refining.value || s.analysisStatus === 'analyzing')
const errorMessage = ref('')
const effectiveErrorMessage = computed(() => errorMessage.value || (s.analysisStatus === 'error' || s.analysisStatus === 'needs_clarification' ? s.analysisError : ''))
const promptInput = ref('')
const chatScroll = ref(null)

async function scrollChatToBottom() {
  await nextTick()
  if (chatScroll.value) chatScroll.value.scrollTop = chatScroll.value.scrollHeight
}

function summarizeTaskChanges(beforeTasks, afterTasks) {
  const notes = []
  const byTitle = new Map(beforeTasks.map(t => [(t.title || '').toLowerCase(), t]))
  for (const t of afterTasks) {
    const prev = byTitle.get((t.title || '').toLowerCase())
    if (!prev) {
      notes.push(`+ Added "${t.title}" (${t.owner}, ${t.priority})`)
    } else {
      const diffs = []
      if (prev.owner !== t.owner) diffs.push(`owner: ${prev.owner} → ${t.owner}`)
      if (prev.priority !== t.priority) diffs.push(`priority: ${prev.priority} → ${t.priority}`)
      if (prev.due !== t.due) diffs.push(`due: ${prev.due || '—'} → ${t.due || '—'}`)
      if (prev.effort !== t.effort) diffs.push(`effort: ${prev.effort || '—'} → ${t.effort || '—'}`)
      if (diffs.length) notes.push(`• "${t.title}" (${diffs.join(', ')})`)
    }
  }
  return notes
}

const quickPrompts = [
  'Balance workload evenly across the team',
  'Add a final review and QA task',
  'Break down the largest task into smaller steps'
]
const activePrompt = ref('')

const memberLoad = computed(() =>
  s.teamWithInvites.map(m => {
    const owned = s.distributedTasks.filter(t => t.owner === m.name)
    const hours = Math.round(owned.reduce((sum, t) => sum + taskEstimatedHours(t), 0) * 10) / 10
    return { ...m, count: owned.length, hours }
  })
)

function effortPointsFor(task) {
  return taskEstimatedHours(task)
}

const projectCalendarEvents = computed(() => calendar.events.filter((e) => e.project === s.selected))
const workloadSummary = computed(() => memberWorkloadSummary(s.distributedTasks, s.teamWithInvites))
const dailyBlocks = computed(() => dailyTimeBlocks(s.distributedTasks))
const totalEstimatedHours = computed(() => workloadSummary.value.totals.totalEstimatedHours)
const totalScheduledHours = computed(() => workloadSummary.value.totals.totalScheduledHours)
const totalUnscheduledHours = computed(() => workloadSummary.value.totals.totalUnscheduledHours)
const hasManualDraftEdits = computed(() => s.distributedTasks.some((t) => t?.editedByUser))

function markTaskEdited(task) {
  if (task) {
    task.editedByUser = true
    const officialDue = isDateOnly(task.due) ? task.due : (isDateOnly(task.officialDeadline) ? task.officialDeadline : '')
    if (officialDue) {
      task.officialDeadline = officialDue
      if (isDateOnly(task.targetDate) && task.targetDate > officialDue) {
        task.targetDate = officialDue
      }
    }
    if (hasValidAllocation(task) && Array.isArray(task.suggestedSessions) && task.suggestedSessions.length) {
      const slotDate = task.allocatedDate || task.suggestedSessions[0].date || task.targetDate || officialDue
      task.suggestedSessions[0] = {
        ...task.suggestedSessions[0],
        date: slotDate,
        start: task.allocatedStart,
        end: task.allocatedEnd
      }
    }
    const sched = taskScheduledHours(task)
    const est = taskEstimatedHours(task)
    task.scheduledHours = sched
    task.unscheduledHours = Math.round(Math.max(0, est - sched) * 10) / 10
    const latestSession = Array.isArray(task.suggestedSessions) && task.suggestedSessions.length
      ? [...task.suggestedSessions].map((sess) => sess?.date).filter(isDateOnly).sort().pop() || ''
      : (isDateOnly(task.allocatedDate) ? task.allocatedDate : '')
    if (latestSession && officialDue && latestSession > officialDue) {
      task.schedulingRisk = `Scheduled work session (${latestSession}) is after the official deadline (${officialDue}).`
    } else if (typeof task.schedulingRisk === 'string' && task.schedulingRisk.startsWith('Scheduled work session (')) {
      task.schedulingRisk = ''
    }
  }
  s.persistProjectAnalysisContext(s.selected)
}

function taskClashes(task) {
  const officialDue = isDateOnly(task?.officialDeadline) ? task.officialDeadline : (isDateOnly(task?.due) ? task.due : '')
  const hasPastDeadlineSession = officialDue && Array.isArray(task?.suggestedSessions)
    && task.suggestedSessions.some((sess) => isDateOnly(sess?.date) && sess.date > officialDue)
  return Boolean(hasPastDeadlineSession || clashesWithEvents(task, projectCalendarEvents.value, s.members))
}
function slotLabel(task) {
  if (!hasValidAllocation(task)) return ''
  const slotDate = task.allocatedDate || task.suggestedSessions?.[0]?.date || ''
  const prefix = isDateOnly(slotDate)
    ? `${formatDate(slotDate, { weekday: 'short', day: 'numeric', month: 'short' })} · `
    : ''
  return `${prefix}${prettyTime(task.allocatedStart)} - ${prettyTime(task.allocatedEnd)}`
}

function workloadSnapshot() {
  const allTasks = [...s.projectTasks, ...s.distributedTasks]
  const eventsCount = calendar.events.filter(e => e.project === s.selected).length
  return {
    today: s.today,
    eventsCount,
    members: s.teamWithInvites.map(m => {
      const owned = allTasks.filter(t => t.owner === m.name)
      const totalPoints = owned.reduce((sum, t) => sum + effortPointsFor(t), 0)
      return { member: m.name, taskCount: owned.length, totalPoints }
    })
  }
}

function applyFairness(result) {
  s.distributedTasks = result.tasks
  s.analysisSummary = result.summary || ''
  s.analysisInteractionId = result.interactionId || null
  s.fairnessSummary = result.teamFairnessSummary || ''
  s.memberWorkloads = Array.isArray(result.memberWorkloads) && result.memberWorkloads.length
    ? result.memberWorkloads
    : s.teamWithInvites.map(m => {
        const assigned = result.tasks.filter(t => t.owner === m.name)
        const pts = Math.round(assigned.reduce((sum, t) => sum + effortPointsFor(t), 0) * 10) / 10
        return { member: m.name, previousPoints: 0, assignedPoints: pts, newTotalPoints: pts, fairnessNote: pts ? 'Balanced from estimated effort hours.' : 'No tasks assigned yet.' }
      })
  s.persistProjectAnalysisContext(s.selected)
}

async function runInitialAnalysis({ force = false, preserveManualEdits = false } = {}) {
  if (s.analysisStatus === 'analyzing' && !force) return
  if (!hasDocument.value) return
  const requestProject = s.selected
  errorMessage.value = ''
  showSaveConfirm.value = false
  await nextTick()

  try {
    const memberPreferences = await collectMemberPreferences()
    const result = await s.runDocumentAnalysis({
      projectId: requestProject,
      force,
      preserveManualEdits,
      memberPreferences,
      availability: availabilityStore.forProject(requestProject),
      calendarEvents: calendar.events.filter((e) => e.project === requestProject)
    })
    if (s.selected !== requestProject) return
    if (result?.tasks?.length) {
      await scrollChatToBottom()
    }
  } catch (err) {
    if (s.selected === requestProject) {
      errorMessage.value = err?.message || 'Failed to analyze document with ILMU AI.'
    }
  }
}

function handleManualReanalyze() {
  runInitialAnalysis({ force: true, preserveManualEdits: hasManualDraftEdits.value })
}

function maybeAutoAnalyze() {
  if (stage.value !== 'analysis') return
  if (!hasDocument.value) return
  if (s.analysisStatus === 'analyzing' || s.analysisStatus === 'needs_clarification') return
  const fp = s.documentFingerprint()
  const needsFreshRun = !s.distributedTasks.length || (fp && s.analyzedDocFingerprint && s.analyzedDocFingerprint !== fp)
  if (needsFreshRun) {
    runInitialAnalysis({ force: false })
  }
}

/* AI refine via conversation or quick prompts */
async function runRefine(promptOverride) {
  const text = String(typeof promptOverride === 'string' ? promptOverride : promptInput.value).trim()
  if (!text || loading.value) return
  if (typeof promptOverride !== 'string') promptInput.value = ''
  const requestProject = s.selected
  const before = s.distributedTasks.map(t => ({ ...t }))
  activePrompt.value = typeof promptOverride === 'string' ? text : ''
  s.analysisMessages.push({ id: 'u-' + Date.now(), role: 'user', text })
  refining.value = true
  errorMessage.value = ''
  await scrollChatToBottom()
  try {
    const memberPreferences = await collectMemberPreferences()
    const result = await refineTasksInConversation({
      message: text,
      currentTasks: s.distributedTasks,
      members: s.teamWithInvites,
      memberPreferences,
      availability: availabilityStore.forProject(s.selected),
      previousInteractionId: s.analysisInteractionId,
      history: s.analysisMessages.slice(0, -1),
      projectName: s.project.name,
      projectDue: s.project.due,
      projectStartDate: s.extractedFacts?.officialStartDate || '',
      documentText: s.contributionDoc.content || '',
      documentFacts: s.extractedFacts || null,
      today: s.today,
      timeZone: preferredTimeZone(),
      calendarEvents: calendar.events.filter((e) => e.project === s.selected),
      workloadSnapshot: workloadSnapshot(),
      allowFallback: true
    })
    if (s.selected !== requestProject) return
    if (result?.validation) planValidation.value = result.validation
    const changeLines = []
    if (Array.isArray(result?.tasks) && result.tasks.length) {
      suggestMissingAllocations(result.tasks, calendar.events.filter((e) => e.project === s.selected), s.members)
      applyFairness(result)
      changeLines.push(...summarizeTaskChanges(before, result.tasks))
    }
    const header = changeLines.length
      ? `Modified:\n${changeLines.join('\n')}`
      : 'Task distribution reviewed.'
    const body = result?.reply || result?.summary || ''
    s.analysisMessages.push({
      id: 'a-' + Date.now(),
      role: 'assistant',
      text: body ? `${header}\n\n${body}` : header
    })
    s.persistProjectAnalysisContext(requestProject)
  } catch (err) {
    errorMessage.value = err?.message || 'Failed to update tasks with ILMU AI.'
  } finally {
    refining.value = false
    activePrompt.value = ''
    await scrollChatToBottom()
  }
}
function backToSetup() {
  router.push('/setup')
}

function backToProgress() {
  showSaveConfirm.value = false
  stage.value = 'board'
  if (route.query.stage) router.replace('/distribution')
  window.scrollTo({ top: 0 })
}

const futureTaskSessionCount = computed(() =>
  calendar.events.filter(
    (e) => e.project === s.selected && isLinkedTaskEvent(e) && (!s.today || !e.date || e.date >= s.today)
  ).length
)

function requestSaveToProject() {
  if (loading.value || !s.distributedTasks.length) return
  if ((s.projectTasks.length > 0 || futureTaskSessionCount.value > 0) && !showSaveConfirm.value) {
    showSaveConfirm.value = true
    return
  }
  saveToProject('replace')
}

async function saveToProject(mode = 'replace') {
  if (savingPlan.value) return
  savingPlan.value = true
  errorMessage.value = ''
  showSaveConfirm.value = false
  unlockAnalysisRoute()
  try {
    const ok = await s.applyDistributedTasksToProject({ mode })
    if (ok === false) {
      errorMessage.value = s.notice || 'Could not save the distributed tasks.'
      return
    }
    s.setOverviewStage('dashboard')
    if (s.project) s.project.onboarded = true
    stage.value = 'board'
    if (route.query.stage) router.replace('/distribution')
    window.scrollTo({ top: 0 })
  } catch (err) {
    errorMessage.value = err?.message || 'Could not save the distributed tasks.'
    s.notifyError(errorMessage.value)
  } finally {
    savingPlan.value = false
  }
}

watch(
  () => route.query.stage,
  (next) => {
    // Only an explicit deep-link (?stage=analysis, e.g. the dashboard brief
    // chip) opens the AI distribution stage. Any other entry — including the
    // sidebar Task distribution tab and plain navigation — always shows the
    // Task Progress board.
    if (next === 'analysis') stage.value = 'analysis'
    else if (route.name === 'distribution' && !next) stage.value = 'board'
  }
)

/* Only actionable tasks deserve calendar blocks: not Done (no work left) and
   assigned to someone (an Unassigned task is nobody's required work). */
function schedulableTasks() {
  return s.projectTasks.filter((t) => t.status !== 'Done' && t.owner && t.owner !== 'Unassigned')
}

function hydrateDistributedFromProject() {
  if (s.distributedTasks.length || !s.projectTasks.length || loading.value) return
  s.distributedTasks = schedulableTasks().map((t) => ({
    id: t.id,
    title: t.title,
    description: t.description || '',
    owner: t.owner || 'You',
    assigneeId: t.assigneeId || '',
    due: t.due || s.today,
    priority: t.priority || 'Medium',
    effort: t.effort || '2h'
  }))
  // Note: Do NOT passively invoke planTaskEvents / calendar.addPlannedTaskEvents
  // on mount, navigation, or watcher ticks — existing scheduled sessions are
  // already persisted in Supabase calendar_events, and unscheduled tasks render
  // cleanly without inserting duplicate DB rows on every visit.
}

watch(
  () => [stage.value, s.selected, hasDocument.value, s.documentFingerprint()],
  () => {
    showSaveConfirm.value = false
    if (stage.value === 'analysis') {
      maybeAutoAnalyze()
    } else if (!hasDocument.value) {
      hydrateDistributedFromProject()
    }
  }
)

watch(
  () => [s.selected, s.projectTasks.length],
  () => {
    if (!hasDocument.value) hydrateDistributedFromProject()
  }
)

function syncOnEntry() {
  if (route.query.stage === 'analysis') stage.value = 'analysis'
  if (stage.value === 'analysis' && hasDocument.value) {
    maybeAutoAnalyze()
  } else if (!hasDocument.value) {
    hydrateDistributedFromProject()
  }
}

function consumeTaskRouteQuery() {
  if (route.query.newTask === '1') {
    stage.value = 'board'
    openCreateTask('To do')
    router.replace({ path: '/distribution' })
    return
  }

  // Deep-link from Overview task cards: open the read-only Task Detail popup.
  if (route.query.viewTask) {
    stage.value = 'board'
    hydrateDistributedFromProject()
    const target = s.projectTasks.find((t) => String(t.id) === String(route.query.viewTask))
      || s.distributedTasks.find((t) => String(t.id) === String(route.query.viewTask))
    if (target) {
      openDetail(target)
    }
    router.replace({ path: '/distribution' })
    return
  }

  // Deep-link from the dashboard's deadline card / edit trigger: open edit mode directly.
  if (route.query.editTask) {
    stage.value = 'board'
    hydrateDistributedFromProject()
    const target = s.projectTasks.find((t) => String(t.id) === String(route.query.editTask))
      || s.distributedTasks.find((t) => String(t.id) === String(route.query.editTask))
    if (target) {
      openTaskEditModal(target)
    }
    router.replace({ path: '/distribution' })
  }
}

onMounted(() => {
  syncOnEntry()
  consumeTaskRouteQuery()
})

onActivated(() => {
  syncOnEntry()
  consumeTaskRouteQuery()
})

/* ===== Tasks board (copied from TasksPage) ===== */
const viewMode = ref('board')
const query = ref('')
const statusFilter = ref('All')
const ownerFilter = ref('All')
const onlyMe = ref(false)
const sortBy = ref('due')
const draggedTaskId = ref(null)

// Current user's roster name ('You' in demo mode; the synced member display
// name when signed in) so the Owner dropdown can pin and tag it with (Me).
const myMemberName = computed(() => {
  const display = auth.displayName
  if (display && s.teamWithInvites.some((m) => m.name === display)) return display
  return 'You'
})

// Owner dropdown options: Filter: All owners first, then the current user
// pinned directly below it, then the remaining roster in original order.
const ownerOptions = computed(() => {
  const rest = s.teamWithInvites.filter((m) => m.name !== myMemberName.value)
  const mine = s.teamWithInvites.find((m) => m.name === myMemberName.value)
  return [
    { value: 'All', label: 'Filter: All owners', menuLabel: 'All owners' },
    ...(mine ? [{ value: mine.name, label: `Owner: ${mine.name} (Me)`, menuLabel: `${mine.name} (Me)`, member: mine }] : []),
    ...rest.map((m) => ({ value: m.name, label: `Owner: ${m.name}`, menuLabel: m.name, member: m }))
  ]
})

const sortOptions = [
  { value: 'due', label: 'Sort: Due date', menuLabel: 'Due date' },
  { value: 'priority', label: 'Sort: Priority', menuLabel: 'Priority' },
  { value: 'tag', label: 'Sort: Tag', menuLabel: 'Tag' }
]

// Custom dropdown menus (replace native <select> for a modern popover look)
const openMenu = ref(null) // 'owner' | 'sort' | null
const ownerMenuRef = ref(null)
const sortMenuRef = ref(null)

function toggleMenu(which) {
  openMenu.value = openMenu.value === which ? null : which
}
function closeMenus() {
  openMenu.value = null
}
function onGlobalClick(e) {
  if (!openMenu.value) return
  const ownerEl = ownerMenuRef.value
  const sortEl = sortMenuRef.value
  if (ownerEl?.contains(e.target) || sortEl?.contains(e.target)) return
  closeMenus()
}
function onGlobalKeydown(e) {
  if (e.key === 'Escape') {
    closeMenus()
    closeStatusMenu()
    cancelDeleteTask()
    cancelDeleteTask()
  }
}

// List-view status popover (opens under a row's Edit button)
const isEditingInModal = ref(false)
// Conflict warning shown inside the Edit Task modal
const slotWarning = ref(null)
// Per-session editing inside the Edit Task modal: which session's date/time is
// loaded into the slot fields (null = primary slot from editDraft.due), and
// per-session pending edits (sessionId -> {due, slotStart, slotEnd}).
// Nothing is written to the calendar until Save — switching sessions just
// swaps which pending edit is displayed.
const activeSessionId = ref(null)
const sessionEdits = ref({})
const editSessions = computed(() => detailSessionSummary.value?.sessions || [])
const activeSessionEdit = computed(() => {
  if (!activeSessionId.value) return null
  const persisted = editSessions.value.find((sess) => String(sess.eventId) === String(activeSessionId.value))
  const pending = sessionEdits.value[String(activeSessionId.value)]
  if (!persisted) return null
  return {
    ...persisted,
    date: pending?.due || persisted.date,
    start: pending?.slotStart || persisted.start,
    end: pending?.slotEnd || persisted.end
  }
})
const sessionDropdownOptions = computed(() => [
  { value: '', label: 'Main slot (task deadline)', icon: 'Flag' },
  ...editSessions.value.map((sess) => ({
    value: String(sess.eventId),
    label: sess.sessionCount > 1 ? `Session ${sess.sessionIndex} of ${sess.sessionCount}` : 'Session',
    icon: 'CalendarDays',
    meta: sessionEdits.value[String(sess.eventId)] ? 'edited' : ''
  }))
])
function labelForSession(sess) {
  return sess.sessionCount > 1 ? `Session ${sess.sessionIndex} of ${sess.sessionCount}` : 'Session'
}
// When a session is selected, its pending (or persisted) date/time replaces the
// slot fields; switching back to the main slot restores the task deadline.
function selectEditSession(eventId) {
  // stash the currently displayed values into the pending map first
  if (activeSessionId.value) {
    sessionEdits.value = {
      ...sessionEdits.value,
      [String(activeSessionId.value)]: {
        due: editDraft.value.due,
        slotStart: editDraft.value.slotStart,
        slotEnd: editDraft.value.slotEnd
      }
    }
  }
  activeSessionId.value = eventId || null
  const sess = eventId ? editSessions.value.find((x) => String(x.eventId) === String(eventId)) : null
  if (sess) {
    const pending = sessionEdits.value[String(eventId)]
    editDraft.value.due = pending?.due || sess.date
    editDraft.value.slotStart = pending?.slotStart || sess.start
    editDraft.value.slotEnd = pending?.slotEnd || sess.end
  } else {
    // main task slot
    const task = detailFromId()
    const slot = task ? hydrateTimeSlot(task) : { start: TASK_DEFAULT_START, end: TASK_DEFAULT_END }
    editDraft.value.due = task?.due || editDraft.value.due
    editDraft.value.slotStart = slot.start
    editDraft.value.slotEnd = slot.end
  }
  snapshotBaseline()
}
// Live conflict check while editing: re-run whenever the displayed date/times
// change. Excludes the session being edited so it doesn't clash with itself.
watch(() => isEditingInModal.value && detailTask.value
  ? `${detailTask.value.id}|${activeSessionId.value || 'main'}|${editDraft.value.due}|${editDraft.value.slotStart}|${editDraft.value.slotEnd}`
  : null,
(watchKey) => {
  if (!watchKey) return
  const task = detailFromId()
  if (!task) return
  const clash = slotConflict(editDraft.value.due, editDraft.value.slotStart, editDraft.value.slotEnd, task.id, '', activeSessionId.value)
  slotWarning.value = clash ? buildSlotWarning(clash, editDraft.value) : null
})
const STATUS_OPTIONS = [
  { value: 'To do', label: 'To Do', dot: '#f43f5e' },
  { value: 'In progress', label: 'In Progress', dot: '#6366f1' },
  { value: 'Review', label: 'Review', dot: '#eab308' },
  { value: 'Done', label: 'Complete', dot: '#10b981' }
]
const statusMenuTaskId = ref(null)
const statusMenuRefs = ref({})
function setStatusMenuRef(id, el) {
  if (el) statusMenuRefs.value[id] = el
  else delete statusMenuRefs.value[id]
}
function toggleStatusMenu(taskId) {
  statusMenuTaskId.value = statusMenuTaskId.value === taskId ? null : taskId
}
function closeStatusMenu() {
  statusMenuTaskId.value = null
}

/* ===== Custom dropdowns inside the Create/Edit Task modal ===== */
const PRIORITY_OPTIONS = [
  { value: 'High', label: 'High', dot: '#f43f5e' },
  { value: 'Medium', label: 'Medium', dot: '#f59e0b' },
  { value: 'Low', label: 'Low', dot: '#10b981' }
]
// The Assignee/Priority dropdowns are ModalDropdown components now: each
// manages its own open state and outside-click handling internally.
// Option lists for the teleported ModalDropdown fields.
const priorityDropdownOptions = PRIORITY_OPTIONS.map(p => ({ value: p.value, label: p.label, icon: 'Flag' }))
const assigneeDropdownOptions = computed(() => [
  { value: '', label: 'Unassigned', icon: 'User' },
  ...s.teamWithInvites.map(m => ({
    value: m.name,
    label: m.name,
    initials: m.initials,
    color: m.color,
    meBadge: m.name === myMemberName.value
  }))
])

/* ===== Time slot conflict checking for the Edit Task modal ===== */
// Find the calendar event linked to a task (its current scheduled time slot)
function linkedTaskEvent(task) {
  if (!task) return null
  const linkedId = calendar.getLinkedEventId(s.selected, task.id)
  const matches = findEventsForTask(task, calendar.events, s.selected, linkedId, s.projectTasks)
  return matches[0] || null
}

function toMinutes(hhmm) {
  const [h, m] = String(hhmm || '').split(':').map(Number)
  if (Number.isNaN(h)) return -1
  return h * 60 + (m || 0)
}

// Member-aware live conflict check:
// - Flags same-task overlaps, same-member overlaps, team meetings, and busy availability.
// - Explicitly allows different team members to work simultaneously.
function slotConflict(date, start, end, excludeTaskId, ownerName = '', excludeEventId = '') {
  if (!date || !start || !end) return null
  const startMin = toMinutes(start)
  const endMin = toMinutes(end)
  if (startMin < 0 || endMin < 0 || endMin <= startMin) return null
  const targetOwner = ownerName || editDraft.value?.owner || ''
  const member = resolveMember(s.members, { owner: targetOwner })
  const check = detectMemberScheduleConflicts({
    candidate: {
      date,
      start,
      end,
      owner: member?.name || targetOwner,
      assigneeId: member?.id || '',
      sourceTaskId: excludeTaskId ? String(excludeTaskId) : ''
    },
    projectEvents: calendar.events.filter((e) => e.project === s.selected),
    tasks: s.projectTasks,
    members: s.members,
    availabilityRows: availabilityStore.forProject(s.selected),
    excludeTaskId: excludeTaskId ? String(excludeTaskId) : '',
    excludeEventId: excludeEventId ? String(excludeEventId) : ''
  })
  const firstHard = check.conflicts.find((c) => c.severity === 'error')
  return firstHard || null
}

// Suggest the next open slots on the requested date (30-minute grid)
// Structured conflict info for the modal warning: names the clashing
// session, its own date/time, and clickable alternative slots.
function buildSlotWarning(clash, draft, excludeTaskId) {
  const kindLabel = clash.type === 'team_meeting'
    ? 'a team meeting'
    : clash.type === 'same_task_overlap'
      ? 'another session of this task'
      : clash.type === 'past_deadline'
        ? 'the official deadline'
        : 'another scheduled session'
  return {
    conflictTitle: clash.title || 'Scheduled session',
    conflictTime: clash.start && clash.end ? `${clash.start} – ${clash.end}` : '',
    conflictDate: clash.date || draft.due,
    kindLabel,
    message: `${draft.slotStart} – ${draft.slotEnd} on ${draft.due} overlaps ${kindLabel} "${clash.title || 'Scheduled session'}"${clash.start ? ` (${clash.start} – ${clash.end})` : ''}. Please choose another time slot.`,
    suggestions: suggestOpenSlots(draft.due, excludeTaskId)
  }
}
function applySlotSuggestion(range) {
    const m = range.match(/(\d{2}:\d{2})\s*–\s*(\d{2}:\d{2})/)
    if (!m) return
    editDraft.value.slotStart = m[1]
    editDraft.value.slotEnd = m[2]
    slotWarning.value = null
  }
function suggestOpenSlots(date, excludeTaskId) {
  const busy = calendar.events
    .filter((e) => e.date === date && (e.project === s.selected || e.kind === 'personal' || e.kind === 'team') && !(excludeTaskId && (String(e.sourceTaskId) === String(excludeTaskId) || String(e.id) === calendar.getLinkedEventId(s.selected, excludeTaskId))))
    .map((e) => ({ start: toMinutes(e.start), end: toMinutes(e.end) }))
    .filter((b) => b.start >= 0 && b.end > b.start)
    .sort((a, b) => a.start - b.start)
  const busySorted = busy.length ? busy : []
  const suggestions = []
  let cursor = 7 * 60 // 7 AM
  const lastHour = 22 * 60 // 10 PM
  for (const b of busySorted) {
    if (b.start - cursor >= 60) suggestions.push([cursor, Math.min(b.start, lastHour)])
    cursor = Math.max(cursor, b.end)
    if (suggestions.length >= 3) break
  }
  if (suggestions.length < 3 && lastHour - cursor >= 60) suggestions.push([cursor, lastHour])
  return suggestions.slice(0, 3).map(([a, b]) => {
    const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
    return `${fmt(a)} – ${fmt(b)}`
  })
}
// Open the Task Detail modal directly in edit mode (no view switch)
function hydrateTimeSlot(task) {
  const ev = linkedTaskEvent(task)
  if (ev && isValidSlotTime(ev.start) && isValidSlotTime(ev.end)) return { start: ev.start, end: ev.end }
  if (isValidSlotTime(task?.startTime) && isValidSlotTime(task?.endTime)) {
    return { start: task.startTime, end: task.endTime }
  }
  const allocated = slotLabel(task)
  if (allocated) {
    const m = allocated.match(/(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})/)
    if (m) return { start: m[1], end: m[2] }
  }
  return { start: TASK_DEFAULT_START, end: TASK_DEFAULT_END }
}

function openTaskEditModal(task) {
  closeStatusMenu()
  statusPillMenuOpen.value = false
  detailTask.value = task
  activeSessionId.value = null
  sessionEdits.value = {}
  const slot = hydrateTimeSlot(task)
  editDraft.value = {
    title: task.title,
    description: task.description || '',
    owner: task.owner,
    due: task.due,
    priority: task.priority,
    tags: task.tags?.map((tg) => tg.label).join(', ') || '',
    slotStart: slot.start,
    slotEnd: slot.end
  }
  slotWarning.value = null
  showCloseConfirm.value = false
  snapshotBaseline()
  isEditingInModal.value = true
}
async function setTaskStatus(task, status) {
  if (!task) return
  closeStatusMenu()
  if (task.status === status) return
  // Reuse the same optimistic move + rollback + typed error handling as drag
  // and drop (the store rolls back and toasts a specific error on failure).
  await moveTaskToStatus(task.id, status)
}

/* ===== Interactive status pill in the Create/Edit Task modal header ===== */
const statusPillMenuOpen = ref(false)
const statusPillRef = ref(null)
function toggleStatusPillMenu() {
  statusPillMenuOpen.value = !statusPillMenuOpen.value
}
function closeStatusPillMenu() {
  statusPillMenuOpen.value = false
}
function chooseModalStatus(status) {
  if (isCreatingInModal.value) {
    createStatus.value = status
  } else if (detailTask.value) {
    if (isEditingInModal.value) {
      detailTask.value.status = status
    } else if (detailTask.value.status !== status) {
      s.updateTask(detailTask.value.id, { status })
    }
  }
  statusPillMenuOpen.value = false
}
const modalStatusValue = computed(() =>
  isCreatingInModal.value ? createStatus.value : (detailTask.value?.status || 'To do')
)
const modalStatusMeta = computed(() =>
  STATUS_OPTIONS.find((o) => o.value === modalStatusValue.value) || STATUS_OPTIONS[0]
)
function onGlobalStatusPillPointerDown(e) {
  if (!statusPillMenuOpen.value) return
  if (statusPillRef.value?.contains(e.target)) return
  closeStatusPillMenu()
}
function onGlobalStatusPillKeydown(e) {
  if (e.key === 'Escape') {
    if (statusPillMenuOpen.value) closeStatusPillMenu()
    else if (detailTask.value && !isCreatingInModal.value && !isEditingInModal.value) closeDetail()
  }
}
onMounted(() => {
  document.addEventListener('pointerdown', onGlobalStatusPillPointerDown)
  document.addEventListener('keydown', onGlobalStatusPillKeydown)
})
onUnmounted(() => {
  document.removeEventListener('pointerdown', onGlobalStatusPillPointerDown)
  document.removeEventListener('keydown', onGlobalStatusPillKeydown)
})
function onGlobalPointerDown(e) {
  if (statusMenuTaskId.value === null) return
  const menuEl = statusMenuRefs.value[statusMenuTaskId.value]
  if (menuEl?.contains(e.target)) return
  closeStatusMenu()
}
onMounted(() => {
  document.addEventListener('pointerdown', onGlobalPointerDown)
})
onUnmounted(() => {
  document.removeEventListener('pointerdown', onGlobalPointerDown)
})
onMounted(() => {
  document.addEventListener('click', onGlobalClick)
  document.addEventListener('keydown', onGlobalKeydown)
})
onUnmounted(() => {
  document.removeEventListener('click', onGlobalClick)
  document.removeEventListener('keydown', onGlobalKeydown)
})
const dragOverCol = ref(null)

// Date inputs may arrive as DD/MM/YYYY (or D/M/YYYY) or already-ISO; normalize
// strictly to YYYY-MM-DD so calendar grids always get a valid date key.
function normalizeDateInput(value){
  const raw = String(value || '').trim()
  if (!raw) return ''
  if (isDateOnly(raw)) return raw
  const m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/.exec(raw)
  if (m) {
    const key = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
    if (isDateOnly(key)) return key
  }
  return ''
}
const TASK_DEFAULT_START = '09:00'
const TASK_DEFAULT_END = '10:00'
function normalizeSlotTime(value, fallback) {
  const raw = String(value || '').trim()
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(raw) ? raw : fallback
}

// Create mode for the centered Task Form modal (replaces inline column creators)
const isCreatingInModal = ref(false)
const createStatus = ref('To do')

// Inline edit state: only one card is editable at a time; edits live in the
// card itself instead of a page-level banner form.
const editingTaskId = ref(null)
const editDraft = ref({ title: '', owner: 'You', due: '', priority: 'Medium', tags: '' })

function taskEvidence(task) {
  return g.taskEvidenceById[task.id] || null
}

function docsEvidence(task) {
  return gd.taskEvidenceById[task.id] || null
}

function getTaskCode(task) {
  return g.taskEvidenceById[task.id]?.taskCode || taskCodeFor(task)
}

const priorityRank = { High: 1, Medium: 2, Low: 3 }

const columns = [
  { id: 'To do', label: 'To Do', accent: '#EA4335', tintClass: 'tint-todo', dot: '#e9969a' },
  { id: 'In progress', label: 'In Progress', accent: '#4285F4', tintClass: 'tint-progress', dot: '#8fa3e8' },
  { id: 'Review', label: 'Review', accent: '#FBBC05', tintClass: 'tint-review', dot: '#e6bc63' },
  { id: 'Done', label: 'Complete', accent: '#34A853', tintClass: 'tint-done', dot: '#7fc9a1' }
]

const filteredTasks = computed(() => {
  return s.projectTasks
    .filter((t) => {
      const matchesStatus = viewMode.value === 'board' || statusFilter.value === 'All' || t.status === statusFilter.value
      const matchesOwner = onlyMe.value
        ? t.owner === 'You'
        : ownerFilter.value === 'All' || t.owner === ownerFilter.value
      const matchesQuery = t.title.toLowerCase().includes(query.value.toLowerCase())
      return matchesStatus && matchesOwner && matchesQuery
    })
    .sort((a, b) => {
      if (sortBy.value === 'priority') {
        return (priorityRank[a.priority] || 9) - (priorityRank[b.priority] || 9)
      }
      if (sortBy.value === 'tag') {
        const tagA = (getTaskTags(a)[0]?.label || '').toLowerCase()
        const tagB = (getTaskTags(b)[0]?.label || '').toLowerCase()
        if (tagA !== tagB) return tagA.localeCompare(tagB)
        return a.due.localeCompare(b.due)
      }
      return a.due.localeCompare(b.due)
    })
})

function tasksByStatus(status) {
  return filteredTasks.value.filter((t) => t.status === status)
}

/* List view grouping & badges (mirrors TasksPage design) */
const showCompletedGroup = ref(true)
const activeListTasks = computed(() => filteredTasks.value.filter((t) => t.status !== 'Done'))
const doneListTasks = computed(() => filteredTasks.value.filter((t) => t.status === 'Done'))

function statusPillClass(status) {
  if (status === 'Done') return 'pill-done'
  if (status === 'Review') return 'pill-review'
  if (status === 'In progress') return 'pill-progress'
  return 'pill-todo'
}
function statusLabel(status) {
  if (status === 'Done') return 'Complete'
  if (status === 'In progress') return 'In Progress'
  if (status === 'Review') return 'Review'
  return 'To Do'
}

function getMember(name) {
  return s.teamWithInvites.find((m) => m.name === name) || { name, initials: getInitials(name), color: '#64748b' }
}

function getDueBadge(task) {
  const formatted = formatDate(task.due, {
    month: 'short',
    day: 'numeric'
  })

  if (task.status === 'Done') {
    return { text: `Done · ${formatted}`, tone: 'due-done' }
  }
  if (isDateOnly(task.due) && task.due < s.today) {
    return { text: `Overdue · ${formatted}`, tone: 'due-overdue' }
  }
  if (task.due === s.today) {
    return { text: `Due Today · ${formatted}`, tone: 'due-today' }
  }
  return { text: `Due ${formatted}`, tone: 'due-upcoming' }
}

/* AI planner work blocks: id prefix locally, note marker after a DB round-trip */
function isAiTaskBlock(e) {
  return e.id.startsWith('ai-task-') || (e.note || '').startsWith('[AI]')
}

/* Scheduled time period assigned by the AI planner: resolved from the
   calendar work blocks linked to this task. Prefers the persisted
   task->event link (stays correct after DB round-trips), then falls back
   to matching block titles. */
function scheduledTimeFor(task) {
  const linkedId = calendar.getLinkedEventId(s.selected, task.id)
  const blocks = findEventsForTask(task, calendar.events, s.selected, linkedId, s.projectTasks)
  if (!blocks.length) {
    if (isValidSlotTime(task?.startTime) && isValidSlotTime(task?.endTime)) {
      return `${task.startTime} – ${task.endTime}`
    }
    return ''
  }
  const first = blocks[0]
  // Multi-session tasks show just the first slot here; the full session
  // breakdown (count + duration) lives in the modal and the stats suffix.
  return `${first.start} – ${first.end}`
}

/* Session count + combined scheduled duration for a task (calendar work
   blocks first, then the task's own startTime/endTime fallback). Used on the
   compact Kanban card summary line. */
function taskSessionStats(task) {
  const linkedId = calendar.getLinkedEventId(s.selected, task.id)
  const blocks = findEventsForTask(task, calendar.events, s.selected, linkedId, s.projectTasks)
  const ids = new Set(blocks.map((b) => b.id))
  let minutes = 0
  for (const b of blocks) {
    const sMin = toMinutes(b.start)
    const eMin = toMinutes(b.end)
    if (sMin >= 0 && eMin > sMin) minutes += eMin - sMin
  }
  if (!ids.size && isValidSlotTime(task?.startTime) && isValidSlotTime(task?.endTime)) {
    const sMin = toMinutes(task.startTime)
    const eMin = toMinutes(task.endTime)
    if (sMin >= 0 && eMin > sMin) minutes = eMin - sMin
    return { count: 1, minutes }
  }
  return { count: ids.size, minutes }
}
function sessionStatsLabel(task) {
  const { count, minutes } = taskSessionStats(task)
  if (!count) return ''
  const h = Math.floor(minutes / 60), m = minutes % 60
  const dur = h && m ? `${h}.${Math.round(m / 6)} hrs` : h ? `${h} hr${h === 1 ? '' : 's'}` : `${m} min`
  return `${count} session${count === 1 ? '' : 's'} · ${dur}`
}

function statusMetaFor(status) {
  return STATUS_OPTIONS.find((o) => o.value === status) || STATUS_OPTIONS[0]
}

function formatCompactHours(hours) {
  if (!Number.isFinite(hours) || hours <= 0) return ''
  const rounded = Math.round(hours * 10) / 10
  return Number.isInteger(rounded) ? `${rounded}h` : `${rounded.toFixed(1)}h`
}

function parseMinutesSafe(hhmm) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(hhmm || '').trim())
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

function taskScheduleDetails(task) {
  const deadline = getDueBadge(task)
  const fullDeadlineDate = task?.due && isDateOnly(task.due)
    ? formatDate(task.due, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
    : (task?.due || 'No deadline set')

  const linkedId = calendar.getLinkedEventId(s.selected, task.id)
  const rawBlocks = findEventsForTask(task, calendar.events, s.selected, linkedId, s.projectTasks)
  const seen = new Set()
  const uniqueBlocks = rawBlocks.filter((b) => {
    const key = b.id || `${b.date}-${b.start}-${b.end}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.start || '').localeCompare(String(b.start || '')))

  let totalMins = 0
  const totalCount = uniqueBlocks.length
  const sessions = uniqueBlocks.map((b, idx) => {
    const sMin = parseMinutesSafe(b.start)
    const eMin = parseMinutesSafe(b.end)
    const durMins = (sMin !== null && eMin !== null && eMin > sMin) ? (eMin - sMin) : 0
    totalMins += durMins
    return {
      id: b.id || `sess-${idx}`,
      index: idx + 1,
      total: totalCount,
      label: `Session ${idx + 1} of ${totalCount}`,
      date: b.date || '',
      dateLabel: b.date && isDateOnly(b.date) ? formatDate(b.date, { month: 'short', day: 'numeric' }) : (b.date || ''),
      timeRange: b.start && b.end ? `${b.start} – ${b.end}` : (b.start || ''),
      durationLabel: durMins ? formatCompactHours(durMins / 60) : ''
    }
  })

  if (!sessions.length && isValidSlotTime(task?.startTime) && isValidSlotTime(task?.endTime)) {
    const sMin = parseMinutesSafe(task.startTime)
    const eMin = parseMinutesSafe(task.endTime)
    const durMins = (sMin !== null && eMin !== null && eMin > sMin) ? (eMin - sMin) : 0
    totalMins = durMins
    sessions.push({
      id: 'task-slot',
      index: 1,
      total: 1,
      label: 'Session 1 of 1',
      date: task.due || '',
      dateLabel: task.due && isDateOnly(task.due) ? formatDate(task.due, { month: 'short', day: 'numeric' }) : '',
      timeRange: `${task.startTime} – ${task.endTime}`,
      durationLabel: durMins ? formatCompactHours(durMins / 60) : ''
    })
  }

  let sessionCompact = ''
  if (sessions.length === 1) {
    const first = sessions[0]
    const showDate = first.date && first.date !== task.due && first.dateLabel
    sessionCompact = `${showDate ? `${first.dateLabel} · ` : ''}${first.timeRange}${first.durationLabel ? ` (${first.durationLabel})` : ''}`
  } else if (sessions.length > 1) {
    const totalLbl = totalMins ? ` · ${formatCompactHours(totalMins / 60)}` : ''
    sessionCompact = `${sessions.length} sessions${totalLbl}`
  } else if (slotLabel(task)) {
    sessionCompact = slotLabel(task)
  }

  const estHours = taskEstimatedHours(task)
  const scheduledHours = totalMins > 0 ? totalMins / 60 : 0
  const scheduledLabel = scheduledHours ? formatCompactHours(scheduledHours) : ''
  const sessionHeaderSummary = sessions.length
    ? `${sessions.length} ${sessions.length === 1 ? 'session' : 'sessions'}${scheduledLabel ? ` · ${scheduledLabel}` : ''}`
    : ''
  const rawPlannedDate = task?.revisedTargetDate || task?.targetDate || task?.plannedCompletionDate || (sessions.length ? sessions[sessions.length - 1].date : '')
  const plannedCompletionLabel = rawPlannedDate && isDateOnly(rawPlannedDate)
    ? formatDate(rawPlannedDate, { month: 'short', day: 'numeric', year: 'numeric' })
    : ''

  return {
    deadline,
    fullDeadlineDate,
    sessions,
    sessionCompact,
    sessionHeaderSummary,
    estimatedLabel: estHours ? formatCompactHours(estHours) : (task?.effort ? String(task.effort) : ''),
    scheduledLabel,
    plannedCompletionLabel,
    aiReason: task?.reason || task?.planningReason || ''
  }
}

/* Due badge with the AI-assigned time period appended right after the date.
   Prefers the AI planner calendar blocks, falls back to the task's allocated slot. */
function dueBadgeWithTime(task) {
  const badge = getDueBadge(task)
  const time = scheduledTimeFor(task) || slotLabel(task)
  const stats = sessionStatsLabel(task)
  const suffix = [time, stats].filter(Boolean).join(' · ')
  if (!suffix) return badge
  return { ...badge, text: `${badge.text} · ${suffix}` }
}

function getTaskTags(task) {
  if (task.tags && task.tags.length) {
    return task.tags.map((tg) => ({ ...tg, tone: tg.tone || 'tag-custom' }))
  }
  const lower = task.title.toLowerCase()
  if (lower.includes('design') || lower.includes('wireframe') || lower.includes('palette')) {
    return [{ label: 'Design', tone: 'tag-design' }]
  }
  if (lower.includes('survey') || lower.includes('research') || lower.includes('collect') || lower.includes('testing')) {
    return [{ label: 'Research', tone: 'tag-research' }]
  }
  if (lower.includes('report') || lower.includes('proposal') || lower.includes('outline') || lower.includes('rubric')) {
    return [{ label: 'Report', tone: 'tag-report' }]
  }
  return [{ label: 'Project', tone: 'tag-project' }]
}

function priorityTone(p) {
  if (p === 'High') return 'prio-high'
  if (p === 'Medium') return 'prio-medium'
  return 'prio-low'
}

function parseTags(raw) {
  return raw
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((label) => ({ label, tone: 'tag-custom' }))
}

let dragStartCol = null

function onDragStart(task) {
  draggedTaskId.value = task.id
  dragStartCol = task.status
  // Only an actual drag to another column suppresses the click that
  // fires after dragend — stationary press-and-release must still open details.
  didDrag = false
}

function onDragEnd() {
  draggedTaskId.value = null
  dragOverCol.value = null
  dragStartCol = null
  // Swallow the synthetic click that fires after a real drag so it doesn't
  // open the task detail modal for a card that was just reordered.
  if (didDrag) suppressCardClickUntil = Date.now() + 250
  didDrag = false
}

let didDrag = false
let suppressCardClickUntil = 0
// Open the task detail modal from a card/list-row click (drag-aware).
function openTaskDetail(task) {
  if (Date.now() < suppressCardClickUntil) return
  openDetail(task)
}

function onDragEnterColumn(colId) {
  if (draggedTaskId.value !== null) {
    if (colId !== dragStartCol) didDrag = true
    dragOverCol.value = colId
  }
}

function onDragLeaveColumn(event, colId) {
  if (!event.currentTarget.contains(event.relatedTarget) && dragOverCol.value === colId) {
    dragOverCol.value = null
  }
}

function onDropColumn(newStatus) {
  dragOverCol.value = null
  const taskId = draggedTaskId.value
  draggedTaskId.value = null
  if (taskId === null) return
  moveTaskToStatus(taskId, newStatus)
}

// Optimistic status move: the store applies the change synchronously (the card
// renders in the new column immediately); if the Supabase persist fails, the
// store rolls the task back to its original status and shows a typed error
// toast — the card then returns to its original column automatically.
async function moveTaskToStatus(taskId, newStatus) {
  const task = s.projectTasks.find((t) => String(t.id) === String(taskId))
  if (!task || task.status === newStatus) return
  const ok = s.updateTask
    ? await s.updateTask(taskId, { status: newStatus })
    : (() => {
        const target = s.projectTasks.find((t) => String(t.id) === String(taskId))
        if (target) target.status = newStatus
        return true
      })()
  if (!ok) {
    // The store already rolled the task back to its original status and
    // surfaced a specific error toast (permission / invalid status / network).
    s.notifyError(`"${task.title}" stayed in ${task.status === 'Done' ? 'Complete' : task.status}.`)
  }
}

// All task creation buttons open the centered Task Form modal in create mode.
// statusId pre-fills the modal's Status pill (column "+" => that column, toolbar => To do).
// ===== Unsaved-changes guard for the Create/Edit Task modal =====
// Baseline of the form when the modal opened; hasUnsavedChanges compares
// the live draft against this snapshot on every keystroke.
const editBaseline = ref(null)
const showCloseConfirm = ref(false)
const hasUnsavedChanges = computed(() => {
  if (editBaseline.value === null) return false
  const d = editDraft.value
  const b = editBaseline.value
  return ['title', 'description', 'priority', 'due', 'slotStart', 'slotEnd', 'owner', 'tags']
    .some((k) => String(d[k] ?? '') !== String(b[k] ?? ''))
})
function snapshotBaseline() {
  editBaseline.value = { ...editDraft.value }
}
function requestCloseForm() {
  if ((isCreatingInModal.value || isEditingInModal.value) && hasUnsavedChanges.value) {
    showCloseConfirm.value = true
    return
  }
  discardFormChanges()
}
// Top-right × button: same guard as Cancel / backdrop / Escape
function attemptCloseModal() {
  if (isCreatingInModal.value || isEditingInModal.value) {
    requestCloseForm()
    nextTick(() => {
      document.querySelector('.close-confirm-bar')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    })
  } else {
    closeDetail()
  }
}
function discardFormChanges() {
  showCloseConfirm.value = false
  slotWarning.value = null
  isEditingInModal.value = false
  isCreatingInModal.value = false
  detailTask.value = null
}
function keepEditing() {
  showCloseConfirm.value = false
}
// Unified handler for BOTH Save buttons (banner + footer) — optimistic.
// Validation happens first, then the store's local write (synchronous) updates
// the board, the modal closes immediately, and Supabase syncs in the
// background. The store shows the toast and reverts + toasts on a DB error.
const isSubmittingTask = ref(false)
async function saveAndCloseTask() {
  if (isSubmittingTask.value) return
  // Validate before touching any state
  if (isCreatingInModal.value && !editDraft.value.title.trim()) return
  if (isEditingInModal.value) {
    if (!editDraft.value.title.trim()) return
    const task = detailFromId()
    if (!task) return
    // Slot-conflict check is synchronous — surface it without closing
    const clash = slotConflict(editDraft.value.due, editDraft.value.slotStart, editDraft.value.slotEnd, task.id)
    if (clash) {
      slotWarning.value = buildSlotWarning(clash, editDraft.value, task.id)
      return
    }
  }

  isSubmittingTask.value = true
  // Fire the store action: its synchronous local write updates the board.
  let savePromise
  if (isCreatingInModal.value) savePromise = submitCreateTask()
  else if (isEditingInModal.value) savePromise = saveModalEdit()
  else {
    isSubmittingTask.value = false
    return
  }

  // Reset the dirty/guard state and close both modal layers right away —
  // no awaiting the network.
  showCloseConfirm.value = false
  editBaseline.value = null
  slotWarning.value = null
  isEditingInModal.value = false
  isCreatingInModal.value = false
  detailTask.value = null

  // Background sync errors (calendar event save, etc.) surface via toast
  // without reopening the modal or reloading the board.
  try {
    await savePromise
  } catch (cause) {
    console.error('Task background sync failed:', cause)
    s.notify('Saved locally, but the background sync failed: ' + (cause?.message || 'unknown error'))
  } finally {
    isSubmittingTask.value = false
  }
}

function openCreateTask(statusId = 'To do') {
  closeStatusMenu()
  statusPillMenuOpen.value = false
  closeDetail()
  isEditingInModal.value = false
  isCreatingInModal.value = true
  createStatus.value = statusId
  detailTask.value = { id: 'new', title: '', status: statusId, priority: 'Medium', owner: 'You', due: s.today || '2026-12-04' }
  editDraft.value = {
    title: '',
    description: '',
    owner: 'You',
    due: s.today || '2026-12-04',
    priority: 'Medium',
    tags: '',
    slotStart: TASK_DEFAULT_START,
    slotEnd: TASK_DEFAULT_END
  }
  slotWarning.value = null
  showCloseConfirm.value = false
  snapshotBaseline()
  nextTick(() => {
    document.querySelector('.task-detail-title-input')?.focus()
  })
}

function cancelCreateTask() {
  requestCloseForm()
}

async function submitCreateTask() {
  const draft = editDraft.value
  const trimmedTitle = draft.title.trim()
  if (!trimmedTitle) return

  // Same schedule-conflict check as edit mode (no task to exclude yet)
  const clash = slotConflict(draft.due, draft.slotStart, draft.slotEnd, null)
  if (clash) {
    slotWarning.value = buildSlotWarning(clash, draft, null)
    return
  }

  const parsedTags = parseTags(draft.tags)
  const dueDate = normalizeDateInput(draft.due) || normalizeDateInput(s.today) || s.today
  const slotStart = normalizeSlotTime(draft.slotStart, TASK_DEFAULT_START)
  const slotEnd = normalizeSlotTime(draft.slotEnd, TASK_DEFAULT_END)
  const assigneeMember = resolveMember(s.members, { owner: draft.owner })
  const created = await s.addTask({
    title: trimmedTitle,
    description: draft.description?.trim() || '',
    owner: assigneeMember?.name || draft.owner,
    assigneeId: assigneeMember?.id || '',
    due: dueDate,
    priority: draft.priority,
    status: createStatus.value,
    startTime: slotStart,
    endTime: slotEnd,
    ...(parsedTags.length ? { tags: parsedTags } : {})
  })

  // Schedule the newly created task's linked calendar block using its stable task ID
  if (created?.id) {
    await calendar.save({
      id: `team-task-${created.id}`,
      sourceTaskId: String(created.id),
      project: s.selected,
      title: trimmedTitle,
      owner: created.owner || draft.owner,
      assigneeId: created.assigneeId || assigneeMember?.id || '',
      date: dueDate,
      start: slotStart,
      end: slotEnd,
      kind: 'team-tasks'
    })
  }
  // Guard reset + modal close are handled synchronously in saveAndCloseTask()
}

// Read-only task detail modal, opened by single-clicking a board card or list row
const detailTask = ref(null)
function openDetail(task) {
  detailTask.value = task
}
function closeDetail() {
  detailTask.value = null
}
function detailFromId() {
  if (detailTask.value === null) return null
  return s.projectTasks.find((t) => String(t.id) === String(detailTask.value.id))
    || s.distributedTasks.find((t) => String(t.id) === String(detailTask.value.id))
    || detailTask.value
}

/* ===== Work-planning summary & scheduled sessions (read-only detail modal) =====
   Everything below derives from live task records + persisted calendar work
   blocks — no fabricated values. The official deadline (task.due) is display
   information only and is never modified here. */
const DETAIL_TZ = 'Asia/Kuala_Lumpur'
const detailSessionSummary = computed(() => {
  const task = detailTask.value
  if (!task) return null
  // Live canonical events (deduped) so a rescheduled session reflects immediately
  const projectEvents = calendar.events.filter((e) => e.project === s.selected)
  const { canonicalEvents } = detectDuplicateTaskEvents(projectEvents, s.projectTasks, s.selected)
  const summary = computeTaskSessionSummary(task, canonicalEvents, s.members, s.selected, s.projectTasks)
  // While editing, overlay pending per-session changes so total scheduled
  // hours, session times and the session list update live before Save.
  if (!isEditingInModal.value || !Object.keys(sessionEdits.value).length) return summary
  const sessions = summary.sessions.map((sess) => {
    const pending = sessionEdits.value[String(sess.eventId)]
    if (!pending) return sess
    const start = normalizeSlotTime(pending.slotStart, sess.start)
    const end = normalizeSlotTime(pending.slotEnd, sess.end)
    const sMin = parseSlotMinutes(start)
    const eMin = parseSlotMinutes(end)
    const durationMinutes = sMin !== null && eMin !== null && eMin > sMin ? (eMin - sMin) : sess.durationMinutes
    return {
      ...sess,
      date: normalizeDateInput(pending.due) || sess.date,
      start,
      end,
      durationMinutes,
      durationHours: Math.round((durationMinutes / 60) * 10) / 10
    }
  })
  const rawMins = sessions.reduce((sum, sess) => sum + sess.durationMinutes, 0)
  const nonOverlapMins = computeNonOverlappingMinutes(sessions.map((sess) => ({ ...sess, durationMinutes: sess.durationMinutes, date: sess.date, start: sess.start, end: sess.end })))
  return {
    ...summary,
    sessions,
    rawScheduledHours: Math.round((rawMins / 60) * 10) / 10,
    scheduledHours: Math.round((nonOverlapMins / 60) * 10) / 10
  }
})
function formatHours(h) {
  if (h === null || h === undefined || Number.isNaN(Number(h))) return ''
  const n = Math.round(Number(h) * 10) / 10
  return Number.isInteger(n) ? `${n} hr${n === 1 ? '' : 's'}` : `${n.toFixed(1)} hrs`
}
// AI target date is date-only; the completion TIME comes from the last
// scheduled session's end (that is when the planned work actually finishes).
const detailTargetLabel = computed(() => {
  const task = detailTask.value
  if (!task) return null
  const target = isDateOnly(task.revisedTargetDate || '') ? task.revisedTargetDate : (isDateOnly(task.targetDate || '') ? task.targetDate : '')
  if (!target) return null
  const sessions = detailSessionSummary.value?.sessions || []
  const last = sessions.length ? sessions[sessions.length - 1] : null
  const endMin = last ? parseSlotMinutes(last.end) : null
  const time = endMin !== null ? `${String(Math.floor(endMin / 60)).padStart(2, '0')}:${String(endMin % 60).padStart(2, '0')}` : ''
  return {
    date: formatDate(target, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
    time
  }
})
const detailDeadlineLabel = computed(() => {
  const task = detailTask.value
  if (!task || !isDateOnly(task.due || '')) return null
  return formatDate(task.due, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
})
function sessionDateTimeLabel(date) {
  // Session dates/times are stored as workspace-local wall-clock values
  // (Asia/Kuala_Lumpur); no cross-timezone conversion is applied.
  return formatDate(date, { weekday: 'short', day: 'numeric', month: 'short' })
}
function sessionDurationLabel(minutes) {
  if (!minutes || minutes <= 0) return ''
  const h = Math.floor(minutes / 60), m = minutes % 60
  if (h && m) return `${h}h ${m}m`
  if (h) return `${h}h`
  return `${m}m`
}
function viewTaskInSchedule() {
  const task = detailFromId()
  if (!task) return
  const sessions = detailSessionSummary.value?.sessions || []
  closeDetail()
  router.push({
    path: '/meetings',
    query: {
      taskSession: String(task.id),
      date: sessions.length ? String(sessions[0].date || task.due || s.today) : String(task.due || s.today)
    }
  })
}
// Deadline label in edit mode reflects the live draft date, so the planning
// card updates as the user changes the deadline field.
const detailDraftDeadlineLabel = computed(() => {
  if (!isEditingInModal.value) return detailDeadlineLabel.value
  const iso = normalizeDateInput(editDraft.value.due)
  return iso ? formatDate(iso, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : null
})
// Edit a single scheduled session in the Schedule page: opens that date with
// the task preselected — existing scheduling logic owns the actual reschedule,
// so sibling sessions are never overwritten from here.
function editSessionInSchedule(sess) {
  const task = detailFromId()
  if (!task) return
  showCloseConfirm.value = false
  editBaseline.value = null
  slotWarning.value = null
  isEditingInModal.value = false
  detailTask.value = null
  router.push({
    path: '/meetings',
    query: {
      taskSession: String(task.id),
      date: String(sess.date || task.due || s.today)
    }
  })
}
function editFromDetail() {
  const task = detailFromId()
  if (!task) return
  // Edit inline inside the modal — no view switch, modal stays open
  const slot = hydrateTimeSlot(task)
  isEditingInModal.value = true
  activeSessionId.value = null
  sessionEdits.value = {}
  editDraft.value = {
    title: task.title,
    description: task.description || '',
    owner: task.owner,
    due: task.due,
    priority: task.priority,
    tags: task.tags?.map((tg) => tg.label).join(', ') || '',
    slotStart: slot.start,
    slotEnd: slot.end
  }
  slotWarning.value = null
  showCloseConfirm.value = false
  snapshotBaseline()
}
// ===== Delete confirmation modal =====
const taskPendingDelete = ref(null)
function requestDeleteTask(task) {
  if (!task) return
  taskPendingDelete
.value = {
    id: task.id,
    code: getTaskCode(task),
    title: task.title
  }
}
function cancelDeleteTask() {
  taskPendingDelete.value = null
}
function confirmDeleteTask() {
  const pending = taskPendingDelete.value
  if (!pending) return
  // Close any parent task modal that is open
  showCloseConfirm.value = false
  isEditingInModal.value = false
  isCreatingInModal.value = false
  detailTask.value = null
  slotWarning.value = null
  taskPendingDelete.value = null
  deleteTaskById(pending.id)
}

function cancelModalEdit() {
  requestCloseForm()
}
async function saveModalEdit() {
  const task = detailFromId()
  if (!task) return
  const draft = editDraft.value
  const trimmedTitle = draft.title.trim()
  if (!trimmedTitle) return

  // Stash the currently displayed session's values, then validate the main
  // slot plus every pending per-session edit before touching any state.
  if (activeSessionId.value) {
    sessionEdits.value = {
      ...sessionEdits.value,
      [String(activeSessionId.value)]: {
        due: draft.due,
        slotStart: draft.slotStart,
        slotEnd: draft.slotEnd
      }
    }
  }
  const pendingEdits = Object.entries(sessionEdits.value)
  for (const [, pending] of pendingEdits) {
    const clash = slotConflict(pending.due, pending.slotStart, pending.slotEnd, task.id)
    if (clash) {
      slotWarning.value = buildSlotWarning(clash, {
        due: pending.due,
        slotStart: pending.slotStart,
        slotEnd: pending.slotEnd,
        owner: draft.owner
      }, task.id)
      return
    }
  }

  const parsedTags = parseTags(draft.tags)
  // When editing a specific session, the slot fields belong to that session —
  // the actual task deadline stays at its persisted value unless it was edited
  // while the main slot was selected.
  const editingSession = Boolean(activeSessionId.value)
  const dueDate = editingSession
    ? (task.due || s.today)
    : (normalizeDateInput(draft.due) || task.due || s.today)
  const slotStart = normalizeSlotTime(draft.slotStart, TASK_DEFAULT_START)
  const slotEnd = normalizeSlotTime(draft.slotEnd, TASK_DEFAULT_END)
  const assigneeMember = resolveMember(s.members, { owner: draft.owner })
  const resolvedOwner = assigneeMember?.name || (draft.owner || 'Unassigned')
  const resolvedAssigneeId = assigneeMember?.id || ''

  // Find all linked calendar events BEFORE updating so title changes never break linkage
  const linkedId = calendar.getLinkedEventId(s.selected, task.id)
  const existingEvents = findEventsForTask(task, calendar.events, s.selected, linkedId, s.projectTasks)
  const primaryEv = existingEvents[0] || null
  const extraEvents = existingEvents.slice(1)
  // Per-session pending edits map onto the existing events by id — every
  // sibling session without a pending edit keeps its own date/time untouched.
  // The session being edited (the active one) is already stashed in the map.
  const pendingByEvent = new Map(Object.entries(sessionEdits.value).map(([eventId, pending]) => [String(eventId), pending]))
  // Resolve a session's next date/time: explicit pending edit wins, otherwise
  // the session keeps its own persisted slot.
  const nextSlotFor = (ev) => {
    const pending = pendingByEvent.get(String(ev.id))
    if (!pending) return null
    return {
      date: normalizeDateInput(pending.due) || ev.date,
      start: normalizeSlotTime(pending.slotStart, ev.start),
      end: normalizeSlotTime(pending.slotEnd, ev.end)
    }
  }

  // Persist task update and linked calendar event(s) CONCURRENTLY.
  // - Single linked session: update in place (replace obsolete date/time, zero duplicates).
  // - Multiple legitimate sessions: preserve every sibling session's own date/time while
  //   updating title/assignee/AI note across all of them (and updating primaryEv slot only when edited).
  const calendarSaves = primaryEv
    ? [
        (() => {
          const pending = nextSlotFor(primaryEv)
          const singleSession = extraEvents.length === 0
          // Main-slot mode: the draft drives the primary event. Session mode:
          // only an explicit pending edit may change the primary session's slot.
          const next = pending || (singleSession && !editingSession
            ? { date: dueDate, start: slotStart, end: slotEnd }
            : null)
          return calendar.save({
            ...primaryEv,
            project: primaryEv.project || s.selected,
            kind: 'team-tasks',
            sourceTaskId: String(task.id),
            title: trimmedTitle,
            owner: resolvedOwner,
            assigneeId: resolvedAssigneeId,
            note: syncTaskNoteAssignee(primaryEv.note || '', resolvedOwner),
            ...(next ? {
              date: next.date,
              start: next.start,
              end: next.end
            } : {})
          })
        })(),
        ...extraEvents.map((ev) => {
          const next = nextSlotFor(ev)
          return calendar.save({
            ...ev,
            project: ev.project || s.selected,
            kind: 'team-tasks',
            sourceTaskId: String(task.id),
            title: trimmedTitle,
            owner: resolvedOwner,
            assigneeId: resolvedAssigneeId,
            note: syncTaskNoteAssignee(ev.note || '', resolvedOwner),
            ...(next ? {
              date: next.date,
              start: next.start,
              end: next.end
            } : {})
          })
        })
      ]
    : [
        calendar.save({
          id: `team-task-${task.id}`,
          sourceTaskId: String(task.id),
          project: s.selected,
          title: trimmedTitle,
          owner: resolvedOwner,
          assigneeId: resolvedAssigneeId,
          date: dueDate,
          start: slotStart,
          end: slotEnd,
          kind: 'team-tasks'
        })
      ]

  // The task's own startTime/endTime mirror the primary session. In session
  // mode keep the persisted slot (the session edit lands on its own event);
  // in main-slot mode mirror the draft values as before.
  const taskSlotStart = editingSession ? (primaryEv?.start || task.startTime || slotStart) : slotStart
  const taskSlotEnd = editingSession ? (primaryEv?.end || task.endTime || slotEnd) : slotEnd

  await Promise.all([
    s.updateTask(
      task.id,
      {
        title: trimmedTitle,
        description: draft.description?.trim() || '',
        owner: resolvedOwner,
        assigneeId: resolvedAssigneeId,
        due: dueDate,
        priority: draft.priority,
        status: modalStatusValue.value,
        startTime: taskSlotStart,
        endTime: taskSlotEnd,
        ...(parsedTags.length ? { tags: parsedTags } : {})
      },
      { syncCalendar: false }
    ),
    ...calendarSaves
  ])

  // Note: state guard reset + modal close happen synchronously in
  // saveAndCloseTask() before this background sync completes.
  slotWarning.value = null
}

const distOwnerOptions = computed(() =>
  s.teamWithInvites.map((m) => ({ value: m.name, label: m.name }))
)
const distPriorityOptions = [
  { value: 'High', label: 'High' },
  { value: 'Medium', label: 'Medium' },
  { value: 'Low', label: 'Low' }
]
function quickPromptIcon(prompt) {
  const lower = String(prompt || '').toLowerCase()
  if (lower.includes('balance') || lower.includes('workload')) return 'Users'
  if (lower.includes('review') || lower.includes('qa')) return 'ShieldCheck'
  if (lower.includes('break down') || lower.includes('smaller')) return 'ListTodo'
  return 'Sparkles'
}

function deleteTaskById(id) {
  if (s.deleteTask) {
    s.deleteTask(id)
  } else {
    const idx = s.projectTasks.findIndex((t) => String(t.id) === String(id))
    if (idx > -1) s.projectTasks.splice(idx, 1)
  }
}

</script>

<template>
  <div class="tasks-board-wrapper">

    <!-- ============ STAGE 1: Task distribution (analysis, no AI chat) ============ -->
    <template v-if="stage === 'analysis'">
      <div class="analysis-page">
        <div class="page-heading analysis-heading">
          <div class="analysis-title-row">
            <button
              v-if="s.projectTasks.length"
              type="button"
              class="analysis-back-btn"
              aria-label="Back to Task Progress"
              title="Back to Task Progress"
              @click="backToProgress"
            >
              <Icon name="ArrowLeft" :size="18" />
            </button>
            <div>
              <h1>Task Distribution</h1>
              <p>
                {{ s.project.name }} <span>·</span>
                Review, edit, or regenerate the AI-distributed tasks before saving to the board.
              </p>
            </div>
          </div>
          <div class="analysis-top-actions">
            <button type="button" class="button secondary" @click="backToSetup">
              <Icon name="ArrowLeft" :size="15" />
              Edit document &amp; team
            </button>
            <button
              type="button"
              class="button primary"
              :disabled="loading || !s.distributedTasks.length"
              @click="requestSaveToProject"
            >
              <Icon name="CheckCircle2" :size="15" />
              Save to overview
            </button>
          </div>
        </div>

        <div v-if="showSaveConfirm" class="dist-validation-banner" role="alertdialog" aria-label="Confirm replacing saved tasks">
          <div class="dist-validation-head">
            <Icon name="AlertTriangle" :size="14" />
            <strong>This project already has {{ s.projectTasks.length }} saved {{ s.projectTasks.length === 1 ? 'task' : 'tasks' }} on the board.</strong>
          </div>
          <p class="dist-validation-assumption" style="margin: 4px 0 8px;">
            Choose whether to replace all saved tasks with this plan (updating {{ futureTaskSessionCount }} future scheduled {{ futureTaskSessionCount === 1 ? 'session' : 'sessions' }}; completed sessions, personal events, and team meetings are preserved), or keep your existing tasks and merge new ones.
          </p>
          <div style="display: flex; flex-wrap: wrap; gap: 8px;">
            <button type="button" class="button primary" :disabled="savingPlan" @click="saveToProject('replace')">
              {{ savingPlan ? 'Saving…' : `Replace ${s.projectTasks.length} saved ${s.projectTasks.length === 1 ? 'task' : 'tasks'}` }}
            </button>
            <button type="button" class="button secondary" :disabled="savingPlan" @click="saveToProject('merge')">
              Keep existing &amp; merge new
            </button>
            <button type="button" class="button secondary" :disabled="savingPlan" @click="showSaveConfirm = false">
              Cancel
            </button>
          </div>
        </div>

        <div class="distribution-grid">
          <section class="analysis-tasks" aria-label="Task distribution">
            <header class="analysis-pane-header">
              <div class="analysis-chat-title">
                <div class="analysis-mini-otter"><Otter :state="loading ? 'thinking' : s.mood" /></div>
                <div>
                  <h2>AI-distributed tasks</h2>
                  <span>Powered by ILMU AI · {{ s.contributionDoc.fileName || (hasDocument ? 'Pasted brief' : 'No document yet') }}</span>
                </div>
              </div>
              <button
                type="button"
                class="icon-text-btn"
                :disabled="loading || !hasDocument"
                title="Re-analyze document"
                @click="handleManualReanalyze"
              >
                <Icon name="RotateCcw" :size="14" />
                Re-analyze
              </button>
            </header>

            <div v-if="loading" class="analysis-error" role="status">
              <span>Analyzing document and updating task distribution…</span>
            </div>
            <div v-if="effectiveErrorMessage" class="analysis-error" role="alert">
              <span>{{ effectiveErrorMessage }}</span>
              <button v-if="hasDocument" type="button" class="text-link" @click="handleManualReanalyze">Retry</button>
            </div>

            <div v-if="s.analysisSummary" class="analysis-summary-note">
              <Icon name="Sparkles" :size="14" />
              <span>{{ s.analysisSummary }}</span>
            </div>

            <div class="analysis-workload" aria-label="Team workload distribution">
              <div v-for="member in memberLoad" :key="member.name" class="workload-pill">
                <span class="avatar" :style="{ background: member.color }">{{ member.initials }}</span>
                <span>{{ member.name }}</span>
                <strong>{{ member.count }} · {{ member.hours }}h</strong>
              </div>
            </div>

            <div class="analysis-quick-prompts" aria-label="Quick AI actions">
              <button
                v-for="q in quickPrompts"
                :key="q"
                type="button"
                class="analysis-prompt-pill"
                :class="{ active: activePrompt === q }"
                :disabled="loading || !s.distributedTasks.length"
                @click="runRefine(q)"
              >
                <Icon :name="quickPromptIcon(q)" :size="13" />
                <span>{{ q }}</span>
              </button>
            </div>
            <p class="analysis-ask-syncy-hint">
              <Icon name="Sparkles" :size="13" />
              <span>Need custom adjustments or have other requests? Chat with <button type="button" class="analysis-ask-syncy-link" @click="s.assistantOpen = true">Ask Syncy</button> to refine your plan.</span>
            </p>

            <div class="analysis-task-list">
              <div v-if="!s.distributedTasks.length && !loading" class="analysis-tasks-empty">
                <p>Tasks generated by ILMU AI will appear here. You can also add tasks manually.</p>
                <button v-if="hasDocument" type="button" class="button primary" @click="handleManualReanalyze">
                  <Icon name="Sparkles" :size="15" />
                  Analyze with ILMU AI
                </button>
                <p v-else>No document uploaded yet. Add a document in Document &amp; team first.</p>
              </div>

              <article
                v-for="(task, index) in s.distributedTasks"
                :key="task.id"
                class="dist-task-card"
              >
                <div class="dist-task-top">
                  <span class="dist-task-index">#{{ index + 1 }}</span>
                  <input
                    v-model="task.title"
                    type="text"
                    class="dist-title-input"
                    placeholder="Task title"
                    :aria-label="`Title for task ${index + 1}`"
                    @change="markTaskEdited(task)"
                  />
                  <button
                    type="button"
                    class="icon-button dist-delete-btn"
                    aria-label="Delete task"
                    @click="s.removeDistributedTask(task.id); s.persistProjectAnalysisContext(s.selected)"
                  >
                    <Icon name="Trash2" :size="15" />
                  </button>
                </div>

                <input
                  v-model="task.description"
                  type="text"
                  class="dist-desc-input"
                  placeholder="Add task details or deliverables…"
                  :aria-label="`Description for task ${index + 1}`"
                  @change="markTaskEdited(task)"
                />

                <div class="dist-alloc-row" :class="{ clash: taskClashes(task) || taskUnscheduledHours(task) >= 0.5 }">
                  <Icon name="Clock" :size="13" />
                  <template v-if="hasValidAllocation(task)">
                    <span class="dist-alloc-label"><strong>Work session:</strong> {{ slotLabel(task) }} · {{ taskScheduledHours(task) }}h / {{ taskEstimatedHours(task) }}h</span>
                    <span v-if="taskClashes(task)" class="dist-alloc-warning">clashes with schedule</span>
                    <span v-else-if="taskUnscheduledHours(task) >= 0.5" class="dist-alloc-warning">{{ taskUnscheduledHours(task) }}h unscheduled</span>
                  </template>
                  <span v-else class="dist-alloc-label muted"><strong>Work session:</strong> Unscheduled ({{ taskEstimatedHours(task) }}h estimated)</span>
                </div>

                <div class="dist-task-meta">
                  <label>
                    <span>Assignee</span>
                    <AppSelect v-model="task.owner" :options="distOwnerOptions" :aria-label="`Assignee for task ${index + 1}`" compact full-width @update:model-value="markTaskEdited(task)" />
                  </label>

                  <label>
                    <span>Priority</span>
                    <AppSelect v-model="task.priority" :options="distPriorityOptions" :aria-label="`Priority for task ${index + 1}`" compact full-width @update:model-value="markTaskEdited(task)" />
                  </label>

                  <label>
                    <span>Planned completion</span>
                    <input v-model="task.targetDate" type="date" :max="task.due || undefined" :aria-label="`Planned completion date for task ${index + 1}`" @change="markTaskEdited(task)" />
                  </label>

                  <label>
                    <span>Official deadline</span>
                    <input v-model="task.due" type="date" :aria-label="`Official deadline for task ${index + 1}`" @change="task.officialDeadline = task.due; markTaskEdited(task)" />
                  </label>

                  <label>
                    <span>Effort ({{ task.effortSource === 'document' ? 'doc' : 'est.' }})</span>
                    <input
                      v-model="task.effort"
                      type="text"
                      class="dist-effort-input"
                      placeholder="2h"
                      :aria-label="`Effort for task ${index + 1}`"
                      @change="task.estimatedHours = taskEstimatedHours({ effort: task.effort }); markTaskEdited(task)"
                    />
                  </label>

                  <label>
                    <span>Work session start</span>
                    <input v-model="task.allocatedStart" type="time" :aria-label="`Work session start for task ${index + 1}`" @change="markTaskEdited(task)" />
                  </label>

                  <label>
                    <span>Work session end</span>
                    <input v-model="task.allocatedEnd" type="time" :aria-label="`Work session end for task ${index + 1}`" @change="markTaskEdited(task)" />
                  </label>
                </div>
              </article>
            </div>
          </section>

          <!-- Right: sticky workload & timeline summary -->
          <aside class="distribution-side" aria-label="Workload and schedule summary">
            <div class="distribution-side-scroll">
              <section class="side-card" aria-label="Workload and hours breakdown">
                <h3>Workload &amp; hours</h3>
                <p class="side-sub">
                  {{ totalEstimatedHours }}h estimated · {{ totalScheduledHours }}h scheduled
                  <template v-if="totalUnscheduledHours >= 0.5"> · {{ totalUnscheduledHours }}h unscheduled</template>
                  across {{ s.distributedTasks.length }} {{ s.distributedTasks.length === 1 ? 'task' : 'tasks' }}
                </p>
                <div v-for="m in workloadSummary.list" :key="m.name" class="side-workload-row">
                  <div class="side-workload-head">
                    <span class="avatar" :style="{ background: m.color }">{{ m.initials || getInitials(m.name) }}</span>
                    <span class="side-workload-name">{{ m.name }}</span>
                    <strong>
                      {{ m.estimatedHours }}h ({{ m.scheduledHours }}h sched) · {{ m.taskCount }} {{ m.taskCount === 1 ? 'task' : 'tasks' }}
                    </strong>
                  </div>
                  <div class="side-bar-track">
                    <div class="side-bar-fill" :style="{ width: Math.round((m.estimatedHours / workloadSummary.maxHours) * 100) + '%', background: m.color }"></div>
                  </div>
                </div>
              </section>

              <section class="side-card" aria-label="Daily time-block preview">
                <h3>Daily time blocks</h3>
                <p class="side-sub">{{ totalScheduledHours }}h scheduled across {{ dailyBlocks.length }} {{ dailyBlocks.length === 1 ? 'day' : 'days' }}</p>
                <div v-for="day in dailyBlocks" :key="day.date" class="side-day">
                  <div class="side-day-date">
                    {{ formatDate(day.date, { weekday: 'short', month: 'short', day: 'numeric' }) }}
                  </div>
                  <div v-for="(b, i) in day.blocks" :key="day.date + '-' + i" class="side-block">
                    <span class="side-block-time">{{ b.startLabel }}</span>
                    <span class="side-block-title" :title="b.title">{{ b.title }}</span>
                    <span class="side-block-owner">{{ b.owner }}</span>
                    <span class="side-block-end">{{ b.endLabel }}</span>
                  </div>
                </div>
                <p v-if="!dailyBlocks.length" class="side-empty">No allocated time slots yet.</p>
              </section>
            </div>

            <footer class="side-footer">
              <span class="side-footer-summary">
                {{ s.distributedTasks.length }} {{ s.distributedTasks.length === 1 ? 'task' : 'tasks' }}
                · {{ totalEstimatedHours }}h est · {{ totalScheduledHours }}h sched
                <template v-if="totalUnscheduledHours >= 0.5"> · {{ totalUnscheduledHours }}h unsched</template>
              </span>
              <button type="button" class="button primary side-save" :disabled="loading || !s.distributedTasks.length" @click="requestSaveToProject">
                <Icon name="CheckCircle2" :size="15" />
                Save &amp; sync to board &amp; schedule
              </button>
            </footer>
          </aside>
        </div>
      </div>
    </template>

    <!-- ============ STAGE 2: Tasks board (after Save to overview) ============ -->
    <template v-else>
      <div class="page-heading compact-heading">
        <div class="compact-heading-row">
          <div class="compact-heading-left">
            <h1>Task Progress</h1>
            <div class="group-switcher-bar">
              <button
                v-for="p in s.projects"
                :key="p.id"
                type="button"
                class="group-switcher-pill"
                :class="{ active: s.selected === p.id }"
                @click="s.selectProject(p.id)"
              >
                {{ p.name }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div class="cu-subbar">
        <div class="cu-views">
          <button type="button" class="cu-view-tab" :class="{ active: viewMode === 'board' }" @click="viewMode = 'board'">
            <Icon name="Columns3" :size="15" />
            Board
          </button>
          <button type="button" class="cu-view-tab" :class="{ active: viewMode === 'list' }" @click="viewMode = 'list'">
            <Icon name="List" :size="15" />
            List
          </button>
          <RouterLink to="/meetings" class="cu-view-tab">
            <Icon name="Calendar" :size="15" />
            Calendar
          </RouterLink>
          <button type="button" class="cu-view-tab" @click="stage = 'analysis'">
            <Icon name="MessageSquare" :size="15" />
            Distribution
          </button>
        </div>

        <div class="cu-actions">
          <div ref="ownerMenuRef" class="cu-dropdown" :class="{ open: openMenu === 'owner' }">
            <button
              type="button"
              class="cu-pill-select cu-pill-filter cu-dropdown-trigger"
              aria-haspopup="listbox"
              :aria-expanded="openMenu === 'owner'"
              aria-label="Filter by owner"
              @click="toggleMenu('owner')"
            >
              <Icon name="Users" :size="14" />
              <span>{{ ownerOptions.find((o) => o.value === ownerFilter)?.label || 'Filter: All owners' }}</span>
              <Icon name="ChevronDown" :size="14" class="cu-pill-chevron" />
            </button>
            <div v-if="openMenu === 'owner'" class="cu-dropdown-menu" role="listbox" aria-label="Owner filter options">
              <button
                v-for="opt in ownerOptions"
                :key="opt.value"
                type="button"
                role="option"
                class="cu-dropdown-item"
                :class="{ selected: ownerFilter === opt.value }"
                :aria-selected="ownerFilter === opt.value"
                @click="ownerFilter = opt.value; closeMenus()"
              >
                <span class="cu-dropdown-item-main">
                  <span v-if="opt.member" class="cu-dropdown-avatar" :style="{ background: opt.member.color }">{{ opt.member.initials }}</span>
                  <Icon v-else name="Users" :size="14" class="cu-dropdown-option-icon" />
                  <span>{{ opt.menuLabel }}</span>
                </span>
                <Icon v-if="ownerFilter === opt.value" name="Check" :size="14" class="cu-dropdown-check" />
              </button>
            </div>
          </div>

          <div ref="sortMenuRef" class="cu-dropdown" :class="{ open: openMenu === 'sort' }">
            <button
              type="button"
              class="cu-pill-select cu-pill-filter cu-dropdown-trigger"
              aria-haspopup="listbox"
              :aria-expanded="openMenu === 'sort'"
              aria-label="Sort tasks"
              @click="toggleMenu('sort')"
            >
              <Icon name="ArrowUpDown" :size="14" />
              <span>{{ sortOptions.find((o) => o.value === sortBy)?.label || 'Sort: Due date' }}</span>
              <Icon name="ChevronDown" :size="14" class="cu-pill-chevron" />
            </button>
            <div v-if="openMenu === 'sort'" class="cu-dropdown-menu" role="listbox" aria-label="Sort options">
              <button
                v-for="opt in sortOptions"
                :key="opt.value"
                type="button"
                role="option"
                class="cu-dropdown-item"
                :class="{ selected: sortBy === opt.value }"
                :aria-selected="sortBy === opt.value"
                @click="sortBy = opt.value; closeMenus()"
              >
                <span class="cu-dropdown-item-main">
                  <span>{{ opt.menuLabel }}</span>
                </span>
                <Icon v-if="sortBy === opt.value" name="Check" :size="14" class="cu-dropdown-check" />
              </button>
            </div>
          </div>

          <button type="button" class="button primary new-task-cta" @click="openCreateTask('To do')">
            <Icon name="Plus" :size="15" />
            New task
          </button>
        </div>
      </div>

      <div class="cu-search-bar">
        <Icon name="Search" :size="16" />
        <input v-model="query" placeholder="Search tasks..." aria-label="Search tasks" />
        <button v-if="query" type="button" class="clear-btn" @click="query = ''">×</button>
      </div>

      <div v-if="viewMode === 'board'" class="cu-board">
        <section
          v-for="col in columns"
          :key="col.id"
          class="cu-column"
          :class="[col.tintClass, { 'is-drag-over': dragOverCol === col.id }]"
          @dragenter.prevent="onDragEnterColumn(col.id)"
          @dragleave="onDragLeaveColumn($event, col.id)"
          @dragover.prevent
          @drop="onDropColumn(col.id)"
        >
          <header class="cu-col-header">
            <div class="cu-col-title">
              <span class="cu-status-dot" :style="{ background: col.dot }" aria-hidden="true"></span>
              <span>{{ col.label }}</span>
              <small class="cu-count">{{ tasksByStatus(col.id).length }}</small>
            </div>
            <button type="button" class="cu-col-add" :title="`Add task to ${col.label}`" @click="openCreateTask(col.id)">
              +
            </button>
          </header>

          <div class="cu-cards">
            <div v-if="dragOverCol === col.id && draggedTaskId !== null" class="cu-drop-slot" aria-hidden="true"></div>
            <article
              v-for="t in tasksByStatus(col.id)"
              :key="t.id"
              class="cu-card"
              :class="{ 'is-dragging': draggedTaskId === t.id }"
              draggable="true"
              tabindex="0"
              role="button"
              :aria-label="`Open details for ${t.title}`"
              @dragstart="onDragStart(t)"
              @dragend="onDragEnd"
              @click="openTaskDetail(t)"
              @keydown.enter.self="openTaskDetail(t)"
              @keydown.space.self.prevent="openTaskDetail(t)"
            >
              <div class="cu-card-top">
                <div class="cu-card-top-meta">
                  <span class="cu-task-code">{{ getTaskCode(t) }}</span>
                  <span class="cu-priority" :class="priorityTone(t.priority)">
                    <Icon name="Flag" :size="12" />
                    {{ t.priority }}
                  </span>
                </div>
                <div class="cu-card-menu">
                  <button
                    type="button"
                    class="cu-card-icon-btn"
                    title="Edit task"
                    :aria-label="`Edit ${t.title}`"
                    @click.stop="openTaskEditModal(t)"
                  >
                    <Icon name="Pencil" :size="13" />
                  </button>
                  <button
                    type="button"
                    class="cu-card-icon-btn danger"
                    title="Delete task"
                    :aria-label="`Delete ${t.title}`"
                    @click.stop="requestDeleteTask(t)"
                  >
                    <Icon name="Trash2" :size="13" />
                  </button>
                </div>
              </div>

              <h3 class="cu-card-title" :class="{ done: t.status === 'Done' }">
                <span class="cu-card-title-text">{{ t.title }}</span>
              </h3>

              <div v-if="taskEvidence(t)?.hasEvidence" class="cu-gh-evidence-strip">
                <span v-if="taskEvidence(t).branches[0]" class="cu-gh-badge">
                  <Icon name="GitBranch" :size="11" /> {{ taskEvidence(t).branches[0] }}
                </span>
                <span v-for="pr in taskEvidence(t).pullRequests" :key="pr.number" class="cu-gh-badge pr">
                  PR #{{ pr.number }} · {{ pr.status }}
                </span>
                <span v-if="taskEvidence(t).commits.length" class="cu-gh-badge">
                  {{ taskEvidence(t).commits.length }} commit(s)
                </span>
              </div>

              <div v-if="docsEvidence(t)?.hasEvidence" class="cu-gh-evidence-strip">
                <span class="cu-gh-badge">
                  <Icon name="FileText" :size="11" /> {{ docsEvidence(t).documentTitle || 'Google Doc' }}
                </span>
                <span v-if="docsEvidence(t).sectionName" class="cu-gh-badge pr">
                  {{ docsEvidence(t).sectionName }}
                </span>
                <span v-if="docsEvidence(t).revisions.length" class="cu-gh-badge">
                  {{ docsEvidence(t).revisions.length }} rev(s)
                </span>
              </div>

              <div class="cu-card-timing">
                <span
                  class="cu-tag cu-due-pill"
                  :class="taskScheduleDetails(t).deadline.tone"
                  :title="`Official deadline: ${taskScheduleDetails(t).fullDeadlineDate}`"
                >
                  <Icon name="Calendar" :size="12" />
                  {{ taskScheduleDetails(t).deadline.text }}
                </span>

                <span
                  v-if="taskScheduleDetails(t).sessionCompact"
                  class="cu-session-line"
                  title="Scheduled work session on calendar"
                >
                  <Icon name="Clock" :size="11" />
                  <span>{{ taskScheduleDetails(t).sessionCompact }}</span>
                </span>
              </div>

              <div v-if="getTaskTags(t).length" class="cu-tags">
                <span
                  v-for="tag in getTaskTags(t)"
                  :key="tag.label"
                  class="cu-tag"
                  :class="tag.tone"
                >
                  {{ tag.label }}
                </span>
              </div>

              <div class="cu-card-footer">
                <div class="cu-assignee">
                  <span class="cu-avatar" :style="{ background: getMember(t.owner).color }">
                    {{ getMember(t.owner).initials }}
                  </span>
                  <span class="cu-owner-name">{{ t.owner }}</span>
                </div>
                <select
                  class="cu-card-status-select"
                  :value="t.status"
                  :aria-label="`Change status for ${t.title}`"
                  @click.stop
                  @change="setTaskStatus(t, $event.target.value)"
                >
                  <option v-for="opt in STATUS_OPTIONS" :key="opt.value" :value="opt.value">
                    {{ opt.label }}
                  </option>
                </select>
              </div>
            </article>

            <!-- Rich Inline Task Card Creator -->
            <button type="button" class="cu-add-card-btn" @click="openCreateTask(col.id)">
              + Add Task
            </button>
          </div>
        </section>
      </div>

      <section v-else class="panel table-wrap">
        <table>
          <thead class="cu-list-head">
            <tr>
              <th>Task</th>
              <th>Owner</th>
              <th>Tags</th>
              <th>Due date</th>
              <th>Priority</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="t in activeListTasks" :key="t.id" class="cu-list-row" :class="[statusPillClass(t.status), { 'is-menu-open': statusMenuTaskId === t.id }]" @click="openTaskDetail(t)" style="cursor: pointer;">
              <td>
                <strong class="cu-list-task-line">
                  <span class="cu-task-code">{{ getTaskCode(t) }}</span>
                  <span class="cu-list-task-title">{{ t.title }}</span>
                </strong>
                <div v-if="taskEvidence(t)?.hasEvidence" class="cu-gh-evidence-strip" style="margin-top: 5px; margin-bottom: 0;">
                  <span v-for="pr in taskEvidence(t).pullRequests" :key="pr.number" class="cu-gh-badge pr">
                    PR #{{ pr.number }} · {{ pr.status }}
                  </span>
                  <span v-if="taskEvidence(t).commits.length" class="cu-gh-badge">
                    {{ taskEvidence(t).commits.length }} commit(s)
                  </span>
                </div>
              </td>
              <td>
                <span class="cu-owner-cell">
                  <span class="avatar" :style="{ background: getMember(t.owner).color }">{{ getMember(t.owner).initials }}</span>
                  {{ t.owner }}
                </span>
              </td>
              <td>
                <div class="cu-tags" style="margin-bottom: 0;">
                  <span
                    v-for="tag in getTaskTags(t)"
                    :key="tag.label"
                    class="cu-tag"
                    :class="tag.tone"
                  >
                    {{ tag.label }}
                  </span>
                </div>
              </td>
              <td>
                <div class="cu-list-timing">
                  <span class="cu-tag cu-due-pill" :class="taskScheduleDetails(t).deadline.tone">
                    {{ taskScheduleDetails(t).deadline.text }}
                  </span>
                  <small v-if="taskScheduleDetails(t).sessionCompact" class="cu-list-session">
                    <Icon name="Clock" :size="11" />
                    {{ taskScheduleDetails(t).sessionCompact }}
                  </small>
                </div>
              </td>
              <td>
                <span class="cu-priority" :class="priorityTone(t.priority)">
                  <i class="cu-priority-dot" aria-hidden="true"></i> {{ t.priority }}
                </span>
              </td>
              <td class="status-cell" :class="{ 'menu-open': statusMenuTaskId === t.id }" @click.stop>
                <div :ref="(el) => setStatusMenuRef(t.id, el)" class="status-menu-wrap">
                  <button
                    type="button"
                    class="cu-status-pill status-pill-clickable"
                    :class="statusPillClass(t.status)"
                    aria-haspopup="listbox"
                    :aria-expanded="statusMenuTaskId === t.id"
                    :aria-label="`Change status for ${t.title}`"
                    @click.stop="toggleStatusMenu(t.id)"
                  >
                    <i class="status-menu-dot" :style="{ background: statusMetaFor(t.status).dot }" aria-hidden="true"></i>
                    <span>{{ statusLabel(t.status) }}</span>
                    <Icon name="ChevronDown" :size="12" class="status-pill-chevron" />
                  </button>
                  <div v-if="statusMenuTaskId === t.id" class="status-menu" role="listbox" :aria-label="`Status for ${t.title}`">
                    <button
                      v-for="opt in STATUS_OPTIONS"
                      :key="opt.value"
                      type="button"
                      role="option"
                      class="status-menu-item"
                      :class="{ selected: t.status === opt.value }"
                      :aria-selected="t.status === opt.value"
                      @click.stop="setTaskStatus(t, opt.value)"
                    >
                      <span class="status-menu-item-main">
                        <i class="status-menu-dot" :style="{ background: opt.dot }" aria-hidden="true"></i>
                        {{ opt.label }}
                      </span>
                      <Icon v-if="t.status === opt.value" name="Check" :size="13" class="status-menu-check" />
                    </button>
                  </div>
                </div>
              </td>
              <td @click.stop>
                <div class="cu-row-actions">
                  <button type="button" class="cu-row-btn" title="Edit task" @click.stop="openTaskEditModal(t)">Edit</button>
                  <button type="button" class="cu-row-btn danger" @click.stop="requestDeleteTask(t)">Delete</button>
                </div>
              </td>
            </tr>
            <tr v-if="doneListTasks.length" class="cu-completed-divider">
              <td colspan="7">
                <button type="button" class="cu-completed-toggle" @click="showCompletedGroup = !showCompletedGroup">
                  <Icon :name="showCompletedGroup ? 'ChevronDown' : 'ChevronRight'" :size="14" />
                  Completed ({{ doneListTasks.length }})
                </button>
              </td>
            </tr>
            <tr v-for="t in (showCompletedGroup ? doneListTasks : [])" :key="'done-'+t.id" class="cu-list-row cu-row-done" :class="[statusPillClass(t.status), { 'is-menu-open': statusMenuTaskId === t.id }]" @click="openTaskDetail(t)" style="cursor: pointer;">
              <td>
                <strong class="cu-list-task-line cu-row-done">
                  <span class="cu-task-code">{{ getTaskCode(t) }}</span>
                  <span class="cu-list-task-title">{{ t.title }}</span>
                </strong>
                <div v-if="taskEvidence(t)?.hasEvidence" class="cu-gh-evidence-strip" style="margin-top: 5px; margin-bottom: 0;">
                  <span v-for="pr in taskEvidence(t).pullRequests" :key="pr.number" class="cu-gh-badge pr">
                    PR #{{ pr.number }} · {{ pr.status }}
                  </span>
                  <span v-if="taskEvidence(t).commits.length" class="cu-gh-badge">
                    {{ taskEvidence(t).commits.length }} commit(s)
                  </span>
                </div>
              </td>
              <td>
                <span class="cu-owner-cell">
                  <span class="avatar" :style="{ background: getMember(t.owner).color }">{{ getMember(t.owner).initials }}</span>
                  {{ t.owner }}
                </span>
              </td>
              <td>
                <div class="cu-tags" style="margin-bottom: 0;">
                  <span
                    v-for="tag in getTaskTags(t)"
                    :key="tag.label"
                    class="cu-tag"
                    :class="tag.tone"
                  >
                    {{ tag.label }}
                  </span>
                </div>
              </td>
              <td>
                <div class="cu-list-timing">
                  <span class="cu-tag cu-due-pill" :class="taskScheduleDetails(t).deadline.tone">
                    {{ taskScheduleDetails(t).deadline.text }}
                  </span>
                  <small v-if="taskScheduleDetails(t).sessionCompact" class="cu-list-session">
                    <Icon name="Clock" :size="11" />
                    {{ taskScheduleDetails(t).sessionCompact }}
                  </small>
                </div>
              </td>
              <td>
                <span class="cu-priority" :class="priorityTone(t.priority)">
                  <i class="cu-priority-dot" aria-hidden="true"></i> {{ t.priority }}
                </span>
              </td>
              <td class="status-cell" :class="{ 'menu-open': statusMenuTaskId === t.id }" @click.stop>
                <div :ref="(el) => setStatusMenuRef(t.id, el)" class="status-menu-wrap">
                  <button
                    type="button"
                    class="cu-status-pill status-pill-clickable"
                    :class="statusPillClass(t.status)"
                    aria-haspopup="listbox"
                    :aria-expanded="statusMenuTaskId === t.id"
                    :aria-label="`Change status for ${t.title}`"
                    @click.stop="toggleStatusMenu(t.id)"
                  >
                    <i class="cu-status-dot" :style="{ background: statusMetaFor(t.status).dot }" aria-hidden="true"></i>
                    <span>{{ statusLabel(t.status) }}</span>
                    <Icon name="ChevronDown" :size="12" class="status-pill-chevron" />
                  </button>
                  <div v-if="statusMenuTaskId === t.id" class="status-menu" role="listbox" :aria-label="`Status for ${t.title}`">
                    <button
                      v-for="opt in STATUS_OPTIONS"
                      :key="opt.value"
                      type="button"
                      role="option"
                      class="status-menu-item"
                      :class="{ selected: t.status === opt.value }"
                      :aria-selected="t.status === opt.value"
                      @click.stop="setTaskStatus(t, opt.value)"
                    >
                      <span class="status-menu-item-main">
                        <i class="status-menu-dot" :style="{ background: opt.dot }" aria-hidden="true"></i>
                        {{ opt.label }}
                      </span>
                      <Icon v-if="t.status === opt.value" name="Check" :size="13" class="status-menu-check" />
                    </button>
                  </div>
                </div>
              </td>
              <td @click.stop>
                <div class="cu-row-actions">
                  <button type="button" class="cu-row-btn" title="Edit task" @click.stop="openTaskEditModal(t)">Edit</button>
                  <button type="button" class="cu-row-btn danger" @click.stop="requestDeleteTask(t)">Delete</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </section>
    </template>

    <!-- Read-only task detail modal (opened by single-clicking a card or row) -->
    <Teleport to="body">
      <Transition name="detail-fade">
        <div v-if="detailTask" class="task-detail-overlay" :data-modal-theme="themeStore.themeId" @click.self="requestCloseForm">
          <div class="task-detail-modal" role="dialog" aria-modal="true" :aria-label="isCreatingInModal ? 'Create task' : isEditingInModal ? `Edit task: ${detailTask.title}` : `Task details: ${detailTask.title}`">
            <header class="task-detail-header">
              <div class="task-detail-heading">
                <span v-if="isCreatingInModal" class="task-detail-mode-tag">NEW TASK</span>
                <span v-else class="cu-task-code">{{ getTaskCode(detailTask) }}</span>
                <div v-if="isCreatingInModal || isEditingInModal" ref="statusPillRef" class="modal-status-dd" :class="{ open: statusPillMenuOpen }">
                  <button
                    type="button"
                    class="cu-status-pill status-pill-clickable modal-status-trigger"
                    :class="statusPillClass(modalStatusValue)"
                    aria-haspopup="listbox"
                    :aria-expanded="statusPillMenuOpen"
                    aria-label="Change task status"
                    @click.stop="toggleStatusPillMenu"
                  >
                    <i class="status-menu-dot" :style="{ background: modalStatusMeta.dot }" aria-hidden="true"></i>
                    {{ modalStatusMeta.label }}
                    <Icon name="ChevronDown" :size="12" class="status-pill-chevron" />
                  </button>
                  <div v-if="statusPillMenuOpen" class="status-menu modal-status-menu" role="listbox" aria-label="Task status options">
                    <button
                      v-for="opt in STATUS_OPTIONS"
                      :key="opt.value"
                      type="button"
                      role="option"
                      class="status-menu-item"
                      :class="{ selected: modalStatusValue === opt.value }"
                      :aria-selected="modalStatusValue === opt.value"
                      @click.stop="chooseModalStatus(opt.value)"
                    >
                      <span class="status-menu-item-main">
                        <i class="status-menu-dot" :style="{ background: opt.dot }" aria-hidden="true"></i>
                        {{ opt.label }}
                      </span>
                      <Icon v-if="modalStatusValue === opt.value" name="Check" :size="13" class="status-menu-check" />
                    </button>
                  </div>
                </div>
                <span v-if="!isCreatingInModal && !isEditingInModal" class="cu-status-pill" :class="statusPillClass(detailTask.status)">
                  <i class="status-menu-dot" :style="{ background: statusMetaFor(detailTask.status).dot }" aria-hidden="true"></i>
                  <span>{{ statusLabel(detailTask.status) }}</span>
                </span>
                <span v-if="!isCreatingInModal && !isEditingInModal" class="cu-priority" :class="priorityTone(detailTask.priority)">
                  <i class="cu-priority-dot" aria-hidden="true"></i>
                  {{ detailTask.priority }} priority
                </span>
                <span v-if="isEditingInModal" class="task-detail-mode-tag">Editing</span>
              </div>
              <button type="button" class="icon-button task-detail-close" aria-label="Close task details" @click.stop="attemptCloseModal()">
                <Icon name="X" :size="16" />
              </button>
            </header>

            <div v-if="isCreatingInModal" class="task-detail-body task-detail-edit" @click.stop>
              <input
                v-model="editDraft.title"
                class="cu-inline-input task-detail-title-input"
                maxlength="160"
                placeholder="Task name..."
                aria-label="New task title"
                @keyup.enter="submitCreateTask"
                @keyup.esc="cancelCreateTask"
              />
              <textarea
                v-model="editDraft.description"
                class="cu-inline-control task-detail-desc-input"
                rows="2"
                maxlength="600"
                placeholder="Description or notes for this task..."
                aria-label="New task description"
              ></textarea>

              <div class="task-detail-edit-grid">
                <label class="cu-inline-field modal-dd-field">
                  <span>Priority</span>
                  <ModalDropdown
                    v-model="editDraft.priority"
                    :options="priorityDropdownOptions"
                    aria-label="Priority"
                    placeholder="Select priority..."
                    :menu-max-height="180"
                  >
                    <template #trigger="{ selected }">
                      <span class="modal-dd-value modal-dd-value-dot">
                        <i class="status-menu-dot" :style="{ background: (PRIORITY_OPTIONS.find(o => o.value === (selected?.value || editDraft.priority)) || PRIORITY_OPTIONS[1]).dot }" aria-hidden="true"></i>
                        {{ selected?.label || editDraft.priority || 'Select priority...' }}
                      </span>
                    </template>
                  </ModalDropdown>
                </label>

                <label class="cu-inline-field">
                  <span>Actual deadline</span>
                  <input type="date" v-model="editDraft.due" class="cu-inline-control" aria-label="Actual deadline" />
                </label>

                <div class="cu-inline-field task-detail-timeslot-field">
                  <span>Work session time</span>
                  <div class="task-detail-timeslot-row">
                    <TimeSlotPicker
                      v-model:start="editDraft.slotStart"
                      v-model:end="editDraft.slotEnd"
                    />
                    <div v-if="editSessions.length" class="cu-inline-field modal-dd-field task-session-dd">
                      <ModalDropdown
                        :model-value="activeSessionId || ''"
                        :options="sessionDropdownOptions"
                        aria-label="Work session"
                        placeholder="Main slot"
                        :menu-max-height="220"
                        @update:model-value="selectEditSession($event || null)"
                      >
                        <template #trigger="{ selected }">
                          <span v-if="selected" class="modal-dd-value">
                            <Icon name="CalendarDays" :size="13" class="modal-dd-option-icon" />
                            {{ selected.label }}
                          </span>
                          <span v-else class="modal-dd-placeholder">Main slot</span>
                        </template>
                      </ModalDropdown>
                    </div>
                  </div>
                </div>
              </div>

              <div v-if="slotWarning" class="slot-warning" role="alert">
                <div class="slot-warning-head">
                  <Icon name="AlertTriangle" :size="15" />
                  <strong>Time slot conflict</strong>
                </div>
                <div class="slot-warning-clash">
                  <Icon :name="slotWarning.kindLabel === 'a team meeting' ? 'Users' : 'CalendarDays'" :size="13" />
                  <span class="slot-warning-clash-title">{{ slotWarning.conflictTitle }}</span>
                  <span v-if="slotWarning.conflictTime" class="slot-warning-clash-time">{{ slotWarning.conflictTime }}</span>
                  <span class="slot-warning-clash-kind">{{ slotWarning.kindLabel }}</span>
                </div>
                <p>{{ slotWarning.message }}</p>
                <div v-if="slotWarning.suggestions.length" class="slot-warning-suggestions">
                  <span>Open slots:</span>
                  <button
                    v-for="sug in slotWarning.suggestions"
                    :key="sug"
                    type="button"
                    class="slot-suggestion-chip"
                    @click="applySlotSuggestion(sug)"
                  >{{ sug }}</button>
                </div>
              </div>

              <div class="task-detail-edit-grid">
                <label class="cu-inline-field modal-dd-field">
                  <span>Assignee</span>
<ModalDropdown
                    v-model="editDraft.owner"
                    :options="assigneeDropdownOptions"
                    aria-label="Assignee"
                    placeholder="Select assignee..."
                    :menu-max-height="220"
                  >
                    <template #trigger="{ selected }">
                      <span v-if="selected && selected.value" class="modal-dd-value modal-dd-value-member">
                        <span class="modal-dd-avatar" :style="{ background: selected.color }">{{ selected.initials }}</span>
                        {{ selected.label }}<em v-if="selected.meBadge" class="modal-dd-me-badge">(Me)</em>
                      </span>
                      <span v-else class="modal-dd-placeholder">Select assignee...</span>
                    </template>
                  </ModalDropdown>                </label>

                <label class="cu-inline-field">
                  <span>Tag</span>
                  <input
                    v-model="editDraft.tags"
                    class="cu-inline-control"
                    placeholder="Design, Report"
                    @keyup.enter="submitCreateTask"
                    @keyup.esc="cancelCreateTask"
                  />
                </label>
              </div>
            </div>

            <div v-else-if="!isEditingInModal" class="task-detail-body">
              <h3 class="task-detail-title" :class="{ done: detailTask.status === 'Done' }">{{ detailTask.title }}</h3>
              <p class="task-detail-desc" :class="{ 'is-empty': !detailTask.description }">
                {{ detailTask.description || 'No description or notes added yet.' }}
              </p>

              <!-- Group 1: Core task ownership & category -->
              <section class="task-detail-section" aria-label="Task details">
                <h4 class="task-detail-section-label">Task Overview</h4>
                <dl class="task-detail-grid">
                  <div class="task-detail-field">
                    <dt>Assignee</dt>
                    <dd>
                      <span class="cu-owner-cell">
                        <span class="avatar" :style="{ background: getMember(detailTask.owner).color }">{{ getMember(detailTask.owner).initials }}</span>
                        {{ detailTask.owner || 'Unassigned' }}
                      </span>
                    </dd>
                  </div>
                  <div class="task-detail-field">
                    <dt>Category</dt>
                    <dd class="task-detail-tags">
                      <span
                        v-for="tag in getTaskTags(detailTask)"
                        :key="tag.label"
                        class="cu-tag"
                        :class="tag.tone"
                      >{{ tag.label }}</span>
                    </dd>
                  </div>
                </dl>
              </section>

              <!-- Group 2: Schedule & Planning (clearly separates Official Deadline vs Work Sessions vs AI Planned Completion) -->
              <section class="task-detail-section task-detail-schedule-card" aria-label="Schedule and planning">
                <h4 class="task-detail-section-label">Schedule &amp; Planning</h4>
                <div class="task-schedule-rows">
                  <div class="task-schedule-row">
                    <span class="task-schedule-key">
                      <Icon name="Calendar" :size="13" />
                      Official deadline
                    </span>
                    <div class="task-schedule-val">
                      <span class="cu-tag cu-due-pill" :class="taskScheduleDetails(detailTask).deadline.tone">
                        {{ taskScheduleDetails(detailTask).deadline.text }}
                      </span>
                      <small v-if="detailTask.due" class="task-schedule-sub">{{ taskScheduleDetails(detailTask).fullDeadlineDate }}</small>
                    </div>
                  </div>

                  <div class="task-schedule-row">
                    <span class="task-schedule-key">
                      <Icon name="Clock" :size="13" />
                      <span>Scheduled work {{ taskScheduleDetails(detailTask).sessions.length === 1 ? 'session' : 'sessions' }}</span>
                      <span v-if="taskScheduleDetails(detailTask).sessionHeaderSummary" class="task-session-summary-pill">
                        {{ taskScheduleDetails(detailTask).sessionHeaderSummary }}
                      </span>
                    </span>
                    <div class="task-schedule-val">
                      <template v-if="taskScheduleDetails(detailTask).sessions.length">
                        <div class="task-session-rows">
                          <div v-for="sess in taskScheduleDetails(detailTask).sessions" :key="sess.id" class="task-session-row">
                            <span class="task-session-label">{{ sess.label }}</span>
                            <span class="task-session-datetime">
                              <strong v-if="sess.dateLabel">{{ sess.dateLabel }}</strong>
                              <span v-if="sess.dateLabel && sess.timeRange" class="task-session-sep">·</span>
                              <span>{{ sess.timeRange }}</span>
                            </span>
                            <em v-if="sess.durationLabel" class="task-session-dur">{{ sess.durationLabel }}</em>
                          </div>
                        </div>
                      </template>
                      <span v-else class="task-schedule-empty">Not scheduled on calendar yet</span>
                    </div>
                  </div>

                  <div
                    v-if="taskScheduleDetails(detailTask).estimatedLabel || taskScheduleDetails(detailTask).plannedCompletionLabel || taskScheduleDetails(detailTask).aiReason"
                    class="task-schedule-row"
                  >
                    <span class="task-schedule-key">
                      <Icon name="Sparkles" :size="13" />
                      Planned completion &amp; effort
                    </span>
                    <div class="task-schedule-val">
                      <div class="task-effort-pills">
                        <span v-if="taskScheduleDetails(detailTask).plannedCompletionLabel" class="task-effort-pill">
                          Target: {{ taskScheduleDetails(detailTask).plannedCompletionLabel }}
                        </span>
                        <span v-if="taskScheduleDetails(detailTask).estimatedLabel" class="task-effort-pill">
                          Est. {{ taskScheduleDetails(detailTask).estimatedLabel }}
                        </span>
                        <span v-if="taskScheduleDetails(detailTask).scheduledLabel" class="task-effort-pill is-scheduled">
                          Scheduled {{ taskScheduleDetails(detailTask).scheduledLabel }}
                        </span>
                      </div>
                      <small v-if="taskScheduleDetails(detailTask).aiReason" class="task-schedule-sub">{{ taskScheduleDetails(detailTask).aiReason }}</small>
                    </div>
                  </div>
                </div>
              </section>

              <!-- Group 3: Linked Evidence (shown only when present) -->
              <section v-if="taskEvidence(detailTask)?.hasEvidence || docsEvidence(detailTask)?.hasEvidence" class="task-detail-section" aria-label="Linked activity">
                <h4 class="task-detail-section-label">Linked Activity</h4>
                <div class="cu-gh-evidence-strip" style="margin-bottom: 0;">
                  <span v-if="taskEvidence(detailTask)?.branches?.[0]" class="cu-gh-badge">
                    <Icon name="GitBranch" :size="11" /> {{ taskEvidence(detailTask).branches[0] }}
                  </span>
                  <span v-for="pr in (taskEvidence(detailTask)?.pullRequests || [])" :key="pr.number" class="cu-gh-badge pr">
                    PR #{{ pr.number }} · {{ pr.status }}
                  </span>
                  <span v-if="taskEvidence(detailTask)?.commits?.length" class="cu-gh-badge">
                    {{ taskEvidence(detailTask).commits.length }} commit(s)
                  </span>
                  <span v-if="docsEvidence(detailTask)?.hasEvidence" class="cu-gh-badge">
                    <Icon name="FileText" :size="11" /> {{ docsEvidence(detailTask).documentTitle || 'Google Doc' }}
                  </span>
                </div>
              </section>
            </div>

            <!-- In-modal edit form — mirrors the read-only layout so switching
                 Edit task ↔ details never resizes or shifts the modal -->
            <div v-else class="task-detail-body task-detail-edit" @click.stop>
              <input
                v-model="editDraft.title"
                class="cu-inline-input task-detail-title-input"
                maxlength="160"
                placeholder="Task name"
                aria-label="Task title"
                @keyup.enter="saveModalEdit"
                @keyup.esc="cancelModalEdit"
              />
              <textarea
                v-model="editDraft.description"
                class="cu-inline-control task-detail-desc-input"
                rows="2"
                maxlength="600"
                placeholder="Description or notes for this task..."
                aria-label="Task description"
              ></textarea>

              <div class="task-detail-edit-grid">
                <label class="cu-inline-field modal-dd-field">
                  <span>Priority</span>
                  <ModalDropdown
                    v-model="editDraft.priority"
                    :options="priorityDropdownOptions"
                    aria-label="Priority"
                    placeholder="Select priority..."
                    :menu-max-height="180"
                  >
                    <template #trigger="{ selected }">
                      <span class="modal-dd-value modal-dd-value-dot">
                        <i class="status-menu-dot" :style="{ background: (PRIORITY_OPTIONS.find(o => o.value === (selected?.value || editDraft.priority)) || PRIORITY_OPTIONS[1]).dot }" aria-hidden="true"></i>
                        {{ selected?.label || editDraft.priority || 'Select priority...' }}
                      </span>
                    </template>
                  </ModalDropdown>
                </label>

                <label class="cu-inline-field">
                  <span>Actual deadline</span>
                  <input type="date" v-model="editDraft.due" class="cu-inline-control" aria-label="Actual deadline" />
                </label>

                <div class="cu-inline-field task-detail-timeslot-field">
                  <span>Work session time</span>
                  <div class="task-detail-timeslot-row">
                    <TimeSlotPicker
                      v-model:start="editDraft.slotStart"
                      v-model:end="editDraft.slotEnd"
                    />
                    <div v-if="editSessions.length" class="cu-inline-field modal-dd-field task-session-dd">
                      <ModalDropdown
                        :model-value="activeSessionId || ''"
                        :options="sessionDropdownOptions"
                        aria-label="Work session"
                        placeholder="Main slot"
                        :menu-max-height="220"
                        @update:model-value="selectEditSession($event || null)"
                      >
                        <template #trigger="{ selected }">
                          <span v-if="selected" class="modal-dd-value">
                            <Icon name="CalendarDays" :size="13" class="modal-dd-option-icon" />
                            {{ selected.label }}
                          </span>
                          <span v-else class="modal-dd-placeholder">Main slot</span>
                        </template>
                      </ModalDropdown>
                    </div>
                  </div>
                </div>
              </div>

              <div v-if="slotWarning" class="slot-warning" role="alert">
                <div class="slot-warning-head">
                  <Icon name="AlertTriangle" :size="15" />
                  <strong>Time slot conflict</strong>
                </div>
                <div class="slot-warning-clash">
                  <Icon :name="slotWarning.kindLabel === 'a team meeting' ? 'Users' : 'CalendarDays'" :size="13" />
                  <span class="slot-warning-clash-title">{{ slotWarning.conflictTitle }}</span>
                  <span v-if="slotWarning.conflictTime" class="slot-warning-clash-time">{{ slotWarning.conflictTime }}</span>
                  <span class="slot-warning-clash-kind">{{ slotWarning.kindLabel }}</span>
                </div>
                <p>{{ slotWarning.message }}</p>
                <div v-if="slotWarning.suggestions.length" class="slot-warning-suggestions">
                  <span>Open slots:</span>
                  <button
                    v-for="sug in slotWarning.suggestions"
                    :key="sug"
                    type="button"
                    class="slot-suggestion-chip"
                    @click="applySlotSuggestion(sug)"
                  >{{ sug }}</button>
                </div>
              </div>

              <div class="task-detail-edit-grid">
                <label class="cu-inline-field modal-dd-field">
                  <span>Assignee</span>
                  <ModalDropdown
                    v-model="editDraft.owner"
                    :options="assigneeDropdownOptions"
                    aria-label="Assignee"
                    placeholder="Select assignee..."
                    :menu-max-height="220"
                  >
                    <template #trigger="{ selected }">
                      <span v-if="selected && selected.value" class="modal-dd-value modal-dd-value-member">
                        <span class="modal-dd-avatar" :style="{ background: selected.color }">{{ selected.initials }}</span>
                        {{ selected.label }}<em v-if="selected.meBadge" class="modal-dd-me-badge">(Me)</em>
                      </span>
                      <span v-else class="modal-dd-placeholder">Select assignee...</span>
                    </template>
                  </ModalDropdown>
                </label>

                <label class="cu-inline-field">
                  <span>Category</span>
                  <input
                    v-model="editDraft.tags"
                    class="cu-inline-control"
                    placeholder="Design, Report"
                    @keyup.enter="saveModalEdit"
                    @keyup.esc="cancelModalEdit"
                  />
                </label>
              </div>

              <!-- Same live sections as the read-only view: totals stay
                   accurate while date/time fields are edited -->
              <div class="task-detail-section" role="group" aria-label="Work planning summary">
                <h4 class="task-detail-section-title">Work planning summary</h4>
                <div class="task-planning-grid">
                  <div class="task-planning-card">
                    <span class="task-planning-label"><Icon name="Clock3" :size="13" /> Estimated effort</span>
                    <strong v-if="detailSessionSummary?.estimatedHours !== null && detailSessionSummary?.estimatedHours !== undefined">
                      {{ formatHours(detailSessionSummary.estimatedHours) }}
                    </strong>
                    <template v-else>
                      <strong>{{ detailSessionSummary?.scheduledHours ? formatHours(detailSessionSummary.scheduledHours) : '—' }}</strong>
                      <small class="task-planning-note">total scheduled duration</small>
                    </template>
                  </div>
                  <div class="task-planning-card">
                    <span class="task-planning-label"><Icon name="ListTodo" :size="13" /> Work sessions</span>
                    <strong>{{ detailSessionSummary?.sessionCount || 0 }}</strong>
                    <small class="task-planning-note" v-if="detailSessionSummary?.sessionCount">{{ formatHours(detailSessionSummary.rawScheduledHours) }} total</small>
                  </div>
                  <div class="task-planning-card">
                    <span class="task-planning-label"><Icon name="Sparkles" :size="13" /> AI planned completion</span>
                    <template v-if="detailTargetLabel">
                      <strong>{{ detailTargetLabel.date }}</strong>
                      <small class="task-planning-note" v-if="detailTargetLabel.time">by {{ detailTargetLabel.time }}</small>
                    </template>
                    <strong v-else>—</strong>
                  </div>
                  <div class="task-planning-card">
                    <span class="task-planning-label"><Icon name="CalendarClock" :size="13" /> Actual deadline</span>
                    <strong>{{ detailDraftDeadlineLabel || '—' }}</strong>
                    <small class="task-planning-note" v-if="detailDraftDeadlineLabel">Official due date</small>
                  </div>
                </div>
              </div>

              <div class="task-detail-section" role="group" aria-label="Scheduled work sessions">
                <div class="task-sessions-head">
                  <h4 class="task-detail-section-title">Scheduled work sessions</h4>
                  <span v-if="detailSessionSummary?.sessionCount" class="task-sessions-total">
                    {{ detailSessionSummary.sessionCount }} session{{ detailSessionSummary.sessionCount === 1 ? '' : 's' }} · {{ formatHours(detailSessionSummary.rawScheduledHours) }}
                  </span>
                </div>
                <div v-if="detailSessionSummary?.sessions?.length" class="task-session-list">
                  <div v-for="sess in detailSessionSummary.sessions" :key="sess.eventId" class="task-session-row">
                    <span class="task-session-index">{{ sess.sessionCount > 1 ? `Session ${sess.sessionIndex} of ${sess.sessionCount}` : 'Session' }}</span>
                    <span class="task-session-when">
                      <Icon name="CalendarDays" :size="12" />
                      {{ sessionDateTimeLabel(sess.date) }}
                      <em class="task-session-time">{{ sess.start }} – {{ sess.end }}</em>
                      <em v-if="sessionDurationLabel(sess.durationMinutes)" class="task-session-dur">{{ sessionDurationLabel(sess.durationMinutes) }}</em>
                    </span>
                    <button
                      type="button"
                      class="task-session-edit-btn"
                      :aria-label="`Edit session on ${sess.date} in Schedule`"
                      title="Edit this session in Schedule"
                      @click.stop="editSessionInSchedule(sess)"
                    >
                      <Icon name="Pencil" :size="12" />
                      Edit
                    </button>
                  </div>
                </div>
                <p v-else class="task-sessions-empty">No work sessions scheduled yet.</p>
              </div>
            </div>

            <!-- Unsaved-changes confirmation bar (Create/Edit modes) -->
            <div v-if="showCloseConfirm" class="close-confirm-bar" role="alertdialog" aria-label="Unsaved changes confirmation">
              <div class="close-confirm-text">
                <Icon name="AlertTriangle" :size="15" />
                <span><strong>You have unsaved changes.</strong> Do you want to save before closing?</span>
              </div>
              <div class="close-confirm-actions">
                <button type="button" class="cu-row-btn danger" @click="discardFormChanges">Discard</button>
                <button type="button" class="button secondary" @click="keepEditing">Keep editing</button>
                <button type="button" class="button primary new-task-cta" @click.stop="saveAndCloseTask()">
                  Save
                </button>
              </div>
            </div>

            <footer class="task-detail-footer">
              <template v-if="isCreatingInModal">
                <span class="task-detail-spacer"></span>
                <button type="button" class="button secondary" @click="cancelCreateTask">Cancel</button>
                <button type="button" class="button primary new-task-cta" @click="saveAndCloseTask">
                  Create task
                </button>
              </template>
              <template v-else-if="!isEditingInModal">
                <button type="button" class="cu-row-btn danger" @click="requestDeleteTask(detailFromId() || detailTask)">Delete</button>
                <span class="task-detail-spacer"></span>
                <button type="button" class="button secondary" @click="viewTaskInSchedule">
                  <Icon name="CalendarDays" :size="14" />
                  View in Schedule
                </button>
                <button type="button" class="button secondary" @click="closeDetail">Close</button>
                <button type="button" class="button primary new-task-cta" @click="editFromDetail">
                  <Icon name="Pencil" :size="14" />
                  Edit task
                </button>
              </template>
              <template v-else>
                <button type="button" class="cu-row-btn danger" @click="requestDeleteTask(detailFromId() || detailTask)">Delete</button>
                <span class="task-detail-spacer"></span>
                <button type="button" class="button secondary" @click="cancelModalEdit">Cancel</button>
                <button type="button" class="button primary new-task-cta" @click.stop="saveAndCloseTask()">
                  Save
                </button>
              </template>
            </footer>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- Delete task confirmation modal -->
    <Teleport to="body">
      <Transition name="detail-fade">
        <div v-if="taskPendingDelete" class="delete-confirm-overlay" :data-modal-theme="themeStore.themeId" @click.self="cancelDeleteTask">
          <div class="delete-confirm-modal" role="alertdialog" aria-modal="true" aria-label="Delete task confirmation">
            <div class="delete-confirm-icon" aria-hidden="true">
              <Icon name="Trash2" :size="22" />
            </div>
            <h3 class="delete-confirm-title">Delete task?</h3>
            <p class="delete-confirm-body">
              Are you sure you want to delete
              <strong>{{ taskPendingDelete.code }}: {{ taskPendingDelete.title }}</strong>?
              This will remove it for everyone in the workspace.
            </p>
            <div class="delete-confirm-actions">
              <button type="button" class="button secondary" @click="cancelDeleteTask">Cancel</button>
              <button type="button" class="delete-confirm-btn" @click="confirmDeleteTask">
                <Icon name="Trash2" :size="14" />
                Delete task
              </button>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.tasks-board-wrapper { display: flex; flex-direction: column; gap: 12px; }
.compact-heading { margin-bottom: 0; }
.compact-heading-row { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.compact-heading-left { display: flex; align-items: center; gap: 14px; flex: 1; min-width: 0; flex-wrap: wrap; }
.compact-heading-row h1 { margin: 0; flex-shrink: 0; }
.compact-heading-row .group-switcher-bar { margin-top: 0; min-width: 0; }
.compact-heading-actions { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.compact-heading-row .new-task-cta { flex-shrink: 0; }
.cu-actions .new-task-cta { margin-left: 4px; flex-shrink: 0; }
.new-task-cta { height: 36px; min-height: 36px; padding: 0 14px; border-radius: 10px; font-size: 13px; display: inline-flex; align-items: center; gap: 6px; background: #25316d; border-color: #25316d; box-shadow: 0 2px 6px rgba(15, 23, 42, 0.08); transition: background 0.15s ease, box-shadow 0.15s ease; white-space: nowrap; }
.new-task-cta:hover { background: #1e2859; box-shadow: 0 2px 6px rgba(15, 23, 42, 0.04); transform: none; }

/* List view polish — floating pastel card rows in a glass container (mirrors TasksPage) */
.tasks-board-wrapper .table-wrap { background: rgba(255, 255, 255, 0.85); border: 1px solid rgba(199, 210, 240, 0.8); border-radius: 16px; box-shadow: 0 8px 30px rgba(37, 49, 109, 0.04); overflow: hidden; }
.tasks-board-wrapper .table-wrap table { border-collapse: separate; border-spacing: 0 10px; }
.cu-list-head { background: linear-gradient(180deg, rgba(224, 231, 255, 0.6), rgba(250, 245, 255, 0.35) 60%, rgba(255, 255, 255, 0.8)); }
.cu-list-head th { color: #25316d; font-weight: 600; font-size: 12.5px; letter-spacing: 0.02em; padding-top: 14px; padding-bottom: 14px; padding-left: 20px; }
.cu-list-head th:first-child { padding-left: 24px; }
.cu-list-row { border-collapse: separate; transition: box-shadow 0.15s ease, transform 0.15s ease; box-shadow: 0 2px 8px rgba(37, 49, 109, 0.03); }
.cu-list-row td { border-top: none; padding-top: 14px; padding-bottom: 14px; }
.cu-list-row td:first-child { border-radius: 12px 0 0 12px; padding-left: 20px; }
.cu-list-row td:last-child { border-radius: 0 12px 12px 0; padding-right: 20px; }
.cu-list-row td strong { font-size: 15px; font-weight: 500; }
.cu-list-row.pill-todo { background: linear-gradient(90deg, rgba(255, 228, 230, 0.7), rgba(255, 255, 255, 0.9) 55%); }
.cu-list-row.pill-progress { background: linear-gradient(90deg, rgba(224, 231, 255, 0.7), rgba(255, 255, 255, 0.9) 55%); }
.cu-list-row.pill-review { background: linear-gradient(90deg, rgba(254, 243, 199, 0.65), rgba(255, 255, 255, 0.9) 55%); }
.cu-list-row.pill-done { background: linear-gradient(90deg, rgba(209, 250, 229, 0.5), rgba(255, 255, 255, 0.92) 55%); opacity: 0.85; }
.cu-list-row:hover { box-shadow: 0 6px 16px rgba(37, 49, 109, 0.08); transform: translateY(-1px); background-color: rgba(255, 255, 255, 0.55); }
.cu-list-row.cu-row-done { opacity: 0.85; }
.cu-owner-cell { display: inline-flex; align-items: center; gap: 8px; }
.cu-owner-cell .avatar { width: 26px; height: 26px; border-radius: 50%; display: inline-grid; place-items: center; color: #fff; font-size: 11px; font-weight: 600; flex-shrink: 0; box-shadow: 0 1px 4px rgba(37, 49, 109, 0.15); }
.cu-priority { display: inline-flex; align-items: center; gap: 7px; font-weight: 600; }
.cu-priority.prio-high { color: var(--td-prio-high, #EA4335); }
.cu-priority.prio-medium { color: var(--td-prio-medium, #B45309); }
.cu-priority.prio-low { color: var(--td-prio-low, #64748b); }
.cu-priority-dot { width: 8px; height: 8px; border-radius: 999px; display: inline-block; background: currentColor; box-shadow: 0 0 0 3px var(--td-dot-ring, rgba(255, 255, 255, 0.65)); }
.cu-tag.due-done { background: var(--td-due-done-bg, #dcfce7); color: var(--td-due-done-ink, #166534); }
.cu-tag.due-overdue { background: var(--td-due-overdue-bg, #fee2e2); color: var(--td-due-overdue-ink, #b91c1c); }
.cu-tag.due-today { background: var(--td-due-today-bg, #ffedd5); color: var(--td-due-today-ink, #c2410c); }
.cu-tag.due-upcoming { background: var(--td-due-upcoming-bg, #e0f2fe); color: var(--td-due-upcoming-ink, #0369a1); }
.cu-tag.tag-design { background: var(--td-tag-design-bg, #fef3c7); color: var(--td-tag-design-ink, #92400e); }
.cu-tag.tag-research,
.cu-tag.tag-custom { background: var(--td-tag-research-bg, #f3e8ff); color: var(--td-tag-research-ink, #6b21a8); }
.cu-tag.tag-report,
.cu-tag.tag-project { background: var(--td-tag-neutral-bg, #f1f5f9); color: var(--td-tag-neutral-ink, #334155); }
.cu-status-pill { display: inline-flex; align-items: center; gap: 8px; border-radius: 999px; padding: 5px 13px; font-size: 12.5px; font-weight: 600; line-height: 1.25; white-space: nowrap; flex-shrink: 0; }
.cu-status-pill.pill-done { background: #ecfdf5; color: #047857; }
.cu-status-pill.pill-review { background: #fffbeb; color: #b45309; }
.cu-status-pill.pill-progress { background: #eef2ff; color: #4338ca; }
.cu-status-pill.pill-todo { background: #fff1f2; color: #be123c; }

.cu-completed-divider td { padding-top: 18px; padding-bottom: 8px; border-top: none; background: transparent; box-shadow: none; }
.cu-completed-divider td:first-child { padding-left: 24px; }
.cu-completed-divider:hover { box-shadow: none; transform: none; }
.cu-completed-toggle { display: inline-flex; align-items: center; gap: 6px; border: none; background: transparent; color: #64748b; font-size: 13px; font-weight: 600; cursor: pointer; padding: 4px 2px; }
.cu-completed-toggle:hover { color: #25316d; }
.cu-row-actions { display: flex; gap: 6px; opacity: 1; }
.cu-row-btn { height: 28px; padding: 0 10px; border-radius: 8px; font-size: 12px; font-weight: 500; border: 1px solid #e2e8f0; background: #ffffff; color: #374151; cursor: pointer; transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease; }
.cu-row-btn:hover { background: #f8fafc; border-color: #cbd5e1; color: #25316d; }
.cu-row-btn.danger:hover { background: #fef2f2; border-color: #fecaca; color: #dc2626; }
.cu-row-btn:hover { background: rgba(238, 241, 251, 0.3); border-color: #b9c2e2; color: #25316d; }
.cu-row-btn.danger:hover { color: #b91c1c; border-color: #fecaca; background: #fef2f2; }
.distribution-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(320px, 0.85fr);
  gap: 20px;
  align-items: start;
}
@media (max-width: 1050px) {
  .distribution-grid { grid-template-columns: 1fr; }
  .distribution-side { position: static; }
}
.distribution-grid .analysis-tasks {
  width: 100%;
  margin: 0;
  min-height: 680px;
  max-height: calc(100vh - 96px);
}

/* Right sticky summary panel */
.distribution-side {
  position: sticky;
  top: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-height: calc(100vh - 140px);
  background: rgba(255, 255, 255, 0.92);
  border: 1px solid rgba(199, 210, 240, 0.8);
  border-radius: 16px;
  box-shadow: 0 8px 30px rgba(37, 49, 109, 0.06);
  padding: 16px;
}
.distribution-side-scroll { overflow-y: auto; flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 14px; padding-right: 4px; }
.side-card { background: #fbfcfe; border: 1px solid #e7edf4; border-radius: 12px; padding: 14px; }
.side-card h3 { margin: 0 0 4px; font-size: 13.5px; color: #25316d; }
.side-sub { margin: 0 0 10px; font-size: 11.5px; color: #7c8991; }
.side-workload-row { margin-bottom: 12px; }
.side-workload-row:last-child { margin-bottom: 0; }
.side-workload-head { display: flex; align-items: center; gap: 8px; margin-bottom: 5px; }
.side-workload-head .avatar { width: 24px; height: 24px; border-radius: 50%; display: inline-grid; place-items: center; color: #fff; font-size: 10px; font-weight: 600; flex-shrink: 0; }
.side-workload-name { flex: 1; font-size: 12.5px; font-weight: 600; color: #1e293b; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.side-workload-head strong { font-size: 11.5px; color: #475569; white-space: nowrap; }
.side-bar-track { height: 7px; border-radius: 999px; background: #eef2f7; overflow: hidden; }
.side-bar-fill { height: 100%; border-radius: 999px; transition: width 0.3s ease; }
.side-day { margin-bottom: 12px; }
.side-day:last-child { margin-bottom: 0; }
.side-day-date { font-size: 11px; font-weight: 700; color: #25316d; margin-bottom: 5px; }
.side-block { display: grid; grid-template-columns: 62px minmax(0, 1fr) auto 62px; gap: 6px; align-items: center; padding: 5px 8px; border-radius: 8px; background: #eef2fb; margin-bottom: 4px; font-size: 11px; }
.side-block-time, .side-block-end { color: #4338ca; font-weight: 600; white-space: nowrap; }
.side-block-end { text-align: right; color: #64748b; }
.side-block-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #1e293b; }
.side-block-owner { color: #7c8991; white-space: nowrap; }
.side-empty { font-size: 12px; color: #94a3b8; margin: 0; }
.side-footer { border-top: 1px solid #e7edf4; padding-top: 12px; display: flex; flex-direction: column; gap: 8px; }
.side-footer-summary { font-size: 12px; font-weight: 600; color: #475569; }
.side-save { width: 100%; justify-content: center; }

/* Allocated time row on task cards */
.dist-alloc-row { display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; color: #4338ca; background: #eef2ff; border: 1px solid #dbe3ff; border-radius: 999px; padding: 4px 10px; margin: 8px 0 2px; }
.dist-alloc-row.clash { color: #b91c1c; background: #fef2f2; border-color: #fecaca; }
.dist-alloc-label { font-weight: 600; }
.dist-alloc-label.muted { color: #94a3b8; font-weight: 500; }
.dist-alloc-warning { font-size: 10.5px; font-weight: 700; }
.analysis-quick-prompts button.active { background: #111827; color: #fff; border-color: #111827; }
.cu-search-bar { display: flex; align-items: center; gap: 10px; background: #f3f4f6; border: 1px solid #e5e7eb; border-radius: 10px; padding: 9px 14px; color: #6b7280; }
.cu-search-bar input { border: none; background: transparent; width: 100%; font-size: 14px; color: #1f2937; outline: none; }
.clear-btn { border: none; background: transparent; font-size: 18px; color: #6b7280; cursor: pointer; }
.cu-subbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; margin: 16px 0 12px 0; border-bottom: 1px solid #e5e7eb; padding-bottom: 10px; }
.cu-views { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 18px; min-width: 0; max-width: 100%; }
.cu-view-tab { display: inline-flex; align-items: center; gap: 6px; background: transparent; border: none; border-bottom: 2px solid transparent; padding: 6px 2px 10px; margin-bottom: -11px; font-size: 14px; font-weight: 500; color: #6b7280; text-decoration: none; cursor: pointer; }
.cu-view-tab.active { color: #4f46e5; border-bottom-color: #4f46e5; font-weight: 600; }
.cu-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; max-width: 100%; }
.cu-pill-select, .cu-pill-btn { display: inline-flex; align-items: center; gap: 6px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 0 12px; height: 36px; font-size: 13px; font-weight: 500; color: #334155; cursor: pointer; white-space: nowrap; transition: background 0.18s ease, border-color 0.18s ease, color 0.18s ease, box-shadow 0.18s ease; }
.cu-dropdown { position: relative; display: inline-flex; }
.cu-dropdown-trigger { gap: 8px; }
.cu-dropdown-trigger:hover, .cu-dropdown.open .cu-dropdown-trigger { background: #f8fafc; border-color: #cbd5e1; box-shadow: 0 2px 6px rgba(15, 23, 42, 0.04); }
.cu-dropdown-trigger .cu-pill-chevron { transition: transform 0.18s ease; }
.cu-dropdown.open .cu-pill-chevron { transform: rotate(180deg); }
.cu-dropdown-menu { position: absolute; top: calc(100% + 6px); right: 0; min-width: 210px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 6px; box-shadow: 0 12px 32px rgba(15, 23, 42, 0.12), 0 2px 6px rgba(15, 23, 42, 0.04); z-index: 50; display: grid; gap: 2px; animation: cuDropdownIn 0.16s ease; transform-origin: top right; }
@keyframes cuDropdownIn { from { opacity: 0; transform: scale(0.96) translateY(-4px); } to { opacity: 1; transform: scale(1) translateY(0); } }
.cu-dropdown-item { display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%; padding: 8px 10px; border: none; background: transparent; border-radius: 9px; font-size: 13px; font-weight: 500; color: #334155; cursor: pointer; text-align: left; transition: background 0.15s ease, color 0.15s ease; }
.cu-dropdown-item:hover { background: #f1f5f9; color: #0f172a; }
.cu-dropdown-item.selected { background: #eef2ff; color: #4338ca; font-weight: 600; }
.cu-dropdown-item-main { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
.cu-dropdown-avatar { width: 20px; height: 20px; border-radius: 50%; display: inline-grid; place-items: center; font-size: 8.5px; font-weight: 700; color: #ffffff; flex-shrink: 0; }
.cu-dropdown-option-icon { color: #64748b; flex-shrink: 0; }
.cu-dropdown-check { color: #4338ca; flex-shrink: 0; }
.cu-pill-chevron { color: #94a3b8; flex-shrink: 0; }
.cu-pill-filter > .lucide-icon, .cu-pill-filter > svg:first-child { color: #64748b; }
.cu-pill-btn.active { background: #eef2ff; border-color: #6366f1; color: #4338ca; font-weight: 600; }
.cu-board { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 16px; align-items: start; padding-bottom: 12px; }

/* Column & Drop-Zone Highlight — soft containers matching Tasks board */
.cu-column {
  background: rgba(255, 255, 255, 0.6);
  border: 1px solid rgba(226, 232, 240, 0.6);
  border-radius: 16px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  transition: background-color 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;
}
.cu-column.tint-todo { background: linear-gradient(180deg, rgba(255, 228, 230, 0.65), rgba(255, 241, 242, 0.35) 55%, rgba(255, 255, 255, 0.9)); border-color: #fecdd3; }
.cu-column.tint-progress { background: linear-gradient(180deg, rgba(224, 231, 255, 0.75), rgba(240, 249, 255, 0.4) 55%, #ffffff); border-color: #c7d2fe; }
.cu-column.tint-review { background: linear-gradient(180deg, rgba(254, 243, 199, 0.65), rgba(255, 251, 235, 0.35) 55%, rgba(255, 255, 255, 0.9)); border-color: #fde68a; }
.cu-column.tint-done { background: linear-gradient(180deg, rgba(209, 250, 229, 0.65), rgba(236, 253, 245, 0.35) 55%, rgba(255, 255, 255, 0.9)); border-color: #a7f3d0; }
.cu-column.is-drag-over {
  background: rgba(226, 232, 240, 0.45);
  border: 2px dashed rgba(148, 163, 184, 0.7);
}

.cu-col-header { display: flex; align-items: center; justify-content: space-between; padding-bottom: 8px; border-bottom: 1px solid rgba(203, 213, 225, 0.5); margin-bottom: 4px; }
.cu-col-title { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 14px; color: #1e293b; }
.cu-status-dot { width: 9px; height: 9px; border-radius: 999px; flex-shrink: 0; box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.7); }
.cu-count { background: rgba(241, 245, 249, 0.9); border: 1px solid rgba(226, 232, 240, 0.8); color: #475569; font-size: 11px; font-weight: 600; padding: 1px 8px; border-radius: 999px; }
.cu-col-add { border: none; background: transparent; font-size: 18px; color: #64748b; cursor: pointer; line-height: 1; }
.cu-col-add:hover { color: #0f172a; }
.cu-cards { display: flex; flex-direction: column; gap: 10px; }
.cu-card { background: linear-gradient(180deg, #f7f8fe 0%, #ffffff 40%); border: 1px solid rgba(224, 231, 255, 0.9); border-radius: 16px; padding: 14px 15px; box-shadow: 0 2px 6px rgba(37, 49, 109, 0.05); cursor: pointer; min-width: 0; max-width: 100%; overflow: hidden; transition: transform 0.15s ease, box-shadow 0.15s ease, border-color 0.14s ease, opacity 0.12s ease; }
.cu-card:hover { box-shadow: 0 8px 20px rgba(15, 23, 42, 0.1); border-color: rgba(165, 180, 252, 0.95); transform: translateY(-2px); }
.cu-card:focus-visible { outline: 2px solid #4f46e5; outline-offset: 2px; }
.cu-card.is-dragging { opacity: 0.9; cursor: grabbing; box-shadow: 0 6px 14px rgba(15, 23, 42, 0.14); transform: scale(1.01); }
.cu-inline-spacer { flex: 1; }
.cu-drop-slot { min-height: 76px; border-radius: 12px; background: rgba(241, 245, 249, 0.8); border: 1px dashed #cbd5e1; }
.cu-card-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; min-width: 0; }
.cu-card-top-meta { display: inline-flex; align-items: center; gap: 7px; min-width: 0; flex-wrap: wrap; }
.cu-priority { display: inline-flex; align-items: center; gap: 8px; font-size: 11.5px; font-weight: 650; white-space: nowrap; }
.cu-card-menu { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; }
.cu-card-menu button,
.cu-card-icon-btn { display: inline-grid; place-items: center; width: 26px; height: 26px; border: 1px solid transparent; background: #f1f5f9; color: #475569; padding: 0; border-radius: 7px; cursor: pointer; transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease; }
.cu-card-menu button:hover { background: #e2e8f0; color: #0f172a; }
.cu-card-menu button.danger:hover { background: #fee2e2; color: #b91c1c; border-color: #fecaca; }
.cu-card-title { display: block; font-size: 14px; font-weight: 650; color: #0f172a; line-height: 1.45; margin: 2px 0 11px; min-width: 0; overflow-wrap: anywhere; word-break: break-word; }
.cu-card-title-text { display: block; min-width: 0; }
.cu-card-title.done .cu-card-title-text { text-decoration: line-through; text-decoration-thickness: 1.5px; color: #64748b; }
.cu-card-timing { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; margin-bottom: 10px; }
.cu-session-line { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; font-weight: 500; color: #52637a; line-height: 1.3; padding-left: 2px; }
.cu-session-line svg { color: #64748b; flex-shrink: 0; }
.cu-list-timing { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
.cu-list-session { display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; color: #64748b; font-weight: 500; }
.cu-list-task-line { display: flex; align-items: center; gap: 8px; min-width: 0; }
.cu-list-task-title { min-width: 0; overflow: hidden; }
.cu-row-done .cu-list-task-title { text-decoration: line-through; text-decoration-thickness: 1.5px; opacity: 0.65; }
.cu-row-done .cu-task-code { opacity: 0.6; }
.cu-task-code { display: inline-flex; align-items: center; justify-content: center; height: 20px; padding: 0 7px; line-height: 1; flex-shrink: 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; font-weight: 650; color: #475569; background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 5px; }
.cu-tags { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 10px; }
.cu-tag { display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; font-weight: 600; padding: 3px 8px; border-radius: 6px; max-width: 100%; }
.cu-due-pill { font-weight: 650; }
.cu-time-pill { display: inline-flex; align-items: center; gap: 4px; font-weight: 600; background: #EEF1F8; color: #434CE6; }
.cu-card-footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding-top: 9px; margin-top: 2px; border-top: 1px solid #eef2f6; }
.cu-assignee { display: flex; align-items: center; gap: 7px; min-width: 0; }
.cu-avatar { width: 24px; height: 24px; border-radius: 50%; color: #ffffff; font-size: 10px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
.cu-owner-name { font-size: 12px; font-weight: 500; color: #475569; }
.cu-card-status-select { display: none; width: auto; max-width: 150px; min-height: 34px; padding: 4px 10px; font-size: 12px; font-weight: 600; color: #334155; background-color: #f8fafc; background-image: none !important; border: 1px solid #dbe4f0; border-radius: 8px; cursor: pointer; appearance: auto; -webkit-appearance: auto; }
@media (max-width: 1023px), (hover: none), (pointer: coarse) {
  .cu-card-status-select { display: inline-block; }
}
.cu-add-card-btn { width: 100%; text-align: left; background: transparent; border: 1px dashed #cbd5e1; border-radius: 8px; padding: 7px 10px; font-size: 12px; font-weight: 500; color: #64748b; cursor: pointer; }
.cu-add-card-btn:hover { background: #ffffff; color: #0f172a; }

/* Inline Quick-Add Card Form */
.cu-inline-form { cursor: default; display: flex; flex-direction: column; gap: 8px; border-color: #cbd5e1; }
.cu-inline-form:hover { transform: none; }
.cu-inline-input { width: 100%; border: 1px solid #cbd5e1; border-radius: 6px; padding: 7px 9px; font-size: 13px; color: #0f172a; outline: none; }
.cu-inline-input:focus { border-color: #4285F4; }
.cu-inline-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.cu-inline-field { display: flex; flex-direction: column; gap: 3px; font-size: 11px; font-weight: 600; color: #64748b; }
.cu-inline-control { width: 100%; border: 1px solid #e2e8f0; border-radius: 6px; padding: 4px 6px; font-size: 12px; color: #1e293b; background: #f8fafc; outline: none; }
.cu-inline-control:focus { border-color: #4285F4; background: #ffffff; }
.cu-inline-actions { display: flex; justify-content: flex-end; gap: 6px; margin-top: 2px; }

.group-switcher-bar { display: flex; align-items: center; gap: 8px; margin-top: 8px; flex-wrap: wrap; }
.group-switcher-label { font-size: 12px; color: #7d878c; }
.group-switcher-pill { appearance: none; border: 1px solid #d5dcdf; background: #ffffff; color: #2b3438; border-radius: 6px; padding: 6px 12px; font-size: 12px; font-weight: 500; line-height: 1.2; cursor: pointer; transition: all 0.15s ease; }
.group-switcher-pill:hover { background: #f3f6f7; border-color: #b8c2c7; }
.group-switcher-pill.active { background: #2b3438; color: #ffffff; border-color: #2b3438; font-weight: 600; }
.cu-gh-evidence-strip { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 10px; }
.cu-gh-badge { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; font-weight: 600; padding: 2px 7px; border-radius: 5px; background: #eef3f8; color: #334e6f; }
.cu-gh-badge.pr { background: #e8f1ff; color: #2259a2; }
.cu-github-edit-box { border: 1px solid #dce5ee; border-radius: 9px; padding: 14px; background: #f8fafd; display: grid; gap: 8px; font-size: 12px; }
.cu-github-edit-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.cu-github-evidence-detail { display: grid; gap: 5px; }
.cu-github-manual-row { display: grid; grid-template-columns: 1fr 1fr 1fr auto; gap: 8px; }
@media (max-width: 767px) { .cu-github-manual-row { grid-template-columns: 1fr; } }

@media (max-width: 767px) {
  .cu-subbar { flex-direction: column; align-items: stretch; gap: 10px; }
  .cu-views { gap: 4px 12px; width: 100%; border-bottom: 1px solid #eef2f6; padding-bottom: 8px; }
  .cu-view-tab { min-height: 38px; margin-bottom: -9px; font-size: 13px; }
  .cu-actions { width: 100%; gap: 8px; }
  .cu-dropdown { flex: 1 1 135px; min-width: 0; }
  .cu-dropdown-trigger { width: 100%; justify-content: space-between; min-height: 40px; height: auto; padding: 6px 10px; }
  .cu-dropdown-trigger > span { overflow: hidden; text-overflow: ellipsis; }
  .cu-dropdown-menu { left: 0; right: auto; min-width: min(220px, calc(100vw - 28px)); max-width: calc(100vw - 28px); }
  .cu-actions .new-task-cta { flex: 1 1 100%; justify-content: center; margin-left: 0; min-height: 42px; }
  .cu-board { grid-template-columns: minmax(0, 1fr); }
  .cu-col-add { min-width: 38px; min-height: 38px; display: inline-grid; place-items: center; }
  .cu-add-card-btn { min-height: 40px; }
  .cu-card-menu button, .cu-card-icon-btn { width: 34px; height: 34px; }
  .group-switcher-pill { min-height: 36px; }
  .task-detail-overlay { padding: 10px; }
  .task-detail-modal { max-height: calc(100dvh - 20px); overflow-y: auto; border-radius: 16px; }
  .task-detail-header { padding: 18px 18px 0; }
  .task-detail-body { padding: 14px 18px 8px; }
  .task-detail-footer { padding: 12px 18px 18px; flex-wrap: wrap; }
  .task-detail-edit-grid { grid-template-columns: 1fr; }
  .task-detail-timeslot { flex-wrap: wrap; }
  .close-confirm-bar { margin: 12px 18px 0; }
  .close-confirm-actions { flex-wrap: wrap; }
  .delete-confirm-modal { padding: 20px 18px; border-radius: 16px; }
  .delete-confirm-actions { flex-direction: column-reverse; align-items: stretch; }
  .delete-confirm-btn, .delete-confirm-actions .button { width: 100%; min-height: 44px; justify-content: center; }
}

@media (max-width: 479px) {
  .side-block { grid-template-columns: auto minmax(0, 1fr); gap: 4px 8px; }
  .side-block-end { text-align: left; }
}

/* ===== Task detail modal (read-only, opened by single-click) ===== */
.task-detail-overlay { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.45); backdrop-filter: blur(2px); z-index: 300; display: grid; place-items: center; padding: 20px; }
.task-detail-modal { width: 100%; max-width: 560px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 20px; box-shadow: 0 24px 64px rgba(15, 23, 42, 0.18); display: flex; flex-direction: column; max-height: calc(100dvh - 40px); overflow: visible; }
.task-detail-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 28px 32px 0; position: relative; }
.task-detail-close { position: relative; z-index: 10; cursor: pointer; }
.task-detail-heading { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; min-width: 0; }
.task-detail-body { padding: 18px 32px 4px; }
.task-detail-title { margin: 0 0 10px; font-size: 19px; font-weight: 700; color: #0f172a; letter-spacing: -0.015em; line-height: 1.35; }
.task-detail-title.done { text-decoration: line-through; text-decoration-thickness: 1.5px; color: #64748b; }
.task-detail-desc { margin: 0 0 18px; font-size: 13.5px; line-height: 1.65; color: #475569; }
.task-detail-desc.is-empty { color: #94a3b8; font-style: italic; }
.task-detail-section { padding-top: 14px; border-top: 1px solid #f1f5f9; margin-bottom: 14px; }
.task-detail-section:last-child { margin-bottom: 4px; }
.task-detail-section-label { margin: 0 0 10px; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #64748b; }
.task-detail-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 18px; margin: 0; padding: 0; border-top: 0; }
.task-detail-schedule-card { background: #f8fafc; border: 1px solid #e6edf5; border-radius: 14px; padding: 14px 16px; border-top: 1px solid #e6edf5; }
.task-schedule-rows { display: grid; gap: 12px; }
.task-schedule-row { display: grid; gap: 6px; }
.task-schedule-row + .task-schedule-row { padding-top: 10px; border-top: 1px solid #e8eef5; }
.task-schedule-key { display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; font-weight: 650; color: #475569; }
.task-schedule-val { display: flex; flex-direction: column; align-items: flex-start; gap: 5px; }
.task-schedule-sub { font-size: 12px; color: #64748b; line-height: 1.45; }
.task-schedule-empty { font-size: 12.5px; color: #94a3b8; }
.task-session-list, .task-effort-pills { display: flex; flex-wrap: wrap; gap: 6px; }
.task-session-summary-pill { display: inline-flex; align-items: center; margin-left: auto; padding: 2px 8px; border-radius: 999px; background: #eef2ff; color: #3730a3; font-size: 11px; font-weight: 600; }
.task-session-rows { display: flex; flex-direction: column; gap: 6px; width: 100%; }
.task-session-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 6px 10px; border-radius: 8px; background: #ffffff; border: 1px solid #dbe4f0; font-size: 12px; color: #1e293b; flex-wrap: wrap; }
.task-session-label { font-size: 11px; font-weight: 650; color: #4338ca; background: #eef2ff; padding: 2px 8px; border-radius: 999px; white-space: nowrap; }
.task-session-datetime { display: inline-flex; align-items: center; gap: 5px; flex: 1; min-width: 140px; color: #334155; }
.task-session-datetime strong { font-weight: 650; color: #25316d; }
.task-session-sep { color: #94a3b8; }
.task-session-dur { font-style: normal; font-size: 11px; font-weight: 650; color: #475569; background: #f1f5f9; padding: 2px 7px; border-radius: 999px; white-space: nowrap; }
.task-session-chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 8px; background: #ffffff; border: 1px solid #dbe4f0; font-size: 12px; color: #1e293b; }
.task-session-chip strong { font-weight: 650; color: #25316d; }
.task-session-chip em { font-style: normal; font-size: 11px; font-weight: 600; color: #4338ca; background: #eef2ff; padding: 1px 6px; border-radius: 999px; }
.task-effort-pill { display: inline-flex; align-items: center; padding: 3px 9px; border-radius: 999px; background: #ffffff; border: 1px solid #dbe4f0; font-size: 11.5px; font-weight: 600; color: #334155; }
.task-effort-pill.is-scheduled { background: #eef2ff; border-color: #c7d2fe; color: #3730a3; }
.task-detail-field dt { font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #94a3b8; margin-bottom: 6px; }
.task-detail-field dd { margin: 0; font-size: 13.5px; color: #334155; display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.task-detail-tags { display: flex; gap: 6px; flex-wrap: wrap; }
.task-detail-code { font-size: 12px; font-weight: 600; color: #475569; background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 6px; padding: 2px 8px; letter-spacing: 0.02em; }
.task-detail-body { overflow-y: auto; overflow-x: hidden; min-height: 0; }
.task-detail-footer { display: flex; align-items: center; gap: 8px; padding: 14px 32px 32px; border-top: 1px solid #f1f5f9; margin-top: 12px; }
.task-detail-spacer { flex: 1; }
.task-detail-footer .new-task-cta { padding: 0 14px; }
.detail-fade-enter-active, .detail-fade-leave-active { transition: opacity 0.18s ease; }
.detail-fade-enter-active .task-detail-modal, .detail-fade-leave-active .task-detail-modal { transition: transform 0.18s ease; }
.detail-fade-enter-from, .detail-fade-leave-to { opacity: 0; }
.detail-fade-enter-from .task-detail-modal, .detail-fade-leave-to .task-detail-modal { transform: scale(0.97) translateY(6px); }
@media (max-width: 640px) { .task-detail-grid { grid-template-columns: 1fr; } }

/* ===== Work planning summary + scheduled sessions (detail modal) ===== */
.task-detail-section { margin-top: 18px; padding-top: 14px; border-top: 1px solid #f1f5f9; }
.task-detail-section-title { margin: 0 0 10px; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #94a3b8; }
.task-planning-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.task-planning-card { display: flex; flex-direction: column; gap: 2px; background: #f8fafc; border: 1px solid #e8eef5; border-radius: 12px; padding: 10px 12px; min-width: 0; }
.task-planning-label { display: inline-flex; align-items: center; gap: 6px; font-size: 10.5px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; color: #7c8ba1; }
.task-planning-card strong { font-size: 14px; font-weight: 700; color: #1e293b; line-height: 1.35; letter-spacing: -0.1px; }
.task-planning-note { font-size: 11px; color: #8794a8; line-height: 1.4; }
.task-planning-note.overdue { color: #b91c1c; font-weight: 600; }
.task-sessions-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.task-sessions-total { font-size: 12px; font-weight: 600; color: #64748b; }
.task-session-list { display: flex; flex-direction: column; gap: 6px; max-height: 220px; overflow-y: auto; padding-right: 2px; }
.task-session-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; background: #f8fafc; border: 1px solid #e8eef5; border-radius: 10px; padding: 8px 12px; }
.task-session-index { font-size: 12px; font-weight: 700; color: #334155; flex-shrink: 0; }
.task-session-when { display: inline-flex; align-items: center; gap: 7px; font-size: 12.5px; color: #475569; flex-wrap: wrap; min-width: 0; }
.task-session-time { font-style: normal; font-weight: 600; color: #334155; }
.task-session-dur { font-style: normal; font-size: 11.5px; font-weight: 600; color: #64748b; background: #eef2f7; border-radius: 999px; padding: 2px 8px; }
.task-sessions-empty { margin: 4px 0 8px; font-size: 13px; color: #8794a8; background: #f8fafc; border: 1px dashed #dbe3ec; border-radius: 10px; padding: 14px; text-align: center; }

/* Dark theme (midnight-aurora) — the modal is teleported to <body>, outside
   .workspace-shell, so theming keys off the overlay's own data-modal-theme. */
.task-detail-overlay[data-modal-theme="midnight-aurora"] {
  --tdm-card: var(--dm-card);
  --tdm-border: var(--dm-border);
  --tdm-border-subtle: var(--dm-border-subtle);
  --tdm-raised: var(--dm-raised);
  --tdm-overlay: var(--dm-overlay);
  --tdm-input: var(--dm-input);
  --tdm-text: var(--dm-text);
  --tdm-text-secondary: var(--dm-text-secondary);
  --tdm-text-muted: var(--dm-text-muted);
}
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-detail-modal { background: var(--tdm-card); border-color: var(--tdm-border); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-detail-title { color: var(--tdm-text); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-detail-desc,
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-detail-field dd { color: var(--tdm-text-secondary); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-detail-grid,
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-detail-section,
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-detail-footer { border-top-color: var(--tdm-border-subtle); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-planning-card,
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-session-row { background: var(--tdm-raised); border-color: var(--tdm-border); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-planning-card strong,
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-session-index,
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-session-time { color: var(--tdm-text); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-planning-label { color: var(--tdm-text-muted); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-planning-note,
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-session-when,
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-sessions-total { color: var(--tdm-text-secondary); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-session-dur { background: var(--tdm-overlay); color: var(--tdm-text-secondary); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-sessions-empty { background: var(--tdm-raised); border-color: var(--tdm-border); color: var(--tdm-text-secondary); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-detail-code { background: var(--tdm-overlay); border-color: var(--tdm-border); color: var(--tdm-text-secondary); }
/* Edit-mode form controls inside the dark theme */
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-detail-edit .cu-inline-input,
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-detail-edit .cu-inline-control,
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-detail-edit .task-detail-desc-input,
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-detail-edit :deep(.modal-dd-trigger) { background: var(--tdm-input); border-color: var(--tdm-border); color: var(--tdm-text); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-detail-edit .cu-inline-field > span,
.task-detail-overlay[data-modal-theme="midnight-aurora"] .modal-dd-field > span { color: var(--tdm-text-muted); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-detail-edit :deep(.modal-dd-trigger:hover),
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-detail-edit :deep(.modal-dd.open .modal-dd-trigger) { background: var(--tdm-raised); border-color: var(--tdm-border); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-detail-edit :deep(.modal-dd-value) { color: var(--tdm-text); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-detail-edit :deep(.modal-dd-placeholder) { color: var(--tdm-text-muted); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-session-edit-btn { background: var(--tdm-raised); border-color: var(--tdm-border); color: var(--tdm-text-secondary); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .task-session-edit-btn:hover { background: var(--tdm-overlay); border-color: var(--tdm-border); color: var(--tdm-text); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .slot-warning { background: rgba(220, 38, 38, 0.12); border-color: rgba(248, 113, 113, 0.4); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .slot-warning-clash { background: rgba(220, 38, 38, 0.16); border-color: rgba(248, 113, 113, 0.35); color: #fecaca; }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .slot-warning-clash-title { color: #fca5a5; }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .slot-warning-clash-kind { background: rgba(180, 83, 9, 0.35); border-color: rgba(253, 230, 138, 0.3); color: #fcd34d; }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .slot-suggestion-chip { background: transparent; border-color: rgba(248, 113, 113, 0.4); color: #fca5a5; }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .slot-warning p,
.task-detail-overlay[data-modal-theme="midnight-aurora"] .slot-warning-suggestions { color: #fca5a5; }
/* ===== List-view status popover (opens under Edit button) ===== */
.cu-row-btn.menu-open { background: #f8fafc; border-color: #cbd5e1; color: #25316d; }
.cu-list-row.is-menu-open { position: relative; z-index: 50; }
.status-cell { position: relative; }
.status-cell.menu-open { position: relative; z-index: 30; }
.status-pill-clickable { cursor: pointer; border: none; }
.status-pill-clickable:hover { filter: brightness(0.96); }
.status-pill-clickable .status-pill-chevron { color: currentColor; opacity: 0.7; margin-left: 4px; transition: transform 0.18s ease; }
.status-cell.menu-open .status-pill-chevron { transform: rotate(180deg); opacity: 1; }
.status-menu-wrap { position: relative; display: inline-flex; }
.status-menu { position: absolute; top: calc(100% + 6px); left: 0; min-width: 165px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 6px; box-shadow: 0 12px 28px rgba(15, 23, 42, 0.12), 0 2px 6px rgba(15, 23, 42, 0.04); z-index: 100; background: #ffffff; display: grid; gap: 2px; animation: statusMenuIn 0.16s ease; transform-origin: top right; }
@keyframes statusMenuIn { from { opacity: 0; transform: scale(0.96) translateY(-4px); } to { opacity: 1; transform: scale(1) translateY(0); } }
.status-menu-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; padding: 8px 10px; border: none; background: transparent; border-radius: 8px; font-size: 13px; font-weight: 500; color: #334155; cursor: pointer; text-align: left; transition: background 0.15s ease, color 0.15s ease; }
.status-menu-item:hover { background: #f1f5f9; }
.status-menu-item.selected { background: #eef2ff; color: #4338ca; font-weight: 600; }
.status-menu-item-main { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
.status-menu-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
.status-menu-check { color: #4338ca; flex-shrink: 0; }

/* ===== In-modal edit form (Task Detail modal edit mode) ===== */
.task-detail-edit { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; padding-bottom: 24px; box-sizing: border-box; width: 100%; }
.task-detail-edit-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; min-width: 0; width: 100%; }
.task-detail-edit-grid > * { min-width: 0; }
.task-detail-timeslot-field { grid-column: 1 / -1; min-width: 0; }
.task-detail-edit .cu-inline-field > span { display: block; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #94a3b8; margin-bottom: 6px; }
.task-detail-edit .cu-inline-input { box-sizing: border-box; width: 100%; font-size: 14px; font-weight: 600; padding: 9px 12px; border-radius: 10px; border: 1px solid #e2e8f0; color: #0f172a; outline: none; }
.task-detail-edit .cu-inline-input:focus, .task-detail-edit .cu-inline-control:focus { border-color: #8f82ee; box-shadow: 0 0 0 3px rgba(143, 130, 238, 0.16); }
.task-detail-edit .cu-inline-control { box-sizing: border-box; width: 100%; height: 36px; padding: 0 12px; border-radius: 10px; border: 1px solid #e2e8f0; background: #ffffff; font-size: 13px; color: #334155; outline: none; }
.task-detail-title-input { margin-bottom: 2px; }
/* Description textarea matches the other edit controls */
.task-detail-edit .task-detail-desc-input {
  box-sizing: border-box;
  width: 100%;
  min-height: 60px;
  padding: 9px 12px;
  border-radius: 10px;
  border: 1px solid #e2e8f0;
  background: #ffffff;
  font-family: inherit;
  font-size: 13px;
  line-height: 1.5;
  color: #334155;
  outline: none;
  resize: vertical;
}
.task-detail-edit .task-detail-desc-input:focus { border-color: #8f82ee; box-shadow: 0 0 0 3px rgba(143, 130, 238, 0.16); }
/* Per-session Edit button inside the Scheduled work sessions list */
.task-session-edit-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 1px solid #e2e8f0;
  background: #ffffff;
  color: #475569;
  font-size: 11.5px;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 999px;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}
.task-session-edit-btn:hover { background: #eef2ff; border-color: #c7d2fe; color: #4338ca; }
.task-detail-mode-tag { display: inline-flex; align-items: center; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #4338ca; background: #eef2ff; border: 1px solid #c7d2fe; border-radius: 999px; padding: 3px 10px; }

/* ===== Interactive status pill in the Create/Edit modal header ===== */
.modal-status-dd { position: relative; display: inline-flex; }
.modal-status-trigger { cursor: pointer; gap: 8px; transition: filter 0.15s ease, box-shadow 0.15s ease; }
.modal-status-trigger:hover { filter: brightness(0.96); }
.modal-status-trigger .status-pill-chevron { opacity: 0.7; transition: transform 0.18s ease; }
.modal-status-dd.open .modal-status-trigger { box-shadow: 0 0 0 3px rgba(99, 102, 241, 0.18); }
.modal-status-dd.open .modal-status-trigger .status-pill-chevron { transform: rotate(180deg); opacity: 1; }
.modal-status-menu { position: absolute; top: calc(100% + 6px); left: 0; z-index: 210; }

/* ===== Work Session selector beside the Work Session Time picker ===== */
.task-detail-timeslot-row { display: flex; align-items: flex-end; flex-wrap: wrap; gap: 8px; min-width: 0; max-width: 100%; }
.task-detail-timeslot-row .ts-picker { flex: 1 1 auto; min-width: 0; }
/* The dropdown skips its own label line and aligns with the time field height */
.task-session-dd { flex: 0 1 185px; min-width: 0; margin-bottom: 0; }
.task-detail-edit .task-session-dd .modal-dd-trigger { height: 36px; }
/* ===== Conflict warning (Edit Task modal) — suggestions are clickable chips ===== */
.slot-warning { background: #fef2f2; border: 1px solid #fecaca; border-radius: 10px; padding: 10px 12px; display: grid; gap: 6px; }
.slot-warning-head { display: flex; align-items: center; gap: 6px; color: #dc2626; font-size: 13px; }
.slot-warning-head strong { font-size: 13px; }
.slot-warning p { margin: 0; font-size: 12.5px; line-height: 1.5; color: #7f1d1d; }
/* Names the clashing session at a glance */
.slot-warning-clash { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; font-size: 12.5px; color: #7f1d1d; background: #ffffff; border: 1px solid #fecaca; border-radius: 8px; padding: 6px 10px; }
.slot-warning-clash svg { color: #dc2626; flex-shrink: 0; }
.slot-warning-clash-title { font-weight: 700; color: #b91c1c; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.slot-warning-clash-time { font-weight: 600; font-variant-numeric: tabular-nums; color: #7f1d1d; }
.slot-warning-clash-kind { font-size: 11px; font-weight: 600; color: #b45309; background: #fef3c7; border: 1px solid #fde68a; border-radius: 999px; padding: 1px 8px; flex-shrink: 0; }
.slot-warning-suggestions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12px; color: #7f1d1d; }
.slot-suggestion-chip { border: 1px solid #fecaca; background: #ffffff; color: #b91c1c; font-size: 12px; font-weight: 600; padding: 3px 9px; border-radius: 999px; cursor: pointer; transition: background 0.15s ease; }
.slot-suggestion-chip:hover { background: #fee2e2; }

/* ===== Custom rounded dropdowns inside the Create/Edit Task modal ===== */
.modal-dd-field { position: relative; min-width: 0; }
.modal-dd-field > span { display: block; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #94a3b8; margin-bottom: 6px; }
.modal-dd { position: relative; width: 100%; }
/* ModalDropdown renders its trigger inside a child component, so the page's
   scoped rules need :deep() to reach it — this removes the default browser
   button look and matches the other modal inputs (36px, 10px radius). */
.task-detail-edit :deep(.modal-dd-trigger) {
  height: 36px;
  width: 100%;
  border-radius: 10px;
  border: 1px solid #e2e8f0;
  background: #ffffff;
  padding: 0 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  color: #334155;
  text-transform: none;
  letter-spacing: normal;
  cursor: pointer;
  outline: none;
  transition: background 0.18s ease, border-color 0.18s ease, box-shadow 0.18s ease;
}
.task-detail-edit :deep(.modal-dd-trigger:hover),
.task-detail-edit :deep(.modal-dd.open .modal-dd-trigger) { background: #f8fafc; border-color: #cbd5e1; box-shadow: 0 2px 6px rgba(15, 23, 42, 0.04); }
.task-detail-edit :deep(.modal-dd-trigger:focus-visible) { border-color: #8f82ee; box-shadow: 0 0 0 3px rgba(143, 130, 238, 0.16); }
.task-detail-edit :deep(.modal-dd-value) { display: inline-flex; align-items: center; gap: 8px; min-width: 0; text-transform: none; letter-spacing: normal; font-size: 13px; font-weight: 600; color: #334155; white-space: nowrap; overflow: hidden; }
.task-detail-edit :deep(.modal-dd-placeholder) { color: #94a3b8; font-weight: 500; }
.task-detail-edit :deep(.modal-dd-chevron) { color: #94a3b8; flex-shrink: 0; transition: transform 0.18s ease; }
.task-detail-edit :deep(.modal-dd.open .modal-dd-chevron) { transform: rotate(180deg); }
@keyframes modalDdIn { from { opacity: 0; transform: scale(0.96) translateY(-4px); } to { opacity: 1; transform: scale(1) translateY(0); } }
/* Trigger slot content (value dot, member avatar, me-badge) is rendered by the
   parent page into ModalDropdown's slot, so it needs :deep() from the modal. */
.task-detail-edit :deep(.modal-dd-avatar) { width: 20px; height: 20px; border-radius: 50%; display: inline-grid; place-items: center; font-size: 8.5px; font-weight: 700; color: #ffffff; flex-shrink: 0; }
.task-detail-edit :deep(.modal-dd-me-badge) { font-style: normal; font-size: 10.5px; font-weight: 700; color: #4338ca; background: #eef2ff; border-radius: 999px; padding: 1px 6px; flex-shrink: 0; }
.task-detail-edit :deep(.modal-dd-value-dot .status-menu-dot) { width: 9px; height: 9px; }

/* ===== Unsaved-changes confirmation bar (Create/Edit modal) ===== */
.close-confirm-bar { margin: 12px 32px 0; background: #fffbeb; border: 1px solid #fde68a; border-radius: 12px; padding: 10px 14px; display: grid; gap: 8px; animation: modalDdIn 0.16s ease; }
.close-confirm-text { display: flex; align-items: center; gap: 8px; font-size: 13px; color: #713f12; }
.close-confirm-text strong { font-weight: 650; color: #713f12; }
.close-confirm-text svg { color: #b45309; flex-shrink: 0; }
.close-confirm-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
.close-confirm-actions .new-task-cta { height: 32px; min-height: 32px; padding: 0 14px; font-size: 12.5px; }
.close-confirm-actions .button.secondary { min-height: 32px; padding: 4px 12px; font-size: 12.5px; }

/* ===== Delete task confirmation modal ===== */
.delete-confirm-overlay { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.45); backdrop-filter: blur(2px); z-index: 300; display: grid; place-items: center; padding: 20px; }
.delete-confirm-modal { width: 100%; max-width: 420px; background: #ffffff; border-radius: 20px; padding: 24px 28px; box-shadow: 0 20px 45px rgba(15, 23, 42, 0.18); text-align: center; }
.delete-confirm-icon { width: 48px; height: 48px; margin: 0 auto 14px; border-radius: 50%; background: #fef2f2; display: grid; place-items: center; color: #dc2626; }
.delete-confirm-title { margin: 0 0 8px; font-size: 18px; font-weight: 700; color: #0f172a; letter-spacing: -0.2px; }
.delete-confirm-body { margin: 0 0 20px; font-size: 13.5px; line-height: 1.6; color: #475569; }
.delete-confirm-body strong { color: #0f172a; font-weight: 600; }
.delete-confirm-actions { display: flex; align-items: center; justify-content: center; gap: 10px; }
.delete-confirm-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 42px; padding: 11px 17px; border: none; border-radius: 10px; background: #dc2626; color: #ffffff; font-size: 13px; font-weight: 600; cursor: pointer; transition: background 0.15s ease; }
.delete-confirm-btn:hover { background: #b91c1c; }

</style>
