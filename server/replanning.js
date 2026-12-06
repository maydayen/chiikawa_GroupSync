import crypto from 'node:crypto'
import { daysBetween, isDateOnly, preferredTimeZone, shiftDay, todayKey } from '../src/utils/dateTime.js'
import {
  TASK_TARGET_STATUSES,
  classifyTaskStatus,
  getActiveTargetDate,
  parseEffortHours
} from '../src/utils/taskPlanning.js'
import {
  extractMandatoryRequirements,
  resolveMemberProfiles
} from './planValidator.js'
import { extractDeadlineFromText, parseFlexibleDate } from './pdfExtract.js'
import { createChatCompletionWithFallback, parseJsonResponse } from './ilmu.js'
import { fetchLiveProjectSnapshot } from './rag.js'

// =============================================================================
// Synkita Phase 3 — Adaptive Replanning & Recovery Recommendations Engine
//
// Detects schedule deviations deterministically, calculates remaining capacity
// before official deadlines (NEVER modifying official deadlines), identifies
// cascading dependency impacts, finds realistic alternative working sessions,
// suggests redistribution ONLY when needed, preserves original targets &
// planning history, prevents duplicate assessments via condition fingerprints,
// and optionally enriches explanations with ILMU AI (falling back cleanly if
// ILMU is unavailable or returns invalid JSON).
// =============================================================================

const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/

function parseMinutes(value) {
  const m = TIME_RE.exec(String(value || '').trim())
  if (!m) return null
  return Number(m[1]) * 60 + Number(m[2])
}

