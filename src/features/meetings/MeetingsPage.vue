<script setup>
defineOptions({ name: 'MeetingsPage' })
import { clock } from '../../stores/clock.js'
import { formatDate, formatTimeZoneSummary, isDateOnly, isPastEvent, preferredTimeZone, eventsOnDay, moveEvent, eventInstants } from '../../utils/dateTime.js'
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { useProjectStore } from '../../stores/project'
import { useCalendarStore } from '../../stores/calendar'
import Icon from '../../components/Icon.vue'
import AppSelect from '../../components/AppSelect.vue'
import {
  dateKey,
  parseDay,
  shiftDay,
  weekStart,
  minutes,
  eventError,
  layoutEvents,
  partitionDayEventsForRange,
  layoutEventsInRange,
  clusterAndCapOverlappingEvents,
  computeEventBoxGeometry,
  formatOutsideHoursLabel,
  eventOutsideRangeTag
} from './calendar'
import AvailabilityDrawer from './AvailabilityDrawer.vue'
import { useAvailabilityStore } from '../../stores/availability.js'
import { useMeetingsStore } from '../../stores/meetings.js'
import { useTeamAvailability } from './useTeamAvailability.js'
import { useAuthStore } from '../../stores/auth.js'
import { getInitials } from '../../utils/getInitials.js'
import MeetingProposalForm from './MeetingProposalForm.vue'
import {
  buildLinkedTaskEventView,
  computePlannedCompletionFromSessions,
  computeTaskSessionSummary,
  detectDuplicateTaskEvents,
  detectMemberScheduleConflicts,
  extractAiNoteOwner,
  findEventsForTask,
  findTaskForEvent,
  isLinkedTaskEvent,
  isTaskAssignedToUser,
  isValidSlotTime,
  parseSlotMinutes,
  resolveMember,
  resolveTaskAssignee,
  syncTaskNoteAssignee
} from '../../utils/taskCalendarSync.js'
const project=useProjectStore(),calendar=useCalendarStore(),availabilityStore=useAvailabilityStore(),meetings=useMeetingsStore(),auth=useAuthStore()
const route=useRoute()
const queryDate=typeof route.query.date==='string'&&isDateOnly(route.query.date)?route.query.date:project.today
function defaultCalendarMode(){if(typeof window==='undefined')return 'Week';if(window.innerWidth<=767)return 'Day';if(window.innerWidth<=1023)return '3 Days';return 'Week'}
const userPickedMode=ref(false)
const selected=ref(queryDate),mode=ref(defaultCalendarMode()),filters=ref(['team','personal','team-tasks']),dialog=ref(null),error=ref(''),drawer=ref(null),eventMode=ref('event'),scheduleView=ref('events')
function onModeChange(next){userPickedMode.value=true;mode.value=next}
function syncResponsiveMode(){if(userPickedMode.value)return;const target=defaultCalendarMode();if(mode.value!==target)mode.value=target}
// Deep-link from Task Distribution ("View in Schedule"): ?taskSession=<taskId>&date=<YYYY-MM-DD>
// Ensures the Team tasks calendar is enabled and lands on the week containing the task's sessions.
const deepLinkTaskSession=typeof route.query.taskSession==='string'?route.query.taskSession:''
if(deepLinkTaskSession&&!filters.value.includes('team-tasks'))filters.value.push('team-tasks')
if(deepLinkTaskSession&&mode.value!=='Day'&&queryDate&&isDateOnly(queryDate))mode.value='Day'
watch(()=>project.today,(day,previous)=>{if(selected.value===previous)selected.value=day})

/* ===== Team tasks per-member display filter (local display preference) =====
   Purely visual: hiding a member's sessions never mutates calendar_events. */
const MEMBER_FILTER_KEY='synkita:calendar-member-filters'
function readMemberFilterPrefs(){
 if(typeof window==='undefined'||!window.localStorage)return {expandedByProject:{},selectedByProject:{}}
 try{
  const raw=window.localStorage.getItem(MEMBER_FILTER_KEY)
  const parsed=raw?JSON.parse(raw):null
  return parsed&&typeof parsed==='object'?parsed:{expandedByProject:{},selectedByProject:{}}
 }catch{return {expandedByProject:{},selectedByProject:{}}}
}
const memberFilterPrefs=readMemberFilterPrefs()
function writeMemberFilterPrefs(){
 if(typeof window==='undefined'||!window.localStorage)return
 try{window.localStorage.setItem(MEMBER_FILTER_KEY,JSON.stringify(memberFilterPrefs))}catch{/* quota issues are non-fatal */}
}
// Per-project state so switching workspaces loads that project's own member list.
const taskMembersExpanded=ref(Boolean(memberFilterPrefs.expandedByProject?.[project.selected]))
const selectedTaskMemberIds=ref(new Set(Array.isArray(memberFilterPrefs.selectedByProject?.[project.selected])?memberFilterPrefs.selectedByProject[project.selected].map(String):[]))
watch(()=>project.selected,()=>{
 taskMembersExpanded.value=Boolean(memberFilterPrefs.expandedByProject?.[project.selected])
 const stored=memberFilterPrefs.selectedByProject?.[project.selected]
 selectedTaskMemberIds.value=new Set(Array.isArray(stored)?stored.map(String):[])
},{immediate:true})
watch([taskMembersExpanded,selectedTaskMemberIds],()=>{
 if(!memberFilterPrefs.expandedByProject)memberFilterPrefs.expandedByProject={}
 if(!memberFilterPrefs.selectedByProject)memberFilterPrefs.selectedByProject={}
 memberFilterPrefs.expandedByProject[project.selected]=taskMembersExpanded.value
 memberFilterPrefs.selectedByProject[project.selected]=[...selectedTaskMemberIds.value]
 writeMemberFilterPrefs()
})
// Stable member identity: prefer the Supabase member UUID, fall back to the name.
function taskMemberId(m){return String(m?.id||m?.name||'')}
const taskMembers=computed(()=>project.members)
const selectedTaskMembersCount=computed(()=>taskMembers.value.filter(m=>selectedTaskMemberIds.value.has(taskMemberId(m))).length)
// Parent checkbox state: all checked, none, or indeterminate (some).
const taskMembersCheckState=computed(()=>{
 if(!taskMembers.value.length)return 'none'
 if(selectedTaskMembersCount.value===0)return 'none'
 return selectedTaskMembersCount.value===taskMembers.value.length?'all':'some'
})
function toggleAllTaskMembers(){
 if(taskMembersCheckState.value==='all')selectedTaskMemberIds.value=new Set()
 else selectedTaskMemberIds.value=new Set(taskMembers.value.map(taskMemberId))
}
function toggleTaskMember(m){
 const id=taskMemberId(m)
 const next=new Set(selectedTaskMemberIds.value)
 if(next.has(id))next.delete(id);else next.add(id)
 selectedTaskMemberIds.value=next
}
function selectOnlyMe(){
 const me=taskMembers.value.find(m=>m.id&&m.id===auth.user?.id)||taskMembers.value.find(m=>m.name===currentUserName.value)
 selectedTaskMemberIds.value=new Set(me?[taskMemberId(me)]:[])
}
function clearTaskMemberSelection(){selectedTaskMemberIds.value=new Set()}
// Parent checkbox = category on/off (independent of which members are picked);
// the chevron expands/collapses the member list without resetting selection.
function toggleTeamTasksCategory(){
 const i=filters.value.indexOf('team-tasks')
 if(i>=0)filters.value.splice(i,1);else filters.value.push('team-tasks')
}
function toggleTaskMembersExpanded(){taskMembersExpanded.value=!taskMembersExpanded.value}
// First visit for a project (no stored preference yet): default to showing
// every member's sessions. An explicit "Clear" (stored as an empty list) is
// respected and never silently refilled.
function ensureDefaultMemberSelection(){
 if(Array.isArray(memberFilterPrefs.selectedByProject?.[project.selected]))return
 if(!filters.value.includes('team-tasks'))return
 if(selectedTaskMemberIds.value.size||!taskMembers.value.length)return
 selectedTaskMemberIds.value=new Set(taskMembers.value.map(taskMemberId))
}
watch([taskMembers,()=>filters.value.includes('team-tasks')],()=>{ensureDefaultMemberSelection()},{immediate:true})
// Task Distribution "View in Schedule" must always land on visible sessions:
// if the user's stored preference hides everyone, select all once members load.
if(deepLinkTaskSession){
 const stopDeepLinkWatch=watch(taskMembers,(list)=>{
  if(list.length&&selectedTaskMemberIds.value.size===0){
   selectedTaskMemberIds.value=new Set(list.map(taskMemberId))
  }
  stopDeepLinkWatch()
 },{immediate:true})
}
function isTaskMemberMe(m){
 if(m.id&&auth.user?.id)return String(m.id)===String(auth.user.id)
 if(m.email&&auth.user?.email)return m.email.toLowerCase()===auth.user.email.toLowerCase()
 return m.name===currentUserName.value
}
// Does this task belong to one of the selected members? Matched by stable
// member ID first, with the assignee name as the fallback identity.
function taskAssigneeMatchesSelection(t){
 if(!selectedTaskMemberIds.value.size)return false
 const assignee=resolveTaskAssignee(t,project.members)
 const keys=[String(t.assigneeId||assignee.id||''),String(t.owner||assignee.name||'')].filter(Boolean)
 return keys.some(k=>selectedTaskMemberIds.value.has(k))
}
// "Personal" calendar label shows the signed-in user's name (e.g. "Jun wei (Me)").
// The internal key stays 'personal' so DB rows and filter logic are untouched.
const personalCalendarLabel=computed(()=>`${currentUserName.value} (Me)`)
const draft=ref({}),categories=computed(()=>[{id:'team',label:'Team meetings'},{id:'personal',label:personalCalendarLabel.value},{id:'team-tasks',label:'Team tasks'}])
const taskIdByEventId=computed(()=>{
 const map={}
 const projLinks=calendar.taskEventLinks?.[project.selected]||{}
 for(const[tid,eid]of Object.entries(projLinks))if(eid)map[eid]=String(tid)
 return map
})
const currentUserIdentity=computed(()=>({
 id:auth.user?.id||'',
 email:auth.user?.email||'',
 name:currentUserName.value
}))
const draftLinkedTask=computed(()=>{
 if(!draft.value)return null
 const lid=draft.value.id?taskIdByEventId.value[draft.value.id]:''
 if(!isLinkedTaskEvent(draft.value,lid))return null
 return findTaskForEvent(draft.value,project.projectTasks,lid)
})
const draftTaskAssignee=computed(()=>{
 if(!draftLinkedTask.value&&!isLinkedTaskEvent(draft.value))return null
 if(draftLinkedTask.value)return resolveTaskAssignee(draftLinkedTask.value,project.members)
 return resolveTaskAssignee({owner:draft.value?.owner,assigneeId:draft.value?.assigneeId},project.members)
})
const allowConflictOverride=ref(false)
// STRICT active-project event scope shared by every consumer on this page:
// events must carry the active workspace's project id (camelCase or
// snake_case). Rows with a missing project id or a foreign one (legacy
// 'chijifan'/'makan'/'TKK' test records) are excluded everywhere.
const activeProjectEvents=computed(()=>calendar.events.filter(e=>{
 const pid=e.projectId||e.project_id||e.project||''
 return Boolean(pid)&&String(pid)===String(project.selected)
}))
// Per-event session numbering ("Session 1/3") & non-overlapping task workload metrics
const taskSessionLookup=computed(()=>{
 const map=new Map()
 const rawProjectEvents=activeProjectEvents.value
 const {canonicalEvents}=detectDuplicateTaskEvents(rawProjectEvents,project.projectTasks,project.selected)
 for(const task of project.projectTasks){
  const summary=computeTaskSessionSummary(task,canonicalEvents,project.members,project.selected,project.projectTasks)
  for(const sess of summary.sessions){
   map.set(sess.eventId,{...sess,summary})
  }
 }
 return map
})
function sessionInfoForEvent(e){
 if(!e?.id)return null
 return taskSessionLookup.value.get(e.id)||null
}
function formatHoursCompact(h){
 if(h===null||h===undefined||Number.isNaN(Number(h)))return ''
 const n=Math.round(Number(h)*10)/10
 return Number.isInteger(n)?`${n}h`:`${n.toFixed(1)}h`
}
const draftSessionSummary=computed(()=>{
 const task=draftLinkedTask.value
 if(!task)return null
 const rawProjectEvents=activeProjectEvents.value
 const {canonicalEvents}=detectDuplicateTaskEvents(rawProjectEvents,project.projectTasks,project.selected)
 const summary=computeTaskSessionSummary(task,canonicalEvents,project.members,project.selected,project.projectTasks)
 const matched=draft.value?.id?summary.sessions.find(s=>s.eventId===draft.value.id):null
 const sMin=parseSlotMinutes(draft.value?.start),eMin=parseSlotMinutes(draft.value?.end)
 const liveMins=(sMin!==null&&eMin!==null&&eMin>sMin)?(eMin-sMin):(matched?.durationMinutes||0)
 const liveDurationHours=Math.round((liveMins/60)*10)/10
 return {
  parentTitle:task.title,
  sessionIndex:matched?.sessionIndex||1,
  sessionCount:Math.max(1,summary.sessionCount),
  sessionLabel:summary.sessionCount>1?(matched?.sessionLabel||`Session ${matched?.sessionIndex||1} of ${summary.sessionCount}`):'Session 1 of 1',
  durationHours:liveDurationHours,
  estimatedHours:summary.estimatedHours,
  scheduledHours:summary.scheduledHours,
  unscheduledHours:summary.unscheduledHours,
  overScheduledHours:summary.overScheduledHours,
  hasInternalOverlap:summary.internalOverlaps.length>0
 }
})
const draftScheduleConflict=computed(()=>{
 if(!draft.value?.date||!draft.value?.start||!draft.value?.end)return {hasConflict:false,conflicts:[]}
 const normalizedDate=normalizeDateInput(draft.value.date)
 if(!normalizedDate)return {hasConflict:false,conflicts:[]}
 const linkedTask=draftLinkedTask.value
 const assignee=draftTaskAssignee.value
 return detectMemberScheduleConflicts({
  candidate:{
   date:normalizedDate,
   start:draft.value.start,
   end:draft.value.end,
   title:draft.value.title,
   owner:assignee?.name||draft.value.owner||currentUserName.value,
   assigneeId:assignee?.id||draft.value.assigneeId||auth.user?.id||'',
   sourceTaskId:linkedTask?String(linkedTask.id):'',
   officialDeadline:linkedTask?.due||''
  },
  projectEvents:activeProjectEvents.value,
  tasks:project.projectTasks,
  members:project.members,
  availabilityRows:availabilityStore.forProject(project.selected),
  excludeEventId:draft.value.id||''
 })
})
// Calendar field label inside the event dialog. Task-derived/linked blocks always show
// Team tasks (never the signed-in user's personal calendar); personal and team-meeting
// options keep their own labels.
function calendarOptionLabel(category){
 if(category.id==='team-tasks'&&draft.value&&(draft.value.kind==='team-tasks'||draftLinkedTask.value)){
  const name=draftTaskAssignee.value?.name||draft.value.owner||'Unassigned'
  return `Team tasks (${name||'Unassigned'})`
 }
 return category.label
}
const categorySelectOptions=computed(()=>categories.value.map(c=>({value:c.id,label:calendarOptionLabel(c)})))
const hours=Array.from({length:15},(_,i)=>i+7)
const weekdays=computed(()=>clock.value.weekStartDay===0?['Sun','Mon','Tue','Wed','Thu','Fri','Sat']:['Mon','Tue','Wed','Thu','Fri','Sat','Sun'])
const tzSummary=computed(()=>formatTimeZoneSummary(clock.value.timeZone,clock.value.instant))
// Date inputs may arrive as DD/MM/YYYY (or D/M/YYYY) or already-ISO; normalize strictly to YYYY-MM-DD
function normalizeDateInput(value){
 const raw=String(value||'').trim()
 if(!raw)return ''
 if(isDateOnly(raw))return raw
 const m=/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/.exec(raw)
 if(m){const key=`${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`;if(isDateOnly(key))return key}
 return ''
}
const TASK_DEFAULT_START='09:00',TASK_DEFAULT_END='10:00'
function taskSlotTimes(task){
 const ok=v=>/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v||''))
 // Accept camelCase (store) and snake_case (raw DB row) shapes; fall back to
 // the default 09:00–10:00 slot when the task has no persisted times.
 const start=ok(task.startTime)?task.startTime:(ok(task.start_time)?task.start_time:TASK_DEFAULT_START)
 const end=ok(task.endTime)?task.endTime:(ok(task.end_time)?task.end_time:TASK_DEFAULT_END)
 return {start,end}
}

