<script setup>
defineOptions({ name: 'DashboardPage' })
import { clock } from '../../stores/clock.js'
import { dateOnly, daysBetween, isDateOnly, formatDate, formatTimeZoneSummary, isPastEvent, eventsOnDay } from '../../utils/dateTime.js'
import { computed, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowUpRight } from 'lucide-vue-next'
import { useProjectStore } from '../../stores/project'
import { isDemoMode } from '../../services/supabase'
import { useCalendarStore } from '../../stores/calendar'
import { useAuthStore } from '../../stores/auth'
import { useGithubStore } from '../../stores/github'
import { useGdocsStore } from '../../stores/gdocs'
import { shiftDay, weekStart, parseDay } from '../meetings/calendar'
import { syncyInsights } from './overviewInsights'
import { computeStatusDistribution, computeBudgetSummary } from './overviewMetrics'
import { initialsFor } from '../../stores/supabaseMaps'
import {
  buildLinkedTaskEventView,
  computeTaskSessionSummary,
  detectDuplicateTaskEvents,
  findTaskForEvent,
  isLinkedTaskEvent,
  isTaskAssignedToUser,
  resolveMember,
  resolveTaskAssignee
} from '../../utils/taskCalendarSync.js'
import Icon from '../../components/Icon.vue'
import Otter from '../../components/Otter.vue'
import OverviewStatusMenu from './OverviewStatusMenu.vue'
import './overview.css'

const router = useRouter()
const s = useProjectStore()
const calendar = useCalendarStore()
const auth = useAuthStore()
const github = useGithubStore()
const gdocs = useGdocsStore()

// Week-start & timezone preferences synced reactively via `clock` (saved in Profile settings).
const weekStartsMonday = computed(() => clock.value.weekStartDay !== 0)
function localWeekStart(value) {
  return weekStart(value, clock.value.weekStartDay ?? 1)
}
const selected = ref(s.today)
const tzLabel = computed(() => formatTimeZoneSummary(clock.value.timeZone, clock.value.instant))
watch(() => s.today, (day, previous) => {
  if (selected.value === previous) selected.value = day
})
const category = ref('all')
const taskFilter = ref('mine') // 'mine' | 'team' | 'overdue'
const statusFilter = ref(null) // null | 'Done' | 'In progress' | 'Review' | 'To do'
const taskSort = ref('due')    // 'due' | 'priority'
const showCompleted = ref(false)
const showRubricPanel = ref(false)
const tasksSectionRef = ref(null)

// Inline edit project name & course/label inside Overview
const editingProjectMeta = ref(false)
const editProjectName = ref('')
const editProjectCourse = ref('')
const savingProjectMeta = ref(false)

function startEditProjectMeta() {
  editProjectName.value = s.project?.name || ''
  editProjectCourse.value = s.project?.course || ''
  editingProjectMeta.value = true
}

function cancelEditProjectMeta() {
  editingProjectMeta.value = false
}

async function saveProjectMeta() {
  if (!editProjectName.value.trim() || savingProjectMeta.value) return
  savingProjectMeta.value = true
  try {
    const ok = await s.updateProjectDetails({
      name: editProjectName.value.trim(),
      course: editProjectCourse.value.trim()
    })
    if (ok) editingProjectMeta.value = false
  } finally {
    savingProjectMeta.value = false
  }
}

watch(() => s.selected, () => {
  statusFilter.value = null
  editingProjectMeta.value = false

})

// Resolve current user identity in active project (signed-in Supabase or local workspace)
const currentUserName = computed(() => {
  if (auth.isSignedIn && auth.user) {
    const match = s.members.find(
      (m) =>
        (m.id && m.id === auth.user.id) ||
        (auth.user.email && m.email && m.email.toLowerCase() === auth.user.email.toLowerCase()) ||
        (auth.displayName && m.name === auth.displayName)
    )
    if (match) return match.name
    if (auth.displayName) return auth.displayName
  }
  const localMatch = s.members.find(
    (m) => m.name === 'You' || (s.displayName && m.name === s.displayName)
  )
  return localMatch?.name || s.displayName || 'You'
})

// Schedule data (reuses existing calendar store & helpers untouched)
const days = computed(() => {
  const start = localWeekStart(selected.value)
  return Array.from({ length: 7 }, (_, i) => shiftDay(start, i))
})
// Personal calendar label shows the signed-in user's name ("Jun wei (Me)");
// the internal key stays 'personal' for filter/DB compatibility.
const personalCalendarLabel = computed(() => `${currentUserName.value} (Me)`)
const labels = computed(() => [
  { id: 'all', name: 'All' },
  { id: 'team', name: 'Meetings' },
  { id: 'personal', name: personalCalendarLabel.value },
  { id: 'deadline', name: 'Milestones' }
])
// Agenda badge per event kind: team meetings show "All"/"X/4", personal events
// show the creator's initials, team tasks keep the assignee's initials.
function eventAttendeeCount(e) {
  if (e.attendeeResponses) return Object.keys(e.attendeeResponses).length
  if (Array.isArray(e.attendees) && e.attendees.length) return e.attendees.length
  return s.members.length || 1
}
const currentUserIdentity = computed(() => ({
  id: auth.user?.id || '',
  email: auth.user?.email || '',
  name: currentUserName.value
}))

const taskIdByEventId = computed(() => {
  const map = {}
  const projLinks = calendar.taskEventLinks?.[s.selected] || {}
  for (const [tid, eid] of Object.entries(projLinks)) {
    if (eid) map[eid] = String(tid)
  }
  return map
})

function agendaBadge(e) {
  const total = s.members.length || 1
  if (e.kind === 'team') {
    const n = eventAttendeeCount(e)
    const label = n >= total ? 'All' : `${n}/${total}`
    // Circular "All" badge in the MY TEAM sidebar palette
    return { text: label, title: `${label} team members invited`, color: '#475569', ink: '#ffffff', round: true }
  }
  const lid = e.id ? taskIdByEventId.value[e.id] : ''
  if (isLinkedTaskEvent(e, lid)) {
    const linkedTask = findTaskForEvent(e, s.projectTasks, lid)
    const assignee = linkedTask
      ? resolveTaskAssignee(linkedTask, s.members)
      : resolveTaskAssignee({ owner: e.owner, assigneeId: e.assigneeId }, s.members)
    return {
      text: assignee.initials,
      title: assignee.name,
      color: assignee.color,
      ink: '#ffffff',
      round: true
    }
  }
  // Personal events: resolve creator by user ID / email / name
  const member = resolveMember(s.members, {
    assigneeId: e.createdById || e.created_by || '',
    owner: e.owner || e.createdBy || ''
  })
  const name = member?.name || e.owner || e.createdBy || currentUserName.value
  return {
    text: member?.initials || initialsFor(name),
    title: name,
    color: member?.color || '#475569',
    ink: '#ffffff',
    round: true
  }
}

