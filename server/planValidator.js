import { daysBetween, isDateOnly, preferredTimeZone, shiftDay, todayKey } from '../src/utils/dateTime.js'
import { extractDeadlineFromText, parseFlexibleDate } from './pdfExtract.js'
import {
  DEFAULT_PRODUCTIVITY_PREFS,
  computeRecommendedTargetDate,
  normalizeProductivityPrefs,
  parseEffortHours,
  resolvePreferredBufferHours
} from '../src/utils/taskPlanning.js'

// =============================================================================
// Synkita Phase 2 — Deterministic Plan Validation, Repair & Fallback Engine
// Never relies solely on the ILMU LLM for scheduling math, capacity checks,
// dependency ordering, availability conflict detection, or rubric coverage.
// =============================================================================

const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/

function parseMinutes(value) {
  const m = TIME_RE.exec(String(value || '').trim())
  if (!m) return null
  return Number(m[1]) * 60 + Number(m[2])
}

function formatMinutes(total) {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(total)))
  const h = Math.floor(clamped / 60)
  const m = clamped % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function intervalsOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd
}

function normalizeText(value) {
  return String(value || '').trim().toLowerCase()
}

/**
 * Extract mandatory requirement phrases from assignment rubric/brief text.
 * Keeps extraction conservative to avoid false positives on prose paragraphs.
 */
export function extractMandatoryRequirements(rubricText = '', explicitRequirements = []) {
  const explicit = (Array.isArray(explicitRequirements) ? explicitRequirements : [])
    .map((r) => String(r || '').trim())
    .filter(Boolean)
  if (explicit.length) return explicit.slice(0, 15)

  const lines = String(rubricText || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s\-*•\d.)]+/, '').trim())
    .filter((l) => l.length >= 10 && l.length <= 140)

  const mandatory = []
  for (const line of lines) {
    if (/\b(must|mandatory|required|deliverable|submit|include|section|component|rubric)\b/i.test(line)) {
      if (!mandatory.some((m) => m.toLowerCase() === line.toLowerCase())) {
        mandatory.push(line)
      }
    }
    if (mandatory.length >= 10) break
  }
  return mandatory
}

/**
 * Resolve normalized member records enriched with their personal productivity
 * preferences (falling back cleanly to Balanced defaults without inventing data).
 */
export function resolveMemberProfiles(members = [], memberPreferences = {}) {
  const prefMap = memberPreferences && typeof memberPreferences === 'object' ? memberPreferences : {}
  const list = Array.isArray(members) && members.length
    ? members
    : [{ id: '', name: 'You', role: 'member', skills: [] }]

  return list
    .map((m, idx) => {
      const name = String(m?.name || '').trim() || `Member ${idx + 1}`
      const id = String(m?.id || m?.user_id || '').trim()
      const rawPref =
        (id && prefMap[id]) ||
        prefMap[name] ||
        prefMap[name.toLowerCase()] ||
        m?.productivityPreferences ||
        DEFAULT_PRODUCTIVITY_PREFS
      const prefs = normalizeProductivityPrefs(rawPref)
      const mergedSkills = [...new Set([
        ...(Array.isArray(m?.skills) ? m.skills : []),
        ...(Array.isArray(prefs.skills) ? prefs.skills : [])
      ].map((s) => String(s || '').trim()).filter(Boolean))]

      return {
        id,
        name,
        email: String(m?.email || '').trim(),
        role: String(m?.role || 'member').trim(),
        skills: mergedSkills,
        prefs,
        preferredBufferHours: resolvePreferredBufferHours(prefs)
      }
    })
}

function findAuthorizedMember(item, memberProfiles) {
  const rawUid = String(item?.ownerUserId || item?.assignee_id || '').trim()
  if (rawUid) {
    const byId = memberProfiles.find((m) => m.id && m.id === rawUid)
    if (byId) return { member: byId, valid: true }
    // Explicit user ID that does not match any authorized member -> invalid!
    return { member: null, valid: false, reason: `Unknown ownerUserId "${rawUid}".` }
  }
  const rawName = String(item?.owner || '').trim()
  if (!rawName) return { member: null, valid: false, reason: 'Missing task owner.' }
  const byName = memberProfiles.find((m) => m.name.toLowerCase() === rawName.toLowerCase())
  if (byName) return { member: byName, valid: true }
  return { member: null, valid: false, reason: `Unknown team member "${rawName}".` }
}

/**
 * Detect circular dependencies using DFS and return topological order + cycle info.
 */
