<script setup>
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useProjectStore } from '../../stores/project'
import { useCalendarStore } from '../../stores/calendar'
import { shiftDay, weekStart, parseDay, minutes, layoutEvents } from '../meetings/calendar'
import Icon from '../../components/Icon.vue'
import Otter from '../../components/Otter.vue'
import './overview.css'

const s = useProjectStore()
const calendar = useCalendarStore()
const router = useRouter()

const selected = ref(s.today)
const category = ref('all')
const taskFilter = ref('upcoming')
const weekExpanded = ref(true)

// Onboarding (restored from ContributionTracking): document & team setup stages.
const docFileName = ref(s.contributionDoc.fileName)
const docFileSize = ref(s.contributionDoc.fileSize)
const docFileMimeType = ref(s.contributionDoc.fileMimeType)
const docFileBase64 = ref(s.contributionDoc.fileBase64)
const docContent = ref(s.contributionDoc.content)
const teamSize = ref(s.teamSize)
const isDragging = ref(false)
const fileLoading = ref(false), setupError = ref('')
const projectName = ref(s.project.name)
const fileInput = ref(null)

const previewMembers = computed(() => Array.from({ length: teamSize.value }, (_, i) => {
  const base = [
    { name: 'You', initials: 'YL', color: '#5c79a4' },
    { name: 'Amelia', initials: 'AT', color: '#9a85b6' },
    { name: 'Marcus', initials: 'ML', color: '#629a91' },
    { name: 'Sarah', initials: 'SK', color: '#c69a5c' }
  ]
  const colors = ['#7c8ea6', '#947e9e', '#6a8f7b', '#b58863', '#5f8596', '#8f7b72', '#7185a8', '#a68378']
  if (i < base.length) return base[i]
  const num = i + 1
  return { name: `Member ${num}`, initials: `M${num}`, color: colors[(i - base.length) % colors.length] }
}))

const hasDocument = computed(() => Boolean(s.contributionDoc.fileName || s.contributionDoc.content.trim()))

function formatBytes(bytes) {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function handleFile(file) {
  if (!file) return
  if(file.size > 3 * 1024 * 1024){ setupError.value='Please choose a file smaller than 3 MB.'; return }
  setupError.value=''; fileLoading.value=true
  docFileName.value = file.name
  docFileSize.value = file.size
  docFileMimeType.value = file.type || (/\.(pdf)$/i.test(file.name) ? 'application/pdf' : '')
  docFileBase64.value = ''
  if (/\.(txt|md|csv|json)$/i.test(file.name) || file.type.startsWith('text/')) {
    const reader = new FileReader()
    reader.onerror = () => { fileLoading.value=false; setupError.value='Unable to read the file. Please try again.' }
    reader.onload = () => {
      fileLoading.value=false
      if (typeof reader.result === 'string' && !docContent.value.trim()) docContent.value = reader.result.slice(0, 18000)
    }
    reader.readAsText(file)
  } else {
    const reader = new FileReader()
    reader.onerror = () => { fileLoading.value=false; setupError.value='Unable to read the file. Please try again.' }
    reader.onload = () => {
      fileLoading.value=false
      if (typeof reader.result === 'string') {
        const comma = reader.result.indexOf(',')
        docFileBase64.value = comma !== -1 ? reader.result.slice(comma + 1) : reader.result
      }
    }
    reader.readAsDataURL(file)
  }
}

function onFileChange(event) {
  const file = event.target.files?.[0]
  if (file) handleFile(file)
}

function onDrop(event) {
  isDragging.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) handleFile(file)
}

function clearFile() {
  docFileName.value = ''
  docFileSize.value = 0
  docFileMimeType.value = ''
  docFileBase64.value = ''
  if (fileInput.value) fileInput.value.value = ''
}

function adjustTeam(delta) {
  teamSize.value = Math.max(1, Math.min(12, teamSize.value + delta))
}

function openSetup() {
  docFileName.value = s.contributionDoc.fileName
  docFileSize.value = s.contributionDoc.fileSize
  docFileMimeType.value = s.contributionDoc.fileMimeType
  docFileBase64.value = s.contributionDoc.fileBase64
  docContent.value = s.contributionDoc.content
  teamSize.value = s.teamSize
  s.setOverviewStage('setup')
}

