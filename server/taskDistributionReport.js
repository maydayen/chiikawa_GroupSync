import { todayKey } from '../src/utils/dateTime.js'
import { createChatCompletionWithFallback, getServerApiKey, HttpError, parseJsonResponse } from './ilmu.js'
import { fetchLiveProjectSnapshot } from './rag.js'

const REPORT_NARRATIVE_SCHEMA = {
  type: 'text',
  mime_type: 'application/json',
  schema: {
    type: 'object',
    properties: {
      executiveSummary: {
        type: 'string',
        description: 'Formal 1-2 paragraph executive summary covering project scope, task distribution balance, key risks, and approval readiness.'
      },
      projectTeamOverviewNarrative: {
        type: 'string',
        description: 'Concise formal overview of the project, deadline, team structure, and documented capabilities/gaps.'
      },
      taskAnalysisNarrative: {
        type: 'string',
        description: 'Analytical summary of task scope, priority mix, complexities, dependencies, and duration completeness.'
      },
      allocationRationaleNarrative: {
        type: 'string',
        description: 'Explanation of the overall allocation strategy and how AI recommendations differ from confirmed/edited assignments.'
      },
      workloadAnalysisNarrative: {
        type: 'string',
        description: 'Quantitative analysis of workload balance across members based strictly on recorded/proposed durations.'
      },
      skillMatchingNarrative: {
        type: 'string',
        description: 'Evaluation of skill/role alignment, explicitly noting where skills are missing or unrecorded.'
      },
      timelineFeasibilityNarrative: {
        type: 'string',
        description: 'Assessment of deadline feasibility, overdue risks, tight schedules, and availability conflicts.'
      },
      riskAssessmentNarrative: {
        type: 'string',
        description: 'Overall risk summary referencing missing information and operational bottlenecks.'
      },
      risks: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            severity: { type: 'string', enum: ['High', 'Medium', 'Low'] },
            area: { type: 'string' },
            description: { type: 'string' },
            mitigation: { type: 'string' }
          },
          required: ['severity', 'area', 'description', 'mitigation']
        }
      },
      recommendations: {
        type: 'array',
        items: { type: 'string' }
      }
    },
    required: [
      'executiveSummary',
      'projectTeamOverviewNarrative',
      'taskAnalysisNarrative',
      'allocationRationaleNarrative',
      'workloadAnalysisNarrative',
      'skillMatchingNarrative',
      'timelineFeasibilityNarrative',
      'riskAssessmentNarrative',
      'risks',
      'recommendations'
    ]
  }
}

/**
 * Strictly parses duration strings without inventing defaults for missing durations.
 * Supports hours (h), days (d, converted at 6h per working day), and minutes (m).
 */
export function parseDurationHoursStrict(effort) {
  const raw = String(effort || '').trim()
  if (!raw || /^(not\s+specified|unknown|tbd|n\/a|-|—)$/i.test(raw)) {
    return { hours: 0, provided: false, unitNote: 'Not specified' }
  }
  const m = /^(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|d|day|days|m|min|mins|minutes)$/i.exec(raw)
  if (!m) {
    return { hours: 0, provided: false, unitNote: raw }
  }
  const value = Number(m[1])
  if (!Number.isFinite(value) || value <= 0) {
    return { hours: 0, provided: false, unitNote: raw }
  }
  const unit = m[2].toLowerCase()
  if (unit.startsWith('d')) {
    return { hours: Math.round(value * 6 * 10) / 10, provided: true, unitNote: `${value}d (${Math.round(value * 6 * 10) / 10}h)` }
  }
  if (unit.startsWith('m')) {
    return { hours: Math.round((value / 60) * 100) / 100, provided: true, unitNote: `${value}m` }
  }
  return { hours: Math.round(value * 10) / 10, provided: true, unitNote: `${value}h` }
}

function round1(val) {
  return Math.round((Number(val) || 0) * 10) / 10
}

function daysBetween(startIso, endIso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(startIso || '')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(endIso || ''))) {
    return null
  }
  const a = new Date(`${startIso}T00:00:00Z`).getTime()
  const b = new Date(`${endIso}T00:00:00Z`).getTime()
  return Math.round((b - a) / 86400000)
}

