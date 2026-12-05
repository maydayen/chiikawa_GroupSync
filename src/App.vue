<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { endDemoSession } from './stores/demoSession'
import { useProjectStore } from './stores/project'
import { useAuthStore } from './stores/auth'
import { isDemoMode } from './services/supabase'
import Icon from './components/Icon.vue'
import Otter from './components/Otter.vue'
const store=useProjectStore(),auth=useAuthStore(),route=useRoute(),router=useRouter(),menu=ref(false),notifications=ref(false),profile=ref(false),teamPanel=ref(false)
const showNewProject=computed(()=>!route.meta.public)
function switchProject(event){store.selectProject(event.target.value)}
// Demo-seeded workspaces are part of the sample content; user-created
// projects (demo mode) and any shared project can be deleted.
const canDeleteProject=computed(()=>store.projects.length>1&&(!isDemoMode||!store.project?.demo))
async function confirmDelete(){
 const name=store.project?.name||'this project'
 if(!window.confirm(`Delete "${name}"? Its tasks, expenses, and schedule will be removed for everyone.`))return
 await store.deleteProject(store.selected)
}
async function sendInvite(){
 if(!inviteEmail.value.trim())return
 inviting.value=true
 const ok=await store.inviteMember(inviteEmail.value.trim())
 inviting.value=false
 if(ok)inviteEmail.value=''
}
const nav=[['/dashboard','LayoutDashboard','Overview'],['/analysis','MessageSquare','Task analysis'],['/tasks','ListTodo','Tasks'],['/meetings','CalendarDays','Schedule'],['/budget','Wallet','Budget'],['/assistant','Sparkles','Syncy assistant']]
const pageTitle=computed(()=>nav.find(([path])=>path===route.path)?.[2] || route.meta.title)
const accountName=computed(()=>auth.isSignedIn?(auth.displayName||auth.user?.email||'Signed in'):(store.displayName||'Your workspace'))
const initials=computed(()=>accountName.value?accountName.value.slice(0,2).toUpperCase():'YL')

const workspaceScroll = ref(null)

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
  if (!auth.ready && !isDemoMode) await auth.init()
  await syncSharedWorkspace()
})

watch(() => auth.isSignedIn, () => {
  syncSharedWorkspace()
})

watch(() => route.path, () => {
    workspaceScroll.value?.scrollTo({
        top: 0,
        left: 0,
        behavior: 'instant'
    })

    menu.value = false
    notifications.value = false
    profile.value = false
}, { flush: 'post' })

