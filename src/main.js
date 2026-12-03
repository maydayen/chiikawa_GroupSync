import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createRouter, createWebHashHistory } from 'vue-router'
import App from './App.vue'
import './styles.css'
import './experience.css'
import './workspace.css'
import { isDemoMode } from './services/supabase'
import { hasDemoSession } from './stores/demoSession'
const routes = [
  {path:'/',component:()=>import('./features/welcome/WelcomePage.vue'),meta:{title:'Welcome',public:true}},
  {path:'/login',component:()=>import('./features/welcome/LoginPage.vue'),meta:{title:'Sign in',public:true}},
  {path:'/dashboard',component:()=>import('./features/dashboard/DashboardPage.vue'),meta:{title:'Dashboard'}},
  {path:'/projects/new',component:()=>import('./features/projects/NewProjectPage.vue'),meta:{title:'New project'}},
  {path:'/analysis',component:()=>import('./features/analysis/AnalysisPage.vue'),meta:{title:'Task analysis'}},
  {path:'/tasks',component:()=>import('./features/tasks/TasksPage.vue'),meta:{title:'Tasks & contributions'}},
  {path:'/meetings',component:()=>import('./features/meetings/MeetingsPage.vue'),meta:{title:'Meetings & schedule'}},
  {path:'/budget',component:()=>import('./features/budget/BudgetPage.vue'),meta:{title:'Budget & resources'}},
  {path:'/assistant',component:()=>import('./features/assistant/AssistantPage.vue'),meta:{title:'AI project assistant'}},
  {path:'/:pathMatch(.*)*',redirect:'/'}
]
const router=createRouter({history:createWebHashHistory(),routes,scrollBehavior:()=>({top:0})})
router.afterEach(to=>{document.title=`${to.meta.title} · GroupSync`})

// Shared workspaces need a signed-in user; demo mode falls back to the
// tab-scoped demo session flag.
router.beforeEach(async (to) => {
  if (to.meta.public) return true
  if (isDemoMode) {
    if (!hasDemoSession()) return { path: '/login' }
    return true
  }
  const { useAuthStore } = await import('./stores/auth')
  const auth = useAuthStore()
  if (!auth.ready) await auth.init()
  if (!auth.isSignedIn) return { path: '/login' }
  return true
})
createApp(App).use(createPinia()).use(router).mount('#app')
