import { clock, startClock } from './stores/clock.js'
import { inTimeZone } from './utils/dateTime.js'
import { useCalendarStore } from './stores/calendar.js'
import { useAvailabilityStore } from './stores/availability.js'
import { useMeetingsStore } from './stores/meetings.js'
import { createApp, watch } from 'vue'
import { createPinia } from 'pinia'
import { createRouter, createWebHashHistory } from 'vue-router'
import App from './App.vue'
import './styles.css'
import './experience.css'
import './workspace.css'
import './themes.css'
import { isDemoMode } from './services/supabase'
import { hasDemoSession } from './stores/demoSession'
import { installWorkspacePersistence } from './stores/workspacePersistence'
import { workspaceRedirect } from './stores/onboarding'
import { useProjectStore } from './stores/project'
const routes = [
  {path:'/',component:()=>import('./features/welcome/WelcomePage.vue'),meta:{title:'Welcome',public:true}},
  {path:'/login',component:()=>import('./features/welcome/LoginPage.vue'),meta:{title:'Sign in',public:true}},
  {path:'/invite',component:()=>import('./features/invite/InviteAcceptPage.vue'),meta:{title:'Accept invitation',public:true}},
  {path:'/dashboard',component:()=>import('./features/dashboard/DashboardPage.vue'),meta:{title:'Dashboard'}},
  {path:'/projects/new',redirect:{path:'/setup',query:{create:1}}},
  {path:'/setup',component:()=>import('./features/setup/SetupPage.vue'),meta:{title:'Project setup'}},
  {path:'/distribution',component:()=>import('./features/analysis/TaskDistributionPage.vue'),meta:{title:'Task distribution'}},
  {path:'/analysis',redirect:'/distribution'},
  {path:'/tasks',redirect:'/distribution'},
  {path:'/meetings',component:()=>import('./features/meetings/MeetingsPage.vue'),meta:{title:'Meetings & schedule'}},
  {path:'/budget',component:()=>import('./features/budget/BudgetPage.vue'),meta:{title:'Budget & resources'}},
  {path:'/assistant',component:()=>import('./features/assistant/AssistantPage.vue'),meta:{title:'AI project assistant'}},
  {path:'/profile',component:()=>import('./features/profile/ProfilePage.vue'),meta:{title:'Profile'}},
  {path:'/:pathMatch(.*)*',redirect:'/'}
]
const router=createRouter({history:createWebHashHistory(),routes,scrollBehavior:()=>({top:0})})
router.afterEach(to=>{document.title=`${to.meta.title} · Synkita`})

const app = createApp(App)
const pinia = createPinia()
app.use(pinia)
const stopClock = startClock()
watch(()=>clock.value.timeZone,zone=>{
  for(const [store,key] of [[useCalendarStore(pinia),'events'],[useAvailabilityStore(pinia),'rows'],[useMeetingsStore(pinia),'meetings']]) {
    store[key]=store[key].map(row=>{try{return inTimeZone(row,zone)}catch{return row}})
  }
})
if(import.meta.hot)import.meta.hot.dispose(stopClock)

// Demo workspaces persist per-project context in localStorage; signed-in
// shared workspaces persist in Supabase instead.
if (isDemoMode) {
  import('./stores/project').then(({ useProjectStore }) =>
    import('./stores/calendar').then(({ useCalendarStore }) =>
      installWorkspacePersistence(useProjectStore(pinia), useCalendarStore(pinia), undefined, useAvailabilityStore(pinia))
    )
  )
}

// Shared workspaces need a signed-in user; demo mode falls back to the
// tab-scoped demo session flag and the onboarding redirect guard.
router.beforeEach(async (to) => {
  console.log('[SetupDebug] beforeEach', router.currentRoute.value.fullPath, '->', to.fullPath)
  // While the create-project navigation lock is active, any automatic redirect
  // away from the analyzer is bounced back (Skip setup / Save to overview
  // unlock it explicitly before navigating elsewhere).
  if (isAnalysisRouteLocked() && to.path !== '/distribution' && to.path !== '/login') {
    console.log('[SetupDebug] blocked redirect during analysis lock:', to.fullPath)
    return { path: '/distribution', query: { stage: 'analysis' } }
  }
  if (to.meta.public) return true
  if (isDemoMode) {
    if (!hasDemoSession()) return { path: '/login' }
    const { useProjectStore } = await import('./stores/project')
    return workspaceRedirect(to, useProjectStore()) || true
  }
  const { useAuthStore } = await import('./stores/auth')
  const auth = useAuthStore()
  if (!auth.ready) await auth.init()
  if (!auth.isSignedIn) return { path: '/login' }
  const store = useProjectStore(pinia)
  if (store.sharedLoadedFor === auth.user?.id && store.selected && !store.projects.some((p) => p.id === store.selected)) {
    const fallback = store.projects[0]?.id || ''
    if (fallback) await store.selectProject(fallback)
    else store.selected = ''
  }
  return true
})

// Switching projects while /setup is open must never show the upload screen
// for a project that is already planned: send planned projects to their
// dashboard. Entering /setup via "New project" does not change the selected
// project, so it never triggers this watcher and the form always shows.
// The 'analysis' stage is NOT redirected: the create-project flow selects the
// new project (which fires this watcher) and then navigates straight to
// /distribution?stage=analysis — the watcher must not bounce that to /dashboard.
import { lockAnalysisRoute, isAnalysisRouteLocked } from './stores/analysisRouteLock.js'
watch(() => useProjectStore(pinia).selected, (id) => {
  const store = useProjectStore(pinia)
  if (router.currentRoute.value.path !== '/setup') return
  const stage = store.overviewStages[id] || (store.project?.onboarded ? 'dashboard' : 'setup')
  if (stage !== 'setup' && stage !== 'analysis') {
    console.log('[SetupDebug] selected-watcher redirect -> /dashboard', { id, stage, from: router.currentRoute.value.fullPath })
    router.replace('/dashboard')
  }
})

app.use(router)
app.mount('#app')
