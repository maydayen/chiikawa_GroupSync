<script setup>
import { formatDate, isDateOnly } from '../../utils/dateTime.js'
import { ref, reactive, computed, nextTick, watch } from 'vue'
import { useProjectStore } from '../../stores/project'
import { useProductivityPreferencesStore } from '../../stores/productivityPreferences'
import {
  classifyTaskStatus,
  computeRecommendedTargetDate,
  getActiveTargetDate,
  parseEffortHours
} from '../../utils/taskPlanning'
import AppSelect from '../../components/AppSelect.vue'
import { useGithubStore } from '../../stores/github'
import { useGdocsStore } from '../../stores/gdocs'
import { taskCodeFor } from '../../stores/githubAnalytics'
import Icon from '../../components/Icon.vue'

const s = useProjectStore()
const prodStore = useProductivityPreferencesStore()
const g = useGithubStore()
const gd = useGdocsStore()

const viewMode = ref('board')
const showForm = ref(false)
const editingId = ref(null)
const query = ref('')
const statusFilter = ref('All')
const ownerFilter = ref('All')
const sortBy = ref('due')
const draggedTaskId = ref(null)
const dragOverCol = ref(null)

// Inline quick-add inside column (supports title, owner, due date, priority, tags)
const inlineCol = ref(null)
const inlineTitle = ref('')
const inlineOwner = ref('You')
const inlineDue = ref(s.today)
const inlinePriority = ref('Medium')
const inlineTags = ref('')

// Top form state (for "+ New task" button & editing existing cards)
const title = ref('')
const owner = ref('You')
const due = ref(s.today)
const targetDate = ref('')
const estimatedHours = ref('')
const targetSuggestionNote = ref('')
const priority = ref('Medium')
const statusInput = ref('To do')
const tagInput = ref('')
const linkCommitSha = ref('')
const linkPrNumber = ref('')
const linkBranch = ref('')

const editingEvidence = computed(() =>
  editingId.value !== null ? g.taskEvidenceById[editingId.value] || null : null
)

function taskEvidence(task) {
  return g.taskEvidenceById[task.id] || null
}

function docsEvidence(task) {
  return gd.taskEvidenceById[task.id] || null
}

function getTaskCode(task) {
  return g.taskEvidenceById[task.id]?.taskCode || taskCodeFor(task)
}

function attachManualGithubLink() {
  if (editingId.value === null) return
  if (!linkCommitSha.value && !linkPrNumber.value && !linkBranch.value.trim()) return
  g.linkTaskManually(editingId.value, {
    commitSha: linkCommitSha.value,
    prNumber: linkPrNumber.value,
    branch: linkBranch.value.trim()
  })
  linkCommitSha.value = ''
  linkPrNumber.value = ''
  linkBranch.value = ''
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
      const matchesOwner = ownerFilter.value === 'All' || t.owner === ownerFilter.value
      const matchesQuery = t.title.toLowerCase().includes(query.value.toLowerCase())
      return matchesStatus && matchesOwner && matchesQuery
    })
    .sort((a, b) => {
      if (sortBy.value === 'priority') {
        return (priorityRank[a.priority] || 9) - (priorityRank[b.priority] || 9)
      }
      if (sortBy.value === 'tag') {
        // Group by first tag label, then keep due-date order inside each group.
        const tagA = (getTaskTags(a)[0]?.label || '').toLowerCase()
        const tagB = (getTaskTags(b)[0]?.label || '').toLowerCase()
        if (tagA !== tagB) return tagA.localeCompare(tagB)
        return a.due.localeCompare(b.due)
      }
      return a.due.localeCompare(b.due)
    })
})

const showCompletedGroup = ref(true)
const activeListTasks = computed(() => filteredTasks.value.filter((t) => t.status !== 'Done'))
const doneListTasks = computed(() => filteredTasks.value.filter((t) => t.status === 'Done'))

function tasksByStatus(status) {
  return filteredTasks.value.filter((t) => t.status === status)
}

function getMember(name) {
  return s.members.find((m) => m.name === name) || { name, initials: name.slice(0, 2).toUpperCase(), color: '#64748b' }
}

function getDueBadge(task) {
  const formatted = formatDate(task.due, {
    month: 'short',
    day: 'numeric'
  })

  if (task.status === 'Done') {
    return { text: `Done · ${formatted}`, bg: '#dcfce7', color: '#166534' }
  }
  if (isDateOnly(task.due) && task.due < s.today) {
    return { text: `Officially Overdue · ${formatted}`, bg: '#fee2e2', color: '#b91c1c' }
  }
  if (task.due === s.today) {
    return { text: `Deadline Today · ${formatted}`, bg: '#ffedd5', color: '#c2410c' }
  }
  return { text: `Deadline ${formatted}`, bg: '#e0f2fe', color: '#0369a1' }
}

function getTaskPlanStatus(task) {
  return classifyTaskStatus(task, {
    today: s.today,
    maxDailyWorkloadHours: prodStore.prefs.maxDailyWorkloadHours
  })
}

function getTargetBadge(task) {
  const activeTarget = getActiveTargetDate(task)
  if (!activeTarget || task.status === 'Done') return null
  const plan = getTaskPlanStatus(task)
  const formatted = formatDate(activeTarget, { month: 'short', day: 'numeric' })
  if (plan.status === 'Target Missed') {
    return { text: `Target Missed · ${formatted}`, bg: '#fef3c7', color: '#92400e', title: plan.reason }
  }
  if (plan.status === 'Replanning Required') {
    return { text: `Replan Needed · ${formatted}`, bg: '#fee2e2', color: '#991b1b', title: plan.reason }
  }
  if (plan.status === 'Replanned') {
    return { text: `Replanned · ${formatted}`, bg: '#ede9fe', color: '#5b21b6', title: plan.reason }
  }
  if (plan.status === 'Target Approaching') {
    return { text: `Target Soon · ${formatted}`, bg: '#ffedd5', color: '#9a3412', title: plan.reason }
  }
  return { text: `Target ${formatted}`, bg: '#eef2ff', color: '#3730a3', title: plan.reason }
}

