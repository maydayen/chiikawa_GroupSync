import { defineStore } from 'pinia'
import { supabase, isDemoMode } from '../services/supabase.js'
import { useAuthStore } from './auth.js'

export const useMeetingsStore = defineStore('meetings', {
  state: () => ({
    meetings: [],
    responses: [],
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
    async propose({ project, title, date, start, end }) {
      const auth = useAuthStore()
      if (isDemoMode) {
        const meeting = {
          id: crypto.randomUUID(),
          project,
          title,
          date,
          start,
          end,
          status: 'proposed',
          proposedBy: auth.user?.id || 'me',
          createdAt: new Date().toISOString()
        }
        this.meetings.push(meeting)
        // Seed pending responses for every demo member.
        const { useProjectStore } = await import('./project.js')
        const roster = useProjectStore()
        const actingUserId = auth.user?.id || 'me'
        const ids = new Set([actingUserId])
        for (const member of roster.members) ids.add(member.id || member.name)
        for (const id of ids) {
          this.responses.push({ id: crypto.randomUUID(), meetingId: meeting.id, userId: id, response: 'pending', attended: false, respondedAt: null })
        }
        return meeting
      }
      const { data, error } = await supabase
        .from('meetings')
        .insert({ project_id: project, title, date, start_time: start, end_time: end, status: 'proposed', proposed_by: auth.user?.id })
        .select('*')
        .single()
      if (data) {
        const meeting = meetingFromDb(data)
        this.meetings.push(meeting)
        return meeting
      }
      return null
    },
    async respond(meetingId, response) {
      const auth = useAuthStore()
      const userId = auth.user?.id || 'me'
      if (isDemoMode) {
        const row = this.responses.find((r) => r.meetingId === meetingId && r.userId === userId)
        if (row) {
          row.response = response
          row.respondedAt = new Date().toISOString()
        }
        // Demo: majority confirm flips status.
        this.demoStatusUpdate(meetingId)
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
    }
  }
})

function meetingFromDb(row) {
  return {
    id: row.id,
    project: row.project_id,
    title: row.title,
    date: row.date,
    start: row.start_time,
    end: row.end_time,
    status: row.status,
    proposedBy: row.proposed_by,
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
