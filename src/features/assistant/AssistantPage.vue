<script setup>
defineOptions({ name: 'AssistantPage' })
import { formatTimestamp } from '../../utils/dateTime.js'
import {computed, onMounted, ref, watch} from 'vue'
import {useRoute, useRouter} from 'vue-router'
import Otter from '../../components/Otter.vue'
import AskSyncyConversation from '../../components/AskSyncyConversation.vue'
import Panel from '../../components/Panel.vue'
import Icon from '../../components/Icon.vue'
import AppSelect from '../../components/AppSelect.vue'
import TaskDistributionReportBody from '../../components/TaskDistributionReportBody.vue'
import TaskDistributionReportModal from '../../components/TaskDistributionReportModal.vue'
import GithubDashboard from './GithubDashboard.vue'
import GdocsDashboard from './GdocsDashboard.vue'
import {useProjectStore} from '../../stores/project'
import {useCalendarStore} from '../../stores/calendar'
import {useAvailabilityStore} from '../../stores/availability'
import {useMeetingsStore} from '../../stores/meetings'
import {useGithubStore} from '../../stores/github'
import {useGdocsStore} from '../../stores/gdocs'
import {useAskSyncyStore} from '../../stores/askSyncy'
import {taskCodeFor} from '../../stores/githubAnalytics'
import {fetchProjectSignals, requestNudgeDraft, requestProgressSummary, refineTasksInConversation, requestOverallProjectReport} from '../../services/ilmuService'
import {printTaskDistributionReportPdf} from '../../utils/taskDistributionReportPdf'
import {shiftDay} from '../meetings/calendar'
import './assistant.css'
const s=useProjectStore(),calendar=useCalendarStore(),availabilityStore=useAvailabilityStore(),meetingsStore=useMeetingsStore(),githubStore=useGithubStore(),gdocsStore=useGdocsStore(),askSyncy=useAskSyncyStore(),route=useRoute(),router=useRouter()
const activeSection=ref(route.query.tab==='github'?'github':route.query.tab==='docs'?'docs':'assistant')
watch(()=>route.query.tab,tab=>{if(tab==='github')activeSection.value='github';else if(tab==='docs')activeSection.value='docs';else if(tab==='assistant')activeSection.value='assistant'})
function selectSection(section){activeSection.value=section;router.replace({path:'/assistant',query:section==='assistant'?{}:{tab:section}})}
const preview=ref('')
const askSyncyConversationRef=ref(null)
const mascotPrompts=[
 {prompt:'Give me a complete project overview.',icon:'Sparkles',tone:'blue'},
 {prompt:'What tasks are overdue?',icon:'Clock3',tone:'rose'},
 {prompt:'Are we on track?',icon:'ShieldCheck',tone:'mint'},
 {prompt:'Who contributes the most?',icon:'BarChart3',tone:'lavender'},
 {prompt:'Distribute tasks among our team members.',icon:'ListTodo',tone:'amber'}
]
function askFromMascotPill(prompt){
 askSyncyConversationRef.value?.sendMessage(prompt)
}

/* Left panel: cross-tab signals + nudges */
const signalsLoading=ref(false),signalsError=ref(''),alerts=ref([]),signalsReply=ref('')
const nudging=ref(null),nudgeText=ref(''),nudgeFor=null
async function loadSignals(){
 if(signalsLoading.value)return
 signalsLoading.value=true;signalsError.value='';alerts.value=[];nudgeText.value='';nudgeFor.value=null
 try{
  const result=await fetchProjectSignals({
   tasks:s.projectTasks,members:s.teamWithInvites,expenses:s.projectExpenses,
   budget:s.project.budget,events:calendar.events.filter(e=>e.project===s.selected),
   due:s.project.due,today:s.today
  })
  alerts.value=result.alerts;signalsReply.value=result.reply
 }catch(err){signalsError.value=err?.message||'Could not scan the workspace. Please try again.'}finally{signalsLoading.value=false}
}
async function draftNudge(alert){
 if(nudging.value)return
 nudging.value=alert.id;nudgeText.value='';nudgeFor.value=alert
 try{
  const result=await requestNudgeDraft({
   teammate:alert.teammate||'teammate',alertTitle:alert.title,alertDetail:alert.detail,
   tasks:s.projectTasks,events:calendar.events.filter(e=>e.project===s.selected),today:s.today
  })
  nudgeText.value=result.message
 }catch(err){signalsError.value=err?.message||'Could not draft the reminder. Please try again.'}finally{nudging.value=null}
}
const nudgeCopied=ref(false)
async function copyNudge(){
 try{await navigator.clipboard.writeText(nudgeText.value);nudgeCopied.value=true;setTimeout(()=>nudgeCopied.value=false,2000)}catch{nudgeText.value&&(signalsError.value='Copy failed. Select the message text manually.')}}
const severityClass=a=>a.severity==='High'?'status-done':a.severity==='Low'?'status-review':'status-progress'

/* Quick prompts */
const quickAction=ref(''),quickBusy=ref(''),quickResult=ref(''),quickError=ref('')
const proposedSlots=ref([])
function findFreeSlots(){
 const slots=[],dates=[]
 let day=s.today
 for(let i=0;i<7&&dates.length<5;i++){const d=day;const dow=new Date(`${d}T12:00:00Z`).getUTCDay();if(dow!==0&&dow!==6)dates.push(d);day=shiftDay(day,1)}
 for(const date of dates){
  const busy=calendar.events.filter(e=>e.project===s.selected&&e.date===date).map(e=>[e.start,e.end]).sort((a,b)=>a[0].localeCompare(b[0]))
  let cursor='10:00'
  for(const [start,end] of busy){if(start>cursor&&start<= '17:00')slots.push({date,start:cursor,end:start});cursor=end>cursor?end:cursor}
  if(cursor<= '15:00')slots.push({date,start:cursor,end:'17:00'})
 }
 return slots.slice(0,3)
}
async function runQuick(action){
 if(quickBusy.value)return
 quickAction.value=action;quickBusy.value=action;quickError.value='';quickResult.value='';proposedSlots.value=[]
 try{
  if(action==='breakdown'){
   const source=(s.contributionDoc?.content||'').trim()
   if(!source&&!s.contributionDoc?.fileBase64){router.push('/setup');return}
   const result=await refineTasksInConversation({message:'Break this assignment into tasks and assign them across the team.',currentTasks:[],members:s.teamWithInvites,projectName:s.project.name,today:s.today,rubricText:source,documentText:source,fileName:s.contributionDoc?.fileName||'',fileMimeType:s.contributionDoc?.fileMimeType||'',fileBase64:s.contributionDoc?.fileBase64||''})
   s.distributedTasks=result.tasks;s.analysisInteractionId=result.interactionId
   quickResult.value=result.reply
   router.push('/analysis')
  }else if(action==='summary'){
   const result=await requestProgressSummary({tasks:s.projectTasks,members:s.teamWithInvites,expenses:s.projectExpenses,budget:s.project.budget,projectName:s.project.name,today:s.today})
   quickResult.value=result.reply
  }else if(action==='meeting'){
   proposedSlots.value=findFreeSlots()
   if(!proposedSlots.value.length){quickError.value='No free weekday slots in the next 7 days. Your schedule is fully booked.'}
  }
 }catch(err){quickError.value=err?.message||'Something went wrong. Please try again.'}finally{quickBusy.value=''}
}
function addProposedSlot(slot){
 calendar.save({id:'',title:`Team sync (proposed)`,date:slot.date,start:slot.start,end:slot.end,kind:'team',location:'',note:'Proposed by Syncy from free schedule slots.'})
 proposedSlots.value=proposedSlots.value.filter(p=>p!==slot)
 s.notify(`Added team sync on ${slot.date} at ${slot.start}.`)
}

