<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import Icon from '../../components/Icon.vue'
import Otter from '../../components/Otter.vue'
import SynkitaLogo from '../../components/SynkitaLogo.vue'
import './welcome-premium.css'

const organized = ref(false)
const arranging = ref(false)
const costTableFixed = ref(false)
const mobileNavOpen = ref(false)
const copies = new Map()
const nodes = new Map()
let animations = []
let disposed = false

const weekDays = [
  { short: 'M', num: 7, active: false },
  { short: 'T', num: 8, active: true },
  { short: 'W', num: 9, active: false },
  { short: 'T', num: 10, active: false },
  { short: 'F', num: 11, active: false }
]

const contributors = [
  { initials: 'SK', name: 'Sarah', pct: 90, count: '3/3', color: '#456de8' },
  { initials: 'ML', name: 'Marcus', pct: 68, count: '2/3', color: '#279c78' },
  { initials: 'AT', name: 'Amelia', pct: 78, count: '2/3', color: '#7c52de' },
  { initials: 'YL', name: 'You', pct: 86, count: '3/3', color: '#d08232' }
]

const rubricScore = computed(() => (costTableFixed.value ? 100 : 75))
const ringCircumference = 2 * Math.PI * 22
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
    const duration = next ? 780 : 540
    const stagger = next ? 14 : 7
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

function onScatteredClick() {
  if (!organized.value && !arranging.value) {
    arrange()
  }
}

function resize() {
  finishMotion()
}

