// Return the committed row, never report a rejected/zero-row write as success.
export async function persistCalendarEvent(client, projectId, id, payload) {
  const write = data => id
    ? client.from('calendar_events').update(data).eq('id',id).eq('project_id',projectId).select('*').single()
    : client.from('calendar_events').insert({project_id:projectId,...data}).select('*').single()
  let result=await write(payload)
  if(result.error && /color/i.test(result.error.message||'') && /column|schema cache/i.test(result.error.message||'')) {
    const {color:_color,...withoutColor}=payload
    result=await write(withoutColor)
  }
  if(result.error)throw new Error(`Calendar change was not saved: ${result.error.message}`)
  if(!result.data)throw new Error('Calendar change was not saved. Check your project access and try again.')
  return result.data
}