function submitSetup() {
  if(fileLoading.value)return
  if(!docContent.value.trim() && !docFileBase64.value){setupError.value='Upload requirements or describe your project first.';return}
  s.project.name=projectName.value.trim() || 'My project'
  s.saveContributionSetup({
    fileName: docFileName.value,
    fileSize: docFileSize.value,
    fileMimeType: docFileMimeType.value,
    fileBase64: docFileBase64.value,
    content: docContent.value,
    teamSize: teamSize.value
  })
  router.push('/analysis')
}

// Quick-add task state
const showQuickTask = ref(false)
const quickTitle = ref('')
const quickOwner = ref('You')
const quickDue = ref(s.today || '2026-12-04')
const quickPriority = ref('Medium')

const days = computed(() => Array.from({ length: 5 }, (_, i) => shiftDay(weekStart(selected.value), i)))
const labels = [
  { id: 'all', name: 'All' },
  { id: 'team', name: 'Meetings' },
  { id: 'focus', name: 'Focus' },
  { id: 'deadline', name: 'Milestones' }
]
const hours = Array.from({ length: 10 }, (_, i) => i + 8)

const events = computed(() => calendar.events.filter((e) => e.project === s.selected))
const dayAgenda = computed(() =>
  events.value.filter((e) => e.date === selected.value).sort((a, b) => a.start.localeCompare(b.start))
)
const upcoming = computed(() =>
  s.projectTasks
    .filter((t) => t.status !== 'Done' && (taskFilter.value !== 'overdue' || t.due < s.today))
    .sort((a, b) => a.due.localeCompare(b.due))
    .slice(0, 5)
)
const completed = computed(() => s.projectTasks.filter((t) => t.status === 'Done').length)
const budgetRatio = computed(() =>
  s.project.budget ? Math.max(0, Math.min(100, ((s.project.budget - s.spent) / s.project.budget) * 100)) : 0
)

function barColor(pct) {
  if (pct < 35) return '#EA4335'   // Low -> Google Red
  if (pct < 70) return '#FBBC05'   // Middle -> Google Yellow
  return '#34A853'                 // High -> Google Green
}

const range = computed(
  () => `${format(days.value[0], { month: 'short', day: 'numeric' })} – ${format(days.value[4], { month: 'short', day: 'numeric' })}`
)
const teamLoad = computed(() =>
  s.members.map((m) => ({
    ...m,
    assigned: s.projectTasks.filter((t) => t.owner === m.name).length,
    done: s.projectTasks.filter((t) => t.owner === m.name && t.status === 'Done').length
  }))
)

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

function addQuickTask() {
  if (!quickTitle.value.trim()) return
  s.addTask({
    title: quickTitle.value.trim(),
    owner: quickOwner.value,
    due: quickDue.value,
    priority: quickPriority.value
  })
  quickTitle.value = ''
  showQuickTask.value = false
  if (s.notify) s.notify('Task added to workspace.')
}

const statusClass = (t) =>
  t.status === 'Done'
    ? 'status-done'
    : t.status === 'Review'
      ? 'status-review'
      : t.status === 'In progress'
        ? 'status-progress'
        : 'status-todo'
</script>

