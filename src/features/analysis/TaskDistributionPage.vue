<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useProjectStore } from '../../stores/project'
import { useCalendarStore } from '../../stores/calendar'
import { useGithubStore } from '../../stores/github'
import { useGdocsStore } from '../../stores/gdocs'
import { taskCodeFor } from '../../stores/githubAnalytics'
import { analyzeDocumentForTasks, refineTasksInConversation } from '../../services/ilmuService'
import { effortHours, planTaskEvents } from '../../stores/planner.js'
import { suggestMissingAllocations, memberWorkloadSummary, dailyTimeBlocks, hasValidAllocation, prettyTime, clashesWithEvents } from '../../stores/allocation.js'
import Icon from '../../components/Icon.vue'
import Otter from '../../components/Otter.vue'
import '../analysis/analysis.css'

const s = useProjectStore()
const calendar = useCalendarStore()
const g = useGithubStore()
const gd = useGdocsStore()
const router = useRouter()
const route = useRoute()

const hasDocument = computed(() => Boolean(s.contributionDoc.fileName || s.contributionDoc.content.trim()))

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
const loading = ref(false)
const errorMessage = ref('')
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
  s.teamWithInvites.map(m => ({
    ...m,
    count: s.distributedTasks.filter(t => t.owner === m.name).length
  }))
)

function effortPointsFor(task) {
  return effortHours(task?.effort)
}

const projectCalendarEvents = computed(() => calendar.events.filter((e) => e.project === s.selected))
const workloadSummary = computed(() => memberWorkloadSummary(s.distributedTasks, s.teamWithInvites))
const dailyBlocks = computed(() => dailyTimeBlocks(s.distributedTasks))
const totalAllocatedHours = computed(() => workloadSummary.value.list.reduce((sum, m) => sum + m.hours, 0))
function taskClashes(task) {
  return clashesWithEvents(task, projectCalendarEvents.value)
}
function slotLabel(task) {
  if (!hasValidAllocation(task)) return ''
  return prettyTime(task.allocatedStart) + ' - ' + prettyTime(task.allocatedEnd)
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
        const pts = assigned.reduce((sum, t) => sum + effortPointsFor(t), 0)
        return { member: m.name, previousPoints: 0, assignedPoints: pts, newTotalPoints: pts, fairnessNote: pts ? 'Balanced locally from assigned effort points.' : 'No tasks assigned yet.' }
      })
}

