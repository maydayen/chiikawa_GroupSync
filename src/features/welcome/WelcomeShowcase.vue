<script setup>
import { computed, ref, watch } from 'vue'
import Icon from '../../components/Icon.vue'
import Otter from '../../components/Otter.vue'

const props = defineProps({
  activeId: { type: String, required: true },
  features: { type: Array, required: true }
})

const emit = defineEmits(['select'])

const activeIndex = computed(() => Math.max(0, props.features.findIndex((f) => f.id === props.activeId)))
const current = computed(() => props.features[activeIndex.value] || props.features[0])

// Lightweight interactive preview toggles (illustrative sample data)
const fixedGap = ref(false)
const selectedMember = ref('Sarah')
const selectedDay = ref('Thu')
const nudgeOpen = ref(false)

watch(
  () => props.activeId,
  () => {
    fixedGap.value = false
    nudgeOpen.value = false
  }
)

function step(delta) {
  const next = (activeIndex.value + delta + props.features.length) % props.features.length
  emit('select', props.features[next].id)
}

const rubricItems = computed(() => [
  { id: 'exec', label: 'Executive summary', state: 'met' },
  { id: 'survey', label: 'Survey data (n = 38)', state: 'met' },
  { id: 'cost', label: 'Cost-benefit table', state: fixedGap.value ? 'met' : 'missing' },
  { id: 'apa', label: 'APA 7 references', state: 'met' }
])

const metCount = computed(() => rubricItems.value.filter((i) => i.state === 'met').length)
const ringDash = computed(() => `${Math.round((metCount.value / 4) * 238.76)} 238.76`)

const members = [
  { name: 'Sarah', initials: 'SK', color: '#4d6ec5', tasks: 3, total: 3, pct: 92, commits: 6, docs: 4 },
  { name: 'Marcus', initials: 'ML', color: '#389981', tasks: 2, total: 3, pct: 74, commits: 4, docs: 3 },
  { name: 'Amelia', initials: 'AT', color: '#8c65c9', tasks: 2, total: 3, pct: 78, commits: 2, docs: 5 },
  { name: 'You', initials: 'YL', color: '#c48349', tasks: 3, total: 3, pct: 88, commits: 5, docs: 3 }
]

const activeMember = computed(() => members.find((m) => m.name === selectedMember.value) || members[0])

const weekDays = [
  { day: 'Mon', num: 1, slots: ['busy', 'free', 'partial'] },
  { day: 'Tue', num: 2, slots: ['partial', 'busy', 'free'] },
  { day: 'Wed', num: 3, slots: ['busy', 'busy', 'partial'] },
  { day: 'Thu', num: 4, slots: ['free', 'all', 'free'] },
  { day: 'Fri', num: 5, slots: ['all', 'partial', 'free'] }
]

const daySuggestions = {
  Mon: { time: '11:00 – 12:00', status: '3/4 Free', people: ['SK', 'ML', 'YL'] },
  Tue: { time: '15:00 – 16:00', status: '3/4 Free', people: ['SK', 'AT', 'YL'] },
  Wed: { time: '16:00 – 17:00', status: '2/4 Free', people: ['ML', 'AT'] },
  Thu: { time: '14:00 – 15:30', status: '4/4 Free', people: ['SK', 'ML', 'AT', 'YL'] },
  Fri: { time: '09:30 – 10:30', status: '4/4 Free', people: ['SK', 'ML', 'AT', 'YL'] }
}

const activeSlot = computed(() => daySuggestions[selectedDay.value] || daySuggestions.Thu)
</script>

