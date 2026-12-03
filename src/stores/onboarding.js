export function workspaceRedirect(to, store) {
  if (to.meta?.public) return null
  if (to.path === '/setup') return null
  // Demo projects (seeded, onboarded) follow upstream main: everything is
  // accessible, including analysis.
  if (store.project?.demo || store.project?.onboarded) return null
  // Fresh projects: the setup screen appears once. Until the document/team
  // step is submitted (stage moves to 'analysis' or 'dashboard'), steer the
  // user back to setup — except the dashboard, which shows the clean empty
  // state and offers a skip path.
  if (store.overviewStage === 'analysis') return to.path === '/analysis' ? null : '/analysis'
  if (store.overviewStage === 'setup' && to.path !== '/dashboard') return '/setup'
  return null
}
