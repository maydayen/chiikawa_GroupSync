export function hasDemoSession() {
  try { return sessionStorage.getItem('groupsync-demo-session') === 'active' } catch { return false }
}
export function startDemoSession() {
  try { sessionStorage.setItem('groupsync-demo-session', 'active') } catch { /* Session storage is optional for the demo. */ }
}
export function endDemoSession() {
  try { sessionStorage.removeItem('groupsync-demo-session') } catch { /* No persisted session to clear. */ }
}
