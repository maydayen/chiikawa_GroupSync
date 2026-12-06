import { todayKey } from '../src/utils/dateTime.js'
import crypto from 'node:crypto'
import { createChatCompletionWithFallback, HttpError, parseJsonResponse } from './ilmu.js'
import { fetchLiveProjectSnapshot } from './rag.js'

export const WORKFLOW_STATUSES = ['To do', 'In progress', 'Review', 'Done']
export const STATUS_TO_DB = {
  'To do': 'todo',
  'In progress': 'in_progress',
  Review: 'review',
  Done: 'done'
}
export const STATUS_FROM_DB = {
  todo: 'To do',
  in_progress: 'In progress',
  review: 'Review',
  done: 'Done'
}

export const ACTION_TYPES = [
  'update_project_status',
  'add_project_resource',
  'update_project_resource',
  'create_meeting',
  'update_meeting',
  'create_budget_item',
  'update_budget_item',
  'update_project_budget',
  'create_task',
  'update_task',
  'reassign_task',
  'update_project_details'
]

export const BUDGET_CATEGORIES = [
  'Materials',
  'Electronics',
  'Transport',
  'Food & drinks',
  'Software & services',
  'Fees',
  'Other'
]

const DEFAULT_PENDING_TTL_MS = 15 * 60 * 1000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Server-side in-memory store used strictly for Demo Mode / offline tests (never replaces Supabase RLS when authenticated).
const demoPendingActions = new Map()
const demoAuditLogsByProject = new Map()

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100
}

function fingerprintOf(obj) {
  return crypto.createHash('sha256').update(JSON.stringify(obj ?? null)).digest('hex').slice(0, 24)
}

export function normalizeWorkflowStatus(raw) {
  const s = String(raw || '').trim().toLowerCase()
  if (!s) return ''
  if (/^(to\s*do|todo|to-do|not\s*started|backlog|open)$/.test(s)) return 'To do'
  if (/^(in\s*progress|in_progress|doing|active|working|ongoing)$/.test(s)) return 'In progress'
  if (/^(review|in\s*review|under\s*review|qa)$/.test(s)) return 'Review'
  if (/^(done|complete|completed|finished)$/.test(s)) return 'Done'
  return ''
}

