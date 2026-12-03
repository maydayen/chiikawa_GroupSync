import { createApp, watch } from 'vue'
import { createPinia } from 'pinia'
import { createRouter, createWebHashHistory } from 'vue-router'
import App from './App.vue'
import { useProjectStore } from './stores/project'
import { useCalendarStore } from './stores/calendar'
import { installWorkspacePersistence } from './stores/workspacePersistence'
import { workspaceRedirect } from './stores/onboarding'
import './styles.css'
import './experience.css'
import './workspace.css'
const routes = [
  {path:'/',component:()=>import('./features/welcome/WelcomePage.vue'),meta:{title:'Welcome',public:true}},
  {path:'/login',component:()=>import('./features/welcome/LoginPage.vue'),meta:{title:'Sign in',public:true}},
  {path:'/dashboard',component:()=>import('./features/dashboard/DashboardPage.vue'),meta:{title:'Dashboard'}},
  {path:'/analysis',component:()=>import('./features/analysis/AnalysisPage.vue'),meta:{title:'Task analysis'}},
  {path:'/tasks',component:()=>import('./features/tasks/TasksPage.vue'),meta:{title:'Tasks & contributions'}},
  {path:'/meetings',component:()=>import('./features/meetings/MeetingsPage.vue'),meta:{title:'Meetings & schedule'}},
  {path:'/budget',component:()=>import('./features/budget/BudgetPage.vue'),meta:{title:'Budget & resources'}},
  {path:'/assistant',component:()=>import('./features/assistant/AssistantPage.vue'),meta:{title:'AI project assistant'}},
  {path:'/:pathMatch(.*)*',redirect:'/'}
]
const router=createRouter({history:createWebHashHistory(),routes,scrollBehavior:()=>({top:0})})
const pinia = createPinia()
const app = createApp(App).use(pinia)
const store = useProjectStore(pinia)
const calendar = useCalendarStore(pinia)
installWorkspacePersistence(store, calendar)
watch(() => store.selected, (_, previous) => {
  store.switchContext(previous)
  const target = workspaceRedirect({path:router.currentRoute.value.path,meta:router.currentRoute.value.meta},store)
  if(target) router.replace(target)
}, {flush:'sync'})
router.beforeEach(to => workspaceRedirect(to, store) || true)
router.afterEach(to=>{document.title=`${to.meta.title} · GroupSync`})
app.use(router).mount('#app')
