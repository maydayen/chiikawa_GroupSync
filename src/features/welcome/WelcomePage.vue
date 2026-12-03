<script setup>
import { nextTick, onMounted, ref } from 'vue'
import Icon from '../../components/Icon.vue'
const cards = [
  { id: 'deadlines', target: 'deadlines', title: 'Upcoming deadlines',
    bar: { text: 'Assignment', meta: 'Friday', tone: 'rose' }, foot: '2 tasks remaining' },
  { id: 'schedule', target: 'schedule', title: 'Weekly schedule',
    bars: [ { text: 'Team meeting', meta: '10:00', tone: 'blue' }, { text: 'Discussion', meta: '14:00', tone: 'lavender' } ] },
  { id: 'checklist', target: 'checklist', title: 'Project checklist',
    checks: [ { text: 'Research', done: true }, { text: 'UI design', done: true }, { text: 'Development', done: false } ] },
  { id: 'reminder', target: 'reminder', title: 'Reminder',
    bar: { text: 'Submit the proposal.', tone: 'amber' } },
  { id: 'team', target: 'team', title: 'Team members',
    people: [ { initials: 'A', tone: 'mint' }, { initials: 'M', tone: 'blue' }, { initials: 'H', tone: 'lavender' }, { initials: 'J', tone: 'peach' } ] }
]
const heroCards = ref(null)
const workspace = ref(null)
const stage = ref('scatter') // scatter | settle | replay
const flying = ref(null)
const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

