<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import Icon from '../../components/Icon.vue'
import Otter from '../../components/Otter.vue'
import SynkitaLogo from '../../components/SynkitaLogo.vue'
import './welcome-premium.css'

const organized = ref(false)
const arranging = ref(false)
const costTableFixed = ref(false)
const copies = new Map()
const nodes = new Map()
let animations = []
let disposed = false

const modules = [
  {
    id: 'schedule',
    slot: 'schedule',
    tone: 'mint',
    icon: 'CalendarDays',
    problem: 'Schedule conflicts?',
    label: 'Weekly schedule',
    featured: false
  },
  {
    id: 'contributions',
    slot: 'contributions',
    tone: 'purple',
    icon: 'Users',
    problem: 'Unequal contributions?',
    label: 'Team contributions',
    featured: true
  },
  {
    id: 'rubric',
    slot: 'rubric',
    tone: 'blue',
    icon: 'ShieldCheck',
    problem: 'Missing requirements?',
    label: 'Rubric check',
    featured: true
  },
  {
    id: 'checklist',
    slot: 'checklist',
    tone: 'amber',
    icon: 'ListTodo',
    problem: 'Scattered tasks?',
    label: 'Project checklist',
    featured: false
  },
  {
    id: 'deadlines',
    slot: 'deadlines',
    tone: 'rose',
    icon: 'Clock3',
    problem: 'Upcoming deadlines',
    label: 'Upcoming deadlines',
    featured: false
  },
  {
    id: 'syncy',
    slot: 'syncy',
    tone: 'purple',
    icon: 'Sparkles',
    problem: "What's next?",
    label: 'Syncy suggestion',
    featured: false
  }
]

const weekDays = [
  { short: 'M', num: 1, active: false },
  { short: 'T', num: 2, active: false },
  { short: 'W', num: 3, active: false },
  { short: 'T', num: 4, active: true },
  { short: 'F', num: 5, active: false }
]

const contributors = [
  { initials: 'SK', pct: 92, score: '3/3', color: '#456de8' },
  { initials: 'ML', pct: 68, score: '2/3', color: '#279c78' },
  { initials: 'AT', pct: 76, score: '2/3', color: '#7c52de' },
  { initials: 'YL', pct: 88, score: '3/3', color: '#d08232' }
]

const rubricScore = computed(() => (costTableFixed.value ? 100 : 75))
const ringCircumference = 2 * Math.PI * 24
const ringOffset = computed(() => ringCircumference * (1 - rubricScore.value / 100))

function bind(id, node) {
  if (node) nodes.set(id, node)
  else nodes.delete(id)
}

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

// Use unrotated CSS dimensions: bounding-box dimensions include the tilt.
const shapeProperties = [
  'width',
  'height',
  'borderRadius',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'borderWidth',
  'borderColor',
  'backgroundColor'
]

function captureCard(el) {
  const surface = el.querySelector('.gs-surface')
  const rect = surface.getBoundingClientRect()
  const style = getComputedStyle(surface)
  const outer = getComputedStyle(el)
  const transform = new DOMMatrixReadOnly(outer.transform)
  return {
    el,
    surface,
    width: outer.width,
    height: outer.height,
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
    shape: Object.fromEntries(shapeProperties.map((name) => [name, style[name]])),
    angle: (Math.atan2(transform.b, transform.a) * 180) / Math.PI
  }
}

function finishMotion() {
  animations.forEach((animation) => animation.cancel())
  animations = []
  nodes.forEach((el) => {
    el.classList.remove('morphing')
    el.style.removeProperty('width')
    el.style.removeProperty('height')
    el.style.removeProperty('--morph-height')
  })
}

