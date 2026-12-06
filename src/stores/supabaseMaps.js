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

export function initialsFor(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  return parts.slice(0, 2).map((p) => p[0].toUpperCase()).join('')
}

// Invited teammates are shown by email until they sign up, so initials come
// from the local part (alice@gmail.com -> AL).
export function initialsForEmail(email) {
  const handle = String(email || '').split('@')[0] || ''
  return (handle.slice(0, 2) || '??').toUpperCase()
}

// UI task (owner is a member name) -> DB row (assignee_id uuid)
export function taskToDb(task, memberIdByName) {
  return {
    title: String(task.title || '').trim(),
    assignee_id: memberIdByName?.[task.owner] || null,
    due_date: task.due || null,
    status: statusToDb(task.status),
    priority: priorityToDb(task.priority)
  }
}

export function taskFromDb(row, memberById) {
  const member = row.assignee_id ? memberById?.[row.assignee_id] : null
  return {
    id: row.id,
    project: row.project_id,
    title: row.title,
    owner: member?.name || 'Unassigned',
    due: row.due_date || '',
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
  return {
    title: String(event.title || '').trim(),
    date: event.date,
    start_time: event.start,
    end_time: event.end,
    kind: EVENT_KIND_TO_DB[event.kind] || 'team',
    location: event.location || '',
    note: event.note || '',
    color: event.color || ''
  }
}

export function eventFromDb(row) {
  return {
    id: row.id,
    project: row.project_id,
    title: row.title,
    date: row.date,
    start: row.start_time,
    end: row.end_time,
    kind: EVENT_KIND_FROM_DB[row.kind] || row.kind || 'team',
    location: row.location,
    note: row.note,
    color: row.color || ''
  }
}
