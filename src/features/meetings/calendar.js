export { dateKey, parseDay, shiftDay, weekStart } from '../../utils/dateTime.js'
import { isDateOnly, eventInstants } from '../../utils/dateTime.js'
export const minutes = value => { const [h,m]=value.split(':').map(Number); return h*60+m }
export function eventError(event) {
  if(!event.title.trim()) return 'Give this event a title.'
  if(!isDateOnly(event.date)) return 'Choose a valid date.'
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(event.start||'') || !/^([01]\d|2[0-3]):[0-5]\d$/.test(event.end||'')) return 'Choose a valid time.'
  try {
    const {startsAt,endsAt}=eventInstants(event)
    if(endsAt<=startsAt)return 'End time must be after start time.'
  } catch(error) { return error.message }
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
