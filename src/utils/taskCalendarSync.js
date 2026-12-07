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
    overlappingSessions: findInternalTaskOverlaps(canonicalEvents, tasks),
    summary: {
      totalScanned: scoped.length,
      canonicalCount: canonicalEvents.length,
      duplicateCount: duplicateCandidates.length,
      safeAutoReviewCount: duplicateCandidates.filter((d) => !d.hasUserEdits).length
    }
  }
}

function round1(val) {
  return Math.round((Number(val) || 0) * 10) / 10
}

export function parseSlotMinutes(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return null
  return h * 60 + min
}

export function intervalsOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart !== null && aEnd !== null && bStart !== null && bEnd !== null && aStart < bEnd && bStart < aEnd
}

export function isGeneratedOnlySessionNote(rawNote) {
  const { note } = extractTaskLinkNote(rawNote || '')
  const trimmed = note.trim()
  if (!trimmed) return true
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  return lines.every((line) => AI_NOTE_PATTERNS.some((p) => p.test(line)))
}

export function hasManualSessionEdits(ev) {
  if (!ev) return false
  return !isGeneratedOnlySessionNote(ev.note) || Boolean(String(ev.location || '').trim()) || Boolean(String(ev.color || '').trim())
}

/**
 * Computes exact non-overlapping total minutes across sessions by merging
 * overlapping intervals on each date (never double-counts overlapping time).
 */
export function computeNonOverlappingMinutes(sessions = []) {
  const byDate = new Map()
  for (const s of sessions) {
    const date = String(s?.date || '').trim()
    const start = typeof s?.startMin === 'number' ? s.startMin : parseSlotMinutes(s?.start)
    const end = typeof s?.endMin === 'number' ? s.endMin : parseSlotMinutes(s?.end)
    if (!date || start === null || end === null || end <= start) continue
    if (!byDate.has(date)) byDate.set(date, [])
    byDate.get(date).push([start, end])
  }
  let total = 0
  for (const list of byDate.values()) {
    list.sort((a, b) => a[0] - b[0] || a[1] - b[1])
    let [curStart, curEnd] = list[0]
    for (let i = 1; i < list.length; i++) {
      const [s, e] = list[i]
      if (s <= curEnd) {
        curEnd = Math.max(curEnd, e)
      } else {
        total += curEnd - curStart
        curStart = s
        curEnd = e
      }
    }
    total += curEnd - curStart
  }
  return total
}

export function parseTaskEstimatedHoursStrict(task) {
  if (!task) return null
  if (typeof task.estimatedHours === 'number' && Number.isFinite(task.estimatedHours) && task.estimatedHours > 0) {
    return round1(task.estimatedHours)
  }
  const raw = String(task.effort || '').trim()
  if (!raw) return null
  const match = /^(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|d|day|days)?$/i.exec(raw)
  if (!match) return null
  const num = Number(match[1])
  if (!Number.isFinite(num) || num <= 0) return null
  const unit = (match[2] || 'h').toLowerCase()
  return round1(unit.startsWith('d') ? num * 6 : num)
}

function findInternalTaskOverlaps(events = [], tasks = []) {
  const byTask = new Map()
  for (const ev of events) {
    if (!isLinkedTaskEvent(ev)) continue
    const task = findTaskForEvent(ev, tasks)
    const key = String(ev.sourceTaskId || task?.id || '').trim()
    if (!key) continue
    if (!byTask.has(key)) byTask.set(key, [])
    byTask.get(key).push(ev)
  }
  const overlaps = []
  for (const [taskId, list] of byTask.entries()) {
    const sorted = [...list].sort(
      (a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.start || '').localeCompare(String(b.start || ''))
    )
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        if (sorted[i].date !== sorted[j].date) break
        const s1 = parseSlotMinutes(sorted[i].start)
        const e1 = parseSlotMinutes(sorted[i].end)
        const s2 = parseSlotMinutes(sorted[j].start)
        const e2 = parseSlotMinutes(sorted[j].end)
        if (intervalsOverlap(s1, e1, s2, e2)) {
          overlaps.push({
            taskId,
            date: sorted[i].date,
            firstEventId: sorted[i].id,
            secondEventId: sorted[j].id,
            firstRange: `${sorted[i].start}–${sorted[i].end}`,
            secondRange: `${sorted[j].start}–${sorted[j].end}`
          })
        }
      }
    }
  }
  return overlaps
}

