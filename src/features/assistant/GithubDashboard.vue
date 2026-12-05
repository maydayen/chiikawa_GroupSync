<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useGithubStore } from '../../stores/github'
import { useProjectStore } from '../../stores/project'
import Icon from '../../components/Icon.vue'
import './github.css'

const g = useGithubStore()
const s = useProjectStore()
const route = useRoute()

const subtab = ref('overview')
const repoInput = ref('')
const selectedRepoSlug = ref('')
const showIdentityMapper = ref(false)

// Filters & selection states
const memberQuery = ref('')
const memberSort = ref('commits')
const selectedMemberName = ref('')
const commitFilterMember = ref('All')
const commitQuery = ref('')
const selectedCommitSha = ref('')
const moduleFilter = ref('All')
const expandedFilePath = ref('')
const prStatusFilter = ref('All')

// Task manual linking state
const linkingTaskId = ref(null)
const manualPrNumber = ref('')
const manualCommitSha = ref('')
const manualBranch = ref('')

// AI chat input
const aiQuestion = ref('')

const suggestedPrompts = [
  "Summarise this week's GitHub contributions.",
  'Who worked on the authentication module?',
  'Show me all pending pull requests.',
  'Which tasks have no recent GitHub activity?',
  "Compare this week's development activity with last week.",
  'Generate an individual contribution report.',
  'Identify possible workload imbalances.',
  'What are the main unfinished project components?'
]

const prStatuses = ['All', 'Open', 'Under Review', 'Approved', 'Merged', 'Closed']

function formatDate(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10)
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

const statusBadgeClass = computed(() => {
  const st = g.current.connectionStatus
  if (st === 'Connected') return 'gh-status-connected'
  if (st === 'Synchronising') return 'gh-status-syncing'
  if (st === 'Synchronisation Failed') return 'gh-status-failed'
  return 'gh-status-disconnected'
})

const filteredMembers = computed(() => {
  const q = memberQuery.value.trim().toLowerCase()
  const rows = g.memberStats.filter(m =>
    !q || m.memberName.toLowerCase().includes(q) || m.githubUsername.toLowerCase().includes(q)
  )
  return [...rows].sort((a, b) => {
    if (memberSort.value === 'reviews') return b.reviews - a.reviews
    if (memberSort.value === 'prs') return b.pullRequests - a.pullRequests
    if (memberSort.value === 'files') return b.filesModified - a.filesModified
    return b.commits - a.commits
  })
})

const selectedMemberProfile = computed(() => {
  if (!selectedMemberName.value) return null
  const stats = g.memberStats.find(m => m.memberName === selectedMemberName.value)
  if (!stats) return null
  const activities = g.activityFeed.filter(e => e.actor === stats.memberName)
  const files = g.fileRecords.filter(f => f.contributors.some(c => c.memberName === stats.memberName))
  const tasks = s.projectTasks.filter(t => t.owner === stats.memberName)
  return { stats, activities, files, tasks }
})

const maxMemberCommits = computed(() => Math.max(1, ...g.memberStats.map(m => m.commits)))

// Line chart geometry (SVG 480x160)
const lineChartPoints = computed(() => {
  const series = g.timelineSeries
  if (!series.length) return { points: [], polyline: '', maxVal: 1 }
  const maxVal = Math.max(1, ...series.map(d => d.total))
  const w = 440
  const h = 110
  const padX = 24
  const padY = 18
  const points = series.map((d, i) => {
    const x = series.length === 1 ? padX + w / 2 : padX + (i / (series.length - 1)) * w
    const y = padY + h - (d.total / maxVal) * h
    return { ...d, x: Math.round(x), y: Math.round(y) }
  })
  return {
    points,
    polyline: points.map(p => `${p.x},${p.y}`).join(' '),
    maxVal
  }
})

const prStatusBreakdown = computed(() => {
  const counts = {
    Merged: 0,
    Approved: 0,
    'Under Review': 0,
    Open: 0,
    Closed: 0
  }
  for (const pr of g.current.pullRequests) {
    if (counts[pr.status] !== undefined) counts[pr.status] += 1
  }
  const total = Math.max(1, g.current.pullRequests.length)
  return [
    { label: 'Merged', count: counts.Merged, pct: (counts.Merged / total) * 100, color: '#237345' },
    { label: 'Approved', count: counts.Approved, pct: (counts.Approved / total) * 100, color: '#2259a2' },
    { label: 'Under Review', count: counts['Under Review'], pct: (counts['Under Review'] / total) * 100, color: '#8a630b' },
    { label: 'Open', count: counts.Open, pct: (counts.Open / total) * 100, color: '#5c79a4' },
    { label: 'Closed', count: counts.Closed, pct: (counts.Closed / total) * 100, color: '#64748b' }
  ]
})

const filteredCommits = computed(() => {
  const q = commitQuery.value.trim().toLowerCase()
  return g.current.commits.filter(c => {
    const matchesMember = commitFilterMember.value === 'All' ||
      g.memberStats.some(m => m.memberName === commitFilterMember.value && (m.githubUsername === c.authorUsername || m.memberName === c.author))
    const matchesQuery = !q || c.message.toLowerCase().includes(q) || c.branch.toLowerCase().includes(q) || c.sha.toLowerCase().includes(q)
    return matchesMember && matchesQuery
  })
})

const selectedCommitDetail = computed(() =>
  g.current.commits.find(c => c.sha === selectedCommitSha.value) || null
)

const availableModules = computed(() => ['All', ...g.moduleRecords.map(m => m.module)])

const filteredFiles = computed(() =>
  g.fileRecords.filter(f => moduleFilter.value === 'All' || f.module === moduleFilter.value)
)

const filteredPullRequests = computed(() =>
  g.current.pullRequests.filter(pr => prStatusFilter.value === 'All' || pr.status === prStatusFilter.value)
)

const reviewerStats = computed(() =>
  [...g.memberStats].sort((a, b) => b.reviews - a.reviews)
)

