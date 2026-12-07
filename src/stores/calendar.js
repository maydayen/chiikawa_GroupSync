import { eventInstants, preferredTimeZone } from '../utils/dateTime.js'
import { persistCalendarEvent } from '../services/calendarPersistence.js'
import { demoDay } from './demoDates.js'
import { defineStore } from 'pinia'
import { supabase, isDemoMode, writeWithColumnFallback } from '../services/supabase.js'
import { useAuthStore } from './auth.js'
import { eventToDb, eventFromDb } from './supabaseMaps.js'
import { planTaskEvents } from './planner.js'
import {
  parseTaskIdFromEventId,
  isTaskWorkBlockNote,
  syncTaskNoteAssignee,
  findEventsForTask,
  normalizeTitleKey,
  areCalendarEventsEquivalent,
  detectDuplicateTaskEvents,
  buildSafeDuplicateCleanupPlan
} from '../utils/taskCalendarSync.js'

const TASK_LINKS_KEY = 'synkita:task-event-links'
const EVENT_COLORS_KEY = 'synkita:event-colors'
const MEMBER_COLORS_KEY = 'synkita:member-colors'

// Per-event/per-task mutation sequence guards prevent an older slow DB write or
// stale realtime echo from overwriting a newer rapid user edit.
const _eventSaveSeq = new Map()
const _pendingEventKeys = new Set()

function readStorageJson(key) {
  if (typeof window === 'undefined' || !window.localStorage) return {}
  try {
    const raw = window.localStorage.getItem(key)
    const parsed = raw ? JSON.parse(raw) : {}
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeStorageJson(key, value) {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Ignore storage quota issues
  }
}

function isMissingColorColumnError(err) {
  if (!err) return false
  const msg = String(err.message || err.details || err.hint || '')
  return /color/i.test(msg) && /column|schema cache|does not exist/i.test(msg)
}

function isUuid(val) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val || ''))
}