async function runInitialAnalysis() {
  if (loading.value) return
  const requestProject = s.selected
  loading.value = true
  errorMessage.value = ''
  await nextTick()

  try {
    const result = await analyzeDocumentForTasks({
      documentText: s.contributionDoc.content,
      fileName: s.contributionDoc.fileName,
      fileMimeType: s.contributionDoc.fileMimeType,
      fileBase64: s.contributionDoc.fileBase64,
      members: s.teamWithInvites,
      projectName: s.project.name,
      projectDue: s.project.due,
      today: s.today,
      calendarEvents: calendar.events.filter((e) => e.project === s.selected),
      workloadSnapshot: workloadSnapshot()
    })
    if (s.selected !== requestProject) return
    if (!Array.isArray(result?.tasks) || !result.tasks.length) throw new Error('No tasks were generated. Please retry or add more project details.')
    suggestMissingAllocations(result.tasks, calendar.events.filter((e) => e.project === s.selected))
    applyFairness(result)
    s.analysisMessages.push({
      id: 'a-init-' + Date.now(),
      role: 'assistant',
      text: `${result.summary || `Generated ${result.tasks.length} tasks across your team.`}\n\nTell me here what information should be modified (assignee, priority, due date, effort, or splitting a task).`
    })
    await scrollChatToBottom()
  } catch (err) {
    errorMessage.value = err?.message || 'Failed to analyze document with ILMU AI.'
  } finally {
    loading.value = false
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
  loading.value = true
  errorMessage.value = ''
  await scrollChatToBottom()
  try {
    const result = await refineTasksInConversation({
      message: text,
      currentTasks: s.distributedTasks,
      members: s.teamWithInvites,
      previousInteractionId: s.analysisInteractionId,
      history: s.analysisMessages.slice(0, -1),
      projectName: s.project.name,
      today: s.today,
      calendarEvents: calendar.events.filter((e) => e.project === s.selected),
      workloadSnapshot: workloadSnapshot()
    })
    if (s.selected !== requestProject) return
    const changeLines = []
    if (Array.isArray(result?.tasks) && result.tasks.length) {
      suggestMissingAllocations(result.tasks, calendar.events.filter((e) => e.project === s.selected))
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
  } catch (err) {
    errorMessage.value = err?.message || 'Failed to update tasks with ILMU AI.'
  } finally {
    loading.value = false
    activePrompt.value = ''
    await scrollChatToBottom()
  }
}
function backToSetup() {
  router.push('/setup')
}

function backToProgress() {
  stage.value = 'board'
  if (route.query.stage) router.replace('/distribution')
  window.scrollTo({ top: 0 })
}

async function saveToProject() {
  await s.applyDistributedTasksToProject()
  s.setOverviewStage('dashboard')
  if (s.project) s.project.onboarded = true
  stage.value = 'board'
  if (route.query.stage) router.replace('/distribution')
  window.scrollTo({ top: 0 })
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
    due: t.due || s.today,
    priority: t.priority || 'Medium',
    effort: t.effort || '2h'
  }))
  // Re-run the planner so AI work blocks exist on the schedule for these tasks
  // (blocks are in-memory and would otherwise vanish after a reload)
  const planned = planTaskEvents({
    tasks: s.distributedTasks,
    projectId: s.selected,
    events: calendar.events.filter((e) => e.project === s.selected && !e.id.startsWith('ai-task-')),
    today: s.today
  })
  calendar.addPlannedTaskEvents({ project: s.selected, events: planned })
}

watch(
  () => [s.selected, s.projectTasks.length],
  () => {
    if (!hasDocument.value) hydrateDistributedFromProject()
  }
)

watch(
  () => [stage.value, s.selected, s.projectTasks.length],
  async () => {
    if (stage.value !== 'board' || !s.projectTasks.length) return
    // Top up blocks only for actionable tasks (not Done, assigned to someone)
    // that have no scheduled AI block yet, so newly added tasks get a time
    // period while Done/Unassigned tasks stay off the calendar.
    const schedulable = new Set(schedulableTasks().map((t) => String(t.id)))
    const missing = s.projectTasks.filter(
      (t) => schedulable.has(String(t.id)) &&
        !calendar.getLinkedEventId(s.selected, t.id) &&
        !calendar.events.some((e) => e.project === s.selected && e.sourceTaskId === String(t.id))
    )
    // Also drop blocks that no longer belong to an actionable task
    // (task completed, unassigned, or deleted).
    const staleBlocks = calendar.events.filter(
      (e) => e.project === s.selected &&
        isAiTaskBlock(e) &&
        e.sourceTaskId &&
        !schedulable.has(String(e.sourceTaskId))
    )
    if (staleBlocks.length) {
      for (const e of staleBlocks) await calendar.remove(e.id)
    }
    if (!missing.length) return
    const planned = planTaskEvents({
      tasks: missing,
      projectId: s.selected,
      events: calendar.events.filter((e) => e.project === s.selected && !isAiTaskBlock(e)),
      today: s.today
    })
    calendar.addPlannedTaskEvents({ project: s.selected, events: planned }, { append: true })
  },
  { immediate: true }
)

