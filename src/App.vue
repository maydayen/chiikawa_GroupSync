<script setup>
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { endDemoSession } from './stores/demoSession'
import { useProjectStore } from './stores/project'
import Icon from './components/Icon.vue'
import Otter from './components/Otter.vue'
const router=useRouter(),store=useProjectStore(),route=useRoute(),menu=ref(false),notifications=ref(false),profile=ref(false)
const newProjectOpen=ref(false),npName=ref(''),npCourse=ref(''),npDue=ref(''),npBudget=ref(0)
const showNewProject=computed(()=>!route.meta.public)
function createProject(){
 const id=store.addProject({name:npName.value,course:npCourse.value,due:npDue.value,budget:npBudget.value})
 if(!id){store.notify('Give the new project a name.');return}
 router.push('/dashboard');newProjectOpen.value=false;npName.value='';npCourse.value='';npDue.value='';npBudget.value=0;menu.value=false
}
const nav=[['/dashboard','LayoutDashboard','Overview'],['/analysis','MessageSquare','Task analysis'],['/tasks','ListTodo','Tasks'],['/meetings','CalendarDays','Schedule'],['/budget','Wallet','Budget'],['/assistant','Sparkles','Syncy assistant']]
const pageTitle=computed(()=>nav.find(([path])=>path===route.path)?.[2] || route.meta.title)
const initials=computed(()=>store.displayName?
store.displayName.slice(0,2).toUpperCase():'YL')

const workspaceScroll = ref(null)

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

