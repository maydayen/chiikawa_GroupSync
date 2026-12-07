function computeInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  return parts.slice(0, 2).map((p) => p[0].toUpperCase()).join('')
}

const TASK_LINK_TAG_RE = /\n?\[synkita-task:([^\]]+)\]\s*$/
const AI_NOTE_PATTERNS = [
  /^(\[AI\]\s*Recommended by AI\s*·\s*)([^·\n]+?)(\s*·\s*.*)?$/i,
  /^(Recommended by AI\s*·\s*)([^·\n]+?)(\s*·\s*.*)?$/i,
  /^(AI working session\s*·\s*)([^·\n]+?)(\s*·\s*.*)?$/i,
  /^(AI-allocated\s*·\s*)([^·\n]+?)(\s*·\s*.*)?$/i,
  /^(AI replanned session\s*·\s*)([^·\n]+?)(\s*·\s*.*)?$/i
]

const ISO_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

export function normalizeTitleKey(title) {
  return String(title || '').replace(/\s*\(pending\)$/i, '').trim().toLowerCase()
}

export function extractTaskLinkNote(rawNote) {
  const text = String(rawNote || '')
  const match = TASK_LINK_TAG_RE.exec(text)
  if (!match) {
    return { note: text, sourceTaskId: '' }
  }
  const sourceTaskId = String(match[1] || '').trim()
  const note = text.slice(0, match.index).replace(/\n+$/, '')
  return { note, sourceTaskId }
}

export function encodeTaskLinkNote(visibleNote, sourceTaskId) {
  const { note: clean } = extractTaskLinkNote(visibleNote)
  const taskId = String(sourceTaskId || '').trim()
  if (!taskId) return clean
  return clean ? `${clean}\n[synkita-task:${taskId}]` : `[synkita-task:${taskId}]`
}

export function isTaskWorkBlockNote(rawNote) {
  const { note } = extractTaskLinkNote(rawNote)
  const text = String(note || '').trim()
  if (!text) return false
  return (
    text.startsWith('[AI]') ||
    text.includes('Recommended by AI') ||
    text.includes('AI-allocated') ||
    text.includes('AI working session') ||
    text.includes('AI replanned session') ||
    text.startsWith('Task due — from Task Progress')
  )
}

export function extractAiNoteOwner(rawNote) {
  const { note } = extractTaskLinkNote(rawNote)
  const lines = String(note || '').split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    for (const pattern of AI_NOTE_PATTERNS) {
      const m = pattern.exec(trimmed)
      if (m) {
        const owner = String(m[2] || '').trim()
        return owner && owner.toLowerCase() !== 'you' ? owner : ''
      }
    }
  }
  return ''
}

/**
 * Updates only the generated assignee segment inside AI-generated task notes
 * while preserving user-written lines, trailing context, and effort metadata.
 */
export function syncTaskNoteAssignee(rawNote, newOwnerName) {
  const { note } = extractTaskLinkNote(rawNote)
  const targetOwner = String(newOwnerName || '').trim()
  if (!note || !targetOwner) return note

  const lines = note.split(/\r?\n/)
  let changed = false
  const updated = lines.map((line) => {
    for (const pattern of AI_NOTE_PATTERNS) {
      const m = pattern.exec(line.trim())
      if (m) {
        const leadingWhitespace = line.slice(0, line.indexOf(line.trim()))
        const suffix = m[3] || ''
        changed = true
        return `${leadingWhitespace}${m[1]}${targetOwner}${suffix}`
      }
    }
    return line
  })
  return changed ? updated.join('\n') : note
}

export function parseTaskIdFromEventId(eventId) {
  const raw = String(eventId || '')
  if (raw.startsWith('team-task-')) return raw.slice('team-task-'.length)
  if (raw.startsWith('derived-task-')) return raw.slice('derived-task-'.length)
  return ''
}

export function isLinkedTaskEvent(event, linkedTaskId = '') {
  if (!event) return false
  if (event.kind === 'team-tasks') return true
  if (event.sourceTaskId || event.derivedFromTaskId || linkedTaskId) return true
  const rawId = String(event.id || '')
  if (rawId.startsWith('ai-task-') || rawId.startsWith('team-task-') || rawId.startsWith('derived-task-')) {
    return true
  }
  return isTaskWorkBlockNote(event.note)
}

