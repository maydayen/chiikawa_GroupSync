<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useProjectStore } from '../../stores/project'
import { useAuthStore } from '../../stores/auth'
import { normalizeEmail } from '../../stores/supabaseMaps'
import Icon from '../../components/Icon.vue'
import './setup.css'

const s = useProjectStore()
const auth = useAuthStore()
const router = useRouter()
const route = useRoute()

// "create" mode starts a brand-new project (name + doc + team + invites);
// "edit" mode reconfigures the currently selected project (setup round-trip
// from the analysis page).
const mode = computed(() => (route.query.create === '1' || route.query.create === '' ? 'create' : 'edit'))

// Switching projects while on /setup remounts this page (the route surface
// keys on the selected project). In edit mode, if the newly selected project
// is already planned, go straight to its dashboard instead of showing the
// upload screen. Create mode (New project button) always shows the screen —
// it is explicitly requested.
const planned = () => (s.overviewStages[s.selected] || (s.project?.onboarded ? 'dashboard' : 'setup')) !== 'setup'
// Edit mode reached with an already-planned project (remount after a switch
// or "Edit document & team" on a planned project) shows the dashboard.
// Create mode always shows: the main.js watcher redirects a project switch
// BEFORE this page remounts, so reaching here in create mode is intentional.
if (mode.value !== 'create' && planned()) {
  router.replace('/dashboard')
}

const projectName = ref('')
const projectCourse = ref('')

const EXTRA_COLORS = ['#7c8ea6', '#947e9e', '#6a8f7b', '#b58863', '#5f8596', '#8f7b72', '#7185a8', '#a68378']
// Real signed-in user + invited Gmail addresses; no hardcoded demo teammates.
const realMembers = computed(() => {
  const email = auth.user?.email || ''
  const name = auth.displayName || (email ? email.split('@')[0] : 'You')
  const initials = (name.slice(0, 2) || 'YO').toUpperCase()
  return [{ name, initials, color: '#25316D', email }]
})
function initialsForEmail(email) {
  const handle = String(email || '').split('@')[0] || ''
  return (handle.slice(0, 2) || '??').toUpperCase()
}
const QUICK_SIZES = [2, 3, 4, 5, 6]

const fileName = ref('')
const fileSize = ref(0)
const fileMimeType = ref('')
const fileBase64 = ref('')
const pastedText = ref('')
const teamSize = ref(Math.max(1, Math.min(12, Number(s.teamSize) || 4)))
const dragging = ref(false)
const saving = ref(false)
const fileInput = ref(null)
const error = ref('')

const MAX_FILE_BYTES = 6 * 1024 * 1024

const selectedWorkspaceId = ref('')
const assignedWorkspaceMembers = ref([])

onMounted(async () => {
  if (!s.workspacesLoaded) {
    await s.loadTeamWorkspaces()
  }
})

const matchingWorkspaces = computed(() => s.matchingWorkspacesForSize(teamSize.value))

watch(teamSize, (nextSize) => {
  const stillMatches = matchingWorkspaces.value.some((w) => w.id === selectedWorkspaceId.value)
  if (!stillMatches) {
    selectedWorkspaceId.value = ''
    assignedWorkspaceMembers.value = []
  }
  return nextSize
})

function assignWorkspace(ws) {
  if (selectedWorkspaceId.value === ws.id) {
    selectedWorkspaceId.value = ''
    assignedWorkspaceMembers.value = []
    return
  }
  selectedWorkspaceId.value = ws.id
  assignedWorkspaceMembers.value = ws.members.map((m) => ({ ...m }))
}

function toggleAssignedMember(member) {
  const key = member.email || member.id || member.name
  const exists = assignedWorkspaceMembers.value.some((m) => (m.email || m.id || m.name) === key)
  if (exists) {
    if (assignedWorkspaceMembers.value.length <= 1) return
    assignedWorkspaceMembers.value = assignedWorkspaceMembers.value.filter((m) => (m.email || m.id || m.name) !== key)
  } else {
    assignedWorkspaceMembers.value.push({ ...member })
  }
}

function isMemberAssigned(member) {
  const key = member.email || member.id || member.name
  return assignedWorkspaceMembers.value.some((m) => (m.email || m.id || m.name) === key)
}

