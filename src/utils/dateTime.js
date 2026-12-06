export const DEFAULT_TIME_ZONE = 'Asia/Kuala_Lumpur'
export const PREFERENCE_KEY = 'synkita-profile-preferences'
export function validTimeZone(zone) {
  try { new Intl.DateTimeFormat('en', { timeZone: zone }).format(); return zone || DEFAULT_TIME_ZONE }
  catch { return DEFAULT_TIME_ZONE }
}
export function preferredTimeZone() {
  try { return validTimeZone(JSON.parse(globalThis.localStorage?.getItem(PREFERENCE_KEY) || '{}').timezone) }
  catch { return DEFAULT_TIME_ZONE }
}
export function preferredWeekStart() {
  try {
    const parsed = JSON.parse(globalThis.localStorage?.getItem(PREFERENCE_KEY) || '{}')
    const raw = String(parsed.startOfWeek || globalThis.localStorage?.getItem('synkita:week-start') || 'Monday').trim().toLowerCase()
    return raw === 'sunday' ? 0 : 1
  } catch {
    return 1
  }
}
export function formatTimeZoneSummary(zone = preferredTimeZone(), instant = Date.now()) {
  const safeZone = validTimeZone(zone)
  try {
    const date = new Date(instant)
    const offsetPart = new Intl.DateTimeFormat('en-US', { timeZone: safeZone, timeZoneName: 'shortOffset' })
      .formatToParts(date)
      .find((p) => p.type === 'timeZoneName')?.value || ''
    const shortPart = new Intl.DateTimeFormat('en-US', { timeZone: safeZone, timeZoneName: 'short' })
      .formatToParts(date)
      .find((p) => p.type === 'timeZoneName')?.value || ''
    const utcOffset = offsetPart.replace(/^GMT/, 'UTC')
    const city = safeZone.split('/').pop().replaceAll('_', ' ')
    if (shortPart && !/^GMT|^UTC/i.test(shortPart) && utcOffset) return `${shortPart} (${utcOffset})`
    if (utcOffset) return `${city} (${utcOffset})`
    return city
  } catch {
    return safeZone.split('/').pop().replaceAll('_', ' ')
  }
}
export function zonedParts(instant = Date.now(), timeZone = preferredTimeZone()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'
  }).formatToParts(new Date(instant)).map(p => [p.type, p.value]))
  return { date:`${parts.year}-${parts.month}-${parts.day}`, time:`${parts.hour}:${parts.minute}`, seconds:Number(parts.second) }
}
export const todayKey = (instant = Date.now(), zone = preferredTimeZone()) => zonedParts(instant, zone).date
export const dateKey = date => date.toISOString().slice(0,10)
export const parseDay = value => new Date(`${value}T12:00:00Z`)
export function isDateOnly(value) { return /^\d{4}-\d{2}-\d{2}$/.test(value || '') && !Number.isNaN(parseDay(value).getTime()) && dateKey(parseDay(value)) === value }
export function shiftDay(value, days) { const d=parseDay(value); d.setUTCDate(d.getUTCDate()+days); return dateKey(d) }
export function weekStart(value, firstDay=1) { return shiftDay(value,-((parseDay(value).getUTCDay()-firstDay+7)%7)) }
export const daysBetween = (from,to) => isDateOnly(from)&&isDateOnly(to) ? Math.round((parseDay(to)-parseDay(from))/86400000) : null
export function formatDate(value, options={}) { return isDateOnly(value) ? parseDay(value).toLocaleDateString('en-GB',{...options,timeZone:'UTC'}) : String(value || '') }
export function formatTimestamp(value, options={}, zone=preferredTimeZone()) { return new Date(value).toLocaleString('en-GB',{...options,timeZone:zone}) }
export function dateOnly(value) {
  if(isDateOnly(value))return value
  // Existing projects use English "Dec 08, 2026" labels. Do not parse these in the host timezone.
  const match=/^([A-Za-z]{3})\s+(\d{1,2}),?\s+(\d{4})$/.exec(String(value||'').trim())
  if(!match)return ''
  const month=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].indexOf(match[1])+1
  const key=`${match[3]}-${String(month).padStart(2,'0')}-${match[2].padStart(2,'0')}`
  return isDateOnly(key)?key:''
}
// Resolve a wall time to an instant without depending on the browser's timezone.
// Nonexistent DST times are rejected; repeated times use the earlier occurrence.
export function wallTimeToUtc(date,time,zone=preferredTimeZone()) {
  if(!isDateOnly(date)||!/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time||''))throw new Error('Choose a valid date and time.')
  const wall=Date.parse(`${date}T${time.slice(0,5)}:00Z`), candidates=[]
  for(const offset of [-86400000,0,86400000]) {
    const sample=wall+offset, parts=zonedParts(sample,zone)
    const delta=Date.parse(`${parts.date}T${parts.time}:00Z`)-sample
    const candidate=wall-delta, actual=zonedParts(candidate,zone)
    if(actual.date===date&&actual.time===time.slice(0,5))candidates.push(candidate)
  }
  if(!candidates.length)throw new Error('This local time does not exist because the clocks change. Choose another time.')
  return new Date(Math.min(...candidates)).toISOString()
}
export function eventInstants(event) {
  const zone=event.timeZone||DEFAULT_TIME_ZONE
  return { startsAt:wallTimeToUtc(event.date,event.start,zone), endsAt:wallTimeToUtc(event.endDate||event.date,event.end,zone) }
}
export function inTimeZone(event,zone=preferredTimeZone()) {
  const instants=event.startsAt&&event.endsAt?event:eventInstants(event)
  const start=zonedParts(instants.startsAt,zone),end=zonedParts(instants.endsAt,zone)
  return {...event,startsAt:instants.startsAt,endsAt:instants.endsAt,date:start.date,start:start.time,endDate:end.date,end:end.time,timeZone:zone}
}
export function rangeToDb(event) {
  const zone=event.timeZone||preferredTimeZone()
  const {startsAt,endsAt}=eventInstants({...event,timeZone:zone})
  if(endsAt<=startsAt)throw new Error('End time must be after start time.')
  return {date:event.date,end_date:event.endDate||event.date,start_time:event.start,end_time:event.end,time_zone:zone,starts_at:startsAt,ends_at:endsAt}
}
export function rangeFromDb(row,zone=preferredTimeZone()) {
  return inTimeZone({date:row.date,endDate:row.end_date||row.date,start:row.start_time.slice(0,5),end:row.end_time.slice(0,5),timeZone:row.time_zone||DEFAULT_TIME_ZONE,startsAt:row.starts_at,endsAt:row.ends_at},zone)
}
export function isPastEvent(event,instant=Date.now()) { try{return Date.parse(event.endsAt||eventInstants(event).endsAt)<=instant}catch{return false} }
export function eventsOnDay(events,day) {
  return events.filter(e=>e.date<=day&&(e.endDate||e.date)>=day && !(e.endDate===day && e.end==='00:00' && e.date!==day)).map(e=>e.date===day&&(!e.endDate||e.endDate===day)?e:{...e,sourceEvent:e,date:day,start:e.date<day?'00:00':e.start,end:(e.endDate||e.date)>day?'24:00':e.end})
}
export function moveEvent(event,date,start) {
  const original=eventInstants(event), duration=Date.parse(original.endsAt)-Date.parse(original.startsAt)
  const zone=event.timeZone||preferredTimeZone(), startsAt=wallTimeToUtc(date,start,zone)
  const endsAt=new Date(Date.parse(startsAt)+duration).toISOString(), end=zonedParts(endsAt,zone)
  return {...event,date,start,end:end.time,endDate:end.date,timeZone:zone,startsAt,endsAt}
}
export function futureSlots(slots,instant=Date.now(),zone=preferredTimeZone()) {
  return slots.filter(slot=>{try{return Date.parse(wallTimeToUtc(slot.date,slot.start,zone))>instant}catch{return false}})
}
export function remainingWorkingMinutes(deadline,{now=Date.now(),timeZone=preferredTimeZone(),start=9*60,end=18*60}={}) {
  if(!isDateOnly(deadline))return 0
  const current=zonedParts(now,timeZone); let total=0
  for(let day=current.date;day<=deadline;day=shiftDay(day,1)) {
    if([0,6].includes(parseDay(day).getUTCDay()))continue
    const minute=day===current.date?Number(current.time.slice(0,2))*60+Number(current.time.slice(3))+current.seconds/60:0
    total+=Math.max(0,end-Math.max(start,minute))
  }
  return Math.floor(total)
}