function analyzeDependencies(tasks) {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const byTitle = new Map(tasks.map((t) => [normalizeText(t.title), t]))
  const unresolved = []
  const adj = new Map(tasks.map((t) => [t.id, []])) // prereq -> dependents
  const prereqsByTask = new Map(tasks.map((t) => [t.id, []]))

  for (const task of tasks) {
    const rawDeps = [
      ...(Array.isArray(task.dependsOnTaskIds) ? task.dependsOnTaskIds : []),
      ...(Array.isArray(task.dependsOn) ? task.dependsOn : []),
      ...(Array.isArray(task.dependencies) ? task.dependencies : [])
    ].map((d) => String(d || '').trim()).filter(Boolean)

    const resolvedIds = []
    for (const ref of rawDeps) {
      const target = byId.get(ref) || byTitle.get(normalizeText(ref))
      if (!target) {
        unresolved.push({ taskId: task.id, taskTitle: task.title, ref })
        continue
      }
      if (target.id === task.id) {
        unresolved.push({ taskId: task.id, taskTitle: task.title, ref, selfReference: true })
        continue
      }
      if (!resolvedIds.includes(target.id)) {
        resolvedIds.push(target.id)
        adj.get(target.id).push(task.id)
      }
    }
    prereqsByTask.set(task.id, resolvedIds)
  }

  // Kahn's topological sort to detect cycles reliably
  const inDegree = new Map(tasks.map((t) => [t.id, prereqsByTask.get(t.id).length]))
  const queue = tasks.filter((t) => inDegree.get(t.id) === 0).map((t) => t.id)
  const topoOrder = []

  while (queue.length) {
    const cur = queue.shift()
    topoOrder.push(cur)
    for (const dep of adj.get(cur) || []) {
      const nextDeg = inDegree.get(dep) - 1
      inDegree.set(dep, nextDeg)
      if (nextDeg === 0) queue.push(dep)
    }
  }

  const cycleIds = tasks.filter((t) => !topoOrder.includes(t.id)).map((t) => t.id)
  // Include cycle nodes at end of processing order so downstream checks can still run
  const fullOrder = [...topoOrder, ...cycleIds]

  return {
    prereqsByTask,
    dependentsByTask: adj,
    unresolved,
    cycleIds,
    order: fullOrder
  }
}

function getMemberAvailability(member, availability = []) {
  const entries = (Array.isArray(availability) ? availability : []).filter((a) => {
    const mName = normalizeText(a?.member || a?.memberName)
    const mUid = String(a?.userId || a?.user_id || '').trim()
    return (
      (member.id && mUid && mUid === member.id) ||
      (mName && mName === member.name.toLowerCase())
    )
  })
  return {
    busy: entries.filter((e) => e.kind === 'busy'),
    available: entries.filter((e) => e.kind === 'available')
  }
}

function findFeasibleWorkingSessions({
  task,
  member,
  targetDate,
  today,
  availability,
  calendarEvents,
  occupiedByMemberDay,
  dailyHoursByMemberDay
}) {
  const requiredMinutes = Math.max(30, Math.round((task.estimatedHours || 2) * 60))
  const sessionCap = Math.max(30, Math.min(240, member.prefs.preferredSessionMinutes || 90))
  const dailyCapHours = member.prefs.maxDailyWorkloadHours || 4
  const workStart = parseMinutes(member.prefs.preferredWorkStart) ?? 9 * 60
  const workEnd = parseMinutes(member.prefs.preferredWorkEnd) ?? 21 * 60

  const { busy: memberBusy, available: memberConfirmedFree } = getMemberAvailability(member, availability)
  const hasConfirmedSlots = memberConfirmedFree.length > 0

  // Search from earliest allowed date (today or prerequisite finish) up to targetDate
  const windowStart = task._earliestStart && task._earliestStart > today ? task._earliestStart : today
  const windowEnd = targetDate >= windowStart ? targetDate : windowStart

  const sessions = []
  let remaining = requiredMinutes

  for (let day = windowStart; day <= windowEnd && remaining > 0; day = shiftDay(day, 1)) {
    const dayKey = `${member.name}:${day}`
    const alreadyHours = dailyHoursByMemberDay.get(dayKey) || 0
    let remainingDailyMins = Math.max(0, Math.round((dailyCapHours - alreadyHours) * 60))
    if (remainingDailyMins < 30) continue

    // Candidate windows for this day:
    // Use confirmed 'available' windows if member has submitted them; otherwise
    // use preferred working hours (and flag the assumption separately).
    const confirmedForDay = memberConfirmedFree
      .filter((a) => a.date === day)
      .map((a) => [parseMinutes(a.start || a.start_time), parseMinutes(a.end || a.end_time)])
      .filter(([s, e]) => s !== null && e !== null && e > s)

    const candidateWindows = hasConfirmedSlots
      ? confirmedForDay
      : [[workStart, workEnd > workStart ? workEnd : 21 * 60]]

    if (!candidateWindows.length) continue

    const blocked = [
      ...memberBusy
        .filter((b) => b.date === day)
        .map((b) => [parseMinutes(b.start || b.start_time), parseMinutes(b.end || b.end_time)]),
      ...(Array.isArray(calendarEvents) ? calendarEvents : [])
        .filter((e) => e.date === day && (!e.owner || normalizeText(e.owner) === member.name.toLowerCase() || e.kind === 'team' || e.kind === 'meeting'))
        .map((e) => [parseMinutes(e.start), parseMinutes(e.end)]),
      ...(occupiedByMemberDay.get(dayKey) || [])
    ].filter(([s, e]) => s !== null && e !== null && e > s).sort((a, b) => a[0] - b[0])

    for (const [wStart, wEnd] of candidateWindows) {
      let cursor = wStart
      for (const [bStart, bEnd] of blocked) {
        if (bEnd <= cursor) continue
        if (bStart >= wEnd) break
        while (remaining > 0 && remainingDailyMins >= 30 && bStart - cursor >= 30) {
          const chunk = Math.min(sessionCap, remaining, remainingDailyMins, bStart - cursor)
          if (chunk < 30) break
          sessions.push({ date: day, start: formatMinutes(cursor), end: formatMinutes(cursor + chunk) })
          if (!occupiedByMemberDay.has(dayKey)) occupiedByMemberDay.set(dayKey, [])
          occupiedByMemberDay.get(dayKey).push([cursor, cursor + chunk])
          dailyHoursByMemberDay.set(dayKey, (dailyHoursByMemberDay.get(dayKey) || 0) + chunk / 60)
          remaining -= chunk
          remainingDailyMins -= chunk
          cursor += chunk
        }
        cursor = Math.max(cursor, bEnd)
      }
      while (remaining > 0 && remainingDailyMins >= 30 && wEnd - cursor >= 30) {
        const chunk = Math.min(sessionCap, remaining, remainingDailyMins, wEnd - cursor)
        if (chunk < 30) break
        sessions.push({ date: day, start: formatMinutes(cursor), end: formatMinutes(cursor + chunk) })
        if (!occupiedByMemberDay.has(dayKey)) occupiedByMemberDay.set(dayKey, [])
        occupiedByMemberDay.get(dayKey).push([cursor, cursor + chunk])
        dailyHoursByMemberDay.set(dayKey, (dailyHoursByMemberDay.get(dayKey) || 0) + chunk / 60)
        remaining -= chunk
        remainingDailyMins -= chunk
        cursor += chunk
      }
    }
  }

  return {
    sessions,
    unscheduledMinutes: remaining,
    usedConfirmedAvailability: hasConfirmedSlots
  }
}

