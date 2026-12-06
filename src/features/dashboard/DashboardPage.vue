<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowUpRight } from 'lucide-vue-next'
import { useProjectStore } from '../../stores/project'
import { useCalendarStore } from '../../stores/calendar'
import { useAuthStore } from '../../stores/auth'
import { useGithubStore } from '../../stores/github'
import { useGdocsStore } from '../../stores/gdocs'
import { shiftDay, weekStart, parseDay, minutes, layoutEvents } from '../meetings/calendar'
import { syncyInsights } from './overviewInsights'
import { computeStatusDistribution, computeBudgetSummary } from './overviewMetrics'
import Icon from '../../components/Icon.vue'
import Otter from '../../components/Otter.vue'
import AppSelect from '../../components/AppSelect.vue'
import OverviewStatusMenu from './OverviewStatusMenu.vue'
import './overview.css'

const router = useRouter()
const s = useProjectStore()
const calendar = useCalendarStore()
const auth = useAuthStore()
const github = useGithubStore()
const gdocs = useGdocsStore()

// Week-start preference persisted by the Schedule page ('monday' | 'sunday');
// falls back to Monday. Shared so both views agree.
const WEEK_START_KEY = 'synkita:week-start'
const weekStartsMonday = ref((localStorage.getItem(WEEK_START_KEY) || 'monday') !== 'sunday')
window.addEventListener('storage', (e) => {
  if (e.key === WEEK_START_KEY) weekStartsMonday.value = (e.newValue || 'monday') !== 'sunday'
})
function localWeekStart(value) {
  if (weekStartsMonday.value) return weekStart(value)
  const d = parseDay(value)
  return shiftDay(value, -((d.getUTCDay() + 6) % 7))
}
const selected = ref(s.today)

const tzLabel = computed(() => {
  const offsetMinutes = -new Date().getTimezoneOffset()
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const abs = Math.abs(offsetMinutes)
  const hh = String(Math.floor(abs / 60)).padStart(2, '0')
  const mm = String(abs % 60).padStart(2, '0')
  return `UTC${sign}${hh}:${mm}`
})
const category = ref('all')
const taskFilter = ref('mine') // 'mine' | 'team' | 'overdue'
const statusFilter = ref(null) // null | 'Done' | 'In progress' | 'Review' | 'To do'
const taskSort = ref('due')    // 'due' | 'priority'
const showCompleted = ref(false)
const weekExpanded = ref(false)
const showRubricPanel = ref(false)
const taskFormRef = ref(null)
const tasksSectionRef = ref(null)

// Quick-add & inline edit task state
const showTaskForm = ref(false)
const editingTaskId = ref(null)
const formTitle = ref('')
const formOwner = ref('You')
const formDue = ref(s.today || '2026-12-04')
const formPriority = ref('Medium')
const formStatus = ref('To do')

watch(() => s.selected, () => {
  statusFilter.value = null
  showTaskForm.value = false
  editingTaskId.value = null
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
  const ordered = Array.from({ length: 7 }, (_, i) => shiftDay(start, i))
  return weekStartsMonday.value ? ordered : [ordered[6], ...ordered.slice(0, 6)]
})
const labels = [
  { id: 'all', name: 'All' },
  { id: 'team', name: 'Meetings' },
  { id: 'personal', name: 'Personal' },
  { id: 'deadline', name: 'Milestones' }
]
const kindLabels = {
  team: 'Meeting',
  personal: 'Personal',
  focus: 'Personal',
  deadline: 'Milestone'
}
const hours = Array.from({ length: 10 }, (_, i) => i + 8)

