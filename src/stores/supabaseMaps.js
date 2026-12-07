import { rangeToDb, rangeFromDb } from '../utils/dateTime.js'
import { encodeTaskLinkNote, extractTaskLinkNote, isTaskWorkBlockNote } from '../utils/taskCalendarSync.js'
import { getInitials } from '../utils/getInitials.js'
// Bridges the UI's friendly labels and the Supabase schema's enums/fields.

export const STATUS_TO_DB = {
  'To do': 'todo',
  'In progress': 'in_progress',
  Review: 'review',
  Done: 'done'
}
export const STATUS_FROM_DB = Object.fromEntries(
  Object.entries(STATUS_TO_DB).map(([ui, db]) => [db, ui])
)

export const PRIORITY_TO_DB = { Low: 'low', Medium: 'medium', High: 'high' }
export const PRIORITY_FROM_DB = Object.fromEntries(
  Object.entries(PRIORITY_TO_DB).map(([ui, db]) => [db, ui])
)

export function statusToDb(status) {
  return STATUS_TO_DB[status] || 'todo'
}
export function statusFromDb(status) {
  return STATUS_FROM_DB[status] || 'To do'
}
export function priorityToDb(priority) {
  return PRIORITY_TO_DB[priority] || 'medium'
}
export function priorityFromDb(priority) {
  return PRIORITY_FROM_DB[priority] || 'Medium'
}

export function normalizeEmail(email) {
  const value = String(email || '').trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : null
}

const PALETTE = ['#5c79a4', '#9a85b6', '#629a91', '#c69a5c', '#7c8ea6', '#947e9e', '#6a8f7b', '#b58863']
export function colorForUser(id) {
  let hash = 0
  const key = String(id || '')
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0
  return PALETTE[hash % PALETTE.length]
}

// Shared global initials helper — identical 2-letter initials everywhere.
// 'Jun wei' -> JW, 'May Yan' -> MY, 'JS Chew' -> JC, 'Toh SheeThong' -> TS;
// emails use the local part (alice@gmail.com -> AL).
export function initialsFor(name) {
  return getInitials(name, '?')
}

export function initialsForEmail(email) {
  return getInitials(email, '??')
}

// UI task (owner is a member name) -> DB row (assignee_id uuid)
// `due_date` remains the authoritative official deadline. Optional Phase 1
// adaptive planning fields are included only when present on the task object
// (and `options.includePlanning !== false`) for backwards compatibility with
// pre-migration databases and existing unit tests.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/

function toDbDate(value) {
  const s = String(value || '').trim()
  return DATE_ONLY_RE.test(s) ? s : null
}

export function isValidUuid(value) {
  return UUID_RE.test(String(value || '').trim())
}

export function taskToDb(task, memberIdByName, options = {}) {
  const membersList = Array.isArray(options) ? options : (Array.isArray(options?.members) ? options.members : [])
  const includePlanning = Array.isArray(options) ? true : options?.includePlanning !== false
  const strictUuids = !Array.isArray(options) && Boolean(options?.strictUuids)
  const ownerRaw = String(task.owner || '').trim()
  const isExplicitUnassigned = task.owner !== undefined && (!ownerRaw || ownerRaw.toLowerCase() === 'unassigned')
  let assigneeId = null
  if (!isExplicitUnassigned) {
    // Resolve from owner name/email first if owner changed, or use authoritative assigneeId when consistent.
    assigneeId = (ownerRaw ? memberIdByName?.[ownerRaw] : null) || null
    if (!assigneeId && ownerRaw && membersList.length) {
      const key = ownerRaw.toLowerCase()
      const match = membersList.find((m) =>
        (m?.id && String(m.id) === ownerRaw) ||
        (m?.email && m.email.toLowerCase() === key) ||
        (m?.name && m.name.toLowerCase() === key)
      )
      if (match?.id) assigneeId = match.id
    }
    if (!assigneeId && task.assigneeId) {
      const idStr = String(task.assigneeId).trim()
      if (idStr) {
        const matchedMember = membersList.find((m) => m?.id && String(m.id) === idStr)
        // Trust assigneeId when owner wasn't provided, or when member matches owner (or membersList wasn't passed)
        if (!ownerRaw || !membersList.length || (matchedMember && matchedMember.name?.toLowerCase() === ownerRaw.toLowerCase())) {
          assigneeId = idStr
        }
      }
    }
  }
  const row = {
    title: String(task.title || '').trim(),
    assignee_id: strictUuids ? (isValidUuid(assigneeId) ? String(assigneeId).trim() : null) : assigneeId,
    due_date: toDbDate(task.due),
    status: statusToDb(task.status),
    priority: priorityToDb(task.priority)
  }
  // Persist the task's scheduled time window (HH:mm) when known so the
  // Schedule page can derive task blocks from the tasks table itself.
  const rawTaskStart = String(task.startTime || '').trim()
  const rawTaskEnd = String(task.endTime || '').trim()
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(rawTaskStart) && /^([01]\d|2[0-3]):[0-5]\d$/.test(rawTaskEnd)) {
    row.start_time = rawTaskStart
    row.end_time = rawTaskEnd
  } else if (task.startTime !== undefined || task.endTime !== undefined) {
    row.start_time = null
    row.end_time = null
  }

  if (!includePlanning) return row

  if (task.targetDate !== undefined) {
    row.ai_target_date = toDbDate(task.targetDate)
  }
  if (task.revisedTargetDate !== undefined) {
    row.revised_target_date = toDbDate(task.revisedTargetDate)
  }
  if (task.estimatedHours !== undefined) {
    const val = Number(task.estimatedHours)
    row.estimated_effort_hours = Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : null
  }
  if (task.remainingHours !== undefined) {
    const val = Number(task.remainingHours)
    row.remaining_effort_hours = Number.isFinite(val) && val >= 0 ? Math.round(val * 100) / 100 : null
  }
  if (task.completedAt !== undefined) {
    row.completed_at = task.completedAt || null
  }
  if (task.dependsOnTaskIds !== undefined) {
    const ids = Array.isArray(task.dependsOnTaskIds)
      ? task.dependsOnTaskIds.map((id) => String(id)).filter(Boolean)
      : []
    row.depends_on_task_ids = strictUuids ? ids.filter((id) => isValidUuid(id)) : ids
  }
  if (task.planningHistory !== undefined) {
    row.planning_history = Array.isArray(task.planningHistory) ? task.planningHistory : []
  }

  return row
}

