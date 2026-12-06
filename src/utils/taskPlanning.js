import { daysBetween, isDateOnly, shiftDay, todayKey } from './dateTime.js'

// =============================================================================
// Synkita Adaptive AI Task Planning — Phase 1 Domain Model
// Separates official deadlines from AI target dates, models per-user
// productivity working styles, and deterministically classifies task target
// status without conflating missed personal targets with official overdue state.
// =============================================================================

export const WORKING_STYLES = Object.freeze([
  {
    id: 'early_planner',
    label: 'Early Planner',
    shortLabel: 'Early (~48h)',
    defaultBufferHours: 48,
    summary: 'Prefers finishing roughly 48 hours before the official deadline for calm review.'
  },
  {
    id: 'balanced',
    label: 'Balanced',
    shortLabel: 'Balanced (~24h)',
    defaultBufferHours: 24,
    isDefault: true,
    summary: 'Prefers finishing roughly 24 hours before the official deadline with steady pacing.'
  },
  {
    id: 'deadline_focused',
    label: 'Deadline-Focused',
    shortLabel: 'Deadline-Focused (~5h)',
    defaultBufferHours: 5,
    summary: 'Prefers working closer to the deadline with an initial ~5-hour safety buffer when feasible.'
  },
  {
    id: 'custom',
    label: 'Custom',
    shortLabel: 'Custom buffer',
    defaultBufferHours: 24,
    summary: 'Define your own preferred completion buffer in hours before official deadlines.'
  }
])

export const WORKING_STYLE_IDS = Object.freeze(WORKING_STYLES.map((s) => s.id))

export const TASK_TARGET_STATUSES = Object.freeze({
  ON_TRACK: 'On Track',
  TARGET_APPROACHING: 'Target Approaching',
  TARGET_MISSED: 'Target Missed',
  REPLANNING_REQUIRED: 'Replanning Required',
  REPLANNED: 'Replanned',
  OFFICIALLY_OVERDUE: 'Officially Overdue',
  COMPLETED: 'Completed'
})

export const DEFAULT_PRODUCTIVITY_PREFS = Object.freeze({
  workingStyle: 'balanced',
  customBufferHours: 24,
  preferredWorkStart: '09:00',
  preferredWorkEnd: '21:00',
  preferredSessionMinutes: 90,
  maxDailyWorkloadHours: 4,
  skills: [],
  taskPreferences: ''
})

const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

function clampNumber(value, min, max, fallback) {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.min(max, Math.max(min, num))
}

function normalizeTime(value, fallback) {
  const raw = String(value || '').trim().slice(0, 5)
  return HHMM_RE.test(raw) ? raw : fallback
}

export function normalizeSkills(raw) {
  if (Array.isArray(raw)) {
    return [...new Set(raw.map((s) => String(s || '').trim()).filter(Boolean))].slice(0, 20)
  }
  if (typeof raw === 'string') {
    return [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))].slice(0, 20)
  }
  return []
}

export function normalizeProductivityPrefs(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const styleCandidate = String(src.workingStyle || src.working_style || 'balanced').trim()
  const workingStyle = WORKING_STYLE_IDS.includes(styleCandidate) ? styleCandidate : 'balanced'

  const customBufferHours = Math.round(
    clampNumber(
      src.customBufferHours ?? src.custom_buffer_hours,
      1,
      336,
      DEFAULT_PRODUCTIVITY_PREFS.customBufferHours
    )
  )
  const preferredWorkStart = normalizeTime(
    src.preferredWorkStart ?? src.preferred_work_start,
    DEFAULT_PRODUCTIVITY_PREFS.preferredWorkStart
  )
  const preferredWorkEnd = normalizeTime(
    src.preferredWorkEnd ?? src.preferred_work_end,
    DEFAULT_PRODUCTIVITY_PREFS.preferredWorkEnd
  )
  const preferredSessionMinutes = Math.round(
    clampNumber(
      src.preferredSessionMinutes ?? src.preferred_session_minutes,
      15,
      240,
      DEFAULT_PRODUCTIVITY_PREFS.preferredSessionMinutes
    )
  )
  const maxDailyWorkloadHours = Math.round(
    clampNumber(
      src.maxDailyWorkloadHours ?? src.max_daily_workload_hours,
      0.5,
      16,
      DEFAULT_PRODUCTIVITY_PREFS.maxDailyWorkloadHours
    ) * 10
  ) / 10

  return {
    workingStyle,
    customBufferHours,
    preferredWorkStart,
    preferredWorkEnd,
    preferredSessionMinutes,
    maxDailyWorkloadHours,
    skills: normalizeSkills(src.skills),
    taskPreferences: String(src.taskPreferences ?? src.task_preferences ?? '').trim().slice(0, 300)
  }
}