function formatMinutes(total) {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(total)))
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`
}

function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd
}

const REPLAN_AI_FORMAT = {
  type: 'text',
  mime_type: 'application/json',
  schema: {
    type: 'object',
    properties: {
      summary: {
        type: 'string',
        description: 'Concise, calm summary of why the plan needs adjustment and how the recovery plan protects the official deadline.'
      },
      taskExplanations: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            taskId: { type: 'string' },
            explanation: { type: 'string', description: 'Concise explanation of what changed and why.' }
          },
          required: ['taskId', 'explanation']
        }
      },
      priorityAdvice: {
        type: 'array',
        items: { type: 'string' },
        description: 'Actionable advice on protecting mandatory rubric requirements when time is tight.'
      }
    },
    required: ['summary']
  }
}

/**
 * Deterministic fingerprint of current project planning conditions.
 * Used to prevent repeated replanning prompts when nothing relevant has changed.
 */
export function computeReplanFingerprint({
  tasks = [],
  availability = [],
  projectDeadline = '',
  requirementsVersion = '',
  today = todayKey()
} = {}) {
  const openTasks = (Array.isArray(tasks) ? tasks : [])
    .filter((t) => t?.status !== 'Done')
    .map((t) => ({
      id: String(t.id || ''),
      owner: String(t.owner || ''),
      status: String(t.status || ''),
      due: String(t.due || ''),
      target: getActiveTargetDate(t),
      est: parseEffortHours(t.estimatedHours ?? t.effort, null),
      rem: parseEffortHours(t.remainingHours, null),
      deps: Array.isArray(t.dependsOnTaskIds) ? [...t.dependsOnTaskIds].sort() : []
    }))
    .sort((a, b) => a.id.localeCompare(b.id))

  const availSig = (Array.isArray(availability) ? availability : [])
    .map((a) => `${a.member || a.userId || ''}|${a.date || ''}|${a.start || a.start_time || ''}-${a.end || a.end_time || ''}|${a.kind || ''}`)
    .sort()

  const payload = JSON.stringify({
    today,
    projectDeadline: parseFlexibleDate(projectDeadline) || '',
    requirementsVersion: String(requirementsVersion || ''),
    openTasks,
    availSig
  })

  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 20)
}

function getMemberSlots(member, availability = []) {
  const list = (Array.isArray(availability) ? availability : []).filter((a) => {
    const name = String(a?.member || a?.memberName || '').trim().toLowerCase()
    const uid = String(a?.userId || a?.user_id || '').trim()
    return (member.id && uid && uid === member.id) || (name && name === member.name.toLowerCase())
  })
  return {
    busy: list.filter((a) => a.kind === 'busy'),
    available: list.filter((a) => a.kind === 'available')
  }
}

function findAlternativeSessions({
  member,
  remainingHours,
  startDay,
  endDay,
  availability,
  calendarEvents,
  occupiedByMemberDay,
  dailyHoursByMemberDay
}) {
  if (!isDateOnly(startDay) || !isDateOnly(endDay) || endDay < startDay) {
    return { sessions: [], scheduledHours: 0, remainingUnscheduledHours: remainingHours }
  }
  const requiredMins = Math.max(30, Math.round(remainingHours * 60))
  const sessionCap = Math.max(30, Math.min(240, member.prefs.preferredSessionMinutes || 90))
  const dailyCapHours = member.prefs.maxDailyWorkloadHours || 4
  const workStart = parseMinutes(member.prefs.preferredWorkStart) ?? 9 * 60
  const workEnd = parseMinutes(member.prefs.preferredWorkEnd) ?? 21 * 60
  const { busy, available } = getMemberSlots(member, availability)
  const hasConfirmed = available.length > 0

  let left = requiredMins
  const sessions = []

  for (let day = startDay; day <= endDay && left > 0; day = shiftDay(day, 1)) {
    const key = `${member.name}:${day}`
    const usedHrs = dailyHoursByMemberDay.get(key) || 0
    let dailyRemMins = Math.max(0, Math.round((dailyCapHours - usedHrs) * 60))
    if (dailyRemMins < 30) continue

    const windows = hasConfirmed
      ? available
          .filter((a) => a.date === day)
          .map((a) => [parseMinutes(a.start || a.start_time), parseMinutes(a.end || a.end_time)])
          .filter(([s, e]) => s !== null && e !== null && e > s)
      : [[workStart, workEnd > workStart ? workEnd : 21 * 60]]

    if (!windows.length) continue

    const blocked = [
      ...busy
        .filter((b) => b.date === day)
        .map((b) => [parseMinutes(b.start || b.start_time), parseMinutes(b.end || b.end_time)]),
      ...(Array.isArray(calendarEvents) ? calendarEvents : [])
        .filter((e) => e.date === day && !String(e.id || '').startsWith('ai-task-'))
        .map((e) => [parseMinutes(e.start), parseMinutes(e.end)]),
      ...(occupiedByMemberDay.get(key) || [])
    ].filter(([s, e]) => s !== null && e !== null && e > s).sort((a, b) => a[0] - b[0])

    for (const [wStart, wEnd] of windows) {
      let cursor = wStart
      for (const [bStart, bEnd] of blocked) {
        if (bEnd <= cursor) continue
        if (bStart >= wEnd) break
        while (left > 0 && dailyRemMins >= 30 && bStart - cursor >= 30) {
          const chunk = Math.min(sessionCap, left, dailyRemMins, bStart - cursor)
          if (chunk < 30) break
          sessions.push({ date: day, start: formatMinutes(cursor), end: formatMinutes(cursor + chunk) })
          if (!occupiedByMemberDay.has(key)) occupiedByMemberDay.set(key, [])
          occupiedByMemberDay.get(key).push([cursor, cursor + chunk])
          dailyHoursByMemberDay.set(key, (dailyHoursByMemberDay.get(key) || 0) + chunk / 60)
          left -= chunk
          dailyRemMins -= chunk
          cursor += chunk
        }
        cursor = Math.max(cursor, bEnd)
      }
      while (left > 0 && dailyRemMins >= 30 && wEnd - cursor >= 30) {
        const chunk = Math.min(sessionCap, left, dailyRemMins, wEnd - cursor)
        if (chunk < 30) break
        sessions.push({ date: day, start: formatMinutes(cursor), end: formatMinutes(cursor + chunk) })
        if (!occupiedByMemberDay.has(key)) occupiedByMemberDay.set(key, [])
        occupiedByMemberDay.get(key).push([cursor, cursor + chunk])
        dailyHoursByMemberDay.set(key, (dailyHoursByMemberDay.get(key) || 0) + chunk / 60)
        left -= chunk
        dailyRemMins -= chunk
        cursor += chunk
      }
    }
  }

  const scheduledHours = Math.round(((requiredMins - left) / 60) * 10) / 10
  const remainingUnscheduledHours = Math.round((left / 60) * 10) / 10
  return { sessions, scheduledHours, remainingUnscheduledHours }
}

function estimateMemberFreeCapacityHours({ member, startDay, endDay, availability, calendarEvents, dailyHoursByMemberDay }) {
  if (!isDateOnly(startDay) || !isDateOnly(endDay) || endDay < startDay) return 0
  const simOcc = new Map()
  const simDaily = new Map(dailyHoursByMemberDay)
  const probe = findAlternativeSessions({
    member,
    remainingHours: 120,
    startDay,
    endDay,
    availability,
    calendarEvents,
    occupiedByMemberDay: simOcc,
    dailyHoursByMemberDay: simDaily
  })
  return probe.scheduledHours
}

/**
 * Step 1: Deterministically assess whether replanning is triggered and collect
 * every concrete trigger reason and affected task ID.
 */
export function assessReplanningTriggers({
  tasks = [],
  members = [],
  memberPreferences = {},
  availability = [],
  calendarEvents = [],
  projectDeadline = '',
  requirementsChanged = false,
  today = todayKey()
} = {}) {
  const memberProfiles = resolveMemberProfiles(members, memberPreferences)
  const memberByName = new Map(memberProfiles.map((m) => [m.name.toLowerCase(), m]))
  const openTasks = (Array.isArray(tasks) ? tasks : []).filter((t) => t?.status !== 'Done')
  const taskById = new Map(openTasks.map((t) => [String(t.id), t]))
  const triggers = []
  const affectedTaskIds = new Set()

  const cleanProjDue = parseFlexibleDate(projectDeadline)

  for (const task of openTasks) {
    const id = String(task.id)
    const member = memberByName.get(String(task.owner || '').trim().toLowerCase()) || memberProfiles[0]
    const statusInfo = classifyTaskStatus(task, {
      today,
      maxDailyWorkloadHours: member.prefs.maxDailyWorkloadHours
    })

    // Trigger 1: Missed personal/AI target
    if (statusInfo.status === TASK_TARGET_STATUSES.TARGET_MISSED || statusInfo.status === TASK_TARGET_STATUSES.REPLANNING_REQUIRED) {
      triggers.push({
        code: 'TARGET_MISSED',
        taskId: id,
        taskTitle: task.title,
        reason: statusInfo.reason
      })
      affectedTaskIds.add(id)
    }

    // Trigger 2: Officially overdue
    if (statusInfo.status === TASK_TARGET_STATUSES.OFFICIALLY_OVERDUE) {
      triggers.push({
        code: 'OFFICIALLY_OVERDUE',
        taskId: id,
        taskTitle: task.title,
        reason: `Task "${task.title}" passed its official deadline (${task.due}).`
      })
      affectedTaskIds.add(id)
    }

    // Trigger 3: Effort overrun (taking longer than originally estimated)
    const est = parseEffortHours(task.estimatedHours ?? task.effort, null)
    const rem = parseEffortHours(task.remainingHours, null)
    if (est !== null && rem !== null && rem > est * 1.15) {
      triggers.push({
        code: 'EFFORT_OVERRUN',
        taskId: id,
        taskTitle: task.title,
        reason: `Remaining effort (${rem}h) exceeds initial estimate (${est}h).`
      })
      affectedTaskIds.add(id)
    }

    // Trigger 4: Prerequisite task delayed
    const deps = Array.isArray(task.dependsOnTaskIds) ? task.dependsOnTaskIds.map(String) : []
    const myTarget = getActiveTargetDate(task) || parseFlexibleDate(task.due)
    for (const depId of deps) {
      const prereq = taskById.get(depId)
      if (!prereq) continue
      const prereqTarget = getActiveTargetDate(prereq) || parseFlexibleDate(prereq.due)
      const prereqStatus = classifyTaskStatus(prereq, { today })
      if (
        prereqStatus.isTargetMissed ||
        prereqStatus.isOfficiallyOverdue ||
        (isDateOnly(prereqTarget) && isDateOnly(myTarget) && prereqTarget >= myTarget)
      ) {
        triggers.push({
          code: 'PREREQUISITE_DELAYED',
          taskId: id,
          taskTitle: task.title,
          prerequisiteId: depId,
          reason: `Prerequisite "${prereq.title}" is delayed (${prereqTarget || prereq.due}), impacting "${task.title}".`
        })
        affectedTaskIds.add(id)
        affectedTaskIds.add(depId)
      }
    }

    // Trigger 5: Availability change conflicting with scheduled AI session
    const { busy } = getMemberSlots(member, availability)
    const taskEvents = (Array.isArray(calendarEvents) ? calendarEvents : []).filter(
      (e) => String(e.sourceTaskId || '') === id || (String(e.id || '').startsWith('ai-task-') && e.title === task.title)
    )
    for (const ev of taskEvents) {
      const eS = parseMinutes(ev.start)
      const eE = parseMinutes(ev.end)
      if (eS === null || eE === null) continue
      const clash = busy.find((b) =>
        b.date === ev.date &&
        overlaps(eS, eE, parseMinutes(b.start || b.start_time) ?? -1, parseMinutes(b.end || b.end_time) ?? -1)
      )
      if (clash) {
        triggers.push({
          code: 'AVAILABILITY_CONFLICT',
          taskId: id,
          taskTitle: task.title,
          reason: `${member.name}'s updated busy slot (${clash.date} ${clash.start || clash.start_time}-${clash.end || clash.end_time}) conflicts with scheduled work on "${task.title}".`
        })
        affectedTaskIds.add(id)
        break
      }
    }
  }

  // Trigger 6: Significant requirement change
  if (requirementsChanged) {
    triggers.push({
      code: 'REQUIREMENTS_CHANGED',
      taskId: '',
      taskTitle: '',
      reason: 'Project requirements or rubric changed; re-assessing task targets and effort.'
    })
    for (const t of openTasks) affectedTaskIds.add(String(t.id))
  }

  // Trigger 7: Project-level deadline capacity risk
  if (isDateOnly(cleanProjDue) && openTasks.length) {
    const totalRemainingHours = openTasks.reduce(
      (sum, t) => sum + parseEffortHours(t.remainingHours ?? t.estimatedHours ?? t.effort, 2),
      0
    )
    const daysLeft = Math.max(0, (daysBetween(today, cleanProjDue) ?? 0) + 1)
    const teamDailyCap = memberProfiles.reduce((sum, m) => sum + (m.prefs.maxDailyWorkloadHours || 4), 0)
    if (daysLeft === 0 || totalRemainingHours > daysLeft * teamDailyCap) {
      triggers.push({
        code: 'PROJECT_DEADLINE_RISK',
        taskId: '',
        taskTitle: '',
        reason: `Remaining open effort (${Math.round(totalRemainingHours * 10) / 10}h) exceeds realistic team capacity (${Math.round(daysLeft * teamDailyCap * 10) / 10}h) before official deadline ${cleanProjDue}.`
      })
      for (const t of openTasks) affectedTaskIds.add(String(t.id))
    }
  }

  // Propagate downstream dependency impact
  let changed = true
  while (changed) {
    changed = false
    for (const t of openTasks) {
      const id = String(t.id)
      if (affectedTaskIds.has(id)) continue
      const deps = Array.isArray(t.dependsOnTaskIds) ? t.dependsOnTaskIds.map(String) : []
      if (deps.some((d) => affectedTaskIds.has(d))) {
        affectedTaskIds.add(id)
        changed = true
      }
    }
  }

  return {
    needsReplanning: triggers.length > 0,
    triggers,
    affectedTaskIds: [...affectedTaskIds]
  }
}

