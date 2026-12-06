<script setup>
import { formatTimestamp } from '../utils/dateTime.js'
import { computed } from 'vue'

const props = defineProps({
  report: { type: Object, required: true }
})

const meta = computed(() => props.report?.meta || {})
const overview = computed(() => props.report?.overview || {})
const taskAnalysis = computed(() => props.report?.taskAnalysis || {})
const allocations = computed(() => props.report?.allocations || [])
const workload = computed(() => props.report?.workload || {})
const skillMatching = computed(() => props.report?.skillMatching || {})
const timeline = computed(() => props.report?.timelineFeasibility || {})
const missing = computed(() => props.report?.missingInformation || [])
const narratives = computed(() => props.report?.narratives || {})
const approval = computed(() => props.report?.approvalDetails || {})

const maxWorkloadHours = computed(() => {
  const list = (workload.value.members || []).map(m => Number(m.hours) || 0)
  return Math.max(1, ...list)
})

function formatDateTime(iso) {
  if (!iso) return 'Pending confirmation'
  try {
    return formatTimestamp(iso)
  } catch {
    return iso
  }
}

function priorityColor(label) {
  if (label === 'High') return '#DC2626'
  if (label === 'Medium') return '#D97706'
  return '#2563EB'
}
</script>

<template>
  <div class="td-body-root">
    <!-- Metadata & KPIs -->
    <div class="td-report-meta-grid">
      <div><span>Project</span><strong>{{ meta.projectName }}</strong></div>
      <div><span>Course / Group</span><strong>{{ meta.course || 'Custom project' }}</strong></div>
      <div><span>Target Deadline</span><strong>{{ meta.projectDeadline || 'TBD' }}</strong></div>
      <div><span>Generated Date</span><strong>{{ formatDateTime(meta.generatedAt) }}</strong></div>
      <div><span>Requirements Source</span><strong>{{ overview.rubricFileName || 'Not attached' }}</strong></div>
      <div><span>Approval Status</span><strong>{{ approval.approvalStatusLabel || meta.approvalStatusLabel }}</strong></div>
    </div>

    <div class="td-report-kpis">
      <div class="td-kpi"><span>Team Members</span><strong>{{ overview.memberCount ?? 0 }}</strong></div>
      <div class="td-kpi"><span>Tasks Evaluated</span><strong>{{ taskAnalysis.totalTasks ?? 0 }}</strong></div>
      <div class="td-kpi"><span>Total Effort Hours</span><strong>{{ workload.totalHours ?? 0 }}h</strong></div>
      <div class="td-kpi"><span>Schedule Feasibility</span><strong>{{ timeline.feasibilityStatus || 'Evaluated' }}</strong></div>
    </div>

    <!-- 1. Project and Team Overview -->
    <section class="td-section">
      <h3>1. Project and Team Overview</h3>
      <p>{{ narratives.projectTeamOverviewNarrative }}</p>
      <div class="td-table-wrap">
        <table>
          <thead>
            <tr>
              <th>Member</th>
              <th>Role</th>
              <th>Recorded Skills</th>
              <th>Availability Records</th>
              <th>Assigned Tasks</th>
              <th>Evaluated Hours</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="m in overview.teamRoster || []" :key="m.name">
              <td><strong>{{ m.name }}</strong></td>
              <td>{{ m.role }}</td>
              <td><span :class="{ 'td-muted': !m.skillsRecorded }">{{ m.skillsDisplay }}</span></td>
              <td><span :class="{ 'td-muted': !m.availabilityRecorded }">{{ m.availabilityDisplay }}</span></td>
              <td>{{ m.proposedTaskCount }}</td>
              <td>{{ m.totalProposedHours }}h</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 2. Task Analysis -->
    <section class="td-section">
      <h3>2. Task Analysis</h3>
      <p>{{ narratives.taskAnalysisNarrative }}</p>
      <div class="td-chart-card">
        <div class="td-chart-label">Priority Mix ({{ taskAnalysis.totalTasks ?? 0 }} tasks · {{ taskAnalysis.dependencyCount ?? 0 }} with dependencies)</div>
        <div class="td-stacked-bar" role="img" aria-label="Task priority breakdown">
          <div
            v-for="seg in taskAnalysis.priorityChart || []"
            :key="seg.label"
            :style="{ width: `${seg.percent}%`, background: priorityColor(seg.label) }"
            :title="`${seg.label}: ${seg.count} (${seg.percent}%)`"
          ></div>
        </div>
        <div class="td-legend-row">
          <span v-for="seg in taskAnalysis.priorityChart || []" :key="seg.label" class="td-legend-item">
            <i :style="{ background: priorityColor(seg.label) }"></i>
            {{ seg.label }}: <strong>{{ seg.count }}</strong> ({{ seg.percent }}%)
          </span>
        </div>
      </div>
    </section>

    <!-- 3. AI-Generated Task Allocation with Explanations -->
    <section class="td-section">
      <h3>3. AI-Generated Task Allocation with Explanations</h3>
      <p>{{ narratives.allocationRationaleNarrative }}</p>
      <div class="td-table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Task &amp; Origin</th>
              <th>Assignment State</th>
              <th>Assignee</th>
              <th>Duration &amp; Basis</th>
              <th>Priority / Due</th>
              <th>Explanation</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in allocations" :key="row.id">
              <td>{{ row.index }}</td>
              <td>
                <strong>{{ row.title }}</strong>
                <small class="td-sub">{{ row.origin }}</small>
              </td>
              <td>
                <span class="td-state-badge" :class="{ confirmed: meta.approvalStatus === 'confirmed', edited: row.editedByUser && meta.approvalStatus !== 'confirmed' }">
                  {{ row.assignmentState }}
                </span>
              </td>
              <td>
                <strong>{{ row.owner }}</strong>
                <small class="td-sub">Prev: {{ row.previousOwner }}</small>
              </td>
              <td>
                {{ row.effortDisplay }}
                <small class="td-sub">{{ row.durationBasis }}</small>
              </td>
              <td>
                {{ row.priority }}
                <small class="td-sub">{{ row.due }}</small>
              </td>
              <td>
                {{ row.explanation }}
                <small v-if="row.availabilityWarning" class="td-warn">{{ row.availabilityWarning }}</small>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 4. Workload Distribution Analysis -->
    <section class="td-section">
      <h3>4. Workload Distribution Analysis</h3>
      <p>{{ narratives.workloadAnalysisNarrative }}</p>
      <div class="td-chart-card">
        <div class="td-chart-label">
          Estimated Workload Hours by Member (Mean: {{ workload.meanHoursPerMember ?? 0 }}h · Spread: {{ workload.spreadHours ?? 0 }}h)
        </div>
        <div class="td-bar-list">
          <div v-for="w in workload.members || []" :key="w.member" class="td-bar-row">
            <span class="td-bar-name">{{ w.member }}</span>
            <div class="td-bar-track">
              <div
                class="td-bar-fill"
                :class="{ high: w.loadLabel === 'Above Average', light: w.loadLabel === 'Lighter Load' }"
                :style="{ width: `${Math.max(w.hours > 0 ? 4 : 0, Math.round((w.hours / maxWorkloadHours) * 100))}%` }"
              ></div>
            </div>
            <span class="td-bar-val">{{ w.hours }}h ({{ w.sharePercent }}% · {{ w.taskCount }}t)</span>
          </div>
        </div>
      </div>
      <div class="td-table-wrap">
        <table>
          <thead>
            <tr>
              <th>Member</th>
              <th>Task Count</th>
              <th>Total Hours</th>
              <th>Recorded Task Hours</th>
              <th>Share</th>
              <th>vs Mean</th>
              <th>Balance</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="w in workload.members || []" :key="w.member">
              <td><strong>{{ w.member }}</strong></td>
              <td>{{ w.taskCount }}</td>
              <td>{{ w.hours }}h</td>
              <td>{{ w.explicitSourceHours }}h</td>
              <td>{{ w.sharePercent }}%</td>
              <td>{{ w.deltaFromMeanHours >= 0 ? `+${w.deltaFromMeanHours}h` : `${w.deltaFromMeanHours}h` }}</td>
              <td>{{ w.loadLabel }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 5. Skill Matching Analysis -->
    <section class="td-section">
      <h3>5. Skill Matching Analysis</h3>
      <p>{{ narratives.skillMatchingNarrative }}</p>
      <div class="td-table-wrap">
        <table>
          <thead>
            <tr>
              <th>Task</th>
              <th>Assignee</th>
              <th>Required Skills</th>
              <th>Recorded Member Skills</th>
              <th>Match Assessment</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="s in skillMatching.rows || []" :key="s.title">
              <td><strong>{{ s.title }}</strong></td>
              <td>{{ s.owner }}</td>
              <td>{{ s.requiredSkills }}</td>
              <td>{{ s.memberSkills }}</td>
              <td>{{ s.matchStatus }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 6. Timeline and Deadline Feasibility -->
    <section class="td-section">
      <h3>6. Timeline and Deadline Feasibility</h3>
      <p>{{ narratives.timelineFeasibilityNarrative }}</p>
      <div class="td-table-wrap">
        <table>
          <thead>
            <tr>
              <th>Task</th>
              <th>Assignee</th>
              <th>Priority</th>
              <th>Due Date</th>
              <th>Remaining Window</th>
              <th>Availability Check</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="t in timeline.rows || []" :key="t.title">
              <td><strong>{{ t.title }}</strong></td>
              <td>{{ t.owner }}</td>
              <td>{{ t.priority }}</td>
              <td>{{ t.due }}</td>
              <td>{{ t.daysUntilDue === null ? 'Not specified' : `${t.daysUntilDue} day(s)` }}</td>
              <td>{{ t.conflictNote }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 7. Risk Assessment and AI Recommendations -->
    <section class="td-section">
      <h3>7. Risk Assessment and AI Recommendations</h3>
      <p>{{ narratives.riskAssessmentNarrative }}</p>
      <div v-if="missing.length" class="td-missing-callout">
        <strong>Identified Missing Information (Not Fabricated)</strong>
        <ul>
          <li v-for="(item, idx) in missing" :key="idx">{{ item }}</li>
        </ul>
      </div>
      <div class="td-table-wrap">
        <table>
          <thead>
            <tr>
              <th>Severity</th>
              <th>Area</th>
              <th>Risk Description</th>
              <th>Recommended Mitigation</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(r, idx) in narratives.risks || []" :key="idx">
              <td><span class="td-sev" :class="`sev-${String(r.severity || 'Low').toLowerCase()}`">{{ r.severity }}</span></td>
              <td><strong>{{ r.area }}</strong></td>
              <td>{{ r.description }}</td>
              <td>{{ r.mitigation }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <ul v-if="narratives.recommendations?.length" class="td-rec-list">
        <li v-for="(rec, idx) in narratives.recommendations" :key="idx">{{ rec }}</li>
      </ul>
    </section>

    <!-- 8. Executive Summary -->
    <section class="td-section">
      <h3>8. Executive Summary</h3>
      <p>{{ narratives.executiveSummary }}</p>
    </section>

    <!-- 9. Approval and Confirmation Details -->
    <section class="td-section">
      <h3>9. Approval and Confirmation Details</h3>
      <div class="td-approval-card">
        <div><span>Project Name</span><strong>{{ meta.projectName }}</strong></div>
        <div><span>Approval Status</span><strong>{{ approval.approvalStatusLabel || meta.approvalStatusLabel }}</strong></div>
        <div><span>Report Generated</span><strong>{{ formatDateTime(meta.generatedAt) }}</strong></div>
        <div><span>Approved At</span><strong>{{ formatDateTime(approval.approvedAt) }}</strong></div>
        <div><span>Approved By</span><strong>{{ approval.approvedBy || 'Awaiting user confirmation' }}</strong></div>
        <div><span>Assignment Audit</span><strong>{{ approval.confirmedAssignmentsCount ?? 0 }} confirmed · {{ approval.userModifiedCount ?? 0 }} modified by user</strong></div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.td-body-root {
  display: grid;
  gap: 16px;
}

.td-report-meta-grid,
.td-approval-card {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px 16px;
  background: #F8FAFC;
  border: 1px solid #E2E8F0;
  border-radius: 10px;
  padding: 12px 14px;
}

.td-report-meta-grid div span,
.td-approval-card div span {
  display: block;
  font-size: 10.5px;
  color: #64748B;
  margin-bottom: 2px;
}

.td-report-meta-grid div strong,
.td-approval-card div strong {
  font-size: 12.5px;
  color: #0F172A;
}

.td-report-kpis {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.td-kpi {
  border: 1px solid #E2E8F0;
  border-radius: 10px;
  padding: 10px 12px;
  background: #FFFFFF;
}

.td-kpi span {
  display: block;
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  color: #64748B;
  margin-bottom: 3px;
}

.td-kpi strong {
  font-size: 1.15rem;
  color: #132B55;
}

.td-section h3 {
  font-size: 13.5px;
  font-weight: 700;
  color: #132B55;
  margin: 0 0 8px;
  padding-bottom: 5px;
  border-bottom: 1px solid #E2E8F0;
}

.td-section p {
  margin: 0 0 10px;
  font-size: 12.5px;
  line-height: 1.6;
  color: #334155;
}

.td-table-wrap {
  overflow-x: auto;
  border: 1px solid #E2E8F0;
  border-radius: 8px;
}

.td-table-wrap table {
  width: 100%;
  border-collapse: collapse;
  font-size: 11.5px;
}

.td-table-wrap th,
.td-table-wrap td {
  border-bottom: 1px solid #E2E8F0;
  padding: 7px 9px;
  text-align: left;
  vertical-align: top;
}

.td-table-wrap th {
  background: #F1F5F9;
  color: #334155;
  font-weight: 700;
}

.td-sub {
  display: block;
  font-size: 10.5px;
  color: #64748B;
  margin-top: 2px;
}

.td-muted {
  color: #94A3B8;
  font-style: italic;
}

.td-warn {
  display: block;
  font-size: 10.5px;
  color: #B45309;
  font-weight: 600;
  margin-top: 3px;
}

.td-state-badge {
  display: inline-block;
  font-size: 10px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 6px;
  background: #FEF3C7;
  color: #92400E;
}

.td-state-badge.confirmed {
  background: #DCFCE7;
  color: #166534;
}

.td-state-badge.edited {
  background: #EDE9FE;
  color: #5B21B6;
}

.td-chart-card {
  border: 1px solid #E2E8F0;
  border-radius: 10px;
  padding: 12px 14px;
  background: #FFFFFF;
  margin-bottom: 10px;
}

.td-chart-label {
  font-size: 11.5px;
  font-weight: 700;
  color: #334155;
  margin-bottom: 8px;
}

.td-stacked-bar {
  display: flex;
  height: 13px;
  border-radius: 999px;
  overflow: hidden;
  background: #F1F5F9;
}

.td-legend-row {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  margin-top: 8px;
  font-size: 11.5px;
  color: #475569;
}

.td-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.td-legend-item i {
  width: 10px;
  height: 10px;
  border-radius: 3px;
  display: inline-block;
}

.td-bar-list {
  display: grid;
  gap: 8px;
}

.td-bar-row {
  display: grid;
  grid-template-columns: 110px minmax(0, 1fr) 115px;
  align-items: center;
  gap: 10px;
  font-size: 12px;
}

.td-bar-name {
  font-weight: 600;
  color: #1E293B;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.td-bar-track {
  height: 11px;
  background: #F1F5F9;
  border-radius: 999px;
  overflow: hidden;
}

.td-bar-fill {
  height: 100%;
  border-radius: 999px;
  background: #1D4ED8;
  transition: width 0.25s ease;
}

.td-bar-fill.high {
  background: #4338CA;
}

.td-bar-fill.light {
  background: #0EA5E9;
}

.td-bar-val {
  text-align: right;
  font-size: 11px;
  font-weight: 600;
  color: #475569;
}

.td-missing-callout {
  background: #FFFBEB;
  border: 1px solid #FDE68A;
  border-left: 4px solid #D97706;
  border-radius: 8px;
  padding: 10px 14px;
  margin-bottom: 10px;
}

.td-missing-callout strong {
  display: block;
  font-size: 12px;
  color: #92400E;
  margin-bottom: 4px;
}

.td-missing-callout ul,
.td-rec-list {
  margin: 0;
  padding-left: 18px;
  font-size: 12px;
  color: #334155;
}

.td-rec-list {
  margin-top: 10px;
}

.td-missing-callout li,
.td-rec-list li {
  margin-bottom: 4px;
}

.td-sev {
  display: inline-block;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 700;
}

.td-sev.sev-high {
  background: #FEE2E2;
  color: #B91C1C;
}

.td-sev.sev-medium {
  background: #FEF3C7;
  color: #92400E;
}

.td-sev.sev-low {
  background: #E0F2FE;
  color: #0369A1;
}

@media (max-width: 760px) {
  .td-report-meta-grid,
  .td-approval-card,
  .td-report-kpis {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .td-bar-row {
    grid-template-columns: 85px minmax(0, 1fr) 90px;
  }
}
</style>
