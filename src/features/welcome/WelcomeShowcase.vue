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

// Local interactive preview states (purely illustrative sample data)
const feasibilityTab = ref('checklist')
const contributionTab = ref('breakdown')
const selectedMember = ref('Sarah')
const selectedSlot = ref('thu-14')
const showNudgeDraft = ref(false)

watch(
  () => props.activeId,
  () => {
    showNudgeDraft.value = false
  }
)

function step(delta) {
  const next = (activeIndex.value + delta + props.features.length) % props.features.length
  emit('select', props.features[next].id)
}

const rubricCriteria = [
  { title: 'Executive summary & problem framing', status: 'met', note: 'Matches brief section 1 (420 words)' },
  { title: 'Primary campus survey data (n ≥ 30)', status: 'met', note: '38 responses summarised in section 3' },
  { title: 'Cost-benefit comparison table', status: 'missing', note: 'Missing deliverable — required for 20% rubric weight' },
  { title: 'APA 7 citations & reference appendix', status: 'review', note: '3 inline citations missing from reference list' }
]

const members = [
  { name: 'Sarah', initials: 'SK', color: '#4d6ec5', done: 3, total: 3, share: 28, github: '6 commits · 1 PR', docs: '4 section edits', note: 'Completed survey analysis & methodology draft' },
  { name: 'Marcus', initials: 'ML', color: '#389981', done: 2, total: 3, share: 24, github: '4 commits', docs: '3 section edits', note: 'Built charts; cost-benefit table in progress' },
  { name: 'Amelia', initials: 'AT', color: '#8c65c9', done: 2, total: 3, share: 22, github: '2 commits', docs: '5 section edits', note: 'Drafted intro & stakeholder interviews' },
  { name: 'You', initials: 'YL', color: '#c48349', done: 3, total: 3, share: 26, github: '5 commits · 1 PR', docs: '3 section edits', note: 'Compiled slides & verified citations' }
]

const activeMember = computed(() => members.find((m) => m.name === selectedMember.value) || members[0])

const scheduleSlots = [
  { id: 'tue-10', day: 'Tue', time: '10:00–11:00', free: '3/4 Free', state: 'partial', people: ['SK', 'ML', 'YL'] },
  { id: 'wed-14', day: 'Wed', time: '14:00–15:00', free: 'Busy', state: 'busy', people: [] },
  { id: 'thu-14', day: 'Thu', time: '14:00–15:30', free: '4/4 Free', state: 'all', people: ['SK', 'ML', 'AT', 'YL'] },
  { id: 'fri-09', day: 'Fri', time: '09:30–10:30', free: '4/4 Free', state: 'all', people: ['SK', 'ML', 'AT', 'YL'] }
]

const chosenSlot = computed(() => scheduleSlots.find((s) => s.id === selectedSlot.value) || scheduleSlots[2])
</script>

