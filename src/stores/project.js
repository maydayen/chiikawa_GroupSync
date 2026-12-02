import { defineStore } from 'pinia'
import { progress, overdue, mascotState } from './metrics'

export const useProjectStore = defineStore('project', {
  state: () => ({
    displayName: '',
    selected: 'campus',
    today: '2026-12-01',
    members: [
      { name: 'You', initials: 'YL', color: '#5c79a4' },
      { name: 'Amelia', initials: 'AT', color: '#9a85b6' },
      { name: 'Marcus', initials: 'ML', color: '#629a91' },
      { name: 'Sarah', initials: 'SK', color: '#c69a5c' }
    ],
    projects: [
      { id: 'campus', name: 'Sustainable Campus', course: 'ENV302 · Group assignment', due: 'Dec 08, 2026', budget: 500 },
      { id: 'studio', name: 'Design Studio', course: 'DES201 · Team project', due: 'Dec 15, 2026', budget: 200 }
    ],
    tasks: [
      { id: 1, project: 'campus', title: 'Complete student survey analysis', owner: 'Amelia', due: '2026-11-30', status: 'In progress', priority: 'High' },
      { id: 2, project: 'campus', title: 'Design the final presentation', owner: 'You', due: '2026-12-03', status: 'In progress', priority: 'High' },
      { id: 3, project: 'campus', title: 'Write sustainability recommendations', owner: 'Marcus', due: '2026-12-04', status: 'To do', priority: 'Medium' },
      { id: 4, project: 'campus', title: 'Review report against the rubric', owner: 'Sarah', due: '2026-12-06', status: 'Review', priority: 'Medium' },
      ...['Research campus energy use', 'Draft the project proposal', 'Collect student responses', 'Outline the final report', 'Compare case studies', 'Define project objectives'].map((title, i) => ({
        id: i + 5,
        project: 'campus',
        title,
        owner: ['You', 'Amelia', 'Marcus', 'Sarah'][i % 4],
        due: '2026-11-28',
        status: 'Done',
        priority: 'Medium'
      })),
      { id: 101, project: 'studio', title: 'Create low-fidelity wireframes', owner: 'You', due: '2026-12-05', status: 'In progress', priority: 'High' },
      { id: 102, project: 'studio', title: 'Conduct user usability testing', owner: 'Sarah', due: '2026-12-09', status: 'To do', priority: 'Medium' },
      { id: 103, project: 'studio', title: 'Finalize design system palette', owner: 'Amelia', due: '2026-11-29', status: 'Done', priority: 'Low' }
    ],
    expenses: [
      { id: 1, project: 'campus', name: 'Presentation materials', owner: 'You', amount: 48, date: '2026-11-28' },
      { id: 2, project: 'campus', name: 'Survey printing', owner: 'Marcus', amount: 32, date: '2026-11-29' },
      { id: 3, project: 'campus', name: 'Prototype supplies', owner: 'Sarah', amount: 105, date: '2026-11-30' },
      { id: 4, project: 'studio', name: 'Figma & icon assets', owner: 'You', amount: 25, date: '2026-11-30' }
    ],
    meetings: [],
    notice: '',
    assistantOpen: false
  }),
  getters: {
    project: (s) => s.projects.find((p) => p.id === s.selected),
    projectTasks: (s) => s.tasks.filter((t) => t.project === s.selected),
    projectExpenses: (s) => s.expenses.filter((e) => e.project === s.selected),
    completion() {
      return progress(this.projectTasks)
    },
    late() {
      return overdue(this.projectTasks, this.today)
    },
    mood() {
      return mascotState(this.projectTasks, this.today)
    },
    spent() {
      return this.projectExpenses.reduce((sum, e) => sum + e.amount, 0)
    }
  },
  actions: {
    notify(message) {
      this.notice = message
    },
    addTask(task) {
      this.tasks.push({
        status: 'To do',
        ...task,
        id: Date.now(),
        project: this.selected
      })
      this.notify('Task added to the project.')
    },
    updateTask(id, updates) {
      const target = this.tasks.find((t) => t.id === id)
      if (target) {
        Object.assign(target, updates)
        this.notify('Task updated.')
      }
    },
    deleteTask(id) {
      const index = this.tasks.findIndex((t) => t.id === id)
      if (index > -1) {
        this.tasks.splice(index, 1)
        this.notify('Task removed.')
      }
    },
    addExpense(expense) {
      this.expenses.push({ ...expense, id: Date.now(), project: this.selected })
      this.notify('Expense recorded in this demo.')
    },
    resetNotice() {
      this.notice = ''
    }
  }
})
import { progress,overdue,mascotState } from './metrics'
import { useCalendarStore, planTaskEvents } from './calendar'
const BASE_MEMBERS=[{name:'You',initials:'YL',color:'#5c79a4'},{name:'Amelia',initials:'AT',color:'#9a85b6'},{name:'Marcus',initials:'ML',color:'#629a91'},{name:'Sarah',initials:'SK',color:'#c69a5c'}]
const EXTRA_COLORS=['#7c8ea6','#947e9e','#6a8f7b','#b58863','#5f8596','#8f7b72','#7185a8','#a68378']

function buildMembers(count){
 const n=Math.max(1,Math.min(12,Number(count)||4))
 return Array.from({length:n},(_,i)=>{
  if(i<BASE_MEMBERS.length)return {...BASE_MEMBERS[i]}
  const num=i+1
  return {name:`Member ${num}`,initials:`M${num}`,color:EXTRA_COLORS[(i-BASE_MEMBERS.length)%EXTRA_COLORS.length]}
 })
}

