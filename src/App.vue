<script setup>
import { formatTimestamp } from './utils/dateTime.js'
import { getInitials } from './utils/getInitials.js'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch, watchEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-vue-next'
import { endDemoSession } from './stores/demoSession'
import { isDemoMode } from './services/supabase'
import { useProjectStore } from './stores/project'
import { useCalendarStore } from './stores/calendar'
import { useAvailabilityStore } from './stores/availability'
import { useMeetingsStore } from './stores/meetings'
import { useGithubStore } from './stores/github'
import { useGdocsStore } from './stores/gdocs'
import { useAskSyncyStore } from './stores/askSyncy'
import { useAuthStore } from './stores/auth'
import { useThemeStore } from './stores/theme'
import { useProductivityPreferencesStore } from './stores/productivityPreferences'
import { getWorkspacePermissions, isWorkspacePendingStatus } from './stores/workspacePermissions'
import { renderMarkdown } from './utils/markdown'
import Icon from './components/Icon.vue'
import ConfirmModal from './components/ConfirmModal.vue'
import Otter from './components/Otter.vue'
import SynkitaLogo from './components/SynkitaLogo.vue'
import ProjectSwitcher from './components/ProjectSwitcher.vue'
import AppSelect from './components/AppSelect.vue'

const SIDEBAR_DEFAULT = 240
const SIDEBAR_MIN = 200
const SIDEBAR_MAX = 320
const SIDEBAR_COLLAPSED = 68
const WIDTH_STORAGE_KEY = 'synkita:sidebar-width'
const COLLAPSED_STORAGE_KEY = 'synkita:sidebar-collapsed'

const calendar = useCalendarStore()
const availabilityStore = useAvailabilityStore()
const meetingsStore = useMeetingsStore()
const themeStore = useThemeStore()
const productivityPrefsStore = useProductivityPreferencesStore()
const githubStore = useGithubStore()
const gdocsStore = useGdocsStore()
const askSyncy = useAskSyncyStore()

const syncyChatInput = ref('')
const syncyChatScroll = ref(null)
const syncyMessages = computed(() => askSyncy.messagesFor(store.selected))
const syncyAuditLogs = computed(() => askSyncy.auditLogsFor(store.selected))
const showActionAudit = ref(false)
const actionExecutingId = computed(() => askSyncy.actionExecutingId)
const syncyLoading = computed(() => askSyncy.loading)
const syncyError = computed(() => askSyncy.error)
const lastSyncyText = computed(() => askSyncy.lastUserMessage)

const starterPrompts = {
  intelligence: [
    'Give me a complete project overview.',
    'What tasks are overdue?',
    'Are we on track?',
    'Who contributes the most?'
  ],
  distribution: [
    'Distribute tasks among our team members.',
    'Balance everyone\'s workload.',
    'Recommend how to divide the remaining work.'
  ]
}

function pipelineBadgeLabel(pipeline) {
  if (pipeline === 'rag') return 'RAG · Live Data'
  if (pipeline === 'task_distribution') return 'AI Task Distribution'
  if (pipeline === 'action_management') return 'Project Action'
  if (pipeline === 'general') return 'General Chat'
  if (pipeline === 'clarification') return 'Clarify'
  return ''
}

async function scrollSyncyChat() {
  await nextTick()
  if (syncyChatScroll.value) syncyChatScroll.value.scrollTop = syncyChatScroll.value.scrollHeight
}

const isDistributionPage = computed(() => route.path === '/distribution' && store.distributionStage === 'analysis')
const showSyncyPoke = computed(() => isDistributionPage.value && !store.assistantOpen)

const syncyPopoverEl = ref(null)
const syncyPos = ref({ x: null, y: null })
const syncySize = ref({ width: null, height: null })
const syncyDragging = ref(false)
const syncyResizing = ref(false)
let syncyDragMeta = null
let syncyResizeMeta = null

const syncyPopoverStyle = computed(() => {
  const style = {}
  if (syncyPos.value.x !== null && syncyPos.value.y !== null) {
    style.left = `${syncyPos.value.x}px`
    style.top = `${syncyPos.value.y}px`
    style.right = 'auto'
    style.bottom = 'auto'
  }
  if (syncySize.value.width !== null && syncySize.value.height !== null) {
    style.width = `${syncySize.value.width}px`
    style.height = `${syncySize.value.height}px`
    style.maxHeight = 'none'
  }
  return style
})

function onSyncyDragMove(event) {
  if (!syncyDragMeta) return
  const maxX = Math.max(8, window.innerWidth - syncyDragMeta.width - 8)
  const maxY = Math.max(8, window.innerHeight - syncyDragMeta.height - 8)
  syncyPos.value = {
    x: Math.min(maxX, Math.max(8, Math.round(event.clientX - syncyDragMeta.offsetX))),
    y: Math.min(maxY, Math.max(8, Math.round(event.clientY - syncyDragMeta.offsetY)))
  }
}

function stopSyncyDrag() {
  syncyDragging.value = false
  syncyDragMeta = null
  window.removeEventListener('pointermove', onSyncyDragMove)
  window.removeEventListener('pointerup', stopSyncyDrag)
  window.removeEventListener('pointercancel', stopSyncyDrag)
}

function onSyncyResizeMove(event) {
  if (!syncyResizeMeta) return
  const MIN_W = 300
  const MIN_H = 320
  const dx = event.clientX - syncyResizeMeta.startX
  const dy = event.clientY - syncyResizeMeta.startY
  if (syncyResizeMeta.corner === 'se') {
    const maxW = Math.max(MIN_W, window.innerWidth - syncyResizeMeta.left - 8)
    const maxH = Math.max(MIN_H, window.innerHeight - syncyResizeMeta.top - 8)
    syncyPos.value = { x: syncyResizeMeta.left, y: syncyResizeMeta.top }
    syncySize.value = {
      width: Math.min(maxW, Math.max(MIN_W, Math.round(syncyResizeMeta.width + dx))),
      height: Math.min(maxH, Math.max(MIN_H, Math.round(syncyResizeMeta.height + dy)))
    }
  } else {
    const maxLeft = syncyResizeMeta.right - MIN_W
    const maxTop = syncyResizeMeta.bottom - MIN_H
    const nextLeft = Math.min(maxLeft, Math.max(8, Math.round(syncyResizeMeta.left + dx)))
    const nextTop = Math.min(maxTop, Math.max(8, Math.round(syncyResizeMeta.top + dy)))
    syncyPos.value = { x: nextLeft, y: nextTop }
    syncySize.value = {
      width: Math.round(syncyResizeMeta.right - nextLeft),
      height: Math.round(syncyResizeMeta.bottom - nextTop)
    }
  }
}

function stopSyncyResize() {
  syncyResizing.value = false
  syncyResizeMeta = null
  window.removeEventListener('pointermove', onSyncyResizeMove)
  window.removeEventListener('pointerup', stopSyncyResize)
  window.removeEventListener('pointercancel', stopSyncyResize)
}

const viewportWidth = ref(typeof window !== 'undefined' ? window.innerWidth : 1440)
const isMobileViewport = computed(() => viewportWidth.value <= 767)
const isTabletViewport = computed(() => viewportWidth.value >= 768 && viewportWidth.value <= 1023)

function startSyncyResize(corner, event) {
  if (isMobileViewport.value) return
  if (event.button !== 0 && event.pointerType === 'mouse') return
  const el = syncyPopoverEl.value
  if (!el) return
  event.stopPropagation()
  const rect = el.getBoundingClientRect()
  syncyResizeMeta = {
    corner,
    startX: event.clientX,
    startY: event.clientY,
    left: Math.round(rect.left),
    top: Math.round(rect.top),
    right: Math.round(rect.right),
    bottom: Math.round(rect.bottom),
    width: Math.round(rect.width),
    height: Math.round(rect.height)
  }
  syncyResizing.value = true
  window.addEventListener('pointermove', onSyncyResizeMove)
  window.addEventListener('pointerup', stopSyncyResize)
  window.addEventListener('pointercancel', stopSyncyResize)
}

function startSyncyDrag(event) {
  if (isMobileViewport.value) return
  if (event.button !== 0 && event.pointerType === 'mouse') return
  if (event.target.closest('button')) return
  const el = syncyPopoverEl.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  syncyDragMeta = {
    offsetX: event.clientX - rect.left,
    offsetY: event.clientY - rect.top,
    width: rect.width,
    height: rect.height
  }
  syncyPos.value = { x: Math.round(rect.left), y: Math.round(rect.top) }
  syncyDragging.value = true
  window.addEventListener('pointermove', onSyncyDragMove)
  window.addEventListener('pointerup', stopSyncyDrag)
  window.addEventListener('pointercancel', stopSyncyDrag)
}

function openSyncyChat() {
  store.assistantOpen = !store.assistantOpen
  if (store.assistantOpen) {
    if (!syncyMessages.value.length) askSyncy.loadHistory(store.selected)
    askSyncy.loadActionAuditLogs(store.selected)
    scrollSyncyChat()
  }
}

async function confirmSyncyAction(msgId) {
  await askSyncy.executePendingAction({
    projectId: store.selected,
    msgId,
    projectStore: store,
    calendarStore: calendar,
    availabilityStore,
    meetingsStore,
    githubStore,
    gdocsStore
  })
}

async function cancelSyncyAction(msgId) {
  await askSyncy.cancelPendingAction({
    projectId: store.selected,
    msgId
  })
}

function startNewSyncyChat() {
  askSyncy.startNewConversation(store.selected)
}

async function sendSyncyMessage(textOverride) {
  const text = String(typeof textOverride === 'string' ? textOverride : syncyChatInput.value).trim()
  if (!text || syncyLoading.value) return
  if (typeof textOverride !== 'string') syncyChatInput.value = ''
  await scrollSyncyChat()
  await askSyncy.sendMessage({
    message: text,
    projectStore: store,
    calendarStore: calendar,
    availabilityStore,
    meetingsStore,
    githubStore,
    gdocsStore
  })
  await scrollSyncyChat()
}

async function confirmSyncyProposal(msgId) {
  await askSyncy.confirmProposal({
    projectId: store.selected,
    msgId,
    projectStore: store
  })
}

function discardSyncyProposal(msgId) {
  askSyncy.discardProposal({
    projectId: store.selected,
    msgId
  })
}

function loadSavedWidth() {
  try {
    const raw = Number(window.localStorage.getItem(WIDTH_STORAGE_KEY))
    if (Number.isFinite(raw) && raw >= SIDEBAR_MIN && raw <= SIDEBAR_MAX) return Math.round(raw)
  } catch {
    // Ignore storage unavailability
  }
  return SIDEBAR_DEFAULT
}

