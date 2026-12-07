<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Eye, EyeOff } from 'lucide-vue-next'
import { useProjectStore } from '../../stores/project'
import { startDemoSession } from '../../stores/demoSession'
import { useAuthStore } from '../../stores/auth'
import { supabase, isDemoMode } from '../../services/supabase'
import Icon from '../../components/Icon.vue'
import LoginHabitat from './LoginHabitat.vue'
import { submitLogin } from './loginAuth'
import {
  LOGIN_ENV_CHECK_INTERVAL_MS,
  getLoginEnvironmentCopy,
  normalizeLoginEnvironment,
  resolveDevScenePreview,
  resolveLoginEnvironment
} from './loginEnvironment'

const router = useRouter(), route = useRoute(), auth = useAuthStore()
const email = ref(''), password = ref(''), visible = ref(false), busy = ref(false), error = ref(''), notice = ref('')
const focusedField = ref('')
const mode = computed(() => ['signup', 'reset', 'recovery'].includes(route.query.mode) ? route.query.mode : 'signin')
const greetingTag = computed(() => ({
  signin: 'Welcome back',
  signup: 'Nice to meet you',
  reset: 'Need a hand?',
  recovery: 'Almost there'
})[mode.value])
const heading = computed(() => ({
  signin: 'Welcome back.',
  signup: 'Make room for together.',
  reset: 'A fresh start.',
  recovery: 'Choose a new password.'
})[mode.value])
const description = computed(() => ({
  signin: 'Sign in to your shared workspace.',
  signup: 'Create your account. Find your flow.',
  reset: 'We’ll email you a link to reset your password.',
  recovery: 'A new password for your little corner of calm.'
})[mode.value])
const actionLabel = computed(() => ({
  signin: 'Sign in',
  signup: 'Create account',
  reset: 'Send reset link',
  recovery: 'Update password'
})[mode.value])
let subscription
let envTimer
const redirectTo = () => window.location.origin + window.location.pathname + '#/login'

// Automatic local device time-of-day environment (synchronous initial value prevents daytime flash)
const liveEnvironment = ref(resolveLoginEnvironment(new Date()))
const devPreviewOverride = ref(
  import.meta.env.DEV ? resolveDevScenePreview(route.query, import.meta.env.DEV) : null
)
const environment = computed(() => devPreviewOverride.value || liveEnvironment.value)
const envCopy = computed(() => getLoginEnvironmentCopy(environment.value))

function syncEnvironment() {
  const next = resolveLoginEnvironment(new Date())
  if (next !== liveEnvironment.value) liveEnvironment.value = next
}

function onVisibilityChange() {
  if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
    syncEnvironment()
  }
}

if (import.meta.env.DEV) {
  watch(
    () => route.query.scene,
    () => {
      devPreviewOverride.value = resolveDevScenePreview(route.query, import.meta.env.DEV)
    }
  )
}

// Keep the existing planned-project / first-project entry behavior.
function entryRoute() {
  const store = useProjectStore()
  if (!isDemoMode) {
    return store.projects.length > 0 ? '/dashboard' : '/setup?create=1'
  }
  return (store.overviewStages[store.selected] || (store.project?.onboarded ? 'dashboard' : 'setup')) === 'setup' ? '/setup?create=1' : '/dashboard'
}

watch(mode, () => {
  password.value = ''
  visible.value = false
  error.value = ''
  notice.value = ''
  focusedField.value = ''
})

function onFieldFocusOut(event) {
  if (!event.currentTarget.contains(event.relatedTarget)) focusedField.value = ''
}

async function submit() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    const result = await submitLogin(supabase, mode.value, { email: email.value, password: password.value, redirectTo: redirectTo() })
    password.value = ''
    if (result.session?.user) {
      const store = useProjectStore()
      auth.user = result.session.user
      auth.ready = true
      store.displayName = auth.displayName
      if (!isDemoMode) {
        // Fetch ONLY the lightweight authorized project list so we can route immediately
        // to /dashboard or /setup?create=1 while full project data & workspaces hydrate
        // concurrently in the workspace shell (zero blocking on secondary queries).
        try { await store.loadProjects() } catch { /* Enter workspace even if initial fetch fails */ }
      }
      await router.push(entryRoute())
    } else {
      notice.value = result.message
    }
  } catch (cause) {
    error.value = cause.message || 'Could not complete your request. Please try again.'
  } finally {
    busy.value = false
  }
}