export function productivityPrefsToDb(userId, prefs = {}) {
  const normalized = normalizeProductivityPrefs(prefs)
  return {
    user_id: userId,
    working_style: normalized.workingStyle,
    custom_buffer_hours: normalized.workingStyle === 'custom' ? normalized.customBufferHours : null,
    preferred_work_start: normalized.preferredWorkStart,
    preferred_work_end: normalized.preferredWorkEnd,
    preferred_session_minutes: normalized.preferredSessionMinutes,
    max_daily_workload_hours: normalized.maxDailyWorkloadHours,
    skills: normalized.skills,
    task_preferences: normalized.taskPreferences
  }
}

export function productivityPrefsFromDb(row) {
  if (!row || typeof row !== 'object') return { ...DEFAULT_PRODUCTIVITY_PREFS, skills: [] }
  return normalizeProductivityPrefs({
    workingStyle: row.working_style,
    customBufferHours: row.custom_buffer_hours ?? DEFAULT_PRODUCTIVITY_PREFS.customBufferHours,
    preferredWorkStart: row.preferred_work_start,
    preferredWorkEnd: row.preferred_work_end,
    preferredSessionMinutes: row.preferred_session_minutes,
    maxDailyWorkloadHours: row.max_daily_workload_hours,
    skills: row.skills,
    taskPreferences: row.task_preferences
  })
}

export function getWorkingStyleMeta(styleId) {
  return WORKING_STYLES.find((s) => s.id === styleId) || WORKING_STYLES[1]
}

/**
 * Resolve the user's flexible preferred completion buffer in hours.
 * Defaults to Balanced (24 hours) when no saved preference exists.
 */
export function resolvePreferredBufferHours(prefs = null) {
  const normalized = normalizeProductivityPrefs(prefs || DEFAULT_PRODUCTIVITY_PREFS)
  if (normalized.workingStyle === 'custom') {
    return normalized.customBufferHours
  }
  return getWorkingStyleMeta(normalized.workingStyle).defaultBufferHours
}

/**
 * Parse task effort from numeric hours or text ("2h", "1.5h", "1d").
 */
export function parseEffortHours(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.round(value * 100) / 100
  }
  const str = String(value).trim()
  if (/^\d+(?:\.\d+)?$/.test(str)) {
    return Math.round(Number(str) * 100) / 100
  }
  const match = /^\s*(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|d|day|days)\b/i.exec(str)
  if (!match) return fallback
  const num = Number(match[1])
  if (!Number.isFinite(num)) return fallback
  const hours = match[2].toLowerCase().startsWith('d') ? num * 6 : num
  return Math.round(hours * 100) / 100
}

/**
 * Convert a preferred buffer in hours into calendar lead days before the
 * official deadline date:
 * - Early Planner (48h) -> 2 days earlier
 * - Balanced (24h) -> 1 day earlier
 * - Deadline-Focused (5h) -> 0 calendar days earlier (same-day with 5h buffer
 *   before end-of-day) UNLESS review/dependency constraints require earlier.
 * - Custom (N hours): >= 12h maps to ceil(N / 24) days earlier; < 12h maps to
 *   same-day with N-hour buffer when feasible.
 */
export function bufferHoursToLeadDays(bufferHours) {
  const hours = clampNumber(bufferHours, 1, 336, 24)
  if (hours < 12) return 0
  return Math.max(1, Math.ceil(hours / 24))
}

/**
 * Compute an adaptive AI completion target date separate from the official
 * deadline. Personal preferences are treated as flexible and are overridden by
 * official deadlines, task dependencies, review buffers, and realistic capacity.
 *
 * Never modifies the official deadline. Reports scheduling risk explicitly when
 * no earlier feasible target exists instead of inventing available time.
 */
