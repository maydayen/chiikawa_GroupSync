import test from 'node:test'
import assert from 'node:assert/strict'
import {progress,overdue,mascotState} from '../src/stores/metrics.js'
test('empty projects start at zero without an overdue warning',()=>{assert.equal(progress([]),0);assert.equal(mascotState([],'2026-12-01'),'normal')})
test('completed and due-today tasks are not overdue',()=>{const tasks=[{status:'Done',due:'2026-11-01'},{status:'To do',due:'2026-12-01'},{status:'In progress',due:'2026-11-30'}];assert.equal(progress(tasks),33);assert.equal(overdue(tasks,'2026-12-01').length,1);assert.equal(mascotState(tasks,'2026-12-01'),'warning')})
test('completion celebrates and several overdue tasks escalate',()=>{assert.equal(mascotState([{status:'Done',due:'2026-11-01'}],'2026-12-01'),'success');assert.equal(mascotState(Array(3).fill({status:'To do',due:'2026-11-01'}),'2026-12-01'),'urgent')})