const observationsList = computed(() =>
  g.current.aiObservations.length ? g.current.aiObservations : g.localObservations
)

async function linkRepoFromInput() {
  const target = repoInput.value.trim() || selectedRepoSlug.value
  if (!target) return
  const ok = await g.linkAndSyncRepository(target)
  if (ok) repoInput.value = ''
}

function submitManualLink(taskId) {
  g.linkTaskManually(taskId, {
    commitSha: manualCommitSha.value,
    prNumber: manualPrNumber.value,
    branch: manualBranch.value.trim()
  })
  linkingTaskId.value = null
  manualCommitSha.value = ''
  manualPrNumber.value = ''
  manualBranch.value = ''
}

async function submitAiQuestion(override) {
  const q = typeof override === 'string' ? override : aiQuestion.value
  if (!q.trim()) return
  if (typeof override !== 'string') aiQuestion.value = ''
  await g.askGithubAssistant(q)
}

function printWeeklyReport() {
  window.print()
}

onMounted(() => {
  g.checkAccountStatus()
  if (route.query.github_error) {
    g.accountError = String(route.query.github_error)
  }
})

watch(
  () => [g.current.repository?.fullName, g.current.commits.length],
  ([repoName]) => {
    if (repoName && !g.current.tabSummary && !g.summaryLoading && !g.summaryError) {
      g.summarizeGithubTab()
    }
  },
  { immediate: true }
)
</script>