onMounted(() => {
  if (stage.value === 'analysis' && !s.distributedTasks.length && hasDocument.value) {
    runInitialAnalysis()
  } else if (!hasDocument.value) {
    hydrateDistributedFromProject()
  }

  // Deep-link from the dashboard's New task / Add task buttons: open the To Do
  // column's inline creator with the title focused, then clear the flag.
  if (route.query.newTask === '1') {
    stage.value = 'board'
    startInlineAdd('To do')
    router.replace({ path: '/distribution' })
    return
  }

  // Deep-link from the dashboard's task rows / deadline card: open the inline
  // editor directly on the referenced task.
  if (route.query.editTask) {
    stage.value = 'board'
    hydrateDistributedFromProject()
    const target = s.distributedTasks.find((t) => String(t.id) === String(route.query.editTask))
      || s.projectTasks.find((t) => String(t.id) === String(route.query.editTask))
    if (target) {
      startEdit(target)
    }
    router.replace({ path: '/distribution' })
  }
})

/* ===== Tasks board (copied from TasksPage) ===== */
const viewMode = ref('board')
const query = ref('')
const statusFilter = ref('All')
const ownerFilter = ref('All')
const onlyMe = ref(false)
const sortBy = ref('due')
const draggedTaskId = ref(null)
const dragOverCol = ref(null)

// Inline quick-add inside column
const inlineCol = ref(null)
const inlineTitle = ref('')
const inlineOwner = ref('You')
const inlineDue = ref('2026-12-04')
const inlinePriority = ref('Medium')
const inlineTags = ref('')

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
  return s.teamWithInvites.find((m) => m.name === name) || { name, initials: name.slice(0, 2).toUpperCase(), color: '#64748b' }
}

function getDueBadge(task) {
  const formatted = new Date(task.due + 'T00:00:00').toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric'
  })

  if (task.status === 'Done') {
    return { text: `Done · ${formatted}`, bg: '#dcfce7', color: '#166534' }
  }
  if (task.due < s.today) {
    return { text: `Overdue · ${formatted}`, bg: '#fee2e2', color: '#b91c1c' }
  }
  if (task.due === s.today) {
    return { text: `Due Today · ${formatted}`, bg: '#ffedd5', color: '#c2410c' }
  }
  return { text: `Due ${formatted}`, bg: '#e0f2fe', color: '#0369a1' }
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
  const blocks = calendar.events
    .filter((e) => {
      if (linkedId || e.sourceTaskId === String(task.id)) return e.id === linkedId || e.sourceTaskId === String(task.id)
      if (!isAiTaskBlock(e)) return false
      return String(e.title || '').trim().toLowerCase() === String(task.title || '').trim().toLowerCase()
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start))
  if (!blocks.length) return ''
  const first = blocks[0]
  const count = new Set(blocks.map((b) => b.id)).size
  if (count === 1) return `${first.start} – ${first.end}`
  return `${first.start} +${count - 1} more`
}

/* Due badge with the AI-assigned time period appended right after the date.
   Prefers the AI planner calendar blocks, falls back to the task's allocated slot. */
function dueBadgeWithTime(task) {
  const badge = getDueBadge(task)
  const time = scheduledTimeFor(task) || slotLabel(task)
  if (!time) return badge
  return { ...badge, text: `${badge.text} · ${time}` }
}

function getTaskTags(task) {
  if (task.tags && task.tags.length) return task.tags
  const lower = task.title.toLowerCase()
  if (lower.includes('design') || lower.includes('wireframe') || lower.includes('palette')) {
    return [{ label: 'Design', bg: '#fef3c7', color: '#92400e' }]
  }
  if (lower.includes('survey') || lower.includes('research') || lower.includes('collect') || lower.includes('testing')) {
    return [{ label: 'Research', bg: '#f3e8ff', color: '#6b21a8' }]
  }
  if (lower.includes('report') || lower.includes('proposal') || lower.includes('outline') || lower.includes('rubric')) {
    return [{ label: 'Report', bg: '#f1f5f9', color: '#334155' }]
  }
  return [{ label: 'Project', bg: '#f1f5f9', color: '#334155' }]
}

function priorityColor(p) {
  if (p === 'High') return '#EA4335'
  if (p === 'Medium') return '#B45309'
  return '#64748b'
}