function loadSavedCollapsed() {
  try {
    return window.localStorage.getItem(COLLAPSED_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

const store = useProjectStore()
const auth = useAuthStore()
const route = useRoute()
const router = useRouter()

// Expose active workspace theme on <html> ONLY on workspace routes so
// teleported menus/modals/dialogs inherit dark-mode tokens while public
// Welcome & Sign-in pages always retain original Synkita branding.
watchEffect(() => {
  if (typeof document === 'undefined') return
  if (route.meta?.public) {
    delete document.documentElement.dataset.workspaceTheme
  } else {
    document.documentElement.dataset.workspaceTheme = themeStore.themeId
  }
})
onBeforeUnmount(() => {
  if (typeof document !== 'undefined') {
    delete document.documentElement.dataset.workspaceTheme
  }
})

const menu = ref(false)
const notifications = ref(false)
const profile = ref(false)
const workspaceModalOpen = ref(false)
const selectedWorkspaceId = ref('')
const workspaceInviteEmail = ref('')
const workspaceInviting = ref(false)
const workspaceActionBusy = ref(false)
const renamingWorkspace = ref(false)
const renameWorkspaceDraft = ref('')
const renameWorkspaceError = ref('')
const renameWorkspaceInputRef = ref(null)
const newWorkspaceName = ref('')

const joinedWorkspaces = computed(() => store.workspaceHierarchy)

// Track expanded/collapsed workspaces in sidebar (auto-expands workspace containing active project)
const expandedWorkspaceIds = ref({})
function isWorkspaceExpanded(ws) {
  if (!ws?.id) return false
  if (ws.id in expandedWorkspaceIds.value) return Boolean(expandedWorkspaceIds.value[ws.id])
  return ws.projectIds?.includes(store.selected) || ws.linkedProjectId === store.selected
}
function toggleWorkspaceExpand(wsId) {
  const ws = joinedWorkspaces.value.find((w) => w.id === wsId)
  const currentlyOpen = ws ? isWorkspaceExpanded(ws) : false
  expandedWorkspaceIds.value = { ...expandedWorkspaceIds.value, [wsId]: !currentlyOpen }
}

// Sidebar "TEAM WORKSPACE" list: collapsed shows the first 3 workspaces, but the
// workspace containing the active project is always promoted so it is never hidden.
const WORKSPACE_CAP = 3
const showAllWorkspaces = ref(false)
const orderedWorkspaces = computed(() => {
  const list = joinedWorkspaces.value
  if (showAllWorkspaces.value) return list
  const activeIdx = list.findIndex((w) => w.projectIds?.includes(store.selected) || w.linkedProjectId === store.selected)
  if (activeIdx > WORKSPACE_CAP - 1) {
    const active = list[activeIdx]
    return [active, ...list.slice(0, activeIdx), ...list.slice(activeIdx + 1)].slice(0, WORKSPACE_CAP)
  }
  return list.slice(0, WORKSPACE_CAP)
})
const hiddenWorkspaceCount = computed(() => Math.max(0, joinedWorkspaces.value.length - orderedWorkspaces.value.length))
const activeTeamWorkspace = computed(() => {
  const list = joinedWorkspaces.value
  return list.find((w) => w.id === selectedWorkspaceId.value) || list[0] || null
})
const activeWsPerms = computed(() =>
  getWorkspacePermissions(activeTeamWorkspace.value, auth.user, { isDemoMode })
)
const activeWsPendingLeaveRequests = computed(() =>
  activeTeamWorkspace.value ? store.pendingLeaveRequestsFor(activeTeamWorkspace.value.id) : []
)
const myPendingLeaveRequest = computed(() => {
  const uid = isDemoMode ? 'demo-member' : (auth.user?.id || '')
  return activeWsPendingLeaveRequests.value.find((r) => r.userId === uid) || null
})
const leaveRequestOpen = ref(false)
const leaveRequestReason = ref('')
const canSwitchActiveTeamProject = computed(() => {
  const pid = activeTeamWorkspace.value?.linkedProjectId
  return Boolean(pid && pid !== store.selected && store.projects.some((p) => p.id === pid))
})

const sidebarWidth = ref(loadSavedWidth())
const sidebarCollapsed = ref(loadSavedCollapsed())
const isResizing = ref(false)
const workspaceScroll = ref(null)
const topActionsEl = ref(null)

const tooltip = reactive({ visible: false, text: '', top: 0, left: 76 })

const showNewProject = computed(() => !route.meta.public)
const canDeleteProject = computed(() => store.projects.length > 1 && (!isDemoMode || !store.project?.demo))

const nav = [
  ['/dashboard', 'LayoutDashboard', 'Overview'],
  ['/distribution', 'ListTodo', 'Task distribution'],
  ['/meetings', 'CalendarDays', 'Schedule'],
  ['/budget', 'Wallet', 'Budget'],
  ['/assistant', 'Sparkles', 'Syncy assistant']
]

const pageTitle = computed(() => nav.find(([path]) => path === route.path)?.[2] || route.meta.title)
const accountName = computed(() => (auth.isSignedIn ? auth.displayName || auth.user?.email || 'Signed in' : store.displayName || 'Your workspace'))
const initials = computed(() => getInitials(accountName.value, 'SY'))

const drawerOpen = computed(() => menu.value && (isMobileViewport.value || isTabletViewport.value))
const effectiveCollapsed = computed(() => {
  if (isMobileViewport.value) return false
  if (isTabletViewport.value) return !menu.value
  return sidebarCollapsed.value
})

const shellStyle = computed(() => ({
  '--workspace-nav-width': `${
    isTabletViewport.value
      ? SIDEBAR_COLLAPSED
      : (effectiveCollapsed.value ? SIDEBAR_COLLAPSED : sidebarWidth.value)
  }px`
}))

watch(sidebarWidth, (val) => {
  try {
    window.localStorage.setItem(WIDTH_STORAGE_KEY, String(val))
  } catch {
    // Ignore storage errors
  }
})

watch(sidebarCollapsed, (collapsed) => {
  tooltip.visible = false
  try {
    window.localStorage.setItem(COLLAPSED_STORAGE_KEY, collapsed ? '1' : '0')
  } catch {
    // Ignore storage errors
  }
})

function toggleCollapse() {
  if (isMobileViewport.value || isTabletViewport.value) {
    menu.value = !menu.value
    tooltip.visible = false
    return
  }
  sidebarCollapsed.value = !sidebarCollapsed.value
}

function resetSidebarWidth() {
  sidebarWidth.value = SIDEBAR_DEFAULT
}

let dragStartX = 0
let dragStartWidth = SIDEBAR_DEFAULT

function onResizeMove(event) {
  const delta = event.clientX - dragStartX
  const next = Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, dragStartWidth + delta)))
  sidebarWidth.value = next
}

function stopResize() {
  if (!isResizing.value) return
  isResizing.value = false
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', stopResize)
  window.removeEventListener('pointercancel', stopResize)
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}

function startResize(event) {
  if (sidebarCollapsed.value) return
  if (event.button && event.button !== 0) return
  event.preventDefault()
  dragStartX = event.clientX
  dragStartWidth = sidebarWidth.value
  isResizing.value = true
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  window.addEventListener('pointermove', onResizeMove)
  window.addEventListener('pointerup', stopResize)
  window.addEventListener('pointercancel', stopResize)
}

function onResizerKeydown(event) {
  if (sidebarCollapsed.value) return
  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    sidebarWidth.value = Math.max(SIDEBAR_MIN, sidebarWidth.value - 12)
  } else if (event.key === 'ArrowRight') {
    event.preventDefault()
    sidebarWidth.value = Math.min(SIDEBAR_MAX, sidebarWidth.value + 12)
  } else if (event.key === 'Home') {
    event.preventDefault()
    sidebarWidth.value = SIDEBAR_MIN
  } else if (event.key === 'End') {
    event.preventDefault()
    sidebarWidth.value = SIDEBAR_MAX
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    resetSidebarWidth()
  }
}

function showTooltip(event, text) {
  if (!effectiveCollapsed.value) return
  const rect = event.currentTarget.getBoundingClientRect()
  tooltip.text = text
  tooltip.top = Math.round(rect.top + rect.height / 2)
  tooltip.left = Math.round(rect.right + 10)
  tooltip.visible = true
}

function showTruncatedTooltip(event, text) {
  const el = event.currentTarget
  if (!el || !text) return
  const label = el.querySelector('.sidebar-team-name, .sidebar-ws-proj-name')
  if (label && label.scrollWidth <= label.clientWidth + 1) return
  const rect = el.getBoundingClientRect()
  tooltip.text = text
  tooltip.top = Math.round(rect.top + rect.height / 2)
  tooltip.left = Math.round(rect.right + 10)
  tooltip.visible = true
}

function hideTooltip() {
  tooltip.visible = false
}

function onDocumentPointerDown(event) {
  if (!notifications.value && !profile.value) return
  if (topActionsEl.value && !topActionsEl.value.contains(event.target)) {
    notifications.value = false
    profile.value = false
  }
}

function switchProjectById(id) {
  store.selectProject(id)
  menu.value = false
}

// Clicking the Task distribution tab while already on /distribution must still
// land on the Task Progress board — RouterLink skips same-route navigation, so
// explicitly clear any analysis deep-link and reset the page stage.
function onNavClick(path, event) {
  if (path !== '/distribution' || route.path !== '/distribution') return
  if (route.query.stage) router.replace({ path: '/distribution' })
  store.distributionStage = ''
}

function goNewProject() {
  menu.value = false
  router.push('/setup?create=1')
}

// Delete-project confirmation modal (same custom design as "Delete task?")
const projectPendingDelete = ref(null)
function confirmDelete() {
  if (!store.project) return
  projectPendingDelete.value = { id: store.selected, name: store.project.name }
}
function cancelProjectDelete() {
  projectPendingDelete.value = null
}
async function executeProjectDelete() {
  const target = projectPendingDelete.value
  cancelProjectDelete()
  if (!target) return
  // store.deleteProject switches to the next available project (or the
  // create/setup screen when none remain) and shows the confirmation toast.
  await store.deleteProject(target.id)
}

function selectWorkspaceInModal(wsId) {
  selectedWorkspaceId.value = wsId
  renamingWorkspace.value = false
  renameWorkspaceDraft.value = ''
  leaveRequestOpen.value = false
  leaveRequestReason.value = ''
  store.ensureWorkspaceMembersLoaded(wsId)
  store.loadLeaveRequests(wsId)
}

function goNewProjectInWorkspace(wsId) {
  workspaceModalOpen.value = false
  menu.value = false
  router.push({ path: '/setup', query: { create: '1', workspace: wsId } })
}

function openWorkspaceManager(targetWorkspaceId = '') {
  menu.value = false
  const explicitId = typeof targetWorkspaceId === 'string' ? targetWorkspaceId : ''
  renamingWorkspace.value = false
  renameWorkspaceDraft.value = ''

  // Seed immediately from already-loaded store state if teamWorkspaces is not populated yet.
  if (!joinedWorkspaces.value.length && !isDemoMode) {
    store.seedWorkspacesFromStore()
  }

  // Provide immediate visual feedback: open the modal synchronously without waiting on Supabase.
  if (explicitId && joinedWorkspaces.value.some((w) => w.id === explicitId)) {
    selectedWorkspaceId.value = explicitId
  } else {
    const activeWs = joinedWorkspaces.value.find((w) => w.projectIds?.includes(store.selected) || w.linkedProjectId === store.selected)
    if (activeWs) {
      selectedWorkspaceId.value = activeWs.id
    } else if (!selectedWorkspaceId.value && joinedWorkspaces.value.length) {
      selectedWorkspaceId.value = joinedWorkspaces.value[0].id
    }
  }
  leaveRequestOpen.value = false
  leaveRequestReason.value = ''
  workspaceModalOpen.value = true

  // Reuse fresh user-isolated cache with zero DB queries, or refresh asynchronously in the background.
  store.loadTeamWorkspaces({ activeWorkspaceId: selectedWorkspaceId.value }).then(() => {
    if (explicitId && joinedWorkspaces.value.some((w) => w.id === explicitId)) {
      selectedWorkspaceId.value = explicitId
    } else if (!joinedWorkspaces.value.some((w) => w.id === selectedWorkspaceId.value)) {
      selectedWorkspaceId.value = joinedWorkspaces.value[0]?.id || ''
    }
    if (selectedWorkspaceId.value) {
      store.ensureWorkspaceMembersLoaded(selectedWorkspaceId.value)
      store.loadLeaveRequests(selectedWorkspaceId.value)
    }
  })
}

async function createNewWorkspace() {
  const clean = newWorkspaceName.value.trim()
  if (!clean || workspaceActionBusy.value) return
  workspaceActionBusy.value = true
  try {
    const ws = await store.createTeamWorkspace({ name: clean })
    if (ws) {
      selectedWorkspaceId.value = ws.id
      newWorkspaceName.value = ''
    }
  } finally {
    workspaceActionBusy.value = false
  }
}

async function invitePersonToWorkspace() {
  const ws = activeTeamWorkspace.value
  const email = workspaceInviteEmail.value.trim()
  if (!ws || !email || workspaceInviting.value || !activeWsPerms.value.canInvite) return
  workspaceInviting.value = true
  try {
    const ok = await store.inviteToWorkspace({ workspaceId: ws.id, email })
    if (ok) workspaceInviteEmail.value = ''
  } finally {
    workspaceInviting.value = false
  }
}

function startRenameWorkspace() {
  if (!activeTeamWorkspace.value || activeTeamWorkspace.value.source !== 'workspace' || !activeWsPerms.value.canRenameWorkspace) return
  renameWorkspaceDraft.value = activeTeamWorkspace.value.name || ''
  renameWorkspaceError.value = ''
  renamingWorkspace.value = true
  nextTick(() => {
    renameWorkspaceInputRef.value?.focus()
    renameWorkspaceInputRef.value?.select?.()
  })
}

function cancelRenameWorkspace() {
  renamingWorkspace.value = false
  renameWorkspaceDraft.value = ''
  renameWorkspaceError.value = ''
}

async function submitRenameWorkspace() {
  const ws = activeTeamWorkspace.value
  const clean = renameWorkspaceDraft.value.trim()
  if (!ws || workspaceActionBusy.value || !activeWsPerms.value.canRenameWorkspace) return
  if (!clean) {
    renameWorkspaceError.value = 'Workspace name cannot be empty.'
    return
  }
  if (clean.length > 50) {
    renameWorkspaceError.value = 'Workspace name must be 50 characters or fewer.'
    return
  }
  renameWorkspaceError.value = ''
  if (clean === ws.name) {
    cancelRenameWorkspace()
    return
  }
  workspaceActionBusy.value = true
  try {
    const ok = await store.renameTeamWorkspace({ workspaceId: ws.id, name: clean })
    if (ok) {
      renamingWorkspace.value = false
      renameWorkspaceDraft.value = ''
      renameWorkspaceError.value = ''
    }
  } finally {
    workspaceActionBusy.value = false
  }
}