export function computeRecommendedTargetDate({
  officialDeadline,
  prefs = DEFAULT_PRODUCTIVITY_PREFS,
  today = todayKey(),
  estimatedHours = null,
  prerequisiteTargets = [],
  downstreamTargets = [],
  reviewBufferHours = 0
} = {}) {
  const normalizedPrefs = normalizeProductivityPrefs(prefs)
  const preferredBufferHours = resolvePreferredBufferHours(normalizedPrefs)

  if (!isDateOnly(officialDeadline)) {
    return {
      officialDeadline: '',
      targetDate: '',
      bufferHoursApplied: 0,
      preferredBufferHours,
      feasible: false,
      overriddenByDependency: false,
      schedulingRisk: 'No valid official deadline provided; cannot calculate a target date.'
    }
  }

  const totalRunwayDays = daysBetween(today, officialDeadline)
  const requiredHours = parseEffortHours(estimatedHours, 2)
  const dailyCap = normalizedPrefs.maxDailyWorkloadHours || 4
  const requiredWorkDays = Math.max(1, Math.ceil(requiredHours / dailyCap))

  // Compute ideal buffer days from personal style + mandatory review buffer.
  // Default (Balanced / Early Planner) always targets strictly earlier than
  // officialDeadline when runway allows; Deadline-Focused (~5h) may target
  // same day ONLY if no downstream dependency or review buffer forces earlier.
  const effectiveMinBufferHours = Math.max(preferredBufferHours, clampNumber(reviewBufferHours, 0, 168, 0))
  const idealLeadDays = bufferHoursToLeadDays(effectiveMinBufferHours)
  let targetDate = shiftDay(officialDeadline, -idealLeadDays)
  let overriddenByDependency = false
  const riskNotes = []

  // 1. Downstream dependencies override personal working style:
  // if a dependent task requires this prerequisite earlier, pull target earlier.
  const validDownstream = (Array.isArray(downstreamTargets) ? downstreamTargets : []).filter(isDateOnly).sort()
  if (validDownstream.length) {
    const earliestDownstream = validDownstream[0]
    const requiredBeforeDownstream = shiftDay(earliestDownstream, -1)
    if (requiredBeforeDownstream < targetDate) {
      targetDate = requiredBeforeDownstream
      overriddenByDependency = true
    }
  }

  // 2. Prerequisite floor: cannot realistically finish before prerequisites complete.
  const validPrereqs = (Array.isArray(prerequisiteTargets) ? prerequisiteTargets : []).filter(isDateOnly).sort()
  const latestPrereq = validPrereqs.length ? validPrereqs[validPrereqs.length - 1] : null
  const earliestPossibleStart = latestPrereq && latestPrereq > today ? latestPrereq : today
  const earliestFeasibleFinish = shiftDay(earliestPossibleStart, Math.max(0, requiredWorkDays - 1))

  if (latestPrereq && targetDate < earliestFeasibleFinish) {
    overriddenByDependency = true
    targetDate = earliestFeasibleFinish
  }

  // 3. Never schedule target earlier than today if deadline is still upcoming;
  // clamp to earliestFeasibleFinish (or officialDeadline if tight) and flag risk.
  if (targetDate < today) {
    targetDate = totalRunwayDays >= 1 ? shiftDay(officialDeadline, -1) : officialDeadline
    if (targetDate < today) targetDate = today
  }

  // 4. Never allow targetDate to exceed officialDeadline.
  if (targetDate > officialDeadline) {
    targetDate = officialDeadline
  }

  // 5. Feasibility and scheduling risk checks (never invent unavailable time).
  let feasible = true
  if (totalRunwayDays < 0) {
    feasible = false
    riskNotes.push(`Official deadline (${officialDeadline}) has already passed.`)
  } else if (latestPrereq && earliestFeasibleFinish > officialDeadline) {
    feasible = false
    riskNotes.push(
      `Prerequisite finishes ${latestPrereq}; ${requiredHours}h of work (~${requiredWorkDays}d at ${dailyCap}h/day) cannot finish before official deadline ${officialDeadline}.`
    )
  } else {
    const availableDays = Math.max(0, daysBetween(earliestPossibleStart, officialDeadline) + 1)
    const maxCapacityHours = availableDays * dailyCap
    if (requiredHours > maxCapacityHours) {
      feasible = false
      riskNotes.push(
        `Estimated effort (${requiredHours}h) exceeds realistic capacity (${maxCapacityHours}h across ${availableDays} day(s) at ${dailyCap}h/day) before ${officialDeadline}.`
      )
    } else if (idealLeadDays > 0 && targetDate === officialDeadline) {
      feasible = false
      riskNotes.push(
        `No earlier feasible target before official deadline ${officialDeadline} for preferred ${preferredBufferHours}h buffer.`
      )
    }
  }

  // Downstream conflict check: if prerequisite floor pushed target past downstream requirement
  if (validDownstream.length && targetDate >= validDownstream[0]) {
    feasible = false
    riskNotes.push(
      `Target ${targetDate} conflicts with dependent task scheduled for ${validDownstream[0]}.`
    )
  }

  const appliedDays = Math.max(0, daysBetween(targetDate, officialDeadline) ?? 0)
  const bufferHoursApplied = appliedDays > 0
    ? appliedDays * 24
    : (normalizedPrefs.workingStyle === 'deadline_focused' || (normalizedPrefs.workingStyle === 'custom' && preferredBufferHours < 12))
      ? Math.min(preferredBufferHours, 11)
      : 0

  return {
    officialDeadline,
    targetDate,
    bufferHoursApplied,
    preferredBufferHours,
    feasible,
    overriddenByDependency,
    schedulingRisk: riskNotes.join(' ') || null
  }
}