export function formatSessionLabel(index, total) {
  const safeTotal = Math.max(1, Number(total) || 1)
  const safeIndex = Math.max(1, Math.min(safeTotal, Number(index) || 1))
  return `Session ${safeIndex} of ${safeTotal}`
}

/**
 * Computes authoritative session numbering ("Session 1 of 3") and non-overlapping
 * workload metrics for a single parent task. Never invents or mutates estimates.
 */
export function computeTaskSessionSummary(task, events = [], members = [], projectId = '', allTasks = null) {
  if (!task) {
    return {
      taskId: '',
      sessions: [],
      sessionCount: 0,
      estimatedHours: null,
      scheduledHours: 0,
      rawScheduledHours: 0,
      unscheduledHours: null,
      overScheduledHours: 0,
      internalOverlaps: []
    }
  }
  const matched = findEventsForTask(task, events, projectId || task.project || '', '', allTasks)
  const sorted = [...matched].sort(
    (a, b) =>
      String(a.date || '').localeCompare(String(b.date || '')) ||
      String(a.start || '').localeCompare(String(b.start || '')) ||
      String(a.id || '').localeCompare(String(b.id || ''))
  )
  const count = sorted.length
  const sessions = sorted.map((ev, idx) => {
    const sMin = parseSlotMinutes(ev.start)
    const eMin = parseSlotMinutes(ev.end)
    const durationMinutes = sMin !== null && eMin !== null && eMin > sMin ? (eMin - sMin) : 0
    return {
      eventId: ev.id,
      date: ev.date,
      start: ev.start,
      end: ev.end,
      durationMinutes,
      durationHours: round1(durationMinutes / 60),
      sessionIndex: idx + 1,
      sessionCount: count,
      sessionLabel: count > 1 ? formatSessionLabel(idx + 1, count) : '',
      sessionDisplayLabel: formatSessionLabel(idx + 1, count)
    }
  })

  const nonOverlapMins = computeNonOverlappingMinutes(sorted)
  const rawMins = sessions.reduce((sum, s) => sum + s.durationMinutes, 0)
  const scheduledHours = round1(nonOverlapMins / 60)
  const rawScheduledHours = round1(rawMins / 60)
  const estimatedHours = parseTaskEstimatedHoursStrict(task)
  const unscheduledHours = estimatedHours !== null ? round1(Math.max(0, estimatedHours - scheduledHours)) : null
  const overScheduledHours = estimatedHours !== null ? round1(Math.max(0, scheduledHours - estimatedHours)) : 0
  const internalOverlaps = findInternalTaskOverlaps(sorted, [task])

  return {
    taskId: String(task.id),
    sessions,
    sessionCount: count,
    estimatedHours,
    scheduledHours,
    rawScheduledHours,
    unscheduledHours,
    overScheduledHours,
    internalOverlaps
  }
}

export function memberIdentityMatches(a = {}, b = {}, members = []) {
  const ma = resolveMember(members, { assigneeId: a.assigneeId || a.userId || '', owner: a.owner || a.name || '' })
  const mb = resolveMember(members, { assigneeId: b.assigneeId || b.userId || '', owner: b.owner || b.name || '' })
  const idA = String(ma?.id || a.assigneeId || a.userId || '').trim()
  const idB = String(mb?.id || b.assigneeId || b.userId || '').trim()
  if (idA && idB) return idA === idB
  const nameA = String(ma?.name || a.owner || a.name || '').trim().toLowerCase()
  const nameB = String(mb?.name || b.owner || b.name || '').trim().toLowerCase()
  if (!nameA || !nameB || nameA === 'unassigned' || nameB === 'unassigned') return false
  return nameA === nameB
}

/**
 * Deterministic scheduling conflict validator.
 * - Detects same-task session overlaps, same-member cross-task overlaps,
 *   team meetings, member personal events, member busy availability, and past-deadline placement.
 * - Explicitly ALLOWS different team members to work simultaneously.
 */
