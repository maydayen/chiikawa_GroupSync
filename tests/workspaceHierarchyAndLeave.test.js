import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import {
  LEAVE_REQUEST_STATUS,
  canCreateProjectInWorkspace,
  canReviewLeaveRequest,
  canWithdrawLeaveRequest,
  countActiveWorkspaceMembers,
  filterWorkspacesForTeamSize,
  getActiveWorkspaceMembers,
  groupProjectsByWorkspace,
  partitionWorkspaceParticipants,
  validateLeaveRequestSubmission
} from '../src/stores/workspaceHierarchy.js'
import { useProjectStore } from '../src/stores/project.js'

test('Workspace-project hierarchy groups multiple projects under one workspace and never auto-merges distinct workspaces with identical members', () => {
  const sharedRoster = [
    { id: 'u1', name: 'May', email: 'may@utm.my', role: 'owner', status: 'active' },
    { id: 'u2', name: 'JS Chew', email: 'js@utm.my', role: 'member', status: 'active' }
  ]
  const workspaces = [
    { id: 'ws-1', name: 'SECV3032 Team', ownerId: 'u1', source: 'workspace', members: sharedRoster },
    { id: 'ws-2', name: 'Hackathon Squad', ownerId: 'u1', source: 'workspace', members: sharedRoster }
  ]
  const projects = [
    { id: 'p1', name: 'CampusPulse', workspaceId: 'ws-1' },
    { id: 'p2', name: 'StudyBuddy', workspaceId: 'ws-1' },
    { id: 'p3', name: 'EcoTrack', workspaceId: 'ws-2' }
  ]

  const hierarchy = groupProjectsByWorkspace(workspaces, projects)
  assert.equal(hierarchy.length, 2)
  assert.deepEqual(hierarchy[0].projectIds, ['p1', 'p2'])
  assert.deepEqual(hierarchy[1].projectIds, ['p3'])
})

test('canCreateProjectInWorkspace authorizes owners & active members and rejects non-members & pending invitees', () => {
  const ws = {
    id: 'ws-1',
    name: 'Group 4',
    ownerId: 'u-owner',
    source: 'workspace',
    members: [
      { id: 'u-owner', email: 'owner@utm.my', role: 'owner', status: 'active' },
      { id: 'u-member', email: 'member@utm.my', role: 'member', status: 'active' },
      { id: 'u-pending', email: 'pending@utm.my', role: 'member', status: 'invited' }
    ]
  }

  assert.equal(canCreateProjectInWorkspace(ws, { id: 'u-owner', email: 'owner@utm.my' }), true)
  assert.equal(canCreateProjectInWorkspace(ws, { id: 'u-member', email: 'member@utm.my' }), true)
  assert.equal(canCreateProjectInWorkspace(ws, { id: 'u-pending', email: 'pending@utm.my' }), false)
  assert.equal(canCreateProjectInWorkspace(ws, { id: 'u-stranger', email: 'stranger@utm.my' }), false)
  assert.equal(canCreateProjectInWorkspace(ws, null), false)
})

test('partitionWorkspaceParticipants reuses active members without re-inviting and supports subset selection', () => {
  const ws = {
    id: 'ws-1',
    members: [
      { id: 'u1', name: 'Owner', email: 'owner@utm.my', role: 'owner', status: 'active' },
      { id: 'u2', name: 'Aina', email: 'aina@utm.my', role: 'member', status: 'active' },
      { id: 'u3', name: 'Wei', email: 'wei@utm.my', role: 'member', status: 'active' },
      { id: null, name: 'new@utm.my', email: 'new@utm.my', role: 'member', status: 'invited' }
    ]
  }

  // Subset: only Owner + Aina (Wei not selected, pending invitee not selected)
  const subset = partitionWorkspaceParticipants(ws, ['u1', 'u2'], 'owner@utm.my')
  assert.deepEqual(subset.activeMemberIds, ['u2'])
  assert.deepEqual(subset.pendingInviteEmails, [])

  // Full roster: active members attached directly without duplicate invites; only pending invitee goes to pendingInviteEmails
  const all = partitionWorkspaceParticipants(ws, null, 'owner@utm.my')
  assert.deepEqual(all.activeMemberIds, ['u2', 'u3'])
  assert.deepEqual(all.pendingInviteEmails, ['new@utm.my'])
})