export function parseGithubRepoUrl(raw) {
  const input = String(raw || '').trim()
  if (!input || /[<>"'\s]/.test(input) || /^javascript:/i.test(input)) return null
  const slugMatch = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/.exec(input)
  if (slugMatch) {
    return {
      owner: slugMatch[1],
      repo: slugMatch[2],
      fullName: `${slugMatch[1]}/${slugMatch[2]}`,
      url: `https://github.com/${slugMatch[1]}/${slugMatch[2]}`
    }
  }
  try {
    const parsed = new URL(input)
    if (!['https:', 'http:'].includes(parsed.protocol)) return null
    if (!/^(?:www\.)?github\.com$/i.test(parsed.hostname)) return null
    const parts = parsed.pathname.split('/').filter(Boolean)
    if (parts.length < 2) return null
    const owner = parts[0]
    const repo = parts[1].replace(/\.git$/i, '')
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) return null
    return {
      owner,
      repo,
      fullName: `${owner}/${repo}`,
      url: `https://github.com/${owner}/${repo}`
    }
  } catch {
    return null
  }
}

export function parseGoogleDocsUrl(raw) {
  const input = String(raw || '').trim()
  if (!input || /[<>"'\s]/.test(input) || /^javascript:/i.test(input)) return null
  if (/^[A-Za-z0-9_-]{18,}$/.test(input)) {
    return {
      documentId: input,
      url: `https://docs.google.com/document/d/${input}/edit`
    }
  }
  try {
    const parsed = new URL(input)
    if (!['https:', 'http:'].includes(parsed.protocol)) return null
    if (!/^docs\.google\.com$/i.test(parsed.hostname)) return null
    const match = /\/document\/d\/([A-Za-z0-9_-]{12,})/.exec(parsed.pathname)
    if (!match) return null
    return {
      documentId: match[1],
      url: `https://docs.google.com/document/d/${match[1]}/edit`
    }
  } catch {
    return null
  }
}

function addDaysIso(baseIso, delta) {
  const d = new Date(`${baseIso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + delta)
  return d.toISOString().slice(0, 10)
}

function resolveDateString(rawDate, todayIso) {
  const clean = String(rawDate || '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean
  const today = /^\d{4}-\d{2}-\d{2}$/.test(todayIso) ? todayIso : todayKey()
  const lower = clean.toLowerCase()
  if (!lower) return ''
  if (lower === 'today') return today
  if (lower === 'tomorrow') return addDaysIso(today, 1)

  const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
  const dayMatch = /\b(next\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i.exec(lower)
  if (dayMatch) {
    const targetDow = weekdays.indexOf(dayMatch[2].toLowerCase())
    const currentDow = new Date(`${today}T12:00:00Z`).getUTCDay()
    let diff = (targetDow - currentDow + 7) % 7
    if (diff === 0 || dayMatch[1]) diff = diff === 0 ? 7 : diff + (dayMatch[1] ? 7 : 0)
    return addDaysIso(today, diff)
  }
  return ''
}

function normalizeTime24(rawTime) {
  const clean = String(rawTime || '').trim().toLowerCase()
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(clean)
  if (!m) return ''
  let h = Number(m[1])
  const min = Number(m[2] || 0)
  const ap = m[3]
  if (min < 0 || min > 59) return ''
  if (ap === 'pm' && h < 12) h += 12
  if (ap === 'am' && h === 12) h = 0
  if (h < 0 || h > 23) return ''
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

function addHoursToTime(hhmm, hoursToAdd = 1) {
  const [h, m] = String(hhmm || '09:00').split(':').map(Number)
  const totalMin = Math.min(23 * 60 + 59, Math.max(0, h * 60 + m + Math.round(hoursToAdd * 60)))
  const nh = Math.floor(totalMin / 60)
  const nm = totalMin % 60
  return `${String(nh).padStart(2, '0')}:${String(nm).padStart(2, '0')}`
}

function timesOverlap(s1, e1, s2, e2) {
  return String(s1) < String(e2) && String(s2) < String(e1)
}

export function detectScheduleConflicts({
  date,
  start,
  end,
  ignoreMeetingId = '',
  snapshot = {}
}) {
  const warnings = []
  const meetings = Array.isArray(snapshot.meetings) ? snapshot.meetings : []
  const events = Array.isArray(snapshot.events) ? snapshot.events : []
  const availability = Array.isArray(snapshot.availability) ? snapshot.availability : []
  const projectDue = String(snapshot.project?.due || '')

  for (const mtg of meetings) {
    if (mtg.id === ignoreMeetingId || mtg.status === 'cancelled') continue
    if (mtg.date === date && timesOverlap(start, end, mtg.start, mtg.end)) {
      warnings.push(`Overlaps existing meeting "${mtg.title}" (${mtg.start}-${mtg.end}).`)
    }
  }
  for (const ev of events) {
    if (ev.date === date && timesOverlap(start, end, ev.start, ev.end)) {
      warnings.push(`Overlaps calendar event "${ev.title}" (${ev.start}-${ev.end}).`)
    }
  }
  for (const block of availability) {
    if (block.kind === 'busy' && block.date === date && timesOverlap(start, end, block.start, block.end)) {
      const who = block.member || block.userId || 'Team member'
      warnings.push(`Availability conflict: ${who} is marked busy ${block.start}-${block.end}${block.note ? ` (${block.note})` : ''}.`)
    }
  }
  if (start < '08:00' || end > '20:00') {
    warnings.push('Requested time falls outside standard working hours (08:00–20:00).')
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(projectDue) && date > projectDue) {
    warnings.push(`Scheduled date (${date}) is after the project deadline (${projectDue}).`)
  }

  // Recommend alternative free 1-hour slots if conflicts exist
  const alternatives = []
  if (warnings.length && date) {
    const durationH = Math.max(0.5, (Number(end.slice(0, 2)) * 60 + Number(end.slice(3, 5)) - (Number(start.slice(0, 2)) * 60 + Number(start.slice(3, 5)))) / 60)
    const candidateHours = ['09:00', '10:00', '11:00', '14:00', '15:00', '16:00']
    for (const candStart of candidateHours) {
      const candEnd = addHoursToTime(candStart, durationH)
      const busy = [...meetings.filter(m => m.id !== ignoreMeetingId && m.status !== 'cancelled'), ...events, ...availability.filter(a => a.kind === 'busy')]
        .some(b => b.date === date && timesOverlap(candStart, candEnd, b.start, b.end))
      if (!busy) alternatives.push(`${date} ${candStart}-${candEnd}`)
      if (alternatives.length >= 3) break
    }
  }

  return { warnings, alternatives }
}

const ACTION_EXTRACTION_SCHEMA = {
  type: 'text',
  mime_type: 'application/json',
  schema: {
    type: 'object',
    properties: {
      needsClarification: { type: 'boolean' },
      clarificationQuestion: { type: 'string' },
      actionType: { type: 'string', enum: ACTION_TYPES },
      targetHint: { type: 'string', description: 'Title, name, URL, or identifier of the existing item to modify.' },
      params: {
        type: 'object',
        properties: {
          status: { type: 'string' },
          fromStatus: { type: 'string' },
          provider: { type: 'string', enum: ['github', 'gdocs', ''] },
          url: { type: 'string' },
          mode: { type: 'string', enum: ['add', 'replace', ''] },
          title: { type: 'string' },
          description: { type: 'string' },
          date: { type: 'string' },
          startTime: { type: 'string' },
          endTime: { type: 'string' },
          durationHours: { type: 'number' },
          location: { type: 'string' },
          itemName: { type: 'string' },
          category: { type: 'string' },
          quantity: { type: 'number' },
          unitPrice: { type: 'number' },
          amount: { type: 'number' },
          purchaseStatus: { type: 'string' },
          budgetLimit: { type: 'number' },
          owner: { type: 'string' },
          priority: { type: 'string' },
          due: { type: 'string' },
          projectName: { type: 'string' },
          course: { type: 'string' },
          projectDue: { type: 'string' }
        }
      }
    },
    required: ['needsClarification', 'actionType', 'params']
  }
}

/**
 * Deterministic extractor for well-structured commands (supports offline execution & unit tests).
 * Returns null if nuanced parsing should use ILMU AI.
 */
export function extractActionDeterministic(message, snapshot = {}) {
  const clean = String(message || '').trim()
  const today = snapshot.today || todayKey()

  // 1. Project status change ("Move project from Undo to Review", "Change project status to In progress")
  const projStatusRe = /\b(?:move|change|set|update|switch|mark)\b.*\bproject(?:\s+status)?\b.*?(?:\bfrom\s+([A-Za-z -]+?)\s+)?\bto\s+([A-Za-z -]+?)\s*[.?!]*$/i
  const projMatch = projStatusRe.exec(clean)
  if (projMatch) {
    return {
      needsClarification: false,
      actionType: 'update_project_status',
      targetHint: snapshot.project?.name || '',
      params: {
        fromStatus: (projMatch[1] || '').trim(),
        status: (projMatch[2] || '').trim()
      }
    }
  }

  // 2. GitHub / Google Docs link management
  const urlMatch = /(https?:\/\/[^\s]+|(?:www\.)?(?:github\.com|docs\.google\.com)\/[^\s]+|\b[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\b)/i.exec(clean)
  if (/\b(github|repo|repository|google\s*doc|docs?\s+link|documentation\s+link)\b/i.test(clean)) {
    const rawUrl = urlMatch ? urlMatch[1].replace(/[.,;!?)]+$/, '') : ''
    const isDocs = /\b(google\s*doc|docs\.google\.com|documentation)\b/i.test(clean) || /docs\.google\.com/i.test(rawUrl)
    const isReplace = /\b(replace|update|change|swap|switch)\b/i.test(clean)
    return {
      needsClarification: false,
      actionType: isReplace ? 'update_project_resource' : 'add_project_resource',
      targetHint: rawUrl,
      params: {
        provider: isDocs ? 'gdocs' : 'github',
        url: rawUrl,
        mode: isReplace ? 'replace' : 'add'
      }
    }
  }

  // 3. Project budget total ("Increase budget to RM1,000", "Update budget limit to RM 800")
  const totalBudgetMatch = /\b(?:increase|set|change|update|modify)\b.*\b(?:overall|total|allocated|project)\s+budget(?:\s+limit)?\b.*\bto\s*(?:RM|MYR)?\s*([\d,]+(?:\.\d+)?)/i.exec(clean)
    || /\bbudget\s+limit\b.*\bto\s*(?:RM|MYR)?\s*([\d,]+(?:\.\d+)?)/i.exec(clean)
  if (totalBudgetMatch) {
    return {
      needsClarification: false,
      actionType: 'update_project_budget',
      targetHint: snapshot.project?.name || '',
      params: { budgetLimit: Number(totalBudgetMatch[1].replace(/,/g, '')) }
    }
  }

  // 4. Budget / component item update ("Change the motor controller price to RM250", "Increase motor controller quantity to 2")
  const modifyBudgetMatch = /\b(?:change|update|modify|increase|set)\b\s+(?:the\s+)?(.+?)\s+(price|cost|amount|quantity|qty|status)\s+to\s*(?:RM|MYR)?\s*([A-Za-z0-9,._ -]+)/i.exec(clean)
  if (modifyBudgetMatch && !/\bproject\b/i.test(modifyBudgetMatch[1]) && !/\bmeeting\b/i.test(modifyBudgetMatch[1])) {
    const itemName = modifyBudgetMatch[1].trim()
    const field = modifyBudgetMatch[2].toLowerCase()
    const rawVal = modifyBudgetMatch[3].trim()
    const numVal = Number(rawVal.replace(/,/g, ''))
    const params = { itemName }
    if (field === 'quantity' || field === 'qty') params.quantity = Number.isFinite(numVal) ? numVal : undefined
    else if (field === 'status') params.purchaseStatus = rawVal
    else if (Number.isFinite(numVal)) params.amount = numVal
    return {
      needsClarification: false,
      actionType: 'update_budget_item',
      targetHint: itemName,
      params
    }
  }

  // 5. Add budget item / component ("Add RM200 for motor controller", "Add a motor controller costing RM200")
  if (/\b(?:add|record|log|create)\b/i.test(clean) && /(?:RM|MYR|\bcosting\b|\bbudget\b|\bexpense\b|\bcomponent\b|\bprice\b)/i.test(clean)) {
    const amtMatch = /(?:RM|MYR)\s*([\d,]+(?:\.\d+)?)/i.exec(clean)
    const qtyMatch = /\b(\d+)\s*(?:x|units?|pcs|pieces)\b/i.exec(clean)
    const amount = amtMatch ? Number(amtMatch[1].replace(/,/g, '')) : NaN
    let itemName = clean
      .replace(/^(?:add|record|log|create)\s+(?:a|an|new)?\s*/i, '')
      .replace(/(?:costing|for|at|to\s+(?:our\s+)?(?:project\s+)?budget)\s*/gi, ' ')
      .replace(/(?:RM|MYR)\s*[\d,]+(?:\.\d+)?/gi, '')
      .replace(/\b(new\s+)?(component|expense|item|to\s+our\s+project\s+budget)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!itemName) itemName = 'Project Expense'
    return {
      needsClarification: false,
      actionType: 'create_budget_item',
      targetHint: itemName,
      params: {
        itemName,
        amount: Number.isFinite(amount) ? amount : undefined,
        unitPrice: Number.isFinite(amount) ? amount : undefined,
        quantity: qtyMatch ? Number(qtyMatch[1]) : 1,
        date: today
      }
    }
  }

  // 6. Schedule / Update meeting
  if (/\b(meeting|sync|discussion)\b/i.test(clean) && /\b(schedule|add|create|arrange|book|reschedule|move|change|update|modify)\b/i.test(clean)) {
    const isUpdate = /\b(reschedule|move|change|update|modify)\b/i.test(clean)
    const timeRange = /\bfrom\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s+to\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/i.exec(clean)
    const singleTime = /\bat\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/i.exec(clean) || /\bto\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/i.exec(clean)
    const durMatch = /\bfor\s+(\d+(?:\.\d+)?|one|two|three)\s*(?:hour|hours|hr|hrs)\b/i.exec(clean)
    const wordNums = { one: 1, two: 2, three: 3 }
    const durationHours = durMatch ? (wordNums[durMatch[1].toLowerCase()] || Number(durMatch[1]) || 1) : 1
    const datePhrase = /\b(today|tomorrow|(?:next\s+)?(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)|\d{4}-\d{2}-\d{2})\b/i.exec(clean)
    const date = datePhrase ? resolveDateString(datePhrase[1], today) : ''
    const startTime = timeRange ? normalizeTime24(timeRange[1]) : (singleTime ? normalizeTime24(singleTime[1]) : '')
    const endTime = timeRange ? normalizeTime24(timeRange[2]) : (startTime ? addHoursToTime(startTime, durationHours) : '')

    return {
      needsClarification: false,
      actionType: isUpdate ? 'update_meeting' : 'create_meeting',
      targetHint: datePhrase ? datePhrase[1] : clean,
      params: {
        title: isUpdate ? '' : (/team\s+meeting/i.test(clean) ? 'Team Meeting' : 'Project Discussion'),
        date,
        startTime,
        endTime,
        durationHours
      }
    }
  }

  // 7. Reassign task or update task status/priority/due
  const taskStatusMatch = /\b(?:move|change|set|update)\b\s+(?:task\s+)?["']?(.+?)["']?\s+(?:status\s+)?(?:\bfrom\s+\w+\s+)?\bto\s+(to\s*do|todo|in\s*progress|review|done|complete|completed)\b/i.exec(clean)
  if (taskStatusMatch && !/\bproject\b/i.test(clean)) {
    return {
      needsClarification: false,
      actionType: 'update_task',
      targetHint: taskStatusMatch[1].trim(),
      params: { status: taskStatusMatch[2].trim() }
    }
  }

  return null
}

async function extractActionPlan({ message, history = [], snapshot = {}, apiKey }) {
  const fast = extractActionDeterministic(message, snapshot)
  if (fast) return fast

  const recent = (Array.isArray(history) ? history : [])
    .slice(-4)
    .map(m => `${m.role === 'user' ? 'User' : 'Ask Syncy'}: ${String(m.text || '').slice(0, 260)}`)
    .join('\n')

  const contextSummary = {
    today: snapshot.today,
    project: snapshot.project,
    validStatuses: WORKFLOW_STATUSES,
    members: (snapshot.members || []).map(m => m.name),
    meetings: (snapshot.meetings || []).slice(0, 12).map(m => ({ id: m.id, title: m.title, date: m.date, start: m.start, end: m.end, status: m.status })),
    expenses: (snapshot.expenses || []).slice(0, 20).map(e => ({ id: e.id, name: e.name, amount: e.amount, owner: e.owner, date: e.date })),
    tasks: (snapshot.tasks || []).slice(0, 25).map(t => ({ id: t.id, title: t.title, owner: t.owner, status: t.status, priority: t.priority, due: t.due })),
    githubUrl: snapshot.github?.repository?.htmlUrl || snapshot.uploadedLinks?.github?.[0] || '',
    gdocsUrl: snapshot.gdocs?.documents?.[0]?.url || snapshot.uploadedLinks?.gdocs?.[0] || ''
  }

  const completion = await createChatCompletionWithFallback({
    apiKey,
    systemInstruction: [
      'Extract the exact SyncKita Project Action requested by the user.',
      'Choose one actionType from ACTION_TYPES and populate only fields explicitly requested or unambiguously identifiable.',
      'If critical details are missing (e.g., which meeting, or no URL provided, or no price), set needsClarification: true with a polite clarificationQuestion.',
      'Project/task statuses in SyncKita are strictly: "To do", "In progress", "Review", "Done".',
      'Currency for budgets is RM (MYR).'
    ].join('\n'),
    prompt: `WORKSPACE CONTEXT:\n${JSON.stringify(contextSummary, null, 2)}\n${recent ? `\nRECENT CHAT:\n${recent}\n` : ''}\nUSER REQUEST:\n${message}`,
    responseFormat: ACTION_EXTRACTION_SCHEMA,
    temperature: 0.1
  })

  return parseJsonResponse(completion.outputText)
}

/**
 * Validates extracted action details against live project state & domain rules,
 * building a human-readable confirmation diff preview without writing any changes.
 */
export function validateAndBuildActionPreview({ extracted, snapshot, message = '' }) {
  const actionType = extracted?.actionType
  const params = extracted?.params || {}
  const targetHint = String(extracted?.targetHint || '').trim()
  const project = snapshot.project || { id: '', name: 'Project', status: 'To do', budget: 0, due: 'TBD' }
  const today = snapshot.today || todayKey()

  if (extracted?.needsClarification) {
    return {
      clarificationNeeded: true,
      reply: String(extracted.clarificationQuestion || 'Could you share the remaining details so I can prepare the confirmation preview?').trim()
    }
  }

  // ===== 1. PROJECT STATUS UPDATE =====
  if (actionType === 'update_project_status') {
    const currentStatus = normalizeWorkflowStatus(project.status) || 'To do'
    const requestedRaw = String(params.status || '').trim()
    const targetStatus = normalizeWorkflowStatus(requestedRaw)

    if (!targetStatus) {
      const undoHint = /^undo$/i.test(requestedRaw) ? ' Did you mean **"To do"**?' : ''
      return {
        clarificationNeeded: true,
        reply: `**"${requestedRaw || 'Unknown'}"** is not a valid SyncKita workflow status.${undoHint}\n\nValid project statuses are: **To do**, **In progress**, **Review**, and **Done**. Which status should I move **${project.name}** to?`
      }
    }

    if (currentStatus === targetStatus) {
      return {
        clarificationNeeded: true,
        reply: `**${project.name}** is already in **${currentStatus}** status. No update is needed.`
      }
    }

    const fromRaw = String(params.fromStatus || '').trim()
    const warnings = []
    if (fromRaw && normalizeWorkflowStatus(fromRaw) !== currentStatus) {
      warnings.push(`You mentioned "${fromRaw}", while the current saved status in SyncKita is "${currentStatus}". Updating from "${currentStatus}" to "${targetStatus}".`)
    }

    return {
      clarificationNeeded: false,
      actionType: 'update_project_status',
      targetType: 'project',
      targetRecordId: String(project.id || ''),
      summary: `Update project status of "${project.name}" from "${currentStatus}" to "${targetStatus}".`,
      previousValues: { project: project.name, status: currentStatus },
      proposedChanges: { project: project.name, status: targetStatus, dbStatus: STATUS_TO_DB[targetStatus] },
      warnings,
      previewTitle: 'Project Status Update',
      previewRows: [
        { field: 'Project', current: project.name, proposed: project.name },
        { field: 'Status', current: currentStatus, proposed: targetStatus }
      ],
      fingerprint: fingerprintOf({ id: project.id, status: currentStatus }),
      reply: `I found **${project.name}**. Its current status is **${currentStatus}**. Please review and confirm moving it to **${targetStatus}**:`
    }
  }

  // ===== 2. GITHUB / GOOGLE DOCS RESOURCE LINKS =====
  if (actionType === 'add_project_resource' || actionType === 'update_project_resource') {
    const rawUrl = String(params.url || targetHint || '').trim()
    const provider = params.provider === 'gdocs' || /docs\.google\.com/i.test(rawUrl) ? 'gdocs' : 'github'

    if (!rawUrl) {
      return {
        clarificationNeeded: true,
        reply: provider === 'gdocs'
          ? 'Please provide the **Google Docs URL** (`https://docs.google.com/document/d/...`) you want me to add or update.'
          : 'Please provide the **GitHub repository URL** (e.g., `https://github.com/owner/repo`) you want me to link.'
      }
    }

    if (provider === 'github') {
      const parsed = parseGithubRepoUrl(rawUrl)
      if (!parsed) {
        return {
          clarificationNeeded: true,
          reply: `\`${rawUrl}\` is not a valid GitHub repository URL or \`owner/repo\` slug. Please provide a valid link like \`https://github.com/owner/repo\`.`
        }
      }
      const existingLinks = Array.isArray(snapshot.uploadedLinks?.github) ? snapshot.uploadedLinks.github : []
      const currentRepoUrl = snapshot.github?.repository?.htmlUrl || existingLinks[0] || ''
      const isDuplicate = existingLinks.some(u => u.toLowerCase() === parsed.url.toLowerCase() || u.toLowerCase() === parsed.fullName.toLowerCase())
      if (isDuplicate) {
        return {
          clarificationNeeded: true,
          reply: `The repository \`${parsed.fullName}\` is already linked to **${project.name}**. No duplicate link was added.`
        }
      }

      // Clarify add vs replace if an existing link exists and user didn't specify replace
      const mode = params.mode || (actionType === 'update_project_resource' ? 'replace' : 'add')
      const warnings = [
        'Saving this link registers the repository URL on the project. Live commit/PR sync still uses your connected GitHub OAuth account (if authorised).'
      ]

      return {
        clarificationNeeded: false,
        actionType: mode === 'replace' ? 'update_project_resource' : 'add_project_resource',
        targetType: 'github_repository',
        targetRecordId: parsed.fullName,
        summary: `${mode === 'replace' ? 'Replace' : 'Add'} GitHub repository "${parsed.fullName}" on ${project.name}.`,
        previousValues: { provider: 'GitHub', repositoryUrl: currentRepoUrl || 'None' },
        proposedChanges: {
          provider: 'github',
          mode,
          owner: parsed.owner,
          repo: parsed.repo,
          fullName: parsed.fullName,
          url: parsed.url
        },
        warnings,
        previewTitle: mode === 'replace' ? 'Replace GitHub Repository Link' : 'Add GitHub Repository Link',
        previewRows: [
          { field: 'Project', current: project.name, proposed: project.name },
          { field: 'Repository', current: currentRepoUrl || 'Not linked', proposed: `${parsed.fullName} (${parsed.url})` },
          { field: 'Connection Type', current: snapshot.github?.connectionStatus || 'Not connected', proposed: 'Repository URL saved' }
        ],
        fingerprint: fingerprintOf({ existingLinks, currentRepoUrl }),
        reply: `I can ${mode === 'replace' ? 'replace the repository with' : 'add'} **${parsed.fullName}** for **${project.name}**. Please confirm below:`
      }
    }

    // Google Docs
    const parsedDoc = parseGoogleDocsUrl(rawUrl)
    if (!parsedDoc) {
      return {
        clarificationNeeded: true,
        reply: `\`${rawUrl}\` is not a valid Google Docs link. Please share a URL formatted like \`https://docs.google.com/document/d/DOCUMENT_ID/edit\`.`
      }
    }
    const existingDocLinks = Array.isArray(snapshot.uploadedLinks?.gdocs) ? snapshot.uploadedLinks.gdocs : []
    const currentDocUrl = snapshot.gdocs?.documents?.[0]?.url || existingDocLinks[0] || ''
    const isDupDoc = existingDocLinks.some(u => u.includes(parsedDoc.documentId)) || (snapshot.gdocs?.documents || []).some(d => d.documentId === parsedDoc.documentId)
    if (isDupDoc) {
      return {
        clarificationNeeded: true,
        reply: `That Google Docs link (\`${parsedDoc.documentId}\`) is already saved on **${project.name}**.`
      }
    }

    const mode = params.mode || (actionType === 'update_project_resource' ? 'replace' : 'add')
    const docTitle = String(params.title || 'Project Documentation').trim()
    return {
      clarificationNeeded: false,
      actionType: mode === 'replace' ? 'update_project_resource' : 'add_project_resource',
      targetType: 'google_document',
      targetRecordId: parsedDoc.documentId,
      summary: `${mode === 'replace' ? 'Update' : 'Add'} Google Docs link on ${project.name}.`,
      previousValues: { provider: 'Google Docs', documentUrl: currentDocUrl || 'None' },
      proposedChanges: {
        provider: 'gdocs',
        mode,
        documentId: parsedDoc.documentId,
        title: docTitle,
        url: parsedDoc.url
      },
      warnings: [
        'Adding a Google Docs link saves the reference on the project; reading revision history requires Google OAuth permission to the document.'
      ],
      previewTitle: mode === 'replace' ? 'Update Google Docs Link' : 'Add Google Docs Link',
      previewRows: [
        { field: 'Project', current: project.name, proposed: project.name },
        { field: 'Document Link', current: currentDocUrl || 'Not linked', proposed: parsedDoc.url },
        { field: 'Title', current: '—', proposed: docTitle }
      ],
      fingerprint: fingerprintOf({ existingDocLinks, currentDocUrl }),
      reply: `I validated this Google Docs link for **${project.name}**. Please confirm to save it:`
    }
  }

  // ===== 3. MEETINGS & SCHEDULE =====
  if (actionType === 'create_meeting') {
    const resolvedDate = resolveDateString(params.date, today)
    const startTime = normalizeTime24(params.startTime)
    const durationH = Number(params.durationHours) > 0 ? Number(params.durationHours) : 1
    const endTime = normalizeTime24(params.endTime) || (startTime ? addHoursToTime(startTime, durationH) : '')
    const title = String(params.title || 'Team Meeting').trim()

    if (!resolvedDate || !startTime) {
      return {
        clarificationNeeded: true,
        reply: 'To schedule the meeting, please specify the **date** (e.g., `Friday` or `2026-12-10`) and **start time** (e.g., `3:00 PM`).'
      }
    }
    if (endTime <= startTime) {
      return {
        clarificationNeeded: true,
        reply: `The meeting end time (**${endTime}**) must be after the start time (**${startTime}**). Please provide a valid time window.`
      }
    }

    const { warnings, alternatives } = detectScheduleConflicts({
      date: resolvedDate,
      start: startTime,
      end: endTime,
      snapshot
    })
    if (alternatives.length) {
      warnings.push(`Conflict-free alternative slots on ${resolvedDate}: ${alternatives.join(', ')}.`)
    }

    const members = (snapshot.members || []).map(m => m.name)
    return {
      clarificationNeeded: false,
      actionType: 'create_meeting',
      targetType: 'meeting',
      targetRecordId: '',
      summary: `Schedule meeting "${title}" on ${resolvedDate} (${startTime}–${endTime}).`,
      previousValues: { status: 'None' },
      proposedChanges: {
        title,
        description: String(params.description || '').trim(),
        date: resolvedDate,
        start: startTime,
        end: endTime,
        location: String(params.location || 'Online / Team Room').trim(),
        participants: members
      },
      warnings,
      previewTitle: 'Schedule New Meeting',
      previewRows: [
        { field: 'Title', current: 'New', proposed: title },
        { field: 'Date', current: '—', proposed: resolvedDate },
        { field: 'Time (MYT)', current: '—', proposed: `${startTime} – ${endTime}` },
        { field: 'Location', current: '—', proposed: String(params.location || 'Online / Team Room').trim() },
        { field: 'Participants', current: '—', proposed: members.join(', ') || 'Project team' }
      ],
      fingerprint: fingerprintOf({ count: (snapshot.meetings || []).length }),
      reply: `I can schedule **${title}** on **${resolvedDate}** from **${startTime}** to **${endTime}**. Please confirm below:`
    }
  }

  if (actionType === 'update_meeting') {
    const meetings = Array.isArray(snapshot.meetings) ? snapshot.meetings.filter(m => m.status !== 'cancelled') : []
    if (!meetings.length) {
      return {
        clarificationNeeded: true,
        reply: 'There are currently no active meetings in this project to modify. Would you like me to **schedule a new meeting** instead?'
      }
    }

    const hintLower = targetHint.toLowerCase()
    const hintedDate = resolveDateString(hintLower, today)
    let matched = meetings.find(m =>
      (hintLower && String(m.title || '').toLowerCase().includes(hintLower)) ||
      (hintedDate && m.date === hintedDate) ||
      (m.id === targetHint)
    )
    if (!matched && /\bnext\s+meeting\b/i.test(message)) {
      matched = meetings.find(m => m.date >= today) || meetings[0]
    }
    if (!matched && meetings.length === 1) {
      matched = meetings[0]
    }
    if (!matched) {
      const options = meetings.slice(0, 4).map(m => `**${m.title}** (${m.date} ${m.start}-${m.end})`).join(', ')
      return {
        clarificationNeeded: true,
        reply: `Which meeting would you like to modify? Active meetings: ${options}.`
      }
    }

    const oldDur = Math.max(0.5, (Number(matched.end.slice(0, 2)) * 60 + Number(matched.end.slice(3, 5)) - (Number(matched.start.slice(0, 2)) * 60 + Number(matched.start.slice(3, 5)))) / 60)
    const nextDate = resolveDateString(params.date, today) || matched.date
    const nextStart = normalizeTime24(params.startTime) || matched.start
    const nextDur = Number(params.durationHours) > 0 ? Number(params.durationHours) : oldDur
    const nextEnd = normalizeTime24(params.endTime) || (params.startTime || params.durationHours ? addHoursToTime(nextStart, nextDur) : matched.end)
    const nextTitle = String(params.title || '').trim() || matched.title

    if (nextEnd <= nextStart) {
      return {
        clarificationNeeded: true,
        reply: `Updated end time (**${nextEnd}**) must be after start time (**${nextStart}**).`
      }
    }

    const { warnings, alternatives } = detectScheduleConflicts({
      date: nextDate,
      start: nextStart,
      end: nextEnd,
      ignoreMeetingId: matched.id,
      snapshot
    })
    if (alternatives.length) {
      warnings.push(`Conflict-free alternative slots on ${nextDate}: ${alternatives.join(', ')}.`)
    }

    return {
      clarificationNeeded: false,
      actionType: 'update_meeting',
      targetType: 'meeting',
      targetRecordId: String(matched.id),
      summary: `Update meeting "${matched.title}" to ${nextDate} (${nextStart}–${nextEnd}).`,
      previousValues: { title: matched.title, date: matched.date, start: matched.start, end: matched.end },
      proposedChanges: { id: matched.id, title: nextTitle, date: nextDate, start: nextStart, end: nextEnd },
      warnings,
      previewTitle: 'Update Existing Meeting',
      previewRows: [
        { field: 'Meeting', current: matched.title, proposed: nextTitle },
        { field: 'Date', current: matched.date, proposed: nextDate },
        { field: 'Time', current: `${matched.start} – ${matched.end}`, proposed: `${nextStart} – ${nextEnd}` }
      ],
      fingerprint: fingerprintOf({ id: matched.id, title: matched.title, date: matched.date, start: matched.start, end: matched.end }),
      reply: `I found **${matched.title}** (${matched.date} ${matched.start}–${matched.end}). Review the proposed update below:`
    }
  }

  // ===== 4. BUDGET & COMPONENT MANAGEMENT =====
  const currentExpenses = Array.isArray(snapshot.expenses) ? snapshot.expenses : []
  const allocatedBudget = round2(project.budget)
  const currentSpent = round2(currentExpenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0))

  if (actionType === 'update_project_budget') {
    const newBudget = round2(params.budgetLimit ?? params.amount)
    if (!Number.isFinite(newBudget) || newBudget < 0) {
      return {
        clarificationNeeded: true,
        reply: 'Please specify a valid non-negative project budget limit in **RM** (e.g., `RM 1000`).'
      }
    }
    const warnings = []
    if (newBudget < currentSpent) {
      warnings.push(`Proposed budget limit (RM ${newBudget.toFixed(2)}) is lower than existing expenditure (RM ${currentSpent.toFixed(2)}).`)
    }
    const nextRemaining = round2(newBudget - currentSpent)

    return {
      clarificationNeeded: false,
      actionType: 'update_project_budget',
      targetType: 'project',
      targetRecordId: String(project.id || ''),
      summary: `Update allocated project budget from RM ${allocatedBudget.toFixed(2)} to RM ${newBudget.toFixed(2)}.`,
      previousValues: { budget: allocatedBudget, spent: currentSpent, remaining: round2(allocatedBudget - currentSpent) },
      proposedChanges: { budget: newBudget, spent: currentSpent, remaining: nextRemaining },
      warnings,
      previewTitle: 'Update Project Allocated Budget',
      previewRows: [
        { field: 'Allocated Budget', current: `RM ${allocatedBudget.toFixed(2)}`, proposed: `RM ${newBudget.toFixed(2)}` },
        { field: 'Current Expenditure', current: `RM ${currentSpent.toFixed(2)}`, proposed: `RM ${currentSpent.toFixed(2)}` },
        { field: 'Remaining Budget', current: `RM ${round2(allocatedBudget - currentSpent).toFixed(2)}`, proposed: `RM ${nextRemaining.toFixed(2)}` }
      ],
      fingerprint: fingerprintOf({ id: project.id, budget: allocatedBudget }),
      reply: `Please confirm updating **${project.name}**'s allocated budget limit from **RM ${allocatedBudget.toFixed(2)}** to **RM ${newBudget.toFixed(2)}**:`
    }
  }

  if (actionType === 'create_budget_item') {
    const itemName = String(params.itemName || params.title || '').trim()
    const quantity = Number(params.quantity) > 0 ? Number(params.quantity) : 1
    const rawUnit = Number(params.unitPrice)
    const rawTotal = Number(params.amount)
    const unitPrice = Number.isFinite(rawUnit) && rawUnit > 0
      ? round2(rawUnit)
      : (Number.isFinite(rawTotal) && rawTotal > 0 ? round2(rawTotal / quantity) : 0)
    const totalCost = round2(quantity * unitPrice)

    if (!itemName || totalCost <= 0) {
      return {
        clarificationNeeded: true,
        reply: 'To add a budget item, please include both the **item name** and **cost in RM** (e.g., `Add RM200 for Motor Controller`).'
      }
    }

    const category = BUDGET_CATEGORIES.includes(params.category)
      ? params.category
      : (/motor|sensor|arduino|esp32|circuit|battery|electronics|wire|board/i.test(itemName)
          ? 'Electronics'
          : (/bus|grab|petrol|parking|transport|toll/i.test(itemName) ? 'Transport' : 'Materials'))
    const date = resolveDateString(params.date, today) || today
    const owner = String(params.owner || snapshot.members?.[0]?.name || 'You').trim()
    const newTotalSpent = round2(currentSpent + totalCost)
    const newRemaining = round2(allocatedBudget - newTotalSpent)
    const warnings = []
    if (allocatedBudget > 0 && newTotalSpent > allocatedBudget) {
      warnings.push(`Adding RM ${totalCost.toFixed(2)} increases total spending to RM ${newTotalSpent.toFixed(2)}, exceeding the RM ${allocatedBudget.toFixed(2)} budget.`)
    }

    return {
      clarificationNeeded: false,
      actionType: 'create_budget_item',
      targetType: 'expense',
      targetRecordId: '',
      summary: `Add budget item "${itemName}" (${quantity} × RM ${unitPrice.toFixed(2)} = RM ${totalCost.toFixed(2)}).`,
      previousValues: { spent: currentSpent, remaining: round2(allocatedBudget - currentSpent) },
      proposedChanges: {
        name: itemName,
        category,
        quantity,
        unitPrice,
        amount: totalCost,
        purchaseStatus: params.purchaseStatus || 'purchased',
        owner,
        date
      },
      warnings,
      previewTitle: 'Add Budget Item',
      previewRows: [
        { field: 'Item', current: 'New', proposed: itemName },
        { field: 'Category', current: '—', proposed: category },
        { field: 'Quantity × Unit Price', current: '—', proposed: `${quantity} × RM ${unitPrice.toFixed(2)}` },
        { field: 'Total Cost', current: '—', proposed: `RM ${totalCost.toFixed(2)}` },
        { field: 'Updated Expenditure', current: `RM ${currentSpent.toFixed(2)}`, proposed: `RM ${newTotalSpent.toFixed(2)}` },
        { field: 'Remaining Budget', current: `RM ${round2(allocatedBudget - currentSpent).toFixed(2)}`, proposed: `RM ${newRemaining.toFixed(2)}` }
      ],
      fingerprint: fingerprintOf({ count: currentExpenses.length, spent: currentSpent }),
      reply: `I prepared the new budget entry **${itemName}** (**RM ${totalCost.toFixed(2)}**). Review the calculated totals and confirm below:`
    }
  }

  if (actionType === 'update_budget_item') {
    const hint = String(params.itemName || targetHint || '').trim().toLowerCase()
    const matched = currentExpenses.find(e =>
      String(e.id) === String(targetHint) ||
      (hint && String(e.name || '').toLowerCase().includes(hint))
    )
    if (!matched) {
      const available = currentExpenses.slice(0, 6).map(e => `**${e.name}** (RM ${Number(e.amount).toFixed(2)})`).join(', ')
      return {
        clarificationNeeded: true,
        reply: available
          ? `I couldn't find an existing budget item matching **"${params.itemName || targetHint}"**. Existing items: ${available}.`
          : 'There are no budget items recorded yet. Would you like me to add a new budget item instead?'
      }
    }

    const oldQty = Number(matched.quantity) > 0 ? Number(matched.quantity) : 1
    const oldAmount = round2(matched.amount)
    const oldUnit = Number(matched.unitPrice) > 0 ? round2(matched.unitPrice) : round2(oldAmount / oldQty)

    const nextQty = Number(params.quantity) > 0 ? Number(params.quantity) : oldQty
    const nextUnit = Number(params.unitPrice) > 0
      ? round2(params.unitPrice)
      : (Number(params.amount) > 0 && params.quantity == null ? round2(Number(params.amount) / nextQty) : oldUnit)
    const nextAmount = Number(params.amount) > 0 && params.unitPrice == null && params.quantity == null
      ? round2(params.amount)
      : round2(nextQty * nextUnit)

    const nextTotalSpent = round2(currentSpent - oldAmount + nextAmount)
    const nextRemaining = round2(allocatedBudget - nextTotalSpent)
    const warnings = []
    if (allocatedBudget > 0 && nextTotalSpent > allocatedBudget) {
      warnings.push(`Updated total expenditure (RM ${nextTotalSpent.toFixed(2)}) exceeds the RM ${allocatedBudget.toFixed(2)} budget.`)
    }

    return {
      clarificationNeeded: false,
      actionType: 'update_budget_item',
      targetType: 'expense',
      targetRecordId: String(matched.id),
      summary: `Update budget item "${matched.name}" from RM ${oldAmount.toFixed(2)} to RM ${nextAmount.toFixed(2)}.`,
      previousValues: { id: matched.id, name: matched.name, quantity: oldQty, unitPrice: oldUnit, amount: oldAmount },
      proposedChanges: {
        id: matched.id,
        name: matched.name,
        quantity: nextQty,
        unitPrice: nextUnit,
        amount: nextAmount,
        purchaseStatus: params.purchaseStatus || matched.purchaseStatus || 'purchased'
      },
      warnings,
      previewTitle: 'Modify Existing Budget Item',
      previewRows: [
        { field: 'Item', current: matched.name, proposed: matched.name },
        { field: 'Quantity', current: `${oldQty}`, proposed: `${nextQty}` },
        { field: 'Unit Price', current: `RM ${oldUnit.toFixed(2)}`, proposed: `RM ${nextUnit.toFixed(2)}` },
        { field: 'Item Total', current: `RM ${oldAmount.toFixed(2)}`, proposed: `RM ${nextAmount.toFixed(2)}` },
        { field: 'Remaining Budget', current: `RM ${round2(allocatedBudget - currentSpent).toFixed(2)}`, proposed: `RM ${nextRemaining.toFixed(2)}` }
      ],
      fingerprint: fingerprintOf({ id: matched.id, name: matched.name, amount: oldAmount }),
      reply: `I found **${matched.name}** (currently **RM ${oldAmount.toFixed(2)}**). Confirm updating it to **RM ${nextAmount.toFixed(2)}**:`
    }
  }

  // ===== 5. TASKS & PROJECT DETAILS =====
  if (actionType === 'create_task') {
    const title = String(params.title || targetHint || '').trim()
    if (!title) {
      return { clarificationNeeded: true, reply: 'Please tell me the **title** of the task you want to create.' }
    }
    const members = (snapshot.members || []).map(m => m.name)
    const owner = members.find(n => n.toLowerCase() === String(params.owner || '').toLowerCase()) || 'Unassigned'
    const priority = ['High', 'Medium', 'Low'].includes(params.priority) ? params.priority : 'Medium'
    const due = resolveDateString(params.due, today) || ''

    return {
      clarificationNeeded: false,
      actionType: 'create_task',
      targetType: 'task',
      targetRecordId: '',
      summary: `Create task "${title}" (${owner}, ${priority}).`,
      previousValues: { task: 'New' },
      proposedChanges: { title, description: String(params.description || '').trim(), owner, priority, status: 'To do', due },
      warnings: [],
      previewTitle: 'Create Project Task',
      previewRows: [
        { field: 'Title', current: 'New', proposed: title },
        { field: 'Assignee', current: '—', proposed: owner },
        { field: 'Priority', current: '—', proposed: priority },
        { field: 'Due Date', current: '—', proposed: due || 'Not set' }
      ],
      fingerprint: fingerprintOf({ taskCount: (snapshot.tasks || []).length }),
      reply: `Please confirm creating the task **${title}**:`
    }
  }

  if (actionType === 'update_task' || actionType === 'reassign_task') {
    const tasks = Array.isArray(snapshot.tasks) ? snapshot.tasks : []
    const hint = String(targetHint || params.title || '').trim().toLowerCase()
    const matched = tasks.find(t => String(t.id) === String(targetHint) || (hint && String(t.title || '').toLowerCase().includes(hint)))
    if (!matched) {
      return {
        clarificationNeeded: true,
        reply: tasks.length
          ? `I could not identify which task to update. Current tasks include: ${tasks.slice(0, 5).map(t => `**${t.title}**`).join(', ')}.`
          : 'There are no tasks in this project yet.'
      }
    }

    const nextStatus = params.status ? normalizeWorkflowStatus(params.status) : matched.status
    if (params.status && !nextStatus) {
      return {
        clarificationNeeded: true,
        reply: `**"${params.status}"** is not a valid task status. Valid options: **To do**, **In progress**, **Review**, **Done**.`
      }
    }
    const members = (snapshot.members || []).map(m => m.name)
    const nextOwner = params.owner ? (members.find(n => n.toLowerCase() === params.owner.toLowerCase()) || params.owner) : matched.owner
    const nextPriority = ['High', 'Medium', 'Low'].includes(params.priority) ? params.priority : matched.priority
    const nextDue = resolveDateString(params.due, today) || matched.due

    return {
      clarificationNeeded: false,
      actionType,
      targetType: 'task',
      targetRecordId: String(matched.id),
      summary: `Update task "${matched.title}".`,
      previousValues: { owner: matched.owner, status: matched.status, priority: matched.priority, due: matched.due },
      proposedChanges: { id: matched.id, title: matched.title, owner: nextOwner, status: nextStatus, priority: nextPriority, due: nextDue },
      warnings: [],
      previewTitle: 'Update Task Details',
      previewRows: [
        { field: 'Task', current: matched.title, proposed: matched.title },
        { field: 'Status', current: matched.status, proposed: nextStatus },
        { field: 'Assignee', current: matched.owner, proposed: nextOwner },
        { field: 'Priority', current: matched.priority, proposed: nextPriority },
        { field: 'Due Date', current: matched.due || '—', proposed: nextDue || '—' }
      ],
      fingerprint: fingerprintOf({ id: matched.id, status: matched.status, owner: matched.owner, priority: matched.priority, due: matched.due }),
      reply: `Review the proposed changes for **${matched.title}** and confirm below:`
    }
  }

  if (actionType === 'update_project_details') {
    const nextName = String(params.projectName || '').trim() || project.name
    const nextCourse = String(params.course || '').trim() || project.course
    const nextDue = resolveDateString(params.projectDue || params.due, today) || project.due
    return {
      clarificationNeeded: false,
      actionType: 'update_project_details',
      targetType: 'project',
      targetRecordId: String(project.id || ''),
      summary: `Update project metadata for "${project.name}".`,
      previousValues: { name: project.name, course: project.course, due: project.due },
      proposedChanges: { name: nextName, course: nextCourse, due: nextDue },
      warnings: [],
      previewTitle: 'Update Project Details',
      previewRows: [
        { field: 'Project Name', current: project.name, proposed: nextName },
        { field: 'Course / Group', current: project.course || '—', proposed: nextCourse || '—' },
        { field: 'Deadline', current: project.due || 'TBD', proposed: nextDue || 'TBD' }
      ],
      fingerprint: fingerprintOf({ id: project.id, name: project.name, course: project.course, due: project.due }),
      reply: `Please confirm updating **${project.name}** details below:`
    }
  }

  return {
    clarificationNeeded: true,
    reply: 'Could you clarify which project field, link, meeting, budget item, or task you would like me to update?'
  }
}