export const useCalendarStore=defineStore('calendar',{
 state:()=>({
  events: isDemoMode ? [
   {id:'kickoff',project:'campus',title:'Weekly team check-in',date:demoDay(1),start:'09:00',end:'10:00',kind:'team',location:'Library · Room 2',note:'Share progress and decide the next step.'},
   {id:'focus',project:'campus',title:'Research & writing',date:demoDay(1),start:'10:30',end:'12:00',kind:'personal',location:'',note:'A quiet block to bring the report together.'},
   {id:'review',project:'campus',title:'Design review',date:demoDay(2),start:'14:00',end:'15:00',kind:'team',location:'Studio 4',note:'Review the presentation with the team.'}
  ] : [],
  taskEventLinks: readStorageJson(TASK_LINKS_KEY),
  localEventColors: readStorageJson(EVENT_COLORS_KEY),
  localMemberColors: readStorageJson(MEMBER_COLORS_KEY),
  duplicateReportByProject: {}
 }),
 actions:{
  getLinkedEventId(projectId, taskId) {
    const tid = String(taskId || '')
    if (!projectId || !tid) return null
    const eid = this.taskEventLinks?.[projectId]?.[tid]
    if (eid && this.events.some((e) => e.project === projectId && e.id === eid)) return eid
    const bySource = this.events.find((e) => e.project === projectId && String(e.sourceTaskId || '') === tid)
    return bySource ? bySource.id : null
  },
  getLinkedEventIds(projectId, taskId) {
    const tid = String(taskId || '')
    if (!projectId || !tid) return []
    const ids = new Set()
    for (const e of this.events) {
      if (e.project === projectId && String(e.sourceTaskId || '') === tid) ids.add(e.id)
    }
    const stored = this.taskEventLinks?.[projectId]?.[tid]
    if (stored && this.events.some((e) => e.project === projectId && e.id === stored)) ids.add(stored)
    return [...ids]
  },
  inspectProjectDuplicates(projectId, tasks = []) {
    const report = detectDuplicateTaskEvents(this.events, tasks, projectId)
    this.duplicateReportByProject = { ...this.duplicateReportByProject, [projectId]: report }
    return { report, cleanupPlan: buildSafeDuplicateCleanupPlan(report) }
  },
  hasLinkedTaskEvent(projectId, taskId) {
    return Boolean(this.getLinkedEventId(projectId, taskId))
  },
  linkTaskEvent(projectId, taskId, eventId) {
    if (!projectId || !taskId || !eventId) return
    const next = { ...(this.taskEventLinks || {}) }
    next[projectId] = { ...(next[projectId] || {}), [String(taskId)]: eventId }
    this.taskEventLinks = next
    writeStorageJson(TASK_LINKS_KEY, next)
    const target = this.events.find((e) => e.id === eventId)
    if (target) target.sourceTaskId = String(taskId)
  },
  setLocalColor(eventId, color) {
    if (!eventId) return
    const next = { ...(this.localEventColors || {}) }
    if (color) next[eventId] = color
    else delete next[eventId]
    this.localEventColors = next
    writeStorageJson(EVENT_COLORS_KEY, next)
  },
  getMemberColor(projectId, member) {
    if (!projectId || !member) return ''
    const map = this.localMemberColors || {}
    const keys = []
    if (typeof member === 'string') {
      keys.push(member)
    } else {
      if (member.id) keys.push(String(member.id))
      if (member.email) keys.push(String(member.email))
      if (member.name) keys.push(String(member.name))
    }
    for (const raw of keys) {
      const k = `${projectId}:${raw.trim().toLowerCase()}`
      if (map[k]) return map[k]
    }
    return ''
  },
  setMemberColor(projectId, member, color) {
    if (!projectId || !member) return
    const next = { ...(this.localMemberColors || {}) }
    const idKey = typeof member === 'object' && member.id ? String(member.id).trim().toLowerCase() : ''
    const emailKey = typeof member === 'object' && member.email ? String(member.email).trim().toLowerCase() : ''
    const nameKey = (typeof member === 'string' ? member : String(member.name || '')).trim().toLowerCase()
    const keys = [idKey, emailKey, nameKey].filter(Boolean)
    for (const raw of keys) {
      const k = `${projectId}:${raw}`
      if (color) next[k] = color
      else delete next[k]
    }
    this.localMemberColors = next
    writeStorageJson(MEMBER_COLORS_KEY, next)
    // Apply immediately to all existing task blocks belonging to this member in the project
    const nextEventColors = { ...(this.localEventColors || {}) }
    let touchedEventColors = false
    for (const ev of this.events) {
      if (ev.project !== projectId || ev.kind !== 'team-tasks') continue
      const evAid = String(ev.assigneeId || '').trim().toLowerCase()
      const evOwner = String(ev.owner || '').trim().toLowerCase()
      const matches = (idKey && evAid === idKey) || (nameKey && evOwner === nameKey)
      if (!matches) continue
      ev.color = color || ''
      if (ev.id) {
        if (color) nextEventColors[ev.id] = color
        else delete nextEventColors[ev.id]
        touchedEventColors = true
      }
    }
    if (touchedEventColors) {
      this.localEventColors = nextEventColors
      writeStorageJson(EVENT_COLORS_KEY, nextEventColors)
    }
  },
  isAiBlockEvent(e){
    return String(e?.id || '').startsWith('ai-task-') || isTaskWorkBlockNote(e?.note)
  },
  async loadFor(projectId){
    if(isDemoMode)return
    const{data,error}=await supabase.from('calendar_events').select('*').eq('project_id',projectId).order('date')
    if(error)return
    this.hydrateFromRows(projectId, data || [])
  },
  hydrateFromRows(projectId, data){
    const prevById = Object.fromEntries(this.events.map((e) => [e.id, e]))
    const projLinks = this.taskEventLinks?.[projectId] || {}
    const taskIdByEventId = Object.fromEntries(Object.entries(projLinks).map(([tid, eid]) => [eid, tid]))
    const colors = this.localEventColors || {}
    const discoveredLinks = {}
    // Drop rows belonging to another project before they can ever enter the
    // store (defense-in-depth against cross-project flooding).
    const scopedRows=(data || []).filter((row)=>!row.project_id || row.project_id===projectId)
    const loaded=(scopedRows).map((row)=>{
      const mapped = eventFromDb(row)
      const prev = prevById[mapped.id] || {}
      const linkedTaskId = mapped.sourceTaskId || taskIdByEventId[mapped.id] || prev.sourceTaskId || ''
      if (linkedTaskId) discoveredLinks[String(linkedTaskId)] = mapped.id
      return {
        ...mapped,
        kind: linkedTaskId ? 'team-tasks' : mapped.kind,
        color: mapped.color || colors[mapped.id] || '',
        ...(linkedTaskId ? { sourceTaskId: String(linkedTaskId) } : {}),
        owner: mapped.owner || prev.owner || undefined,
        assigneeId: mapped.assigneeId || prev.assigneeId || undefined,
        createdById: mapped.createdById || prev.createdById || undefined,
        createdBy: mapped.createdBy || prev.createdBy || undefined,
        initials: prev.initials,
        memberColor: prev.memberColor,
        attendees: prev.attendees,
        attendeeResponses: prev.attendeeResponses,
        status: prev.status,
        meetingId: prev.meetingId
      }
    })
    // Analyse exact-slot duplicates safely without auto-deleting shared DB records.
    // Legitimate multiple work sessions (same task, different dates/times) are all preserved.
    const report = detectDuplicateTaskEvents(loaded, [], projectId)
    this.duplicateReportByProject = { ...this.duplicateReportByProject, [projectId]: report }
    // Keep unrelated projects' events untouched; replace only this project's rows.
    const otherProjects = this.events.filter((e) => e.project !== projectId)
    this.events = [...otherProjects, ...report.canonicalEvents]
    if (Object.keys(discoveredLinks).length) {
      this.linkProjectEvents(projectId, discoveredLinks)
    }
  },
  applyRealtimeEvent(projectId, payload) {
    if (!projectId || !payload?.eventType) return { handled: false }
    const type = payload.eventType
    if (type === 'DELETE') {
      const deletedId = payload.old?.id
      if (!deletedId) return { handled: false }
      const existing = this.events.find((e) => e.id === deletedId)
      if (!existing) return { handled: true, deletedId }
      if (existing.project && existing.project !== projectId) return { handled: true }
      this.events = this.events.filter((e) => e.id !== deletedId)
      this.setLocalColor(deletedId, '')
      if (existing.sourceTaskId && this.taskEventLinks?.[projectId]?.[String(existing.sourceTaskId)] === deletedId) {
        const next = { ...(this.taskEventLinks || {}) }
        const copy = { ...(next[projectId] || {}) }
        delete copy[String(existing.sourceTaskId)]
        next[projectId] = copy
        this.taskEventLinks = next
        writeStorageJson(TASK_LINKS_KEY, next)
      }
      return { handled: true, deletedId, sourceTaskId: existing.sourceTaskId || '' }
    }

    if ((type === 'INSERT' || type === 'UPDATE') && payload.new) {
      const row = payload.new
      if (row.project_id && row.project_id !== projectId) return { handled: true }
      const mapped = eventFromDb(row)
      const projLinks = this.taskEventLinks?.[projectId] || {}
      const taskIdByEventId = Object.fromEntries(Object.entries(projLinks).map(([tid, eid]) => [eid, tid]))
      const prev = this.events.find((e) => e.id === mapped.id) || {}
      const linkedTaskId = mapped.sourceTaskId || taskIdByEventId[mapped.id] || prev.sourceTaskId || ''

      // Do not let an in-flight local mutation's older echo clobber newer optimistic local edits.
      const taskInsertSeqKey = linkedTaskId ? `task-new:${projectId}:${linkedTaskId}` : ''
      const eventSeqKey = `event:${projectId}:${mapped.id}`
      if ((taskInsertSeqKey && _pendingEventKeys.has(taskInsertSeqKey)) || _pendingEventKeys.has(eventSeqKey)) {
        return { handled: true, skippedPending: true, sourceTaskId: linkedTaskId }
      }

      const merged = {
        ...mapped,
        kind: linkedTaskId ? 'team-tasks' : mapped.kind,
        color: mapped.color || this.localEventColors?.[mapped.id] || prev.color || '',
        ...(linkedTaskId ? { sourceTaskId: String(linkedTaskId) } : {}),
        ...(mapped.createdById || prev.createdById ? { createdById: mapped.createdById || prev.createdById } : {}),
        ...(prev.createdBy ? { createdBy: prev.createdBy } : {}),
        ...(prev.owner ? { owner: prev.owner } : {}),
        ...(prev.assigneeId ? { assigneeId: prev.assigneeId } : {}),
        ...(prev.initials ? { initials: prev.initials } : {}),
        ...(prev.memberColor ? { memberColor: prev.memberColor } : {}),
        ...(prev.attendees ? { attendees: prev.attendees } : {}),
        ...(prev.attendeeResponses ? { attendeeResponses: prev.attendeeResponses } : {}),
        ...(prev.status ? { status: prev.status } : {}),
        ...(prev.meetingId ? { meetingId: prev.meetingId } : {})
      }

      // Merge strictly by stable event ID. Only clear a local non-UUID placeholder that
      // corresponds to this exact task+slot (preserving legitimate sibling sessions!).
      const nextEvents = this.events.filter((e) => {
        if (e.id === merged.id) return false
        if (
          linkedTaskId &&
          String(e.sourceTaskId || '') === String(linkedTaskId) &&
          !isUuid(String(e.id || '')) &&
          e.date === merged.date &&
          e.start === merged.start &&
          e.end === merged.end
        ) {
          return false
        }
        return true
      })
      nextEvents.push(merged)
      this.events = nextEvents
      if (linkedTaskId) this.linkTaskEvent(projectId, linkedTaskId, merged.id)
      return { handled: true, event: merged, sourceTaskId: linkedTaskId }
    }
    return { handled: false }
  },
  async syncTaskMetadata(projectId, task, { ownerName, assigneeId, title, date, start, end, allTasks = null } = {}) {
    if (!projectId || !task?.id) return []
    const linkedId = this.getLinkedEventId(projectId, task.id)
    const linkedEvents = findEventsForTask(task, this.events, projectId, linkedId, allTasks)
    if (!linkedEvents.length) return []
    const nextOwner = ownerName !== undefined ? ownerName : (task.owner || 'Unassigned')
    const nextAssigneeId = assigneeId !== undefined ? assigneeId : (task.assigneeId || '')
    const nextTitle = title !== undefined ? title : task.title
    const updates = linkedEvents.map((ev) => {
      const nextNote = syncTaskNoteAssignee(ev.note || '', nextOwner)
      const patched = {
        ...ev,
        project: ev.project || projectId,
        kind: 'team-tasks',
        sourceTaskId: String(task.id),
        title: nextTitle || ev.title,
        owner: nextOwner,
        assigneeId: nextAssigneeId,
        note: nextNote,
        ...(date ? { date } : {}),
        ...(start ? { start } : {}),
        ...(end ? { end } : {})
      }
      return this.save(patched)
    })
    return Promise.all(updates)
  },
  replaceCachedEvents(events){
    this.events = Array.isArray(events) ? events.map((e) => ({ ...e })) : []
  },
  async save(event){
    const rawId = String(event?.id || '')
    const taskIdFromPrefix = parseTaskIdFromEventId(rawId)
    const sourceTaskId = String(event?.sourceTaskId || event?.derivedFromTaskId || taskIdFromPrefix || '').trim()
    const hasExplicitSessionId = Boolean(
      rawId &&
      !taskIdFromPrefix &&
      (isUuid(rawId) || this.events.some((e) => e.id === rawId))
    )
    // Multi-session safe targeting:
    // - If saving an existing specific session ID, ALWAYS update that exact session.
    // - Only fall back to single linkedId when creating/saving via synthetic prefix or empty ID.
    const linkedId = (!hasExplicitSessionId && sourceTaskId)
      ? this.getLinkedEventId(event.project, sourceTaskId)
      : null
    const targetId = hasExplicitSessionId
      ? rawId
      : (linkedId || (taskIdFromPrefix ? null : event.id))
    const normalizedKind = sourceTaskId ? 'team-tasks' : event.kind
    const normalizedNote = sourceTaskId && event?.owner
      ? syncTaskNoteAssignee(event.note || '', event.owner)
      : (event.note || '')
    const previous = this.events.find(e=>e.id===targetId)
    let authUserId = ''
    try { authUserId = useAuthStore().user?.id || '' } catch { authUserId = '' }
    const resolvedCreatedById = previous?.createdById || event.createdById || event.created_by || authUserId || ''
    const working = {
      ...event,
      id: targetId,
      kind: normalizedKind,
      note: normalizedNote,
      timeZone: event.timeZone || preferredTimeZone(),
      ...(resolvedCreatedById ? { createdById: resolvedCreatedById } : {}),
      ...(sourceTaskId ? { sourceTaskId } : {})
    }
    delete working.derivedFromTaskId
    if(previous && previous.date!==working.date && (!working.endDate || working.endDate===previous.date))working.endDate=working.date
    Object.assign(working,eventInstants(working))
    if(working.endsAt<=working.startsAt)throw new Error('End time must be after start time.')

    // Idempotent no-op guard: repeated saves with identical persisted data do not
    // create additional events or emit redundant DB writes.
    if (previous && (isDemoMode || isUuid(String(previous.id || ''))) && areCalendarEventsEquivalent(previous, working)) {
      const updatedInPlace = {
        ...previous,
        ...(working.owner ? { owner: working.owner } : {}),
        ...(working.assigneeId ? { assigneeId: working.assigneeId } : {}),
        ...(working.initials ? { initials: working.initials } : {}),
        ...(working.memberColor ? { memberColor: working.memberColor } : {})
      }
      const idx = this.events.findIndex((e) => e.id === previous.id)
      if (idx >= 0) this.events[idx] = updatedInPlace
      return updatedInPlace
    }

    const existingIdx = working.id ? this.events.findIndex((e) => e.id === working.id) : -1
    const tempId = existingIdx >= 0 ? this.events[existingIdx].id : (working.id || `local-${crypto.randomUUID()}`)
    const optimistic = { ...working, id: tempId }
    if (existingIdx >= 0) {
      this.events[existingIdx] = optimistic
    } else {
      this.events.push(optimistic)
    }
    this.setLocalColor(tempId, working.color || '')
    if (sourceTaskId && (!linkedId || existingIdx < 0)) {
      this.linkTaskEvent(working.project, sourceTaskId, tempId)
    }

    if (isDemoMode) return this.events.find((e) => e.id === tempId) || optimistic

    // Key per concrete session ID so concurrent edits to sibling sessions of the same task never collide.
    const isUpdatingExistingDbRow = isUuid(String(working.id || ''))
    const seqKey = isUpdatingExistingDbRow
      ? `event:${working.project}:${working.id}`
      : (sourceTaskId ? `task-new:${working.project}:${sourceTaskId}` : `event:${working.project}:${tempId}`)
    const seq = (_eventSaveSeq.get(seqKey) || 0) + 1
    _eventSaveSeq.set(seqKey, seq)
    _pendingEventKeys.add(seqKey)

    try {
      const dbPayload = eventToDb(working)
      const data = await persistCalendarEvent(supabase,working.project,isUpdatingExistingDbRow?working.id:null,dbPayload)
      const isLatest = _eventSaveSeq.get(seqKey) === seq
      if (isLatest) _pendingEventKeys.delete(seqKey)
      if(data) {
        const mapped = eventFromDb(data)
        const merged = {
          ...mapped,
          kind: sourceTaskId ? 'team-tasks' : mapped.kind,
          color: mapped.color || working.color || '',
          ...(sourceTaskId ? { sourceTaskId } : {}),
          ...(mapped.createdById || working.createdById ? { createdById: mapped.createdById || working.createdById } : {}),
          ...(working.createdBy ? { createdBy: working.createdBy } : {}),
          ...(working.owner ? { owner: working.owner } : {}),
          ...(working.assigneeId ? { assigneeId: working.assigneeId } : {}),
          ...(working.initials ? { initials: working.initials } : {}),
          ...(working.memberColor ? { memberColor: working.memberColor } : {}),
          ...(working.attendees ? { attendees: working.attendees } : {}),
          ...(working.attendeeResponses ? { attendeeResponses: working.attendeeResponses } : {}),
          ...(working.status ? { status: working.status } : {}),
          ...(working.meetingId ? { meetingId: working.meetingId } : {})
        }
        if (!isLatest) {
          // A newer rapid mutation is already in flight or applied — do not overwrite newer UI state.
          // Only upgrade placeholder ID -> real DB UUID if still pointing at tempId.
          if (tempId !== merged.id) {
            const staleLocal = this.events.find((e) => e.id === tempId)
            if (staleLocal) staleLocal.id = merged.id
            if (sourceTaskId) this.linkTaskEvent(working.project, sourceTaskId, merged.id)
          }
          return this.events.find((e) => e.id === merged.id || e.id === tempId) || merged
        }
        this.setLocalColor(tempId, '')
        this.setLocalColor(merged.id, merged.color || '')
        // Replace optimistic entry and prevent duplicates if realtime already inserted merged.id
        const clean = this.events.filter((e) => e.id !== tempId && e.id !== merged.id)
        clean.push(merged)
        this.events = clean
        if (sourceTaskId) this.linkTaskEvent(working.project, sourceTaskId, merged.id)
        return merged
      }
    } catch(cause) {
      const isLatest = _eventSaveSeq.get(seqKey) === seq
      if (isLatest) {
        _pendingEventKeys.delete(seqKey)
        const index=this.events.findIndex(e=>e.id===tempId)
        if(previous) { if(index>=0)this.events[index]=previous;else this.events.push(previous) }
        else this.events=this.events.filter(e=>e.id!==tempId)
        this.setLocalColor(tempId,previous?.color||'')
        if(sourceTaskId && !hasExplicitSessionId) {
          const links={...(this.taskEventLinks[working.project]||{})}
          if(linkedId)links[sourceTaskId]=linkedId;else delete links[sourceTaskId]
          this.taskEventLinks={...this.taskEventLinks,[working.project]:links}
          writeStorageJson(TASK_LINKS_KEY,this.taskEventLinks)
        }
      }
      throw cause
    }
  },

  async remove(id){
    const existing = this.events.find((e) => e.id === id)
    this.events=this.events.filter(e=>e.id!==id)
    this.setLocalColor(id, '')
    if (existing?.project && existing?.sourceTaskId) {
      const next = { ...(this.taskEventLinks || {}) }
      if (next[existing.project]) {
        const copy = { ...next[existing.project] }
        delete copy[String(existing.sourceTaskId)]
        next[existing.project] = copy
        this.taskEventLinks = next
        writeStorageJson(TASK_LINKS_KEY, next)
      }
    }
    if(isDemoMode)return
    if (isUuid(String(id || ''))) {
      await supabase.from('calendar_events').delete().eq('id',id)
    }
  },
  async addPlannedTaskEvents(planned, { append = false } = {}){
    // Strictly idempotent planned-session insertion:
    // - Inspect existing project events BEFORE mutating store state so existing
    //   DB rows are never re-inserted as duplicates.
    // - Never auto-delete shared DB rows here; preserve existing sessions and
    //   skip any incoming session whose (sourceTaskId, date, start, end) or
    //   exact (date, start, end, title) already exists.
    const projectId = planned?.project
    const incomingRaw = Array.isArray(planned?.events) ? planned.events : []
    if (!projectId || !incomingRaw.length) return

    const slotKey = (e) => e.sourceTaskId
      ? `task:${String(e.sourceTaskId)}|${e.date}|${e.start}|${e.end}`
      : `fp:${e.date}|${e.start}|${e.end}|${normalizeTitleKey(e.title)}`
    const titleSlotKey = (e) => `fp:${e.date}|${e.start}|${e.end}|${normalizeTitleKey(e.title)}`

    const existingProjectEvents = this.events.filter((e) => e.project === projectId)
    const existingKeys = new Set()
    const existingTasksWithSessions = new Set()
    for (const e of existingProjectEvents) {
      existingKeys.add(slotKey(e))
      existingKeys.add(titleSlotKey(e))
      if (e.sourceTaskId) existingTasksWithSessions.add(String(e.sourceTaskId))
    }

    // Deduplicate incoming batch against both existing rows and itself
    const seenIncoming = new Set()
    const freshEvents = []
    for (const raw of incomingRaw) {
      const normalized = {
        ...raw,
        project: projectId,
        kind: raw.sourceTaskId ? 'team-tasks' : (raw.kind || 'team-tasks')
      }
      const sKey = slotKey(normalized)
      const tKey = titleSlotKey(normalized)
      if (existingKeys.has(sKey) || existingKeys.has(tKey)) continue
      if (append && normalized.sourceTaskId && existingTasksWithSessions.has(String(normalized.sourceTaskId))) continue
      if (seenIncoming.has(sKey)) continue
      seenIncoming.add(sKey)
      freshEvents.push(normalized)
    }

    if (!freshEvents.length) return

    this.events = [...this.events, ...freshEvents]
    const prevLinks = this.taskEventLinks?.[projectId] || {}
    const nextLinks = { ...prevLinks }
    for (const e of freshEvents) {
      if (e.sourceTaskId && !nextLinks[String(e.sourceTaskId)]) {
        nextLinks[String(e.sourceTaskId)] = e.id
      }
    }
    this.linkProjectEvents(projectId, nextLinks)

    if (isDemoMode) return

    const rows = freshEvents.map((e) => ({
      project_id: projectId,
      ...eventToDb({ ...e, kind: e.sourceTaskId ? 'team-tasks' : e.kind })
    }))
    const result = await writeWithColumnFallback(
      (payload) => supabase.from('calendar_events').insert(payload).select('*'),
      rows,
      6,
      'calendar_events'
    )
    const data = result.data
    if (data) {
      const placeholderIds = new Set(freshEvents.map((e) => e.id))
      const saved = data.map((row, idx) => {
        const mapped = eventFromDb(row)
        const src = freshEvents[idx]
        const sourceTaskId = mapped.sourceTaskId || src?.sourceTaskId || ''
        return {
          ...mapped,
          ...(sourceTaskId ? { sourceTaskId: String(sourceTaskId), kind: 'team-tasks' } : {}),
          ...(src?.owner ? { owner: src.owner } : {}),
          ...(src?.assigneeId ? { assigneeId: src.assigneeId } : {})
        }
      })
      const savedIds = new Set(saved.map((s) => s.id))
      this.events = [
        ...this.events.filter((e) => !placeholderIds.has(e.id) && !savedIds.has(e.id)),
        ...saved
      ]
      const remapped = { ...nextLinks }
      for (const [tid, oldId] of Object.entries(nextLinks)) {
        const idx = freshEvents.findIndex((b) => b.id === oldId)
        if (idx >= 0 && saved[idx]) remapped[tid] = saved[idx].id
      }
      for (const s of saved) {
        if (s.sourceTaskId) remapped[String(s.sourceTaskId)] = s.id
      }
      this.linkProjectEvents(projectId, remapped)
    }
  },
  linkProjectEvents(projectId, links) {
    const next = { ...(this.taskEventLinks || {}) }
    next[projectId] = { ...(next[projectId] || {}), ...links }
    this.taskEventLinks = next
    writeStorageJson(TASK_LINKS_KEY, next)
    for (const [taskId, eventId] of Object.entries(next[projectId])) {
      const target = this.events.find((e) => e.id === eventId)
      if (target) target.sourceTaskId = String(taskId)
    }
  },
  resetForSession() {
    this.events = []
    this.taskEventLinks = {}
    this.localEventColors = {}
    this.localMemberColors = {}
    this.duplicateReportByProject = {}
    _eventSaveSeq.clear()
    _pendingEventKeys.clear()
  }
 }
})