async function confirmDeleteTeam(ws) {
  if (!ws || workspaceActionBusy.value || !activeWsPerms.value.canDeleteWorkspace) return
  if (!window.confirm(`Delete team "${ws.name}"? All members and pending invitations in this team will be removed.`)) return
  workspaceActionBusy.value = true
  try {
    const ok = await store.deleteTeamWorkspace(ws.id)
    if (ok) {
      selectedWorkspaceId.value = joinedWorkspaces.value[0]?.id || ''
    }
  } finally {
    workspaceActionBusy.value = false
  }
}

// Remove-member / cancel-invite confirmation modal state (reusable ConfirmModal)
const removeMemberModal = ref({ open: false, member: null })
function confirmRemoveMember(member) {
  if (!activeTeamWorkspace.value || !member || workspaceActionBusy.value || !activeWsPerms.value.canRemoveTarget(member)) return
  removeMemberModal.value = { open: true, member }
}
function closeRemoveMemberModal() {
  removeMemberModal.value = { open: false, member: null }
}
async function executeRemoveMember() {
  const ws = activeTeamWorkspace.value
  const member = removeMemberModal.value.member
  closeRemoveMemberModal()
  if (!ws || !member || workspaceActionBusy.value || !activeWsPerms.value.canRemoveTarget(member)) return
  workspaceActionBusy.value = true
  try {
    await store.removeWorkspaceMember({ workspaceId: ws.id, memberKey: member.email || member.id || member.rowId })
  } finally {
    workspaceActionBusy.value = false
  }
}

async function submitLeaveWorkspaceRequest(ws) {
  if (!ws || workspaceActionBusy.value || !activeWsPerms.value.canLeaveWorkspace) return
  workspaceActionBusy.value = true
  try {
    const res = await store.requestLeaveWorkspace({ workspaceId: ws.id, reason: leaveRequestReason.value })
    if (res.ok) {
      leaveRequestOpen.value = false
      leaveRequestReason.value = ''
    }
  } finally {
    workspaceActionBusy.value = false
  }
}

async function handleWithdrawLeaveRequest(req) {
  if (!req || workspaceActionBusy.value) return
  workspaceActionBusy.value = true
  try {
    await store.withdrawLeaveRequest(req.id)
  } finally {
    workspaceActionBusy.value = false
  }
}

async function handleApproveLeaveRequest(req) {
  if (!req || workspaceActionBusy.value) return
  workspaceActionBusy.value = true
  try {
    await store.approveLeaveRequest(req.id)
  } finally {
    workspaceActionBusy.value = false
  }
}

async function handleRejectLeaveRequest(req) {
  if (!req || workspaceActionBusy.value) return
  workspaceActionBusy.value = true
  try {
    await store.rejectLeaveRequest(req.id)
  } finally {
    workspaceActionBusy.value = false
  }
}

async function confirmLeaveWorkspace(ws) {
  if (!ws || workspaceActionBusy.value || !activeWsPerms.value.canLeaveWorkspace) return
  const okConfirm = window.confirm(
    `Leave "${ws.name}"? You will lose access to this workspace, while your historical tasks, contributions, and financial records will be preserved.`
  )
  if (!okConfirm) return
  workspaceActionBusy.value = true
  try {
    const ok = await store.leaveTeamWorkspace(ws.id)
    if (ok) {
      selectedWorkspaceId.value = joinedWorkspaces.value[0]?.id || ''
      if (!joinedWorkspaces.value.length) workspaceModalOpen.value = false
    }
  } finally {
    workspaceActionBusy.value = false
  }
}

function switchToLinkedWorkspaceProject(ws) {
  if (!ws?.linkedProjectId) return
  workspaceModalOpen.value = false
  switchProjectById(ws.linkedProjectId)
}

const CACHED_WORKSPACE_VIEWS = [
  'DashboardPage',
  'TaskDistributionPage',
  'MeetingsPage',
  'BudgetPage',
  'AssistantPage',
  'ProfilePage'
]
const keepAliveAccountKey = computed(() => auth.user?.id || 'local')
let workspaceChunksPrefetched = false
function prefetchWorkspaceChunks() {
  if (workspaceChunksPrefetched || typeof window === 'undefined') return
  workspaceChunksPrefetched = true
  const run = () => {
    const loaders = [
      () => import('./features/dashboard/DashboardPage.vue'),
      () => import('./features/analysis/TaskDistributionPage.vue'),
      () => import('./features/meetings/MeetingsPage.vue'),
      () => import('./features/budget/BudgetPage.vue'),
      () => import('./features/assistant/AssistantPage.vue'),
      () => import('./features/profile/ProfilePage.vue')
    ]
    for (const load of loaders) {
      load().catch(() => {})
    }
  }
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run, { timeout: 1500 })
  } else {
    window.setTimeout(run, 800)
  }
}

// Signed-in users load ONLY their authorized shared workspace on mount, login, or account switch.
let workspaceLoadedFor = null
async function syncSharedWorkspace() {
  if (isDemoMode) return
  const uid = auth.user?.id || null
  if (!auth.isSignedIn || !uid) {
    if (workspaceLoadedFor !== null) {
      workspaceLoadedFor = null
      await store.clearSessionState()
    }
    return
  }
  if (workspaceLoadedFor && workspaceLoadedFor !== uid) {
    await store.clearSessionState()
  }
  if (workspaceLoadedFor === uid && store.sharedLoadedFor === uid) return
  workspaceLoadedFor = uid
  await Promise.all([
    store.loadWorkspace(),
    productivityPrefsStore.loadForUser(uid)
  ])
  prefetchWorkspaceChunks()
}

function onWindowResize() {
  viewportWidth.value = window.innerWidth
  if (window.innerWidth >= 1024 && menu.value) menu.value = false
  if (window.innerWidth <= 767) {
    syncyPos.value = { x: null, y: null }
    syncySize.value = { width: null, height: null }
  }
}

watch(drawerOpen, (open) => {
  if (typeof document === 'undefined') return
  document.documentElement.classList.toggle('drawer-scroll-locked', open)
})

function handleOpenTeamWorkspacesEvent(event) {
  openWorkspaceManager(event?.detail?.workspaceId || '')
}

onMounted(async () => {
  window.addEventListener('pointerdown', onDocumentPointerDown)
  window.addEventListener('resize', onWindowResize)
  window.addEventListener('synkita:open-team-workspaces', handleOpenTeamWorkspacesEvent)
  if (!auth.ready && !isDemoMode) await auth.init()
  await syncSharedWorkspace()
  if (isDemoMode) {
    if (!store.workspacesLoaded) await store.loadTeamWorkspaces()
    await productivityPrefsStore.loadForUser('demo')
    prefetchWorkspaceChunks()
  }
})

watch(() => auth.user?.id || null, () => {
  syncSharedWorkspace()
})

onBeforeUnmount(() => {
  stopResize()
  stopSyncyDrag()
  stopSyncyResize()
  window.removeEventListener('pointerdown', onDocumentPointerDown)
  window.removeEventListener('resize', onWindowResize)
  window.removeEventListener('synkita:open-team-workspaces', handleOpenTeamWorkspacesEvent)
  if (typeof document !== 'undefined') {
    document.documentElement.classList.remove('drawer-scroll-locked')
  }
})

watch(
  () => route.path,
  () => {
    workspaceScroll.value?.scrollTo({
      top: 0,
      left: 0,
      behavior: 'instant'
    })
    menu.value = false
    notifications.value = false
    profile.value = false
    tooltip.visible = false
  },
  { flush: 'post' }
)

async function leave() {
  if (auth.isSignedIn) await auth.signOut()
  endDemoSession()
  store.leaveDemoWorkspace()
  profile.value = false
  workspaceLoadedFor = null
  if (!isDemoMode) {
    await store.clearSessionState()
  } else {
    store.unsubscribeRealtime()
  }
  router.push('/')
}
</script>