/**
 * Validate and deterministically repair an AI-generated (or draft) task plan.
 * Returns structured errors, warnings, adjustments, assumptions, and validated tasks.
 */
export function validateAndRepairPlan({
  tasks = [],
  members = [],
  memberPreferences = {},
  existingTasks = [],
  availability = [],
  calendarEvents = [],
  projectDeadline = '',
  rubricText = '',
  rubricRequirements = [],
  today = todayKey(),
  timeZone = preferredTimeZone()
} = {}) {
  const memberProfiles = resolveMemberProfiles(members, memberPreferences)
  const errors = []
  const warnings = []
  const adjustments = []
  const assumptions = []

  const cleanProjectDeadline = parseFlexibleDate(projectDeadline) || extractDeadlineFromText(rubricText)
  if (!cleanProjectDeadline) {
    assumptions.push('Project official deadline was not provided; individual task deadlines or a 7-day planning horizon were assumed.')
  }

  // Track existing open effort per authorized member (not task count alone!)
  const existingHoursByMember = new Map(memberProfiles.map((m) => [m.name, 0]))
  for (const t of Array.isArray(existingTasks) ? existingTasks : []) {
    if (t?.status === 'Done') continue
    const m = memberProfiles.find((p) => p.name.toLowerCase() === normalizeText(t?.owner))
    if (m) {
      const hrs = parseEffortHours(t.remainingHours ?? t.estimatedHours ?? t.effort, 2)
      existingHoursByMember.set(m.name, (existingHoursByMember.get(m.name) || 0) + hrs)
    }
  }

  const plannedHoursByMember = new Map(memberProfiles.map((m) => [m.name, 0]))
  const pickLeastLoadedMember = () => {
    let best = memberProfiles[0]
    let bestRatio = Infinity
    for (const m of memberProfiles) {
      const load = (existingHoursByMember.get(m.name) || 0) + (plannedHoursByMember.get(m.name) || 0)
      const cap = Math.max(1, m.prefs.maxDailyWorkloadHours || 4)
      const ratio = load / cap
      if (ratio < bestRatio) {
        bestRatio = ratio
        best = m
      }
    }
    return best
  }

  // Step 1: Normalize tasks & validate owners/IDs
  const rawList = Array.isArray(tasks) ? tasks : []
  const normalized = rawList.map((item, idx) => {
    const id = String(item?.id || `plan-${idx + 1}`).trim()
    const title = String(item?.title || `Task ${idx + 1}`).trim()
    const ownerCheck = findAuthorizedMember(item, memberProfiles)
    let assignedMember = ownerCheck.member
    if (!ownerCheck.valid || !assignedMember) {
      assignedMember = pickLeastLoadedMember()
      errors.push({
        code: 'INVALID_OWNER',
        taskId: id,
        taskTitle: title,
        message: `${ownerCheck.reason} Reassigned to authorized member ${assignedMember.name} based on lowest workload ratio.`
      })
      adjustments.push(`Assigned "${title}" to ${assignedMember.name} (invalid owner in AI output).`)
    }

    const estimatedHours = parseEffortHours(item?.estimatedHours ?? item?.effort, 2)
    plannedHoursByMember.set(
      assignedMember.name,
      (plannedHoursByMember.get(assignedMember.name) || 0) + estimatedHours
    )

    const rawOfficial = parseFlexibleDate(item?.officialDeadline || item?.due)
    const officialDeadline = isDateOnly(rawOfficial)
      ? (cleanProjectDeadline && rawOfficial > cleanProjectDeadline ? cleanProjectDeadline : rawOfficial)
      : (cleanProjectDeadline || shiftDay(today, 7))

    if (isDateOnly(rawOfficial) && cleanProjectDeadline && rawOfficial > cleanProjectDeadline) {
      errors.push({
        code: 'TASK_DEADLINE_PAST_PROJECT_DEADLINE',
        taskId: id,
        taskTitle: title,
        message: `Task deadline (${rawOfficial}) exceeded project official deadline (${cleanProjectDeadline}); clamped to ${cleanProjectDeadline}.`
      })
      adjustments.push(`Clamped "${title}" official deadline to project deadline ${cleanProjectDeadline}.`)
    }

    const priority = ['High', 'Medium', 'Low'].includes(item?.priority) ? item.priority : 'Medium'
    const complexity = ['High', 'Medium', 'Low'].includes(item?.complexity) ? item.complexity : priority

    return {
      ...item,
      id,
      title,
      description: String(item?.description || '').trim(),
      owner: assignedMember.name,
      ownerUserId: assignedMember.id || '',
      priority,
      complexity,
      due: officialDeadline,
      officialDeadline,
      proposedTargetDate: isDateOnly(item?.targetDate) ? item.targetDate : '',
      targetDate: isDateOnly(item?.targetDate) ? item.targetDate : '',
      estimatedHours,
      remainingHours: estimatedHours,
      effort: `${estimatedHours}h`,
      rubricRequirement: String(item?.rubricRequirement || '').trim(),
      dependsOn: Array.isArray(item?.dependsOn) ? item.dependsOn : (Array.isArray(item?.dependencies) ? item.dependencies : []),
      dependsOnTaskIds: [],
      explanation: String(item?.explanation || item?.reason || '').trim(),
      reason: String(item?.reason || item?.explanation || '').trim(),
      suggestedSessions: Array.isArray(item?.suggestedSessions) ? item.suggestedSessions : [],
      schedulingRisk: String(item?.schedulingRisk || '').trim()
    }
  })

  // Step 2: Dependency graph analysis (unresolved refs & cycles)
  const depGraph = analyzeDependencies(normalized)
  const taskById = new Map(normalized.map((t) => [t.id, t]))

  for (const bad of depGraph.unresolved) {
    errors.push({
      code: 'UNRESOLVED_DEPENDENCY',
      taskId: bad.taskId,
      taskTitle: bad.taskTitle,
      message: bad.selfReference
        ? `Task "${bad.taskTitle}" cannot depend on itself.`
        : `Task "${bad.taskTitle}" references unknown prerequisite "${bad.ref}".`
    })
  }

  if (depGraph.cycleIds.length) {
    const names = depGraph.cycleIds.map((cid) => taskById.get(cid)?.title || cid)
    errors.push({
      code: 'CIRCULAR_DEPENDENCY',
      taskIds: depGraph.cycleIds,
      message: `Circular task dependency detected involving: ${names.join(' -> ')}.`
    })
  }

  for (const task of normalized) {
    const validPrereqIds = depGraph.prereqsByTask.get(task.id) || []
    task.dependsOnTaskIds = validPrereqIds
    task.dependsOn = validPrereqIds.map((pid) => taskById.get(pid)?.title || pid)
  }

  // Step 3: Validate & compute adaptive target dates in topological order
  const memberByName = new Map(memberProfiles.map((m) => [m.name, m]))

  // First pass: initial targets in topological order respecting prerequisites & member preferences
  for (const taskId of depGraph.order) {
    const task = taskById.get(taskId)
    if (!task) continue
    const member = memberByName.get(task.owner) || memberProfiles[0]
    const prereqIds = task.dependsOnTaskIds.filter((pid) => !depGraph.cycleIds.includes(pid) || !depGraph.cycleIds.includes(taskId))
    const prereqTargets = prereqIds
      .map((pid) => taskById.get(pid)?.targetDate)
      .filter(isDateOnly)
      .sort()
    const latestPrereq = prereqTargets.length ? prereqTargets[prereqTargets.length - 1] : null
    task._earliestStart = latestPrereq && latestPrereq > today ? latestPrereq : today

    // Check AI-proposed target against official deadline and prerequisites
    if (task.proposedTargetDate && task.proposedTargetDate > task.officialDeadline) {
      errors.push({
        code: 'TARGET_AFTER_DEADLINE',
        taskId: task.id,
        taskTitle: task.title,
        message: `Proposed target date (${task.proposedTargetDate}) is later than official deadline (${task.officialDeadline}).`
      })
    }
    if (task.proposedTargetDate && latestPrereq && task.proposedTargetDate < latestPrereq) {
      errors.push({
        code: 'DEPENDENCY_ORDER_VIOLATION',
        taskId: task.id,
        taskTitle: task.title,
        message: `Task "${task.title}" was scheduled for ${task.proposedTargetDate} before prerequisite finish (${latestPrereq}).`
      })
    }

    const recommended = computeRecommendedTargetDate({
      officialDeadline: task.officialDeadline,
      prefs: member.prefs,
      today,
      estimatedHours: task.estimatedHours,
      prerequisiteTargets: prereqTargets
    })

    // Keep valid AI target if it is feasible, <= officialDeadline, >= latestPrereq,
    // and strictly earlier than officialDeadline (or explicitly Deadline-Focused).
    const aiTargetValid =
      isDateOnly(task.proposedTargetDate) &&
      task.proposedTargetDate >= today &&
      task.proposedTargetDate <= task.officialDeadline &&
      (!latestPrereq || task.proposedTargetDate >= latestPrereq) &&
      (task.proposedTargetDate < task.officialDeadline || member.prefs.workingStyle === 'deadline_focused')

    if (aiTargetValid && recommended.feasible) {
      task.targetDate = task.proposedTargetDate
    } else {
      if (task.proposedTargetDate && task.proposedTargetDate !== recommended.targetDate) {
        adjustments.push(
          `Adjusted "${task.title}" target date from ${task.proposedTargetDate} to ${recommended.targetDate} (${member.prefs.workingStyle}, official deadline ${task.officialDeadline}).`
        )
      }
      task.targetDate = recommended.targetDate
    }

    if (!recommended.feasible && recommended.schedulingRisk) {
      warnings.push({
        code: 'INSUFFICIENT_REVIEW_TIME',
        taskId: task.id,
        taskTitle: task.title,
        message: recommended.schedulingRisk
      })
      task.schedulingRisk = task.schedulingRisk
        ? `${task.schedulingRisk} ${recommended.schedulingRisk}`
        : recommended.schedulingRisk
    }
  }

  // Second pass (reverse topological): pull prerequisite targets earlier when a
  // downstream dependent task needs them earlier (dependencies override personal style!)
  for (let i = depGraph.order.length - 1; i >= 0; i--) {
    const task = taskById.get(depGraph.order[i])
    if (!task) continue
    const dependentIds = depGraph.dependentsByTask.get(task.id) || []
    const downstreamTargets = dependentIds
      .map((did) => taskById.get(did)?.targetDate)
      .filter(isDateOnly)
      .sort()
    if (!downstreamTargets.length) continue
    const earliestDownstream = downstreamTargets[0]
    if (task.targetDate >= earliestDownstream) {
      const member = memberByName.get(task.owner) || memberProfiles[0]
      const prereqTargets = task.dependsOnTaskIds
        .map((pid) => taskById.get(pid)?.targetDate)
        .filter(isDateOnly)
      const tightened = computeRecommendedTargetDate({
        officialDeadline: task.officialDeadline,
        prefs: member.prefs,
        today,
        estimatedHours: task.estimatedHours,
        prerequisiteTargets: prereqTargets,
        downstreamTargets
      })
      if (tightened.targetDate < task.targetDate) {
        adjustments.push(
          `Pulled prerequisite "${task.title}" target earlier (${task.targetDate} -> ${tightened.targetDate}) so dependent task scheduled for ${earliestDownstream} stays on track.`
        )
        task.targetDate = tightened.targetDate
      }
      if (!tightened.feasible && tightened.schedulingRisk) {
        warnings.push({
          code: 'DEPENDENCY_ORDER_VIOLATION',
          taskId: task.id,
          taskTitle: task.title,
          message: tightened.schedulingRisk
        })
        task.schedulingRisk = tightened.schedulingRisk
      }
    }
  }

  // Step 4: Validate working sessions against confirmed availability, busy blocks, and daily cap
  const occupiedByMemberDay = new Map()
  const dailyHoursByMemberDay = new Map()
  const membersWithAssumedAvailability = new Set()

  for (const taskId of depGraph.order) {
    const task = taskById.get(taskId)
    if (!task) continue
    const member = memberByName.get(task.owner) || memberProfiles[0]
    const { busy: memberBusy, available: memberConfirmedFree } = getMemberAvailability(member, availability)

    if (!memberConfirmedFree.length) {
      membersWithAssumedAvailability.add(member.name)
    }

    // Validate any AI-proposed sessions first
    const validProposed = []
    for (const sess of task.suggestedSessions) {
      const sDate = String(sess?.date || task.targetDate || '').trim()
      const sStart = parseMinutes(sess?.start)
      const sEnd = parseMinutes(sess?.end)
      if (!isDateOnly(sDate) || sStart === null || sEnd === null || sEnd <= sStart) continue

      const busyClash = memberBusy.some((b) =>
        b.date === sDate && intervalsOverlap(sStart, sEnd, parseMinutes(b.start || b.start_time) ?? -1, parseMinutes(b.end || b.end_time) ?? -1)
      )
      const calClash = (Array.isArray(calendarEvents) ? calendarEvents : []).some((e) =>
        e.date === sDate && intervalsOverlap(sStart, sEnd, parseMinutes(e.start) ?? -1, parseMinutes(e.end) ?? -1)
      )
      const dayKey = `${member.name}:${sDate}`
      const occClash = (occupiedByMemberDay.get(dayKey) || []).some(([oS, oE]) => intervalsOverlap(sStart, sEnd, oS, oE))
      const outsideConfirmed = memberConfirmedFree.length > 0 && !memberConfirmedFree.some((a) =>
        a.date === sDate &&
        sStart >= (parseMinutes(a.start || a.start_time) ?? 9999) &&
        sEnd <= (parseMinutes(a.end || a.end_time) ?? -1)
      )
      const exceedsCap = ((dailyHoursByMemberDay.get(dayKey) || 0) + (sEnd - sStart) / 60) > (member.prefs.maxDailyWorkloadHours || 4) + 0.01

      if (busyClash || calClash || occClash) {
        warnings.push({
          code: 'SESSION_CONFLICT',
          taskId: task.id,
          taskTitle: task.title,
          message: `Removed conflicting AI session (${sDate} ${sess.start}-${sess.end}) for ${member.name}.`
        })
        continue
      }
      if (outsideConfirmed) {
        warnings.push({
          code: 'UNAVAILABLE_MEMBER',
          taskId: task.id,
          taskTitle: task.title,
          message: `Session (${sDate} ${sess.start}-${sess.end}) fell outside ${member.name}'s confirmed availability and was rescheduled.`
        })
        continue
      }
      if (exceedsCap) {
        warnings.push({
          code: 'EXCEEDS_DAILY_CAPACITY',
          taskId: task.id,
          taskTitle: task.title,
          message: `Session (${sDate} ${sess.start}-${sess.end}) exceeded ${member.name}'s ${member.prefs.maxDailyWorkloadHours}h/day workload preference.`
        })
        continue
      }

      validProposed.push({ date: sDate, start: formatMinutes(sStart), end: formatMinutes(sEnd) })
      if (!occupiedByMemberDay.has(dayKey)) occupiedByMemberDay.set(dayKey, [])
      occupiedByMemberDay.get(dayKey).push([sStart, sEnd])
      dailyHoursByMemberDay.set(dayKey, (dailyHoursByMemberDay.get(dayKey) || 0) + (sEnd - sStart) / 60)
    }

    if (validProposed.length) {
      task.suggestedSessions = validProposed
    } else {
      const scheduled = findFeasibleWorkingSessions({
        task,
        member,
        targetDate: task.targetDate,
        today,
        availability,
        calendarEvents,
        occupiedByMemberDay,
        dailyHoursByMemberDay
      })
      task.suggestedSessions = scheduled.sessions
      if (scheduled.unscheduledMinutes >= 30) {
        const hrsLeft = Math.round((scheduled.unscheduledMinutes / 60) * 10) / 10
        const msg = `${member.name} lacks ${hrsLeft}h of feasible working slots before target ${task.targetDate}.`
        warnings.push({
          code: 'INSUFFICIENT_WORKING_HOURS',
          taskId: task.id,
          taskTitle: task.title,
          message: msg
        })
        task.schedulingRisk = task.schedulingRisk ? `${task.schedulingRisk} ${msg}` : msg
      }
    }

    // Keep allocatedStart / allocatedEnd synced with first working session for existing UI compatibility
    if (task.suggestedSessions.length) {
      task.allocatedStart = task.suggestedSessions[0].start
      task.allocatedEnd = task.suggestedSessions[0].end
      task.allocatedDate = task.suggestedSessions[0].date
    }

    if (!task.explanation) {
      task.explanation = `Assigned to ${member.name} (${member.prefs.workingStyle.replace('_', ' ')} style, ~${member.preferredBufferHours}h buffer) targeting ${task.targetDate} ahead of official deadline ${task.officialDeadline}.`
      task.reason = task.explanation
    }
    delete task._earliestStart
  }

  if (membersWithAssumedAvailability.size) {
    assumptions.push(
      `No confirmed availability blocks were submitted for ${[...membersWithAssumedAvailability].join(', ')}; sessions were planned within preferred working hours excluding known busy/calendar events.`
    )
  }

  // Step 5: Effort-based workload balance & anti-overload audit
  const workloadSummary = memberProfiles.map((m) => {
    const owned = normalized.filter((t) => t.owner === m.name)
    const plannedHours = Math.round(owned.reduce((sum, t) => sum + (t.estimatedHours || 0), 0) * 10) / 10
    const existingHours = Math.round((existingHoursByMember.get(m.name) || 0) * 10) / 10
    const totalHours = Math.round((plannedHours + existingHours) * 10) / 10
    const highDifficultyCount = owned.filter((t) => t.complexity === 'High' || t.priority === 'High').length
    return {
      userId: m.id,
      member: m.name,
      workingStyle: m.prefs.workingStyle,
      maxDailyWorkloadHours: m.prefs.maxDailyWorkloadHours,
      taskCount: owned.length,
      existingHours,
      plannedHours,
      totalHours,
      highDifficultyCount
    }
  })

  if (memberProfiles.length >= 2 && normalized.length >= 2) {
    const avgHours = workloadSummary.reduce((s, w) => s + w.totalHours, 0) / workloadSummary.length
    const maxEntry = workloadSummary.reduce((a, b) => (b.totalHours > a.totalHours ? b : a), workloadSummary[0])
    const minEntry = workloadSummary.reduce((a, b) => (b.totalHours < a.totalHours ? b : a), workloadSummary[0])
    if (avgHours > 0 && maxEntry.totalHours - minEntry.totalHours > 3 && maxEntry.totalHours > avgHours * 1.55) {
      warnings.push({
        code: 'WORKLOAD_IMBALANCE',
        message: `Workload imbalance detected: ${maxEntry.member} has ${maxEntry.totalHours}h total effort vs ${minEntry.member} (${minEntry.totalHours}h). Consider rebalancing by effort hours.`
      })
    }

    const totalHigh = workloadSummary.reduce((s, w) => s + w.highDifficultyCount, 0)
    if (totalHigh >= 3) {
      const topHigh = workloadSummary.reduce((a, b) => (b.highDifficultyCount > a.highDifficultyCount ? b : a), workloadSummary[0])
      if (topHigh.highDifficultyCount / totalHigh >= 0.75) {
        warnings.push({
          code: 'SINGLE_MEMBER_OVERLOAD',
          message: `${topHigh.member} is assigned ${topHigh.highDifficultyCount}/${totalHigh} high-difficulty tasks; spread complex tasks more evenly across teammates.`
        })
      }
    }
  }

  // Step 6: Mandatory rubric requirement coverage check
  const mandatoryReqs = extractMandatoryRequirements(rubricText, rubricRequirements)
  const missingRubricItems = []
  if (mandatoryReqs.length && normalized.length) {
    const combinedPlanText = normalized
      .map((t) => `${t.title} ${t.description} ${t.rubricRequirement}`.toLowerCase())
      .join(' ')

    for (const req of mandatoryReqs) {
      const tokens = req
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !['must', 'should', 'required', 'mandatory', 'include', 'deliverable', 'submit', 'section', 'with', 'from', 'that', 'this', 'your', 'project'].includes(w))
      if (!tokens.length) continue
      const matched = tokens.filter((tok) => combinedPlanText.includes(tok)).length
      if (matched / tokens.length < 0.35) {
        missingRubricItems.push(req)
      }
    }
    if (missingRubricItems.length) {
      warnings.push({
        code: 'MISSING_RUBRIC_REQUIREMENT',
        items: missingRubricItems,
        message: `Some mandatory rubric items may not be explicitly covered: ${missingRubricItems.slice(0, 3).join('; ')}.`
      })
    }
  }

  const requiresRevision = errors.some((e) =>
    ['CIRCULAR_DEPENDENCY', 'UNRESOLVED_DEPENDENCY'].includes(e.code)
  )

  return {
    valid: errors.length === 0,
    requiresRevision,
    timeZone,
    tasks: normalized,
    errors,
    warnings,
    adjustments,
    assumptions,
    workloadSummary,
    missingRubricItems
  }
}

