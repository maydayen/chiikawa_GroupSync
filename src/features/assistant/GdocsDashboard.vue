<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useGdocsStore } from '../../stores/gdocs'
import { useProjectStore } from '../../stores/project'
import Icon from '../../components/Icon.vue'
import './gdocs.css'

const d = useGdocsStore()
const s = useProjectStore()
const route = useRoute()

const subtab = ref('overview')
const docUrlInput = ref('')
const selectedDriveDocId = ref('')
const customSectionInput = ref('')
const expandedRevId = ref('')

// Filters
const filterMember = ref('All')
const filterDocId = ref('All')
const filterSection = ref('All')
const filterChangeType = ref('All')
const filterDateFrom = ref('')

// AI Chat
const aiQuestion = ref('')
const suggestedQuestions = [
  'Who contributed to the final project report?',
  'Who edited the Literature Review?',
  'What changes were made this week?',
  'Which sections have recent editing activity?',
  'Which sections have no recorded changes?',
  'Compare individual documentation contributions.',
  'Generate a weekly documentation report.',
  'Which assigned writing tasks need attention?',
  "Summarise the document's development history."
]

function formatDateTime(iso) {
  if (!iso) return '—'
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return String(iso)
  return dt.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

const statusClass = computed(() => {
  const st = d.current.connectionStatus
  if (st === 'Connected') return 'gh-status-connected'
  if (st === 'Synchronising') return 'gh-status-syncing'
  if (st === 'Synchronisation Failed') return 'gh-status-failed'
  return 'gh-status-disconnected'
})

const maxRevisions = computed(() => Math.max(1, ...d.memberStats.map(m => m.revisionCount)))

const linePoints = computed(() => {
  const series = d.timelineSeries
  if (!series.length) return { points: [], polyline: '' }
  const maxVal = Math.max(1, ...series.map(x => x.revisions))
  const w = 440, h = 110, padX = 24, padY = 18
  const points = series.map((item, i) => {
    const x = series.length === 1 ? padX + w / 2 : padX + (i / (series.length - 1)) * w
    const y = padY + h - (item.revisions / maxVal) * h
    return { ...item, x: Math.round(x), y: Math.round(y) }
  })
  return { points, polyline: points.map(p => `${p.x},${p.y}`).join(' ') }
})

const filteredRevisions = computed(() => {
  return d.current.revisions.filter(r => {
    if (filterMember.value !== 'All' && r.editorName !== filterMember.value) return false
    if (filterDocId.value !== 'All' && r.documentId !== filterDocId.value) return false
    if (filterSection.value !== 'All' && r.sectionName !== filterSection.value) return false
    if (filterChangeType.value !== 'All' && r.changeType !== filterChangeType.value) return false
    if (filterDateFrom.value && String(r.modifiedAt).slice(0, 10) < filterDateFrom.value) return false
    return true
  })
})

async function linkDocument() {
  const target = docUrlInput.value.trim() || selectedDriveDocId.value
  if (!target) return
  const ok = await d.linkAndSyncDocument(target)
  if (ok) docUrlInput.value = ''
}

function addCustomSection() {
  if (!customSectionInput.value.trim()) return
  d.addCustomSection(customSectionInput.value.trim())
  customSectionInput.value = ''
}

async function submitAiQuestion(override) {
  const q = typeof override === 'string' ? override : aiQuestion.value
  if (!q.trim()) return
  if (typeof override !== 'string') aiQuestion.value = ''
  await d.askDocsAssistant(q)
}

onMounted(() => {
  d.checkAccountStatus()
  if (route.query.gdocs_error) d.accountError = String(route.query.gdocs_error)
})

watch(
  () => [d.current.documents.length, d.current.revisions.length],
  ([docCount]) => {
    if (docCount > 0 && !d.current.tabSummary && !d.summaryLoading && !d.summaryError) {
      d.summarizeDocsTab()
    }
  },
  { immediate: true }
)
</script>

<template>
  <div class="gh-root">
    <!-- 1. Google Account & Connected Documents -->
    <section class="panel gh-connect-panel" aria-label="Google Docs connection">
      <div class="gh-connect-top">
        <div class="gh-connect-title">
          <span class="gh-icon-badge"><Icon name="FileText" :size="18" /></span>
          <div>
            <div class="gh-title-row">
              <h2>Documentation / Google Docs</h2>
              <span class="gh-status-pill" :class="statusClass">{{ d.current.connectionStatus }}</span>
              <span v-if="d.current.isDemoData && d.current.documents.length" class="gh-demo-badge">Demo mode · Sample data</span>
              <span v-else-if="d.current.documents.length && !d.current.isDemoData" class="gh-live-badge">Live Google Docs</span>
            </div>
            <p>Connect shared Google Docs to track revisions, section-level edits, and writing progress.</p>
          </div>
        </div>

        <div class="gh-account-actions">
          <template v-if="d.accountConnected && d.accountUser">
            <span class="gh-user-chip">
              <img v-if="d.accountUser.avatarUrl" :src="d.accountUser.avatarUrl" :alt="d.accountUser.name" />
              <span>{{ d.accountUser.email || d.accountUser.name }}</span>
            </span>
            <button type="button" class="button secondary" @click="d.disconnectAccount()">
              <Icon name="Unlink" :size="14" />
              Disconnect Google
            </button>
          </template>
          <template v-else>
            <button type="button" class="button primary" :disabled="d.loadingStatus" @click="d.startOAuthConnection()">
              <Icon name="FileText" :size="15" />
              Connect Google Account
            </button>
            <button v-if="!d.current.isDemoData" type="button" class="button secondary" @click="d.loadDemoDocuments()">
              <Icon name="Play" :size="14" />
              Try Demo Mode
            </button>
          </template>
        </div>
      </div>

      <p v-if="d.accountError" class="gh-error-banner" role="alert">{{ d.accountError }}</p>
      <p v-if="d.current.syncError" class="gh-error-banner" role="alert">{{ d.current.syncError }}</p>

      <div v-if="d.current.isDemoData && d.current.documents.length" class="gh-demo-notice">
        <Icon name="Info" :size="15" />
        <span>
          <strong>Demo Mode active:</strong> Displaying sample Google Docs data because Google OAuth credentials are not connected. Revisions in Google Docs may merge multiple edits; activity counts reflect available revision records, not exact writing volume.
        </span>
      </div>

      <form class="gh-repo-form" @submit.prevent="linkDocument">
        <select v-if="d.accessibleFiles.length" v-model="selectedDriveDocId" class="gh-repo-select" aria-label="Select Google Drive document">
          <option value="">Select from Google Drive…</option>
          <option v-for="f in d.accessibleFiles" :key="f.documentId" :value="f.documentId">{{ f.title }}</option>
        </select>
        <input
          v-model="docUrlInput"
          type="text"
          class="gh-repo-input"
          placeholder="Paste Google Docs URL (https://docs.google.com/document/d/...)"
          aria-label="Google Docs URL"
        />
        <button
          type="submit"
          class="button primary"
          :disabled="d.current.connectionStatus === 'Synchronising' || (!docUrlInput.trim() && !selectedDriveDocId)"
        >
          <Icon name="Link2" :size="15" />
          {{ d.current.connectionStatus === 'Synchronising' ? 'Synchronising…' : 'Link Google Doc' }}
        </button>
      </form>

      <!-- Linked Documents List -->
      <div v-if="d.current.documents.length" class="gd-docs-list">
        <article v-for="doc in d.current.documents" :key="doc.documentId" class="gd-doc-card">
          <div>
            <a :href="doc.url" target="_blank" rel="noopener noreferrer" class="gh-repo-name">
              <strong>{{ doc.title }}</strong>
              <Icon name="ExternalLink" :size="13" />
            </a>
            <small class="gh-sub-module">
              Owner: {{ doc.ownerName }} · {{ doc.collaborators?.length || 0 }} collaborators · Updated {{ formatDateTime(doc.modifiedAt) }}
            </small>
          </div>
          <div class="gh-table-tools">
            <button
              v-if="d.current.isDemoData"
              type="button"
              class="button secondary gh-compact-btn"
              @click="d.simulateDemoDocEdit()"
            >
              <Icon name="Activity" :size="13" />
              Simulate edit
            </button>
            <button
              v-else
              type="button"
              class="button secondary gh-compact-btn"
              @click="d.linkAndSyncDocument(doc.documentId)"
            >
              <Icon name="RefreshCw" :size="13" />
              Sync
            </button>
            <button type="button" class="button secondary gh-compact-btn" @click="d.unlinkDocument(doc.documentId)">
              <Icon name="Unlink" :size="13" />
              Unlink
            </button>
          </div>
        </article>
      </div>
    </section>

    <section v-if="!d.current.documents.length" class="panel gh-empty-state">
      <div class="gh-empty-icon"><Icon name="FileText" :size="28" /></div>
      <h3>No Google Docs linked to {{ s.project.name }} yet</h3>
      <p>Connect your Google account and paste a Google Docs link above, or load Demo Mode to explore revision diffs, section tracking, and AI writing reports.</p>
      <div class="gh-empty-actions">
        <button type="button" class="button primary" @click="d.startOAuthConnection()">Connect Google Account</button>
        <button type="button" class="button secondary" @click="d.loadDemoDocuments()">Load Demo Mode documents</button>
      </div>
    </section>

    <template v-else>
      <!-- AI Analysis Summary of this Google Docs tab -->
      <section class="panel gh-ai-summary-card" aria-label="AI analysis summary of Google Docs tab">
        <header class="gh-ai-summary-header">
          <div class="gh-ai-summary-title">
            <span class="gh-ai-spark"><Icon name="Sparkles" :size="16" /></span>
            <div>
              <div class="gh-title-row">
                <h2>AI Analysis Summary</h2>
                <span class="badge blue">AI Suggestion</span>
              </div>
              <small class="muted">Summarises linked Google Docs, collaborator revisions, changed sections, and pending writing tasks.</small>
            </div>
          </div>
          <div class="gh-table-tools">
            <button type="button" class="button secondary gh-compact-btn" :disabled="d.summaryLoading" @click="d.summarizeDocsTab()">
              <Icon name="RotateCcw" :size="13" />
              {{ d.summaryLoading ? 'Analysing…' : 'Refresh summary' }}
            </button>
            <button type="button" class="button secondary gh-compact-btn" @click="subtab = 'insights'">
              <Icon name="MessageSquare" :size="13" />
              Ask follow-up
            </button>
          </div>
        </header>

        <p v-if="d.summaryLoading" class="gh-ai-loading">Syncy AI is analysing your linked Google Docs and section revisions…</p>
        <div v-else-if="d.summaryError" class="gh-error-banner" role="alert">
          <span>{{ d.summaryError }}</span>
          <button type="button" class="text-link" style="margin-left: 10px;" @click="d.summarizeDocsTab()">Retry</button>
        </div>
        <div v-else-if="d.current.tabSummary" class="gh-ai-summary-body">
          <p>{{ d.current.tabSummary.text }}</p>
          <div v-if="d.current.tabSummary.observations?.length" class="gh-ai-obs-pills">
            <span v-for="(obs, idx) in d.current.tabSummary.observations" :key="idx" class="gh-obs-chip" :class="obs.kind">
              <strong>{{ obs.title }}</strong> — {{ obs.detail }}
            </span>
          </div>
        </div>
      </section>

      <nav class="gh-subtabs" aria-label="Documentation tracking sections">
        <button type="button" :class="{ active: subtab === 'overview' }" @click="subtab = 'overview'">
          <Icon name="BarChart3" :size="15" />
          Contribution overview
        </button>
        <button type="button" :class="{ active: subtab === 'sections' }" @click="subtab = 'sections'">
          <Icon name="Folder" :size="15" />
          Section tracking
        </button>
        <button type="button" :class="{ active: subtab === 'revisions' }" @click="subtab = 'revisions'">
          <Icon name="Clock3" :size="15" />
          Revision history &amp; diffs
        </button>
        <button type="button" :class="{ active: subtab === 'insights' }" @click="subtab = 'insights'">
          <Icon name="Sparkles" :size="15" />
          AI insights &amp; report
        </button>
      </nav>

      <!-- SUBTAB 1: Overview Cards, Member Table & Charts -->
      <div v-if="subtab === 'overview'" class="gh-section-stack">
        <div class="gh-stats-grid">
          <div class="gh-stat-card"><span>Linked documents</span><strong>{{ d.overviewStats.totalDocuments }}</strong></div>
          <div class="gh-stat-card"><span>Collaborators</span><strong>{{ d.overviewStats.totalCollaborators }}</strong></div>
          <div class="gh-stat-card"><span>Available revisions</span><strong>{{ d.overviewStats.totalRevisions }}</strong></div>
          <div class="gh-stat-card"><span>Recent activities</span><strong>{{ d.overviewStats.recentActivities }}</strong></div>
          <div class="gh-stat-card"><span>Sections changed</span><strong>{{ d.overviewStats.sectionsChanged }}</strong></div>
          <div class="gh-stat-card"><span>Pending writing tasks</span><strong>{{ d.overviewStats.pendingWritingTasks }}</strong></div>
        </div>

        <section class="panel">
          <header class="panel-heading">
            <div>
              <h2>Member documentation contributions</h2>
              <p>Counts reflect available Google Drive revision/activity records, not exact writing volume.</p>
            </div>
          </header>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Member Name</th>
                  <th>Google Account</th>
                  <th>Documents Edited</th>
                  <th>Revision Activity</th>
                  <th>Sections Contributed To</th>
                  <th>Last Editing Activity</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="m in d.memberStats" :key="m.memberName">
                  <td>
                    <div class="gh-member-cell">
                      <span class="avatar" :style="{ background: m.color }">{{ m.initials }}</span>
                      <strong>{{ m.memberName }}</strong>
                    </div>
                  </td>
                  <td><code>{{ m.googleAccount }}</code></td>
                  <td>{{ m.documentsEdited }}</td>
                  <td>{{ m.revisionCount }}</td>
                  <td>
                    <div class="gh-chip-wrap">
                      <span v-for="sec in m.sectionsContributed" :key="sec" class="gh-mini-pill">{{ sec }}</span>
                      <span v-if="!m.sectionsContributed.length" class="muted">None recorded</span>
                    </div>
                  </td>
                  <td>{{ formatDateTime(m.lastActivityAt) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <div class="gh-charts-grid">
          <section class="panel">
            <header class="panel-heading"><h2>Available editing activity by member</h2></header>
            <div class="gh-bar-chart">
              <div v-for="m in d.memberStats" :key="m.memberName" class="gh-bar-row">
                <span>{{ m.memberName }}</span>
                <div class="gh-bar-track">
                  <i :style="{ width: `${(m.revisionCount / maxRevisions) * 100}%`, background: m.color }"></i>
                </div>
                <strong>{{ m.revisionCount }}</strong>
              </div>
            </div>
          </section>

          <section class="panel">
            <header class="panel-heading"><h2>Document editing activity over time</h2></header>
            <svg v-if="linePoints.points.length" viewBox="0 0 488 150" class="gh-line-svg" role="img" aria-label="Document editing activity over time">
              <line x1="24" y1="128" x2="464" y2="128" stroke="#e2e8f0" stroke-width="1" />
              <polyline fill="none" stroke="#172d50" stroke-width="2.5" :points="linePoints.polyline" />
              <g v-for="pt in linePoints.points" :key="pt.date">
                <circle :cx="pt.x" :cy="pt.y" r="4.5" fill="#1d4ed8" stroke="#fff" stroke-width="1.5">
                  <title>{{ pt.date }}: {{ pt.revisions }} revision(s)</title>
                </circle>
                <text :x="pt.x" y="144" text-anchor="middle" font-size="9" fill="#64748b">{{ pt.date.slice(5) }}</text>
              </g>
            </svg>
          </section>
        </div>
      </div>

      <!-- SUBTAB 2: Section-Level Contribution Tracking -->
      <div v-if="subtab === 'sections'" class="gh-section-stack">
        <section class="panel">
          <header class="panel-heading">
            <div>
              <h2>Section-level contribution tracking</h2>
              <p>Preserves all contributors per section rather than replacing earlier editors with the latest editor.</p>
            </div>
            <form class="gh-table-tools" @submit.prevent="addCustomSection">
              <input v-model="customSectionInput" type="text" placeholder="Add custom section name…" />
              <button type="submit" class="button secondary">Add section</button>
            </form>
          </header>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Section</th>
                  <th>Contributors (all)</th>
                  <th>Activities</th>
                  <th>Revisions</th>
                  <th>Last Activity</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="sec in d.sectionContributions" :key="sec.sectionName">
                  <td><strong>{{ sec.sectionName }}</strong></td>
                  <td>
                    <div class="gh-chip-wrap">
                      <span v-for="c in sec.contributors" :key="c.memberName" class="gh-mini-pill">
                        {{ c.memberName }} ({{ c.activity }})
                      </span>
                    </div>
                  </td>
                  <td>
                    <div class="gh-chip-wrap">
                      <span v-for="a in sec.activities" :key="a" class="gd-change-pill" :class="a">{{ a }}</span>
                    </div>
                  </td>
                  <td>{{ sec.revisionCount }}</td>
                  <td>{{ formatDateTime(sec.lastActivityAt) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <!-- SUBTAB 3: Revision History & Content Change Detection -->
      <div v-if="subtab === 'revisions'" class="gh-section-stack">
        <section class="panel">
          <header class="panel-heading">
            <div>
              <h2>Revision history &amp; content change detection</h2>
              <p>Google Docs may merge multiple edits into one revision; uncertain contributor attribution is marked clearly.</p>
            </div>
            <div class="gh-table-tools">
              <select v-model="filterMember" aria-label="Filter by member">
                <option value="All">All editors</option>
                <option v-for="m in s.members" :key="m.name" :value="m.name">{{ m.name }}</option>
              </select>
              <select v-model="filterDocId" aria-label="Filter by document">
                <option value="All">All documents</option>
                <option v-for="doc in d.current.documents" :key="doc.documentId" :value="doc.documentId">{{ doc.title }}</option>
              </select>
              <select v-model="filterSection" aria-label="Filter by section">
                <option value="All">All sections</option>
                <option v-for="sec in d.allSections" :key="sec" :value="sec">{{ sec }}</option>
                <option value="Section not identified">Section not identified</option>
              </select>
              <select v-model="filterChangeType" aria-label="Filter by change type">
                <option value="All">All changes</option>
                <option value="added">Added</option>
                <option value="modified">Modified</option>
                <option value="deleted">Deleted</option>
              </select>
              <input v-model="filterDateFrom" type="date" aria-label="Filter from date" />
            </div>
          </header>

          <ul class="gd-rev-list">
            <li v-for="rev in filteredRevisions" :key="rev.revisionId + rev.documentId" class="gd-rev-card">
              <div class="gd-rev-top">
                <div>
                  <span class="gd-change-pill" :class="rev.changeType">{{ rev.changeType }}</span>
                  <strong>{{ rev.editorName || 'Unknown Editor' }}</strong>
                  <span class="muted">in {{ rev.documentTitle }} · {{ rev.sectionName }}</span>
                </div>
                <div class="gh-table-tools">
                  <small>{{ formatDateTime(rev.modifiedAt) }}</small>
                  <button
                    type="button"
                    class="button secondary gh-compact-btn"
                    @click="expandedRevId = expandedRevId === rev.revisionId ? '' : rev.revisionId"
                  >
                    {{ expandedRevId === rev.revisionId ? 'Hide diff' : 'Expand' }}
                  </button>
                </div>
              </div>
              <p class="gd-rev-summary">{{ rev.summary }}</p>

              <div v-if="expandedRevId === rev.revisionId && rev.changes?.length" class="gd-diff-list">
                <div v-for="(chg, idx) in rev.changes" :key="idx" class="gd-diff-item" :class="chg.type">
                  <div class="gd-diff-head">
                    <span class="gd-change-pill" :class="chg.type">{{ chg.type }}</span>
                    <small>{{ chg.sectionName }}</small>
                  </div>
                  <p v-if="chg.previousContent" class="gd-diff-prev"><strong>Previous:</strong> {{ chg.previousContent }}</p>
                  <p v-if="chg.updatedContent" class="gd-diff-next"><strong>Updated:</strong> {{ chg.updatedContent }}</p>
                </div>
              </div>
            </li>
          </ul>
        </section>
      </div>

      <!-- SUBTAB 4: AI Documentation Insights & Report -->
      <div v-if="subtab === 'insights'" class="gh-section-stack">
        <section class="panel">
          <header class="panel-heading">
            <div>
              <h2>Ask Syncy about Google Docs contributions</h2>
              <p>Analyses retrieved Google Docs revisions, sections, and SyncKita writing tasks.</p>
            </div>
          </header>
          <div class="gh-prompt-chips">
            <button
              v-for="q in suggestedQuestions"
              :key="q"
              type="button"
              class="quick-chip"
              :disabled="d.aiLoading"
              @click="submitAiQuestion(q)"
            >
              {{ q }}
            </button>
          </div>
          <div class="gh-chat-history">
            <div v-for="msg in d.current.aiMessages" :key="msg.id" class="gh-chat-msg" :class="msg.role">
              <small>{{ msg.role === 'user' ? 'You' : 'Syncy AI (Suggestion)' }}</small>
              <p>{{ msg.text }}</p>
            </div>
            <p v-if="!d.current.aiMessages.length && !d.aiLoading" class="muted">Select a question above or type your own below.</p>
            <p v-if="d.aiLoading" class="muted">Syncy is analysing your Google Docs activity…</p>
          </div>
          <p v-if="d.aiError" class="verify-error">{{ d.aiError }}</p>
          <form class="gh-chat-form" @submit.prevent="submitAiQuestion()">
            <input v-model="aiQuestion" type="text" placeholder="Ask about document sections, editors, or writing progress…" />
            <button type="submit" class="button primary" :disabled="d.aiLoading || !aiQuestion.trim()">
              <Icon name="Send" :size="15" />
              Ask
            </button>
          </form>
        </section>

        <!-- Documentation Contribution Report -->
        <section class="panel gh-weekly-report">
          <header class="panel-heading">
            <div>
              <h2>Documentation contribution report</h2>
              <p>Distinguishes verified Google activity from estimated section attribution.</p>
            </div>
            <div class="gh-table-tools">
              <button type="button" class="button primary" :disabled="d.reportLoading" @click="d.generateWeeklyReport()">
                <Icon name="FileText" :size="15" />
                {{ d.reportLoading ? 'Generating…' : 'Generate report' }}
              </button>
              <button v-if="d.current.weeklyReport" type="button" class="button secondary" @click="window.print()">
                <Icon name="Printer" :size="15" />
                Export PDF
              </button>
            </div>
          </header>
          <p v-if="d.reportError" class="verify-error">{{ d.reportError }}</p>
          <div v-if="d.current.weeklyReport" class="gh-report-body">
            <div class="gh-report-banner">
              <strong>{{ s.project.name }} — Documentation Contribution Report</strong>
              <span>Source: {{ d.current.weeklyReport.isDemoData ? 'Demo Mode sample data' : 'Live Google Docs' }}</span>
            </div>
            <div class="gh-report-kpis">
              <span>Documents: <strong>{{ d.current.weeklyReport.teamOverview.totalDocuments }}</strong></span>
              <span>Collaborators: <strong>{{ d.current.weeklyReport.teamOverview.totalCollaborators }}</strong></span>
              <span>Revisions: <strong>{{ d.current.weeklyReport.teamOverview.totalRevisions }}</strong></span>
              <span>Sections changed: <strong>{{ d.current.weeklyReport.teamOverview.sectionsChanged }}</strong></span>
            </div>
            <div v-if="d.current.weeklyReport.aiAnalysis" class="gh-report-section">
              <h3>AI Analysis (Suggestions for review)</h3>
              <p><strong>Overall progress:</strong> {{ d.current.weeklyReport.aiAnalysis.overallProgress }}</p>
              <p><strong>Workload distribution:</strong> {{ d.current.weeklyReport.aiAnalysis.workloadDistribution }}</p>
              <p><strong>Potential delays:</strong> {{ d.current.weeklyReport.aiAnalysis.potentialDelays }}</p>
            </div>
          </div>
        </section>
      </div>
    </template>
  </div>
</template>