function parseTags(raw) {
  return raw
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((label) => ({ label, bg: '#f3e8ff', color: '#6b21a8' }))
}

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

function startInlineAdd(colId) {
  inlineCol.value = colId
  inlineTitle.value = ''
  inlineOwner.value = 'You'
  inlineDue.value = s.today || '2026-12-04'
  inlinePriority.value = 'Medium'
  inlineTags.value = ''
  // Put the cursor in the title field immediately so the user can type.
  nextTick(() => {
    document.querySelector('.cu-inline-form .cu-inline-input')?.focus()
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
    due: inlineDue.value || s.today || '2026-12-04',
    priority: inlinePriority.value,
    status: colId,
    ...(parsedTags.length ? { tags: parsedTags } : {})
  })
  inlineCol.value = null
}

function openCreate(defaultStatus = 'To do') {
  editingTaskId.value = null
  inlineCol.value = defaultStatus
  inlineTitle.value = ''
  inlineOwner.value = 'You'
  inlineDue.value = s.today || '2026-12-04'
  inlinePriority.value = 'Medium'
  inlineTags.value = ''
}

function startEdit(task) {
  inlineCol.value = null
  editingTaskId.value = task.id
  editDraft.value = {
    title: task.title,
    owner: task.owner,
    due: task.due,
    priority: task.priority,
    tags: task.tags?.map((tg) => tg.label).join(', ') || ''
  }
}

function cancelEdit() {
  editingTaskId.value = null
}