async function arrange() {
  if (arranging.value) return
  const previous = organized.value
  const next = !previous
  if (!next) {
    costTableFixed.value = false
  }
  const moving = !reduced()
  copies.get(previous)?.querySelector('button')?.blur()

  const cards = moving ? [...nodes.values()].map(captureCard) : []
  arranging.value = true
  organized.value = next
  await nextTick()
  if (disposed) return

  if (moving) {
    const destinations = cards.map(({ el }) => captureCard(el))
    const duration = next ? 740 : 520
    const stagger = next ? 16 : 8
    const started = document.timeline.currentTime

    function animate(el, frames, timing) {
      const animation = el.animate(frames, { ...timing, fill: 'both' })
      animation.startTime = started
      animations.push(animation)
    }

    cards.forEach((card, index) => {
      const end = destinations[index]
      const { el, surface } = card
      el.style.width = end.width
      el.style.height = end.height
      el.style.setProperty('--morph-height', end.shape.height)
      el.classList.add('morphing')
      const timing = { duration, delay: index * stagger, easing: 'cubic-bezier(.3,.1,.2,1)' }
      animate(
        el,
        [
          { transform: `translate3d(${card.x - end.x}px,${card.y - end.y}px,0) rotate(${card.angle}deg)` },
          { transform: `translate3d(0,0,0) rotate(${end.angle}deg)` }
        ],
        timing
      )
      animate(surface, [card.shape, end.shape], timing)
    })

    const textTiming = { duration: 360, easing: 'linear' }
    animate(copies.get(previous), [{ opacity: 1 }, { opacity: 0, offset: 0.5 }, { opacity: 0 }], textTiming)
    animate(copies.get(next), [{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }], textTiming)
    await Promise.allSettled(animations.map((animation) => animation.finished))
  }

  if (disposed) return
  finishMotion()
  arranging.value = false
  await nextTick()
  if (!disposed) copies.get(next)?.querySelector('button')?.focus({ preventScroll: true })
}

function onScatteredClick() {
  if (!organized.value && !arranging.value) {
    arrange()
  }
}

function resize() {
  finishMotion()
}