async function storePendingActionRecord({
  supabaseClient,
  authUserId,
  projectId,
  preview,
  ttlMs = DEFAULT_PENDING_TTL_MS
}) {
  const expiresAt = new Date(Date.now() + ttlMs).toISOString()

  if (supabaseClient && authUserId && UUID_RE.test(String(projectId || ''))) {
    const row = {
      user_id: authUserId,
      project_id: projectId,
      action_type: preview.actionType,
      target_type: preview.targetType,
      target_record_id: String(preview.targetRecordId || ''),
      summary: preview.summary,
      proposed_changes: preview.proposedChanges,
      previous_values: preview.previousValues,
      validation_warnings: preview.warnings || [],
      record_fingerprint: preview.fingerprint || '',
      status: 'PENDING',
      expires_at: expiresAt
    }
    const { data, error } = await supabaseClient
      .from('ai_pending_actions')
      .insert(row)
      .select('id,expires_at,status,created_at')
      .single()

    if (!error && data?.id) {
      return {
        pendingActionId: data.id,
        storage: 'supabase',
        status: data.status,
        expiresAt: data.expires_at,
        createdAt: data.created_at
      }
    }
  }

  // Fallback for Demo Mode / offline tests (still enforces expiry, ownership & single-use on server)
  const id = `pa-${crypto.randomUUID()}`
  const record = {
    id,
    user_id: authUserId || 'demo-user',
    project_id: String(projectId || 'demo'),
    action_type: preview.actionType,
    target_type: preview.targetType,
    target_record_id: String(preview.targetRecordId || ''),
    summary: preview.summary,
    proposed_changes: preview.proposedChanges,
    previous_values: preview.previousValues,
    validation_warnings: preview.warnings || [],
    record_fingerprint: preview.fingerprint || '',
    status: 'PENDING',
    expires_at: expiresAt,
    created_at: new Date().toISOString(),
    confirmed_at: null,
    executed_at: null
  }
  demoPendingActions.set(id, record)
  return {
    pendingActionId: id,
    storage: 'memory',
    status: record.status,
    expiresAt: record.expires_at,
    createdAt: record.created_at
  }
}

