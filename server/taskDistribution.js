import { todayKey } from '../src/utils/dateTime.js'
import { GoogleGenAI } from '@google/genai'
import { createWithFallback, getServerApiKey, HttpError, parseJsonResponse } from './gemini.js'
import { fetchLiveProjectSnapshot } from './rag.js'

const PROPOSAL_SCHEMA = {
  type: 'text',
  mime_type: 'application/json',
  schema: {
    type: 'object',
    properties: {
      needsMoreInfo: {
        type: 'boolean',
        description: 'True only if there are zero tasks AND no project requirements/brief/task goals to allocate.'
      },
      clarificationQuestion: {
        type: 'string',
        description: 'Question asking for missing project requirements or tasks when needsMoreInfo is true.'
      },
      reply: {
        type: 'string',
        description: 'Conversational explanation of the proposed AI task allocation plan, clearly noting this is an AI proposal awaiting confirmation.'
      },
      summary: {
        type: 'string',
        description: 'One-sentence summary of workload balance and skill alignment.'
      },
      allocations: {
        type: 'array',
        description: 'Proposed task assignments across authorized team members.',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            description: { type: 'string' },
            owner: { type: 'string', description: 'Exact authorized member name.' },
            priority: { type: 'string', enum: ['High', 'Medium', 'Low'] },
            complexity: { type: 'string', enum: ['Low', 'Medium', 'High'] },
            due: { type: 'string', description: 'YYYY-MM-DD' },
            effort: { type: 'string', description: 'Estimated duration such as 2h, 4h, or 1d' },
            requiredSkills: { type: 'array', items: { type: 'string' } },
            dependencies: { type: 'array', items: { type: 'string' } },
            reason: { type: 'string', description: 'Clear explanation of why this member was matched (skills, current workload, availability, deadline).' },
            availabilityWarning: { type: 'string', description: 'Warning if the assigned member has schedule conflicts or heavy busy hours.' }
          },
          required: ['title', 'owner', 'priority', 'effort', 'reason']
        }
      },
      imbalanceNotes: {
        type: 'array',
        items: { type: 'string' },
        description: 'Potential bottlenecks, skill gaps, dependency risks, or workload imbalances detected.'
      },
      recommendations: {
        type: 'array',
        items: { type: 'string' },
        description: 'Actionable suggestions to improve balance or protect deadlines.'
      }
    },
    required: ['reply', 'allocations']
  }
}

function parseEffortHours(effort) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(h|d)/i.exec(String(effort || ''))
  if (!m) return 2
  const n = Number(m[1])
  return m[2].toLowerCase() === 'd' ? n * 6 : Math.max(0.5, n)
}

export function buildMemberSummary(allocations = [], members = []) {
  const map = new Map()
  for (const m of members) {
    if (m?.name) map.set(m.name, { member: m.name, tasks: [], totalHours: 0, reasons: [] })
  }
  for (const a of allocations) {
    const entry = map.get(a.owner) || { member: a.owner, tasks: [], totalHours: 0, reasons: [] }
    entry.tasks.push(a.title)
    entry.totalHours = Math.round((entry.totalHours + parseEffortHours(a.effort)) * 10) / 10
    if (a.reason && !entry.reasons.includes(a.reason)) entry.reasons.push(a.reason)
    map.set(a.owner, entry)
  }
  return [...map.values()].map(entry => ({
    member: entry.member,
    assignedTasks: entry.tasks,
    taskCount: entry.tasks.length,
    estimatedHours: entry.totalHours,
    reason: entry.reasons.slice(0, 2).join('; ') || 'Balanced workload share'
  }))
}