test('Creating two projects in the same workspace avoids duplicate workspaces, keeps project data separate, and deleting one preserves the workspace', async () => {
  setActivePinia(createPinia())
  const store = useProjectStore()
  await store.loadTeamWorkspaces()
  const initialWsCount = store.teamWorkspaces.length

  // 1. Create first project with a brand-new workspace
  const p1Id = await store.addProject({
    name: 'Assignment 1',
    course: 'SECV3032',
    budget: 200,
    createWorkspaceName: 'Team Alpha'
  })
  assert.ok(p1Id)
  assert.equal(store.teamWorkspaces.length, initialWsCount + 1)
  const alphaWs = store.teamWorkspaces.find((w) => w.name === 'Team Alpha')
  assert.ok(alphaWs)
  alphaWs.members.push({ id: 'u-teammate', name: 'Wei', email: 'wei@utm.my', initials: 'WE', color: '#416bc6', role: 'member', status: 'active' })

  await store.addTask({ title: 'A1 Task', owner: 'You', due: '2026-12-20', priority: 'High' })
  await store.addExpense({ name: 'A1 Printing', owner: 'You', amount: 30, date: '2026-12-07' })

  // 2. Create second project reusing Team Alpha (no duplicate workspace!)
  const p2Id = await store.addProject({
    name: 'Assignment 2',
    course: 'SECV3032',
    budget: 500,
    workspaceId: alphaWs.id,
    participantKeys: [alphaWs.members[0].id, 'u-teammate']
  })
  assert.ok(p2Id)
  assert.equal(store.teamWorkspaces.length, initialWsCount + 1)

  const hierarchy = store.workspaceHierarchy.find((w) => w.id === alphaWs.id)
  assert.deepEqual(hierarchy.projectIds, [p1Id, p2Id])

  // 3. Project data stays completely separate when switching between p1 and p2
  assert.equal(store.projectTasks.length, 0)
  assert.equal(store.projectExpenses.length, 0)
  await store.addTask({ title: 'A2 Task', owner: 'Wei', due: '2026-12-25', priority: 'Medium' })
  assert.equal(store.projectTasks.length, 1)
  assert.equal(store.projectTasks[0].title, 'A2 Task')

  await store.selectProject(p1Id)
  assert.equal(store.projectTasks.length, 1)
  assert.equal(store.projectTasks[0].title, 'A1 Task')
  assert.equal(store.projectExpenses.length, 1)

  // 4. Removing a participant from one project does NOT remove their workspace membership
  await store.selectProject(p2Id)
  await store.removeProjectParticipant(p2Id, 'u-teammate')
  assert.equal(store.members.some((m) => m.id === 'u-teammate'), false)
  assert.equal(alphaWs.members.some((m) => m.id === 'u-teammate'), true)

  // 5. Deleting one project does NOT delete its parent workspace or sibling project
  const deleted = await store.deleteProject(p2Id)
  assert.equal(deleted, true)
  assert.ok(store.teamWorkspaces.some((w) => w.id === alphaWs.id))
  assert.ok(store.projects.some((p) => p.id === p1Id))
  const updatedHierarchy = store.workspaceHierarchy.find((w) => w.id === alphaWs.id)
  assert.deepEqual(updatedHierarchy.projectIds, [p1Id])
})

