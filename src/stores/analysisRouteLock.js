// Temporary guard used by the create-project flow: after "Enter project
// space" starts navigating to /distribution?stage=analysis, any automatic
// redirect to /dashboard within the lock window (router watchers, async
// store hydration settling) is bounced back to the analyzer instead.
// Skip setup / Save to overview unlock it explicitly.
let lockedUntil = 0
export function lockAnalysisRoute(ms = 2000) {
  lockedUntil = Date.now() + ms
}
export function unlockAnalysisRoute() {
  lockedUntil = 0
}
export function isAnalysisRouteLocked() {
  return Date.now() < lockedUntil
}