function getEffortLabel(task) {
  const hrs = parseEffortHours(task.estimatedHours ?? task.effort, null)
  return hrs !== null ? `${hrs}h` : ''
}

function suggestFormTargetDate() {
  targetSuggestionNote.value = ''
  if (!isDateOnly(due.value)) {
    targetSuggestionNote.value = 'Select an official deadline first.'
    return
  }
  const rec = computeRecommendedTargetDate({
    officialDeadline: due.value,
    prefs: prodStore.prefs,
    today: s.today,
    estimatedHours: parseEffortHours(estimatedHours.value, 2)
  })
  targetDate.value = rec.targetDate || ''
  targetSuggestionNote.value = rec.schedulingRisk
    ? `Risk: ${rec.schedulingRisk}`
    : `Suggested using ${prodStore.workingStyleMeta.label} (~${rec.bufferHoursApplied}h buffer before official deadline).`
}

function getTaskTags(task) {
  if (task.tags && task.tags.length) return task.tags.map(t => ({ ...t, bg: 'rgba(241, 245, 249, 0.8)', color: '#475569' }))
  const lower = task.title.toLowerCase()
  const muted = { bg: 'rgba(241, 245, 249, 0.8)', color: '#475569' }
  if (lower.includes('design') || lower.includes('wireframe') || lower.includes('palette')) {
    return [{ label: 'Design', ...muted }]
  }
  if (lower.includes('survey') || lower.includes('research') || lower.includes('collect') || lower.includes('testing')) {
    return [{ label: 'Research', ...muted }]
  }
  if (lower.includes('report') || lower.includes('proposal') || lower.includes('outline') || lower.includes('rubric')) {
    return [{ label: 'Report', ...muted }]
  }
  return [{ label: 'Project', ...muted }]
}

function priorityColor(p) {
  if (p === 'High') return '#EA4335'
  if (p === 'Medium') return '#B45309'
  return '#4285F4'
}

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

function parseTags(raw) {
  return raw
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((label) => ({ label, bg: '#f3e8ff', color: '#6b21a8' }))
}

// Drag & Drop with visual drop-zone highlight
function onDragStart(task) {
  draggedTaskId.value = task.id
}

function onDragEnd() {
  draggedTaskId.value = null
  dragOverCol.value = null
}

