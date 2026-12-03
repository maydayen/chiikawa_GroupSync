<script setup>
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { useProjectStore } from '../../stores/project'
import { startDemoSession } from '../../stores/demoSession'
import Otter from '../../components/Otter.vue'
import Icon from '../../components/Icon.vue'
const router=useRouter(),name=ref(''),busy=ref(false),error=ref('')
async function enter(){if(busy.value)return;busy.value=true;error.value='';startDemoSession();const store=useProjectStore();store.displayName=name.value.trim();store.setOverviewStage('dashboard');try{await router.push('/dashboard')}catch{error.value='Could not open the workspace. Please try again.'}finally{busy.value=false}}
</script>
<template><div class="login-page"><RouterLink to="/" class="login-brand welcome-brand"><Icon name="RefreshCw"/>GroupSync</RouterLink><div class="login-card"><div class="login-art"><span class="welcome-note">GOOD TO HAVE YOU HERE</span><Otter :state="busy?'thinking':'normal'"/><h2>Your team.<br>Your little corner of calm.</h2><p>I’m Syncy. Let’s make room for good work.</p><span class="login-art-footer">STAY CONNECTED. STAY IN SYNC.</span></div><form class="login-form" @submit.prevent="enter"><span class="eyebrow">A FRESH START</span><h1>Welcome back.</h1><p>Your next great project starts with a little togetherness.</p><label for="demo-name">What should we call you? <small>(optional)</small></label><input id="demo-name" v-model="name" autocomplete="given-name" maxlength="60" placeholder="Your first name"><button class="button primary" :disabled="busy">{{busy?'Opening your workspace…':'Continue to demo workspace'}}<Icon name="Sparkles" :size="17"/></button><p v-if="error" class="login-error" role="alert">{{error}}</p><div class="login-disclaimer"><Icon name="Info" :size="17"/><span>This is a demo sign-in. No password is collected and no account is created. Your demo session stays in this browser tab.</span></div><RouterLink to="/" class="login-back">Back to GroupSync</RouterLink></form></div><p class="login-footer">Less chasing. More creating.</p></div></template>
