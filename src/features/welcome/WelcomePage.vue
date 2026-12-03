<script setup>
import { onMounted, ref } from 'vue'
import Icon from '../../components/Icon.vue'
const cards = [
  { id: 'deadlines', icon: 'CalendarClock', target: 'calendar',
    title: 'Upcoming deadlines', accent: 'blue',
    lines: ['Design review · Fri 10 AM', 'Final report · Mon 5 PM'] },
  { id: 'schedule', icon: 'CalendarDays', target: 'calendar',
    title: 'Weekly schedule', accent: 'lavender',
    lines: ['Mon stand-up · Library, 2 PM', 'Wed workshop · Studio B'] },
  { id: 'checklist', icon: 'ListTodo', target: 'tasks',
    title: 'Project checklist', accent: 'mint',
    lines: ['Draft outline — done', 'Collect survey data'] },
  { id: 'reminder', icon: 'BellRing', target: 'reminders',
    title: 'Reminder', accent: 'peach',
    lines: ['Nudge Sarah about the slides', 'Book the recording room'] },
  { id: 'team', icon: 'Users', target: 'team',
    title: 'Team members', accent: 'rose',
    lines: ['Yun, Aiman, Mei, Kiran', 'Everyone sees one plan'] }
]
const sections = [
  { key: 'calendar', icon: 'CalendarDays', name: 'Calendar', note: 'Deadlines and weekly events settle into one shared schedule.' },
  { key: 'tasks', icon: 'ListTodo', name: 'Tasks', note: 'The checklist becomes a board where every step has an owner.' },
  { key: 'reminders', icon: 'BellRing', name: 'Reminders', note: 'Little pings arrive at the right moment, never as a wall of messages.' },
  { key: 'team', icon: 'Users', name: 'Team workspace', note: 'Your whole team lands in one calm, shared view of the work.' }
]
const settleSection = ref(null)
const settled = ref(false)
function settle() {
  settled.value = true
}
function seeHowItWorks() {
  settle()
  requestAnimationFrame(() => {
    document.querySelector('.welcome-settle .settle-anchor')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  })
}
onMounted(() => {
  const el = settleSection.value
  if (!el || typeof IntersectionObserver === 'undefined') return
  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) {
      settle()
      observer.disconnect()
    }
  }, { threshold: 0.3 })
  observer.observe(el)
})
</script>
<template>
 <div class="welcome-page">
  <section class="welcome-sky" :class="{ settled }">
   <nav class="welcome-nav" aria-label="Welcome navigation">
    <RouterLink to="/" class="welcome-brand"><Icon name="RefreshCw" :size="20"/>GroupSync</RouterLink>
    <div class="welcome-links"><button class="nav-link" type="button" @click="seeHowItWorks">How it works</button><RouterLink to="/login">Sign in</RouterLink></div>
    <RouterLink to="/login" class="nav-cta">Explore the workspace</RouterLink>
   </nav>

   <div class="welcome-intro">
    <span class="welcome-eyebrow"><Icon name="Sparkles" :size="15"/>A little less chaos. A lot more together.</span>
    <h1>Great work.<br>Better together.</h1>
    <p>One calm space for your group project.<br>Clear tasks, shared time, and a companion who keeps you in sync.</p>
    <div class="welcome-actions">
     <RouterLink to="/login" class="button welcome-primary">Find your flow</RouterLink>
     <button class="welcome-how" type="button" @click="seeHowItWorks"><Icon name="Play" :size="15"/>See how it works</button>
    </div>
    <span class="welcome-caption">Explore the interactive demo. No account needed.</span>
   </div>

   <div class="hero-cards" aria-hidden="true">
    <div v-for="(card, i) in cards" :key="card.id" class="hero-card" :class="`pos-${i + 1} accent-${card.accent}`" :data-card="card.id">
     <span class="hero-card-icon"><Icon :name="card.icon" :size="17"/></span>
     <strong>{{ card.title }}</strong>
     <p v-for="line in card.lines" :key="line">{{ line }}</p>
    </div>
   </div>

   <svg class="hero-mascot" viewBox="0 0 120 108" role="img" aria-label="Syncy, the GroupSync mascot">
    <g class="mascot-body">
     <circle cx="60" cy="46" r="40" fill="#1f2d59"/>
     <ellipse cx="60" cy="58" rx="25" ry="22" fill="#f7f4ff" opacity=".94"/>
     <circle class="mascot-dot dot-left" cx="49" cy="44" r="4.4" fill="#f7f4ff"/>
     <circle class="mascot-dot dot-right" cx="71" cy="44" r="4.4" fill="#f7f4ff"/>
     <path d="M56 56 Q60 53 64 56 Q65 58.5 60 61.5 Q55 58.5 56 56Z" fill="#1f2d59"/>
     <circle class="mascot-beacon" cx="60" cy="11" r="5" fill="#8f9fe8"/>
     <line x1="60" y1="16" x2="60" y2="6" stroke="#1f2d59" stroke-width="3.5" stroke-linecap="round"/>
    </g>
   </svg>
   <span class="hero-mascot-note" aria-hidden="true">Syncy keeps an eye on things.</span>
  </section>

  <section ref="settleSection" class="welcome-settle" aria-label="How it works">
   <div class="settle-anchor"></div>
   <div class="settle-head">
    <span class="welcome-eyebrow"><Icon name="Sparkles" :size="15"/>From scattered to settled</span>
    <h2>Everything snaps into place.</h2>
    <p>Every card floating above finds its home in your workspace — in one calm, continuous motion.</p>
   </div>
   <div class="settle-grid">
    <div v-for="section in sections" :key="section.key" class="settle-card" :class="{ settled }" :data-slot="section.key">
     <span class="settle-icon"><Icon :name="section.icon" :size="20"/></span>
     <strong>{{ section.name }}</strong>
     <p>{{ section.note }}</p>
     <div class="settle-pop" :data-pop="section.key" aria-hidden="true"></div>
    </div>
   </div>
   <RouterLink class="button primary settle-cta" to="/login">Find your flow</RouterLink>
  </section>

  <section class="welcome-companion" id="how-it-works">
   <span class="welcome-note">A friendly face in your corner.</span>
   <h2>Meet Syncy.<br>Your team’s little extra.</h2>
   <p>A gentle nudge when a deadline needs attention.<br>A little celebration when the work comes together.</p>
   <div class="welcome-principles">
    <div><Icon name="ListTodo"/><h3>A clear next step</h3><p>Give every task an owner and room to move forward.</p></div>
    <div><Icon name="CalendarDays"/><h3>Time, well shared</h3><p>Bring meetings and milestones into one calendar.</p></div>
    <div><Icon name="Sparkles"/><h3>A thoughtful check-in</h3><p>See project signals without another wall of messages.</p></div>
   </div>
   <RouterLink class="button primary" to="/login">Meet your workspace</RouterLink>
   <small class="welcome-demo-note">An interactive design demo. AI and live integrations are coming later.</small>
  </section>

  <footer class="welcome-footer">
   <span class="welcome-brand"><Icon name="RefreshCw" :size="18"/>GroupSync</span>
   <span>Stay connected. Stay in sync.</span>
   <RouterLink to="/login">Enter demo</RouterLink>
  </footer>
 </div>
</template>
