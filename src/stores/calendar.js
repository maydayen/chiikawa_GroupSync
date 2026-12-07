import { eventInstants, preferredTimeZone } from '../utils/dateTime.js'
import { persistCalendarEvent } from '../services/calendarPersistence.js'
import { demoDay } from './demoDates.js'
import { defineStore } from 'pinia'
import { supabase, isDemoMode, writeWithColumnFallback } from '../services/supabase.js'
import { eventToDb, eventFromDb } from './supabaseMaps.js'
import { planTaskEvents } from './planner.js'
import {
  parseTaskIdFromEventId,
  isTaskWorkBlockNote,
  syncTaskNoteAssignee,
  findEventsForTask,
  normalizeTitleKey
} from '../utils/taskCalendarSync.js'

const TASK_LINKS_KEY = 'synkita:task-event-links'
const EVENT_COLORS_KEY = 'synkita:event-colors'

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
   {id:'review',project:'campus',title:'Design review',date:demoDay(2),start:'14:00',end:'15:00',kind:'team',location:'Studio 4',note:'Review the presentation with the team.'},
   {id:'milestone',project:'campus',title:'First draft milestone',date:demoDay(7),start:'11:00',end:'11:30',kind:'deadline',location:'',note:'Share a draft for team feedback.'}
  ] : [],
  taskEventLinks: readStorageJson(TASK_LINKS_KEY),
  localEventColors: readStorageJson(EVENT_COLORS_KEY)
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
    const loaded=(data || []).map((row)=>{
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
        initials: prev.initials,
        memberColor: prev.memberColor,
        attendees: prev.attendees,
        attendeeResponses: prev.attendeeResponses,
        status: prev.status,
        meetingId: prev.meetingId
      }
    })
    // Deduplicate true duplicate AI/task blocks (same task + slot or identical fingerprint)
    // without dropping valid teammate-created blocks missing from localStorage.
    const seen = new Set()
    const stale = []
    const kept = []
    for (const e of loaded) {
      if (e.sourceTaskId || this.isAiBlockEvent(e)) {
        const dupKey = e.sourceTaskId
          ? `task:${e.sourceTaskId}|${e.date}|${e.start}|${e.end}`
          : `fp:${e.date}|${e.start}|${e.end}|${normalizeTitleKey(e.title)}`
        if (seen.has(dupKey)) {
          stale.push(e)
          continue
        }
        seen.add(dupKey)
      }
      kept.push(e)
    }
    this.events = kept
    if (Object.keys(discoveredLinks).length) {
      this.linkProjectEvents(projectId, discoveredLinks)
    }
    if (stale.length && !isDemoMode) {
      for (const e of stale) {
        if (isUuid(String(e.id || ''))) supabase.from('calendar_events').delete().eq('id', e.id)
      }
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
      const taskSeqKey = linkedTaskId ? `task:${projectId}:${linkedTaskId}` : ''
      const eventSeqKey = `event:${projectId}:${mapped.id}`
      if ((taskSeqKey && _pendingEventKeys.has(taskSeqKey)) || _pendingEventKeys.has(eventSeqKey)) {
        return { handled: true, skippedPending: true, sourceTaskId: linkedTaskId }
      }

      const merged = {
        ...mapped,
        kind: linkedTaskId ? 'team-tasks' : mapped.kind,
        color: mapped.color || this.localEventColors?.[mapped.id] || prev.color || '',
        ...(linkedTaskId ? { sourceTaskId: String(linkedTaskId) } : {}),
        ...(prev.owner ? { owner: prev.owner } : {}),
        ...(prev.assigneeId ? { assigneeId: prev.assigneeId } : {}),
        ...(prev.initials ? { initials: prev.initials } : {}),
        ...(prev.memberColor ? { memberColor: prev.memberColor } : {}),
        ...(prev.attendees ? { attendees: prev.attendees } : {}),
        ...(prev.attendeeResponses ? { attendeeResponses: prev.attendeeResponses } : {}),
        ...(prev.status ? { status: prev.status } : {}),
        ...(prev.meetingId ? { meetingId: prev.meetingId } : {})
      }

      // Replace matching DB id (and any stale local/placeholder block for the same linked task)
      const nextEvents = this.events.filter((e) => {
        if (e.id === merged.id) return false
        if (linkedTaskId && String(e.sourceTaskId || '') === String(linkedTaskId) && !isUuid(String(e.id || ''))) {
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
  async syncTaskMetadata(projectId, task, { ownerName, assigneeId, title, date, start, end } = {}) {
    if (!projectId || !task?.id) return []
    const linkedId = this.getLinkedEventId(projectId, task.id)
    const linkedEvents = findEventsForTask(task, this.events, projectId, linkedId)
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
    const linkedId = sourceTaskId ? this.getLinkedEventId(event.project, sourceTaskId) : null
    const targetId = linkedId || (taskIdFromPrefix ? null : event.id)
    const normalizedKind = sourceTaskId ? 'team-tasks' : event.kind
    const normalizedNote = sourceTaskId && event?.owner
      ? syncTaskNoteAssignee(event.note || '', event.owner)
      : (event.note || '')
    const working = {
      ...event,
      id: targetId,
      kind: normalizedKind,
      note: normalizedNote,
      timeZone: event.timeZone || preferredTimeZone(),
      ...(sourceTaskId ? { sourceTaskId } : {})
    }
    delete working.derivedFromTaskId
    const previous = this.events.find(e=>e.id===targetId)
    if(previous && previous.date!==working.date && (!working.endDate || working.endDate===previous.date))working.endDate=working.date
    Object.assign(working,eventInstants(working))
    if(working.endsAt<=working.startsAt)throw new Error('End time must be after start time.')

    const existingIdx = working.id ? this.events.findIndex((e) => e.id === working.id) : -1
    const tempId = existingIdx >= 0 ? this.events[existingIdx].id : (working.id || `local-${crypto.randomUUID()}`)
    const optimistic = { ...working, id: tempId }
    if (existingIdx >= 0) {
      this.events[existingIdx] = optimistic
    } else {
      this.events.push(optimistic)
    }
    this.setLocalColor(tempId, working.color || '')
    if (sourceTaskId) this.linkTaskEvent(working.project, sourceTaskId, tempId)

    if (isDemoMode) return this.events.find((e) => e.id === tempId) || optimistic

    const seqKey = sourceTaskId
      ? `task:${working.project}:${sourceTaskId}`
      : `event:${working.project}:${tempId}`
    const seq = (_eventSaveSeq.get(seqKey) || 0) + 1
    _eventSaveSeq.set(seqKey, seq)
    _pendingEventKeys.add(seqKey)

    try {
      const dbPayload = eventToDb(working)
      const data = await persistCalendarEvent(supabase,working.project,isUuid(String(working.id||''))?working.id:null,dbPayload)
      const isLatest = _eventSaveSeq.get(seqKey) === seq
      if (isLatest) _pendingEventKeys.delete(seqKey)
      if(data) {
        const mapped = eventFromDb(data)
        const merged = {
          ...mapped,
          kind: sourceTaskId ? 'team-tasks' : mapped.kind,
          color: mapped.color || working.color || '',
          ...(sourceTaskId ? { sourceTaskId } : {}),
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
          return this.events.find((e) => e.id === merged.id || (sourceTaskId && e.sourceTaskId === sourceTaskId)) || merged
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
        if(sourceTaskId) {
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
    // Idempotent re-planning: an existing AI block for the same project with
    // the same date+start+end+title is the SAME intended work block. Repeated
    // schedule generation must not accumulate duplicate rows in Supabase.
    // AI blocks are recognized by id prefix OR note marker, since DB round-trips
    // replace the local 'ai-task-' ids with real uuids (the "Recommended by AI"/
    // "[AI]" note text survives, but the bracket prefix may not — accept both).
    // In append mode (topping up newly added tasks) existing blocks are kept.
    const fingerprint = (e) => `${e.date}|${e.start}|${e.end}|${String(e.title||'').trim().toLowerCase()}`
    const isAiBlock = (e) => {
      const n = String(e.note || '')
      return String(e.id).startsWith('ai-task-') || n.startsWith('[AI]') || n.includes('Recommended by AI') || n.includes('AI-allocated')
    }
    const existingAi = this.events.filter(e => e.project === planned.project && isAiBlock(e))
    const keepExisting = (e) => (e.project !== planned.project) || !isAiBlock(e)
    const incomingKeys = new Set(planned.events.map(fingerprint))
    const staleAi = append ? [] : existingAi.filter(e => !incomingKeys.has(fingerprint(e)))
    this.events = append
      ? [...this.events, ...planned.events]
      : [...this.events.filter(keepExisting), ...planned.events]
    // Persist task->event links so Task Progress can resolve the AI time period
    // even after the blocks get real DB ids (the sourceTaskId marker is lost there)
    const prevLinks = this.taskEventLinks?.[planned.project] || {}
    const nextLinks = { ...prevLinks }
    for (const e of planned.events) {
      if (e.sourceTaskId) nextLinks[String(e.sourceTaskId)] = e.id
    }
    this.linkProjectEvents(planned.project, nextLinks)

    if(isDemoMode)return

    // Delete stale AI blocks in the DB that the new plan no longer contains
    // (their fingerprint no longer matches any incoming event).
    const staleIds = staleAi
      .map(e => String(e.id))
      .filter(id => isUuid(id.replace(/^ai-task-/, '')) || isUuid(id))
    if (staleIds.length) {
      await supabase.from('calendar_events').delete().in('id', staleIds)
    }

    // Skip events whose fingerprint already exists on a REAL (non-placeholder)
    // DB row — those are the same intended block saved earlier; re-inserting
    // would duplicate them.
    const realRows = this.events.filter(e =>
      e.project === planned.project &&
      !String(e.id).startsWith('ai-task-') &&
      !String(e.id).startsWith('local-')
    )
    const realKeys = new Set(realRows.map(fingerprint))
    const freshEvents = planned.events.filter(e => !realKeys.has(fingerprint(e)))

    const rows=freshEvents.map(e=>({project_id:planned.project,...eventToDb({ ...e, kind: e.sourceTaskId ? 'team-tasks' : e.kind })}))
    if(rows.length){
      // Strip any columns missing from the live schema (e.g. end_date before
      // migration-date-time.sql is applied) so bulk AI-block inserts still land.
      const result=await writeWithColumnFallback(
        (payload)=>supabase.from('calendar_events').insert(payload).select('*'),
        rows,
        6,
        'calendar_events'
      )
      const data=result.data
      if(data){
        // Replace the local placeholder ids with the database ids so later
        // edits and deletes target real rows.
        const saved=data.map((row, idx) => {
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
        this.events=this.events.filter(e=>!String(e.id).startsWith('ai-task-')||e.project!==planned.project)
        this.events=[...this.events,...saved]
        // Re-point the stored links from placeholder ids to the saved DB ids
        const remapped = { ...nextLinks }
        const localBlocks = freshEvents
        for (const [tid, oldId] of Object.entries(nextLinks)) {
          const idx = localBlocks.findIndex(b => b.id === oldId)
          if (idx >= 0 && saved[idx]) remapped[tid] = saved[idx].id
        }
        for (const s of saved) {
          if (s.sourceTaskId) remapped[String(s.sourceTaskId)] = s.id
        }
        this.linkProjectEvents(planned.project, remapped)
      }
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
    _eventSaveSeq.clear()
    _pendingEventKeys.clear()
  }
 }
})