<template>
  <div class="gh-root">
    <!-- 1. GitHub Connection & Repository Bar -->
    <section class="panel gh-connect-panel" aria-label="GitHub connection and repository settings">
      <div class="gh-connect-top">
        <div class="gh-connect-title">
          <span class="gh-icon-badge"><Icon name="GitBranch" :size="18" /></span>
          <div>
            <div class="gh-title-row">
              <h2>GitHub Contribution Tracking</h2>
              <span class="gh-status-pill" :class="statusBadgeClass">{{ g.current.connectionStatus }}</span>
              <span v-if="g.current.isDemoData && g.current.repository" class="gh-demo-badge">Demo mode · Sample data</span>
              <span v-else-if="g.current.repository && !g.current.isDemoData" class="gh-live-badge">Live GitHub data</span>
            </div>
            <p>Connect your GitHub repository to link commits, files, pull requests, and code reviews directly to SyncKita tasks.</p>
          </div>
        </div>

        <div class="gh-account-actions">
          <template v-if="g.accountConnected && g.accountUser">
            <a :href="g.accountUser.profileUrl" target="_blank" rel="noopener noreferrer" class="gh-user-chip">
              <img v-if="g.accountUser.avatarUrl" :src="g.accountUser.avatarUrl" :alt="g.accountUser.login" />
              <span>@{{ g.accountUser.login }}</span>
            </a>
            <button type="button" class="button secondary" @click="g.disconnectAccount()">
              <Icon name="Unlink" :size="14" />
              Disconnect account
            </button>
          </template>
          <template v-else>
            <button type="button" class="button primary" :disabled="g.loadingStatus" @click="g.startOAuthConnection()">
              <Icon name="GitBranch" :size="15" />
              Connect GitHub Account
            </button>
            <button
              v-if="!g.current.isDemoData"
              type="button"
              class="button secondary"
              @click="g.loadDemoRepository()"
            >
              <Icon name="Play" :size="14" />
              Try Demo Mode
            </button>
          </template>
        </div>
      </div>

      <p v-if="g.accountError" class="gh-error-banner" role="alert">{{ g.accountError }}</p>
      <p v-if="g.current.syncError" class="gh-error-banner" role="alert">{{ g.current.syncError }}</p>

      <div v-if="g.current.isDemoData && g.current.repository" class="gh-demo-notice">
        <Icon name="Info" :size="15" />
        <span>
          <strong>Demo Mode active:</strong> Displaying sample repository data for <code>{{ g.current.repository.fullName }}</code> because live GitHub OAuth/repository credentials are not connected. You can still test live public repositories below by entering any public <code>owner/repo</code> URL.
        </span>
      </div>

      <!-- Repository Linking Row -->
      <div class="gh-repo-controls">
        <form class="gh-repo-form" @submit.prevent="linkRepoFromInput">
          <select
            v-if="g.accessibleRepos.length"
            v-model="selectedRepoSlug"
            class="gh-repo-select"
            aria-label="Select accessible GitHub repository"
          >
            <option value="">Select an authorized repository…</option>
            <option v-for="r in g.accessibleRepos" :key="r.id" :value="r.fullName">
              {{ r.fullName }} ({{ r.visibility }})
            </option>
          </select>
          <input
            v-model="repoInput"
            type="text"
            class="gh-repo-input"
            placeholder="Paste GitHub repo URL or owner/repo (e.g. vuejs/core)"
            aria-label="GitHub repository URL or slug"
          />
          <button
            type="submit"
            class="button primary"
            :disabled="g.current.connectionStatus === 'Synchronising' || (!repoInput.trim() && !selectedRepoSlug)"
          >
            <Icon name="Link2" :size="15" />
            {{ g.current.connectionStatus === 'Synchronising' ? 'Synchronising…' : (g.current.repository ? 'Switch repository' : 'Link repository') }}
          </button>
        </form>
      </div>

      <!-- Linked Repository Metadata -->
      <div v-if="g.current.repository" class="gh-repo-meta-bar">
        <div class="gh-repo-meta-main">
          <a :href="g.current.repository.htmlUrl" target="_blank" rel="noopener noreferrer" class="gh-repo-name">
            <strong>{{ g.current.repository.fullName }}</strong>
            <Icon name="ExternalLink" :size="13" />
          </a>
          <span class="badge neutral">{{ g.current.repository.visibility }}</span>
          <span class="gh-meta-item">{{ g.overviewStats.totalContributors }} contributors</span>
          <span class="gh-meta-item">Updated {{ formatDate(g.current.repository.updatedAt) }}</span>
          <span v-if="g.current.lastSyncedAt" class="gh-meta-item">Last synced {{ formatDate(g.current.lastSyncedAt) }}</span>
        </div>

        <div class="gh-repo-meta-actions">
          <button type="button" class="button secondary gh-compact-btn" @click="showIdentityMapper = !showIdentityMapper">
            <Icon name="Users" :size="14" />
            Match members
          </button>
          <button
            v-if="g.current.isDemoData"
            type="button"
            class="button secondary gh-compact-btn"
            @click="g.simulateDemoWebhookCommit()"
          >
            <Icon name="Activity" :size="14" />
            Simulate webhook commit
          </button>
          <button
            v-else
            type="button"
            class="button secondary gh-compact-btn"
            :disabled="g.current.connectionStatus === 'Synchronising'"
            @click="g.linkAndSyncRepository(g.current.repository.fullName)"
          >
            <Icon name="RefreshCw" :size="14" />
            Sync now
          </button>
          <button type="button" class="button secondary gh-compact-btn" @click="g.disconnectRepository()">
            <Icon name="Unlink" :size="14" />
            Disconnect repo
          </button>
        </div>
      </div>

      <!-- Member GitHub Identity Mapping -->
      <div v-if="showIdentityMapper && g.current.repository" class="gh-identity-mapper">
        <p>Map each SyncKita team member to their GitHub username so commits, PRs, and reviews roll up accurately:</p>
        <div class="gh-mapper-grid">
          <label v-for="m in s.members" :key="m.name">
            <span>{{ m.name }}</span>
            <input
              type="text"
              :value="g.current.memberAliases[m.name] || ''"
              placeholder="GitHub username"
              @change="g.setMemberAlias(m.name, $event.target.value)"
            />
          </label>
        </div>
      </div>
    </section>

    <!-- Empty State when no repo is linked yet -->
    <section v-if="!g.current.repository" class="panel gh-empty-state">
      <div class="gh-empty-icon"><Icon name="GitBranch" :size="28" /></div>
      <h3>No GitHub repository linked to {{ s.project.name }} yet</h3>
      <p>
        Connect your GitHub account with OAuth, enter a public repository URL above to inspect live GitHub data, or start <strong>Demo Mode</strong> to explore commits, file tracking, pull requests, task linking, and weekly AI reports.
      </p>
      <div class="gh-empty-actions">
        <button type="button" class="button primary" @click="g.startOAuthConnection()">Connect GitHub Account</button>
        <button type="button" class="button secondary" @click="g.loadDemoRepository()">Load Demo Mode repository</button>
      </div>
    </section>

    <!-- Main Dashboard when repository is linked -->
    <template v-else>
      <!-- AI Analysis Summary of this GitHub tab -->
      <section class="panel gh-ai-summary-card" aria-label="AI analysis summary of GitHub tab">
        <header class="gh-ai-summary-header">
          <div class="gh-ai-summary-title">
            <span class="gh-ai-spark"><Icon name="Sparkles" :size="16" /></span>
            <div>
              <div class="gh-title-row">
                <h2>AI Analysis Summary</h2>
                <span class="badge blue">AI Suggestion</span>
              </div>
              <small class="muted">Summarises commits, contributors, modules, pull requests, and task links shown in this tab.</small>
            </div>
          </div>
          <div class="gh-table-tools">
            <button type="button" class="button secondary gh-compact-btn" :disabled="g.summaryLoading" @click="g.summarizeGithubTab()">
              <Icon name="RotateCcw" :size="13" />
              {{ g.summaryLoading ? 'Analysing…' : 'Refresh summary' }}
            </button>
            <button type="button" class="button secondary gh-compact-btn" @click="subtab = 'insights'">
              <Icon name="MessageSquare" :size="13" />
              Ask follow-up
            </button>
          </div>
        </header>

        <p v-if="g.summaryLoading" class="gh-ai-loading">Syncy AI is analysing your GitHub repository activity and task links…</p>
        <div v-else-if="g.summaryError" class="gh-error-banner" role="alert">
          <span>{{ g.summaryError }}</span>
          <button type="button" class="text-link" style="margin-left: 10px;" @click="g.summarizeGithubTab()">Retry</button>
        </div>
        <div v-else-if="g.current.tabSummary" class="gh-ai-summary-body">
          <p>{{ g.current.tabSummary.text }}</p>
          <div v-if="g.current.tabSummary.observations?.length" class="gh-ai-obs-pills">
            <span v-for="(obs, idx) in g.current.tabSummary.observations" :key="idx" class="gh-obs-chip" :class="obs.kind">
              <strong>{{ obs.title }}</strong> — {{ obs.detail }}
            </span>
          </div>
        </div>
      </section>

      <!-- Internal Subtabs (keeps everything inside Syncy Assistant > GitHub) -->
      <nav class="gh-subtabs" aria-label="GitHub contribution sections">
        <button type="button" :class="{ active: subtab === 'overview' }" @click="subtab = 'overview'">
          <Icon name="BarChart3" :size="15" />
          Contribution overview
        </button>
        <button type="button" :class="{ active: subtab === 'activity' }" @click="subtab = 'activity'">
          <Icon name="GitCommitHorizontal" :size="15" />
          Commits &amp; files
        </button>
        <button type="button" :class="{ active: subtab === 'pulls' }" @click="subtab = 'pulls'">
          <Icon name="GitPullRequest" :size="15" />
          Pull requests &amp; reviews
        </button>
        <button type="button" :class="{ active: subtab === 'insights' }" @click="subtab = 'insights'">
          <Icon name="Sparkles" :size="15" />
          AI insights &amp; report
        </button>
      </nav>

      <!-- SUBTAB 1: Overview, Stats, Member Table, Charts & Profile -->
      <div v-if="subtab === 'overview'" class="gh-section-stack">
        <!-- 6 Overview Stat Cards -->
        <div class="gh-stats-grid" aria-label="Repository overview statistics">
          <div class="gh-stat-card">
            <span>Total commits</span>
            <strong>{{ g.overviewStats.totalCommits }}</strong>
          </div>
          <div class="gh-stat-card">
            <span>Total contributors</span>
            <strong>{{ g.overviewStats.totalContributors }}</strong>
          </div>
          <div class="gh-stat-card">
            <span>Total pull requests</span>
            <strong>{{ g.overviewStats.totalPullRequests }}</strong>
          </div>
          <div class="gh-stat-card">
            <span>Merged pull requests</span>
            <strong>{{ g.overviewStats.mergedPullRequests }}</strong>
          </div>
          <div class="gh-stat-card">
            <span>Open pull requests</span>
            <strong>{{ g.overviewStats.openPullRequests }}</strong>
          </div>
          <div class="gh-stat-card">
            <span>Files modified</span>
            <strong>{{ g.overviewStats.filesModified }}</strong>
          </div>
        </div>

        <!-- Member Contribution Table + Individual Profile Drawer -->
        <section class="panel">
          <header class="panel-heading">
            <div>
              <h2>Member contributions</h2>
              <p>Click a team member to inspect their individual contribution profile, modules, and linked tasks.</p>
            </div>
            <div class="gh-table-tools">
              <input v-model="memberQuery" type="search" placeholder="Filter member…" aria-label="Filter members" />
              <select v-model="memberSort" aria-label="Sort members">
                <option value="commits">Sort: Commits</option>
                <option value="prs">Sort: Pull requests</option>
                <option value="reviews">Sort: Reviews</option>
                <option value="files">Sort: Files modified</option>
              </select>
            </div>
          </header>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Member Name</th>
                  <th>GitHub Username</th>
                  <th>Total Commits</th>
                  <th>Pull Requests</th>
                  <th>Reviews</th>
                  <th>Files Modified</th>
                  <th>Last Active</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="m in filteredMembers"
                  :key="m.memberName"
                  class="gh-clickable-row"
                  :class="{ selected: selectedMemberName === m.memberName }"
                  @click="selectedMemberName = selectedMemberName === m.memberName ? '' : m.memberName"
                >
                  <td>
                    <div class="gh-member-cell">
                      <span class="avatar" :style="{ background: m.color }">{{ m.initials }}</span>
                      <strong>{{ m.memberName }}</strong>
                      <span v-if="m.nonCodingTasks" class="gh-noncode-tag" title="Includes non-coding tasks like docs, research, or testing">
                        +{{ m.nonCodingTasks }} non-code
                      </span>
                    </div>
                  </td>
                  <td><code>{{ m.githubUsername || 'Unlinked' }}</code></td>
                  <td>{{ m.commits }}</td>
                  <td>{{ m.pullRequests }}</td>
                  <td>{{ m.reviews }}</td>
                  <td>{{ m.filesModified }}</td>
                  <td>{{ formatDate(m.lastActive) }}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- Individual Contribution Profile -->
          <div v-if="selectedMemberProfile" class="gh-profile-drawer">
            <header class="gh-profile-header">
              <div class="gh-member-cell">
                <span class="avatar" :style="{ background: selectedMemberProfile.stats.color }">{{ selectedMemberProfile.stats.initials }}</span>
                <div>
                  <h3>{{ selectedMemberProfile.stats.memberName }} — Individual Contribution Profile</h3>
                  <span>GitHub: {{ selectedMemberProfile.stats.githubUsername || 'Not linked' }}</span>
                </div>
              </div>
              <button type="button" class="icon-button" aria-label="Close profile" @click="selectedMemberName = ''">
                <Icon name="X" :size="16" />
              </button>
            </header>

            <div class="gh-profile-kpis">
              <div><span>Commits</span><strong>{{ selectedMemberProfile.stats.commits }}</strong></div>
              <div><span>PRs Created</span><strong>{{ selectedMemberProfile.stats.pullRequests }}</strong></div>
              <div><span>PRs Merged</span><strong>{{ selectedMemberProfile.stats.mergedPullRequests }}</strong></div>
              <div><span>Code Reviews</span><strong>{{ selectedMemberProfile.stats.reviews }}</strong></div>
              <div><span>Files Modified</span><strong>{{ selectedMemberProfile.stats.filesModified }}</strong></div>
            </div>

            <div class="gh-profile-columns">
              <div>
                <h4>Modules &amp; files contributed</h4>
                <div class="gh-chip-wrap">
                  <span v-for="mod in selectedMemberProfile.stats.modules" :key="mod" class="badge blue">{{ mod }}</span>
                  <span v-if="!selectedMemberProfile.stats.modules.length" class="muted">No code modules recorded yet.</span>
                </div>
                <ul class="gh-compact-list">
                  <li v-for="f in selectedMemberProfile.files.slice(0, 6)" :key="f.filePath">
                    <code>{{ f.filePath }}</code>
                    <small>{{ formatDate(f.latestDate) }}</small>
                  </li>
                </ul>
              </div>
              <div>
                <h4>Assigned SyncKita tasks</h4>
                <ul class="gh-compact-list">
                  <li v-for="t in selectedMemberProfile.tasks" :key="t.id">
                    <span>{{ t.title }}</span>
                    <span class="badge neutral">{{ t.status }}</span>
                  </li>
                  <li v-if="!selectedMemberProfile.tasks.length" class="muted">No assigned tasks.</li>
                </ul>
                <h4 style="margin-top: 14px;">Recent GitHub activity</h4>
                <ul class="gh-compact-list">
                  <li v-for="act in selectedMemberProfile.activities.slice(0, 5)" :key="act.id">
                    <span>{{ act.title }}</span>
                    <small>{{ formatDate(act.date) }}</small>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        <!-- 4 Visualisation Charts + Activity Timeline -->
        <div class="gh-charts-grid">
          <!-- 1. Bar chart: Commits by member -->
          <section class="panel">
            <header class="panel-heading"><h2>Commits by member</h2></header>
            <div class="gh-bar-chart">
              <div v-for="m in g.memberStats" :key="m.memberName" class="gh-bar-row">
                <span class="gh-bar-label">{{ m.memberName }}</span>
                <div class="gh-bar-track">
                  <i :style="{ width: `${(m.commits / maxMemberCommits) * 100}%`, background: m.color }"></i>
                </div>
                <strong>{{ m.commits }}</strong>
              </div>
            </div>
          </section>

          <!-- 2. Line chart: Team development activity over time -->
          <section class="panel">
            <header class="panel-heading"><h2>Development activity over time</h2></header>
            <div v-if="lineChartPoints.points.length" class="gh-line-chart-wrap">
              <svg viewBox="0 0 488 150" class="gh-line-svg" role="img" aria-label="Team development activity line chart">
                <line x1="24" y1="128" x2="464" y2="128" stroke="#e2e8f0" stroke-width="1" />
                <line x1="24" y1="73" x2="464" y2="73" stroke="#f1f5f9" stroke-width="1" stroke-dasharray="4 4" />
                <polyline
                  fill="none"
                  stroke="#172d50"
                  stroke-width="2.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  :points="lineChartPoints.polyline"
                />
                <g v-for="pt in lineChartPoints.points" :key="pt.date">
                  <circle :cx="pt.x" :cy="pt.y" r="4.5" fill="#1d4ed8" stroke="#fff" stroke-width="1.5">
                    <title>{{ pt.date }}: {{ pt.commits }} commits, {{ pt.pullRequests }} PRs, {{ pt.reviews }} reviews</title>
                  </circle>
                  <text :x="pt.x" y="144" text-anchor="middle" font-size="9" fill="#64748b">{{ pt.date.slice(5) }}</text>
                </g>
              </svg>
            </div>
            <p v-else class="muted">No dated activity yet.</p>
          </section>

          <!-- 3. Stacked bar chart: Pull requests by status -->
          <section class="panel">
            <header class="panel-heading"><h2>Pull requests by status</h2></header>
            <div class="gh-stacked-bar" role="img" aria-label="Pull requests by status">
              <div
                v-for="seg in prStatusBreakdown.filter(x => x.count > 0)"
                :key="seg.label"
                class="gh-stacked-seg"
                :style="{ width: `${seg.pct}%`, background: seg.color }"
                :title="`${seg.label}: ${seg.count}`"
              ></div>
            </div>
            <div class="gh-legend">
              <span v-for="seg in prStatusBreakdown" :key="seg.label" class="gh-legend-item">
                <i :style="{ background: seg.color }"></i>
                {{ seg.label }} ({{ seg.count }})
              </span>
            </div>
          </section>

          <!-- 4. Module contribution chart -->
          <section class="panel">
            <header class="panel-heading"><h2>Contributions by module</h2></header>
            <div class="gh-module-bars">
              <div v-for="mod in g.moduleRecords" :key="mod.module" class="gh-module-row">
                <div class="gh-module-row-top">
                  <code>{{ mod.module }}</code>
                  <small>{{ mod.filesCount }} files · {{ mod.commitCount }} changes</small>
                </div>
                <div class="gh-chip-wrap">
                  <span v-for="c in mod.contributors" :key="c.memberName" class="gh-mini-pill">
                    {{ c.memberName }} ({{ c.filesTouched }})
                  </span>
                </div>
              </div>
            </div>
          </section>
        </div>

        <!-- 5. Recent Activity Timeline -->
        <section class="panel">
          <header class="panel-heading">
            <div>
              <h2>Recent GitHub activity</h2>
              <p>Commits, pull requests, and code reviews in chronological order.</p>
            </div>
            <span v-if="g.current.webhookLogs.length" class="badge green">
              {{ g.current.webhookLogs.length }} webhook updates
            </span>
          </header>
          <ul class="gh-timeline">
            <li v-for="item in g.activityFeed.slice(0, 10)" :key="item.id" class="gh-timeline-item">
              <span class="gh-timeline-dot" :class="item.type"></span>
              <div class="gh-timeline-body">
                <div class="gh-timeline-top">
                  <strong>{{ item.actor }}</strong>
                  <span>{{ formatDate(item.date) }}</span>
                </div>
                <p>{{ item.title }}</p>
                <small>{{ item.detail }}</small>
              </div>
              <a v-if="item.url" :href="item.url" target="_blank" rel="noopener noreferrer" class="icon-button" aria-label="Open on GitHub">
                <Icon name="ExternalLink" :size="14" />
              </a>
            </li>
          </ul>
        </section>
      </div>

      <!-- SUBTAB 2: Commits & Multi-Contributor File Tracking -->
      <div v-if="subtab === 'activity'" class="gh-section-stack">
        <section class="panel">
          <header class="panel-heading">
            <div>
              <h2>Commit timeline</h2>
              <p>Click any commit to view SHA, branch, modified files, and line changes.</p>
            </div>
            <div class="gh-table-tools">
              <input v-model="commitQuery" type="search" placeholder="Search commit or branch…" aria-label="Search commits" />
              <select v-model="commitFilterMember" aria-label="Filter commits by member">
                <option value="All">All members</option>
                <option v-for="m in s.members" :key="m.name" :value="m.name">{{ m.name }}</option>
              </select>
            </div>
          </header>

          <div class="gh-commit-split">
            <ul class="gh-commit-list">
              <li
                v-for="c in filteredCommits"
                :key="c.sha"
                class="gh-commit-card"
                :class="{ selected: selectedCommitSha === c.sha }"
                @click="selectedCommitSha = selectedCommitSha === c.sha ? '' : c.sha"
              >
                <div class="gh-commit-card-top">
                  <strong>{{ c.author }} <small>@{{ c.authorUsername }}</small></strong>
                  <span>{{ formatDate(c.date) }}</span>
                </div>
                <p class="gh-commit-msg">"{{ c.message }}"</p>
                <div class="gh-commit-stats">
                  <span>{{ c.filesChanged }} files modified</span>
                  <span class="gh-add">+{{ c.additions }} additions</span>
                  <span class="gh-del">-{{ c.deletions }} deletions</span>
                  <code>{{ c.branch }}</code>
                </div>
              </li>
            </ul>

            <aside v-if="selectedCommitDetail" class="gh-commit-detail">
              <header>
                <h3>Commit details</h3>
                <button type="button" class="icon-button" aria-label="Close commit details" @click="selectedCommitSha = ''">
                  <Icon name="X" :size="15" />
                </button>
              </header>
              <p><strong>Message:</strong> {{ selectedCommitDetail.message }}</p>
              <p><strong>SHA:</strong> <code>{{ selectedCommitDetail.sha }}</code></p>
              <p><strong>Author:</strong> {{ selectedCommitDetail.author }} (@{{ selectedCommitDetail.authorUsername }})</p>
              <p><strong>Branch:</strong> <code>{{ selectedCommitDetail.branch }}</code></p>
              <p><strong>Date:</strong> {{ formatDate(selectedCommitDetail.date) }}</p>
              <p><strong>Modified files ({{ selectedCommitDetail.files.length }}):</strong></p>
              <ul class="gh-compact-list">
                <li v-for="f in selectedCommitDetail.files" :key="f"><code>{{ f }}</code></li>
              </ul>
              <a
                v-if="selectedCommitDetail.url"
                :href="selectedCommitDetail.url"
                target="_blank"
                rel="noopener noreferrer"
                class="button secondary"
                style="margin-top: 12px;"
              >
                Open commit on GitHub <Icon name="ExternalLink" :size="14" />
              </a>
            </aside>
          </div>
        </section>

        <!-- File / Module Contribution Tracking -->
        <section class="panel">
          <header class="panel-heading">
            <div>
              <h2>File &amp; module contribution tracking</h2>
              <p>Tracks all contributors who modified each file (never assuming the latest contributor worked alone). Click a file for full history.</p>
            </div>
            <select v-model="moduleFilter" aria-label="Filter by module">
              <option v-for="mod in availableModules" :key="mod" :value="mod">
                {{ mod === 'All' ? 'All modules' : mod }}
              </option>
            </select>
          </header>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>File / Module</th>
                  <th>Contributors (all)</th>
                  <th>Latest Change</th>
                  <th>Latest Activity</th>
                </tr>
              </thead>
              <tbody>
                <template v-for="f in filteredFiles" :key="f.filePath">
                  <tr
                    class="gh-clickable-row"
                    :class="{ selected: expandedFilePath === f.filePath }"
                    @click="expandedFilePath = expandedFilePath === f.filePath ? '' : f.filePath"
                  >
                    <td>
                      <code>{{ f.filePath }}</code>
                      <small class="gh-sub-module">{{ f.module }} · {{ f.commitCount }} commits</small>
                    </td>
                    <td>
                      <div class="gh-chip-wrap">
                        <span v-for="c in f.contributors" :key="c.memberName" class="gh-mini-pill">
                          {{ c.memberName }}
                        </span>
                      </div>
                    </td>
                    <td>
                      <span class="badge neutral">{{ f.latestChangeType }}</span>
                      <small style="margin-left: 6px;">+{{ f.totalAdditions }} / -{{ f.totalDeletions }}</small>
                    </td>
                    <td>{{ f.latestContributor }} · {{ formatDate(f.latestDate) }}</td>
                  </tr>
                  <tr v-if="expandedFilePath === f.filePath" class="gh-file-history-row">
                    <td colspan="4">
                      <div class="gh-file-history-box">
                        <strong>Contribution history for {{ f.filePath }}</strong>
                        <ul>
                          <li v-for="h in f.history" :key="h.commitSha + h.date">
                            <span>{{ formatDate(h.date) }}</span>
                            <strong>{{ h.memberName }}</strong>
                            <span class="badge neutral">{{ h.changeType }}</span>
                            <span>{{ h.message }}</span>
                            <small>+{{ h.additions }} / -{{ h.deletions }}</small>
                          </li>
                        </ul>
                      </div>
                    </td>
                  </tr>
                </template>
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <!-- SUBTAB 3: Pull Requests & Code Reviews -->
      <div v-if="subtab === 'pulls'" class="gh-section-stack">
        <section class="panel">
          <header class="panel-heading">
            <div>
              <h2>Pull requests</h2>
              <p>Track branches, reviewers, code diffs, and merge status.</p>
            </div>
            <div class="tabs">
              <button
                v-for="st in prStatuses"
                :key="st"
                type="button"
                :class="{ active: prStatusFilter === st }"
                @click="prStatusFilter = st"
              >
                {{ st }}
              </button>
            </div>
          </header>

          <div class="gh-pr-list">
            <article v-for="pr in filteredPullRequests" :key="pr.number" class="gh-pr-card">
              <div class="gh-pr-top">
                <div>
                  <span class="badge" :class="pr.status === 'Merged' ? 'green' : pr.status === 'Approved' ? 'blue' : pr.status === 'Under Review' ? 'amber' : 'neutral'">
                    {{ pr.status }}
                  </span>
                  <strong>#{{ pr.number }} {{ pr.title }}</strong>
                </div>
                <a v-if="pr.url" :href="pr.url" target="_blank" rel="noopener noreferrer" class="text-link">
                  Open on GitHub <Icon name="ExternalLink" :size="13" />
                </a>
              </div>
              <p v-if="pr.description" class="gh-pr-desc">{{ pr.description }}</p>
              <div class="gh-pr-meta">
                <span>Creator: <strong>@{{ pr.creator }}</strong></span>
                <span>Branch: <code>{{ pr.sourceBranch }}</code> → <code>{{ pr.targetBranch }}</code></span>
                <span>{{ pr.filesChanged }} files (+{{ pr.additions }} / -{{ pr.deletions }})</span>
                <span>Reviewers: {{ pr.reviewers?.length ? pr.reviewers.join(', ') : 'None assigned' }}</span>
                <span>Updated {{ formatDate(pr.updatedAt) }}</span>
              </div>
            </article>
            <p v-if="!filteredPullRequests.length" class="muted">No pull requests match the selected status.</p>
          </div>
        </section>

        <section class="panel">
          <header class="panel-heading">
            <div>
              <h2>Code reviews</h2>
              <p>Code reviews are recognised as key quality and teamwork contributions.</p>
            </div>
          </header>

          <div class="gh-reviewer-strip">
            <div v-for="m in reviewerStats" :key="m.memberName" class="gh-reviewer-pill">
              <span class="avatar" :style="{ background: m.color }">{{ m.initials }}</span>
              <span>{{ m.memberName }}</span>
              <strong>{{ m.reviews }} reviewed</strong>
            </div>
          </div>

          <div class="table-wrap" style="margin-top: 14px;">
            <table>
              <thead>
                <tr>
                  <th>Reviewer</th>
                  <th>PR</th>
                  <th>Status</th>
                  <th>Comments / Note</th>
                  <th>Date</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in g.current.reviews" :key="r.id">
                  <td><strong>@{{ r.reviewer }}</strong></td>
                  <td>PR #{{ r.prNumber }}</td>
                  <td>
                    <span class="badge" :class="r.state === 'APPROVED' ? 'green' : r.state === 'CHANGES_REQUESTED' ? 'amber' : 'neutral'">
                      {{ r.state.replace('_', ' ') }}
                    </span>
                  </td>
                  <td>{{ r.body || `${r.commentsCount} review comment(s)` }}</td>
                  <td>{{ formatDate(r.submittedAt) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <!-- SUBTAB 4: AI Insights, Task Linking & Weekly Report -->
      <div v-if="subtab === 'insights'" class="gh-section-stack">
        <div class="gh-insights-grid">
          <!-- AI Chat -->
          <section class="panel gh-ai-chat">
            <header class="panel-heading">
              <div>
                <h2>Ask Syncy about GitHub &amp; task progress</h2>
                <p>Analyses actual repository commits, PRs, reviews, and SyncKita task records.</p>
              </div>
            </header>

            <div class="gh-prompt-chips">
              <button
                v-for="p in suggestedPrompts"
                :key="p"
                type="button"
                class="quick-chip"
                :disabled="g.aiLoading"
                @click="submitAiQuestion(p)"
              >
                {{ p }}
              </button>
            </div>

            <div class="gh-chat-history">
              <div v-for="msg in g.current.aiMessages" :key="msg.id" class="gh-chat-msg" :class="msg.role">
                <small>{{ msg.role === 'user' ? 'You' : 'Syncy AI (Suggestion)' }}</small>
                <p>{{ msg.text }}</p>
              </div>
              <p v-if="!g.current.aiMessages.length && !g.aiLoading" class="muted">
                Choose a prompt above or ask a question below to analyse real GitHub activity alongside your project tasks.
              </p>
              <p v-if="g.aiLoading" class="muted">Syncy is analysing your GitHub and task data…</p>
            </div>

            <p v-if="g.aiError" class="verify-error">{{ g.aiError }}</p>

            <form class="gh-chat-form" @submit.prevent="submitAiQuestion()">
              <input v-model="aiQuestion" type="text" placeholder="Ask about contributions, PRs, files, or workload…" />
              <button type="submit" class="button primary" :disabled="g.aiLoading || !aiQuestion.trim()">
                <Icon name="Send" :size="15" />
                Ask
              </button>
            </form>
          </section>

          <!-- AI Observations & Workload Fairness -->
          <section class="panel">
            <header class="panel-heading">
              <div>
                <h2>Contribution &amp; workload observations</h2>
                <p>Labelled as AI suggestions — considers code reviews and non-coding work alongside commits.</p>
              </div>
            </header>
            <div class="gh-obs-list">
              <article v-for="(obs, i) in observationsList" :key="i" class="gh-obs-card" :class="obs.kind">
                <span class="badge" :class="obs.kind === 'imbalance' ? 'amber' : obs.kind === 'attention' ? 'neutral' : 'blue'">
                  AI Suggestion · {{ obs.kind }}
                </span>
                <strong>{{ obs.title }}</strong>
                <p>{{ obs.detail }}</p>
              </article>
            </div>
          </section>
        </div>

        <!-- Task-to-GitHub Linking Table -->
        <section class="panel">
          <header class="panel-heading">
            <div>
              <h2>GitHub evidence linked to SyncKita tasks</h2>
              <p>Automatically matches <code>SK-xxx</code> task IDs in branches, commits, and PRs. Commits never auto-complete tasks without confirmation.</p>
            </div>
          </header>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Task ID &amp; Title</th>
                  <th>Assigned</th>
                  <th>Status</th>
                  <th>GitHub Evidence</th>
                  <th>Manual Link</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="link in g.taskLinks" :key="link.taskId">
                  <td>
                    <code>{{ link.taskCode }}</code>
                    <strong style="margin-left: 6px;">{{ link.task.title }}</strong>
                  </td>
                  <td>{{ link.task.owner }}</td>
                  <td><span class="badge neutral">{{ link.task.status }}</span></td>
                  <td>
                    <template v-if="link.hasEvidence">
                      <div class="gh-chip-wrap">
                        <span v-for="b in link.branches" :key="b" class="gh-mini-pill">{{ b }}</span>
                        <span v-for="pr in link.pullRequests" :key="pr.number" class="badge blue">PR #{{ pr.number }} · {{ pr.status }}</span>
                        <span v-if="link.commits.length" class="gh-mini-pill">{{ link.commits.length }} commit(s)</span>
                      </div>
                      <small v-if="link.filesModified.length" class="gh-sub-module">
                        Files: {{ link.filesModified.slice(0, 3).join(', ') }}<template v-if="link.filesModified.length > 3">…</template>
                      </small>
                    </template>
                    <span v-else class="muted">No linked GitHub activity</span>
                  </td>
                  <td>
                    <button
                      type="button"
                      class="button secondary gh-compact-btn"
                      @click="linkingTaskId = linkingTaskId === link.taskId ? null : link.taskId"
                    >
                      <Icon name="Link2" :size="13" />
                      {{ linkingTaskId === link.taskId ? 'Cancel' : 'Link' }}
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <form v-if="linkingTaskId !== null" class="gh-manual-link-form" @submit.prevent="submitManualLink(linkingTaskId)">
            <strong>Manually link GitHub activity to task #{{ linkingTaskId }}</strong>
            <div class="gh-manual-grid">
              <select v-model="manualCommitSha" aria-label="Select commit">
                <option value="">Choose commit (optional)</option>
                <option v-for="c in g.current.commits" :key="c.sha" :value="c.sha">
                  {{ c.sha.slice(0, 7) }} · {{ c.message.slice(0, 48) }}
                </option>
              </select>
              <select v-model="manualPrNumber" aria-label="Select pull request">
                <option value="">Choose pull request (optional)</option>
                <option v-for="pr in g.current.pullRequests" :key="pr.number" :value="pr.number">
                  #{{ pr.number }} · {{ pr.title.slice(0, 48) }}
                </option>
              </select>
              <input v-model="manualBranch" type="text" placeholder="Branch name (optional)" />
              <button type="submit" class="button primary">Save link</button>
            </div>
          </form>
        </section>

        <!-- Weekly Contribution Report -->
        <section class="panel gh-weekly-report">
          <header class="panel-heading">
            <div>
              <h2>Weekly contribution report</h2>
              <p>Combine repository activity, task progress, and AI suggestions into a printable team report.</p>
            </div>
            <div class="gh-table-tools">
              <button type="button" class="button primary" :disabled="g.reportLoading" @click="g.generateWeeklyReport()">
                <Icon name="FileText" :size="15" />
                {{ g.reportLoading ? 'Generating…' : 'Generate weekly report' }}
              </button>
              <button
                v-if="g.current.weeklyReport"
                type="button"
                class="button secondary"
                @click="printWeeklyReport"
              >
                <Icon name="Printer" :size="15" />
                Export PDF
              </button>
            </div>
          </header>

          <p v-if="g.reportError" class="verify-error">{{ g.reportError }}</p>

          <div v-if="g.current.weeklyReport" class="gh-report-body">
            <div class="gh-report-banner">
              <strong>{{ s.project.name }} — Weekly Contribution Report</strong>
              <span>
                Repository: {{ g.current.weeklyReport.repositoryName }} ·
                Source: {{ g.current.weeklyReport.isDemoData ? 'Demo Mode sample data' : 'Live GitHub data' }} ·
                Generated {{ formatDate(g.current.weeklyReport.generatedAt) }}
              </span>
            </div>

            <div class="gh-report-section">
              <h3>1. Team Overview</h3>
              <div class="gh-report-kpis">
                <span>Commits: <strong>{{ g.current.weeklyReport.teamOverview.totalCommits }}</strong></span>
                <span>PRs: <strong>{{ g.current.weeklyReport.teamOverview.totalPullRequests }}</strong></span>
                <span>Merged: <strong>{{ g.current.weeklyReport.teamOverview.mergedPullRequests }}</strong></span>
                <span>Pending PRs: <strong>{{ g.current.weeklyReport.teamOverview.openPullRequests }}</strong></span>
                <span>Active Contributors: <strong>{{ g.current.weeklyReport.teamOverview.totalContributors }}</strong></span>
              </div>
              <p v-if="g.current.weeklyReport.teamOverview.mostActiveModules.length">
                <strong>Most active modules:</strong> {{ g.current.weeklyReport.teamOverview.mostActiveModules.join(', ') }}
              </p>
            </div>

            <div class="gh-report-section">
              <h3>2. Individual Overview</h3>
              <div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Member</th>
                      <th>Assigned / Done Tasks</th>
                      <th>Commits</th>
                      <th>Files Modified</th>
                      <th>Pull Requests</th>
                      <th>Code Reviews</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="ind in g.current.weeklyReport.individualOverview" :key="ind.memberName">
                      <td><strong>{{ ind.memberName }}</strong></td>
                      <td>{{ ind.completedTasks }} / {{ ind.assignedTasks }}</td>
                      <td>{{ ind.commits }}</td>
                      <td>{{ ind.filesModified }}</td>
                      <td>{{ ind.pullRequests }}</td>
                      <td>{{ ind.reviews }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div v-if="g.current.weeklyReport.aiAnalysis" class="gh-report-section">
              <h3>3. AI Analysis (Suggestions for review)</h3>
              <p><strong>Overall progress:</strong> {{ g.current.weeklyReport.aiAnalysis.overallProgress }}</p>
              <p><strong>Workload distribution:</strong> {{ g.current.weeklyReport.aiAnalysis.workloadDistribution }}</p>
              <p><strong>Potential delays:</strong> {{ g.current.weeklyReport.aiAnalysis.potentialDelays }}</p>
              <div class="gh-profile-columns">
                <div>
                  <h4>Areas requiring attention</h4>
                  <ul>
                    <li v-for="a in g.current.weeklyReport.aiAnalysis.areasRequiringAttention" :key="a">{{ a }}</li>
                  </ul>
                </div>
                <div>
                  <h4>Suggested next actions</h4>
                  <ul>
                    <li v-for="act in g.current.weeklyReport.aiAnalysis.suggestedNextActions" :key="act">{{ act }}</li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </template>
  </div>
</template>
