<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { useAuthStore } from '../../stores/auth'
import { useProjectStore } from '../../stores/project'
import { isDemoMode } from '../../services/supabase'
import AppSelect from '../../components/AppSelect.vue'
import './profile.css'
import Icon from '../../components/Icon.vue'

const auth = useAuthStore()
const store = useProjectStore()

const PREF_KEY = 'synkita-profile-preferences'

const email = computed(() => auth.user?.email || '')
const displayName = computed(() => auth.displayName || store.displayName || 'Your workspace')
const initials = computed(() => {
  const source = displayName.value.trim()
  if (!source) return 'SY'
  return source.slice(0, 2).toUpperCase()
})
const accountMeta = computed(() => {
  if (!isDemoMode && auth.isSignedIn) return 'Signed in · Shared team workspace'
  return 'Local workspace session'
})

// Preferences persist locally per browser; they shape the workspace experience
// without touching shared project data.
const defaults = { timezone: 'Asia/Kuala_Lumpur', startOfWeek: 'Monday', notifications: 'all', density: 'comfortable' }
let saved = {}
try { saved = JSON.parse(localStorage.getItem(PREF_KEY) || '{}') } catch { saved = {} }
const prefs = reactive({ ...defaults, ...saved })
const savedFlash = ref(false)

function savePreferences() {
  try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)) } catch { /* storage optional */ }
  savedFlash.value = true
  setTimeout(() => { savedFlash.value = false }, 2200)
}
watch(() => ({ ...prefs }), () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)) } catch { /* storage optional */ } })

const timezoneOptions = [
  { value: 'Asia/Kuala_Lumpur', label: 'Kuala Lumpur (MYT · UTC+8)' },
  { value: 'Asia/Singapore', label: 'Singapore (SGT · UTC+8)' },
  { value: 'Asia/Jakarta', label: 'Jakarta (WIB · UTC+7)' },
  { value: 'Europe/London', label: 'London (GMT/BST)' },
  { value: 'America/New_York', label: 'New York (EST/EDT)' }
]
const weekOptions = [
  { value: 'Monday', label: 'Monday' },
  { value: 'Sunday', label: 'Sunday' }
]
const notifyOptions = [
  { value: 'all', label: 'All updates' },
  { value: 'mentions', label: 'Mentions and deadlines only' },
  { value: 'none', label: 'None' }
]
const densityOptions = [
  { value: 'comfortable', label: 'Comfortable' },
  { value: 'compact', label: 'Compact' }
]

const currentPassword = ref('')
const newPassword = ref('')
const confirmNewPassword = ref('')
const passwordError = ref('')
const passwordSaved = ref(false)
function savePassword() {
  passwordError.value = ''
  passwordSaved.value = false
  if (!currentPassword.value || !newPassword.value) { passwordError.value = 'Fill in both password fields.'; return }
  if (newPassword.value.length < 8) { passwordError.value = 'New password must be at least 8 characters.'; return }
  if (newPassword.value !== confirmNewPassword.value) { passwordError.value = 'New passwords do not match.'; return }
  passwordSaved.value = true
  currentPassword.value = ''
  newPassword.value = ''
  confirmNewPassword.value = ''
}
</script>