export function resolveMember(members, { assigneeId = '', owner = '', email = '' } = {}) {
  const list = Array.isArray(members) ? members : []
  if (!list.length) return null

  const cleanId = String(assigneeId || '').trim()
  if (cleanId) {
    const byId = list.find((m) => m?.id && String(m.id) === cleanId)
    if (byId) return byId
  }

  const cleanEmail = String(email || '').trim().toLowerCase()
  if (cleanEmail) {
    const byEmail = list.find((m) => m?.email && m.email.toLowerCase() === cleanEmail)
    if (byEmail) return byEmail
  }

  const cleanOwner = String(owner || '').trim()
  if (!cleanOwner || cleanOwner.toLowerCase() === 'unassigned') return null
  const lowerOwner = cleanOwner.toLowerCase()

  return (
    list.find((m) => m?.id && String(m.id) === cleanOwner) ||
    list.find((m) => m?.email && m.email.toLowerCase() === lowerOwner) ||
    list.find((m) => m?.name && m.name.trim().toLowerCase() === lowerOwner) ||
    null
  )
}

export function resolveTaskAssignee(task, members = []) {
  if (!task) {
    return { id: '', name: 'Unassigned', initials: 'UN', color: '#94A3B8' }
  }
  const rawId = String(task.assigneeId || task.assignee_id || '').trim()
  const rawOwner = String(task.owner || task.assignee || '').trim()
  const isExplicitlyUnassigned = !rawId && (!rawOwner || rawOwner.toLowerCase() === 'unassigned')
  if (isExplicitlyUnassigned) {
    return { id: '', name: 'Unassigned', initials: 'UN', color: '#94A3B8' }
  }

  const member = resolveMember(members, { assigneeId: rawId, owner: rawOwner })
  if (member) {
    return {
      id: member.id || rawId || '',
      name: member.name || rawOwner || 'Unassigned',
      initials: member.initials || computeInitials(member.name || rawOwner),
      color: member.color || '#7DA6F0'
    }
  }

  const fallbackName = rawOwner || 'Unassigned'
  if (fallbackName.toLowerCase() === 'unassigned') {
    return { id: rawId, name: 'Unassigned', initials: 'UN', color: '#94A3B8' }
  }
  return {
    id: rawId,
    name: fallbackName,
    initials: computeInitials(fallbackName),
    color: '#7DA6F0'
  }
}

/**
 * Authoritative assignment check for Personal Tasks / "My Tasks" filtering.
 * Uses stable user/member IDs first; never falls back to creator or substring matching.
 */
export function isTaskAssignedToUser(task, currentUser = {}, members = []) {
  if (!task) return false
  const userId = String(currentUser?.id || '').trim()
  const userEmail = String(currentUser?.email || '').trim().toLowerCase()
  const userName = String(currentUser?.name || '').trim().toLowerCase()

  const taskAssigneeId = String(task.assigneeId || task.assignee_id || '').trim()
  const taskOwner = String(task.owner || task.assignee || '').trim()
  if (!taskAssigneeId && (!taskOwner || taskOwner.toLowerCase() === 'unassigned')) {
    return false
  }

  // Priority 1: Authoritative UUID comparison when both IDs exist.
  if (taskAssigneeId && userId) {
    return taskAssigneeId === userId
  }

  // Priority 2: Resolve task's assignee member record and compare ID or email.
  const member = resolveMember(members, { assigneeId: taskAssigneeId, owner: taskOwner })
  if (member) {
    if (userId && member.id) return String(member.id) === userId
    if (userEmail && member.email) return member.email.toLowerCase() === userEmail
  }

  // Priority 3 (demo / local workspace fallback without auth UUIDs): exact case-insensitive name match.
  const ownerLower = taskOwner.toLowerCase()
  if (!userId && ownerLower === 'you') return true
  if (userName && ownerLower === userName) return true
  if (userEmail && ownerLower === userEmail) return true
  return false
}

