<script setup>
import { useCalendarStore } from '../../stores/calendar.js'
import { useAvailabilityStore } from '../../stores/availability.js'
import { resetDemoDates } from '../../stores/demoDates.js'
import { computed, reactive, ref, watch } from 'vue'
import { Check, Moon } from 'lucide-vue-next'
import { useAuthStore } from '../../stores/auth'
import { useProjectStore } from '../../stores/project'
import { useThemeStore, readStoredPreferences, writeStoredPreferences } from '../../stores/theme'
import { isDemoMode } from '../../services/supabase'
import AppSelect from '../../components/AppSelect.vue'
import './profile.css'
import Icon from '../../components/Icon.vue'

const auth = useAuthStore()
const store = useProjectStore()
const themeStore = useThemeStore()
function resetSamples(){if(window.confirm('Reset the sample dates in this demo project? Other projects and user-created rows will stay unchanged.'))resetDemoDates(store,useCalendarStore(),useAvailabilityStore())}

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
const saved = readStoredPreferences()
const prefs = reactive({
  timezone: saved.timezone || defaults.timezone,
  startOfWeek: saved.startOfWeek || defaults.startOfWeek,
  notifications: saved.notifications || defaults.notifications,
  density: saved.density || defaults.density
})
const savedFlash = ref(false)
const themeFlash = ref('')
let themeFlashTimer = null

function selectTheme(id) {
  themeStore.setTheme(id)
  themeFlash.value = `Applied ${themeStore.currentTheme.name}`
  if (themeFlashTimer) clearTimeout(themeFlashTimer)
  themeFlashTimer = setTimeout(() => { themeFlash.value = '' }, 2000)
}

function resetAppearanceTheme() {
  themeStore.resetTheme()
  themeFlash.value = 'Restored default'
  if (themeFlashTimer) clearTimeout(themeFlashTimer)
  themeFlashTimer = setTimeout(() => { themeFlash.value = '' }, 2000)
}