test('Leave Workspace Request, Withdrawal Safeguard, and Owner Approval/Rejection preserve historical records', async () => {
  const ws = {
    id: 'ws-leave-test',
    name: 'Final Year Project',
    ownerId: 'u-owner',
    source: 'workspace',
    members: [
      { id: 'u-owner', name: 'Owner', email: 'owner@utm.my', role: 'owner', status: 'active' },
      { id: 'u-mem', name: 'Member', email: 'member@utm.my', role: 'member', status: 'active' }
    ]
  }

  // Owner cannot submit leave request
  const ownerCheck = validateLeaveRequestSubmission({ workspace: ws, user: { id: 'u-owner', email: 'owner@utm.my' } })
  assert.equal(ownerCheck.ok, false)
  assert.match(ownerCheck.error, /owners cannot request to leave/i)

  // Active member can submit leave request; duplicate pending request is blocked
  const memUser = { id: 'u-mem', email: 'member@utm.my' }
  const memCheck = validateLeaveRequestSubmission({ workspace: ws, user: memUser, existingRequests: [] })
  assert.equal(memCheck.ok, true)

  const pendingReq = { id: 'req-1', workspaceId: ws.id, userId: 'u-mem', status: LEAVE_REQUEST_STATUS.PENDING }
  const dupCheck = validateLeaveRequestSubmission({ workspace: ws, user: memUser, existingRequests: [pendingReq] })
  assert.equal(dupCheck.ok, false)
  assert.match(dupCheck.error, /already have a pending leave request/i)

  // Withdrawal & review permissions
  assert.equal(canWithdrawLeaveRequest(pendingReq, memUser), true)
  assert.equal(canWithdrawLeaveRequest(pendingReq, { id: 'u-owner' }), false)
  assert.equal(canReviewLeaveRequest(pendingReq, ws, { id: 'u-owner', email: 'owner@utm.my' }), true)
  assert.equal(canReviewLeaveRequest(pendingReq, ws, memUser), false)

  // End-to-end store workflow (submit -> withdraw -> resubmit -> owner approve) preserves historical tasks & expenses
  setActivePinia(createPinia())
  const store = useProjectStore()
  store.teamWorkspaces = [
    {
      id: 'ws-demo-leave',
      name: 'Research Group',
      ownerId: 'u-owner',
      source: 'workspace',
      members: [
        { id: 'u-owner', name: 'Owner', email: 'owner@utm.my', role: 'owner', status: 'active' },
        { id: 'demo-member', name: 'You', email: 'you@utm.my', role: 'member', status: 'active' }
      ]
    }
  ]
  store.workspacesLoaded = true
  const projId = await store.addProject({ name: 'Paper Draft', workspaceId: 'ws-demo-leave' })
  await store.addTask({ title: 'Literature Review', owner: 'You', due: '2026-12-20', priority: 'High' })
  await store.addExpense({ name: 'Dataset fee', owner: 'You', amount: 45, date: '2026-12-07' })

  const submit1 = await store.requestLeaveWorkspace({ workspaceId: 'ws-demo-leave', reason: 'Switching elective' })
  assert.equal(submit1.ok, true)
  assert.equal(store.pendingLeaveRequestsFor('ws-demo-leave').length, 1)

  // Withdraw safeguard restores clean state without removing membership
  const withdrew = await store.withdrawLeaveRequest(submit1.request.id)
  assert.equal(withdrew, true)
  assert.equal(store.pendingLeaveRequestsFor('ws-demo-leave').length, 0)
  assert.equal(store.teamWorkspaces[0].members.some((m) => m.id === 'demo-member'), true)

  // Resubmit: normal member CANNOT approve their own leave request!
  const submit2 = await store.requestLeaveWorkspace({ workspaceId: 'ws-demo-leave', reason: 'Confirmed group transfer' })
  assert.equal(submit2.ok, true)
  const selfApproveBlocked = await store.approveLeaveRequest(submit2.request.id)
  assert.equal(selfApproveBlocked, false)

  // Switch actor perspective to workspace owner -> owner approves -> member removed, historical task & expense preserved!
  store.teamWorkspaces[0].members = [
    { id: 'demo-self', name: 'You', email: 'owner@utm.my', role: 'owner', status: 'active' },
    { id: 'demo-member', name: 'Teammate', email: 'member@utm.my', role: 'member', status: 'active' }
  ]
  const approved = await store.approveLeaveRequest(submit2.request.id)
  assert.equal(approved, true)
  assert.equal(store.teamWorkspaces[0].members.some((m) => m.id === 'demo-member'), false)
  assert.equal(store.tasks.some((t) => t.project === projId && t.title === 'Literature Review'), true)
  assert.equal(store.expenses.some((e) => e.project === projId && e.name === 'Dataset fee'), true)
})

