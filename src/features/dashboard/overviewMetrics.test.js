import test from 'node:test'
import assert from 'node:assert/strict'
import { computeStatusDistribution, computeBudgetSummary } from './overviewMetrics.js'

function makeTasks(done, inProgress, review, todo) {
  return [
    ...Array.from({ length: done }, (_, i) => ({ id: `d-${i}`, status: 'Done' })),
    ...Array.from({ length: inProgress }, (_, i) => ({ id: `p-${i}`, status: 'In progress' })),
    ...Array.from({ length: review }, (_, i) => ({ id: `r-${i}`, status: 'Review' })),
    ...Array.from({ length: todo }, (_, i) => ({ id: `t-${i}`, status: 'To do' }))
  ]
}

test('computeStatusDistribution handles 0 tasks gracefully without NaN', () => {
  const res = computeStatusDistribution([])
  assert.equal(res.total, 0)
  assert.equal(res.completed, 0)
  assert.equal(res.remaining, 0)
  assert.equal(res.visibleSegments.length, 0)
  assert.equal(res.items.length, 4)
  for (const item of res.items) {
    assert.equal(item.count, 0)
    assert.equal(item.percent, 0)
    assert.equal(Number.isNaN(item.percent), false)
  }
})

test('computeStatusDistribution handles 1 task accurately', () => {
  const res = computeStatusDistribution([{ id: 1, status: 'In progress' }])
  assert.equal(res.total, 1)
  assert.equal(res.completed, 0)
  assert.equal(res.remaining, 1)
  assert.equal(res.visibleSegments.length, 1)
  assert.equal(res.visibleSegments[0].key, 'In progress')
  assert.equal(res.visibleSegments[0].percent, 100)
})

test('computeStatusDistribution handles 10, 20, 50, and 100 tasks with exact proportions and max 4 segments', () => {
  const cases = [
    { counts: [6, 2, 1, 1], expected: [60, 20, 10, 10] },     // 10 tasks
    { counts: [12, 4, 2, 2], expected: [60, 20, 10, 10] },    // 20 tasks
    { counts: [25, 15, 5, 5], expected: [50, 30, 10, 10] },   // 50 tasks
    { counts: [42, 28, 17, 13], expected: [42, 28, 17, 13] }  // 100 tasks
  ]
  for (const { counts, expected } of cases) {
    const res = computeStatusDistribution(makeTasks(...counts))
    assert.equal(res.total, counts.reduce((a, b) => a + b, 0))
    assert.ok(res.visibleSegments.length <= 4)
    assert.deepEqual(
      res.items.map((item) => Math.round(item.percent)),
      expected
    )
    const pctSum = res.items.reduce((sum, item) => sum + item.percent, 0)
    assert.ok(Math.abs(pctSum - 100) < 1e-9)
  }
})

test('computeBudgetSummary handles normal, zero-budget, and over-budget states', () => {
  const normal = computeBudgetSummary(500, 185)
  assert.equal(normal.remaining, 315)
  assert.equal(normal.remainingPct, 63)
  assert.equal(normal.overBudget, false)
  assert.equal(normal.arcs.length, 2)

  const zero = computeBudgetSummary(0, 0)
  assert.equal(zero.unallocated, true)
  assert.equal(zero.remaining, 0)
  assert.equal(zero.remainingPct, 0)
  assert.equal(zero.overBudget, false)
  assert.equal(zero.arcs.length, 0)

  const over = computeBudgetSummary(200, 265)
  assert.equal(over.unallocated, false)
  assert.equal(over.remaining, -65)
  assert.equal(over.overBudget, true)
  assert.equal(over.overBy, 65)
  assert.equal(over.remainingPct, 0)
  assert.equal(over.arcs.length, 1)
  assert.equal(over.arcs[0].fullRing, true)
})