export function detectMemberScheduleConflicts({
  candidate,
  projectEvents = [],
  tasks = [],
  members = [],
  availabilityRows = [],
  excludeEventId = '',
  excludeTaskId = ''
} = {}) {
  const empty = {
    hasConflict: false,
    conflicts: [],
    hasSameTaskOverlap: false,
    hasMemberOverlap: false,
    hasAvailabilityConflict: false,
    pastDeadline: false
  }
  if (!candidate?.date) return empty
  const candStart = parseSlotMinutes(candidate.start)
  const candEnd = parseSlotMinutes(candidate.end)
  if (candStart === null || candEnd === null || candEnd <= candStart) return empty

  const candTaskId = String(candidate.sourceTaskId || candidate.taskId || '').trim()
  const candTask = candTaskId ? tasks.find((t) => String(t.id) === candTaskId) : null
  const candMemberRef = {
    assigneeId: candidate.assigneeId || candTask?.assigneeId || '',
    owner: candidate.owner || candTask?.owner || ''
  }
  const candMember = resolveMember(members, candMemberRef)
  const candOwnerName = candMember?.name || candMemberRef.owner || ''

  const conflicts = []
  let hasSameTaskOverlap = false
  let hasMemberOverlap = false
  let hasAvailabilityConflict = false
  let pastDeadline = false

  // 1. Check official deadline
  const officialDue = candidate.officialDeadline || candTask?.due || ''
  if (officialDue && /^\d{4}-\d{2}-\d{2}$/.test(officialDue) && candidate.date > officialDue) {
    pastDeadline = true
    conflicts.push({
      type: 'past_deadline',
      severity: 'warning',
      title: candTask?.title || candidate.title || 'Task',
      date: candidate.date,
      start: candidate.start,
      end: candidate.end,
      message: `Scheduled date (${candidate.date}) is after the official task deadline (${officialDue}).`
    })
  }

  // 2. Check existing calendar events on the same date
  for (const ev of projectEvents) {
    if (!ev || ev.date !== candidate.date) continue
    if (excludeEventId && String(ev.id) === String(excludeEventId)) continue
    const evTaskId = String(ev.sourceTaskId || ev.derivedFromTaskId || parseTaskIdFromEventId(ev.id) || '').trim()
    if (excludeTaskId && evTaskId && evTaskId === String(excludeTaskId) && !excludeEventId) continue

    const evStart = parseSlotMinutes(ev.start)
    const evEnd = parseSlotMinutes(ev.end)
    if (!intervalsOverlap(candStart, candEnd, evStart, evEnd)) continue

    // Team-wide meetings block everyone
    if (ev.kind === 'team' || ev.kind === 'meeting') {
      hasMemberOverlap = true
      conflicts.push({
        type: 'team_meeting',
        severity: 'error',
        eventId: ev.id,
        title: ev.title,
        date: ev.date,
        start: ev.start,
        end: ev.end,
        message: `Overlaps team meeting "${ev.title}" (${ev.start}–${ev.end}).`
      })
      continue
    }

    // Same-task session overlap (always forbidden!)
    if (candTaskId && evTaskId && candTaskId === evTaskId) {
      hasSameTaskOverlap = true
      hasMemberOverlap = true
      conflicts.push({
        type: 'same_task_overlap',
        severity: 'error',
        eventId: ev.id,
        taskId: evTaskId,
        title: ev.title,
        date: ev.date,
        start: ev.start,
        end: ev.end,
        message: `Overlaps another work session of "${ev.title}" (${ev.start}–${ev.end}).`
      })
      continue
    }

    // Resolve the existing event's member owner
    const evTask = evTaskId ? tasks.find((t) => String(t.id) === evTaskId) : (isLinkedTaskEvent(ev) ? findTaskForEvent(ev, tasks) : null)
    const evMemberRef = evTask
      ? { assigneeId: evTask.assigneeId || '', owner: evTask.owner || '' }
      : { assigneeId: ev.assigneeId || ev.createdById || '', owner: ev.owner || extractAiNoteOwner(ev.note) || ev.createdBy || '' }

    // Allow different team members to work simultaneously!
    if (candOwnerName && memberIdentityMatches(candMemberRef, evMemberRef, members)) {
      hasMemberOverlap = true
      conflicts.push({
        type: ev.kind === 'personal' ? 'personal_event' : 'member_task_overlap',
        severity: 'error',
        eventId: ev.id,
        taskId: evTask ? String(evTask.id) : '',
        title: ev.title,
        date: ev.date,
        start: ev.start,
        end: ev.end,
        message: `${candOwnerName} already has "${ev.title}" scheduled (${ev.start}–${ev.end}).`
      })
    }
  }

  // 3. Check confirmed busy availability blocks for this member
  if (candOwnerName && Array.isArray(availabilityRows) && availabilityRows.length) {
    for (const row of availabilityRows) {
      if (!row || row.kind !== 'busy' || row.date !== candidate.date) continue
      const rowMemberRef = { assigneeId: row.user_id || row.userId || '', owner: row.userName || row.owner || '' }
      if (!memberIdentityMatches(candMemberRef, rowMemberRef, members)) continue
      const bStart = parseSlotMinutes(row.start || row.start_time)
      const bEnd = parseSlotMinutes(row.end || row.end_time)
      if (!intervalsOverlap(candStart, candEnd, bStart, bEnd)) continue
      hasAvailabilityConflict = true
      conflicts.push({
        type: 'availability_busy',
        severity: 'error',
        date: row.date,
        start: row.start || row.start_time,
        end: row.end || row.end_time,
        title: row.note || 'Busy',
        message: `${candOwnerName} is marked busy (${row.start || row.start_time}–${row.end || row.end_time}${row.note ? ` · ${row.note}` : ''}).`
      })
    }
  }

  return {
    hasConflict: conflicts.length > 0,
    conflicts,
    hasSameTaskOverlap,
    hasMemberOverlap,
    hasAvailabilityConflict,
    pastDeadline
  }
}