const events = computed(() =>
  calendar.events
    .filter((e) => e.project === s.selected)
    .map((e) => {
      const lid = e.id ? taskIdByEventId.value[e.id] : ''
      if (!isLinkedTaskEvent(e, lid)) return e
      const linkedTask = findTaskForEvent(e, s.projectTasks, lid)
      return linkedTask ? buildLinkedTaskEventView(e, linkedTask, s.members) : { ...e, kind: 'team-tasks' }
    })
)
// Personal pill: personal events created by current user PLUS team tasks assigned to current user (by user ID).
function isTaskAssignedToMe(e) {
  const lid = e.id ? taskIdByEventId.value[e.id] : ''
  const linkedTask = findTaskForEvent(e, s.projectTasks, lid)
  if (linkedTask) return isTaskAssignedToUser(linkedTask, currentUserIdentity.value, s.members)
  return isTaskAssignedToUser(
    { owner: e.owner || e.assignee || '', assigneeId: e.assigneeId || e.assignee_id || '' },
    currentUserIdentity.value,
    s.members
  )
}
function isPersonalEventMine(e) {
  if (e.createdById && auth.user?.id) return String(e.createdById) === String(auth.user.id)
  if (e.createdById && !auth.user?.id) return false
  const owner = String(e.owner || e.createdBy || '').trim().toLowerCase()
  if (!owner) return !auth.user?.id || s.members.length <= 1
  if (!auth.user?.id && owner === 'you') return true
  return owner === currentUserName.value.trim().toLowerCase()
}
const filteredEvents = computed(() =>
  events.value.filter((e) => {
    if (category.value === 'all') {
      if (e.kind === 'personal' && !isPersonalEventMine(e)) return false
      return true
    }
    if (category.value === 'personal') {
      return ((e.kind === 'personal' || e.kind === 'focus') && isPersonalEventMine(e)) ||
        ((e.kind === 'team-tasks' || e.kind === 'milestone') && isTaskAssignedToMe(e))
    }
    return e.kind === category.value
  })
)
const dayAgenda = computed(() =>
  eventsOnDay(filteredEvents.value, selected.value)
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end))
)

function dayKinds(day) {
  const seen = []
  for (const e of filteredEvents.value) {
    if (e.date === day && !seen.includes(e.kind)) {
      seen.push(e.kind)
      if (seen.length >= 3) break
    }
  }
  return seen
}

// Card 1: Combined Project Progress + 4-status proportional distribution
const statusDist = computed(() => computeStatusDistribution(s.projectTasks))
const projectStatus = computed(() => {
  if (!s.projectTasks.length) return { text: 'No tasks yet', tone: 'neutral' }
  if (s.completion >= 100) return { text: 'Complete', tone: 'ok' }
  if (s.late.length) return { text: `${s.late.length} overdue`, tone: 'urgent' }
  const unassigned = s.projectTasks.filter((t) => t.status !== 'Done' && (!t.owner || t.owner === 'Unassigned')).length
  if (unassigned) return { text: `${unassigned} unassigned`, tone: 'warn' }
  if (!String(s.project.due || '').trim() || String(s.project.due).toUpperCase() === 'TBD') {
    return { text: 'No deadline set', tone: 'warn' }
  }
  // On track only when there is real evidence: tasks exist, none overdue,
  // all assigned, and the project has a deadline.
  return { text: 'On track', tone: 'ok' }
})

// Card 2: Upcoming Deadline (strictly real project data, zero invented milestones)
const deadlineInfo = computed(() => {
  const raw = dateOnly(s.project.due)
  const hasDue = Boolean(raw)
  const month = hasDue ? formatDate(raw,{month:'short'}).toUpperCase() : 'TBD'
  const day = hasDue ? String(Number(raw.slice(-2))) : '—'
  const remaining = daysBetween(s.today,raw)

  // Incomplete-task detection unified with the Project progress bar and the
  // Syncy card: same completion check (status !== Done/Complete/complete and
  // no task.completed flag), so "All done" only shows when truly 100% done.
  const ISO = /^\d{4}-\d{2}-\d{2}$/
  const openTasks = s.projectTasks.filter(
    (t) => t.status !== 'Complete' && t.status !== 'complete' && t.status !== 'Done' && !t.completed
  )
  const openSorted = openTasks
    .filter((t) => ISO.test(String(t.due || '')))
    .sort((a, b) => a.due.localeCompare(b.due) || String(a.start || '').localeCompare(String(b.start || '')))
  const nextTask = openSorted[0] || null

  // Badge shows the actual date of the highlighted deadline: the task's due
  // date when there is one, otherwise the project deadline; "No date" only
  // when neither exists. Tone tints the badge (overdue=red, soon=amber,
  // upcoming=slate blue).
  const badgeSource = nextTask?.due || (hasDue ? raw : '')
  let badgeMonth = ''
  let badgeDay = ''
  let badgeTone = 'none'
  {
    // Accept an ISO task due date (YYYY-MM-DD) or the project deadline's
    // "Dec 08, 2026" format; resolve both to month/day for the badge tile.
    let d = null
    if (ISO.test(String(badgeSource))) {
      d = parseDay(badgeSource)
    } else if (badgeSource) {
      const parsed = new Date(`${badgeSource}T12:00:00Z`)
      if (!Number.isNaN(parsed.getTime())) d = parsed
    }
    if (d) {
      badgeMonth = d.toLocaleDateString('en', { month: 'short', timeZone: 'UTC' }).toUpperCase()
      badgeDay = String(d.getUTCDate())
      if (nextTask && nextTask.due < s.today) badgeTone = 'urgent'
      else if (nextTask && nextTask.due <= shiftDay(s.today, 2)) badgeTone = 'soon'
      else badgeTone = 'upcoming'
    }
  }

  // Type chip: an open task due date is a task deadline; otherwise the project deadline.
  const deadlineType = nextTask
    ? (nextTask.due < s.today ? 'Overdue task deadline' : 'Task deadline')
    : hasDue ? 'Project deadline' : ''
  // Relative urgency pill for the top-right of the card
  const daysToNext = nextTask ? Math.round((parseDay(nextTask.due) - parseDay(s.today)) / 86400000) : null
  const urgencyPill = nextTask
    ? daysToNext < 0
      ? { text: 'Overdue', tone: 'urgent' }
      : daysToNext === 0
        ? { text: 'Due today', tone: 'soon' }
        : daysToNext === 1
          ? { text: 'Due tomorrow', tone: 'soon' }
          : { text: `In ${daysToNext} days`, tone: 'upcoming' }
    : null

  return {
    hasDue,
    month,
    day,
    badgeMonth,
    badgeDay,
    badgeTone,
    fullDate: hasDue ? formatDate(raw, { day: 'numeric', month: 'short', year: 'numeric' }) : 'No project deadline set',
    deadlineType: nextTask ? deadlineType : hasDue ? 'Project deadline' : '',
    nextTask,
    urgencyPill,
    // Main value: formatted deadline date of the nearest task
    nextDueLabel: nextTask ? format(nextTask.due, { month: 'short', day: 'numeric', year: 'numeric' }) : null,
    focusTitle: nextTask ? nextTask.title : null,
    focusSubtitle: nextTask ? [nextTask.owner].filter(Boolean).join(' · ') : '',
    focusEmpty: !s.projectTasks.length
      ? 'No tasks scheduled yet'
      : openTasks.length
        ? 'No due dates set on open tasks'
        : 'All tasks completed',
    urgentText: nextTask && nextTask.due < s.today
      ? "Overdue"
      : nextTask
        ? urgencyPill.text
        : !openTasks.length && s.projectTasks.length
          ? 'All done'
          : hasDue
            ? 'On track'
            : 'Unscheduled',
    tone: nextTask && nextTask.due < s.today ? 'urgent' : hasDue ? 'calm' : 'neutral'
  }
})

