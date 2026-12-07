import { defineStore } from 'pinia'
import { useProjectStore } from './project.js'
import { useAuthStore } from './auth.js'
import {
  fetchGoogleStatus,
  disconnectGoogleAccount,
  fetchAccessibleGoogleDocs,
  syncGoogleDocument,
  getGoogleOAuthStartUrl
} from '../services/gdocs.js'
import { requestDocsInsights, requestWeeklyDocsReport } from '../services/ilmuService.js'
import {
  STANDARD_SECTIONS,
  diffSnapshots,
  aggregateSectionContributions,
  buildDocsMemberStats,
  linkDocsToTasks,
  computeGdocsCompletionPercent
} from './gdocsAnalytics.js'
import { createDemoGdocsData } from './gdocsDemo.js'

const STATUS_TTL_MS = 60_000
let _statusCheckedAt = 0
let _inFlightStatus = null

function createProjectDocsState() {
  return {
    connectionStatus: 'Disconnected', // Connected | Synchronising | Synchronisation Failed | Disconnected
    isDemoData: false,
    uploadedLinks: [],
    documents: [],
    revisions: [],
    customSections: [],
    memberAliases: {},
    manualRevisionEditors: {}, // { [`${documentId}:${revisionId}`]: memberName }
    manualTaskLinks: {}, // { [taskId]: { documentId, sectionName, verified } }
    lastSyncedAt: '',
    syncError: '',
    tabSummary: null,
    aiMessages: [],
    aiObservations: [],
    weeklyReport: null
  }
}

