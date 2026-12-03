export function workspaceRedirect(to, store) {
  if (to.meta?.public) return null
  if (to.path === '/setup') return null
  // Setup unfinished (stage 'setup'): every workspace page belongs in setup —
  // analysis is only reachable after a document + team were submitted there.
  if (store.overviewStage === 'setup') return to.path === '/setup' ? null : '/setup'
  // Onboarded projects flow freely; analysis-stage users are steered to /analysis.
  if (store.overviewStage === 'analysis') return to.path === '/analysis' ? null : '/analysis'
  return null
}