const hasDocument = computed(() => Boolean(fileName.value || pastedText.value.trim()))
const canContinue = computed(() => (mode.value === 'edit' || projectName.value.trim()) && hasDocument.value)
const previewMembers = computed(() => {
  if (assignedWorkspaceMembers.value.length) {
    const base = assignedWorkspaceMembers.value.map((m, idx) => ({
      name: m.name || m.email || `Member ${idx + 1}`,
      initials: m.initials || initialsForEmail(m.email || m.name),
      color: m.color || EXTRA_COLORS[idx % EXTRA_COLORS.length],
      invited: m.status === 'invited'
    }))
    const n = Math.max(teamSize.value, base.length)
    const rest = Array.from({ length: Math.max(0, n - base.length) }, (_, i) => ({
      name: `Member ${base.length + i + 1}`,
      initials: `M${base.length + i + 1}`,
      color: EXTRA_COLORS[i % EXTRA_COLORS.length]
    }))
    return [...base, ...rest]
  }

  const known = [...realMembers.value]
  const n = Math.max(teamSize.value, known.length)
  const rest = Array.from({ length: Math.max(0, n - known.length) }, (_, i) => ({
    name: `Member ${known.length + i + 1}`,
    initials: `M${known.length + i + 1}`,
    color: EXTRA_COLORS[i % EXTRA_COLORS.length]
  }))
  return [...known, ...rest]
})

function bump(delta) {
  teamSize.value = Math.max(1, Math.min(12, teamSize.value + delta))
}

function pickQuick(count) {
  teamSize.value = count
}

function browse() {
  fileInput.value?.click()
}

function onFileChange(event) {
  const file = event.target?.files?.[0]
  if (!file) return
  readFile(file)
  event.target.value = ''
}

function onDrop(event) {
  dragging.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) readFile(file)
}

function readFile(file) {
  if (file.size > MAX_FILE_BYTES) {
    error.value = 'That file is too large. Please attach a document under 6 MB.'
    return
  }
  error.value = ''
  fileName.value = file.name
  fileSize.value = file.size
  fileMimeType.value = file.type || (/\.pdf$/i.test(file.name) ? 'application/pdf' : 'application/octet-stream')
  const reader = new FileReader()
  reader.onload = () => {
    if (typeof reader.result === 'string') {
      const comma = reader.result.indexOf(',')
      fileBase64.value = comma !== -1 ? reader.result.slice(comma + 1) : reader.result
    }
  }
  reader.readAsDataURL(file)
}

function clearFile() {
  fileName.value = ''
  fileSize.value = 0
  fileMimeType.value = ''
  fileBase64.value = ''
}

async function continueToAnalysis() {
  if (saving.value) return
  if (mode.value === 'create' && !projectName.value.trim()) {
    error.value = 'Give your project a name first.'
    return
  }
  if (!hasDocument.value) {
    error.value = 'Add a document first: drop a file or paste your brief below.'
    return
  }
  saving.value = true
  error.value = ''
  try {
    const selfEmail = String(auth.user?.email || '').toLowerCase()
    const workspaceInviteEmails = assignedWorkspaceMembers.value
      .map((m) => normalizeEmail(m.email))
      .filter((e) => e && e !== selfEmail)
    const allInviteEmails = [...new Set(workspaceInviteEmails)]

    if (mode.value === 'create') {
      const id = await s.addProject({
        name: projectName.value.trim(),
        course: projectCourse.value.trim(),
        budget: 0
      })
      if (!id) {
        error.value = 'Could not create the project. Try again in a moment.'
        return
      }
      for (const email of allInviteEmails) {
        await s.inviteMember(email)
      }
      const invited = allInviteEmails.length
      const ok = s.saveContributionSetup({
        fileName: fileName.value,
        fileSize: fileSize.value,
        fileMimeType: fileMimeType.value,
        fileBase64: fileBase64.value,
        content: pastedText.value.trim(),
        teamSize: teamSize.value,
        assignedMembers: assignedWorkspaceMembers.value
      })
      if (!ok) {
        error.value = 'Add a document first: drop a file or paste your brief below.'
        return
      }
      s.notify(`Created ${projectName.value.trim()}${invited ? ` and assigned ${invited} ${invited === 1 ? 'teammate' : 'teammates'}` : ''}. Syncy is analyzing your brief.`)
    } else {
      for (const email of workspaceInviteEmails) {
        await s.inviteMember(email)
      }
      const ok = s.saveContributionSetup({
        fileName: fileName.value,
        fileSize: fileSize.value,
        fileMimeType: fileMimeType.value,
        fileBase64: fileBase64.value,
        content: pastedText.value.trim(),
        teamSize: teamSize.value,
        assignedMembers: assignedWorkspaceMembers.value
      })
      if (!ok) {
        error.value = 'Add a document first: drop a file or paste your brief below.'
        return
      }
    }
    router.push({ path: '/distribution', query: { stage: 'analysis' } })
  } finally {
    saving.value = false
  }
}