async function leave(){
 if(auth.isSignedIn)await auth.signOut()
 endDemoSession();store.leaveDemoWorkspace();profile.value=false;store.unsubscribeRealtime()
 router.push('/')
}
</script>
<template>
    <RouterView v-if="route.meta.public"/>
    <div v-else class="workspace-shell">
    <a class="skip" href="#main" @click.prevent="$el.querySelector('main').focus()">Skip to content</a>
    <div v-if="menu" class="scrim" @click="menu=false"></div>
    <aside class="sidebar" :class="{open:menu}" @keydown.esc="menu=false">
    <div class="workspace-brand-row"><RouterLink to="/dashboard" class="brand" @click="menu=false"><span class="brand-mark"><Icon name="RefreshCw" :size="18"/></span>Synkita</RouterLink><button class="icon-button sidebar-close" aria-label="Close navigation" @click="menu=false"><Icon name="X" :size="16"/></button></div>
    <label class="project-picker"><span class="project-tile"><Icon name="Sprout" :size="16"/></span><span><span class="sr-only">Switch project</span><select :value="store.selected" @change="switchProject" @click="menu=false"><option v-if="!store.projects.length" value="">No project yet</option><option v-for="p in store.projects" :key="p.id" :value="p.id">{{p.name}}</option></select><small>{{(store.project?.course || 'Workspace').split(' · ')[0]}} · Team workspace</small></span></label>
    <button v-if="canDeleteProject" class="sidebar-help project-delete-btn" @click="confirmDelete"><Icon name="Trash2" :size="15"/>Delete project</button>
    <RouterLink v-if="showNewProject" to="/setup?create=1" class="sidebar-help project-new-btn" @click="menu=false"><Icon name="Plus" :size="17"/>New project</RouterLink>
    <p class="workspace-label">Workspace</p>
    <nav aria-label="Main navigation"><RouterLink v-for="[path,icon,label] in nav" :key="path" :to="path" @click="menu=false"><Icon :name="icon" :size="17"/><span>{{label}}</span><span v-if="path==='/tasks' && store.late.length" class="nav-count">{{store.late.length}}</span></RouterLink></nav>
    <div class="sidebar-secondary"><p class="workspace-label">Your team</p><div class="sidebar-people"><span v-for="m in store.members" :key="m.id||m.name" class="avatar" :style="{background:m.color}" :title="m.name">{{m.initials}}</span><span v-for="i in store.invites" :key="i.id" class="avatar invite-avatar" :title="`Invited: ${i.email}`"><Icon name="Clock" :size="12"/></span></div><span class="team-meta">{{store.members.length}} {{store.members.length===1?'member':'members'}}<template v-if="store.invites.length"> · {{store.invites.length}} invited</template> · One shared space</span>
    <div class="team-manage"><button class="sidebar-help" @click="teamPanel=!teamPanel"><Icon :name="teamPanel?'X':'UserPlus'" :size="15"/>{{teamPanel?'Close':'Add member'}}</button>
    <form v-if="teamPanel" class="invite-form" @submit.prevent="sendInvite"><label>Add by email<input v-model="inviteEmail" type="email" required placeholder="teammate@gmail.com"></label><button class="button primary" type="submit" :disabled="inviting">{{inviting?'Inviting…':'Send invite'}}</button><p v-if="store.invites.length" class="invite-list"><span v-for="i in store.invites" :key="i.id" class="invite-chip">{{i.email}}<button type="button" class="invite-remove" :aria-label="`Remove invite for ${i.email}`" @click="store.removeInvite(i.id)"><Icon name="X" :size="12"/></button></span></p></form></div></div>
    <div class="sidebar-bottom"><button class="sidebar-help" @click="store.notify(isDemoMode?'Demo workspace: edits reset on reload. Set up Supabase (see README) to share this space with your team.':'Shared workspace: every change is saved for all team members instantly.')"><Icon name="CircleHelp" :size="17"/>Workspace guide</button><RouterLink class="sidebar-help" to="/" @click="leave"><Icon name="RefreshCw" :size="17"/>Back to welcome</RouterLink><div class="sidebar-account"><button @click="profile=!profile;notifications=false" :aria-expanded="profile" aria-label="Open profile"><span class="account-avatar">{{initials}}</span><span><strong>{{accountName}}</strong><small>{{auth.isSignedIn?auth.user?.email:'Student · Demo account'}}</small></span><Icon name="ChevronDown" :size="15"/></button><div v-if="profile" class="popover"><strong>{{accountName}}</strong><p v-if="auth.isSignedIn">Signed in to a shared team workspace. Projects, tasks and expenses are synced with your team.</p><p v-else>Demo mode: data lives in this browser only. Sign in with Google from the welcome page to share with your team.</p><RouterLink v-if="!auth.isSignedIn && isDemoMode" to="/login">Sign in with Google</RouterLink><RouterLink to="/" @click="leave">{{auth.isSignedIn?'Sign out':'Leave demo workspace'}}</RouterLink></div></div></div>
    </aside>
    <div ref="workspaceScroll" class="app-main">
    <header class="topbar"><button class="icon-button mobile-toggle" aria-label="Toggle navigation" :aria-expanded="menu" @click="menu=!menu"><Icon name="Menu" :size="19"/></button><div class="breadcrumb"><span class="breadcrumb-project">{{store.project.name}}</span><Icon name="ChevronRight" :size="12"/><strong>{{pageTitle}}</strong></div><div class="top-actions"><span class="demo-pill">{{auth.isSignedIn?'Shared workspace':'Demo workspace'}}</span><div class="popover-anchor"><button class="icon-button" aria-label="Notifications" :aria-expanded="notifications" @click="notifications=!notifications;profile=false;store.markNotificationsRead()"><Icon name="Bell" :size="18"/><i v-if="store.unreadNotifications()" class="notification-dot"></i><i v-if="store.unreadNotifications()" class="notification-count">{{store.unreadNotifications()}}</i></button><div v-if="notifications" class="popover"><strong>Project notifications</strong><div v-if="store.notifications.length" class="notif-list"><p v-for="n in store.notifications.slice(0,8)" :key="n.id" class="notif-item">{{ n.message }}</p></div><p v-else>{{store.late.length ? `${store.late.length} task needs a deadline check.`:'You are all caught up.'}}</p><RouterLink to="/tasks" @click="notifications=false">Review tasks</RouterLink></div></div></div></header>
    <main id="main" tabindex="-1"><RouterView v-slot="{Component}"><Transition name="page" mode="out-in"><div class="route-surface" :key="route.path+'|'+store.selected"><component :is="Component"/></div></Transition></RouterView></main>
    <footer class="page-footer">Synkita<span>A little less chaos. A lot more together.</span></footer>
    </div>
    <div v-if="store.notice" class="toast" role="status"><Icon name="CheckCircle2" :size="18"/><span>{{store.notice}}</span><button class="icon-button" aria-label="Dismiss notification" @click="store.resetNotice()"><Icon name="X" :size="16"/></button></div>
    <aside v-if="store.assistantOpen" class="agent-popover syncy-chat" @keydown.esc="store.assistantOpen=false" aria-label="Ask Syncy about task distribution">
      <header class="analysis-pane-header">
        <div class="analysis-chat-title">
          <div class="analysis-mini-otter"><Otter :state="syncyLoading ? 'thinking' : store.mood" /></div>
          <div>
            <h2>Syncy AI</h2>
            <span>Powered by Gemini · {{ store.contributionDoc.fileName || (store.contributionDoc.content.trim() ? 'Pasted brief' : 'No document yet') }}</span>
          </div>
        </div>
        <button class="icon-button" aria-label="Close assistant" @click="store.assistantOpen=false"><Icon name="X"/></button>
      </header>

      <div ref="syncyChatScroll" class="analysis-messages">
        <div v-if="!store.analysisMessages.length && !syncyLoading" class="analysis-chat-empty">
          <Icon name="MessageSquare" :size="20" />
          <p>Chat to modify the task distribution — balance workloads, reassign, split, or add tasks.</p>
        </div>
        <div v-for="msg in store.analysisMessages" :key="msg.id" class="chat-bubble" :class="msg.role"><span class="chat-role">{{ msg.role === 'user' ? 'You' : 'Syncy AI' }}</span><p>{{ msg.text }}</p></div>
        <div v-if="syncyLoading" class="chat-bubble assistant thinking"><span class="chat-role">Syncy AI</span><p>Analyzing your request and updating the task distribution…</p></div>
      </div>

      <div v-if="syncyError" class="analysis-error" role="alert">
        <span>{{ syncyError }}</span>
        <button type="button" class="text-link" @click="sendSyncyMessage(store.lastSyncyText||'Balance workload evenly across the team')">Retry</button>
      </div>

      <div class="analysis-quick-prompts" aria-label="Quick edit suggestions">
        <button v-for="q in quickSyncyPrompts" :key="q" type="button" :disabled="syncyLoading" @click="sendSyncyMessage(q)">{{ q }}</button>
      </div>

      <form class="analysis-chat-form" @submit.prevent="sendSyncyMessage()">
        <input v-model="syncyChatInput" type="text" :disabled="syncyLoading" placeholder="Ask AI to edit, reassign, split, or add tasks…" aria-label="Message AI to edit task distribution" />
        <button type="submit" class="syncy-send-btn" :disabled="syncyLoading || !syncyChatInput.trim()" aria-label="Send message"><Icon name="Send" :size="16" /></button>
      </form>
      <small>Changes apply to the task distribution on the Task Distribution tab.</small>
    </aside>
    <div class="floating-agent">
      <Otter
        :state="syncyLoading ? 'thinking' : store.mood"
        :aria-expanded="store.assistantOpen"
        aria-label="Talk to Syncy, your project companion"
        @activate="openSyncyChat"
      />
      <span aria-hidden="true">Ask Syncy</span>
    </div>
</template>