<template>
  <RouterView v-if="route.meta.public" />
  <div
    v-else
    class="workspace-shell"
    :class="{ 'is-collapsed': effectiveCollapsed, 'is-resizing': isResizing, 'menu-open': drawerOpen, 'is-tablet': isTabletViewport }"
    :data-theme="themeStore.themeId"
    :style="shellStyle"
  >
    <a class="skip" href="#main" @click.prevent="$el.querySelector('main').focus()">Skip to content</a>
    <div v-if="drawerOpen" class="scrim" @click="menu = false"></div>

    <aside class="sidebar" :class="{ open: drawerOpen, collapsed: effectiveCollapsed }" @keydown.esc="menu = false">
      <div class="workspace-brand-row">
        <RouterLink
          to="/dashboard"
          class="brand"
          :aria-label="effectiveCollapsed ? 'Synkita Overview' : undefined"
          @click="menu = false"
          @mouseenter="showTooltip($event, 'Synkita')"
          @mouseleave="hideTooltip"
          @focus="showTooltip($event, 'Synkita')"
          @blur="hideTooltip"
        >
          <SynkitaLogo :size="effectiveCollapsed ? 28 : 27" />
          <span class="sidebar-label brand-text">Synkita<span class="brand-dot">.</span></span>
        </RouterLink>
        <button
          type="button"
          class="icon-button sidebar-collapse-btn"
          :aria-label="effectiveCollapsed ? 'Expand sidebar' : 'Collapse sidebar'"
          :aria-expanded="!effectiveCollapsed"
          :title="effectiveCollapsed ? 'Expand sidebar' : 'Collapse sidebar'"
          @click="toggleCollapse"
          @mouseenter="showTooltip($event, effectiveCollapsed ? 'Expand sidebar' : 'Collapse sidebar')"
          @mouseleave="hideTooltip"
          @focus="showTooltip($event, effectiveCollapsed ? 'Expand sidebar' : 'Collapse sidebar')"
          @blur="hideTooltip"
        >
          <component :is="effectiveCollapsed ? PanelLeftOpen : PanelLeftClose" :size="16" aria-hidden="true" />
        </button>
        <button type="button" class="icon-button sidebar-close" aria-label="Close navigation" @click="menu = false">
          <Icon name="X" :size="16" />
        </button>
      </div>

      <div class="sidebar-project-block">
        <ProjectSwitcher
          :projects="store.projects"
          :selected-id="store.selected"
          :active-project="store.project"
          :collapsed="effectiveCollapsed && !drawerOpen"
          :can-delete="canDeleteProject"
          :show-new-project="showNewProject"
          @select="switchProjectById"
          @new-project="goNewProject"
          @delete-project="confirmDelete"
          @tooltip-enter="showTooltip"
          @tooltip-leave="hideTooltip"
        />
        <button
          v-if="showNewProject && !(effectiveCollapsed && !drawerOpen)"
          type="button"
          class="sidebar-help sidebar-new-project-btn"
          @click="goNewProject"
        >
          <Icon name="Plus" :size="15" />
          <span>New project</span>
        </button>
      </div>

      <p class="workspace-label">Workspace</p>
      <nav aria-label="Main navigation">
        <RouterLink
          v-for="[path, icon, label] in nav"
          :key="path"
          :to="path"
          :aria-label="effectiveCollapsed ? label : undefined"
          :title="effectiveCollapsed ? label : undefined"
          @click="menu = false; onNavClick(path, $event)"
          @mouseenter="showTooltip($event, path === '/distribution' && store.late.length ? `${label} (${store.late.length})` : label)"
          @mouseleave="hideTooltip"
          @focus="showTooltip($event, path === '/distribution' && store.late.length ? `${label} (${store.late.length})` : label)"
          @blur="hideTooltip"
        >
          <Icon :name="icon" :size="17" />
          <span class="sidebar-label nav-text">{{ label }}</span>
          <span v-if="path === '/distribution' && store.late.length" class="nav-count">{{ store.late.length }}</span>
        </RouterLink>
      </nav>

      <div class="sidebar-secondary">
        <p class="workspace-label">MY TEAM</p>
        <div
          class="sidebar-people"
          :title="effectiveCollapsed ? `${store.teamWithInvites.length} team members` : undefined"
          @mouseenter="showTooltip($event, `${store.teamWithInvites.length} ${store.teamWithInvites.length === 1 ? 'member' : 'members'}`)"
          @mouseleave="hideTooltip"
        >
          <span v-for="m in store.members" :key="m.id || m.name" class="avatar" :style="{ background: m.color }" :title="m.name">
            {{ m.initials }}
          </span>
          <span v-for="i in store.invites" :key="i.id" class="avatar invite-avatar" :title="`Invited: ${i.email}`">
            <Icon name="Clock" :size="12" />
          </span>
        </div>
        <span class="team-meta sidebar-label">
          {{ store.teamWithInvites.length }} {{ store.teamWithInvites.length === 1 ? 'member' : 'members'
          }}<template v-if="store.invites.length"> · {{ store.invites.length }} invited</template> · Shared space
        </span>
        <div v-if="!effectiveCollapsed" class="team-manage">
          <p class="workspace-label sidebar-team-section-label">TEAM WORKSPACE</p>
          <div v-if="joinedWorkspaces.length" class="sidebar-team-list" role="list" aria-label="Created and joined teams">
            <div v-for="ws in orderedWorkspaces" :key="ws.id" class="sidebar-ws-group" role="listitem">
              <div
                class="sidebar-team-row"
                :class="{ active: ws.projectIds?.includes(store.selected) || ws.linkedProjectId === store.selected }"
              >
                <button
                  type="button"
                  class="sidebar-ws-chevron"
                  :aria-expanded="isWorkspaceExpanded(ws)"
                  :aria-label="`${isWorkspaceExpanded(ws) ? 'Collapse' : 'Expand'} ${ws.name} projects`"
                  @click.stop="toggleWorkspaceExpand(ws.id)"
                >
                  <Icon name="ChevronRight" :size="12" :class="{ 'is-open': isWorkspaceExpanded(ws) }" />
                </button>
                <button
                  type="button"
                  class="sidebar-team-item"
                  :class="{ active: ws.projectIds?.includes(store.selected) || ws.linkedProjectId === store.selected }"
                  :title="`${ws.name} (${ws.members.length} ${ws.members.length === 1 ? 'member' : 'members'}, ${ws.projects.length} ${ws.projects.length === 1 ? 'project' : 'projects'})`"
                  @click="openWorkspaceManager(ws.id)"
                  @mouseenter="showTruncatedTooltip($event, ws.name)"
                  @mouseleave="hideTooltip"
                  @focus="showTruncatedTooltip($event, ws.name)"
                  @blur="hideTooltip"
                >
                  <Icon :name="ws.source === 'workspace' ? 'Users' : 'Folder'" :size="13" />
                  <span class="sidebar-team-name">{{ ws.name }}</span>
                  <span class="sidebar-team-count">{{ ws.members.length }}</span>
                </button>
              </div>
              <div v-if="isWorkspaceExpanded(ws)" class="sidebar-ws-projects">
                <button
                  v-for="proj in ws.projects"
                  :key="proj.id"
                  type="button"
                  class="sidebar-ws-project-item"
                  :class="{ active: proj.id === store.selected }"
                  :title="proj.name"
                  @click="menu = false; switchProjectById(proj.id)"
                  @mouseenter="showTruncatedTooltip($event, proj.name)"
                  @mouseleave="hideTooltip"
                  @focus="showTruncatedTooltip($event, proj.name)"
                  @blur="hideTooltip"
                >
                  <span class="sidebar-ws-proj-dot" aria-hidden="true"></span>
                  <span class="sidebar-ws-proj-name">{{ proj.name }}</span>
                </button>
                <button
                  v-if="ws.source === 'workspace'"
                  type="button"
                  class="sidebar-ws-new-proj"
                  @click="goNewProjectInWorkspace(ws.id)"
                >
                  <Icon name="Plus" :size="12" />
                  <span>New project</span>
                </button>
              </div>
            </div>
          </div>
          <p v-else class="sidebar-team-empty">No created teams yet</p>
          <button
            v-if="joinedWorkspaces.length > WORKSPACE_CAP"
            type="button"
            class="sidebar-help sidebar-show-more"
            :aria-expanded="showAllWorkspaces"
            @click="showAllWorkspaces = !showAllWorkspaces"
          >
            <Icon name="ChevronDown" :size="14" :class="{ 'rotate-180': showAllWorkspaces }" />
            <span class="sidebar-label">{{ showAllWorkspaces ? 'Show less' : `Show more (${hiddenWorkspaceCount})` }}</span>
          </button>
          <button type="button" class="sidebar-help" @click="openWorkspaceManager()">
            <Icon name="Plus" :size="15" />
            <span class="sidebar-label">Create team</span>
          </button>
        </div>
      </div>

      <div class="sidebar-bottom">
        <RouterLink
          class="sidebar-help sidebar-profile-link"
          :class="{ 'sidebar-profile-active': route.path === '/profile' }"
          to="/profile"
          :aria-label="effectiveCollapsed ? 'Profile and settings' : undefined"
          :title="effectiveCollapsed ? 'Profile and settings' : undefined"
          @click="menu = false"
          @mouseenter="showTooltip($event, 'Profile and settings')"
          @mouseleave="hideTooltip"
          @focus="showTooltip($event, 'Profile and settings')"
          @blur="hideTooltip"
        >
          <Icon name="User" :size="16" />
          <span class="sidebar-label">Profile and settings</span>
        </RouterLink>
        <RouterLink
          class="sidebar-help"
          to="/"
          :aria-label="effectiveCollapsed ? 'Back to welcome' : undefined"
          :title="effectiveCollapsed ? 'Back to welcome' : undefined"
          @click="menu = false; leave()"
          @mouseenter="showTooltip($event, 'Back to welcome')"
          @mouseleave="hideTooltip"
          @focus="showTooltip($event, 'Back to welcome')"
          @blur="hideTooltip"
        >
          <Icon name="ArrowLeft" :size="16" />
          <span class="sidebar-label">Back to welcome</span>
        </RouterLink>
      </div>

      <div
        v-if="!effectiveCollapsed && !isTabletViewport && !isMobileViewport"
        class="sidebar-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        :aria-valuenow="sidebarWidth"
        :aria-valuemin="SIDEBAR_MIN"
        :aria-valuemax="SIDEBAR_MAX"
        tabindex="0"
        title="Drag to resize sidebar (double-click to reset)"
        @pointerdown="startResize"
        @dblclick="resetSidebarWidth"
        @keydown="onResizerKeydown"
      ></div>
    </aside>

    <div
      v-if="tooltip.visible"
      class="sidebar-tooltip"
      role="tooltip"
      :style="{ top: tooltip.top + 'px', left: tooltip.left + 'px' }"
    >
      {{ tooltip.text }}
    </div>

    <div ref="workspaceScroll" class="app-main" :inert="drawerOpen ? true : undefined">
      <header class="topbar">
        <button type="button" class="icon-button mobile-toggle" aria-label="Toggle navigation" :aria-expanded="drawerOpen" @click="menu = !menu">
          <Icon name="Menu" :size="19" />
        </button>
        <RouterLink to="/dashboard" class="mobile-topbar-brand" aria-label="Synkita Overview">
          <SynkitaLogo :size="20" />
          <span class="mobile-topbar-meta">
            <strong class="mobile-topbar-project">{{ store.project?.name || 'Synkita' }}</strong>
            <small class="mobile-topbar-page">{{ pageTitle }}</small>
          </span>
        </RouterLink>
        <div class="breadcrumb">
          <span class="breadcrumb-project">{{ store.project?.name || 'Workspace' }}</span>
          <Icon name="ChevronRight" :size="12" />
          <strong>{{ pageTitle }}</strong>
        </div>

        <div ref="topActionsEl" class="top-actions">
          <span class="workspace-status-pill" :class="{ shared: auth.isSignedIn }">
            <i aria-hidden="true"></i>
            {{ auth.isSignedIn ? 'Shared workspace' : 'Local workspace' }}
          </span>

          <div class="popover-anchor">
            <button
              type="button"
              class="icon-button top-icon-btn"
              aria-label="Notifications"
              :aria-expanded="notifications"
              @click="notifications = !notifications; profile = false; store.markNotificationsRead()"
            >
              <Icon name="Bell" :size="17" />
              <i v-if="store.unreadNotifications()" class="notification-dot"></i>
              <i v-if="store.unreadNotifications()" class="notification-count">{{ store.unreadNotifications() }}</i>
            </button>
            <div v-if="notifications" class="popover" @keydown.esc="notifications = false">
              <strong>Project notifications</strong>
              <p v-for="alert in store.deadlineAlerts.slice(0, 3)" :key="alert.id" class="notif-item">{{alert.message}}</p>
              <div v-if="store.notifications.length" class="notif-list">
                <p v-for="n in store.notifications.slice(0, 8)" :key="n.id" class="notif-item">{{ n.message }}</p>
              </div>
              <p v-else-if="!store.deadlineAlerts.length">{{ store.late.length ? `${store.late.length} task needs a deadline check.` : 'You are all caught up.' }}</p>
              <RouterLink to="/tasks" @click="notifications = false">Review tasks</RouterLink>
            </div>
          </div>

          <div class="popover-anchor">
            <button
              type="button"
              class="topbar-account-btn"
              :aria-expanded="profile"
              aria-label="Open account menu"
              @click="profile = !profile; notifications = false"
            >
              <span class="account-avatar">{{ initials }}</span>
              <span class="topbar-account-name">{{ accountName }}</span>
              <Icon name="ChevronDown" :size="14" />
            </button>
            <div v-if="profile" class="popover topbar-profile-popover" @keydown.esc="profile = false">
              <strong>{{ accountName }}</strong>
              <small class="profile-sub">{{ auth.isSignedIn ? auth.user?.email : 'Browser workspace session' }}</small>
              <p v-if="auth.isSignedIn">Signed in to a shared team workspace. Projects, tasks and expenses are synced with your team.</p>
              <p v-else>Changes are stored in this browser. Sign in to sync projects, tasks, and schedules with your team.</p>
              <div class="profile-popover-links">
                <RouterLink to="/profile" @click="profile = false"><Icon name="User" :size="14" />Profile and settings</RouterLink>
                <RouterLink v-if="!auth.isSignedIn && isDemoMode" to="/login" @click="profile = false">Sign in to sync</RouterLink>
                <RouterLink to="/" @click="leave">{{ auth.isSignedIn ? 'Sign out' : 'Exit workspace' }}</RouterLink>
              </div>
            </div>
          </div>
        </div>
      </header>

      <main id="main" tabindex="-1">
        <div v-if="store.switchingProject" class="workspace-switch-skeleton" role="status" aria-live="polite" aria-label="Loading workspace">
          <div class="ws-skel-bar ws-skel-title"></div>
          <div class="ws-skel-grid">
            <div class="ws-skel-card"></div>
            <div class="ws-skel-card"></div>
            <div class="ws-skel-card"></div>
          </div>
          <div class="ws-skel-card ws-skel-wide"></div>
        </div>
        <RouterView v-else v-slot="{ Component }">
          <div class="route-surface">
            <KeepAlive :key="keepAliveAccountKey" :include="CACHED_WORKSPACE_VIEWS" :max="6">
              <component :is="Component" />
            </KeepAlive>
          </div>
        </RouterView>
      </main>
      <footer class="page-footer">Synkita<span>A little less chaos. A lot more together.</span></footer>
    </div>

    <div v-if="store.notice" class="toast" :class="{ 'toast-error': store.noticeKind === 'error' }" :role="store.noticeKind === 'error' ? 'alert' : 'status'">
      <Icon :name="store.noticeKind === 'error' ? 'AlertTriangle' : 'CheckCircle2'" :size="18" />
      <span>{{ store.notice }}</span>
      <button type="button" class="icon-button" aria-label="Dismiss notification" @click="store.resetNotice()">
        <Icon name="X" :size="16" />
      </button>
    </div>
    <aside
      v-if="store.assistantOpen"
      ref="syncyPopoverEl"
      class="agent-popover syncy-chat"
      :class="{ 'is-dragging': syncyDragging, 'is-resizing': syncyResizing }"
      :style="syncyPopoverStyle"
      @keydown.esc="store.assistantOpen = false"
      aria-label="Ask Syncy AI conversation"
    >
      <span
        class="syncy-resize-handle syncy-resize-nw"
        title="Drag to resize"
        aria-hidden="true"
        @pointerdown.prevent="startSyncyResize('nw', $event)"
      ></span>
      <span
        class="syncy-resize-handle syncy-resize-se"
        title="Drag to resize"
        aria-hidden="true"
        @pointerdown.prevent="startSyncyResize('se', $event)"
      ></span>
      <header class="analysis-pane-header syncy-drag-handle" title="Drag to move" @pointerdown="startSyncyDrag">
        <div class="analysis-chat-title">
          <div class="analysis-mini-otter"><Otter :state="syncyLoading ? 'thinking' : store.mood" /></div>
          <div>
            <h2>Ask Syncy</h2>
            <span>{{ isDistributionPage ? 'AI Task Distribution Assistant' : 'Project Intelligence · Live RAG Assistant' }}</span>
          </div>
        </div>
        <div class="syncy-header-actions">
          <button
            v-if="syncyAuditLogs.length"
            type="button"
            class="icon-button"
            :class="{ 'is-active': showActionAudit }"
            title="Action history & audit log"
            aria-label="Toggle action audit history"
            @click="showActionAudit = !showActionAudit"
          >
            <Icon name="Clock" :size="15" />
          </button>
          <button type="button" class="icon-button" title="New conversation" aria-label="Start new conversation" @click="startNewSyncyChat">
            <Icon name="Plus" :size="16" />
          </button>
          <button type="button" class="icon-button" aria-label="Close assistant" @click="store.assistantOpen = false">
            <Icon name="X" />
          </button>
        </div>
      </header>

      <div ref="syncyChatScroll" class="analysis-messages">
        <div v-if="showActionAudit && syncyAuditLogs.length" class="syncy-audit-panel">
          <div class="syncy-audit-head">
            <strong>Action Audit Log ({{ syncyAuditLogs.length }})</strong>
            <button type="button" class="text-link" @click="showActionAudit = false">Hide</button>
          </div>
          <div class="syncy-audit-list">
            <div v-for="log in syncyAuditLogs.slice(0, 10)" :key="log.id" class="syncy-audit-row">
              <div>
                <strong>{{ log.summary || log.action_type }}</strong>
                <small>{{ log.approved_by_name || 'User' }} · {{ formatTimestamp(log.executed_at) }}</small>
              </div>
              <span class="syncy-audit-status" :class="`st-${String(log.action_status || '').toLowerCase()}`">{{ log.action_status }}</span>
            </div>
          </div>
        </div>
        <div v-if="!syncyMessages.length && !syncyLoading" class="analysis-chat-empty">
          <Icon name="MessageSquare" :size="20" />
          <p>
            {{
              isDistributionPage
                ? 'Ask me to distribute tasks, balance everyone\'s workload, or plan how to divide remaining work.'
                : 'Ask about project progress, overdue tasks, team contributions, GitHub/Docs activity, meetings, or budget.'
            }}
          </p>
          <div class="syncy-starter-groups">
            <div v-if="!isDistributionPage" class="syncy-starter-group">
              <small><span class="starter-dot rag"></span>Project Intelligence</small>
              <div class="syncy-starter-chips">
                <button v-for="q in starterPrompts.intelligence" :key="q" type="button" class="syncy-starter-btn" @click="sendSyncyMessage(q)">
                  <span>{{ q }}</span>
                  <Icon name="ArrowRight" :size="13" />
                </button>
              </div>
            </div>
            <div v-else class="syncy-starter-group is-dist">
              <small><span class="starter-dot dist"></span>Task Distribution</small>
              <div class="syncy-starter-chips">
                <button v-for="q in starterPrompts.distribution" :key="q" type="button" class="syncy-starter-btn dist" @click="sendSyncyMessage(q)">
                  <span>{{ q }}</span>
                  <Icon name="ArrowRight" :size="13" />
                </button>
              </div>
            </div>
          </div>
        </div>

        <div v-for="msg in syncyMessages" :key="msg.id" class="chat-bubble" :class="msg.role">
          <div class="chat-role-row">
            <span class="chat-role">{{ msg.role === 'user' ? 'You' : 'Ask Syncy' }}</span>
            <span v-if="msg.role === 'assistant' && pipelineBadgeLabel(msg.pipeline)" class="syncy-pipeline-tag" :class="`pipe-${msg.pipeline}`">
              {{ pipelineBadgeLabel(msg.pipeline) }}
            </span>
          </div>
          <div v-if="msg.role === 'assistant'" class="syncy-md-body" v-html="renderMarkdown(msg.text)"></div>
          <p v-else>{{ msg.text }}</p>

          <!-- Interactive Task Distribution Proposal (requires explicit confirmation) -->
          <div v-if="msg.proposal && msg.proposal.allocations?.length" class="syncy-proposal-card">
            <div class="syncy-proposal-head">
              <strong>Proposed Allocation ({{ msg.proposal.stats?.totalTasks || msg.proposal.allocations.length }} tasks · {{ msg.proposal.stats?.totalEstimatedHours || 0 }}h)</strong>
              <span class="syncy-proposal-status" :class="`st-${msg.proposal.status}`">
                {{ msg.proposal.status === 'confirmed' ? 'Saved' : msg.proposal.status === 'discarded' ? 'Discarded' : 'Pending confirmation' }}
              </span>
            </div>

            <div class="syncy-proposal-list">
              <div v-for="item in msg.proposal.allocations" :key="item.id" class="syncy-proposal-row">
                <div class="syncy-prop-title">
                  <strong>{{ item.title }}</strong>
                  <small>{{ item.reason }}</small>
                  <small v-if="item.availabilityWarning" class="syncy-prop-warn">{{ item.availabilityWarning }}</small>
                </div>
                <div class="syncy-prop-controls">
                  <AppSelect
                    v-model="item.owner"
                    :options="store.members.map((m) => ({ value: m.name, label: m.name }))"
                    :disabled="msg.proposal.status !== 'pending'"
                    :aria-label="`Owner for ${item.title}`"
                    compact
                    @change="item.editedByUser = true"
                  />
                  <input
                    v-model="item.effort"
                    type="text"
                    :disabled="msg.proposal.status !== 'pending'"
                    :aria-label="`Effort for ${item.title}`"
                    placeholder="2h"
                    @change="item.effortEditedByUser = true"
                  />
                  <AppSelect
                    v-model="item.priority"
                    :options="['High', 'Medium', 'Low']"
                    :disabled="msg.proposal.status !== 'pending'"
                    :aria-label="`Priority for ${item.title}`"
                    class="syncy-prop-priority"
                    compact
                    @change="item.editedByUser = true"
                  />
                </div>
              </div>
            </div>

            <ul v-if="msg.proposal.imbalanceNotes?.length" class="syncy-prop-notes">
              <li v-for="(note, idx) in msg.proposal.imbalanceNotes" :key="idx">{{ note }}</li>
            </ul>

            <div v-if="msg.proposal.status === 'pending'" class="syncy-proposal-actions">
              <button type="button" class="button secondary" @click="discardSyncyProposal(msg.id)">Discard</button>
              <button type="button" class="button primary" @click="confirmSyncyProposal(msg.id)">Confirm &amp; Apply</button>
            </div>
          </div>

          <!-- Interactive Project Action Confirmation Card (Mode 3) -->
          <div v-if="msg.pendingAction" class="syncy-action-card">
            <div class="syncy-action-head">
              <strong>{{ msg.pendingAction.previewTitle || 'Confirm Action' }}</strong>
              <span class="syncy-action-status" :class="`act-${String(msg.pendingAction.status || 'PENDING').toLowerCase()}`">
                {{
                  msg.pendingAction.status === 'EXECUTED'
                    ? 'Executed'
                    : msg.pendingAction.status === 'CANCELLED'
                      ? 'Cancelled'
                      : msg.pendingAction.status === 'EXPIRED'
                        ? 'Expired'
                        : msg.pendingAction.status === 'FAILED'
                          ? 'Needs Refresh'
                          : 'Awaiting Confirmation'
                }}
              </span>
            </div>

            <table v-if="msg.pendingAction.rows?.length" class="syncy-action-table">
              <thead>
                <tr>
                  <th>Field</th>
                  <th>Current</th>
                  <th>Proposed</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(r, rIdx) in msg.pendingAction.rows" :key="rIdx">
                  <td><strong>{{ r.field }}</strong></td>
                  <td>{{ r.current }}</td>
                  <td class="syncy-action-proposed">{{ r.proposed }}</td>
                </tr>
              </tbody>
            </table>

            <ul v-if="msg.pendingAction.warnings?.length" class="syncy-prop-notes">
              <li v-for="(w, wIdx) in msg.pendingAction.warnings" :key="wIdx">{{ w }}</li>
            </ul>

            <div v-if="msg.pendingAction.status === 'EXECUTED' && msg.pendingAction.resultMessage" class="syncy-action-result" v-html="renderMarkdown(msg.pendingAction.resultMessage)"></div>
            <p v-else-if="msg.pendingAction.errorMessage" class="syncy-action-error">{{ msg.pendingAction.errorMessage }}</p>

            <div v-if="msg.pendingAction.status === 'PENDING'" class="syncy-proposal-actions">
              <button
                type="button"
                class="button secondary"
                :disabled="actionExecutingId === msg.pendingAction.id"
                @click="cancelSyncyAction(msg.id)"
              >
                Cancel
              </button>
              <button
                type="button"
                class="button primary"
                :disabled="actionExecutingId === msg.pendingAction.id"
                @click="confirmSyncyAction(msg.id)"
              >
                {{ actionExecutingId === msg.pendingAction.id ? 'Executing…' : 'Confirm & Execute' }}
              </button>
            </div>
          </div>

          <!-- Retrieved Sources -->
          <div v-if="msg.sources?.length" class="syncy-sources">
            <span>Sources:</span>
            <span v-for="src in msg.sources" :key="src.id" class="syncy-source-chip" :title="src.snippet">{{ src.title }}</span>
          </div>
        </div>

        <div v-if="syncyLoading" class="chat-bubble assistant thinking">
          <span class="chat-role">Ask Syncy</span>
          <p>Routing request &amp; analyzing…</p>
        </div>
      </div>

      <div v-if="syncyError" class="analysis-error" role="alert">
        <span>{{ syncyError }}</span>
        <button v-if="lastSyncyText" type="button" class="text-link" @click="sendSyncyMessage(lastSyncyText)">Retry</button>
      </div>

      <form class="analysis-chat-form" @submit.prevent="sendSyncyMessage()">
        <input
          v-model="syncyChatInput"
          type="text"
          :disabled="syncyLoading"
          :placeholder="isDistributionPage ? 'Ask about your project or distribute tasks…' : 'Ask Syncy anything about your project…'"
          aria-label="Message Ask Syncy"
        />
        <button type="submit" class="syncy-send-btn" :disabled="syncyLoading || !syncyChatInput.trim()" aria-label="Send message">
          <Icon name="Send" :size="16" />
        </button>
      </form>
      <small v-if="isDistributionPage">Proposals save only after confirmation.</small>
      <small v-else>Powered by live project RAG across tasks, GitHub, Docs, meetings &amp; budget.</small>
    </aside>
    <div v-if="route.path !== '/dashboard' && route.path !== '/assistant'" class="floating-agent">
      <button
        v-if="showSyncyPoke"
        type="button"
        class="syncy-poke-bubble"
        aria-label="Redistribute? Poke me!"
        @click="openSyncyChat"
      >
        Redistribute? Poke me!
      </button>
      <Otter
        :state="syncyLoading ? 'thinking' : store.mood"
        :aria-expanded="store.assistantOpen"
        aria-label="Talk to Syncy, your project companion"
        @activate="openSyncyChat"
      />
      <span aria-hidden="true">Ask Syncy</span>
    </div>

    <!-- Reusable Team Workspaces Modal ("Your team") -->
    <div
      v-if="workspaceModalOpen"
      class="ws-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Manage team workspaces"
      @click.self="workspaceModalOpen = false"
      @keydown.esc="workspaceModalOpen = false"
    >
      <div class="ws-modal-card">
        <header class="ws-modal-head">
          <div>
            <h2>Your Team Workspaces</h2>
            <p>Workspaces you created or joined before. Invite teammates to any workspace and assign them in Project Setup.</p>
          </div>
          <button type="button" class="icon-button" aria-label="Close workspace manager" @click="workspaceModalOpen = false">
            <Icon name="X" :size="18" />
          </button>
        </header>

        <div class="ws-modal-grid">
          <div class="ws-list-col">
            <form class="ws-create-form" @submit.prevent="createNewWorkspace">
              <input v-model="newWorkspaceName" type="text" placeholder="New workspace name…" aria-label="New workspace name" maxlength="50" :disabled="workspaceActionBusy" />
              <button type="submit" class="button secondary" :disabled="workspaceActionBusy || !newWorkspaceName.trim()">Create</button>
            </form>

            <div class="ws-list">
              <div v-if="store.loadingWorkspaces && !joinedWorkspaces.length" class="ws-list-skeleton" aria-busy="true">
                <div class="ws-skel-bar"></div>
                <div class="ws-skel-bar"></div>
              </div>
              <button
                v-for="ws in joinedWorkspaces"
                :key="ws.id"
                type="button"
                class="ws-list-item"
                :class="{ active: activeTeamWorkspace?.id === ws.id }"
                :title="ws.name"
                @click="selectWorkspaceInModal(ws.id)"
              >
                <div class="ws-item-top">
                  <strong>{{ ws.name }}</strong>
                  <span class="ws-count-pill">{{ ws.members.length }} {{ ws.members.length === 1 ? 'person' : 'people' }}</span>
                </div>
                <div class="ws-item-avatars">
                  <span v-for="m in ws.members.slice(0, 6)" :key="m.email || m.id || m.name" class="avatar" :style="{ background: m.color }" :title="m.name">
                    {{ m.initials }}
                  </span>
                </div>
              </button>
            </div>
          </div>

          <div v-if="activeTeamWorkspace" class="ws-detail-col">
            <div class="ws-detail-head">
              <div class="ws-detail-title-group">
                <form v-if="renamingWorkspace && activeTeamWorkspace.source === 'workspace' && activeWsPerms.canRenameWorkspace" class="ws-rename-form" @submit.prevent="submitRenameWorkspace" @keydown.esc.stop="cancelRenameWorkspace">
                  <input
                    ref="renameWorkspaceInputRef"
                    v-model="renameWorkspaceDraft"
                    type="text"
                    maxlength="50"
                    aria-label="Workspace name"
                    placeholder="Workspace name"
                    :disabled="workspaceActionBusy"
                    @input="renameWorkspaceError = ''"
                  />
                  <button type="submit" class="ws-confirm-btn" :disabled="workspaceActionBusy || !renameWorkspaceDraft.trim()">Save</button>
                  <button type="button" class="ws-rename-cancel-btn" :disabled="workspaceActionBusy" @click="cancelRenameWorkspace">Cancel</button>
                  <p v-if="renameWorkspaceError" class="ws-rename-error" role="alert">{{ renameWorkspaceError }}</p>
                </form>
                <div v-else class="ws-title-row">
                  <h3 :title="activeTeamWorkspace.name">{{ activeTeamWorkspace.name }}</h3>
                  <button
                    v-if="activeTeamWorkspace.source === 'workspace' && activeWsPerms.canRenameWorkspace"
                    type="button"
                    class="ws-rename-btn"
                    :disabled="workspaceActionBusy"
                    title="Rename workspace"
                    aria-label="Rename workspace"
                    @click="startRenameWorkspace"
                  >
                    <Icon name="Pencil" :size="13" />
                    <span>Rename</span>
                  </button>
                </div>
                <span class="ws-detail-meta">
                  {{ activeTeamWorkspace.members.length }} {{ activeTeamWorkspace.members.length === 1 ? 'member' : 'members' }}
                  · {{ activeTeamWorkspace.projects?.length || 0 }} {{ (activeTeamWorkspace.projects?.length || 0) === 1 ? 'project' : 'projects' }}
                </span>
              </div>
              <div class="ws-detail-actions">
                <span class="ws-source-tag">{{ activeTeamWorkspace.source === 'project' ? 'Joined Project' : 'Team Workspace' }}</span>
                <button
                  v-if="activeTeamWorkspace.source === 'workspace'"
                  type="button"
                  class="ws-confirm-btn"
                  @click="goNewProjectInWorkspace(activeTeamWorkspace.id)"
                >
                  + New project
                </button>
                <button
                  v-else-if="canSwitchActiveTeamProject"
                  type="button"
                  class="ws-confirm-btn"
                  @click="switchToLinkedWorkspaceProject(activeTeamWorkspace)"
                >
                  Open project
                </button>
                <button
                  v-if="activeTeamWorkspace.source === 'workspace' && activeWsPerms.canDeleteWorkspace"
                  type="button"
                  class="ws-delete-team-btn"
                  :disabled="workspaceActionBusy"
                  @click="confirmDeleteTeam(activeTeamWorkspace)"
                >
                  <Icon name="Trash2" :size="13" />
                  <span>Delete team</span>
                </button>
              </div>
            </div>

            <!-- Projects inside this workspace (distinct from workspace-level membership) -->
            <div v-if="activeTeamWorkspace.projects?.length" class="ws-projects-strip">
              <span class="ws-section-mini-label">Projects in this workspace</span>
              <div class="ws-projects-pills">
                <button
                  v-for="proj in activeTeamWorkspace.projects"
                  :key="proj.id"
                  type="button"
                  class="ws-project-pill"
                  :class="{ active: proj.id === store.selected }"
                  @click="workspaceModalOpen = false; switchProjectById(proj.id)"
                >
                  <Icon name="Folder" :size="12" />
                  <span>{{ proj.name }}</span>
                  <small v-if="proj.id === store.selected">Active</small>
                </button>
              </div>
            </div>

            <!-- Owner review panel: Pending Leave Workspace Requests -->
            <div v-if="activeWsPerms.isOwner && activeWsPendingLeaveRequests.length" class="ws-leave-requests-box">
              <div class="ws-leave-requests-head">
                <strong>Pending leave requests ({{ activeWsPendingLeaveRequests.length }})</strong>
                <small>Approving removes workspace &amp; project access while preserving all historical tasks and expenses.</small>
              </div>
              <div v-for="req in activeWsPendingLeaveRequests" :key="req.id" class="ws-leave-req-row">
                <div class="ws-leave-req-info">
                  <strong>{{ req.userName }}</strong>
                  <small v-if="req.reason">"{{ req.reason }}"</small>
                  <small v-else>Requested to leave this workspace</small>
                </div>
                <div class="ws-leave-req-actions">
                  <button
                    type="button"
                    class="ws-confirm-btn"
                    :disabled="workspaceActionBusy"
                    @click="handleApproveLeaveRequest(req)"
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    class="ws-rename-cancel-btn"
                    :disabled="workspaceActionBusy"
                    @click="handleRejectLeaveRequest(req)"
                  >
                    Decline
                  </button>
                </div>
              </div>
            </div>

            <!-- Normal member inline safeguard panel: submit or withdraw a leave request -->
            <div v-if="activeWsPerms.canLeaveWorkspace && myPendingLeaveRequest" class="ws-leave-pending-banner">
              <div>
                <strong>Leave request pending owner approval</strong>
                <small>You keep access until approved. Historical tasks and financial records remain preserved.</small>
              </div>
              <button
                type="button"
                class="ws-rename-cancel-btn"
                :disabled="workspaceActionBusy"
                @click="handleWithdrawLeaveRequest(myPendingLeaveRequest)"
              >
                Withdraw request
              </button>
            </div>
            <form
              v-else-if="activeWsPerms.canLeaveWorkspace && leaveRequestOpen"
              class="ws-leave-form"
              @submit.prevent="submitLeaveWorkspaceRequest(activeTeamWorkspace)"
            >
              <strong>Request to leave "{{ activeTeamWorkspace.name }}"</strong>
              <small>Once approved by the owner, you will lose access to this workspace and its projects, while your historical work and financial records stay preserved. You can withdraw this request before approval.</small>
              <input
                v-model="leaveRequestReason"
                type="text"
                maxlength="300"
                placeholder="Optional note for the workspace owner (e.g. switched groups)"
                aria-label="Reason for leaving workspace"
                :disabled="workspaceActionBusy"
              />
              <div class="ws-leave-form-actions">
                <button type="submit" class="ws-leave-btn" :disabled="workspaceActionBusy">
                  <Icon name="LogOut" :size="13" />
                  <span>{{ workspaceActionBusy ? 'Submitting…' : 'Submit leave request' }}</span>
                </button>
                <button type="button" class="ws-rename-cancel-btn" :disabled="workspaceActionBusy" @click="leaveRequestOpen = false">
                  Cancel
                </button>
              </div>
            </form>

            <form v-if="activeWsPerms.canInvite" class="ws-invite-box" @submit.prevent="invitePersonToWorkspace">
              <input
                v-model="workspaceInviteEmail"
                type="email"
                required
                placeholder="Invite person by email (e.g. teammate@gmail.com)"
                aria-label="Invite email to workspace"
                :disabled="workspaceInviting || workspaceActionBusy"
              />
              <button type="submit" class="button primary" :disabled="workspaceInviting || workspaceActionBusy || !workspaceInviteEmail.trim()">
                <Icon name="UserPlus" :size="14" />
                <span>{{ workspaceInviting ? 'Inviting…' : 'Invite to workspace' }}</span>
              </button>
            </form>

            <div class="ws-member-rows">
              <div
                v-if="store.loadingWorkspaceMemberIds[activeTeamWorkspace.id] && !activeTeamWorkspace.membersHydrated"
                class="ws-members-skeleton"
                aria-busy="true"
                aria-label="Loading workspace members"
              >
                <div class="ws-skel-bar"></div>
                <div class="ws-skel-bar"></div>
                <div class="ws-skel-bar"></div>
              </div>
              <div v-else v-for="m in activeTeamWorkspace.members" :key="m.email || m.id || m.name" class="ws-member-row">
                <span class="avatar" :style="{ background: m.color }">{{ m.initials }}</span>
                <div class="ws-member-info">
                  <strong>{{ m.name }}</strong>
                  <small>{{ ['invited', 'pending'].includes(m.status) ? `${m.email || 'Invited'} · Waiting to confirm` : (m.email || 'Member') }}</small>
                </div>
                <button
                  v-if="['invited', 'pending'].includes(m.status) && auth.user?.email && m.email && m.email.toLowerCase() === auth.user.email.toLowerCase()"
                  type="button"
                  class="ws-confirm-btn"
                  :disabled="workspaceActionBusy"
                  @click="store.confirmMyWorkspaceInvite({ workspaceId: activeTeamWorkspace.id, member: m })"
                >
                  Confirm
                </button>
                <span
                  class="ws-status-pill"
                  :class="['invited', 'pending'].includes(m.status) ? 'is-invited' : (m.role === 'owner' ? 'is-owner' : 'is-member')"
                >
                  {{ ['invited', 'pending'].includes(m.status) ? 'Pending' : (m.role === 'owner' ? 'Owner' : 'Member') }}
                </span>
                <button
                  v-if="activeWsPerms.canRemoveTarget(m)"
                  type="button"
                  class="ws-remove-member-btn"
                  :disabled="workspaceActionBusy"
                  :aria-label="isWorkspacePendingStatus(m.status) ? `Cancel invitation for ${m.email || m.name}` : `Remove ${m.name} from workspace`"
                  @click="confirmRemoveMember(m)"
                >
                  <Icon name="Trash2" :size="13" />
                  <span>{{ isWorkspacePendingStatus(m.status) ? 'Cancel invite' : 'Remove' }}</span>
                </button>
                <button
                  v-else-if="activeWsPerms.canLeaveWorkspace && activeWsPerms.isSelfMember(m) && !myPendingLeaveRequest"
                  type="button"
                  class="ws-leave-btn"
                  :disabled="workspaceActionBusy"
                  :aria-label="`Request to leave ${activeTeamWorkspace.name}`"
                  @click="activeTeamWorkspace.source === 'workspace' ? (leaveRequestOpen = !leaveRequestOpen) : confirmLeaveWorkspace(activeTeamWorkspace)"
                >
                  <Icon name="LogOut" :size="13" />
                  <span>{{ activeTeamWorkspace.source === 'workspace' ? 'Request to leave' : (workspaceActionBusy ? 'Leaving…' : 'Leave workspace') }}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Reusable confirmation modal (Remove member) -->
    <ConfirmModal
      :open="removeMemberModal.open"
      title="Remove member?"
      confirm-label="Remove member"
      confirm-icon="Trash2"
      @close="closeRemoveMemberModal"
      @confirm="executeRemoveMember"
    >
      Are you sure you want to remove
      <strong>{{ removeMemberModal.member?.name }}</strong> from this workspace?
      They will lose access to shared tasks, schedules, and budgets.
    </ConfirmModal>

    <!-- Reusable confirmation modal (Delete current project) -->
    <ConfirmModal
      :open="Boolean(projectPendingDelete)"
      title="Delete project?"
      confirm-label="Delete project"
      confirm-icon="Trash2"
      @close="cancelProjectDelete"
      @confirm="executeProjectDelete"
    >
      Are you sure you want to delete
      <strong>{{ projectPendingDelete?.name }}</strong>?
      Its tasks, expenses, and schedule will be removed for everyone.
    </ConfirmModal>
  </div>