/* Link uploader on first page */
const linkInput=ref(''),linkType=ref('auto'),linkError=ref(''),linkBusy=ref(false)
onMounted(()=>{
 githubStore.checkAccountStatus()
 gdocsStore.checkAccountStatus()
 askSyncy.loadHistory(s.selected)
 askSyncy.loadReportHistory(s.selected)
})
watch(()=>s.selected,(pid)=>{
 if(pid){
  askSyncy.loadHistory(pid)
  askSyncy.loadReportHistory(pid)
 }
})
async function submitUploadedLink(){
 const url=linkInput.value.trim()
 if(!url||linkBusy.value)return
 linkError.value='';linkBusy.value=true
 try{
  const isDocs=linkType.value==='docs'||(linkType.value==='auto'&&/docs\.google\.com\/document/i.test(url))
  const isGithub=linkType.value==='github'||(linkType.value==='auto'&&(/github\.com/i.test(url)||/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(url)))
  if(isDocs){
   const ok=await gdocsStore.addUploadedLink(url)
   if(!ok&&gdocsStore.current.syncError)linkError.value=gdocsStore.current.syncError
   linkInput.value=''
  }else if(isGithub){
   const ok=await githubStore.addUploadedLink(url)
   if(!ok&&githubStore.current.syncError)linkError.value=githubStore.current.syncError
   linkInput.value=''
  }else{
   linkError.value='Enter a GitHub repository URL (e.g. https://github.com/owner/repo) or a Google Docs URL.'
  }
 }finally{
  linkBusy.value=false
 }
}

/* Overall Project & Task Distribution Report */
const reportTab=ref('overall')
const reportLoading=ref(false),reportError=ref(''),overallReport=ref(null)

/* AI Task Distribution Report inside "Generate formal report" */
const selectedTdReportId=ref('')
const draftProposalEdits=ref([])
const tdAiBusy=computed(()=>askSyncy.loading)
const tdReportLoading=computed(()=>askSyncy.reportLoading)
const tdReportError=computed(()=>askSyncy.reportError||askSyncy.error)
const tdReports=computed(()=>askSyncy.reportsFor(s.selected))
const latestProposalMsg=computed(()=>askSyncy.latestProposalMessageFor(s.selected))
const activeModalTdReport=computed(()=>askSyncy.activeReportFor(s.selected))
const selectedTdReport=computed(()=>{
 return tdReports.value.find(r=>r.id===selectedTdReportId.value)||tdReports.value[0]||null
})

function syncDraftEdits(){
 if(latestProposalMsg.value?.proposal?.allocations?.length){
  draftProposalEdits.value=latestProposalMsg.value.proposal.allocations
  return
 }
 const baseTasks=s.distributedTasks.length?s.distributedTasks:s.projectTasks
 draftProposalEdits.value=baseTasks.map((t,idx)=>({
  id:String(t.id||`td-${idx+1}`),
  title:t.title,
  description:t.description||'',
  owner:t.owner||s.members[0]?.name||'Unassigned',
  initialOwner:t.owner||s.members[0]?.name||'Unassigned',
  previousOwner:t.owner||'Unassigned',
  isExistingTask:Boolean(s.projectTasks.some(pt=>pt.id===t.id||pt.title===t.title)),
  priority:t.priority||'Medium',
  due:t.due||'',
  effort:t.effort||'Not specified',
  sourceEffort:t.effort||'',
  reason:s.distributedTasks.length?'From Task Distribution workspace draft':'Confirmed project board assignment'
 }))
}
watch(()=>[s.selected,latestProposalMsg.value,s.distributedTasks.length,s.projectTasks.length],syncDraftEdits,{immediate:true})

const tdSourceMode=computed(()=>{
 if(latestProposalMsg.value?.proposal?.status==='confirmed')return 'Confirmed AI Allocation'
 if(latestProposalMsg.value?.proposal)return 'AI Recommendation (Pending Confirmation)'
 if(s.distributedTasks.length)return 'Task Distribution Draft'
 return 'Confirmed Board Tasks'
})

async function runAiDistributionForReport(){
 if(askSyncy.loading)return
 await askSyncy.sendMessage({
  message:'Recommend a balanced task distribution across our team members based on skills, workload, deadlines, and availability.',
  projectStore:s,
  calendarStore:calendar,
  availabilityStore,
  meetingsStore,
  githubStore,
  gdocsStore
 })
 syncDraftEdits()
}

async function generateTdReport(){
 if(askSyncy.reportLoading)return
 const msg=latestProposalMsg.value
 const proposalOverride=msg?null:{
  status:s.distributedTasks.length?'pending':'confirmed',
  allocations:draftProposalEdits.value
 }
 const rep=await askSyncy.generateDistributionReport({
  projectId:s.selected,
  msgId:msg?.id||null,
  proposalOverride,
  projectStore:s,
  calendarStore:calendar,
  availabilityStore,
  meetingsStore,
  githubStore,
  gdocsStore
 })
 if(rep){
  selectedTdReportId.value=rep.id
  askSyncy.closeReportPreview()
  s.notify('AI Task Distribution Report generated and saved to history.')
 }
}

async function confirmTdProposal(){
 const msg=latestProposalMsg.value
 if(msg?.proposal?.status==='pending'){
  await askSyncy.confirmProposal({projectId:s.selected,msgId:msg.id,projectStore:s})
 }
}

function previewTdReportModal(){
 if(selectedTdReport.value){
  askSyncy.openReportPreview(s.selected,selectedTdReport.value.id)
 }
}

