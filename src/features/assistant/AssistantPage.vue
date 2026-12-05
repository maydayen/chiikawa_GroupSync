<script setup>
import {computed, ref, watch} from 'vue'
import {useRoute, useRouter} from 'vue-router'
import Otter from '../../components/Otter.vue'
import Icon from '../../components/Icon.vue'
import GithubDashboard from './GithubDashboard.vue'
import GdocsDashboard from './GdocsDashboard.vue'
import {useProjectStore} from '../../stores/project'
import {useCalendarStore} from '../../stores/calendar'
import {verifySubmission, summarizeDraft, fetchProjectSignals, requestNudgeDraft, requestProgressSummary, refineTasksInConversation} from '../../services/gemini'
import {shiftDay} from '../meetings/calendar'
import './assistant.css'
const s=useProjectStore(),calendar=useCalendarStore(),githubStore=useGithubStore(),gdocsStore=useGdocsStore(),route=useRoute(),router=useRouter()
const activeSection=ref(route.query.tab==='github'?'github':route.query.tab==='docs'?'docs':'assistant')
watch(()=>route.query.tab,tab=>{if(tab==='github')activeSection.value='github';else if(tab==='docs')activeSection.value='docs';else if(tab==='assistant')activeSection.value='assistant'})
function selectSection(section){activeSection.value=section;router.replace({path:'/assistant',query:section==='assistant'?{}:{tab:section}})}
const preview=ref('')
const draftTab=ref('upload')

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

/* Draft work summary (point form) */
const summarizing=ref(false),summaryError=ref(''),draftSummary=ref(null)
async function runDraftSummary(){
 if(summarizing.value)return
 summaryError.value=''
 if(!requirements.value.trim()&&!hasDraft.value){verifyError.value='Add a draft (file, text, or link) — and optionally the rubric — first.';return}
 summarizing.value=true
 try{
  const result=await summarizeDraft({
   rubricText:requirements.value,draftText:draftText.value,fileName:fileName.value,
   fileMimeType:fileMimeType.value,fileBase64:fileBase64.value,
   projectName:s.project.name,today:s.today
  })
  draftSummary.value=result
 }catch(err){summaryError.value=err?.message||'Could not summarise the draft. Please try again.'}finally{summarizing.value=false}
}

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
const signalsEmptyHelper=computed(()=>!alerts.value.length&&!signalsLoading.value&&!signalsError.value)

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
   router.push('/analysis')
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
<template><div class="assistant-page">
<div class="assistant-heading"><p class="eyebrow">A little support, all the way through</p><h1>Meet your project companion<span class="accent">.</span></h1><p>Syncy helps you see the next step, while your team stays in control.</p></div>
<div class="assistant-grid">

