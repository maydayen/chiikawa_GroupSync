<script setup>
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useProjectStore } from '../../stores/project'
import { useAuthStore } from '../../stores/auth'
import { normalizeEmail } from '../../stores/supabaseMaps'
import Panel from '../../components/Panel.vue'
import Icon from '../../components/Icon.vue'

const s = useProjectStore(), auth = useAuthStore(), router = useRouter()
const name = ref(''), course = ref(''), due = ref(''), budget = ref(0)
const pendingEmails = ref([]), emailInput = ref(''), emailError = ref('')
const creating = ref(false)

const emailCount = computed(() => pendingEmails.value.length)

function addEmail() {
  const normalized = normalizeEmail(emailInput.value)
  if (!normalized) {
    emailError.value = 'Enter a valid email address, e.g. teammate@gmail.com.'
    return
  }
  if (pendingEmails.value.some((e) => e === normalized)) {
    emailError.value = `${normalized} is already on the list.`
    return
  }
  pendingEmails.value.push(normalized)
  emailInput.value = ''
  emailError.value = ''
}

function removeEmail(email) {
  pendingEmails.value = pendingEmails.value.filter((e) => e !== email)
}

async function createProject() {
  if (!name.value.trim()) {
    s.notify('Give the project a name before creating it.')
    return
  }
  creating.value = true
  const id = await s.addProject({
    name: name.value.trim(),
    course: course.value.trim(),
    due: due.value,
    budget: budget.value
  })
  creating.value = false
  if (!id) return
  for (const email of pendingEmails.value) {
    // Invites are scoped to the new project, so switch first.
    s.selected = id
    await s.inviteMember(email)
  }
  s.notify(`Created ${name.value.trim()}${emailCount.value ? ` and invited ${emailCount.value} ${emailCount.value === 1 ? 'teammate' : 'teammates'}` : ''}.`)
  pendingEmails.value = []
  name.value = ''; course.value = ''; due.value = ''; budget.value = 0
  router.push('/dashboard')
}
</script>
<template>
<div class="page-heading">
  <div>
    <p class="eyebrow">START SOMETHING TOGETHER</p>
    <h1>Create a new project<span class="accent">.</span></h1>
    <p>Set up the workspace, then invite your teammates by email. Everyone you invite sees the same tasks, schedule, and budget.</p>
  </div>
</div>
<form class="new-project-page" @submit.prevent="createProject">
  <Panel title="Project details" subtitle="Name it, set the deadline and budget.">
    <div class="form-grid">
      <label class="span-all">Project name<input v-model="name" required maxlength="60" placeholder="e.g. Robotics competition"></label>
      <label>Course or label<input v-model="course" maxlength="60" placeholder="Optional, e.g. ENV302"></label>
      <label>Deadline<input v-model="due" type="date" :min="s.today"></label>
      <label>Budget (RM)<input v-model.number="budget" type="number" min="0" step="0.01" placeholder="0.00"></label>
    </div>
  </Panel>
  <Panel title="Invite teammates" :subtitle="auth.isSignedIn ? 'They join as soon as they sign in with this email.' : 'Demo mode: invites are remembered for this session only.'">
    <div class="invite-row">
      <input v-model="emailInput" type="email" placeholder="teammate@gmail.com" aria-label="Teammate email" @keydown.enter.prevent="addEmail">
      <button type="button" class="button secondary" @click="addEmail"><Icon name="UserPlus" :size="15"/>Add</button>
    </div>
    <p v-if="emailError" class="invite-error" role="alert">{{emailError}}</p>
    <p v-else-if="emailCount" class="invite-hint">{{emailCount}} {{emailCount === 1 ? 'teammate will be invited' : 'teammates will be invited'}} when you create the project.</p>
    <div v-if="emailCount" class="invite-chips">
      <span v-for="email in pendingEmails" :key="email" class="invite-chip">{{email}}<button type="button" class="invite-remove" :aria-label="`Remove ${email}`" @click="removeEmail(email)"><Icon name="X" :size="12"/></button></span>
    </div>
  </Panel>
  <div class="create-actions">
    <button type="button" class="button secondary" @click="router.push('/dashboard')">Cancel</button>
    <button class="button primary" :disabled="creating || !name.trim()">{{creating ? 'Creating project…' : 'Create project'}}<Icon name="Sparkles" :size="15"/></button>
  </div>
</form>
</template>