function exportTdPdf(){
 if(selectedTdReport.value){
  printTaskDistributionReportPdf(selectedTdReport.value)
 }
}
function buildMemberDistributionRows(){
 const ghMap=Object.fromEntries(githubStore.memberStats.map(m=>[m.memberName,m]))
 const gdMap=Object.fromEntries(gdocsStore.memberStats.map(m=>[m.memberName,m]))
 return s.teamWithInvites.map(m=>{
  const tasks=s.projectTasks.filter(t=>t.owner===m.name)
  const completed=tasks.filter(t=>t.status==='Done').length
  const overdueCount=tasks.filter(t=>t.status!=='Done'&&t.due&&t.due<s.today).length
  return {
   memberName:m.name,
   assigned:tasks.length,
   completed,
   remaining:tasks.length-completed,
   overdue:overdueCount,
   githubCommits:ghMap[m.name]?.commits||0,
   githubPrs:ghMap[m.name]?.pullRequests||0,
   githubReviews:ghMap[m.name]?.reviews||0,
   docsRevisions:gdMap[m.name]?.revisionCount||0
  }
 })
}
async function generateOverallReport(){
 if(reportLoading.value)return
 reportLoading.value=true;reportError.value=''
 const distribution=buildMemberDistributionRows()
 const detailedTasks=s.projectTasks.map((t,idx)=>{
  const gh=githubStore.taskEvidenceById[t.id]
  const gd=gdocsStore.taskEvidenceById[t.id]
  const ghParts=[]
  if(gh?.branches?.length)ghParts.push(`Branch: ${gh.branches.join(', ')}`)
  if(gh?.pullRequests?.length)ghParts.push(gh.pullRequests.map(p=>`PR #${p.number} (${p.status})`).join(', '))
  if(gh?.commits?.length)ghParts.push(`${gh.commits.length} commit(s)`)
  const gdParts=[]
  if(gd?.documentTitle)gdParts.push(gd.documentTitle)
  if(gd?.sectionName)gdParts.push(`Section: ${gd.sectionName}`)
  if(gd?.revisions?.length)gdParts.push(`${gd.revisions.length} rev(s)`)
  return {
   code:taskCodeFor(t,idx),
   title:t.title,
   owner:t.owner,
   status:t.status,
   priority:t.priority,
   due:t.due,
   githubEvidence:ghParts.join(' · ')||'None',
   docsEvidence:gdParts.join(' · ')||'None'
  }
 })
 const uploadedLinks={
  github:[...new Set([...githubStore.current.uploadedLinks,...(githubStore.current.repository?.htmlUrl?[githubStore.current.repository.htmlUrl]:[])])],
  googleDocs:[...new Set([...gdocsStore.current.uploadedLinks,...gdocsStore.current.documents.map(d=>d.url).filter(Boolean)])]
 }
 const rubricInfo={
  fileName:s.contributionDoc?.fileName||'',
  hasContent:Boolean(s.contributionDoc?.content?.trim()||s.contributionDoc?.fileBase64)
 }
 const snapshot={
  projectName:s.project.name,
  course:s.project.course,
  due:s.project.due,
  today:s.today,
  completionPercent:s.completion,
  budget:s.project.budget,
  spent:s.spent,
  tasksTotal:s.projectTasks.length,
  tasksCompleted:s.projectTasks.filter(t=>t.status==='Done').length,
  overdueTasks:s.late.length,
  githubPercent:githubStore.completionPercent,
  gdocsPercent:gdocsStore.completionPercent,
  rubricInfo,
  uploadedLinks,
  detailedTasks,
  distribution
 }
 try{
  const ai=await requestOverallProjectReport({
   ...snapshot,
   members:distribution,
   tasks:detailedTasks,
   rubric:{
    fileName:s.contributionDoc?.fileName||'',
    fileMimeType:s.contributionDoc?.fileMimeType||'',
    fileBase64:s.contributionDoc?.fileBase64||'',
    content:s.contributionDoc?.content||''
   },
   uploadedLinks,
   github:{
    completionPercent:githubStore.completionPercent,
    repository:githubStore.current.repository?.fullName||'',
    stats:githubStore.overviewStats,
    modules:githubStore.moduleRecords.slice(0,8)
   },
   gdocs:{
    completionPercent:gdocsStore.completionPercent,
    documents:gdocsStore.current.documents.map(d=>({title:d.title,url:d.url})),
    stats:gdocsStore.overviewStats,
    sections:gdocsStore.sectionContributions.slice(0,12)
   }
  })
  overallReport.value={generatedAt:new Date().toISOString(),snapshot,ai}
  s.notify('Formal AI project & task distribution report generated.')
 }catch(err){
  reportError.value=err?.message||'Could not generate AI report.'
  overallReport.value={generatedAt:new Date().toISOString(),snapshot,ai:null}
 }finally{
  reportLoading.value=false
 }
}
function downloadBlob(filename,content,mime){
 const blob=new Blob([content],{type:mime})
 const url=URL.createObjectURL(blob)
 const a=document.createElement('a')
 a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove()
 URL.revokeObjectURL(url)
}
function safeSlug(){return (s.project.name||'project').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')}
function escHtml(str){return String(str||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')}
function buildFormalReportHtml(r){
 const snap=r.snapshot
 return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escHtml(snap.projectName)} - Formal Project &amp; Task Distribution Report</title><style>`+
  `@page{size:A4;margin:16mm;}body{font-family:'Segoe UI',Calibri,Arial,sans-serif;color:#1e293b;line-height:1.55;margin:0;padding:24px;font-size:12px;}`+
  `.doc-head{border-bottom:2.5px solid #172d50;padding-bottom:12px;margin-bottom:16px;display:flex;justify-content:space-between;align-items:flex-end;gap:16px;}`+
  `.doc-head h1{margin:0 0 4px;font-size:20px;color:#172d50;letter-spacing:-0.3px;}`+
  `.doc-head p{margin:0;color:#475569;font-size:12px;}`+
  `.doc-brand{font-size:11px;color:#64748b;text-align:right;white-space:nowrap;}`+
  `.meta-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px 18px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:6px;padding:12px 14px;margin-bottom:16px;font-size:12px;}`+
  `.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:18px;}`+
  `.kpi{border:1px solid #cbd5e1;border-radius:6px;padding:10px 12px;background:#fff;}`+
  `.kpi span{display:block;font-size:10px;text-transform:uppercase;letter-spacing:.5px;color:#64748b;}`+
  `.kpi strong{display:block;font-size:18px;color:#172d50;margin-top:3px;}`+
  `h2{color:#172d50;font-size:14px;margin:18px 0 8px;padding-bottom:4px;border-bottom:1px solid #e2e8f0;page-break-after:avoid;}`+
  `p{margin:0 0 8px;}`+
  `table{width:100%;border-collapse:collapse;margin:8px 0 14px;page-break-inside:auto;}`+
  `tr{page-break-inside:avoid;}`+
  `th,td{border:1px solid #cbd5e1;padding:7px 8px;text-align:left;font-size:11.5px;vertical-align:top;}`+
  `th{background:#f1f5f9;color:#172d50;font-weight:600;}`+
  `ul{margin:6px 0 12px;padding-left:18px;}li{margin-bottom:4px;}`+
  `.doc-footer{margin-top:24px;padding-top:10px;border-top:1px solid #e2e8f0;font-size:10.5px;color:#64748b;display:flex;justify-content:space-between;}`+
  `@media print{body{padding:0;}}</style></head><body>`+
  `<div class="doc-head"><div><h1>Formal Project &amp; Task Distribution Report</h1><p>${escHtml(snap.projectName)} &middot; ${escHtml(snap.course)}</p></div><div class="doc-brand"><strong>SyncKita</strong><br>Syncy AI Evaluation</div></div>`+
  `<div class="meta-grid">`+
   `<div><strong>Project Name:</strong> ${escHtml(snap.projectName)}</div>`+
   `<div><strong>Course / Group:</strong> ${escHtml(snap.course)}</div>`+
   `<div><strong>Target Due Date:</strong> ${escHtml(snap.due)}</div>`+
   `<div><strong>Report Generated:</strong> ${escHtml(formatTimestamp(r.generatedAt))}</div>`+
   `<div><strong>Rubric / Brief Source:</strong> ${escHtml(snap.rubricInfo?.fileName||(snap.rubricInfo?.hasContent?'Pasted project brief':'Not attached'))}</div>`+
   `<div><strong>Budget Utilisation:</strong> RM ${escHtml(snap.spent)} / RM ${escHtml(snap.budget)}</div>`+
  `</div>`+
  `<div class="kpis">`+
   `<div class="kpi"><span>Overall Tasks</span><strong>${snap.completionPercent}%</strong></div>`+
   `<div class="kpi"><span>Tasks Completed</span><strong>${snap.tasksCompleted} / ${snap.tasksTotal}</strong></div>`+
   `<div class="kpi"><span>GitHub Progress</span><strong>${snap.githubPercent}%</strong></div>`+
   `<div class="kpi"><span>Google Docs Progress</span><strong>${snap.gdocsPercent}%</strong></div>`+
  `</div>`+
  (r.ai?`<h2>1. Executive Summary &amp; Overall Performance</h2><p>${escHtml(r.ai.executiveSummary)}</p><p>${escHtml(r.ai.overallPerformance)}</p>`+
   `<h2>2. Rubric &amp; Requirements Alignment</h2><p>${escHtml(r.ai.rubricAlignment?.summary)}</p>`+
   `<p><strong>Covered Areas:</strong> ${escHtml((r.ai.rubricAlignment?.coveredAreas||[]).join('; ')||'None specified')}</p>`+
   `<p><strong>Gaps / Risks:</strong> ${escHtml((r.ai.rubricAlignment?.gapsOrRisks||[]).join('; ')||'None identified')}</p>`+
   `<h2>3. Task Distribution Analysis</h2><p>${escHtml(r.ai.taskDistributionAnalysis)}</p>`:'')+
  `<h2>4. Team Contribution Matrix</h2><table><thead><tr><th>Member</th><th>Assigned</th><th>Completed</th><th>Overdue</th><th>GitHub Commits</th><th>PRs</th><th>Reviews</th><th>Google Docs Rev</th></tr></thead><tbody>`+
  snap.distribution.map(d=>`<tr><td><strong>${escHtml(d.memberName)}</strong></td><td>${d.assigned}</td><td>${d.completed}</td><td>${d.overdue}</td><td>${d.githubCommits}</td><td>${d.githubPrs}</td><td>${d.githubReviews}</td><td>${d.docsRevisions}</td></tr>`).join('')+
  `</tbody></table><h2>5. Detailed Task Allocation</h2><table><thead><tr><th>ID</th><th>Task Title</th><th>Assignee</th><th>Priority</th><th>Status</th><th>Due Date</th><th>GitHub Evidence</th><th>Google Docs Evidence</th></tr></thead><tbody>`+
  snap.detailedTasks.map(t=>`<tr><td>${escHtml(t.code)}</td><td>${escHtml(t.title)}</td><td>${escHtml(t.owner)}</td><td>${escHtml(t.priority)}</td><td>${escHtml(t.status)}</td><td>${escHtml(t.due)}</td><td>${escHtml(t.githubEvidence)}</td><td>${escHtml(t.docsEvidence)}</td></tr>`).join('')+
  `</tbody></table><h2>6. Uploaded Project Links</h2>`+
  `<p><strong>GitHub Repositories:</strong> ${escHtml(snap.uploadedLinks.github.join(', ')||'None linked')}</p>`+
  `<p><strong>Google Docs:</strong> ${escHtml(snap.uploadedLinks.googleDocs.join(', ')||'None linked')}</p>`+
  (r.ai?.recommendations?.length?`<h2>7. Strategic Recommendations</h2><ul>${r.ai.recommendations.map(rec=>`<li>${escHtml(rec)}</li>`).join('')}</ul>`:'')+
  `<div class="doc-footer"><span>Generated by Syncy AI · SyncKita</span><span>Prepared on ${escHtml(formatTimestamp(r.generatedAt,{year:'numeric',month:'short',day:'numeric'}))}</span></div>`+
  `</body></html>`
}
function printFormalPdf(r){
 const html=buildFormalReportHtml(r)
 const iframe=document.createElement('iframe')
 iframe.style.position='fixed'
 iframe.style.right='0'
 iframe.style.bottom='0'
 iframe.style.width='0'
 iframe.style.height='0'
 iframe.style.border='0'
 iframe.setAttribute('aria-hidden','true')
 document.body.appendChild(iframe)
 const doc=iframe.contentWindow?.document
 if(!doc){iframe.remove();window.print();return}
 doc.open()
 doc.write(html)
 doc.close()
 setTimeout(()=>{
  iframe.contentWindow?.focus()
  iframe.contentWindow?.print()
  setTimeout(()=>iframe.remove(),1500)
 },150)
}
function exportReport(format){
 if(!overallReport.value)return
 const r=overallReport.value
 const snap=r.snapshot
 const slug=safeSlug()
 if(format==='pdf'){printFormalPdf(r);return}
 if(format==='json'){
  downloadBlob(`${slug}-formal-report.json`,JSON.stringify(r,null,2),'application/json;charset=utf-8')
  return
 }
 if(format==='csv'){
  const header=['Member','Assigned Tasks','Completed','Remaining','Overdue','GitHub Commits','GitHub PRs','GitHub Reviews','Google Docs Revisions']
  const rows=snap.distribution.map(row=>[row.memberName,row.assigned,row.completed,row.remaining,row.overdue,row.githubCommits,row.githubPrs,row.githubReviews,row.docsRevisions].map(v=>`"${String(v).replace(/"/g,'""')}"`).join(','))
  const taskHeader='\nTask Code,Task Title,Owner,Status,Priority,Due Date,GitHub Evidence,Google Docs Evidence'
  const taskRows=snap.detailedTasks.map(t=>[t.code,t.title,t.owner,t.status,t.priority,t.due,t.githubEvidence,t.docsEvidence].map(v=>`"${String(v||'').replace(/"/g,'""')}"`).join(','))
  downloadBlob(`${slug}-task-distribution.csv`,[header.join(','),...rows,taskHeader,...taskRows].join('\n'),'text/csv;charset=utf-8')
  return
 }
 if(format==='doc'){
  downloadBlob(`${slug}-formal-report.doc`,buildFormalReportHtml(r),'application/msword;charset=utf-8')
  return
 }
 if(format==='md'){
  const md=[
   `# Formal Project & Task Distribution Report`,
   ``,
   `| Field | Details |`,
   `| --- | --- |`,
   `| Project | ${snap.projectName} (${snap.course}) |`,
   `| Target Due Date | ${snap.due} |`,
   `| Report Date | ${formatTimestamp(r.generatedAt)} |`,
   `| Rubric / Brief Source | ${snap.rubricInfo?.fileName || (snap.rubricInfo?.hasContent ? 'Pasted project brief' : 'Not attached')} |`,
   `| Prepared By | Syncy AI Assistant · SyncKita |`,
   ``,
   `## 1. Overall Project Metrics`,
   `- **Overall Task Completion:** ${snap.completionPercent}% (${snap.tasksCompleted}/${snap.tasksTotal} tasks completed, ${snap.overdueTasks} overdue)`,
   `- **GitHub Progress:** ${snap.githubPercent}%`,
   `- **Google Docs Progress:** ${snap.gdocsPercent}%`,
   `- **Budget Utilisation:** RM ${snap.spent} / RM ${snap.budget}`,
   ``,
   ...(r.ai ? [
    `## 2. Executive Summary & Overall Performance`,
    r.ai.executiveSummary,
    ``,
    r.ai.overallPerformance,
    ``,
    `## 3. Rubric & Requirements Alignment`,
    r.ai.rubricAlignment?.summary || '',
    r.ai.rubricAlignment?.coveredAreas?.length ? `- **Covered Areas:** ${r.ai.rubricAlignment.coveredAreas.join('; ')}` : '',
    r.ai.rubricAlignment?.gapsOrRisks?.length ? `- **Gaps / Attention Needed:** ${r.ai.rubricAlignment.gapsOrRisks.join('; ')}` : '',
    ``,
    `## 4. Task Distribution Analysis`,
    r.ai.taskDistributionAnalysis,
    ``
   ] : []),
   `## 5. Team Contribution Matrix`,
   `| Member | Assigned | Completed | Overdue | GitHub Commits | PRs | Reviews | Docs Revisions |`,
   `| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |`,
   ...snap.distribution.map(d=>`| ${d.memberName} | ${d.assigned} | ${d.completed} | ${d.overdue} | ${d.githubCommits} | ${d.githubPrs} | ${d.githubReviews} | ${d.docsRevisions} |`),
   ``,
   `## 6. Detailed Task Allocation`,
   `| ID | Task | Assignee | Priority | Status | Due Date | GitHub Evidence | Google Docs Evidence |`,
   `| --- | --- | --- | --- | --- | --- | --- | --- |`,
   ...snap.detailedTasks.map(t=>`| ${t.code} | ${t.title} | ${t.owner} | ${t.priority} | ${t.status} | ${t.due} | ${t.githubEvidence} | ${t.docsEvidence} |`),
   ``,
   `## 7. Uploaded Project Links`,
   `- **GitHub Repositories:** ${snap.uploadedLinks.github.length ? snap.uploadedLinks.github.join(', ') : 'None linked'}`,
   `- **Google Docs:** ${snap.uploadedLinks.googleDocs.length ? snap.uploadedLinks.googleDocs.join(', ') : 'None linked'}`,
   ``,
   ...(r.ai?.recommendations?.length ? [`## 8. Strategic Recommendations`, ...r.ai.recommendations.map((rec,i)=>`${i+1}. ${rec}`)] : [])
  ].filter(Boolean).join('\n')
  downloadBlob(`${slug}-formal-report.md`,md,'text/markdown;charset=utf-8')
 }
}
</script>
<template><div class="page-heading"><div><p class="eyebrow">A LITTLE SUPPORT, ALL THE WAY THROUGH</p><h1>Meet your project companion<span class="accent">.</span></h1><p>Syncy helps you see the next step, while your team stays in control.</p></div><div class="assistant-section-tabs" role="tablist" aria-label="Syncy Assistant sections"><button type="button" role="tab" :aria-selected="activeSection==='assistant'" :class="{active:activeSection==='assistant'}" @click="selectSection('assistant')"><Icon name="Sparkles" :size="15"/>Overview</button><button type="button" role="tab" :aria-selected="activeSection==='github'" :class="{active:activeSection==='github'}" @click="selectSection('github')"><Icon name="GitBranch" :size="15"/>GitHub<span v-if="githubStore.current.repository" class="gh-tab-dot" title="Repository linked"></span></button><button type="button" role="tab" :aria-selected="activeSection==='docs'" :class="{active:activeSection==='docs'}" @click="selectSection('docs')"><Icon name="FileText" :size="15"/>Google Docs<span v-if="gdocsStore.current.documents.length" class="gh-tab-dot" title="Documents linked"></span></button></div></div>
<GithubDashboard v-if="activeSection==='github'"/>
<GdocsDashboard v-else-if="activeSection==='docs'"/>
<div v-else class="module-grid">
<Panel><div class="assistant-intro"><div class="assistant-mascot-stage"><Otter :state="preview || (signalsLoading?'thinking':s.mood)"/><button v-for="(item, idx) in mascotPrompts" :key="item.prompt" type="button" class="syncy-float-pill" :class="[`pill-pos-${idx + 1}`, `pill-tone-${item.tone}`]" :disabled="askSyncy.loading" @click="askFromMascotPill(item.prompt)"><span class="syncy-float-icon"><Icon :name="item.icon" :size="14"/></span><span class="syncy-float-text">{{item.prompt}}</span></button></div><h2>Hi, I’m Syncy.</h2><p>{{s.late.length?`I noticed ${s.late.length} overdue task. A quick check-in might help.`:'No overdue tasks right now. Keep building together.'}}</p><RouterLink to="/tasks" class="button secondary">Review project tasks</RouterLink><small class="assistant-disclosure">Live AI insight · Tap Syncy to replay a reaction</small></div>
<AskSyncyConversation ref="askSyncyConversationRef" />
<section class="signals-block" aria-label="Project risk signals">
 <header class="signals-header">
  <div class="signals-heading-group">
   <span class="signals-icon-badge"><Icon name="Activity" :size="16"/></span>
   <div>
    <h2>Project signals</h2>
    <small>Tasks, schedule &amp; budget check</small>
   </div>
  </div>
  <button type="button" class="button secondary signal-scan-btn" :disabled="signalsLoading" @click="loadSignals">
   <Icon name="RotateCcw" :size="13" :class="{'spin-icon':signalsLoading}"/>
   {{signalsLoading?'Scanning…':'Scan workspace'}}
  </button>
 </header>

 <div v-if="signalsLoading" class="signals-scanning-box" role="status">
  <div class="signals-skeleton-line wide"></div>
  <div class="signals-skeleton-line"></div>
  <small>Scanning tasks, upcoming deadlines, schedule events, and budget…</small>
 </div>

 <div v-else-if="alerts.length" class="signals-results">
  <p v-if="signalsReply" class="signals-reply-box">{{signalsReply}}</p>
  <div class="signals-list">
   <article v-for="alert in alerts" :key="alert.id" class="signal-card" :class="severityClass(alert)">
    <div class="signal-top"><span class="badge" :class="alert.severity==='High'?'amber':alert.severity==='Low'?'neutral':'blue'">{{alert.severity}}</span><strong>{{alert.title}}</strong></div>
    <p>{{alert.detail}}</p>
    <button v-if="alert.stalled!==false&&(alert.teammate||alert.stalled)" class="button secondary signal-nudge-btn" :disabled="nudging===alert.id" @click="draftNudge(alert)"><Icon name="Send" :size="13"/>{{nudging===alert.id?'Drafting…':'Draft Nudge'}}</button>
   </article>
  </div>
 </div>

 <div v-else-if="!signalsError" class="signals-empty-card">
  <div class="signals-pillars">
   <span class="signals-pillar-chip"><Icon name="ListTodo" :size="13"/>{{s.late.length}} overdue</span>
   <span class="signals-pillar-chip"><Icon name="CalendarDays" :size="13"/>{{calendar.events.filter(e=>e.project===s.selected).length}} events</span>
   <span class="signals-pillar-chip"><Icon name="Wallet" :size="13"/>RM {{s.project.budget-s.spent}} left</span>
  </div>
  <p class="signals-empty">Run a scan and Syncy will surface 2–4 concrete risks across tasks, schedule and budget.</p>
  <button type="button" class="button primary signal-empty-cta" @click="loadSignals">
   <Icon name="Sparkles" :size="14"/>
   Scan workspace now
  </button>
 </div>

 <div v-if="nudgeFor&&nudgeText" class="nudge-box">
  <header class="section-header"><h2>Nudge for {{nudgeFor.teammate||'your teammate'}}</h2><button class="text-link" @click="copyNudge">{{nudgeCopied?'Copied!':'Copy'}}</button></header>
  <p class="nudge-message">{{nudgeText}}</p>
  <small>Ready to paste into WhatsApp or Telegram.</small>
 </div>
 <p v-if="signalsError" class="verify-error">{{signalsError}}</p>
</section>
<details class="animation-preview"><summary>Preview Syncy’s expressions</summary><div class="tabs wrap"><button v-for="state in ['normal','thinking','success','warning','urgent','sleeping']" :class="{active:preview===state}" @click="preview=state">{{state}}</button><button @click="preview=''">Use project state</button></div></details>
<section class="quick-prompts" aria-label="Quick AI actions">
 <header class="section-header"><h2>Quick actions</h2></header>
 <div class="quick-chips">
  <button class="quick-chip" :disabled="Boolean(quickBusy)" @click="runQuick('breakdown')"><Icon name="ListTodo" :size="14"/>{{quickBusy==='breakdown'?'Working…':'Break down assignment brief'}}</button>
  <button class="quick-chip" :disabled="Boolean(quickBusy)" @click="runQuick('summary')"><Icon name="Users" :size="14"/>{{quickBusy==='summary'?'Working…':'Summarize team progress'}}</button>
  <button class="quick-chip" :disabled="Boolean(quickBusy)" @click="runQuick('meeting')"><Icon name="CalendarDays" :size="14"/>{{quickBusy==='meeting'?'Working…':'Find next meeting slot'}}</button>
 </div>
 <p v-if="quickError" class="verify-error">{{quickError}}</p>
 <div v-if="quickResult" class="quick-result">{{quickResult}}</div>
 <div v-if="proposedSlots.length" class="slot-list">
  <div v-for="slot in proposedSlots" :key="slot.date+slot.start" class="slot-row"><strong>{{slot.date}}</strong><span>{{slot.start}} – {{slot.end}}</span><button class="button secondary" @click="addProposedSlot(slot)"><Icon name="Plus" :size="13"/>Add to schedule</button></div>
 </div>
</section>
</Panel>

<div class="assistant-right-col">
 <Panel title="Upload project link" subtitle="Paste a GitHub repository or Google Docs URL — it will also appear in the detailed page">
  <section class="progress-link-box" aria-label="Upload GitHub or Google Docs link">
   <form class="progress-link-form" @submit.prevent="submitUploadedLink">
    <AppSelect
     v-model="linkType"
     aria-label="Link type"
     compact
     :options="[{ value: 'auto', label: 'Auto' }, { value: 'github', label: 'GitHub' }, { value: 'docs', label: 'Google Docs' }]"
    />
    <input v-model="linkInput" type="text" placeholder="https://github.com/... or https://docs.google.com/document/d/..." aria-label="GitHub or Google Docs URL"/>
    <button type="submit" class="button primary" :disabled="linkBusy || !linkInput.trim()">
     <Icon name="Link2" :size="14"/>
     {{linkBusy?'Linking…':'Add'}}
    </button>
   </form>
   <p v-if="linkError" class="verify-error">{{linkError}}</p>
   <ul v-if="githubStore.current.uploadedLinks.length || gdocsStore.current.uploadedLinks.length" class="uploaded-links-list">
    <li v-for="url in githubStore.current.uploadedLinks" :key="'gh-'+url">
     <span class="badge neutral">GitHub</span>
     <a :href="url.startsWith('http')?url:`https://github.com/${url}`" target="_blank" rel="noopener noreferrer">{{url}}</a>
     <button type="button" class="icon-button" aria-label="Remove GitHub link" @click="githubStore.removeUploadedLink(url)"><Icon name="X" :size="13"/></button>
    </li>
    <li v-for="url in gdocsStore.current.uploadedLinks" :key="'gd-'+url">
     <span class="badge blue">Google Docs</span>
     <a :href="url.startsWith('http')?url:`https://docs.google.com/document/d/${url}/edit`" target="_blank" rel="noopener noreferrer">{{url}}</a>
     <button type="button" class="icon-button" aria-label="Remove Google Docs link" @click="gdocsStore.removeUploadedLink(url)"><Icon name="X" :size="13"/></button>
    </li>
   </ul>
  </section>
 </Panel>

 <Panel title="Project progress" subtitle="Percentage completed in GitHub and Google Docs">
  <div class="progress-overview-stack">
   <article class="progress-summary-card">
    <div class="progress-summary-top">
     <div class="progress-summary-title">
      <span class="progress-icon-box"><Icon name="GitBranch" :size="18"/></span>
      <div>
       <h3>GitHub</h3>
       <small>{{githubStore.current.repository ? (githubStore.current.isDemoData ? 'Sample preview' : 'Connected') : (githubStore.current.uploadedLinks.length ? 'Link uploaded · Ready to sync' : 'Not linked yet')}}</small>
      </div>
     </div>
     <strong class="progress-big-pct">{{githubStore.completionPercent}}<small>%</small></strong>
    </div>
    <div class="progress-meter" role="progressbar" :aria-valuenow="githubStore.completionPercent" aria-valuemin="0" aria-valuemax="100" aria-label="GitHub project completion percentage">
     <i :style="{width:githubStore.completionPercent+'%'}"></i>
    </div>
    <button v-if="githubStore.current.uploadedLinks.length || githubStore.current.repository" type="button" class="button secondary progress-detail-btn" @click="selectSection('github')">
     Open GitHub details
     <Icon name="ArrowRight" :size="15"/>
    </button>
   </article>

   <article class="progress-summary-card">
    <div class="progress-summary-top">
     <div class="progress-summary-title">
      <span class="progress-icon-box"><Icon name="FileText" :size="18"/></span>
      <div>
       <h3>Google Docs</h3>
       <small>{{gdocsStore.current.documents.length ? (gdocsStore.current.isDemoData ? 'Sample preview' : 'Connected') : (gdocsStore.current.uploadedLinks.length ? 'Link uploaded · Connect Google to sync' : 'Not linked yet')}}</small>
      </div>
     </div>
     <strong class="progress-big-pct">{{gdocsStore.completionPercent}}<small>%</small></strong>
    </div>
    <div class="progress-meter" role="progressbar" :aria-valuenow="gdocsStore.completionPercent" aria-valuemin="0" aria-valuemax="100" aria-label="Google Docs project completion percentage">
     <i :style="{width:gdocsStore.completionPercent+'%'}"></i>
    </div>
   <button v-if="gdocsStore.current.uploadedLinks.length || gdocsStore.current.documents.length" type="button" class="button secondary progress-detail-btn" @click="selectSection('docs')">
    Open Google Docs details
    <Icon name="ArrowRight" :size="15"/>
   </button>
   </article>
  </div>
 </Panel>

 <Panel title="Generate formal report" subtitle="AI analysis of rubrics, task distribution, and uploaded links">
  <div class="overall-report-panel">
   <div class="report-mode-tabs" role="tablist" aria-label="Formal report mode">
    <button
     type="button"
     role="tab"
     :aria-selected="reportTab==='overall'"
     :class="{active:reportTab==='overall'}"
     @click="reportTab='overall'"
    >
     <Icon name="FileText" :size="14"/>
     Project &amp; Rubric Report
    </button>
    <button
     type="button"
     role="tab"
     :aria-selected="reportTab==='distribution'"
     :class="{active:reportTab==='distribution'}"
     @click="reportTab='distribution'"
    >
     <Icon name="ListTodo" :size="14"/>
     AI Task Distribution Report
     <span v-if="tdReports.length" class="td-tab-count">{{tdReports.length}}</span>
    </button>
   </div>

   <!-- Mode A: Existing Project & Rubric Report -->
   <template v-if="reportTab==='overall'">
    <div class="overall-report-actions">
     <button type="button" class="button primary" :disabled="reportLoading" @click="generateOverallReport">
      <Icon name="Sparkles" :size="15"/>
      {{reportLoading?'Generating formal report…':'Generate formal AI report'}}
     </button>
     <div v-if="overallReport" class="export-btn-group" role="group" aria-label="Export report formats">
      <button type="button" class="button secondary export-btn" @click="exportReport('pdf')"><Icon name="Printer" :size="14"/>PDF</button>
      <button type="button" class="button secondary export-btn" @click="exportReport('doc')"><Icon name="FileText" :size="14"/>Word (.doc)</button>
      <button type="button" class="button secondary export-btn" @click="exportReport('md')"><Icon name="FileText" :size="14"/>Markdown</button>
      <button type="button" class="button secondary export-btn" @click="exportReport('csv')"><Icon name="FileCode" :size="14"/>CSV</button>
      <button type="button" class="button secondary export-btn" @click="exportReport('json')"><Icon name="FileCode" :size="14"/>JSON</button>
     </div>
    </div>

    <p v-if="reportError" class="verify-error">{{reportError}}</p>

    <div v-if="overallReport" class="overall-report-content formal-report-sheet">
     <header class="formal-report-header">
      <h3>Formal Project &amp; Task Distribution Report</h3>
      <p>
       <strong>{{overallReport.snapshot.projectName}}</strong> · {{overallReport.snapshot.course}} · Due {{overallReport.snapshot.due}}
      </p>
      <small>
       Generated {{formatTimestamp(overallReport.generatedAt)}} ·
       Rubric: {{overallReport.snapshot.rubricInfo?.fileName || (overallReport.snapshot.rubricInfo?.hasContent ? 'Pasted brief' : 'Not attached')}}
      </small>
     </header>

     <div class="overall-report-kpis">
      <div><span>Overall tasks</span><strong>{{overallReport.snapshot.completionPercent}}%</strong></div>
      <div><span>GitHub</span><strong>{{overallReport.snapshot.githubPercent}}%</strong></div>
      <div><span>Google Docs</span><strong>{{overallReport.snapshot.gdocsPercent}}%</strong></div>
      <div><span>Overdue</span><strong>{{overallReport.snapshot.overdueTasks}}</strong></div>
     </div>

     <div v-if="overallReport.ai" class="overall-report-ai">
      <div class="overall-ai-block">
       <span class="badge blue">1. Executive Summary &amp; Overall Performance</span>
       <p>{{overallReport.ai.executiveSummary}}</p>
       <p>{{overallReport.ai.overallPerformance}}</p>
      </div>
      <div v-if="overallReport.ai.rubricAlignment" class="overall-ai-block">
       <span class="badge blue">2. Rubric &amp; Requirements Alignment</span>
       <p>{{overallReport.ai.rubricAlignment.summary}}</p>
       <p v-if="overallReport.ai.rubricAlignment.coveredAreas?.length"><strong>Covered:</strong> {{overallReport.ai.rubricAlignment.coveredAreas.join('; ')}}</p>
       <p v-if="overallReport.ai.rubricAlignment.gapsOrRisks?.length"><strong>Gaps / Risks:</strong> {{overallReport.ai.rubricAlignment.gapsOrRisks.join('; ')}}</p>
      </div>
      <div class="overall-ai-block">
       <span class="badge blue">3. Task Distribution Analysis</span>
       <p>{{overallReport.ai.taskDistributionAnalysis}}</p>
      </div>
     </div>

     <div class="table-wrap">
      <table class="overall-dist-table">
       <thead>
        <tr>
         <th>Member</th>
         <th>Tasks (Done / Total)</th>
         <th>Overdue</th>
         <th>GitHub</th>
         <th>Docs</th>
        </tr>
       </thead>
       <tbody>
        <tr v-for="row in overallReport.snapshot.distribution" :key="row.memberName">
         <td><strong>{{row.memberName}}</strong></td>
         <td>{{row.completed}} / {{row.assigned}}</td>
         <td>{{row.overdue}}</td>
         <td>{{row.githubCommits}} commits</td>
         <td>{{row.docsRevisions}} rev</td>
        </tr>
       </tbody>
      </table>
     </div>

     <div v-if="overallReport.snapshot.uploadedLinks.github.length || overallReport.snapshot.uploadedLinks.googleDocs.length" class="formal-links-summary">
      <h4>Uploaded links included in analysis</h4>
      <p v-if="overallReport.snapshot.uploadedLinks.github.length"><strong>GitHub:</strong> {{overallReport.snapshot.uploadedLinks.github.join(', ')}}</p>
      <p v-if="overallReport.snapshot.uploadedLinks.googleDocs.length"><strong>Google Docs:</strong> {{overallReport.snapshot.uploadedLinks.googleDocs.join(', ')}}</p>
     </div>

     <div v-if="overallReport.ai?.recommendations?.length" class="overall-ai-recs">
      <h4>Strategic recommendations</h4>
      <ul>
       <li v-for="(rec, idx) in overallReport.ai.recommendations" :key="idx">{{rec}}</li>
      </ul>
     </div>
    </div>
    <p v-else-if="!reportLoading" class="muted" style="margin:0;font-size:12px;">
     Generates a formal report using your project rubric/brief, task distribution, and uploaded GitHub &amp; Google Docs links. Export as PDF, Word, Markdown, CSV, or JSON.
    </p>
   </template>

   <!-- Mode B: AI Task Distribution Report Generator -->
   <template v-else>
    <div class="td-panel-source-row">
     <span class="td-source-badge">{{tdSourceMode}}</span>
     <AppSelect
      v-if="tdReports.length > 1"
      v-model="selectedTdReportId"
      class="td-history-select"
      aria-label="Select saved Task Distribution report version"
      compact
      :options="tdReports.map((r) => ({ value: r.id, label: `${formatTimestamp(r.meta?.generatedAt)} · ${r.meta?.approvalStatus === 'confirmed' ? 'Approved' : 'Pending'}` }))"
     />
    </div>

    <div class="overall-report-actions">
     <div class="export-btn-group">
      <button type="button" class="button secondary export-btn" :disabled="tdAiBusy" @click="runAiDistributionForReport">
       <Icon name="Sparkles" :size="14"/>
       {{tdAiBusy?'Planning with AI…':(latestProposalMsg?'Refresh AI Allocation':'Run AI Allocation')}}
      </button>
      <button
       type="button"
       class="button primary"
       :disabled="tdReportLoading || !draftProposalEdits.length"
       @click="generateTdReport"
      >
       <Icon name="FileText" :size="15"/>
       {{tdReportLoading?'Generating report…':'Generate Task Distribution Report'}}
      </button>
      <button
       v-if="latestProposalMsg?.proposal?.status === 'pending'"
       type="button"
       class="button secondary export-btn"
       @click="confirmTdProposal"
      >
       <Icon name="CheckCircle2" :size="14"/>
       Confirm &amp; Approve
      </button>
     </div>

     <div v-if="selectedTdReport" class="export-btn-group">
      <button type="button" class="button secondary export-btn" @click="previewTdReportModal">
       <Icon name="Eye" :size="14"/>
       Preview
      </button>
      <button type="button" class="button secondary export-btn" @click="exportTdPdf">
       <Icon name="Printer" :size="14"/>
       Export PDF
      </button>
     </div>
    </div>

    <p v-if="tdReportError" class="verify-error">{{tdReportError}}</p>

    <!-- Review & edit allocations before approval or report generation -->
    <div v-if="draftProposalEdits.length" class="td-review-box">
     <div class="td-review-head">
      <strong>Review &amp; Edit Task Allocations ({{draftProposalEdits.length}} tasks)</strong>
      <small>Review assignments before confirming or generating the report.</small>
     </div>
     <div class="table-wrap">
      <table class="td-review-table">
       <thead>
        <tr>
         <th>Task</th>
         <th>Assignee</th>
         <th>Duration</th>
         <th>Priority</th>
        </tr>
       </thead>
       <tbody>
        <tr v-for="item in draftProposalEdits" :key="item.id">
         <td>
          <strong>{{item.title}}</strong>
          <small v-if="item.reason" class="td-review-reason">{{item.reason}}</small>
         </td>
         <td>
          <AppSelect
           v-model="item.owner"
           :options="s.teamWithInvites.map((m) => ({ value: m.name, label: m.name }))"
           :disabled="latestProposalMsg?.proposal?.status === 'confirmed'"
           :aria-label="`Assignee for ${item.title}`"
           compact
           full-width
           @change="item.editedByUser = true"
          />
         </td>
         <td>
          <input
           v-model="item.effort"
           type="text"
           :disabled="latestProposalMsg?.proposal?.status === 'confirmed'"
           :aria-label="`Duration for ${item.title}`"
           placeholder="Not specified"
           @change="item.effortEditedByUser = true"
          />
         </td>
         <td>
          <AppSelect
           v-model="item.priority"
           :options="['High', 'Medium', 'Low']"
           :disabled="latestProposalMsg?.proposal?.status === 'confirmed'"
           :aria-label="`Priority for ${item.title}`"
           compact
           full-width
           @change="item.editedByUser = true"
          />
         </td>
        </tr>
       </tbody>
      </table>
     </div>
    </div>
    <p v-else class="muted" style="margin:0;font-size:12px;">
     No tasks or AI distribution proposals found yet. Click <strong>Run AI Allocation</strong> above or ask Syncy to distribute tasks first.
    </p>

    <div v-if="selectedTdReport" class="overall-report-content formal-report-sheet">
     <TaskDistributionReportBody :report="selectedTdReport" />
    </div>
   </template>
  </div>
 </Panel>
</div>

<TaskDistributionReportModal
 v-if="activeModalTdReport"
 :report="activeModalTdReport"
 :reports="tdReports"
 :loading="tdReportLoading"
 :can-confirm="Boolean(latestProposalMsg && latestProposalMsg.proposal?.status === 'pending')"
 @close="askSyncy.closeReportPreview()"
 @selectReport="(id) => { selectedTdReportId = id; askSyncy.openReportPreview(s.selected, id) }"
 @regenerate="generateTdReport"
 @confirmProposal="confirmTdProposal"
/>
</div></template>