async function google() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    const ok = await auth.signInWithGoogle()
    if (!ok) error.value = auth.error || 'Google sign-in is unavailable.'
    // OAuth completes through the existing callback; starting it is not a login.
  } catch {
    error.value = 'Could not connect to Google. Please try again.'
  } finally {
    busy.value = false
  }
}

async function demo() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    startDemoSession()
    await router.push(entryRoute())
  } catch {
    error.value = 'Could not open the workspace. Please try again.'
  } finally {
    busy.value = false
  }
}

onMounted(() => {
  syncEnvironment()
  envTimer = window.setInterval(syncEnvironment, LOGIN_ENV_CHECK_INTERVAL_MS)
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('focus', syncEnvironment)

  if (import.meta.env.DEV) {
    window.__synkitaLoginHabitatPreview = (phase) => {
      devPreviewOverride.value = normalizeLoginEnvironment(phase)
      return environment.value
    }
  }

  if (!supabase) return
  subscription = supabase.auth.onAuthStateChange(event => {
    if (event === 'PASSWORD_RECOVERY') router.replace({ path: '/login', query: { mode: 'recovery' } })
  }).data.subscription
  if (!auth.ready) auth.init().catch(() => { error.value = 'Unable to connect. Please try again.' })
})

onBeforeUnmount(() => {
  if (envTimer) {
    window.clearInterval(envTimer)
    envTimer = null
  }
  document.removeEventListener('visibilitychange', onVisibilityChange)
  window.removeEventListener('focus', syncEnvironment)
  if (import.meta.env.DEV && typeof window !== 'undefined') {
    delete window.__synkitaLoginHabitatPreview
  }
  subscription?.unsubscribe()
})
</script>

<template>
  <div class="login-page" :class="`env-${environment}`" :data-login-environment="environment">
    <div class="login-backdrop backdrop-morning" :class="{ active: environment === 'morning' }" aria-hidden="true" />
    <div class="login-backdrop backdrop-daytime" :class="{ active: environment === 'daytime' }" aria-hidden="true" />
    <div class="login-backdrop backdrop-evening" :class="{ active: environment === 'evening' }" aria-hidden="true" />
    <div class="login-backdrop backdrop-night" :class="{ active: environment === 'night' }" aria-hidden="true" />

    <RouterLink to="/" class="login-brand welcome-brand">Synkita.</RouterLink>
    <div class="login-card">
      <div class="login-art">
        <LoginHabitat
          :busy="busy"
          :mode="mode"
          :environment="environment"
          :focused-field="focusedField"
          :password-visible="visible"
          :has-error="Boolean(error)"
          :has-notice="Boolean(notice)"
        >
          <template #greeting>
            <div class="login-greeting">
              <Transition name="auth-swap" mode="out-in">
                <span :key="mode" class="greeting-eyebrow">{{ greetingTag }}</span>
              </Transition>
              <Transition name="auth-swap" mode="out-in">
                <div :key="environment" class="greeting-copy">
                  <h2>{{ envCopy.greeting }}</h2>
                  <p>{{ envCopy.subtitle }}</p>
                </div>
              </Transition>
            </div>
          </template>
        </LoginHabitat>
      </div>

      <form class="login-form" :aria-busy="busy" @submit.prevent="submit">
        <Transition name="auth-swap" mode="out-in">
          <div :key="mode" class="auth-header">
            <h1>{{ heading }}</h1>
            <p class="login-lede">{{ description }}</p>
          </div>
        </Transition>

        <template v-if="mode === 'signin' || mode === 'signup'">
          <button v-if="!isDemoMode" type="button" class="button google-button" :disabled="busy" @click="google">
            <svg width="17" height="17" viewBox="0 0 48 48" aria-hidden="true">
              <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.5 2.5 30.1 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.8 6.1C12.3 13.2 17.7 9.5 24 9.5z" />
              <path fill="#4285F4" d="M46.9 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.9c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7.2-10.1 7.2-17.6z" />
              <path fill="#FBBC05" d="M10.4 28.7c-.5-1.5-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6.1C1 16.5 0 20.1 0 24s1 7.5 2.6 10.8l7.8-6.1z" />
              <path fill="#34A853" d="M24 48c6.1 0 11.3-2 15.1-5.5l-7.6-5.9c-2.1 1.4-4.7 2.3-7.5 2.3-6.3 0-11.7-3.7-13.6-9l-7.8 6.1C6.5 42.6 14.6 48 24 48z" />
            </svg>
            Continue with Google
          </button>
          <div v-if="!isDemoMode" class="login-divider"><span>or with email</span></div>
        </template>

        <fieldset :disabled="busy">
          <div v-if="mode !== 'recovery'" class="field-group" @focusin="focusedField = 'email'" @focusout="onFieldFocusOut">
            <label for="login-email">Email address</label>
            <input
              id="login-email"
              v-model="email"
              type="email"
              autocomplete="email"
              required
              placeholder="you@example.com"
              :aria-describedby="error ? 'login-error' : undefined"
            >
          </div>
          <div v-if="mode !== 'reset'" class="field-group" @focusin="focusedField = 'password'" @focusout="onFieldFocusOut">
            <div class="password-label">
              <label for="login-password">{{ mode === 'recovery' ? 'New password' : 'Password' }}</label>
              <RouterLink v-if="mode === 'signin'" :to="{ path: '/login', query: { mode: 'reset' } }" @click="busy && $event.preventDefault()">Forgot password?</RouterLink>
            </div>
            <div class="password-field">
              <input
                id="login-password"
                v-model="password"
                :type="visible ? 'text' : 'password'"
                :autocomplete="mode === 'signin' ? 'current-password' : 'new-password'"
                :minlength="mode === 'signup' || mode === 'recovery' ? 8 : undefined"
                required
                :placeholder="mode === 'signup' || mode === 'recovery' ? 'At least 8 characters' : 'Enter your password'"
                :aria-describedby="error ? 'login-error' : undefined"
              >
              <button
                type="button"
                :aria-label="visible ? 'Hide password' : 'Show password'"
                :aria-pressed="visible"
                aria-controls="login-password"
                @click="visible = !visible"
              >
                <component :is="visible ? EyeOff : Eye" :size="19" aria-hidden="true" />
              </button>
            </div>
          </div>
          <button class="button login-cta" :disabled="busy">
            {{ busy ? 'Please wait…' : actionLabel }}
            <Icon name="ArrowRight" :size="16" />
          </button>
        </fieldset>

        <p v-if="error" id="login-error" class="login-error" role="alert">{{ error }}</p>
        <p v-if="notice" class="login-success" role="status">{{ notice }}</p>
        <p v-if="mode === 'signin'" class="login-switch">
          New to Synkita?
          <RouterLink :to="{ path: '/login', query: { mode: 'signup' } }" @click="busy && $event.preventDefault()">Create an account</RouterLink>
        </p>
        <p v-else class="login-switch">
          <RouterLink to="/login" @click="busy && $event.preventDefault()">Back to sign in</RouterLink>
        </p>
        <div v-if="isDemoMode" class="login-preview">
          <span>No account yet? Jump straight into a local workspace.</span>
          <button type="button" :disabled="busy" @click="demo">Continue without an account <span aria-hidden="true">↗</span></button>
        </div>
        <RouterLink to="/" class="login-back">Back to Synkita</RouterLink>
      </form>
    </div>
    <p class="login-footer">Stay connected. Stay in sync.</p>
  </div>
