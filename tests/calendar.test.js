import test from 'node:test'
import assert from 'node:assert/strict'
import {weekStart,shiftDay,layoutEvents,eventError} from '../src/features/meetings/calendar.js'
test('calendar navigates across month and year boundaries',()=>{assert.equal(weekStart('2026-12-01'),'2026-11-30');assert.equal(shiftDay('2026-12-31',1),'2027-01-01')})
test('overlapping events get distinct lanes and adjacent events reuse space',()=>{const items=layoutEvents([{id:'a',start:'09:00',end:'10:00'},{id:'b',start:'09:30',end:'11:00'},{id:'c',start:'11:00',end:'12:00'}]);assert.equal(items[0].columns,2);assert.notEqual(items[0].lane,items[1].lane);assert.equal(items[2].columns,1)})
test('event editor rejects reverse times and off-grid events',()=>{const e={title:'Team meeting',date:'2026-12-01',start:'09:00',end:'10:00'};assert.equal(eventError(e),'');assert.ok(eventError({...e,end:'08:00'}));assert.ok(eventError({...e,start:'06:00'}));assert.ok(eventError({...e,title:'  '}))})
