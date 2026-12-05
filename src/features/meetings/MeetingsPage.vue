<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useProjectStore } from '../../stores/project'
import { useCalendarStore } from '../../stores/calendar'
import Icon from '../../components/Icon.vue'
import { dateKey, parseDay, shiftDay, weekStart, minutes, eventError, layoutEvents } from './calendar'
import AvailabilityDrawer from './AvailabilityDrawer.vue'
import { useAvailabilityStore } from '../../stores/availability.js'
import { useMeetingsStore } from '../../stores/meetings.js'
import { useTeamAvailability } from './useTeamAvailability.js'
import { useAuthStore } from '../../stores/auth.js'
import MeetingProposalForm from './MeetingProposalForm.vue'
const project=useProjectStore(),calendar=useCalendarStore(),availabilityStore=useAvailabilityStore(),meetings=useMeetingsStore(),auth=useAuthStore()
const route=useRoute()
const queryDate=typeof route.query.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(route.query.date)&&!Number.isNaN(parseDay(route.query.date).getTime())?route.query.date:project.today
const selected=ref(queryDate),mode=ref('Week'),filters=ref(['team','focus','deadline']),dialog=ref(null),error=ref(''),drawer=ref(null),eventMode=ref('event'),scheduleView=ref('events')
const draft=ref({}),categories=[{id:'team',label:'Team meetings'},{id:'personal',label:'Personal'},{id:'focus',label:'Focus time'},{id:'deadline',label:'Milestones'}]
const hours=Array.from({length:15},(_,i)=>i+7),weekdays=['Mon','Tue','Wed','Thu','Fri','Sat','Sun']
const memberFilter=ref([]) // member ids/names hidden from the team view
function toggleMemberFilter(member){const id=member.id||member.name;const i=memberFilter.value.indexOf(id);if(i>=0)memberFilter.value.splice(i,1);else memberFilter.value.push(id)}
const rangeStart=computed(()=>weekStart(selected.value))
const days=computed(()=>mode.value==='Day'?[selected.value]:Array.from({length:7},(_,i)=>shiftDay(rangeStart.value,i)))
const monthDays=computed(()=>{const first=selected.value.slice(0,7)+'-01',start=weekStart(first);return Array.from({length:42},(_,i)=>shiftDay(start,i))})
const events=computed(()=>calendar.events.filter(e=>e.project===project.selected&&filters.value.includes(e.kind)))
const monthTitle=computed(()=>parseDay(selected.value).toLocaleDateString('en',{month:'long',year:'numeric',timeZone:'UTC'}))
const rangeTitle=computed(()=>mode.value==='Month'?monthTitle.value:mode.value==='Day'?label(selected.value,{weekday:'long',month:'short',day:'numeric'}):`${label(days.value[0],{month:'short',day:'numeric'})} – ${label(days.value[6],{month:'short',day:'numeric',year:'numeric'})}`)
const agenda=computed(()=>events.value.filter(e=>e.date===selected.value).sort((a,b)=>a.start.localeCompare(b.start)))
function label(date,options){return parseDay(date).toLocaleDateString('en',{...options,timeZone:'UTC'})}
function navigate(step){if(mode.value==='Month'){const d=parseDay(selected.value);d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+step);selected.value=dateKey(d)}else selected.value=shiftDay(selected.value,step*(mode.value==='Day'?1:7))}
function monthNavigate(step){const d=parseDay(selected.value);d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+step);selected.value=dateKey(d)}
function dayEvents(day){return events.value.filter(e=>e.date===day)}
function placed(day){return layoutEvents(dayEvents(day))}
const team=useTeamAvailability(
  computed(()=>availabilityStore.forProject(project.selected)),
  computed(()=>calendar.events.filter(e=>e.project===project.selected)),
  computed(()=>project.members.filter(m=>!memberFilter.value.includes(m.id||m.name)))
)
function slotState(day,start,end){const free=team.freeMembers(day,start,end);const total=(project.members.filter(m=>!memberFilter.value.includes(m.id||m.name))).length||1;const explicit=team.hasExplicitFree(day,start,end);if(free===total)return 'all-free';if(free>0&&(explicit||free>=total-1))return 'some-free';if(free>0)return 'few-free';return 'none'}
function slotSignature(day,start,end){return team.freeMembers(day,start,end).map(m=>m.id||m.name).join(String.fromCharCode(124))+String.fromCharCode(35)+slotState(day,start,end)}
// Merge consecutive hourly slots with the same free-member set into blocks.
const SLOT_MINUTES=30
const teamBlocksByDay=computed(()=>{try{const map={};for(const day of days.value){const blocks=[];const slotsPerHour=60/SLOT_MINUTES;const totalSlots=hours.length*slotsPerHour;let current=null;for(let slot=0;slot<totalSlots;slot++){const hour=7+Math.floor(slot/slotsPerHour);const minute=(slot%slotsPerHour)*SLOT_MINUTES;const start=String(hour).padStart(2,'0')+':'+String(minute).padStart(2,'0');const endSlot=slot+1;const endHour=7+Math.floor(endSlot/slotsPerHour);const endMinute=(endSlot%slotsPerHour)*SLOT_MINUTES;const end=String(endHour===22?21:endHour).padStart(2,'0')+':'+String(endHour===22?'59':endMinute).padStart(2,'0');const sig=slotSignature(day,start,end);const free=team.freeMembers(day,start,end);if(current&&current.sig===sig&&current.end===start){current.end=end}else{if(current)blocks.push(current);current={sig,startHour:hour,startMinute:minute,start,end,endHour:endHour,members:free}}}if(current)blocks.push(current);map[day]=blocks.filter(b=>b.startHour<=21&&b.start!=='21:30')}return map}catch(e){project.notify('Team view error: '+e.message);return {}}})
function blockStyle(block){const startMin=minutes(block.start),endMin=minutes(block.end);const top=((Math.max(startMin,420)-420)/60*64+1)+'px';const height=((Math.min(endMin,1320)-Math.max(startMin,420))/60*64-2)+'px';return {top,height}}
function fmtHour(h){return String(h).padStart(2,'0')+':00'}
function blockMinutes(block){return minutes(block.end)-minutes(block.start)}
function blockCompact(block){return blockMinutes(block)<=30}
function fmtRange(block){return block.start+'–'+block.end}
function teamSlotClass(block){const free=block.members.length;const total=(project.members.filter(m=>!memberFilter.value.includes(m.id||m.name))).length||1;if(free===total)return 'all-free';if(free>0)return 'some-free';return 'none'}
function teamSlotLabel(block){const free=block.members;if(!free.length)return 'All members are busy '+fmtHour(block.startHour)+'–'+fmtHour(block.endHour)+' — unavailable';return free.length+' of '+(project.members.length||1)+' free '+fmtHour(block.startHour)+'–'+fmtHour(block.endHour)+' — click to propose a meeting'}
function openTeamSlot(block,day){openEvent(null,day,block.start,block.end);eventMode.value='propose'}
function initialsFor(userId){const m=team.memberById.value[userId]||project.members.find(mm=>(mm.id||mm.name)===userId);return m?m.initials:'?'}
function eventStyle(e){return {top:((minutes(e.start)-420)/60*64)+'px',height:Math.max(24,(minutes(e.end)-minutes(e.start))/60*64-3)+'px',left:`calc(${e.lane/e.columns*100}% + 3px)`,width:`calc(${100/e.columns}% - 6px)`}}
async function openEvent(event=null,date=selected.value,hour=9,endTime=null){error.value='';draft.value=event?{...event}:{id:null,project:project.selected,title:'',date,start:String(hour).padStart(2,'0')+':00',end:endTime||String(Math.min(hour+1,22)).padStart(2,'0')+':00',kind:eventMode.value==='propose'?'team':'personal',location:'',note:''};await nextTick();dialog.value.showModal()}
async function save(){if(eventMode.value==='propose'&&!draft.value.id){await meetingsProposalSave();return}error.value=eventError(draft.value);if(error.value)return;calendar.save(draft.value);selected.value=draft.value.date;dialog.value.close();project.notify(draft.value.id?'Event updated in the demo calendar.':'Event added to the demo calendar.')}
async function meetingsProposalSave(){if(!draft.value.title.trim()){error.value='Give the meeting a title.';return}if(draft.value.end<=draft.value.start){error.value='The end time must be after the start time.';return}
 const meeting=await meetings.propose({project:project.selected,title:draft.value.title.trim(),date:draft.value.date,start:draft.value.start,end:draft.value.end});
 if(meeting){
  // Reflect the proposal on the calendar as a tentative pending event.
  await calendar.save({id:'proposal-'+meeting.id,project:project.selected,title:draft.value.title.trim()+' (pending)',date:draft.value.date,start:draft.value.start,end:draft.value.end,kind:'team',location:draft.value.location||'',note:'Meeting proposal — awaiting responses',status:'pending',meetingId:meeting.id});
  // Keep pending marker + link in meetings store for confirm/reject actions.
  meetings.pendingMarkers.push({meetingId:meeting.id,eventId:'proposal-'+meeting.id});
 }
 selected.value=draft.value.date;dialog.value.close()}