<template>
  <section class="gs-showcase" :aria-label="current.label">
    <header class="sc-top">
      <h3>{{ current.headline }}</h3>
      <div class="sc-nav-steps" aria-label="Feature navigation">
        <span>{{ activeIndex + 1 }}/{{ features.length }}</span>
        <button type="button" class="sc-arrow" aria-label="Previous feature" @click="step(-1)">‹</button>
        <button type="button" class="sc-arrow" aria-label="Next feature" @click="step(1)">›</button>
      </div>
    </header>

    <Transition name="sc-fade" mode="out-in">
      <!-- 1. AI FEASIBILITY CHECK -->
      <div v-if="activeId === 'feasibility'" key="feasibility" class="sc-stage sc-feasibility">
        <div class="sc-ring-card">
          <div class="sc-ring-wrap">
            <svg viewBox="0 0 96 96" aria-hidden="true">
              <circle cx="48" cy="48" r="38" fill="none" stroke="#e8eefb" stroke-width="9" />
              <circle
                cx="48"
                cy="48"
                r="38"
                fill="none"
                :stroke="metCount === 4 ? '#22a06b' : '#4a6ce8'"
                stroke-width="9"
                stroke-linecap="round"
                :stroke-dasharray="ringDash"
                transform="rotate(-90 48 48)"
                class="sc-ring-arc"
              />
            </svg>
            <div class="sc-ring-val">
              <strong>{{ Math.round((metCount / 4) * 100) }}%</strong>
              <span>{{ metCount }}/4 met</span>
            </div>
          </div>
          <span class="sc-pill" :class="metCount === 4 ? 'mint' : 'rose'">
            {{ metCount === 4 ? 'Ready to review' : '1 missing' }}
          </span>
        </div>

        <div class="sc-check-col">
          <button
            v-for="item in rubricItems"
            :key="item.id"
            type="button"
            class="sc-check-item"
            :class="item.state"
            @click="item.id === 'cost' && (fixedGap = !fixedGap)"
          >
            <Icon :name="item.state === 'met' ? 'CheckCircle2' : 'Info'" :size="16" />
            <span>{{ item.label }}</span>
            <em v-if="item.state === 'missing'">Missing · Fix</em>
            <em v-else-if="item.id === 'cost' && fixedGap" class="added">Assigned</em>
          </button>
        </div>
      </div>

      <!-- 2. CONTRIBUTION REPORT -->
      <div v-else-if="activeId === 'contribution'" key="contribution" class="sc-stage sc-contribution">
        <div class="sc-bars">
          <button
            v-for="m in members"
            :key="m.name"
            type="button"
            class="sc-bar-row"
            :class="{ active: selectedMember === m.name }"
            @click="selectedMember = m.name"
          >
            <span class="sc-av" :style="{ background: m.color }">{{ m.initials }}</span>
            <span class="sc-bar-name">{{ m.name }}</span>
            <span class="sc-bar-track"><i :style="{ width: m.pct + '%', background: m.color }"></i></span>
            <strong>{{ m.tasks }}/{{ m.total }}</strong>
          </button>
        </div>

        <div class="sc-report-card">
          <div class="sc-report-top">
            <span class="sc-av lg" :style="{ background: activeMember.color }">{{ activeMember.initials }}</span>
            <div>
              <strong>{{ activeMember.name }}</strong>
              <small>Verified activity</small>
            </div>
          </div>
          <div class="sc-evidence-row">
            <span><Icon name="ListTodo" :size="13" />{{ activeMember.tasks }} tasks</span>
            <span><Icon name="GitBranch" :size="13" />{{ activeMember.commits }} commits</span>
            <span><Icon name="FileText" :size="13" />{{ activeMember.docs }} docs</span>
          </div>
          <div class="sc-export-pill">
            <Icon name="FileText" :size="13" />
            <span>Contribution Report</span>
            <em>Ready</em>
          </div>
        </div>
      </div>

      <!-- 3. SMART SCHEDULING -->
      <div v-else-if="activeId === 'scheduling'" key="scheduling" class="sc-stage sc-scheduling">
        <div class="sc-mini-cal">
          <button
            v-for="d in weekDays"
            :key="d.day"
            type="button"
            class="sc-cal-col"
            :class="{ active: selectedDay === d.day }"
            @click="selectedDay = d.day"
          >
            <span class="sc-cal-day">{{ d.day }}</span>
            <strong>{{ d.num }}</strong>
            <div class="sc-cal-slots">
              <i v-for="(st, idx) in d.slots" :key="idx" :class="st"></i>
            </div>
          </button>
        </div>

        <div class="sc-match-card">
          <span class="sc-pill mint">{{ activeSlot.status }}</span>
          <strong>{{ selectedDay }} · {{ activeSlot.time }}</strong>
          <div class="sc-av-stack">
            <i v-for="p in activeSlot.people" :key="p">{{ p }}</i>
          </div>
        </div>
      </div>

      <!-- 4. BUDGET & RESOURCES -->
      <div v-else-if="activeId === 'budget'" key="budget" class="sc-stage sc-budget">
        <div class="sc-donut-box">
          <svg viewBox="0 0 110 110" aria-hidden="true">
            <circle cx="55" cy="55" r="40" fill="none" stroke="#eaedf9" stroke-width="14" />
            <circle cx="55" cy="55" r="40" fill="none" stroke="#5378e8" stroke-width="14" stroke-dasharray="102 150" transform="rotate(-90 55 55)" />
            <circle cx="55" cy="55" r="40" fill="none" stroke="#8b69e6" stroke-width="14" stroke-dasharray="58 194" stroke-dashoffset="-102" transform="rotate(-90 55 55)" />
            <circle cx="55" cy="55" r="40" fill="none" stroke="#36a37f" stroke-width="14" stroke-dasharray="36 216" stroke-dashoffset="-160" transform="rotate(-90 55 55)" />
          </svg>
          <div>
            <strong>RM 185</strong>
            <span>of RM 500</span>
          </div>
        </div>

        <div class="sc-budget-info">
          <div class="sc-fin-pills">
            <div><span>Spent</span><strong>RM 185</strong></div>
            <div><span>Left</span><strong class="mint-txt">RM 315</strong></div>
          </div>
          <div class="sc-cat-list">
            <span><i style="background:#5378e8"></i>Materials <b>RM 95</b></span>
            <span><i style="background:#8b69e6"></i>Printing <b>RM 55</b></span>
            <span><i style="background:#36a37f"></i>Transport <b>RM 35</b></span>
          </div>
        </div>
      </div>

      <!-- 5. SYNCY ASSISTANT -->
      <div v-else-if="activeId === 'assistant'" key="assistant" class="sc-stage sc-assistant">
        <div class="sc-otter-spot">
          <Otter state="normal" />
        </div>
        <div class="sc-speech">
          <strong>“Survey charts are due tomorrow — check in with Marcus?”</strong>
          <div class="sc-speech-actions">
            <button type="button" class="sc-draft-btn" @click="nudgeOpen = !nudgeOpen">
              <Icon name="Send" :size="12" />{{ nudgeOpen ? 'Hide draft' : 'Draft check-in' }}
            </button>
            <span v-if="nudgeOpen" class="sc-draft-msg">“Hey Marcus, need a hand with the charts?”</span>
          </div>
        </div>
      </div>

      <!-- 6. TASK MANAGEMENT -->
      <div v-else key="tasks" class="sc-stage sc-tasks">
        <div class="sc-board">
          <div class="sc-bcol">
            <span class="sc-bhead"><i class="blue"></i>In Progress</span>
            <div class="sc-bcard">
              <strong>Cost-benefit table</strong>
              <div><span class="sc-av xs" style="background:#389981">ML</span><em>Thu</em></div>
            </div>
          </div>
          <div class="sc-bcol">
            <span class="sc-bhead"><i class="amber"></i>Review</span>
            <div class="sc-bcard">
              <strong>APA references</strong>
              <div><span class="sc-av xs" style="background:#8c65c9">AT</span><em>Fri</em></div>
            </div>
          </div>
          <div class="sc-bcol">
            <span class="sc-bhead"><i class="mint"></i>Done</span>
            <div class="sc-bcard done">
              <strong>Survey analysis</strong>
              <div><span class="sc-av xs" style="background:#4d6ec5">SK</span><em class="done-tag">✓</em></div>
            </div>
          </div>
        </div>
      </div>
    </Transition>

    <small class="sc-note">Illustrative preview data · AI assessments are advisory.</small>
  </section>