/**
 * Return the active target date for a task: revisedTargetDate takes precedence
 * over original targetDate (while both remain preserved separately from due).
 */
export function getActiveTargetDate(task) {
  if (!task || typeof task !== 'object') return ''
  if (isDateOnly(task.revisedTargetDate)) return task.revisedTargetDate
  if (isDateOnly(task.targetDate)) return task.targetDate
  return ''
}

/**
 * Build an immutable planning/revision history entry.
 */
export function buildPlanningHistoryEntry({
  type = 'target_set',
  previousTarget = '',
  newTarget = '',
  reason = '',
  actor = 'system',
  at = new Date().toISOString()
} = {}) {
  return {
    type,
    previousTarget: isDateOnly(previousTarget) ? previousTarget : '',
    newTarget: isDateOnly(newTarget) ? newTarget : '',
    reason: String(reason || '').trim(),
    actor: String(actor || 'system').trim(),
    at
  }
}

/**
 * Produce an updated task patch for a target revision while:
 * - Preserving the original `targetDate`
 * - Never modifying `due` (official deadline)
 * - Appending to `planningHistory`
 */
export function applyTargetRevision(task, { revisedTargetDate, reason = '', actor = 'user', at = new Date().toISOString() } = {}) {
  if (!isDateOnly(revisedTargetDate)) {
    throw new Error('Revised target date must be a valid YYYY-MM-DD date.')
  }
  const officialDeadline = isDateOnly(task?.due) ? task.due : ''
  if (officialDeadline && revisedTargetDate > officialDeadline) {
    throw new Error(`Revised target (${revisedTargetDate}) cannot be later than official deadline (${officialDeadline}).`)
  }
  const originalTarget = isDateOnly(task?.targetDate) ? task.targetDate : ''
  const previousActive = getActiveTargetDate(task)
  const existingHistory = Array.isArray(task?.planningHistory) ? task.planningHistory : []
  const entry = buildPlanningHistoryEntry({
    type: 'replan',
    previousTarget: previousActive,
    newTarget: revisedTargetDate,
    reason,
    actor,
    at
  })

  return {
    targetDate: originalTarget || previousActive || revisedTargetDate,
    revisedTargetDate,
    planningHistory: [...existingHistory, entry]
  }
}

/**
 * Deterministically classify a task into one of the 7 adaptive planning states:
 *   - Completed
 *   - Officially Overdue
 *   - Replanning Required
 *   - Target Missed
 *   - Replanned
 *   - Target Approaching
 *   - On Track
 *
 * Critical invariant: a missed AI/personal target date MUST NOT classify a task
 * as Officially Overdue while the official deadline has not yet passed.
 */
