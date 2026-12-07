import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  partitionDayEventsForRange,
  layoutEventsInRange,
  computeEventBoxGeometry,
  formatOutsideHoursLabel,
  eventOutsideRangeTag
} from '../src/features/meetings/calendar.js'
import { eventsOnDay, moveEvent, eventInstants } from '../src/utils/dateTime.js'

const DAY_START = 7 * 60   // 07:00 = 420
const DAY_END = 21 * 60    // 21:00 = 1260
const FULL_START = 0       // 00:00
const FULL_END = 24 * 60   // 24:00 = 1440
const ROW_H = 64
const DAY_GRID_H = 14 * ROW_H   // 896px
const FULL_GRID_H = 24 * ROW_H  // 1536px

test('1. Event entirely within daytime hours renders unclipped with exact geometry', () => {
  const ev = { id: 'e1', title: 'Standup', date: '2026-12-10', start: '10:00', end: '12:00', kind: 'team' }
  const { before, visible, after } = partitionDayEventsForRange([ev], DAY_START, DAY_END)

  assert.equal(before.length, 0)
  assert.equal(after.length, 0)
  assert.equal(visible.length, 1)
  assert.equal(visible[0].clippedTop, false)
  assert.equal(visible[0].clippedBottom, false)

  const geom = computeEventBoxGeometry(visible[0], DAY_START, DAY_END, ROW_H)
  assert.equal(geom.top, 3 * ROW_H) // 10:00 is 3 hours after 07:00
  assert.equal(geom.height, 2 * ROW_H - 3)
  assert.ok(geom.top >= 0 && geom.top + geom.height <= DAY_GRID_H)
  assert.equal(eventOutsideRangeTag(ev, DAY_START, DAY_END), '')
})

test('2. Event starting before daytime hours (06:00-08:30) clips top cleanly and preserves original times', () => {
  const ev = { id: 'e-early', title: 'Early Prep', date: '2026-12-10', start: '06:00', end: '08:30', kind: 'team-tasks' }
  const { before, visible, after } = partitionDayEventsForRange([ev], DAY_START, DAY_END)

  assert.equal(before.length, 0)
  assert.equal(after.length, 0)
  assert.equal(visible.length, 1)
  assert.equal(visible[0].clippedTop, true)
  assert.equal(visible[0].clippedBottom, false)
  assert.equal(visible[0].visibleStartMin, DAY_START)
  assert.equal(visible[0].visibleEndMin, 8 * 60 + 30)
  assert.equal(visible[0].originalStart, '06:00')
  assert.equal(visible[0].originalEnd, '08:30')

  const geom = computeEventBoxGeometry(visible[0], DAY_START, DAY_END, ROW_H)
  assert.equal(geom.top, 0)
  assert.equal(geom.height, 1.5 * ROW_H - 3) // 90 min visible, NOT 150 min!
  assert.equal(eventOutsideRangeTag(ev, DAY_START, DAY_END), 'Starts early')
  // Stored event object stays completely unchanged
  assert.equal(ev.start, '06:00')
  assert.equal(ev.end, '08:30')
})

test('3. Event ending after daytime hours (20:15-22:00) stays strictly within daytime grid boundary', () => {
  const ev = { id: 'e-late', title: 'Project Setup', date: '2026-12-10', start: '20:15', end: '22:00', kind: 'team-tasks' }
  const { before, visible, after } = partitionDayEventsForRange([ev], DAY_START, DAY_END)

  assert.equal(before.length, 0)
  assert.equal(after.length, 0)
  assert.equal(visible.length, 1)
  assert.equal(visible[0].clippedTop, false)
  assert.equal(visible[0].clippedBottom, true)
  assert.equal(visible[0].visibleStartMin, 20 * 60 + 15)
  assert.equal(visible[0].visibleEndMin, DAY_END)
  assert.equal(visible[0].originalStart, '20:15')
  assert.equal(visible[0].originalEnd, '22:00')

  const geom = computeEventBoxGeometry(visible[0], DAY_START, DAY_END, ROW_H)
  assert.equal(geom.top, 13.25 * ROW_H) // 848px
  assert.equal(geom.height, 0.75 * ROW_H - 3) // 45px
  assert.ok(geom.top + geom.height <= DAY_GRID_H, 'Event must never extend beyond bottom of daytime grid')
  assert.equal(eventOutsideRangeTag(ev, DAY_START, DAY_END), 'Ends late')
  // Original stored times preserved
  assert.equal(ev.start, '20:15')
  assert.equal(ev.end, '22:00')
})