</template>

<style scoped>
.gs-showcase {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  padding: 20px 26px 14px;
  text-align: left;
}

.sc-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 18px;
}

.sc-top h3 {
  font-size: clamp(20px, 2vw, 24px);
  font-weight: 750;
  letter-spacing: -0.035em;
  color: #172650;
  margin: 0;
}

.sc-nav-steps {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.sc-nav-steps span {
  font-size: 11.5px;
  font-weight: 600;
  color: #7786a5;
  margin-right: 2px;
  font-variant-numeric: tabular-nums;
}

.sc-arrow {
  width: 28px;
  height: 28px;
  border-radius: 999px;
  border: 1px solid #dfe6f5;
  background: rgba(255, 255, 255, 0.85);
  color: #253661;
  font-size: 16px;
  line-height: 1;
  display: grid;
  place-items: center;
  transition: background 140ms ease, border-color 140ms ease;
}

.sc-arrow:hover {
  background: #ffffff;
  border-color: #b7c8ee;
}

.sc-stage {
  flex: 1;
  display: grid;
  align-items: center;
  gap: 22px;
  min-height: 0;
}

.sc-note {
  margin-top: 14px;
  text-align: center;
  font-size: 10.5px;
  color: #8290ac;
}

.sc-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 650;
}

.sc-pill.mint { background: #dcfce7; color: #166534; }
.sc-pill.rose { background: #fee2e2; color: #991b1b; }

/* 1. AI Feasibility Check */
.sc-feasibility {
  grid-template-columns: 164px minmax(0, 1fr);
}

.sc-ring-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.sc-ring-wrap {
  position: relative;
  width: 112px;
  height: 112px;
}

.sc-ring-wrap svg { width: 100%; height: 100%; }
.sc-ring-arc { transition: stroke-dasharray 260ms ease, stroke 220ms ease; }

.sc-ring-val {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

.sc-ring-val strong { font-size: 22px; font-weight: 750; color: #172650; line-height: 1.1; }
.sc-ring-val span { font-size: 11px; color: #6c7b9b; }

.sc-check-col {
  display: grid;
  gap: 8px;
}

.sc-check-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-radius: 12px;
  border: 0;
  background: rgba(244, 247, 254, 0.85);
  color: #172650;
  font-size: 13px;
  font-weight: 600;
  text-align: left;
  transition: background 140ms ease, transform 140ms ease;
}

.sc-check-item.met svg { color: #18a067; }

.sc-check-item.missing {
  background: #fff1f2;
  color: #881c2b;
  cursor: pointer;
}

.sc-check-item.missing:hover {
  background: #ffe4e7;
  transform: translateX(2px);
}

.sc-check-item.missing svg { color: #dc2626; }

.sc-check-item em {
  margin-left: auto;
  font-style: normal;
  font-size: 11px;
  font-weight: 700;
  padding: 2px 9px;
  border-radius: 999px;
  background: #fee2e2;
  color: #991b1b;
}

.sc-check-item em.added {
  background: #dcfce7;
  color: #166534;
}

/* 2. Contribution Report */
.sc-contribution {
  grid-template-columns: 1.15fr 1fr;
}

.sc-bars {
  display: grid;
  gap: 8px;
}

.sc-bar-row {
  display: grid;
  grid-template-columns: 28px 58px minmax(0, 1fr) 34px;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border-radius: 12px;
  border: 0;
  background: rgba(244, 247, 254, 0.78);
  text-align: left;
  transition: background 140ms ease;
}

.sc-bar-row:hover { background: #eef3fe; }
.sc-bar-row.active { background: #e6eeff; }

.sc-av {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  color: #ffffff;
  font-size: 10px;
  font-weight: 700;
  display: grid;
  place-items: center;
}

.sc-av.lg { width: 36px; height: 36px; font-size: 12px; }
.sc-av.xs { width: 22px; height: 22px; font-size: 8.5px; }

.sc-bar-name { font-size: 12.5px; font-weight: 600; color: #172650; }
.sc-bar-row strong { font-size: 12px; color: #526285; text-align: right; font-variant-numeric: tabular-nums; }

.sc-bar-track {
  height: 7px;
  border-radius: 99px;
  background: #e1e8f7;
  overflow: hidden;
}

.sc-bar-track i {
  display: block;
  height: 100%;
  border-radius: 99px;
}

.sc-report-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px 18px;
  border-radius: 16px;
  background: linear-gradient(150deg, #f6f8ff, #f1ecff);
}

.sc-report-top {
  display: flex;
  align-items: center;
  gap: 11px;
}

.sc-report-top strong { display: block; font-size: 14px; color: #172650; }
.sc-report-top small { font-size: 11.5px; color: #677699; }

.sc-evidence-row {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.sc-evidence-row span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border-radius: 999px;
  background: #ffffff;
  color: #2c3f6f;
  font-size: 11.5px;
  font-weight: 600;
}

.sc-export-pill {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 9px 12px;
  border-radius: 11px;
  background: #1f3062;
  color: #ffffff;
  font-size: 12px;
  font-weight: 600;
}

.sc-export-pill em {
  margin-left: auto;
  font-style: normal;
  font-size: 10.5px;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.18);
  color: #b8f5d8;
}

/* 3. Smart Scheduling */
.sc-scheduling {
  grid-template-columns: 1.35fr 1fr;
}

.sc-mini-cal {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
}

.sc-cal-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  padding: 10px 6px;
  border-radius: 13px;
  border: 0;
  background: #f5f8fe;
  color: #293a64;
  transition: background 140ms ease, transform 140ms ease;
}

.sc-cal-col:hover { background: #eaf0fd; }
.sc-cal-col.active { background: #1e3163; color: #ffffff; transform: translateY(-2px); }

.sc-cal-day { font-size: 10.5px; font-weight: 600; opacity: 0.78; }
.sc-cal-col strong { font-size: 15px; font-weight: 700; }

.sc-cal-slots {
  display: grid;
  gap: 4px;
  width: 100%;
  margin-top: 4px;
}

.sc-cal-slots i {
  display: block;
  height: 12px;
  border-radius: 5px;
  background: #e4eaf6;
}

.sc-cal-slots i.all { background: #34c283; }
.sc-cal-slots i.free { background: #9ee5c3; }
.sc-cal-slots i.partial { background: #fcd34d; }
.sc-cal-slots i.busy { background: #fca5a5; }

.sc-match-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  padding: 18px;
  border-radius: 16px;
  background: #f3f9f6;
}

.sc-match-card strong { font-size: 17px; color: #172650; }

.sc-av-stack {
  display: flex;
  gap: 5px;
}

.sc-av-stack i {
  font-style: normal;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: #ffffff;
  color: #1f3062;
  font-size: 10px;
  font-weight: 700;
  display: grid;
  place-items: center;
  box-shadow: 0 2px 6px rgba(23, 38, 80, 0.08);
}

/* 4. Budget & Resources */
.sc-budget {
  grid-template-columns: 160px minmax(0, 1fr);
}

.sc-donut-box {
  position: relative;
  width: 132px;
  height: 132px;
  margin: 0 auto;
}

.sc-donut-box svg { width: 100%; height: 100%; }

.sc-donut-box > div {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

.sc-donut-box strong { font-size: 19px; color: #172650; line-height: 1.15; }
.sc-donut-box span { font-size: 10.5px; color: #6d7c9c; }

.sc-budget-info {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sc-fin-pills {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.sc-fin-pills > div {
  padding: 11px 14px;
  border-radius: 12px;
  background: #f5f8fe;
}

.sc-fin-pills span { display: block; font-size: 11px; color: #6c7c9b; }
.sc-fin-pills strong { font-size: 18px; color: #172650; }
.sc-fin-pills .mint-txt { color: #15803d; }

.sc-cat-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.sc-cat-list span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 11px;
  border-radius: 999px;
  background: #f6f8fd;
  font-size: 12px;
  color: #374872;
}

.sc-cat-list i { width: 8px; height: 8px; border-radius: 50%; }
.sc-cat-list b { color: #172650; }

/* 5. Syncy Assistant */
.sc-assistant {
  grid-template-columns: 116px minmax(0, 1fr);
}

.sc-otter-spot {
  width: 110px;
  height: 110px;
  margin: 0 auto;
}

.sc-otter-spot :deep(.otter) {
  width: 110px;
  height: 110px;
}

.sc-speech {
  padding: 18px 20px;
  border-radius: 16px;
  background: linear-gradient(145deg, #f5f8ff, #f1ecff);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sc-speech strong {
  font-size: 15px;
  line-height: 1.45;
  color: #172650;
}

.sc-speech-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.sc-draft-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 13px;
  border-radius: 999px;
  border: 0;
  background: #1f3062;
  color: #ffffff;
  font-size: 12px;
  font-weight: 600;
}

.sc-draft-msg {
  font-size: 12px;
  color: #3f4d78;
  background: #ffffff;
  padding: 6px 11px;
  border-radius: 10px;
}

/* 6. Task Management */
.sc-board {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  width: 100%;
}

.sc-bcol {
  padding: 12px;
  border-radius: 14px;
  background: #f5f8fe;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.sc-bhead {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 700;
  color: #3c4d77;
}

.sc-bhead i { width: 7px; height: 7px; border-radius: 50%; }
.sc-bhead i.blue { background: #3b82f6; }
.sc-bhead i.amber { background: #eab308; }
.sc-bhead i.mint { background: #22c55e; }

.sc-bcard {
  padding: 12px;
  border-radius: 11px;
  background: #ffffff;
  box-shadow: 0 2px 8px rgba(23, 38, 80, 0.05);
}

.sc-bcard strong {
  display: block;
  font-size: 13px;
  color: #172650;
  margin-bottom: 10px;
}

.sc-bcard > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.sc-bcard em {
  font-style: normal;
  font-size: 11px;
  font-weight: 600;
  color: #6b7b9a;
}

.sc-bcard em.done-tag {
  color: #16a34a;
  font-weight: 700;
}

.sc-fade-enter-active,
.sc-fade-leave-active {
  transition: opacity 150ms ease, transform 150ms ease;
}

.sc-fade-enter-from { opacity: 0; transform: translateY(4px); }
.sc-fade-leave-to { opacity: 0; transform: translateY(-4px); }

@media (max-width: 860px) {
  .gs-showcase { padding: 16px; }
  .sc-feasibility,
  .sc-contribution,
  .sc-scheduling,
  .sc-budget,
  .sc-assistant,
  .sc-board {
    grid-template-columns: 1fr;
  }
}

@media (prefers-reduced-motion: reduce) {
  .sc-fade-enter-active,
  .sc-fade-leave-active,
  .sc-ring-arc {
    transition: none;
  }
}
</style>
