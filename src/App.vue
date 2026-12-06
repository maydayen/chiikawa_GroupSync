<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-vue-next'
import { endDemoSession } from './stores/demoSession'
import { isDemoMode } from './services/supabase'
import { useProjectStore } from './stores/project'
import { useCalendarStore } from './stores/calendar'
import { useAuthStore } from './stores/auth'
import { refineTasksInConversation } from './services/gemini'
import { effortHours } from './stores/planner.js'
import Icon from './components/Icon.vue'
import Otter from './components/Otter.vue'
import SynkitaLogo from './components/SynkitaLogo.vue'
import ProjectSwitcher from './components/ProjectSwitcher.vue'

const SIDEBAR_DEFAULT = 240
const SIDEBAR_MIN = 200
const SIDEBAR_MAX = 320
const SIDEBAR_COLLAPSED = 68
const WIDTH_STORAGE_KEY = 'synkita:sidebar-width'
const COLLAPSED_STORAGE_KEY = 'synkita:sidebar-collapsed'

const calendar = useCalendarStore()
const syncyChatInput = ref('')
const syncyLoading = ref(false)
const syncyError = ref('')
const lastSyncyText = ref('')
const syncyChatScroll = ref(null)
const quickSyncyPrompts = [
  'Balance workload evenly across the team',
  'Add a final review and QA task',
  'Break down the largest task into smaller steps'
]

async function scrollSyncyChat() {
  await nextTick()
  if (syncyChatScroll.value) syncyChatScroll.value.scrollTop = syncyChatScroll.value.scrollHeight
}

const showSyncyPoke = computed(() => route.path === '/distribution' && store.distributionStage === 'analysis' && !store.assistantOpen)

function openSyncyChat() {
  store.assistantOpen = !store.assistantOpen
  if (store.assistantOpen) scrollSyncyChat()
}