// Card 3: Budget Available (supports normal, zero, and over-budget states)
const budgetInfo = computed(() => computeBudgetSummary(s.project.budget, s.spent))

// One concise status line for the Syncy card: uses the top real insight
// (or the steady state) instead of a multi-card stack.
const syncyStatus = computed(() => {
  const top = syncyCards.value[0]
  if (!top) return { headline: 'Looking steady:', detail: 'No project data yet.' }
  return { headline: top.title + ':', detail: top.text }
})

// Rubric check (preserved from existing Overview)
const rubricReady = computed(() =>
  Boolean(s.contributionDoc && (s.contributionDoc.fileName || s.contributionDoc.content.trim()))
)
const rubricTitle = computed(
  () =>
    (s.contributionDoc && s.contributionDoc.fileName) ||
    (s.contributionDoc && s.contributionDoc.content.trim() ? 'Pasted brief' : '')
)
const rubricCriteria = computed(() => {
  const text = (s.contributionDoc && s.contributionDoc.content) || ''
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const numbered = lines
    .filter((l) => /^(\d+[.)]|[-*•]\s)/.test(l))
    .map((l) => l.replace(/^(\d+[.)]|[-*•])\s*/, '').slice(0, 60))
  return numbered.slice(0, 3)
})

// Linked Project Resources (strictly real store state)
const linkedRepo = computed(() => github.current?.repository || null)
const linkedDoc = computed(() => (gdocs.current?.documents && gdocs.current.documents[0]) || null)

// Project tasks filtering & sorting
const priorityRank = { High: 0, Medium: 1, Low: 2 }
function sortTasks(list) {
  return [...list].sort((a, b) => {
    if (a.status === 'Done' && b.status !== 'Done') return 1
    if (a.status !== 'Done' && b.status === 'Done') return -1
    if (taskSort.value === 'priority') {
      const diff = (priorityRank[a.priority] ?? 1) - (priorityRank[b.priority] ?? 1)
      if (diff !== 0) return diff
    }
    return a.due.localeCompare(b.due)
  })
}

const myOpenCount = computed(
  () => s.projectTasks.filter((t) => isTaskAssignedToUser(t, currentUserIdentity.value, s.members) && t.status !== 'Done').length
)
const teamOpenCount = computed(
  () => s.projectTasks.filter((t) => t.status !== 'Done').length
)

const filteredTasksAll = computed(() => {
  if (statusFilter.value) {
    return sortTasks(s.projectTasks.filter((t) => t.status === statusFilter.value))
  }
  if (taskFilter.value === 'mine') {
    return sortTasks(
      s.projectTasks.filter(
        (t) => isTaskAssignedToUser(t, currentUserIdentity.value, s.members) && (showCompleted.value || t.status !== 'Done')
      )
    )
  }
  if (taskFilter.value === 'overdue') {
    return sortTasks(s.projectTasks.filter((t) => t.status !== 'Done' && isDateOnly(t.due) && t.due < s.today))
  }
  return sortTasks(s.projectTasks.filter((t) => showCompleted.value || t.status !== 'Done'))
})


const statusFilterLabel = computed(() => {
  const match = statusDist.value.items.find((i) => i.key === statusFilter.value)
  return match ? match.label : statusFilter.value
})

function selectTaskTab(tab) {
  statusFilter.value = null
  taskFilter.value = tab
}

function toggleStatusFilter(statusKey) {
  if (statusFilter.value === statusKey) {
    statusFilter.value = null
    return
  }
  statusFilter.value = statusKey
  taskFilter.value = 'team'
  if (statusKey === 'Done') showCompleted.value = true
  nextTick(() => {
    tasksSectionRef.value?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  })
}

function onCardKeydown(event, action) {
  if (event.target !== event.currentTarget) return
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    action()
  }
}

function openProgressDestination() {
  router.push('/distribution')
}

function openDeadlineDestination() {
  if (deadlineInfo.value.nextTask) {
    openEditTask(deadlineInfo.value.nextTask)
  } else {
    router.push({ path: '/meetings', query: { date: selected.value } })
  }
}

function openBudgetDestination() {
  router.push('/budget')
}


const range = computed(
  () => `${format(days.value[0], { month: 'short', day: 'numeric' })} – ${format(days.value[6], { month: 'short', day: 'numeric' })}`
)

const roster = computed(() => (s.teamWithInvites?.length ? s.teamWithInvites : s.members))

// Syncy Insights: strictly derived from real project state, max 3.
const syncyCards = computed(() => syncyInsights({
  tasks: s.projectTasks,
  today: s.today,
  events: events.value,
  members: roster.value.length ? roster.value : s.members,
  hasDue: Boolean(String(s.project.due || '').trim() && String(s.project.due).toUpperCase() !== 'TBD'),
  rubricReady: rubricReady.value,
  budget: s.project.budget,
  spent: s.spent
}))

const teamLoad = computed(() =>
  roster.value.map((m) => ({
    ...m,
    assigned: s.projectTasks.filter((t) => t.owner === m.name).length,
    done: s.projectTasks.filter((t) => t.owner === m.name && t.status === 'Done').length,
    linkedCommits: github.memberStats?.find?.((g) => g.memberName === m.name)?.commits ?? 0,
    linkedDocs: gdocs.memberStats?.find?.((g) => g.memberName === m.name)?.revisionCount ?? 0
  }))
)