<template>
  <section class="gs-showcase" :aria-label="`${current.solution} interactive preview`">
    <header class="sc-header">
      <div class="sc-header-copy">
        <div class="sc-meta-row">
          <span class="sc-problem-pill">
            <span>Problem:</span> “{{ current.problem }}”
          </span>
          <span v-if="current.featured" class="sc-usp-badge">
            <Icon name="Sparkles" :size="11" />Key differentiator
          </span>
        </div>
        <h3>{{ current.headline }}</h3>
        <p>{{ current.summary }}</p>
      </div>

      <div class="sc-tour-controls" aria-label="Guided feature tour controls">
        <span class="sc-step-count">{{ activeIndex + 1 }} / {{ features.length }}</span>
        <button type="button" class="sc-step-btn" aria-label="Previous capability" @click="step(-1)">‹</button>
        <button type="button" class="sc-step-btn" aria-label="Next capability" @click="step(1)">›</button>
      </div>
    </header>

    <Transition name="sc-swap" mode="out-in">
      <!-- 1. AI FEASIBILITY CHECK (USP #1) -->
      <div v-if="activeId === 'feasibility'" key="feasibility" class="sc-body sc-feasibility">
        <div class="sc-mini-bar">
          <div class="sc-mini-title">
            <Icon name="ShieldCheck" :size="15" />
            <strong>ENV302 Rubric &amp; Draft Check</strong>
            <span class="sc-status-pill warn">2 / 4 criteria met · Gaps found</span>
          </div>
          <div class="sc-subtabs" role="tablist" aria-label="AI Feasibility Check views">
            <button type="button" role="tab" :aria-selected="feasibilityTab === 'checklist'" :class="{ active: feasibilityTab === 'checklist' }" @click="feasibilityTab = 'checklist'">
              Checklist
            </button>
            <button type="button" role="tab" :aria-selected="feasibilityTab === 'risks'" :class="{ active: feasibilityTab === 'risks' }" @click="feasibilityTab = 'risks'">
              Risks &amp; Tips
            </button>
          </div>
        </div>

        <div v-if="feasibilityTab === 'checklist'" class="sc-check-list">
          <div v-for="item in rubricCriteria" :key="item.title" class="sc-check-row" :class="item.status">
            <span class="sc-check-icon" aria-hidden="true">
              <Icon :name="item.status === 'met' ? 'CheckCircle2' : 'Info'" :size="14" />
            </span>
            <div class="sc-check-copy">
              <strong>{{ item.title }}</strong>
              <small>{{ item.note }}</small>
            </div>
            <span class="sc-check-tag" :class="item.status">
              {{ item.status === 'met' ? 'Met' : item.status === 'missing' ? 'Missing' : 'Review' }}
            </span>
          </div>
        </div>

        <div v-else class="sc-risks-grid">
          <article class="sc-risk-card high">
            <span class="sc-risk-sev">High risk</span>
            <strong>Missing 20% rubric deliverable</strong>
            <p>The cost-benefit comparison table from the assignment brief isn’t present in the attached draft yet.</p>
          </article>
          <article class="sc-risk-card med">
            <span class="sc-risk-sev">Schedule risk</span>
            <strong>Submission deadline in 3 days</strong>
            <p>APA citation cleanup and appendix formatting are still unscheduled before Friday 5 PM.</p>
          </article>
        </div>

        <div class="sc-syncy-tip">
          <Icon name="Sparkles" :size="14" />
          <p><strong>Syncy suggestion:</strong> Assign the cost-benefit table to Marcus today and re-verify your draft before Thursday’s review.</p>
        </div>
        <small class="sc-disclaimer">Illustrative preview · AI rubric checks highlight likely gaps and do not guarantee academic grading compliance.</small>
      </div>

      <!-- 2. CONTRIBUTION REPORT (USP #2) -->
      <div v-else-if="activeId === 'contribution'" key="contribution" class="sc-body sc-contribution">
        <div class="sc-mini-bar">
          <div class="sc-mini-title">
            <Icon name="Users" :size="15" />
            <strong>Team Contribution Overview</strong>
            <span class="sc-status-pill good">10 / 12 tasks · Synced</span>
          </div>
          <div class="sc-subtabs" role="tablist" aria-label="Contribution Report views">
            <button type="button" role="tab" :aria-selected="contributionTab === 'breakdown'" :class="{ active: contributionTab === 'breakdown' }" @click="contributionTab = 'breakdown'">
              Breakdown
            </button>
            <button type="button" role="tab" :aria-selected="contributionTab === 'report'" :class="{ active: contributionTab === 'report' }" @click="contributionTab = 'report'">
              Report preview
            </button>
          </div>
        </div>

        <div v-if="contributionTab === 'breakdown'" class="sc-contrib-split">
          <div class="sc-member-list">
            <button
              v-for="m in members"
              :key="m.name"
              type="button"
              class="sc-member-row"
              :class="{ active: selectedMember === m.name }"
              @click="selectedMember = m.name"
            >
              <span class="sc-avatar" :style="{ background: m.color }">{{ m.initials }}</span>
              <div class="sc-member-main">
                <div class="sc-member-top">
                  <strong>{{ m.name }}</strong>
                  <span>{{ m.done }}/{{ m.total }} tasks</span>
                </div>
                <div class="sc-bar"><i :style="{ width: (m.done / m.total) * 100 + '%', background: m.color }"></i></div>
              </div>
            </button>
          </div>

          <div class="sc-member-detail">
            <span class="sc-detail-kicker">Recorded activity · {{ activeMember.name }}</span>
            <p class="sc-detail-note">{{ activeMember.note }}</p>
            <div class="sc-activity-chips">
              <span><Icon name="GitBranch" :size="12" />{{ activeMember.github }}</span>
              <span><Icon name="FileText" :size="12" />{{ activeMember.docs }}</span>
            </div>
            <div class="sc-workload-row">
              <span>Task distribution share</span>
              <strong>{{ activeMember.share }}%</strong>
            </div>
          </div>
        </div>

        <div v-else class="sc-report-sheet">
          <div class="sc-report-head">
            <div>
              <strong>Weekly Contribution Summary</strong>
              <small>ENV302 Campus Sustainability · Dec 1 – Dec 5</small>
            </div>
            <span class="sc-status-pill neutral">Printable report</span>
          </div>
          <div class="sc-report-stats">
            <div><span>Tasks completed</span><strong>10 / 12</strong></div>
            <div><span>GitHub commits</span><strong>17 linked</strong></div>
            <div><span>Doc revisions</span><strong>15 logged</strong></div>
          </div>
          <p class="sc-report-copy">All 4 team members logged completed tasks and linked document or repository updates this week, with balanced workload across research, analysis, and slides.</p>
        </div>

        <small class="sc-disclaimer">Illustrative preview · Recorded tasks and activity support transparency, not definitive measures of effort or quality.</small>
      </div>

      <!-- 3. SMART SCHEDULING -->
      <div v-else-if="activeId === 'scheduling'" key="scheduling" class="sc-body sc-scheduling">
        <div class="sc-mini-bar">
          <div class="sc-mini-title">
            <Icon name="CalendarDays" :size="15" />
            <strong>Team Availability &amp; Meeting Proposals</strong>
          </div>
          <span class="sc-status-pill good">OCR timetable import</span>
        </div>

        <div class="sc-slot-grid">
          <button
            v-for="slot in scheduleSlots"
            :key="slot.id"
            type="button"
            class="sc-slot-card"
            :class="[slot.state, { active: selectedSlot === slot.id }]"
            :disabled="slot.state === 'busy'"
            @click="selectedSlot = slot.id"
          >
            <span class="sc-slot-day">{{ slot.day }}</span>
            <strong>{{ slot.time }}</strong>
            <span class="sc-slot-state">{{ slot.free }}</span>
            <div v-if="slot.people.length" class="sc-mini-avatars">
              <i v-for="p in slot.people" :key="p">{{ p }}</i>
            </div>
          </button>
        </div>

        <div class="sc-proposal-bar">
          <div>
            <strong>Selected slot: {{ chosenSlot.day }} · {{ chosenSlot.time }}</strong>
            <small>{{ chosenSlot.free }} — ready to send a meeting proposal to the team.</small>
          </div>
          <span class="sc-status-pill good">Best overlap</span>
        </div>
      </div>

      <!-- 4. BUDGET & RESOURCES -->
      <div v-else-if="activeId === 'budget'" key="budget" class="sc-body sc-budget">
        <div class="sc-mini-bar">
          <div class="sc-mini-title">
            <Icon name="Wallet" :size="15" />
            <strong>Shared Project Pot</strong>
          </div>
          <span class="sc-status-pill neutral">RM 315 available of RM 500</span>
        </div>

        <div class="sc-budget-grid">
          <div class="sc-donut-wrap">
            <svg class="sc-donut" viewBox="0 0 110 110" aria-hidden="true">
              <circle cx="55" cy="55" r="42" fill="none" stroke="#e9eef9" stroke-width="13" />
              <circle cx="55" cy="55" r="42" fill="none" stroke="#5b7ee6" stroke-width="13" stroke-dasharray="98 166" stroke-dashoffset="0" transform="rotate(-90 55 55)" />
              <circle cx="55" cy="55" r="42" fill="none" stroke="#8f6ee8" stroke-width="13" stroke-dasharray="56 208" stroke-dashoffset="-98" transform="rotate(-90 55 55)" />
              <circle cx="55" cy="55" r="42" fill="none" stroke="#3fa786" stroke-width="13" stroke-dasharray="35 229" stroke-dashoffset="-154" transform="rotate(-90 55 55)" />
            </svg>
            <div class="sc-donut-center">
              <small>Spent</small>
              <strong>RM 185</strong>
            </div>
          </div>

          <div class="sc-expense-rows">
            <div class="sc-expense-row">
              <span><i style="background:#5b7ee6"></i>Poster &amp; materials</span>
              <small>Sarah · Receipt attached</small>
              <strong>RM 95</strong>
            </div>
            <div class="sc-expense-row">
              <span><i style="background:#8f6ee8"></i>Survey printing</span>
              <small>Marcus · Receipt attached</small>
              <strong>RM 55</strong>
            </div>
            <div class="sc-expense-row">
              <span><i style="background:#3fa786"></i>Site visit transport</span>
              <small>Amelia · Logged Dec 2</small>
              <strong>RM 35</strong>
            </div>
          </div>
        </div>
      </div>

      <!-- 5. SYNCY ASSISTANT -->
      <div v-else-if="activeId === 'assistant'" key="assistant" class="sc-body sc-assistant">
        <div class="sc-assistant-top">
          <div class="sc-otter-mini"><Otter state="normal" /></div>
          <div class="sc-assistant-copy">
            <strong>Syncy spotted 1 stalled task</strong>
            <p>“Survey data chart” is 1 day past its checkpoint. Want a polite check-in message for WhatsApp or Telegram?</p>
            <div class="sc-assistant-actions">
              <button type="button" class="sc-inline-btn" @click="showNudgeDraft = !showNudgeDraft">
                <Icon name="Send" :size="12" />{{ showNudgeDraft ? 'Hide draft nudge' : 'Preview draft nudge' }}
              </button>
              <span class="sc-chip-tag">Break down brief</span>
              <span class="sc-chip-tag">Find meeting slot</span>
            </div>
          </div>
        </div>

        <div v-if="showNudgeDraft" class="sc-nudge-preview">
          <span>Draft check-in message</span>
          <p>“Hey Marcus! Just checking how the survey charts are coming along—let us know if you need a hand before Thursday’s review.”</p>
        </div>
        <div v-else class="sc-signal-strip">
          <span><Icon name="Sparkles" :size="13" />Workspace scan active</span>
          <small>Surfaces deadline risks, missing rubric sections, and free meeting slots.</small>
        </div>
      </div>

      <!-- 6. TASK & MILESTONE TRACKING -->
      <div v-else key="tasks" class="sc-body sc-tasks">
        <div class="sc-mini-bar">
          <div class="sc-mini-title">
            <Icon name="ListTodo" :size="15" />
            <strong>Kanban &amp; Milestone Board</strong>
          </div>
          <span class="sc-status-pill neutral">Board · List · Calendar</span>
        </div>

        <div class="sc-kanban">
          <div class="sc-col">
            <span class="sc-col-head"><i></i>In Progress</span>
            <div class="sc-kcard">
              <strong>Cost-benefit table</strong>
              <small>Marcus · Due Thu</small>
              <span class="sc-ktag blue">Doc linked</span>
            </div>
          </div>
          <div class="sc-col">
            <span class="sc-col-head review"><i></i>Review</span>
            <div class="sc-kcard">
              <strong>APA references</strong>
              <small>Amelia · Due Fri</small>
              <span class="sc-ktag amber">Rubric check</span>
            </div>
          </div>
          <div class="sc-col">
            <span class="sc-col-head done"><i></i>Complete</span>
            <div class="sc-kcard">
              <strong>Survey analysis</strong>
              <small>Sarah · Done</small>
              <span class="sc-ktag green">3 commits</span>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </section>
</template>

<style scoped>
.gs-showcase {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  padding: 18px 20px;
  border-radius: 15px;
  background: rgba(255, 255, 255, 0.86);
  border: 1px solid rgba(220, 227, 246, 0.92);
  box-shadow: 0 8px 28px rgba(34, 52, 87, 0.06), inset 0 1px 0 #ffffff;
  text-align: left;
}

.sc-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  padding-bottom: 13px;
  margin-bottom: 13px;
  border-bottom: 1px solid #edf1fa;
}

.sc-header-copy {
  min-width: 0;
}

.sc-meta-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  margin-bottom: 6px;
}