test('Leaving a multi-project workspace revokes access to ALL projects in that workspace while preserving unrelated projects', async () => {
  setActivePinia(createPinia())
  const store = useProjectStore()
  store.teamWorkspaces = [
    {
      id: 'ws-multi',
      name: 'Shared Multi-Project WS',
      ownerId: 'other-owner',
      source: 'workspace',
      members: [
        { id: 'other-owner', name: 'Boss', email: 'boss@utm.my', role: 'owner', status: 'active' },
        { id: 'demo-self', name: 'You', email: 'you@utm.my', role: 'member', status: 'active' }
      ]
    }
  ]
  store.workspacesLoaded = true

  const p1 = await store.addProject({ name: 'Shared Proj 1', workspaceId: 'ws-multi' })
  const p2 = await store.addProject({ name: 'Shared Proj 2', workspaceId: 'ws-multi' })
  const otherProjId = store.projects.find((p) => p.id !== p1 && p.id !== p2)?.id

  const ok = await store.leaveTeamWorkspace('ws-multi')
  assert.equal(ok, true)
  assert.equal(store.projects.some((p) => p.id === p1), false)
  assert.equal(store.projects.some((p) => p.id === p2), false)
  if (otherProjId) {
    assert.equal(store.projects.some((p) => p.id === otherProjId), true)
  }
})

test('getActiveWorkspaceMembers counts owner & active members, excludes pending/departed/removed, and keeps pending leave requests until revoked', () => {
  const ws = {
    id: 'ws-count-1',
    name: 'Capstone Squad',
    ownerId: 'u-owner',
    members: [
      { id: 'u-owner', name: 'May', email: 'may@utm.my', role: 'owner', status: 'active' },
      { id: 'u-2', name: 'JS Chew', email: 'js@utm.my', role: 'member', status: 'active' },
      { id: 'u-3', name: 'Pending Leave Member', email: 'leave@utm.my', role: 'member', status: 'active' },
      { id: null, name: 'invitee@utm.my', email: 'invitee@utm.my', role: 'member', status: 'invited' },
      { id: 'u-4', name: 'Pending Row', email: 'pend@utm.my', role: 'member', status: 'pending' },
      { id: 'u-5', name: 'Removed User', email: 'rem@utm.my', role: 'member', status: 'removed' },
      { id: 'u-6', name: 'Departed User', email: 'dep@utm.my', role: 'member', status: 'departed' },
      { id: 'u-7', name: 'Left User', email: 'left@utm.my', role: 'member', status: 'left' }
    ]
  }

  const active = getActiveWorkspaceMembers(ws)
  assert.equal(active.length, 3)
  assert.equal(countActiveWorkspaceMembers(ws), 3)
  assert.deepEqual(active.map((m) => m.id), ['u-owner', 'u-2', 'u-3'])

  // Owner counted even when only ownerId is set and members array lacks owner row
  const ownerOnlyWs = { id: 'ws-owner-only', ownerId: 'u-owner', members: [] }
  assert.equal(countActiveWorkspaceMembers(ownerOnlyWs), 1)
  assert.equal(getActiveWorkspaceMembers(ownerOnlyWs)[0].role, 'owner')
})