/**
 * Builds deterministic, fully audited structured metrics for all 9 sections of
 * the AI Task Distribution Report without fabricating missing skills, availability, or durations.
 */
export function buildTaskDistributionReportContext({
  snapshot,
  proposal,
  workspace = {},
  generatedAt = new Date().toISOString(),
  generatedBy = ''
} = {}) {
  const project = snapshot?.project || workspace?.project || { name: 'Project', course: '', due: 'TBD' }
  const today = snapshot?.today || workspace?.today || todayKey(generatedAt)
  const members = Array.isArray(snapshot?.members) && snapshot.members.length
    ? snapshot.members
    : (Array.isArray(workspace?.members) ? workspace.members : [])
  const existingTasks = Array.isArray(snapshot?.tasks) ? snapshot.tasks : []
  const availability = Array.isArray(snapshot?.availability) ? snapshot.availability : []
  const events = Array.isArray(snapshot?.events) ? snapshot.events : []
  const rubric = snapshot?.rubric || {}

  const rawAllocations = Array.isArray(proposal?.allocations) && proposal.allocations.length
    ? proposal.allocations
    : (Array.isArray(workspace?.currentDistributionTasks) ? workspace.currentDistributionTasks : [])

  const proposalStatus = proposal?.status === 'confirmed'
    ? 'confirmed'
    : proposal?.status === 'discarded'
      ? 'discarded'
      : 'pending'

  const existingByTitle = new Map(
    existingTasks
      .filter(t => t?.title)
      .map(t => [String(t.title).trim().toLowerCase(), t])
  )

  const memberMetaMap = new Map()
  for (const m of members) {
    const cleanSkills = Array.isArray(m?.skills) ? m.skills.map(s => String(s || '').trim()).filter(Boolean) : []
    const memberAvail = availability.filter(a => a.member === m.name || a.userId === m.id || a.userId === m.name)
    const busyBlocks = memberAvail.filter(a => a.kind === 'busy')
    const freeBlocks = memberAvail.filter(a => a.kind === 'available')
    memberMetaMap.set(m.name, {
      id: m.id || '',
      name: m.name,
      email: m.email || '',
      role: String(m.role || '').trim() || 'Not specified',
      skills: cleanSkills,
      skillsRecorded: cleanSkills.length > 0,
      busyCount: busyBlocks.length,
      availableCount: freeBlocks.length,
      availabilityRecorded: memberAvail.length > 0,
      busySample: busyBlocks.slice(0, 4).map(b => `${b.date} ${b.start}-${b.end}${b.note ? ` (${b.note})` : ''}`)
    })
  }

  // Audit each task allocation strictly
  const allocationRows = rawAllocations.map((item, idx) => {
    const cleanTitle = String(item?.title || `Task ${idx + 1}`).trim()
    const matchedExisting = existingByTitle.get(cleanTitle.toLowerCase()) || null
    const owner = String(item?.owner || 'Unassigned').trim() || 'Unassigned'
    const initialOwner = String(item?.initialOwner || owner).trim()
    const editedByUser = Boolean(item?.editedByUser) || (Boolean(item?.initialOwner) && initialOwner !== owner)

    const sourceEffortStr = String(item?.sourceEffort || matchedExisting?.effort || '').trim()
    const proposedEffortStr = String(item?.effort || '').trim()
    const sourceParsed = parseDurationHoursStrict(sourceEffortStr)
    const proposedParsed = parseDurationHoursStrict(proposedEffortStr)

    const effectiveHours = proposedParsed.provided ? proposedParsed.hours : sourceParsed.hours
    const durationProvided = proposedParsed.provided || sourceParsed.provided
    const durationBasis = sourceParsed.provided
      ? 'Recorded Task Duration'
      : (item?.effortEditedByUser && proposedParsed.provided)
        ? 'User-Edited Duration'
        : proposedParsed.provided
          ? 'AI-Estimated Duration'
          : 'Missing (Not Specified)'

    const due = /^\d{4}-\d{2}-\d{2}$/.test(String(item?.due || ''))
      ? item.due
      : (/^\d{4}-\d{2}-\d{2}$/.test(String(matchedExisting?.due || '')) ? matchedExisting.due : '')

    const daysLeft = due ? daysBetween(today, due) : null
    const afterProjectDue = Boolean(
      due && /^\d{4}-\d{2}-\d{2}$/.test(String(project?.due || '')) && due > project.due
    )

    const memberMeta = memberMetaMap.get(owner)
    const busySameDay = due
      ? availability.filter(a => (a.member === owner || a.userId === memberMeta?.id) && a.kind === 'busy' && a.date === due)
      : []

    const reqSkills = Array.isArray(item?.requiredSkills)
      ? item.requiredSkills.map(s => String(s || '').trim()).filter(Boolean)
      : []

    let skillMatchStatus = 'No required skills specified'
    if (reqSkills.length) {
      if (!memberMeta?.skillsRecorded) {
        skillMatchStatus = 'Unverified (member skills not recorded)'
      } else {
        const lowerSkills = memberMeta.skills.map(s => s.toLowerCase())
        const matched = reqSkills.filter(req =>
          lowerSkills.some(ms => ms.includes(req.toLowerCase()) || req.toLowerCase().includes(ms))
        )
        skillMatchStatus = matched.length === reqSkills.length
          ? `Full match (${matched.join(', ')})`
          : matched.length > 0
            ? `Partial match (${matched.join(', ')}; missing: ${reqSkills.filter(r => !matched.includes(r)).join(', ')})`
            : `No direct match recorded (required: ${reqSkills.join(', ')})`
      }
    } else if (!memberMeta?.skillsRecorded) {
      skillMatchStatus = 'Member skills not recorded'
    } else {
      skillMatchStatus = `Role/profile context (${memberMeta.role})`
    }

    let assignmentState = 'AI Recommendation (Pending Confirmation)'
    if (proposalStatus === 'confirmed') {
      assignmentState = editedByUser ? 'Confirmed (User-Modified & Applied)' : 'Confirmed (AI Plan Applied)'
    } else if (proposalStatus === 'discarded') {
      assignmentState = 'Discarded'
    } else if (editedByUser) {
      assignmentState = 'User-Modified (Pending Confirmation)'
    }

    return {
      id: String(item?.id || `alloc-${idx + 1}`),
      index: idx + 1,
      title: cleanTitle,
      description: String(item?.description || matchedExisting?.description || '').trim(),
      origin: matchedExisting ? 'Existing Project Task' : 'Newly Proposed Task',
      previousOwner: matchedExisting ? (matchedExisting.owner || 'Unassigned') : 'N/A (New)',
      recommendedOwner: initialOwner,
      owner,
      editedByUser,
      assignmentState,
      priority: ['High', 'Medium', 'Low'].includes(item?.priority) ? item.priority : (matchedExisting?.priority || 'Medium'),
      complexity: ['High', 'Medium', 'Low'].includes(item?.complexity) ? item.complexity : 'Medium',
      boardStatus: matchedExisting?.status || 'Proposed',
      due: due || 'Not specified',
      daysUntilDue: daysLeft,
      afterProjectDue,
      effortDisplay: durationProvided ? (proposedParsed.provided ? proposedEffortStr : sourceEffortStr) : 'Not specified',
      estimatedHours: effectiveHours,
      durationProvided,
      durationBasis,
      requiredSkills: reqSkills,
      dependencies: Array.isArray(item?.dependencies) ? item.dependencies.map(String).filter(Boolean) : [],
      explanation: String(item?.reason || 'No rationale recorded.').trim(),
      availabilityWarning: String(item?.availabilityWarning || '').trim()
        || (busySameDay.length ? `${owner} has ${busySameDay.length} busy block(s) on due date ${due}.` : ''),
      skillMatchStatus
    }
  })

  // Section 1: Team Overview Table
  const teamRoster = [...memberMetaMap.values()].map(m => {
    const memberAlloc = allocationRows.filter(a => a.owner === m.name)
    const explicitHours = round1(memberAlloc.filter(a => a.durationProvided && a.durationBasis === 'Recorded Task Duration').reduce((s, a) => s + a.estimatedHours, 0))
    const totalHours = round1(memberAlloc.reduce((s, a) => s + a.estimatedHours, 0))
    const openExistingCount = existingTasks.filter(t => t.owner === m.name && t.status !== 'Done').length
    return {
      ...m,
      skillsDisplay: m.skillsRecorded ? m.skills.join(', ') : 'Not recorded',
      availabilityDisplay: m.availabilityRecorded
        ? `${m.availableCount} available / ${m.busyCount} busy block(s)`
        : 'Not recorded',
      proposedTaskCount: memberAlloc.length,
      totalProposedHours: totalHours,
      explicitSourceHours: explicitHours,
      existingOpenTaskCount: openExistingCount
    }
  })

  // Handle tasks assigned to members not in memberMetaMap (e.g., 'Unassigned')
  for (const row of allocationRows) {
    if (!memberMetaMap.has(row.owner)) {
      const existingEntry = teamRoster.find(r => r.name === row.owner)
      if (existingEntry) {
        existingEntry.proposedTaskCount += 1
        existingEntry.totalProposedHours = round1(existingEntry.totalProposedHours + row.estimatedHours)
      } else {
        teamRoster.push({
          id: '',
          name: row.owner,
          email: '',
          role: row.owner === 'Unassigned' ? 'Unassigned' : 'External / Unlisted',
          skills: [],
          skillsRecorded: false,
          skillsDisplay: 'Not recorded',
          busyCount: 0,
          availableCount: 0,
          availabilityRecorded: false,
          availabilityDisplay: 'Not recorded',
          busySample: [],
          proposedTaskCount: 1,
          totalProposedHours: round1(row.estimatedHours),
          explicitSourceHours: row.durationBasis === 'Recorded Task Duration' ? round1(row.estimatedHours) : 0,
          existingOpenTaskCount: 0
        })
      }
    }
  }

  // Section 2 & 4: Workload Statistics
  const totalTasks = allocationRows.length
  const totalHours = round1(allocationRows.reduce((s, r) => s + r.estimatedHours, 0))
  const explicitDurationTasks = allocationRows.filter(r => r.durationBasis === 'Recorded Task Duration').length
  const aiEstimatedDurationTasks = allocationRows.filter(r => r.durationBasis === 'AI-Estimated Duration' || r.durationBasis === 'User-Edited Duration').length
  const missingDurationTasks = allocationRows.filter(r => !r.durationProvided)
  const activeMembersCount = Math.max(1, members.length || teamRoster.length)
  const meanHoursPerMember = round1(totalHours / activeMembersCount)

  const workloadChart = teamRoster.map(m => {
    const sharePercent = totalHours > 0
      ? Math.round((m.totalProposedHours / totalHours) * 100)
      : (totalTasks > 0 ? Math.round((m.proposedTaskCount / totalTasks) * 100) : 0)
    const deltaFromMean = round1(m.totalProposedHours - meanHoursPerMember)
    return {
      member: m.name,
      role: m.role,
      taskCount: m.proposedTaskCount,
      hours: m.totalProposedHours,
      explicitSourceHours: m.explicitSourceHours,
      sharePercent,
      deltaFromMeanHours: deltaFromMean,
      loadLabel: m.totalProposedHours > meanHoursPerMember * 1.25 && totalHours > 0
        ? 'Above Average'
        : m.totalProposedHours < meanHoursPerMember * 0.75 && totalHours > 0
          ? 'Lighter Load'
          : 'Balanced'
    }
  })

  const hoursList = workloadChart.map(w => w.hours)
  const maxHours = hoursList.length ? Math.max(...hoursList) : 0
  const minHours = hoursList.length ? Math.min(...hoursList) : 0
  const spreadHours = round1(maxHours - minHours)

  const priorityCounts = {
    High: allocationRows.filter(r => r.priority === 'High').length,
    Medium: allocationRows.filter(r => r.priority === 'Medium').length,
    Low: allocationRows.filter(r => r.priority === 'Low').length
  }
  const priorityChart = Object.entries(priorityCounts).map(([label, count]) => ({
    label,
    count,
    percent: totalTasks ? Math.round((count / totalTasks) * 100) : 0
  }))

  const unestimatedTaskTitles = missingDurationTasks.map(t => t.title)
  const missingDueTitles = allocationRows.filter(r => r.due === 'Not specified').map(t => t.title)
  const overdueTasks = allocationRows.filter(r => r.daysUntilDue !== null && r.daysUntilDue < 0)
  const tightDeadlineTasks = allocationRows.filter(r => r.daysUntilDue !== null && r.daysUntilDue >= 0 && r.daysUntilDue <= 2)
  const afterProjectDeadlineTasks = allocationRows.filter(r => r.afterProjectDue)
  const conflictTasks = allocationRows.filter(r => Boolean(r.availabilityWarning))

  // Missing Information Audit (Section 1, 2, 5, 6, 7)
  const missingInformation = []
  const membersWithoutSkills = [...memberMetaMap.values()].filter(m => !m.skillsRecorded).map(m => m.name)
  const membersWithoutAvailability = [...memberMetaMap.values()].filter(m => !m.availabilityRecorded).map(m => m.name)
  const unassignedList = allocationRows.filter(r => !r.owner || r.owner === 'Unassigned').map(r => r.title)

  if (!project?.due || project.due === 'TBD') {
    missingInformation.push('Project submission deadline is not set (currently TBD).')
  }
  if (!String(rubric?.content || '').trim() && !rubric?.fileName) {
    missingInformation.push('No formal rubric or project requirements document is attached.')
  }
  if (membersWithoutSkills.length) {
    missingInformation.push(`Member skill profiles are not recorded for: ${membersWithoutSkills.join(', ')}.`)
  }
  if (membersWithoutAvailability.length) {
    missingInformation.push(`Calendar/schedule availability entries are not recorded for: ${membersWithoutAvailability.join(', ')}.`)
  }
  if (unestimatedTaskTitles.length) {
    missingInformation.push(`Task duration is missing / unspecified for ${unestimatedTaskTitles.length} task(s): ${unestimatedTaskTitles.join(', ')}.`)
  } else if (aiEstimatedDurationTasks > 0 && explicitDurationTasks === 0) {
    missingInformation.push(`Original project tasks did not specify durations; workload hours rely on ${aiEstimatedDurationTasks} AI-estimated/edited task duration(s).`)
  }
  if (missingDueTitles.length) {
    missingInformation.push(`Task due dates are missing for: ${missingDueTitles.join(', ')}.`)
  }
  if (unassignedList.length) {
    missingInformation.push(`Unassigned tasks remain: ${unassignedList.join(', ')}.`)
  }

  const projectDaysRemaining = /^\d{4}-\d{2}-\d{2}$/.test(String(project?.due || ''))
    ? daysBetween(today, project.due)
    : null

  let feasibilityStatus = 'Feasible'
  if (overdueTasks.length || afterProjectDeadlineTasks.length) {
    feasibilityStatus = 'At Risk'
  } else if (conflictTasks.length || tightDeadlineTasks.length || missingInformation.length >= 3) {
    feasibilityStatus = 'Needs Attention'
  }

  const modifiedCount = allocationRows.filter(r => r.editedByUser).length

  return {
    meta: {
      projectId: project?.id || workspace?.project?.id || '',
      projectName: project?.name || 'Project',
      course: project?.course || 'Custom project',
      projectDeadline: project?.due || 'TBD',
      today,
      projectDaysRemaining,
      generatedAt,
      generatedBy: generatedBy || 'Team Member',
      reportTitle: `${project?.name || 'Project'} — AI Task Distribution Report`,
      approvalStatus: proposalStatus,
      approvalStatusLabel: proposalStatus === 'confirmed'
        ? 'Confirmed & Applied'
        : proposalStatus === 'discarded'
          ? 'Discarded'
          : 'Pending User Confirmation',
      approvedAt: proposal?.approvedAt || null,
      approvedBy: proposal?.approvedBy || ''
    },
    overview: {
      memberCount: members.length,
      existingBoardTaskCount: existingTasks.length,
      proposedAllocationCount: totalTasks,
      confirmedBoardCompletedCount: existingTasks.filter(t => t.status === 'Done').length,
      rubricAttached: Boolean(String(rubric?.content || '').trim() || rubric?.fileName),
      rubricFileName: rubric?.fileName || (String(rubric?.content || '').trim() ? 'Pasted requirements brief' : 'Not attached'),
      teamRoster
    },
    taskAnalysis: {
      totalTasks,
      existingTasksCount: allocationRows.filter(r => r.origin === 'Existing Project Task').length,
      newProposedTasksCount: allocationRows.filter(r => r.origin === 'Newly Proposed Task').length,
      priorityCounts,
      priorityChart,
      explicitDurationTasks,
      aiEstimatedDurationTasks,
      missingDurationCount: unestimatedTaskTitles.length,
      dependencyCount: allocationRows.filter(r => r.dependencies.length > 0).length
    },
    allocations: allocationRows,
    workload: {
      totalHours,
      meanHoursPerMember,
      minHours,
      maxHours,
      spreadHours,
      explicitDurationTasks,
      aiEstimatedDurationTasks,
      missingDurationCount: unestimatedTaskTitles.length,
      members: workloadChart
    },
    skillMatching: {
      membersWithRecordedSkills: teamRoster.filter(m => m.skillsRecorded).length,
      totalMembers: teamRoster.length,
      tasksWithRequiredSkills: allocationRows.filter(r => r.requiredSkills.length > 0).length,
      rows: allocationRows.map(a => ({
        title: a.title,
        owner: a.owner,
        requiredSkills: a.requiredSkills.length ? a.requiredSkills.join(', ') : 'Not specified',
        memberSkills: memberMetaMap.get(a.owner)?.skillsDisplay || 'Not recorded',
        matchStatus: a.skillMatchStatus
      }))
    },
    timelineFeasibility: {
      feasibilityStatus,
      projectDeadline: project?.due || 'TBD',
      projectDaysRemaining,
      overdueCount: overdueTasks.length,
      tightWindowCount: tightDeadlineTasks.length,
      afterDeadlineCount: afterProjectDeadlineTasks.length,
      availabilityConflictCount: conflictTasks.length,
      calendarEventsCount: events.length,
      rows: allocationRows.map(a => ({
        title: a.title,
        owner: a.owner,
        priority: a.priority,
        due: a.due,
        daysUntilDue: a.daysUntilDue,
        afterProjectDue: a.afterProjectDue,
        conflictNote: a.availabilityWarning || 'No conflict recorded'
      }))
    },
    missingInformation,
    aiImbalanceNotes: Array.isArray(proposal?.imbalanceNotes) ? proposal.imbalanceNotes : [],
    aiRecommendations: Array.isArray(proposal?.recommendations) ? proposal.recommendations : [],
    approvalDetails: {
      approvalStatus: proposalStatus,
      approvalStatusLabel: proposalStatus === 'confirmed'
        ? 'Confirmed & Saved to Project'
        : proposalStatus === 'discarded'
          ? 'Discarded'
          : 'Pending User Review & Approval',
      confirmedAssignmentsCount: proposalStatus === 'confirmed' ? totalTasks : existingTasks.length,
      aiRecommendedCount: allocationRows.filter(r => !r.editedByUser).length,
      userModifiedCount: modifiedCount,
      approvedAt: proposal?.approvedAt || null,
      approvedBy: proposal?.approvedBy || ''
    }
  }
}