.sc-problem-pill {
  font-size: 11px;
  font-weight: 500;
  color: #536285;
  background: #f2f5fd;
  border: 1px solid #e2e8f7;
  padding: 3px 9px;
  border-radius: 999px;
}

.sc-problem-pill span {
  font-weight: 700;
  color: #3a4c78;
}

.sc-usp-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 10.5px;
  font-weight: 700;
  color: #5b43c8;
  background: linear-gradient(120deg, #ede9fe, #e4eeff);
  border: 1px solid #dcd3fc;
  padding: 3px 9px;
  border-radius: 999px;
}

.sc-header h3 {
  font-size: 19px;
  font-weight: 750;
  letter-spacing: -0.03em;
  color: #172650;
  margin: 0 0 4px;
}

.sc-header p {
  font-size: 12.5px;
  line-height: 1.5;
  color: #556484;
  margin: 0;
}

.sc-tour-controls {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

.sc-step-count {
  font-size: 11px;
  font-weight: 600;
  color: #6b7b9b;
  margin-right: 4px;
  font-variant-numeric: tabular-nums;
}

.sc-step-btn {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  border: 1px solid #dce4f4;
  background: #ffffff;
  color: #253661;
  font-size: 16px;
  line-height: 1;
  display: grid;
  place-items: center;
  transition: background 140ms ease, border-color 140ms ease;
}

.sc-step-btn:hover {
  background: #eff4ff;
  border-color: #bfd0f3;
}

.sc-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 11px;
  min-height: 0;
}