async function saveEdit() {
  const id = editingTaskId.value
  if (id === null) return
  const draft = editDraft.value
  const trimmedTitle = draft.title.trim()
  if (!trimmedTitle) return
  const parsedTags = parseTags(draft.tags)
  const payload = {
    title: trimmedTitle,
    owner: draft.owner,
    due: draft.due,
    priority: draft.priority,
    ...(parsedTags.length ? { tags: parsedTags } : {})
  }
  await s.updateTask(id, payload)
  editingTaskId.value = null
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
  inlineCol.value = null
  editingTaskId.value = null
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
              @click="saveToProject"
            >
              <Icon name="CheckCircle2" :size="15" />
              Save to overview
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
                :disabled="loading"
                title="Re-analyze document"
                @click="runInitialAnalysis"
              >
                <Icon name="RotateCcw" :size="14" />
                Re-analyze
              </button>
            </header>

            <div v-if="loading" class="analysis-error" role="status">
              <span>Analyzing document and updating task distribution…</span>
            </div>
            <div v-if="errorMessage" class="analysis-error" role="alert">
              <span>{{ errorMessage }}</span>
              <button type="button" class="text-link" @click="runInitialAnalysis">Retry</button>
            </div>

            <div v-if="s.analysisSummary" class="analysis-summary-note">
              <Icon name="Sparkles" :size="14" />
              <span>{{ s.analysisSummary }}</span>
            </div>

            <div class="analysis-workload" aria-label="Team workload distribution">
              <div v-for="member in memberLoad" :key="member.name" class="workload-pill">
                <span class="avatar" :style="{ background: member.color }">{{ member.initials }}</span>
                <span>{{ member.name }}</span>
                <strong>{{ member.count }}</strong>
              </div>
            </div>

            <div class="analysis-quick-prompts" aria-label="Quick AI actions">
              <button
                v-for="q in quickPrompts"
                :key="q"
                type="button"
                :class="{ active: activePrompt === q }"
                :disabled="loading || !s.distributedTasks.length"
                @click="runRefine(q)"
              >
                {{ q }}
              </button>
            </div>

            <div class="analysis-task-list">
              <div v-if="!s.distributedTasks.length && !loading" class="analysis-tasks-empty">
                <p>Tasks generated by ILMU AI will appear here. You can also add tasks manually.</p>
                <button v-if="hasDocument" type="button" class="button primary" @click="runInitialAnalysis">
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
                  />
                  <button
                    type="button"
                    class="icon-button dist-delete-btn"
                    aria-label="Delete task"
                    @click="s.removeDistributedTask(task.id)"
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
                />

                <div class="dist-alloc-row" :class="{ clash: taskClashes(task) }">
                  <Icon name="Clock" :size="13" />
                  <template v-if="hasValidAllocation(task)">
                    <span class="dist-alloc-label">{{ slotLabel(task) }}</span>
                    <span v-if="taskClashes(task)" class="dist-alloc-warning">clashes with schedule</span>
                  </template>
                  <span v-else class="dist-alloc-label muted">No time slot — save will auto-schedule</span>
                </div>

                <div class="dist-task-meta">
                  <label>
                    <span>Assignee</span>
                    <select v-model="task.owner" :aria-label="`Assignee for task ${index + 1}`">
                      <option v-for="m in s.teamWithInvites" :key="m.email || m.name" :value="m.name">{{ m.name }}</option>
                    </select>
                  </label>

                  <label>
                    <span>Priority</span>
                    <select v-model="task.priority" :aria-label="`Priority for task ${index + 1}`">
                      <option value="High">High</option>
                      <option value="Medium">Medium</option>
                      <option value="Low">Low</option>
                    </select>
                  </label>

                  <label>
                    <span>Due date</span>
                    <input v-model="task.due" type="date" :aria-label="`Due date for task ${index + 1}`" />
                  </label>

                  <label>
                    <span>Effort</span>
                    <input
                      v-model="task.effort"
                      type="text"
                      class="dist-effort-input"
                      placeholder="2h"
                      :aria-label="`Effort for task ${index + 1}`"
                    />
                  </label>

                  <label>
                    <span>Allocated start</span>
                    <input v-model="task.allocatedStart" type="time" :aria-label="`Allocated start for task ${index + 1}`" />
                  </label>

                  <label>
                    <span>Allocated end</span>
                    <input v-model="task.allocatedEnd" type="time" :aria-label="`Allocated end for task ${index + 1}`" />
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
                <p class="side-sub">{{ totalAllocatedHours }}h allocated across {{ s.distributedTasks.length }} tasks</p>
                <div v-for="m in workloadSummary.list" :key="m.name" class="side-workload-row">
                  <div class="side-workload-head">
                    <span class="avatar" :style="{ background: m.color }">{{ m.name.slice(0, 2).toUpperCase() }}</span>
                    <span class="side-workload-name">{{ m.name }}</span>
                    <strong>{{ m.hours }}h · {{ m.taskCount }} {{ m.taskCount === 1 ? 'task' : 'tasks' }}</strong>
                  </div>
                  <div class="side-bar-track">
                    <div class="side-bar-fill" :style="{ width: Math.round((m.hours / workloadSummary.maxHours) * 100) + '%', background: m.color }"></div>
                  </div>
                </div>
              </section>

              <section class="side-card" aria-label="Daily time-block preview">
                <h3>Daily time blocks</h3>
                <p class="side-sub">AI-allocated windows per day</p>
                <div v-for="day in dailyBlocks" :key="day.date" class="side-day">
                  <div class="side-day-date">
                    {{ new Date(day.date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) }}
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
                · {{ totalAllocatedHours }}h scheduled
              </span>
              <button type="button" class="button primary side-save" :disabled="loading || !s.distributedTasks.length" @click="saveToProject">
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
          <select v-model="ownerFilter" :disabled="onlyMe" class="cu-pill-select" aria-label="Filter by owner">
            <option value="All">Filter: All owners</option>
            <option v-for="m in s.teamWithInvites" :key="m.email || m.name" :value="m.name">Owner: {{ m.name }}</option>
          </select>

          <select v-model="sortBy" class="cu-pill-select" aria-label="Sort tasks">
            <option value="due">Sort: Due date</option>
            <option value="priority">Sort: Priority</option>
            <option value="tag">Sort: Tag</option>
          </select>

          <button type="button" class="cu-pill-btn" :class="{ active: onlyMe }" @click="onlyMe = !onlyMe">
            <Icon name="User" :size="14" />
            Me
          </button>

          <button type="button" class="button primary new-task-cta" @click="openCreate('To do')">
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
              :class="{ 'is-dragging': draggedTaskId === t.id, 'is-editing': editingTaskId === t.id }"
              draggable="true"
              @dragstart="onDragStart(t)"
              @dragend="onDragEnd"
              @click="editingTaskId !== t.id && startEdit(t)"
            >
              <template v-if="editingTaskId === t.id">
                <div class="cu-card-edit" @click.stop>
                  <input
                    v-model="editDraft.title"
                    class="cu-inline-input"
                    maxlength="160"
                    placeholder="Task name"
                    :aria-label="`Title for ${t.title}`"
                    @keyup.enter="saveEdit"
                    @keyup.esc="cancelEdit"
                  />

                  <div class="cu-inline-grid">
                    <label class="cu-inline-field">
                      <span>Priority</span>
                      <select v-model="editDraft.priority" class="cu-inline-control">
                        <option>Low</option>
                        <option>Medium</option>
                        <option>High</option>
                      </select>
                    </label>

                    <label class="cu-inline-field">
                      <span>Due date</span>
                      <input type="date" v-model="editDraft.due" class="cu-inline-control" />
                    </label>
                  </div>

                  <div class="cu-inline-grid">
                    <label class="cu-inline-field">
                      <span>Assignee</span>
                      <select v-model="editDraft.owner" class="cu-inline-control">
                        <option v-for="m in s.teamWithInvites" :key="m.email || m.name" :value="m.name">{{ m.name }}</option>
                      </select>
                    </label>

                    <label class="cu-inline-field">
                      <span>Tag</span>
                      <input
                        v-model="editDraft.tags"
                        class="cu-inline-control"
                        placeholder="Design, Report"
                        @keyup.enter="saveEdit"
                        @keyup.esc="cancelEdit"
                      />
                    </label>
                  </div>

                  <div class="cu-inline-actions">
                    <button type="button" class="cu-row-btn danger" @click="removeTask(t)">Delete</button>
                    <span class="cu-inline-spacer"></span>
                    <button type="button" class="button secondary" style="padding: 4px 10px; font-size: 12px;" @click="cancelEdit">Cancel</button>
                    <button type="button" class="button primary" style="padding: 4px 12px; font-size: 12px;" @click="saveEdit">Save</button>
                  </div>
                </div>
              </template>
              <template v-else>
              <div class="cu-card-top">
                <span class="cu-priority" :style="{ color: priorityColor(t.priority) }">
                  <Icon name="Flag" :size="13" />
                  {{ t.priority }}
                </span>
                <div class="cu-card-menu">
                  <button type="button" title="Edit task" @click.stop="startEdit(t)">Edit</button>
                  <button type="button" title="Delete task" class="danger" @click.stop="removeTask(t)">×</button>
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
                  :style="{ background: dueBadgeWithTime(t).bg, color: dueBadgeWithTime(t).color }"
                >
                  <Icon name="Calendar" :size="12" />
                  {{ dueBadgeWithTime(t).text }}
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
              </template>
            </article>

            <!-- Rich Inline Task Card Creator -->
            <div v-if="inlineCol === col.id" class="cu-card cu-inline-form" @keyup.esc="inlineCol = null">
              <input
                v-model="inlineTitle"
                class="cu-inline-input"
                placeholder="Task name..."
                @keyup.enter="submitInlineAdd(col.id)"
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
                    <option v-for="m in s.teamWithInvites" :key="m.email || m.name" :value="m.name">{{ m.name }}</option>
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
                <span class="cu-tag cu-due-pill" :style="{ background: dueBadgeWithTime(t).bg, color: dueBadgeWithTime(t).color }">
                  {{ dueBadgeWithTime(t).text }}
                </span>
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
                  <button type="button" class="cu-row-btn" @click="viewMode = 'board'; startEdit(t)">Edit</button>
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
                <span class="cu-tag cu-due-pill" :style="{ background: dueBadgeWithTime(t).bg, color: dueBadgeWithTime(t).color }">
                  {{ dueBadgeWithTime(t).text }}
                </span>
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
                  <button type="button" class="cu-row-btn" @click="viewMode = 'board'; startEdit(t)">Edit</button>
                  <button type="button" class="cu-row-btn danger" @click="removeTask(t)">Delete</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </section>
    </template>
  </div>
</template>

<style scoped>
.tasks-board-wrapper { display: flex; flex-direction: column; gap: 12px; }
.compact-heading { margin-bottom: 0; }
.compact-heading-row { display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap; }
.compact-heading-row h1 { margin: 0; }
.compact-heading-row .group-switcher-bar { margin-top: 0; }
.new-task-cta { background: #25316d; border-color: #25316d; box-shadow: 0 4px 12px rgba(37, 49, 109, 0.25); transition: background 0.15s ease, box-shadow 0.15s ease; white-space: nowrap; }
.new-task-cta:hover { background: #1e2859; box-shadow: 0 6px 16px rgba(37, 49, 109, 0.3); }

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
.distribution-grid .analysis-tasks { width: 100%; margin: 0; }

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
.cu-subbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; border-bottom: 1px solid #e5e7eb; padding-bottom: 10px; }
.cu-views { display: flex; align-items: center; gap: 18px; }
.cu-view-tab { display: inline-flex; align-items: center; gap: 6px; background: transparent; border: none; border-bottom: 2px solid transparent; padding: 6px 2px 10px; margin-bottom: -11px; font-size: 14px; font-weight: 500; color: #6b7280; text-decoration: none; cursor: pointer; }
.cu-view-tab.active { color: #4f46e5; border-bottom-color: #4f46e5; font-weight: 600; }
.cu-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.cu-pill-select, .cu-pill-btn { display: inline-flex; align-items: center; gap: 6px; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 6px 11px; font-size: 13px; color: #374151; cursor: pointer; }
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
.cu-card { background: linear-gradient(180deg, #f7f8fe 0%, #ffffff 40%); border: 1px solid rgba(224, 231, 255, 0.9); border-radius: 16px; padding: 12px; box-shadow: 0 2px 6px rgba(37, 49, 109, 0.06); cursor: grab; transition: transform 0.12s ease, box-shadow 0.12s ease, opacity 0.12s ease; }
.cu-card:hover { box-shadow: 0 4px 10px rgba(15, 23, 42, 0.08); transform: translateY(-1px); }
.cu-card:active { cursor: grabbing; }
.cu-card.is-dragging { opacity: 0.9; box-shadow: 0 6px 14px rgba(15, 23, 42, 0.14); transform: scale(1.01); }
.cu-card.is-editing { cursor: default; border-color: #4285F4; box-shadow: 0 6px 18px rgba(66, 133, 244, 0.18); }
/* Compact inline editor inside a card — must fit the ~230px column width */
.cu-card-edit { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.cu-card-edit .cu-inline-grid { grid-template-columns: 1fr 1fr; gap: 6px; }
.cu-inline-spacer { flex: 1; }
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
.cu-tag { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 600; padding: 3px 9px; border-radius: 6px; }
.cu-due-pill { font-weight: 700; }
.cu-time-pill { display: inline-flex; align-items: center; gap: 4px; font-weight: 600; background: #EEF1F8; color: #434CE6; }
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
.group-switcher-pill { appearance: none; border: 1px solid #d5dcdf; background: #ffffff; color: #2b3438; border-radius: 6px; padding: 6px 12px; font-size: 12px; font-weight: 500; line-height: 1.2; cursor: pointer; transition: all 0.15s ease; }
.group-switcher-pill:hover { background: #f3f6f7; border-color: #b8c2c7; }
.group-switcher-pill.active { background: #2b3438; color: #ffffff; border-color: #2b3438; font-weight: 600; }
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
