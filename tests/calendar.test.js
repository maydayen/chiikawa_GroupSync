import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import {weekStart,shiftDay,layoutEvents,eventError} from '../src/features/meetings/calendar.js'
import { useCalendarStore } from '../src/stores/calendar.js'
test('calendar navigates across month and year boundaries',()=>{assert.equal(weekStart('2026-12-01'),'2026-11-30');assert.equal(shiftDay('2026-12-31',1),'2027-01-01')})
test('overlapping events get distinct lanes and adjacent events reuse space',()=>{const items=layoutEvents([{id:'a',start:'09:00',end:'10:00'},{id:'b',start:'09:30',end:'11:00'},{id:'c',start:'11:00',end:'12:00'}]);assert.equal(items[0].columns,2);assert.notEqual(items[0].lane,items[1].lane);assert.equal(items[2].columns,1)})
test('event editor rejects invalid times and allows valid full-day events',()=>{const e={title:'Team meeting',date:'2026-12-01',start:'09:00',end:'10:00'};assert.equal(eventError(e),'');assert.ok(eventError({...e,end:'08:00'}));assert.equal(eventError({...e,start:'06:00'}),'');assert.ok(eventError({...e,start:'25:00'}));assert.equal(eventError({...e,start:'23:30',end:'00:30',endDate:'2026-12-02'}),'');assert.ok(eventError({...e,title:'  '}))})

test('changing block color updates the existing event or team-task block without duplicating', async () => {
  setActivePinia(createPinia())
  const cal = useCalendarStore()
  const initialCount = cal.events.length
  const kickoff = cal.events.find((e) => e.id === 'kickoff')
  await cal.save({ ...kickoff, color: '#9FD682' })
  assert.equal(cal.events.length, initialCount)
  assert.equal(cal.events.find((e) => e.id === 'kickoff')?.color, '#9FD682')

  // Editing a team-task block links it cleanly to one saved event and updates in-place on subsequent color edits
  const savedTask = await cal.save({
    id: 'team-task-42',
    project: 'campus',
    title: 'Design system',
    date: '2026-12-02',
    start: '09:00',
    end: '10:00',
    kind: 'team-tasks',
    color: '#FF93A5'
  })
  assert.equal(cal.hasLinkedTaskEvent('campus', '42'), true)
  assert.equal(cal.events.length, initialCount + 1)
  assert.equal(savedTask.color, '#FF93A5')

  await cal.save({ ...savedTask, color: '#FFE169' })
  assert.equal(cal.events.length, initialCount + 1)
  assert.equal(cal.events.find((e) => e.id === savedTask.id)?.color, '#FFE169')
})
