import { eventsOnDay } from '../../utils/dateTime.js'
import { computed } from 'vue'
import { minutes } from './calendar.js'

// Computes per-member hourly availability for the team grid.
// rows: availability store rows for the current project
// events: calendar events for the current project
// members: project.members
export function useTeamAvailability(rows, events, members) {
  function memberRows(memberId) {
    return rows.value.filter((r) => r.userId === memberId)
  }

  // 'busy' | 'available' | 'none' for a member on a day+hour
  function memberHourState(memberId, day, hour, endHourArg = null) {
    const start = typeof hour === 'string' ? hour : String(hour).padStart(2, '0') + ':00'
    const end = typeof endHourArg === 'string' ? endHourArg : String((typeof hour === 'string' ? parseInt(hour) : hour) + 1).padStart(2, '0') + ':00'
    const blocks = eventsOnDay(memberRows(memberId),day).filter((r) => r.start < end && r.end > start)
    if (blocks.some((b) => b.kind === 'busy')) return 'busy'
    if (blocks.some((b) => b.kind === 'available')) return 'available'
    return 'none'
  }

  function memberDayEntries(memberId, day) {
    return eventsOnDay(memberRows(memberId),day).sort((a, b) => a.start.localeCompare(b.start))
  }

  function daySummary(memberId, day) {
    const entries = memberDayEntries(memberId, day)
    if (!entries.length) return 'Free all day'
    return entries.map((r) => (r.kind === 'busy' ? 'Busy' : 'Free') + ' ' + r.start + '–' + r.end + (r.note ? ' (' + r.note + ')' : '')).join(', ')
  }

  // Free members for a day+hour: not busy, and calendar events don't cover them.
  // Team/shared events mark everyone busy; personal events only mark their owner busy.
  function freeMembers(day, hour, endHourArg = null) {
    const start = typeof hour === 'string' ? hour : String(hour).padStart(2, '0') + ':00'
    const end = typeof endHourArg === 'string' ? endHourArg : String((typeof hour === 'string' ? parseInt(hour) : hour) + 1).padStart(2, '0') + ':00'
    const overlapping = eventsOnDay(events.value || [], day).filter(
      (e) => minutes(e.start) < minutes(end) && minutes(e.end) > minutes(start)
    )
    const sharedBusy = overlapping.some((e) => e.kind !== 'personal' && e.kind !== 'focus')
    return (members.value || []).filter((m) => {
      const state = memberHourState(m.id || m.name, day, hour, endHourArg)
      if (state === 'busy') return false
      if (sharedBusy && state !== 'available') return false
      const personalBusy = overlapping.some((e) => {
        if (e.kind !== 'personal' && e.kind !== 'focus') return false
        if (e.createdById && m.id) return String(e.createdById) === String(m.id)
        const owner = String(e.owner || e.createdBy || '').trim().toLowerCase()
        if (!owner) return false
        return owner === String(m.name || '').trim().toLowerCase()
      })
      if (personalBusy && state !== 'available') return false
      return true
    })
  }

  // True when at least one member explicitly marked themselves available.
  function hasExplicitFree(day, start, end) {
    return eventsOnDay(rows.value,day).some((r) => r.kind === 'available' && r.start <= start && r.end >= end)
  }

  const memberById = computed(() => {
    const map = {}
    for (const m of members.value || []) map[m.id || m.name] = m
    return map
  })

  return { memberRows, memberHourState, memberDayEntries, daySummary, freeMembers, hasExplicitFree, memberById }
}