export async function prepareProjectAction({
  message,
  history = [],
  projectId = '',
  workspace = {},
  supabaseClient = null,
  authUserId = '',
  ttlMs = DEFAULT_PENDING_TTL_MS,
  apiKey
} = {}) {
  const snapshot = await fetchLiveProjectSnapshot({ projectId, workspace, supabaseClient })
  const targetProjectId = snapshot.project?.id || projectId

  // Fetch authenticated project status column if available in Supabase
  if (supabaseClient && UUID_RE.test(String(targetProjectId || ''))) {
    const { data: projRow } = await supabaseClient
      .from('projects')
      .select('id,name,course,due_date,budget,status')
      .eq('id', targetProjectId)
      .maybeSingle()
    if (projRow) {
      snapshot.project = {
        ...snapshot.project,
        name: projRow.name,
        course: projRow.course || snapshot.project.course,
        due: projRow.due_date || 'TBD',
        budget: Number(projRow.budget) || 0,
        status: STATUS_FROM_DB[projRow.status] || snapshot.project.status || 'To do'
      }
    }
  }

  const extracted = await extractActionPlan({ message, history, snapshot, apiKey })
  const preview = validateAndBuildActionPreview({ extracted, snapshot, message })

  if (preview.clarificationNeeded) {
    return {
      clarificationNeeded: true,
      reply: preview.reply,
      pendingAction: null,
      sources: []
    }
  }

  const stored = await storePendingActionRecord({
    supabaseClient,
    authUserId,
    projectId: targetProjectId,
    preview,
    ttlMs
  })

  return {
    clarificationNeeded: false,
    reply: preview.reply,
    pendingAction: {
      id: stored.pendingActionId,
      actionType: preview.actionType,
      targetType: preview.targetType,
      targetRecordId: preview.targetRecordId,
      previewTitle: preview.previewTitle,
      summary: preview.summary,
      rows: preview.previewRows,
      warnings: preview.warnings || [],
      previousValues: preview.previousValues,
      proposedChanges: preview.proposedChanges,
      status: 'PENDING',
      expiresAt: stored.expiresAt
    },
    sources: [
      {
        id: 'action-validation',
        sourceType: 'action_management',
        title: `Verified ${preview.previewTitle} Preview`,
        snippet: preview.summary
      }
    ]
  }
}