function goBack() {
  router.push(mode.value === 'create' ? '/dashboard' : '/dashboard')
}

function skipSetup() {
  // Skip keeps the project empty (0 tasks, 0 expenses, 0 events, RM 0) and
  // unlocks every workspace tab immediately.
  s.setOverviewStage('dashboard')
  if (s.project && !s.project.onboarded) s.project.onboarded = true
  s.notify('Setup skipped. You can add tasks, events, and expenses anytime — or return via "Edit document & team".')
  router.push('/dashboard')
}
</script>
<template>
  <div class="setup-page">
    <RouterLink to="/dashboard" class="setup-breadcrumb"><Icon name="ArrowLeft" :size="14" />Overview</RouterLink>

    <section class="setup-card" aria-label="Project setup">
      <div class="setup-card-top">
        <button type="button" class="setup-back" @click="goBack"><Icon name="ArrowLeft" :size="14" />Back</button>
        <span class="setup-workspace-pill">{{ mode === 'create' ? 'New project' : (s.project?.name || 'Workspace') }}</span>
      </div>
      <h1 class="setup-title">Put your document &amp; choose your team</h1>
      <p class="setup-subtitle">Upload or paste your assignment brief, then set how many people are in one team.</p>

      <div v-if="mode === 'create'" class="setup-section">
        <div class="form-grid">
          <label class="span-all">Project name<input v-model="projectName" maxlength="60" placeholder="e.g. Sustainable campus app"></label>
          <label class="span-all">Course or label<input v-model="projectCourse" maxlength="60" placeholder="Optional, e.g. ENV302"></label>
        </div>
      </div>

      <div class="setup-section">
        <label class="setup-label" for="setup-file">Project document</label>
        <div
          class="setup-dropzone"
          :class="{ dragging }"
          role="button"
          tabindex="0"
          aria-label="Drop your document here or browse file"
          @click="browse"
          @keydown.enter.prevent="browse"
          @keydown.space.prevent="browse"
          @dragover.prevent="dragging = true"
          @dragleave="dragging = false"
          @drop.prevent="onDrop"
        >
          <input ref="fileInput" type="file" class="sr-only" accept=".pdf,.doc,.docx,.md,.txt,.csv,.json,application/pdf,text/plain,text/markdown,text/csv,application/json" @change="onFileChange" />
          <span class="setup-tray" aria-hidden="true"><Icon name="Upload" :size="20" /></span>
          <template v-if="fileName">
            <strong class="setup-drop-title">{{ fileName }}</strong>
            <span class="setup-drop-hint">{{ (fileSize / 1024).toFixed(0) }} KB · attached</span>
            <button type="button" class="setup-file-remove" @click.stop="clearFile">Remove file</button>
          </template>
          <template v-else>
            <strong class="setup-drop-title">Drop your document here or browse file</strong>
            <span class="setup-drop-hint">Supports PDF, Word, Markdown, TXT, CSV, or JSON</span>
          </template>
        </div>

        <p class="setup-secondary-label">Or paste document content / notes</p>
        <textarea
          id="setup-file"
          v-model="pastedText"
          class="setup-textarea"
          placeholder="Paste your assignment brief, outline, or key requirements here."
        ></textarea>
      </div>

      <div class="setup-section">
        <div class="setup-team-header">
          <div>
            <h2 class="setup-team-title">How many people in one team?</h2>
            <p class="setup-team-sub">Choose between 1 and 12 members for this workspace.</p>
          </div>
          <div class="setup-stepper" role="group" aria-label="Team size">
            <button type="button" :disabled="teamSize <= 1" aria-label="Remove a member" @click="bump(-1)">−</button>
            <span class="setup-stepper-count" aria-live="polite">{{ teamSize }}</span>
            <button type="button" :disabled="teamSize >= 12" aria-label="Add a member" @click="bump(1)">+</button>
          </div>
        </div>

        <div class="setup-quick" role="group" aria-label="Quick team sizes">
          <button
            v-for="count in QUICK_SIZES"
            :key="count"
            type="button"
            class="setup-quick-pill"
            :class="{ chosen: teamSize === count }"
            :aria-pressed="teamSize === count"
            @click="pickQuick(count)"
          >
            {{ count }} people
          </button>
        </div>

        <div class="setup-preview">
          <div class="setup-preview-avatars">
            <span
              v-for="member in previewMembers"
              :key="member.name"
              class="setup-avatar"
              :style="{ background: member.color }"
              :title="member.name"
            >{{ member.initials }}</span>
          </div>
          <span class="setup-preview-text">
            {{ teamSize }} {{ teamSize === 1 ? 'person' : 'people' }} in this team
            <template v-if="assignedWorkspaceMembers.length">
              · Assigned from workspace ({{ assignedWorkspaceMembers.map(m => m.name).join(', ') }})
            </template>
          </span>
        </div>

        <!-- Matching Workspaces for chosen teamSize -->
        <div v-if="matchingWorkspaces.length" class="setup-ws-match-box">
          <div class="setup-ws-match-head">
            <strong>Workspaces with {{ teamSize }} {{ teamSize === 1 ? 'person' : 'people' }}</strong>
            <small>Select a joined workspace below to assign its members to this team.</small>
          </div>
          <div class="setup-ws-cards">
            <div
              v-for="ws in matchingWorkspaces"
              :key="ws.id"
              class="setup-ws-card"
              :class="{ selected: selectedWorkspaceId === ws.id }"
            >
              <div class="setup-ws-card-top">
                <div>
                  <strong>{{ ws.name }}</strong>
                  <span>{{ ws.members.length }} {{ ws.members.length === 1 ? 'person' : 'people' }}</span>
                </div>
                <button
                  type="button"
                  class="setup-ws-select-btn"
                  :class="{ active: selectedWorkspaceId === ws.id }"
                  @click="assignWorkspace(ws)"
                >
                  {{ selectedWorkspaceId === ws.id ? 'Assigned' : 'Assign team' }}
                </button>
              </div>
              <div class="setup-ws-members">
                <button
                  v-for="m in ws.members"
                  :key="m.email || m.id || m.name"
                  type="button"
                  class="setup-ws-member-chip"
                  :class="{ picked: selectedWorkspaceId === ws.id && isMemberAssigned(m) }"
                  :disabled="selectedWorkspaceId !== ws.id"
                  @click="toggleAssignedMember(m)"
                >
                  <span class="setup-ws-chip-dot" :style="{ background: m.color }">{{ m.initials }}</span>
                  <span>{{ m.name }}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
        <p v-else class="setup-ws-empty-hint">
          No joined workspace currently has {{ teamSize }} {{ teamSize === 1 ? 'person' : 'people' }}. You can invite members to any workspace under <strong>Your team</strong> in the sidebar.
        </p>
      </div>

      <p v-if="error" class="setup-error" role="alert">{{ error }}</p>

      <div class="setup-actions">
        <button type="button" class="setup-ghost" @click="goBack">Back</button>
        <button v-if="mode === 'create'" type="button" class="setup-ghost" @click="skipSetup">Skip setup</button>
        <button type="button" class="setup-primary" :disabled="saving || !canContinue" @click="continueToAnalysis">
          {{ saving ? 'Preparing analysis…' : 'Continue to analysis' }}
          <Icon name="ArrowRight" :size="15" />
        </button>
      </div>
    </section>
  </div>
</template>