/**
 * Reconciles proposed AI work sessions against existing persisted project events.
 * - Preserves completed/past sessions, manually edited sessions, unrelated tasks,
 *   personal events, and team meetings.
 * - Identifies exact future sessions that would be replaced vs unchanged vs added.
 * - Deterministically drops/flags any conflicting proposed sessions before saving.
 */
export function computePlannedCompletionFromSessions(sessions = [], { officialDeadline = '', fallbackTargetDate = '' } = {}) {
  const validDates = (Array.isArray(sessions) ? sessions : [])
    .map((s) => String(s?.date || '').trim())
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort()

  const latestSessionDate = validDates.length ? validDates[validDates.length - 1] : ''
  const cleanDeadline = /^\d{4}-\d{2}-\d{2}$/.test(String(officialDeadline || '').trim())
    ? String(officialDeadline).trim()
    : ''
  const cleanFallback = /^\d{4}-\d{2}-\d{2}$/.test(String(fallbackTargetDate || '').trim())
    ? String(fallbackTargetDate).trim()
    : ''

  const plannedCompletionDate = latestSessionDate
    || (cleanFallback && cleanDeadline && cleanFallback > cleanDeadline ? cleanDeadline : cleanFallback)
    || cleanDeadline
    || ''

  const sessionsAfterDeadline = cleanDeadline
    ? (Array.isArray(sessions) ? sessions : []).filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s?.date || '')) && s.date > cleanDeadline)
    : []

  const exceedsOfficialDeadline = Boolean(cleanDeadline && plannedCompletionDate && plannedCompletionDate > cleanDeadline)

  return {
    plannedCompletionDate,
    latestSessionDate,
    exceedsOfficialDeadline,
    sessionsAfterDeadline
  }
}

