import { defineStore } from 'pinia'
import { useProjectStore } from './project.js'
import {
  fetchGithubStatus,
  disconnectGithubAccount,
  fetchAccessibleRepositories,
  syncGithubRepository,
  sendGithubWebhookEvent,
  getGithubOAuthStartUrl
} from '../services/github.js'
import { requestGithubInsights, requestWeeklyGithubReport } from '../services/ilmuService.js'
import {
  aggregateFileContributions,
  aggregateModuleContributions,
  buildMemberStats,
  linkGithubToTasks,
  buildTimelineSeries,
  buildActivityFeed,
  detectWorkloadImbalances,
  computeGithubCompletionPercent
} from './githubAnalytics.js'
import { createDemoGithubData, createDemoPushWebhookPayload } from './githubDemo.js'

const STATUS_TTL_MS = 60_000
let _statusCheckedAt = 0
let _inFlightStatus = null

function createProjectGithubState() {
  return {
    connectionStatus: 'Disconnected', // Connected | Synchronising | Synchronisation Failed | Disconnected
    isDemoData: false,
    uploadedLinks: [],
    repository: null,
    contributors: [],
    commits: [],
    fileChanges: [],
    pullRequests: [],
    reviews: [],
    memberAliases: {}, // { [memberName]: githubUsername }
    manualTaskLinks: {}, // { [taskId]: { commitShas: [], prNumbers: [], branches: [] } }
    lastSyncedAt: '',
    syncError: '',
    rateLimit: null,
    webhookLogs: [],
    tabSummary: null,
    aiMessages: [],
    aiObservations: [],
    weeklyReport: null
  }
}