export function taskFromDb(row, memberById) {
  const member = row.assignee_id ? memberById?.[row.assignee_id] : null
  const est = row.estimated_effort_hours != null ? Number(row.estimated_effort_hours) : null
  const rem = row.remaining_effort_hours != null ? Number(row.remaining_effort_hours) : null
  return {
    id: row.id,
    project: row.project_id,
    title: row.title,
    owner: member?.name || 'Unassigned',
    assigneeId: row.assignee_id || '',
    due: row.due_date || '',
    startTime: row.start_time || '',
    endTime: row.end_time || '',
    targetDate: row.ai_target_date || '',
    revisedTargetDate: row.revised_target_date || '',
    estimatedHours: Number.isFinite(est) && est > 0 ? est : null,
    remainingHours: Number.isFinite(rem) && rem >= 0 ? rem : null,
    completedAt: row.completed_at || null,
    dependsOnTaskIds: Array.isArray(row.depends_on_task_ids) ? row.depends_on_task_ids : [],
    planningHistory: Array.isArray(row.planning_history) ? row.planning_history : [],
    status: statusFromDb(row.status),
    priority: priorityFromDb(row.priority)
  }
}

export function expenseToDb(expense, memberIdByName, fallbackPaidBy = null) {
  const ownerName = String(expense.owner || '').trim()
  let paidBy = memberIdByName?.[ownerName] || null
  if (!paidBy && ownerName && memberIdByName) {
    const lower = ownerName.toLowerCase()
    const match = Object.entries(memberIdByName).find(([name]) => String(name).trim().toLowerCase() === lower)
    if (match?.[1]) paidBy = match[1]
  }
  return {
    description: String(expense.name || '').trim(),
    paid_by: paidBy || fallbackPaidBy || null,
    amount: Math.round(Number(expense.amount) * 100) / 100,
    spent_on: expense.date,
    category: String(expense.category || 'Other').trim() || 'Other'
  }
}

export function expenseFromDb(row, memberById) {
  const member = row.paid_by ? memberById?.[row.paid_by] : null
  return {
    id: row.id,
    project: row.project_id,
    name: row.description,
    owner: member?.name || 'Unknown',
    amount: Number(row.amount),
    date: row.spent_on,
    category: row.category || undefined
  }
}

export const EVENT_KIND_TO_DB = {
  team: 'team',
  personal: 'focus',
  'team-tasks': 'milestone',
  focus: 'focus',
  deadline: 'deadline',
  milestone: 'milestone',
  meeting: 'meeting'
}
export const EVENT_KIND_FROM_DB = {
  focus: 'personal',
  milestone: 'team-tasks'
}

export function eventToDb(event) {
  const sourceTaskId = String(event.sourceTaskId || event.derivedFromTaskId || '').trim()
  const effectiveKind = sourceTaskId && (event.kind === 'personal' || event.kind === 'focus' || !event.kind)
    ? 'team-tasks'
    : event.kind
  const createdBy = String(event.createdById || event.created_by || '').trim()
  return {
    title: String(event.title || '').trim(),
    ...rangeToDb(event),
    kind: EVENT_KIND_TO_DB[effectiveKind] || 'team',
    location: event.location || '',
    note: sourceTaskId ? encodeTaskLinkNote(event.note || '', sourceTaskId) : (event.note || ''),
    color: event.color || '',
    ...(isValidUuid(createdBy) ? { created_by: createdBy } : {})
  }
}

export function eventFromDb(row) {
  const extracted = extractTaskLinkNote(row.note || '')
  const sourceTaskId = String(row.source_task_id || extracted.sourceTaskId || '').trim()
  let kind = EVENT_KIND_FROM_DB[row.kind] || row.kind || 'team'
  // Linked task events and AI-generated work blocks always belong to 'team-tasks',
  // never defaulting into the currently authenticated user's personal calendar.
  if (sourceTaskId || (kind === 'personal' && isTaskWorkBlockNote(extracted.note))) {
    kind = 'team-tasks'
  }
  return {
    id: row.id,
    project: row.project_id,
    title: row.title,
    ...rangeFromDb(row),
    kind,
    location: row.location,
    note: extracted.note,
    color: row.color || '',
    ...(sourceTaskId ? { sourceTaskId } : {}),
    ...(row.created_by ? { createdById: row.created_by } : {})
  }
}