/**
 * Full 8-step adaptive replanning assessment & recovery proposal generator.
 * Never mutates database records; returns an approval-gated recovery proposal.
 */
export async function runAdaptiveReplanning({
  projectId = '',
  workspace = {},
  supabaseClient = null,
  lastFingerprint = '',
  force = false,
  requirementsChanged = false,
  requirementsVersion = '',
  apiKey = '',
  fetchImpl = fetch
} = {}) {
  const structured = await fetchLiveProjectSnapshot({ projectId, workspace, supabaseClient })
  const today = structured.today || todayKey()
  const timeZone = workspace.timeZone || preferredTimeZone()
  const members = Array.isArray(structured.members) && structured.members.length
    ? structured.members
    : [{ id: '', name: 'You', role: 'member', skills: [] }]
  const tasks = Array.isArray(structured.tasks) ? structured.tasks : []
  const availability = Array.isArray(structured.availability) ? structured.availability : []
  const calendarEvents = Array.isArray(structured.events) ? structured.events : []
  const rubricText = String(structured.rubric?.content || '')
  const projectDeadline = parseFlexibleDate(structured.project?.due) || extractDeadlineFromText(rubricText)

  const fingerprint = computeReplanFingerprint({
    tasks,
    availability,
    projectDeadline,
    requirementsVersion: requirementsVersion || (requirementsChanged ? `req-${Date.now()}` : ''),
    today
  })

  // Prevent repeated replanning prompts when conditions have not changed
  if (!force && lastFingerprint && lastFingerprint === fingerprint) {
    return {
      skipped: true,
      unchanged: true,
      needsReplanning: false,
      fingerprint,
      proposal: null,
      message: 'Project conditions have not changed since the last replanning assessment.'
    }
  }

  const assessment = assessReplanningTriggers({
    tasks,
    members,
    memberPreferences: structured.memberPreferences,
    availability,
    calendarEvents,
    projectDeadline,
    requirementsChanged,
    today
  })

  if (!assessment.needsReplanning) {
    return {
      skipped: false,
      unchanged: false,
      needsReplanning: false,
      fingerprint,
      triggers: [],
      proposal: null,
      message: 'All open tasks are on track — no replanning is required right now.'
    }
  }

  const memberProfiles = resolveMemberProfiles(members, structured.memberPreferences)
  const memberByName = new Map(memberProfiles.map((m) => [m.name.toLowerCase(), m]))
  const affectedSet = new Set(assessment.affectedTaskIds)
  const openTasks = tasks.filter((t) => t?.status !== 'Done')
  const affectedTasks = openTasks
    .filter((t) => affectedSet.has(String(t.id)))
    .sort((a, b) => {
      // Process prerequisites first, then earliest official deadline
      const aDeps = Array.isArray(a.dependsOnTaskIds) ? a.dependsOnTaskIds.map(String) : []
      const bDeps = Array.isArray(b.dependsOnTaskIds) ? b.dependsOnTaskIds.map(String) : []
      if (bDeps.includes(String(a.id))) return -1
      if (aDeps.includes(String(b.id))) return 1
      return String(a.due || '9999-12-31').localeCompare(String(b.due || '9999-12-31'))
    })

  const occupiedByMemberDay = new Map()
  const dailyHoursByMemberDay = new Map()
  const revisedTargetByTaskId = new Map()
  const changes = []
  let anyInfeasible = false
  const infeasibleReasons = []

  for (const task of affectedTasks) {
    const id = String(task.id)
    const officialDeadline = parseFlexibleDate(task.due) || projectDeadline || ''
    const originalTarget = isDateOnly(task.targetDate) ? task.targetDate : ''
    const previousTarget = getActiveTargetDate(task)
    const remainingHours = parseEffortHours(task.remainingHours ?? task.estimatedHours ?? task.effort, 2)
    const currentMember = memberByName.get(String(task.owner || '').trim().toLowerCase()) || memberProfiles[0]

    // Respect prerequisite revised targets
    const depIds = Array.isArray(task.dependsOnTaskIds) ? task.dependsOnTaskIds.map(String) : []
    const prereqFinishes = depIds
      .map((did) => revisedTargetByTaskId.get(did) || getActiveTargetDate(openTasks.find((t) => String(t.id) === did)))
      .filter(isDateOnly)
      .sort()
    const latestPrereq = prereqFinishes.length ? prereqFinishes[prereqFinishes.length - 1] : null
    const startDay = latestPrereq && latestPrereq > today ? latestPrereq : today

    // Check remaining days before official deadline (NEVER postpone official deadline!)
    const daysLeft = isDateOnly(officialDeadline) ? daysBetween(today, officialDeadline) : null
    const searchEnd = isDateOnly(officialDeadline) && officialDeadline >= startDay ? officialDeadline : startDay

    // Prefer keeping current owner first; suggest redistribution ONLY when current owner cannot fit the effort!
    const currentOwnerCap = estimateMemberFreeCapacityHours({
      member: currentMember,
      startDay,
      endDay: searchEnd,
      availability,
      calendarEvents,
      dailyHoursByMemberDay
    })

    let chosenMember = currentMember
    let redistributed = false
    if (currentOwnerCap + 0.01 < remainingHours && memberProfiles.length > 1) {
      let bestAlt = null
      let bestCap = currentOwnerCap
      for (const candidate of memberProfiles) {
        if (candidate.name === currentMember.name) continue
        const cap = estimateMemberFreeCapacityHours({
          member: candidate,
          startDay,
          endDay: searchEnd,
          availability,
          calendarEvents,
          dailyHoursByMemberDay
        })
        if (cap > bestCap + 0.5) {
          bestCap = cap
          bestAlt = candidate
        }
      }
      if (bestAlt) {
        chosenMember = bestAlt
        redistributed = true
      }
    }

    const sessionPlan = findAlternativeSessions({
      member: chosenMember,
      remainingHours,
      startDay,
      endDay: searchEnd,
      availability,
      calendarEvents,
      occupiedByMemberDay,
      dailyHoursByMemberDay
    })

    // Determine revised target date:
    // - If all remaining effort fits before officialDeadline, target the last scheduled session day
    //   (keeping at least 1 day review buffer when possible, never exceeding officialDeadline).
    // - If official deadline already passed or effort does not fit, mark infeasible clearly!
    let revisedTargetDate = ''
    let taskFeasible = true
    let riskNote = ''

    if (!isDateOnly(officialDeadline)) {
      revisedTargetDate = sessionPlan.sessions.length
        ? sessionPlan.sessions[sessionPlan.sessions.length - 1].date
        : shiftDay(today, 1)
    } else if (daysLeft !== null && daysLeft < 0) {
      taskFeasible = false
      anyInfeasible = true
      revisedTargetDate = officialDeadline
      riskNote = `Official deadline (${officialDeadline}) has already passed; immediate recovery or scope reduction required.`
      infeasibleReasons.push(`"${task.title}": ${riskNote}`)
    } else if (sessionPlan.remainingUnscheduledHours > 0.25) {
      taskFeasible = false
      anyInfeasible = true
      revisedTargetDate = officialDeadline
      riskNote = `Only ${sessionPlan.scheduledHours}h of realistic working slots exist for ${chosenMember.name} before official deadline ${officialDeadline} (${remainingHours}h needed).`
      infeasibleReasons.push(`"${task.title}": ${riskNote}`)
    } else {
      const lastSessionDay = sessionPlan.sessions.length
        ? sessionPlan.sessions[sessionPlan.sessions.length - 1].date
        : (officialDeadline > today ? shiftDay(officialDeadline, -1) : officialDeadline)
      revisedTargetDate = lastSessionDay <= officialDeadline ? lastSessionDay : officialDeadline
    }

    revisedTargetByTaskId.set(id, revisedTargetDate)

    const taskTriggers = assessment.triggers.filter((tr) => tr.taskId === id)
    const reasonText = [
      taskTriggers.map((tr) => tr.reason).join(' '),
      redistributed
        ? `Suggested reassigning from ${currentMember.name} (${currentOwnerCap}h free) to ${chosenMember.name} so remaining ${remainingHours}h fits before ${officialDeadline}.`
        : '',
      taskFeasible
        ? `Revised target ${revisedTargetDate} preserves official deadline ${officialDeadline || 'TBD'} with ${sessionPlan.sessions.length} alternative working session(s).`
        : riskNote
    ].filter(Boolean).join(' ')

    changes.push({
      taskId: id,
      title: task.title,
      officialDeadline, // strictly preserved!
      originalTargetDate: originalTarget || previousTarget || '',
      previousTargetDate: previousTarget,
      revisedTargetDate,
      currentOwner: currentMember.name,
      suggestedOwner: chosenMember.name,
      redistributed,
      remainingHours,
      daysUntilOfficialDeadline: daysLeft,
      suggestedSessions: sessionPlan.sessions,
      affectedDependencies: depIds,
      feasible: taskFeasible,
      riskNote,
      explanation: reasonText
    })
  }

  const mandatoryRubricItems = extractMandatoryRequirements(rubricText)
  let priorityAdvice = anyInfeasible
    ? [
        'No fully feasible recovery schedule fits all remaining effort before the official deadline without overloading team capacity.',
        mandatoryRubricItems.length
          ? `Prioritise mandatory rubric deliverables first: ${mandatoryRubricItems.slice(0, 4).join('; ')}.`
          : 'Prioritise high-weight rubric deliverables and core working features first, deferring optional polish.'
      ]
    : [
        'Review and approve the revised targets below to update your schedule while keeping all official deadlines intact.'
      ]

  let summary = anyInfeasible
    ? `Detected ${assessment.triggers.length} schedule deviation(s). Full recovery before the official deadline is at risk — prioritise mandatory rubric requirements and review the proposed adjustments below.`
    : `Detected ${assessment.triggers.length} schedule deviation(s) across ${changes.length} task(s). A feasible recovery plan is ready while preserving every official deadline.`

  // Optional ILMU AI enrichment for calm, personalised recovery explanations
  // (never blocks or breaks deterministic recovery when ILMU is unavailable or returns invalid JSON!)
  let aiEnhanced = false
  if (apiKey) {
    try {
      const completion = await createChatCompletionWithFallback({
        apiKey,
        systemInstruction: [
          `You are Syncy, an empathetic academic project recovery coach for "${structured.project?.name || 'the project'}".`,
          'Explain the deterministic replanning adjustments clearly and calmly.',
          'NEVER suggest postponing official deadlines and NEVER judge students for working styles or delays.',
          'When feasible is false, recommend prioritising mandatory assignment/rubric requirements first.'
        ].join('\n'),
        prompt: JSON.stringify({
          today,
          timeZone,
          officialProjectDeadline: projectDeadline || 'TBD',
          feasible: !anyInfeasible,
          triggers: assessment.triggers.slice(0, 10),
          mandatoryRubricItems: mandatoryRubricItems.slice(0, 8),
          proposedChanges: changes.map((c) => ({
            taskId: c.taskId,
            title: c.title,
            previousTargetDate: c.previousTargetDate,
            revisedTargetDate: c.revisedTargetDate,
            officialDeadline: c.officialDeadline,
            redistributed: c.redistributed,
            currentOwner: c.currentOwner,
            suggestedOwner: c.suggestedOwner,
            remainingHours: c.remainingHours,
            feasible: c.feasible,
            riskNote: c.riskNote
          }))
        }, null, 2),
        responseFormat: REPLAN_AI_FORMAT,
        temperature: 0.3,
        fetchImpl
      })
      const parsed = parseJsonResponse(completion.outputText)
      if (parsed?.summary) {
        summary = String(parsed.summary).trim()
        aiEnhanced = true
      }
      if (Array.isArray(parsed?.taskExplanations)) {
        for (const item of parsed.taskExplanations) {
          const target = changes.find((c) => c.taskId === String(item?.taskId || ''))
          if (target && item?.explanation) {
            target.explanation = String(item.explanation).trim()
          }
        }
      }
      if (Array.isArray(parsed?.priorityAdvice) && parsed.priorityAdvice.length) {
        priorityAdvice = parsed.priorityAdvice.map(String).slice(0, 4)
      }
    } catch {
      // Deterministic explanations remain intact when ILMU is unavailable or malformed
    }
  }

  return {
    skipped: false,
    unchanged: false,
    needsReplanning: true,
    fingerprint,
    triggers: assessment.triggers,
    proposal: {
      id: `replan-${Date.now()}`,
      status: 'pending',
      requiresConfirmation: true,
      feasible: !anyInfeasible,
      aiEnhanced,
      createdAt: new Date().toISOString(),
      fingerprint,
      summary,
      infeasibleReasons,
      priorityAdvice,
      mandatoryRubricItems,
      changes
    }
  }
}