export function findTaskForEvent(event, tasks = [], linkedTaskId = '') {
  if (!event || !Array.isArray(tasks) || !tasks.length) return null
  const explicitTaskId = String(
    event.sourceTaskId ||
    event.derivedFromTaskId ||
    parseTaskIdFromEventId(event.id) ||
    linkedTaskId ||
    ''
  ).trim()

  // When an event carries a stable task ID, match STRICTLY by that ID.
  // Never fall back to title matching and hijack a different task with the same title.
  if (explicitTaskId) {
    return tasks.find((t) => String(t.id) === explicitTaskId) || null
  }

  // Legacy fallback: only match unlinked task/AI blocks by title when the title is unique.
  if (!isLinkedTaskEvent(event, linkedTaskId)) return null
  const titleKey = normalizeTitleKey(event.title)
  if (!titleKey) return null
  const matches = tasks.filter((t) => normalizeTitleKey(t.title) === titleKey)
  return matches.length === 1 ? matches[0] : null
}

export function findEventsForTask(task, events = [], projectId = '', linkedEventId = '', allTasks = null) {
  if (!task || !Array.isArray(events) || !events.length) return []
  const taskId = String(task.id)
  const scoped = projectId ? events.filter((e) => e.project === projectId) : events

  const byStableLink = scoped.filter((e) => {
    const evTaskId = String(e.sourceTaskId || e.derivedFromTaskId || parseTaskIdFromEventId(e.id) || '').trim()
    if (evTaskId) return evTaskId === taskId
    return Boolean(linkedEventId && e.id === linkedEventId)
  })
  if (byStableLink.length) {
    return byStableLink.sort(
      (a, b) =>
        String(a.date || '').localeCompare(String(b.date || '')) ||
        String(a.start || '').localeCompare(String(b.start || '')) ||
        String(a.id || '').localeCompare(String(b.id || ''))
    )
  }

  // Legacy fallback: ONLY match events that have NO stable sourceTaskId yet,
  // and never guess by title if multiple tasks in the project share the exact same title.
  const titleKey = normalizeTitleKey(task.title)
  if (!titleKey) return []
  if (Array.isArray(allTasks) && allTasks.length > 1) {
    const sameTitleCount = allTasks.filter((t) => normalizeTitleKey(t.title) === titleKey).length
    if (sameTitleCount > 1) return []
  }
  return scoped
    .filter((e) => {
      const evTaskId = String(e.sourceTaskId || e.derivedFromTaskId || parseTaskIdFromEventId(e.id) || '').trim()
      if (evTaskId) return false
      return isLinkedTaskEvent(e) && normalizeTitleKey(e.title) === titleKey
    })
    .sort(
      (a, b) =>
        String(a.date || '').localeCompare(String(b.date || '')) ||
        String(a.start || '').localeCompare(String(b.start || '')) ||
        String(a.id || '').localeCompare(String(b.id || ''))
    )
}

export function areCalendarEventsEquivalent(a, b) {
  if (!a || !b) return false
  const cleanNote = (v) => extractTaskLinkNote(v || '').note.trim()
  return (
    String(a.title || '').trim() === String(b.title || '').trim() &&
    String(a.date || '') === String(b.date || '') &&
    String(a.endDate || a.date || '') === String(b.endDate || b.date || '') &&
    String(a.start || '') === String(b.start || '') &&
    String(a.end || '') === String(b.end || '') &&
    String(a.kind || '') === String(b.kind || '') &&
    String(a.location || '').trim() === String(b.location || '').trim() &&
    cleanNote(a.note) === cleanNote(b.note) &&
    String(a.color || '') === String(b.color || '') &&
    String(a.sourceTaskId || '') === String(b.sourceTaskId || '')
  )
}

/**
 * Safely analyses persisted calendar events to distinguish legitimate multi-session
 * work blocks (different dates/times) from true redundant duplicates (exact same
 * task + slot, or unlinked AI clone of an existing linked slot).
 * Read-only: NEVER mutates or deletes database rows.
 */