test('filterWorkspacesForTeamSize dynamically filters across sizes 1..12, enforces authorization, and supports showAll mode', () => {
  const user = { id: 'u-me', email: 'me@utm.my' }

  // Build one authorized workspace for every team size from 1 to 12
  const makeWorkspace = (size) => ({
    id: `ws-size-${size}`,
    name: `Team of ${size}`,
    ownerId: 'u-me',
    source: 'workspace',
    members: [
      { id: 'u-me', name: 'Me', email: 'me@utm.my', role: 'owner', status: 'active' },
      ...Array.from({ length: size - 1 }, (_, i) => ({
        id: `u-${size}-${i + 1}`,
        name: `Member ${i + 1}`,
        email: `m${size}_${i + 1}@utm.my`,
        role: 'member',
        status: 'active'
      })),
      // Extra pending invite and removed member must NOT inflate the active count
      { id: null, name: `pending${size}@utm.my`, email: `pending${size}@utm.my`, role: 'member', status: 'invited' },
      { id: `u-rem-${size}`, name: 'Former', email: `former${size}@utm.my`, role: 'member', status: 'removed' }
    ]
  })

  const unauthorizedStrangerWs = {
    id: 'ws-stranger-4',
    name: 'Stranger Team 4',
    ownerId: 'u-other',
    source: 'workspace',
    members: [
      { id: 'u-other', email: 'other@utm.my', role: 'owner', status: 'active' },
      { id: 'u-a', email: 'a@utm.my', role: 'member', status: 'active' },
      { id: 'u-b', email: 'b@utm.my', role: 'member', status: 'active' },
      { id: 'u-c', email: 'c@utm.my', role: 'member', status: 'active' }
    ]
  }

  const unauthorizedPendingInviteeWs = {
    id: 'ws-pending-me-4',
    name: 'Pending Invite Team',
    ownerId: 'u-other',
    source: 'workspace',
    members: [
      { id: 'u-other', email: 'other@utm.my', role: 'owner', status: 'active' },
      { id: 'u-a', email: 'a@utm.my', role: 'member', status: 'active' },
      { id: 'u-b', email: 'b@utm.my', role: 'member', status: 'active' },
      { id: 'u-c', email: 'c@utm.my', role: 'member', status: 'active' },
      { id: 'u-me', email: 'me@utm.my', role: 'member', status: 'invited' }
    ]
  }

  const allWorkspaces = [
    ...Array.from({ length: 12 }, (_, idx) => makeWorkspace(idx + 1)),
    unauthorizedStrangerWs,
    unauthorizedPendingInviteeWs
  ]

  // Every team size 1..12 matches ONLY its exact active-member workspace
  for (let size = 1; size <= 12; size++) {
    const matched = filterWorkspacesForTeamSize(allWorkspaces, { teamSize: size, user, isDemoMode: false, showAll: false })
    assert.equal(matched.length, 1, `Expected exactly 1 match for team size ${size}`)
    assert.equal(matched[0].id, `ws-size-${size}`)
    assert.equal(matched[0].activeMemberCount, size)
    assert.equal(matched[0].matchesTeamSize, true)
  }

  // Non-matching team size returns empty list (empty state)
  const smallSubset = [makeWorkspace(1), makeWorkspace(2)]
  const noneForFour = filterWorkspacesForTeamSize(smallSubset, { teamSize: 4, user, isDemoMode: false, showAll: false })
  assert.equal(noneForFour.length, 0)

  // showAll returns all authorized workspaces with accurate matchesTeamSize flag
  const allForFour = filterWorkspacesForTeamSize(allWorkspaces, { teamSize: 4, user, isDemoMode: false, showAll: true })
  assert.equal(allForFour.length, 12)
  assert.equal(allForFour.some((w) => w.id === 'ws-stranger-4'), false)
  assert.equal(allForFour.some((w) => w.id === 'ws-pending-me-4'), false)
  assert.equal(allForFour.filter((w) => w.matchesTeamSize).length, 1)
  assert.equal(allForFour.find((w) => w.id === 'ws-size-4')?.matchesTeamSize, true)
  assert.equal(allForFour.find((w) => w.id === 'ws-size-2')?.matchesTeamSize, false)
})

test('Pending leave request keeps member counted until approved; approving drops workspace count immediately and multi-project creation reuses workspace', async () => {
  setActivePinia(createPinia())
  const store = useProjectStore()
  store.teamWorkspaces = [
    {
      id: 'ws-sync-3',
      name: 'AI Lab Group',
      ownerId: 'u-owner',
      source: 'workspace',
      members: [
        { id: 'u-owner', name: 'Owner', email: 'owner@utm.my', role: 'owner', status: 'active' },
        { id: 'demo-member', name: 'You', email: 'you@utm.my', role: 'member', status: 'active' },
        { id: 'u-wei', name: 'Wei', email: 'wei@utm.my', role: 'member', status: 'active' },
        { id: null, name: 'pending@utm.my', email: 'pending@utm.my', role: 'member', status: 'invited' }
      ]
    }
  ]
  store.workspacesLoaded = true

  // 3 active members (pending invitee excluded)
  assert.equal(
    filterWorkspacesForTeamSize(store.workspaceHierarchy, { teamSize: 3, isDemoMode: true }).length,
    1
  )
  assert.equal(
    filterWorkspacesForTeamSize(store.workspaceHierarchy, { teamSize: 4, isDemoMode: true }).length,
    0
  )

  // Member submits pending leave request -> STILL counted as 3 active members until approved
  const req = await store.requestLeaveWorkspace({ workspaceId: 'ws-sync-3', reason: 'Schedule conflict' })
  assert.equal(req.ok, true)
  assert.equal(
    filterWorkspacesForTeamSize(store.workspaceHierarchy, { teamSize: 3, isDemoMode: true }).length,
    1
  )

  // Creating 2 projects in the same workspace reuses workspaceId with zero duplicate workspaces
  const p1 = await store.addProject({ name: 'Lab 1', workspaceId: 'ws-sync-3', participantKeys: ['u-owner', 'demo-member', 'u-wei'] })
  const p2 = await store.addProject({ name: 'Lab 2', workspaceId: 'ws-sync-3', participantKeys: ['u-owner', 'u-wei'] })
  assert.ok(p1 && p2)
  assert.equal(store.teamWorkspaces.length, 1)
  assert.deepEqual(store.workspaceHierarchy[0].projectIds, [p1, p2])

  // Switch actor perspective to workspace owner -> approving revokes membership -> workspace now matches size 2 (not 3)
  store.teamWorkspaces[0].ownerId = 'demo-self'
  store.teamWorkspaces[0].members = [
    { id: 'demo-self', name: 'You', email: 'owner@utm.my', role: 'owner', status: 'active' },
    { id: 'demo-member', name: 'Aina', email: 'aina@utm.my', role: 'member', status: 'active' },
    { id: 'u-wei', name: 'Wei', email: 'wei@utm.my', role: 'member', status: 'active' },
    { id: null, name: 'pending@utm.my', email: 'pending@utm.my', role: 'member', status: 'invited' }
  ]
  const approved = await store.approveLeaveRequest(req.request.id)
  assert.equal(approved, true)
  assert.equal(
    filterWorkspacesForTeamSize(store.workspaceHierarchy, { teamSize: 3, isDemoMode: true }).length,
    0
  )
  assert.equal(
    filterWorkspacesForTeamSize(store.workspaceHierarchy, { teamSize: 2, isDemoMode: true }).length,
    1
  )
})