const meetingsProposal=ref(null)
function remove(){calendar.remove(draft.value.id);dialog.value.close();project.notify('Event removed from the demo calendar.')}
onMounted(()=>{const linked=calendar.events.find(e=>e.id===route.query.event&&e.project===project.selected);if(linked)openEvent(linked)})
watch(()=>draft.value.kind,(kind)=>{if(!draft.value.id&&eventMode.value!=='propose')eventMode.value=kind==='team'?'propose':'event'})
function meetingProposed(meeting){selected.value=meeting.date;dialog.value.close()}
function pickDay(day){selected.value=day;if(mode.value==='Month')mode.value='Day'}
</script>
<template>
 <div class="page-heading calendar-heading"><div><p class="eyebrow">MAKE ROOM FOR GOOD WORK</p><h1>Schedule</h1><p>A little structure. Space for everything else.</p></div><div class="schedule-actions"><button class="button secondary" @click="drawer='availability'"><Icon name="Clock" :size="15"/>Set Availability</button><button class="button secondary" @click="drawer='timetable'"><Icon name="Upload" :size="15"/>Import Timetable (OCR)</button><button class="button primary" @click="openEvent()"><Icon name="Plus" :size="17"/>Schedule</button></div></div>
 <section class="calendar-shell">
  <aside class="calendar-sidebar" aria-label="Calendar navigation"><div class="mini-heading"><strong>{{monthTitle}}</strong><span><button class="icon-button" aria-label="Previous month" @click="monthNavigate(-1)">‹</button><button class="icon-button" aria-label="Next month" @click="monthNavigate(1)">›</button></span></div><div class="mini-month"><span v-for="day in weekdays">{{day[0]}}</span><button v-for="day in monthDays" :key="day" :class="{picked:day===selected,other:day.slice(0,7)!==selected.slice(0,7),today:day===project.today}" :aria-label="label(day,{weekday:'long',month:'long',day:'numeric',year:'numeric'})" :aria-pressed="day===selected" @click="selected=day">{{Number(day.slice(-2))}}</button></div>
  <div class="calendar-filter-title">MY CALENDARS</div><label v-for="category in categories" class="calendar-filter"><input type="checkbox" v-model="filters" :value="category.id" :class="category.id"><span>{{category.label}}</span></label>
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
  <div class="day-agenda"><h3>{{label(selected,{weekday:'short',month:'short',day:'numeric'})}}</h3><button v-for="event in agenda" :key="event.id" class="agenda-item" :class="event.kind" @click="openEvent(event)"><strong>{{event.title}}</strong><em v-if="event.status==='pending'" class="pending-badge">Pending</em><span>{{event.start}} – {{event.end}}</span><small v-if="event.status==='pending'" class="pending-badge">Pending — respond below</small></button><p v-if="!agenda.length">A little breathing room.<br>No events for this day.</p></div><p class="calendar-demo">Demo calendar · MYT (UTC+8)<br>Events reset when you reload.</p></aside>
  <div class="calendar-main"><header class="calendar-toolbar"><div class="calendar-date-controls"><button class="button secondary today-button" @click="selected=project.today">Today</button><button class="icon-button" aria-label="Previous period" @click="navigate(-1)">‹</button><button class="icon-button" aria-label="Next period" @click="navigate(1)">›</button><h2>{{rangeTitle}}</h2></div><div class="view-switcher" role="tablist"><button type="button" :class="{active:scheduleView==='events'}" @click="scheduleView='events'">Events</button><button type="button" :class="{active:scheduleView==='team'}" @click="scheduleView='team'">Team availability</button></div><label class="calendar-view"><span class="sr-only">Calendar view</span><select v-model="mode"><option>Day</option><option>Week</option><option>Month</option></select></label></header>
  <div class="calendar-scroll" v-if="mode!=='Month'"><div class="time-calendar" :class="{'single-day':mode==='Day'}"><div class="week-header" :style="{'--days':days.length}"><span class="time-zone">MYT</span><button v-for="day in days" :key="day" :class="{current:day===project.today}" @click="selected=day;mode='Day'"><span>{{label(day,{weekday:'short'})}}</span><strong>{{Number(day.slice(-2))}}</strong></button></div><div class="week-body" :style="{'--days':days.length}"><div class="time-labels"><span v-for="hour in hours">{{hour===12?'12 PM':hour>12?(hour-12)+' PM':hour+' AM'}}</span></div><div class="calendar-day" v-for="day in days" :key="day"><div v-for="hour in hours" :key="'g'+hour" class="half-hour-guide" :style="{top:(hour-7)*64+32+'px'}"></div><template v-if="scheduleView==='team'"><button v-for="block in teamBlocksByDay[day]" :key="day+'-'+block.startHour" class="team-block" :class="[teamSlotClass(block),{'compact-block':blockCompact(block)}]" :style="blockStyle(block)" :aria-label="teamSlotLabel(block)" :disabled="!block.members.length" @click="openTeamSlot(block,day)"><strong class="team-block-title">{{ block.members.length }}/{{ project.members.length||1 }} Free<template v-if="!block.members.length"> · Unavailable</template></strong><span class="team-block-time">{{ fmtRange(block) }}</span><span class="team-slot-initials"><i v-for="m in block.members" :key="m.id||m.name">{{ m.initials }}</i></span></button></template><template v-else><button v-for="hour in hours" class="time-slot" :aria-label="`Create event on ${day} at ${hour}:00`" @click="openEvent(null,day,hour)"><span class="slot-plus">+</span></button></template><template v-if="scheduleView==='events'"><button v-for="event in placed(day)" :key="event.id" class="calendar-event" :class="[event.kind,{compact:minutes(event.end)-minutes(event.start)<=30},{pending:event.status==='pending'}]" :title="`${event.title} · ${event.start}–${event.end}`" :style="eventStyle(event)" :aria-label="`${event.title}, ${event.date}, ${event.start} to ${event.end}. Edit event`" @click="openEvent(event)"><strong>{{event.title}}</strong><span>{{event.start}} – {{event.end}}</span><small v-if="minutes(event.end)-minutes(event.start)>=60 && event.location">{{event.location}}</small></button></template></div></div></div></div>
  <div v-else class="month-calendar"><div class="month-weekday" v-for="day in weekdays">{{day}}</div><div v-for="day in monthDays" :key="day" class="month-cell" :class="{outside:day.slice(0,7)!==selected.slice(0,7)}"><button class="month-date" :class="{current:day===project.today}" :aria-label="`View ${day}`" @click="pickDay(day)">{{Number(day.slice(-2))}}</button><button v-for="event in dayEvents(day).slice(0,3)" :key="event.id" class="month-event" :class="event.kind" @click="openEvent(event)">{{event.start}} {{event.title}}</button><button v-if="dayEvents(day).length>3" class="more-events" @click="pickDay(day)">+{{dayEvents(day).length-3}} more</button><button class="month-add" :aria-label="`Create event on ${day}`" @click="openEvent(null,day)">+</button></div></div>
 </div></section>
 <p class="calendar-footnote">Click a time to create an event, or an existing event to edit it. This calendar is local demo data; Google Calendar is not connected.</p>