export const useGdocsStore = defineStore('gdocs', {
  state: () => ({
    oauthConfigured: false,
    accountConnected: false,
    accountUser: null,
    accountError: '',
    loadingStatus: false,
    loadingFiles: false,
    accessibleFiles: [],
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
      if (!state.byProject[pid]) state.byProject[pid] = createProjectDocsState()
      return state.byProject[pid]
    },
    allSections() {
      return [...new Set([...STANDARD_SECTIONS, ...(this.current.customSections || [])])]
    },
    resolvedMemberAliases(state) {
      const projectStore = useProjectStore()
      const auth = useAuthStore()
      const aliases = { ...(this.current.memberAliases || {}) }
      const oauthEmail = String(state.accountUser?.email || '').trim()
      const authEmail = String(auth.user?.email || '').trim()
      const authUid = String(auth.user?.id || '').trim()
      const authName = String(auth.displayName || '').trim().toLowerCase()
      const selfMember = (projectStore.members || []).find((m) =>
        (authUid && String(m.id || '') === authUid) ||
        (authEmail && String(m.email || '').trim().toLowerCase() === authEmail.toLowerCase()) ||
        (authName && String(m.name || '').trim().toLowerCase() === authName)
      )
      if (selfMember && !aliases[selfMember.name] && (oauthEmail || authEmail)) {
        aliases[selfMember.name] = oauthEmail || authEmail
      }
      return aliases
    },
    sectionContributions() {
      const projectStore = useProjectStore()
      return aggregateSectionContributions(
        this.current.revisions,
        projectStore.members,
        this.resolvedMemberAliases
      )
    },
    memberStats() {
      const projectStore = useProjectStore()
      return buildDocsMemberStats(
        projectStore.members,
        this.current.documents,
        this.current.revisions,
        this.sectionContributions,
        projectStore.projectTasks,
        this.resolvedMemberAliases
      )
    },
    taskLinks() {
      const projectStore = useProjectStore()
      return linkDocsToTasks(
        projectStore.projectTasks,
        this.current.documents,
        this.current.revisions,
        this.current.manualTaskLinks
      )
    },
    taskEvidenceById() {
      return Object.fromEntries(this.taskLinks.map(l => [l.taskId, l]))
    },
    overviewStats() {
      const projectStore = useProjectStore()
      const collaborators = new Set()
      for (const d of this.current.documents) {
        for (const c of d.collaborators || []) collaborators.add(c.email || c.name)
      }
      const pendingWriting = projectStore.projectTasks.filter(t =>
        t.status !== 'Done' && /\b(write|report|review|literature|proposal|doc|outline|rubric|draft)\b/i.test(t.title || '')
      ).length
      const sectionsChanged = this.sectionContributions.filter(s => s.sectionName !== 'Section not identified').length
      return {
        totalDocuments: this.current.documents.length,
        totalCollaborators: Math.max(collaborators.size, this.memberStats.filter(m => m.revisionCount > 0).length),
        totalRevisions: this.current.revisions.length,
        recentActivities: this.current.revisions.slice(0, 7).length,
        sectionsChanged,
        pendingWritingTasks: pendingWriting
      }
    },
    timelineSeries() {
      const byDay = new Map()
      for (const r of this.current.revisions) {
        const day = String(r.modifiedAt || '').slice(0, 10)
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue
        if (!byDay.has(day)) byDay.set(day, { date: day, revisions: 0 })
        byDay.get(day).revisions += 1
      }
      return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date))
    },
    completionPercent() {
      return computeGdocsCompletionPercent({
        documents: this.current.documents,
        uploadedLinks: this.current.uploadedLinks,
        sectionContributions: this.sectionContributions,
        taskLinks: this.taskLinks
      })
    }
  },
  actions: {
    ensureProjectState(projectId = this.activeProjectId) {
      if (!this.byProject[projectId]) this.byProject[projectId] = createProjectDocsState()
      return this.byProject[projectId]
    },

    async checkAccountStatus(force = false) {
      if (!force && _statusCheckedAt && Date.now() - _statusCheckedAt < STATUS_TTL_MS) {
        return
      }
      if (_inFlightStatus && !force) return _inFlightStatus
      this.loadingStatus = true
      this.accountError = ''
      const run = (async () => {
        try {
          const res = await fetchGoogleStatus()
          this.oauthConfigured = Boolean(res.oauthConfigured)
          this.accountConnected = Boolean(res.connected)
          this.accountUser = res.user || null
          _statusCheckedAt = Date.now()
          if (this.accountConnected && !this.accessibleFiles.length) {
            await this.loadAccessibleFiles()
          }
        } catch (err) {
          this.accountError = err?.message || 'Could not check Google connection status.'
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
        this.accountError = 'Google OAuth credentials (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) are not configured on the server. Use Demo Mode below to explore Google Docs tracking.'
        return false
      }
      window.location.href = getGoogleOAuthStartUrl()
      return true
    },

    async disconnectAccount() {
      try {
        await disconnectGoogleAccount()
      } catch {
        // Ignore network errors
      }
      this.accountConnected = false
      this.accountUser = null
      this.accessibleFiles = []
      useProjectStore().notify('Google account disconnected.')
    },

    async loadAccessibleFiles() {
      if (!this.accountConnected) return
      this.loadingFiles = true
      try {
        const res = await fetchAccessibleGoogleDocs()
        this.accessibleFiles = res.files || []
      } catch (err) {
        this.accountError = err?.message || 'Could not load Google Drive documents.'
      } finally {
        this.loadingFiles = false
      }
    },

    async linkAndSyncDocument(docUrlOrId) {
      const projectStore = useProjectStore()
      const state = this.ensureProjectState()
      state.connectionStatus = 'Synchronising'
      state.syncError = ''
      try {
        const data = await syncGoogleDocument(docUrlOrId)
        state.isDemoData = false
        const doc = data.document
        const existingIdx = state.documents.findIndex(d => d.documentId === doc.documentId)
        const prevText = existingIdx !== -1 ? state.documents[existingIdx].contentText : ''

        if (existingIdx === -1) state.documents.push(doc)
        else state.documents[existingIdx] = doc

        const snapshotDiff = prevText && doc.contentText
          ? diffSnapshots(prevText, doc.contentText, state.customSections)
          : { changes: [], counts: { added: 0, deleted: 0, modified: 0 } }

        const existingRevIds = new Set(state.revisions.map(r => `${r.documentId}:${r.revisionId}`))
        for (const r of data.revisions || []) {
          const key = `${r.documentId}:${r.revisionId}`
          if (!existingRevIds.has(key)) {
            const manualEditor = state.manualRevisionEditors?.[key]
            state.revisions.unshift({
              ...r,
              editorName: manualEditor || r.editorName || 'Unknown Editor',
              editorAttributedManually: Boolean(manualEditor && manualEditor !== 'Unknown Editor'),
              documentTitle: doc.title,
              sectionName: snapshotDiff.changes[0]?.sectionName || 'Section not identified',
              changeType: snapshotDiff.changes[0]?.type || 'modified',
              summary: snapshotDiff.changes.length
                ? `Snapshot comparison detected ${snapshotDiff.counts.added} added, ${snapshotDiff.counts.modified} modified, ${snapshotDiff.counts.deleted} deleted.`
                : 'Revision recorded by Google Drive.',
              changes: snapshotDiff.changes.slice(0, 6)
            })
            existingRevIds.add(key)
          }
        }

        state.lastSyncedAt = data.syncedAt || new Date().toISOString()
        state.connectionStatus = 'Connected'
        state.tabSummary = null
        if (doc.url && !state.uploadedLinks.includes(doc.url)) {
          state.uploadedLinks.unshift(doc.url)
        }
        projectStore.notify(`Linked and synchronised "${doc.title}".`)
        return true
      } catch (err) {
        state.connectionStatus = 'Synchronisation Failed'
        state.syncError = err?.message || 'Failed to synchronise Google Docs document.'
        return false
      }
    },

    unlinkDocument(documentId) {
      const state = this.ensureProjectState()
      state.documents = state.documents.filter(d => d.documentId !== documentId)
      state.revisions = state.revisions.filter(r => r.documentId !== documentId)
      if (!state.documents.length) state.connectionStatus = 'Disconnected'
      useProjectStore().notify('Document unlinked from this project.')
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
      if (!this.accountConnected) {
        useProjectStore().notify('Google Docs link saved. Connect your Google Account in Google Docs details to sync live revisions.')
        return false
      }
      return this.linkAndSyncDocument(clean)
    },

    removeUploadedLink(url) {
      const state = this.ensureProjectState()
      state.uploadedLinks = state.uploadedLinks.filter(u => u !== url)
      const matching = state.documents.find(d => d.url === url || d.documentId === url)
      if (matching) {
        this.unlinkDocument(matching.documentId)
      }
    },

    loadDemoDocuments() {
      const state = this.ensureProjectState()
      const demo = createDemoGdocsData()
      state.isDemoData = true
      state.documents = demo.documents
      state.revisions = demo.revisions
      state.lastSyncedAt = demo.syncedAt
      state.syncError = ''
      state.connectionStatus = 'Connected'
      state.memberAliases = {
        You: 'you@student.utm.my',
        Amelia: 'amelia@student.utm.my',
        Marcus: 'marcus@student.utm.my',
        Sarah: 'sarah@student.utm.my'
      }
      state.tabSummary = null
      state.aiMessages = []
      state.aiObservations = []
      state.weeklyReport = null
      useProjectStore().notify('Demo Mode Google Docs loaded (sample data).')
    },

    simulateDemoDocEdit() {
      const state = this.ensureProjectState()
      if (!state.documents.length) return
      const doc = state.documents[0]
      const prevText = doc.contentText || ''
      const nextText = `${prevText}\n# Conclusion\nAutomated classroom lighting and solar scheduling can cut campus energy waste by 18%.`
      doc.contentText = nextText
      doc.modifiedAt = new Date().toISOString()
      const diff = diffSnapshots(prevText, nextText, state.customSections)
      state.revisions.unshift({
        revisionId: `rev-${Date.now().toString().slice(-4)}`,
        documentId: doc.documentId,
        documentTitle: doc.title,
        editorName: 'Amelia',
        editorEmail: 'amelia@student.utm.my',
        modifiedAt: doc.modifiedAt,
        sectionName: 'Conclusion',
        changeType: 'added',
        summary: 'Added Conclusion findings on campus energy savings.',
        changes: diff.changes
      })
      state.lastSyncedAt = doc.modifiedAt
      state.tabSummary = null
      useProjectStore().notify('Simulated new Google Docs edit in Conclusion.')
    },

    addCustomSection(name) {
      const clean = String(name || '').trim()
      if (!clean) return
      const state = this.ensureProjectState()
      if (!state.customSections.includes(clean)) {
        state.customSections.push(clean)
      }
    },

    linkTaskToDoc(taskId, { documentId = '', sectionName = '', verified = false }) {
      const state = this.ensureProjectState()
      state.manualTaskLinks[taskId] = { documentId, sectionName, verified }
      useProjectStore().notify('Updated task Google Docs link.')
    },

    assignRevisionEditor(documentId, revisionId, memberName) {
      const state = this.ensureProjectState()
      const projectStore = useProjectStore()
      const clean = String(memberName || '').trim() || 'Unknown Editor'
      const key = `${documentId}:${revisionId}`
      if (clean === 'Unknown Editor') {
        delete state.manualRevisionEditors[key]
      } else {
        state.manualRevisionEditors[key] = clean
      }
      const member = projectStore.members.find(m => m.name === clean)
      const rev = state.revisions.find(r => r.documentId === documentId && r.revisionId === revisionId)
      if (rev) {
        rev.editorName = clean
        rev.editorAttributedManually = clean !== 'Unknown Editor'
        if (member?.email) rev.editorEmail = member.email
      }
      state.tabSummary = null
      projectStore.notify(clean === 'Unknown Editor' ? 'Reset revision editor to Unknown Editor.' : `Assigned revision to ${clean}.`)
    },

    buildAiContextSnapshot() {
      const state = this.ensureProjectState()
      return {
        documents: state.documents.map(d => ({
          documentId: d.documentId,
          title: d.title,
          ownerName: d.ownerName,
          modifiedAt: d.modifiedAt,
          collaborators: d.collaborators
        })),
        overview: this.overviewStats,
        memberStats: this.memberStats,
        sections: this.sectionContributions,
        recentRevisions: state.revisions.slice(0, 15).map(r => ({
          revisionId: r.revisionId,
          documentTitle: r.documentTitle,
          editorName: r.editorName,
          sectionName: r.sectionName,
          changeType: r.changeType,
          modifiedAt: r.modifiedAt,
          summary: r.summary
        })),
        taskLinks: this.taskLinks.map(l => ({
          taskTitle: l.task.title,
          owner: l.task.owner,
          status: l.task.status,
          due: l.task.due,
          linkedDocument: l.documentTitle,
          sectionName: l.sectionName,
          revisionsCount: l.revisions.length,
          verified: l.verified
        }))
      }
    },

    async summarizeDocsTab() {
      const projectStore = useProjectStore()
      const state = this.ensureProjectState()
      if (!state.documents.length || this.summaryLoading) return

      this.summaryLoading = true
      this.summaryError = ''
      try {
        const res = await requestDocsInsights({
          question: 'Provide a concise executive AI summary of everything shown in this Google Docs tab: linked documents, collaborator revision activity, sections with recorded changes vs sections without changes, and writing tasks needing attention.',
          docsContext: this.buildAiContextSnapshot(),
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
        this.summaryError = err?.message || 'Could not generate AI summary for this Google Docs tab.'
      } finally {
        this.summaryLoading = false
      }
    },

    async askDocsAssistant(question) {
      const projectStore = useProjectStore()
      const state = this.ensureProjectState()
      const trimmed = String(question || '').trim()
      if (!trimmed || this.aiLoading) return

      state.aiMessages.push({ id: `u-${Date.now()}`, role: 'user', text: trimmed })
      this.aiLoading = true
      this.aiError = ''
      try {
        const res = await requestDocsInsights({
          question: trimmed,
          docsContext: this.buildAiContextSnapshot(),
          tasks: projectStore.projectTasks,
          members: projectStore.members,
          projectName: projectStore.project?.name || 'Project',
          today: projectStore.today,
          isDemoData: state.isDemoData
        })
        state.aiMessages.push({ id: `a-${Date.now()}`, role: 'assistant', text: res.reply })
        if (res.observations?.length) state.aiObservations = res.observations
      } catch (err) {
        this.aiError = err?.message || 'Could not generate AI documentation insights.'
      } finally {
        this.aiLoading = false
      }
    },

    async generateWeeklyReport() {
      const projectStore = useProjectStore()
      const state = this.ensureProjectState()
      if (!state.documents.length || this.reportLoading) return

      this.reportLoading = true
      this.reportError = ''
      const teamOverview = {
        ...this.overviewStats,
        sectionsChangedList: this.sectionContributions.map(s => `${s.sectionName} (${s.contributors.length} contributor(s))`),
        isDemoData: state.isDemoData
      }
      const individualOverview = this.memberStats

      try {
        const aiAnalysis = await requestWeeklyDocsReport({
          docsContext: this.buildAiContextSnapshot(),
          tasks: projectStore.projectTasks,
          members: individualOverview,
          projectName: projectStore.project?.name || 'Project',
          today: projectStore.today,
          isDemoData: state.isDemoData
        })
        state.weeklyReport = {
          generatedAt: new Date().toISOString(),
          isDemoData: state.isDemoData,
          teamOverview,
          individualOverview,
          aiAnalysis
        }
      } catch (err) {
        this.reportError = err?.message || 'Could not generate AI documentation report.'
        state.weeklyReport = {
          generatedAt: new Date().toISOString(),
          isDemoData: state.isDemoData,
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
      this.accessibleFiles = []
      this.summaryError = ''
      this.aiError = ''
      this.reportError = ''
      this.byProject = {}
    }
  }
})
