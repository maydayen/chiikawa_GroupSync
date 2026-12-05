<script setup>
import { computed, ref } from 'vue'
import { TrendingUp } from 'lucide-vue-next'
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
  if (pct < 35) return '#EF4444'
  if (pct < 70) return '#F59E0B'
  return '#10B981'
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
  const hourHeight = 44
  return {
    top: ((start - 480) / 60) * hourHeight + 'px',
    height: Math.max(24, ((end - start) / 60) * hourHeight - 3) + 'px',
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
    <header class="overview-header">
      <div class="overview-header-main">
        <div class="overview-title-row">
          <h1>Overview</h1>
          <span class="overview-project-tag">{{ s.project.name }}</span>
          <span class="overview-subtitle">{{ s.project.course.split(' · ')[0] }} · Let’s make a little progress.</span>
        </div>
        <div v-if="s.projects.length > 1" class="overview-groups" aria-label="Active group">
          <span class="overview-groups-label">Groups</span>
          <button
            v-for="p in s.projects"
            :key="p.id"
            type="button"
            class="overview-group-pill"
            :class="{ active: s.selected === p.id }"
            @click="s.selectProject(p.id)"
          >
            {{ p.name }}
          </button>
        </div>
      </div>

      <button type="button" class="button primary overview-cta" @click="showQuickTask = !showQuickTask">
        <Icon :name="showQuickTask ? 'X' : 'Plus'" :size="15" />
        {{ showQuickTask ? 'Close' : 'New task' }}
      </button>
    </header>

    <form v-if="showQuickTask" class="overview-quick-form form-grid" @submit.prevent="addQuickTask">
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

    <section class="overview-metrics" aria-label="Project summary">
      <article class="metric-card metric-progress">
        <div class="metric-top">
          <span>Project progress</span>
          <span class="metric-icon" aria-hidden="true"><TrendingUp :size="15" /></span>
        </div>
        <strong>{{ s.completion }}<small>%</small></strong>
        <div class="overview-progress">
          <i :style="{ width: s.completion + '%', background: barColor(s.completion) }"></i>
        </div>
      </article>

      <article class="metric-card metric-tasks">
        <div class="metric-top">
          <span>Tasks completed</span>
          <span class="metric-icon" aria-hidden="true"><Icon name="CheckCircle2" :size="15" /></span>
        </div>
        <strong>{{ completed }}<small> / {{ s.projectTasks.length }}</small></strong>
        <p>{{ s.projectTasks.length - completed }} remaining</p>
      </article>

      <article class="metric-card metric-deadline">
        <div class="metric-top">
          <span>Upcoming deadline</span>
          <span class="metric-icon" aria-hidden="true"><Icon name="CalendarClock" :size="15" /></span>
        </div>
        <strong class="metric-date">{{ s.project.due.split(',')[0] }}</strong>
        <p>{{ s.late.length ? `${s.late.length} task needs attention` : 'Everything is on track' }}</p>
      </article>

      <article class="metric-card metric-budget">
        <div class="metric-top">
          <span>Budget available</span>
          <span class="metric-icon" aria-hidden="true"><Icon name="Wallet" :size="15" /></span>
        </div>
        <strong><small>RM </small>{{ s.project.budget - s.spent }}</strong>
        <div class="overview-progress budget-bar">
          <i :style="{ width: budgetRatio + '%', background: barColor(budgetRatio) }"></i>
        </div>
        <p>of RM {{ s.project.budget }} allocated</p>
      </article>
    </section>

    <div class="overview-layout">
      <div class="overview-primary">
        <section class="overview-card week-preview" aria-label="Weekly schedule preview">
          <header class="week-toolbar">
            <div class="week-heading">
              <h2>This week</h2>
              <span>{{ range }}, {{ selected.slice(0, 4) }}</span>
            </div>
            <div class="week-navigation">
              <div class="week-steppers">
                <button type="button" class="icon-button" aria-label="Previous preview week" @click="selected = shiftDay(selected, -7)">‹</button>
                <button type="button" class="preview-today" @click="selected = s.today">Today</button>
                <button type="button" class="icon-button" aria-label="Next preview week" @click="selected = shiftDay(selected, 7)">›</button>
              </div>
              <button
                type="button"
                class="preview-toggle"
                :aria-expanded="weekExpanded"
                @click="weekExpanded = !weekExpanded"
              >
                {{ weekExpanded ? 'Compact' : 'Expand' }}
              </button>
              <RouterLink :to="{ path: '/meetings', query: { date: selected } }" class="calendar-open" aria-label="Open full calendar">
                <Icon name="CalendarDays" :size="15" />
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
            <span class="preview-tz">MYT · UTC+8</span>
          </div>

          <div class="preview-scroll">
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

        <section class="overview-card overview-tasks" aria-label="Priority tasks">
          <header class="section-header">
            <div class="tasks-head-left">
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
            <Icon name="CheckCircle2" :size="17" />Nothing here needs your attention.
          </div>

          <div v-else class="overview-task-grid">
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
                  type="button"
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
        <section class="syncy-note" aria-label="Syncy project recommendation">
          <div class="syncy-note-heading">
            <span><Icon name="Sparkles" :size="13" />A little clarity</span>
            <span class="syncy-note-label">Syncy</span>
          </div>
          <div class="syncy-note-body">
            <div class="syncy-note-art"><Otter :state="s.mood" /></div>
            <div class="syncy-note-copy">
              <h2>{{ s.late.length ? 'One small check-in.' : 'A little breathing room.' }}</h2>
              <p>
                {{
                  s.late.length
                    ? `${s.late[0].owner} has a task past due. A quick check-in could help unblock progress.`
                    : 'No overdue tasks right now. Your team has room to focus on what comes next.'
                }}
              </p>
            </div>
          </div>
          <RouterLink to="/tasks" class="syncy-action">{{ s.late.length ? 'Review the task' : 'Explore your tasks' }}</RouterLink>
          <small>Based on current project activity</small>
        </section>

        <section class="overview-card overview-agenda" aria-label="Selected day agenda">
          <header class="section-header">
            <h2>{{ selected === s.today ? 'Today' : format(selected, { weekday: 'long' }) }}</h2>
            <span>{{ format(selected, { month: 'short', day: 'numeric' }) }}</span>
          </header>
          <p v-if="!dayAgenda.length" class="agenda-empty">Your day is open. A little space to do focused work.</p>
          <div v-else class="agenda-list">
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
          </div>
          <RouterLink :to="{ path: '/meetings', query: { date: selected } }" class="agenda-create">
            <Icon name="Plus" :size="14" />Plan a moment
          </RouterLink>
        </section>

        <section class="overview-card overview-team" aria-label="Team progress">
          <header class="section-header">
            <h2>A shared effort</h2>
            <span>{{ s.members.length }} {{ s.members.length === 1 ? 'member' : 'members' }}</span>
          </header>
          <div class="overview-member-list">
            <div v-for="member in teamLoad" :key="member.name" class="overview-member">
              <span class="avatar" :style="{ background: member.color }">{{ member.initials }}</span>
              <span class="overview-member-name">{{ member.name }}</span>
              <div class="member-progress">
                <i :style="{ width: (member.assigned ? (member.done / member.assigned) * 100 : 0) + '%', background: member.color }"></i>
              </div>
              <small>{{ member.done }}/{{ member.assigned }}</small>
            </div>
          </div>
          <p class="overview-team-note">Completed tasks · Counts don’t measure contribution quality.</p>
        </section>
      </aside>
    </div>
  </div>
</template>