test('Changing team size invalidates incompatible selected workspace and Show All selection synchronises team size to actual roster', () => {
  const user = { id: 'u-me', email: 'me@utm.my' }
  const workspaces = [
    {
      id: 'ws-2',
      name: 'Duo Space',
      ownerId: 'u-me',
      source: 'workspace',
      members: [
        { id: 'u-me', name: 'Me', email: 'me@utm.my', role: 'owner', status: 'active' },
        { id: 'u-2', name: 'Aina', email: 'aina@utm.my', role: 'member', status: 'active' }
      ]
    },
    {
      id: 'ws-4',
      name: 'Quad Space',
      ownerId: 'u-me',
      source: 'workspace',
      members: [
        { id: 'u-me', name: 'Me', email: 'me@utm.my', role: 'owner', status: 'active' },
        { id: 'u-2', name: 'Aina', email: 'aina@utm.my', role: 'member', status: 'active' },
        { id: 'u-3', name: 'Wei', email: 'wei@utm.my', role: 'member', status: 'active' },
        { id: 'u-4', name: 'Haziq', email: 'haziq@utm.my', role: 'member', status: 'active' }
      ]
    }
  ]

  // User starts at team size 4 -> only Quad Space matches by default
  let teamSize = 4
  let selectedWsId = ''
  const defaultMatches = filterWorkspacesForTeamSize(workspaces, { teamSize, user })
  assert.deepEqual(defaultMatches.map((w) => w.id), ['ws-4'])

  // User toggles Show All and intentionally picks Duo Space (2 active members)
  const allShown = filterWorkspacesForTeamSize(workspaces, { teamSize, user, showAll: true })
  const duo = allShown.find((w) => w.id === 'ws-2')
  assert.equal(duo.matchesTeamSize, false)
  selectedWsId = duo.id
  const syncedMembers = getActiveWorkspaceMembers(duo)
  teamSize = countActiveWorkspaceMembers(duo)
  assert.equal(teamSize, 2)
  assert.deepEqual(syncedMembers.map((m) => m.name), ['Me', 'Aina'])

  // Later, user manually bumps teamSize to 5 -> incompatible Duo Space selection is cleared
  teamSize = 5
  const selectedAfterChange = filterWorkspacesForTeamSize(workspaces, { teamSize, user, showAll: true })
    .find((w) => w.id === selectedWsId)
  if (!selectedAfterChange || selectedAfterChange.activeMemberCount !== teamSize) {
    selectedWsId = ''
  }
  assert.equal(selectedWsId, '')
  assert.equal(filterWorkspacesForTeamSize(workspaces, { teamSize, user }).length, 0)
})