const events = computed(() => calendar.events.filter((e) => e.project === s.selected))
const filteredEvents = computed(() =>
  events.value.filter((e) => category.value === 'all' || e.kind === category.value)
)
const AGENDA_CAP = 5
const dayAgenda = computed(() =>
  filteredEvents.value
    .filter((e) => e.date === selected.value)
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end))
)
const visibleAgenda = computed(() => dayAgenda.value.slice(0, AGENDA_CAP))
const agendaOverflow = computed(() => dayAgenda.value.length - visibleAgenda.value.length)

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
  const raw = String(s.project.due || '').trim()
  const hasDue = Boolean(raw && raw.toUpperCase() !== 'TBD')
  const mainPart = hasDue ? raw.split(',')[0].trim() : ''
  const parts = mainPart.split(/\s+/)
  const hasMonthDay = parts.length >= 2 && /^\d{1,2}$/.test(parts[1])
  const month = hasMonthDay ? parts[0].slice(0, 3).toUpperCase() : hasDue ? 'DUE' : 'TBD'
  const day = hasMonthDay ? parts[1] : hasDue ? mainPart : '—'

  const openSorted = s.projectTasks
    .filter((t) => t.status !== 'Done')
    .sort((a, b) => a.due.localeCompare(b.due))
  const nextTask = s.late[0] || openSorted[0] || null

  // Type chip: an open task due date is a task deadline; otherwise the project deadline.
  const deadlineType = nextTask
    ? (s.late.length ? 'Overdue task deadline' : 'Task deadline')
    : hasDue ? 'Project deadline' : ''
  return {
    hasDue,
    month,
    day,
    fullDate: hasDue ? raw : 'No project deadline set',
    deadlineType: nextTask ? deadlineType : hasDue ? 'Project deadline' : '',
    nextTask,
    focusTitle: nextTask ? nextTask.title : null,
    focusEmpty: !s.projectTasks.length
      ? 'No tasks scheduled yet'
      : 'All tasks completed',
    urgentText: s.late.length
      ? `${s.late.length} overdue`
      : s.projectTasks.length && !openSorted.length
        ? 'All done'
        : hasDue
          ? 'On track'
          : 'Unscheduled',
    tone: s.late.length ? 'urgent' : hasDue ? 'calm' : 'neutral'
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
  () => s.projectTasks.filter((t) => t.owner === currentUserName.value && t.status !== 'Done').length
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
        (t) => t.owner === currentUserName.value && (showCompleted.value || t.status !== 'Done')
      )
    )
  }
  if (taskFilter.value === 'overdue') {
    return sortTasks(s.projectTasks.filter((t) => t.status !== 'Done' && t.due < s.today))
  }
  return sortTasks(s.projectTasks.filter((t) => showCompleted.value || t.status !== 'Done'))
})

const TASK_CAP = 5
const visibleTasks = computed(() => filteredTasksAll.value.slice(0, TASK_CAP))
const taskOverflow = computed(() => filteredTasksAll.value.length - visibleTasks.value.length)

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
    nextTick(() => {
      taskFormRef.value?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    })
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

