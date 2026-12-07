<script setup>
// /#/invite?token=... — lands here from the emailed Accept Invitation link.
// Verifies the token against accept_invite_by_token after sign-in, then
// redirects into the workspace. The token survives the OAuth round-trip via
// sessionStorage (the page URL may not).
import { onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { supabase, isDemoMode } from '../../services/supabase'
import { useAuthStore } from '../../stores/auth'
import { useProjectStore } from '../../stores/project'
import Icon from '../../components/Icon.vue'
import './invite.css'

const PENDING_TOKEN_KEY = 'synkita:pending-invite-token'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const s = useProjectStore()

const state = ref('checking') // checking | needs-signin | accepting | done | error
const errorMessage = ref('')
const acceptedProjectId = ref(null)
const isWorkspaceInvite = ref(false)

function saveToken(token) {
  if (token) sessionStorage.setItem(PENDING_TOKEN_KEY, token)
}

function takeStoredToken() {
  const token = sessionStorage.getItem(PENDING_TOKEN_KEY)
  if (token) sessionStorage.removeItem(PENDING_TOKEN_KEY)
  return token
}

async function accept(token) {
  if (!token) {
    state.value = 'error'
    errorMessage.value = 'This invitation link is missing its token. Ask your teammate to resend the invite.'
    return
  }
  state.value = 'accepting'
  errorMessage.value = ''
  try {
    if (String(token).startsWith('ws-') || String(token).startsWith('member-')) {
      isWorkspaceInvite.value = true
      await s.acceptWorkspaceInvite(token)
      state.value = 'done'
      router.replace('/dashboard')
      return
    }
    const { data, error } = await supabase.rpc('accept_invite_by_token', { invite_token: token })
    if (error) throw error
    acceptedProjectId.value = data
    state.value = 'done'
    await s.loadWorkspace({ force: true })
    await s.loadTeamWorkspaces({ force: true })
    if (data) {
      await s.selectProject(data)
      s.setOverviewStage('dashboard')
      const joinedProj = s.projects.find((p) => p.id === data)
      const joinedWs = s.teamWorkspaces.find((w) => w.id === joinedProj?.workspaceId || w.linkedProjectId === data)
      const who = auth.displayName || auth.user?.email || 'A teammate'
      const label = joinedWs?.name || joinedProj?.name || 'the workspace'
      await s.broadcastInviteAccepted({
        workspaceId: joinedWs?.id || joinedProj?.workspaceId || '',
        projectId: data,
        workspaceName: label,
        userName: who,
        userEmail: auth.user?.email || '',
        userId: auth.user?.id || ''
      })
      s.notifyMemberAcceptedOnce({
        key: `accept:${joinedWs?.id || data}:${auth.user?.id || auth.user?.email || who}`,
        message: `${who} accepted the invitation and joined "${label}".`
      })
    }
    router.replace('/dashboard')
  } catch (err) {
    state.value = 'error'
    errorMessage.value = err?.message || 'Could not accept this invitation.'
  }
}

async function continueWithGoogle() {
  const token = takeStoredToken()
  saveToken(token) // keep it for the post-OAuth return
  const ok = await auth.signInWithGoogle()
  if (!ok) errorMessage.value = auth.error || 'Could not start Google sign-in.'
}

onMounted(async () => {
  if (isDemoMode) {
    state.value = 'error'
    errorMessage.value = 'Invitation links only work in the signed-in shared workspace.'
    return
  }
  if (!auth.ready) await auth.init()

  // The email link carries the token in the URL; preserve it across the
  // sign-in round-trip (OAuth redirects can change the query string).
  const urlToken = route.query.token
  if (urlToken) saveToken(urlToken)
  const token = urlToken || takeStoredToken()
  if (String(token || '').startsWith('ws-')) isWorkspaceInvite.value = true

  if (!auth.isSignedIn) {
    state.value = 'needs-signin'
    return
  }
  await accept(token)
})
</script>
<template>
  <div class="invite-page">
    <section class="invite-card" aria-live="polite">
      <div class="invite-otter">🦦</div>

      <template v-if="state === 'checking' || state === 'accepting'">
        <h1>{{ state === 'accepting' ? 'Accepting your invitation…' : 'Checking invitation…' }}</h1>
        <p>One moment while we verify your invite.</p>
      </template>

      <template v-else-if="state === 'needs-signin'">
        <h1>{{ isWorkspaceInvite ? "You've been invited to a workspace" : "You've been invited to a project" }}</h1>
        <p>Sign in with the Google account the invitation was sent to, and we'll confirm your membership right away.</p>
        <button type="button" class="button primary invite-cta" @click="continueWithGoogle">
          <Icon name="ArrowRight" :size="15" />
          Continue with Google
        </button>
        <p v-if="errorMessage" class="invite-error" role="alert">{{ errorMessage }}</p>
      </template>

      <template v-else-if="state === 'done'">
        <h1>Welcome to the team! 🎉</h1>
        <p>Your invitation was accepted — taking you to the project dashboard.</p>
      </template>

      <template v-else>
        <h1>We couldn't accept this invitation</h1>
        <p>{{ errorMessage }}</p>
        <p class="invite-hint">
          Make sure you're signed in with the email the invite was sent to, then open the link again.
        </p>
        <RouterLink to="/login" class="button secondary invite-cta">Go to sign in</RouterLink>
      </template>
    </section>
  </div>
</template>
