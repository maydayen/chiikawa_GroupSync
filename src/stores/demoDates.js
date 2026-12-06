import { todayKey, shiftDay, isDateOnly } from '../utils/dateTime.js'
const KEY='synkita-demo-seeded-on'
let memoryAnchor
export function demoAnchor(storage) {
  try {
    storage ??= globalThis.localStorage
    const saved=storage?.getItem(KEY)
    if(isDateOnly(saved))return saved
    const day=todayKey();storage?.setItem(KEY,day);return day
  }catch{return memoryAnchor ||= todayKey()}
}
export const demoDay=offset=>shiftDay(demoAnchor(),offset)

// Explicit, scoped reset: only known sample rows in the selected demo project.
export function resetDemoDates(project,calendar,availability,day=todayKey()) {
  if(!project.project?.demo || !['campus','studio'].includes(project.selected))throw new Error('Only a sample demo project can be reset.')
  const id=project.selected
  project.project.due=shiftDay(day,id==='campus'?7:14)
  if(id==='campus') {
    const dueOffsets={1:-1,2:2,3:3,4:5,5:-3,6:-3,7:-3,8:-3,9:-3,10:-3}
    for(const task of project.tasks)if(task.project===id&&task.id in dueOffsets)task.due=shiftDay(day,dueOffsets[task.id])
    const eventOffsets={kickoff:1,focus:1,review:2,milestone:7}
    for(const event of calendar.events)if(event.project===id&&event.id in eventOffsets) {
      event.date=shiftDay(day,eventOffsets[event.id]);delete event.endDate;delete event.startsAt;delete event.endsAt
    }
    for(const row of availability?.rows||[])if(row.project===id&&/^(busy|avail)-demo-/.test(row.id)) {
      row.date=shiftDay(day,1);delete row.endDate;delete row.startsAt;delete row.endsAt
    }
  }
  project.notify('Sample dates reset. Other projects and user-created rows were kept.')
}
