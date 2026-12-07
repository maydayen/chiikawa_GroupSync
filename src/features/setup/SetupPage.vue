<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useProjectStore } from '../../stores/project'
import { useAuthStore } from '../../stores/auth'
import { isDemoMode } from '../../services/supabase'
import {
  countActiveWorkspaceMembers,
  filterWorkspacesForTeamSize,
  getActiveWorkspaceMembers
} from '../../stores/workspaceHierarchy'
import { normalizeEmail } from '../../stores/supabaseMaps'
import { getInitials } from '../../utils/getInitials.js'
import { lockAnalysisRoute, unlockAnalysisRoute } from '../../stores/analysisRouteLock'
import { detectProjectMetadata } from '../../services/ilmuService'
import { inferProjectMetadataFallback } from './setupMetadata'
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

const projectName = ref(mode.value === 'edit' ? (s.project?.name || '') : '')
const projectCourse = ref(mode.value === 'edit' ? (s.project?.course || '') : '')
const metadataEditedByUser = ref(false)
const detectingMetadata = ref(false)
const extractedFileText = ref('')
const detectedStructuredFacts = ref(null)
const extractionWarning = ref('')
let detectSeq = 0
let inFlightDetectPromise = null
let pasteDetectTimer = null

const EXTRA_COLORS = ['#7c8ea6', '#947e9e', '#6a8f7b', '#b58863', '#5f8596', '#8f7b72', '#7185a8', '#a68378']
// Real signed-in user + invited Gmail addresses; no hardcoded demo teammates.
const realMembers = computed(() => {
  const email = auth.user?.email || ''
  const name = auth.displayName || (email ? email.split('@')[0] : 'You')
  const initials = getInitials(name, 'YO')
  return [{ name, initials, color: '#25316D', email }]
})
function initialsForEmail(email) {
  const handle = String(email || '').split('@')[0] || ''
  return getInitials(handle, '??')
}
const QUICK_SIZES = [2, 3, 4, 5, 6]

const fileName = ref('')
const fileSize = ref(0)
const fileMimeType = ref('')
const fileBase64 = ref('')
const pastedText = ref('')
const detectedDueDate = ref('')
const teamSize = ref(Math.max(1, Math.min(12, Number(s.teamSize) || 4)))
const dragging = ref(false)
const saving = ref(false)
const fileInput = ref(null)
const error = ref('')

const MAX_FILE_BYTES = 6 * 1024 * 1024

// ===== Manual Add Member by Email =====
// Teammates added directly by email on this screen. They join the live avatar
// preview, are listed as removable chips, and receive a Brevo workspace invite
// email when the project is created.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const invitedMembers = ref([])
const manualEmail = ref('')
const manualEmailError = ref('')
const manualEmailInput = ref(null)

