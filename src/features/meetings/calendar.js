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
  const extendsBefore = []
  const extendsAfter = []

  for (const event of dayEvents) {
    const rawStart = minutes(event.start)
    const rawEnd = minutes(event.end)
    if (rawEnd <= rawStart) continue

    if (rawEnd <= rangeStartMin) {
      before.push(event)
      extendsBefore.push(event)
      continue
    }
    if (rawStart >= rangeEndMin) {
      after.push(event)
      extendsAfter.push(event)
      continue
    }

    const visibleStartMin = Math.max(rawStart, rangeStartMin)
    const visibleEndMin = Math.min(rawEnd, rangeEndMin)
    const clippedTop = rawStart < rangeStartMin
    const clippedBottom = rawEnd > rangeEndMin
    const annotated = {
      ...event,
      visibleStartMin,
      visibleEndMin,
      clippedTop,
      clippedBottom,
      originalStart: event.sourceEvent?.start || event.start,
      originalEnd: event.sourceEvent?.end || event.end
    }
    visible.push(annotated)
    if (clippedTop) extendsBefore.push(annotated)
    if (clippedBottom) extendsAfter.push(annotated)
  }

  before.sort((a, b) => minutes(a.start) - minutes(b.start) || minutes(a.end) - minutes(b.end))
  after.sort((a, b) => minutes(a.start) - minutes(b.start) || minutes(a.end) - minutes(b.end))
  extendsBefore.sort((a, b) => minutes(a.start) - minutes(b.start) || minutes(a.end) - minutes(b.end))
  extendsAfter.sort((a, b) => minutes(a.start) - minutes(b.start) || minutes(a.end) - minutes(b.end))

  return { before, visible, after, extendsBefore, extendsAfter }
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

/**
 * Caps side-by-side visible columns in each connected overlap cluster to preserve
 * readable event widths (never dividing a narrow day column into 1-letter slivers).
 * Any additional overlapping events are surfaced via a "+N more" cluster badge
 * whose popover exposes ALL events in that overlapping group.
 */
export function clusterAndCapOverlappingEvents(placedEvents = [], maxVisibleLanes = 2) {
  const cap = Math.max(1, Number(maxVisibleLanes) || 2)
  if (!placedEvents.length) return { visibleEvents: [], overflowBadges: [] }

  // Partition placedEvents into connected overlap clusters by visible intervals
  const sorted = [...placedEvents].sort(
    (a, b) => (a.visibleStartMin ?? minutes(a.start)) - (b.visibleStartMin ?? minutes(b.start)) ||
              (a.visibleEndMin ?? minutes(a.end)) - (b.visibleEndMin ?? minutes(b.end))
  )
  const clusters = []
  let current = []
  let clusterEnd = -1
  for (const ev of sorted) {
    const s = ev.visibleStartMin ?? minutes(ev.start)
    const e = ev.visibleEndMin ?? minutes(ev.end)
    if (current.length && s >= clusterEnd) {
      clusters.push(current)
      current = []
      clusterEnd = -1
    }
    current.push(ev)
    clusterEnd = Math.max(clusterEnd, e)
  }
  if (current.length) clusters.push(current)

  const visibleEvents = []
  const overflowBadges = []

  clusters.forEach((cluster, idx) => {
    const totalCols = Math.max(1, ...cluster.map((e) => Number(e.columns) || 1))
    if (totalCols <= cap) {
      for (const ev of cluster) {
        visibleEvents.push({ ...ev, displayLane: ev.lane, displayColumns: totalCols })
      }
      return
    }
    const kept = []
    const hidden = []
    for (const ev of cluster) {
      if ((ev.lane ?? 0) < cap) {
        kept.push({ ...ev, displayLane: ev.lane, displayColumns: cap })
      } else {
        hidden.push(ev)
      }
    }
    visibleEvents.push(...kept)
    if (hidden.length) {
      const topMin = Math.min(...hidden.map((e) => e.visibleStartMin ?? minutes(e.start)))
      const endMin = Math.max(...cluster.map((e) => e.visibleEndMin ?? minutes(e.end)))
      overflowBadges.push({
        id: `overlap-${cluster[0].date || 'day'}-${idx}-${topMin}`,
        date: cluster[0].date,
        topMin,
        endMin,
        hiddenCount: hidden.length,
        label: `+${hidden.length} more`,
        allEvents: cluster,
        hiddenEvents: hidden
      })
    }
  })

  return { visibleEvents, overflowBadges }
}

export function formatOutsideHoursLabel(count, positionOrExtCount, maybePosition) {
  // Backward-compatible signature:
  //   formatOutsideHoursLabel(count, 'before' | 'after')
  //   formatOutsideHoursLabel(completelyOutsideCount, totalExtendingCount, 'before' | 'after')
  let outsideCount = Number(count) || 0
  let totalExtending = outsideCount
  let position = positionOrExtCount
  if (typeof positionOrExtCount === 'number') {
    totalExtending = positionOrExtCount
    position = maybePosition
  }
  if (outsideCount > 0) {
    if (position === 'before') return outsideCount === 1 ? '+1 earlier event' : `+${outsideCount} earlier events`
    return outsideCount === 1 ? '+1 evening event' : `+${outsideCount} evening events`
  }
  if (totalExtending > 0) {
    return position === 'before' ? 'View earlier events' : 'View evening events'
  }
  return ''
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