export function buildDeterministicNarratives(ctx) {
  const { meta, overview, taskAnalysis, workload, skillMatching, timelineFeasibility, missingInformation, approvalDetails } = ctx
  const maxMember = [...workload.members].sort((a, b) => b.hours - a.hours)[0]
  const minMember = [...workload.members].sort((a, b) => a.hours - b.hours)[0]

  const missingNote = missingInformation.length
    ? `Data audit identified ${missingInformation.length} information gap(s) that constrain full verification: ${missingInformation.slice(0, 3).join(' ')}`
    : 'All core project fields (deadline, member skills, availability, and task durations) are recorded.'

  const risks = []
  if (timelineFeasibility.overdueCount > 0 || timelineFeasibility.afterDeadlineCount > 0) {
    risks.push({
      severity: 'High',
      area: 'Timeline & Deadlines',
      description: `${timelineFeasibility.overdueCount} task(s) fall past the current date (${meta.today}) and ${timelineFeasibility.afterDeadlineCount} task(s) exceed the project due date (${meta.projectDeadline}).`,
      mitigation: 'Re-sequence overdue deliverables immediately or adjust target due dates prior to approval.'
    })
  }
  if (timelineFeasibility.availabilityConflictCount > 0) {
    risks.push({
      severity: 'Medium',
      area: 'Availability Conflicts',
      description: `${timelineFeasibility.availabilityConflictCount} assignment(s) intersect recorded member busy blocks.`,
      mitigation: 'Shift tight due dates around busy schedule blocks or pair an alternate member.'
    })
  }
  if (workload.spreadHours >= 6 && workload.totalHours > 0) {
    risks.push({
      severity: 'Medium',
      area: 'Workload Variance',
      description: `Estimated workload spans from ${minMember?.hours ?? 0}h (${minMember?.member || '—'}) to ${maxMember?.hours ?? 0}h (${maxMember?.member || '—'}), a ${workload.spreadHours}h difference.`,
      mitigation: 'Consider splitting the highest-effort task or reassigning one lower-dependency deliverable.'
    })
  }
  if (missingInformation.length > 0) {
    risks.push({
      severity: 'Medium',
      area: 'Incomplete Planning Metadata',
      description: missingInformation.join(' '),
      mitigation: 'Collect missing member skills, availability blocks, and explicit task hour estimates to improve allocation precision.'
    })
  }
  if (!risks.length) {
    risks.push({
      severity: 'Low',
      area: 'Execution Readiness',
      description: 'No major schedule conflicts or extreme workload imbalances were detected in the current allocation.',
      mitigation: 'Proceed with team review and confirm the allocation to lock ownership.'
    })
  }

  const recommendations = [
    ...(ctx.aiRecommendations || []),
    ...(missingInformation.length ? ['Complete the missing member skill, availability, and explicit duration fields noted in Section 7 before the next sprint review.'] : []),
    approvalDetails.approvalStatus === 'confirmed'
      ? 'Monitor confirmed task progress and calendar blocks against upcoming milestones.'
      : 'Review owner assignments and duration estimates in Section 3, then confirm to apply these recommendations to the project board.'
  ].filter(Boolean).slice(0, 6)

  return {
    executiveSummary: [
      `This report documents the AI-assisted task distribution analysis for "${meta.projectName}" (${meta.course}), prepared on ${meta.today} with a project target deadline of ${meta.projectDeadline}. Across ${overview.memberCount} authorized team member(s), ${taskAnalysis.totalTasks} task(s) totalling ${workload.totalHours}h of estimated effort were evaluated.`,
      `Allocation status is currently ${approvalDetails.approvalStatusLabel}. ${missingNote}`
    ].join(' '),
    projectTeamOverviewNarrative: `Project "${meta.projectName}" involves ${overview.memberCount} team member(s) and ${overview.existingBoardTaskCount} existing board task(s) (${overview.confirmedBoardCompletedCount} completed). Requirements source: ${overview.rubricFileName}.`,
    taskAnalysisNarrative: `Of the ${taskAnalysis.totalTasks} evaluated task(s), ${taskAnalysis.existingTasksCount} originate from the existing project board and ${taskAnalysis.newProposedTasksCount} are newly proposed deliverables. Priority distribution comprises ${taskAnalysis.priorityCounts.High} High, ${taskAnalysis.priorityCounts.Medium} Medium, and ${taskAnalysis.priorityCounts.Low} Low priority items.`,
    allocationRationaleNarrative: approvalDetails.approvalStatus === 'confirmed'
      ? `All ${taskAnalysis.totalTasks} assignment(s) have been confirmed and applied to the project (${approvalDetails.userModifiedCount} modified by the user during review).`
      : `The assignments below represent AI-generated recommendations (${approvalDetails.userModifiedCount} adjusted by the user during review) and remain distinct from confirmed board tasks until explicit approval.`,
    workloadAnalysisNarrative: `Total evaluated workload is ${workload.totalHours}h across ${workload.members.length} assignee bucket(s) (mean ${workload.meanHoursPerMember}h per team member; range ${workload.minHours}h–${workload.maxHours}h). Duration sources: ${workload.explicitDurationTasks} from recorded task fields, ${workload.aiEstimatedDurationTasks} AI-estimated/edited, and ${workload.missingDurationCount} unspecified.`,
    skillMatchingNarrative: `${skillMatching.membersWithRecordedSkills} of ${skillMatching.totalMembers} team member(s) have explicit skill profiles recorded in the system. Unrecorded profiles are flagged explicitly rather than inferred.`,
    timelineFeasibilityNarrative: `Schedule feasibility is rated "${timelineFeasibility.feasibilityStatus}" against target deadline ${timelineFeasibility.projectDeadline}. Detected ${timelineFeasibility.overdueCount} overdue item(s), ${timelineFeasibility.tightWindowCount} item(s) due within 2 days, and ${timelineFeasibility.availabilityConflictCount} recorded availability conflict(s).`,
    riskAssessmentNarrative: missingNote,
    risks,
    recommendations
  }
}