export function normalizeAllocationProposal(raw, { members = [], today = todayKey(), existingTasks = [] } = {}) {
  const safeMembers = (Array.isArray(members) ? members : [])
    .map(m => String(m?.name || '').trim())
    .filter(Boolean)
  const fallbackMembers = safeMembers.length ? safeMembers : ['You']

  const existingByTitle = new Map(
    (Array.isArray(existingTasks) ? existingTasks : [])
      .filter(t => t?.title)
      .map(t => [String(t.title).trim().toLowerCase(), t])
  )

  const rawList = Array.isArray(raw?.allocations) ? raw.allocations : []
  const allocations = rawList.map((item, idx) => {
    const cleanTitle = String(item?.title || `Task ${idx + 1}`).trim()
    const matchedExisting = existingByTitle.get(cleanTitle.toLowerCase()) || null
    const rawOwner = String(item?.owner || '').trim()
    const matchedOwner = fallbackMembers.find(n => n.toLowerCase() === rawOwner.toLowerCase())
      || fallbackMembers[idx % fallbackMembers.length]
    const priority = ['High', 'Medium', 'Low'].includes(item?.priority) ? item.priority : (matchedExisting?.priority || 'Medium')
    const complexity = ['High', 'Medium', 'Low'].includes(item?.complexity) ? item.complexity : priority
    const due = /^\d{4}-\d{2}-\d{2}$/.test(String(item?.due || ''))
      ? item.due
      : (/^\d{4}-\d{2}-\d{2}$/.test(String(matchedExisting?.due || '')) ? matchedExisting.due : today)
    const sourceEffort = String(matchedExisting?.effort || '').trim()
    const proposedEffort = String(item?.effort || '').trim()
    return {
      id: String(item?.id || matchedExisting?.id || `prop-${Date.now()}-${idx}`),
      title: cleanTitle,
      description: String(item?.description || matchedExisting?.description || '').trim(),
      owner: matchedOwner,
      initialOwner: matchedOwner,
      previousOwner: matchedExisting ? (matchedExisting.owner || 'Unassigned') : '',
      isExistingTask: Boolean(matchedExisting),
      priority,
      complexity,
      due,
      dueProvided: Boolean(/^\d{4}-\d{2}-\d{2}$/.test(String(item?.due || '')) || /^\d{4}-\d{2}-\d{2}$/.test(String(matchedExisting?.due || ''))),
      effort: proposedEffort || sourceEffort || 'Not specified',
      sourceEffort,
      effortSource: sourceEffort ? 'task' : (proposedEffort ? 'ai_estimate' : 'missing'),
      requiredSkills: Array.isArray(item?.requiredSkills) ? item.requiredSkills.map(String) : [],
      dependencies: Array.isArray(item?.dependencies) ? item.dependencies.map(String) : [],
      reason: String(item?.reason || 'Balanced team workload allocation.').trim(),
      availabilityWarning: String(item?.availabilityWarning || '').trim()
    }
  })

  const memberSummary = buildMemberSummary(allocations, members)
  const unassignedCount = allocations.filter(a => !a.owner || a.owner === 'Unassigned').length

  return {
    requiresConfirmation: true,
    status: 'pending',
    summary: String(raw?.summary || `Proposed allocation for ${allocations.length} tasks across ${fallbackMembers.length} team member(s).`).trim(),
    stats: {
      totalTasks: allocations.length,
      memberCount: fallbackMembers.length,
      unassignedCount,
      totalEstimatedHours: memberSummary.reduce((sum, m) => sum + m.estimatedHours, 0)
    },
    allocations,
    memberSummary,
    imbalanceNotes: Array.isArray(raw?.imbalanceNotes) ? raw.imbalanceNotes.map(String) : [],
    recommendations: Array.isArray(raw?.recommendations) ? raw.recommendations.map(String) : []
  }
}

/**
 * Mode 2: General AI Task Distribution Pipeline.
 * Uses structured project/task/member/availability inputs ONLY — never calls RAG or vector search.
 * Never writes changes to Supabase without explicit user confirmation.
 */
