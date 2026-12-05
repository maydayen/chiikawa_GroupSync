<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import Icon from '../../components/Icon.vue'
import Otter from '../../components/Otter.vue'
import SynkitaLogo from '../../components/SynkitaLogo.vue'
import WelcomeShowcase from './WelcomeShowcase.vue'
import './welcome-premium.css'

const organized = ref(false)
const arranging = ref(false)
const activeFeature = ref('feasibility')
const copies = new Map()
const nodes = new Map()
let animations = []
let disposed = false

const features = [
  {
    id: 'feasibility',
    featured: true,
    tone: 'blue',
    icon: 'ShieldCheck',
    problem: 'Are we following the rubric?',
    problemMeta: 'Uncertain rubric requirements',
    solution: 'AI Feasibility Check',
    headline: 'Know before you submit.',
    shortTag: 'Rubric & draft gap check',
    summary: 'Compare your draft against the assignment brief and rubric to spot missing sections, risks, and Syncy’s next-step improvements.'
  },
  {
    id: 'contribution',
    featured: true,
    tone: 'purple',
    icon: 'Users',
    problem: "Who's actually contributing?",
    problemMeta: 'Unclear individual effort',
    solution: 'Contribution Report',
    headline: 'Every contribution counts.',
    shortTag: 'Tasks, GitHub & Docs log',
    summary: 'See completed tasks, workload distribution, and linked GitHub or Google Docs activity in one shareable team summary.'
  },
  {
    id: 'scheduling',
    featured: false,
    tone: 'mint',
    icon: 'CalendarDays',
    problem: 'When is everyone free?',
    problemMeta: 'Conflicting availability',
    solution: 'Smart Scheduling',
    headline: 'Find time without the back-and-forth.',
    shortTag: 'Shared availability & OCR',
    summary: 'Import timetables, view merged team availability blocks, and propose meeting times when everyone is actually free.'
  },
  {
    id: 'budget',
    featured: false,
    tone: 'amber',
    icon: 'Wallet',
    problem: 'Who paid for the materials?',
    problemMeta: 'Unclear shared expenses',
    solution: 'Budget & Resources',
    headline: 'Every ringgit, shared transparently.',
    shortTag: 'Category & member ledger',
    summary: 'Track shared project budgets, category totals, per-person spending, and expense receipts in one clear ledger.'
  },
  {
    id: 'assistant',
    featured: false,
    tone: 'purple',
    icon: 'Sparkles',
    problem: 'What should we do next?',
    problemMeta: 'Uncertain next steps',
    solution: 'Syncy Assistant',
    headline: 'Clear next steps, never guesswork.',
    shortTag: 'Signals & polite nudges',
    summary: 'Scan workspace risks, break down assignment briefs into tasks, and draft polite check-in nudges when work stalls.'
  },
  {
    id: 'tasks',
    featured: false,
    tone: 'rose',
    icon: 'Clock3',
    problem: 'Deadline is approaching!',
    problemMeta: 'Approaching milestones',
    solution: 'Task & Milestone Tracking',
    headline: 'Keep deadlines visible for everyone.',
    shortTag: 'Board, list & due alerts',
    summary: 'Organise deliverables across board, list, and calendar views with owners, priorities, and linked progress evidence.'
  }
]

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

async function arrange(targetFeatureId) {
  if (arranging.value) return
  const previous = organized.value
  const next = !previous
  if (next && typeof targetFeatureId === 'string') {
    activeFeature.value = targetFeatureId
  } else if (next) {
    activeFeature.value = 'feasibility'
  }
  const moving = !reduced()
  copies.get(previous)?.querySelector('button')?.blur()

  // Batch endpoint measurements before writing animation styles so resizing
  // a card surface never shifts its siblings.
  const cards = moving ? [...nodes.values()].map(captureCard) : []
  arranging.value = true
  organized.value = next
  await nextTick()
  if (disposed) return

  if (moving) {
    const destinations = cards.map(({ el }) => captureCard(el))
    const duration = next ? 760 : 540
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

    const textTiming = { duration: 380, easing: 'linear' }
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

function onCardClick(id) {
  if (arranging.value) return
  if (!organized.value) {
    arrange(id)
    return
  }
  activeFeature.value = id
}

function selectFeature(id) {
  activeFeature.value = id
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
    <section class="gs-stage" :class="{ organized, arranging }" aria-label="Interactive Synkita product showcase">
      <nav class="gs-nav" aria-label="Welcome navigation">
        <RouterLink to="/" class="gs-wordmark">
          <SynkitaLogo :size="24" />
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
        <span class="gs-eyebrow">
          <span></span>
          {{ mode ? 'Built for real group assignments.' : 'A little less chaos. A lot more together.' }}
        </span>
        <h1 v-if="!mode">Less chaos.<br /><span>More together.</span></h1>
        <h1 v-else>Beyond getting <span>organised.</span></h1>
        <p>
          {{
            mode
              ? 'Fairer teamwork. Clearer requirements. Better progress.'
              : "See how Synkita turns group assignment confusion into rubric clarity, transparent contributions, and calm progress."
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
        <div>
          <span class="gs-mini-brand">
            <SynkitaLogo :size="17" />
            Synkita.
          </span>
          <span>INTERACTIVE PRODUCT SHOWCASE</span>
          <span class="gs-frame-state">Click any capability to explore</span>
        </div>
      </div>

      <div id="gs-workspace" class="gs-deck" :aria-busy="arranging">
        <div class="gs-feature-rail" :role="organized ? 'tablist' : undefined" aria-label="Synkita capabilities">
          <article
            v-for="item in features"
            :key="item.id"
            :ref="(el) => bind(item.id, el)"
            class="gs-card"
            :class="[
              'item-' + item.id,
              'tone-' + item.tone,
              { 'is-featured': item.featured, 'is-selected': organized && activeFeature === item.id }
            ]"
            :data-card-id="item.id"
          >
            <div class="gs-idle">
              <button
                type="button"
                class="gs-surface gs-card-btn"
                :role="organized ? 'tab' : undefined"
                :aria-selected="organized ? activeFeature === item.id : undefined"
                @click="onCardClick(item.id)"
              >
                <div class="gs-card-title">
                  <span class="gs-card-icon"><Icon :name="item.icon" :size="16" /></span>
                  <div class="gs-card-text">
                    <strong>{{ organized ? item.solution : item.problem }}</strong>
                    <span>{{ organized ? item.shortTag : item.problemMeta }}</span>
                  </div>
                  <span v-if="organized && item.featured" class="gs-core-tag">Core</span>
                </div>
              </button>
            </div>
          </article>
        </div>

        <div class="gs-preview-pane" :class="{ visible: organized && !arranging }" :aria-hidden="!organized">
          <WelcomeShowcase v-if="organized" :active-id="activeFeature" :features="features" @select="selectFeature" />
        </div>
      </div>

      <div class="gs-syncy">
        <Otter :state="arranging ? 'thinking' : organized ? 'success' : 'normal'" />
        <span>{{ organized ? 'Explore each capability.' : 'A little help from Syncy.' }}</span>
      </div>

      <p class="sr-only" role="status">
        {{
          arranging
            ? organized
              ? 'Transforming group assignment problems into Synkita solutions.'
              : 'Returning to the opening problem view.'
            : organized
              ? 'Interactive product showcase open. Select any capability card to explore AI Feasibility Check, Contribution Report, Smart Scheduling, Budget and Resources, Syncy Assistant, and Task Tracking.'
              : 'Six common group assignment challenges ready to transform.'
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