<AvailabilityDrawer :open="drawer" :selected="selected" @close="drawer=null" />
 <dialog ref="dialog" class="event-dialog" @click="e=>{if(e.target===dialog)dialog.close()}"><form @submit.prevent="save"><header><div class="event-dialog-title"><div><p class="eyebrow">{{eventMode==='propose'&&!draft.id?'COORDINATE YOUR TEAM':'A MOMENT ON YOUR CALENDAR'}}</p><h2>{{draft.id?'Edit event':eventMode==='propose'?'Propose meeting':'Create event'}}</h2></div><button type="button" class="icon-button" aria-label="Close event editor" @click="dialog.close()"><Icon name="X"/></button></div></header><div v-if="!draft.id" class="event-mode-toggle" role="tablist"><button type="button" :class="{active:eventMode==='event'}" @click="eventMode='event';draft.kind='personal'"><Icon name="CalendarDays" :size="14"/>Schedule event</button><button type="button" :class="{active:eventMode==='propose'}" @click="eventMode='propose';draft.kind='team'"><Icon name="CalendarPlus" :size="14"/>Propose meeting</button></div><label>Event title<input v-model="draft.title" :required="!(eventMode==='propose'&&!draft.id)" autofocus maxlength="100" placeholder="What’s happening?"></label><MeetingProposalForm v-if="eventMode==='propose'&&!draft.id" ref="meetingsProposal" :selected="selected" v-model:title="draft.title" v-model:date="draft.date" v-model:start="draft.start" v-model:end="draft.end" @proposed="meetingProposed" />
<div class="event-form-row"><label>Date<input type="date" :required="!(eventMode==='propose'&&!draft.id)" v-model="draft.date"></label><label>Calendar<select v-model="draft.kind" :disabled="eventMode==='propose'&&!draft.id"><option v-for="category in categories" :value="category.id">{{category.label}}</option></select></label></div><div class="event-form-row"><label>Starts<input type="time" min="07:00" max="21:59" required v-model="draft.start"></label><label>Ends<input type="time" min="07:01" max="22:00" required v-model="draft.end"></label></div><label>Location <small>optional</small><input v-model="draft.location" maxlength="100" placeholder="A room, a place, a video link"></label><label>Notes <small>optional</small><textarea v-model="draft.note" rows="2" maxlength="1000" placeholder="A little context for your team"></textarea></label><p v-if="error" role="alert" class="event-error">{{error}}</p><footer><button v-if="draft.id" type="button" class="delete-event" @click="remove">Delete event</button><span v-else class="event-timezone">MYT · UTC+8</span><div><button type="button" class="button secondary" @click="dialog.close()">Cancel</button><button class="button primary">{{draft.id?'Save changes':eventMode==='propose'?'Propose meeting':'Create event'}}</button></div></footer></form></dialog>
</template>