export async function runTaskDistributionAssistant({
  message,
  history = [],
  projectId = '',
  workspace = {},
  supabaseClient = null,
  apiKey
}) {
  const cleanMessage = String(message || '').trim()
  if (!cleanMessage) throw new HttpError(400, 'Task distribution request cannot be empty.')

  // Load authorized structured inputs directly (RLS-enforced when authenticated; no vector embeddings).
  const structured = await fetchLiveProjectSnapshot({ projectId, workspace, supabaseClient })
  const members = Array.isArray(structured.members) && structured.members.length
    ? structured.members
    : [{ name: 'You', role: 'member', skills: [] }]
  const tasks = Array.isArray(workspace.currentDistributionTasks) && workspace.currentDistributionTasks.length
    ? workspace.currentDistributionTasks
    : structured.tasks

  const hasTasks = tasks.length > 0
  const hasBrief = Boolean(String(structured.rubric?.content || '').trim() || structured.rubric?.fileName)
  const hasPromptDetails = cleanMessage.split(/\s+/).length >= 6 && /(?:task|assign|build|frontend|backend|report|design|test|database|research|slide)/i.test(cleanMessage)

  if (!hasTasks && !hasBrief && !hasPromptDetails) {
    return {
      reply: [
        `I can generate a balanced task allocation plan for **${structured.project?.name || 'your project'}**, but there aren't any tasks or project requirements added yet.`,
        '',
        'Please share either:',
        '- A list of tasks or deliverables you want split up, **or**',
        '- Your project goals/scope and team member skills (e.g., who handles frontend, backend, design, or writing).'
      ].join('\n'),
      proposal: null,
      clarificationNeeded: true,
      sources: []
    }
  }

  const ai = new GoogleGenAI({ apiKey: getServerApiKey(apiKey), apiVersion: 'v1beta' })
  const existingWorkload = members.map(m => {
    const owned = structured.tasks.filter(t => t.owner === m.name && t.status !== 'Done')
    const busyBlocks = (structured.availability || []).filter(a =>
      (a.member === m.name || a.userId === m.name || a.userId === m.id) && a.kind === 'busy'
    )
    return {
      name: m.name,
      role: m.role || 'member',
      skills: m.skills || [],
      currentOpenTasks: owned.map(t => ({ title: t.title, priority: t.priority, due: t.due })),
      busyAvailabilityCount: busyBlocks.length,
      busySample: busyBlocks.slice(0, 5).map(b => `${b.date} ${b.start}-${b.end}${b.note ? ` (${b.note})` : ''}`)
    }
  })

  const structuredPayload = {
    project: {
      name: structured.project?.name || 'Project',
      course: structured.project?.course || '',
      deadline: structured.project?.due || 'TBD',
      today: structured.today,
      requirementsExcerpt: String(structured.rubric?.content || '').trim().slice(0, 6000)
    },
    team: existingWorkload,
    existingTasks: tasks.slice(0, 45).map(t => ({
      id: String(t.id || ''),
      title: t.title,
      description: t.description || '',
      currentOwner: t.owner || 'Unassigned',
      status: t.status || 'To do',
      priority: t.priority || 'Medium',
      due: t.due || '',
      effort: t.effort || ''
    })),
    calendarConflicts: (structured.events || []).slice(0, 20).map(e => `${e.date} ${e.start}-${e.end} ${e.title}`)
  }

  const recentHistory = (Array.isArray(history) ? history : [])
    .slice(-4)
    .map(m => `${m.role === 'user' ? 'User' : 'Ask Syncy'}: ${String(m.text || m.content || '').slice(0, 400)}`)
    .join('\n')

  const prompt = [
    'AUTHORIZED STRUCTURED INPUTS:',
    JSON.stringify(structuredPayload, null, 2),
    recentHistory ? `\nRECENT CONVERSATION:\n${recentHistory}` : '',
    `\nTASK DISTRIBUTION REQUEST:\n${cleanMessage}`
  ].filter(Boolean).join('\n\n')

  const interaction = await createWithFallback(ai, {
    system_instruction: [
      `You are Ask Syncy's General AI Task Distribution planner for "${structured.project?.name || 'the project'}".`,
      'Your job is to recommend fair, practical task allocations using ONLY the authorized team members, task complexity, estimated hours, deadlines, dependencies, skills, and availability.',
      'Rules:',
      '1. Every allocated owner MUST be one of the exact authorized member names in `team`.',
      '2. Match tasks to member skills/roles where known; balance workload hours across members so nobody is overloaded.',
      '3. Respect deadlines, prioritize urgent/high-priority tasks, and sequence dependent tasks logically.',
      '4. Check `busyAvailabilityCount` / `busySample` and add an explicit `availabilityWarning` if assigning a tight deadline to someone with busy conflicts.',
      '5. Always explain the concrete `reason` behind every assignment.',
      '6. Clearly state in `reply` (in clean Markdown) that this is an AI-generated proposal awaiting user confirmation before any database changes are saved.'
    ].join('\n'),
    input: prompt,
    response_format: PROPOSAL_SCHEMA
  })

  const parsed = parseJsonResponse(interaction.output_text)
  if (parsed.needsMoreInfo) {
    return {
      reply: String(parsed.clarificationQuestion || parsed.reply || 'Please share the tasks or requirements you want to distribute.').trim(),
      proposal: null,
      clarificationNeeded: true,
      sources: []
    }
  }

  const proposal = normalizeAllocationProposal(parsed, { members, today: structured.today, existingTasks: tasks })
  const tableLines = [
    '| Member | Assigned tasks | Estimated workload | Reason |',
    '|---|---|---|---|',
    ...proposal.memberSummary.map(m =>
      `| ${m.member} | ${m.assignedTasks.join(', ') || '—'} | ${m.estimatedHours}h (${m.taskCount}) | ${m.reason} |`
    )
  ]

  const replyText = [
    String(parsed.reply || '').trim(),
    '',
    '**AI-Generated Proposal (review & confirm below before saving):**',
    '',
    ...tableLines
  ].join('\n')

  return {
    reply: replyText,
    proposal,
    clarificationNeeded: false,
    sources: [
      {
        id: 'structured-team',
        sourceType: 'task_distribution',
        title: `Authorized Inputs (${members.length} member${members.length === 1 ? '' : 's'}, ${tasks.length} task${tasks.length === 1 ? '' : 's'})`,
        snippet: `Evaluated live member workloads, roles/skills, deadlines, and availability without modifying existing tasks.`
      }
    ]
  }
}
