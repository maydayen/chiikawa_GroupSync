<script setup>
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useProjectStore } from '../../stores/project'
import { useAuthStore } from '../../stores/auth'
import Icon from '../../components/Icon.vue'
import './setup.css'

const s = useProjectStore()
const auth = useAuthStore()
const router = useRouter()

const EXTRA_COLORS = ['#7c8ea6', '#947e9e', '#6a8f7b', '#b58863', '#5f8596', '#8f7b72', '#7185a8', '#a68378']
const BASE_MEMBERS = [
  { name: 'You', initials: 'YL', color: '#5c79a4' },
  { name: 'Amelia', initials: 'AT', color: '#9a85b6' },
  { name: 'Marcus', initials: 'ML', color: '#629a91' },
  { name: 'Sarah', initials: 'SK', color: '#c69a5c' }
]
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

const hasDocument = computed(() => Boolean(fileName.value || pastedText.value.trim()))
const previewMembers = computed(() => {
  const n = teamSize.value
  return Array.from({ length: n }, (_, i) => {
    if (i < BASE_MEMBERS.length) return { ...BASE_MEMBERS[i] }
    const num = i + 1
    return {
      name: `Member ${num}`,
      initials: `M${num}`,
      color: EXTRA_COLORS[(i - BASE_MEMBERS.length) % EXTRA_COLORS.length]
    }
  })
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
  fileMimeType.value = file.type || 'application/octet-stream'
  const reader = new FileReader()
  reader.onload = () => {
    if (typeof reader.result === 'string') fileBase64.value = reader.result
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
  if (!hasDocument.value) {
    error.value = 'Add a document first: drop a file or paste your brief below.'
    return
  }
  saving.value = true
  error.value = ''
  const ok = s.saveContributionSetup({
    fileName: fileName.value,
    fileSize: fileSize.value,
    fileMimeType: fileMimeType.value,
    fileBase64: fileBase64.value,
    content: pastedText.value.trim(),
    teamSize: teamSize.value
  })
  saving.value = false
  if (!ok) {
    error.value = 'Add a document first: drop a file or paste your brief below.'
    return
  }
  router.push('/analysis')
}

function goBack() {
  router.push('/dashboard')
}
</script>
<template>
  <div class="setup-page">
    <RouterLink to="/dashboard" class="setup-breadcrumb"><Icon name="ArrowLeft" :size="14" />Overview</RouterLink>

    <section class="setup-card" aria-label="Project setup">
      <div class="setup-card-top">
        <button type="button" class="setup-back" @click="goBack"><Icon name="ArrowLeft" :size="14" />Back</button>
        <span class="setup-workspace-pill">{{ s.project?.name || 'Workspace' }}</span>
      </div>

      <h1 class="setup-title">Put your document &amp; choose your team</h1>
      <p class="setup-subtitle">Upload or paste your assignment brief, then set how many people are in one team.</p>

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
          <span class="setup-preview-text">{{ teamSize }} {{ teamSize === 1 ? 'person' : 'people' }} in this team</span>
        </div>
      </div>

      <p v-if="error" class="setup-error" role="alert">{{ error }}</p>

      <div class="setup-actions">
        <button type="button" class="setup-ghost" @click="goBack">Back</button>
        <button type="button" class="setup-primary" :disabled="saving || !hasDocument" @click="continueToAnalysis">
          {{ saving ? 'Preparing analysis…' : 'Continue to analysis' }}
          <Icon name="ArrowRight" :size="15" />
        </button>
      </div>
    </section>
  </div>
</template>
