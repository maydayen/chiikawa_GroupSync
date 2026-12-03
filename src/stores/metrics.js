export function progress(tasks) { return tasks.length ? Math.round(tasks.filter(t=>t.status==='Done').length/tasks.length*100) : 0 }
export function overdue(tasks, today) { return tasks.filter(t=>t.status!=='Done' && t.due<today) }
export function mascotState(tasks,today) { const late=overdue(tasks,today); return late.length>2?'urgent':late.length?'warning':tasks.length&&tasks.every(t=>t.status==='Done')?'success':'normal' }