async function sendSyncyMessage(textOverride) {
  const text = String(typeof textOverride === 'string' ? textOverride : syncyChatInput.value).trim()
  if (!text || syncyLoading.value) return
  if (typeof textOverride !== 'string') syncyChatInput.value = ''
  const baseTasks = store.distributedTasks.length ? store.distributedTasks : store.projectTasks
  const before = baseTasks.map(t => ({ ...t }))
  lastSyncyText.value = text
  store.analysisMessages.push({ id: 'u-' + Date.now(), role: 'user', text })
  syncyLoading.value = true
  syncyError.value = ''
  await scrollSyncyChat()
  try {
    const allTasks = [...store.projectTasks, ...store.distributedTasks]
    const workloadSnapshot = {
      today: store.today,
      eventsCount: calendar.events.filter(e => e.project === store.selected).length,
      members: store.members.map(m => {
        const owned = allTasks.filter(t => t.owner === m.name)
        return { member: m.name, taskCount: owned.length, totalPoints: owned.reduce((s, t) => s + effortHours(t?.effort), 0) }
      })
    }
    const result = await refineTasksInConversation({
      message: text,
      currentTasks: baseTasks,
      members: store.members,
      previousInteractionId: store.analysisInteractionId,
      projectName: store.project?.name || 'Project',
      today: store.today,
      workloadSnapshot
    })
    const changeLines = []
    if (Array.isArray(result?.newTasks) && result.newTasks.length) {
      for (const nt of result.newTasks) {
        await store.addTask({ title: nt.title, owner: nt.owner, due: nt.due || store.today, priority: nt.priority || 'Medium', description: nt.description || '', effort: nt.effort || '2h' })
        if (store.distributedTasks.length) store.distributedTasks.push({ ...nt, id: `ai-add-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` })
        changeLines.push(`+ Added "${nt.title}" (${nt.owner}, ${nt.priority || 'Medium'})`)
      }
    }
    if (Array.isArray(result?.tasks) && result.tasks.length) {
      const prevMap = new Map(before.map(t => [(t.title || '').toLowerCase(), t]))
      for (const t of result.tasks) {
        const prev = prevMap.get((t.title || '').toLowerCase())
        if (!prev) changeLines.push(`+ "${t.title}" (${t.owner}, ${t.priority})`)
        else {
          const diffs = []
          if (prev.owner !== t.owner) diffs.push(`owner: ${prev.owner} → ${t.owner}`)
          if (prev.priority !== t.priority) diffs.push(`priority: ${prev.priority} → ${t.priority}`)
          if (prev.due !== t.due) diffs.push(`due: ${prev.due || '—'} → ${t.due || '—'}`)
          if (diffs.length) changeLines.push(`• "${t.title}" (${diffs.join(', ')})`)
        }
      }
      store.distributedTasks = result.tasks.map(t => ({ ...t }))
      store.analysisSummary = result.summary || store.analysisSummary
    }
    store.analysisInteractionId = result?.interactionId || store.analysisInteractionId
    const header = changeLines.length ? `Modified:\n${changeLines.join('\n')}` : 'Reviewed current tasks.'
    const body = result?.reply || result?.summary || ''
    store.analysisMessages.push({ id: 'a-' + Date.now(), role: 'assistant', text: body ? `${header}\n\n${body}` : header })
  } catch (err) {
    syncyError.value = err?.message || 'Failed to update tasks with Gemini AI.'
  } finally {
    syncyLoading.value = false
    await scrollSyncyChat()
  }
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

const menu = ref(false)
const notifications = ref(false)
const profile = ref(false)
const teamPanel = ref(false)
const inviteEmail = ref('')
const inviting = ref(false)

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
const initials = computed(() => (accountName.value ? accountName.value.slice(0, 2).toUpperCase() : 'SY'))

const shellStyle = computed(() => ({
  '--workspace-nav-width': `${sidebarCollapsed.value ? SIDEBAR_COLLAPSED : sidebarWidth.value}px`
}))

watch(sidebarWidth, (val) => {
  try {
    window.localStorage.setItem(WIDTH_STORAGE_KEY, String(val))
  } catch {
    // Ignore storage errors
  }
})

watch(sidebarCollapsed, (collapsed) => {
  if (collapsed) teamPanel.value = false
  tooltip.visible = false
  try {
    window.localStorage.setItem(COLLAPSED_STORAGE_KEY, collapsed ? '1' : '0')
  } catch {
    // Ignore storage errors
  }
})

function toggleCollapse() {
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
  if (!sidebarCollapsed.value) return
  const rect = event.currentTarget.getBoundingClientRect()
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

function goNewProject() {
  menu.value = false
  router.push('/setup?create=1')
}

async function confirmDelete() {
  const name = store.project?.name || 'this project'
  if (!window.confirm(`Delete "${name}"? Its tasks, expenses, and schedule will be removed for everyone.`)) return
  await store.deleteProject(store.selected)
}

async function sendInvite() {
  if (!inviteEmail.value.trim()) return
  inviting.value = true
  const ok = await store.inviteMember(inviteEmail.value.trim())
  inviting.value = false
  if (ok) inviteEmail.value = ''
}

// Signed-in users load the team's shared content on mount and right after login.
let workspaceLoadedFor = null
async function syncSharedWorkspace() {
  if (isDemoMode || !auth.isSignedIn || !auth.user?.id) {
    if (!auth.isSignedIn) workspaceLoadedFor = null
    return
  }
  if (store.loadingShared || workspaceLoadedFor === auth.user.id) return
  workspaceLoadedFor = auth.user.id
  await store.loadWorkspace()
}

onMounted(async () => {
  window.addEventListener('pointerdown', onDocumentPointerDown)
  if (!auth.ready && !isDemoMode) await auth.init()
  await syncSharedWorkspace()
})

watch(() => auth.isSignedIn, () => {
  syncSharedWorkspace()
})

onBeforeUnmount(() => {
  stopResize()
  window.removeEventListener('pointerdown', onDocumentPointerDown)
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
  store.unsubscribeRealtime()
  router.push('/')
}
</script>

<template>
  <RouterView v-if="route.meta.public" />
  <div
    v-else
    class="workspace-shell"
    :class="{ 'is-collapsed': sidebarCollapsed, 'is-resizing': isResizing }"
    :style="shellStyle"
  >
    <a class="skip" href="#main" @click.prevent="$el.querySelector('main').focus()">Skip to content</a>
    <div v-if="menu" class="scrim" @click="menu = false"></div>

    <aside class="sidebar" :class="{ open: menu, collapsed: sidebarCollapsed }" @keydown.esc="menu = false">
      <div class="workspace-brand-row">
        <RouterLink
          to="/dashboard"
          class="brand"
          :aria-label="sidebarCollapsed ? 'Synkita Overview' : undefined"
          @click="menu = false"
          @mouseenter="showTooltip($event, 'Synkita')"
          @mouseleave="hideTooltip"
          @focus="showTooltip($event, 'Synkita')"
          @blur="hideTooltip"
        >
          <SynkitaLogo :size="sidebarCollapsed ? 28 : 27" />
          <span class="sidebar-label brand-text">Synkita<span class="brand-dot">.</span></span>
        </RouterLink>
        <button
          type="button"
          class="icon-button sidebar-collapse-btn"
          :aria-label="sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'"
          :aria-expanded="!sidebarCollapsed"
          :title="sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'"
          @click="toggleCollapse"
          @mouseenter="showTooltip($event, 'Expand sidebar')"
          @mouseleave="hideTooltip"
          @focus="showTooltip($event, 'Expand sidebar')"
          @blur="hideTooltip"
        >
          <component :is="sidebarCollapsed ? PanelLeftOpen : PanelLeftClose" :size="16" aria-hidden="true" />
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
          :collapsed="sidebarCollapsed && !menu"
          :can-delete="canDeleteProject"
          :show-new-project="showNewProject"
          @select="switchProjectById"
          @new-project="goNewProject"
          @delete-project="confirmDelete"
          @tooltip-enter="showTooltip"
          @tooltip-leave="hideTooltip"
        />
        <button
          v-if="showNewProject && !(sidebarCollapsed && !menu)"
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
          :aria-label="sidebarCollapsed ? label : undefined"
          :title="sidebarCollapsed ? label : undefined"
          @click="menu = false"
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
        <p class="workspace-label">Your team</p>
        <div
          class="sidebar-people"
          :title="sidebarCollapsed ? `${store.teamWithInvites.length} team members` : undefined"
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
        <div v-if="!sidebarCollapsed" class="team-manage">
          <button type="button" class="sidebar-help" @click="teamPanel = !teamPanel">
            <Icon :name="teamPanel ? 'X' : 'UserPlus'" :size="15" />
            <span class="sidebar-label">{{ teamPanel ? 'Close' : 'Add member' }}</span>
          </button>
          <form v-if="teamPanel" class="invite-form" @submit.prevent="sendInvite">
            <label>
              Add by email
              <input v-model="inviteEmail" type="email" required placeholder="teammate@gmail.com" />
            </label>
            <button class="button primary" type="submit" :disabled="inviting">{{ inviting ? 'Inviting…' : 'Send invite' }}</button>
            <p v-if="store.invites.length" class="invite-list">
              <span v-for="i in store.invites" :key="i.id" class="invite-chip">
                {{ i.email }}
                <button type="button" class="invite-remove" :aria-label="`Remove invite for ${i.email}`" @click="store.removeInvite(i.id)">
                  <Icon name="X" :size="12" />
                </button>
              </span>
            </p>
          </form>
        </div>
      </div>

      <div class="sidebar-bottom">
        <button
          type="button"
          class="sidebar-help"
          :aria-label="sidebarCollapsed ? 'Workspace guide' : undefined"
          :title="sidebarCollapsed ? 'Workspace guide' : undefined"
          @click="
            store.notify(
              isDemoMode
                ? 'Local workspace: edits are stored in this browser. Sign in to sync this space with your team.'
                : 'Shared workspace: every change is saved for all team members instantly.'
            )
          "
          @mouseenter="showTooltip($event, 'Workspace guide')"
          @mouseleave="hideTooltip"
          @focus="showTooltip($event, 'Workspace guide')"
          @blur="hideTooltip"
        >
          <Icon name="CircleHelp" :size="16" />
          <span class="sidebar-label">Workspace guide</span>
        </button>
        <RouterLink
          class="sidebar-help"
          to="/"
          :aria-label="sidebarCollapsed ? 'Back to welcome' : undefined"
          :title="sidebarCollapsed ? 'Back to welcome' : undefined"
          @click="leave"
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
        v-if="!sidebarCollapsed"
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
      v-if="sidebarCollapsed && tooltip.visible"
      class="sidebar-tooltip"
      role="tooltip"
      :style="{ top: tooltip.top + 'px', left: tooltip.left + 'px' }"
    >
      {{ tooltip.text }}
    </div>

    <div ref="workspaceScroll" class="app-main">
      <header class="topbar">
        <button type="button" class="icon-button mobile-toggle" aria-label="Toggle navigation" :aria-expanded="menu" @click="menu = !menu">
          <Icon name="Menu" :size="19" />
        </button>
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
              <div v-if="store.notifications.length" class="notif-list">
                <p v-for="n in store.notifications.slice(0, 8)" :key="n.id" class="notif-item">{{ n.message }}</p>
              </div>
              <p v-else>{{ store.late.length ? `${store.late.length} task needs a deadline check.` : 'You are all caught up.' }}</p>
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
                <RouterLink v-if="!auth.isSignedIn && isDemoMode" to="/login" @click="profile = false">Sign in to sync</RouterLink>
                <RouterLink to="/" @click="leave">{{ auth.isSignedIn ? 'Sign out' : 'Exit workspace' }}</RouterLink>
              </div>
            </div>
          </div>
        </div>
      </header>

      <main id="main" tabindex="-1">
        <RouterView v-slot="{ Component }">
          <Transition name="page" mode="out-in">
            <div class="route-surface" :key="route.path + '|' + store.selected">
              <component :is="Component" />
            </div>
          </Transition>
        </RouterView>
      </main>
      <footer class="page-footer">Synkita<span>A little less chaos. A lot more together.</span></footer>
    </div>

    <div v-if="store.notice" class="toast" role="status">
      <Icon name="CheckCircle2" :size="18" />
      <span>{{ store.notice }}</span>
      <button type="button" class="icon-button" aria-label="Dismiss notification" @click="store.resetNotice()">
        <Icon name="X" :size="16" />
      </button>
    </div>
    <aside v-if="store.assistantOpen" class="agent-popover syncy-chat" @keydown.esc="store.assistantOpen = false" aria-label="Ask Syncy AI conversation">
      <header class="analysis-pane-header">
        <div class="analysis-chat-title">
          <div class="analysis-mini-otter" style="color: #1d4ed8;"><Icon name="Sparkles" :size="18" /></div>
          <div>
            <h2>Ask Syncy</h2>
            <span>AI conversation · Request task edits</span>
          </div>
        </div>
        <button type="button" class="icon-button" aria-label="Close assistant" @click="store.assistantOpen = false">
          <Icon name="X" />
        </button>
      </header>

      <div ref="syncyChatScroll" class="analysis-messages">
        <div v-if="!store.analysisMessages.length && !syncyLoading" class="analysis-chat-empty">
          <Icon name="MessageSquare" :size="20" />
          <p>Ask Syncy what task information needs to be modified — reassign owners, adjust deadlines, priorities, or add tasks.</p>
        </div>
        <div v-for="msg in store.analysisMessages" :key="msg.id" class="chat-bubble" :class="msg.role">
          <span class="chat-role">{{ msg.role === 'user' ? 'You' : 'Syncy AI' }}</span>
          <p>{{ msg.text }}</p>
        </div>
        <div v-if="syncyLoading" class="chat-bubble assistant thinking">
          <span class="chat-role">Syncy AI</span>
          <p>Checking what needs to be modified…</p>
        </div>
      </div>

      <div v-if="syncyError" class="analysis-error" role="alert">
        <span>{{ syncyError }}</span>
        <button type="button" class="text-link" @click="sendSyncyMessage(lastSyncyText || 'Balance workload evenly across the team')">Retry</button>
      </div>

      <div class="analysis-quick-prompts" aria-label="Quick edit suggestions">
        <button v-for="q in quickSyncyPrompts" :key="q" type="button" :disabled="syncyLoading" @click="sendSyncyMessage(q)">{{ q }}</button>
      </div>

      <form class="analysis-chat-form" @submit.prevent="sendSyncyMessage()">
        <input v-model="syncyChatInput" type="text" :disabled="syncyLoading" placeholder="Tell Syncy what to modify…" aria-label="Ask Syncy AI to modify task information" />
        <button type="submit" class="syncy-send-btn" :disabled="syncyLoading || !syncyChatInput.trim()" aria-label="Send message">
          <Icon name="Send" :size="16" />
        </button>
      </form>
      <small>Changes update your Task Distribution board.</small>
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
  </div>
</template>

<style scoped>
/* Seamless aurora-tinted workspace shell, resizable & collapsible sidebar, compact topbar */
.workspace-shell {
  --page-gutter: clamp(18px, 2.2vw, 30px);
  font-family: 'Plus Jakarta Sans', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  color: #172650;
  padding: 10px 10px 10px 0;
  background:
    radial-gradient(ellipse 340px 46% at 10% 10%, rgba(98, 150, 255, 0.28), transparent 72%),
    radial-gradient(ellipse 320px 48% at 92% 76%, rgba(149, 100, 246, 0.22), transparent 72%),
    radial-gradient(ellipse 260px 32% at 14% 90%, rgba(142, 174, 252, 0.25), transparent 70%),
    radial-gradient(ellipse 210px 26% at 72% 24%, rgba(255, 255, 255, 0.72), transparent 68%),
    linear-gradient(178deg, #edf2ff 0%, #f1eeff 46%, #f4f2fd 74%, #eef3ff 100%);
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
  color: #223457;
}

.workspace-shell .brand-dot {
  color: #6255dc;
}

.sidebar-collapse-btn {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  color: #4d5f84;
  flex-shrink: 0;
  transition: background 150ms ease, color 150ms ease;
}

.sidebar-collapse-btn:hover {
  background: rgba(255, 255, 255, 0.72);
  color: #223457;
}

.sidebar-project-block {
  margin-bottom: 18px;
}

.workspace-shell .workspace-label {
  font-size: 10.5px;
  font-weight: 650;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: #68789b;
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
  color: #3f4f74;
  white-space: nowrap;
  overflow: hidden;
  transition: background 150ms ease, color 150ms ease, border-color 150ms ease, box-shadow 150ms ease;
}

.workspace-shell .sidebar nav a:hover {
  background: rgba(255, 255, 255, 0.56);
  color: #172650;
}

.workspace-shell .sidebar nav a.router-link-exact-active {
  background: rgba(255, 255, 255, 0.9);
  border-color: rgba(255, 255, 255, 0.98);
  color: #172650;
  font-weight: 600;
  box-shadow: 0 3px 12px rgba(34, 52, 87, 0.08), inset 0 1px 0 #ffffff;
}

.workspace-shell .sidebar nav a.router-link-exact-active svg {
  color: #3858c8;
}

.workspace-shell .nav-count {
  margin-left: auto;
  padding: 1px 6px;
  border-radius: 999px;
  background: #fef3c7;
  color: #92400e;
  font-size: 11px;
  font-weight: 650;
  flex-shrink: 0;
}

.workspace-shell .sidebar-secondary {
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid rgba(196, 210, 234, 0.72);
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
  border: 2px solid #eaf0fb;
  margin-left: -4px;
}

.workspace-shell .team-meta {
  display: block;
  margin: 0 10px 6px;
  font-size: 11px;
  color: #6b7d9d;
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
  color: #46577b;
  font-size: 12.5px;
  font-weight: 500;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  transition: background 150ms ease, color 150ms ease;
}

.workspace-shell .sidebar-help:hover {
  background: rgba(255, 255, 255, 0.58);
  color: #172650;
}

.workspace-shell .sidebar-bottom {
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px solid rgba(188, 200, 232, 0.58);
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
  background: rgba(255, 255, 255, 0.62);
  border: 1px solid rgba(206, 219, 241, 0.85);
}

.workspace-shell .sidebar.collapsed .sidebar-collapse-btn:hover {
  background: #ffffff;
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
  background: #5b7fe0;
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
  background: #172650;
  color: #ffffff;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  box-shadow: 0 8px 20px rgba(23, 38, 80, 0.22);
}

/* Large rounded main workspace surface */
.workspace-shell .app-main {
  border-radius: 20px;
  border: 1px solid #dce5f3;
  background: #ffffff;
  box-shadow: 0 6px 28px rgba(23, 38, 80, 0.055);
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: thin;
  scrollbar-color: #cbd7ea transparent;
}

/* Compact, aligned top navigation */
.workspace-shell .topbar {
  height: 52px;
  padding: 0 var(--page-gutter);
  border-bottom: 1px solid #eef2f8;
  background: rgba(255, 255, 255, 0.94);
  backdrop-filter: blur(10px);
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
  color: #6c7c9a;
  min-width: 0;
}

.workspace-shell .breadcrumb-project {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.workspace-shell .breadcrumb strong {
  font-weight: 600;
  color: #172650;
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
  background: #f2f5fc;
  border: 1px solid #e2e9f6;
  color: #4c6084;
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
  color: #4c6084;
}

.top-icon-btn:hover {
  background: #f1f5fc;
  color: #172650;
}

.topbar-account-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 3px 10px 3px 4px;
  border: 1px solid #e2e9f6;
  border-radius: 999px;
  background: #f8fafe;
  color: #1b2d58;
  font-size: 12.5px;
  font-weight: 600;
  transition: background 150ms ease, border-color 150ms ease;
}

.topbar-account-btn:hover {
  background: #eef3fc;
  border-color: #cfdcf2;
}

.topbar-account-btn .account-avatar {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 0;
  background: linear-gradient(135deg, #d7e4fc, #e6ddfc);
  color: #213770;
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
  background: #ffffff;
  border: 1px solid #dce5f4;
  box-shadow: 0 14px 36px rgba(23, 38, 80, 0.14);
}

.topbar-profile-popover {
  width: 268px;
}

.profile-sub {
  display: block;
  font-size: 11.5px;
  color: #6b7d9d;
  margin-top: 2px;
}

.profile-popover-links {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid #edf1f8;
}

.profile-popover-links a {
  font-size: 13px;
  font-weight: 600;
  color: #2f55c7;
}

.workspace-shell main {
  padding: 20px var(--page-gutter) 24px;
}

.workspace-shell .page-footer {
  padding: 16px var(--page-gutter) 22px;
  border-top: 1px solid #f1f4fa;
  color: #8b99b2;
}

@media (max-width: 760px) {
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

  .workspace-shell .sidebar,
  .workspace-shell .sidebar.collapsed {
    position: fixed;
    inset: 0 auto 0 0;
    width: min(268px, calc(100vw - 32px));
    padding: 18px 14px;
    align-items: stretch;
    border-radius: 0 20px 20px 0;
    background:
      radial-gradient(ellipse 260px 44% at 12% 10%, rgba(98, 150, 255, 0.28), transparent 72%),
      radial-gradient(ellipse 250px 46% at 90% 78%, rgba(149, 100, 246, 0.22), transparent 72%),
      linear-gradient(178deg, #edf2ff 0%, #f1eeff 48%, #eef3ff 100%);
    box-shadow: 0 18px 50px rgba(23, 38, 80, 0.18);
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
  .workspace-shell .sidebar.collapsed .sidebar-help {
    width: 100%;
    height: auto;
    min-height: 40px;
    padding: 8px 10px;
    gap: 10px;
    justify-content: flex-start;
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
  .topbar-account-name {
    display: none;
  }

  .topbar-account-btn {
    padding: 3px;
  }

  .workspace-shell .topbar {
    padding: 0 14px;
    height: 52px;
  }

  .workspace-shell main {
    padding: 16px 14px 20px;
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
  background: #ffffff;
  color: #172d50;
  border: 1px solid #dbe4f0;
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
  background: #ffffff;
  border-right: 1px solid #dbe4f0;
  border-bottom: 1px solid #dbe4f0;
  transform: rotate(45deg);
}

.syncy-poke-bubble:hover {
  border-color: #93b4e8;
  box-shadow: 0 8px 22px rgba(29, 78, 216, 0.18);
  transform: translateY(-2px);
}

@keyframes syncyPokeFloat {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-3px); }
}
</style>
