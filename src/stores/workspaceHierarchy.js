import { getWorkspacePermissions, isWorkspacePendingStatus } from './workspacePermissions.js'

// =============================================================================
// Synkita Workspace -> Project (1:N) Hierarchy & Leave Request Helpers
// Pure domain logic ensuring:
//   - One workspace contains 0..N independent projects
//   - Each workspace is listed once (never duplicated per project)
//   - Separate workspaces with identical members are NEVER auto-merged
//   - Existing active workspace members are reused without duplicate invitations
//   - Leave Workspace Request / Approval & Withdrawal safeguards are enforced
// =============================================================================

export const LEAVE_REQUEST_STATUS = Object.freeze({
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  WITHDRAWN: 'withdrawn'
})

const INACTIVE_MEMBER_STATUSES = new Set(['invited', 'pending', 'removed', 'departed', 'left', 'revoked'])

/**
 * Return ONLY actual active workspace members (owner included; pending
 * invitations, departed, and removed members excluded; members with pending
 * leave requests remain active until their membership is officially revoked).
 */
export function getActiveWorkspaceMembers(workspace) {
  if (!workspace || typeof workspace !== 'object') return []
  const raw = Array.isArray(workspace.members) ? workspace.members : []
  const seen = new Set()
  const active = []

  for (const m of raw) {
    if (!m || typeof m !== 'object') continue
    const status = String(m.status || 'active').trim().toLowerCase()
    if (isWorkspacePendingStatus(status) || INACTIVE_MEMBER_STATUSES.has(status)) continue
    const key = String(m.id || m.user_id || m.email || m.name || '').trim().toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    active.push(m)
  }

  // Ensure workspace owner is counted even if ownerId was not duplicated in members array
  const ownerId = String(workspace.ownerId || workspace.owner_id || '').trim()
  if (ownerId && !active.some((m) => String(m.id || m.user_id || '').trim() === ownerId || m.role === 'owner')) {
    active.unshift({
      id: ownerId,
      name: 'Owner',
      email: '',
      initials: 'OW',
      color: '#25316D',
      role: 'owner',
      status: 'active'
    })
  }

  return active
}

export function countActiveWorkspaceMembers(workspace) {
  return getActiveWorkspaceMembers(workspace).length
}

/**
 * Dynamically filter already-loaded workspaces by selected team size without
 * making additional network/database requests.
 * - Includes only workspaces the user is authorized to create projects in.
 * - Counts actual active members (owner included; pending/departed/removed excluded).
 * - When `showAll` is true, returns all authorized workspaces annotated with
 *   `matchesTeamSize` so the UI can clearly highlight any count difference.
 */
export function filterWorkspacesForTeamSize(
  workspaces = [],
  { teamSize, user = null, isDemoMode = false, showAll = false } = {}
) {
  const targetSize = Math.max(1, Math.min(12, Number(teamSize) || 1))
  const authorized = (Array.isArray(workspaces) ? workspaces : []).filter((ws) =>
    canCreateProjectInWorkspace(ws, user, { isDemoMode })
  )

  const annotated = authorized.map((ws) => {
    const activeMembers = getActiveWorkspaceMembers(ws)
    const activeMemberCount = activeMembers.length
    return {
      ...ws,
      activeMembers,
      activeMemberCount,
      matchesTeamSize: activeMemberCount === targetSize
    }
  })

  if (showAll) return annotated
  return annotated.filter((ws) => ws.matchesTeamSize)
}

/**
 * Determine whether the signed-in user is authorized to create a project inside
 * an existing workspace. Only owners or active members qualify (never pending
 * invitees or unrelated users).
 */
export function canCreateProjectInWorkspace(workspace, user, { isDemoMode = false } = {}) {
  if (!workspace || typeof workspace !== 'object') return false
  if (isDemoMode) return true
  const perms = getWorkspacePermissions(workspace, user, { isDemoMode })
  return Boolean(perms.isOwner || perms.isMember)
}

/**
 * Return the list of projects belonging to a specific workspace.
 * Supports both new 1:N `project.workspaceId === ws.id` and legacy
 * `ws.linkedProjectId === project.id` pointers without duplicating entries.
 */
export function projectsForWorkspace(workspace, projects = []) {
  if (!workspace?.id) return []
  const seen = new Set()
  const matched = []
  for (const p of Array.isArray(projects) ? projects : []) {
    if (!p?.id || seen.has(p.id)) continue
    const belongs =
      (p.workspaceId && p.workspaceId === workspace.id) ||
      (workspace.linkedProjectId && workspace.linkedProjectId === p.id) ||
      (workspace.source === 'project' && workspace.id === `proj-${p.id}`)
    if (belongs) {
      seen.add(p.id)
      matched.push(p)
    }
  }
  return matched
}

