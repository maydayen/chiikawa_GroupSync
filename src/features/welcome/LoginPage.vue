<script setup>
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { useProjectStore } from '../../stores/project'
import { startDemoSession } from '../../stores/demoSession'
import { useAuthStore } from '../../stores/auth'
import { isDemoMode } from '../../services/supabase'
import Otter from '../../components/Otter.vue'
import Icon from '../../components/Icon.vue'
const router=useRouter(),name=ref(''),email=ref(''),busy=ref(false),error=ref(''),linkSent=ref(false)
const auth=useAuthStore()
// Returning users land on their project's dashboard; a first-time (unplanned)
// project goes to the setup screen instead.
function entryRoute(){const store=useProjectStore();return (store.overviewStages[store.selected]||(store.project?.onboarded?'dashboard':'setup'))==='setup'?'/setup?create=1':'/dashboard'}
async function enter(){if(busy.value)return;busy.value=true;error.value='';startDemoSession();const store=useProjectStore();store.displayName=name.value.trim();try{await router.push(entryRoute())}catch{error.value='Could not open the workspace. Please try again.'}finally{busy.value=false}}
async function google(){error.value='';const ok=await auth.signInWithGoogle();if(!ok&&auth.error)error.value=auth.error;else if(ok){useProjectStore().displayName=auth.displayName;await router.push(entryRoute())}}
async function magicLink(){if(busy.value)return;busy.value=true;error.value='';const ok=await auth.signInWithMagicLink(email.value.trim());busy.value=false;if(ok)linkSent.value=true;else error.value=auth.error||'Could not send the sign-in link.'}
</script>
<template><div class="login-page"><RouterLink to="/" class="login-brand welcome-brand"><Icon name="RefreshCw"/>GroupSync</RouterLink><div class="login-card"><div class="login-art"><span class="welcome-note">GOOD TO HAVE YOU HERE</span><Otter :state="busy?'thinking':'normal'"/><h2>Your team.<br>Your little corner of calm.</h2><p>I’m Syncy. Let’s make room for good work.</p><span class="login-art-footer">STAY CONNECTED. STAY IN SYNC.</span></div><form class="login-form" @submit.prevent="isDemoMode?enter():$event.preventDefault()"><span class="eyebrow">A FRESH START</span><h1>Welcome back.</h1><p>Your next great project starts with a little togetherness.</p>
<template v-if="!isDemoMode">
  <button type="button" class="button google-button" :disabled="busy" @click="google"><svg width="17" height="17" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.5 2.5 30.1 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.8 6.1C12.3 13.2 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.9 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.9c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7.2-10.1 7.2-17.6z"/><path fill="#FBBC05" d="M10.4 28.7c-.5-1.5-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6.1C1 16.5 0 20.1 0 24s1 7.5 2.6 10.8l7.8-6.1z"/><path fill="#34A853" d="M24 48c6.1 0 11.3-2 15.1-5.5l-7.6-5.9c-2.1 1.4-4.7 2.3-7.5 2.3-6.3 0-11.7-3.7-13.6-9l-7.8 6.1C6.5 42.6 14.6 48 24 48z"/></svg>Continue with Google</button>
  <div class="login-divider"><span>or with email</span></div>
  <label for="magic-email">Email address</label><input id="magic-email" v-model="email" type="email" autocomplete="email" required placeholder="you@gmail.com"><button type="button" class="button" :disabled="busy||!email.trim()||auth.loading" @click="magicLink">{{linkSent?'Check your inbox ✓':busy?'Sending link…':'Email me a sign-in link'}}</button>
  <p v-if="linkSent" class="login-success" role="status">Sign-in link sent to {{email}}. Open it on any device to join your team's workspace.</p>
  <p v-if="error" class="login-error" role="alert">{{error}}</p>
  <div class="login-divider"><span>or try the demo</span></div>
</template>
<label v-if="isDemoMode" for="demo-name">What should we call you? <small>(optional)</small></label><input v-if="isDemoMode" id="demo-name" v-model="name" autocomplete="given-name" maxlength="60" placeholder="Your first name"><button v-if="isDemoMode" class="button primary" :disabled="busy">{{busy?'Opening your workspace…':'Continue to demo workspace'}}<Icon name="Sparkles" :size="17"/></button>
<p v-if="isDemoMode && error" class="login-error" role="alert">{{error}}</p>
<div class="login-disclaimer"><Icon name="Info" :size="17"/><span v-if="isDemoMode">This is a demo sign-in. No password is collected and no account is created. Your demo session stays in this browser tab.</span><span v-else>Signing in with your Gmail gives you a shared team workspace: everyone sees the same projects, tasks, and schedule.</span></div><RouterLink to="/" class="login-back">Back to GroupSync</RouterLink></form></div><p class="login-footer">Less chasing. More creating.</p></div></template>
