export const dateKey = date => date.toISOString().slice(0, 10)
export const parseDay = value => new Date(`${value}T12:00:00Z`)
export function shiftDay(value, days) { const d=parseDay(value); d.setUTCDate(d.getUTCDate()+days); return dateKey(d) }
export function weekStart(value) { const d=parseDay(value); return shiftDay(value,-((d.getUTCDay()+6)%7)) }
export const minutes = value => { const [h,m]=value.split(':').map(Number); return h*60+m }
export function eventError(event) {
  if(!event.title.trim()) return 'Give this event a title.'
  if(!/^\d{4}-\d{2}-\d{2}$/.test(event.date)) return 'Choose a valid date.'
  if(minutes(event.end)<=minutes(event.start)) return 'End time must be after start time.'
  if(minutes(event.start)<420 || minutes(event.end)>1320) return 'Choose a time between 7:00 AM and 10:00 PM.'
  return ''
}
// Connected overlapping intervals share columns; events meeting at their endpoints do not overlap.
export function layoutEvents(events) {
  const sorted=[...events].sort((a,b)=>minutes(a.start)-minutes(b.start)||minutes(a.end)-minutes(b.end))
  const result=[];let group=[],ends=[],groupEnd=-1
  function flush(){for(const item of group)result.push({...item,columns:ends.length});group=[];ends=[];groupEnd=-1}
  for(const event of sorted){const start=minutes(event.start),end=minutes(event.end);if(start>=groupEnd)flush();let lane=ends.findIndex(e=>e<=start);if(lane<0)lane=ends.length;ends[lane]=end;group.push({...event,lane});groupEnd=Math.max(groupEnd,end)}
  flush();return result
}