.sc-mini-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.sc-mini-title {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
  color: #284286;
}

.sc-mini-title strong {
  font-size: 13px;
  font-weight: 650;
  color: #172650;
}

.sc-status-pill {
  font-size: 10.5px;
  font-weight: 600;
  padding: 3px 9px;
  border-radius: 999px;
}

.sc-status-pill.warn {
  background: #fef3c7;
  color: #92400e;
}

.sc-status-pill.good {
  background: #dcfce7;
  color: #166534;
}

.sc-status-pill.neutral {
  background: #eef3fc;
  color: #36508d;
}

.sc-subtabs {
  display: inline-flex;
  padding: 2px;
  border-radius: 999px;
  background: #eff3fb;
  gap: 2px;
}

.sc-subtabs button {
  border: 0;
  background: transparent;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  color: #5b6c8f;
  transition: background 140ms ease, color 140ms ease;
}

.sc-subtabs button.active {
  background: #ffffff;
  color: #172650;
  box-shadow: 0 1px 4px rgba(23, 38, 80, 0.09);
}

/* AI Feasibility Check */
.sc-check-list {
  display: grid;
  gap: 6px;
}

.sc-check-row {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 10px;
  border-radius: 10px;
  background: #f8fafe;
  border: 1px solid #e7edf8;
}