</template>

<style scoped>
.login-page {
  position: relative;
  isolation: isolate;
  min-height: 100dvh;
  gap: 24px;
  background: linear-gradient(130deg, #e7edfb, #f3effa 52%, #d9e1f5);
  color: #1d2c53;
}

.login-backdrop {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 0;
  opacity: 0;
  transition: opacity 0.9s ease;
}

.login-backdrop.active {
  opacity: 1;
}

/* Morning: pale peach, blue & lavender */
.backdrop-morning {
  background:
    radial-gradient(ellipse 56% 48% at 6% 10%, rgba(251, 211, 180, 0.56), transparent 58%),
    radial-gradient(ellipse 54% 46% at 92% 14%, rgba(160, 204, 245, 0.46), transparent 56%),
    radial-gradient(ellipse 58% 48% at 90% 92%, rgba(196, 180, 236, 0.44), transparent 58%),
    linear-gradient(132deg, #f8efe8, #eff2fb 52%, #e6eaf8);
}

/* Daytime: original Synkita Aurora */
.backdrop-daytime {
  background:
    radial-gradient(ellipse at 0 8%, #8faff36b, transparent 52%),
    radial-gradient(ellipse at 95% 90%, #aca0e46b, transparent 53%),
    linear-gradient(130deg, #e7edfb, #f3effa 52%, #d9e1f5);
}

/* Evening: lavender, blush & warm peach */
.backdrop-evening {
  background:
    radial-gradient(ellipse 56% 48% at 4% 12%, rgba(184, 160, 230, 0.52), transparent 56%),
    radial-gradient(ellipse 54% 48% at 92% 16%, rgba(244, 178, 192, 0.48), transparent 56%),
    radial-gradient(ellipse 60% 48% at 88% 92%, rgba(250, 206, 165, 0.54), transparent 58%),
    linear-gradient(132deg, #ede7f8, #f9ecee 50%, #f8eadc);
}

/* Night: deeper periwinkle, indigo & muted violet */
.backdrop-night {
  background:
    radial-gradient(ellipse 58% 50% at 8% 10%, rgba(102, 126, 204, 0.42), transparent 58%),
    radial-gradient(ellipse 56% 48% at 92% 88%, rgba(118, 92, 174, 0.40), transparent 58%),
    radial-gradient(ellipse 52% 44% at 84% 12%, rgba(74, 96, 164, 0.34), transparent 56%),
    linear-gradient(132deg, #243052, #2b2c54 52%, #1d2642);
}

.login-brand { letter-spacing: -.025em; transition: color 0.7s ease; }
.login-page.env-night .login-brand { color: #eef3ff; }
.login-card { grid-template-columns: 1fr 1.08fr; max-width: 1020px; margin: auto; box-shadow: 0 28px 80px #21346020, 0 2px 8px #21346008; transition: border-color 0.7s ease, box-shadow 0.7s ease, background-color 0.7s ease; }
.login-page.env-night .login-card { background: #ffffff; border-color: rgba(214, 224, 252, 0.24); box-shadow: 0 32px 88px rgba(8, 12, 28, 0.48), 0 4px 16px rgba(8, 12, 28, 0.26); }
.login-art { padding: 0; border-right: 1px solid rgba(255, 255, 255, 0.72); justify-content: stretch; align-items: stretch; background: #7ec0f6; min-width: 0; transition: border-color 0.7s ease; }
.login-page.env-night .login-art { border-right-color: rgba(206, 218, 250, 0.16); background: #16203e; }
.login-page.env-morning .login-art { background: #c6e0f6; }
.login-page.env-evening .login-art { background: #d99bb6; }
.login-greeting { position: relative; z-index: 2; }
.greeting-eyebrow { display: inline-block; padding: 4px 12px; margin-bottom: 10px; border-radius: 999px; background: rgba(255, 255, 255, 0.56); border: 1px solid rgba(255, 255, 255, 0.78); backdrop-filter: blur(6px); font-size: .72rem; font-weight: 600; letter-spacing: .04em; color: #1e3b6d; transition: background-color 0.7s ease, border-color 0.7s ease, color 0.7s ease; }
.login-art h2 { font-size: clamp(1.65rem, 2.8vw, 2.15rem); font-weight: 700; letter-spacing: -.015em; word-spacing: .04em; line-height: 1.25; margin: 0 0 8px; color: #13254b; text-shadow: 0 1px 12px rgba(255, 255, 255, 0.48); max-width: none; transition: color 0.7s ease, text-shadow 0.7s ease; }
.login-art p { display: block; color: #213c68; font-size: .95rem; font-weight: 500; line-height: 1.6; letter-spacing: 0; margin: 0 auto; text-shadow: 0 1px 8px rgba(255, 255, 255, 0.45); max-width: none; transition: color 0.7s ease, text-shadow 0.7s ease; }

/* Environment-tuned greeting readability */
.login-page.env-morning .greeting-eyebrow { background: rgba(255, 252, 247, 0.66); border-color: rgba(255, 255, 255, 0.85); color: #263d66; }
.login-page.env-morning .login-art h2 { color: #162a4e; text-shadow: 0 1px 12px rgba(255, 248, 238, 0.62); }
.login-page.env-morning .login-art p { color: #27416b; text-shadow: 0 1px 10px rgba(255, 248, 238, 0.58); }

.login-page.env-evening .greeting-eyebrow { background: rgba(255, 248, 244, 0.62); border-color: rgba(255, 255, 255, 0.78); color: #36285a; }
.login-page.env-evening .login-art h2 { color: #1f1c42; text-shadow: 0 1px 14px rgba(255, 242, 234, 0.58); }
.login-page.env-evening .login-art p { color: #342956; text-shadow: 0 1px 10px rgba(255, 242, 234, 0.54); }

.login-page.env-night .greeting-eyebrow { background: rgba(255, 255, 255, 0.14); border-color: rgba(218, 229, 255, 0.34); color: #eef3ff; }
.login-page.env-night .login-art h2 { color: #f3f6ff; text-shadow: 0 2px 14px rgba(10, 16, 38, 0.55); }
.login-page.env-night .login-art p { color: #d6e0f8; text-shadow: 0 1px 10px rgba(10, 16, 38, 0.5); }

.login-form { padding: 52px 48px; min-width: 0; letter-spacing: 0; background: #ffffff; }
.login-form h1 { font-size: 1.9rem; letter-spacing: -.015em; word-spacing: .04em; line-height: 1.3; margin: 0 0 10px; }
.login-form .login-lede { font-size: .9rem; line-height: 1.7; color: #53617e; margin: 0 0 26px; }
.login-form fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
.login-form label { display: block; font-size: .8125rem; line-height: 1.5; color: #334263; margin: 0 0 9px; }
.login-form input { width: 100%; min-height: 49px; font-size: .875rem; letter-spacing: 0; line-height: 1.5; border: 1px solid #d2daea; border-radius: 11px; padding: 12px 14px; background: #ffffffdb; color: #233354; }
.login-form input::placeholder { color: #727e96; }
.password-label { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 4px 12px; margin-top: 21px; }
.password-label a { font-size: .75rem; color: #4d548e; line-height: 1.5; margin-bottom: 9px; }
.password-field { position: relative; }
.password-field input { padding-right: 50px; }
.password-field button { position: absolute; right: 5px; top: 3px; width: 43px; height: 43px; display: grid; place-items: center; border: 0; border-radius: 8px; background: transparent; color: #596482; }
.password-field button:hover { background: #edf0fa; }
.login-form .login-cta { width: 100%; min-height: 49px; margin-top: 25px; background: linear-gradient(110deg, #20315b, #3e427e); border: 0; letter-spacing: 0; font-size: .875rem; justify-content: center; gap: 10px; }
.login-form .login-cta:hover { background: linear-gradient(110deg, #2c406c, #51538f); transform: translateY(-1px); }
.login-form button:disabled { opacity: .6; transform: none; }
.login-form .google-button { margin: 0; min-height: 47px; font-size: .875rem; letter-spacing: 0; }
.login-form .login-divider { margin: 22px 0; letter-spacing: 0; text-transform: none; color: #626e87; }
.login-form .login-switch { font-size: .8125rem; line-height: 1.7; text-align: center; margin: 23px 0 0; color: #53617e; }
.login-switch a { color: #424c88; font-weight: 600; margin-left: 3px; }
.login-form a:hover, .login-preview button:hover { text-decoration: underline; text-underline-offset: 4px; }
.login-preview { border-top: 1px solid #e1e5f0; margin-top: 25px; padding-top: 18px; display: grid; gap: 8px; text-align: center; font-size: .75rem; line-height: 1.6; color: #626d85; }
.login-preview button { background: transparent; border: 0; color: #465386; padding: 4px; font-size: .8125rem; font-weight: 600; }
.login-back { text-align: center; font-size: .75rem; margin-top: 24px; color: #53617e; }
.login-footer { color: #556380; margin: 0; font-size: .75rem; letter-spacing: .01em; transition: color 0.7s ease; }
.login-page.env-night .login-footer { color: #c4cee8; }
.login-form .login-error, .login-form .login-success { margin: 16px 0 0; padding: 11px 13px; border-radius: 9px; font-size: .8125rem; line-height: 1.65; color: #8d3042; background: #fff0f2; }
.login-form .login-success { color: #296047; background: #edf8f1; }

.auth-swap-enter-active,
.auth-swap-leave-active { transition: opacity .18s ease, transform .18s ease; }
.auth-swap-enter-from { opacity: 0; transform: translateY(4px); }
.auth-swap-leave-to { opacity: 0; transform: translateY(-4px); }

@media (max-width: 900px) { .login-form { padding: 40px 30px; } }
@media (max-width: 767px) {
  .login-page { min-height: 100dvh; padding: 18px 14px 28px; gap: 18px; }
  .login-card { grid-template-columns: 1fr; margin: 0 auto; border-radius: 18px; }
  .login-art { padding: 0; border: 0; min-height: 0; }
  .login-art h2 { font-size: 1.45rem; margin-bottom: 6px; }
  .login-art p { font-size: .875rem; }
  .login-form { padding: 28px 22px; }
  .login-form h1 { font-size: 1.6rem; }
  .login-form input { font-size: 16px; }
}
@media (max-width: 479px) {
  .login-page { padding: 14px 10px 24px; gap: 14px; }
  .login-form { padding: 22px 16px; }
  .login-form h1 { font-size: 1.45rem; }
  .login-preview button { min-height: 40px; }
}

@media (prefers-reduced-motion: reduce) {
  .login-backdrop,
  .login-brand,
  .login-card,
  .login-art,
  .greeting-eyebrow,
  .login-art h2,
  .login-art p,
  .login-footer,
  .auth-swap-enter-active,
  .auth-swap-leave-active { transition: none; }
}
</style>