<section class="assistant-card" aria-label="Syncy companion and project signals">
 <div class="assistant-intro">
  <Otter :state="preview || (signalsLoading?'thinking':s.mood)"/>
  <div class="assistant-intro-copy">
   <h2>Hi, I’m Syncy.</h2>
   <p>{{s.late.length?`I noticed ${s.late.length} overdue task. A quick check-in might help.`:'No overdue tasks right now. Keep building together.'}}</p>
   <RouterLink to="/tasks" class="assistant-btn assistant-btn-soft" style="text-decoration:none">Review project tasks</RouterLink>
   <small class="assistant-disclosure">Live AI insight · Tap Syncy to replay a reaction</small>
  </div>
 </div>

 <section class="signals-block" aria-label="Project risk signals">
  <header class="signals-header"><h2>Project signals</h2><button class="assistant-btn assistant-btn-soft" :disabled="signalsLoading" @click="loadSignals"><Icon name="RotateCcw" :size="13"/>{{signalsLoading?'Scanning…':'Scan workspace'}}</button></header>
  <div v-if="signalsReply&&!signalsLoading" class="signals-subtle" style="margin-top:10px"><p class="signals-reply">{{signalsReply}}</p></div>
  <div v-if="alerts.length" class="signals-list" style="margin-top:10px">
   <article v-for="alert in alerts" :key="alert.id" class="signal-card" :class="'sev-'+alert.severity.toLowerCase()">
    <div class="signal-top"><span class="signal-sev" :class="'sev-'+alert.severity.toLowerCase()">{{alert.severity}}</span><strong>{{alert.title}}</strong></div>
    <p>{{alert.detail}}</p>
    <button v-if="alert.stalled!==false&&(alert.teammate||alert.stalled)" class="assistant-btn assistant-btn-soft" :disabled="nudging===alert.id" @click="draftNudge(alert)"><Icon name="Send" :size="13"/>{{nudging===alert.id?'Drafting…':'Draft Nudge'}}</button>
   </article>
  </div>
  <div v-if="nudgeFor&&nudgeText" class="nudge-box" style="margin-top:10px">
   <header class="nudge-header"><h3>Nudge for {{nudgeFor.teammate||'your teammate'}}</h3><button class="nudge-copy" @click="copyNudge">{{nudgeCopied?'Copied!':'Copy'}}</button></header>
   <p class="nudge-message">{{nudgeText}}</p>
   <small>Ready to paste into WhatsApp or Telegram.</small>
  </div>
  <p v-if="signalsError" class="verify-error">{{signalsError}}</p>
 </section>

 <details class="signals-preview signals-subtle">
  <summary>Preview Syncy’s project signals</summary>
  <div class="tabs"><button v-for="state in ['normal','thinking','success','warning','urgent','sleeping']" :key="state" :class="{active:preview===state}" @click="preview=state">{{state}}</button><button @click="preview=''">Use project state</button></div>
 </details>

 <section aria-label="Ask Syncy quick actions">
  <header class="quick-header"><h2>Ask Syncy</h2></header>
  <div class="quick-chips">
   <button class="quick-chip" :disabled="Boolean(quickBusy)" @click="runQuick('breakdown')"><Icon name="ListTodo" :size="14"/>{{quickBusy==='breakdown'?'Working…':'Break down assignment brief'}}</button>
   <button class="quick-chip" :disabled="Boolean(quickBusy)" @click="runQuick('summary')"><Icon name="Users" :size="14"/>{{quickBusy==='summary'?'Working…':'Summarize team progress'}}</button>
   <button class="quick-chip" :disabled="Boolean(quickBusy)" @click="runQuick('meeting')"><Icon name="CalendarDays" :size="14"/>{{quickBusy==='meeting'?'Working…':'Find next meeting slot'}}</button>
  </div>
  <p v-if="signalsEmptyHelper" class="signals-empty" style="margin-top:8px">Run a scan and Syncy will surface 2–4 concrete risks across tasks, schedule and budget.</p>
  <p v-if="quickError" class="verify-error">{{quickError}}</p>
  <div v-if="quickResult" class="quick-result" style="margin-top:10px">{{quickResult}}</div>
  <div v-if="proposedSlots.length" class="slot-list" style="margin-top:10px">
   <div v-for="slot in proposedSlots" :key="slot.date+slot.start" class="slot-row"><strong>{{slot.date}}</strong><span>{{slot.start}} – {{slot.end}}</span><button class="assistant-btn assistant-btn-soft" @click="addProposedSlot(slot)"><Icon name="Plus" :size="13"/>Add to schedule</button></div>
  </div>
 </section>
</section>

