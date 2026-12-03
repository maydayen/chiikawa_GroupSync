import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createRouter, createWebHashHistory } from 'vue-router'
import App from './App.vue'
import { useProjectStore } from './stores/project'
import { hasDemoSession } from './stores/demoSession'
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
// Onboarding guard (restored intent from ContributionTracking): a fresh session
// must flow welcome -> AI onboarding -> generated project. Deep links into the
// workspace before the user describes their project route to the dashboard,
// which shows the onboarding hero until setup is complete. The demo session
// (set by the login page) still opens the sample workspace directly.
router.beforeEach((to)=>{
  if(to.meta.public) return true
  const store=useProjectStore()
  if(!hasDemoSession() && !store.onboarded && !store.distributedTasks.length){
    return to.path==='/dashboard' ? true : {path:'/dashboard'}
  }
  return true
})
router.afterEach(to=>{document.title=`${to.meta.title} · GroupSync`})
createApp(App).use(createPinia()).use(router).mount('#app')