test('4. Events entirely outside daytime hours are excluded from grid and counted for boundary indicators', () => {
  const dayList = [
    { id: 'early-1', title: 'Pre-dawn deploy', date: '2026-12-10', start: '02:00', end: '03:30', kind: 'team-tasks' },
    { id: 'early-2', title: 'Morning jog', date: '2026-12-10', start: '05:30', end: '06:30', kind: 'personal' },
    { id: 'mid-1', title: 'Design review', date: '2026-12-10', start: '14:00', end: '15:00', kind: 'team' },
    { id: 'late-1', title: 'Late coding', date: '2026-12-10', start: '21:00', end: '22:30', kind: 'team-tasks' },
    { id: 'late-2', title: 'Night review', date: '2026-12-10', start: '22:30', end: '23:30', kind: 'team-tasks' },
    { id: 'late-3', title: 'Backup sync', date: '2026-12-10', start: '23:30', end: '23:55', kind: 'personal' }
  ]

  const dayPart = partitionDayEventsForRange(dayList, DAY_START, DAY_END)
  assert.equal(dayPart.before.length, 2)
  assert.equal(dayPart.visible.length, 1)
  assert.equal(dayPart.visible[0].id, 'mid-1')
  assert.equal(dayPart.after.length, 3)

  assert.equal(formatOutsideHoursLabel(dayPart.before.length, 'before'), '+2 earlier events')
  assert.equal(formatOutsideHoursLabel(1, 'before'), '+1 earlier event')
  assert.equal(formatOutsideHoursLabel(dayPart.after.length, 'after'), '+3 evening events')
  assert.equal(formatOutsideHoursLabel(1, 'after'), '+1 evening event')

  assert.equal(eventOutsideRangeTag(dayList[0], DAY_START, DAY_END), 'Earlier')
  assert.equal(eventOutsideRangeTag(dayList[3], DAY_START, DAY_END), 'Evening')

  // Switching to Full 24h renders all 6 events inside [0, 1536] with zero outside counts and zero mutation
  const fullPart = partitionDayEventsForRange(dayList, FULL_START, FULL_END)
  assert.equal(fullPart.before.length, 0)
  assert.equal(fullPart.after.length, 0)
  assert.equal(fullPart.visible.length, 6)
  for (const v of fullPart.visible) {
    const geom = computeEventBoxGeometry(v, FULL_START, FULL_END, ROW_H)
    assert.ok(geom.top >= 0 && geom.top + geom.height <= FULL_GRID_H)
    assert.equal(v.clippedTop, false)
    assert.equal(v.clippedBottom, false)
  }
  assert.equal(eventOutsideRangeTag(dayList[3], FULL_START, FULL_END), '')
})

test('5. Cross-midnight event renders its proper portion on both days in Daytime and Full 24h modes', () => {
  const overnight = {
    id: 'ov-1',
    title: 'Hackathon Night Shift',
    date: '2026-12-10',
    endDate: '2026-12-11',
    start: '22:30',
    end: '01:30',
    kind: 'team',
    timeZone: 'Asia/Kuala_Lumpur'
  }

  const dec10 = eventsOnDay([overnight], '2026-12-10')
  const dec11 = eventsOnDay([overnight], '2026-12-11')
  assert.equal(dec10.length, 1)
  assert.equal(dec10[0].start, '22:30')
  assert.equal(dec10[0].end, '24:00')
  assert.equal(dec11.length, 1)
  assert.equal(dec11[0].start, '00:00')
  assert.equal(dec11[0].end, '01:30')

  // In Daytime mode: Dec 10 portion is counted under evening events; Dec 11 portion under earlier events
  const d10Day = partitionDayEventsForRange(dec10, DAY_START, DAY_END)
  const d11Day = partitionDayEventsForRange(dec11, DAY_START, DAY_END)
  assert.equal(d10Day.after.length, 1)
  assert.equal(d10Day.visible.length, 0)
  assert.equal(d11Day.before.length, 1)
  assert.equal(d11Day.visible.length, 0)

  // In Full 24h mode: both halves position cleanly inside [0, 1536]
  const d10Full = partitionDayEventsForRange(dec10, FULL_START, FULL_END)
  const d11Full = partitionDayEventsForRange(dec11, FULL_START, FULL_END)
  const g10 = computeEventBoxGeometry(d10Full.visible[0], FULL_START, FULL_END, ROW_H)
  const g11 = computeEventBoxGeometry(d11Full.visible[0], FULL_START, FULL_END, ROW_H)
  assert.equal(g10.top, 22.5 * ROW_H)
  assert.ok(g10.top + g10.height <= FULL_GRID_H)
  assert.equal(g11.top, 0)
  assert.equal(g11.height, 1.5 * ROW_H - 3)
})

