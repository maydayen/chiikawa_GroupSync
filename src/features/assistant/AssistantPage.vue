<script setup>
import {computed, ref, watch} from 'vue'
import {useRoute, useRouter} from 'vue-router'
import Otter from '../../components/Otter.vue'
import Panel from '../../components/Panel.vue'
import Icon from '../../components/Icon.vue'
import GithubDashboard from './GithubDashboard.vue'
import GdocsDashboard from './GdocsDashboard.vue'
import {useProjectStore} from '../../stores/project'
import {useCalendarStore} from '../../stores/calendar'
import {useGithubStore} from '../../stores/github'
import {useGdocsStore} from '../../stores/gdocs'
import {verifySubmission, fetchProjectSignals, requestNudgeDraft, requestProgressSummary, refineTasksInConversation} from '../../services/gemini'
import {shiftDay} from '../meetings/calendar'
import './assistant.css'
const s=useProjectStore(),calendar=useCalendarStore(),githubStore=useGithubStore(),gdocsStore=useGdocsStore(),route=useRoute(),router=useRouter()
const activeSection=ref(route.query.tab==='github'?'github':route.query.tab==='docs'?'docs':'assistant')
watch(()=>route.query.tab,tab=>{if(tab==='github')activeSection.value='github';else if(tab==='docs')activeSection.value='docs';else if(tab==='assistant')activeSection.value='assistant'})
function selectSection(section){activeSection.value=section;router.replace({path:'/assistant',query:section==='assistant'?{}:{tab:section}})}
const preview=ref('')

/* Right panel: rubric verifier */
const requirements=ref(''),draftText=ref(''),docLink=ref(''),fileName=ref(''),fileMimeType=ref(''),fileBase64=ref(''),fileSize=ref(0)
const verifying=ref(false),verifyError=ref(''),checkpoints=ref([]),verifyReply=ref(''),fileInput=ref(null)

const hasDraft=computed(()=>Boolean(draftText.value.trim()||fileBase64.value))
function handleDraftFile(file){
 if(!file)return
 fileName.value=file.name;fileSize.value=file.size
 fileMimeType.value=file.type||(/\.(pdf)$/i.test(file.name)?'application/pdf':'')
 fileBase64.value=''
 if(/\.(txt|md|csv|json)$/i.test(file.name)||file.type.startsWith('text/')){
  const reader=new FileReader()
  reader.onload=()=>{if(typeof reader.result==='string')draftText.value=reader.result.slice(0,18000)}
  reader.readAsText(file)
 }else{
  const reader=new FileReader()
  reader.onload=()=>{if(typeof reader.result==='string'){const comma=reader.result.indexOf(',');fileBase64.value=comma!==-1?reader.result.slice(comma+1):reader.result}}
  reader.readAsDataURL(file)
 }
}
function onDraftFileChange(event){const file=event.target.files?.[0];if(file)handleDraftFile(file)}
function clearDraftFile(){fileName.value='';fileMimeType.value='';fileBase64.value='';fileSize.value=0;if(fileInput.value)fileInput.value.value=''}
function docLinkFill(){const url=docLink.value.trim();if(!url){verifyError.value='Paste a public GitHub or Google Docs link, or upload a file instead.';return}draftText.value=`Linked source (${url}): fetch and review the content at this address against the rubric. If the link cannot be read, list what a strong submission must contain.`;fileName.value=url.split('/').pop()||'linked-document'}

async function runVerification(){
 if(verifying.value)return
 verifyError.value=''
 if(!requirements.value.trim()){verifyError.value='Paste the assignment brief or rubric first.';return}
 verifying.value=true
 try{
  const result=await verifySubmission({
   rubricText:requirements.value,draftText:draftText.value,fileName:fileName.value,
   fileMimeType:fileMimeType.value,fileBase64:fileBase64.value,
   projectName:s.project.name,today:s.today
  })
  checkpoints.value=result.checkpoints;verifyReply.value=result.reply
 }catch(err){verifyError.value=err?.message||'Verification failed. Please try again.'}finally{verifying.value=false}
}
const metCount=computed(()=>checkpoints.value.filter(c=>c.met).length)
const checklistBadge=computed(()=>!checkpoints.value.length?'':metCount.value===checkpoints.value.length?'green':'amber')

