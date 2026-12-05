<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-vue-next'
import { endDemoSession } from './stores/demoSession'
import { useProjectStore } from './stores/project'
import { useAuthStore } from './stores/auth'
import { isDemoMode } from './services/supabase'
import Icon from './components/Icon.vue'
import Otter from './components/Otter.vue'

const SIDEBAR_DEFAULT = 240
const SIDEBAR_MIN = 200
const SIDEBAR_MAX = 320
const SIDEBAR_COLLAPSED = 68
const WIDTH_STORAGE_KEY = 'synkita:sidebar-width'
const COLLAPSED_STORAGE_KEY = 'synkita:sidebar-collapsed'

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
  ['/analysis', 'MessageSquare', 'Task analysis'],
  ['/tasks', 'ListTodo', 'Tasks'],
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

function switchProject(event) {
  store.selectProject(event.target.value)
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

// Signed-in users load the team's shared content as soon as the shell mounts.
onMounted(async () => {
  window.addEventListener('pointerdown', onDocumentPointerDown)
  if (!auth.ready && !isDemoMode) await auth.init()
  if (auth.isSignedIn && !store.loadingShared) await store.loadWorkspace()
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
          <span class="brand-mark"><Icon name="RefreshCw" :size="16" /></span>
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
        <label
          class="project-picker"
          :title="sidebarCollapsed ? store.project.name : undefined"
          @mouseenter="showTooltip($event, store.project.name)"
          @mouseleave="hideTooltip"
        >
          <span class="project-tile"><Icon name="Sprout" :size="15" /></span>
          <span class="sidebar-label project-picker-text">
            <span class="sr-only">Switch project</span>
            <select :value="store.selected" @change="switchProject" @click="menu = false">
              <option v-for="p in store.projects" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select>
            <small>{{ store.project.course.split(' · ')[0] }} · Team space</small>
          </span>
        </label>

        <div class="sidebar-project-actions">
          <RouterLink
            v-if="showNewProject"
            to="/setup?create=1"
            class="sidebar-help project-new-btn"
            :aria-label="sidebarCollapsed ? 'New project' : undefined"
            :title="sidebarCollapsed ? 'New project' : undefined"
            @click="menu = false"
            @mouseenter="showTooltip($event, 'New project')"
            @mouseleave="hideTooltip"
            @focus="showTooltip($event, 'New project')"
            @blur="hideTooltip"
          >
            <Icon name="Plus" :size="16" />
            <span class="sidebar-label">New project</span>
          </RouterLink>
          <button
            v-if="canDeleteProject && !sidebarCollapsed"
            type="button"
            class="sidebar-help project-delete-btn"
            @click="confirmDelete"
          >
            <Icon name="Trash2" :size="15" />
            <span class="sidebar-label">Delete project</span>
          </button>
        </div>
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
          @mouseenter="showTooltip($event, path === '/tasks' && store.late.length ? `${label} (${store.late.length})` : label)"
          @mouseleave="hideTooltip"
          @focus="showTooltip($event, path === '/tasks' && store.late.length ? `${label} (${store.late.length})` : label)"
          @blur="hideTooltip"
        >
          <Icon :name="icon" :size="17" />
          <span class="sidebar-label nav-text">{{ label }}</span>
          <span v-if="path === '/tasks' && store.late.length" class="nav-count">{{ store.late.length }}</span>
        </RouterLink>
      </nav>

      <div class="sidebar-secondary">
        <p class="workspace-label">Your team</p>
        <div
          class="sidebar-people"
          :title="sidebarCollapsed ? `${store.members.length} team members` : undefined"
          @mouseenter="showTooltip($event, `${store.members.length} ${store.members.length === 1 ? 'member' : 'members'}`)"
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
          {{ store.members.length }} {{ store.members.length === 1 ? 'member' : 'members'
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
          <span class="breadcrumb-project">{{ store.project.name }}</span>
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
              @click="notifications = !notifications; profile = false"
            >
              <Icon name="Bell" :size="17" />
              <i v-if="store.late.length" class="notification-dot"></i>
            </button>
            <div v-if="notifications" class="popover" @keydown.esc="notifications = false">
              <strong>Project notifications</strong>
              <p>{{ store.late.length ? `${store.late.length} task needs a deadline check.` : 'You are all caught up.' }}</p>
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

    <aside v-if="store.assistantOpen" class="agent-popover" @keydown.esc="store.assistantOpen = false" aria-label="Syncy assistant">
      <div class="panel-heading">
        <h2>A little help from Syncy</h2>
        <button type="button" class="icon-button" aria-label="Close assistant" @click="store.assistantOpen = false">
          <Icon name="X" />
        </button>
      </div>
      <p>
        {{
          store.late.length
            ? 'A task is past its due date. Check in with its owner and agree on a new deadline.'
            : 'Your project has no overdue tasks. What would you like to tackle next?'
        }}
      </p>
      <small>Based on {{ auth.isSignedIn ? 'shared project' : 'current workspace' }} activity</small>
      <RouterLink to="/assistant" class="button primary" @click="store.assistantOpen = false">Open project assistant</RouterLink>
    </aside>

    <div v-if="route.path !== '/dashboard' && route.path !== '/assistant'" class="floating-agent">
      <Otter
        :state="store.mood"
        :aria-expanded="store.assistantOpen"
        aria-label="Talk to Syncy, your project companion"
        @activate="store.assistantOpen = !store.assistantOpen"
      />
      <span aria-hidden="true">Ask Syncy</span>
    </div>
  </div>
</template>

<style scoped>
/* Seamless soft-blue workspace shell, resizable & collapsible sidebar, compact topbar */
.workspace-shell {
  --page-gutter: clamp(18px, 2.2vw, 30px);
  font-family: 'Plus Jakarta Sans', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  color: #172650;
  padding: 10px 10px 10px 0;
  background: linear-gradient(165deg, #e7eefb 0%, #eef2fb 55%, #e9effa 100%);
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
  gap: 6px;
  margin: 2px 2px 14px;
  min-height: 34px;
}

.workspace-shell .brand {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  padding: 0;
  min-width: 0;
  font-size: 17px;
  font-weight: 750;
  letter-spacing: -0.04em;
  color: #172650;
}

.workspace-shell .brand-mark {
  width: 30px;
  height: 30px;
  margin-right: 0;
  border-radius: 9px;
  background: linear-gradient(135deg, #1a2c5b, #3a52a8);
  color: #ffffff;
  box-shadow: 0 2px 6px rgba(26, 44, 91, 0.2);
  flex-shrink: 0;
}

.workspace-shell .brand-dot {
  color: #5b68e0;
}

.sidebar-collapse-btn {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  color: #556789;
  flex-shrink: 0;
  transition: background 150ms ease, color 150ms ease;
}

.sidebar-collapse-btn:hover {
  background: rgba(255, 255, 255, 0.78);
  color: #172650;
}

.sidebar-project-block {
  margin-bottom: 14px;
}

.workspace-shell .project-picker {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 9px;
  margin: 0 0 6px;
  border-radius: 11px;
  background: rgba(255, 255, 255, 0.72);
  border: 1px solid rgba(206, 219, 241, 0.9);
  box-shadow: 0 1px 2px rgba(23, 38, 80, 0.03);
  cursor: pointer;
}

.workspace-shell .project-tile {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: #e5edff;
  border: 1px solid #d1dffa;
  color: #3558b8;
  flex-shrink: 0;
}

.project-picker-text {
  min-width: 0;
  flex: 1;
}

.workspace-shell .project-picker select {
  width: 100%;
  appearance: none;
  -webkit-appearance: none;
  font-size: 13px;
  font-weight: 600;
  color: #172650;
  padding: 0 18px 2px 0 !important;
  background-position: right 0 center;
}

.workspace-shell .project-picker small {
  display: block;
  font-size: 11px;
  color: #657696;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sidebar-project-actions {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.workspace-shell .workspace-label {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: #7082a3;
  margin: 4px 10px 8px;
}

.workspace-shell .sidebar nav {
  display: grid;
  gap: 3px;
}

.workspace-shell .sidebar nav a {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 36px;
  padding: 7px 10px;
  border-radius: 9px;
  border: 1px solid transparent;
  font-size: 13.5px;
  font-weight: 500;
  color: #445779;
  white-space: nowrap;
  overflow: hidden;
  transition: background 150ms ease, color 150ms ease, border-color 150ms ease, box-shadow 150ms ease;
}

.workspace-shell .sidebar nav a:hover {
  background: rgba(255, 255, 255, 0.65);
  color: #172650;
}

.workspace-shell .sidebar nav a.router-link-exact-active {
  background: #ffffff;
  border-color: #dce5f5;
  color: #172650;
  font-weight: 600;
  box-shadow: 0 2px 8px rgba(23, 38, 80, 0.06);
}

.workspace-shell .sidebar nav a.router-link-exact-active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 50%;
  transform: translateY(-50%);
  width: 3px;
  height: 18px;
  border-radius: 0 4px 4px 0;
  background: #3b62d6;
}

.workspace-shell .sidebar nav a.router-link-exact-active svg {
  color: #2f55c7;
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
  gap: 9px;
  width: 100%;
  min-height: 34px;
  padding: 6px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #4d6082;
  font-size: 12.5px;
  font-weight: 500;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  transition: background 150ms ease, color 150ms ease;
}

.workspace-shell .sidebar-help:hover {
  background: rgba(255, 255, 255, 0.68);
  color: #172650;
}

.workspace-shell .project-new-btn {
  margin-top: 0;
}

.workspace-shell .project-delete-btn {
  margin-top: 0;
  color: #9e535d;
}

.workspace-shell .project-delete-btn:hover {
  background: #fdf2f2;
  color: #991b1b;
}

.workspace-shell .sidebar-bottom {
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px solid rgba(196, 210, 234, 0.72);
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
  flex-direction: column;
  align-items: center;
  gap: 6px;
  margin-bottom: 12px;
}

.workspace-shell .sidebar.collapsed .project-picker {
  width: 40px;
  height: 40px;
  padding: 0;
  margin: 0;
  justify-content: center;
  gap: 0;
}

.workspace-shell .sidebar.collapsed .sidebar-project-actions {
  align-items: center;
}

.workspace-shell .sidebar.collapsed .workspace-label {
  display: none;
}

.workspace-shell .sidebar.collapsed nav {
  width: 100%;
  justify-items: center;
  gap: 5px;
}

.workspace-shell .sidebar.collapsed nav a,
.workspace-shell .sidebar.collapsed .sidebar-help {
  width: 40px;
  height: 40px;
  min-height: 40px;
  padding: 0;
  gap: 0;
  justify-content: center;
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
    background: #edf2fb;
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

  .workspace-shell .sidebar.collapsed .project-picker {
    width: 100%;
    height: auto;
    padding: 8px 9px;
    justify-content: flex-start;
    gap: 9px;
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
  .sidebar-resizer::after {
    transition: none;
  }
}
</style>
