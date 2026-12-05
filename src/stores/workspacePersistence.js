export const WORKSPACE_KEY = 'groupsync-workspaces-v1'
export function installWorkspacePersistence(project, calendar, storage) {
  try { storage ||= window.localStorage } catch { return }
  try {
    const saved = JSON.parse(storage.getItem(WORKSPACE_KEY) || 'null')
    if (saved?.version === 1 && Array.isArray(saved.project?.projects) && saved.project.projects.some(p => p.id === saved.project.selected) && ['tasks','expenses','members'].every(key => Array.isArray(saved.project[key])) && Array.isArray(saved.events)) {
      // Merge deprecated 'focus' calendar into 'personal'.
      calendar.events = saved.events.map((e) => (e.kind === 'focus' ? { ...e, kind: 'personal' } : e))
      project.$patch(saved.project)
    }
  } catch { /* Invalid or unavailable storage starts a fresh onboarding workspace. */ }
  const save = () => {
    try { storage.setItem(WORKSPACE_KEY, JSON.stringify({version:1,project:{...project.$state,notice:'',assistantOpen:false},events:calendar.events})) }
    catch { project.notice = 'Browser storage is unavailable or full. Keep this tab open to retain your project.' }
  }
  project.$subscribe(save, {detached:true})
  calendar.$subscribe(save, {detached:true})
}