export function reconcileProposedSessions({
  existingEvents = [],
  proposedSessions = [],
  targetTaskIds = [],
  tasks = [],
  members = [],
  availabilityRows = [],
  today = '',
  preserveManualEdits = true,
  allowPastDeadline = false,
  enforceEffortCap = false
} = {}) {
  const targetSet = new Set(targetTaskIds.map(String))
  const taskById = new Map((Array.isArray(tasks) ? tasks : []).map((t) => [String(t.id), t]))
  const slotKey = (e) => `${String(e.sourceTaskId || '')}|${e.date}|${e.start}|${e.end}`
  const proposedKeys = new Set(proposedSessions.map(slotKey))

  const preserved = []
  const unchanged = []
  const toReplace = []

  for (const ev of existingEvents) {
    const resolvedTask = findTaskForEvent(ev, tasks)
    const evTaskId = String(ev.sourceTaskId || resolvedTask?.id || '').trim()
    const isTargetTask = evTaskId && targetSet.has(evTaskId)
    if (!isTargetTask || !isLinkedTaskEvent(ev)) {
      preserved.push(ev)
      continue
    }
    const isPast = Boolean(today && ev.date && ev.date < today)
    const isManual = preserveManualEdits && hasManualSessionEdits(ev)
    if (isPast || isManual) {
      preserved.push(ev)
      continue
    }
    if (proposedKeys.has(slotKey(ev))) {
      unchanged.push(ev)
      continue
    }
    toReplace.push(ev)
  }

  const unchangedKeys = new Set(unchanged.map(slotKey))
  const acceptedEvents = [...preserved, ...unchanged]
  const toAdd = []
  const rejectedConflicts = []

  // Track already-accepted sessions per task so AI proposals never over-allocate
  // beyond a task's estimated effort unless enforceEffortCap is explicitly false.
  const acceptedByTask = new Map()
  for (const ev of acceptedEvents) {
    if (!isLinkedTaskEvent(ev)) continue
    const tid = String(ev.sourceTaskId || findTaskForEvent(ev, tasks)?.id || '').trim()
    if (!tid) continue
    if (!acceptedByTask.has(tid)) acceptedByTask.set(tid, [])
    acceptedByTask.get(tid).push(ev)
  }

  for (const prop of proposedSessions) {
    const key = slotKey(prop)
    if (unchangedKeys.has(key)) continue
    const propTaskId = String(prop.sourceTaskId || prop.taskId || '').trim()
    const propTask = propTaskId ? taskById.get(propTaskId) : null
    const officialDeadline = prop.officialDeadline || propTask?.due || ''
    const check = detectMemberScheduleConflicts({
      candidate: {
        ...prop,
        ...(officialDeadline ? { officialDeadline } : {})
      },
      projectEvents: [...acceptedEvents, ...toAdd],
      tasks,
      members,
      availabilityRows
    })
    const blockingConflicts = check.conflicts.filter((c) =>
      c.severity === 'error' || (!allowPastDeadline && c.type === 'past_deadline')
    )
    if (blockingConflicts.length) {
      rejectedConflicts.push({ session: prop, conflicts: blockingConflicts })
      continue
    }

    if (enforceEffortCap && propTask) {
      const estHours = parseTaskEstimatedHoursStrict(propTask)
      if (estHours !== null && estHours > 0) {
        const capMins = Math.round(estHours * 60)
        const existingForTask = acceptedByTask.get(propTaskId) || []
        const currentMins = computeNonOverlappingMinutes(existingForTask)
        const propStart = parseSlotMinutes(prop.start)
        const propEnd = parseSlotMinutes(prop.end)
        const propDur = propStart !== null && propEnd !== null && propEnd > propStart ? (propEnd - propStart) : 0
        if (currentMins >= capMins || (propDur > 0 && currentMins + propDur > capMins + 15)) {
          rejectedConflicts.push({
            session: prop,
            conflicts: [{
              type: 'exceeds_effort_estimate',
              severity: 'warning',
              taskId: propTaskId,
              title: prop.title || propTask.title,
              date: prop.date,
              start: prop.start,
              end: prop.end,
              message: `Skipped extra session (${prop.date} ${prop.start}–${prop.end}): "${propTask.title}" already has ${round1(currentMins / 60)}h scheduled of ${estHours}h estimated.`
            }]
          })
          continue
        }
      }
    }

    toAdd.push(prop)
    if (propTaskId) {
      if (!acceptedByTask.has(propTaskId)) acceptedByTask.set(propTaskId, [])
      acceptedByTask.get(propTaskId).push(prop)
    }
  }

  return {
    preserved,
    unchanged,
    toReplace,
    toAdd,
    rejectedConflicts,
    requiresConfirmation: toReplace.length > 0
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
