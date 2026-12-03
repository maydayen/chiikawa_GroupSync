<script setup>
import { ref } from 'vue'
import Icon from '../../components/Icon.vue'
import Otter from '../../components/Otter.vue'
const audience = ref('team')
</script>
<template>
 <div class="welcome-page">
  <section class="welcome-sky">
   <div class="sky-cloud cloud-left" aria-hidden="true"></div><div class="sky-cloud cloud-right" aria-hidden="true"></div>
   <nav class="welcome-nav" aria-label="Welcome navigation">
    <RouterLink to="/" class="welcome-brand"><Icon name="RefreshCw" :size="20"/>GroupSync</RouterLink>
    <div class="welcome-links"><a href="#how-it-works" @click.prevent="$el.querySelector('#how-it-works').scrollIntoView({behavior:undefined})">How it works</a><RouterLink to="/dashboard">Start a project</RouterLink></div>
    <RouterLink to="/dashboard" class="nav-cta">Explore the workspace</RouterLink>
   </nav>
   <div class="welcome-intro"><span class="welcome-eyebrow"><Icon name="Sparkles" :size="15"/>A little less chaos. A lot more together.</span><h1>Great work.<br>Better together.</h1><p>One calm space for your group project.<br>Clear tasks, shared time, and a companion who keeps you in sync.</p><RouterLink to="/dashboard" class="button welcome-primary">Find your flow</RouterLink><span class="welcome-caption">Explore the interactive demo. No account needed.</span></div>
   <div class="audience-switch" aria-label="Choose your perspective"><button :class="{chosen:audience==='team'}" :aria-pressed="audience==='team'" @click="audience='team'">For the whole team</button><button :class="{chosen:audience==='you'}" :aria-pressed="audience==='you'" @click="audience='you'">For your peace of mind</button></div>
   <div class="welcome-preview"><div class="preview-task glass-sample"><span class="sample-eyebrow">{{audience==='team'?'ONE SHARED PLAN':'YOUR NEXT STEP'}}</span><h3>{{audience==='team'?'Everyone knows their part.':'Know what matters today.'}}</h3><div class="sample-row"><span class="sample-check">✓</span>Research & discovery<span class="badge status-done">Completed</span></div><div class="sample-row"><span class="sample-check open-check"></span>Bring the story together<span class="badge status-progress">In progress</span></div></div><div class="preview-meeting glass-sample"><span class="sample-eyebrow">A MOMENT TO CONNECT</span><div class="preview-date"><strong>03</strong><div><h3>A little team time.</h3><p>Thursday · 2:00 PM</p></div></div><div class="preview-avatars"><span>YL</span><span>AT</span><span>ML</span><span>SK</span><small>Better when we’re together.</small></div></div></div>
  </section>
  <section class="welcome-companion" id="how-it-works"><div class="companion-orbit" aria-hidden="true"></div><Otter state="normal"/><span class="welcome-note">A friendly face in your corner.</span><h2>Meet Syncy.<br>Your team’s little extra.</h2><p>A gentle nudge when a deadline needs attention.<br>A little celebration when the work comes together.</p><div class="welcome-principles"><div><Icon name="ListTodo"/><h3>A clear next step</h3><p>Give every task an owner and room to move forward.</p></div><div><Icon name="CalendarDays"/><h3>Time, well shared</h3><p>Bring meetings and milestones into one calendar.</p></div><div><Icon name="Sparkles"/><h3>A thoughtful check-in</h3><p>See project signals without another wall of messages.</p></div></div><RouterLink class="button primary" to="/dashboard">Meet your workspace</RouterLink><small class="welcome-demo-note">Describe your project and let Syncy help plan the work.</small></section>
  <footer class="welcome-footer"><span class="welcome-brand"><Icon name="RefreshCw" :size="18"/>GroupSync</span><span>Stay connected. Stay in sync.</span><RouterLink to="/dashboard">Start a project</RouterLink></footer>
 </div>
</template>