function scrollToFeatures() {
  mobileNavOpen.value = false
  document.getElementById('features')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function onMobileHowItWorks() {
  mobileNavOpen.value = false
  arrange()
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
      <nav class="gs-nav" aria-label="Welcome navigation" @keydown.esc="mobileNavOpen = false">
        <RouterLink to="/" class="gs-wordmark">
          <SynkitaLogo :size="28" />
          <span>Synkita<em>.</em></span>
        </RouterLink>
        <div class="gs-nav-links">
          <a href="#features" @click.prevent="scrollToFeatures">Features</a>
          <button class="nav-link" type="button" @click="arrange()">How it works</button>
          <RouterLink to="/login">Sign in</RouterLink>
          <RouterLink class="gs-nav-action" to="/login">Get started</RouterLink>
        </div>
        <div class="gs-nav-mobile">
          <RouterLink class="gs-nav-action" to="/login">Get started</RouterLink>
          <button
            type="button"
            class="gs-nav-menu-btn"
            aria-label="Toggle welcome menu"
            :aria-expanded="mobileNavOpen"
            @click="mobileNavOpen = !mobileNavOpen"
          >
            <Icon :name="mobileNavOpen ? 'X' : 'Menu'" :size="18" />
          </button>
        </div>
        <div v-if="mobileNavOpen" class="gs-mobile-drawer" role="menu" aria-label="Mobile welcome navigation">
          <a href="#features" role="menuitem" @click.prevent="scrollToFeatures">Features</a>
          <button type="button" role="menuitem" @click="onMobileHowItWorks">
            {{ organized ? 'Reset preview' : 'See how it works' }}
          </button>
          <RouterLink to="/login" role="menuitem" @click="mobileNavOpen = false">Sign in</RouterLink>
          <RouterLink class="gs-mobile-cta" to="/login" role="menuitem" @click="mobileNavOpen = false">Get started</RouterLink>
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
        <span class="gs-eyebrow"><span></span>Your team, always in sync.</span>
        <h1 v-if="!mode">Less chaos.<br /><span>More in sync.</span></h1>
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

      <!-- Wide frosted workspace shell (visible in organised state) -->
      <div class="gs-workspace-frame" :class="{ visible: organized }" aria-hidden="true">
        <div class="gs-frame-bar">
          <span class="gs-frame-brand">
            <SynkitaLogo :size="16" />
            <strong>Synkita.</strong>
            <span class="gs-frame-sub">ECOCAMPUS CAPSTONE</span>
          </span>
          <span class="gs-frame-status"><i></i>In sync</span>
        </div>
        <span class="gs-frame-note">Illustrative workspace preview · AI rubric checks are advisory</span>
      </div>

      <!-- Asymmetric 4-panel workspace deck: the 6 scattered pills FLIP into real elements inside the 4 panels -->
      <div id="gs-workspace" class="gs-deck" :aria-busy="arranging">
        <!-- PANEL 1 (LEFT FULL HEIGHT): Weekly Schedule -->
        <section class="gs-slot slot-calendar" aria-label="Weekly schedule">
          <header v-if="organized" class="gs-panel-head">
            <span class="gs-panel-title">
              <Icon name="CalendarDays" :size="15" />
              <strong>Weekly Schedule</strong>
            </span>
            <span class="gs-badge badge-mint">4/4 free · Thu 14:00</span>
          </header>

          <div v-if="organized" class="gs-week-strip">
            <span v-for="day in weekDays" :key="day.num" :class="{ 'is-today': day.active }">
              <small>{{ day.short }}</small>
              <b>{{ day.num }}</b>
            </span>
          </div>

          <div class="gs-cal-grid">
            <!-- Scattered card 2 -> Team Meeting event block -->
            <article
              :ref="(el) => bind('schedule', el)"
              class="gs-card item-schedule tone-blue"
              data-card-id="schedule"
            >
              <div class="gs-idle">
                <div
                  class="gs-surface gs-event-card"
                  :role="!organized ? 'button' : undefined"
                  :tabindex="!organized ? 0 : undefined"
                  @click="onScatteredClick"
                  @keydown.enter.prevent="onScatteredClick"
                  @keydown.space.prevent="onScatteredClick"
                >
                  <template v-if="!organized">
                    <div class="gs-pill-row">
                      <span class="gs-card-icon tone-mint-icon"><Icon name="CalendarDays" :size="15" /></span>
                      <strong>Schedule conflicts?</strong>
                    </div>
                  </template>
                  <template v-else>
                    <div class="gs-ev-top">
                      <Icon name="Users" :size="14" />
                      <strong>Team Meeting</strong>
                    </div>
                    <span class="gs-ev-meta">Tue 8 · 10:00 AM</span>
                  </template>
                </div>
              </div>
            </article>

            <!-- Companion realistic calendar events -->
            <div v-if="organized" class="gs-static-block gs-ev-review tone-purple">
              <div class="gs-ev-top">
                <Icon name="LayoutDashboard" :size="14" />
                <strong>Design Review</strong>
              </div>
              <span class="gs-ev-meta">Wed 9 · 2:00 PM</span>
            </div>

            <div v-if="organized" class="gs-static-block gs-ev-discuss tone-mint">
              <div class="gs-ev-top">
                <Icon name="MessageSquare" :size="14" />
                <strong>Group Discussion</strong>
              </div>
              <span class="gs-ev-meta">Thu 10 · 2:00 PM · Suggested slot</span>
            </div>
          </div>
        </section>

        <!-- PANEL 2 (RIGHT TOP WIDE): Project Progress (Checklist + Upcoming Deadlines) -->
        <section class="gs-slot slot-progress" aria-label="Project progress">
          <header v-if="organized" class="gs-panel-head gs-progress-head">
            <span class="gs-panel-title">
              <Icon name="ListTodo" :size="15" />
              <strong>Project Progress</strong>
            </span>
            <span class="gs-inline-prog">
              <span class="gs-prog-track"><i style="width: 68%"></i></span>
              <small>68%</small>
            </span>
            <span class="gs-badge badge-rose">Report due Fri · 5 PM</span>
          </header>

          <div class="gs-progress-body">
            <!-- Realistic sample task rows -->
            <div class="gs-task-col">
              <div v-if="organized" class="gs-static-row tone-mint">
                <Icon name="CheckCircle2" :size="14" />
                <strong>Research Brief</strong>
                <span class="gs-row-meta">Done</span>
                <span class="gs-row-av" style="background: #456de8">SK</span>
              </div>

              <!-- Scattered card 3 -> Design UI task row -->
              <article
                :ref="(el) => bind('checklist', el)"
                class="gs-card item-checklist tone-purple"
                data-card-id="checklist"
              >
                <div class="gs-idle">
                  <div
                    class="gs-surface gs-task-surface"
                    :role="!organized ? 'button' : undefined"
                    :tabindex="!organized ? 0 : undefined"
                    @click="onScatteredClick"
                    @keydown.enter.prevent="onScatteredClick"
                    @keydown.space.prevent="onScatteredClick"
                  >
                    <template v-if="!organized">
                      <div class="gs-pill-row">
                        <span class="gs-card-icon tone-amber-icon"><Icon name="ListTodo" :size="15" /></span>
                        <strong>Scattered tasks?</strong>
                      </div>
                    </template>
                    <template v-else>
                      <div class="gs-task-inner">
                        <Icon name="Pencil" :size="14" />
                        <strong>Design UI</strong>
                        <span class="gs-row-meta">In progress</span>
                        <span class="gs-row-av" style="background: #7c52de">AT</span>
                      </div>
                    </template>
                  </div>
                </div>
              </article>

              <div v-if="organized" class="gs-static-row tone-blue">
                <Icon name="FileText" :size="14" />
                <strong>Draft Slides</strong>
                <span class="gs-row-meta">To do</span>
                <span class="gs-row-av" style="background: #279c78">ML</span>
              </div>
            </div>

            <!-- Compact upcoming deadlines column inside Project Progress -->
            <div class="gs-due-col">
              <div v-if="organized" class="gs-static-due tone-amber">
                <div class="gs-due-top">
                  <Icon name="Clock3" :size="13" />
                  <strong>Survey Charts</strong>
                </div>
                <span class="gs-due-when">Tomorrow · ML</span>
              </div>

              <!-- Scattered card 5 -> Final Report Deadline card -->
              <article
                :ref="(el) => bind('deadlines', el)"
                class="gs-card item-deadlines tone-rose"
                data-card-id="deadlines"
              >
                <div class="gs-idle">
                  <div
                    class="gs-surface gs-due-surface"
                    :role="!organized ? 'button' : undefined"
                    :tabindex="!organized ? 0 : undefined"
                    @click="onScatteredClick"
                    @keydown.enter.prevent="onScatteredClick"
                    @keydown.space.prevent="onScatteredClick"
                  >
                    <template v-if="!organized">
                      <div class="gs-pill-row">
                        <span class="gs-card-icon tone-rose-icon"><Icon name="Clock3" :size="15" /></span>
                        <strong>Upcoming deadlines</strong>
                      </div>
                    </template>
                    <template v-else>
                      <div class="gs-due-top">
                        <Icon name="Clock3" :size="13" />
                        <strong>Final Report</strong>
                      </div>
                      <span class="gs-due-when">Fri · 5:00 PM · Team</span>
                    </template>
                  </div>
                </div>
              </article>
            </div>
          </div>
        </section>

        <!-- PANEL 3 (RIGHT BOTTOM LEFT): Team Contributions -->
        <section class="gs-slot slot-contributions" aria-label="Team contributions">
          <header v-if="organized" class="gs-panel-head">
            <span class="gs-panel-title">
              <Icon name="Users" :size="15" />
              <strong>Team Contributions</strong>
            </span>
            <span class="gs-badge badge-navy">Report</span>
          </header>

          <!-- Scattered card 4 -> Contribution bars surface -->
          <article
            :ref="(el) => bind('contributions', el)"
            class="gs-card item-contributions tone-purple"
            data-card-id="contributions"
          >
            <div class="gs-idle">
              <div
                class="gs-surface gs-contrib-surface"
                :role="!organized ? 'button' : undefined"
                :tabindex="!organized ? 0 : undefined"
                @click="onScatteredClick"
                @keydown.enter.prevent="onScatteredClick"
                @keydown.space.prevent="onScatteredClick"
              >
                <template v-if="!organized">
                  <div class="gs-pill-row">
                    <span class="gs-card-icon tone-purple-icon"><Icon name="Users" :size="15" /></span>
                    <strong>Unequal contributions?</strong>
                  </div>
                </template>
                <template v-else>
                  <div class="gs-contrib-bars">
                    <div v-for="person in contributors" :key="person.initials" class="gs-contrib-row">
                      <span class="gs-mini-av" :style="{ background: person.color }">{{ person.initials }}</span>
                      <span class="gs-bar-track">
                        <i :style="{ width: person.pct + '%', background: person.color }"></i>
                      </span>
                      <small>{{ person.count }}</small>
                    </div>
                  </div>
                </template>
              </div>
            </div>
          </article>

          <div v-if="organized" class="gs-evidence-strip">
            <span><Icon name="CheckCircle2" :size="11" />10 tasks</span>
            <span><Icon name="GitCommitHorizontal" :size="11" />18 commits</span>
            <span><Icon name="FileText" :size="11" />11 docs</span>
          </div>
        </section>

        <!-- PANEL 4 (RIGHT BOTTOM RIGHT): Rubric Check + integrated Syncy advisory nudge -->
        <section class="gs-slot slot-rubric" aria-label="Rubric check">
          <header v-if="organized" class="gs-panel-head">
            <span class="gs-panel-title">
              <Icon name="ShieldCheck" :size="15" />
              <strong>Rubric Check</strong>
            </span>
            <span class="gs-badge" :class="costTableFixed ? 'badge-mint' : 'badge-rose'">
              {{ costTableFixed ? 'Ready' : '1 missing' }}
            </span>
          </header>

          <!-- Scattered card 1 -> Rubric ring & checklist surface -->
          <article
            :ref="(el) => bind('rubric', el)"
            class="gs-card item-rubric tone-blue"
            data-card-id="rubric"
          >
            <div class="gs-idle">
              <div
                class="gs-surface gs-rubric-surface"
                :role="!organized ? 'button' : undefined"
                :tabindex="!organized ? 0 : undefined"
                @click="onScatteredClick"
                @keydown.enter.prevent="onScatteredClick"
                @keydown.space.prevent="onScatteredClick"
              >
                <template v-if="!organized">
                  <div class="gs-pill-row">
                    <span class="gs-card-icon tone-blue-icon"><Icon name="ShieldCheck" :size="15" /></span>
                    <strong>Missing requirements?</strong>
                  </div>
                </template>
                <template v-else>
                  <div class="gs-rubric-wrap">
                    <div class="gs-ring-sm">
                      <svg viewBox="0 0 56 56" aria-hidden="true">
                        <circle cx="28" cy="28" r="22" class="ring-bg" />
                        <circle
                          cx="28"
                          cy="28"
                          r="22"
                          class="ring-val"
                          :class="{ 'is-done': costTableFixed }"
                          :stroke-dasharray="ringCircumference"
                          :stroke-dashoffset="ringOffset"
                        />
                      </svg>
                      <span>{{ rubricScore }}%</span>
                    </div>
                    <div class="gs-rubric-list">
                      <span class="gs-rubric-item done"><Icon name="CheckCircle2" :size="12" />Problem &amp; brief</span>
                      <span class="gs-rubric-item done"><Icon name="CheckCircle2" :size="12" />UI prototype</span>
                      <button
                        type="button"
                        class="gs-rubric-item"
                        :class="costTableFixed ? 'done' : 'missing'"
                        @click.stop="costTableFixed = !costTableFixed"
                      >
                        <Icon :name="costTableFixed ? 'CheckCircle2' : 'AlertTriangle'" :size="12" />
                        Cost-benefit table
                      </button>
                    </div>
                  </div>
                </template>
              </div>
            </div>
          </article>

          <!-- Scattered card 6 -> Compact integrated Syncy suggestion pill -->
          <article
            :ref="(el) => bind('syncy', el)"
            class="gs-card item-syncy tone-purple"
            data-card-id="syncy"
          >
            <div class="gs-idle">
              <div
                class="gs-surface gs-syncy-surface"
                :role="!organized ? 'button' : undefined"
                :tabindex="!organized ? 0 : undefined"
                @click="onScatteredClick"
                @keydown.enter.prevent="onScatteredClick"
                @keydown.space.prevent="onScatteredClick"
              >
                <template v-if="!organized">
                  <div class="gs-pill-row">
                    <span class="gs-card-icon tone-purple-icon"><Icon name="Sparkles" :size="15" /></span>
                    <strong>What's next?</strong>
                  </div>
                </template>
                <template v-else>
                  <div class="gs-syncy-nudge">
                    <Otter :state="costTableFixed ? 'success' : 'normal'" />
                    <div class="gs-nudge-copy">
                      <p>{{ costTableFixed ? 'All EcoCampus deliverables covered.' : 'Add cost-benefit table before Fri.' }}</p>
                      <small>Syncy · Advisory</small>
                    </div>
                  </div>
                </template>
              </div>
            </div>
          </article>
        </section>
      </div>

      <div class="gs-syncy">
        <Otter :state="arranging ? 'thinking' : organized ? 'success' : 'normal'" />
        <span>A little help from Syncy.</span>
      </div>

      <p class="sr-only" role="status">
        {{
          arranging
            ? organized
              ? 'Organising project challenges into the team workspace.'
              : 'Returning to opening view.'
            : organized
              ? 'Team workspace preview open showing weekly schedule, project progress, team contributions, and rubric check with Syncy guidance.'
              : 'Six group project challenges ready to explore.'
        }}
      </p>
    </section>

    <!-- SEPARATE EDITORIAL ASYMMETRIC BENTO FEATURES SECTION -->
    <section class="welcome-companion" id="features" aria-label="Synkita features">
      <div class="companion-orbit" aria-hidden="true"></div>
      <span class="welcome-note">Why teams choose Synkita</span>
      <h2>Good teamwork shouldn't<br />be complicated.</h2>
      <p>Less time coordinating. More time creating.</p>

      <div class="bento-features">
        <!-- Prominent Showcase 1: AI Feasibility Check -->
        <article class="bento-card bento-hero bento-feasibility">
          <div class="bento-copy">
            <span class="bento-tag">AI Feasibility Check</span>
            <h3>Submit with more confidence.</h3>
            <p>Review your draft against the assignment brief to catch missing sections and gaps early—advisory guidance before you hand in.</p>
          </div>
          <div class="bento-art" aria-hidden="true">
            <svg viewBox="0 0 180 150" fill="none" xmlns="http://www.w3.org/2000/svg">
              <rect x="28" y="16" width="96" height="118" rx="16" fill="#ffffff" stroke="#c8d6fa" stroke-width="2" />
              <rect x="44" y="36" width="46" height="7" rx="3.5" fill="#cddaff" />
              <rect x="44" y="53" width="64" height="6" rx="3" fill="#e5ecff" />
              <rect x="44" y="67" width="54" height="6" rx="3" fill="#e5ecff" />
              <rect x="44" y="83" width="64" height="16" rx="8" fill="#eaf1ff" stroke="#99b6ff" stroke-width="1.5" />
              <rect x="52" y="89" width="32" height="4" rx="2" fill="#4670e6" />
              <rect x="44" y="109" width="42" height="6" rx="3" fill="#e5ecff" />
              <circle cx="122" cy="96" r="28" fill="#edf2ff" fill-opacity="0.92" stroke="#4670e6" stroke-width="3" />
              <path d="M111 96 L118.5 103.5 L134 88" stroke="#4670e6" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" />
              <path d="M142 116 L156 130" stroke="#4670e6" stroke-width="4" stroke-linecap="round" />
            </svg>
          </div>
        </article>

        <!-- Prominent Showcase 2: Contribution Report -->
        <article class="bento-card bento-hero bento-contribution">
          <div class="bento-copy">
            <span class="bento-tag">Contribution Report</span>
            <h3>Give credit where it's due.</h3>
            <p>Make every teammate's effort transparent by bringing together completed tasks, GitHub activity, and document revisions.</p>
          </div>
          <div class="bento-art" aria-hidden="true">
            <svg viewBox="0 0 180 150" fill="none" xmlns="http://www.w3.org/2000/svg">
              <circle cx="90" cy="75" r="56" stroke="#ded6fb" stroke-width="1.5" stroke-dasharray="4 5" />
              <line x1="56" y1="48" x2="124" y2="52" stroke="#c8b9f7" stroke-width="2" />
              <line x1="56" y1="48" x2="64" y2="104" stroke="#c8b9f7" stroke-width="2" />
              <line x1="124" y1="52" x2="118" y2="106" stroke="#c8b9f7" stroke-width="2" />
              <line x1="64" y1="104" x2="118" y2="106" stroke="#c8b9f7" stroke-width="2" />
              <circle cx="56" cy="48" r="18" fill="#4f74e8" />
              <circle cx="56" cy="48" r="8" fill="#ffffff" fill-opacity="0.32" />
              <circle cx="124" cy="52" r="15" fill="#7c54e0" />
              <circle cx="124" cy="52" r="6" fill="#ffffff" fill-opacity="0.32" />
              <circle cx="64" cy="104" r="14" fill="#2aa17c" />
              <circle cx="64" cy="104" r="5.5" fill="#ffffff" fill-opacity="0.32" />
              <circle cx="118" cy="106" r="16" fill="#d98938" />
              <circle cx="118" cy="106" r="6.5" fill="#ffffff" fill-opacity="0.32" />
              <circle cx="90" cy="77" r="10" fill="#ffffff" stroke="#6f56dc" stroke-width="2.5" />
            </svg>
          </div>
        </article>

        <!-- Supporting 1 (7 cols): Smart Scheduling -->
        <article class="bento-card bento-wide bento-scheduling">
          <div class="bento-copy">
            <span class="bento-icon icon-mint"><Icon name="CalendarDays" :size="18" /></span>
            <span class="bento-kicker">Smart Scheduling</span>
            <h3>Find time together.</h3>
            <p>Spot shared free slots across everyone's timetables and agree on meetings without endless back-and-forth.</p>
          </div>
          <div class="bento-motif" aria-hidden="true">
            <svg viewBox="0 0 130 96" fill="none" xmlns="http://www.w3.org/2000/svg">
              <circle cx="46" cy="48" r="30" fill="#b9edd8" fill-opacity="0.58" />
              <circle cx="82" cy="48" r="30" fill="#c7dbff" fill-opacity="0.62" />
              <path d="M64 24.5 A30 30 0 0 1 64 71.5 A30 30 0 0 1 64 24.5 Z" fill="#2c9a77" fill-opacity="0.28" />
              <circle cx="64" cy="48" r="7" fill="#248b69" />
            </svg>
          </div>
        </article>

        <!-- Supporting 2 (5 cols): Budget and Resources -->
        <article class="bento-card bento-compact bento-budget">
          <span class="bento-icon icon-amber"><Icon name="Wallet" :size="18" /></span>
          <span class="bento-kicker">Budget &amp; Resources</span>
          <h3>Keep expenses fair.</h3>
          <p>Log shared project costs, receipts, and splits clearly so nobody gets left chasing reimbursements.</p>
        </article>

        <!-- Supporting 3 (5 cols): Task Management -->
        <article class="bento-card bento-compact bento-tasks">
          <span class="bento-icon icon-rose"><Icon name="ListTodo" :size="18" /></span>
          <span class="bento-kicker">Task Management</span>
          <h3>Stay on track.</h3>
          <p>Break big assignments into clear owners, milestones, and deadlines everyone can follow.</p>
        </article>

        <!-- Supporting 4 (7 cols): Meet Syncy (original Syncy mascot!) -->
        <article class="bento-card bento-wide bento-syncy">
          <div class="bento-copy">
            <span class="bento-icon icon-purple"><Icon name="Sparkles" :size="18" /></span>
            <span class="bento-kicker">AI Project Assistance</span>
            <h3>Meet Syncy.</h3>
            <p>Get gentle check-in nudges, brief breakdowns, and timely reminders whenever momentum slows down.</p>
          </div>
          <div class="bento-mascot" aria-hidden="true">
            <Otter state="normal" />
          </div>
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
