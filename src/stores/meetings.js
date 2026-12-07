import { rangeToDb, rangeFromDb, eventInstants, preferredTimeZone, moveEvent } from '../utils/dateTime.js'
import { defineStore } from 'pinia'
import { supabase, isDemoMode, writeWithColumnFallback } from '../services/supabase.js'
import { useAuthStore } from './auth.js'

export const useMeetingsStore = defineStore('meetings', {
  state: () => ({
    meetings: [],
    responses: [],
    pendingMarkers: [],
    loading: false
  }),
  getters: {
    forProject: (s) => (projectId) => s.meetings.filter((m) => m.project === projectId),
    responsesFor: (s) => (meetingId) => s.responses.filter((r) => r.meetingId === meetingId),
    myResponse: (s) => (meetingId, userId) => s.responses.find((r) => r.meetingId === meetingId && r.userId === userId) || null
  },
  actions: {
    async loadFor(projectId) {
      if (isDemoMode) return
      this.loading = true
      try {
        const { data: meetings, error } = await supabase
          .from('meetings')
          .select('*')
          .eq('project_id', projectId)
          .order('date')
        if (error) return
        this.meetings = this.meetings.filter((m) => m.project !== projectId)
        this.meetings.push(...meetings.map(meetingFromDb))
        const { data: responses } = await supabase
          .from('meeting_responses')
          .select('*, meetings!inner(project_id)')
          .eq('meetings.project_id', projectId)
        if (responses) {
          this.responses = this.responses.filter((r) => !meetings.some((m) => m.id === r.meetingId))
          this.responses.push(...responses.map(responseFromDb))
        }
      } finally {
        this.loading = false
      }
    },
    async propose({ project, title, date, start, end, attendees = [], organizerName = '' }) {
      const auth = useAuthStore()
      // Direct scheduling: meetings are created as active 'confirmed' events
      // for the selected members — no proposal/RSVP confirmation step.
      if (isDemoMode) {
        const meeting = {
          id: crypto.randomUUID(),
          project,
          title,
          date,
          start,
          end,
          status: 'confirmed',
          proposedBy: auth.user?.id || 'me',
          attendees: [...attendees],
          createdAt: new Date().toISOString(),
          timeZone: preferredTimeZone(),
          ...eventInstants({date,start,end,timeZone:preferredTimeZone()})
        }
        this.meetings.push(meeting)
        return meeting
      }
      // Strip columns missing from the live schema (e.g. end_date/attendees
      // before their migrations are applied) and retry so meetings still save.
      const result = await writeWithColumnFallback(
        (payload) => supabase
          .from('meetings')
          .insert({ project_id: project, title, ...payload, status: 'confirmed', proposed_by: auth.user?.id })
          .select('*')
          .single(),
        { ...rangeToDb({ date, start, end }), attendees: [...attendees] }
      )
      const data = result.data
      const error = result.error
      if (data) {
        const meeting = meetingFromDb(data)
        this.meetings.push(meeting)
        return meeting
      }
      console.error('Meeting save failed:', error, { project, title, date, organizerName })
      return null
    },
    async respond(meetingId, response) {
      const auth = useAuthStore()
      const userId = auth.user?.id || 'me'
      if (isDemoMode) {
        // In demo the acting user is the 'You' member (responses are keyed by name).
        const demoUserId = this.responses.some((r) => r.meetingId === meetingId && r.userId === 'You') ? 'You' : userId
        const row = this.responses.find((r) => r.meetingId === meetingId && r.userId === demoUserId)
        if (row) {
          row.response = response
          row.respondedAt = new Date().toISOString()
        }
        // Demo: teammates auto-confirm shortly after you respond, then status flips.
        this.demoStatusUpdate(meetingId)
        if (response === 'confirmed') {
          setTimeout(() => {
            for (const r of this.responses.filter((x) => x.meetingId === meetingId && x.userId !== demoUserId)) {
              if (r.response === 'pending') { r.response = 'confirmed'; r.respondedAt = new Date().toISOString() }
            }
            this.demoStatusUpdate(meetingId)
          }, 1500)
        }
        return
      }
      const payload = { meeting_id: meetingId, user_id: userId, response, responded_at: new Date().toISOString() }
      const { error } = await supabase.from('meeting_responses').upsert(payload, { onConflict: 'meeting_id,user_id' })
      if (!error) {
        const row = this.responses.find((r) => r.meetingId === meetingId && r.userId === userId)
        if (row) {
          row.response = response
          row.respondedAt = payload.responded_at
        } else {
          this.responses.push({ id: crypto.randomUUID(), meetingId, userId, response, attended: false, respondedAt: payload.responded_at })
        }
        await this.refreshStatus(meetingId)
      }
    },
    demoStatusUpdate(meetingId) {
      const rows = this.responses.filter((r) => r.meetingId === meetingId)
      const meeting = this.meetings.find((m) => m.id === meetingId)
      if (!meeting || !rows.length) return
      if (rows.every((r) => r.response === 'confirmed')) meeting.status = 'confirmed'
      else if (rows.every((r) => r.response === 'rejected')) meeting.status = 'cancelled'
    },
    async refreshStatus(meetingId) {
      const { data } = await supabase.from('meetings').select('*').eq('id', meetingId).single()
      if (data) {
        const meeting = this.meetings.find((m) => m.id === meetingId)
        if (meeting) meeting.status = data.status
      }
    },
    async markAttendance(meetingId, userId, attended) {
      if (isDemoMode) {
        const row = this.responses.find((r) => r.meetingId === meetingId && r.userId === userId)
        if (row) row.attended = attended
        return
      }
      const { error } = await supabase.from('meeting_responses').update({ attended }).eq('meeting_id', meetingId).eq('user_id', userId)
      if (!error) {
        const row = this.responses.find((r) => r.meetingId === meetingId && r.userId === userId)
        if (row) row.attended = attended
      }
    },
    async reschedule(meetingId, date, start) {
      const meeting = this.meetings.find(m => m.id === meetingId)
      if (!meeting) return
      // Direct scheduling: rescheduling keeps the meeting active ('confirmed')
      // and never reactivates a cancelled meeting — no RSVP reset; members are
      // informed via notification instead.
      const nextStatus = meeting.status === 'cancelled' ? 'cancelled' : 'confirmed'
      const updated = { ...moveEvent(meeting, date, start), status: nextStatus }
      if (!isDemoMode) {
        const result = await writeWithColumnFallback(
          (payload) => supabase.from('meetings')
            .update(payload)
            .eq('id', meetingId).eq('project_id', meeting.project).select('*').single(),
          { ...rangeToDb(updated), status: nextStatus }
        )
        const { data, error } = result
        if (error) throw error
        if (!data) throw new Error('Meeting could not be saved.')
        Object.assign(updated, meetingFromDb(data))
      }
      Object.assign(meeting, updated)
    },
    async cancel(meetingId) {
      if (isDemoMode) {
        const meeting = this.meetings.find((m) => m.id === meetingId)
        if (meeting) meeting.status = 'cancelled'
        return
      }
      await supabase.from('meetings').update({ status: 'cancelled' }).eq('id', meetingId)
      const meeting = this.meetings.find((m) => m.id === meetingId)
      if (meeting) meeting.status = 'cancelled'
    },
    replaceFromServer(projectId, meetings, responses) {
      this.meetings = this.meetings.filter((m) => m.project !== projectId)
      this.meetings.push(...meetings.map(meetingFromDb))
      if (responses) {
        this.responses = this.responses.filter((r) => !meetings.some((m) => m.id === r.meetingId))
        this.responses.push(...responses.map(responseFromDb))
      }
    },
    resetForSession() {
      this.meetings = []
      this.responses = []
      this.pendingMarkers = []
      this.loading = false
    }
  }
})

function meetingFromDb(row) {
  return {
    id: row.id,
    project: row.project_id,
    title: row.title,
    ...rangeFromDb(row),
    status: row.status,
    proposedBy: row.proposed_by,
    // Selected member names for the direct-scheduling workflow. Legacy rows
    // (created before the attendees column) fall back to an empty list.
    attendees: Array.isArray(row.attendees) ? row.attendees.filter(Boolean) : [],
    createdAt: row.created_at
  }
}

function responseFromDb(row) {
  return {
    id: row.id,
    meetingId: row.meeting_id,
    userId: row.user_id,
    response: row.response,
    attended: row.attended,
    respondedAt: row.responded_at
  }
}