export const useProjectStore=defineStore('project',{
 state:()=>({displayName:'',selected:'campus',today:'2026-12-01',overviewStage:'initial',teamSize:4,contributionDoc:{fileName:'',fileSize:0,fileMimeType:'',fileBase64:'',content:''},analysisMessages:[],distributedTasks:[],analysisSummary:'',analysisInteractionId:null,members:buildMembers(4),projects:[{id:'campus',name:'Sustainable Campus',course:'ENV302 · Group assignment',due:'Dec 08, 2026',budget:500},{id:'studio',name:'Design Studio',course:'DES201 · Team project',due:'Dec 15, 2026',budget:200}],tasks:[{id:1,project:'campus',title:'Complete student survey analysis',owner:'Amelia',due:'2026-11-30',status:'In progress',priority:'High'},{id:2,project:'campus',title:'Design the final presentation',owner:'You',due:'2026-12-03',status:'In progress',priority:'High'},{id:3,project:'campus',title:'Write sustainability recommendations',owner:'Marcus',due:'2026-12-04',status:'To do',priority:'Medium'},{id:4,project:'campus',title:'Review report against the rubric',owner:'Sarah',due:'2026-12-06',status:'Review',priority:'Medium'},...['Research campus energy use','Draft the project proposal','Collect student responses','Outline the final report','Compare case studies','Define project objectives'].map((title,i)=>({id:i+5,project:'campus',title,owner:['You','Amelia','Marcus','Sarah'][i%4],due:'2026-11-28',status:'Done',priority:'Medium'}))],expenses:[{id:1,project:'campus',name:'Presentation materials',owner:'You',amount:48,date:'2026-11-28'},{id:2,project:'campus',name:'Survey printing',owner:'Marcus',amount:32,date:'2026-11-29'},{id:3,project:'campus',name:'Prototype supplies',owner:'Sarah',amount:105,date:'2026-11-30'}],meetings:[],notice:'',assistantOpen:false}),
 getters:{project:s=>s.projects.find(p=>p.id===s.selected),projectTasks:s=>s.tasks.filter(t=>t.project===s.selected),projectExpenses:s=>s.expenses.filter(e=>e.project===s.selected),completion(){return progress(this.projectTasks)},late(){return overdue(this.projectTasks,this.today)},mood(){return mascotState(this.projectTasks,this.today)},spent(){return this.projectExpenses.reduce((sum,e)=>sum+e.amount,0)}},
 actions:{notify(message){this.notice=message},addTask(task){this.tasks.push({...task,id:Date.now(),project:this.selected,status:'To do'});this.notify('Task added to the project.')},addExpense(expense){this.expenses.push({...expense,id:Date.now(),project:this.selected});this.notify('Expense recorded in this demo.')},updateExpense(id,changes){const index=this.expenses.findIndex(e=>e.id===id);if(index<0)return;this.expenses[index]={...this.expenses[index],...changes,name:String(changes.name||this.expenses[index].name).trim()||this.expenses[index].name,amount:Math.round(Number(changes.amount||this.expenses[index].amount)*100)/100};this.notify('Expense updated in this demo.')},removeExpense(id){this.expenses=this.expenses.filter(e=>e.id!==id);this.notify('Expense removed from this demo.')},updateBudget(amount){const value=Math.round(Number(amount)*100)/100;if(!Number.isFinite(value)||value<0)return false;this.project.budget=value;this.notify(`Project budget set to RM ${value.toFixed(2)}.`);return true},addProject({name,course='',due,budget=0}){const cleanName=String(name||'').trim();if(!cleanName)return null;const id=`project-${Date.now()}`;this.projects.push({id,name:cleanName,course:course||'Custom project',due:due||'TBD',budget:Math.max(0,Math.round(Number(budget)*100)/100||0)});this.selected=id;this.overviewStage='initial';this.notify(`Created ${cleanName}. Set up the document and team to start.`);return id},setOverviewStage(stage){this.overviewStage=stage},setTeamSize(count){const n=Math.max(1,Math.min(12,Number(count)||4));this.teamSize=n;this.members=buildMembers(n)},saveContributionSetup({fileName='',fileSize=0,fileMimeType='',fileBase64='',content='',teamSize=4}){this.contributionDoc={fileName,fileSize,fileMimeType,fileBase64,content};this.setTeamSize(teamSize);this.analysisMessages=[];this.distributedTasks=[];this.analysisSummary='';this.analysisInteractionId=null;this.overviewStage='dashboard';this.notify(`Starting AI analysis for ${this.teamSize} ${this.teamSize===1?'person':'people'}.`)},addDistributedTask(){const owner=this.members[this.distributedTasks.length%this.members.length]?.name||'You';this.distributedTasks.push({id:`manual-${Date.now()}`,title:'New task',description:'',owner,priority:'Medium',due:this.today,effort:'2h'})},removeDistributedTask(id){this.distributedTasks=this.distributedTasks.filter(t=>t.id!==id)},applyDistributedTasksToProject(){if(!this.distributedTasks.length)return;const remaining=this.tasks.filter(t=>t.project!==this.selected);const mapped=this.distributedTasks.map((t,i)=>({id:Date.now()+i,project:this.selected,title:t.title.trim()||`Task ${i+1}`,owner:t.owner||'You',due:t.due||this.today,status:'To do',priority:t.priority||'Medium',effort:t.effort||'2h'}));this.tasks=[...remaining,...mapped];const calendar=useCalendarStore();const planned=planTaskEvents({tasks:mapped,projectId:this.selected,events:calendar.events.filter(e=>e.project===this.selected&&!e.id.startsWith('ai-task-')),today:this.today});calendar.addPlannedTaskEvents({project:this.selected,events:planned});this.overviewStage='dashboard';this.notify(`Saved ${mapped.length} distributed tasks with ${planned.length} recommended work blocks.`)},resetNotice(){this.notice=''}}
})