function savePreferences() {
  writeStoredPreferences({ ...prefs, theme: themeStore.themeId })
  savedFlash.value = true
  setTimeout(() => { savedFlash.value = false }, 2200)
}
watch(() => ({ ...prefs }), () => { writeStoredPreferences({ ...prefs }) })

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

      <section class="profile-section appearance-section" aria-labelledby="profile-appearance-heading">
        <header class="profile-section-head appearance-section-head">
          <div>
            <h2 id="profile-appearance-heading">Appearance</h2>
            <p>Choose a workspace theme for this browser. Public sign-in pages keep Synkita’s original branding.</p>
          </div>
          <div class="appearance-head-actions">
            <Transition name="profile-flash">
              <span v-if="themeFlash" class="profile-saved" role="status">{{ themeFlash }}</span>
            </Transition>
            <button
              type="button"
              class="appearance-reset-btn"
              :disabled="themeStore.isDefault"
              @click="resetAppearanceTheme"
            >
              <Icon name="RotateCcw" :size="13" />
              <span>Reset to Original Aurora</span>
            </button>
          </div>
        </header>

        <!-- Live workspace preview reflecting active theme CSS variables immediately -->
        <div class="appearance-live-preview" aria-label="Live workspace theme preview">
          <div class="live-mini-shell" aria-hidden="true">
            <div class="live-mini-sidebar">
              <div class="live-mini-brand">
                <span class="live-mini-logo"></span>
                <span class="live-mini-dot"></span>
              </div>
              <div class="live-mini-nav active">
                <i></i>
                <span></span>
              </div>
              <div class="live-mini-nav">
                <i></i>
                <span></span>
              </div>
              <div class="live-mini-nav">
                <i></i>
                <span></span>
              </div>
            </div>
            <div class="live-mini-canvas">
              <div class="live-mini-topbar">
                <span class="live-mini-crumb"></span>
                <span class="live-mini-cta"></span>
              </div>
              <div class="live-mini-cards">
                <div class="live-mini-card primary">
                  <span></span>
                  <div class="live-mini-bar">
                    <i style="width: 48%; background: #7FC9A1;"></i>
                    <i style="width: 24%; background: #7C97C9;"></i>
                    <i style="width: 14%; background: #D8B268;"></i>
                  </div>
                </div>
                <div class="live-mini-card accent">
                  <span></span>
                  <b></b>
                </div>
              </div>
              <div class="live-mini-rows">
                <span></span>
                <span></span>
              </div>
            </div>
          </div>

          <div class="live-preview-meta">
            <div class="live-preview-badges">
              <span class="live-collection-pill" :class="themeStore.currentTheme.collection">
                {{ themeStore.currentTheme.collection === 'special' ? 'Special Edition' : 'Classic' }}
              </span>
              <span v-if="themeStore.isDefault" class="live-default-pill">Default</span>
              <span v-if="themeStore.isDark" class="live-dark-pill">
                <Moon :size="11" :stroke-width="2.2" aria-hidden="true" />
                Dark mode
              </span>
            </div>
            <strong>{{ themeStore.currentTheme.name }}</strong>
            <p>{{ themeStore.currentTheme.subtitle }}</p>
            <div class="live-swatches" aria-hidden="true">
              <i
                v-for="(hex, idx) in themeStore.currentTheme.swatches"
                :key="idx"
                :style="{ background: hex }"
              ></i>
            </div>
          </div>
        </div>

        <!-- Collection 1: Classic -->
        <div class="theme-collection-group">
          <div class="theme-collection-head">
            <h3>Classic</h3>
            <span>Timeless soft workspace palettes</span>
          </div>
          <div class="theme-grid" role="radiogroup" aria-label="Classic themes">
            <button
              v-for="theme in themeStore.classicThemes"
              :key="theme.id"
              type="button"
              role="radio"
              class="theme-card"
              :class="{ selected: themeStore.themeId === theme.id }"
              :aria-checked="themeStore.themeId === theme.id"
              @click="selectTheme(theme.id)"
            >
              <span class="theme-swatch" :style="{ background: theme.previewBg }" aria-hidden="true">
                <span v-if="theme.isDefault" class="theme-badge-default">Default</span>
                <span v-if="themeStore.themeId === theme.id" class="theme-check-badge">
                  <Check :size="12" :stroke-width="2.6" />
                </span>
              </span>
              <span class="theme-card-copy">
                <strong>{{ theme.name }}</strong>
                <small>{{ theme.subtitle }}</small>
              </span>
            </button>
          </div>
        </div>

        <!-- Collection 2: Special Edition -->
        <div class="theme-collection-group">
          <div class="theme-collection-head">
            <div class="theme-collection-title-row">
              <h3>Special Edition</h3>
              <span class="special-edition-tag">Mesh collection</span>
            </div>
            <span>Luminous organic mesh gradients &amp; dark mode</span>
          </div>
          <div class="theme-grid" role="radiogroup" aria-label="Special Edition themes">
            <button
              v-for="theme in themeStore.specialThemes"
              :key="theme.id"
              type="button"
              role="radio"
              class="theme-card is-special"
              :class="{ selected: themeStore.themeId === theme.id, 'is-dark-card': theme.isDark }"
              :aria-checked="themeStore.themeId === theme.id"
              @click="selectTheme(theme.id)"
            >
              <span class="theme-swatch" :style="{ background: theme.previewBg }" aria-hidden="true">
                <span v-if="theme.isDark" class="theme-badge-dark">
                  <Moon :size="11" :stroke-width="2.2" />
                  <span>Dark</span>
                </span>
                <span v-if="themeStore.themeId === theme.id" class="theme-check-badge">
                  <Check :size="12" :stroke-width="2.6" />
                </span>
              </span>
              <span class="theme-card-copy">
                <strong>{{ theme.name }}</strong>
                <small>{{ theme.subtitle }}</small>
              </span>
            </button>
          </div>
        </div>
      </section>

      <section class="profile-section" aria-labelledby="profile-pref-heading">
        <header class="profile-section-head">
          <h2 id="profile-pref-heading">Preferences</h2>
          <button v-if="isDemoMode && store.project.demo" type="button" class="button secondary" @click="resetSamples">Reset demo dates</button>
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