/**
 * Group all authorized workspaces with their child projects (1:N).
 * Each workspace appears exactly once; never merges distinct workspaces even
 * when their rosters are identical.
 */
export function groupProjectsByWorkspace(workspaces = [], projects = []) {
  const seenWsIds = new Set()
  const grouped = []

  for (const ws of Array.isArray(workspaces) ? workspaces : []) {
    if (!ws?.id || seenWsIds.has(ws.id)) continue
    seenWsIds.add(ws.id)
    const childProjects = projectsForWorkspace(ws, projects)
    grouped.push({
      ...ws,
      projects: childProjects,
      projectIds: childProjects.map((p) => p.id)
    })
  }

  return grouped
}

/**
 * Partition selected workspace participants into:
 *   - `activeMemberIds`: existing active workspace user IDs to attach directly
 *     to the new project WITHOUT sending duplicate invitations.
 *   - `activeMembers`: full member metadata for local/demo assignment.
 *   - `pendingInviteEmails`: any selected workspace invitees who haven't
 *     accepted yet (so we do NOT force active members to re-accept).
 */
export function partitionWorkspaceParticipants(workspace, selectedKeys = null, currentUserEmail = '') {
  const members = Array.isArray(workspace?.members) ? workspace.members : []
  const selfEmail = String(currentUserEmail || '').trim().toLowerCase()
  const keySet = Array.isArray(selectedKeys) && selectedKeys.length
    ? new Set(selectedKeys.map((k) => String(k || '').trim().toLowerCase()).filter(Boolean))
    : null

  const picked = members.filter((m) => {
    if (!keySet) return true
    const candidates = [m.id, m.email, m.name].map((v) => String(v || '').trim().toLowerCase()).filter(Boolean)
    return candidates.some((c) => keySet.has(c))
  })

  const activeMembers = []
  const activeMemberIds = []
  const pendingInviteEmails = []

  for (const m of picked) {
    const emailLower = String(m.email || '').trim().toLowerCase()
    if (isWorkspacePendingStatus(m.status)) {
      if (emailLower && emailLower !== selfEmail && !pendingInviteEmails.includes(emailLower)) {
        pendingInviteEmails.push(emailLower)
      }
      continue
    }
    activeMembers.push(m)
    if (m.id && emailLower !== selfEmail && !activeMemberIds.includes(m.id)) {
      activeMemberIds.push(m.id)
    }
  }

  return { activeMembers, activeMemberIds, pendingInviteEmails }
}

/**
 * Validate whether a user can submit a Leave Workspace Request for a workspace.
 */
export function validateLeaveRequestSubmission({ workspace, user, existingRequests = [], isDemoMode = false } = {}) {
  if (!workspace?.id) return { ok: false, error: 'Workspace not found.' }
  const perms = getWorkspacePermissions(workspace, user, { isDemoMode })
  if (perms.isOwner) {
    return {
      ok: false,
      error: 'Workspace owners cannot request to leave their own workspace. Transfer ownership or delete the workspace instead.'
    }
  }
  if (!perms.canLeaveWorkspace) {
    return { ok: false, error: 'Only active workspace members can request to leave.' }
  }
  const uid = String(user?.id || (isDemoMode ? 'demo-member' : '')).trim()
  const alreadyPending = (Array.isArray(existingRequests) ? existingRequests : []).some(
    (r) => r.workspaceId === workspace.id && r.userId === uid && r.status === LEAVE_REQUEST_STATUS.PENDING
  )
  if (alreadyPending) {
    return { ok: false, error: 'You already have a pending leave request for this workspace.' }
  }
  return { ok: true, error: '' }
}

/**
 * Validate whether a user can withdraw a pending leave request (safeguard).
 */
export function canWithdrawLeaveRequest(request, user, { isDemoMode = false } = {}) {
  if (!request || request.status !== LEAVE_REQUEST_STATUS.PENDING) return false
  if (isDemoMode) return true
  const uid = String(user?.id || '').trim()
  return Boolean(uid && request.userId === uid)
}

/**
 * Validate whether a user can approve or reject a pending leave request (owner only).
 */
export function canReviewLeaveRequest(request, workspace, user, { isDemoMode = false } = {}) {
  if (!request || request.status !== LEAVE_REQUEST_STATUS.PENDING) return false
  if (!workspace || request.workspaceId !== workspace.id) return false
  const perms = getWorkspacePermissions(workspace, user, { isDemoMode })
  return Boolean(perms.isOwner)
}