export const useGithubStore = defineStore('github', {
  state: () => ({
    oauthConfigured: false,
    webhookConfigured: false,
    accountConnected: false,
    accountUser: null,
    accountError: '',
    loadingStatus: false,
    loadingRepos: false,
    accessibleRepos: [],
    summaryLoading: false,
    summaryError: '',
    aiLoading: false,
    aiError: '',
    reportLoading: false,
    reportError: '',
    byProject: {}
  }),
  getters: {
    activeProjectId() {
      return useProjectStore().selected || 'default'
    },
    current(state) {
      const pid = useProjectStore().selected || 'default'
      if (!state.byProject[pid]) {
        state.byProject[pid] = createProjectGithubState()
      }
      return state.byProject[pid]
    },
    fileRecords() {
      const projectStore = useProjectStore()
      return aggregateFileContributions(
        this.current.commits,
        this.current.fileChanges,
        projectStore.members,
        this.current.memberAliases
      )
    },
    moduleRecords() {
      return aggregateModuleContributions(this.fileRecords)
    },
    memberStats() {
      const projectStore = useProjectStore()
      return buildMemberStats(
        projectStore.members,
        this.current.commits,
        this.fileRecords,
        this.current.pullRequests,
        this.current.reviews,
        projectStore.projectTasks,
        this.current.memberAliases,
        this.current.contributors
      )
    },
    taskLinks() {
      const projectStore = useProjectStore()
      return linkGithubToTasks(
        projectStore.projectTasks,
        this.current.commits,
        this.current.pullRequests,
        this.current.manualTaskLinks
      )
    },
    taskEvidenceById() {
      return Object.fromEntries(this.taskLinks.map(l => [l.taskId, l]))
    },
    timelineSeries() {
      return buildTimelineSeries(
        this.current.commits,
        this.current.pullRequests,
        this.current.reviews
      )
    },
    activityFeed() {
      const projectStore = useProjectStore()
      return buildActivityFeed(
        this.current.commits,
        this.current.pullRequests,
        this.current.reviews,
        projectStore.members,
        this.current.memberAliases
      )
    },
    overviewStats() {
      const prs = this.current.pullRequests
      const merged = prs.filter(p => p.status === 'Merged').length
      const open = prs.filter(p => p.status === 'Open' || p.status === 'Under Review' || p.status === 'Approved').length
      const contributorsCount = Math.max(
        this.current.contributors.length,
        this.memberStats.filter(m => m.commits > 0 || m.pullRequests > 0 || m.reviews > 0).length
      )
      const contributorCommitsTotal = (this.current.contributors || []).reduce(
        (sum, c) => sum + Number(c?.contributions || 0),
        0
      )
      const totalCommits = Math.max(
        this.current.commits.length,
        contributorCommitsTotal,
        Number(this.current.repository?.totalCommits || 0)
      )
      return {
        totalCommits,
        totalContributors: contributorsCount,
        totalPullRequests: prs.length,
        mergedPullRequests: merged,
        openPullRequests: open,
        filesModified: this.fileRecords.length
      }
    },
    localObservations() {
      const projectStore = useProjectStore()
      return detectWorkloadImbalances(
        this.memberStats,
        projectStore.projectTasks,
        this.taskLinks,
        projectStore.today
      )
    },
    completionPercent() {
      return computeGithubCompletionPercent({
        repository: this.current.repository,
        uploadedLinks: this.current.uploadedLinks,
        commits: this.current.commits,
        pullRequests: this.current.pullRequests,
        taskLinks: this.taskLinks
      })
    }
  },
  actions: {
    ensureProjectState(projectId = this.activeProjectId) {
      if (!this.byProject[projectId]) {
        this.byProject[projectId] = createProjectGithubState()
      }
      return this.byProject[projectId]
    },

    async checkAccountStatus(verify = false) {
      if (!verify && _statusCheckedAt && Date.now() - _statusCheckedAt < STATUS_TTL_MS) {
        return
      }
      if (_inFlightStatus && !verify) return _inFlightStatus
      this.loadingStatus = true
      this.accountError = ''
      const run = (async () => {
        try {
          const res = await fetchGithubStatus(verify)
          this.oauthConfigured = Boolean(res.oauthConfigured)
          this.webhookConfigured = Boolean(res.webhookConfigured)
          this.accountConnected = Boolean(res.connected)
          this.accountUser = res.user || null
          _statusCheckedAt = Date.now()
          if (res.revoked) {
            this.accountError = res.error || 'GitHub authorization was revoked. Please reconnect.'
          }
          if (this.accountConnected && !this.accessibleRepos.length) {
            await this.loadAccessibleRepos()
          }
        } catch (err) {
          this.accountError = err?.message || 'Could not check GitHub connection status.'
        } finally {
          this.loadingStatus = false
          if (_inFlightStatus === run) _inFlightStatus = null
        }
      })()
      _inFlightStatus = run
      return run
    },

    async startOAuthConnection() {
      if (!this.oauthConfigured) {
        await this.checkAccountStatus()
      }
      if (!this.oauthConfigured) {
        this.accountError = 'GitHub OAuth credentials (GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET) are not set on the server. You can link a public GitHub repository URL or enable Demo Mode below.'
        return false
      }
      window.location.href = getGithubOAuthStartUrl()
      return true
    },

    async disconnectAccount() {
      try {
        await disconnectGithubAccount()
      } catch {
        // Ignore network errors when clearing local state
      }
      this.accountConnected = false
      this.accountUser = null
      this.accessibleRepos = []
      const state = this.ensureProjectState()
      if (state.isDemoData) {
        this.disconnectRepository()
      }
      useProjectStore().notify('GitHub account disconnected.')
    },

    async loadAccessibleRepos() {
      if (!this.accountConnected) return
      this.loadingRepos = true
      try {
        const res = await fetchAccessibleRepositories()
        this.accessibleRepos = res.repositories || []
      } catch (err) {
        this.accountError = err?.message || 'Could not load your GitHub repositories.'
        if (err?.status === 401) {
          this.accountConnected = false
          this.accountUser = null
        }
      } finally {
        this.loadingRepos = false
      }
    },

    async linkAndSyncRepository(repoInput) {
      const projectStore = useProjectStore()
      const state = this.ensureProjectState()
      state.connectionStatus = 'Synchronising'
      state.syncError = ''
      try {
        const data = await syncGithubRepository(repoInput)
        state.isDemoData = false
        state.repository = data.repository
        state.contributors = data.contributors || []
        state.commits = data.commits || []
        state.fileChanges = data.fileChanges || []
        state.pullRequests = data.pullRequests || []
        state.reviews = data.reviews || []
        state.lastSyncedAt = data.syncedAt || new Date().toISOString()
        state.rateLimit = data.rateLimit || null
        state.connectionStatus = 'Connected'
        state.tabSummary = null
        state.aiMessages = []
        if (data.repository?.htmlUrl && !state.uploadedLinks.includes(data.repository.htmlUrl)) {
          state.uploadedLinks.unshift(data.repository.htmlUrl)
        }
        state.aiObservations = []
        state.weeklyReport = null
        if (this.accountUser?.login && !state.memberAliases['You']) {
          state.memberAliases['You'] = this.accountUser.login
        }
        projectStore.notify(`Synchronised live GitHub repository ${data.repository.fullName}.`)
        return true
      } catch (err) {
        state.connectionStatus = 'Synchronisation Failed'
        state.syncError = err?.message || 'Failed to synchronise repository.'
        if (err?.status === 401) {
          this.accountConnected = false
          this.accountUser = null
        }
        return false
      }
    },

    loadDemoRepository() {
      const projectStore = useProjectStore()
      const state = this.ensureProjectState()
      const demo = createDemoGithubData()
      state.isDemoData = true
      state.repository = demo.repository
      state.contributors = demo.contributors
      state.commits = demo.commits
      state.fileChanges = demo.fileChanges
      state.pullRequests = demo.pullRequests
      state.reviews = demo.reviews
      state.lastSyncedAt = demo.syncedAt
      state.syncError = ''
      state.connectionStatus = 'Connected'
      state.memberAliases = {
        You: 'you-dev',
        Amelia: 'amelia-t',
        Marcus: 'marcus-l',
        Sarah: 'sarah-k'
      }
      state.tabSummary = null
      state.aiMessages = []
      state.aiObservations = []
      state.weeklyReport = null
      state.webhookLogs = [{
        id: `demo-init-${Date.now()}`,
        eventType: 'sync',
        summary: 'Loaded clearly labelled Demo Mode sample repository.',
        timestamp: new Date().toISOString()
      }]
      projectStore.notify('Demo Mode GitHub repository loaded (sample data).')
    },

    disconnectRepository() {
      const pid = this.activeProjectId
      this.byProject[pid] = createProjectGithubState()
      useProjectStore().notify('Repository disconnected from this project.')
    },

    async addUploadedLink(url) {
      const clean = String(url || '').trim()
      if (!clean) return false
      const state = this.ensureProjectState()
      if (!state.uploadedLinks.includes(clean)) {
        state.uploadedLinks.unshift(clean)
      }
      if (!this.accountConnected) {
        await this.checkAccountStatus()
      }
      return this.linkAndSyncRepository(clean)
    },

    removeUploadedLink(url) {
      const state = this.ensureProjectState()
      state.uploadedLinks = state.uploadedLinks.filter(u => u !== url)
      if (state.repository && (state.repository.htmlUrl === url || state.repository.fullName === url)) {
        state.repository = null
        state.commits = []
        state.fileChanges = []
        state.pullRequests = []
        state.reviews = []
        state.contributors = []
        state.connectionStatus = 'Disconnected'
      }
    },

    setMemberAlias(memberName, githubUsername) {
      const state = this.ensureProjectState()
      const clean = String(githubUsername || '').trim()
      if (!clean) {
        delete state.memberAliases[memberName]
      } else {
        state.memberAliases[memberName] = clean
      }
    },

    linkTaskManually(taskId, { commitSha = '', prNumber = '', branch = '' }) {
      const state = this.ensureProjectState()
      const current = state.manualTaskLinks[taskId] || { commitShas: [], prNumbers: [], branches: [] }
      if (commitSha && !current.commitShas.includes(commitSha)) current.commitShas.push(commitSha)
      if (prNumber && !current.prNumbers.includes(Number(prNumber))) current.prNumbers.push(Number(prNumber))
      if (branch && !current.branches.includes(branch)) current.branches.push(branch)
      state.manualTaskLinks[taskId] = current
      useProjectStore().notify('Linked GitHub activity to task.')
    },

    clearManualTaskLink(taskId) {
      const state = this.ensureProjectState()
      delete state.manualTaskLinks[taskId]
    },

    applyNormalizedWebhook(normalized, deliveryId = '') {
      const state = this.ensureProjectState()
      const existingShas = new Set(state.commits.map(c => c.sha))

      let addedWebhookCommits = 0
      for (const c of normalized.commits || []) {
        if (!existingShas.has(c.sha)) {
          state.commits.unshift(c)
          existingShas.add(c.sha)
          addedWebhookCommits += 1
          const login = String(c.authorUsername || '').trim().toLowerCase()
          const matchedContrib = login
            ? (state.contributors || []).find(item => String(item?.username || '').trim().toLowerCase() === login)
            : null
          if (matchedContrib) {
            matchedContrib.contributions = Number(matchedContrib.contributions || 0) + 1
          }
        }
      }
      if (addedWebhookCommits && state.repository) {
        const baseTotal = Math.max(
          Number(state.repository.totalCommits || 0),
          state.commits.length - addedWebhookCommits
        )
        state.repository.totalCommits = baseTotal + addedWebhookCommits
      }

      for (const fc of normalized.fileChanges || []) {
        const dup = state.fileChanges.some(x => x.commitSha === fc.commitSha && x.filePath === fc.filePath)
        if (!dup) state.fileChanges.unshift(fc)
      }

      for (const pr of normalized.pullRequests || []) {
        const idx = state.pullRequests.findIndex(x => Number(x.number) === Number(pr.number))
        if (idx === -1) state.pullRequests.unshift(pr)
        else state.pullRequests[idx] = { ...state.pullRequests[idx], ...pr }
      }

      for (const r of normalized.reviews || []) {
        const dup = state.reviews.some(x => x.id === r.id)
        if (!dup) state.reviews.unshift(r)
      }

      state.lastSyncedAt = new Date().toISOString()
      state.tabSummary = null
      state.webhookLogs.unshift({
        id: deliveryId || `wh-${Date.now()}`,
        eventType: normalized.eventType || 'push',
        summary: normalized.commits?.[0]?.message || normalized.pullRequests?.[0]?.title || 'Webhook event applied',
        timestamp: new Date().toISOString()
      })
      state.webhookLogs = state.webhookLogs.slice(0, 15)
    },

    async simulateDemoWebhookCommit() {
      const state = this.ensureProjectState()
      if (!state.repository) return false
      const { eventType, deliveryId, payload } = createDemoPushWebhookPayload(state.repository.fullName)
      try {
        const res = await sendGithubWebhookEvent(eventType, payload, deliveryId)
        if (res?.status === 'processed' && res?.normalized) {
          this.applyNormalizedWebhook(res.normalized, deliveryId)
          useProjectStore().notify('Webhook received: new commit pushed to GitHub.')
          return true
        }
      } catch {
        // Fallback if server middleware isn't running (e.g., static build preview)
        const c = payload.commits[0]
        this.applyNormalizedWebhook({
          eventType: 'push',
          commits: [{
            sha: c.id,
            message: c.message,
            author: c.author.name,
            authorUsername: c.author.username,
            date: c.timestamp,
            filesChanged: 2,
            additions: c.additions,
            deletions: c.deletions,
            files: [...c.added, ...c.modified],
            branch: payload.ref.replace('refs/heads/', ''),
            url: c.url
          }],
          fileChanges: [
            ...c.added.map(f => ({ commitSha: c.id, filePath: f, changeType: 'added', additions: 50, deletions: 0, authorUsername: c.author.username, authorName: c.author.name, date: c.timestamp })),
            ...c.modified.map(f => ({ commitSha: c.id, filePath: f, changeType: 'modified', additions: 28, deletions: 9, authorUsername: c.author.username, authorName: c.author.name, date: c.timestamp }))
          ],
          pullRequests: [],
          reviews: []
        }, deliveryId)
        useProjectStore().notify('Demo webhook event recorded.')
        return true
      }
      return false
    },

    buildAiContextSnapshot() {
      const state = this.ensureProjectState()
      return {
        repository: state.repository,
        overview: this.overviewStats,
        memberStats: this.memberStats,
        modules: this.moduleRecords,
        files: this.fileRecords.slice(0, 30).map(f => ({
          filePath: f.filePath,
          module: f.module,
          contributors: f.contributors.map(c => c.memberName),
          latestDate: f.latestDate,
          commitCount: f.commitCount
        })),
        recentCommits: state.commits.slice(0, 15).map(c => ({
          sha: c.sha.slice(0, 7),
          message: c.message,
          author: c.author,
          authorUsername: c.authorUsername,
          branch: c.branch,
          date: c.date,
          files: c.files
        })),
        pullRequests: state.pullRequests,
        reviews: state.reviews,
        taskLinks: this.taskLinks.map(l => ({
          taskCode: l.taskCode,
          title: l.task.title,
          owner: l.task.owner,
          status: l.task.status,
          due: l.task.due,
          hasGithubEvidence: l.hasEvidence,
          branches: l.branches,
          prStatus: l.latestPrStatus,
          lastActivityAt: l.lastActivityAt
        }))
      }
    },

    async summarizeGithubTab() {
      const projectStore = useProjectStore()
      const state = this.ensureProjectState()
      if (!state.repository || this.summaryLoading) return

      this.summaryLoading = true
      this.summaryError = ''
      try {
        const res = await requestGithubInsights({
          question: 'Provide a concise executive AI summary of everything shown in this GitHub tab: repository activity, top contributors and modules worked on, pull request and code review status, linked task progress, and any workload or attention suggestions.',
          githubContext: this.buildAiContextSnapshot(),
          tasks: projectStore.projectTasks,
          members: projectStore.members,
          projectName: projectStore.project?.name || 'Project',
          today: projectStore.today,
          isDemoData: state.isDemoData
        })
        state.tabSummary = {
          text: res.reply,
          observations: Array.isArray(res.observations) ? res.observations : [],
          generatedAt: new Date().toISOString(),
          isDemoData: state.isDemoData
        }
        if (res.observations?.length) {
          state.aiObservations = res.observations
        }
      } catch (err) {
        this.summaryError = err?.message || 'Could not generate AI summary for this GitHub tab.'
      } finally {
        this.summaryLoading = false
      }
    },

    async askGithubAssistant(question) {
      const projectStore = useProjectStore()
      const state = this.ensureProjectState()
      const trimmed = String(question || '').trim()
      if (!trimmed || this.aiLoading) return

      state.aiMessages.push({ id: `u-${Date.now()}`, role: 'user', text: trimmed })
      this.aiLoading = true
      this.aiError = ''
      try {
        const res = await requestGithubInsights({
          question: trimmed,
          githubContext: this.buildAiContextSnapshot(),
          tasks: projectStore.projectTasks,
          members: projectStore.members,
          projectName: projectStore.project?.name || 'Project',
          today: projectStore.today,
          isDemoData: state.isDemoData
        })
        state.aiMessages.push({ id: `a-${Date.now()}`, role: 'assistant', text: res.reply })
        if (res.observations?.length) {
          state.aiObservations = res.observations
        }
      } catch (err) {
        this.aiError = err?.message || 'Could not generate AI insights right now.'
      } finally {
        this.aiLoading = false
      }
    },

    async generateWeeklyReport() {
      const projectStore = useProjectStore()
      const state = this.ensureProjectState()
      if (!state.repository || this.reportLoading) return

      this.reportLoading = true
      this.reportError = ''
      const teamOverview = {
        ...this.overviewStats,
        mostActiveModules: this.moduleRecords.slice(0, 4).map(m => `${m.module} (${m.commitCount} file changes)`),
        isDemoData: state.isDemoData
      }
      const individualOverview = this.memberStats.map(m => ({
        memberName: m.memberName,
        githubUsername: m.githubUsername || 'Not linked',
        assignedTasks: m.assignedTasks,
        completedTasks: m.completedTasks,
        commits: m.commits,
        filesModified: m.filesModified,
        pullRequests: m.pullRequests,
        reviews: m.reviews,
        nonCodingTasks: m.nonCodingTasks
      }))

      try {
        const aiAnalysis = await requestWeeklyGithubReport({
          githubContext: this.buildAiContextSnapshot(),
          tasks: projectStore.projectTasks,
          members: individualOverview,
          projectName: projectStore.project?.name || 'Project',
          today: projectStore.today,
          isDemoData: state.isDemoData
        })
        state.weeklyReport = {
          generatedAt: new Date().toISOString(),
          isDemoData: state.isDemoData,
          repositoryName: state.repository.fullName,
          teamOverview,
          individualOverview,
          aiAnalysis
        }
      } catch (err) {
        this.reportError = err?.message || 'Could not generate AI weekly report.'
        // Provide factual deterministic overview while clearly noting AI section failed
        state.weeklyReport = {
          generatedAt: new Date().toISOString(),
          isDemoData: state.isDemoData,
          repositoryName: state.repository.fullName,
          teamOverview,
          individualOverview,
          aiAnalysis: null
        }
      } finally {
        this.reportLoading = false
      }
    },
    resetForSession() {
      _statusCheckedAt = 0
      _inFlightStatus = null
      this.accountConnected = false
      this.accountUser = null
      this.accountError = ''
      this.accessibleRepos = []
      this.summaryError = ''
      this.aiError = ''
      this.reportError = ''
      this.byProject = {}
    }
  }
})
