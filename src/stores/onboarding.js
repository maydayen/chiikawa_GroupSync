export function workspaceRedirect(to, store) {
  if (to.meta?.public) return null
  if (to.path === '/setup') return null
  // Demo projects (seeded, onboarded) follow upstream main: everything is
  // accessible, including analysis.
  if (store.project?.demo || store.project?.onboarded) return null
  // Fresh/empty projects: every workspace tab is fully accessible with clean
  // empty states. Setup remains reachable from the dashboard and sidebar,
  // and the analysis stage still steers users to the analysis page.
  if (store.overviewStage === 'analysis') return to.path === '/distribution' ? null : '/distribution'
  return null
}