.sc-check-row.missing {
  background: #fff7f7;
  border-color: #fbd5d8;
}

.sc-check-row.review {
  background: #fffbeb;
  border-color: #fde8b4;
}

.sc-check-icon {
  display: grid;
  place-items: center;
  flex-shrink: 0;
}

.sc-check-row.met .sc-check-icon { color: #16a34a; }
.sc-check-row.missing .sc-check-icon { color: #dc2626; }
.sc-check-row.review .sc-check-icon { color: #d97706; }

.sc-check-copy {
  min-width: 0;
  flex: 1;
}

.sc-check-copy strong {
  display: block;
  font-size: 12px;
  font-weight: 600;
  color: #172650;
  line-height: 1.3;
}

.sc-check-copy small {
  display: block;
  font-size: 11px;
  color: #627292;
  line-height: 1.3;
}

.sc-check-tag {
  font-size: 10px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 999px;
  flex-shrink: 0;
}

.sc-check-tag.met { background: #dcfce7; color: #166534; }
.sc-check-tag.missing { background: #fee2e2; color: #991b1b; }
.sc-check-tag.review { background: #fef3c7; color: #92400e; }

.sc-risks-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.sc-risk-card {
  padding: 11px 12px;
  border-radius: 11px;
  border: 1px solid #e6ecf8;
  background: #fafcff;
}

.sc-risk-card.high {
  background: #fff7f7;
  border-color: #fad3d6;
}

.sc-risk-card.med {
  background: #fffbeb;
  border-color: #fce6b0;
}

.sc-risk-sev {
  display: inline-block;
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  margin-bottom: 5px;
}

.sc-risk-card.high .sc-risk-sev { color: #b91c1c; }
.sc-risk-card.med .sc-risk-sev { color: #b45309; }

.sc-risk-card strong {
  display: block;
  font-size: 12.5px;
  color: #172650;
  margin-bottom: 4px;
}

.sc-risk-card p {
  font-size: 11.5px;
  line-height: 1.45;
  color: #5b6a88;
  margin: 0;
}

.sc-syncy-tip {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 11px;
  border-radius: 10px;
  background: linear-gradient(125deg, #eef3ff, #f3ecff);
  border: 1px solid #dce1fb;
  color: #3f3a80;
}

.sc-syncy-tip p {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.45;
}

.sc-disclaimer {
  margin-top: auto;
  font-size: 10.5px;
  color: #7c8aa6;
  line-height: 1.4;
}

/* Contribution Report */
.sc-contrib-split {
  display: grid;
  grid-template-columns: 1.15fr 1fr;
  gap: 11px;
}

.sc-member-list {
  display: grid;
  gap: 6px;
}

.sc-member-row {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 7px 9px;
  border-radius: 10px;
  border: 1px solid #e7edf8;
  background: #f9fbff;
  text-align: left;
  transition: border-color 140ms ease, background 140ms ease;
}

.sc-member-row:hover {
  background: #f1f5fe;
}

.sc-member-row.active {
  background: #edf3ff;
  border-color: #b7cbf6;
}

.sc-avatar {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  color: #ffffff;
  font-size: 10px;
  font-weight: 700;
  display: grid;
  place-items: center;
  flex-shrink: 0;
}

.sc-member-main {
  flex: 1;
  min-width: 0;
}

.sc-member-top {
  display: flex;
  justify-content: space-between;
  font-size: 11.5px;
  margin-bottom: 4px;
}

.sc-member-top strong { color: #172650; }
.sc-member-top span { color: #637394; }

.sc-bar {
  height: 5px;
  border-radius: 99px;
  background: #e4eaf6;
  overflow: hidden;
}

.sc-bar i {
  display: block;
  height: 100%;
  border-radius: 99px;
}

.sc-member-detail {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-radius: 11px;
  background: linear-gradient(155deg, #f8faff, #f4f0ff);
  border: 1px solid #e1e5f8;
}

.sc-detail-kicker {
  font-size: 10.5px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #5b52a3;
}

.sc-detail-note {
  font-size: 12px;
  line-height: 1.45;
  color: #25365e;
  margin: 0;
}

.sc-activity-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.sc-activity-chips span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 600;
  padding: 4px 8px;
  border-radius: 8px;
  background: #ffffff;
  border: 1px solid #dfe5f5;
  color: #364a78;
}

.sc-workload-row {
  margin-top: auto;
  padding-top: 8px;
  border-top: 1px solid #e4e8f7;
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  font-size: 11.5px;
  color: #5c6c8d;
}

.sc-workload-row strong {
  font-size: 15px;
  color: #172650;
}

.sc-report-sheet {
  padding: 13px 14px;
  border-radius: 12px;
  background: #fafcff;
  border: 1px solid #e2e9f7;
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.sc-report-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10px;
}

.sc-report-head strong { display: block; font-size: 13px; color: #172650; }
.sc-report-head small { font-size: 11px; color: #677798; }

.sc-report-stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}

.sc-report-stats > div {
  padding: 9px 10px;
  border-radius: 9px;
  background: #ffffff;
  border: 1px solid #e7edf8;
}

.sc-report-stats span { display: block; font-size: 10.5px; color: #6b7c9c; }
.sc-report-stats strong { font-size: 15px; color: #172650; }

.sc-report-copy {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: #536385;
}

/* Smart Scheduling */
.sc-slot-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.sc-slot-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px;
  border-radius: 11px;
  border: 1px solid transparent;
  text-align: left;
  transition: transform 140ms ease, box-shadow 140ms ease;
}

.sc-slot-card.all { background: #ecfdf5; border-color: #bbf7d0; color: #14532d; }
.sc-slot-card.partial { background: #fffbeb; border-color: #fde68a; color: #78350f; }
.sc-slot-card.busy { background: #fef2f2; border-color: #fecaca; color: #991b1b; opacity: 0.78; cursor: not-allowed; }
.sc-slot-card.active { box-shadow: 0 0 0 2px #2a4ec4; transform: translateY(-1px); }

.sc-slot-day { font-size: 10.5px; font-weight: 700; text-transform: uppercase; opacity: 0.8; }
.sc-slot-card strong { font-size: 11.5px; }
.sc-slot-state { font-size: 11px; font-weight: 600; }

.sc-mini-avatars {
  display: flex;
  gap: 3px;
  margin-top: 4px;
}

.sc-mini-avatars i {
  font-style: normal;
  font-size: 8.5px;
  font-weight: 700;
  width: 19px;
  height: 19px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.88);
  color: #172650;
  display: grid;
  place-items: center;
}

.sc-proposal-bar {
  margin-top: auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 11px;
  background: #f5f8ff;
  border: 1px solid #dfe8fa;
}

.sc-proposal-bar strong { display: block; font-size: 12px; color: #172650; }
.sc-proposal-bar small { font-size: 11px; color: #5f6f8e; }

/* Budget & Resources */
.sc-budget-grid {
  display: grid;
  grid-template-columns: 120px minmax(0, 1fr);
  gap: 16px;
  align-items: center;
  padding: 6px 0;
}

.sc-donut-wrap {
  position: relative;
  width: 112px;
  height: 112px;
  margin: 0 auto;
}

.sc-donut { width: 100%; height: 100%; }

.sc-donut-center {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

.sc-donut-center small { font-size: 10px; color: #6c7c9b; }
.sc-donut-center strong { font-size: 16px; color: #172650; }

.sc-expense-rows { display: grid; gap: 7px; }

.sc-expense-row {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 2px 10px;
  padding: 8px 10px;
  border-radius: 10px;
  background: #f8fafe;
  border: 1px solid #e7edf8;
}

.sc-expense-row > span {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  font-weight: 600;
  color: #172650;
}

.sc-expense-row > span i {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.sc-expense-row > strong {
  grid-column: 2;
  grid-row: 1 / 3;
  align-self: center;
  font-size: 12.5px;
  color: #172650;
}

.sc-expense-row > small {
  font-size: 10.5px;
  color: #6b7b9a;
  padding-left: 15px;
}

/* Syncy Assistant */
.sc-assistant-top {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 12px;
  border-radius: 12px;
  background: linear-gradient(145deg, #f7f9ff, #f2ecff);
  border: 1px solid #e2e4fa;
}

.sc-otter-mini {
  width: 78px;
  height: 78px;
  flex-shrink: 0;
}

.sc-otter-mini :deep(.otter) {
  width: 78px;
  height: 78px;
}

.sc-assistant-copy strong { display: block; font-size: 13px; color: #172650; margin-bottom: 3px; }
.sc-assistant-copy p { font-size: 12px; line-height: 1.45; color: #546282; margin: 0 0 8px; }

.sc-assistant-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.sc-inline-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border-radius: 999px;
  border: 0;
  background: #233466;
  color: #ffffff;
  font-size: 11px;
  font-weight: 600;
}

.sc-chip-tag {
  padding: 5px 9px;
  border-radius: 999px;
  background: #ffffff;
  border: 1px solid #dce2f6;
  font-size: 11px;
  font-weight: 500;
  color: #465780;
}

.sc-nudge-preview {
  padding: 10px 12px;
  border-radius: 10px;
  background: #ffffff;
  border: 1px solid #d9e2f6;
}

.sc-nudge-preview span {
  display: block;
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #4d5fa3;
  margin-bottom: 4px;
}

.sc-nudge-preview p {
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  color: #26365e;
}

.sc-signal-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 9px 12px;
  border-radius: 10px;
  background: #f7f9fe;
  border: 1px solid #e6ecf8;
}

.sc-signal-strip span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 600;
  color: #2f4b9c;
}

.sc-signal-strip small { font-size: 11px; color: #677797; }

/* Task & Milestone Kanban */
.sc-kanban {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 9px;
}

.sc-col {
  padding: 9px;
  border-radius: 11px;
  background: #f6f8fd;
  border: 1px solid #e7edf8;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sc-col-head {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  font-weight: 700;
  color: #364974;
}

.sc-col-head i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #3b82f6;
}

.sc-col-head.review i { background: #eab308; }
.sc-col-head.done i { background: #22c55e; }

.sc-kcard {
  padding: 9px;
  border-radius: 9px;
  background: #ffffff;
  border: 1px solid #e3eaf7;
}

.sc-kcard strong { display: block; font-size: 12px; color: #172650; margin-bottom: 3px; }
.sc-kcard small { display: block; font-size: 10.5px; color: #697999; margin-bottom: 7px; }

.sc-ktag {
  display: inline-block;
  font-size: 10px;
  font-weight: 650;
  padding: 2px 7px;
  border-radius: 999px;
}

.sc-ktag.blue { background: #e8f1ff; color: #2254a8; }
.sc-ktag.amber { background: #fef3c7; color: #92400e; }
.sc-ktag.green { background: #dcfce7; color: #166534; }

.sc-swap-enter-active,
.sc-swap-leave-active {
  transition: opacity 150ms ease, transform 150ms ease;
}

.sc-swap-enter-from { opacity: 0; transform: translateY(4px); }
.sc-swap-leave-to { opacity: 0; transform: translateY(-4px); }

@media (max-width: 900px) {
  .sc-contrib-split,
  .sc-risks-grid,
  .sc-kanban,
  .sc-budget-grid {
    grid-template-columns: 1fr;
  }

  .sc-slot-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (prefers-reduced-motion: reduce) {
  .sc-swap-enter-active,
  .sc-swap-leave-active {
    transition: none;
  }
}
</style>