function leave(){endDemoSession();store.leaveDemoWorkspace();profile.value=false;store.assistantOpen=false}
</script>
<template>
    <RouterView v-if="route.meta.public"/>
    <div v-else class="workspace-shell">
    <a class="skip" href="#main" @click.prevent="$el.querySelector('main').focus()">Skip to content</a>
    <div v-if="menu" class="scrim" @click="menu=false"></div>
    <aside class="sidebar" :class="{open:menu}" @keydown.esc="menu=false">
    <div class="workspace-brand-row"><RouterLink to="/dashboard" class="brand" @click="menu=false"><span class="brand-mark"><Icon name="RefreshCw" :size="18"/></span>GroupSync</RouterLink><button class="icon-button sidebar-close" aria-label="Close navigation" @click="menu=false"><Icon name="X" :size="16"/></button></div>
    <label class="project-picker"><span class="project-tile"><Icon name="Sprout" :size="16"/></span><span><span class="sr-only">Switch project</span><select v-model="store.selected" @change="menu=false"><option v-for="p in store.projects" :key="p.id" :value="p.id">{{p.name}}</option></select><small>{{store.project.course.split(' · ')[0]}} · Team workspace</small></span></label>
    <button v-if="showNewProject" class="sidebar-help project-new-btn" @click="newProjectOpen=!newProjectOpen"><Icon :name="newProjectOpen?'X':'Plus'" :size="17"/>{{newProjectOpen?'Cancel new project':'New project'}}</button>
    <form v-if="newProjectOpen" class="new-project-form" @submit.prevent="createProject">
      <label>Project name<input v-model="npName" required maxlength="60" placeholder="e.g. Robotics competition"></label>
      <label>Course or label<input v-model="npCourse" maxlength="60" placeholder="Optional"></label>
      <label>Deadline<input v-model="npDue" type="date" :min="store.today"></label>
      <label>Budget (RM)<input v-model.number="npBudget" type="number" min="0" step="0.01" placeholder="0.00"></label>
      <button class="button primary" type="submit">Create project</button>
    </form>
    <p class="workspace-label">Workspace</p>
    <nav aria-label="Main navigation"><RouterLink v-for="[path,icon,label] in nav" :key="path" :to="path" @click="menu=false"><Icon :name="icon" :size="17"/><span>{{label}}</span><span v-if="path==='/tasks' && store.late.length" class="nav-count">{{store.late.length}}</span></RouterLink></nav>
    <div class="sidebar-secondary"><p class="workspace-label">Your team</p><div class="sidebar-people"><span v-for="m in store.members" :key="m.name" class="avatar" :style="{background:m.color}" :title="m.name">{{m.initials}}</span></div><span class="team-meta">{{store.members.length}} {{store.members.length===1?'member':'members'}} · One shared space</span></div>
    <div class="sidebar-bottom"><button class="sidebar-help" @click="store.notify('Projects are saved in this browser. Use Tasks to manage work and Schedule to create or edit events.')"><Icon name="CircleHelp" :size="17"/>Workspace guide</button><RouterLink class="sidebar-help" to="/" @click="leave"><Icon name="RefreshCw" :size="17"/>Back to welcome</RouterLink><div class="sidebar-account"><button @click="profile=!profile;notifications=false" :aria-expanded="profile" aria-label="Open profile"><span class="account-avatar">{{initials}}</span><span><strong>{{store.displayName || 'Your workspace'}}</strong><small>Student · Demo account</small></span><Icon name="ChevronDown" :size="15"/></button><div v-if="profile" class="popover"><strong>{{store.displayName || 'Your demo profile'}}</strong><p>Authentication is not connected yet.</p><RouterLink to="/" @click="leave">Leave demo workspace</RouterLink></div></div></div>
    </aside>
    <div ref="workspaceScroll" class="app-main">
    <header class="topbar"><button class="icon-button mobile-toggle" aria-label="Toggle navigation" :aria-expanded="menu" @click="menu=!menu"><Icon name="Menu" :size="19"/></button><div class="breadcrumb"><span class="breadcrumb-project">{{store.project.name}}</span><Icon name="ChevronRight" :size="12"/><strong>{{pageTitle}}</strong></div><div class="top-actions"><span class="demo-pill">{{store.project.demo?'Demo workspace':'Project workspace'}}</span><div class="popover-anchor"><button class="icon-button" aria-label="Notifications" :aria-expanded="notifications" @click="notifications=!notifications;profile=false"><Icon name="Bell" :size="18"/><i v-if="store.late.length" class="notification-dot"></i></button><div v-if="notifications" class="popover"><strong>Project notifications</strong><p>{{store.late.length ? `${store.late.length} task needs a deadline check.`:'You are all caught up.'}}</p><RouterLink to="/tasks" @click="notifications=false">Review tasks</RouterLink></div></div></div></header>
    <main id="main" tabindex="-1"><RouterView v-slot="{Component}"><Transition name="page" mode="out-in"><div class="route-surface" :key="route.path+'|'+store.selected"><component :is="Component"/></div></Transition></RouterView></main>
    <footer class="page-footer">GroupSync<span>A little less chaos. A lot more together.</span></footer>
    </div>
    <div v-if="store.notice" class="toast" role="status"><Icon name="CheckCircle2" :size="18"/><span>{{store.notice}}</span><button class="icon-button" aria-label="Dismiss notification" @click="store.resetNotice()"><Icon name="X" :size="16"/></button></div>
    <aside v-if="store.assistantOpen" class="agent-popover" @keydown.esc="store.assistantOpen=false" aria-label="Syncy assistant"><div class="panel-heading"><h2>A little help from Syncy</h2><button class="icon-button" aria-label="Close assistant" @click="store.assistantOpen=false"><Icon name="X"/></button></div><p>{{store.late.length?'A task is past its due date. Check in with its owner and agree on a new deadline.':'Your project has no overdue tasks. What would you like to tackle next?'}}</p><small>Based on demo project data · Not an AI-generated analysis</small><RouterLink to="/assistant" class="button primary" @click="store.assistantOpen=false">Open project assistant</RouterLink></aside>
    <div v-if="route.path!=='/dashboard' && route.path!=='/assistant'" class="floating-agent"><Otter :state="store.mood" :aria-expanded="store.assistantOpen" aria-label="Talk to Syncy, your project companion" @activate="store.assistantOpen=!store.assistantOpen"/><span aria-hidden="true">Ask Syncy</span></div>
    </div>
</template>
