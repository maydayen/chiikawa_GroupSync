<script setup>
import { ref, computed } from 'vue'
import { useProjectStore } from '../../stores/project'
import Icon from '../../components/Icon.vue'

const s = useProjectStore()

// UI & Filter state
const showForm = ref(false)
const editingId = ref(null)
const query = ref('')
const statusFilter = ref('All')
const ownerFilter = ref('All')
const sortBy = ref('due') // 'due' | 'priority'

// Form state
const title = ref('')
const owner = ref('You')
const due = ref('2026-12-04')
const priority = ref('Medium')

const priorityRank = { High: 1, Medium: 2, Low: 3 }

const statusCounts = computed(() => {
  const counts = { All: s.projectTasks.length, 'To do': 0, 'In progress': 0, Review: 0, Done: 0 }
  for (const t of s.projectTasks) {
    if (counts[t.status] !== undefined) counts[t.status]++
  }
  return counts
})

const filteredTasks = computed(() => {
  return s.projectTasks
    .filter((t) => {
      const matchesStatus = statusFilter.value === 'All' || t.status === statusFilter.value
      const matchesOwner = ownerFilter.value === 'All' || t.owner === ownerFilter.value
      const matchesQuery = t.title.toLowerCase().includes(query.value.toLowerCase())
      return matchesStatus && matchesOwner && matchesQuery
    })
    .sort((a, b) => {
      if (sortBy.value === 'priority') {
        return (priorityRank[a.priority] || 9) - (priorityRank[b.priority] || 9)
      }
      return a.due.localeCompare(b.due)
    })
})

function openCreate() {
  editingId.value = null
  title.value = ''
  owner.value = 'You'
  due.value = s.today || '2026-12-04'
  priority.value = 'Medium'
  showForm.value = true
}

function openEdit(task) {
  editingId.value = task.id
  title.value = task.title
  owner.value = task.owner
  due.value = task.due
  priority.value = task.priority
  showForm.value = true
}

function saveTask() {
  if (!title.value.trim()) return
  const payload = {
    title: title.value.trim(),
    owner: owner.value,
    due: due.value,
    priority: priority.value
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
  editingId.value = null
  showForm.value = false
}
</script>

<template>
  <div class="page-heading">
    <div>
      <p class="eyebrow">CLEAR OWNERSHIP. SHARED PROGRESS.</p>
      <h1>Tasks &amp; contributions<span class="accent">.</span></h1>
      <p>A place for every task, and a part for everyone.</p>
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
    <button class="button primary" @click="showForm ? resetForm() : openCreate()">
      <Icon :name="showForm ? 'X' : 'Plus'" :size="18" />
      {{ showForm ? 'Close' : 'New task' }}
    </button>
  </div>

  <form v-if="showForm" class="panel form-grid" @submit.prevent="saveTask">
    <h2 class="span-all">{{ editingId !== null ? 'Edit task' : 'Create a task' }}</h2>
    <label class="span-all">
      Task name
      <input v-model="title" required maxlength="160" placeholder="What needs to get done?" />
    </label>
    <label>
      Owner
      <select v-model="owner">
        <option v-for="m in s.members" :key="m.name" :value="m.name">{{ m.name }}</option>
      </select>
    </label>
    <label>
      Due date
      <input type="date" v-model="due" required />
    </label>
    <label>
      Priority
      <select v-model="priority">
        <option>Low</option>
        <option>Medium</option>
        <option>High</option>
      </select>
    </label>
    <div class="form-actions">
      <button type="button" class="button secondary" @click="resetForm">Cancel</button>
      <button class="button primary">{{ editingId !== null ? 'Save changes' : 'Add task' }}</button>
    </div>
  </form>

  <div class="toolbar">
    <div class="tabs" aria-label="Filter tasks">
      <button
        v-for="f in ['All', 'To do', 'In progress', 'Review', 'Done']"
        :key="f"
        :class="{ active: statusFilter === f }"
        :aria-pressed="statusFilter === f"
        @click="statusFilter = f"
      >
        {{ f === 'Done' ? 'Completed' : f }} ({{ statusCounts[f] }})
      </button>
    </div>

    <div class="toolbar-controls" style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
      <select v-model="ownerFilter" aria-label="Filter by owner" class="status-select">
        <option value="All">All owners</option>
        <option v-for="m in s.members" :key="m.name" :value="m.name">{{ m.name }}</option>
      </select>

      <select v-model="sortBy" aria-label="Sort tasks" class="status-select">
        <option value="due">Sort: Due date</option>
        <option value="priority">Sort: Priority</option>
      </select>

      <label class="search">
        <Icon name="Search" :size="18" />
        <input v-model="query" aria-label="Search tasks" placeholder="Search tasks" />
      </label>
    </div>
  </div>

  <section class="panel table-wrap">
    <table>
      <thead>
        <tr>
          <th>Task</th>
          <th>Owner</th>
          <th>Due date</th>
          <th>Priority</th>
          <th>Status</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="t in filteredTasks" :key="t.id || t.title">
          <td data-label="Task">
            <strong :style="t.status === 'Done' ? 'text-decoration: line-through; opacity: 0.65;' : ''">
              {{ t.title }}
            </strong>
          </td>
          <td data-label="Owner">{{ t.owner }}</td>
          <td data-label="Due date" :class="{ 'late-text': t.due < s.today && t.status !== 'Done' }">
            {{ t.due }}
            <span v-if="t.due < s.today && t.status !== 'Done'" class="overdue-label">Overdue</span>
          </td>
          <td data-label="Priority">
            <span class="priority-label" :class="'priority-' + t.priority.toLowerCase()">
              {{ t.priority }}
            </span>
          </td>
          <td data-label="Status">
            <span class="status-control">
              <select
                class="status-select"
                :class="{
                  'status-todo': t.status === 'To do',
                  'status-progress': t.status === 'In progress',
                  'status-done': t.status === 'Done',
                  'status-review': t.status === 'Review'
                }"
                v-model="t.status"
                :aria-label="`Status for ${t.title}`"
              >
                <option>To do</option>
                <option>In progress</option>
                <option>Review</option>
                <option value="Done">Completed</option>
              </select>
              <svg class="status-chevron" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <path
                  d="m4 6 4 4 4-4"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.7"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </span>
          </td>
          <td data-label="Actions">
            <div style="display: flex; gap: 0.35rem;">
              <button
                type="button"
                class="button secondary"
                style="padding: 0.3rem 0.65rem; font-size: 0.85rem;"
                @click="openEdit(t)"
              >
                Edit
              </button>
              <button
                type="button"
                class="button secondary"
                style="padding: 0.3rem 0.65rem; font-size: 0.85rem; color: #b91c1c;"
                @click="removeTask(t)"
              >
                Delete
              </button>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <div v-if="!filteredTasks.length" class="empty-state">
      No tasks match your filters. Add a task or reset your filters.
    </div>
  </section>

  <div class="integration-note">
    <Icon name="GitBranch" />
    <p>
      <strong>Your work, connected.</strong> GitHub and Google Docs contribution integrations are planned.
      This foundation uses demo tasks only.
    </p>
  </div>
</template>