async function resolveAuthenticatedUser(supabaseClient, fallbackUserId = '') {
  if (!supabaseClient) return { id: fallbackUserId || 'demo-user', name: 'Team Member' }
  try {
    const { data } = await supabaseClient.auth.getUser()
    if (data?.user?.id) {
      return {
        id: data.user.id,
        name: data.user.user_metadata?.full_name || data.user.email || 'Team Member'
      }
    }
  } catch { /* ignore */ }
  return { id: fallbackUserId, name: 'Team Member' }
}

async function computeLiveFingerprintForPending(pending, { snapshot }) {
  const { action_type: type, target_record_id: id } = pending
  if (type === 'update_project_status') {
    const status = normalizeWorkflowStatus(snapshot.project?.status) || 'To do'
    return fingerprintOf({ id: snapshot.project?.id, status })
  }
  if (type === 'update_project_budget') {
    return fingerprintOf({ id: snapshot.project?.id, budget: round2(snapshot.project?.budget) })
  }
  if (type === 'update_meeting') {
    const m = (snapshot.meetings || []).find(x => String(x.id) === String(id))
    return m ? fingerprintOf({ id: m.id, title: m.title, date: m.date, start: m.start, end: m.end }) : ''
  }
  if (type === 'update_budget_item') {
    const e = (snapshot.expenses || []).find(x => String(x.id) === String(id))
    return e ? fingerprintOf({ id: e.id, name: e.name, amount: round2(e.amount) }) : ''
  }
  if (type === 'update_task' || type === 'reassign_task') {
    const t = (snapshot.tasks || []).find(x => String(x.id) === String(id))
    return t ? fingerprintOf({ id: t.id, status: t.status, owner: t.owner, priority: t.priority, due: t.due }) : ''
  }
  return pending.record_fingerprint || ''
}