function onDragEnterColumn(colId) {
  if (draggedTaskId.value !== null) {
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
  if (draggedTaskId.value === null) return
  if (s.updateTask) {
    s.updateTask(draggedTaskId.value, { status: newStatus })
  } else {
    const target = s.projectTasks.find((t) => t.id === draggedTaskId.value)
    if (target) target.status = newStatus
  }
  draggedTaskId.value = null
}

// Inline column add with full fields (title, owner, due date, priority, tags)
function startInlineAdd(colId) {
  inlineCol.value = colId
  inlineTitle.value = ''
  inlineOwner.value = 'You'
  inlineDue.value = s.today
  inlinePriority.value = 'Medium'
  inlineTags.value = ''
  nextTick(() => {
    const form = document.querySelector(`.cu-column .cu-inline-form input.cu-inline-input`)
    if (form) {
      form.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      form.focus()
    }
  })
}

function submitInlineAdd(colId) {
  if (!inlineTitle.value.trim()) {
    inlineCol.value = null
    return
  }
  const parsedTags = parseTags(inlineTags.value)
  s.addTask({
    title: inlineTitle.value.trim(),
    owner: inlineOwner.value,
    due: inlineDue.value || s.today,
    priority: inlinePriority.value,
    status: colId,
    ...(parsedTags.length ? { tags: parsedTags } : {})
  })
  inlineCol.value = null
}

// Full Create / Edit Form
function openCreate(defaultStatus = 'To do') {
  editingId.value = null
  title.value = ''
  owner.value = 'You'
  due.value = s.today
  targetDate.value = ''
  estimatedHours.value = ''
  targetSuggestionNote.value = ''
  priority.value = 'Medium'
  statusInput.value = defaultStatus
  tagInput.value = ''
  showForm.value = true
}

function openEdit(task) {
  editingId.value = task.id
  title.value = task.title
  owner.value = task.owner
  due.value = task.due
  targetDate.value = getActiveTargetDate(task)
  const hrs = parseEffortHours(task.estimatedHours ?? task.effort, null)
  estimatedHours.value = hrs !== null ? String(hrs) : ''
  targetSuggestionNote.value = ''
  priority.value = task.priority
  statusInput.value = task.status
  tagInput.value = task.tags?.map((tg) => tg.label).join(', ') || ''
  showForm.value = true
}

function saveTask() {
  if (!title.value.trim()) return
  const parsedTags = parseTags(tagInput.value)
  const est = parseEffortHours(estimatedHours.value, null)
  const cleanTarget = isDateOnly(targetDate.value) ? targetDate.value : ''

  const payload = {
    title: title.value.trim(),
    owner: owner.value,
    due: due.value,
    priority: priority.value,
    status: statusInput.value,
    ...(cleanTarget ? { targetDate: cleanTarget } : {}),
    ...(est !== null ? { estimatedHours: est, effort: `${est}h` } : {}),
    ...(parsedTags.length ? { tags: parsedTags } : {})
  }

  if (editingId.value !== null) {
    if (s.updateTask) {
      s.updateTask(editingId.value, payload)
    } else {
      const target = s.projectTasks.find((t) => t.id === editingId.value)
      if (target) Object.assign(target, payload)
    }
  } else {
    s.addTask(payload)
  }

  resetForm()
}

function removeTask(task) {
  if (s.deleteTask) {
    s.deleteTask(task.id)
  } else {
    const idx = s.projectTasks.indexOf(task)
    if (idx > -1) s.projectTasks.splice(idx, 1)
  }
}

function resetForm() {
  title.value = ''
  targetDate.value = ''
  estimatedHours.value = ''
  targetSuggestionNote.value = ''
  editingId.value = null
  linkCommitSha.value = ''
  linkPrNumber.value = ''
  linkBranch.value = ''
  showForm.value = false
}

// ===== Phase 3: Adaptive Replanning & Recovery Review =====
const tasksNeedingReplan = computed(() =>
  s.projectTasks.filter((t) => {
    if (t.status === 'Done') return false
    const st = getTaskPlanStatus(t).status
    return st === 'Target Missed' || st === 'Replanning Required' || st === 'Officially Overdue'
  })
)

const activeReplan = computed(() => s.activeReplanProposal)
const replanSelectedIds = reactive({})
const replanCustomTargets = reactive({})
const replanAcceptReassign = reactive({})
const applyingReplan = ref(false)

watch(activeReplan, (prop) => {
  for (const k of Object.keys(replanSelectedIds)) delete replanSelectedIds[k]
  for (const k of Object.keys(replanCustomTargets)) delete replanCustomTargets[k]
  for (const k of Object.keys(replanAcceptReassign)) delete replanAcceptReassign[k]
  if (!prop?.changes) return
  for (const ch of prop.changes) {
    replanSelectedIds[ch.taskId] = true
    replanCustomTargets[ch.taskId] = ch.revisedTargetDate || ''
    replanAcceptReassign[ch.taskId] = Boolean(ch.redistributed)
  }
}, { immediate: true })

async function triggerReplanAssessment() {
  await s.assessAndSuggestReplan({ force: true })
}

async function confirmApplyReplan() {
  if (!activeReplan.value || applyingReplan.value) return
  applyingReplan.value = true
  try {
    const acceptedTaskIds = Object.entries(replanSelectedIds)
      .filter(([, checked]) => checked)
      .map(([id]) => id)
    await s.applyReplanProposal({
      acceptedTaskIds,
      customTargets: { ...replanCustomTargets },
      acceptRedistributions: { ...replanAcceptReassign }
    })
  } finally {
    applyingReplan.value = false
  }
}
</script>

<template>
  <div class="tasks-board-wrapper">
    <div class="page-heading" style="margin-bottom: 14px;">
      <div>
        <p class="eyebrow">CLEAR OWNERSHIP. SHARED PROGRESS.</p>
        <h1>Tasks &amp; contributions</h1>
        <div class="group-switcher-bar">
          <span class="group-switcher-label">Active group:</span>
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

      <button class="button primary new-task-cta" @click="showForm ? resetForm() : openCreate('To do')">
        <Icon :name="showForm ? 'X' : 'Plus'" :size="18" />
        {{ showForm ? 'Close' : 'New task' }}
      </button>
    </div>

    <div class="cu-search-bar">
      <Icon name="Search" :size="16" />
      <input v-model="query" placeholder="Search tasks..." aria-label="Search tasks" />
      <button v-if="query" type="button" class="clear-btn" @click="query = ''">×</button>
    </div>

    <div class="cu-subbar">
      <div class="cu-views">
        <button type="button" class="cu-view-tab" :class="{ active: viewMode === 'board' }" @click="viewMode = 'board'">
          <Icon name="LayoutGrid" :size="15" />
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
      </div>

      <div class="cu-actions">
        <AppSelect v-model="ownerFilter" aria-label="Filter by owner" compact :options="[{ value: 'All', label: 'Filter: All owners' }, { value: 'You', label: 'Owner: You (Me)' }, ...s.members.map((m) => ({ value: m.name, label: 'Owner: ' + m.name }))]" />

        <AppSelect v-model="sortBy" aria-label="Sort tasks" compact :options="[{ value: 'due', label: 'Sort: Due date' }, { value: 'priority', label: 'Sort: Priority' }, { value: 'tag', label: 'Sort: Tag' }]" />

        <button
          type="button"
          class="cu-pill-btn cu-me-toggle"
          :class="{ active: ownerFilter === 'You' }"
          @click="ownerFilter = ownerFilter === 'You' ? 'All' : 'You'"
        >
          Me
        </button>

        <button class="button primary cu-new-task-inline" @click="showForm ? resetForm() : openCreate('To do')">
          <Icon :name="showForm ? 'X' : 'Plus'" :size="15" />
          {{ showForm ? 'Close' : 'New task' }}
        </button>
      </div>
    </div>

    <form v-if="showForm" class="panel form-grid" style="margin-bottom: 18px;" @submit.prevent="saveTask">
      <h2 class="span-all">{{ editingId !== null ? 'Edit task' : 'Create a task' }}</h2>
      <label class="span-all">
        Task name
        <input v-model="title" required maxlength="160" placeholder="What needs to get done?" />
      </label>
      <label>
        Owner
        <AppSelect v-model="owner" label="Owner" :options="s.members.map((m) => ({ value: m.name, label: m.name }))" fullWidth />
      </label>
      <label>
        Status
        <AppSelect v-model="statusInput" label="Status" :options="[{ value: 'To do', label: 'To Do' }, { value: 'In progress', label: 'In Progress' }, { value: 'Review', label: 'Review' }, { value: 'Done', label: 'Complete' }]" fullWidth />
      </label>
      <label>
        Priority
        <AppSelect v-model="priority" label="Priority" :options="['Low', 'Medium', 'High']" fullWidth />
      </label>
      <label>
        Official deadline
        <input type="date" v-model="due" required />
      </label>
      <label>
        AI / personal target date (optional)
        <div class="cu-target-input-row">
          <input type="date" v-model="targetDate" :max="due || undefined" />
          <button type="button" class="button secondary cu-suggest-target-btn" @click="suggestFormTargetDate">
            Suggest
          </button>
        </div>
        <small v-if="targetSuggestionNote" class="muted">{{ targetSuggestionNote }}</small>
      </label>
      <label>
        Estimated effort (hours, optional)
        <input v-model="estimatedHours" type="number" min="0.5" max="200" step="0.5" placeholder="e.g. 3" />
      </label>
      <label class="span-all">
        Tags (comma-separated, optional)
        <input v-model="tagInput" placeholder="e.g. Design, Research, Report" />
      </label>
      <div v-if="editingId !== null" class="span-all cu-github-edit-box">
        <div class="cu-github-edit-head">
          <strong><Icon name="GitBranch" :size="14" /> GitHub Evidence ({{ getTaskCode({ id: editingId }) }})</strong>
          <RouterLink to="/assistant?tab=github" class="text-link">Open GitHub tracker</RouterLink>
        </div>
        <div v-if="editingEvidence?.hasEvidence" class="cu-github-evidence-detail">
          <div v-if="editingEvidence.branches.length"><strong>Branch:</strong> <code>{{ editingEvidence.branches.join(', ') }}</code></div>
          <div v-if="editingEvidence.commits.length">
            <strong>Commits:</strong> {{ editingEvidence.commits.map(c => c.message.split('\n')[0]).join(' · ') }}
          </div>
          <div v-if="editingEvidence.pullRequests.length">
            <strong>Pull Requests:</strong>
            <span v-for="pr in editingEvidence.pullRequests" :key="pr.number" class="cu-gh-badge">
              PR #{{ pr.number }} ({{ pr.status }})
            </span>
          </div>
          <div v-if="editingEvidence.filesModified.length">
            <strong>Files modified:</strong> <code>{{ editingEvidence.filesModified.join(', ') }}</code>
          </div>
        </div>
        <p v-else class="muted" style="margin: 6px 0;">
          No automatic GitHub match yet. Include <code>{{ getTaskCode({ id: editingId }) }}</code> in a commit or branch name, or link manually below:
        </p>
        <div v-if="g.current.repository" class="cu-github-manual-row">
          <select v-model="linkCommitSha" aria-label="Link commit">
            <option value="">Select commit…</option>
            <option v-for="c in g.current.commits" :key="c.sha" :value="c.sha">{{ c.sha.slice(0, 7) }} · {{ c.message.slice(0, 42) }}</option>
          </select>
          <select v-model="linkPrNumber" aria-label="Link pull request">
            <option value="">Select PR…</option>
            <option v-for="pr in g.current.pullRequests" :key="pr.number" :value="pr.number">#{{ pr.number }} · {{ pr.title.slice(0, 42) }}</option>
          </select>
          <input v-model="linkBranch" type="text" placeholder="Branch name…" />
          <button type="button" class="button secondary" @click="attachManualGithubLink">Link</button>
        </div>
        <small class="muted">GitHub activity records evidence only — tasks are only marked Complete when confirmed by a team member.</small>
      </div>
      <div class="form-actions">
        <button type="button" class="button secondary" @click="resetForm">Cancel</button>
        <button class="button primary">{{ editingId !== null ? 'Save changes' : 'Add task' }}</button>
      </div>
    </form>

    <div
      v-if="tasksNeedingReplan.length && !activeReplan"
      class="cu-replan-strip"
      role="status"
    >
      <div class="cu-replan-strip-copy">
        <Icon name="Sparkles" :size="15" />
        <span>
          <strong>{{ tasksNeedingReplan.length }} {{ tasksNeedingReplan.length === 1 ? 'task needs' : 'tasks need' }} recovery review.</strong>
          Syncy can propose revised targets and alternative working sessions without changing official deadlines.
        </span>
      </div>
      <button
        type="button"
        class="button secondary cu-replan-btn"
        :disabled="s.replanLoading"
        @click="triggerReplanAssessment"
      >
        {{ s.replanLoading ? 'Assessing…' : 'Assess recovery plan' }}
      </button>
    </div>

    <section v-if="activeReplan" class="panel cu-replan-panel" aria-label="Adaptive replanning proposal">
      <header class="cu-replan-head">
        <div>
          <span class="cu-replan-eyebrow">
            {{ activeReplan.feasible ? 'ADAPTIVE RECOVERY PLAN' : 'DEADLINE CAPACITY RISK' }}
          </span>
          <h2>{{ activeReplan.summary }}</h2>
        </div>
        <button type="button" class="icon-button" aria-label="Dismiss recovery proposal" @click="s.dismissReplanProposal()">
          <Icon name="X" :size="16" />
        </button>
      </header>

      <ul v-if="activeReplan.priorityAdvice?.length" class="cu-replan-advice">
        <li v-for="(line, idx) in activeReplan.priorityAdvice" :key="idx">{{ line }}</li>
      </ul>

      <div class="cu-replan-list">
        <div v-for="ch in activeReplan.changes" :key="ch.taskId" class="cu-replan-item">
          <label class="cu-replan-check">
            <input v-model="replanSelectedIds[ch.taskId]" type="checkbox" />
            <div class="cu-replan-item-body">
              <div class="cu-replan-item-top">
                <strong>{{ ch.title }}</strong>
                <span class="cu-tag cu-replan-deadline-pill">
                  Official deadline: {{ ch.officialDeadline ? formatDate(ch.officialDeadline, { month: 'short', day: 'numeric' }) : 'TBD' }}
                </span>
              </div>
              <p class="cu-replan-reason">{{ ch.explanation }}</p>
              <div class="cu-replan-controls">
                <label class="cu-replan-date-field">
                  <span>Revised target</span>
                  <input
                    v-model="replanCustomTargets[ch.taskId]"
                    type="date"
                    :max="ch.officialDeadline || undefined"
                  />
                </label>
                <span v-if="ch.previousTargetDate" class="cu-replan-prev">
                  Previous target: {{ formatDate(ch.previousTargetDate, { month: 'short', day: 'numeric' }) }}
                </span>
                <label v-if="ch.redistributed" class="cu-replan-reassign">
                  <input v-model="replanAcceptReassign[ch.taskId]" type="checkbox" />
                  <span>Reassign {{ ch.currentOwner }} → {{ ch.suggestedOwner }}</span>
                </label>
              </div>
              <div v-if="ch.suggestedSessions?.length" class="cu-replan-sessions">
                <span v-for="(sess, sIdx) in ch.suggestedSessions.slice(0, 3)" :key="sIdx" class="cu-replan-session-chip">
                  {{ formatDate(sess.date, { weekday: 'short', day: 'numeric', month: 'short' }) }} · {{ sess.start }}–{{ sess.end }}
                </span>
              </div>
            </div>
          </label>
        </div>
      </div>

      <footer class="cu-replan-actions">
        <button type="button" class="button secondary" :disabled="applyingReplan" @click="s.dismissReplanProposal()">
          Dismiss
        </button>
        <button type="button" class="button primary" :disabled="applyingReplan" @click="confirmApplyReplan">
          {{ applyingReplan ? 'Applying…' : 'Approve & apply recovery plan' }}
        </button>
      </footer>
    </section>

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
          <button type="button" class="cu-col-add" :title="`Add task to ${col.label}`" @click="startInlineAdd(col.id)">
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
            @dragstart="onDragStart(t)"
            @dragend="onDragEnd"
          >
            <div class="cu-card-top">
              <span class="cu-priority" :style="{ color: priorityColor(t.priority) }">
                <Icon name="Flag" :size="13" />
                {{ t.priority }}
              </span>
              <div class="cu-card-menu">
                <button type="button" title="Edit task" @click="openEdit(t)">Edit</button>
                <button type="button" title="Delete task" class="danger" @click="removeTask(t)">×</button>
              </div>
            </div>

            <h3 class="cu-card-title" :class="{ done: t.status === 'Done' }">
              <span class="cu-task-code">{{ getTaskCode(t) }}</span>
              {{ t.title }}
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

            <div class="cu-tags">
              <span
                class="cu-tag cu-due-pill"
                :style="{ background: getDueBadge(t).bg, color: getDueBadge(t).color }"
              >
                <Icon name="Calendar" :size="12" />
                {{ getDueBadge(t).text }}
              </span>

              <span
                v-if="getTargetBadge(t)"
                class="cu-tag cu-target-pill"
                :style="{ background: getTargetBadge(t).bg, color: getTargetBadge(t).color }"
                :title="getTargetBadge(t).title"
              >
                <Icon name="Clock" :size="12" />
                {{ getTargetBadge(t).text }}
              </span>

              <span v-if="getEffortLabel(t)" class="cu-tag cu-effort-pill">
                {{ getEffortLabel(t) }}
              </span>

              <span
                v-for="tag in getTaskTags(t)"
                :key="tag.label"
                class="cu-tag"
                :style="{ background: tag.bg, color: tag.color }"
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
            </div>
          </article>

          <!-- Rich Inline Task Card Creator -->
          <div v-if="inlineCol === col.id" class="cu-card cu-inline-form" @keyup.esc="inlineCol = null">
            <input
              v-model="inlineTitle"
              class="cu-inline-input"
              placeholder="Task name..."
              @keyup.enter="submitInlineAdd(col.id)"
              autofocus
            />

            <div class="cu-inline-grid">
              <label class="cu-inline-field">
                <span>Due date</span>
                <input type="date" v-model="inlineDue" class="cu-inline-control" />
              </label>

              <label class="cu-inline-field">
                <span>Priority</span>
                <select v-model="inlinePriority" class="cu-inline-control">
                  <option>Low</option>
                  <option>Medium</option>
                  <option>High</option>
                </select>
              </label>
            </div>

            <div class="cu-inline-grid">
              <label class="cu-inline-field">
                <span>Owner</span>
                <select v-model="inlineOwner" class="cu-inline-control">
                  <option v-for="m in s.members" :key="m.name" :value="m.name">{{ m.name }}</option>
                </select>
              </label>

              <label class="cu-inline-field">
                <span>Tags</span>
                <input
                  v-model="inlineTags"
                  class="cu-inline-control"
                  placeholder="Design, Report"
                  @keyup.enter="submitInlineAdd(col.id)"
                />
              </label>
            </div>

            <div class="cu-inline-actions">
              <button type="button" class="button secondary" style="padding: 4px 10px; font-size: 12px;" @click="inlineCol = null">Cancel</button>
              <button type="button" class="button primary" style="padding: 4px 12px; font-size: 12px;" @click="submitInlineAdd(col.id)">Add</button>
            </div>
          </div>

          <button v-else type="button" class="cu-add-card-btn" @click="startInlineAdd(col.id)">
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
          <tr v-for="t in activeListTasks" :key="t.id" class="cu-list-row" :class="statusPillClass(t.status)">
            <td>
              <strong>
                <span class="cu-task-code">{{ getTaskCode(t) }}</span>
                {{ t.title }}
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
                  :style="{ background: tag.bg, color: tag.color }"
                >
                  {{ tag.label }}
                </span>
              </div>
            </td>
            <td>
              <div class="cu-deadline-stack">
                <span class="cu-tag cu-due-pill" :style="{ background: getDueBadge(t).bg, color: getDueBadge(t).color }">
                  {{ getDueBadge(t).text }}
                </span>
                <span
                  v-if="getTargetBadge(t)"
                  class="cu-tag cu-target-pill"
                  :style="{ background: getTargetBadge(t).bg, color: getTargetBadge(t).color }"
                  :title="getTargetBadge(t).title"
                >
                  {{ getTargetBadge(t).text }}
                </span>
              </div>
            </td>
            <td>
              <span class="cu-priority" :style="{ color: priorityColor(t.priority) }">
                <i class="cu-priority-dot" :style="{ background: priorityColor(t.priority) }" aria-hidden="true"></i> {{ t.priority }}
              </span>
            </td>
            <td style="position: relative;">
              <span class="cu-status-pill" :class="statusPillClass(t.status)">{{ statusLabel(t.status) }}</span>
              <select v-model="t.status" class="status-select" :aria-label="`Status for ${t.title}`">
                <option value="To do">To Do</option>
                <option value="In progress">In Progress</option>
                <option value="Review">Review</option>
                <option value="Done">Complete</option>
              </select>
            </td>
            <td>
              <div class="cu-row-actions">
                <button type="button" class="cu-row-btn" @click="openEdit(t)">Edit</button>
                <button type="button" class="cu-row-btn danger" @click="removeTask(t)">Delete</button>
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
          <tr v-for="t in (showCompletedGroup ? doneListTasks : [])" :key="'done-'+t.id" class="cu-list-row cu-row-done" :class="statusPillClass(t.status)">
            <td>
              <strong style="text-decoration: line-through; opacity: 0.65;">
                <span class="cu-task-code">{{ getTaskCode(t) }}</span>
                {{ t.title }}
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
                  :style="{ background: tag.bg, color: tag.color }"
                >
                  {{ tag.label }}
                </span>
              </div>
            </td>
            <td>
              <div class="cu-deadline-stack">
                <span class="cu-tag cu-due-pill" :style="{ background: getDueBadge(t).bg, color: getDueBadge(t).color }">
                  {{ getDueBadge(t).text }}
                </span>
                <span
                  v-if="getTargetBadge(t)"
                  class="cu-tag cu-target-pill"
                  :style="{ background: getTargetBadge(t).bg, color: getTargetBadge(t).color }"
                  :title="getTargetBadge(t).title"
                >
                  {{ getTargetBadge(t).text }}
                </span>
              </div>
            </td>
            <td>
              <span class="cu-priority" :style="{ color: priorityColor(t.priority) }">
                <i class="cu-priority-dot" :style="{ background: priorityColor(t.priority) }" aria-hidden="true"></i> {{ t.priority }}
              </span>
            </td>
            <td style="position: relative;">
              <span class="cu-status-pill" :class="statusPillClass(t.status)">{{ statusLabel(t.status) }}</span>
              <select v-model="t.status" class="status-select" :aria-label="`Status for ${t.title}`">
                <option value="To do">To Do</option>
                <option value="In progress">In Progress</option>
                <option value="Review">Review</option>
                <option value="Done">Complete</option>
              </select>
            </td>
            <td>
              <div class="cu-row-actions">
                <button type="button" class="cu-row-btn" @click="openEdit(t)">Edit</button>
                <button type="button" class="cu-row-btn danger" @click="removeTask(t)">Delete</button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </section>
  </div>
</template>

<style scoped>
.tasks-board-wrapper { display: flex; flex-direction: column; gap: 12px; background: linear-gradient(135deg, rgba(238, 242, 255, 0.35), rgba(250, 245, 255, 0.2), rgba(248, 250, 252, 0.4)); border-radius: 20px; padding: 16px; margin: -16px; }
.new-task-cta { background: #25316d; border-color: #25316d; box-shadow: 0 4px 12px rgba(37, 49, 109, 0.25); transition: background 0.15s ease, box-shadow 0.15s ease; }
.new-task-cta:hover { background: #1e2859; box-shadow: 0 6px 16px rgba(37, 49, 109, 0.3); }

/* List view polish — floating pastel card rows in a glass container */
.tasks-board-wrapper .table-wrap { background: rgba(255, 255, 255, 0.85); border: 1px solid rgba(199, 210, 240, 0.8); border-radius: 16px; box-shadow: 0 8px 30px rgba(37, 49, 109, 0.04); overflow: hidden; }
.tasks-board-wrapper .table-wrap table { border-collapse: separate; border-spacing: 0 10px; }
.cu-list-head { background: linear-gradient(180deg, rgba(224, 231, 255, 0.6), rgba(250, 245, 255, 0.35) 60%, rgba(255, 255, 255, 0.8)); }
.cu-list-head th { color: #25316d; font-weight: 600; font-size: 12.5px; letter-spacing: 0.02em; padding-top: 14px; padding-bottom: 14px; padding-left: 20px; }
.cu-list-head th:first-child { padding-left: 24px; }
.cu-list-row { border-collapse: separate; }
.cu-list-row td { border-top: none; padding-top: 14px; padding-bottom: 14px; }
.cu-list-row td:first-child { border-radius: 12px 0 0 12px; padding-left: 20px; }
.cu-list-row td:last-child { border-radius: 0 12px 12px 0; padding-right: 20px; }
.cu-list-row + .cu-list-row { margin-top: 0; }
.cu-list-row td strong { font-size: 15px; font-weight: 500; }
.cu-list-row.pill-todo { background: linear-gradient(90deg, rgba(255, 228, 230, 0.7), rgba(255, 255, 255, 0.9) 55%); }
.cu-list-row.pill-progress { background: linear-gradient(90deg, rgba(224, 231, 255, 0.7), rgba(255, 255, 255, 0.9) 55%); }
.cu-list-row.pill-review { background: linear-gradient(90deg, rgba(254, 243, 199, 0.65), rgba(255, 255, 255, 0.9) 55%); }
.cu-list-row.pill-done { background: linear-gradient(90deg, rgba(209, 250, 229, 0.5), rgba(255, 255, 255, 0.92) 55%); opacity: 0.85; }
.cu-list-row { transition: box-shadow 0.15s ease, transform 0.15s ease; box-shadow: 0 2px 8px rgba(37, 49, 109, 0.03); }
.cu-list-row:hover { box-shadow: 0 6px 16px rgba(37, 49, 109, 0.08); transform: translateY(-1px); background-color: rgba(255, 255, 255, 0.55); }
.cu-list-row.cu-row-done { opacity: 0.85; }
.cu-owner-cell { display: inline-flex; align-items: center; gap: 8px; }
.cu-owner-cell .avatar { width: 26px; height: 26px; border-radius: 50%; display: inline-grid; place-items: center; color: #fff; font-size: 11px; font-weight: 600; flex-shrink: 0; box-shadow: 0 1px 4px rgba(37, 49, 109, 0.15); }
.cu-priority { display: inline-flex; align-items: center; gap: 7px; font-weight: 600; }
.cu-priority-dot { width: 8px; height: 8px; border-radius: 999px; display: inline-block; box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.65); }
.cu-status-pill { display: inline-flex; align-items: center; border-radius: 999px; padding: 5px 13px; font-size: 12.5px; font-weight: 600; }
.cu-status-pill.pill-done { background: #ecfdf5; color: #047857; }
.cu-status-pill.pill-review { background: #fffbeb; color: #b45309; }
.cu-status-pill.pill-progress { background: #eef2ff; color: #4338ca; }
.cu-status-pill.pill-todo { background: #fff1f2; color: #be123c; }
.status-select { opacity: 0; width: 1px; position: absolute; border: 0; padding: 0; pointer-events: auto; }
.cu-completed-divider td { padding-top: 18px; padding-bottom: 8px; border-top: none; background: transparent; box-shadow: none; }
.cu-completed-divider td:first-child { padding-left: 24px; }
.cu-completed-divider:hover { box-shadow: none; transform: none; }
.cu-completed-toggle { display: inline-flex; align-items: center; gap: 6px; border: none; background: transparent; color: #64748b; font-size: 13px; font-weight: 600; cursor: pointer; padding: 4px 2px; }
.cu-completed-toggle:hover { color: #25316d; }
.cu-row-actions { display: flex; gap: 6px; opacity: 0; transition: opacity 0.15s ease; }
.cu-list-row:hover .cu-row-actions { opacity: 1; }
.cu-row-btn { border: 1px solid rgba(203, 213, 225, 0.8); background: #ffffff; color: #374151; font-size: 12.5px; padding: 4px 10px; border-radius: 8px; cursor: pointer; transition: all 0.15s ease; }
.cu-row-btn:hover { background: rgba(238, 241, 251, 0.3); border-color: #b9c2e2; color: #25316d; }
.cu-row-btn.danger:hover { color: #b91c1c; border-color: #fecaca; background: #fef2f2; }
.cu-search-bar { display: flex; align-items: center; gap: 10px; background: rgba(255, 255, 255, 0.85); border: 1px solid rgba(226, 232, 240, 0.7); border-radius: 999px; padding: 9px 16px; color: #6b7280; box-shadow: 0 1px 3px rgba(37, 49, 109, 0.04); }
.cu-search-bar input { border: none; background: transparent; width: 100%; font-size: 14px; color: #1f2937; outline: none; }
.clear-btn { border: none; background: transparent; font-size: 18px; color: #6b7280; cursor: pointer; }
.cu-subbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; margin: 14px 0; border-bottom: 1px solid rgba(226, 232, 240, 0.6); padding-bottom: 10px; }
.cu-views { display: flex; align-items: center; gap: 6px; background: rgba(241, 245, 249, 0.6); border: 1px solid rgba(226, 232, 240, 0.6); border-radius: 999px; padding: 3px; }
.cu-view-tab { display: inline-flex; align-items: center; gap: 6px; background: transparent; border: none; border-radius: 999px; padding: 6px 14px; font-size: 13.5px; font-weight: 500; color: #6b7280; text-decoration: none; cursor: pointer; transition: all 0.15s ease; }
.cu-view-tab:hover { color: #25316d; }
.cu-view-tab.active { background: #ffffff; color: #25316d; border-bottom: none; font-weight: 600; box-shadow: 0 1px 3px rgba(37, 49, 109, 0.12); }
.cu-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: nowrap; }
.cu-actions .app-select { width: auto; flex: 0 0 auto; }
.cu-actions .as-trigger { width: auto; display: inline-flex; align-items: center; height: 34px; min-height: 34px; padding: 0 12px; border-radius: 10px; font-size: 13px; white-space: nowrap; }
.cu-me-toggle { height: 34px; padding: 0 12px; border-radius: 10px; font-size: 13px; white-space: nowrap; }
.cu-new-task-inline { min-height: 34px; height: 34px; padding: 0 12px; border-radius: 10px; font-size: 13px; white-space: nowrap; }
.cu-new-task-inline:hover { transform: none; }
.cu-pill-select, .cu-pill-btn { display: inline-flex; align-items: center; gap: 6px; background: #ffffff; border: 1px solid rgba(226, 232, 240, 0.8); border-radius: 999px; padding: 7px 14px; font-size: 13px; color: #374151; cursor: pointer; transition: all 0.15s ease; box-shadow: 0 1px 2px rgba(37, 49, 109, 0.04); }
.cu-pill-select:hover, .cu-pill-btn:hover { border-color: #c7d0e8; }
.cu-pill-btn.active { background: #eef1fb; border-color: #b9c2e2; color: #25316d; font-weight: 600; }
.cu-board { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 16px; align-items: start; padding-bottom: 12px; }

/* Column & Drop-Zone Highlight — soft containers, sharp text (no compositing filters) */
.cu-column {
  background: rgba(255, 255, 255, 0.6);
  border: 1px solid rgba(226, 232, 240, 0.6);
  border-radius: 16px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  transition: background-color 0.16s ease, border-color 0.16s ease;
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
.cu-card { background: linear-gradient(180deg, #f7f8fe 0%, #ffffff 40%); border: 1px solid rgba(224, 231, 255, 0.9); border-radius: 16px; padding: 12px; box-shadow: 0 2px 6px rgba(37, 49, 109, 0.06); cursor: grab; transition: box-shadow 0.2s ease, opacity 0.12s ease; }
.cu-card:hover { box-shadow: 0 6px 20px rgba(37, 49, 109, 0.09); }
.cu-card:active { cursor: grabbing; }
.cu-card.is-dragging { opacity: 0.9; box-shadow: 0 6px 14px rgba(15, 23, 42, 0.14); }
.cu-drop-slot { min-height: 76px; border-radius: 12px; background: rgba(241, 245, 249, 0.8); border: 1px dashed #cbd5e1; }
.cu-card-top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 3px; }
.cu-priority { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 600; }
.cu-card-menu { display: flex; gap: 6px; opacity: 0; transition: opacity 0.15s ease; }
.cu-card:hover .cu-card-menu { opacity: 1; }
.cu-card-menu button { border: none; background: #f1f5f9; color: #475569; font-size: 11px; padding: 2px 6px; border-radius: 4px; cursor: pointer; }
.cu-card-menu button.danger:hover { background: #fee2e2; color: #b91c1c; }
.cu-card-title { font-size: 14px; font-weight: 600; color: #0f172a; line-height: 1.35; margin: 0 0 12px; }
.cu-card-title.done { text-decoration: line-through; color: #64748b; }
.cu-tags { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
.cu-tag { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 500; padding: 5px 12px; border-radius: 999px; background: rgba(241, 245, 249, 0.8); color: #475569; border: 1px solid rgba(226, 232, 240, 0.7); }
.cu-due-pill { font-weight: 700; }
.cu-target-pill { font-weight: 600; }
.cu-effort-pill { font-weight: 600; font-size: 11px; }
.cu-deadline-stack { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
.cu-target-input-row { display: flex; gap: 6px; align-items: center; }
.cu-target-input-row input { flex: 1; min-width: 0; }
.cu-suggest-target-btn { padding: 8px 11px; font-size: 12px; white-space: nowrap; }

/* Phase 3: Compact Adaptive Replanning Strip & Review Panel */
.cu-replan-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 11px 14px;
  margin-bottom: 14px;
  border-radius: 12px;
  border: 1px solid #fde68a;
  background: #fffbeb;
  color: #78350f;
  font-size: 12.5px;
}
.cu-replan-strip-copy { display: flex; align-items: center; gap: 8px; flex: 1; min-width: 220px; }
.cu-replan-btn { padding: 6px 12px; font-size: 12px; white-space: nowrap; }
.cu-replan-panel { margin-bottom: 16px; display: grid; gap: 12px; border: 1px solid #c7d2fe; background: #f8faff; }
.cu-replan-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.cu-replan-eyebrow { display: inline-block; font-size: 10.5px; font-weight: 700; letter-spacing: 0.08em; color: #3730a3; margin-bottom: 4px; }
.cu-replan-head h2 { margin: 0; font-size: 14.5px; color: #172650; line-height: 1.4; }
.cu-replan-advice { margin: 0; padding-left: 18px; font-size: 12.5px; color: #475569; display: grid; gap: 4px; }
.cu-replan-list { display: grid; gap: 10px; }
.cu-replan-item { padding: 11px 13px; border-radius: 10px; background: #ffffff; border: 1px solid #e2e8f0; }
.cu-replan-check { display: flex; align-items: flex-start; gap: 10px; cursor: pointer; }
.cu-replan-check > input { margin-top: 3px; accent-color: #25316d; }
.cu-replan-item-body { flex: 1; min-width: 0; display: grid; gap: 6px; }
.cu-replan-item-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.cu-replan-deadline-pill { font-size: 11px; padding: 2px 8px; background: #e0f2fe; color: #0369a1; }
.cu-replan-reason { margin: 0; font-size: 12px; line-height: 1.45; color: #475569; }
.cu-replan-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; font-size: 12px; }
.cu-replan-date-field { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; color: #334155; }
.cu-replan-date-field input { padding: 4px 8px; border: 1px solid #cbd5e1; border-radius: 7px; font-size: 12px; }
.cu-replan-prev { font-size: 11.5px; color: #64748b; }
.cu-replan-reassign { display: inline-flex; align-items: center; gap: 5px; font-weight: 600; color: #7c3aed; }
.cu-replan-sessions { display: flex; flex-wrap: wrap; gap: 6px; }
.cu-replan-session-chip { font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: #eef2ff; color: #3730a3; }
.cu-replan-actions { display: flex; justify-content: flex-end; gap: 8px; }
.cu-card-footer { display: flex; align-items: center; justify-content: space-between; padding-top: 10px; margin-top: 4px; border-top: 1px solid #eef2f6; }
.cu-assignee { display: flex; align-items: center; gap: 7px; }
.cu-avatar { width: 24px; height: 24px; border-radius: 50%; color: #ffffff; font-size: 10px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; }
.cu-owner-name { font-size: 12px; font-weight: 500; color: #475569; }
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
.group-switcher-pill { appearance: none; border: 1px solid rgba(203, 213, 225, 0.8); background: #ffffff; color: #2b3438; border-radius: 999px; padding: 6px 14px; font-size: 12px; font-weight: 500; line-height: 1.2; cursor: pointer; transition: all 0.15s ease; box-shadow: 0 1px 2px rgba(37, 49, 109, 0.04); }
.group-switcher-pill:hover { background: #f5f6fb; border-color: #b9c2e2; }
.group-switcher-pill.active { background: #25316d; color: #ffffff; border-color: #25316d; font-weight: 600; box-shadow: 0 3px 10px rgba(37, 49, 109, 0.25); }
.cu-task-code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; font-weight: 600; color: #475569; background: #f1f5f9; padding: 1px 5px; border-radius: 4px; margin-right: 5px; }
.cu-gh-evidence-strip { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 10px; }
.cu-gh-badge { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; font-weight: 600; padding: 2px 7px; border-radius: 5px; background: #eef3f8; color: #334e6f; }
.cu-gh-badge.pr { background: #e8f1ff; color: #2259a2; }
.cu-github-edit-box { border: 1px solid #dce5ee; border-radius: 9px; padding: 14px; background: #f8fafd; display: grid; gap: 8px; font-size: 12px; }
.cu-github-edit-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.cu-github-evidence-detail { display: grid; gap: 5px; }
.cu-github-manual-row { display: grid; grid-template-columns: 1fr 1fr 1fr auto; gap: 8px; }
@media (max-width: 760px) { .cu-github-manual-row { grid-template-columns: 1fr; } }
</style>