/* ===== Block color customization & owner initials ===== */
const BLOCK_COLORS=[
 {hex:'#DBEAFE',border:'#93C5FD',name:'Sky Blue'},
 {hex:'#DCFCE7',border:'#86EFAC',name:'Mint Green'},
 {hex:'#FEE2E2',border:'#FCA5A5',name:'Soft Rose'},
 {hex:'#EDE9FE',border:'#C4B5FD',name:'Lavender'},
 {hex:'#CCFBF1',border:'#5EEAD4',name:'Soft Teal'},
 {hex:'#FEF9C3',border:'#FDE047',name:'Warm Lemon'},
 {hex:'#FFEDD5',border:'#FDBA74',name:'Soft Peach'},
 {hex:'#E0E7FF',border:'#A5B4FC',name:'Periwinkle'}
]
const BLOCK_COLOR_BY_HEX=Object.fromEntries(BLOCK_COLORS.map(c=>[c.hex.toUpperCase(),c]))
function sameMemberIdentity(a,b){
 if(!a||!b)return false
 const aId=String(a.id||'').trim(),bId=String(b.id||'').trim()
 if(aId&&bId&&aId===bId)return true
 const aEmail=String(a.email||'').trim().toLowerCase(),bEmail=String(b.email||'').trim().toLowerCase()
 if(aEmail&&bEmail&&aEmail===bEmail)return true
 const aName=String(a.name||'').trim().toLowerCase(),bName=String(b.name||'').trim().toLowerCase()
 return Boolean(aName&&bName&&aName===bName)
}
const resolvedMemberColors=computed(()=>{
 const members=project.members||[]
 const taken=new Set()
 const assigned=new Array(members.length).fill('')
 // Pass 1: honor saved custom colors without duplicates
 members.forEach((m,i)=>{
  const raw=String(calendar.getMemberColor(project.selected,m)||'').trim().toUpperCase()
  const hit=BLOCK_COLOR_BY_HEX[raw]
  if(hit&&!taken.has(hit.hex)){
   assigned[i]=hit.hex
   taken.add(hit.hex)
  }
 })
 // Pass 2: assign each remaining member a unique unused swatch
 members.forEach((m,i)=>{
  if(assigned[i])return
  const preferred=BLOCK_COLORS[i%BLOCK_COLORS.length].hex
  if(!taken.has(preferred)){
   assigned[i]=preferred
   taken.add(preferred)
   return
  }
  const unused=BLOCK_COLORS.find(c=>!taken.has(c.hex))
  const pick=unused?unused.hex:preferred
  assigned[i]=pick
  taken.add(pick)
 })
 return members.map((member,i)=>({member,hex:assigned[i]}))
})
function memberBlockColor(member){
 const entry=resolvedMemberColors.value.find(e=>sameMemberIdentity(e.member,member))
 if(entry)return entry.hex
 const custom=calendar.getMemberColor(project.selected,member)
 if(custom)return custom
 const used=new Set(resolvedMemberColors.value.map(e=>e.hex))
 const unused=BLOCK_COLORS.find(c=>!used.has(c.hex))
 if(unused)return unused.hex
 const seed=String(member?.id||member?.name||'member').trim().toLowerCase()
 let hash=0
 for(let i=0;i<seed.length;i++)hash=(hash*31+seed.charCodeAt(i))>>>0
 return BLOCK_COLORS[hash%BLOCK_COLORS.length].hex
}
const availableBlockColors=computed(()=>{
 const target=draftTaskAssignee.value
 if(!target)return BLOCK_COLORS
 const usedByOthers=new Set(
  resolvedMemberColors.value
   .filter(e=>!sameMemberIdentity(e.member,target))
   .map(e=>e.hex.toUpperCase())
 )
 return BLOCK_COLORS.filter(c=>!usedByOthers.has(c.hex.toUpperCase()))
})
function blockBorderColor(hex){
 const hit=BLOCK_COLOR_BY_HEX[String(hex||'').toUpperCase()]
 if(hit)return hit.border
 const m=/^#?([0-9a-f]{6})$/i.exec(String(hex||''))
 if(!m)return '#BFDBFE'
 const n=parseInt(m[1],16),r=Math.max(0,((n>>16)&255)-48),g=Math.max(0,((n>>8)&255)-48),b=Math.max(0,(n&255)-48)
 return '#'+[r,g,b].map(v=>v.toString(16).padStart(2,'0')).join('')
}
function memberByIdOrName(idOrName){
 if(!idOrName)return null
 return resolveMember(project.members,{assigneeId:idOrName,owner:idOrName})
}
// Initials/color for a task's ASSIGNEE only (resolved by stable member ID first).
// No current-user fallback: unassigned tasks resolve to UN.
function assigneeForTask(t){
 return resolveTaskAssignee(t,project.members)
}
// Team meeting blocks: all members invited -> "All", a subset -> "X/4"
function eventAttendeeCount(e){
 if(e.attendeeResponses)return Object.keys(e.attendeeResponses).length
 if(Array.isArray(e.attendees)&&e.attendees.length)return e.attendees.length
 return project.members.length||1
}
function eventAttendeeLabel(e){
 const total=project.members.length||1
 const n=eventAttendeeCount(e)
 return n>=total?'All':`${n}/${total}`
}
function memberForEvent(e){
 // Team meetings show an "All" pill (rendered separately in the template)
 if(e.kind==='team')return{initials:eventAttendeeLabel(e),name:'All team members',color:'#7DA6F0',isAll:true}
 // Linked task blocks show the ASSIGNEE strictly from the live task — never
 // the event creator or the currently signed-in user.
 const lid=e.id?taskIdByEventId.value[e.id]:''
 if(isLinkedTaskEvent(e,lid)){
  const task=findTaskForEvent(e,project.projectTasks,lid)
  if(task)return assigneeForTask(task)
  return resolveTaskAssignee({owner:e.owner||aiBlockOwner(e),assigneeId:e.assigneeId},project.members)
 }
 // Personal events: resolve the creator (owner, createdById, createdBy) and fall back to signed-in user.
 const direct=resolveMember(project.members,{assigneeId:e.createdById||e.created_by||'',owner:e.owner||e.createdBy||''})
 const name=direct?.name||e.owner||e.createdBy||currentUserName.value
 if(name)return direct||{initials:getInitials(name),color:'#7DA6F0',name}
 return {initials:'?',color:'#7DA6F0',name:''}
}
// Badge identity for a task calendar block (linked event or derived block)
function assigneeForEvent(e){
 const resolved=memberForEvent(e)
 return resolved&&resolved.initials?resolved:{initials:'UN',color:'#94A3B8',name:'Unassigned'}
}
function aiBlockOwner(e){
 return extractAiNoteOwner(e?.note||'')
}
// Lighten dark/saturated hex colors into a soft pastel tint; keep BLOCK_COLORS exact
function pastelTint(hex){
 const clean=String(hex||'').trim()
 if(BLOCK_COLOR_BY_HEX[clean.toUpperCase()])return BLOCK_COLOR_BY_HEX[clean.toUpperCase()].hex
 const m=/^#?([0-9a-f]{6})$/i.exec(clean)
 if(!m)return '#DBEAFE'
 const n=parseInt(m[1],16),r=n>>16,g=(n>>8)&255,b=n&255
 const lum=(0.2126*r+0.7152*g+0.0722*b)/255
 if(lum>=0.74)return '#'+m[1].toUpperCase()
 const mix=c=>Math.round(c+(255-c)*0.78)
 return '#'+[mix(r),mix(g),mix(b)].map(v=>v.toString(16).padStart(2,'0')).join('')
}
function blockColor(e){
 // Team tasks always follow their assigned person's distinct palette color (or their chosen custom color)
 if(e.kind==='team-tasks'){
  const assignee=assigneeForEvent(e)
  return pastelTint(memberBlockColor(assignee))
 }
 if(e.color)return pastelTint(e.color)
 if(e.kind==='team')return '#DBEAFE'
 return pastelTint(memberBlockColor(memberForEvent(e)))
}
function blockInk(hex){
 const clean=String(hex||'').replace('#','')
 if(clean.length!==6)return '#FFFFFF'
 const r=parseInt(clean.slice(0,2),16),g=parseInt(clean.slice(2,4),16),b=parseInt(clean.slice(4,6),16)
 const lum=(0.2126*r+0.7152*g+0.0722*b)/255
 return lum>0.58?'#162038':'#FFFFFF'
}