function prettyTime(value) {
  const [h, m] = String(value || '').split(':').map(Number)
  if (Number.isNaN(h)) return value
  const suffix = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`
}

function format(date, options) {
  return parseDay(date).toLocaleDateString('en', { ...options, timeZone: 'UTC' })
}

function placed(day) {
  return layoutEvents(
    events.value.filter(
      (e) =>
        e.date === day &&
        (category.value === 'all' || e.kind === category.value) &&
        minutes(e.start) < 1080 &&
        minutes(e.end) > 480
    )
  )
}

function eventStyle(e) {
  const start = Math.max(480, minutes(e.start))
  const end = Math.min(1080, minutes(e.end))
  const hourHeight = 50
  return {
    top: ((start - 480) / 60) * hourHeight + 'px',
    height: Math.max(26, ((end - start) / 60) * hourHeight - 3) + 'px',
    left: `calc(${(e.lane / e.columns) * 100}% + 3px)`,
    width: `calc(${100 / e.columns}% - 6px)`
  }
}

function openCreateTask() {
  if (showTaskForm.value && editingTaskId.value === null) {
    showTaskForm.value = false
    return
  }
  editingTaskId.value = null
  formTitle.value = ''
  formOwner.value = currentUserName.value
  formDue.value = s.today || '2026-12-04'
  formPriority.value = 'Medium'
  formStatus.value = 'To do'
  showTaskForm.value = true
}

function openEditTask(task) {
  editingTaskId.value = task.id
  formTitle.value = task.title
  formOwner.value = task.owner
  formDue.value = task.due
  formPriority.value = task.priority || 'Medium'
  formStatus.value = task.status
  showTaskForm.value = true
}

function closeTaskForm() {
  showTaskForm.value = false
  editingTaskId.value = null
}

async function saveTaskForm() {
  if (!formTitle.value.trim()) return
  const payload = {
    title: formTitle.value.trim(),
    owner: formOwner.value,
    due: formDue.value,
    priority: formPriority.value,
    status: formStatus.value
  }
  if (editingTaskId.value !== null) {
    await s.updateTask(editingTaskId.value, payload)
  } else {
    await s.addTask(payload)
  }
  closeTaskForm()
}

async function removeEditingTask() {
  if (editingTaskId.value === null) return
  const id = editingTaskId.value
  closeTaskForm()
  await s.deleteTask(id)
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
        <p>
          {{ s.project.name }}
          <template v-if="s.project.course">
            <span>·</span> {{ s.project.course.split(' · ')[0] }}
          </template>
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
          <Icon :name="showTaskForm && editingTaskId === null ? 'X' : 'Plus'" :size="15" />
          {{ showTaskForm && editingTaskId === null ? 'Close' : 'New task' }}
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

    <!-- Inline create / edit task form -->
    <form v-if="showTaskForm" ref="taskFormRef" class="panel form-grid overview-quick-form" @submit.prevent="saveTaskForm">
      <div class="span-all quick-form-head">
        <h2>{{ editingTaskId !== null ? 'Edit task' : 'Quick-add a task' }}</h2>
        <RouterLink v-if="editingTaskId !== null" to="/distribution" class="text-link">Open full Tasks view</RouterLink>
      </div>
      <label class="span-all">
        Task name
        <input v-model="formTitle" required maxlength="160" placeholder="What needs to get done?" />
      </label>
      <label>
        Owner
        <AppSelect v-model="formOwner" label="Owner" :options="roster.length ? roster.map((m) => ({ value: m.name, label: m.name })) : [{ value: currentUserName, label: currentUserName }]" fullWidth />
      </label>
      <label>
        Due date
        <input type="date" v-model="formDue" required />
      </label>
      <label>
        Priority
        <AppSelect v-model="formPriority" label="Priority" :options="['Low', 'Medium', 'High']" fullWidth />
      </label>
      <div class="form-actions quick-form-actions">
        <button
          v-if="editingTaskId !== null"
          type="button"
          class="task-delete-link"
          @click="removeEditingTask"
        >
          <Icon name="Trash2" :size="14" />Delete
        </button>
        <button type="button" class="button secondary" @click="closeTaskForm">Cancel</button>
        <button class="button primary">{{ editingTaskId !== null ? 'Save changes' : 'Add task' }}</button>
      </div>
    </form>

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
            <span class="deadline-urgency" :class="deadlineInfo.tone">{{ deadlineInfo.urgentText }}</span>
            <ArrowUpRight :size="14" :stroke-width="2" class="card-nav-arrow" aria-hidden="true" />
          </div>
        </div>

        <div class="deadline-cal-body">
          <div class="deadline-cal-badge" :class="{ muted: !deadlineInfo.hasDue }" aria-hidden="true">
            <span class="cal-badge-month">{{ deadlineInfo.month }}</span>
            <strong class="cal-badge-day">{{ deadlineInfo.day }}</strong>
          </div>
          <div class="deadline-meta">
            <strong
              v-if="deadlineInfo.focusTitle"
              class="deadline-focus-title"
              :title="deadlineInfo.focusTitle"
            >
              {{ deadlineInfo.focusTitle }}
            </strong>
            <span v-else class="deadline-focus-empty">{{ deadlineInfo.focusEmpty }}</span>
            <p class="deadline-date-sub">
              <em v-if="deadlineInfo.deadlineType" class="deadline-type-chip">{{ deadlineInfo.deadlineType }}</em>
              {{ deadlineInfo.fullDate }}
            </p>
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
              stroke="#D2CAE5"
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
                :stroke="arc.color"
                stroke-width="9"
              />
              <path v-else :d="arc.d" :fill="arc.color" />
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
              <i class="dot" style="background: #DCE4F5; margin-left: 6px;"></i>left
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
              <button
                v-if="!statusFilter && taskFilter !== 'overdue'"
                type="button"
                class="subtle-action-btn"
                :aria-pressed="showCompleted"
                @click="showCompleted = !showCompleted"
              >
                {{ showCompleted ? 'Hide done' : 'Show done' }}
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
              v-for="task in visibleTasks"
              :key="task.id"
              class="task-row-card"
              :class="[
                statusClass(task),
                {
                  'is-completed': task.status === 'Done',
                  'task-late': task.status !== 'Done' && task.due < s.today
                }
              ]"
            >
              <button
                type="button"
                class="task-check"
                :class="{ checked: task.status === 'Done' }"
                :aria-pressed="task.status === 'Done'"
                :aria-label="task.status === 'Done' ? `Mark ${task.title} incomplete` : `Mark ${task.title} complete`"
                @click="toggleComplete(task)"
              ></button>

              <div class="task-row-info">
                <button
                  type="button"
                  class="task-title-btn"
                  :title="`Edit ${task.title}`"
                  @click="openEditTask(task)"
                >
                  {{ task.title }}
                </button>
                <span class="task-row-meta">
                  <span>{{ task.owner }}</span>
                  <span class="meta-sep">·</span>
                  <span :class="{ 'late-text': task.status !== 'Done' && task.due < s.today }">
                    {{ format(task.due, { month: 'short', day: 'numeric' }) }}
                  </span>
                  <span v-if="task.priority" class="prio-tag" :class="priorityClass(task.priority)">
                    {{ task.priority }}
                  </span>
                  <em v-if="task.status !== 'Done' && task.due < s.today" class="overdue-chip">Overdue</em>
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
            <button
              type="button"
              class="preview-today"
              :aria-expanded="weekExpanded"
              @click="weekExpanded = !weekExpanded"
            >
              {{ weekExpanded ? 'Compact' : 'Expand' }}
            </button>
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

        <template v-if="!weekExpanded">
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
              v-for="event in visibleAgenda"
              :key="event.id"
              :to="{ path: '/meetings', query: { date: event.date, event: event.id } }"
              class="overview-agenda-item"
              :class="event.kind"
            >
              <div class="agenda-item-body">
                <div class="agenda-item-top">
                  <strong>{{ event.title }}</strong>
                  <span class="agenda-kind-tag">{{ kindLabels[event.kind] || 'Event' }}</span>
                </div>
                <small v-if="event.location" class="agenda-location">{{ event.location }}</small>
              </div>
              <span class="agenda-time-pill">{{ prettyTime(event.start) }} – {{ prettyTime(event.end) }}</span>
            </RouterLink>
            <RouterLink
              v-if="agendaOverflow > 0"
              :to="{ path: '/meetings', query: { date: selected } }"
              class="agenda-view-all"
            >
              View all {{ dayAgenda.length }} events
            </RouterLink>
          </div>
        </template>

        <!-- Preserved expanded hourly timetable (explicit toggle only) -->
        <div v-else class="preview-scroll">
          <div class="preview-timetable">
            <div class="preview-weekdays">
              <span></span>
              <button
                v-for="day in days"
                :key="day"
                type="button"
                :class="{ selected: day === selected }"
                :aria-pressed="day === selected"
                @click="selected = day"
              >
                <span>{{ format(day, { weekday: 'short' }) }}</span>
                <strong>{{ Number(day.slice(-2)) }}</strong>
              </button>
            </div>

            <div class="preview-weekbody">
              <div class="preview-times">
                <span v-for="hour in hours" :key="hour">
                  {{ hour > 12 ? hour - 12 : hour }}{{ hour >= 12 ? ' PM' : ' AM' }}
                </span>
              </div>
              <div v-for="day in days" :key="day" class="preview-day" :class="{ selected: day === selected }">
                <RouterLink
                  :to="{ path: '/meetings', query: { date: day } }"
                  class="preview-day-open"
                  :aria-label="`Open schedule for ${format(day, { weekday: 'long', month: 'long', day: 'numeric' })}`"
                ></RouterLink>
                <RouterLink
                  v-for="event in placed(day)"
                  :key="event.id"
                  :to="{ path: '/meetings', query: { date: event.date, event: event.id } }"
                  class="preview-event"
                  :class="[event.kind, { short: minutes(event.end) - minutes(event.start) < 60 }]"
                  :style="eventStyle(event)"
                  :title="`${event.title} · ${event.start}–${event.end}`"
                >
                  <strong>{{ event.title }}</strong>
                  <span>{{ event.start }} – {{ event.end }}</span>
                </RouterLink>
              </div>
            </div>
          </div>
        </div>

        <div class="schedule-footer">
          <span>{{ weekExpanded ? 'Mon–Sun · 8 AM–6 PM' : `${dayAgenda.length} ${dayAgenda.length === 1 ? 'event' : 'events'} on selected day` }}</span>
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

    <!-- Project resources: full-width strip below the 3-column row -->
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

    <!-- FULL-WIDTH BOTTOM STRIP: Team contributions -->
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
  </div>
</template>
