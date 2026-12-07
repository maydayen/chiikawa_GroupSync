import { writeWithColumnFallback } from './supabase.js'

// Return the committed row, never report a rejected/zero-row write as success.
// Unknown columns (e.g. end_date/starts_at/ends_at before migration-date-time.sql
// is applied, or color on old installs) are stripped and the write retried.
export async function persistCalendarEvent(client, projectId, id, payload) {
  const write = data => id
    ? client.from('calendar_events').update(data).eq('id',id).eq('project_id',projectId).select('*').single()
    : client.from('calendar_events').insert({project_id:projectId,...data}).select('*').single()
  const result = await writeWithColumnFallback(
    data => write(data),
    payload,
    6,
    'calendar_events'
  )
  if(result.error)throw new Error(`Calendar change was not saved: ${result.error.message}`)
  if(!result.data)throw new Error('Calendar change was not saved. Check your project access and try again.')
  return result.data
}