function scrollToFeatures() {
  document.getElementById('features')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

onMounted(() => window.addEventListener('resize', resize, { passive: true }))
onBeforeUnmount(() => {
  disposed = true
  finishMotion()
  window.removeEventListener('resize', resize)
})
</script>

<template>
  <div class="welcome-page welcome-premium">
    <section class="gs-stage" :class="{ organized, arranging }" aria-label="Synkita product preview">
      <nav class="gs-nav" aria-label="Welcome navigation">
        <RouterLink to="/" class="gs-wordmark">
          <SynkitaLogo :size="28" />
          <span>Synkita<em>.</em></span>
        </RouterLink>
        <div>
          <a href="#features" @click.prevent="scrollToFeatures">Features</a>
          <button class="nav-link" type="button" @click="arrange()">How it works</button>
          <RouterLink to="/login">Sign in</RouterLink>
          <RouterLink class="gs-nav-action" to="/login">Get started</RouterLink>
        </div>
      </nav>

      <div
        v-for="mode in [false, true]"
        :key="String(mode)"
        :ref="(el) => (el ? copies.set(mode, el) : copies.delete(mode))"
        class="gs-copy"
        :class="{ 'copy-organized': mode, 'is-current': organized === mode }"
        :aria-hidden="organized !== mode"
        :inert="arranging || organized !== mode"
      >
        <span class="gs-eyebrow"><span></span>A little less chaos. A lot more together.</span>
        <h1 v-if="!mode">Less chaos.<br /><span>More together.</span></h1>
        <h1 v-else>Everything <span>in sync.</span></h1>
        <p>
          {{
            mode
              ? 'One workspace. Better teamwork.'
              : 'Fairer teamwork. Clearer requirements. Less stress.'
          }}
        </p>
        <div class="gs-actions">
          <RouterLink to="/login" class="gs-primary">Get started</RouterLink>
          <button
            type="button"
            :disabled="arranging"
            :aria-expanded="organized"
            aria-controls="gs-workspace"
            @click="arrange()"
          >
            <Icon :name="mode ? 'RotateCcw' : 'Play'" :size="16" />
            {{ mode ? 'Start over' : 'See how it works' }}
          </button>
        </div>
      </div>

      <div class="gs-workspace-frame" :class="{ visible: organized }" aria-hidden="true">
        <div class="gs-frame-bar">
          <span class="gs-frame-brand">
            <SynkitaLogo :size="16" />
            <strong>Synkita</strong>
            <span class="gs-frame-sep">/</span>
            <em>Capstone Team</em>
          </span>
          <span class="gs-frame-status"><i></i>In sync</span>
        </div>
        <span class="gs-frame-note">Illustrative preview</span>
      </div>

      <div id="gs-workspace" class="gs-deck" :aria-busy="arranging">
        <article
          v-for="item in modules"
          :key="item.id"
          :ref="(el) => bind(item.id, el)"
          class="gs-card"
          :class="[
            'item-' + item.id,
            'tone-' + item.tone,
            { 'is-featured': item.featured }
          ]"
          :data-card-id="item.id"
        >
          <div class="gs-idle">
            <div
              class="gs-surface"
              :role="!organized ? 'button' : undefined"
              :tabindex="!organized ? 0 : undefined"
              @click="onScatteredClick"
              @keydown.enter.prevent="onScatteredClick"
              @keydown.space.prevent="onScatteredClick"
            >
              <div class="gs-card-head">
                <span class="gs-card-icon"><Icon :name="item.icon" :size="15" /></span>
                <strong>{{ organized ? item.label : item.problem }}</strong>

                <template v-if="organized">
                  <span v-if="item.id === 'schedule'" class="gs-chip chip-mint">4/4 free</span>
                  <span v-else-if="item.id === 'contributions'" class="gs-chip chip-navy">Report</span>
                  <span
                    v-else-if="item.id === 'rubric'"
                    class="gs-chip"
                    :class="costTableFixed ? 'chip-mint' : 'chip-rose'"
                  >
                    {{ costTableFixed ? 'Ready' : '1 missing' }}
                  </span>
                  <span v-else-if="item.id === 'checklist'" class="gs-chip chip-muted">6/8</span>
                </template>
              </div>

              <!-- Compact single-view module visuals (shown when organised) -->
              <div v-if="organized" class="gs-mod-body" :class="'mod-' + item.id">
                <!-- 1. Weekly schedule -->
                <template v-if="item.id === 'schedule'">
                  <div class="gs-week-strip">
                    <span v-for="day in weekDays" :key="day.num" :class="{ 'is-best': day.active }">
                      <small>{{ day.short }}</small>
                      <b>{{ day.num }}</b>
                    </span>
                  </div>
                  <div class="gs-sched-rows">
                    <div class="gs-sched-row row-blue">
                      <span>Team sync</span>
                      <em>Tue 10:00</em>
                    </div>
                    <div class="gs-sched-row row-mint">
                      <span>Best slot</span>
                      <em>Thu 14:00</em>
                    </div>
                  </div>
                </template>

                <!-- 2. Team contributions (USP highlight) -->
                <template v-else-if="item.id === 'contributions'">
                  <div class="gs-contrib-bars">
                    <div v-for="person in contributors" :key="person.initials" class="gs-contrib-row">
                      <span class="gs-mini-av" :style="{ background: person.color }">{{ person.initials }}</span>
                      <span class="gs-bar-track">
                        <i :style="{ width: person.pct + '%', background: person.color }"></i>
                      </span>
                      <small>{{ person.score }}</small>
                    </div>
                  </div>
                  <div class="gs-evidence-strip">
                    <span><Icon name="CheckCircle2" :size="11" />Tasks</span>
                    <span><Icon name="GitCommitHorizontal" :size="11" />GitHub</span>
                    <span><Icon name="FileText" :size="11" />Docs</span>
                  </div>
                </template>

                <!-- 3. Rubric check (USP highlight) -->
                <template v-else-if="item.id === 'rubric'">
                  <div class="gs-rubric-wrap">
                    <div class="gs-ring-sm">
                      <svg viewBox="0 0 60 60" aria-hidden="true">
                        <circle cx="30" cy="30" r="24" class="ring-bg" />
                        <circle
                          cx="30"
                          cy="30"
                          r="24"
                          class="ring-val"
                          :class="{ 'is-done': costTableFixed }"
                          :stroke-dasharray="ringCircumference"
                          :stroke-dashoffset="ringOffset"
                        />
                      </svg>
                      <span>{{ rubricScore }}%</span>
                    </div>
                    <div class="gs-rubric-list">
                      <span class="gs-rubric-item done"><Icon name="CheckCircle2" :size="12" />Summary</span>
                      <span class="gs-rubric-item done"><Icon name="CheckCircle2" :size="12" />Survey data</span>
                      <button
                        type="button"
                        class="gs-rubric-item"
                        :class="costTableFixed ? 'done' : 'missing'"
                        @click.stop="costTableFixed = !costTableFixed"
                      >
                        <Icon :name="costTableFixed ? 'CheckCircle2' : 'AlertTriangle'" :size="12" />
                        Cost table
                      </button>
                    </div>
                  </div>
                </template>

                <!-- 4. Project checklist -->
                <template v-else-if="item.id === 'checklist'">
                  <div class="gs-prog-track"><i style="width: 75%"></i></div>
                  <div class="gs-check-rows">
                    <span class="is-done"><Icon name="CheckCircle2" :size="12" />Research brief</span>
                    <span class="is-done"><Icon name="CheckCircle2" :size="12" />Draft slides</span>
                    <span class="is-active"><i></i>Final review</span>
                  </div>
                </template>

                <!-- 5. Upcoming deadlines -->
                <template v-else-if="item.id === 'deadlines'">
                  <div class="gs-due-rows">
                    <div class="gs-due-row">
                      <span class="gs-due-av" style="background: #279c78">ML</span>
                      <strong>Survey charts</strong>
                      <em class="chip-amber">Tomorrow</em>
                    </div>
                    <div class="gs-due-row">
                      <span class="gs-due-av" style="background: #456de8">All</span>
                      <strong>Final report</strong>
                      <em class="chip-rose">Fri · 5 PM</em>
                    </div>
                  </div>
                </template>

                <!-- 6. Syncy suggestion -->
                <template v-else-if="item.id === 'syncy'">
                  <div class="gs-syncy-mini">
                    <Otter :state="costTableFixed ? 'success' : 'normal'" />
                    <div class="gs-syncy-bubble">
                      <p>{{ costTableFixed ? 'All requirements met.' : 'Add cost table before Fri.' }}</p>
                      <small>Advisory</small>
                    </div>
                  </div>
                </template>
              </div>
            </div>
          </div>
        </article>
      </div>

      <div class="gs-syncy">
        <Otter :state="arranging ? 'thinking' : organized ? 'success' : 'normal'" />
        <span>A little help from Syncy.</span>
      </div>

      <p class="sr-only" role="status">
        {{
          arranging
            ? organized
              ? 'Organising project challenges into one workspace preview.'
              : 'Returning to opening view.'
            : organized
              ? 'One-view workspace preview open showing weekly schedule, team contributions, rubric check, project checklist, upcoming deadlines, and Syncy suggestion.'
              : 'Six group project challenges ready to explore.'
        }}
      </p>
    </section>

    <section class="welcome-companion" id="features" aria-label="Synkita features">
      <div class="companion-orbit" aria-hidden="true"></div>
      <span class="welcome-note">Built for better collaboration</span>
      <h2>Great teamwork starts<br />with everyone in sync.</h2>
      <p>Everything your team needs to verify requirements, track contributions fairly, and move forward together.</p>
      <div class="feature-grid">
        <article class="feature-card">
          <span class="feature-icon"><Icon name="ShieldCheck" /></span>
          <h3>Know before you submit</h3>
          <p>Check drafts against your assignment brief and rubric to catch missing deliverables early.</p>
        </article>
        <article class="feature-card">
          <span class="feature-icon"><Icon name="Users" /></span>
          <h3>Every contribution counts</h3>
          <p>Keep completed tasks, GitHub activity, and Google Docs revisions transparent across your team.</p>
        </article>
        <article class="feature-card">
          <span class="feature-icon"><Icon name="CalendarDays" /></span>
          <h3>Find time together</h3>
          <p>Import timetables, view merged team availability blocks, and propose meetings cleanly.</p>
        </article>
        <article class="feature-card">
          <span class="feature-icon"><Icon name="Wallet" /></span>
          <h3>Share resources fairly</h3>
          <p>Manage group budgets, category breakdowns, per-person spending, and receipts in one ledger.</p>
        </article>
        <article class="feature-card">
          <span class="feature-icon"><Icon name="Sparkles" /></span>
          <h3>Meet Syncy</h3>
          <p>Surface workspace risk signals, break down briefs, and draft polite check-ins when tasks stall.</p>
        </article>
        <article class="feature-card">
          <span class="feature-icon"><Icon name="ListTodo" /></span>
          <h3>Stay on track</h3>
          <p>Track milestones across board, list, and calendar views so every deadline stays visible.</p>
        </article>
      </div>
    </section>

    <section class="welcome-final-cta" aria-label="Get started with Synkita">
      <h2>Your next great project<br />starts here.</h2>
      <p>Less chasing. More doing. Better together.</p>
      <div class="gs-actions">
        <RouterLink to="/login" class="gs-primary">Get started</RouterLink>
        <RouterLink to="/login" class="gs-secondary">Sign in</RouterLink>
      </div>
    </section>

    <footer class="welcome-footer">
      <span class="welcome-brand">Synkita.</span>
      <span>Stay connected. Stay in sync.</span>
      <span class="footer-links">
        <RouterLink to="/login">Sign in</RouterLink>
        <RouterLink to="/login">Get started</RouterLink>
      </span>
    </footer>
  </div>
</template>
