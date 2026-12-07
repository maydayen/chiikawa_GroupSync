import { daysBetween, isDateOnly, preferredTimeZone, shiftDay, todayKey } from '../src/utils/dateTime.js'
import {
  extractDeadlineFromText,
  extractStructuredDocumentFacts,
  parseFlexibleDate
} from './pdfExtract.js'
import {
  DEFAULT_PRODUCTIVITY_PREFS,
  computeRecommendedTargetDate,
  normalizeProductivityPrefs,
  parseEffortHours,
  resolvePreferredBufferHours
} from '../src/utils/taskPlanning.js'

// =============================================================================
// Synkita Universal Deterministic Plan Validation, Scheduling & Feasibility Engine
//
// Never relies solely on the ILMU LLM for date math, milestone enforcement,
// capacity checks, dependency ordering, availability conflict detection,
// unscheduled hour tracking, workload summaries, or rubric/requirement coverage.
// =============================================================================

const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/

const BLOCKING_WARNING_CODES = new Set([
  'SESSION_CONFLICT',
  'UNAVAILABLE_MEMBER',
  'EXCEEDS_DAILY_CAPACITY',
  'INSUFFICIENT_WORKING_HOURS',
  'INSUFFICIENT_REVIEW_TIME',
  'DEPENDENCY_ORDER_VIOLATION',
  'MISSING_RUBRIC_REQUIREMENT',
  'MISSING_DELIVERABLE',
  'MISSING_MILESTONE_COVERAGE',
  'MISSING_DEADLINE',
  'INCOMPLETE_EXTRACTION',
  'DOCUMENT_CONFLICT',
  'WORKLOAD_IMBALANCE',
  'SINGLE_MEMBER_OVERLOAD',
  'UNSUPPORTED_ASSUMPTION'
])

const TECH_STACK_TOKENS = [
  'react', 'vue', 'angular', 'next.js', 'nextjs', 'svelte', 'flutter',
  'django', 'flask', 'fastapi', 'spring boot', 'laravel', 'express.js',
  'mongodb', 'postgresql', 'mysql', 'firebase', 'supabase', 'docker', 'kubernetes',
  'graphql', 'typescript', 'tailwind'
]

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

function round1(val) {
  return Math.round((Number(val) || 0) * 10) / 10
}

function intervalsOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd
}

function normalizeText(value) {
  return String(value || '').trim().toLowerCase()
}

function sessionDurationMinutes(sess) {
  const s = parseMinutes(sess?.start)
  const e = parseMinutes(sess?.end)
  if (s === null || e === null || e <= s) return 0
  return e - s
}

function extractMatchTokens(phrase) {
  const stop = new Set([
    'must', 'should', 'required', 'mandatory', 'include', 'deliverable', 'submit',
    'section', 'with', 'from', 'that', 'this', 'your', 'project', 'will', 'have',
    'been', 'into', 'across', 'based', 'using', 'clear', 'proper', 'complete',
    'group', 'team', 'assignment', 'students', 'each', 'also', 'when', 'where',
    'their', 'about', 'other', 'more', 'some', 'such', 'well'
  ])
  return String(phrase || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stop.has(w))
}

