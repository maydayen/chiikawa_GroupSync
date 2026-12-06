/**
 * Pure Overview presentation calculations (strictly read-only over existing store data).
 */

export const STATUS_SEGMENTS = [
  { key: 'Done', label: 'Complete', className: 'seg-done', color: '#7FC9A1' },
  { key: 'In progress', label: 'In progress', className: 'seg-progress', color: '#7C97C9' },
  { key: 'Review', label: 'Review', className: 'seg-review', color: '#D8B268' },
  { key: 'To do', label: 'To do', className: 'seg-todo', color: '#A8B2C1' }
]

/**
 * Compute proportional 4-status distribution for any number of tasks (0..N).
 * Never emits more than 4 segments and never applies artificial min-widths.
 */
export function computeStatusDistribution(tasks = []) {
  const list = Array.isArray(tasks) ? tasks : []
  const total = list.length
  const counts = {
    Done: 0,
    'In progress': 0,
    Review: 0,
    'To do': 0
  }

  for (const task of list) {
    const status = task?.status
    if (status === 'Done') counts.Done += 1
    else if (status === 'In progress') counts['In progress'] += 1
    else if (status === 'Review') counts.Review += 1
    else counts['To do'] += 1
  }

  const items = STATUS_SEGMENTS.map((seg) => {
    const count = counts[seg.key]
    const percent = total > 0 ? (count / total) * 100 : 0
    return {
      ...seg,
      count,
      percent
    }
  })

  return {
    total,
    completed: counts.Done,
    remaining: Math.max(0, total - counts.Done),
    items,
    visibleSegments: items.filter((seg) => seg.count > 0)
  }
}

/**
 * Compute Overview budget card summary + compact SVG donut arcs.
 * Safely handles zero-budget and over-budget states without NaN or invalid arcs.
 */
export function computeBudgetSummary(rawBudget, rawSpent) {
  const budget = Math.max(0, Number(rawBudget) || 0)
  const spent = Math.max(0, Number(rawSpent) || 0)
  const unallocated = budget <= 0
  const remaining = budget - spent
  const overBudget = budget > 0 ? spent > budget : spent > 0
  const overBy = overBudget ? Math.max(0, spent - budget) : 0
  const remainingPct = budget > 0 ? Math.max(0, Math.min(100, Math.round((Math.max(0, remaining) / budget) * 100))) : 0
  const spentPct = budget > 0 ? Math.min(100, Math.round((spent / budget) * 100)) : spent > 0 ? 100 : 0

  const clampedSpent = budget > 0 ? Math.min(spent, budget) : spent > 0 ? 1 : 0
  const clampedRemaining = budget > 0 ? Math.max(0, budget - spent) : 0
  const total = clampedSpent + clampedRemaining

  const TAU = Math.PI * 2
  const SIZE = 64
  const CX = SIZE / 2
  const CY = SIZE / 2
  const R = 28
  const INNER = 19
  const GAP = total > 0 && clampedSpent > 0 && clampedRemaining > 0 ? 0.04 : 0
  const COLORS = {
    spent: overBudget ? '#C86D6D' : '#7FC9A1',
    remaining: '#DCE4F5'
  }

  const arcs = []
  let start = -Math.PI / 2
  for (const part of [
    { key: 'spent', value: clampedSpent },
    { key: 'remaining', value: clampedRemaining }
  ]) {
    if (part.value <= 0 || total <= 0) continue
    const sweep = (part.value / total) * TAU
    if (sweep >= TAU - 0.001) {
      arcs.push({ key: part.key, color: COLORS[part.key], fullRing: true })
      continue
    }
    const a0 = start + GAP / 2
    const a1 = start + sweep - GAP / 2
    start += sweep
    const large = sweep - GAP > Math.PI ? 1 : 0
    const x0 = CX + R * Math.cos(a0)
    const y0 = CY + R * Math.sin(a0)
    const x1 = CX + R * Math.cos(a1)
    const y1 = CY + R * Math.sin(a1)
    const xi0 = CX + INNER * Math.cos(a1)
    const yi0 = CY + INNER * Math.sin(a1)
    const xi1 = CX + INNER * Math.cos(a0)
    const yi1 = CY + INNER * Math.sin(a0)
    arcs.push({
      key: part.key,
      color: COLORS[part.key],
      fullRing: false,
      d: `M ${x0} ${y0} A ${R} ${R} 0 ${large} 1 ${x1} ${y1} L ${xi0} ${yi0} A ${INNER} ${INNER} 0 ${large} 0 ${xi1} ${yi1} Z`
    })
  }

  return {
    budget,
    spent,
    unallocated,
    remaining,
    overBudget,
    overBy,
    remainingPct,
    spentPct,
    arcs
  }
}
