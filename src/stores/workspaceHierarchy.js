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
 * Authoritatively resolves the SINGLE parent workspace ID for a project.
 * Priority:
 *   1) Explicit `project.workspaceId` matching an authorized workspace ID.
 *   2) Legacy `linkedProjectId === project.id` on a real (`source === 'workspace'`) workspace.
 *   3) Legacy virtual `source === 'project'` entry (`id === 'proj-' + project.id` or `linkedProjectId`).
 * Guarantees each project appears under AT MOST ONE parent workspace.
 */
export function resolveProjectParentWorkspaceId(project, workspaces = []) {
  if (!project?.id) return ''
  const list = Array.isArray(workspaces) ? workspaces : []
  if (project.workspaceId && list.some((w) => w?.id === project.workspaceId)) {
    return project.workspaceId
  }
  const realLinked = list.find((w) => w?.id && w.source !== 'project' && w.linkedProjectId === project.id)
  if (realLinked) return realLinked.id
  const virtualMatch = list.find(
    (w) => w?.id && w.source === 'project' && (w.id === `proj-${project.id}` || w.linkedProjectId === project.id)
  )
  return virtualMatch?.id || ''
}

/**
 * Return the list of projects belonging to a specific workspace.
 * When `allWorkspaces` is provided, enforces strict single-parent ownership so a
 * project never appears under two different workspaces at the same time.
 */
export function projectsForWorkspace(workspace, projects = [], allWorkspaces = null) {
  if (!workspace?.id) return []
  const seen = new Set()
  const matched = []
  for (const p of Array.isArray(projects) ? projects : []) {
    if (!p?.id || seen.has(p.id)) continue
    let belongs = false
    if (Array.isArray(allWorkspaces) && allWorkspaces.length) {
      belongs = resolveProjectParentWorkspaceId(p, allWorkspaces) === workspace.id
    } else {
      belongs =
        (p.workspaceId && p.workspaceId === workspace.id) ||
        (!p.workspaceId && workspace.linkedProjectId && workspace.linkedProjectId === p.id) ||
        (!p.workspaceId && workspace.source === 'project' && workspace.id === `proj-${p.id}`)
    }
    if (belongs) {
      seen.add(p.id)
      matched.push(p)
    }
  }
  return matched
}

/**
 * Group all authorized workspaces with their child projects (1:N).
 * - Each workspace appears at most once; separate real workspaces with identical
 *   members are NEVER auto-merged.
 * - Each project ID appears under AT MOST ONE authoritative parent workspace.
 * - Empty obsolete virtual `source === 'project'` placeholders whose project is
 *   already owned by a real workspace are omitted from the sidebar tree.
 */
export function groupProjectsByWorkspace(workspaces = [], projects = []) {
  const uniqueWorkspaces = []
  const seenWsIds = new Set()
  for (const ws of Array.isArray(workspaces) ? workspaces : []) {
    if (!ws?.id || seenWsIds.has(ws.id)) continue
    seenWsIds.add(ws.id)
    uniqueWorkspaces.push(ws)
  }

  const grouped = []
  for (const ws of uniqueWorkspaces) {
    const childProjects = projectsForWorkspace(ws, projects, uniqueWorkspaces)
    // Drop obsolete virtual project-workspace if its project already belongs to a real workspace
    if (ws.source === 'project' && childProjects.length === 0) continue
    grouped.push({
      ...ws,
      projects: childProjects,
      projectIds: childProjects.map((p) => p.id)
    })
  }

  return grouped
}

/**
 * Read-only diagnostic helper identifying dual-linked projects (e.g. `projects.workspace_id`
 * pointing to Workspace B while Workspace A still carries a stale `linked_project_id`),
 * redundant legacy project-workspaces, and same-name distinct project records.
 * NEVER mutates or deletes database rows.
 */
export function inspectWorkspaceProjectAssociations(workspaces = [], projects = []) {
  const wsList = Array.isArray(workspaces) ? workspaces : []
  const projList = Array.isArray(projects) ? projects : []
  const dualLinkedProjects = []
  const redundantLegacyLinks = []

  for (const p of projList) {
    if (!p?.id) continue
    const authoritativeWsId = resolveProjectParentWorkspaceId(p, wsList)
    const claimingWorkspaces = wsList.filter(
      (w) =>
        (p.workspaceId && w.id === p.workspaceId) ||
        (w.linkedProjectId && w.linkedProjectId === p.id) ||
        (w.source === 'project' && w.id === `proj-${p.id}`)
    )
    if (claimingWorkspaces.length > 1) {
      dualLinkedProjects.push({
        projectId: p.id,
        projectName: p.name,
        authoritativeWorkspaceId: authoritativeWsId,
        claimingWorkspaceIds: claimingWorkspaces.map((w) => w.id),
        claimingWorkspaceNames: claimingWorkspaces.map((w) => w.name)
      })
      for (const w of claimingWorkspaces) {
        if (w.id !== authoritativeWsId) {
          redundantLegacyLinks.push({
            workspaceId: w.id,
            workspaceName: w.name,
            source: w.source || 'workspace',
            staleLinkedProjectId: p.id,
            projectName: p.name,
            recommendedAction:
              w.source === 'workspace'
                ? `Clear stale linked_project_id on workspace "${w.name}" (${w.id}); project "${p.name}" belongs to workspace ${authoritativeWsId}.`
                : `Ignore legacy virtual workspace "${w.name}" (${w.id}); project "${p.name}" already belongs to workspace ${authoritativeWsId}.`
          })
        }
      }
    }
  }

  const byName = new Map()
  for (const p of projList) {
    const key = String(p?.name || '').trim().toLowerCase()
    if (!key) continue
    if (!byName.has(key)) byName.set(key, [])
    byName.get(key).push({ id: p.id, name: p.name, workspaceId: resolveProjectParentWorkspaceId(p, wsList) })
  }
  const sameNameDistinctProjects = [...byName.values()].filter((arr) => arr.length > 1)

  return {
    requiresManualApproval: true,
    dualLinkedProjects,
    redundantLegacyLinks,
    sameNameDistinctProjects
  }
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
