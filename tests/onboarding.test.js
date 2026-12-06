import test from 'node:test'
import assert from 'node:assert/strict'
import {createPinia,setActivePinia} from 'pinia'
import {nextTick,watch} from 'vue'
import {useProjectStore} from '../src/stores/project.js'
import {useCalendarStore} from '../src/stores/calendar.js'
import {workspaceRedirect} from '../src/stores/onboarding.js'
import {installWorkspacePersistence} from '../src/stores/workspacePersistence.js'
function setup(){setActivePinia(createPinia());const p=useProjectStore(),c=useCalendarStore();watch(()=>p.selected,(_,old)=>p.switchContext(old),{flush:'sync'});return {p,c}}
const route=path=>({path,meta:{public:path==='/'}})
test('fresh workspace and stale demo flags cannot bypass onboarding',()=>{
 const {p}=setup();assert.equal(p.projectTasks.length,0);assert.equal(p.projectExpenses.length,0)
 // New users start on setup, but every workspace tab stays accessible.
 assert.equal(workspaceRedirect(route('/tasks'),p),null);assert.equal(workspaceRedirect(route('/'),p),null)
 assert.equal(p.saveContributionSetup({content:'   '}),false)
 assert.equal(p.saveContributionSetup({content:'Build a campus accessibility app',teamSize:3}),true)
 assert.equal(p.project.onboarded,false);assert.equal(workspaceRedirect(route('/dashboard'),p),'/analysis')
 assert.equal(workspaceRedirect(route('/analysis'),p),null)
})
test('AI results create tasks and schedule without importing samples, survive reload and project switching',async()=>{
 const memory=new Map();const storage={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)}
 const {p,c}=setup();installWorkspacePersistence(p,c,storage)
 p.saveContributionSetup({content:'Build an accessibility app',teamSize:2})
 p.distributedTasks=[{title:'Audit accessible routes',owner:'You',due:'2026-12-08',effort:'2h',priority:'High'}]
 p.applyDistributedTasksToProject();const id=p.selected
 assert.equal(p.project.onboarded,true);assert.equal(p.projectTasks[0].title,'Audit accessible routes');assert.equal(p.projectTasks.length,1)
 assert.ok(c.events.some(e=>e.project===id));assert.equal(p.projectExpenses.length,0)
 assert.equal(workspaceRedirect(route('/tasks'),p),null)
 p.selected='campus';assert.equal(p.projectTasks.length,10);assert.equal(p.distributedTasks.length,0)
 p.selected=id;assert.equal(p.distributedTasks.length,1);assert.equal(p.teamSize,2)
 await nextTick();const fresh=setup();installWorkspacePersistence(fresh.p,fresh.c,storage)
 assert.equal(fresh.p.selected,id);assert.equal(fresh.p.projectTasks[0].title,'Audit accessible routes');assert.equal(fresh.p.project.onboarded,true)
 fresh.p.addProject({name:'Second project'});assert.equal(fresh.p.projectTasks.length,0);assert.equal(fresh.p.distributedTasks.length,0)
 // Tabs are fully usable on a brand-new empty project.
 assert.equal(workspaceRedirect(route('/tasks'),fresh.p),null)
 assert.equal(workspaceRedirect(route('/budget'),fresh.p),null)
 // Demo projects stay fully accessible regardless of stage.
 fresh.p.selected='campus';fresh.p.switchContext(null)
 assert.equal(fresh.p.project.demo,true)
 assert.equal(workspaceRedirect(route('/tasks'),fresh.p),null)
 assert.equal(workspaceRedirect(route('/analysis'),fresh.p),null)
})
test('uploaded requirements enter analysis and malformed saved JSON starts safely',()=>{
 const {p,c}=setup();installWorkspacePersistence(p,c,{getItem:()=>'{broken',setItem:()=>{}})
 assert.equal(p.saveContributionSetup({fileName:'brief.pdf',fileBase64:'cGRm',fileMimeType:'application/pdf'}),true)
 assert.equal(workspaceRedirect(route('/budget'),p),'/analysis')
 p.applyDistributedTasksToProject();assert.equal(p.project.onboarded,false)
})

test('enterSpace onboarding enters dashboard directly and allows editing project name and course', async ()=>{
 const {p}=setup()
 const id = await p.addProject({ name: 'Detected Recycling App', course: 'ENV302' })
 assert.ok(id)
 assert.equal(p.saveContributionSetup({ content: 'Track campus recycling bins', teamSize: 3, enterSpace: true }), true)
 assert.equal(p.overviewStage, 'dashboard')
 assert.equal(p.project.onboarded, true)
 assert.equal(await p.updateProjectDetails({ name: 'Green Campus Tracker', course: 'ENV305' }), true)
 assert.equal(p.project.name, 'Green Campus Tracker')
 assert.equal(p.project.course, 'ENV305')
})
