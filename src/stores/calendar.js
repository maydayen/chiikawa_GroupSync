import { eventInstants, preferredTimeZone } from '../utils/dateTime.js'
import { persistCalendarEvent } from '../services/calendarPersistence.js'
import { demoDay } from './demoDates.js'
import { defineStore } from 'pinia'
import { supabase, isDemoMode, writeWithColumnFallback } from '../services/supabase.js'
import { eventToDb, eventFromDb } from './supabaseMaps.js'
import { planTaskEvents } from './planner.js'

const TASK_LINKS_KEY = 'synkita:task-event-links'
const EVENT_COLORS_KEY = 'synkita:event-colors'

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
    const eid = this.taskEventLinks?.[projectId]?.[String(taskId)]
    if (!eid) return null
    return this.events.some((e) => e.project === projectId && e.id === eid) ? eid : null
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
    const n = String(e?.note || '')
    return String(e?.id || '').startsWith('ai-task-') || n.startsWith('[AI]') || n.includes('Recommended by AI')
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
    const loaded=(data || []).map((row)=>{
      const mapped = eventFromDb(row)
      const prev = prevById[mapped.id] || {}
      const linkedTaskId = mapped.sourceTaskId || taskIdByEventId[mapped.id] || prev.sourceTaskId
      return {
        ...mapped,
        color: mapped.color || colors[mapped.id] || '',
        sourceTaskId: linkedTaskId,
        owner: mapped.owner || prev.owner || undefined,
        initials: prev.initials,
        memberColor: prev.memberColor,
        attendees: prev.attendees,
        attendeeResponses: prev.attendeeResponses,
        status: prev.status,
        meetingId: prev.meetingId
      }
    })
    // Purge stale/duplicate AI blocks: keep only the block linked to each task
    // (plus unlinked blocks that don't duplicate a linked one by date+time+title).
    const linkedIds = new Set(Object.values(projLinks))
    const seen = new Set()
    const stale = []
    const kept = []
    for (const e of loaded) {
      if (this.isAiBlockEvent(e)) {
        const dupKey = `${e.date}|${e.start}|${e.end}|${String(e.title||'').trim().toLowerCase()}`
        if (linkedIds.size && !linkedIds.has(e.id)) {
          // A newer block exists for the same task — drop this stale one
          stale.push(e)
          continue
        }
        if (seen.has(dupKey)) {
          stale.push(e)
          continue
        }
        seen.add(dupKey)
      }
      kept.push(e)
    }
    this.events = kept
    if (stale.length && !isDemoMode) {
      for (const e of stale) {
        if (isUuid(String(e.id || ''))) supabase.from('calendar_events').delete().eq('id', e.id)
      }
    }
  },
  replaceCachedEvents(events){
    this.events = Array.isArray(events) ? events.map((e) => ({ ...e })) : []
  },
  async save(event){
    const rawId = String(event?.id || '')
    const taskIdFromPrefix = rawId.startsWith('team-task-') ? rawId.slice('team-task-'.length) : ''
    const sourceTaskId = event?.sourceTaskId ? String(event.sourceTaskId) : taskIdFromPrefix
    const linkedId = sourceTaskId ? this.getLinkedEventId(event.project, sourceTaskId) : null
    const targetId = linkedId || (taskIdFromPrefix ? null : event.id)
    const working = { ...event, id: targetId, timeZone:event.timeZone||preferredTimeZone(), ...(sourceTaskId ? { sourceTaskId } : {}) }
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

    try {
      const dbPayload = eventToDb(working)
      const data = await persistCalendarEvent(supabase,working.project,isUuid(String(working.id||''))?working.id:null,dbPayload)
      if(data) {
      const mapped = eventFromDb(data)
      const merged = {
        ...mapped,
        color: mapped.color || working.color || '',
        ...(sourceTaskId ? { sourceTaskId } : {}),
        ...(working.owner ? { owner: working.owner } : {}),
        ...(working.initials ? { initials: working.initials } : {}),
        ...(working.memberColor ? { memberColor: working.memberColor } : {}),
        ...(working.attendees ? { attendees: working.attendees } : {}),
        ...(working.attendeeResponses ? { attendeeResponses: working.attendeeResponses } : {}),
        ...(working.status ? { status: working.status } : {}),
        ...(working.meetingId ? { meetingId: working.meetingId } : {})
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

    const rows=freshEvents.map(e=>({project_id:planned.project,...eventToDb(e)}))
    if(rows.length){
      // Strip any columns missing from the live schema (e.g. end_date before
      // migration-date-time.sql is applied) so bulk AI-block inserts still land.
      const result=await writeWithColumnFallback(
        (payload)=>supabase.from('calendar_events').insert(payload).select('*'),
        rows
      )
      const data=result.data
      if(data){
        // Replace the local placeholder ids with the database ids so later
        // edits and deletes target real rows.
        const saved=data.map(eventFromDb)
        this.events=this.events.filter(e=>!String(e.id).startsWith('ai-task-')||e.project!==planned.project)
        this.events=[...this.events,...saved]
        // Re-point the stored links from placeholder ids to the saved DB ids
        const remapped = { ...nextLinks }
        const localBlocks = planned.events
        for (const [tid, oldId] of Object.entries(nextLinks)) {
          const idx = localBlocks.findIndex(b => b.id === oldId)
          if (idx >= 0 && saved[idx]) remapped[tid] = saved[idx].id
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
  }
 }
})