function addInvitedMembers(rawInput) {
  manualEmailError.value = ''
  // Accept a single email or a comma/semicolon-separated list
  const candidates = String(rawInput || '')
    .split(/[,;\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
  if (!candidates.length) return
  const selfEmail = String(auth.user?.email || '').toLowerCase()
  const added = []
  for (const email of candidates) {
    if (!EMAIL_PATTERN.test(email)) {
      manualEmailError.value = `"${email}" is not a valid email address.`
      continue
    }
    if (email === selfEmail || invitedMembers.value.some((m) => m.email === email)) {
      manualEmailError.value = `${email} is already on this team.`
      continue
    }
    if (invitedMembers.value.length + added.length >= 12) {
      manualEmailError.value = 'A team can have at most 12 members.'
      break
    }
    added.push({
      email,
      name: email.split('@')[0],
      initials: initialsForEmail(email),
      color: EXTRA_COLORS[(invitedMembers.value.length + added.length) % EXTRA_COLORS.length]
    })
  }
  if (!added.length) return
  invitedMembers.value.push(...added)
  manualEmail.value = ''
  // Keep the team-size counter accurate: auto-increment (max 12) so the
  // "N people in this team" pill and avatar row include manually added members.
  const required = 1 + assignedWorkspaceMembers.value.length + invitedMembers.value.length
  if (teamSize.value < required) teamSize.value = Math.min(12, required)
}

function addManualEmail() {
  addInvitedMembers(manualEmail.value)
  if (manualEmailError.value) manualEmailInput.value?.focus()
}

function onManualEmailPaste(event) {
  const text = event.clipboardData?.getData('text') || ''
  // Multi-email paste is captured and split; single emails type/paste normally
  if (/[,;\s]/.test(text.trim())) {
    event.preventDefault()
    addInvitedMembers(text)
  }
}

function removeInvitedMember(email) {
  invitedMembers.value = invitedMembers.value.filter((m) => m.email !== email)
  manualEmailError.value = ''
}

const selectedWorkspaceId = ref('')
const assignedWorkspaceMembers = ref([])
const workspaceMode = ref('existing') // 'existing' | 'new'
const showAllWorkspaces = ref(false)
const syncNotice = ref('')
let syncingFromWorkspace = false
const newWorkspaceName = ref('')
const newInviteDraft = ref('')
const newWorkspaceInviteEmails = ref([])

const authorizedWorkspaces = computed(() =>
  filterWorkspacesForTeamSize(s.workspaceHierarchy || [], {
    teamSize: teamSize.value,
    user: auth.user,
    isDemoMode,
    showAll: true
  })
)

const matchingWorkspaces = computed(() =>
  filterWorkspacesForTeamSize(s.workspaceHierarchy || [], {
    teamSize: teamSize.value,
    user: auth.user,
    isDemoMode,
    showAll: false
  })
)

const visibleWorkspaces = computed(() =>
  showAllWorkspaces.value ? authorizedWorkspaces.value : matchingWorkspaces.value
)

watch(teamSize, (nextSize) => {
  if (syncingFromWorkspace) return
  syncNotice.value = ''
  if (!selectedWorkspaceId.value) return
  const selected = authorizedWorkspaces.value.find((w) => w.id === selectedWorkspaceId.value)
  if (!selected || selected.activeMemberCount !== nextSize) {
    selectedWorkspaceId.value = ''
    assignedWorkspaceMembers.value = []
  }
})

onMounted(async () => {
  if (!s.workspacesLoaded) {
    await s.loadTeamWorkspaces()
  }
  const queryWsId = String(route.query.workspace || '').trim()
  if (queryWsId) {
    const match = authorizedWorkspaces.value.find((w) => w.id === queryWsId)
    if (match) {
      workspaceMode.value = 'existing'
      assignWorkspace(match)
      return
    }
  }
  if (!authorizedWorkspaces.value.length) {
    workspaceMode.value = 'new'
  }
})

function addNewWorkspaceInvite() {
  const email = normalizeEmail(newInviteDraft.value)
  if (!email) {
    error.value = 'Enter a valid email address to invite a teammate.'
    return
  }
  const selfEmail = String(auth.user?.email || '').toLowerCase()
  if (email === selfEmail) {
    error.value = 'You are already the owner of this workspace.'
    return
  }
  if (!newWorkspaceInviteEmails.value.includes(email)) {
    newWorkspaceInviteEmails.value.push(email)
  }
  newInviteDraft.value = ''
  error.value = ''
}

function removeNewWorkspaceInvite(email) {
  newWorkspaceInviteEmails.value = newWorkspaceInviteEmails.value.filter((e) => e !== email)
}

function assignWorkspace(ws) {
  if (selectedWorkspaceId.value === ws.id) {
    selectedWorkspaceId.value = ''
    assignedWorkspaceMembers.value = []
    syncNotice.value = ''
    return
  }
  const activeMembers = getActiveWorkspaceMembers(ws)
  const activeCount = countActiveWorkspaceMembers(ws)
  selectedWorkspaceId.value = ws.id
  assignedWorkspaceMembers.value = activeMembers.map((m) => ({ ...m }))

  if (activeCount >= 1 && activeCount !== teamSize.value) {
    const prev = teamSize.value
    syncingFromWorkspace = true
    teamSize.value = Math.max(1, Math.min(12, activeCount))
    syncNotice.value = `Team size synced from ${prev} to ${teamSize.value} to match "${ws.name}" (${activeCount} active ${activeCount === 1 ? 'member' : 'members'}).`
    nextTick(() => { syncingFromWorkspace = false })
  } else {
    syncNotice.value = ''
  }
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
const canContinue = computed(() => hasDocument.value)
const previewMembers = computed(() => {
  // When an existing workspace is selected, show ONLY actual selected active
  // workspace members — never pad with placeholder "Member N" entries.
  if (selectedWorkspaceId.value && assignedWorkspaceMembers.value.length) {
    return assignedWorkspaceMembers.value.map((m, idx) => ({
      name: m.name || m.email || `Member ${idx + 1}`,
      initials: m.initials || initialsForEmail(m.email || m.name),
      color: m.color || EXTRA_COLORS[idx % EXTRA_COLORS.length],
      invited: false
    }))
  }

  const known = [...realMembers.value, ...invitedMembers.value]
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

function isReadableTextFile(file) {
  return /^(text\/|application\/(json|xml|javascript))/i.test(file.type || '') || /\.(txt|md|markdown|csv|json)$/i.test(file.name || '')
}

async function runMetadataDetection(force = false) {
  if (!hasDocument.value) return
  if (!force && metadataEditedByUser.value && projectName.value.trim()) return
  const seq = ++detectSeq
  const textToInspect = pastedText.value.trim() || extractedFileText.value.trim()
  detectingMetadata.value = true
  extractionWarning.value = ''
  const run = (async () => {
    try {
      const res = await detectProjectMetadata({
        documentText: textToInspect,
        fileName: fileName.value,
        fileMimeType: fileMimeType.value,
        fileBase64: fileBase64.value
      })
      if (seq !== detectSeq) return
      const fallback = inferProjectMetadataFallback({ text: textToInspect, fileName: fileName.value })
      if (!metadataEditedByUser.value || !projectName.value.trim()) {
        projectName.value = String(res?.projectName || fallback.projectName || '').trim().slice(0, 60)
      }
      if (!metadataEditedByUser.value || !projectCourse.value.trim()) {
        projectCourse.value = String(res?.course ?? fallback.course ?? '').trim().slice(0, 60)
      }
      if (res?.dueDate) detectedDueDate.value = String(res.dueDate).trim()
      if (res?.extractedText && !extractedFileText.value) {
        extractedFileText.value = String(res.extractedText).slice(0, 36000)
      }
      if (res?.structuredFacts) {
        detectedStructuredFacts.value = res.structuredFacts
      }
      if (Array.isArray(res?.extractionWarnings) && res.extractionWarnings.length) {
        extractionWarning.value = res.extractionWarnings[0]
      }
    } catch {
      if (seq !== detectSeq) return
      const fallback = inferProjectMetadataFallback({ text: textToInspect, fileName: fileName.value })
      if (!metadataEditedByUser.value || !projectName.value.trim()) {
        projectName.value = fallback.projectName
      }
      if (!metadataEditedByUser.value || !projectCourse.value.trim()) {
        projectCourse.value = fallback.course
      }
    } finally {
      if (seq === detectSeq) {
        detectingMetadata.value = false
        inFlightDetectPromise = null
      }
    }
  })()
  inFlightDetectPromise = run
  return run
}

watch(pastedText, (val) => {
  if (pasteDetectTimer) clearTimeout(pasteDetectTimer)
  if (!String(val || '').trim()) return
  pasteDetectTimer = setTimeout(() => {
    if (!metadataEditedByUser.value) runMetadataDetection()
  }, 550)
})

onBeforeUnmount(() => {
  if (pasteDetectTimer) clearTimeout(pasteDetectTimer)
})

function readFile(file) {
  if (file.size > MAX_FILE_BYTES) {
    error.value = 'That file is too large. Please attach a document under 6 MB.'
    return
  }
  error.value = ''
  fileName.value = file.name
  fileSize.value = file.size
  fileMimeType.value = file.type || (/\.pdf$/i.test(file.name) ? 'application/pdf' : 'application/octet-stream')
  extractedFileText.value = ''
  if (mode.value === 'create' && !metadataEditedByUser.value) {
    projectName.value = ''
    projectCourse.value = ''
  }

  if (isReadableTextFile(file)) {
    const textReader = new FileReader()
    textReader.onload = () => {
      if (typeof textReader.result === 'string') {
        extractedFileText.value = textReader.result.slice(0, 18000)
      }
    }
    textReader.readAsText(file)
  }

  const reader = new FileReader()
  reader.onload = () => {
    if (typeof reader.result === 'string') {
      const comma = reader.result.indexOf(',')
      fileBase64.value = comma !== -1 ? reader.result.slice(comma + 1) : reader.result
      runMetadataDetection()
    }
  }
  reader.readAsDataURL(file)
}

function clearFile() {
  detectSeq++
  inFlightDetectPromise = null
  detectingMetadata.value = false
  fileName.value = ''
  fileSize.value = 0
  fileMimeType.value = ''
  fileBase64.value = ''
  extractedFileText.value = ''
  detectedDueDate.value = ''
  detectedStructuredFacts.value = null
  extractionWarning.value = ''
  if (!pastedText.value.trim() && !metadataEditedByUser.value) {
    projectName.value = mode.value === 'edit' ? (s.project?.name || '') : ''
    projectCourse.value = mode.value === 'edit' ? (s.project?.course || '') : ''
  }
}

async function continueToAnalysis() {
  if (saving.value) return
  if (!hasDocument.value) {
    error.value = 'Add a document first: drop a file or paste your brief above.'
    return
  }
  // If metadata/text extraction for an uploaded file is still settling, wait briefly (up to 3.5s)
  // so extracted text, deadline, and structured facts persist cleanly with the project.
  if (inFlightDetectPromise) {
    await Promise.race([
      inFlightDetectPromise.catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 3500))
    ])
  }
  if (!projectName.value.trim()) {
    const fallback = inferProjectMetadataFallback({
      text: pastedText.value.trim() || extractedFileText.value.trim(),
      fileName: fileName.value
    })
    projectName.value = fallback.projectName
    if (!projectCourse.value.trim()) projectCourse.value = fallback.course
  }
  const resolvedName = projectName.value.trim() || inferProjectMetadataFallback({
    text: pastedText.value.trim() || extractedFileText.value.trim(),
    fileName: fileName.value
  }).projectName
  const resolvedCourse = projectCourse.value.trim()

  saving.value = true
  error.value = ''
  try {
    const selfEmail = String(auth.user?.email || '').toLowerCase()
    const manualEmails = invitedMembers.value
      .map((m) => normalizeEmail(m.email))
      .filter((e) => e && e !== selfEmail)
    const workspaceInviteEmails = assignedWorkspaceMembers.value
      .map((m) => normalizeEmail(m.email))
      .filter((e) => e && e !== selfEmail && !manualEmails.includes(e))
    const allInviteEmails = [...new Set([...manualEmails, ...workspaceInviteEmails])]
    const docContent = pastedText.value.trim() || extractedFileText.value.trim()
    let targetProjectId = s.selected

    if (mode.value === 'create') {
      const useExisting = workspaceMode.value === 'existing' && Boolean(selectedWorkspaceId.value)
      if (workspaceMode.value === 'existing' && !selectedWorkspaceId.value) {
        error.value = authorizedWorkspaces.value.length
          ? 'Select an existing workspace below, or switch to "Create new workspace".'
          : 'No existing workspace is selected. Click "Create a new workspace" to confirm creating one.'
        return
      }
      const participantKeys = useExisting
        ? assignedWorkspaceMembers.value.map((m) => m.id || m.email || m.name).filter(Boolean)
        : null
      const wsNameForNew = !useExisting
        ? (newWorkspaceName.value.trim() || resolvedName)
        : ''
      const inviteListForNew = !useExisting
        ? [...new Set([...newWorkspaceInviteEmails.value, ...manualEmails])]
        : []

      const id = await s.addProject({
        name: resolvedName,
        course: resolvedCourse,
        ...(detectedDueDate.value ? { due: detectedDueDate.value } : {}),
        budget: 0,
        ...(useExisting
          ? { workspaceId: selectedWorkspaceId.value, participantKeys }
          : { createWorkspaceName: wsNameForNew, inviteEmails: inviteListForNew })
      })
      if (!id) {
        error.value = 'Could not create the project. Try again in a moment.'
        return
      }
      targetProjectId = id
      // Also invite any manually added emails when reusing an existing workspace
      if (useExisting && manualEmails.length) {
        for (const email of manualEmails) {
          await s.inviteMember(email)
        }
      }
      const ok = s.saveContributionSetup({
        fileName: fileName.value,
        fileSize: fileSize.value,
        fileMimeType: fileMimeType.value,
        fileBase64: fileBase64.value,
        content: docContent,
        extractedFacts: detectedStructuredFacts.value,
        teamSize: useExisting ? assignedWorkspaceMembers.value.length : teamSize.value,
        assignedMembers: useExisting ? assignedWorkspaceMembers.value : [],
        // create mode lands on the AI task-distribution review screen:
        // enterSpace=false keeps the stage at 'analysis' so TaskDistributionPage
        // mounts in "AI-distributed tasks" review mode with the doc + team
        // roster already loaded (analysis auto-runs on mount).
        enterSpace: false
      })
      if (!ok) {
        error.value = 'Add a document first: drop a file or paste your brief above.'
        return
      }
      if (useExisting) {
        const ws = authorizedWorkspaces.value.find((w) => w.id === selectedWorkspaceId.value)
        const extra = manualEmails.length ? ` (+${manualEmails.length} invited)` : ''
        s.notify(`Created "${resolvedName}" inside "${ws?.name || 'your workspace'}"${extra} — analyzing your document now.`)
      } else {
        const invited = inviteListForNew.length
        s.notify(`Created "${resolvedName}" in new workspace "${wsNameForNew}"${invited ? ` with ${invited} invited ${invited === 1 ? 'teammate' : 'teammates'}` : ''} — analyzing your document now.`)
      }
      invitedMembers.value = []
    } else {
      if (resolvedName !== (s.project?.name || '') || resolvedCourse !== (s.project?.course || '')) {
        await s.updateProjectDetails({ name: resolvedName, course: resolvedCourse })
      }
      if (detectedDueDate.value && s.project && (!s.project.due || s.project.due === 'TBD')) {
        s.project.due = detectedDueDate.value
      }
      for (const email of allInviteEmails) {
        await s.inviteMember(email)
      }
      const ok = s.saveContributionSetup({
        fileName: fileName.value,
        fileSize: fileSize.value,
        fileMimeType: fileMimeType.value,
        fileBase64: fileBase64.value,
        content: docContent,
        extractedFacts: detectedStructuredFacts.value,
        teamSize: teamSize.value,
        assignedMembers: assignedWorkspaceMembers.value,
        enterSpace: true
      })
      if (!ok) {
        error.value = 'Add a document first: drop a file or paste your brief above.'
        return
      }
      targetProjectId = s.selected
      s.notify(`Saved setup for "${resolvedName}" — analyzing your document now.`)
      invitedMembers.value = []
    }

    // Both create and edit/assign-team modes land on the AI task-distribution
    // review screen; "Save to overview" there transitions to the dashboard
    // when the user confirms.
    // Re-assert the stage: addProject()'s selectProject/loadProjects chain
    // defaults a new shared project's stage to 'dashboard', and that async
    // work can settle after saveContributionSetup ran — keep 'analysis' so
    // guards/watchers don't bounce /distribution back to /dashboard.
    // The ILMU document analysis itself is deduplicated per project+document
    // and persisted across navigation/refresh.
    s.setOverviewStage('analysis')
    lockAnalysisRoute(2000)
    console.log('[SetupDebug] Enter project space -> /distribution?stage=analysis', {
      mode: mode.value,
      selected: s.selected,
      stage: s.overviewStage,
      docBytes: docContent.length,
      fileAttached: Boolean(fileName.value)
    })
    await router.replace('/distribution?stage=analysis')
    console.log('[SetupDebug] navigation settled at', router.currentRoute.value.fullPath)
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
  unlockAnalysisRoute()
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
      <p class="setup-subtitle">Upload or paste your assignment brief, enter your project details, and set how many people are in one team.</p>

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
        <div class="form-grid">
          <label class="span-all">
            Project name
            <input
              v-model="projectName"
              maxlength="60"
              :placeholder="detectingMetadata ? 'Reading document…' : 'e.g. Sustainable campus app'"
              @input="metadataEditedByUser = true"
            />
          </label>
          <label class="span-all">
            Course or label
            <input
              v-model="projectCourse"
              maxlength="60"
              :placeholder="detectingMetadata ? 'Reading document…' : 'Optional, e.g. ENV302'"
              @input="metadataEditedByUser = true"
            />
          </label>
        </div>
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
            {{ selectedWorkspaceId ? assignedWorkspaceMembers.length : teamSize }} {{ (selectedWorkspaceId ? assignedWorkspaceMembers.length : teamSize) === 1 ? 'person' : 'people' }} in this team
            <template v-if="assignedWorkspaceMembers.length">
              · Assigned from workspace ({{ assignedWorkspaceMembers.map(m => m.name).join(', ') }})
            </template>
          </span>
        </div>

        <!-- Manual Add Member by Email -->
        <div class="setup-manual-invite">
          <h3 class="setup-manual-title">Add members directly by email</h3>
          <p class="setup-manual-sub">They'll receive a workspace invitation email as soon as the project is created.</p>
          <div class="setup-manual-row">
            <input
              ref="manualEmailInput"
              v-model="manualEmail"
              type="email"
              class="setup-manual-input"
              placeholder="teammate@example.com"
              aria-label="Teammate email address"
              @keyup.enter.prevent="addManualEmail"
              @paste="onManualEmailPaste"
            />
            <button type="button" class="setup-manual-add" @click="addManualEmail">
              <Icon name="Plus" :size="14" />Add
            </button>
          </div>
          <p v-if="manualEmailError" class="setup-manual-error" role="alert">{{ manualEmailError }}</p>
          <div v-if="invitedMembers.length" class="setup-manual-chips">
            <span v-for="m in invitedMembers" :key="m.email" class="setup-manual-chip">
              <span class="setup-manual-chip-avatar" :style="{ background: m.color }">{{ m.initials }}</span>
              <span class="setup-manual-chip-email" :title="m.email">{{ m.email }}</span>
              <button type="button" class="setup-manual-chip-remove" :aria-label="`Remove ${m.email}`" @click="removeInvitedMember(m.email)">×</button>
            </span>
          </div>
        </div>

        <!-- Workspace Selection: Use existing workspace vs Create new workspace -->
        <div v-if="mode === 'create'" class="setup-ws-mode-block">
          <div class="setup-ws-mode-tabs" role="tablist" aria-label="Workspace selection mode">
            <button
              type="button"
              role="tab"
              class="setup-ws-mode-tab"
              :class="{ active: workspaceMode === 'existing' }"
              :aria-selected="workspaceMode === 'existing'"
              @click="workspaceMode = 'existing'"
            >
              <Icon name="Folder" :size="14" />
              <span>Use existing workspace</span>
            </button>
            <button
              type="button"
              role="tab"
              class="setup-ws-mode-tab"
              :class="{ active: workspaceMode === 'new' }"
              :aria-selected="workspaceMode === 'new'"
              @click="workspaceMode = 'new'; selectedWorkspaceId = ''; assignedWorkspaceMembers = []; syncNotice = ''"
            >
              <Icon name="Plus" :size="14" />
              <span>Create new workspace</span>
            </button>
          </div>

          <div v-if="workspaceMode === 'existing'" class="setup-ws-match-box">
            <div class="setup-ws-match-head setup-ws-match-head-row">
              <div>
                <strong>
                  {{ showAllWorkspaces ? `All existing workspaces (${authorizedWorkspaces.length})` : `Workspaces with ${teamSize} active ${teamSize === 1 ? 'member' : 'members'} (${matchingWorkspaces.length})` }}
                </strong>
                <small>Reuses the workspace ID and active members — no duplicate workspace or extra invitations.</small>
              </div>
              <button
                v-if="authorizedWorkspaces.length"
                type="button"
                class="setup-ws-showall-btn"
                @click="showAllWorkspaces = !showAllWorkspaces"
              >
                {{ showAllWorkspaces ? `Match ${teamSize} only` : `Show all (${authorizedWorkspaces.length})` }}
              </button>
            </div>

            <p v-if="syncNotice" class="setup-ws-sync-note" role="status">
              <Icon name="Info" :size="13" />
              <span>{{ syncNotice }}</span>
            </p>

            <div v-if="visibleWorkspaces.length" class="setup-ws-cards">
              <div
                v-for="ws in visibleWorkspaces"
                :key="ws.id"
                class="setup-ws-card"
                :class="{ selected: selectedWorkspaceId === ws.id }"
              >
                <div class="setup-ws-card-top">
                  <div>
                    <strong>{{ ws.name }}</strong>
                    <span>
                      {{ ws.activeMemberCount }} active {{ ws.activeMemberCount === 1 ? 'member' : 'members' }}
                      · {{ ws.projects.length }} {{ ws.projects.length === 1 ? 'project' : 'projects' }}
                      <em v-if="!ws.matchesTeamSize" class="setup-ws-size-diff"> · differs from {{ teamSize }} selected</em>
                    </span>
                  </div>
                  <button
                    type="button"
                    class="setup-ws-select-btn"
                    :class="{ active: selectedWorkspaceId === ws.id }"
                    @click="assignWorkspace(ws)"
                  >
                    {{ selectedWorkspaceId === ws.id ? 'Selected' : 'Use workspace' }}
                  </button>
                </div>
                <div class="setup-ws-members">
                  <button
                    v-for="m in ws.activeMembers"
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

            <div v-else class="setup-ws-empty-state">
              <p class="setup-ws-empty-hint" style="margin: 0;">
                No existing workspaces with {{ teamSize }} active members.
              </p>
              <div class="setup-ws-empty-actions">
                <button
                  type="button"
                  class="setup-ws-select-btn"
                  @click="workspaceMode = 'new'; selectedWorkspaceId = ''; assignedWorkspaceMembers = []; syncNotice = ''"
                >
                  Create a new workspace
                </button>
                <button
                  v-if="authorizedWorkspaces.length"
                  type="button"
                  class="setup-ws-showall-btn"
                  @click="showAllWorkspaces = true"
                >
                  View all existing workspaces ({{ authorizedWorkspaces.length }})
                </button>
              </div>
            </div>
          </div>

          <div v-else class="setup-ws-match-box">
            <div class="setup-ws-match-head">
              <strong>New workspace details</strong>
              <small>Creates one reusable team workspace and puts this project inside it. You can add more projects to it later.</small>
            </div>
            <label class="setup-ws-new-field">
              <span>Workspace name</span>
              <input
                v-model="newWorkspaceName"
                type="text"
                maxlength="50"
                :placeholder="projectName || 'e.g. SECV3032 Group 4'"
              />
            </label>
            <div class="setup-invite-row">
              <input
                v-model="newInviteDraft"
                type="email"
                placeholder="Invite teammate by Gmail (optional)"
                aria-label="Invite teammate email"
                @keydown.enter.prevent="addNewWorkspaceInvite"
              />
              <button type="button" class="setup-invite-add" @click="addNewWorkspaceInvite">
                <Icon name="UserPlus" :size="14" />
                <span>Add</span>
              </button>
            </div>
            <div v-if="newWorkspaceInviteEmails.length" class="setup-invite-chips">
              <span v-for="em in newWorkspaceInviteEmails" :key="em" class="setup-invite-chip">
                <span>{{ em }}</span>
                <button type="button" class="setup-invite-remove" :aria-label="`Remove ${em}`" @click="removeNewWorkspaceInvite(em)">×</button>
              </span>
            </div>
          </div>
        </div>
      </div>

      <p v-if="error" class="setup-error" role="alert">{{ error }}</p>

      <div class="setup-actions">
        <button type="button" class="setup-ghost" @click="goBack">Back</button>
        <button v-if="mode === 'create'" type="button" class="setup-ghost" @click="skipSetup">Skip setup</button>
        <button type="button" class="setup-primary" :disabled="saving || !canContinue" @click="continueToAnalysis">
          {{ saving ? 'Entering workspace…' : (mode === 'create' ? 'Enter project space' : 'Save & enter space') }}
          <Icon name="ArrowRight" :size="15" />
        </button>
      </div>
    </section>
  </div>
</template>