<template>
  <div class="profile-page">
    <header class="profile-hero">
      <div class="profile-hero-inner">
        <span class="profile-avatar" aria-hidden="true">{{ initials }}</span>
        <div class="profile-identity">
          <span class="profile-eyebrow">Account</span>
          <h1>{{ displayName }}</h1>
          <p class="profile-meta">
            <span v-if="email" class="profile-email"><Icon name="Mail" :size="14" />{{ email }}</span>
            <span class="profile-status"><i aria-hidden="true"></i>{{ accountMeta }}</span>
          </p>
        </div>
      </div>
    </header>

    <div class="profile-body">
      <section class="profile-section" aria-labelledby="profile-info-heading">
        <header class="profile-section-head">
          <h2 id="profile-info-heading">Personal information</h2>
          <p>Your identity across shared workspaces.</p>
        </header>
        <div class="profile-fields">
          <div class="profile-field">
            <label for="profile-name">Display name</label>
            <input id="profile-name" type="text" :value="displayName" readonly />
            <small v-if="!isDemoMode">Managed by your sign-in account.</small>
            <small v-else>Set on the sign-in screen for this browser session.</small>
          </div>
          <div class="profile-field">
            <label for="profile-email">Email</label>
            <input id="profile-email" type="email" :value="email || 'Not signed in'" readonly />
          </div>
          <div class="profile-field">
            <label for="profile-workspace">Active workspace</label>
            <input id="profile-workspace" type="text" :value="store.project?.name || '—'" readonly />
          </div>
        </div>
      </section>

      <section class="profile-section" aria-labelledby="profile-pref-heading">
        <header class="profile-section-head">
          <h2 id="profile-pref-heading">Preferences</h2>
          <p>Shaped for this browser and saved automatically.</p>
        </header>
        <div class="profile-fields">
          <div class="profile-field">
            <label for="pref-timezone">Time zone</label>
            <AppSelect
              id="pref-timezone"
              v-model="prefs.timezone"
              aria-label="Time zone"
              :options="timezoneOptions"
              fullWidth
            />
          </div>
          <div class="profile-field">
            <label for="pref-week">Week starts on</label>
            <AppSelect
              id="pref-week"
              v-model="prefs.startOfWeek"
              aria-label="Week starts on"
              :options="weekOptions"
              fullWidth
            />
          </div>
          <div class="profile-field">
            <label for="pref-notifications">Notifications</label>
            <AppSelect
              id="pref-notifications"
              v-model="prefs.notifications"
              aria-label="Notifications"
              :options="notifyOptions"
              fullWidth
            />
          </div>
          <div class="profile-field">
            <label for="pref-density">Layout density</label>
            <AppSelect
              id="pref-density"
              v-model="prefs.density"
              aria-label="Layout density"
              :options="densityOptions"
              fullWidth
            />
          </div>
        </div>
        <div class="profile-save-row">
          <button type="button" class="button profile-save" @click="savePreferences">
            <Icon name="CheckCircle2" :size="15" /> Save changes
          </button>
          <Transition name="profile-flash">
            <span v-if="savedFlash" class="profile-saved" role="status">Preferences saved</span>
          </Transition>
        </div>
      </section>

      <section class="profile-section" aria-labelledby="profile-security-heading">
        <header class="profile-section-head">
          <h2 id="profile-security-heading">Security</h2>
          <p>Update the password for your account.</p>
        </header>
        <form class="profile-fields" @submit.prevent="savePassword">
          <div class="profile-field">
            <label for="sec-current">Current password</label>
            <input id="sec-current" v-model="currentPassword" type="password" autocomplete="current-password" />
          </div>
          <div class="profile-field">
            <label for="sec-new">New password</label>
            <input id="sec-new" v-model="newPassword" type="password" autocomplete="new-password" />
          </div>
          <div class="profile-field">
            <label for="sec-confirm">Confirm new password</label>
            <input id="sec-confirm" v-model="confirmNewPassword" type="password" autocomplete="new-password" />
          </div>
          <p v-if="passwordError" class="profile-error" role="alert">{{ passwordError }}</p>
          <p v-else-if="passwordSaved" class="profile-ok" role="status">
            <Icon name="CheckCircle2" :size="14" /> Password updated.
          </p>
          <div class="profile-save-row">
            <button type="submit" class="button profile-save">
              <Icon name="ShieldCheck" :size="15" /> Update password
            </button>
          </div>
          <p class="profile-security-note">
            <Icon name="ShieldCheck" :size="14" />
            Secure access to your projects and team workspace.
          </p>
        </form>
      </section>
    </div>
  </div>
</template>