/* ===== Task blocks on the calendar come only from Task Distribution AI blocks ===== */
const currentUserName=computed(()=>{
 if(!auth.isSignedIn)return project.displayName||'You'
 // Resolve the signed-in user to their project member name via id or email,
 // falling back to the auth display name (e.g. "JS Chew")
 const me=project.members.find(m=>(m.id&&m.id===auth.user?.id)||(m.email&&m.email.toLowerCase()===(auth.user?.email||'').toLowerCase()))
 return me?.name||auth.displayName||auth.user?.email||'Signed in'
})
// AI planner work blocks: the note marker survives DB round-trips
// ('[AI] Recommended by AI · Owner · ...' — the bracket prefix may be stripped)
function isAiWorkBlock(e){
 const n=String(e.note||'')
 return n.startsWith('[AI]')||n.includes('Recommended by AI')
}
function isPersonalVisible(e){
 // Regular personal events stay private to their creator (matched by user ID first).
 // In a signed-in shared workspace, legacy unowned rows (created_by = NULL) must not
 // leak to teammates as if they created them.
 if(e.createdById&&auth.user?.id)return String(e.createdById)===String(auth.user.id)
 if(e.createdById&&!auth.user?.id)return false
 const owner=String(e.owner||e.createdBy||'').trim().toLowerCase()
 const me=currentUserName.value.trim().toLowerCase()
 if(!owner)return !auth.user?.id||project.members.length<=1
 if(!auth.user?.id&&owner==='you')return true
 return Boolean(me&&owner===me)
}
function isTaskVisible(e){
 // Team tasks filter (member-scoped): show work sessions assigned to any of
 // the currently selected project members.
 if(filters.value.includes('team-tasks')){
  const lid=e.id?taskIdByEventId.value[e.id]:''
  const task=findTaskForEvent(e,project.projectTasks,lid)
  if(task)return taskAssigneeMatchesSelection(task)
  const fallbackOwner=String(e.owner||aiBlockOwner(e)||'').trim()
  return taskAssigneeMatchesSelection({owner:fallbackOwner,assigneeId:e.assigneeId||''})
 }
 return false
}
// Timeframe: 'day' (7AM–9PM) or 'full' (12AM–12AM); persisted in localStorage
const TIMEFRAME_KEY='synkita-timeframe'
const timeframe=ref(localStorage.getItem(TIMEFRAME_KEY)==='full'?'full':'day')
const calendarScrollRef=ref(null)
const pendingScrollMinute=ref(null)
const gridStart=computed(()=>timeframe.value==='full'?0:7)
const gridEndHour=computed(()=>timeframe.value==='full'?24:21)
const gridHours=computed(()=>{const s=gridStart.value,e=gridEndHour.value;return Array.from({length:e-s},(_,i)=>s+i)})
const GRID_ROW=64
const gridTop=computed(()=>min=>(Math.max(min,gridStart.value*60)-gridStart.value*60)/60*GRID_ROW)
watch(timeframe,(next)=>{
 localStorage.setItem(TIMEFRAME_KEY,next)
 nextTick(()=>{
  const sc=calendarScrollRef.value||document.querySelector('.calendar-scroll')
  if(!sc)return
  if(pendingScrollMinute.value!==null){
   const targetTop=Math.max(0,(pendingScrollMinute.value/60)*GRID_ROW-48)
   pendingScrollMinute.value=null
   if(typeof sc.scrollTo==='function')sc.scrollTo({top:targetTop,behavior:'smooth'})
   else sc.scrollTop=targetTop
  }else{
   sc.scrollTop=0
  }
 })
})
function setTimeframe(nextMode){
 if(timeframe.value===nextMode)return
 pendingScrollMinute.value=null
 timeframe.value=nextMode
}
function revealOutsideHours(day,position){
 const bucket=position==='before'
  ?(dayRangeData.value[day]?.extendsBefore||[])
  :(dayRangeData.value[day]?.extendsAfter||[])
 const targetMin=bucket.length
  ?(position==='before'
    ?minutes(bucket[0].originalStart||bucket[0].start)
    :minutes(bucket[0].originalStart||bucket[0].start))
  :(position==='before'?0:20*60)
 // Preserve currently selected date & week; switch to Full 24h and smoothly scroll to target slot
 pendingScrollMinute.value=targetMin
 if(timeframe.value==='full'){
  nextTick(()=>{
   const sc=calendarScrollRef.value||document.querySelector('.calendar-scroll')
   if(!sc)return
   const targetTop=Math.max(0,(targetMin/60)*GRID_ROW-48)
   pendingScrollMinute.value=null
   if(typeof sc.scrollTo==='function')sc.scrollTo({top:targetTop,behavior:'smooth'})
   else sc.scrollTop=targetTop
  })
 }else{
  timeframe.value='full'
 }
}
const memberFilter=ref([]) // member ids/names hidden from the team view
const attendees=ref([]) // member names invited to the event being drafted
const isTeamDraft=computed(()=>draft.value.kind==='team')
function syncAttendees(kind){attendees.value=kind==='team'?project.members.map(m=>m.name):[]}
function toggleAttendee(name){if(name==='You')return;const i=attendees.value.indexOf(name);if(i>=0)attendees.value.splice(i,1);else attendees.value.push(name)}
// Simple attendee selection for direct scheduling (no RSVP): members start
// selected for team meetings; the organizer can deselect anyone.
function toggleAttendeeSimple(name){const i=attendees.value.indexOf(name);if(i>=0)attendees.value.splice(i,1);else attendees.value.push(name)}
function attendeeResponsesFor(e){if(e.attendeeResponses)return e.attendeeResponses;const names=attendees.value.length?attendees.value:project.members.map(m=>m.name);return Object.fromEntries(names.map(n=>[n,n==='You'?'confirmed':'pending']))}
function confirmedCount(e){const r=attendeeResponsesFor(e);return Object.values(r).filter(v=>v==='confirmed').length}
function maybeAutoConfirm(e){if(e.status==='pending'&&e.attendeeResponses){const all=Object.keys(e.attendeeResponses).length;const yes=Object.values(e.attendeeResponses).filter(v=>v==='confirmed').length;if(all>0&&yes===all){const cleanTitle=e.title.replace(/ \(pending\)$/,'');const updated={...e,status:'confirmed',title:cleanTitle,note:e.note==='Meeting proposal — awaiting responses'?'All members confirmed.':e.note};calendar.save(updated);project.pushNotification(`All members confirmed — '${cleanTitle}' is now locked in.`);project.notify(`All members confirmed — '${cleanTitle}' is now locked in.`);return updated}}return null}
function confirmAttendance(e,member){if(!e.attendeeResponses||e.attendeeResponses[member]==='confirmed')return;const responses={...e.attendeeResponses,[member]:'confirmed'};const count=Object.values(responses).filter(v=>v==='confirmed').length;project.pushNotification(`${member} confirmed '${e.title.replace(/ \(pending\)$/,'')}' (${count}/${Object.keys(responses).length} confirmed).`);const updated=maybeAutoConfirm({...e,attendeeResponses:responses});const finalEvent=updated||{...e,attendeeResponses:responses};draft.value={...finalEvent};const storeEvent=calendar.events.find(ev=>ev.id===finalEvent.id);if(storeEvent)Object.assign(storeEvent,finalEvent)}
function declineAttendance(e,member){if(!e.attendeeResponses||member!=='You'||e.attendeeResponses[member]!=='confirmed')return;const responses={...e.attendeeResponses,[member]:'declined'};draft.value={...e,attendeeResponses:responses};const storeEvent=calendar.events.find(ev=>ev.id===e.id);if(storeEvent)Object.assign(storeEvent,{...e,attendeeResponses:responses})}
function toggleMemberFilter(member){const id=member.id||member.name;const i=memberFilter.value.indexOf(id);if(i>=0)memberFilter.value.splice(i,1);else memberFilter.value.push(id)}
const rangeStart=computed(()=>weekStart(selected.value,clock.value.weekStartDay??1))
const days=computed(()=>mode.value==='Day'?[selected.value]:mode.value==='3 Days'?Array.from({length:3},(_,i)=>shiftDay(selected.value,i)):Array.from({length:7},(_,i)=>shiftDay(rangeStart.value,i)))
// The now-indicator only renders when the currently viewed week/day includes today
const daysIncludeToday=computed(()=>days.value.includes(clock.value.date))
const monthDays=computed(()=>{const first=selected.value.slice(0,7)+'-01',start=weekStart(first,clock.value.weekStartDay??1);return Array.from({length:42},(_,i)=>shiftDay(start,i))})
// Unified single-source task & calendar rendering:
// 1) Persisted calendar_events linked to a live task keep their authoritative
//    date/start/end/color/location while pulling live title, assignee, and
//    kind ('team-tasks') from project.projectTasks.
// 2) Only live non-Done assigned tasks WITHOUT a persisted calendar_events row
//    synthesize a fallback derived block (zero duplicates, zero stale slots).
const resolvedCalendarState=computed(()=>{
 const persisted=[]
 const coveredTaskIds=new Set()
 // STRICT active-project scoping via the shared activeProjectEvents computed
 // (camelCase/snake_case project-id match; missing or foreign project ids —
 // legacy test/seed records like 'chijifan', 'makan', 'TKK' — never enter).
 const rawProjectEvents=activeProjectEvents.value
 // Read-only projection: preserves all legitimate multi-session work blocks (different dates/times)
 // and unrelated personal/team events while collapsing exact-slot legacy duplicates without touching DB.
 const {canonicalEvents}=detectDuplicateTaskEvents(rawProjectEvents,project.projectTasks,project.selected)
 for(const e of canonicalEvents){
  const lid=e.id?taskIdByEventId.value[e.id]:''
  if(isLinkedTaskEvent(e,lid)){
   const task=findTaskForEvent(e,project.projectTasks,lid)
   if(task){
    coveredTaskIds.add(String(task.id))
    if(task.status==='Done')continue
    if(!isTaskBlockVisible(task))continue
    persisted.push(buildLinkedTaskEventView(e,task,project.members))
   }else{
    // Orphan task block: no live task in THIS project matches it (deleted
    // task, task from another workspace, or an unlinked legacy 'UN' row).
    // Such rows must never render as team tasks on the active project's
    // schedule — drop them entirely.
    continue
   }
  }else if(filters.value.includes(e.kind)&&(e.kind!=='personal'||isPersonalVisible(e))){
   persisted.push(e)
  }
 }
 return {persisted,coveredTaskIds}
})
const events=computed(()=>resolvedCalendarState.value.persisted)
// Is this task assigned to the signed-in user? Authoritatively matched by
// member user ID first (never by creator or substring name matching).
function isTaskAssignedToCurrentUser(t){
 return isTaskAssignedToUser(t,currentUserIdentity.value,project.members)
}
// Should this task block be visible? The Team tasks filter shows sessions
// assigned to the selected members; the Personal (Me) filter shows the
// current user's sessions. The two categories stay independent, so both
// together must never render the same session twice (dedupeBlocks handles it).
function isTaskBlockVisible(t){
 if(filters.value.includes('team-tasks'))return taskAssigneeMatchesSelection(t)
 return filters.value.includes('personal')&&isTaskAssignedToCurrentUser(t)
}
const taskCalendarBlocks=computed(()=>{
 if(!filters.value.includes('team-tasks')&&!filters.value.includes('personal'))return []
 const covered=resolvedCalendarState.value.coveredTaskIds
 // Derived 'team-tasks' fallback work-session block per task: only when the
 // task has NO persisted calendar session (uses its scheduled slot or the
 // default). The actual due date stays on the task record — it is surfaced in
 // task details, Task Distribution and the Overview dashboard, not as a
 // standalone calendar block.
 const blocks=[]
 for(const t of project.projectTasks){
  if(t.status==='Done')continue
  if(covered.has(String(t.id)))continue
  if(!isTaskBlockVisible(t))continue
  const rawDue=t.due||t.dueDate||t.due_date||''
  const dueDate=isDateOnly(rawDue)?rawDue:normalizeDateInput(rawDue)
  const hasSession=Boolean(t.startTime||t.start_time)
  // Fallback work-session block (no persisted session exists for this task)
  if(dueDate){
   const {start,end}=taskSlotTimes(t)
   const assignee=assigneeForTask(t)
   blocks.push({id:`derived-task-${t.id}`,sourceTaskId:String(t.id),derivedFromTaskId:String(t.id),project:project.selected,title:t.title,date:dueDate,start,end,kind:'team-tasks',owner:assignee.name,assigneeId:assignee.id,initials:assignee.initials,memberColor:assignee.color,note:hasSession?'Task due — from Task Progress':'Task due — no work session scheduled yet'})
  }
 }
 return blocks
})
function openTaskBlockTask(block){
 const task=project.projectTasks.find(t=>String(t.id)===String(block.derivedFromTaskId))
 if(task)openEvent(null,task.due||selected.value,taskSlotTimes(task).start,taskSlotTimes(task).end)
}
const monthTitle=computed(()=>formatDate(selected.value,{month:'long',year:'numeric'}))
const rangeTitle=computed(()=>mode.value==='Month'?monthTitle.value:mode.value==='Day'?label(selected.value,{weekday:'long',month:'short',day:'numeric'}):`${label(days.value[0],{month:'short',day:'numeric'})} – ${label(days.value[days.value.length-1],{month:'short',day:'numeric',year:'numeric'})}`)
// Final dedupe of the COMBINED block list (persisted events + derived task
// blocks) before it reaches the week/day grid, month view, and the sidebar
// day summary. A block is a duplicate when another block shares the same
// task id, or the same normalized title + date + start/end slot.
function dedupeBlocks(blocks){
 // Dedupe key: work sessions collapse per task id + slot so a work session
 // shared by the Personal (Me) and Team tasks calendars never renders twice.
 const seen=new Set()
 const out=[]
 for(const b of blocks){
  const key=String(b.sourceTaskId||b.derivedFromTaskId||'')
   ?`ws:${String(b.sourceTaskId||b.derivedFromTaskId)}|${b.date}|${b.start}|${b.end}`
   :`ev:${b.id}|${b.date}|${b.start}`
  if(seen.has(key))continue
  seen.add(key)
  out.push(b)
 }
 return out
}
const calendarBlocks=computed(()=>dedupeBlocks([...events.value,...taskCalendarBlocks.value]))
const agenda=computed(()=>eventsOnDay(calendarBlocks.value,selected.value).sort((a,b)=>a.start.localeCompare(b.start)))
function label(date,options){return formatDate(date,options)}
function navigate(step){if(mode.value==='Month'){const d=parseDay(selected.value);d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+step);selected.value=dateKey(d)}else selected.value=shiftDay(selected.value,step*(mode.value==='Day'?1:mode.value==='3 Days'?3:7))}
function monthNavigate(step){const d=parseDay(selected.value);d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+step);selected.value=dateKey(d)}
function dayEvents(day){return eventsOnDay(calendarBlocks.value,day)}
// Responsive overlap lane cap: keeps every visible block readable (~74px+ wide)
// instead of dividing narrow day columns into 1-letter slivers.
const weekBodyRef=ref(null)
const dayColWidth=ref(145)
let weekResizeObserver=null
function measureDayColWidth(){
 const body=weekBodyRef.value
 if(!body)return
 const col=body.querySelector('.calendar-day')
 if(col){
  const w=col.getBoundingClientRect().width
  if(w>0)dayColWidth.value=w
 }
}
const maxVisibleLanes=computed(()=>{
 const w=dayColWidth.value||145
 if(mode.value==='Day')return Math.max(2,Math.min(4,Math.floor(w/110)))
 return Math.max(1,Math.min(2,Math.floor(w/74)))
})
const dayRangeData=computed(()=>{
 const rStart=gridStart.value*60,rEnd=gridEndHour.value*60,cap=maxVisibleLanes.value
 const map={}
 for(const day of days.value){
  const {before,visible,after,extendsBefore,extendsAfter}=partitionDayEventsForRange(dayEvents(day),rStart,rEnd)
  const laidOut=layoutEventsInRange(visible)
  const {visibleEvents,overflowBadges}=clusterAndCapOverlappingEvents(laidOut,cap)
  map[day]={before,after,extendsBefore,extendsAfter,visiblePlaced:visibleEvents,overflowBadges}
 }
 return map
})
const hasBeforeOutsideEvents=computed(()=>timeframe.value==='day'&&scheduleView.value==='events'&&days.value.some(d=>(dayRangeData.value[d]?.extendsBefore?.length||0)>0))
const hasAfterOutsideEvents=computed(()=>timeframe.value==='day'&&scheduleView.value==='events'&&days.value.some(d=>(dayRangeData.value[d]?.extendsAfter?.length||0)>0))
function placed(day){return dayRangeData.value[day]?.visiblePlaced||[]}
function overflowBadgesFor(day){return dayRangeData.value[day]?.overflowBadges||[]}
function overflowBadgeStyle(badge){
 const rStart=gridStart.value*60,rEnd=gridEndHour.value*60
 const totalH=((rEnd-rStart)/60)*GRID_ROW
 const startPx=Math.max(0,((badge.topMin-rStart)/60)*GRID_ROW)
 const endPx=Math.min(totalH,(((badge.endMin??badge.topMin+60)-rStart)/60)*GRID_ROW)
 // Anchor at the bottom-right of the overlapping cluster (opposite the bottom-left avatar pill)
 // so the visible event's title and time range at the top stay completely unobstructed.
 const top=Math.max(startPx+2,Math.min(endPx-24,Math.max(2,totalH-24)))
 return {top:top+'px'}
}
// Overlapping events popover dialog & Expanded Daily Agenda modal
const overlapDialog=ref(null)
const activeOverlap=ref(null)
async function openOverlapPopover(badge){
 activeOverlap.value=badge
 await nextTick()
 overlapDialog.value?.showModal()
}
function closeOverlapPopover(){
 activeOverlap.value=null
 if(overlapDialog.value?.open)overlapDialog.value.close()
}
function selectOverlapEvent(ev){
 closeOverlapPopover()
 openEvent(ev)
}
const agendaDialog=ref(null)
async function openExpandedAgenda(){
 await nextTick()
 agendaDialog.value?.showModal()
}
function closeExpandedAgenda(){
 if(agendaDialog.value?.open)agendaDialog.value.close()
}
function selectAgendaEvent(ev){
 closeExpandedAgenda()
 openEvent(ev)
}
function categoryLabelForEvent(ev){
 if(ev.kind==='team-tasks')return 'Team tasks'
 if(ev.kind==='team'||ev.kind==='meeting')return 'Team meeting'
 return personalCalendarLabel.value
}
function statusLabelForEvent(ev){
 if(ev.kind==='team-tasks'){
  const lid=ev.id?taskIdByEventId.value[ev.id]:''
  const task=findTaskForEvent(ev,project.projectTasks,lid)
  return task?.status||''
 }
 if(ev.kind==='team'){
  return ev.status==='cancelled'?'Cancelled':'Scheduled'
 }
 return ''
}
function agendaDurationLabel(event){
 const src=event?.sourceEvent||event
 try{
  const {startsAt,endsAt}=eventInstants(src)
  const mins=Math.max(0,Math.round((Date.parse(endsAt)-Date.parse(startsAt))/60000))
  if(!mins)return ''
  return formatHoursCompact(mins/60)
 }catch{
  const mins=Math.max(0,minutes(event.end)-minutes(event.start))
  return mins?formatHoursCompact(mins/60):''
 }
}
const team=useTeamAvailability(
  computed(()=>availabilityStore.forProject(project.selected)),
  activeProjectEvents,
  computed(()=>project.members.filter(m=>!memberFilter.value.includes(m.id||m.name)))
)
function slotState(day,start,end){const free=team.freeMembers(day,start,end);const total=(project.members.filter(m=>!memberFilter.value.includes(m.id||m.name))).length||1;const explicit=team.hasExplicitFree(day,start,end);if(free===total)return 'all-free';if(free>0&&(explicit||free>=total-1))return 'some-free';if(free>0)return 'few-free';return 'none'}
function slotSignature(day,start,end){return team.freeMembers(day,start,end).map(m=>m.id||m.name).join(String.fromCharCode(124))+String.fromCharCode(35)+slotState(day,start,end)}
// Merge consecutive hourly slots with the same free-member set into blocks.
const SLOT_MINUTES=30
const teamBlocksByDay=computed(()=>{try{const map={};const s=gridStart.value,e=gridEndHour.value;for(const day of days.value){const blocks=[];const slotsPerHour=60/SLOT_MINUTES;const totalSlots=(e-s)*slotsPerHour;let current=null;for(let slot=0;slot<totalSlots;slot++){const hour=s+Math.floor(slot/slotsPerHour);const minute=(slot%slotsPerHour)*SLOT_MINUTES;const start=String(hour).padStart(2,'0')+':'+String(minute).padStart(2,'0');const endSlot=slot+1;const endHour=s+Math.floor(endSlot/slotsPerHour);const endMinute=(endSlot%slotsPerHour)*SLOT_MINUTES;const end=String(endHour===24?'23':endHour).padStart(2,'0')+':'+String(endHour===24?'59':endMinute).padStart(2,'0');const sig=slotSignature(day,start,end);const free=team.freeMembers(day,start,end);if(current&&current.sig===sig&&current.end===start){current.end=end}else{if(current)blocks.push(current);current={sig,startHour:hour,startMinute:minute,start,end,endHour:endHour,members:free}}}if(current)blocks.push(current);map[day]=blocks.filter(b=>b.startHour<e&&b.start!==(e-1)+':30')}return map}catch(e){project.notify('Team view error: '+e.message);return {}}})
function blockStyle(block){const startMin=minutes(block.start),endMin=minutes(block.end);const s=gridStart.value*60,e=gridEndHour.value*60;const top=(gridTop.value(startMin)+2)+'px';const height=((Math.min(endMin,e)-Math.max(startMin,s))/60*GRID_ROW-4)+'px';return {top,height}}
function fmtHour(h){return String(h).padStart(2,'0')+':00'}
function blockMinutes(block){return minutes(block.end)-minutes(block.start)}
function blockCompact(block){return blockMinutes(block)<=30}
function blockMid(block){return blockMinutes(block)>30&&blockMinutes(block)<=60}
function fmtRange(block){return block.start+'–'+block.end}
function teamSlotClass(block){const free=block.members.length;const total=(project.members.filter(m=>!memberFilter.value.includes(m.id||m.name))).length||1;if(free===total)return 'all-free';if(free>0)return 'some-free';return 'none'}
function teamSlotLabel(block){const free=block.members;if(!free.length)return 'All members are busy '+fmtHour(block.startHour)+'–'+fmtHour(block.endHour)+' — unavailable';return free.length+' of '+(project.members.length||1)+' free '+fmtHour(block.startHour)+'–'+fmtHour(block.endHour)+' — click to propose a meeting'}
function openTeamSlot(block,day){showSlotDetails(block,day)}
function slotBadge(){const d=slotDetails.value;if(!d)return '';return d.free.length+'/'+(project.members.length||1)+(d.free.length?' Free':' · Unavailable')}
function slotFree(){return slotDetails.value?slotDetails.value.free:[]}
function slotBusy(){const d=slotDetails.value;if(!d)return [];return project.members.filter(m=>!d.free.some(f=>(f.id||f.name)===(m.id||m.name)))}
function busyReason(member){const d=slotDetails.value;if(!d)return 'Unavailable';const id=member.id||member.name;const entries=team.memberDayEntries(id,d.day);const hits=entries.filter(r=>r.start<d.end&&r.end>d.start);if(!hits.length)return 'Unavailable';const kinds=[...new Set(hits.map(r=>r.kind==='busy'?'Busy':r.kind==='available'?'Free':'Unavailable'))];if(kinds.includes('Busy'))return 'Busy · '+(hits.find(r=>r.kind==='busy').note||'Timetable');return kinds.join(', ')||'Unavailable'}
function closeSlotDetails(){slotDetails.value=null;slotDialog.value.close()}
function proposeFromSlot(){const d=slotDetails.value;closeSlotDetails();openEvent(null,d.day,d.start,d.end);eventMode.value='propose'}
function initialsFor(userId){const m=team.memberById.value[userId]||project.members.find(mm=>(mm.id||mm.name)===userId);return m?m.initials:'?'}
function eventStyle(e){
 const bg=blockColor(e)
 const geom=computeEventBoxGeometry(e,gridStart.value*60,gridEndHour.value*60,GRID_ROW)
 const lane=e.displayLane??e.lane??0
 const cols=e.displayColumns??e.columns??1
 return {top:geom.top+'px',height:geom.height+'px',left:`calc(${lane/cols*100}% + 3px)`,width:`calc(${100/cols}% - 6px)`,background:bg,borderColor:blockBorderColor(bg),color:blockInk(bg)}
}
function dragGhostStyle(d){
 const rStart=gridStart.value*60,rEnd=gridEndHour.value*60
 const sMin=minutes(d.endStart),eMin=d.endEnd==='00:00'?1440:Math.max(sMin+15,minutes(d.endEnd))
 const geom=computeEventBoxGeometry({visibleStartMin:Math.max(sMin,rStart),visibleEndMin:Math.min(eMin,rEnd)},rStart,rEnd,GRID_ROW)
 return {top:geom.top+'px',height:Math.max(20,geom.height)+'px',left:'3px',right:'3px'}
}
// ---- Drag-to-reschedule & bottom-edge resize (Events grid) ----
const drag=ref(null) // {event,mode:'move'|'resize',pointerId,originX,originY,startTop,dateIndex,startStart,startEnd,durationMin,date,deltaMin,endDate,endStart,endEnd,moved}
const slotDetails=ref(null)
const slotDialog=ref(null)
async function showSlotDetails(block,day){slotDetails.value={day,start:block.start,end:block.end,free:block.members.slice()};await nextTick();slotDialog.value.showModal()}
const DRAG_THRESHOLD=4, SNAP_MIN=15
function eventDateIndex(date){const i=days.value.indexOf(date);return i<0?0:i}
function setDragCursorClass(mode){
 if(typeof document==='undefined'||!document.body)return
 document.body.classList.toggle('schedule-dragging-move',mode==='move')
 document.body.classList.toggle('schedule-dragging-resize',mode==='resize')
}
function startEventDrag(event,mode,pointerEvent){if(pointerEvent.pointerType==='touch')return;event=event.sourceEvent||event;if(mode!=='resize'&&mode!=='move')return;const s=gridStart.value*60;const dayEls=[...pointerEvent.currentTarget.closest('.week-body').querySelectorAll('.calendar-day')];let nearest=0,best=1e9;dayEls.forEach((el,i)=>{const r=el.getBoundingClientRect();const c=r.left+r.width/2;const d=Math.abs(c-pointerEvent.clientX);if(d<best){best=d;nearest=i}});let durationMin=Math.max(15,minutes(event.end)-minutes(event.start));try{const inst=eventInstants(event);durationMin=Math.max(15,Math.round((Date.parse(inst.endsAt)-Date.parse(inst.startsAt))/60000))}catch{}drag.value={event,mode,pointerId:pointerEvent.pointerId,originX:pointerEvent.clientX,originY:pointerEvent.clientY,startTop:(minutes(event.start)-s)/60*GRID_ROW,startStart:event.start,startEnd:event.end,durationMin,dateIndex:nearest,date:event.date,endDate:event.date,endStart:event.start,endEnd:event.end,moved:false};setDragCursorClass(mode);window.addEventListener('pointermove',onEventDragMove);window.addEventListener('pointerup',onEventDragEnd);window.addEventListener('pointercancel',onEventDragEnd)}
function onEventDragMove(e){const d=drag.value;if(!d||e.pointerId!==d.pointerId)return;if(!d.moved&&Math.abs(e.clientX-d.originX)<DRAG_THRESHOLD&&Math.abs(e.clientY-d.originY)<DRAG_THRESHOLD)return;d.moved=true;const hi=gridEndHour.value*60;if(d.mode==='move'){const dy=e.clientY-d.originY;const dMin=Math.round(dy/GRID_ROW*60/SNAP_MIN)*SNAP_MIN;let idx=d.dateIndex;const dayEls=[...document.querySelectorAll('.calendar-day')];dayEls.forEach((el,i)=>{const r=el.getBoundingClientRect();if(e.clientX>=r.left&&e.clientX<=r.right)idx=i});const nd=days.value[Math.min(Math.max(idx,0),days.value.length-1)]||d.date;const sMin=Math.max(0,Math.min(1440-15,minutes(d.startStart)+dMin));const rawEndMin=sMin+d.durationMin;d.deltaMin=dMin;d.endDate=nd;d.endStart=fmt(sMin);d.endEnd=rawEndMin>=1440?fmt(rawEndMin%1440):fmt(rawEndMin)}else{const dy=e.clientY-d.originY;const dMin=Math.round(dy/GRID_ROW*60/SNAP_MIN)*SNAP_MIN;let eMin=Math.max(minutes(d.startStart)+30,Math.min(hi===1440?1439:hi,minutes(d.startEnd)+dMin));d.endEnd=fmt(eMin)}}
function fmt(m){return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')}
let suppressClickUntil=0
async function recalculateLinkedTaskPlan(task, { savedEvent = null, allowTitleSync = false } = {}) {
 if (!task) return
 const linked = findEventsForTask(task, calendar.events, project.selected, calendar.getLinkedEventId(project.selected, task.id), project.projectTasks)
 const primary = linked[0] || savedEvent
 if (primary && isValidSlotTime(primary.start)) task.startTime = primary.start
 if (primary && isValidSlotTime(primary.end)) task.endTime = primary.end
 const planned = computePlannedCompletionFromSessions(linked, {
  officialDeadline: task.due,
  fallbackTargetDate: task.revisedTargetDate || task.targetDate
 })
 const patch = {}
 if (planned.latestSessionDate) {
  if (task.revisedTargetDate) {
   if (task.revisedTargetDate !== planned.latestSessionDate) {
    task.revisedTargetDate = planned.latestSessionDate
    patch.revisedTargetDate = planned.latestSessionDate
   }
  } else if (task.targetDate !== planned.latestSessionDate) {
   task.targetDate = planned.latestSessionDate
   patch.targetDate = planned.latestSessionDate
  }
 }
 if (planned.exceedsOfficialDeadline) {
  task.schedulingRisk = `Scheduled work sessions extend to ${planned.latestSessionDate}, past the official deadline (${task.due}).`
 } else if (typeof task.schedulingRisk === 'string' && task.schedulingRisk.startsWith('Scheduled work sessions extend to ')) {
  task.schedulingRisk = ''
 }
 if (allowTitleSync && savedEvent?.title && savedEvent.title.trim() && savedEvent.title.trim() !== task.title) {
  patch.title = savedEvent.title.trim()
  if (isValidSlotTime(savedEvent.start)) patch.startTime = savedEvent.start
  if (isValidSlotTime(savedEvent.end)) patch.endTime = savedEvent.end
 }
 if (Object.keys(patch).length) {
  await project.updateTask(task.id, patch, { syncCalendar: false, silent: true })
 }
}
async function syncLinkedTaskAfterScheduleEdit(savedEvent,{allowTitleSync=false}={}){
 if(!savedEvent)return
 const lid=savedEvent.id?taskIdByEventId.value[savedEvent.id]:''
 const task=findTaskForEvent(savedEvent,project.projectTasks,lid)
 if(!task)return
 // Keep official task deadline (`task.due`) strictly intact when moving/resizing a working session!
 await recalculateLinkedTaskPlan(task, { savedEvent, allowTitleSync })
}
// ---- Schedule Undo stack (Ctrl+Z / Cmd+Z) ----
const undoStack=ref([])
const undoBusy=ref(false)
function pushUndoEntry(entry){
 if(!entry?.previous)return
 undoStack.value=[...undoStack.value.slice(-29),entry]
}
async function undoLastScheduleChange(){
 if(undoBusy.value||!undoStack.value.length)return
 const entry=undoStack.value[undoStack.value.length-1]
 undoStack.value=undoStack.value.slice(0,-1)
 undoBusy.value=true
 try{
  const restorePayload={
   ...entry.previous,
   ...(entry.eventId?{id:entry.eventId}:{}),
   project:entry.previous.project||project.selected
  }
  const restored=await calendar.save(restorePayload)
  await syncLinkedTaskAfterScheduleEdit(restored||restorePayload)
  if(isDateOnly(restorePayload.date))selected.value=restorePayload.date
  project.notify(`Undid change to “${entry.label||restorePayload.title||'event'}” (${restorePayload.start}–${restorePayload.end}).`)
 }catch(cause){
  project.notify(cause?.message||'Could not undo the last schedule change.')
 }finally{
  undoBusy.value=false
 }
}
function onScheduleKeydown(e){
 if(!(e.ctrlKey||e.metaKey)||e.shiftKey||e.altKey)return
 if(String(e.key||'').toLowerCase()!=='z')return
 const tag=String(e.target?.tagName||'').toLowerCase()
 if(tag==='input'||tag==='textarea'||tag==='select'||e.target?.isContentEditable)return
 if(dialog.value?.open||slotDialog.value?.open||overlapDialog.value?.open||agendaDialog.value?.open)return
 if(!undoStack.value.length)return
 e.preventDefault()
 undoLastScheduleChange()
}
watch(()=>project.selected,()=>{undoStack.value=[]})

async function onEventDragEnd(e){const d=drag.value;drag.value=null;setDragCursorClass('');window.removeEventListener('pointermove',onEventDragMove);window.removeEventListener('pointerup',onEventDragEnd);window.removeEventListener('pointercancel',onEventDragEnd);if(!d||e.type==='pointercancel')return;if(d.moved){suppressClickUntil=Date.now()+300;const patch={date:d.endDate,start:d.endStart,end:d.endEnd};if(patch.date===d.event.date&&patch.start===d.event.start&&patch.end===d.event.end)return;const lid=d.event.id?taskIdByEventId.value[d.event.id]:'';const linkedTask=isLinkedTaskEvent(d.event,lid)?findTaskForEvent(d.event,project.projectTasks,lid):null;const baseEvent=linkedTask?buildLinkedTaskEventView(d.event,linkedTask,project.members):d.event;const prevSnapshot={...baseEvent};const nextEvent=d.mode==='move'?moveEvent(baseEvent,patch.date,patch.start):{...baseEvent,...patch,endDate:patch.date,timeZone:preferredTimeZone()};const dragConflict=detectMemberScheduleConflicts({candidate:{date:nextEvent.date,start:nextEvent.start,end:nextEvent.end,title:baseEvent.title,owner:baseEvent.owner||currentUserName.value,assigneeId:baseEvent.assigneeId||'',sourceTaskId:linkedTask?String(linkedTask.id):'',officialDeadline:linkedTask?.due||''},projectEvents:activeProjectEvents.value,tasks:project.projectTasks,members:project.members,availabilityRows:availabilityStore.forProject(project.selected),excludeEventId:baseEvent.id||''});let saved;try{saved=await calendar.save(nextEvent)}catch(cause){project.notify(cause.message);return}pushUndoEntry({kind:'update',label:prevSnapshot.title,eventId:saved?.id||nextEvent.id,previous:prevSnapshot});await syncLinkedTaskAfterScheduleEdit(saved||nextEvent);selected.value=nextEvent.date;if(dragConflict.hasConflict){project.notify(`Moved session with schedule conflict: ${dragConflict.conflicts[0].message}`)}else{project.notify(`Moved “${nextEvent.title}” to ${nextEvent.start}–${nextEvent.end}. Press Ctrl+Z to undo.`)}}}
async function openEvent(event=null,date=selected.value,hour=9,endTime=null){event=event?.sourceEvent||event;error.value='';allowConflictOverride.value=false;if(event){const lid=event.id?taskIdByEventId.value[event.id]:'';const liveEvent=calendar.events.find(e=>e.id===event.id)||event;const task=isLinkedTaskEvent(liveEvent,lid)?findTaskForEvent(liveEvent,project.projectTasks,lid):null;draft.value=task?buildLinkedTaskEventView(liveEvent,task,project.members):(isLinkedTaskEvent(liveEvent,lid)?{...liveEvent,kind:'team-tasks'}:{...liveEvent});if(draft.value.kind==='team-tasks'){const assignee=task?assigneeForTask(task):assigneeForEvent(draft.value);draft.value.color=memberBlockColor(assignee)}}else{draft.value={id:null,project:project.selected,title:'',date,start:typeof hour==='string'?hour:String(hour).padStart(2,'0')+':00',end:endTime||fmt(Math.min((typeof hour==='string'?minutes(hour):Number(hour)*60)+60,1439)),kind:eventMode.value==='propose'?'team':'personal',location:'',note:'',color:''}}syncAttendees(draft.value.kind);attendees.value=draft.value.id&&draft.value.kind==='team'&&attendees.value.length?attendees.value:(draft.value.kind==='team'?project.members.map(m=>m.name):[]);await nextTick();dialog.value.showModal()}
async function save(){if(eventMode.value==='propose'&&!draft.value.id){await meetingsProposalSave();return}error.value=eventError(draft.value);if(error.value)return;const wasExisting=Boolean(draft.value.id);const prevExisting=wasExisting?calendar.events.find(e=>e.id===draft.value.id):null;const prevSnapshot=prevExisting?{...prevExisting}:null;const normalizedDate=normalizeDateInput(draft.value.date);if(!normalizedDate){error.value='Choose a valid date (DD/MM/YYYY or YYYY-MM-DD).';return}draft.value.date=normalizedDate;const hardConflicts=draftScheduleConflict.value.conflicts.filter(c=>c.severity==='error');if(hardConflicts.length&&!allowConflictOverride.value){error.value=`Schedule conflict: ${hardConflicts[0].message} Adjust the time or tick "Save anyway" to override.`;return}const linkedTask=draftLinkedTask.value;const assignee=linkedTask?resolveTaskAssignee(linkedTask,project.members):(draft.value.kind==='team-tasks'?assigneeForEvent(draft.value):null);const toSave={...draft.value,project:project.selected,createdBy:draft.value.createdBy||currentUserName.value,createdById:draft.value.createdById||draft.value.created_by||auth.user?.id||'',endDate:normalizeDateInput(draft.value.endDate)||normalizedDate,timeZone:preferredTimeZone(),...(draft.value.kind==='personal'&&!draft.value.owner?{owner:currentUserName.value}:{}),...(linkedTask?{kind:'team-tasks',sourceTaskId:String(linkedTask.id),owner:assignee.name,assigneeId:assignee.id,note:syncTaskNoteAssignee(draft.value.note||'',assignee.name)}:{})};if(!toSave.status||toSave.status==='pending'&&toSave.kind!=='team')toSave.status='confirmed';if(toSave.kind==='team'){toSave.attendees=[...attendees.value];delete toSave.attendeeResponses;toSave.status='confirmed'}else delete toSave.attendeeResponses;let saved;try{saved=await calendar.save(toSave)}catch(cause){error.value=cause.message;return}if(prevSnapshot){pushUndoEntry({kind:'update',label:prevSnapshot.title,eventId:saved?.id||prevSnapshot.id,previous:prevSnapshot})}if(toSave.kind==='team-tasks'&&assignee){calendar.setMemberColor(project.selected,assignee,draft.value.color||'')}await syncLinkedTaskAfterScheduleEdit(saved||toSave,{allowTitleSync:true});draft.value={...(saved||toSave)};allowConflictOverride.value=false;scheduleView.value='events';selected.value=draft.value.date;dialog.value.close();await nextTick();if(draft.value.kind==='team'&&!wasExisting){const who=attendees.value.join(', ');project.pushNotification(`Meeting scheduled: '${draft.value.title}' on ${label(draft.value.date,{month:'short',day:'numeric'})}, ${draft.value.start}–${draft.value.end} — ${attendees.value.length} member(s): ${who}.`);project.notify(`Meeting scheduled — added directly to ${attendees.value.length} member(s)’ schedule(s).`)}else if(draft.value.kind==='team'){project.pushNotification(`Meeting updated: '${draft.value.title}' on ${label(draft.value.date,{month:'short',day:'numeric'})}, ${draft.value.start}–${draft.value.end}.`);project.notify('Meeting updated for all selected members.')}else project.notify(wasExisting?'Event updated.':'Event added.')}
async function meetingsProposalSave(){if(!draft.value.title.trim()){error.value='Give the meeting a title.';return}if(draft.value.end<=draft.value.start){error.value='The end time must be after the start time.';return}
 const meetingDate=normalizeDateInput(draft.value.date)
 if(!meetingDate){error.value='Choose a valid date (DD/MM/YYYY or YYYY-MM-DD).';return}
 draft.value.date=meetingDate
 project.pushNotification(`You scheduled '${draft.value.title}' for ${label(meetingDate,{month:'short',day:'numeric'})}, ${draft.value.start}–${draft.value.end} — ${attendees.value.length} member(s): ${attendees.value.join(', ')}.`)
 const meeting=await meetings.propose({project:project.selected,title:draft.value.title.trim(),date:meetingDate,start:draft.value.start,end:draft.value.end,attendees:[...attendees.value],organizerName:currentUserName.value});
 if(!meeting){error.value='Could not save the meeting. Please try again.';return}
 // Direct scheduling: immediately create the shared calendar event for the
 // selected members — active (confirmed), no proposal/pending step.
 await calendar.save({id:'meeting-'+meeting.id,project:project.selected,title:draft.value.title.trim(),date:meetingDate,start:draft.value.start,end:draft.value.end,kind:'team',location:draft.value.location||'',note:draft.value.note||'',status:'confirmed',createdBy:currentUserName.value,meetingId:meeting.id,attendees:[...attendees.value]});
 meetings.pendingMarkers.push({meetingId:meeting.id,eventId:'meeting-'+meeting.id});
 scheduleView.value='events';selected.value=meetingDate;dialog.value.close();project.notify(`Meeting scheduled — added directly to ${attendees.value.length} member(s)' schedule(s).`)
}
const meetingsProposal=ref(null)
// Starts/Ends time row inside the event dialog: scrolled into view + pulsed
// after the user picks an AI-suggested slot in the Propose meeting modal.
const timeRowRef=ref(null)
const timeRowPulsing=ref(false)
let pulseTimer=null
async function onSlotApplied(){
 await nextTick()
 timeRowRef.value?.scrollIntoView({behavior:'smooth',block:'center'})
 timeRowPulsing.value=true
 clearTimeout(pulseTimer)
 pulseTimer=setTimeout(()=>{timeRowPulsing.value=false},900)
}
onUnmounted(()=>{clearTimeout(pulseTimer);setDragCursorClass('');window.removeEventListener('keydown',onScheduleKeydown);window.removeEventListener('resize',syncResponsiveMode);weekResizeObserver?.disconnect();weekResizeObserver=null})
onDeactivated(()=>{setDragCursorClass('');window.removeEventListener('keydown',onScheduleKeydown)})
async function remove(){const prevExisting=calendar.events.find(e=>e.id===draft.value.id);if(prevExisting){pushUndoEntry({kind:'restore',label:prevExisting.title,previous:{...prevExisting,id:null}})}calendar.remove(draft.value.id);if(draftLinkedTask.value)await recalculateLinkedTaskPlan(draftLinkedTask.value);dialog.value.close();project.notify('Event removed from schedule. Press Ctrl+Z to undo.')}
function syncRouteQueryFocus(){if(typeof route.query.date==='string'&&isDateOnly(route.query.date))selected.value=route.query.date;if(route.query.event){const linked=calendar.events.find(e=>e.id===route.query.event&&e.project===project.selected);if(linked)openEvent(linked)}
 // Task Distribution "View in Schedule" deep-link: make sure the Team tasks
 // filter is on and land on the week containing the task's first session.
 if(typeof route.query.taskSession==='string'&&route.query.taskSession){
  if(!filters.value.includes('team-tasks'))filters.value.push('team-tasks')
  const taskId=String(route.query.taskSession)
  const sessions=calendar.events.filter((e)=>e.project===project.selected&&String(e.sourceTaskId||'')===taskId&&isDateOnly(e.date)).map((e)=>e.date).sort()
  if(sessions.length)selected.value=sessions[0]
 }}
onMounted(()=>{window.addEventListener('keydown',onScheduleKeydown);window.addEventListener('resize',syncResponsiveMode);syncRouteQueryFocus();nextTick(()=>{measureDayColWidth();if(typeof ResizeObserver!=='undefined'&&weekBodyRef.value){weekResizeObserver=new ResizeObserver(measureDayColWidth);weekResizeObserver.observe(weekBodyRef.value)}})})
onActivated(()=>{window.addEventListener('keydown',onScheduleKeydown);syncRouteQueryFocus();nextTick(measureDayColWidth)})
watch([mode,timeframe],()=>nextTick(measureDayColWidth))
watch(()=>draft.value.kind,(kind)=>{if(!draft.value.id&&eventMode.value!=='propose')eventMode.value=kind==='team'?'propose':'event';if(!draft.value.id)syncAttendees(kind)})
function meetingProposed(meeting){selected.value=meeting.date;dialog.value.close()}
function pickDay(day){selected.value=day;if(mode.value==='Month')mode.value='Day'}
const viewOptions=[{value:'Day',label:'Day'},{value:'3 Days',label:'3 Days'},{value:'Week',label:'Week'},{value:'Month',label:'Month'}]
</script>
<template>
 <div class="page-heading calendar-heading"><div><p class="eyebrow">MAKE ROOM FOR GOOD WORK</p><h1>Schedule</h1><p>A little structure. Space for everything else.</p></div><div class="schedule-actions"><button v-if="undoStack.length" type="button" class="button secondary" :disabled="undoBusy" title="Undo last schedule change (Ctrl+Z)" @click="undoLastScheduleChange"><Icon name="RotateCcw" :size="15"/>Undo</button><button class="button secondary" @click="drawer='availability'"><Icon name="Clock" :size="15"/>My Availability</button><button class="button primary" @click="openEvent()"><Icon name="Plus" :size="17"/>Schedule</button></div></div>
 <section class="calendar-shell">
  <aside class="calendar-sidebar" aria-label="Calendar navigation"><div class="mini-heading"><strong>{{monthTitle}}</strong><span><button class="icon-button" aria-label="Previous month" @click="monthNavigate(-1)">‹</button><button class="icon-button" aria-label="Next month" @click="monthNavigate(1)">›</button></span></div><div class="mini-month"><span v-for="day in weekdays">{{day[0]}}</span><button v-for="day in monthDays" :key="day" :class="{picked:day===selected,other:day.slice(0,7)!==selected.slice(0,7),today:day===project.today}" :aria-label="label(day,{weekday:'long',month:'long',day:'numeric',year:'numeric'})" :aria-pressed="day===selected" @click="selected=day">{{Number(day.slice(-2))}}</button></div>
  <div class="calendar-filter-title">MY CALENDARS</div>
  <label v-for="category in categories.filter(c=>c.id!=='team-tasks')" :key="category.id" class="calendar-filter"><input type="checkbox" v-model="filters" :value="category.id" :class="category.id"><span>{{category.label}}</span></label>
  <!-- Team tasks: expandable parent filter with per-member display toggles -->
  <div class="calendar-filter team-tasks-row" :class="{'is-open':taskMembersExpanded}">
   <label class="calendar-filter-main"><input type="checkbox" :class="'team-tasks'" :checked="taskMembersCheckState!=='none'" :indeterminate="taskMembersCheckState==='some'" :aria-label="`Team tasks — ${selectedTaskMembersCount}/${taskMembers.length} members shown`" @change="toggleTeamTasksCategory"><span class="team-tasks-toggle" @click.stop.prevent="toggleTaskMembersExpanded">
    <span>Team tasks<em v-if="taskMembers.length" class="member-count-pill">{{selectedTaskMembersCount}}/{{taskMembers.length}}</em></span>
    <Icon name="ChevronDown" :size="13" class="chevron"/>
   </span></label>
  </div>
  <div v-show="taskMembersExpanded" class="task-member-list">
   <button v-for="m in taskMembers" :key="m.id||m.name" type="button" class="task-member-row" :class="{selected:selectedTaskMemberIds.has(taskMemberId(m))}" :aria-pressed="selectedTaskMemberIds.has(taskMemberId(m))" :title="`${selectedTaskMemberIds.has(taskMemberId(m))?'Hide':'Show'} ${m.name}'s work sessions`" @click="toggleTaskMember(m)">
    <span class="task-member-check" :class="{on:selectedTaskMemberIds.has(taskMemberId(m))}"><Icon v-if="selectedTaskMemberIds.has(taskMemberId(m))" name="Check" :size="11"/></span>
    <span class="avatar" :style="{background:m.color}">{{m.initials}}</span>
    <span class="task-member-name">{{m.name}}<em v-if="isTaskMemberMe(m)" class="me-badge">(Me)</em></span>
    <i class="task-member-swatch" :style="{background:memberBlockColor(m),borderColor:blockBorderColor(memberBlockColor(m))}" :aria-hidden="true"></i>
   </button>
   <div class="task-member-actions">
    <button type="button" @click="toggleAllTaskMembers">Select all</button>
    <button type="button" @click="selectOnlyMe">Only me</button>
    <button type="button" @click="clearTaskMemberSelection">Clear</button>
   </div>
  </div>
  <template v-if="scheduleView==='team'">
  <div class="calendar-filter-title">TEAM MEMBERS</div>
  <label v-for="member in project.members" :key="member.id||member.name" class="calendar-filter">
    <input type="checkbox" :checked="!memberFilter.includes(member.id||member.name)" @change="toggleMemberFilter(member)"><span class="avatar" :style="{background:member.color}">{{member.initials}}</span><span>{{member.name}}</span>
  </label>
  <div class="calendar-filter-title">AVAILABILITY LEGEND</div>
  <div class="avail-legend">
    <div><span class="legend-chip legend-all"></span>All Free</div>
    <div><span class="legend-chip legend-partial"></span>Partial</div>
    <div><span class="legend-chip legend-none"></span>Unavailable</div>
  </div>
  </template>
  <div class="day-agenda"><div class="day-agenda-head"><div class="day-agenda-title"><h3>{{label(selected,{weekday:'short',month:'short',day:'numeric'})}}</h3><span class="agenda-count-pill" :aria-label="`${agenda.length} ${agenda.length===1?'event':'events'}`">{{agenda.length}}</span></div><button type="button" class="icon-button agenda-expand-btn" title="Expand daily agenda" aria-label="Expand daily agenda" @click="openExpandedAgenda"><Icon name="Maximize2" :size="14"/></button></div><button v-for="event in agenda" :key="event.id" class="agenda-item" :class="event.kind" @click="openEvent(event)"><strong>{{event.title}}<em v-if="sessionInfoForEvent(event)?.sessionLabel" class="session-badge agenda-session-badge">{{sessionInfoForEvent(event).sessionLabel}}</em></strong><span v-if="event.kind==='team-tasks'" class="member-pill team-task-badge" :style="{background:assigneeForEvent(event).color}" :title="`Assigned to ${assigneeForEvent(event).name}`">{{assigneeForEvent(event).initials}}</span><span v-else-if="event.kind==='team'" class="member-pill attendees-pill" :title="`${eventAttendeeLabel(event)} team members invited`">{{eventAttendeeLabel(event)}}</span><span v-else-if="event.kind==='personal'" class="member-pill" :style="{background:memberForEvent(event).color}" :title="memberForEvent(event).name">{{memberForEvent(event).initials}}</span><em v-if="event.status==='pending'" class="pending-badge">Pending</em><span class="agenda-time-row">{{event.sourceEvent?.start||event.start}} – {{event.sourceEvent?.end||event.end}}<template v-if="agendaDurationLabel(event)"> · {{agendaDurationLabel(event)}}</template><em v-if="timeframe==='day'&&eventOutsideRangeTag(event,gridStart*60,gridEndHour*60)" class="agenda-outside-badge">{{eventOutsideRangeTag(event,gridStart*60,gridEndHour*60)}}</em></span><small v-if="event.status==='pending'" class="pending-badge">Pending — respond below</small></button><p v-if="!agenda.length">A little breathing room.<br>No events for this day.</p></div><p class="calendar-demo">{{ auth.isSignedIn ? 'Shared calendar' : 'Local calendar' }} · {{ tzSummary }}<br>{{ auth.isSignedIn ? 'Synced with your team workspace.' : 'Saved in this browser.' }}</p></aside>
  <div class="calendar-main schedule-view"><header class="calendar-toolbar"><div class="toolbar-group toolbar-left"><button class="button secondary today-button" @click="selected=project.today">Today</button><button class="icon-button" aria-label="Previous period" @click="navigate(-1)">‹</button><button class="icon-button" aria-label="Next period" @click="navigate(1)">›</button><h2>{{rangeTitle}}</h2></div><div class="toolbar-group toolbar-right"><div class="view-switcher" role="tablist"><button type="button" :class="{active:scheduleView==='events'}" @click="scheduleView='events'"><Icon name="Calendar" :size="16"/>Events</button><button type="button" :class="{active:scheduleView==='team'}" @click="scheduleView='team'"><Icon name="Users" :size="16"/>Team availability</button></div><div v-show="mode!=='Month'" class="timeframe-switcher" role="tablist" aria-label="Timeframe"><button type="button" :class="{active:timeframe==='day'}" @click="setTimeframe('day')" title="7 AM – 9 PM"><Icon name="Sun" :size="15"/>Daytime</button><button type="button" :class="{active:timeframe==='full'}" @click="setTimeframe('full')" title="12 AM – 12 AM"><Icon name="Moon" :size="15"/>Full 24h</button></div><div class="calendar-view"><AppSelect :model-value="mode" :options="viewOptions" aria-label="Calendar view" compact @update:model-value="onModeChange" /></div></div></header>
  <div class="calendar-mobile-bar" aria-label="Compact date and calendar filters"><input type="date" v-model="selected" class="mobile-date-input" aria-label="Jump to date" /><div class="mobile-filter-pills"><label v-for="category in categories" :key="'m-'+category.id" class="mobile-filter-chip" :class="{active:filters.includes(category.id)}"><input type="checkbox" v-model="filters" :value="category.id" :class="category.id"><span>{{category.label}}</span></label></div><button type="button" class="button secondary mobile-agenda-btn" @click="openExpandedAgenda"><Icon name="List" :size="14"/>Agenda ({{agenda.length}})</button></div>
  <template v-if="mode!=='Month'">
  <div v-if="hasBeforeOutsideEvents" class="outside-hours-bar outside-hours-top" :style="{'--days':days.length}" aria-label="Earlier events outside daytime range"><span class="outside-hours-gutter">Early</span><div v-for="day in days" :key="'before-'+day" class="outside-hours-cell"><button v-if="dayRangeData[day]?.extendsBefore?.length" type="button" class="outside-hours-pill" :aria-label="`${formatOutsideHoursLabel(dayRangeData[day].before.length,dayRangeData[day].extendsBefore.length,'before')} on ${day}. Switch to Full 24h view`" @click="revealOutsideHours(day,'before')">{{formatOutsideHoursLabel(dayRangeData[day].before.length,dayRangeData[day].extendsBefore.length,'before')}}</button></div></div>
  <div class="calendar-scroll" ref="calendarScrollRef"><div class="time-calendar" :class="{'single-day':mode==='Day','multi-day':mode==='3 Days'}"><div class="week-header" :style="{'--days':days.length}"><span class="time-zone" :title="clock.timeZone">{{clock.timeZone.split('/').pop().replaceAll('_',' ')}}</span><button v-for="day in days" :key="day" :class="{current:day===project.today}" @click="selected=day;onModeChange('Day')"><span>{{label(day,{weekday:'short'})}}</span><strong>{{Number(day.slice(-2))}}</strong></button></div><div class="week-body" ref="weekBodyRef" :style="{'--days':days.length}"><div class="time-labels"><span v-for="hour in gridHours">{{hour===0?'12 AM':hour===12?'12 PM':hour>12?(hour-12)+' PM':hour+' AM'}}</span></div><div class="calendar-day" v-for="day in days" :key="day"><div v-if="day===clock.date && daysIncludeToday && minutes(clock.time)>=gridStart*60 && minutes(clock.time)<gridEndHour*60" class="now-indicator" :style="{top:gridTop(minutes(clock.time))+'px'}" :aria-label="'Current time '+clock.time"></div><div v-for="hour in gridHours" :key="'g'+hour" class="half-hour-guide" :style="{top:(hour-gridStart)*GRID_ROW+32+'px'}"></div><template v-if="scheduleView==='team'"><button v-for="block in teamBlocksByDay[day]" :key="day+'-'+block.startHour" class="team-block" :class="[teamSlotClass(block),{'compact-block':blockCompact(block)},{'mid-block':blockMid(block)}]" :style="blockStyle(block)" :aria-label="teamSlotLabel(block)" @click="openTeamSlot(block,day)"><strong class="team-block-title">{{ block.members.length }}/{{ project.members.length||1 }} Free<template v-if="!block.members.length"> · Unavailable</template></strong><span class="team-block-time" :class="{'inline-time':blockMid(block)}">{{ fmtRange(block) }}</span><span class="team-slot-initials" v-if="!blockCompact(block)"><i v-for="m in block.members" :key="m.id||m.name">{{ m.initials }}</i></span></button></template><template v-else><button v-for="hour in gridHours" class="time-slot" :aria-label="`Create event on ${day} at ${hour}:00`" @click="openEvent(null,day,hour)"><span class="slot-plus">+</span></button></template><template v-if="scheduleView==='events'"><button v-for="event in placed(day)" :key="event.id" class="calendar-event" :class="[event.kind,{compact:(event.visibleEndMin-event.visibleStartMin)<=35,'clipped-top':event.clippedTop,'clipped-bottom':event.clippedBottom},{pending:event.status==='pending',past:isPastEvent(event,clock.instant)},{'dragging':drag&&drag.event===(event.sourceEvent||event)&&drag.moved}]" :title="`${isPastEvent(event,clock.instant)?'Past · ':''}${event.title} · ${event.originalStart||event.start}–${event.originalEnd||event.end}${agendaDurationLabel(event)?' ('+agendaDurationLabel(event)+')':''}${event.kind==='personal'?' · '+memberForEvent(event).name:event.kind==='team'?' · '+eventAttendeeLabel(event)+' members':' · '+assigneeForEvent(event).name}`" :style="eventStyle(event)" :aria-label="`${event.title}, ${event.date}, ${event.originalStart||event.start} to ${event.originalEnd||event.end}. Edit event`" @pointerdown="startEventDrag(event,'move',$event)" @click="e=>{if(Date.now()<suppressClickUntil)return;openEvent(event)}"><span v-if="event.clippedTop" class="event-continue-tag top" aria-hidden="true">↑ {{event.originalStart}}</span><strong>{{event.title}}</strong><span class="event-meta-row">{{event.originalStart||event.start}} – {{event.originalEnd||event.end}}<em v-if="sessionInfoForEvent(event)?.sessionLabel && (event.visibleEndMin-event.visibleStartMin)>=45" class="session-badge" :title="`${sessionInfoForEvent(event).sessionLabel} (${formatHoursCompact(sessionInfoForEvent(event).durationHours)})`">{{sessionInfoForEvent(event).sessionLabel}}</em></span><span v-if="event.kind==='team'" class="member-pill event-owner-badge attendees-pill" :title="`${eventAttendeeLabel(event)} team members invited`">{{eventAttendeeLabel(event)}}</span><span v-else-if="event.kind==='team-tasks'" class="member-pill event-owner-badge team-task-badge" :style="{background:assigneeForEvent(event).color}" :title="`Assigned to ${assigneeForEvent(event).name}`">{{assigneeForEvent(event).initials}}</span><span v-else class="member-pill event-owner-badge" :style="{background:memberForEvent(event).color}" :title="memberForEvent(event).name">{{memberForEvent(event).initials}}</span><small v-if="(event.visibleEndMin-event.visibleStartMin)>=60 && event.location && !event.clippedBottom">{{event.location}}</small><span v-if="event.clippedBottom" class="event-continue-tag bottom" aria-hidden="true">↓ {{event.originalEnd}}</span><i v-if="!event.clippedBottom" class="resize-handle" aria-hidden="true" @pointerdown.stop="startEventDrag(event,'resize',$event)" @click.stop></i></button><button v-for="badge in overflowBadgesFor(day)" :key="badge.id" type="button" class="overlap-more-pill" :style="overflowBadgeStyle(badge)" :aria-label="`${badge.label} overlapping events on ${day}. View all ${badge.allEvents.length} events`" @click.stop="openOverlapPopover(badge)">{{badge.label}}</button></template><div v-if="drag&&drag.moved&&day===drag.endDate" class="drag-ghost" :class="drag.event.kind" :style="dragGhostStyle(drag)"><strong>{{drag.event.title}}</strong><span>{{drag.endStart}} – {{drag.endEnd}}</span></div></div></div></div></div>
  <div v-if="hasAfterOutsideEvents" class="outside-hours-bar outside-hours-bottom" :style="{'--days':days.length}" aria-label="Evening events outside daytime range"><span class="outside-hours-gutter">Evening</span><div v-for="day in days" :key="'after-'+day" class="outside-hours-cell"><button v-if="dayRangeData[day]?.extendsAfter?.length" type="button" class="outside-hours-pill" :aria-label="`${formatOutsideHoursLabel(dayRangeData[day].after.length,dayRangeData[day].extendsAfter.length,'after')} on ${day}. Switch to Full 24h view`" @click="revealOutsideHours(day,'after')">{{formatOutsideHoursLabel(dayRangeData[day].after.length,dayRangeData[day].extendsAfter.length,'after')}}</button></div></div>
  </template>
  <div v-else class="month-calendar-wrap"><div class="month-calendar"><div class="month-weekday" v-for="day in weekdays">{{day}}</div><div v-for="day in monthDays" :key="day" class="month-cell" :class="{outside:day.slice(0,7)!==selected.slice(0,7)}"><button class="month-date" :class="{current:day===project.today}" :aria-label="`View ${day}`" @click="pickDay(day)">{{Number(day.slice(-2))}}</button><button v-for="event in dayEvents(day).slice(0,3)" :key="event.id" class="month-event" :class="event.kind" @click="openEvent(event)">{{event.start}} {{event.title}}</button><button v-if="dayEvents(day).length>3" class="more-events" @click="pickDay(day)">+{{dayEvents(day).length-3}} more</button><button class="month-add" :aria-label="`Create event on ${day}`" @click="openEvent(null,day)">+</button></div></div></div>
 </div></section>
 <p class="calendar-footnote">Click a time to create an event, or an existing event to edit it. {{ auth.isSignedIn ? 'Events sync across your team workspace; external calendar sync is not connected.' : 'Events are saved in this browser; external calendar sync is not connected.' }}</p>
<AvailabilityDrawer :open="drawer" :selected="selected" @close="drawer=null" @open="drawer=$event" @availability-changed="scheduleView='team'" />
 <dialog ref="slotDialog" class="event-dialog slot-details-dialog" @click="e=>{if(e.target===slotDialog)closeSlotDetails()}"><form @submit.prevent="proposeFromSlot"><header><div class="event-dialog-title"><div><p class="eyebrow">TEAM AVAILABILITY</p><h2>{{slotDetails?label(slotDetails.day,{weekday:'short',month:'short',day:'numeric'}):''}} · {{slotDetails?slotDetails.start+' – '+slotDetails.end:''}}</h2></div><button type="button" class="icon-button" aria-label="Close slot details" @click="closeSlotDetails"><Icon name="X"/></button></div></header><span class="slot-badge" :class="slotFree().length===0?'none':slotFree().length===project.members.length?'all':'some'">{{slotBadge()}}</span>
 <div class="slot-members-section"><h3>Available members</h3><div v-if="slotFree().length" class="slot-member-list"><div v-for="m in slotFree()" :key="'f'+(m.id||m.name)" class="slot-member"><span class="avatar" :style="{background:m.color}">{{m.initials}}</span><span>{{m.name}}</span></div></div><p v-else class="slot-empty">Nobody is free in this window.</p></div>
 <div class="slot-members-section"><h3>Busy / unavailable</h3><div v-if="slotBusy().length" class="slot-member-list"><div v-for="m in slotBusy()" :key="'b'+(m.id||m.name)" class="slot-member"><span class="avatar" :style="{background:m.color}">{{m.initials}}</span><div class="slot-member-status"><span>{{m.name}}</span><small>{{busyReason(m)}}</small></div></div></div><p v-else class="slot-empty">Everyone is free — no conflicts.</p></div>
 <footer><button type="button" class="button secondary" @click="closeSlotDetails">Close</button><button class="button primary" :disabled="!slotFree().length">{{slotFree().length?'Create meeting':'Unavailable'}}</button></footer></form></dialog>
 <dialog ref="overlapDialog" class="event-dialog overlap-popover-dialog" @click="e=>{if(e.target===overlapDialog)closeOverlapPopover()}"><div class="event-dialog-form overlap-dialog-body"><header class="event-dialog-header"><div class="event-dialog-title"><div><p class="eyebrow">OVERLAPPING EVENTS</p><h2>{{activeOverlap?label(activeOverlap.date,{weekday:'short',month:'short',day:'numeric'}):''}} · {{activeOverlap?.allEvents?.length||0}} events</h2></div><button type="button" class="icon-button" aria-label="Close overlapping events" @click="closeOverlapPopover"><Icon name="X"/></button></div></header><div v-if="activeOverlap" class="overlap-event-list"><button v-for="ev in activeOverlap.allEvents" :key="ev.id" type="button" class="overlap-event-row" :class="ev.kind" @click="selectOverlapEvent(ev)"><span class="overlap-color-dot" :style="{background:blockColor(ev)}"></span><div class="overlap-event-copy"><strong>{{ev.title}}<em v-if="sessionInfoForEvent(ev)?.sessionLabel" class="session-badge agenda-session-badge">{{sessionInfoForEvent(ev).sessionLabel}}</em></strong><span class="overlap-event-meta">{{ev.originalStart||ev.start}} – {{ev.originalEnd||ev.end}}<template v-if="agendaDurationLabel(ev)"> · {{agendaDurationLabel(ev)}}</template> · {{categoryLabelForEvent(ev)}}</span></div><span v-if="ev.kind==='team'" class="member-pill attendees-pill">{{eventAttendeeLabel(ev)}}</span><span v-else-if="ev.kind==='team-tasks'" class="member-pill team-task-badge" :style="{background:assigneeForEvent(ev).color}" :title="assigneeForEvent(ev).name">{{assigneeForEvent(ev).initials}}</span><span v-else class="member-pill" :style="{background:memberForEvent(ev).color}" :title="memberForEvent(ev).name">{{memberForEvent(ev).initials}}</span></button></div><footer class="event-dialog-footer"><span class="event-timezone">Click any event to edit details</span><div class="event-footer-actions"><button type="button" class="button secondary" @click="closeOverlapPopover">Close</button></div></footer></div></dialog>
 <dialog ref="agendaDialog" class="event-dialog agenda-expanded-dialog" @click="e=>{if(e.target===agendaDialog)closeExpandedAgenda()}"><div class="event-dialog-form agenda-expanded-body"><header class="event-dialog-header"><div class="event-dialog-title"><div><p class="eyebrow">DAILY AGENDA · {{agenda.length}} {{agenda.length===1?'EVENT':'EVENTS'}}</p><div class="agenda-modal-date-nav"><button type="button" class="icon-button" aria-label="Previous day" @click="selected=shiftDay(selected,-1)">‹</button><h2>{{label(selected,{weekday:'long',month:'short',day:'numeric',year:'numeric'})}}</h2><button type="button" class="icon-button" aria-label="Next day" @click="selected=shiftDay(selected,1)">›</button></div></div><button type="button" class="icon-button" aria-label="Close daily agenda" @click="closeExpandedAgenda"><Icon name="X"/></button></div></header><div v-if="agenda.length" class="expanded-agenda-list"><button v-for="ev in agenda" :key="ev.id" type="button" class="expanded-agenda-card" :class="ev.kind" @click="selectAgendaEvent(ev)"><div class="expanded-agenda-time"><strong>{{ev.sourceEvent?.start||ev.start}}</strong><span>{{ev.sourceEvent?.end||ev.end}}</span><small v-if="agendaDurationLabel(ev)">{{agendaDurationLabel(ev)}}</small></div><div class="expanded-agenda-main"><div class="expanded-agenda-title-row"><strong>{{ev.title}}</strong><em v-if="sessionInfoForEvent(ev)?.sessionLabel" class="session-badge">{{sessionInfoForEvent(ev).sessionLabel}}</em><em v-if="timeframe==='day'&&eventOutsideRangeTag(ev,gridStart*60,gridEndHour*60)" class="agenda-outside-badge">{{eventOutsideRangeTag(ev,gridStart*60,gridEndHour*60)}}</em></div><div class="expanded-agenda-meta"><span class="expanded-agenda-category">{{categoryLabelForEvent(ev)}}</span><span v-if="statusLabelForEvent(ev)" class="expanded-agenda-status">{{statusLabelForEvent(ev)}}</span><span class="expanded-agenda-person"><span v-if="ev.kind==='team'" class="member-pill attendees-pill">{{eventAttendeeLabel(ev)}}</span><span v-else-if="ev.kind==='team-tasks'" class="member-pill team-task-badge" :style="{background:assigneeForEvent(ev).color}">{{assigneeForEvent(ev).initials}}</span><span v-else class="member-pill" :style="{background:memberForEvent(ev).color}">{{memberForEvent(ev).initials}}</span><span>{{ev.kind==='team'?'All team members':ev.kind==='team-tasks'?assigneeForEvent(ev).name:memberForEvent(ev).name}}</span></span></div></div></button></div><p v-else class="slot-empty">No scheduled events for {{label(selected,{weekday:'short',month:'short',day:'numeric'})}} under your active calendar filters.</p><footer class="event-dialog-footer"><span class="event-timezone">{{timeframe==='day'?'Showing all day events including early & evening hours':'Full 24h view'}}</span><div class="event-footer-actions"><button type="button" class="button secondary" @click="closeExpandedAgenda">Close</button><button type="button" class="button primary" @click="closeExpandedAgenda();openEvent(null,selected)">+ Schedule</button></div></footer></div></dialog>
 <dialog ref="dialog" class="event-dialog" @click="e=>{if(e.target===dialog)dialog.close()}"><form class="event-dialog-form" @submit.prevent="save"><header class="event-dialog-header"><div class="event-dialog-title"><div><p class="eyebrow">{{eventMode==='propose'&&!draft.id?'COORDINATE YOUR TEAM':'A MOMENT ON YOUR CALENDAR'}}</p><h2>{{draft.id?'Edit event':eventMode==='propose'?'Propose meeting':'Create event'}}</h2></div><button type="button" class="icon-button" aria-label="Close event editor" @click="dialog.close()"><Icon name="X"/></button></div></header><div v-if="!draft.id" class="event-mode-toggle" role="tablist"><button type="button" :class="{active:eventMode==='event'}" @click="eventMode='event';draft.kind='personal'"><Icon name="CalendarDays" :size="14"/>Schedule event</button><button type="button" :class="{active:eventMode==='propose'}" @click="eventMode='propose';draft.kind='team'"><Icon name="Users" :size="14"/>Propose meeting</button></div><label class="event-field"><span class="event-field-label">Event title</span><input v-model="draft.title" :required="!(eventMode==='propose'&&!draft.id)" autofocus maxlength="100" placeholder="What’s happening?"></label><MeetingProposalForm v-if="eventMode==='propose'&&!draft.id" ref="meetingsProposal" :selected="selected" v-model:title="draft.title" v-model:date="draft.date" v-model:start="draft.start" v-model:end="draft.end" @proposed="meetingProposed" @slot-applied="onSlotApplied" />
<div class="event-form-row event-row-date-cal"><label class="event-field"><span class="event-field-label">Date</span><input type="date" :required="!(eventMode==='propose'&&!draft.id)" v-model="draft.date"></label><label class="event-field"><span class="event-field-label">Calendar</span><AppSelect v-model="draft.kind" :options="categorySelectOptions" :disabled="(eventMode==='propose'&&!draft.id)||Boolean(draftLinkedTask)" aria-label="Event calendar" full-width /></label></div><div v-if="draftTaskAssignee" class="event-task-meta" role="note"><div class="event-task-meta-row"><span class="event-task-meta-item"><span class="event-task-meta-label">Assignee</span><span class="event-task-assignee-chip"><span class="member-pill" :style="{background:draftTaskAssignee.color}">{{draftTaskAssignee.initials}}</span><strong>{{draftTaskAssignee.name}}</strong></span></span><span v-if="draftLinkedTask&&draftLinkedTask.due" class="event-task-meta-item event-task-deadline"><span class="event-task-meta-label">Task deadline</span><strong>{{label(draftLinkedTask.due,{month:'short',day:'numeric',year:'numeric'})}}</strong></span><RouterLink v-if="draftLinkedTask" :to="{ path: '/distribution', query: { viewTask: String(draftLinkedTask.id) } }" class="event-task-view-link" @click="dialog.close()">View task details →</RouterLink></div><div v-if="draftSessionSummary" class="event-task-workload-row"><span class="event-task-parent" :title="`Parent task: ${draftSessionSummary.parentTitle}`"><span class="event-task-meta-label">Parent task</span><strong>{{draftSessionSummary.parentTitle}}</strong></span><span class="event-workload-pills"><span class="event-workload-chip session-pill">{{draftSessionSummary.sessionLabel}} · {{formatHoursCompact(draftSessionSummary.durationHours)}}</span><span class="event-workload-chip" :class="{'over-scheduled':draftSessionSummary.overScheduledHours>0,'under-scheduled':draftSessionSummary.unscheduledHours>0}">Scheduled {{formatHoursCompact(draftSessionSummary.scheduledHours)}}<template v-if="draftSessionSummary.estimatedHours!==null"> / {{formatHoursCompact(draftSessionSummary.estimatedHours)}} est.</template><template v-if="draftSessionSummary.overScheduledHours>0"> (+{{formatHoursCompact(draftSessionSummary.overScheduledHours)}})</template><template v-else-if="draftSessionSummary.unscheduledHours>0"> ({{formatHoursCompact(draftSessionSummary.unscheduledHours)}} left)</template></span></span></div></div><div class="event-field block-color-field"><span class="event-field-label">Block color</span><div class="color-picker-row" role="group" aria-label="Block color"><button v-for="c in BLOCK_COLORS" :key="c.hex" type="button" class="color-swatch" :class="{picked:draft.color===c.hex}" :style="{background:c.hex}" :title="c.name" :aria-label="`Block color: ${c.name}`" :aria-pressed="draft.color===c.hex" @click="draft.color=draft.color===c.hex?'':c.hex"></button></div></div><div v-if="isTeamDraft&&(attendees.length||draft.attendeeResponses)" class="attendees-row rsvp-row"><div class="attendees-header"><strong>Attendees &amp; RSVP ({{draft.id&&draft.attendeeResponses?confirmedCount(draft):0}} of {{draft.id&&draft.attendeeResponses?Object.keys(draft.attendeeResponses).length:attendees.length}} confirmed)</strong><span class="attendees-badge">{{draft.id&&draft.attendeeResponses&&confirmedCount(draft)===Object.keys(draft.attendeeResponses).length&&Object.keys(draft.attendeeResponses).length>0?'Confirmed':'Pending confirmation'}}</span></div><div class="attendees-grid"><label v-for="m in project.members.filter(mm=>draft.id&&draft.attendeeResponses?draft.attendeeResponses[mm.name]!==undefined:attendees.includes(mm.name))" :key="m.id||m.name" class="attendee-chip unified" :class="{off:draft.id&&draft.attendeeResponses&&!draft.attendeeResponses[m.name], locked:m.name==='You'}"><span class="attendee-left"><span class="avatar" :style="{background:m.color}">{{m.initials}}</span><span class="attendee-name">{{m.name}}</span></span><span class="attendee-right"><template v-if="draft.id&&draft.attendeeResponses"><em class="rsvp-status" :class="draft.attendeeResponses[m.name]==='confirmed'?'rsvp-yes':'rsvp-wait'">{{draft.attendeeResponses[m.name]==='confirmed'?'Confirmed ✓':'Pending ⏳'}}</em><button v-if="m.name==='You'&&draft.attendeeResponses[m.name]!=='confirmed'" type="button" class="rsvp-confirm-btn" @click="confirmAttendance(draft,m.name)">Confirm attendance</button><button v-if="m.name==='You'&&draft.attendeeResponses[m.name]!=='confirmed'" type="button" class="rsvp-decline-btn" @click="declineAttendance(draft,m.name)">Decline</button><button v-if="!draft.id&&m.name!=='You'" type="button" class="attendee-remove" :aria-label="'Remove ' + m.name" @click.prevent="toggleAttendee(m.name)">×</button></template><template v-else><input type="checkbox" :checked="attendees.includes(m.name)" :disabled="m.name==='You'" @change="toggleAttendee(m.name)"></template></span></label></div></div><div class="event-form-row event-row-time" ref="timeRowRef" :class="{'time-row-pulse':timeRowPulsing}"><label class="event-field"><span class="event-field-label">Starts</span><input type="time" required v-model="draft.start"></label><label class="event-field"><span class="event-field-label">Ends</span><input type="time" required v-model="draft.end"></label></div><label v-if="(draft.endDate && draft.endDate!==draft.date) || draft.end<=draft.start" class="event-field"><span class="event-field-label">End date</span><input type="date" :min="draft.date" v-model="draft.endDate" required></label><label class="event-field"><span class="event-field-label">Location <small>optional</small></span><input v-model="draft.location" maxlength="100" placeholder="A room, a place, a video link"></label><label class="event-field"><span class="event-field-label">Notes <small>optional</small></span><textarea v-model="draft.note" rows="3" maxlength="1000" placeholder="A little context for your team"></textarea></label><div v-if="draftScheduleConflict.hasConflict" class="event-conflict-warning" role="status"><p><strong>Schedule conflict detected:</strong> {{draftScheduleConflict.conflicts[0].message}}</p><label v-if="draftScheduleConflict.conflicts.some(c=>c.severity==='error')" class="conflict-override-check"><input type="checkbox" v-model="allowConflictOverride"><span>Save anyway (override conflict)</span></label></div><p v-if="error" role="alert" class="event-error">{{error}}</p><footer class="event-dialog-footer"><button v-if="draft.id" type="button" class="delete-event" @click="remove">Delete event</button><span v-else class="event-timezone">{{ tzSummary }}</span><div class="event-footer-actions"><button type="button" class="button secondary" @click="dialog.close()">Cancel</button><button class="button primary">{{draft.id?'Save changes':eventMode==='propose'?'Propose meeting':'Create event'}}</button></div></footer></form></dialog>
</template>