/**
 * Generates a structured 9-section Task Distribution Report grounded in real project,
 * member, task, duration, skill, and availability data.
 */
export async function generateTaskDistributionReport({
  proposal,
  projectId = '',
  workspace = {},
  supabaseClient = null,
  generatedBy = '',
  apiKey,
  aiOverride = null
} = {}) {
  if (!proposal || !Array.isArray(proposal.allocations) || !proposal.allocations.length) {
    throw new HttpError(400, 'An AI task distribution proposal with at least one task is required to generate a report.')
  }

  const snapshot = await fetchLiveProjectSnapshot({ projectId, workspace, supabaseClient })
  const generatedAt = new Date().toISOString()
  const ctx = buildTaskDistributionReportContext({
    snapshot,
    proposal,
    workspace,
    generatedAt,
    generatedBy
  })

  let narratives = null
  let aiEnhanced = false

  const resolvedKey = aiOverride ? 'override' : (() => {
    try { return getServerApiKey(apiKey) } catch { return '' }
  })()

  if (resolvedKey) {
    try {
      const completion = typeof aiOverride === 'function'
        ? await aiOverride({ context: ctx, schema: REPORT_NARRATIVE_SCHEMA })
        : await createChatCompletionWithFallback({
            apiKey: resolvedKey,
            systemInstruction: [
              'You are writing a formal academic and business Task Distribution Report for SyncKita.',
              'Use clear, objective, third-person professional prose suitable for university coursework documentation and formal progress reviews.',
              'STRICT DATA INTEGRITY RULES:',
              '1. Quote ONLY names, counts, hours, dates, and statuses present in the provided AUDITED_REPORT_CONTEXT JSON.',
              '2. NEVER fabricate or assume member skills, availability, or task durations when they are listed as "Not recorded" or in `missingInformation`.',
              '3. Clearly distinguish pending AI recommendations and user-modified items from confirmed board assignments.',
              '4. Explicitly reference `missingInformation` items in your overview, skill, timeline, and risk narratives.'
            ].join('\n'),
            prompt: `AUDITED_REPORT_CONTEXT:\n${JSON.stringify(ctx, null, 2)}`,
            responseFormat: REPORT_NARRATIVE_SCHEMA,
            temperature: 0.3
          })
      const parsed = parseJsonResponse(completion?.outputText || completion?.output_text)
      if (parsed && parsed.executiveSummary) {
        narratives = parsed
        aiEnhanced = true
      }
    } catch {
      narratives = null
    }
  }

  const finalNarratives = narratives || buildDeterministicNarratives(ctx)

  return {
    id: `tdr-${Date.now()}`,
    ...ctx,
    narratives: finalNarratives,
    aiEnhanced
  }
}