export function detectDuplicateTaskEvents(events = [], tasks = [], projectId = '') {
  const scoped = projectId ? events.filter((e) => e.project === projectId) : [...events]
  const bySlotKey = new Map()
  const canonicalEvents = []
  const duplicateCandidates = []
  const duplicateGroups = []

  const isGeneratedOnlyNote = (rawNote) => {
    const { note } = extractTaskLinkNote(rawNote || '')
    const trimmed = note.trim()
    if (!trimmed) return true
    const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    return lines.every((line) => AI_NOTE_PATTERNS.some((p) => p.test(line)))
  }

  // Score which record in an exact-slot duplicate group is the best canonical record to keep
  // (prefer linked sourceTaskId, user-edited notes, custom color/location, then stable ID).
  const canonicalScore = (ev) => {
    let score = 0
    if (ev.sourceTaskId) score += 10
    if (!isGeneratedOnlyNote(ev.note)) score += 6
    if (ev.color) score += 3
    if (ev.location) score += 2
    if (!String(ev.id || '').startsWith('local-') && !String(ev.id || '').startsWith('ai-task-')) score += 4
    return score
  }

  for (const ev of scoped) {
    const linked = isLinkedTaskEvent(ev)
    if (!linked) {
      canonicalEvents.push(ev)
      continue
    }
    const resolvedTask = findTaskForEvent(ev, tasks)
    const stableTaskId = String(ev.sourceTaskId || resolvedTask?.id || '').trim()
    // Key includes date + start + end so legitimate multi-session blocks on different
    // days or times NEVER collide as duplicates.
    const slotKey = stableTaskId
      ? `task:${stableTaskId}|${ev.date}|${ev.start}|${ev.end}`
      : `unlinked:${normalizeTitleKey(ev.title)}|${ev.date}|${ev.start}|${ev.end}`

    if (!bySlotKey.has(slotKey)) {
      bySlotKey.set(slotKey, [])
    }
    bySlotKey.get(slotKey).push({ ev, stableTaskId })
  }

  for (const [slotKey, group] of bySlotKey.entries()) {
    if (group.length === 1) {
      canonicalEvents.push(group[0].ev)
      continue
    }
    const sorted = [...group].sort((a, b) => {
      const diff = canonicalScore(b.ev) - canonicalScore(a.ev)
      if (diff !== 0) return diff
      return String(a.ev.id || '').localeCompare(String(b.ev.id || ''))
    })
    const keep = sorted[0].ev
    canonicalEvents.push(keep)
    const dupes = sorted.slice(1).map((item) => ({
      eventId: item.ev.id,
      canonicalEventId: keep.id,
      taskId: item.stableTaskId || keep.sourceTaskId || '',
      title: item.ev.title,
      date: item.ev.date,
      start: item.ev.start,
      end: item.ev.end,
      reason: item.ev.sourceTaskId
        ? 'Exact duplicate session for the same task, date, and time window'
        : 'Legacy unlinked AI session duplicating an existing canonical task session',
      hasUserEdits: !isGeneratedOnlyNote(item.ev.note) || Boolean(item.ev.location) || Boolean(item.ev.color)
    }))
    duplicateCandidates.push(...dupes)
    duplicateGroups.push({
      slotKey,
      canonicalEventId: keep.id,
      taskId: sorted[0].stableTaskId || keep.sourceTaskId || '',
      duplicates: dupes
    })
  }

  return {
    canonicalEvents,
    duplicateCandidates,
    duplicateGroups,
    summary: {
      totalScanned: scoped.length,
      canonicalCount: canonicalEvents.length,
      duplicateCount: duplicateCandidates.length,
      safeAutoReviewCount: duplicateCandidates.filter((d) => !d.hasUserEdits).length
    }
  }
}

export function buildSafeDuplicateCleanupPlan(report) {
  const candidates = Array.isArray(report?.duplicateCandidates) ? report.duplicateCandidates : []
  return {
    requiresManualApproval: true,
    deleteIds: candidates.filter((c) => !c.hasUserEdits).map((c) => c.eventId),
    needsUserReviewIds: candidates.filter((c) => c.hasUserEdits).map((c) => c.eventId),
    candidates
  }
}

/**
 * Builds the live calendar view model for a persisted calendar event linked to a task.
 * Keeps schedule slot/color/location/user notes from the calendar event, while sourcing
 * authoritative title, assignee, and calendar category ('team-tasks') from the task.
 */
export function buildLinkedTaskEventView(event, task, members = []) {
  if (!event || !task) return event
  const assignee = resolveTaskAssignee(task, members)
  return {
    ...event,
    kind: 'team-tasks',
    sourceTaskId: String(task.id),
    title: task.title || event.title,
    owner: assignee.name,
    assigneeId: assignee.id,
    initials: assignee.initials,
    memberColor: assignee.color,
    note: syncTaskNoteAssignee(event.note || '', assignee.name)
  }
}

export function isValidSlotTime(value) {
  return ISO_TIME_RE.test(String(value || '').trim())
}