</template>

<style scoped>
/* Seamless aurora-tinted workspace shell, resizable & collapsible sidebar, compact topbar */
.workspace-shell {
  --page-gutter: clamp(18px, 2.2vw, 30px);
  font-family: 'Plus Jakarta Sans', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  color: var(--theme-ink, #172650);
  padding: 10px 10px 10px 0;
  background: var(--theme-shell-bg);
  grid-template-columns: var(--workspace-nav-width, 240px) minmax(0, 1fr);
  transition: grid-template-columns 220ms cubic-bezier(0.22, 1, 0.36, 1);
}

.workspace-shell.is-resizing {
  transition: none;
}

.workspace-shell .sidebar {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  padding: 14px 12px 14px 14px;
  border-radius: 0;
  background: transparent;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: thin;
  scrollbar-color: #c5d3eb transparent;
}

.sidebar-label {
  transition: opacity 160ms ease;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.workspace-brand-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 2px 4px 16px;
  min-height: 36px;
}

.workspace-shell .brand {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  padding: 2px 0;
  min-width: 0;
  font-size: 18px;
  font-weight: 800;
  letter-spacing: -0.04em;
  color: var(--theme-sidebar-brand, #223457);
}

.workspace-shell .brand-dot {
  color: var(--theme-accent, #6255dc);
}

.sidebar-collapse-btn {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  color: var(--theme-sidebar-link, #4d5f84);
  flex-shrink: 0;
  transition: background 150ms ease, color 150ms ease;
}

.sidebar-collapse-btn:hover {
  background: var(--theme-sidebar-hover-bg, rgba(255, 255, 255, 0.72));
  color: var(--theme-sidebar-active-ink, #223457);
}

.sidebar-project-block {
  margin-bottom: 18px;
}

.workspace-shell .workspace-label {
  font-size: 10.5px;
  font-weight: 650;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: var(--theme-sidebar-section, #68789b);
  margin: 2px 12px 8px;
}

.workspace-shell .sidebar nav {
  display: grid;
  gap: 4px;
}

.workspace-shell .sidebar nav a {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 38px;
  padding: 8px 13px;
  border-radius: 999px;
  border: 1px solid transparent;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--theme-sidebar-link, #3f4f74);
  white-space: nowrap;
  overflow: hidden;
  transition: background 150ms ease, color 150ms ease, border-color 150ms ease, box-shadow 150ms ease;
}

.workspace-shell .sidebar nav a:hover {
  background: var(--theme-sidebar-hover-bg, rgba(255, 255, 255, 0.56));
  color: var(--theme-sidebar-active-ink, #172650);
}

.workspace-shell .sidebar nav a.router-link-exact-active {
  background: var(--theme-sidebar-active-bg, rgba(255, 255, 255, 0.9));
  border-color: var(--theme-sidebar-active-border, rgba(255, 255, 255, 0.98));
  color: var(--theme-sidebar-active-ink, #172650);
  font-weight: 600;
  box-shadow: var(--theme-sidebar-active-shadow, 0 3px 12px rgba(34, 52, 87, 0.08), inset 0 1px 0 #ffffff);
}

.workspace-shell .sidebar nav a.router-link-exact-active svg {
  color: var(--theme-accent, #3858c8);
}

.workspace-shell .nav-count {
  margin-left: auto;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--theme-nav-count-bg, #fef3c7);
  color: var(--theme-nav-count-ink, #92400e);
  font-size: 11px;
  font-weight: 650;
  flex-shrink: 0;
}

.workspace-shell .sidebar-secondary {
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid var(--theme-divider, rgba(196, 210, 234, 0.72));
  min-width: 0;
  max-width: 100%;
}

.workspace-shell .sidebar-people {
  display: flex;
  align-items: center;
  margin: 8px 10px 7px;
  padding-left: 4px;
}

.workspace-shell .sidebar-people .avatar {
  width: 26px;
  height: 26px;
  font-size: 9px;
  font-weight: 600;
  border: 2px solid var(--theme-avatar-ring, #eaf0fb);
  margin-left: -4px;
}

.workspace-shell .team-meta {
  display: block;
  margin: 0 10px 6px;
  font-size: 11px;
  color: var(--theme-sidebar-section, #6b7d9d);
}

.workspace-shell .sidebar-help {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 35px;
  padding: 7px 12px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--theme-sidebar-link, #46577b);
  font-size: 12.5px;
  font-weight: 500;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  transition: background 150ms ease, color 150ms ease;
}

.workspace-shell .sidebar-help:hover {
  background: var(--theme-sidebar-hover-bg, rgba(255, 255, 255, 0.58));
  color: var(--theme-sidebar-active-ink, #172650);
}

/* Profile and settings sidebar item — active pill while on /profile */
.workspace-shell .sidebar-profile-link {
  text-decoration: none;
}
.workspace-shell .sidebar-profile-link.sidebar-profile-active {
  background: #eef2ff;
  color: #3b82f6;
  font-weight: 600;
}

.workspace-shell .sidebar-bottom {
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px solid var(--theme-divider, rgba(188, 200, 232, 0.58));
  display: grid;
  gap: 2px;
}

/* Collapsed sidebar state */
.workspace-shell .sidebar.collapsed {
  padding: 14px 8px;
  align-items: center;
}

.workspace-shell .sidebar.collapsed .sidebar-label {
  opacity: 0;
  width: 0;
  margin: 0;
  padding: 0;
  pointer-events: none;
}

.workspace-shell .sidebar.collapsed .workspace-brand-row {
  flex-direction: column;
  gap: 8px;
  margin: 2px 0 14px;
  width: 100%;
}

.workspace-shell .sidebar.collapsed .brand {
  justify-content: center;
  gap: 0;
}

.workspace-shell .sidebar.collapsed .sidebar-collapse-btn {
  width: 36px;
  height: 30px;
  background: var(--theme-sidebar-collapsed-btn-bg, rgba(255, 255, 255, 0.62));
  border: 1px solid var(--theme-sidebar-collapsed-btn-border, rgba(206, 219, 241, 0.85));
}

.workspace-shell .sidebar.collapsed .sidebar-collapse-btn:hover {
  background: var(--theme-sidebar-collapsed-btn-hover, #ffffff);
}

.workspace-shell .sidebar.collapsed .sidebar-project-block {
  width: 100%;
  display: flex;
  justify-content: center;
  margin-bottom: 14px;
}

.workspace-shell .sidebar.collapsed .workspace-label {
  display: none;
}

.workspace-shell .sidebar.collapsed nav {
  width: 100%;
  justify-items: center;
  gap: 6px;
}

.workspace-shell .sidebar.collapsed nav a,
.workspace-shell .sidebar.collapsed .sidebar-help {
  width: 40px;
  height: 40px;
  min-height: 40px;
  padding: 0;
  gap: 0;
  justify-content: center;
  border-radius: 999px;
}

.workspace-shell .sidebar.collapsed .nav-count {
  position: absolute;
  top: 3px;
  right: 3px;
  min-width: 15px;
  height: 15px;
  padding: 0 3px;
  font-size: 9px;
  display: grid;
  place-items: center;
}

.workspace-shell .sidebar.collapsed .sidebar-secondary {
  width: 100%;
  margin-top: 12px;
  padding-top: 12px;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.workspace-shell .sidebar.collapsed .sidebar-people {
  flex-direction: column;
  margin: 0;
  padding: 0;
}

.workspace-shell .sidebar.collapsed .sidebar-people .avatar {
  margin-left: 0;
  margin-top: -6px;
}

.workspace-shell .sidebar.collapsed .sidebar-people .avatar:first-child {
  margin-top: 0;
}

.workspace-shell .sidebar.collapsed .sidebar-bottom {
  width: 100%;
  justify-items: center;
  gap: 4px;
}

/* Draggable resize handle */
.sidebar-resizer {
  position: absolute;
  top: 14px;
  right: -2px;
  bottom: 14px;
  width: 9px;
  cursor: col-resize;
  z-index: 25;
  display: flex;
  align-items: center;
  justify-content: center;
  touch-action: none;
}

.sidebar-resizer::after {
  content: '';
  width: 2px;
  height: 100%;
  border-radius: 99px;
  background: transparent;
  transition: background 150ms ease, width 150ms ease;
}

.sidebar-resizer:hover::after,
.sidebar-resizer:focus-visible::after,
.workspace-shell.is-resizing .sidebar-resizer::after {
  width: 3px;
  background: var(--theme-accent, #5b7fe0);
}

.sidebar-resizer:focus-visible {
  outline: none;
}

/* Floating tooltip for collapsed sidebar */
.sidebar-tooltip {
  position: fixed;
  transform: translateY(-50%);
  z-index: 100;
  pointer-events: none;
  padding: 5px 10px;
  border-radius: 7px;
  background: var(--theme-tooltip-bg, #172650);
  color: var(--theme-tooltip-ink, #ffffff);
  border: 1px solid var(--theme-tooltip-border, transparent);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  box-shadow: 0 8px 20px rgba(23, 38, 80, 0.22);
}

/* Large rounded main workspace surface */
.workspace-shell .app-main {
  border-radius: 20px;
  border: 1px solid var(--theme-border, #dce5f3);
  background: var(--theme-surface-canvas, #ffffff);
  box-shadow: var(--theme-main-shadow, 0 6px 28px rgba(23, 38, 80, 0.055));
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: thin;
  scrollbar-color: var(--theme-border-strong, #cbd7ea) transparent;
}

/* Compact, aligned top navigation */
.workspace-shell .topbar {
  height: 52px;
  padding: 0 var(--page-gutter);
  border-bottom: 1px solid var(--theme-topbar-border, #eef2f8);
  background: var(--theme-topbar-bg, rgba(255, 255, 255, 0.96));
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.workspace-shell .breadcrumb {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--theme-ink-muted, #6c7c9a);
  min-width: 0;
}

.workspace-shell .breadcrumb-project {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.workspace-shell .breadcrumb strong {
  font-weight: 600;
  color: var(--theme-ink, #172650);
  white-space: nowrap;
}

.workspace-shell .top-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.workspace-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--theme-pill-bg, var(--theme-accent-soft, #f2f5fc));
  border: 1px solid var(--theme-border, #e2e9f6);
  color: var(--theme-pill-ink, #4c6084);
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
}

.workspace-status-pill i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #64748b;
}

.workspace-status-pill.shared i {
  background: #10b981;
}

.top-icon-btn {
  width: 34px;
  height: 34px;
  border-radius: 9px;
  color: var(--theme-ink-muted, #4c6084);
}

.top-icon-btn:hover {
  background: var(--theme-surface-raised, #f1f5fc);
  color: var(--theme-ink, #172650);
}

.topbar-account-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 3px 10px 3px 4px;
  border: 1px solid var(--theme-border, #e2e9f6);
  border-radius: 999px;
  background: var(--theme-pill-bg, var(--theme-accent-soft, #f8fafe));
  color: var(--theme-ink, #1b2d58);
  font-size: 12.5px;
  font-weight: 600;
  transition: background 150ms ease, border-color 150ms ease;
}

.topbar-account-btn:hover {
  background: var(--theme-surface-raised, var(--theme-accent-soft-hover, #eef3fc));
  border-color: var(--theme-border-strong, #cfdcf2);
}

.topbar-account-btn .account-avatar {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 0;
  background: var(--theme-avatar-bg, linear-gradient(135deg, #d7e4fc, #e6ddfc));
  color: var(--theme-avatar-ink, var(--theme-primary, #213770));
  font-size: 10.5px;
  font-weight: 700;
  display: grid;
  place-items: center;
}

.topbar-account-name {
  max-width: 130px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.workspace-shell .popover {
  background: var(--theme-surface-overlay, #ffffff);
  border: 1px solid var(--theme-border, #dce5f4);
  box-shadow: var(--theme-overlay-shadow, 0 14px 36px rgba(23, 38, 80, 0.14));
  color: var(--theme-ink, #172650);
}

.topbar-profile-popover {
  width: 268px;
}

.profile-sub {
  display: block;
  font-size: 11.5px;
  color: var(--theme-ink-muted, #6b7d9d);
  margin-top: 2px;
}

.profile-popover-links {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--theme-border, #edf1f8);
}

.profile-popover-links a {
  font-size: 13px;
  font-weight: 600;
  color: var(--theme-accent-text, var(--theme-accent, #2f55c7));
}

.workspace-shell main {
  padding: 20px var(--page-gutter) 24px;
}

.workspace-shell .page-footer {
  padding: 16px var(--page-gutter) 22px;
  border-top: 1px solid var(--theme-topbar-border, #f1f4fa);
  color: var(--theme-ink-soft, #8b99b2);
}

.mobile-topbar-brand {
  display: none;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1 1 auto;
  text-decoration: none;
  color: var(--theme-ink, #172650);
}

.mobile-topbar-meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.15;
}

.mobile-topbar-project {
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--theme-ink, #172650);
}

.mobile-topbar-page {
  font-size: 10.5px;
  font-weight: 500;
  color: var(--theme-ink-muted, #6c7c9a);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

@media (min-width: 768px) and (max-width: 1023px) {
  .workspace-shell {
    padding: 8px 8px 8px 0;
    --page-gutter: clamp(16px, 2.2vw, 24px);
  }

  .workspace-shell .sidebar:not(.open) .sidebar-collapse-btn {
    width: 36px;
    height: 36px;
  }

  .workspace-shell .sidebar.open {
    position: fixed;
    inset: 0 auto 0 0;
    z-index: 50;
    width: min(272px, calc(100vw - 48px));
    padding: 18px 14px;
    align-items: stretch;
    border-radius: 0 20px 20px 0;
    background: var(--theme-mobile-sidebar-bg);
    box-shadow: 0 18px 50px rgba(23, 38, 80, 0.22);
    visibility: visible;
    transform: translateX(0);
  }

  .workspace-shell .sidebar.open .sidebar-close {
    display: grid;
    min-width: 40px;
    min-height: 40px;
  }

  .workspace-shell .scrim {
    display: block;
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.42);
    z-index: 45;
  }

  .sidebar-resizer {
    display: none;
  }
}

@media (max-width: 767px) {
  .workspace-shell {
    padding: 0;
    grid-template-columns: minmax(0, 1fr);
    transition: none;
  }

  .workspace-shell .app-main {
    border-radius: 0;
    border: 0;
    box-shadow: none;
  }

  .workspace-shell.menu-open .app-main {
    overflow: hidden;
  }

  .workspace-shell .scrim {
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.44);
    backdrop-filter: blur(2px);
    z-index: 45;
  }

  .workspace-shell .sidebar,
  .workspace-shell .sidebar.collapsed {
    position: fixed;
    inset: 0 auto 0 0;
    z-index: 50;
    width: min(280px, calc(100vw - 32px));
    padding: calc(16px + env(safe-area-inset-top, 0px)) 14px calc(18px + env(safe-area-inset-bottom, 0px));
    align-items: stretch;
    border-radius: 0 20px 20px 0;
    background: var(--theme-mobile-sidebar-bg);
    box-shadow: 0 18px 50px rgba(23, 38, 80, 0.2);
    transform: translateX(-105%);
    visibility: hidden;
    transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1), visibility 220ms;
  }

  .workspace-shell .sidebar.open,
  .workspace-shell .sidebar.collapsed.open {
    transform: translateX(0);
    visibility: visible;
  }

  .workspace-shell .sidebar.collapsed .sidebar-label {
    opacity: 1;
    width: auto;
    pointer-events: auto;
  }

  .workspace-shell .sidebar.collapsed .workspace-brand-row {
    flex-direction: row;
  }

  .workspace-shell .sidebar.collapsed .workspace-label {
    display: block;
  }

  .workspace-shell .sidebar.collapsed .sidebar-project-block {
    justify-content: stretch;
  }

  .workspace-shell .sidebar.collapsed nav {
    justify-items: stretch;
  }

  .workspace-shell .sidebar.collapsed nav a,
  .workspace-shell .sidebar.collapsed .sidebar-help,
  .workspace-shell .sidebar nav a,
  .workspace-shell .sidebar .sidebar-help {
    width: 100%;
    height: auto;
    min-height: 44px;
    padding: 9px 12px;
    gap: 10px;
    justify-content: flex-start;
  }

  .workspace-shell .sidebar-ws-project-item,
  .workspace-shell .sidebar-ws-new-proj {
    min-height: 40px;
  }

  .workspace-shell .sidebar-close {
    min-width: 44px;
    min-height: 44px;
  }

  .workspace-shell .sidebar.collapsed .nav-count {
    position: static;
    min-width: 0;
    height: auto;
    padding: 1px 6px;
    font-size: 11px;
  }

  .workspace-shell .sidebar.collapsed .sidebar-secondary {
    align-items: stretch;
  }

  .workspace-shell .sidebar.collapsed .sidebar-people {
    flex-direction: row;
    margin: 8px 10px 7px;
  }

  .workspace-shell .sidebar.collapsed .sidebar-people .avatar {
    margin-top: 0;
    margin-left: -4px;
  }

  .workspace-shell .sidebar.collapsed .sidebar-bottom {
    justify-items: stretch;
  }

  .sidebar-collapse-btn,
  .sidebar-resizer,
  .sidebar-tooltip,
  .workspace-status-pill,
  .topbar-account-name,
  .workspace-shell .breadcrumb {
    display: none;
  }

  .mobile-topbar-brand {
    display: inline-flex;
  }

  .mobile-toggle {
    min-width: 42px;
    min-height: 42px;
  }

  .top-icon-btn {
    width: 40px;
    height: 40px;
  }

  .topbar-account-btn {
    padding: 4px;
    min-width: 40px;
    min-height: 40px;
    justify-content: center;
  }

  .workspace-shell .topbar {
    padding: 0 12px;
    height: 54px;
    gap: 8px;
  }

  .workspace-shell main {
    padding: 14px 12px 20px;
  }

  .workspace-shell .topbar .popover {
    position: fixed;
    top: 58px;
    left: 12px;
    right: 12px;
    width: auto;
    max-width: none;
    max-height: calc(100dvh - 76px);
    overflow-y: auto;
  }

  .syncy-resize-handle {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .workspace-shell,
  .sidebar-label,
  .sidebar-resizer::after,
  .syncy-poke-bubble {
    transition: none;
    animation: none;
  }
}

.syncy-poke-bubble {
  position: absolute;
  bottom: calc(100% + 6px);
  right: 2px;
  white-space: nowrap;
  background: var(--theme-surface-overlay, #ffffff);
  color: var(--theme-ink, #172d50);
  border: 1px solid var(--theme-border, #dbe4f0);
  border-radius: 14px 14px 4px 14px;
  padding: 6px 11px;
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: -0.01em;
  box-shadow: 0 6px 18px rgba(23, 45, 80, 0.14);
  cursor: pointer;
  animation: syncyPokeFloat 2.8s ease-in-out infinite;
  transition: transform 0.16s ease, box-shadow 0.16s ease, border-color 0.16s ease;
}

.syncy-poke-bubble::after {
  content: '';
  position: absolute;
  bottom: -6px;
  right: 16px;
  width: 10px;
  height: 10px;
  background: var(--theme-surface-overlay, #ffffff);
  border-right: 1px solid var(--theme-border, #dbe4f0);
  border-bottom: 1px solid var(--theme-border, #dbe4f0);
  transform: rotate(45deg);
}

.syncy-poke-bubble:hover {
  border-color: #93b4e8;
  box-shadow: 0 8px 22px rgba(29, 78, 216, 0.18);
  transform: translateY(-2px);
}

.syncy-drag-handle {
  cursor: grab;
  user-select: none;
  touch-action: none;
}

.syncy-chat.is-dragging .syncy-drag-handle {
  cursor: grabbing;
}

.syncy-chat.is-resizing {
  user-select: none;
}

.syncy-resize-handle {
  position: absolute;
  width: 16px;
  height: 16px;
  cursor: nwse-resize;
  touch-action: none;
  z-index: 3;
}

.syncy-resize-nw {
  top: 2px;
  left: 2px;
  border-top-left-radius: 12px;
}

.syncy-resize-se {
  bottom: 2px;
  right: 2px;
  border-bottom-right-radius: 12px;
}

.syncy-resize-se::after {
  content: '';
  position: absolute;
  right: 4px;
  bottom: 4px;
  width: 8px;
  height: 8px;
  border-right: 2px solid #cbd5e1;
  border-bottom: 2px solid #cbd5e1;
  border-bottom-right-radius: 2px;
}

.syncy-resize-se:hover::after {
  border-color: #64748b;
}

@keyframes syncyPokeFloat {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-3px); }
}

.syncy-starter-groups {
  display: grid;
  gap: 12px;
  width: 100%;
  margin-top: 10px;
  text-align: left;
}

.syncy-starter-group small {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 10.5px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--theme-ink-muted, #475569);
  margin-bottom: 7px;
}

.starter-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  display: inline-block;
}

.starter-dot.rag {
  background: var(--theme-accent, #2563EB);
}

.starter-dot.dist {
  background: #7C3AED;
}

.syncy-starter-chips {
  display: grid;
  gap: 6px;
}

.syncy-starter-btn {
  appearance: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 8px 12px;
  border: 1px solid var(--theme-border, #DCE5F2);
  border-radius: 10px;
  background: var(--theme-starter-bg, linear-gradient(180deg, #FFFFFF 0%, #F8FAFF 100%));
  color: var(--theme-ink, #1E293B);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.35;
  text-align: left;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(23, 45, 80, 0.04);
  transition: transform 0.15s ease, border-color 0.15s ease, background 0.15s ease, box-shadow 0.15s ease, color 0.15s ease;
}

.syncy-starter-btn svg {
  flex-shrink: 0;
  color: var(--theme-accent, #2563EB);
  opacity: 0.8;
  transition: transform 0.15s ease, opacity 0.15s ease;
}

.syncy-starter-btn:hover {
  background: var(--theme-surface-raised, #EFF6FF);
  border-color: var(--theme-accent, #93C5FD);
  color: var(--theme-ink, #1D4ED8);
  transform: translateY(-1px);
  box-shadow: 0 4px 10px rgba(37, 99, 235, 0.1);
}

.syncy-starter-btn:hover svg {
  opacity: 1;
  transform: translateX(2px);
}

.syncy-starter-btn.dist {
  border-color: var(--theme-border, #E9D5FF);
  background: var(--theme-starter-dist-bg, linear-gradient(180deg, #FFFFFF 0%, #FAF7FF 100%));
}

.syncy-starter-btn.dist svg {
  color: var(--theme-accent, #7C3AED);
}

.syncy-starter-btn.dist:hover {
  background: var(--theme-surface-raised, #F5F3FF);
  border-color: var(--theme-accent, #C4B5FD);
  color: var(--theme-ink, #6D28D9);
  box-shadow: 0 4px 10px rgba(124, 58, 237, 0.1);
}

/* Lightweight workspace switching skeleton & owner/member action pills (matches active theme tokens) */
.workspace-switch-skeleton {
  display: grid;
  gap: 16px;
  padding: 6px 0 18px;
}

.ws-skel-grid {
  display: grid;
  grid-template-columns: 2fr 1fr 1fr;
  gap: 12px;
}

.ws-skel-bar,
.ws-skel-card {
  border-radius: 14px;
  background: var(--theme-surface-subtle, rgba(148, 163, 184, 0.14));
  border: 1px solid var(--theme-border, rgba(148, 163, 184, 0.18));
  animation: ws-skel-pulse 1.2s ease-in-out infinite;
}

.ws-skel-title {
  width: 220px;
  height: 28px;
  border-radius: 8px;
}

.ws-skel-card {
  height: 118px;
}

.ws-skel-wide {
  height: 240px;
}

.ws-list-skeleton {
  display: grid;
  gap: 8px;
  padding: 6px 0;
}

.ws-list-skeleton .ws-skel-bar {
  height: 52px;
  border-radius: 10px;
}

.ws-members-skeleton {
  display: grid;
  gap: 8px;
}

.ws-members-skeleton .ws-skel-bar {
  height: 48px;
  border-radius: 10px;
}

@keyframes ws-skel-pulse {
  0%, 100% { opacity: 0.55; }
  50% { opacity: 0.92; }
}

.ws-title-row {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ws-rename-btn,
.ws-rename-cancel-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 9px;
  border-radius: 999px;
  border: 1px solid var(--theme-border, #d8e1ee);
  background: var(--theme-surface-raised, #f8fafc);
  color: var(--theme-ink-muted, #475569);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}

.ws-rename-btn:hover,
.ws-rename-cancel-btn:hover {
  color: var(--theme-ink, #1e293b);
  border-color: var(--theme-accent, #7fa7f0);
}

.ws-rename-form {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin-bottom: 4px;
}

.ws-rename-form input {
  padding: 5px 9px;
  border-radius: 8px;
  border: 1px solid var(--theme-border, #cbd5e1);
  background: var(--theme-surface-input, #ffffff);
  color: var(--theme-ink, #0f172a);
  font-size: 13px;
}

.ws-rename-error {
  margin: 2px 0 0;
  width: 100%;
  font-size: 11.5px;
  font-weight: 500;
  color: #dc2626;
}

.ws-leave-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border-radius: 8px;
  border: 1px solid rgba(220, 38, 38, 0.28);
  background: rgba(220, 38, 38, 0.08);
  color: #dc2626;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.ws-leave-btn:hover:not(:disabled) {
  background: rgba(220, 38, 38, 0.14);
  border-color: rgba(220, 38, 38, 0.48);
}

.ws-leave-btn:disabled,
.ws-remove-member-btn:disabled,
.ws-delete-team-btn:disabled {
  opacity: 0.52;
  cursor: not-allowed;
}

@media (prefers-reduced-motion: reduce) {
  .ws-skel-bar,
  .ws-skel-card {
    animation: none;
  }
}
</style>
