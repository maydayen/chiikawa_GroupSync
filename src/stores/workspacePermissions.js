// Workspace role & permission helpers derived strictly from authenticated user ID
// and actual ownership / membership records (never trusting UI-only state).

export function isWorkspacePendingStatus(status) {
  return status === 'invited' || status === 'pending'
}

/**
 * Resolves the authenticated user's role ('owner' | 'member' | 'none')
 * and allowed actions for a given workspace.
 */
export function getWorkspacePermissions(workspace, authUser, { isDemoMode = false } = {}) {
  if (!workspace) {
    return {
      role: 'none',
      isOwner: false,
      isMember: false,
      canInvite: false,
      canRemoveMembers: false,
      canCancelInvites: false,
      canRenameWorkspace: false,
      canDeleteWorkspace: false,
      canLeaveWorkspace: false,
      isSelfMember: () => false,
      canRemoveTarget: () => false
    }
  }

  const uid = String(authUser?.id || '').trim()
  const members = Array.isArray(workspace.members) ? workspace.members : []

  if (isDemoMode) {
    const isSelfMember = (member) => Boolean(member && (member.id === 'demo-self' || member.name === 'You'))
    const ownerMember = members.find((m) => m.role === 'owner')
    const isOwner = !ownerMember || isSelfMember(ownerMember)
    const isMember = !isOwner && members.some((m) => isSelfMember(m) && !isWorkspacePendingStatus(m.status))
    return {
      role: isOwner ? 'owner' : isMember ? 'member' : 'none',
      isOwner,
      isMember,
      canInvite: isOwner,
      canRemoveMembers: isOwner,
      canCancelInvites: isOwner,
      canRenameWorkspace: isOwner,
      canDeleteWorkspace: isOwner,
      canLeaveWorkspace: isMember && !isOwner,
      isSelfMember,
      canRemoveTarget: (member) => Boolean(isOwner && member && member.role !== 'owner' && !isSelfMember(member))
    }
  }

  if (!uid) {
    return {
      role: 'none',
      isOwner: false,
      isMember: false,
      canInvite: false,
      canRemoveMembers: false,
      canCancelInvites: false,
      canRenameWorkspace: false,
      canDeleteWorkspace: false,
      canLeaveWorkspace: false,
      isSelfMember: () => false,
      canRemoveTarget: () => false
    }
  }

  const isSelfMember = (member) => {
    if (!member) return false
    const mid = String(member.user_id || member.id || '').trim()
    return Boolean(mid && mid === uid)
  }

  const ownerId = String(workspace.ownerId || workspace.owner_id || '').trim()
  const selfRow = members.find((m) => isSelfMember(m))
  const isOwner = Boolean(
    (ownerId && ownerId === uid) ||
    (selfRow && selfRow.role === 'owner' && !isWorkspacePendingStatus(selfRow.status))
  )
  const isMember = Boolean(!isOwner && selfRow && !isWorkspacePendingStatus(selfRow.status))

  return {
    role: isOwner ? 'owner' : isMember ? 'member' : 'none',
    isOwner,
    isMember,
    canInvite: isOwner,
    canRemoveMembers: isOwner,
    canCancelInvites: isOwner,
    canRenameWorkspace: isOwner,
    canDeleteWorkspace: isOwner,
    canLeaveWorkspace: isMember && !isOwner,
    isSelfMember,
    canRemoveTarget: (member) => Boolean(
      isOwner &&
      member &&
      member.role !== 'owner' &&
      !isSelfMember(member)
    )
  }
}
