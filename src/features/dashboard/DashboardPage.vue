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
const weekExpanded = ref(true)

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
  { id: 'personal', name: 'Personal' },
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

/* Budget-available mini donut: spent vs remaining, pastel palette like the Budget tab */
const DONUT_COLORS = { spent: '#9FD682', remaining: '#DCE5F8' }
const budgetDonut = computed(() => {
  const budget = Math.max(0, Number(s.project.budget) || 0)
  const spent = Math.max(0, Math.min(s.spent, budget))
  const remaining = Math.max(0, budget - spent)
  const total = spent + remaining
  const TAU = Math.PI * 2, SIZE = 92, CX = SIZE / 2, CY = SIZE / 2, R = 40, INNER = 27, GAP = 0.03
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
            @click="s.selectProject(p.id)"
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
          <svg width="92" height="92" viewBox="0 0 92 92" role="img" aria-label="Budget usage donut" class="budget-donut">
            <circle cx="46" cy="46" r="40" fill="none" stroke="#EEF1F8" stroke-width="13" v-if="!budgetDonut.arcs.length"/>
            <path v-for="(arc, i) in budgetDonut.arcs" :key="i" :d="arc.d" :fill="arc.color"/>
            <text x="46" y="50" text-anchor="middle" class="budget-donut-value">{{ budgetDonut.remaining >= 1000 ? Math.round(budgetDonut.remaining / 1000) + 'k' : budgetDonut.remaining }}</text>
          </svg>
          <div class="budget-donut-info">
            <strong><small>RM </small>{{ s.project.budget - s.spent }}</strong>
            <p>of RM {{ s.project.budget }} allocated</p>
            <span class="budget-donut-legend"><i class="dot" style="background: #9FD682"></i>spent<i class="dot" style="background: #DCE5F8; margin-left: 6px;"></i>left</span>
          </div>
        </div>
      </div>
      <div class="metric-card metric-rubric">
        <span>Rubric check</span>
        <template v-if="rubricReady">
          <strong class="rubric-status ok"><Icon name="CheckCircle2" :size="20" /> Ready</strong>
          <p v-if="rubricTitle" class="rubric-title">{{ rubricTitle }}</p>
          <ul v-if="rubricCriteria.length" class="rubric-points">
            <li v-for="(c, i) in rubricCriteria" :key="i">{{ c }}</li>
          </ul>
          <p v-else class="rubric-hint">Brief loaded — verify sections in Syncy assistant.</p>
        </template>
        <template v-else>
          <strong class="rubric-status missing"><Icon name="Clock3" :size="20" /> Not set</strong>
          <p class="rubric-hint">Add your rubric in Document &amp; team to track submission criteria here.</p>
        </template>
        <RouterLink v-if="rubricReady" to="/assistant" class="rubric-link">Verify now</RouterLink>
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
            <span>{{ weekExpanded ? 'Mon–Sun · 8 AM–6 PM' : 'Compact view · Select a day above to inspect agenda' }}</span>
            <RouterLink :to="{ path: '/meetings', query: { date: selected } }">View full schedule</RouterLink>
          </div>
        </section>

        <section class="overview-tasks" aria-label="Priority tasks">
          <header class="section-header">
            <h2>Keep things moving</h2>
            <RouterLink to="/distribution" class="text-link">All tasks</RouterLink>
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
          <div class="overview-task-grid">
            <article
              v-for="(task, index) in upcoming"
              :key="task.id"
              class="task-card"
              :class="[statusClass(task), { 'task-active': index === 0 && taskFilter === 'upcoming', 'task-late': task.due < s.today }]"
            >
              <div class="task-card-head">
                <strong>{{ task.title }}</strong>
                <span>
                  {{ task.owner }} ·
                  <span :class="{ 'late-text': task.due < s.today }">{{ format(task.due, { month: 'short', day: 'numeric' }) }}</span>
                </span>
              </div>
              <div class="task-card-actions">
                <span class="status-pill" :class="statusClass(task)">{{ task.status === 'Done' ? 'Completed' : task.status }}</span>
                <button
                  class="task-check"
                  :aria-label="`Mark ${task.title} complete`"
                  @click="task.status = 'Done'; s.notify('Task completed. Nice teamwork!')"
                ></button>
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
            </article>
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
          <RouterLink to="/distribution" class="syncy-action">{{ s.late.length ? 'Review the task' : 'Explore your tasks' }}</RouterLink>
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
            :class="event.kind"
          >
            <div class="agenda-item-body">
              <strong>{{ event.title }}</strong>
              <small v-if="event.location" class="agenda-location">{{ event.location }}</small>
            </div>
            <span class="agenda-time-pill">{{ event.start }}</span>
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
  </div>
</template>