async function executeVerifiedSupabaseAction({ pending, supabaseClient, authUser, snapshot }) {
  const type = pending.action_type
  const projectId = pending.project_id
  const changes = pending.proposed_changes || {}

  if (type === 'update_project_status') {
    const { data, error } = await supabaseClient
      .from('projects')
      .update({ status: changes.dbStatus || STATUS_TO_DB[changes.status] })
      .eq('id', projectId)
      .select('id,name,status')
      .single()
    if (error || !data) throw new HttpError(400, error?.message || 'Could not update project status.')
    return {
      targetRecordId: data.id,
      verifiedRecord: data,
      newValues: { status: STATUS_FROM_DB[data.status] || changes.status },
      resultMessage: `Successfully updated **${data.name}** status from **${pending.previous_values?.status || 'To do'}** to **${STATUS_FROM_DB[data.status] || changes.status}**.`,
      clientSync: { type: 'update_project_status', status: STATUS_FROM_DB[data.status] || changes.status }
    }
  }

  if (type === 'update_project_budget') {
    const { data, error } = await supabaseClient
      .from('projects')
      .update({ budget: round2(changes.budget) })
      .eq('id', projectId)
      .select('id,name,budget')
      .single()
    if (error || !data) throw new HttpError(400, error?.message || 'Could not update project budget.')
    return {
      targetRecordId: data.id,
      verifiedRecord: data,
      newValues: { budget: Number(data.budget) },
      resultMessage: `Successfully updated **${data.name}** allocated budget to **RM ${Number(data.budget).toFixed(2)}**. Remaining budget: **RM ${round2(Number(data.budget) - (changes.spent || 0)).toFixed(2)}**.`,
      clientSync: { type: 'update_project_budget', budget: Number(data.budget) }
    }
  }

  if (type === 'update_project_details') {
    const patch = {
      name: changes.name,
      course: changes.course,
      due_date: /^\d{4}-\d{2}-\d{2}$/.test(String(changes.due || '')) ? changes.due : null
    }
    const { data, error } = await supabaseClient
      .from('projects')
      .update(patch)
      .eq('id', projectId)
      .select('id,name,course,due_date')
      .single()
    if (error || !data) throw new HttpError(400, error?.message || 'Could not update project details.')
    return {
      targetRecordId: data.id,
      verifiedRecord: data,
      newValues: { name: data.name, course: data.course, due: data.due_date || 'TBD' },
      resultMessage: `Successfully updated project details for **${data.name}**.`,
      clientSync: { type: 'update_project_details', name: data.name, course: data.course, due: data.due_date || 'TBD' }
    }
  }

  if (type === 'add_project_resource' || type === 'update_project_resource') {
    if (changes.provider === 'github') {
      if (type === 'update_project_resource') {
        await supabaseClient.from('github_repositories').delete().eq('project_id', projectId)
      }
      const { data, error } = await supabaseClient
        .from('github_repositories')
        .upsert({
          project_id: projectId,
          owner: changes.owner,
          name: changes.repo,
          full_name: changes.fullName,
          html_url: changes.url,
          status: 'disconnected',
          linked_by: authUser.id
        }, { onConflict: 'project_id' })
        .select('id,full_name,html_url,status')
        .single()
      if (error || !data) throw new HttpError(400, error?.message || 'Could not save GitHub repository link.')
      return {
        targetRecordId: data.id,
        verifiedRecord: data,
        newValues: { repositoryUrl: data.html_url, fullName: data.full_name },
        resultMessage: `GitHub repository link **${data.full_name}** saved and verified on the project. (Connect GitHub OAuth if you want live commit sync enabled.)`,
        clientSync: { type: 'github_link', mode: changes.mode, url: data.html_url, fullName: data.full_name }
      }
    }

    if (type === 'update_project_resource') {
      await supabaseClient.from('google_documents').delete().eq('project_id', projectId)
    }
    const { data, error } = await supabaseClient
      .from('google_documents')
      .upsert({
        project_id: projectId,
        document_id: changes.documentId,
        title: changes.title || 'Project Documentation',
        document_url: changes.url,
        status: 'disconnected',
        linked_by: authUser.id
      }, { onConflict: 'project_id,document_id' })
      .select('id,document_id,title,document_url')
      .single()
    if (error || !data) throw new HttpError(400, error?.message || 'Could not save Google Docs link.')
    return {
      targetRecordId: data.id,
      verifiedRecord: data,
      newValues: { documentUrl: data.document_url, title: data.title },
      resultMessage: `Google Docs link **${data.document_url}** saved and verified on the project.`,
      clientSync: { type: 'gdocs_link', mode: changes.mode, url: data.document_url, documentId: data.document_id, title: data.title }
    }
  }

  if (type === 'create_meeting') {
    const { data, error } = await supabaseClient
      .from('meetings')
      .insert({
        project_id: projectId,
        title: changes.title,
        date: changes.date,
        start_time: changes.start,
        end_time: changes.end,
        status: 'proposed',
        proposed_by: authUser.id
      })
      .select('id,title,date,start_time,end_time,status')
      .single()
    if (error || !data) throw new HttpError(400, error?.message || 'Could not create meeting.')
    return {
      targetRecordId: data.id,
      verifiedRecord: data,
      newValues: { title: data.title, date: data.date, start: data.start_time, end: data.end_time },
      resultMessage: `Successfully scheduled **${data.title}** on **${data.date}** from **${data.start_time}** to **${data.end_time}**.`,
      clientSync: { type: 'create_meeting', meeting: { id: data.id, project: projectId, title: data.title, date: data.date, start: data.start_time, end: data.end_time, status: data.status } }
    }
  }

  if (type === 'update_meeting') {
    const { data, error } = await supabaseClient
      .from('meetings')
      .update({
        title: changes.title,
        date: changes.date,
        start_time: changes.start,
        end_time: changes.end,
        status: 'proposed'
      })
      .eq('id', pending.target_record_id)
      .eq('project_id', projectId)
      .select('id,title,date,start_time,end_time,status')
      .single()
    if (error || !data) throw new HttpError(400, error?.message || 'Could not update meeting.')
    return {
      targetRecordId: data.id,
      verifiedRecord: data,
      newValues: { title: data.title, date: data.date, start: data.start_time, end: data.end_time },
      resultMessage: `Successfully updated **${data.title}** to **${data.date}** (${data.start_time}–${data.end_time}).`,
      clientSync: { type: 'update_meeting', id: data.id, title: data.title, date: data.date, start: data.start_time, end: data.end_time }
    }
  }

  if (type === 'create_budget_item') {
    const ownerMember = (snapshot.members || []).find(m => m.name === changes.owner)
    const row = {
      project_id: projectId,
      paid_by: ownerMember?.id || authUser.id,
      description: changes.name,
      amount: round2(changes.amount),
      spent_on: changes.date,
      category: changes.category || 'Other',
      quantity: Number(changes.quantity) || 1,
      unit_price: round2(changes.unitPrice || changes.amount),
      purchase_status: changes.purchaseStatus || 'purchased'
    }
    let res = await supabaseClient.from('expenses').insert(row).select('id,description,amount,spent_on').single()
    if (res.error) {
      // Fallback without optional columns if migration-actions column alterations haven't run yet
      res = await supabaseClient
        .from('expenses')
        .insert({
          project_id: row.project_id,
          paid_by: row.paid_by,
          description: row.description,
          amount: row.amount,
          spent_on: row.spent_on
        })
        .select('id,description,amount,spent_on')
        .single()
    }
    if (res.error || !res.data) throw new HttpError(400, res.error?.message || 'Could not add budget item.')
    return {
      targetRecordId: res.data.id,
      verifiedRecord: res.data,
      newValues: { name: res.data.description, amount: Number(res.data.amount) },
      resultMessage: `Successfully added **${res.data.description}** (**RM ${Number(res.data.amount).toFixed(2)}**) to the project budget.`,
      clientSync: { type: 'create_budget_item', expense: { id: res.data.id, project: projectId, name: res.data.description, owner: changes.owner, amount: Number(res.data.amount), date: res.data.spent_on, category: changes.category } }
    }
  }

  if (type === 'update_budget_item') {
    let res = await supabaseClient
      .from('expenses')
      .update({
        amount: round2(changes.amount),
        quantity: Number(changes.quantity) || 1,
        unit_price: round2(changes.unitPrice),
        purchase_status: changes.purchaseStatus || 'purchased'
      })
      .eq('id', pending.target_record_id)
      .eq('project_id', projectId)
      .select('id,description,amount')
      .single()
    if (res.error) {
      res = await supabaseClient
        .from('expenses')
        .update({ amount: round2(changes.amount) })
        .eq('id', pending.target_record_id)
        .eq('project_id', projectId)
        .select('id,description,amount')
        .single()
    }
    if (res.error || !res.data) throw new HttpError(400, res.error?.message || 'Could not update budget item.')
    return {
      targetRecordId: res.data.id,
      verifiedRecord: res.data,
      newValues: { name: res.data.description, amount: Number(res.data.amount) },
      resultMessage: `Successfully updated **${res.data.description}** to **RM ${Number(res.data.amount).toFixed(2)}**.`,
      clientSync: { type: 'update_budget_item', id: res.data.id, amount: Number(res.data.amount), quantity: changes.quantity, unitPrice: changes.unitPrice }
    }
  }

  if (type === 'create_task') {
    const member = (snapshot.members || []).find(m => m.name === changes.owner)
    const { data, error } = await supabaseClient
      .from('tasks')
      .insert({
        project_id: projectId,
        title: changes.title,
        assignee_id: member?.id || null,
        due_date: /^\d{4}-\d{2}-\d{2}$/.test(String(changes.due || '')) ? changes.due : null,
        status: STATUS_TO_DB[changes.status] || 'todo',
        priority: String(changes.priority || 'medium').toLowerCase()
      })
      .select('id,title,status,priority,due_date')
      .single()
    if (error || !data) throw new HttpError(400, error?.message || 'Could not create task.')
    return {
      targetRecordId: data.id,
      verifiedRecord: data,
      newValues: { title: data.title, owner: changes.owner, priority: changes.priority },
      resultMessage: `Successfully created task **${data.title}** (${changes.owner}, ${changes.priority}).`,
      clientSync: { type: 'create_task', task: { id: data.id, title: data.title, owner: changes.owner, priority: changes.priority, status: 'To do', due: data.due_date || '' } }
    }
  }

  if (type === 'update_task' || type === 'reassign_task') {
    const member = (snapshot.members || []).find(m => m.name === changes.owner)
    const { data, error } = await supabaseClient
      .from('tasks')
      .update({
        assignee_id: member?.id || null,
        status: STATUS_TO_DB[changes.status] || 'todo',
        priority: String(changes.priority || 'medium').toLowerCase(),
        due_date: /^\d{4}-\d{2}-\d{2}$/.test(String(changes.due || '')) ? changes.due : null
      })
      .eq('id', pending.target_record_id)
      .eq('project_id', projectId)
      .select('id,title,status,priority,due_date')
      .single()
    if (error || !data) throw new HttpError(400, error?.message || 'Could not update task.')
    return {
      targetRecordId: data.id,
      verifiedRecord: data,
      newValues: { status: STATUS_FROM_DB[data.status] || changes.status, owner: changes.owner, priority: changes.priority },
      resultMessage: `Successfully updated task **${data.title}** (${changes.owner}, ${STATUS_FROM_DB[data.status] || changes.status}).`,
      clientSync: { type: 'update_task', id: data.id, owner: changes.owner, status: STATUS_FROM_DB[data.status] || changes.status, priority: changes.priority, due: data.due_date || '' }
    }
  }

  throw new HttpError(400, `Unsupported action type: ${type}`)
}