/**
 * Deterministic fallback planner when the ILMU AI API is unavailable or returns
 * unparseable/invalid output. Keeps the application functional without crashing
 * and validates the generated plan through `validateAndRepairPlan`.
 */
export function buildDeterministicFallbackPlan({
  documentText = '',
  existingTasks = [],
  members = [],
  memberPreferences = {},
  availability = [],
  calendarEvents = [],
  projectName = 'Project',
  projectDeadline = '',
  rubricRequirements = [],
  today = todayKey(),
  timeZone = preferredTimeZone(),
  fallbackReason = 'ILMU AI is temporarily unavailable; generated a deterministic baseline plan.'
} = {}) {
  const memberProfiles = resolveMemberProfiles(members, memberPreferences)
  const officialDeadline = parseFlexibleDate(projectDeadline) || extractDeadlineFromText(documentText) || shiftDay(today, 7)

  // Seed candidate tasks from existing open tasks, extracted rubric items, or standard academic phases
  let seedTasks = []
  const openExisting = (Array.isArray(existingTasks) ? existingTasks : []).filter((t) => t?.status !== 'Done')

  if (openExisting.length) {
    seedTasks = openExisting.map((t, idx) => ({
      id: String(t.id || `fb-${idx + 1}`),
      title: String(t.title || `Task ${idx + 1}`).trim(),
      description: String(t.description || '').trim(),
      priority: t.priority || 'Medium',
      complexity: t.complexity || t.priority || 'Medium',
      officialDeadline: isDateOnly(t.due) ? t.due : officialDeadline,
      estimatedHours: parseEffortHours(t.remainingHours ?? t.estimatedHours ?? t.effort, 2),
      rubricRequirement: t.rubricRequirement || '',
      dependsOn: Array.isArray(t.dependsOnTaskIds) ? t.dependsOnTaskIds : []
    }))
  } else {
    const reqs = extractMandatoryRequirements(documentText, rubricRequirements)
    if (reqs.length) {
      seedTasks = reqs.slice(0, 6).map((req, idx) => ({
        id: `fb-req-${idx + 1}`,
        title: req.slice(0, 72),
        description: `Deliverable extracted from assignment brief: ${req}`,
        priority: idx < 2 ? 'High' : 'Medium',
        complexity: idx < 2 ? 'High' : 'Medium',
        officialDeadline,
        estimatedHours: 3,
        rubricRequirement: req,
        dependsOn: idx > 0 && idx === reqs.slice(0, 6).length - 1 ? ['fb-req-1'] : []
      }))
    } else {
      seedTasks = [
        {
          id: 'fb-1',
          title: `Define scope and rubric checklist for ${projectName}`,
          description: 'Confirm mandatory deliverables, milestones, and evaluation criteria.',
          priority: 'High',
          complexity: 'Medium',
          officialDeadline: shiftDay(officialDeadline, -Math.min(3, Math.max(1, Math.floor((daysBetween(today, officialDeadline) || 4) / 2)))),
          estimatedHours: 2,
          rubricRequirement: 'Project scope and requirements',
          dependsOn: []
        },
        {
          id: 'fb-2',
          title: `Core implementation / research for ${projectName}`,
          description: 'Complete primary project deliverable aligned with assignment rubric.',
          priority: 'High',
          complexity: 'High',
          officialDeadline,
          estimatedHours: 4,
          rubricRequirement: 'Core deliverable',
          dependsOn: ['fb-1']
        },
        {
          id: 'fb-3',
          title: 'Final review, verification, and submission prep',
          description: 'Cross-check all rubric criteria, polish formatting, and verify final package.',
          priority: 'Medium',
          complexity: 'Medium',
          officialDeadline,
          estimatedHours: 2,
          rubricRequirement: 'Quality review and submission',
          dependsOn: ['fb-2']
        }
      ]
    }
  }

  // Assign greedily by effort hours + skill match (never task count alone)
  const hoursLoad = new Map(memberProfiles.map((m) => [m.name, 0]))
  const assigned = seedTasks.map((task) => {
    const text = `${task.title} ${task.description}`.toLowerCase()
    let best = memberProfiles[0]
    let bestScore = Infinity
    for (const m of memberProfiles) {
      const cap = Math.max(1, m.prefs.maxDailyWorkloadHours || 4)
      const loadRatio = (hoursLoad.get(m.name) || 0) / cap
      const skillHit = m.skills.some((s) => text.includes(s.toLowerCase())) ? -0.35 : 0
      const score = loadRatio + skillHit
      if (score < bestScore) {
        bestScore = score
        best = m
      }
    }
    hoursLoad.set(best.name, (hoursLoad.get(best.name) || 0) + (task.estimatedHours || 2))
    return {
      ...task,
      owner: best.name,
      ownerUserId: best.id,
      explanation: `Balanced by estimated effort (${task.estimatedHours}h) and ${best.prefs.workingStyle.replace('_', ' ')} preference (~${best.preferredBufferHours}h buffer).`
    }
  })

  const validation = validateAndRepairPlan({
    tasks: assigned,
    members,
    memberPreferences,
    existingTasks,
    availability,
    calendarEvents,
    projectDeadline: officialDeadline,
    rubricText: documentText,
    rubricRequirements,
    today,
    timeZone
  })

  return {
    usedFallback: true,
    fallbackReason,
    detectedDeadline: officialDeadline,
    reply: `${fallbackReason} Please review and adjust the proposed tasks, targets, and working sessions before saving.`,
    summary: `Generated ${validation.tasks.length} validated task(s) across ${memberProfiles.length} member(s) using deterministic effort-balanced planning.`,
    tasks: validation.tasks,
    validation: {
      ...validation,
      usedFallback: true,
      fallbackReason
    }
  }
}