test('6. Dragging a partially visible event preserves full original duration and never shortens it', () => {
  const partialLate = {
    id: 'ev-drag',
    title: 'Late Architecture Session',
    date: '2026-12-10',
    endDate: '2026-12-10',
    start: '20:15',
    end: '22:00',
    kind: 'team-tasks',
    timeZone: 'Asia/Kuala_Lumpur'
  }
  const origInst = eventInstants(partialLate)
  const origDuration = Date.parse(origInst.endsAt) - Date.parse(origInst.startsAt)
  assert.equal(origDuration, 105 * 60 * 1000)

  // Move to 19:00 on the same day -> must keep full 105-minute duration (19:00-20:45), NOT truncated to 45 min
  const moved = moveEvent(partialLate, '2026-12-10', '19:00')
  assert.equal(moved.start, '19:00')
  assert.equal(moved.end, '20:45')
  assert.equal(Date.parse(moved.endsAt) - Date.parse(moved.startsAt), origDuration)
})

test('7. Overlapping events in visible range compute lanes on visible intervals without off-screen distortion', () => {
  const list = [
    { id: 'a', title: 'Early overlap', date: '2026-12-10', start: '06:00', end: '08:00', kind: 'team-tasks' },
    { id: 'b', title: 'Morning block', date: '2026-12-10', start: '07:30', end: '09:00', kind: 'team-tasks' },
    { id: 'c', title: 'Afternoon block', date: '2026-12-10', start: '14:00', end: '16:00', kind: 'team-tasks' }
  ]
  const { visible } = partitionDayEventsForRange(list, DAY_START, DAY_END)
  const placed = layoutEventsInRange(visible)
  assert.equal(placed.length, 3)
  assert.equal(placed.find((e) => e.id === 'a').columns, 2)
  assert.equal(placed.find((e) => e.id === 'b').columns, 2)
  assert.equal(placed.find((e) => e.id === 'c').columns, 1)
})

test('8. Schedule template and CSS enforce grid containment, continuation cues, outside-hours bars, and dark-mode parity', () => {
  const meetingsVue = readFileSync(new URL('../src/features/meetings/MeetingsPage.vue', import.meta.url), 'utf8')
  const expCss = readFileSync(new URL('../src/experience.css', import.meta.url), 'utf8')
  const themesCss = readFileSync(new URL('../src/themes.css', import.meta.url), 'utf8')

  assert.match(meetingsVue, /outside-hours-bar outside-hours-top/)
  assert.match(meetingsVue, /outside-hours-bar outside-hours-bottom/)
  assert.match(meetingsVue, /revealOutsideHours\(day,'before'\)/)
  assert.match(meetingsVue, /revealOutsideHours\(day,'after'\)/)
  assert.match(meetingsVue, /event-continue-tag top/)
  assert.match(meetingsVue, /event-continue-tag bottom/)
  assert.match(meetingsVue, /agenda-outside-badge/)
  assert.doesNotMatch(meetingsVue, /setTimeframe\('full',\s*true\)/)
  assert.match(expCss, /\.calendar-day\s*\{[^}]*overflow:\s*hidden/)
  assert.match(expCss, /\.calendar-event\.clipped-bottom/)
  assert.match(expCss, /\.outside-hours-pill/)
  assert.match(themesCss, /midnight-aurora.*outside-hours-pill/)
  assert.match(themesCss, /midnight-aurora.*clipped-bottom/)
})