const overviewTaskSessionLookup = computed(() => {
  const map = new Map()
  // Canonicalize first (same as Schedule page) so exact-slot duplicates are
  // never counted in session numbering on the Overview board.
  const rawProjectEvents = calendar.events.filter((e) => e.project === s.selected)
  const { canonicalEvents } = detectDuplicateTaskEvents(rawProjectEvents, s.projectTasks, s.selected)
  for (const task of s.projectTasks) {
    const summary = computeTaskSessionSummary(task, canonicalEvents, s.members, s.selected, s.projectTasks)
    for (const sess of summary.sessions) {
      if (sess.eventId && sess.sessionLabel) {
        map.set(sess.eventId, sess.sessionLabel)
      }
    }
  }
  return map
})

function overviewSessionLabel(event) {
  if (!event?.id || event.kind !== 'team-tasks') return ''
  return overviewTaskSessionLookup.value.get(event.id) || ''
}

function prettyTime(value) {
  const [h, m] = String(value || '').split(':').map(Number)
  if (Number.isNaN(h)) return value
  const suffix = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`
}

function format(date, options) {
  return formatDate(date,options)
}



// Task creation lives on the Task Distribution board now; the dashboard
// just deep-links there with a flag to auto-open the To Do inline creator.
function openCreateTask() {
  router.push({ path: '/distribution', query: { newTask: '1' } })
}

function openTaskDetails(task) {
  router.push({ path: '/distribution', query: { viewTask: String(task.id) } })
}

function openEditTask(task) {
  // Editing happens on the Task Distribution board (modal editor).
  router.push({ path: '/distribution', query: { editTask: String(task.id) } })
}

async function toggleComplete(task) {
  const nextStatus = task.status === 'Done' ? 'To do' : 'Done'
  await s.updateTask(task.id, { status: nextStatus })
  if (nextStatus === 'Done' && s.notify) s.notify('Task completed. Nice teamwork!')
}

async function setTaskStatus(task, nextStatus) {
  await s.updateTask(task.id, { status: nextStatus })
  if (nextStatus === 'Done' && s.notify) s.notify('Task completed. Nice teamwork!')
}

// Prefixed so the row tint classes never collide with the global
// .status-* chip rules (which carry !important in styles.css).
const statusClass = (t) =>
  t.status === 'Done'
    ? 'ov-status-done'
    : t.status === 'Review'
      ? 'ov-status-review'
      : t.status === 'In progress'
        ? 'ov-status-progress'
        : 'ov-status-todo'

const priorityClass = (p) =>
  p === 'High' ? 'prio-high' : p === 'Low' ? 'prio-low' : 'prio-medium'
</script>

<template>
  <div class="overview-page">
    <!-- Compact Overview header -->
    <div class="page-heading overview-heading">
      <div class="overview-heading-copy">
        <h1>Overview</h1>
        <form v-if="editingProjectMeta" class="overview-meta-edit" @submit.prevent="saveProjectMeta">
          <input v-model="editProjectName" maxlength="60" required placeholder="Project name" aria-label="Project name" />
          <input v-model="editProjectCourse" maxlength="60" placeholder="Course or label" aria-label="Course or label" />
          <button type="submit" class="overview-meta-save" :disabled="savingProjectMeta || !editProjectName.trim()">Save</button>
          <button type="button" class="overview-meta-cancel" @click="cancelEditProjectMeta">Cancel</button>
        </form>
        <p v-else class="overview-meta-line">
          <span>
            {{ s.project.name }}
            <template v-if="s.project.course">
              <span class="meta-sep">·</span> {{ s.project.course.split(' · ')[0] }}
            </template>
          </span>
          <button type="button" class="overview-meta-edit-btn" aria-label="Edit project name and course" @click="startEditProjectMeta">
            <Icon name="Pencil" :size="12" />
            <span>Edit</span>
          </button>
        </p>
      </div>
      <div class="overview-heading-actions">
        <button
          type="button"
          class="rubric-pill"
          :class="rubricReady ? 'ok' : 'missing'"
          :aria-expanded="showRubricPanel"
          aria-controls="overview-rubric-drawer"
          @click="showRubricPanel = !showRubricPanel"
        >
          <Icon :name="rubricReady ? 'CheckCircle2' : 'Clock3'" :size="14" />
          <span>Rubric: {{ rubricReady ? 'Ready' : 'Not set' }}</span>
          <Icon name="ChevronDown" :size="13" class="rubric-pill-chevron" :class="{ open: showRubricPanel }" />
        </button>
        <button type="button" class="button primary" @click="openCreateTask">
          <Icon name="Plus" :size="15" />
          New task
        </button>
      </div>
    </div>

    <!-- Expandable Rubric check drawer -->
    <section v-if="showRubricPanel" id="overview-rubric-drawer" class="rubric-drawer" aria-label="Rubric check details">
      <div class="rubric-drawer-main">
        <span class="rubric-drawer-label">Rubric check</span>
        <template v-if="rubricReady">
          <strong class="rubric-status ok"><Icon name="CheckCircle2" :size="16" /> Ready</strong>
          <span v-if="rubricTitle" class="rubric-title">· {{ rubricTitle }}</span>
          <ul v-if="rubricCriteria.length" class="rubric-points">
            <li v-for="(c, i) in rubricCriteria" :key="i">{{ c }}</li>
          </ul>
          <p v-else class="rubric-hint">Brief loaded — verify sections in Syncy assistant.</p>
        </template>
        <template v-else>
          <strong class="rubric-status missing"><Icon name="Clock3" :size="16" /> Not set</strong>
          <p class="rubric-hint">Add your rubric in Task analysis or Syncy assistant to track submission criteria here.</p>
        </template>
      </div>
      <div class="rubric-drawer-actions">
        <RouterLink to="/assistant" class="rubric-link">{{ rubricReady ? 'Verify now' : 'Add rubric' }}</RouterLink>
        <button type="button" class="icon-button" aria-label="Close rubric details" @click="showRubricPanel = false">
          <Icon name="X" :size="15" />
        </button>
      </div>
    </section>

    <!-- Empty state for signed-in users who do not yet own or belong to any project -->
    <section
      v-if="!isDemoMode && !s.loadingShared && !s.projects.length"
      class="panel overview-empty-workspace"
      :aria-label="s.teamWorkspaces.length ? 'Your joined workspace' : 'No projects yet'"
      style="padding: 36px 24px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 12px; margin-top: 8px;"
    >
      <template v-if="s.teamWorkspaces.length">
        <Icon name="Users" :size="28" />
        <h2 style="margin: 0; font-size: 18px;">Welcome to {{ s.teamWorkspaces[0].name }}</h2>
        <p class="muted" style="margin: 0; max-width: 460px;">
          You’re a member of <strong>{{ s.teamWorkspaces[0].name }}</strong>
          ({{ s.teamWorkspaces[0].members?.length || 1 }} {{ (s.teamWorkspaces[0].members?.length || 1) === 1 ? 'member' : 'members' }}).
          This workspace doesn’t have a project yet — create one to start planning together.
        </p>
        <div style="display: flex; gap: 10px; flex-wrap: wrap; justify-content: center; margin-top: 4px;">
          <RouterLink :to="`/setup?create=1&workspace=${s.teamWorkspaces[0].id}`" class="button primary">
            <Icon name="Plus" :size="15" />
            Create project in {{ s.teamWorkspaces[0].name }}
          </RouterLink>
        </div>
      </template>
      <template v-else>
        <Icon name="FolderOpen" :size="28" />
        <h2 style="margin: 0; font-size: 18px;">No projects yet</h2>
        <p class="muted" style="margin: 0; max-width: 440px;">
          You do not belong to any projects yet. Create your first project workspace or accept an email invitation link from a teammate.
        </p>
        <RouterLink to="/setup?create=1" class="button primary" style="margin-top: 4px;">
          <Icon name="Plus" :size="15" />
          Create your first project
        </RouterLink>
      </template>
    </section>

    <!-- Dashboard rows: uniform 20px vertical rhythm -->
    <div v-else class="overview-stack">
    <!-- THREE ASYMMETRIC SUMMARY CARDS (2:1:1 desktop, interactive mesh gradient cards) -->
    <div class="overview-metrics" aria-label="Project summary">
      <!-- Card 1: Project Progress (~50%, sky blue / cyan / periwinkle mesh gradient) -->
      <div
        class="metric-card metric-progress is-interactive"
        role="link"
        tabindex="0"
        aria-label="Project progress — open task distribution"
        @click="openProgressDestination"
        @keydown="onCardKeydown($event, openProgressDestination)"
      >
        <div class="progress-card-top">
          <div class="progress-card-head">
            <span class="metric-label">Project progress</span>
            <span class="project-status-badge" :class="projectStatus.tone">{{ projectStatus.text }}</span>
          </div>
          <div class="card-top-right">
            <RouterLink to="/distribution" class="metric-shortcut" @click.stop>View tasks</RouterLink>
            <ArrowUpRight :size="14" :stroke-width="2" class="card-nav-arrow" aria-hidden="true" />
          </div>
        </div>

        <div class="progress-card-main">
          <strong class="progress-hero-val">{{ s.completion }}<small>%</small></strong>
          <div class="progress-counts">
            <span class="progress-count-primary">
              <b>{{ statusDist.completed }}</b> / {{ statusDist.total }} completed
            </span>
            <span class="progress-count-sub">{{ statusDist.remaining }} remaining</span>
          </div>
        </div>

        <!-- Proportional 4-status stacked horizontal bar (segments filter Overview task list) -->
        <div
          class="status-dist-bar"
          role="group"
          :aria-label="
            statusDist.total
              ? `Task status breakdown: ${statusDist.items.map((i) => `${i.count} ${i.label.toLowerCase()}`).join(', ')}`
              : 'No tasks yet'
          "
        >
          <button
            v-for="seg in statusDist.visibleSegments"
            :key="seg.key"
            type="button"
            class="status-dist-seg"
            :class="[seg.className, { 'is-selected': statusFilter === seg.key }]"
            :style="{ width: seg.percent + '%' }"
            :aria-pressed="statusFilter === seg.key"
            :title="`Filter by ${seg.label}: ${seg.count} (${Math.round(seg.percent)}%)`"
            @click.stop="toggleStatusFilter(seg.key)"
            @keydown.stop
          ></button>
        </div>

        <!-- Compact 4-status legend (interactive only for statuses with tasks) -->
        <div class="status-dist-legend">
          <template v-for="item in statusDist.items" :key="item.key">
            <button
              v-if="item.count > 0"
              type="button"
              class="dist-legend-item dist-legend-btn"
              :class="{ active: statusFilter === item.key }"
              :aria-pressed="statusFilter === item.key"
              :title="statusFilter === item.key ? `Clear ${item.label} filter` : `Show ${item.label} tasks`"
              @click.stop="toggleStatusFilter(item.key)"
              @keydown.stop
            >
              <i class="dist-dot" :style="{ background: item.color }"></i>
              <span>{{ item.label }}</span>
              <b>{{ item.count }}</b>
            </button>
            <span v-else class="dist-legend-item is-empty">
              <i class="dist-dot" :style="{ background: item.color }"></i>
              <span>{{ item.label }}</span>
              <b>{{ item.count }}</b>
            </span>
          </template>
        </div>
      </div>

      <!-- Card 2: Upcoming Deadline (~25%, butter yellow / cream / peach mesh gradient) -->
      <div
        class="metric-card metric-deadline is-interactive"
        :role="deadlineInfo.nextTask ? 'button' : 'link'"
        tabindex="0"
        :aria-label="
          deadlineInfo.nextTask
            ? `Upcoming deadline: edit ${deadlineInfo.nextTask.title}`
            : 'Upcoming deadline: open weekly schedule'
        "
        @click="openDeadlineDestination"
        @keydown="onCardKeydown($event, openDeadlineDestination)"
      >
        <div class="deadline-card-head">
          <span class="metric-label">Upcoming deadline</span>
          <div class="card-top-right">
            <span
              v-if="deadlineInfo.urgencyPill"
              class="deadline-urgency"
              :class="deadlineInfo.urgencyPill.tone"
            >{{ deadlineInfo.urgencyPill.text }}</span>
            <span v-else class="deadline-urgency" :class="deadlineInfo.tone">{{ deadlineInfo.urgentText }}</span>
            <ArrowUpRight :size="14" :stroke-width="2" class="card-nav-arrow" aria-hidden="true" />
          </div>
        </div>

        <div class="deadline-cal-body">
          <div v-if="deadlineInfo.badgeTone !== 'none'" class="deadline-cal-badge" :class="deadlineInfo.badgeTone" aria-hidden="true">
            <span class="cal-badge-month">{{ deadlineInfo.badgeMonth }}</span>
            <strong class="cal-badge-day">{{ deadlineInfo.badgeDay }}</strong>
          </div>
          <div v-else class="deadline-cal-badge deadline-cal-fallback" aria-hidden="true">
            <Icon name="CalendarClock" :size="22" />
          </div>
          <div class="deadline-meta">
            <template v-if="deadlineInfo.nextTask">
              <strong
                class="deadline-focus-title"
                :title="deadlineInfo.focusTitle"
              >
                {{ deadlineInfo.focusTitle }}<template v-if="deadlineInfo.focusSubtitle"> · {{ deadlineInfo.focusSubtitle }}</template>
              </strong>
            </template>
            <span v-else class="deadline-focus-empty">{{ deadlineInfo.focusEmpty }}</span>
            <p class="deadline-date-sub">
              <em v-if="deadlineInfo.deadlineType" class="deadline-type-chip">{{ deadlineInfo.deadlineType }}</em>
              {{ deadlineInfo.fullDate }}
            </p>
            <RouterLink
              v-if="!deadlineInfo.hasDue"
              to="/meetings"
              class="deadline-set-link"
              @click.stop
            >
              Set deadline
            </RouterLink>
          </div>
        </div>
      </div>

      <!-- Card 3: Budget Available (~25%, lavender / periwinkle / pink mesh gradient) -->
      <div
        class="metric-card metric-budget is-interactive"
        :class="{ 'is-over': budgetInfo.overBudget && !budgetInfo.unallocated, 'is-unallocated': budgetInfo.unallocated }"
        role="link"
        tabindex="0"
        aria-label="Budget available — open budget and expenses"
        @click="openBudgetDestination"
        @keydown="onCardKeydown($event, openBudgetDestination)"
      >
        <div class="budget-card-head">
          <span class="metric-label">Budget available</span>
          <div class="card-top-right">
            <span v-if="budgetInfo.unallocated" class="budget-unallocated-pill">Unallocated</span>
            <span v-else-if="budgetInfo.overBudget" class="budget-over-pill">Over budget</span>
            <ArrowUpRight :size="14" :stroke-width="2" class="card-nav-arrow" aria-hidden="true" />
          </div>
        </div>

        <div v-if="budgetInfo.unallocated" class="budget-body-row budget-empty-row">
          <svg
            width="52"
            height="52"
            viewBox="0 0 64 64"
            role="img"
            aria-label="No budget allocated"
            class="budget-donut"
          >
            <circle
              cx="32"
              cy="32"
              r="23.5"
              fill="none"
              class="budget-donut-empty-ring"
              stroke-width="6"
              stroke-dasharray="5 4"
            />
            <text x="32" y="36" text-anchor="middle" class="budget-donut-empty">—</text>
          </svg>

          <div class="budget-donut-info">
            <strong class="budget-empty-title">No budget set</strong>
            <p v-if="budgetInfo.spent > 0">RM {{ budgetInfo.spent }} spent · no limit</p>
            <p v-else>No budget allocated yet</p>
            <RouterLink to="/budget" class="budget-set-link" @click.stop>Set budget</RouterLink>
          </div>
        </div>

        <div v-else class="budget-body-row">
          <svg
            width="52"
            height="52"
            viewBox="0 0 64 64"
            role="img"
            aria-label="Budget usage donut"
            class="budget-donut"
          >
            <template v-for="(arc, i) in budgetInfo.arcs" :key="i">
              <circle
                v-if="arc.fullRing"
                cx="32"
                cy="32"
                r="23.5"
                fill="none"
                :class="arc.key === 'remaining' ? 'budget-arc-remaining-stroke' : ''"
                :stroke="arc.color"
                stroke-width="9"
              />
              <path v-else :d="arc.d" :class="arc.key === 'remaining' ? 'budget-arc-remaining-fill' : ''" :fill="arc.color" />
            </template>
            <text x="32" y="36" text-anchor="middle" class="budget-donut-value">
              {{
                budgetInfo.overBudget
                  ? '!'
                  : budgetInfo.remaining >= 1000
                    ? Math.round(budgetInfo.remaining / 1000) + 'k'
                    : budgetInfo.remaining
              }}
            </text>
          </svg>

          <div class="budget-donut-info">
            <strong v-if="!budgetInfo.overBudget">
              <small>RM </small>{{ budgetInfo.remaining }}
            </strong>
            <strong v-else class="budget-over-val">
              <small>-RM </small>{{ budgetInfo.overBy }}
            </strong>
            <p>of RM {{ budgetInfo.budget }} · {{ budgetInfo.remainingPct }}% left</p>
            <div class="budget-mini-bar" aria-hidden="true">
              <i :style="{ width: budgetInfo.spentPct + '%', background: budgetInfo.overBudget ? '#C86D6D' : '#7FC9A1' }"></i>
            </div>
            <span class="budget-donut-legend">
              <i class="dot" :style="{ background: budgetInfo.overBudget ? '#C86D6D' : '#7FC9A1' }"></i>spent
              <i class="dot dot-left"></i>left
            </span>
          </div>
        </div>
      </div>
    </div>

    <!-- MIDDLE ROW: Project tasks | Weekly schedule | Syncy (3 equal columns) -->
    <div class="working-desk desk-grid">
      <!-- COLUMN 1: Project tasks -->
      <div class="desk-left-col">
        <section ref="tasksSectionRef" class="desk-tasks" aria-label="Project tasks">
          <header class="desk-section-head desk-tasks-head">
            <div class="desk-tasks-title-group">
              <h2>Project tasks</h2>
              <button
                v-if="statusFilter"
                type="button"
                class="active-status-chip"
                :aria-label="`Clear ${statusFilterLabel} status filter`"
                @click="statusFilter = null"
              >
                <span>Status: {{ statusFilterLabel }}</span>
                <Icon name="X" :size="11" />
              </button>
            </div>
            <RouterLink to="/distribution" class="text-link">View all tasks</RouterLink>
          </header>

          <div class="desk-tasks-toolbar">
            <div class="task-filter-tabs" role="tablist" aria-label="Filter project tasks">
              <button
                type="button"
                role="tab"
                :class="{ active: !statusFilter && taskFilter === 'mine' }"
                :aria-selected="!statusFilter && taskFilter === 'mine'"
                @click="selectTaskTab('mine')"
              >
                My work <span class="tab-count">{{ myOpenCount }}</span>
              </button>
              <button
                type="button"
                role="tab"
                :class="{ active: !statusFilter && taskFilter === 'team' }"
                :aria-selected="!statusFilter && taskFilter === 'team'"
                @click="selectTaskTab('team')"
              >
                Team tasks <span class="tab-count">{{ teamOpenCount }}</span>
              </button>
              <button
                type="button"
                role="tab"
                :class="{ active: !statusFilter && taskFilter === 'overdue' }"
                :aria-selected="!statusFilter && taskFilter === 'overdue'"
                @click="selectTaskTab('overdue')"
              >
                Needs attention <span class="tab-count" :class="{ warn: s.late.length > 0 }">{{ s.late.length }}</span>
              </button>
            </div>

            <div class="desk-tasks-controls">
              <button
                type="button"
                class="subtle-action-btn"
                :title="taskSort === 'due' ? 'Sorted by upcoming due date — click to sort by priority' : 'Sorted by priority — click to sort by upcoming due date'"
                @click="taskSort = taskSort === 'due' ? 'priority' : 'due'"
              >
                Sort: {{ taskSort === 'due' ? 'Upcoming' : 'Priority' }}
              </button>
            </div>
          </div>

          <div v-if="!filteredTasksAll.length" class="desk-empty-state">
            <Icon name="CheckCircle2" :size="16" />
            <span v-if="statusFilter">No tasks in {{ statusFilterLabel }} right now.</span>
            <span v-else-if="taskFilter === 'mine'">You have no unfinished tasks assigned right now.</span>
            <span v-else-if="taskFilter === 'overdue'">Nothing overdue — everything is on track.</span>
            <span v-else-if="!s.projectTasks.length">No tasks in this project yet.</span>
            <span v-else>All project tasks are complete.</span>
            <button
              v-if="statusFilter"
              type="button"
              class="empty-switch-btn"
              @click="statusFilter = null"
            >
              Clear filter
            </button>
            <button
              v-else-if="taskFilter === 'mine' && teamOpenCount"
              type="button"
              class="empty-switch-btn"
              @click="selectTaskTab('team')"
            >
              View team tasks ({{ teamOpenCount }})
            </button>
          </div>

          <div
            v-else
            class="desk-task-list"
            tabindex="0"
            role="region"
            aria-label="Visible project tasks"
          >
            <article
              v-for="task in filteredTasksAll"
              :key="task.id"
              class="task-row-card"
              :class="[
                statusClass(task),
                {
                  'is-completed': task.status === 'Done',
                  'task-late': task.status !== 'Done' && isDateOnly(task.due) && task.due < s.today
                }
              ]"
              role="button"
              tabindex="0"
              :aria-label="`View details for ${task.title}`"
              @click="openTaskDetails(task)"
              @keydown.enter.self="openTaskDetails(task)"
              @keydown.space.self.prevent="openTaskDetails(task)"
            >
              <button
                type="button"
                class="task-check"
                :class="{ checked: task.status === 'Done' }"
                :aria-pressed="task.status === 'Done'"
                :aria-label="task.status === 'Done' ? `Mark ${task.title} incomplete` : `Mark ${task.title} complete`"
                @click.stop="toggleComplete(task)"
              ></button>

              <div class="task-row-info">
                <button
                  type="button"
                  class="task-title-btn"
                  :title="`View details for ${task.title}`"
                  @click.stop="openTaskDetails(task)"
                >
                  {{ task.title }}
                </button>
                <span class="task-row-meta">
                  <span>{{ task.owner }}</span>
                  <span class="meta-sep">·</span>
                  <span class="task-due-label" :class="{ 'late-text': task.status !== 'Done' && isDateOnly(task.due) && task.due < s.today }">
                    Due {{ format(task.due, { month: 'short', day: 'numeric' }) }}
                  </span>
                  <span v-if="task.startTime && task.endTime" class="task-session-meta" :title="`Scheduled work session: ${task.startTime} – ${task.endTime}`">
                    <Icon name="Clock" :size="11" />
                    {{ task.startTime }}–{{ task.endTime }}
                  </span>
                  <span v-if="task.priority" class="prio-tag" :class="priorityClass(task.priority)">
                    {{ task.priority }}
                  </span>
                  <em v-if="task.status !== 'Done' && isDateOnly(task.due) && task.due < s.today" class="overdue-chip">Overdue</em>
                </span>
              </div>

              <OverviewStatusMenu
                :model-value="task.status"
                :task-title="task.title"
                @change="(val) => setTaskStatus(task, val)"
              />
            </article>
          </div>

          <div class="desk-task-footer">
            <span v-if="filteredTasksAll.length" class="task-list-count">
              {{ filteredTasksAll.length }} {{ filteredTasksAll.length === 1 ? 'task' : 'tasks' }}
            </span>
            <RouterLink to="/distribution" class="text-link task-view-all-link">View all tasks</RouterLink>
            <button type="button" class="quick-add-inline" @click="openCreateTask">
              <Icon name="Plus" :size="13" />Add task
            </button>
          </div>
        </section>

      </div>

      <!-- COLUMN 2: Weekly schedule (original compact component, untouched) -->
      <section class="desk-schedule" aria-label="Weekly schedule">
        <header class="desk-section-head schedule-head">
          <div class="schedule-title-wrap">
            <h2>Weekly schedule</h2>
            <p class="schedule-range">{{ range }}, {{ selected.slice(0, 4) }}</p>
          </div>
          <div class="week-navigation">
            <button type="button" class="icon-button" aria-label="Previous preview week" @click="selected = shiftDay(selected, -7)">‹</button>
            <button type="button" class="icon-button" aria-label="Next preview week" @click="selected = shiftDay(selected, 7)">›</button>
            <button type="button" class="preview-today" @click="selected = s.today">Today</button>
            <RouterLink
              :to="{ path: '/meetings', query: { date: selected } }"
              class="preview-today schedule-expand-link"
              aria-label="Open the full weekly schedule"
            >
              Expand
            </RouterLink>
          </div>
        </header>

        <div class="preview-filters" aria-label="Filter weekly schedule">
          <button
            v-for="item in labels"
            :key="item.id"
            type="button"
            :class="{ active: category === item.id }"
            :aria-pressed="category === item.id"
            @click="category = item.id"
          >
            {{ item.name }}
          </button>
          <span>{{ tzLabel }}</span>
        </div>

          <div class="compact-weekdays" role="group" aria-label="Select a day in this week">
            <button
              v-for="day in days"
              :key="day"
              type="button"
              class="compact-day-btn"
              :class="{ selected: day === selected, 'is-today': day === s.today }"
              :aria-pressed="day === selected"
              @click="selected = day"
            >
              <span class="compact-day-name">{{ format(day, { weekday: 'short' }) }}</span>
              <strong class="compact-day-num">{{ Number(day.slice(-2)) }}</strong>
              <span class="compact-day-dots" aria-hidden="true">
                <i v-for="kind in dayKinds(day)" :key="kind" class="day-dot" :class="kind"></i>
              </span>
            </button>
          </div>

          <div class="agenda-day-bar">
            <div class="agenda-day-title">
              <strong>{{ selected === s.today ? 'Today' : format(selected, { weekday: 'long' }) }}</strong>
              <span>{{ format(selected, { month: 'short', day: 'numeric' }) }}</span>
            </div>
            <RouterLink :to="{ path: '/meetings', query: { date: selected } }" class="agenda-add-link">
              <Icon name="Plus" :size="13" />Add event
            </RouterLink>
          </div>

          <div class="agenda-list">
            <div v-if="!dayAgenda.length" class="agenda-empty-state">
              <Icon name="CalendarDays" :size="18" />
              <strong>No events scheduled</strong>
              <span>Nothing planned for this day yet.</span>
              <RouterLink :to="{ path: '/meetings', query: { date: selected } }" class="agenda-empty-add">
                <Icon name="Plus" :size="12" />Add an event
              </RouterLink>
            </div>
            <RouterLink
              v-for="event in dayAgenda"
              :key="event.id"
              :to="{ path: '/meetings', query: { date: event.date, event: event.id } }"
              class="overview-agenda-item"
              :class="event.kind"
            >
              <div class="agenda-item-body">
                <div class="agenda-item-top">
                  <strong>{{ event.title }}</strong>
                  <em v-if="overviewSessionLabel(event)" class="agenda-session-pill">{{ overviewSessionLabel(event) }}</em>
                  <span
                    class="agenda-kind-tag agenda-owner-badge"
                    :class="event.kind"
                    :style="{ background: agendaBadge(event).color, color: agendaBadge(event).ink }"
                    :title="agendaBadge(event).title"
                  >{{ agendaBadge(event).text }}</span>
                </div>
                <small v-if="event.location" class="agenda-location">{{ event.location }}</small>
              </div>
              <span class="agenda-time-pill">{{ prettyTime(event.start) }} – {{ prettyTime(event.end) }}</span>
            </RouterLink>
          </div>

        <div class="schedule-footer">
          <span>{{ dayAgenda.length }} {{ dayAgenda.length === 1 ? 'event' : 'events' }} on selected day</span>
          <RouterLink :to="{ path: '/meetings', query: { date: selected } }" class="text-link">View full schedule</RouterLink>
        </div>
      </section>

      <!-- COLUMN 3: Syncy card (big mascot + one status summary) -->
      <aside class="desk-syncy" aria-label="Syncy assistant">
        <div class="syncy-avatar"><Otter :state="s.mood" /></div>

        <div class="syncy-status-summary" :class="{ 'is-alert': s.late.length > 0 }">
          <strong class="syncy-insight-head">{{ syncyStatus.headline }}</strong>
          <p class="syncy-insight-text">{{ syncyStatus.detail }}</p>
        </div>

        <RouterLink to="/assistant" class="button primary syncy-open-btn">
          <Icon name="Sparkles" :size="14" />Open Syncy
        </RouterLink>
      </aside>
    </div>

    <!-- Team contributions: directly below the 3-column row -->
    <section class="desk-contributions" aria-label="Team contributions">
      <header class="contrib-head">
        <div class="contrib-head-left">
          <h2>Team contributions</h2>
          <span class="team-count-meta">{{ roster.length }} {{ roster.length === 1 ? 'member' : 'members' }}</span>
          <span
            class="team-info-tip"
            tabindex="0"
            title="Completed task counts don't measure contribution quality."
            aria-label="Completed task counts don't measure contribution quality."
          >
            <Icon name="Info" :size="13" />
          </span>
          <span class="contrib-note">Task counts don’t measure contribution quality.</span>
        </div>
        <RouterLink to="/assistant" class="text-link">Contribution report</RouterLink>
      </header>

      <div class="contrib-members-row">
        <div v-for="member in teamLoad" :key="member.name" class="overview-member">
          <span class="avatar" :style="{ background: member.color }">{{ member.initials }}</span>
          <span class="member-name" :title="member.name">{{ member.name }}</span>
          <div class="member-progress" :title="member.assigned ? `${member.done} of ${member.assigned} tasks completed` : 'No tasks assigned yet'">
            <i :style="{ width: (member.assigned ? (member.done / member.assigned) * 100 : 0) + '%', background: member.color }"></i>
          </div>
          <small v-if="member.assigned">{{ member.done }}/{{ member.assigned }}</small>
          <small v-else class="member-no-tasks">No tasks yet</small>

          <span v-if="member.linkedCommits" class="member-verified" :title="member.linkedCommits + ' linked GitHub commit(s)'">
            <Icon name="GitBranch" :size="11" />{{ member.linkedCommits }}
          </span>
          <span v-if="member.linkedDocs" class="member-verified" :title="member.linkedDocs + ' linked Google Docs revision(s)'">
            <Icon name="FileText" :size="11" />{{ member.linkedDocs }}
          </span>
        </div>
      </div>
    </section>

    <!-- PROJECT RESOURCES: bottom strip of the dashboard -->
      <!-- Compact Project resources underneath the 3-column row -->
    <section class="desk-resources" aria-label="Project resources">
      <div class="resources-strip">
        <span class="resources-label">Project resources</span>
        <div class="resources-links">
          <a
            v-if="linkedRepo?.htmlUrl"
            :href="linkedRepo.htmlUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="resource-chip linked"
          >
            <Icon name="GitBranch" :size="13" />
            <span>{{ linkedRepo.fullName || linkedRepo.name }}</span>
          </a>
          <RouterLink v-else :to="{ path: '/assistant', query: { tab: 'github' } }" class="resource-chip">
            <Icon name="GitBranch" :size="13" />
            <span>Link GitHub repo</span>
          </RouterLink>

          <a
            v-if="linkedDoc?.url"
            :href="linkedDoc.url"
            target="_blank"
            rel="noopener noreferrer"
            class="resource-chip linked"
          >
            <Icon name="FileText" :size="13" />
            <span>{{ linkedDoc.title || 'Google Docs report' }}</span>
          </a>
          <RouterLink v-else :to="{ path: '/assistant', query: { tab: 'docs' } }" class="resource-chip">
            <Icon name="FileText" :size="13" />
            <span>Link Google Docs</span>
          </RouterLink>

          <RouterLink
            :to="{ path: '/distribution', query: { stage: 'analysis' } }"
            class="resource-chip"
            :class="{ linked: rubricReady }"
          >
            <Icon name="FileCode" :size="13" />
            <span>{{ rubricReady ? rubricTitle : 'Add assignment brief' }}</span>
          </RouterLink>
        </div>
      </div>
    </section>
    </div>


  </div>
</template>