function buildDemoExecutionOutcome(pending) {
  const type = pending.action_type
  const changes = pending.proposed_changes || {}
  const prev = pending.previous_values || {}
  const id = pending.target_record_id || `demo-${Date.now()}`

  if (type === 'update_project_status') {
    return {
      targetRecordId: id,
      newValues: { status: changes.status },
      resultMessage: `Successfully updated **${changes.project || 'project'}** status from **${prev.status || 'To do'}** to **${changes.status}**.`,
      clientSync: { type: 'update_project_status', status: changes.status }
    }
  }
  if (type === 'update_project_budget') {
    return {
      targetRecordId: id,
      newValues: { budget: changes.budget },
      resultMessage: `Successfully updated allocated project budget to **RM ${round2(changes.budget).toFixed(2)}**.`,
      clientSync: { type: 'update_project_budget', budget: round2(changes.budget) }
    }
  }
  if (type === 'update_project_details') {
    return {
      targetRecordId: id,
      newValues: { name: changes.name, course: changes.course, due: changes.due },
      resultMessage: `Successfully updated project details for **${changes.name}**.`,
      clientSync: { type: 'update_project_details', ...changes }
    }
  }
  if (type === 'add_project_resource' || type === 'update_project_resource') {
    return {
      targetRecordId: id,
      newValues: { url: changes.url, provider: changes.provider },
      resultMessage: changes.provider === 'github'
        ? `GitHub repository link **${changes.fullName}** saved to the project.`
        : `Google Docs link **${changes.url}** saved to the project.`,
      clientSync: changes.provider === 'github'
        ? { type: 'github_link', mode: changes.mode, url: changes.url, fullName: changes.fullName }
        : { type: 'gdocs_link', mode: changes.mode, url: changes.url, documentId: changes.documentId, title: changes.title }
    }
  }
  if (type === 'create_meeting') {
    const meeting = { id, project: pending.project_id, title: changes.title, date: changes.date, start: changes.start, end: changes.end, status: 'proposed' }
    return {
      targetRecordId: meeting.id,
      newValues: { title: changes.title, date: changes.date, start: changes.start, end: changes.end },
      resultMessage: `Successfully scheduled **${changes.title}** on **${changes.date}** (${changes.start}–${changes.end}).`,
      clientSync: { type: 'create_meeting', meeting }
    }
  }
  if (type === 'update_meeting') {
    return {
      targetRecordId: id,
      newValues: { title: changes.title, date: changes.date, start: changes.start, end: changes.end },
      resultMessage: `Successfully updated **${changes.title}** to **${changes.date}** (${changes.start}–${changes.end}).`,
      clientSync: { type: 'update_meeting', id, title: changes.title, date: changes.date, start: changes.start, end: changes.end }
    }
  }
  if (type === 'create_budget_item') {
    const expense = { id, project: pending.project_id, name: changes.name, owner: changes.owner, amount: round2(changes.amount), date: changes.date, category: changes.category }
    return {
      targetRecordId: expense.id,
      newValues: { name: changes.name, amount: expense.amount },
      resultMessage: `Successfully added **${changes.name}** (**RM ${expense.amount.toFixed(2)}**) to the project budget.`,
      clientSync: { type: 'create_budget_item', expense }
    }
  }
  if (type === 'update_budget_item') {
    return {
      targetRecordId: id,
      newValues: { name: changes.name, amount: round2(changes.amount) },
      resultMessage: `Successfully updated **${changes.name}** to **RM ${round2(changes.amount).toFixed(2)}**.`,
      clientSync: { type: 'update_budget_item', id, amount: round2(changes.amount), quantity: changes.quantity, unitPrice: changes.unitPrice }
    }
  }
  if (type === 'create_task') {
    const task = { id, title: changes.title, owner: changes.owner, priority: changes.priority, status: 'To do', due: changes.due || '' }
    return {
      targetRecordId: task.id,
      newValues: { title: task.title, owner: task.owner },
      resultMessage: `Successfully created task **${task.title}** (${task.owner}).`,
      clientSync: { type: 'create_task', task }
    }
  }
  if (type === 'update_task' || type === 'reassign_task') {
    return {
      targetRecordId: id,
      newValues: { status: changes.status, owner: changes.owner, priority: changes.priority },
      resultMessage: `Successfully updated task **${changes.title}** (${changes.owner}, ${changes.status}).`,
      clientSync: { type: 'update_task', id, owner: changes.owner, status: changes.status, priority: changes.priority, due: changes.due }
    }
  }
  throw new HttpError(400, `Unsupported action type: ${type}`)
}

