export { dateKey, parseDay, shiftDay, weekStart } from '../../utils/dateTime.js'
import { isDateOnly, eventInstants } from '../../utils/dateTime.js'
export const minutes = value => {
  const [h, m] = String(value || '00:00').split(':').map(Number)
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0)
}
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

/**
 * Partitions a single day's projected events against the active visible timeline
 * boundaries [rangeStartMin, rangeEndMin] without mutating the underlying event times.
 * - `before`: completely earlier than rangeStartMin
 * - `after`: completely later than rangeEndMin
 * - `visible`: overlaps the visible range, annotated with clamped visible bounds and
 *   continuation flags (`clippedTop`, `clippedBottom`).
 */
export function partitionDayEventsForRange(dayEvents = [], rangeStartMin = 420, rangeEndMin = 1260) {
  const before = []
  const visible = []
  const after = []

  for (const event of dayEvents) {
    const rawStart = minutes(event.start)
    const rawEnd = minutes(event.end)
    if (rawEnd <= rawStart) continue

    if (rawEnd <= rangeStartMin) {
      before.push(event)
      continue
    }
    if (rawStart >= rangeEndMin) {
      after.push(event)
      continue
    }

    const visibleStartMin = Math.max(rawStart, rangeStartMin)
    const visibleEndMin = Math.min(rawEnd, rangeEndMin)
    visible.push({
      ...event,
      visibleStartMin,
      visibleEndMin,
      clippedTop: rawStart < rangeStartMin,
      clippedBottom: rawEnd > rangeEndMin,
      originalStart: event.sourceEvent?.start || event.start,
      originalEnd: event.sourceEvent?.end || event.end
    })
  }

  before.sort((a, b) => minutes(a.start) - minutes(b.start) || minutes(a.end) - minutes(b.end))
  after.sort((a, b) => minutes(a.start) - minutes(b.start) || minutes(a.end) - minutes(b.end))

  return { before, visible, after }
}

/**
 * Runs connected-component lane layout strictly on the visible (clipped) intervals
 * so off-screen portions never distort horizontal column widths.
 */
export function layoutEventsInRange(visibleEvents = []) {
  const sorted = [...visibleEvents].sort(
    (a, b) => (a.visibleStartMin ?? minutes(a.start)) - (b.visibleStartMin ?? minutes(b.start)) ||
              (a.visibleEndMin ?? minutes(a.end)) - (b.visibleEndMin ?? minutes(b.end))
  )
  const result = []
  let group = []
  let ends = []
  let groupEnd = -1
  function flush() {
    for (const item of group) result.push({ ...item, columns: ends.length })
    group = []
    ends = []
    groupEnd = -1
  }
  for (const event of sorted) {
    const start = event.visibleStartMin ?? minutes(event.start)
    const end = event.visibleEndMin ?? minutes(event.end)
    if (start >= groupEnd) flush()
    let lane = ends.findIndex((e) => e <= start)
    if (lane < 0) lane = ends.length
    ends[lane] = end
    group.push({ ...event, lane })
    groupEnd = Math.max(groupEnd, end)
  }
  flush()
  return result
}

/**
 * Calculates strictly bounded pixel geometry (top, height) relative to
 * [rangeStartMin, rangeEndMin]. Guarantees top >= 0 and top + height <= totalGridHeight.
 */
export function computeEventBoxGeometry(event, rangeStartMin = 420, rangeEndMin = 1260, rowHeight = 64) {
  const totalMinutes = Math.max(60, rangeEndMin - rangeStartMin)
  const totalGridHeight = (totalMinutes / 60) * rowHeight
  const rawStart = event.visibleStartMin ?? Math.max(minutes(event.start), rangeStartMin)
  const rawEnd = event.visibleEndMin ?? Math.min(minutes(event.end), rangeEndMin)
  const clampedStart = Math.max(rangeStartMin, Math.min(rangeEndMin, rawStart))
  const clampedEnd = Math.max(clampedStart, Math.min(rangeEndMin, rawEnd))
  const visibleMinutes = clampedEnd - clampedStart

  const top = Math.max(0, ((clampedStart - rangeStartMin) / 60) * rowHeight)
  const idealHeight = (visibleMinutes / 60) * rowHeight - 3
  const maxHeight = Math.max(0, totalGridHeight - top - 2)
  const minVisualHeight = Math.min(20, maxHeight)
  const height = Math.min(Math.max(minVisualHeight, idealHeight), maxHeight)

  return {
    top: Math.round(top * 100) / 100,
    height: Math.round(height * 100) / 100,
    visibleMinutes,
    totalGridHeight
  }
}

export function formatOutsideHoursLabel(count, position) {
  const n = Number(count) || 0
  if (n <= 0) return ''
  if (position === 'before') return n === 1 ? '+1 earlier event' : `+${n} earlier events`
  return n === 1 ? '+1 evening event' : `+${n} evening events`
}

export function eventOutsideRangeTag(event, rangeStartMin = 420, rangeEndMin = 1260) {
  if (!event || (rangeStartMin <= 0 && rangeEndMin >= 1440)) return ''
  const start = minutes(event.start)
  const end = minutes(event.end)
  if (end <= rangeStartMin) return 'Earlier'
  if (start >= rangeEndMin) return 'Evening'
  if (start < rangeStartMin && end > rangeEndMin) return 'Extends both ends'
  if (start < rangeStartMin) return 'Starts early'
  if (end > rangeEndMin) return 'Ends late'
  return ''
}