<template>
  <div class="overview-page">
    <!-- Onboarding stage 2: upload requirements / describe the project, choose team size. -->
    <section v-if="!s.project.onboarded || s.overviewStage === 'setup'" class="overview-setup" aria-label="Document and team setup">
      <div class="overview-setup-card">
        <div class="overview-setup-top">
          <button type="button" class="overview-back-btn" @click="router.push('/')">
            <Icon name="ArrowLeft" :size="15" />Back
          </button>
          <span class="overview-setup-badge">{{ s.project.name }}</span>
        </div>

        <div class="overview-setup-header">
          <h1>Tell Syncy about your project</h1>
          <p>Upload or paste your assignment brief, then set how many people are in one team.</p>
        </div>

        <form class="overview-setup-form" @submit.prevent="submitSetup"><label class="setup-textarea-wrap">Project name<input v-model="projectName" required maxlength="80"></label><p v-if="setupError" role="alert">{{setupError}}</p>
          <div class="setup-section">
            <label class="setup-label">Project document</label>
            <div
              class="doc-dropzone"
              :class="{ dragging: isDragging, attached: Boolean(docFileName) }"
              @dragover.prevent="isDragging = true"
              @dragleave.prevent="isDragging = false"
              @drop.prevent="onDrop"
            >
              <input ref="fileInput" type="file" class="sr-only" accept=".txt,.md,.pdf,.doc,.docx,.csv,.json" @change="onFileChange" />
              <template v-if="!docFileName">
                <span class="doc-drop-icon"><Icon name="Upload" :size="20" /></span>
                <strong>Drop your document here or <button type="button" class="doc-browse-btn" @click="fileInput?.click()">browse file</button></strong>
                <small>Supports PDF, Word, Markdown, TXT, CSV, or JSON</small>
              </template>
              <div v-else class="doc-file-chip">
                <span class="doc-file-icon"><Icon name="FileText" :size="18" /></span>
                <div class="doc-file-meta">
                  <strong>{{ docFileName }}</strong>
                  <small v-if="docFileSize">{{ formatBytes(docFileSize) }}</small>
                </div>
                <button type="button" class="icon-button" aria-label="Remove document" @click="clearFile"><Icon name="X" :size="15" /></button>
              </div>
            </div>

            <label class="setup-textarea-wrap">
              <span>Or paste document content / notes</span>
              <textarea v-model="docContent" rows="4" placeholder="Paste your assignment brief, outline, or key requirements here…"></textarea>
            </label>
          </div>

          <div class="setup-section">
            <div class="team-size-header">
              <div>
                <label class="setup-label" for="team-size-input">How many people in one team?</label>
                <p class="setup-hint">Choose between 1 and 12 members for this workspace.</p>
              </div>
              <div class="team-stepper" role="group" aria-label="Team size">
                <button type="button" class="stepper-btn" :disabled="teamSize <= 1" aria-label="Decrease team size" @click="adjustTeam(-1)">
                  <Icon name="Minus" :size="14" />
                </button>
                <input id="team-size-input" v-model.number="teamSize" type="number" min="1" max="12" @change="adjustTeam(0)" />
                <button type="button" class="stepper-btn" :disabled="teamSize >= 12" aria-label="Increase team size" @click="adjustTeam(1)">
                  <Icon name="Plus" :size="14" />
                </button>
              </div>
            </div>

            <div class="team-presets" aria-label="Quick team size options">
              <button v-for="count in [2, 3, 4, 5, 6]" :key="count" type="button" :class="{ active: teamSize === count }" @click="teamSize = count">
                {{ count }} people
              </button>
            </div>

            <div class="team-preview">
              <div class="team-preview-avatars">
                <span v-for="member in previewMembers" :key="member.name" class="avatar" :style="{ background: member.color }" :title="member.name">{{ member.initials }}</span>
              </div>
              <span>{{ teamSize }} {{ teamSize === 1 ? 'person' : 'people' }} in this team</span>
            </div>
          </div>

          <div class="overview-setup-actions">
            <button type="button" class="button secondary" @click="router.push('/')">Back</button>
            <button type="submit" class="button primary" :disabled="fileLoading">
              Continue to analysis
              <Icon name="ArrowRight" :size="15" />
            </button>
          </div>
        </form>
      </div>
    </section>

    <template v-else>
    <div class="page-heading overview-heading">
      <div>
        <h1>Overview</h1>
        <p>{{ s.project.name }} <span>·</span> Let’s make a little progress.</p>
        <div style="display: flex; align-items: center; gap: 8px; margin-top: 10px; flex-wrap: wrap;">
          <span style="font-size: 12px; color: #7d878c;">Active group:</span>
          <button
            v-for="p in s.projects"
            :key="p.id"
            type="button"
            class="preview-today"
            :style="s.selected === p.id ? 'background: #2b3438; color: #fff; border-color: #2b3438; font-weight: 500;' : ''"
            @click="s.selected = p.id"
          >
            {{ p.name }}
          </button>
        </div>
      </div>
      <button class="button primary" @click="showQuickTask = !showQuickTask">
        <Icon :name="showQuickTask ? 'X' : 'Plus'" :size="15" />
        {{ showQuickTask ? 'Close' : 'New task' }}
      </button>
    </div>

    <div v-if="hasDocument" class="overview-doc-banner">
      <Icon name="FileText" :size="15" />
      <span>
        <strong>{{ s.contributionDoc.fileName || 'Project brief' }}</strong>
        <template v-if="s.contributionDoc.fileSize"> · {{ formatBytes(s.contributionDoc.fileSize) }}</template>
        <template v-else-if="s.contributionDoc.content"> · {{ s.contributionDoc.content.trim().slice(0, 80) }}{{ s.contributionDoc.content.trim().length > 80 ? '…' : '' }}</template>
        · {{ s.members.length }} {{ s.members.length === 1 ? 'person' : 'people' }} in team
      </span>
      <button type="button" class="text-link" @click="openSetup">Edit</button>
    </div>

    <form v-if="showQuickTask" class="panel form-grid" style="margin-bottom: 24px;" @submit.prevent="addQuickTask">
      <h2 class="span-all">Quick-add a task</h2>
      <label class="span-all">
        Task name
        <input v-model="quickTitle" required maxlength="160" placeholder="What needs to get done?" />
      </label>
      <label>
        Owner
        <select v-model="quickOwner">
          <option v-for="m in s.members" :key="m.name" :value="m.name">{{ m.name }}</option>
        </select>
      </label>
      <label>
        Due date
        <input type="date" v-model="quickDue" required />
      </label>
      <label>
        Priority
        <select v-model="quickPriority">
          <option>Low</option>
          <option>Medium</option>
          <option>High</option>
        </select>
      </label>
      <div class="form-actions">
        <button type="button" class="button secondary" @click="showQuickTask = false">Cancel</button>
        <button class="button primary">Add task</button>
      </div>
    </form>

    <div class="overview-metrics" aria-label="Project summary">
      <div>
        <span>Project progress</span>
        <strong>{{ s.completion }}<small>%</small></strong>
        <div class="overview-progress">
          <i :style="{ width: s.completion + '%', background: barColor(s.completion) }"></i>
        </div>
      </div>
      <div>
        <span>Tasks completed</span>
        <strong>{{ completed }}<small> / {{ s.projectTasks.length }}</small></strong>
        <p>{{ s.projectTasks.length - completed }} remaining</p>
      </div>
      <div>
        <span>Upcoming deadline</span>
        <strong class="metric-date">{{ s.project.due.split(',')[0] }}</strong>
        <p>{{ s.late.length ? `${s.late.length} task needs attention` : 'Everything is on track' }}</p>
      </div>
      <div>
        <span>Budget available</span>
        <strong><small>RM </small>{{ s.project.budget - s.spent }}</strong>
        <div class="overview-progress" style="margin-top: 10px; height: 4px;">
          <i :style="{ width: budgetRatio + '%', background: barColor(budgetRatio) }"></i>
        </div>
        <p>of RM {{ s.project.budget }} allocated</p>
      </div>
    </div>

    <div class="overview-layout">
      <div class="overview-primary">
        <section class="week-preview" aria-label="Weekly schedule preview">
          <header class="section-header">
            <div>
              <h2>This week</h2>
              <p>{{ range }}, {{ selected.slice(0, 4) }}</p>
            </div>
            <div class="week-navigation">
              <button class="icon-button" aria-label="Previous preview week" @click="selected = shiftDay(selected, -7)">‹</button>
              <button class="icon-button" aria-label="Next preview week" @click="selected = shiftDay(selected, 7)">›</button>
              <button class="preview-today" @click="selected = s.today">Today</button>
              <button
                class="preview-today"
                style="margin-left: 0;"
                :aria-expanded="weekExpanded"
                @click="weekExpanded = !weekExpanded"
              >
                {{ weekExpanded ? 'Compact' : 'Expand' }}
              </button>
              <RouterLink :to="{ path: '/meetings', query: { date: selected } }" class="calendar-open" aria-label="Open full calendar">
                <Icon name="CalendarDays" :size="16" />
              </RouterLink>
            </div>
          </header>

          <div class="preview-filters" aria-label="Filter weekly schedule">
            <button
              v-for="item in labels"
              :key="item.id"
              :class="{ active: category === item.id }"
              :aria-pressed="category === item.id"
              @click="category = item.id"
            >
              {{ item.name }}
            </button>
            <span>MYT · UTC+8</span>
          </div>

          <div class="preview-scroll">
            <div class="preview-timetable">
              <div class="preview-weekdays">
                <span></span>
                <button
                  v-for="day in days"
                  :key="day"
                  :class="{ selected: day === selected }"
                  :aria-pressed="day === selected"
                  @click="selected = day"
                >
                  <span>{{ format(day, { weekday: 'short' }) }}</span>
                  <strong>{{ Number(day.slice(-2)) }}</strong>
                </button>
              </div>

              <div v-if="weekExpanded" class="preview-weekbody">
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

          <div class="preview-bottom">
            <span>{{ weekExpanded ? 'Weekdays · 8 AM–6 PM' : 'Compact view · Select a day above to inspect agenda' }}</span>
            <RouterLink :to="{ path: '/meetings', query: { date: selected } }">View full schedule</RouterLink>
          </div>
        </section>

        <section class="overview-tasks" aria-label="Priority tasks">
          <header class="section-header">
            <h2>Keep things moving</h2>
            <RouterLink to="/tasks" class="text-link">All tasks</RouterLink>
          </header>
          <div class="task-preview-tabs">
            <button :class="{ active: taskFilter === 'upcoming' }" :aria-pressed="taskFilter === 'upcoming'" @click="taskFilter = 'upcoming'">
              Upcoming
            </button>
            <button :class="{ active: taskFilter === 'overdue' }" :aria-pressed="taskFilter === 'overdue'" @click="taskFilter = 'overdue'">
              Needs attention <span>{{ s.late.length }}</span>
            </button>
          </div>
          <div v-if="!upcoming.length" class="overview-empty">
            <Icon name="CheckCircle2" :size="18" />Nothing here needs your attention.
          </div>
          <div v-for="task in upcoming" :key="task.id" class="overview-task-row">
            <button
              class="task-check"
              :aria-label="`Mark ${task.title} complete`"
              @click="task.status = 'Done'; s.notify('Task completed. Nice teamwork!')"
            ></button>
            <div class="overview-task-name">
              <strong>{{ task.title }}</strong>
              <span>
                {{ task.owner }} ·
                <span :class="{ 'late-text': task.due < s.today }">{{ format(task.due, { month: 'short', day: 'numeric' }) }}</span>
              </span>
            </div>
            <span class="status-control">
              <select v-model="task.status" class="status-select" :class="statusClass(task)" :aria-label="`Status for ${task.title}`">
                <option>To do</option>
                <option>In progress</option>
                <option>Review</option>
                <option value="Done">Completed</option>
              </select>
              <Icon class="status-chevron" name="ChevronDown" :size="13" />
            </span>
          </div>
        </section>
      </div>

      <aside class="overview-rail">
        <section class="syncy-note">
          <div class="syncy-note-heading">
            <span><Icon name="Sparkles" :size="14" />A little clarity</span>
            <span class="syncy-note-label">Syncy</span>
          </div>
          <div class="syncy-note-art"><Otter :state="s.mood" /></div>
          <h2>{{ s.late.length ? 'One small check-in.' : 'A little breathing room.' }}</h2>
          <p>
            {{
              s.late.length
                ? `${s.late[0].owner} has a task past its due date. A quick check-in could help things move forward.`
                : 'No overdue tasks. Your team has room to focus on what comes next.'
            }}
          </p>
          <RouterLink to="/tasks" class="syncy-action">{{ s.late.length ? 'Review the task' : 'Explore your tasks' }}</RouterLink>
          <small>Based on demo project activity</small>
        </section>

        <section class="overview-agenda">
          <header class="section-header">
            <h2>{{ selected === s.today ? 'Today' : format(selected, { weekday: 'long' }) }}</h2>
            <span>{{ format(selected, { month: 'short', day: 'numeric' }) }}</span>
          </header>
          <p v-if="!dayAgenda.length" class="agenda-empty">Your day is open.<br />A little space to do good work.</p>
          <RouterLink
            v-for="event in dayAgenda"
            :key="event.id"
            :to="{ path: '/meetings', query: { date: event.date, event: event.id } }"
            class="overview-agenda-item"
          >
            <span class="agenda-colour" :class="event.kind"></span>
            <div>
              <strong>{{ event.title }}</strong>
              <span>{{ event.start }} – {{ event.end }}</span>
              <small v-if="event.location">{{ event.location }}</small>
            </div>
          </RouterLink>
          <RouterLink :to="{ path: '/meetings', query: { date: selected } }" class="agenda-create">
            <Icon name="Plus" :size="14" />Plan a moment
          </RouterLink>
        </section>

        <section class="overview-team">
          <header class="section-header">
            <h2>A shared effort</h2>
            <span>{{ s.members.length }} members</span>
          </header>
          <div v-for="member in teamLoad" :key="member.name" class="overview-member">
            <span class="avatar" :style="{ background: member.color }">{{ member.initials }}</span>
            <span>{{ member.name }}</span>
            <div class="member-progress">
              <i :style="{ width: (member.assigned ? (member.done / member.assigned) * 100 : 0) + '%', background: member.color }"></i>
            </div>
            <small>{{ member.done }}/{{ member.assigned }}</small>
          </div>
          <p>Completed tasks · Counts don’t measure contribution quality.</p>
        </section>
      </aside>
    </div>
    </template>
  </div>
</template>