import { demoDay } from './demoDates.js'
import { rangeToDb, rangeFromDb, eventInstants, preferredTimeZone } from '../utils/dateTime.js'
import { defineStore } from 'pinia'
import { supabase, isDemoMode, writeWithColumnFallback } from '../services/supabase.js'
import { useAuthStore } from './auth.js'

// Demo-mode seed: shows the feature without Supabase.
const DEMO_ROWS = [
  // You
  { id: 'busy-demo-1', project: 'campus', userId: 'You', date: demoDay(1), start: '13:00', end: '15:00', kind: 'busy', note: 'Class: Statistics' },
  { id: 'busy-demo-2', project: 'campus', userId: 'You', date: demoDay(3), start: '09:00', end: '11:00', kind: 'busy', note: 'Lecture' },
  { id: 'avail-demo-1', project: 'campus', userId: 'You', date: demoDay(2), start: '14:00', end: '18:00', kind: 'available', note: 'Free for group work' },
  // Amelia — busy mornings, free afternoons
  { id: 'busy-demo-3', project: 'campus', userId: 'Amelia', date: demoDay(1), start: '09:00', end: '12:00', kind: 'busy', note: 'Morning lectures' },
  { id: 'busy-demo-4', project: 'campus', userId: 'Amelia', date: demoDay(3), start: '09:00', end: '12:00', kind: 'busy', note: 'Lab session' },
  { id: 'avail-demo-2', project: 'campus', userId: 'Amelia', date: demoDay(1), start: '14:00', end: '18:00', kind: 'available', note: 'Afternoons free' },
  // Marcus — part-time job Tue/Thu afternoons
  { id: 'busy-demo-5', project: 'campus', userId: 'Marcus', date: demoDay(1), start: '14:00', end: '17:00', kind: 'busy', note: 'Part-time job' },
  { id: 'busy-demo-6', project: 'campus', userId: 'Marcus', date: demoDay(3), start: '14:00', end: '17:00', kind: 'busy', note: 'Part-time job' },
  { id: 'avail-demo-3', project: 'campus', userId: 'Marcus', date: demoDay(2), start: '09:00', end: '13:00', kind: 'available', note: 'Mornings free' },
  // Sarah — family dinner Wed evening, free mornings
  { id: 'busy-demo-7', project: 'campus', userId: 'Sarah', date: demoDay(2), start: '17:00', end: '19:00', kind: 'busy', note: 'Family dinner' },
  { id: 'avail-demo-4', project: 'campus', userId: 'Sarah', date: demoDay(2), start: '09:00', end: '13:00', kind: 'available', note: 'Free mornings' },
  { id: 'avail-demo-5', project: 'campus', userId: 'Sarah', date: demoDay(4), start: '13:00', end: '18:00', kind: 'available', note: 'Free Friday afternoon' }
]

export const useAvailabilityStore = defineStore('availability', {
  state: () => ({
    rows: isDemoMode ? DEMO_ROWS.map(r => ({ ...r })) : [],
    loading: false
  }),
  getters: {
    forProject: (s) => (projectId) => s.rows.filter((r) => r.project === projectId),
    mine: (s) => (projectId, userId) => s.rows.filter((r) => r.project === projectId && r.userId === userId)
  },
  actions: {
    async loadFor(projectId) {
      if (isDemoMode) return
      this.loading = true
      try {
        const { data, error } = await supabase
          .from('availability')
          .select('*')
          .eq('project_id', projectId)
          .order('date')
        if (error) return
        this.rows = this.rows.filter((r) => r.project !== projectId)
        this.rows.push(...data.map(rowFromDb))
      } finally {
        this.loading = false
      }
    },
    async save(row) {
      row={...row,timeZone:preferredTimeZone(),endDate:row.endDate||row.date}
      Object.assign(row,eventInstants(row))
      if (isDemoMode) {
        const index = this.rows.findIndex((r) => r.id === row.id)
        if (index >= 0) this.rows[index] = { ...row }
        else this.rows.push({ ...row, id: crypto.randomUUID() })
        return true
      }
      const payload = {
        project_id: row.project,
        user_id: row.userId,
        ...rangeToDb(row),
        kind: row.kind,
        note: row.note || ''
      }
      try {
        if (row.id && !String(row.id).startsWith('demo-')) {
          const result = await writeWithColumnFallback(
            (payload) => supabase.from('availability').update(payload).eq('id', row.id),
            payload
          )
          if (result.error) throw result.error
          return true
        } else {
          // Strip columns missing from the live schema (e.g. end_date before
          // migration-date-time.sql is applied) and retry so saves still land.
          const result = await writeWithColumnFallback(
            (payload) => supabase.from('availability').insert(payload).select('*').single(),
            payload
          )
          if (result.error) throw result.error
          if (result.data) {
            this.rows = this.rows.filter((r) => r !== row)
            this.rows.push(rowFromDb(result.data))
          }
          return true
        }
      } catch (cause) {
        console.error('Failed to save availability entry:', cause)
        throw cause
      }
    },
    async remove(id) {
      this.rows = this.rows.filter((r) => r.id !== id)
      if (isDemoMode) return
      await supabase.from('availability').delete().eq('id', id)
    },
    replaceFromServer(projectId, rows) {
      this.rows = this.rows.filter((r) => r.project !== projectId)
      this.rows.push(...rows.map(rowFromDb))
    },
    resetForSession() {
      this.rows = []
      this.loading = false
    }
  }
})

function rowFromDb(row) {
  return {
    id: row.id,
    project: row.project_id,
    userId: row.user_id,
    ...rangeFromDb(row),
    kind: row.kind,
    note: row.note || ''
  }
}
