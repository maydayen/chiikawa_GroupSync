<script setup>
import { computed, ref } from 'vue'
import { useProjectStore } from '../../stores/project'
import { useCalendarStore } from '../../stores/calendar'
import { shiftDay, weekStart, parseDay, minutes, layoutEvents } from '../meetings/calendar'
import Icon from '../../components/Icon.vue'
import Otter from '../../components/Otter.vue'
import './overview.css'

const s = useProjectStore()
const calendar = useCalendarStore()

const selected = ref(s.today)
const category = ref('all')
const taskFilter = ref('upcoming')
const weekExpanded = ref(false)
const showRubricPanel = ref(false)

// Quick-add task state
const showQuickTask = ref(false)
const quickTitle = ref('')
const quickOwner = ref('You')
const quickDue = ref(s.today || '2026-12-04')
const quickPriority = ref('Medium')

const days = computed(() => Array.from({ length: 7 }, (_, i) => shiftDay(weekStart(selected.value), i)))
const labels = [
  { id: 'all', name: 'All' },
  { id: 'team', name: 'Meetings' },
  { id: 'focus', name: 'Focus' },
  { id: 'deadline', name: 'Milestones' }
]
const kindLabels = {
  team: 'Meeting',
  focus: 'Focus',
  deadline: 'Milestone',
  personal: 'Personal'
}
const hours = Array.from({ length: 10 }, (_, i) => i + 8)

const events = computed(() => calendar.events.filter((e) => e.project === s.selected))
const filteredEvents = computed(() =>
  events.value.filter((e) => category.value === 'all' || e.kind === category.value)
)
const dayAgenda = computed(() =>
  filteredEvents.value
    .filter((e) => e.date === selected.value)
    .sort((a, b) => a.start.localeCompare(b.start))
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

/* Budget-available compact mini donut: spent vs remaining, pastel palette like the Budget tab */
const DONUT_COLORS = { spent: '#9FD682', remaining: '#DCE5F8' }
const budgetDonut = computed(() => {
  const budget = Math.max(0, Number(s.project.budget) || 0)
  const spent = Math.max(0, Math.min(s.spent, budget))
  const remaining = Math.max(0, budget - spent)
  const total = spent + remaining
  const TAU = Math.PI * 2, SIZE = 64, CX = SIZE / 2, CY = SIZE / 2, R = 28, INNER = 19, GAP = 0.04
  const arcs = []
  let start = -Math.PI / 2
  for (const part of [{ key: 'spent', value: spent }, { key: 'remaining', value: remaining }]) {
    if (part.value <= 0 || total <= 0) { start += part.value > 0 ? (part.value / (total || 1)) * TAU : 0; continue }
    const sweep = (part.value / total) * TAU
    const a0 = start + GAP / 2, a1 = start + sweep - GAP / 2
    start += sweep
    const large = sweep - GAP > Math.PI ? 1 : 0
    const x0 = CX + R * Math.cos(a0), y0 = CY + R * Math.sin(a0)
    const x1 = CX + R * Math.cos(a1), y1 = CY + R * Math.sin(a1)
    const xi0 = CX + INNER * Math.cos(a1), yi0 = CY + INNER * Math.sin(a1)
    const xi1 = CX + INNER * Math.cos(a0), yi1 = CY + INNER * Math.sin(a0)
    arcs.push({ key: part.key, color: DONUT_COLORS[part.key], d: `M ${x0} ${y0} A ${R} ${R} 0 ${large} 1 ${x1} ${y1} L ${xi0} ${yi0} A ${INNER} ${INNER} 0 ${large} 0 ${xi1} ${yi1} Z` })
  }
  return { arcs, remaining }
})

/* Rubric / requirements checking — pulls the pasted brief or uploaded doc name */
const rubricReady = computed(() => Boolean(
  (s.contributionDoc && (s.contributionDoc.fileName || s.contributionDoc.content.trim()))
))
const rubricTitle = computed(() => (s.contributionDoc && s.contributionDoc.fileName) || (s.contributionDoc && s.contributionDoc.content.trim() ? 'Pasted brief' : ''))
const rubricCriteria = computed(() => {
  const text = (s.contributionDoc && s.contributionDoc.content) || ''
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  const numbered = lines.filter(l => /^(\d+[.)]|[-*•]\s)/.test(l)).map(l => l.replace(/^(\d+[.)]|[-*•])\s*/, '').slice(0, 60))
  return numbered.slice(0, 3)
})