function phraseCoveredByTasks(phrase, tasks) {
  const tokens = extractMatchTokens(phrase)
  if (!tokens.length) return { covered: true, matchedTaskIds: [] }
  const matchedTaskIds = []
  let combinedMatched = new Set()

  for (const t of tasks) {
    const haystack = `${t.title} ${t.description} ${t.rubricRequirement || ''} ${t.sourceRef || ''} ${t.milestoneName || ''}`.toLowerCase()
    let hits = 0
    for (const tok of tokens) {
      if (haystack.includes(tok)) {
        hits++
        combinedMatched.add(tok)
      }
    }
    if (hits > 0 && hits / tokens.length >= 0.25) {
      matchedTaskIds.push(t.id)
    }
  }
  const threshold = tokens.length <= 3 ? 0.34 : 0.32
  return {
    covered: combinedMatched.size / tokens.length >= threshold,
    matchedTaskIds
  }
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
    .filter((l) => l.length >= 10 && l.length <= 180)

  const mandatory = []
  for (const line of lines) {
    if (/\b(must|mandatory|required|deliverable|submit|include|section|component|rubric)\b/i.test(line)) {
      if (!mandatory.some((m) => m.toLowerCase() === line.toLowerCase())) {
        mandatory.push(line)
      }
    }
    if (mandatory.length >= 12) break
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

  return list.map((m, idx) => {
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
    return { member: null, valid: false, reason: `Unknown ownerUserId "${rawUid}".` }
  }
  const rawName = String(item?.owner || '').trim()
  if (!rawName) return { member: null, valid: false, reason: 'Missing task owner.' }
  const byName = memberProfiles.find((m) => m.name.toLowerCase() === rawName.toLowerCase())
  if (byName) return { member: byName, valid: true }
  return { member: null, valid: false, reason: `Unknown team member "${rawName}".` }
}

/**
 * Detect circular dependencies using Kahn's topological sort.
 */
function analyzeDependencies(tasks) {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const byTitle = new Map(tasks.map((t) => [normalizeText(t.title), t]))
  const unresolved = []
  const adj = new Map(tasks.map((t) => [t.id, []]))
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
  return {
    prereqsByTask,
    dependentsByTask: adj,
    unresolved,
    cycleIds,
    order: [...topoOrder, ...cycleIds]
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

function calendarEventAppliesToMember(e, member) {
  if (!e?.owner) return true
  if (normalizeText(e.owner) === member.name.toLowerCase()) return true
  return e.kind === 'team' || e.kind === 'meeting'
}

function findFeasibleWorkingSessions({
  requiredMinutes,
  member,
  windowStart,
  windowEnd,
  availability,
  calendarEvents,
  occupiedByMemberDay,
  dailyHoursByMemberDay
}) {
  const needed = Math.max(0, Math.round(requiredMinutes || 0))
  if (needed < 30 || !isDateOnly(windowStart) || !isDateOnly(windowEnd) || windowEnd < windowStart) {
    return { sessions: [], unscheduledMinutes: needed, usedConfirmedAvailability: false }
  }

  const sessionCap = Math.max(30, Math.min(240, member.prefs.preferredSessionMinutes || 90))
  const dailyCapHours = member.prefs.maxDailyWorkloadHours || 4
  const workStart = parseMinutes(member.prefs.preferredWorkStart) ?? 9 * 60
  const workEnd = parseMinutes(member.prefs.preferredWorkEnd) ?? 21 * 60

  const { busy: memberBusy, available: memberConfirmedFree } = getMemberAvailability(member, availability)
  const hasConfirmedSlots = memberConfirmedFree.length > 0

  const sessions = []
  let remaining = needed
  let guardDays = 0

  for (let day = windowStart; day <= windowEnd && remaining >= 30 && guardDays < 180; day = shiftDay(day, 1), guardDays++) {
    const dayKey = `${member.name}:${day}`
    const alreadyHours = dailyHoursByMemberDay.get(dayKey) || 0
    let remainingDailyMins = Math.max(0, Math.round((dailyCapHours - alreadyHours) * 60))
    if (remainingDailyMins < 30) continue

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
        .filter((e) => e.date === day && calendarEventAppliesToMember(e, member))
        .map((e) => [parseMinutes(e.start), parseMinutes(e.end)]),
      ...(occupiedByMemberDay.get(dayKey) || [])
    ].filter(([s, e]) => s !== null && e !== null && e > s).sort((a, b) => a[0] - b[0])

    for (const [wStart, wEnd] of candidateWindows) {
      let cursor = wStart
      for (const [bStart, bEnd] of blocked) {
        if (bEnd <= cursor) continue
        if (bStart >= wEnd) break
        while (remaining >= 30 && remainingDailyMins >= 30 && bStart - cursor >= 30) {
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
      while (remaining >= 30 && remainingDailyMins >= 30 && wEnd - cursor >= 30) {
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
 * Returns truthful validation verdict, exact reconciled totals, coverage audit,
 * conflict list, unscheduled hours, and concrete remediation suggestions.
 */
export function validateAndRepairPlan({
  tasks = [],
  members = [],
  memberPreferences = {},
  existingTasks = [],
  availability = [],
  calendarEvents = [],
  projectDeadline = '',
  projectStartDate = '',
  rubricText = '',
  rubricRequirements = [],
  documentFacts = null,
  extractionQuality = 'good',
  extractionWarnings = [],
  today = todayKey(),
  timeZone = preferredTimeZone()
} = {}) {
  const memberProfiles = resolveMemberProfiles(members, memberPreferences)
  const errors = []
  const warnings = []
  const adjustments = []
  const assumptions = []
  const remediationSuggestions = []

  const facts = documentFacts || (String(rubricText || '').trim()
    ? extractStructuredDocumentFacts(rubricText, { extractionQuality })
    : null)

  // Check extraction completeness & internal document conflicts upfront
  const effectiveExtractionQuality = extractionQuality || facts?.extractionQuality || 'good'
  if (effectiveExtractionQuality === 'empty' || effectiveExtractionQuality === 'garbled') {
    errors.push({
      code: 'INCOMPLETE_EXTRACTION',
      message: effectiveExtractionQuality === 'garbled'
        ? 'Uploaded document text appeared garbled or incomplete; tasks may not reflect all official requirements.'
        : 'Could not reliably extract readable text from the uploaded document.'
    })
    remediationSuggestions.push('Upload a clearer PDF/DOCX/TXT document or paste the full assignment text directly, then re-analyze.')
  } else if (effectiveExtractionQuality === 'partial') {
    warnings.push({
      code: 'INCOMPLETE_EXTRACTION',
      message: 'Document extraction was partial; verify that all tables, dates, and requirements were captured.'
    })
  }
  for (const ew of Array.isArray(extractionWarnings) ? extractionWarnings : []) {
    if (ew && !assumptions.includes(ew)) assumptions.push(ew)
  }

  if (Array.isArray(facts?.conflicts) && facts.conflicts.length) {
    for (const conflict of facts.conflicts) {
      warnings.push({
        code: 'DOCUMENT_CONFLICT',
        message: conflict
      })
    }
    remediationSuggestions.push('Resolve conflicting dates, team sizes, or rubric totals in the brief with your instructor or team before confirming.')
  }

  // Resolve official start date & official deadline without inventing them silently
  const resolvedStartDate = parseFlexibleDate(projectStartDate) || parseFlexibleDate(facts?.officialStartDate) || ''
  const explicitUserDeadline = parseFlexibleDate(projectDeadline)
  const docDeadline = parseFlexibleDate(facts?.officialDeadline) || extractDeadlineFromText(rubricText)
  const cleanProjectDeadline = explicitUserDeadline || docDeadline || ''
  const deadlineSource = explicitUserDeadline
    ? 'user_project'
    : docDeadline
      ? 'document'
      : 'unspecified'

  const planningFloorDate = resolvedStartDate && resolvedStartDate > today ? resolvedStartDate : today

  if (!cleanProjectDeadline) {
    const anyTaskHasDue = (Array.isArray(tasks) ? tasks : []).some((t) => isDateOnly(parseFlexibleDate(t?.officialDeadline || t?.due)))
    assumptions.push('Project official deadline was not provided; individual task deadlines or a 7-day planning horizon were assumed.')
    if (!anyTaskHasDue) {
      warnings.push({
        code: 'MISSING_DEADLINE',
        message: 'No official submission deadline was found in the document or project settings; dates below use a tentative 7-day planning horizon and require confirmation.'
      })
      remediationSuggestions.push('Confirm the official project submission deadline before finalizing the schedule.')
    }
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

  // Step 1: Normalize tasks & validate owners/deadlines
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

    const estimatedHours = round1(parseEffortHours(item?.estimatedHours ?? item?.effort, 2))
    plannedHoursByMember.set(
      assignedMember.name,
      (plannedHoursByMember.get(assignedMember.name) || 0) + estimatedHours
    )

    const rawOfficial = parseFlexibleDate(item?.officialDeadline || item?.due)
    const fallbackHorizon = shiftDay(planningFloorDate, 7)
    const officialDeadline = isDateOnly(rawOfficial)
      ? (cleanProjectDeadline && rawOfficial > cleanProjectDeadline ? cleanProjectDeadline : rawOfficial)
      : (cleanProjectDeadline || fallbackHorizon)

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
    const requirementType = item?.requirementType === 'suggested_support' ? 'suggested_support' : 'mandatory'
    const effortSource = item?.effortSource === 'document' || item?.effortSource === 'user'
      ? item.effortSource
      : 'ai_estimate'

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
      proposedTargetDate: parseFlexibleDate(item?.targetDate),
      targetDate: parseFlexibleDate(item?.targetDate),
      estimatedHours,
      remainingHours: estimatedHours,
      scheduledHours: 0,
      unscheduledHours: estimatedHours,
      effort: `${estimatedHours}h`,
      effortSource,
      requirementType,
      sourceRef: String(item?.sourceRef || '').trim(),
      milestoneName: String(item?.milestoneName || '').trim(),
      rubricRequirement: String(item?.rubricRequirement || '').trim(),
      rubricWeight: typeof item?.rubricWeight === 'number' && Number.isFinite(item.rubricWeight) ? item.rubricWeight : null,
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
    // Respect both official start date (when in the future) and prerequisite finish
    const floorWithStart = planningFloorDate <= task.officialDeadline ? planningFloorDate : today
    task._earliestStart = latestPrereq && latestPrereq > floorWithStart ? latestPrereq : floorWithStart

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
      today: floorWithStart,
      estimatedHours: task.estimatedHours,
      prerequisiteTargets: prereqTargets
    })

    const aiTargetValid =
      isDateOnly(task.proposedTargetDate) &&
      task.proposedTargetDate >= floorWithStart &&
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

  // Reverse topological pass: pull prerequisite targets earlier when downstream dependents need them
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
      const floorWithStart = planningFloorDate <= task.officialDeadline ? planningFloorDate : today
      const tightened = computeRecommendedTargetDate({
        officialDeadline: task.officialDeadline,
        prefs: member.prefs,
        today: floorWithStart,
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

  // Step 4: Validate & complete working sessions against confirmed availability, busy blocks, start date, and daily cap
  const occupiedByMemberDay = new Map()
  const dailyHoursByMemberDay = new Map()
  const membersWithAssumedAvailability = new Set()

  for (const taskId of depGraph.order) {
    const task = taskById.get(taskId)
    if (!task) continue
    const member = memberByName.get(task.owner) || memberProfiles[0]
    const { busy: memberBusy, available: memberConfirmedFree } = getMemberAvailability(member, availability)
    const requiredMinutes = Math.max(30, Math.round((task.estimatedHours || 2) * 60))
    const windowStart = task._earliestStart && task._earliestStart > today ? task._earliestStart : today

    if (!memberConfirmedFree.length) {
      membersWithAssumedAvailability.add(member.name)
    }

    const validProposed = []
    let acceptedProposedMins = 0
    for (const sess of task.suggestedSessions) {
      const sDate = parseFlexibleDate(sess?.date) || task.targetDate || ''
      const sStart = parseMinutes(sess?.start)
      let sEnd = parseMinutes(sess?.end)
      if (!isDateOnly(sDate) || sStart === null || sEnd === null || sEnd <= sStart) continue

      if (sDate < windowStart || sDate > task.officialDeadline) {
        warnings.push({
          code: 'SESSION_CONFLICT',
          taskId: task.id,
          taskTitle: task.title,
          message: `Removed out-of-window AI session (${sDate} ${sess.start}-${sess.end}) outside ${windowStart}..${task.officialDeadline} for ${member.name}.`
        })
        continue
      }

      // Cap AI-suggested sessions so total scheduled duration matches estimated effort
      const remainingBudget = requiredMinutes - acceptedProposedMins
      if (remainingBudget < 30) {
        adjustments.push(`Removed excess AI session (${sDate} ${sess.start}-${sess.end}) for "${task.title}" to match ${task.estimatedHours}h estimated effort.`)
        continue
      }
      if ((sEnd - sStart) > remainingBudget + 15) {
        sEnd = sStart + remainingBudget
        adjustments.push(`Trimmed AI session on ${sDate} for "${task.title}" to ${formatMinutes(sStart)}-${formatMinutes(sEnd)} to match ${task.estimatedHours}h estimated effort.`)
      }

      const busyClash = memberBusy.some((b) =>
        b.date === sDate && intervalsOverlap(sStart, sEnd, parseMinutes(b.start || b.start_time) ?? -1, parseMinutes(b.end || b.end_time) ?? -1)
      )
      const calClash = (Array.isArray(calendarEvents) ? calendarEvents : []).some((e) =>
        e.date === sDate &&
        calendarEventAppliesToMember(e, member) &&
        intervalsOverlap(sStart, sEnd, parseMinutes(e.start) ?? -1, parseMinutes(e.end) ?? -1)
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
      acceptedProposedMins += (sEnd - sStart)
      if (!occupiedByMemberDay.has(dayKey)) occupiedByMemberDay.set(dayKey, [])
      occupiedByMemberDay.get(dayKey).push([sStart, sEnd])
      dailyHoursByMemberDay.set(dayKey, (dailyHoursByMemberDay.get(dayKey) || 0) + (sEnd - sStart) / 60)
    }

    // Complete any remaining unscheduled minutes deterministically (strictly on or before officialDeadline!)
    let scheduledMins = validProposed.reduce((sum, s) => sum + sessionDurationMinutes(s), 0)
    let remainingMins = Math.max(0, requiredMinutes - scheduledMins)
    const combinedSessions = [...validProposed]

    if (remainingMins >= 30 && windowStart <= task.officialDeadline) {
      const clampedTarget = task.targetDate <= task.officialDeadline ? task.targetDate : task.officialDeadline
      const targetEnd = clampedTarget >= windowStart ? clampedTarget : windowStart
      const scheduled = findFeasibleWorkingSessions({
        requiredMinutes: remainingMins,
        member,
        windowStart,
        windowEnd: targetEnd,
        availability,
        calendarEvents,
        occupiedByMemberDay,
        dailyHoursByMemberDay
      })
      combinedSessions.push(...scheduled.sessions)
      remainingMins = scheduled.unscheduledMinutes

      // If still unscheduled and review buffer exists before officialDeadline, try up to officialDeadline (never past!)
      if (remainingMins >= 30 && task.officialDeadline > targetEnd) {
        const spill = findFeasibleWorkingSessions({
          requiredMinutes: remainingMins,
          member,
          windowStart: shiftDay(targetEnd, 1),
          windowEnd: task.officialDeadline,
          availability,
          calendarEvents,
          occupiedByMemberDay,
          dailyHoursByMemberDay
        })
        if (spill.sessions.length) {
          combinedSessions.push(...spill.sessions)
          remainingMins = spill.unscheduledMinutes
          adjustments.push(`Extended "${task.title}" working sessions up to official deadline (${task.officialDeadline}) due to tight capacity before ${targetEnd}.`)
        }
      }
    }

    combinedSessions.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start))
    task.suggestedSessions = combinedSessions
    const totalSchedMins = combinedSessions.reduce((sum, s) => sum + sessionDurationMinutes(s), 0)
    task.scheduledHours = round1(totalSchedMins / 60)
    task.unscheduledHours = round1(Math.max(0, task.estimatedHours - task.scheduledHours))

    // Keep planned completion (`targetDate`) aligned when sessions spill closer
    // to the deadline, and ensure it never exceeds the official deadline.
    if (combinedSessions.length) {
      const latestSessionDate = combinedSessions[combinedSessions.length - 1].date
      if (
        isDateOnly(latestSessionDate) &&
        latestSessionDate <= task.officialDeadline &&
        (!isDateOnly(task.targetDate) || latestSessionDate > task.targetDate)
      ) {
        task.targetDate = latestSessionDate
      }
    }
    if (isDateOnly(task.targetDate) && isDateOnly(task.officialDeadline) && task.targetDate > task.officialDeadline) {
      task.targetDate = task.officialDeadline
    }

    if (remainingMins >= 30 || task.unscheduledHours >= 0.5) {
      const hrsLeft = task.unscheduledHours >= 0.5 ? task.unscheduledHours : round1(remainingMins / 60)
      const msg = `${member.name} lacks ${hrsLeft}h of feasible working slots for "${task.title}" before ${task.officialDeadline}. Consider reassigning, freeing availability before the deadline, or adjusting scope.`
      warnings.push({
        code: 'INSUFFICIENT_WORKING_HOURS',
        taskId: task.id,
        taskTitle: task.title,
        unscheduledHours: hrsLeft,
        message: msg
      })
      task.schedulingRisk = task.schedulingRisk ? `${task.schedulingRisk} ${msg}` : msg
    }

    // Sync first working session onto allocatedStart/End/Date for UI compatibility
    if (task.suggestedSessions.length) {
      task.allocatedStart = task.suggestedSessions[0].start
      task.allocatedEnd = task.suggestedSessions[0].end
      task.allocatedDate = task.suggestedSessions[0].date
    } else {
      task.allocatedStart = ''
      task.allocatedEnd = ''
      task.allocatedDate = ''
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

  // Step 5: Exact deterministic workload summary (estimated, scheduled, unscheduled) & anti-overload audit
  const workloadSummary = memberProfiles.map((m) => {
    const owned = normalized.filter((t) => t.owner === m.name)
    const plannedHours = round1(owned.reduce((sum, t) => sum + (t.estimatedHours || 0), 0))
    const scheduledHours = round1(owned.reduce((sum, t) => sum + (t.scheduledHours || 0), 0))
    const unscheduledHours = round1(owned.reduce((sum, t) => sum + (t.unscheduledHours || 0), 0))
    const existingHours = round1(existingHoursByMember.get(m.name) || 0)
    const totalHours = round1(plannedHours + existingHours)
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
      scheduledHours,
      unscheduledHours,
      highDifficultyCount
    }
  })

  const totals = {
    totalTasks: normalized.length,
    memberCount: memberProfiles.length,
    totalEstimatedHours: round1(normalized.reduce((sum, t) => sum + (t.estimatedHours || 0), 0)),
    totalScheduledHours: round1(normalized.reduce((sum, t) => sum + (t.scheduledHours || 0), 0)),
    totalUnscheduledHours: round1(normalized.reduce((sum, t) => sum + (t.unscheduledHours || 0), 0))
  }

  if (totals.totalUnscheduledHours >= 0.5) {
    const overloaded = workloadSummary.filter((w) => w.unscheduledHours >= 0.5).map((w) => `${w.member} (${w.unscheduledHours}h unscheduled)`)
    const lighter = [...workloadSummary].sort((a, b) => a.totalHours - b.totalHours)[0]
    remediationSuggestions.push(
      memberProfiles.length >= 2 && lighter && lighter.unscheduledHours < 0.5
        ? `Reassign or split unscheduled tasks from ${overloaded.join(', ')} to ${lighter.member}, run independent tasks in parallel, or add confirmed availability slots.`
        : `Add confirmed availability windows, raise daily capacity limits, or reduce scope for ${overloaded.join(', ')}.`
    )
  }

  if (memberProfiles.length >= 2 && normalized.length >= 2) {
    const avgHours = workloadSummary.reduce((s, w) => s + w.totalHours, 0) / workloadSummary.length
    const maxEntry = workloadSummary.reduce((a, b) => (b.totalHours > a.totalHours ? b : a), workloadSummary[0])
    const minEntry = workloadSummary.reduce((a, b) => (b.totalHours < a.totalHours ? b : a), workloadSummary[0])
    if (avgHours > 0 && maxEntry.totalHours - minEntry.totalHours > 3 && maxEntry.totalHours > avgHours * 1.55) {
      warnings.push({
        code: 'WORKLOAD_IMBALANCE',
        message: `Workload imbalance detected: ${maxEntry.member} has ${maxEntry.totalHours}h total effort vs ${minEntry.member} (${minEntry.totalHours}h). Consider rebalancing by effort hours.`
      })
      remediationSuggestions.push(`Move ~${round1((maxEntry.totalHours - minEntry.totalHours) / 2)}h of work from ${maxEntry.member} to ${minEntry.member} to balance effort.`)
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

  // Step 6: Universal feasibility coverage check (Rubric-driven when rubric exists; Deliverable-driven otherwise)
  const hasExplicitRubric = Boolean(
    (Array.isArray(rubricRequirements) && rubricRequirements.length) ||
    facts?.hasRubric
  )
  const rubricCoverage = []
  const requirementCoverage = []
  const missingRubricItems = []
  const missingDeliverables = []

  if (normalized.length) {
    if (hasExplicitRubric) {
      const criteriaList = Array.isArray(rubricRequirements) && rubricRequirements.length
        ? rubricRequirements.map((r) => ({ criterion: String(r), marks: null, expectations: String(r) }))
        : (facts?.rubricCriteria || [])
      for (const rc of criteriaList) {
        const phrase = `${rc.criterion} ${rc.expectations || ''}`.trim()
        const check = phraseCoveredByTasks(phrase, normalized)
        rubricCoverage.push({
          criterion: rc.criterion,
          marks: rc.marks ?? null,
          covered: check.covered,
          matchedTaskIds: check.matchedTaskIds
        })
        if (!check.covered) {
          missingRubricItems.push(rc.criterion)
        }
      }
      if (missingRubricItems.length) {
        warnings.push({
          code: 'MISSING_RUBRIC_REQUIREMENT',
          items: missingRubricItems,
          message: `Some grading rubric criteria may not be explicitly covered: ${missingRubricItems.slice(0, 4).join('; ')}.`
        })
      }
    } else if (String(rubricText || '').trim()) {
      // No grading rubric -> validate against explicit project requirements / deliverables instead!
      const reqList = extractMandatoryRequirements(rubricText, [])
      for (const req of reqList.slice(0, 10)) {
        const check = phraseCoveredByTasks(req, normalized)
        requirementCoverage.push({
          requirement: req,
          covered: check.covered,
          matchedTaskIds: check.matchedTaskIds
        })
        if (!check.covered) {
          missingDeliverables.push(req)
          missingRubricItems.push(req)
        }
      }
      if (missingDeliverables.length) {
        warnings.push({
          code: 'MISSING_DELIVERABLE',
          items: missingDeliverables,
          message: `Some explicit project requirements may not be covered: ${missingDeliverables.slice(0, 3).join('; ')}.`
        })
      }
    }

    // Check intermediate milestone coverage when document defines multiple milestones
    const milestones = Array.isArray(facts?.milestones) ? facts.milestones : []
    const substantiveMilestones = milestones.filter(
      (ms) => ms?.date && !/\b(?:release|kickoff|assigned|orientation)\b/i.test(ms.name || '')
    )
    if (substantiveMilestones.length >= 2) {
      const uncoveredMilestones = []
      for (const ms of substantiveMilestones) {
        const check = phraseCoveredByTasks(`${ms.name} ${ms.deliverable || ''}`, normalized)
        const hasTaskNearDate = normalized.some((t) => t.officialDeadline === ms.date || t.targetDate <= ms.date)
        if (!check.covered && !hasTaskNearDate) {
          uncoveredMilestones.push(`${ms.name} (${ms.date})`)
        }
      }
      if (uncoveredMilestones.length) {
        warnings.push({
          code: 'MISSING_MILESTONE_COVERAGE',
          items: uncoveredMilestones,
          message: `Intermediate milestone(s) may lack dedicated tasks: ${uncoveredMilestones.slice(0, 3).join('; ')}.`
        })
      }
    }

    // Check for unsupported tech stack assumptions when document doesn't mention those tools
    const lowerDoc = String(rubricText || '').toLowerCase()
    if (lowerDoc.length >= 80) {
      const inventedTech = new Set()
      for (const t of normalized) {
        if (t.requirementType === 'suggested_support') continue
        const taskText = `${t.title} ${t.description}`.toLowerCase()
        for (const tech of TECH_STACK_TOKENS) {
          const escaped = tech.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
          const re = new RegExp(`\\b${escaped}\\b`, 'i')
          if (re.test(taskText) && !re.test(lowerDoc)) {
            inventedTech.add(tech)
          }
        }
      }
      if (inventedTech.size > 0) {
        warnings.push({
          code: 'UNSUPPORTED_ASSUMPTION',
          items: [...inventedTech],
          message: `Plan mentions specific technology (${[...inventedTech].slice(0, 4).join(', ')}) not specified in the uploaded document; treat as optional suggestion rather than a mandatory requirement.`
        })
      }
    }
  }

  const blockingWarnings = warnings.filter((w) => BLOCKING_WARNING_CODES.has(w.code))
  const hasHardConflictsOrInfeasibility =
    errors.length > 0 ||
    blockingWarnings.length > 0 ||
    totals.totalUnscheduledHours >= 0.5

  const fullyValidated = !hasHardConflictsOrInfeasibility && normalized.length > 0
  const validationStatus = errors.length > 0 || totals.totalUnscheduledHours >= 0.5
    ? 'infeasible'
    : blockingWarnings.length > 0
      ? 'needs_review'
      : 'validated'

  const requiresRevision = errors.some((e) =>
    ['CIRCULAR_DEPENDENCY', 'UNRESOLVED_DEPENDENCY'].includes(e.code)
  )

  return {
    valid: fullyValidated,
    fullyValidated,
    validationStatus,
    validationMode: hasExplicitRubric ? 'rubric' : 'requirements',
    deadlineSource,
    officialStartDate: resolvedStartDate,
    officialDeadline: cleanProjectDeadline,
    extractionQuality: effectiveExtractionQuality,
    requiresRevision,
    timeZone,
    tasks: normalized,
    totals,
    errors,
    warnings,
    adjustments,
    assumptions,
    remediationSuggestions: [...new Set(remediationSuggestions)],
    workloadSummary,
    rubricCoverage,
    requirementCoverage,
    missingRubricItems,
    missingDeliverables
  }
}

/**
 * Deterministic universal fallback planner when ILMU AI is unavailable or returns
 * unparseable/invalid output. Builds tasks dynamically from actual extracted
 * document milestones, rubric criteria, or deliverables (never hardcoded software
 * templates!) and validates the result through `validateAndRepairPlan`.
 */
export function buildDeterministicFallbackPlan({
  documentText = '',
  documentFacts = null,
  extractionQuality = 'good',
  existingTasks = [],
  members = [],
  memberPreferences = {},
  availability = [],
  calendarEvents = [],
  projectName = 'Project',
  projectDeadline = '',
  projectStartDate = '',
  rubricRequirements = [],
  today = todayKey(),
  timeZone = preferredTimeZone(),
  fallbackReason = 'ILMU AI is temporarily unavailable; generated a deterministic baseline plan.'
} = {}) {
  const memberProfiles = resolveMemberProfiles(members, memberPreferences)
  const facts = documentFacts || (String(documentText || '').trim()
    ? extractStructuredDocumentFacts(documentText, { extractionQuality })
    : null)
  const resolvedStart = parseFlexibleDate(projectStartDate) || parseFlexibleDate(facts?.officialStartDate) || ''
  const officialDeadline = parseFlexibleDate(projectDeadline) || parseFlexibleDate(facts?.officialDeadline) || extractDeadlineFromText(documentText) || ''
  const planningFloor = resolvedStart && resolvedStart > today ? resolvedStart : today
  const effectiveDue = officialDeadline || shiftDay(planningFloor, 7)

  let seedTasks = []
  const openExisting = (Array.isArray(existingTasks) ? existingTasks : []).filter((t) => t?.status !== 'Done')

  if (openExisting.length) {
    seedTasks = openExisting.map((t, idx) => ({
      id: String(t.id || `fb-${idx + 1}`),
      title: String(t.title || `Task ${idx + 1}`).trim(),
      description: String(t.description || '').trim(),
      priority: t.priority || 'Medium',
      complexity: t.complexity || t.priority || 'Medium',
      officialDeadline: parseFlexibleDate(t.due) || effectiveDue,
      estimatedHours: parseEffortHours(t.remainingHours ?? t.estimatedHours ?? t.effort, 2),
      effortSource: t.estimatedHours || t.effort ? 'user' : 'ai_estimate',
      rubricRequirement: t.rubricRequirement || '',
      dependsOn: Array.isArray(t.dependsOnTaskIds) ? t.dependsOnTaskIds : []
    }))
  } else if (facts?.milestones?.length >= 2 || facts?.rubricCriteria?.length || facts?.deliverables?.length) {
    const substantiveMilestones = (facts.milestones || []).filter(
      (ms) => ms?.date && !/\b(?:release|kickoff|orientation)\b/i.test(ms.name || '')
    )
    const milestonesByIdx = (idx, total) => {
      if (!substantiveMilestones.length) return { date: effectiveDue, name: '' }
      const mIdx = Math.min(substantiveMilestones.length - 1, Math.floor((idx / Math.max(1, total)) * substantiveMilestones.length))
      return { date: substantiveMilestones[mIdx].date, name: substantiveMilestones[mIdx].name }
    }

    if (facts.rubricCriteria?.length) {
      // Ground tasks in rubric criteria prioritized by mark weight (NOT converting marks to hours!).
      // Refine each rubric criterion with the document's extracted deliverable bullets that mention
      // it, so plans break requirements down instead of emitting one broad task per rubric heading.
      const sortedCriteria = [...facts.rubricCriteria]
      const deliverablePool = (facts.deliverables || []).slice()
      const matchedDeliverables = new Set()
      const seedFromCriteria = sortedCriteria.slice(0, 8).map((rc, idx) => {
        const ms = milestonesByIdx(idx, sortedCriteria.length)
        const isHighWeight = (rc.marks || 0) >= 25
        const criterionWords = rc.criterion.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4)
        const related = deliverablePool.filter((d) => {
          if (matchedDeliverables.has(d.text)) return false
          const hay = `${d.title} ${d.text}`.toLowerCase()
          const hits = criterionWords.filter((w) => hay.includes(w)).length
          const genericTitle = /^(data collection|budget|prototype|report|design|implementation|documentation)$/i.test(d.title || '')
          return hits >= 2 || (criterionWords.length === 1 && hits >= 1) || (hits >= 1 && genericTitle)
        })
        related.forEach((d) => matchedDeliverables.add(d.text))
        const subTasks = related.slice(0, 3).map((d, sIdx) => ({
          id: `fb-rubric-${idx + 1}-${sIdx + 1}`,
          title: (d.title || d.text).slice(0, 76),
          description: d.text,
          priority: isHighWeight ? 'High' : 'Medium',
          complexity: 'Medium',
          officialDeadline: ms.date || effectiveDue,
          milestoneName: ms.name,
          estimatedHours: 2,
          effortSource: 'ai_estimate',
          rubricRequirement: rc.criterion,
          rubricWeight: rc.marks ?? null,
          sourceRef: d.sectionRef ? `${d.sectionRef} (p.${d.page})` : (rc.sourceRef || ''),
          requirementType: 'mandatory',
          dependsOn: sIdx > 0 ? [`fb-rubric-${idx + 1}-${sIdx}`] : []
        }))
        const parentTask = {
          id: `fb-rubric-${idx + 1}`,
          title: rc.criterion.slice(0, 76),
          description: rc.expectations || `Complete requirements for ${rc.criterion}.`,
          priority: isHighWeight ? 'High' : 'Medium',
          complexity: isHighWeight ? 'High' : 'Medium',
          officialDeadline: ms.date || effectiveDue,
          milestoneName: ms.name,
          estimatedHours: subTasks.length ? subTasks.reduce((sum, s) => sum + s.estimatedHours, 0) + 1 : (isHighWeight ? 4 : 3),
          effortSource: 'ai_estimate',
          rubricRequirement: rc.criterion,
          rubricWeight: rc.marks ?? null,
          sourceRef: rc.sourceRef || '',
          requirementType: 'mandatory',
          dependsOn: idx > 0 && idx === sortedCriteria.slice(0, 8).length - 1 ? ['fb-rubric-1'] : []
        }
        return subTasks.length ? [parentTask, ...subTasks] : [parentTask]
      })
      seedTasks = seedFromCriteria.flat()
    } else if (substantiveMilestones.length >= 2) {
      seedTasks = substantiveMilestones.slice(0, 8).map((ms, idx) => ({
        id: `fb-ms-${idx + 1}`,
        title: ms.name.slice(0, 76),
        description: ms.deliverable || `Complete milestone deliverable for ${ms.name}.`,
        priority: idx === 0 || idx === substantiveMilestones.length - 1 ? 'High' : 'Medium',
        complexity: 'Medium',
        officialDeadline: ms.date,
        milestoneName: ms.name,
        estimatedHours: 3,
        effortSource: 'ai_estimate',
        rubricRequirement: ms.deliverable || ms.name,
        sourceRef: ms.sourceRef || '',
        requirementType: 'mandatory',
        dependsOn: idx > 0 ? [`fb-ms-${idx}`] : []
      }))
    } else {
      const reqs = facts.deliverables?.length
        ? facts.deliverables.slice(0, 6)
        : extractMandatoryRequirements(documentText, rubricRequirements).map((r) => ({ title: r.slice(0, 72), text: r, sectionRef: '', page: 1 }))
      seedTasks = reqs.map((req, idx) => ({
        id: `fb-req-${idx + 1}`,
        title: (req.title || req.text).slice(0, 76),
        description: req.text,
        priority: idx < 2 ? 'High' : 'Medium',
        complexity: idx < 2 ? 'High' : 'Medium',
        officialDeadline: effectiveDue,
        estimatedHours: 3,
        effortSource: 'ai_estimate',
        rubricRequirement: req.title || req.text.slice(0, 72),
        sourceRef: req.sectionRef ? `${req.sectionRef} (p.${req.page})` : '',
        requirementType: req.mandatory === false ? 'suggested_support' : 'mandatory',
        dependsOn: idx > 0 && idx === reqs.length - 1 ? ['fb-req-1'] : []
      }))
    }
  } else {
    const reqs = extractMandatoryRequirements(documentText, rubricRequirements)
    if (reqs.length) {
      seedTasks = reqs.slice(0, 6).map((req, idx) => ({
        id: `fb-req-${idx + 1}`,
        title: req.slice(0, 72),
        description: `Deliverable extracted from project brief: ${req}`,
        priority: idx < 2 ? 'High' : 'Medium',
        complexity: idx < 2 ? 'High' : 'Medium',
        officialDeadline: effectiveDue,
        estimatedHours: 3,
        effortSource: 'ai_estimate',
        rubricRequirement: req,
        requirementType: 'mandatory',
        dependsOn: idx > 0 && idx === reqs.slice(0, 6).length - 1 ? ['fb-req-1'] : []
      }))
    } else {
      seedTasks = [
        {
          id: 'fb-1',
          title: `Clarify scope & deliverables for ${projectName}`,
          description: 'Confirm explicit project deliverables, assessment criteria, and official dates.',
          priority: 'High',
          complexity: 'Medium',
          officialDeadline: shiftDay(effectiveDue, -Math.min(3, Math.max(1, Math.floor((daysBetween(planningFloor, effectiveDue) || 4) / 2)))),
          estimatedHours: 2,
          effortSource: 'ai_estimate',
          rubricRequirement: 'Project scope confirmation',
          requirementType: 'suggested_support',
          dependsOn: []
        },
        {
          id: 'fb-2',
          title: `Produce primary deliverable for ${projectName}`,
          description: 'Complete main required project output based on confirmed instructions.',
          priority: 'High',
          complexity: 'High',
          officialDeadline: effectiveDue,
          estimatedHours: 4,
          effortSource: 'ai_estimate',
          rubricRequirement: 'Primary deliverable',
          requirementType: 'suggested_support',
          dependsOn: ['fb-1']
        },
        {
          id: 'fb-3',
          title: 'Final quality review & submission check',
          description: 'Verify formatting, requirements coverage, and final submission package.',
          priority: 'Medium',
          complexity: 'Medium',
          officialDeadline: effectiveDue,
          estimatedHours: 2,
          effortSource: 'ai_estimate',
          rubricRequirement: 'Final review',
          requirementType: 'suggested_support',
          dependsOn: ['fb-2']
        }
      ]
    }
  }

  // Assign greedily by effort capacity ratio + real skill match (never task count alone)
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
      explanation: `Balanced by estimated effort (${task.estimatedHours}h AI estimate) and ${best.prefs.workingStyle.replace('_', ' ')} preference (~${best.preferredBufferHours}h buffer).`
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
    projectStartDate: resolvedStart,
    rubricText: documentText,
    rubricRequirements,
    documentFacts: facts,
    extractionQuality,
    today,
    timeZone
  })

  return {
    usedFallback: true,
    fallbackReason,
    detectedDeadline: officialDeadline,
    detectedStartDate: resolvedStart,
    extractedFacts: facts,
    totals: validation.totals,
    reply: `${fallbackReason} This is a deterministic baseline plan, NOT a full AI analysis — effort estimates are provisional and tasks cover the extracted requirements at a coarse granularity. Use "Retry AI analysis" once the AI service is available, or adjust tasks manually. Please review before saving.`,
    summary: `Deterministic fallback (not AI-analysed): ${validation.totals.totalTasks} task(s), ${validation.totals.totalEstimatedHours}h provisional effort estimate (${validation.totals.totalScheduledHours}h scheduled) across ${memberProfiles.length} member(s).`,
    tasks: validation.tasks,
    validation: {
      ...validation,
      usedFallback: true,
      fallbackReason
    }
  }
}
