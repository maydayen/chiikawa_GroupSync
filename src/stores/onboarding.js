export function workspaceRedirect(to, store) {
  if (to.meta?.public) return null
  if (store.project?.onboarded && store.overviewStage !== 'analysis') return null
  const target = store.overviewStage === 'analysis' ? '/analysis' : '/dashboard'
  return to.path === target ? null : target
}