function playSettle() {
  if (reducedMotion) { stage.value = 'settle'; return }
  stage.value = 'settle'
  const originBox = heroCards.value?.getBoundingClientRect()
  requestAnimationFrame(async () => {
    await nextTick()
    // Capture each scattered card's on-screen position before the page scrolls.
    const origins = new Map()
    if (originBox) {
      heroCards.value?.querySelectorAll('[data-card]').forEach(el => {
        const box = el.getBoundingClientRect()
        const rot = getComputedStyle(el).transform
        origins.set(el.dataset.card, {
          left: box.left + window.scrollX,
          top: box.top + window.scrollY,
          width: box.width,
          rotate: rot && rot !== 'none' ? Math.round(Math.asin(new DOMMatrixReadOnly(rot).c) * 180 / Math.PI) : 0
        })
      })
    }
    workspace.value?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    if (!workspace.value) return
    await nextTick()
    // Fly each scattered card from its hero position to its slot in the panel.
    flying.value = cards.map((card, i) => {
      const slot = workspace.value?.querySelector(`[data-slot="${card.id}"]`)
      const from = origins.get(card.id)
      if (!slot || !from) return null
      const slotBox = slot.getBoundingClientRect()
      const slotLeft = slotBox.left + window.scrollX
      const slotTop = slotBox.top + window.scrollY
      return {
        ...card,
        left: from.left,
        top: from.top,
        dx: slotLeft - from.left,
        dy: slotTop - from.top,
        w: from.width,
        rotate: from.rotate,
        delay: i * 130
      }
    }).filter(Boolean)
    const total = 1350 + cards.length * 130
    setTimeout(() => { flying.value = null; stage.value = 'replay' }, total)
  })
}
function replay() {
  stage.value = 'scatter'
  flying.value = null
  requestAnimationFrame(() => playSettle())
}
function seeHowItWorks() {
  stage.value === 'scatter' ? playSettle() : replay()
}
onMounted(() => {
  const el = workspace.value
  if (!el || typeof IntersectionObserver === 'undefined') return
  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) {
      if (stage.value === 'scatter') playSettle()
      observer.disconnect()
    }
  }, { threshold: 0.35 })
  observer.observe(el)
})
</script>
<template>
 <div class="welcome-page">
  <section class="welcome-sky">
   <nav class="welcome-nav" aria-label="Welcome navigation">
    <RouterLink to="/" class="welcome-brand"><span class="brand-gem" aria-hidden="true"></span>GroupSync</RouterLink>
    <div class="welcome-links"><button class="nav-link" type="button" @click="seeHowItWorks">Features</button><span class="nav-dot" aria-hidden="true">·</span><button class="nav-link" type="button" @click="seeHowItWorks">About</button></div>
   </nav>

   <div class="hero-stage">
    <div ref="heroCards" class="hero-cards" :class="{ gone: stage !== 'scatter' }" aria-hidden="true">
     <div v-for="(card, i) in cards" :key="card.id" class="hero-card" :class="`pos-${i + 1}`" :data-card="card.id">
      <strong>{{ card.title }}</strong>
      <template v-if="card.bar"><span class="bar" :class="`tone-${card.bar.tone}`"><em>{{ card.bar.text }}</em><i v-if="card.bar.meta" aria-hidden="true"></i>{{ card.bar.meta }}</span></template>
      <template v-if="card.bars"><span v-for="b in card.bars" :key="b.text" class="bar" :class="`tone-${b.tone}`"><em>{{ b.meta }}</em><i aria-hidden="true"></i>{{ b.text }}</span></template>
      <ul v-if="card.checks" class="check-list">
       <li v-for="c in card.checks" :key="c.text" :class="{ done: c.done }"><span class="check-box" aria-hidden="true">{{ c.done ? '☑' : '☐' }}</span>{{ c.text }}</li>
      </ul>
      <div v-if="card.people" class="people-row">
       <span v-for="p in card.people" :key="p.initials" class="person" :class="`tone-${p.tone}`">{{ p.initials }}</span>
      </div>
     </div>
    </div>

    <div class="welcome-intro">
     <h1><span class="line-strong">Less chaos.</span><br><span class="line-soft">More together.</span></h1>
     <p>Bring your team's tasks, schedules and<br>deadlines together.</p>
     <button class="welcome-how" type="button" @click="seeHowItWorks">See how it works&nbsp;&rarr;</button>
    </div>
   </div>
  </section>

  <section class="welcome-settle" aria-label="How it works">
   <div class="settle-anchor"></div>
   <div class="settle-head" :class="{ revealed: stage !== 'scatter' }">
    <h2>Everything in sync.</h2>
    <p>One workspace. One schedule. Everyone on the same page.</p>
    <button v-if="stage === 'replay'" class="replay-button" type="button" @click="replay">
     <Icon name="RotateCcw" :size="15"/>Replay animation
    </button>
   </div>

   <div ref="workspace" class="workspace-panel" :class="{ revealed: stage !== 'scatter' }">
    <div class="workspace-bar"><strong>Your team workspace</strong><span>This week</span></div>
    <div class="workspace-grid">
     <div v-for="card in cards" :key="card.id" class="slot" :data-slot="card.id" :class="{ filled: stage !== 'scatter' }">
      <strong>{{ card.title }}</strong>
      <template v-if="card.bar"><span class="bar" :class="`tone-${card.bar.tone}`"><em>{{ card.bar.text }}</em><i v-if="card.bar.meta" aria-hidden="true"></i>{{ card.bar.meta }}</span></template>
      <template v-if="card.bars"><span v-for="b in card.bars" :key="b.text" class="bar" :class="`tone-${b.tone}`"><em>{{ b.meta }}</em><i aria-hidden="true"></i>{{ b.text }}</span></template>
      <ul v-if="card.checks" class="check-list">
       <li v-for="c in card.checks" :key="c.text" :class="{ done: c.done }"><span class="check-box" aria-hidden="true">{{ c.done ? '☑' : '☐' }}</span>{{ c.text }}</li>
      </ul>
      <div v-if="card.people" class="people-row">
       <span v-for="p in card.people" :key="p.initials" class="person" :class="`tone-${p.tone}`">{{ p.initials }}</span>
      </div>
      <p v-if="card.foot" class="slot-foot">{{ card.foot }}</p>
     </div>
    </div>
   </div>

   <div class="fly-layer" aria-hidden="true">
    <div v-for="f in flying" :key="f.id" class="fly-card" :style="{ left: f.left + 'px', top: f.top + 'px', '--dx': f.dx + 'px', '--dy': f.dy + 'px', '--fw': f.w + 'px', '--fr': f.rotate + 'deg', animationDelay: f.delay + 'ms' }">
     <strong>{{ f.title }}</strong>
    </div>
   </div>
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
   <span class="welcome-brand"><span class="brand-gem" aria-hidden="true"></span>GroupSync</span>
   <span>Stay connected. Stay in sync.</span>
   <RouterLink to="/login">Enter demo</RouterLink>
  </footer>
 </div>
</template>
