import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia,setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { todayKey,shiftDay,weekStart,formatDate,wallTimeToUtc,rangeToDb,rangeFromDb,moveEvent,eventsOnDay,futureSlots,remainingWorkingMinutes } from '../src/utils/dateTime.js'
import { clock,refreshClock,startClock } from '../src/stores/clock.js'
import { useProjectStore } from '../src/stores/project.js'
import { useCalendarStore } from '../src/stores/calendar.js'
import { installWorkspacePersistence,WORKSPACE_KEY } from '../src/stores/workspacePersistence.js'
import { demoAnchor, resetDemoDates } from '../src/stores/demoDates.js'
import { persistCalendarEvent } from '../src/services/calendarPersistence.js'
import { overdue } from '../src/stores/metrics.js'
import { planTaskEvents } from '../src/stores/planner.js'

test('Malaysia midnight, Sunday/Monday, month/year, leap year and civil-date display',()=>{
 assert.equal(todayKey('2026-12-06T15:59:59Z','Asia/Kuala_Lumpur'),'2026-12-06')
 assert.equal(todayKey('2026-12-06T16:00:00Z','Asia/Kuala_Lumpur'),'2026-12-07')
 assert.equal(weekStart('2026-12-06'),'2026-11-30')
 assert.equal(weekStart('2026-12-07'),'2026-12-07')
 assert.equal(shiftDay('2026-12-31',1),'2027-01-01')
 assert.equal(shiftDay('2028-02-28',1),'2028-02-29')
 assert.equal(shiftDay('2027-02-28',1),'2027-03-01')
 assert.equal(formatDate('2026-12-06',{day:'numeric',month:'short'}),'6 Dec')
})
test('live clock crosses midnight without reload and disposes its one timer',()=>{
 let now=Date.parse('2026-12-31T15:59:59Z'), tick, delay, cancelled=0
 const stop=startClock({now:()=>now,schedule:(callback,ms)=>{tick=callback;delay=ms;return 1},cancel:()=>cancelled++,target:null})
 assert.equal(clock.value.date,'2026-12-31');assert.equal(delay,1000)
 now+=1000;tick();assert.equal(clock.value.date,'2027-01-01');assert.equal(delay,60000)
 stop();assert.ok(cancelled>=2)
 refreshClock()
})
test('UTC storage round-trips Malaysia near midnight and other user timezones',()=>{
 const event={date:'2026-12-07',start:'00:15',end:'01:15',timeZone:'Asia/Kuala_Lumpur'}
 const row=rangeToDb(event)
 assert.equal(row.starts_at,'2026-12-06T16:15:00.000Z')
 assert.equal(row.date,'2026-12-07')
 assert.equal(rangeFromDb(row,'Asia/Kuala_Lumpur').date,'2026-12-07')
 assert.equal(rangeFromDb(row,'America/New_York').start,'11:15')
 assert.equal(rangeFromDb(row,'America/New_York').date,'2026-12-06')
 assert.equal(wallTimeToUtc('2026-07-01','09:00','Europe/London'),'2026-07-01T08:00:00.000Z')
 assert.throws(()=>wallTimeToUtc('2026-03-29','01:30','Europe/London'),/clocks change/)
})
test('cross-midnight events appear on both days and dragging preserves elapsed duration',()=>{
 const event={id:'night',date:'2026-12-06',endDate:'2026-12-07',start:'23:30',end:'00:30',timeZone:'Asia/Kuala_Lumpur'}
 assert.equal(eventsOnDay([event],'2026-12-06')[0].end,'24:00')
 assert.equal(eventsOnDay([event],'2026-12-07')[0].start,'00:00')
 const moved=moveEvent(event,'2026-12-31','23:45')
 assert.equal(moved.endDate,'2027-01-01');assert.equal(moved.end,'00:45')
 assert.equal(Date.parse(moved.endsAt)-Date.parse(moved.startsAt),3600000)
})
test('stale saved today cannot override live clock; user dates and calendar changes survive reload',async()=>{
 const memory=new Map(),storage={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)}
 setActivePinia(createPinia());let project=useProjectStore(),calendar=useCalendarStore()
 project.tasks.push({id:'real',project:'new-project',due:'2020-01-01',status:'To do'})
 memory.set(WORKSPACE_KEY,JSON.stringify({version:1,project:{...project.$state,today:'2026-12-01'},events:[{id:'real-event',project:'new-project',title:'Historic event',date:'2020-01-01',start:'10:00',end:'11:30',kind:'personal'}]}))
 refreshClock(Date.parse('2027-01-01T00:00:00Z'))
 installWorkspacePersistence(project,calendar,storage)
 assert.equal(project.today,'2027-01-01');assert.equal(project.tasks.find(t=>t.id==='real').due,'2020-01-01')
 assert.equal(calendar.events[0].date,'2020-01-01')
 await calendar.save(moveEvent(calendar.events[0],'2027-01-02','14:00'));await nextTick()
 setActivePinia(createPinia());project=useProjectStore();calendar=useCalendarStore();installWorkspacePersistence(project,calendar,storage)
 assert.equal(calendar.events[0].date,'2027-01-02');assert.equal(calendar.events[0].end,'15:30')
 assert.equal(JSON.parse(memory.get(WORKSPACE_KEY)).project.today,undefined)
 refreshClock()
})
test('explicit sample reset only touches seeded demo rows, never genuine projects',()=>{
 setActivePinia(createPinia());const project=useProjectStore(),calendar=useCalendarStore()
 assert.throws(()=>resetDemoDates(project,calendar,null),/sample demo/)
 project.selected='campus';project.tasks.push({id:'custom',project:'campus',due:'2020-01-01'})
 const real=project.projects.find(p=>p.id==='new-project');real.due='2020-02-02'
 resetDemoDates(project,calendar,null,'2027-03-01')
 assert.equal(project.project.due,'2027-03-08')
 assert.equal(project.tasks.find(t=>t.id===1).due,'2027-02-28')
 assert.equal(calendar.events.find(e=>e.id==='kickoff').date,'2027-03-02')
 assert.equal(project.tasks.find(t=>t.id==='custom').due,'2020-01-01');assert.equal(real.due,'2020-02-02')
})
test('overdue signals exclude completed, missing, malformed and due-today tasks',()=>{
 assert.deepEqual(overdue([{id:1,due:'',status:'To do'},{id:2,due:'2026-02-30',status:'To do'},{id:3,due:'2026-12-05',status:'Done'},{id:4,due:'2026-12-06',status:'To do'},{id:5,due:'2026-12-05',status:'Review'}],'2026-12-06').map(t=>t.id),[5])
})
test('new meeting and work recommendations exclude past slots',()=>{
 const now=Date.parse('2026-12-06T04:15:00Z')
 assert.deepEqual(futureSlots([{date:'2026-12-05',start:'18:00'},{date:'2026-12-06',start:'12:00'},{date:'2026-12-06',start:'13:00'}],now).map(s=>s.start),['13:00'])
 const {planned:blocks}=planTaskEvents({tasks:[{id:1,title:'Work',due:'2026-12-06',effort:'2h'}],projectId:'p',events:[],today:'2026-12-06',now})
 assert.equal(blocks[0].start,'12:30')
 assert.equal(remainingWorkingMinutes('2026-12-07',{now:Date.parse('2026-12-04T09:00:00Z')}),600)
})
test('Supabase update is project-scoped, read back, and never swallows failure',async()=>{
 let stored,filters=[]
 const client={from:table=>{assert.equal(table,'calendar_events');return {update:payload=>{stored=payload;return query},insert:payload=>{stored=payload;return query}}}}
 const query={eq:(key,value)=>{filters.push([key,value]);return query},select:()=>query,single:async()=>({data:{id:'event',project_id:'project',...stored},error:null})}
 const moved=rangeToDb({date:'2027-01-01',start:'12:00',end:'13:30',timeZone:'Asia/Kuala_Lumpur'})
 const saved=await persistCalendarEvent(client,'project','event',{title:'Moved',...moved})
 assert.deepEqual(filters,[['id','event'],['project_id','project']])
 assert.equal(rangeFromDb(saved).start,'12:00');assert.equal(rangeFromDb(saved).end,'13:30')
 query.single=async()=>({error:{message:'permission denied'}})
 await assert.rejects(persistCalendarEvent(client,'project','event',moved),/not saved.*permission denied/)
})


