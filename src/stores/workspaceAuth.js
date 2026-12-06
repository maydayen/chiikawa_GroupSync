// Workspace authorisation & cross-account cache isolation helpers.
// Used by frontend stores and unit-tested directly without requiring live Supabase credentials.

export const ACCOUNT_CACHE_KEYS = [
  'synkita:selected-project',
  'synkita:task-event-links',
  'synkita:event-colors'
]

export const ACCOUNT_CACHE_PREFIXES = [
  'synkita:selected-project:',
  'synkita:td-reports:',
  'synkita:analysis-ctx:'
]

/**
 * Returns true only when `userId` is the project's owner or an accepted
 * member in `project_members` (never for pending invites or unrelated users).
 */
export function isAuthorizedProject(project, userId, acceptedProjectIds = null) {
  const uid = String(userId || '').trim()
  if (!uid || !project || !project.id) return false

  if (project.owner_id && String(project.owner_id) === uid) return true
  if (project.ownerId && String(project.ownerId) === uid) return true

  if (acceptedProjectIds instanceof Set && acceptedProjectIds.has(project.id)) return true
  if (Array.isArray(acceptedProjectIds) && acceptedProjectIds.includes(project.id)) return true

  if (Array.isArray(project.project_members)) {
    return project.project_members.some((m) => String(m?.user_id || '') === uid)
  }
  return false
}

export function filterAuthorizedProjects(projects, userId, acceptedProjectIds = null) {
  if (!Array.isArray(projects) || !userId) return []
  const seen = new Set()
  const out = []
  for (const project of projects) {
    if (!isAuthorizedProject(project, userId, acceptedProjectIds)) continue
    if (seen.has(project.id)) continue
    seen.add(project.id)
    out.push(project)
  }
  return out
}

/**
 * Verifies that `userId` is either an accepted member row in `project_members`
 * or the project's explicit `ownerId`.
 */
export function hasProjectMembership(memberRows, userId, ownerId = '') {
  const uid = String(userId || '').trim()
  if (!uid) return false
  if (ownerId && String(ownerId) === uid) return true
  if (!Array.isArray(memberRows)) return false
  return memberRows.some((m) => String(m?.user_id || m?.id || '') === uid)
}

/**
 * Returns true only when `userId` owns the workspace or holds an accepted
 * (`status === 'active'`) membership. Pending invites (`status === 'invited'`)
 * do NOT grant access to workspace details before explicit acceptance.
 */
export function isAuthorizedWorkspace(workspace, userId, acceptedWorkspaceIds = null) {
  const uid = String(userId || '').trim()
  if (!uid || !workspace || !workspace.id) return false

  const owner = workspace.owner_id || workspace.ownerId || ''
  if (owner && String(owner) === uid) return true

  if (acceptedWorkspaceIds instanceof Set && acceptedWorkspaceIds.has(workspace.id)) return true
  if (Array.isArray(acceptedWorkspaceIds) && acceptedWorkspaceIds.includes(workspace.id)) return true

  if (Array.isArray(workspace.members)) {
    return workspace.members.some(
      (m) => String(m?.user_id || m?.id || '') === uid && (m?.status || 'active') === 'active'
    )
  }
  return false
}

export function filterAuthorizedWorkspaces(workspaces, userId, acceptedWorkspaceIds = null) {
  if (!Array.isArray(workspaces) || !userId) return []
  const seen = new Set()
  const out = []
  for (const ws of workspaces) {
    if (!isAuthorizedWorkspace(ws, userId, acceptedWorkspaceIds)) continue
    if (seen.has(ws.id)) continue
    seen.add(ws.id)
    out.push(ws)
  }
  return out
}

/**
 * Clears account-specific cached workspace/project keys from storage while
 * preserving global UI preferences (theme, sidebar layout, demo persistence).
 */
export function clearAccountStorageCaches(storage) {
  const target = storage || (typeof window !== 'undefined' ? window.localStorage : null)
  if (!target) return
  try {
    for (const key of ACCOUNT_CACHE_KEYS) {
      target.removeItem(key)
    }
    const keysToRemove = []
    const len = typeof target.length === 'number' ? target.length : 0
    for (let i = 0; i < len; i += 1) {
      const k = typeof target.key === 'function' ? target.key(i) : null
      if (k && ACCOUNT_CACHE_PREFIXES.some((prefix) => k.startsWith(prefix))) {
        keysToRemove.push(k)
      }
    }
    for (const k of keysToRemove) {
      target.removeItem(k)
    }
  } catch {
    // Ignore storage unavailability
  }
}