export function classifyTaskStatus(task, { today = todayKey(), maxDailyWorkloadHours = 4 } = {}) {
  const officialDeadline = isDateOnly(task?.due) ? task.due : ''
  const activeTarget = getActiveTargetDate(task)
  const daysToDeadline = officialDeadline ? daysBetween(today, officialDeadline) : null
  const daysToTarget = activeTarget ? daysBetween(today, activeTarget) : null
  const remainingHours = parseEffortHours(
    task?.remainingHours ?? task?.estimatedHours ?? task?.effort,
    null
  )

  if (task?.status === 'Done') {
    return {
      status: TASK_TARGET_STATUSES.COMPLETED,
      tone: 'done',
      activeTarget,
      officialDeadline,
      daysToTarget,
      daysToDeadline,
      isTargetMissed: false,
      isOfficiallyOverdue: false,
      needsReplanning: false,
      reason: 'Task completed.'
    }
  }

  // 1. Official deadline passed -> Officially Overdue
  if (officialDeadline && daysToDeadline !== null && daysToDeadline < 0) {
    return {
      status: TASK_TARGET_STATUSES.OFFICIALLY_OVERDUE,
      tone: 'overdue',
      activeTarget,
      officialDeadline,
      daysToTarget,
      daysToDeadline,
      isTargetMissed: Boolean(activeTarget && daysToTarget !== null && daysToTarget < 0),
      isOfficiallyOverdue: true,
      needsReplanning: true,
      reason: `Passed official deadline (${officialDeadline}).`
    }
  }

  const targetExceedsDeadline = Boolean(activeTarget && officialDeadline && activeTarget > officialDeadline)
  const isTargetMissed = Boolean(activeTarget && daysToTarget !== null && daysToTarget < 0)
  const dailyCap = clampNumber(maxDailyWorkloadHours, 0.5, 16, 4)
  const remainingDaysUntilDeadline = daysToDeadline !== null ? Math.max(0, daysToDeadline + 1) : null
  const capacityExceeded = Boolean(
    remainingHours !== null &&
    remainingDaysUntilDeadline !== null &&
    remainingHours > remainingDaysUntilDeadline * dailyCap
  )

  // 2. Explicit replanning trigger, invalid target > deadline, or missed target with tight/insufficient capacity
  if (
    task?.needsReplanning === true ||
    targetExceedsDeadline ||
    capacityExceeded ||
    (isTargetMissed && daysToDeadline !== null && daysToDeadline <= 1)
  ) {
    const reason = targetExceedsDeadline
      ? `Target (${activeTarget}) is later than official deadline (${officialDeadline}).`
      : capacityExceeded
        ? `Remaining effort (${remainingHours}h) exceeds realistic capacity before ${officialDeadline}.`
        : isTargetMissed
          ? `Missed target (${activeTarget}) with official deadline (${officialDeadline}) imminent.`
          : 'Schedule deviation detected; replanning required.'
    return {
      status: TASK_TARGET_STATUSES.REPLANNING_REQUIRED,
      tone: 'replan',
      activeTarget,
      officialDeadline,
      daysToTarget,
      daysToDeadline,
      isTargetMissed,
      isOfficiallyOverdue: false,
      needsReplanning: true,
      reason
    }
  }

  // 3. Personal/AI target missed while official deadline is still ahead -> Target Missed (NOT Officially Overdue)
  if (isTargetMissed) {
    return {
      status: TASK_TARGET_STATUSES.TARGET_MISSED,
      tone: 'target-missed',
      activeTarget,
      officialDeadline,
      daysToTarget,
      daysToDeadline,
      isTargetMissed: true,
      isOfficiallyOverdue: false,
      needsReplanning: true,
      reason: `Missed target (${activeTarget}); official deadline is ${officialDeadline || 'upcoming'}.`
    }
  }

  // 4. Active revised target in place (replanned and not yet missed/overdue)
  const hasReplanHistory = Array.isArray(task?.planningHistory) && task.planningHistory.some((h) => h?.type === 'replan')
  const isReplanned = Boolean(isDateOnly(task?.revisedTargetDate) || hasReplanHistory)
  if (isReplanned && (daysToTarget === null || daysToTarget > 1)) {
    return {
      status: TASK_TARGET_STATUSES.REPLANNED,
      tone: 'replanned',
      activeTarget,
      officialDeadline,
      daysToTarget,
      daysToDeadline,
      isTargetMissed: false,
      isOfficiallyOverdue: false,
      needsReplanning: false,
      reason: `Replanned to target ${activeTarget}.`
    }
  }

  // 5. Target or official deadline approaching (today or tomorrow)
  if (
    (daysToTarget !== null && daysToTarget >= 0 && daysToTarget <= 1) ||
    (!activeTarget && daysToDeadline !== null && daysToDeadline >= 0 && daysToDeadline <= 1)
  ) {
    return {
      status: TASK_TARGET_STATUSES.TARGET_APPROACHING,
      tone: 'approaching',
      activeTarget,
      officialDeadline,
      daysToTarget,
      daysToDeadline,
      isTargetMissed: false,
      isOfficiallyOverdue: false,
      needsReplanning: false,
      reason: activeTarget
        ? (daysToTarget === 0 ? `Target is today (${activeTarget}).` : `Target approaching (${activeTarget}).`)
        : (daysToDeadline === 0 ? `Official deadline is today (${officialDeadline}).` : `Official deadline approaching (${officialDeadline}).`)
    }
  }

  // 6. Replanned and approaching still surfaces Replanned if revisedTargetDate is active and >= today?
  // (Approaching takes precedence within 24h so urgent reminders are never masked.)

  // 7. Default healthy state
  return {
    status: TASK_TARGET_STATUSES.ON_TRACK,
    tone: 'on-track',
    activeTarget,
    officialDeadline,
    daysToTarget,
    daysToDeadline,
    isTargetMissed: false,
    isOfficiallyOverdue: false,
    needsReplanning: false,
    reason: activeTarget
      ? `On track for target ${activeTarget} (official deadline ${officialDeadline || 'TBD'}).`
      : 'On track.'
  }
}