test('demo seed anchor remains fixed until an explicit reset',()=>{
 const memory=new Map(),storage={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)}
 memory.set('synkita-demo-seeded-on','2020-02-02')
 assert.equal(demoAnchor(storage),'2020-02-02')
 assert.equal(memory.get('synkita-demo-seeded-on'),'2020-02-02')
})

test('meeting reschedule preserves duration across midnight',async()=>{
 const {useMeetingsStore}=await import('../src/stores/meetings.js')
 setActivePinia(createPinia());const meetings=useMeetingsStore()
 meetings.meetings.push({id:'m',project:'campus',date:'2026-12-06',start:'22:00',end:'23:30',timeZone:'Asia/Kuala_Lumpur'})
 await meetings.reschedule('m','2026-12-31','23:30')
 assert.equal(meetings.meetings[0].endDate,'2027-01-01')
 assert.equal(meetings.meetings[0].end,'01:00')
})

test('live deadline alerts and Syncy state change at midnight, excluding completed tasks',()=>{
 setActivePinia(createPinia());const project=useProjectStore()
 project.tasks=[{id:'due',project:project.selected,title:'Submission',due:'2026-12-06',status:'To do'},
 {id:'done',project:project.selected,title:'Completed',due:'2020-01-01',status:'Done'}]
 refreshClock(Date.parse('2026-12-06T15:59:00Z'))
 assert.equal(project.late.length,0);assert.match(project.deadlineAlerts[0].message,/due 2026-12-06/i);assert.equal(project.mood,'normal')
 refreshClock(Date.parse('2026-12-06T16:00:00Z'))
 assert.equal(project.late.length,1);assert.match(project.deadlineAlerts[0].message,/overdue/i);assert.equal(project.mood,'warning')
 refreshClock()
})
