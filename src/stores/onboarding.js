export function workspaceRedirect(to, store) {
  if (to.meta?.public) return null
  if (to.path === '/setup') return null
  // Demo projects (seeded, onboarded) follow upstream main: everything is
  // accessible, including analysis.
  if (store.project?.demo || store.project?.onboarded) return null
  // Un-onboarded new projects: setup is mandatory; analysis is only reachable
  // after a document + team were submitted there.
  if (store.overviewStage === 'setup') return '/setup'
  if (store.overviewStage === 'analysis') return to.path === '/analysis' ? null : '/analysis'
  return null
}