/* Left panel: cross-tab signals + nudges */
const signalsLoading=ref(false),signalsError=ref(''),alerts=ref([]),signalsReply=ref('')
const nudging=ref(null),nudgeText=ref(''),nudgeFor=ref(null)
async function loadSignals(){
 if(signalsLoading.value)return
 signalsLoading.value=true;signalsError.value='';alerts.value=[];nudgeText.value='';nudgeFor.value=null
 try{
  const result=await fetchProjectSignals({
   tasks:s.projectTasks,members:s.members,expenses:s.projectExpenses,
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
   const source=requirements.value.trim()
   if(!source){quickError.value='Paste the assignment brief in the verifier panel first, then I can break it down.';return}
   const result=await refineTasksInConversation({message:'Break this assignment into tasks and assign them across the team.',currentTasks:[],members:s.members,projectName:s.project.name,today:s.today,rubricText:source,documentText:source,fileName:'',fileMimeType:'',fileBase64:''})
   s.distributedTasks=result.tasks;s.analysisInteractionId=result.interactionId
   quickResult.value=result.reply
   router.push('/distribution')
  }else if(action==='summary'){
   const result=await requestProgressSummary({tasks:s.projectTasks,members:s.members,expenses:s.projectExpenses,budget:s.project.budget,projectName:s.project.name,today:s.today})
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
</script>
<template><div class="page-heading"><div><p class="eyebrow">A LITTLE SUPPORT, ALL THE WAY THROUGH</p><h1>Meet your project companion<span class="accent">.</span></h1><p>Syncy helps you see the next step, while your team stays in control.</p></div><div class="assistant-section-tabs" role="tablist" aria-label="Syncy Assistant sections"><button type="button" role="tab" :aria-selected="activeSection==='assistant'" :class="{active:activeSection==='assistant'}" @click="selectSection('assistant')"><Icon name="Sparkles" :size="15"/>Assistant &amp; Verifier</button><button type="button" role="tab" :aria-selected="activeSection==='github'" :class="{active:activeSection==='github'}" @click="selectSection('github')"><Icon name="GitBranch" :size="15"/>GitHub<span v-if="githubStore.current.repository" class="gh-tab-dot" title="Repository linked"></span></button><button type="button" role="tab" :aria-selected="activeSection==='docs'" :class="{active:activeSection==='docs'}" @click="selectSection('docs')"><Icon name="FileText" :size="15"/>Google Docs<span v-if="gdocsStore.current.documents.length" class="gh-tab-dot" title="Documents linked"></span></button></div></div>
<GithubDashboard v-if="activeSection==='github'"/>
<GdocsDashboard v-else-if="activeSection==='docs'"/>
<div v-else class="module-grid">
<Panel><div class="assistant-intro"><Otter :state="preview || (signalsLoading?'thinking':s.mood)"/><h2>Hi, I’m Syncy.</h2><p>{{s.late.length?`I noticed ${s.late.length} overdue task. A quick check-in might help.`:'No overdue tasks right now. Keep building together.'}}</p><RouterLink to="/tasks" class="button secondary">Review project tasks</RouterLink><small class="assistant-disclosure">Live AI insight · Tap Syncy to replay a reaction</small></div>
<section class="signals-block" aria-label="Project risk signals">
 <header class="section-header"><h2>Project signals</h2><button class="text-link" :disabled="signalsLoading" @click="loadSignals"><Icon name="RotateCcw" :size="13"/>{{signalsLoading?'Scanning…':'Scan workspace'}}</button></header>
 <p v-if="signalsReply&&!signalsLoading" class="signals-reply">{{signalsReply}}</p>
 <div v-if="alerts.length" class="signals-list">
  <article v-for="alert in alerts" :key="alert.id" class="signal-card" :class="severityClass(alert)">
   <div class="signal-top"><span class="badge" :class="alert.severity==='High'?'amber':alert.severity==='Low'?'neutral':'blue'">{{alert.severity}}</span><strong>{{alert.title}}</strong></div>
   <p>{{alert.detail}}</p>
   <button v-if="alert.stalled!==false&&(alert.teammate||alert.stalled)" class="button secondary signal-nudge-btn" :disabled="nudging===alert.id" @click="draftNudge(alert)"><Icon name="Send" :size="13"/>{{nudging===alert.id?'Drafting…':'Draft Nudge'}}</button>
  </article>
 </div>
 <div v-if="nudgeFor&&nudgeText" class="nudge-box">
  <header class="section-header"><h2>Nudge for {{nudgeFor.teammate||'your teammate'}}</h2><button class="text-link" @click="copyNudge">{{nudgeCopied?'Copied!':'Copy'}}</button></header>
  <p class="nudge-message">{{nudgeText}}</p>
  <small>Ready to paste into WhatsApp or Telegram.</small>
 </div>
 <p v-if="signalsError" class="verify-error">{{signalsError}}</p>
 <p v-if="!alerts.length&&!signalsLoading&&!signalsError" class="signals-empty">Run a scan and Syncy will surface 2–4 concrete risks across tasks, schedule and budget.</p>
</section>
<details class="animation-preview"><summary>Preview Syncy’s expressions</summary><div class="tabs wrap"><button v-for="state in ['normal','thinking','success','warning','urgent','sleeping']" :class="{active:preview===state}" @click="preview=state">{{state}}</button><button @click="preview=''">Use project state</button></div></details>
<section class="quick-prompts" aria-label="Ask Syncy quick actions">
 <header class="section-header"><h2>Ask Syncy</h2></header>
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

<Panel title="Live rubric & draft verifier" subtitle="Gemini grades your draft against the rubric"><div class="requirements"><label>Rubric / assignment brief<textarea v-model="requirements" rows="4" placeholder="Paste the rubric or assignment brief here…"></textarea></label>
<div class="draft-inputs">
 <label>Draft document (PDF / DOCX / TXT)<span class="draft-file-row"><input ref="fileInput" type="file" accept=".pdf,.docx,.doc,.txt,.md,image/*" @change="onDraftFileChange"><button v-if="fileName" type="button" class="icon-button" aria-label="Remove draft file" @click="clearDraftFile"><Icon name="X" :size="14"/></button></span><span v-if="fileName" class="draft-file-name"><Icon name="FileText" :size="13"/>{{fileName}}</span></label>
 <label>Or paste draft text<textarea v-model="draftText" rows="3" placeholder="Paste your draft sections here…"></textarea></label>
 <label>Or link (GitHub / Google Docs)<div class="link-row"><input v-model="docLink" type="url" placeholder="https://github.com/… or https://docs.google.com/…"><button type="button" class="button secondary" @click="docLinkFill">Attach link</button></div></label>
</div>
<button class="button primary verify-btn" :disabled="verifying" @click="runVerification"><Icon name="CheckCircle2" :size="15"/>{{verifying?'Verifying…':'Verify Submission'}}</button>
<p v-if="verifyError" class="verify-error">{{verifyError}}</p>
<div v-if="checkpoints.length" class="verify-result">
 <div class="panel-bottom"><strong>{{metCount}} / {{checkpoints.length}} criteria met</strong><span class="badge" :class="checklistBadge">{{metCount===checkpoints.length?'Ready to submit':'Gaps found'}}</span></div>
 <p class="verify-reply">{{verifyReply}}</p>
 <label class="checklist" v-for="c in checkpoints" :key="c.title"><input type="checkbox" :checked="c.met" disabled><span><strong>{{c.title}}</strong><small v-if="c.note">{{c.note}}</small></span></label>
</div>
<p v-else class="verify-hint">Paste a rubric and a draft, then Verify — Syncy turns the rubric into course-specific checkpoints and flags missing sections.</p>
</div></Panel>
</div></template>