async function recordAuditEntry({
  supabaseClient,
  pending,
  authUser,
  status,
  targetRecordId,
  newValues = {}
}) {
  const entry = {
    pending_action_id: UUID_RE.test(String(pending.id)) ? pending.id : null,
    user_id: authUser.id,
    approved_by_name: authUser.name || 'Team Member',
    project_id: pending.project_id,
    action_type: pending.action_type,
    target_type: pending.target_type,
    target_record_id: String(targetRecordId || pending.target_record_id || ''),
    summary: pending.summary || '',
    previous_values: pending.previous_values || {},
    new_values: newValues,
    action_status: status,
    executed_at: new Date().toISOString()
  }

  if (supabaseClient && UUID_RE.test(String(pending.project_id || ''))) {
    try {
      const { data } = await supabaseClient.from('ai_action_audit_logs').insert(entry).select('*').single()
      if (data) return data
    } catch { /* fallback below */ }
  }

  const localEntry = { id: `audit-${crypto.randomUUID()}`, ...entry }
  const arr = demoAuditLogsByProject.get(pending.project_id) || []
  arr.unshift(localEntry)
  demoAuditLogsByProject.set(pending.project_id, arr.slice(0, 50))
  return localEntry
}

/**
 * Executes a previously prepared & stored pending action strictly after validating:
 * - action exists in server storage / DB (never trusted from frontend payload)
 * - authenticated user matches creator & has project authorization
 * - action status is still PENDING (prevents double execution)
 * - action has not expired
 * - underlying target record has not changed since preparation
 */
export async function executePendingAction({
  pendingActionId,
  projectId = '',
  workspace = {},
  supabaseClient = null,
  authUserId = ''
} = {}) {
  const cleanId = String(pendingActionId || '').trim()
  if (!cleanId) throw new HttpError(400, 'Pending action ID is required.')

  const authUser = await resolveAuthenticatedUser(supabaseClient, authUserId)
  const useDb = Boolean(supabaseClient && UUID_RE.test(cleanId))

  let pending = null
  if (useDb) {
    const { data, error } = await supabaseClient
      .from('ai_pending_actions')
      .select('*')
      .eq('id', cleanId)
      .maybeSingle()
    if (error || !data) {
      throw new HttpError(404, 'Pending action was not found or you are not authorized to access it.')
    }
    pending = data
  } else {
    pending = demoPendingActions.get(cleanId) || null
    if (!pending) {
      throw new HttpError(404, 'Pending action was not found or has already cleared.')
    }
  }

  if (projectId && String(pending.project_id) !== String(projectId)) {
    throw new HttpError(403, 'Pending action belongs to a different project.')
  }
  if (authUser.id && pending.user_id && String(pending.user_id) !== String(authUser.id)) {
    throw new HttpError(403, 'You are not authorized to execute another user’s pending action.')
  }

  if (pending.status !== 'PENDING') {
    throw new HttpError(409, `This action cannot be executed because its status is already ${pending.status}.`)
  }

  if (pending.expires_at && new Date(pending.expires_at).getTime() <= Date.now()) {
    if (useDb) {
      await supabaseClient.from('ai_pending_actions').update({ status: 'EXPIRED' }).eq('id', cleanId)
    } else {
      pending.status = 'EXPIRED'
    }
    throw new HttpError(410, 'This confirmation has expired. Please ask Syncy again to generate a fresh preview.')
  }

  // Re-fetch current snapshot and ensure underlying record has not changed since preview
  const snapshot = await fetchLiveProjectSnapshot({ projectId: pending.project_id, workspace, supabaseClient })
  if (useDb && UUID_RE.test(String(pending.project_id))) {
    const [{ data: projRow }, { data: memRows }] = await Promise.all([
      supabaseClient
        .from('projects')
        .select('id,name,course,due_date,budget,status,owner_id')
        .eq('id', pending.project_id)
        .maybeSingle(),
      supabaseClient
        .from('project_members')
        .select('user_id')
        .eq('project_id', pending.project_id)
    ])
    const isOwner = Boolean(projRow?.owner_id && authUser.id && String(projRow.owner_id) === String(authUser.id))
    const isMember = Array.isArray(memRows) && Boolean(authUser.id) && memRows.some(m => String(m.user_id) === String(authUser.id))
    if (!projRow || (authUser.id && !isOwner && !isMember)) {
      throw new HttpError(403, 'You do not have permission to modify this project.')
    }
    snapshot.project = {
      ...snapshot.project,
      name: projRow.name,
      due: projRow.due_date || 'TBD',
      budget: Number(projRow.budget) || 0,
      status: STATUS_FROM_DB[projRow.status] || snapshot.project?.status || 'To do'
    }
  }

  const liveFingerprint = await computeLiveFingerprintForPending(pending, { snapshot })
  if (pending.record_fingerprint && liveFingerprint && liveFingerprint !== pending.record_fingerprint) {
    if (useDb) {
      await supabaseClient
        .from('ai_pending_actions')
        .update({ status: 'FAILED', error_message: 'Underlying record changed before confirmation.' })
        .eq('id', cleanId)
    } else {
      pending.status = 'FAILED'
      pending.error_message = 'Underlying record changed before confirmation.'
    }
    throw new HttpError(409, 'The underlying project record changed since this preview was generated. Please ask Syncy to prepare a fresh confirmation.')
  }

  // Claim single-use lock before writing
  const confirmedAt = new Date().toISOString()
  if (useDb) {
    const { data: claimed, error: claimErr } = await supabaseClient
      .from('ai_pending_actions')
      .update({ status: 'CONFIRMED', confirmed_at: confirmedAt })
      .eq('id', cleanId)
      .eq('status', 'PENDING')
      .select('id')
      .single()
    if (claimErr || !claimed) {
      throw new HttpError(409, 'This confirmation has already been claimed or executed.')
    }
  } else {
    pending.status = 'CONFIRMED'
    pending.confirmed_at = confirmedAt
  }

  try {
    const outcome = useDb
      ? await executeVerifiedSupabaseAction({ pending, supabaseClient, authUser, snapshot })
      : buildDemoExecutionOutcome(pending)

    const executedAt = new Date().toISOString()
    if (useDb) {
      await supabaseClient
        .from('ai_pending_actions')
        .update({
          status: 'EXECUTED',
          executed_at: executedAt,
          target_record_id: String(outcome.targetRecordId || pending.target_record_id || ''),
          execution_result: outcome
        })
        .eq('id', cleanId)
    } else {
      pending.status = 'EXECUTED'
      pending.executed_at = executedAt
      pending.execution_result = outcome
    }

    const auditEntry = await recordAuditEntry({
      supabaseClient,
      pending,
      authUser,
      status: 'EXECUTED',
      targetRecordId: outcome.targetRecordId,
      newValues: outcome.newValues
    })

    return {
      status: 'EXECUTED',
      pendingActionId: cleanId,
      actionType: pending.action_type,
      resultMessage: outcome.resultMessage,
      clientSync: outcome.clientSync,
      auditEntry
    }
  } catch (err) {
    if (useDb) {
      await supabaseClient
        .from('ai_pending_actions')
        .update({ status: 'FAILED', error_message: err?.message || 'Execution failed.' })
        .eq('id', cleanId)
    } else {
      pending.status = 'FAILED'
      pending.error_message = err?.message || 'Execution failed.'
    }
    await recordAuditEntry({
      supabaseClient,
      pending,
      authUser,
      status: 'FAILED',
      newValues: { error: err?.message || 'Execution failed.' }
    })
    throw err
  }
}

export async function cancelPendingAction({
  pendingActionId,
  projectId = '',
  supabaseClient = null,
  authUserId = ''
} = {}) {
  const cleanId = String(pendingActionId || '').trim()
  if (!cleanId) throw new HttpError(400, 'Pending action ID is required.')

  const authUser = await resolveAuthenticatedUser(supabaseClient, authUserId)
  const useDb = Boolean(supabaseClient && UUID_RE.test(cleanId))

  if (useDb) {
    const { data: existing, error } = await supabaseClient
      .from('ai_pending_actions')
      .select('*')
      .eq('id', cleanId)
      .maybeSingle()
    if (error || !existing) throw new HttpError(404, 'Pending action not found.')
    if (projectId && String(existing.project_id) !== String(projectId)) {
      throw new HttpError(403, 'Pending action belongs to a different project.')
    }
    if (existing.status !== 'PENDING') {
      throw new HttpError(409, `Action is already ${existing.status}.`)
    }
    await supabaseClient.from('ai_pending_actions').update({ status: 'CANCELLED' }).eq('id', cleanId)
    await recordAuditEntry({ supabaseClient, pending: existing, authUser, status: 'CANCELLED' })
    return { status: 'CANCELLED', pendingActionId: cleanId }
  }

  const pending = demoPendingActions.get(cleanId)
  if (!pending) throw new HttpError(404, 'Pending action not found.')
  if (pending.status !== 'PENDING') {
    throw new HttpError(409, `Action is already ${pending.status}.`)
  }
  pending.status = 'CANCELLED'
  await recordAuditEntry({ supabaseClient: null, pending, authUser, status: 'CANCELLED' })
  return { status: 'CANCELLED', pendingActionId: cleanId }
}

export async function fetchActionAuditLogs({ projectId = '', supabaseClient = null } = {}) {
  if (supabaseClient && UUID_RE.test(String(projectId || ''))) {
    const { data, error } = await supabaseClient
      .from('ai_action_audit_logs')
      .select('*')
      .eq('project_id', projectId)
      .order('executed_at', { ascending: false })
      .limit(25)
    if (!error && Array.isArray(data)) return { logs: data }
  }
  return { logs: demoAuditLogsByProject.get(String(projectId || '')) || [] }
}