const range = computed(
  () => `${format(days.value[0], { month: 'short', day: 'numeric' })} – ${format(days.value[6], { month: 'short', day: 'numeric' })}`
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

async function completeTask(task) {
  await s.updateTask(task.id, { status: 'Done' })
  if (s.notify) s.notify('Task completed. Nice teamwork!')
}

async function updateTaskStatus(task, event) {
  await s.updateTask(task.id, { status: event.target.value })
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
    <!-- Compact Overview header -->
    <div class="page-heading overview-heading">
      <div class="overview-heading-copy">
        <h1>Overview</h1>
        <p>{{ s.project.name }} <span>·</span> Let’s make a little progress.</p>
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
        <button type="button" class="button primary" @click="showQuickTask = !showQuickTask">
          <Icon :name="showQuickTask ? 'X' : 'Plus'" :size="15" />
          {{ showQuickTask ? 'Close' : 'New task' }}
        </button>
      </div>
    </div>

    <!-- Expandable Rubric check drawer (preserves all rubric status/criteria/link without bloating default height) -->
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

    <!-- Quick-add task form -->
    <form v-if="showQuickTask" class="panel form-grid overview-quick-form" @submit.prevent="addQuickTask">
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

    <!-- Four compact pastel summary cards -->
    <div class="overview-metrics" aria-label="Project summary">
      <div class="metric-card metric-progress">
        <span>Project progress</span>
        <strong>{{ s.completion }}<small>%</small></strong>
        <div class="overview-progress">
          <i :style="{ width: s.completion + '%', background: barColor(s.completion) }"></i>
        </div>
      </div>
      <div class="metric-card metric-tasks">
        <span>Tasks completed</span>
        <strong>{{ completed }}<small> / {{ s.projectTasks.length }}</small></strong>
        <p>{{ s.projectTasks.length - completed }} remaining</p>
      </div>
      <div class="metric-card metric-deadline">
        <span>Upcoming deadline</span>
        <strong class="metric-date">{{ s.project.due.split(',')[0] }}</strong>
        <p>{{ s.late.length ? `${s.late.length} task needs attention` : 'Everything is on track' }}</p>
      </div>
      <div class="metric-card metric-budget">
        <span>Budget available</span>
        <div class="budget-donut-row">
          <svg width="58" height="58" viewBox="0 0 64 64" role="img" aria-label="Budget usage donut" class="budget-donut">
            <circle cx="32" cy="32" r="28" fill="none" stroke="#EEF1F8" stroke-width="9" v-if="!budgetDonut.arcs.length" />
            <path v-for="(arc, i) in budgetDonut.arcs" :key="i" :d="arc.d" :fill="arc.color" />
            <text x="32" y="36" text-anchor="middle" class="budget-donut-value">
              {{ budgetDonut.remaining >= 1000 ? Math.round(budgetDonut.remaining / 1000) + 'k' : budgetDonut.remaining }}
            </text>
          </svg>
          <div class="budget-donut-info">
            <strong><small>RM </small>{{ s.project.budget - s.spent }}</strong>
            <p>of RM {{ s.project.budget }} · {{ Math.round(budgetRatio) }}% left</p>
            <span class="budget-donut-legend">
              <i class="dot" style="background: #9FD682"></i>spent
              <i class="dot" style="background: #DCE5F8; margin-left: 6px;"></i>left
            </span>
          </div>
        </div>
      </div>
    </div>

    <!-- Compact horizontal Syncy recommendation banner -->
    <section class="syncy-note syncy-banner" aria-label="Syncy insight">
      <div class="syncy-note-art"><Otter :state="s.mood" /></div>
      <div class="syncy-banner-body">
        <div class="syncy-banner-top">
          <span class="syncy-note-tag"><Icon name="Sparkles" :size="12" />Syncy</span>
          <h2>{{ s.late.length ? 'One small check-in.' : 'A little breathing room.' }}</h2>
        </div>
        <p>
          {{
            s.late.length
              ? `${s.late[0].owner} has a task past its due date. A quick check-in could help things move forward.`
              : 'No overdue tasks. Your team has room to focus on what comes next.'
          }}
        </p>
      </div>
      <RouterLink to="/tasks" class="syncy-action">{{ s.late.length ? 'Review the task' : 'Explore your tasks' }}</RouterLink>
    </section>

    <!-- Main two-column single-view layout: Left = Compact weekly agenda | Right = Priority tasks + Team contributions -->
    <div class="overview-layout">
      <!-- LEFT COLUMN: Compact weekly agenda (merges Today panel + preserves Expand hourly view) -->
      <section class="week-preview" aria-label="Weekly schedule preview">
        <header class="section-header">
          <div>
            <h2>This week</h2>
            <p>{{ range }}, {{ selected.slice(0, 4) }}</p>
          </div>
          <div class="week-navigation">
            <button type="button" class="icon-button" aria-label="Previous preview week" @click="selected = shiftDay(selected, -7)">‹</button>
            <button type="button" class="icon-button" aria-label="Next preview week" @click="selected = shiftDay(selected, 7)">›</button>
            <button type="button" class="preview-today" @click="selected = s.today">Today</button>
            <button
              type="button"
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
            type="button"
            :class="{ active: category === item.id }"
            :aria-pressed="category === item.id"
            @click="category = item.id"
          >
            {{ item.name }}
          </button>
          <span>MYT · UTC+8</span>
        </div>

        <!-- Default compact weekly agenda (date strip + event dots + selected day's events) -->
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
              <Icon name="Plus" :size="13" />Plan a moment
            </RouterLink>
          </div>

          <div class="agenda-list">
            <p v-if="!dayAgenda.length" class="agenda-empty">
              Your day is open. A little space to do good work.
            </p>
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
                  <span class="agenda-kind-tag">{{ kindLabels[event.kind] || 'Event' }}</span>
                </div>
                <small v-if="event.location" class="agenda-location">{{ event.location }}</small>
              </div>
              <span class="agenda-time-pill">{{ event.start }} – {{ event.end }}</span>
            </RouterLink>
          </div>
        </template>

        <!-- Expanded hourly weekly timetable (preserved on demand) -->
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

        <div class="preview-bottom">
          <span>{{ weekExpanded ? 'Mon–Sun · 8 AM–6 PM' : `${dayAgenda.length} ${dayAgenda.length === 1 ? 'event' : 'events'} on selected day` }}</span>
          <RouterLink :to="{ path: '/meetings', query: { date: selected } }">View full schedule</RouterLink>
        </div>
      </section>

      <!-- RIGHT COLUMN: Top = Priority tasks | Bottom = Team contributions -->
      <div class="overview-right-col">
        <section class="overview-tasks" aria-label="Priority tasks">
          <header class="section-header tasks-header">
            <div class="tasks-header-left">
              <h2>Keep things moving</h2>
              <div class="task-preview-tabs">
                <button type="button" :class="{ active: taskFilter === 'upcoming' }" :aria-pressed="taskFilter === 'upcoming'" @click="taskFilter = 'upcoming'">
                  Upcoming
                </button>
                <button type="button" :class="{ active: taskFilter === 'overdue' }" :aria-pressed="taskFilter === 'overdue'" @click="taskFilter = 'overdue'">
                  Needs attention <span>{{ s.late.length }}</span>
                </button>
              </div>
            </div>
            <RouterLink to="/tasks" class="text-link">All tasks</RouterLink>
          </header>

          <div v-if="!upcoming.length" class="overview-empty">
            <Icon name="CheckCircle2" :size="18" />Nothing here needs your attention.
          </div>

          <div v-else class="overview-task-list">
            <article
              v-for="(task, index) in upcoming"
              :key="task.id"
              class="task-row-card"
              :class="[statusClass(task), { 'task-active': index === 0 && taskFilter === 'upcoming', 'task-late': task.due < s.today }]"
            >
              <button
                type="button"
                class="task-check"
                :aria-label="`Mark ${task.title} complete`"
                @click="completeTask(task)"
              ></button>

              <div class="task-row-info">
                <strong>{{ task.title }}</strong>
                <span class="task-row-meta">
                  {{ task.owner }} ·
                  <span :class="{ 'late-text': task.due < s.today }">
                    {{ format(task.due, { month: 'short', day: 'numeric' }) }}
                  </span>
                  <em v-if="task.due < s.today" class="overdue-chip">Overdue</em>
                </span>
              </div>

              <span class="status-control" :class="statusClass(task)">
                <span class="status-pill-face" aria-hidden="true">
                  <span>{{ task.status === 'Done' ? 'Completed' : task.status }}</span>
                  <Icon class="status-chevron" name="ChevronDown" :size="12" />
                </span>
                <select :value="task.status" class="status-select" :aria-label="`Status for ${task.title}`" @change="updateTaskStatus(task, $event)">
                  <option>To do</option>
                  <option>In progress</option>
                  <option>Review</option>
                  <option value="Done">Completed</option>
                </select>
              </span>
            </article>
          </div>
        </section>

        <section class="overview-team" aria-label="Team contributions">
          <header class="section-header team-header">
            <div class="team-header-left">
              <h2>A shared effort</h2>
              <span class="team-count-meta">{{ s.members.length }} members</span>
              <span
                class="team-info-tip"
                tabindex="0"
                title="Completed task counts don't measure contribution quality."
                aria-label="Completed task counts don't measure contribution quality."
              >
                <Icon name="Info" :size="13" />
              </span>
            </div>
            <RouterLink to="/assistant" class="text-link">Contribution report</RouterLink>
          </header>

          <div class="overview-members-grid">
            <div v-for="member in teamLoad" :key="member.name" class="overview-member">
              <span class="avatar" :style="{ background: member.color }">{{ member.initials }}</span>
              <span class="member-name">{{ member.name }}</span>
              <div class="member-progress">
                <i :style="{ width: (member.assigned ? (member.done / member.assigned) * 100 : 0) + '%', background: member.color }"></i>
              </div>
              <small>{{ member.done }}/{{ member.assigned }}</small>
            </div>
          </div>

          <p class="team-footnote">Completed tasks · Counts don’t measure contribution quality.</p>
        </section>
      </div>
    </div>
  </div>
</template>