<section class="assistant-card" aria-label="Live rubric and draft verifier">
 <header class="verifier-header"><h2>Live rubric &amp; draft verifier</h2><p>ILMU AI checks your draft against the assignment rubric</p></header>
 <div>
  <label class="field-label" for="rubric-input">Rubric / assignment brief</label>
  <textarea id="rubric-input" v-model="requirements" rows="4" class="assistant-input" placeholder="Paste the rubric or assignment brief here…"></textarea>
 </div>
 <div>
  <span class="field-label">Draft source</span>
  <div class="source-tabs" role="tablist">
   <button class="source-tab" :class="{active:draftTab==='upload'}" role="tab" :aria-selected="draftTab==='upload'" @click="draftTab='upload'">Upload File</button>
   <button class="source-tab" :class="{active:draftTab==='text'}" role="tab" :aria-selected="draftTab==='text'" @click="draftTab='text'">Paste Text</button>
   <button class="source-tab" :class="{active:draftTab==='link'}" role="tab" :aria-selected="draftTab==='link'" @click="draftTab='link'">GitHub / Docs Link</button>
  </div>
  <div v-if="draftTab==='upload'" class="source-panel">
   <div class="dropzone">
    <label class="dropzone-label"><Icon name="Upload" :size="15"/>Choose PDF, DOCX or TXT<input ref="fileInput" type="file" accept=".pdf,.docx,.doc,.txt,.md,image/*" @change="onDraftFileChange"></label>
    <span class="dropzone-hint">Max 18,000 characters of text · image/PDF sent to the AI directly</span>
    <div v-if="fileName" class="file-chip"><Icon name="FileText" :size="13"/><span class="file-name">{{fileName}}</span><button type="button" aria-label="Remove draft file" @click="clearDraftFile"><Icon name="X" :size="13"/></button></div>
   </div>
  </div>
  <div v-else-if="draftTab==='text'" class="source-panel">
   <textarea v-model="draftText" rows="4" class="assistant-input" placeholder="Paste your draft sections here…"></textarea>
  </div>
  <div v-else class="source-panel">
   <div class="link-row"><input v-model="docLink" type="url" class="assistant-input" placeholder="https://github.com/… or https://docs.google.com/…" @keyup.enter="docLinkFill"><button type="button" class="assistant-btn assistant-btn-soft" @click="docLinkFill">Attach link</button></div>
  </div>
 </div>
 <div class="verify-actions">
  <button class="assistant-btn assistant-btn-primary" :disabled="verifying" @click="runVerification"><Icon name="CheckCircle2" :size="15"/>{{verifying?'Verifying…':'Verify Submission'}}</button>
  <button class="assistant-btn assistant-btn-soft" style="width:100%;margin-top:8px" :disabled="summarizing" @click="runDraftSummary"><Icon name="FileText" :size="15"/>{{summarizing?'Summarising…':'Summarize my work'}}</button>
  <p class="verify-caption">Verify grades your draft against every rubric criterion; Summarize lists what you have already done.</p>
  <p v-if="verifyError" class="verify-error">{{verifyError}}</p>
 </div>
 <div v-if="checkpoints.length" class="verify-result">
  <div class="verify-score"><strong>{{metCount}} / {{checkpoints.length}} criteria met</strong><span class="verify-badge" :class="checklistBadge">{{metCount===checkpoints.length?'Ready to submit':'Gaps found'}}</span></div>
  <p class="verify-reply">{{verifyReply}}</p>
  <label class="checkpoint" v-for="c in checkpoints" :key="c.title"><input type="checkbox" :checked="c.met" disabled><span><strong>{{c.title}}</strong><small v-if="c.note">{{c.note}}</small></span></label>
 </div>
 <div v-if="draftSummary" class="verify-result">
  <div class="verify-score"><strong>What you have done so far</strong></div>
  <p v-if="draftSummary.reply" class="verify-reply">{{draftSummary.reply}}</p>
  <label class="checkpoint" v-for="(item,i) in draftSummary.workItems" :key="'w'+i"><input type="checkbox" checked disabled><span><strong>{{item.title}}</strong><small v-if="item.detail">{{item.detail}}</small></span></label>
  <template v-if="draftSummary.nextSteps&&draftSummary.nextSteps.length">
   <div class="verify-score" style="margin-top:14px"><strong>Still to do</strong></div>
   <label class="checkpoint" v-for="(item,i) in draftSummary.nextSteps" :key="'n'+i"><input type="checkbox" disabled><span><strong>{{item.title}}</strong><small v-if="item.detail">{{item.detail}}</small></span></label>
  </template>
 </div>
 <p v-else-if="!checkpoints.length" class="verify-hint">Paste a rubric and a draft, then Verify — the AI turns the rubric into course-specific checkpoints and flags missing sections.</p>
</section>

</div>
</div></template>
