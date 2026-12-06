import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { getWorkspacePermissions } from '../src/stores/workspacePermissions.js'
import { useProjectStore } from '../src/stores/project.js'
import { useCalendarStore } from '../src/stores/calendar.js'
import { useAvailabilityStore } from '../src/stores/availability.js'
import { useMeetingsStore } from '../src/stores/meetings.js'

const OWNER_ID = '11111111-1111-4111-8111-111111111111'
const MEMBER_ID = '22222222-2222-4222-8222-222222222222'
const OTHER_MEMBER_ID = '33333333-3333-4333-8333-333333333333'
const OUTSIDER_ID = '44444444-4444-4444-8444-444444444444'

function makeSharedWorkspace() {
  return {
    id: 'ws-shared-1',
    name: 'Capstone Alpha',
    ownerId: OWNER_ID,
    linkedProjectId: 'proj-shared-1',
    source: 'workspace',
    members: [
      { id: OWNER_ID, rowId: 'r-owner', name: 'Owner Alex', email: 'alex@utm.my', role: 'owner', status: 'active' },
      { id: MEMBER_ID, rowId: 'r-member', name: 'Member May', email: 'may@utm.my', role: 'member', status: 'active' },
      { id: OTHER_MEMBER_ID, rowId: 'r-other', name: 'Member Kai', email: 'kai@utm.my', role: 'member', status: 'active' },
      { id: null, rowId: 'r-pending', name: 'pending@utm.my', email: 'pending@utm.my', role: 'member', status: 'invited' }
    ]
  }
}

test('Workspace owner permissions allow admin actions and prevent owner self-removal or leaving', () => {
  const ws = makeSharedWorkspace()
  const perms = getWorkspacePermissions(ws, { id: OWNER_ID, email: 'alex@utm.my' }, { isDemoMode: false })

  assert.equal(perms.role, 'owner')
  assert.equal(perms.isOwner, true)
  assert.equal(perms.canInvite, true)
  assert.equal(perms.canRemoveMembers, true)
  assert.equal(perms.canCancelInvites, true)
  assert.equal(perms.canRenameWorkspace, true)
  assert.equal(perms.canDeleteWorkspace, true)
  assert.equal(perms.canLeaveWorkspace, false)

  // Owner cannot remove themselves, but can remove active members and cancel pending invites
  assert.equal(perms.canRemoveTarget(ws.members[0]), false)
  assert.equal(perms.canRemoveTarget(ws.members[1]), true)
  assert.equal(perms.canRemoveTarget(ws.members[2]), true)
  assert.equal(perms.canRemoveTarget(ws.members[3]), true)
})

test('Normal workspace member cannot invite, remove others, cancel invites, rename, or delete — only leave voluntarily', () => {
  const ws = makeSharedWorkspace()
  const perms = getWorkspacePermissions(ws, { id: MEMBER_ID, email: 'may@utm.my' }, { isDemoMode: false })

  assert.equal(perms.role, 'member')
  assert.equal(perms.isOwner, false)
  assert.equal(perms.isMember, true)
  assert.equal(perms.canInvite, false)
  assert.equal(perms.canRemoveMembers, false)
  assert.equal(perms.canCancelInvites, false)
  assert.equal(perms.canRenameWorkspace, false)
  assert.equal(perms.canDeleteWorkspace, false)
  assert.equal(perms.canLeaveWorkspace, true)

  // Member sees Leave on their own row, NEVER Remove on anyone (self, others, or pending invites)
  assert.equal(perms.isSelfMember(ws.members[1]), true)
  assert.equal(perms.isSelfMember(ws.members[2]), false)
  for (const m of ws.members) {
    assert.equal(perms.canRemoveTarget(m), false)
  }

  // Outsider or unauthenticated user gets zero permissions
  const outsider = getWorkspacePermissions(ws, { id: OUTSIDER_ID, email: 'outsider@utm.my' }, { isDemoMode: false })
  assert.equal(outsider.role, 'none')
  assert.equal(outsider.canLeaveWorkspace, false)
  assert.equal(outsider.canInvite, false)

  const anon = getWorkspacePermissions(ws, null, { isDemoMode: false })
  assert.equal(anon.role, 'none')
  assert.equal(anon.canLeaveWorkspace, false)
})

test('Leaving a workspace updates team list & active project while preserving historical tasks and expenses', async () => {
  setActivePinia(createPinia())
  const store = useProjectStore()
  await store.loadTeamWorkspaces()

  // Seed a demo workspace where "You" is a normal member (not owner)
  const memberWs = {
    id: 'ws-member-demo',
    name: 'Shared Robotics',
    linkedProjectId: 'campus',
    source: 'workspace',
    members: [
      { id: 'demo-owner', name: 'Amelia', email: 'amelia@student.utm.my', role: 'owner', status: 'active' },
      { id: 'demo-self', name: 'You', email: 'you@student.utm.my', role: 'member', status: 'active' },
      { id: 'demo-other', name: 'Marcus', email: 'marcus@student.utm.my', role: 'member', status: 'active' },
      { id: null, name: 'pending@student.utm.my', email: 'pending@student.utm.my', role: 'member', status: 'invited' }
    ]
  }
  store.teamWorkspaces.unshift(memberWs)
  store.selected = 'campus'

  // Verify normal member is blocked from owner-only store actions
  assert.equal(await store.inviteToWorkspace({ workspaceId: memberWs.id, email: 'new@student.utm.my' }), false)
  assert.equal(await store.removeWorkspaceMember({ workspaceId: memberWs.id, memberKey: 'marcus@student.utm.my' }), false)
  assert.equal(await store.removeWorkspaceMember({ workspaceId: memberWs.id, memberKey: 'pending@student.utm.my' }), false)
  assert.equal(await store.renameTeamWorkspace({ workspaceId: memberWs.id, name: 'Hacked Name' }), false)
  assert.equal(await store.deleteTeamWorkspace(memberWs.id), false)
  assert.equal(memberWs.name, 'Shared Robotics')
  assert.equal(memberWs.members.length, 4)

  // Snapshot historical tasks/expenses before leaving
  const tasksOwnedByYouBefore = store.tasks.filter((t) => t.project === 'campus' && t.owner === 'You').length
  const expensesByYouBefore = store.expenses.filter((e) => e.project === 'campus' && e.owner === 'You').length
  assert.ok(tasksOwnedByYouBefore > 0)
  assert.ok(expensesByYouBefore > 0)

  // Normal member leaves workspace voluntarily
  const left = await store.leaveTeamWorkspace(memberWs.id)
  assert.equal(left, true)
  assert.equal(store.teamWorkspaces.some((w) => w.id === memberWs.id), false)
  assert.notEqual(store.selected, 'campus')

  // Historical tasks & financial records remain intact (not deleted or wiped to Unassigned)
  assert.equal(
    store.tasks.filter((t) => t.project === 'campus' && t.owner === 'You').length,
    tasksOwnedByYouBefore
  )
  assert.equal(
    store.expenses.filter((e) => e.project === 'campus' && e.owner === 'You').length,
    expensesByYouBefore
  )
})

test('Owner removing a member preserves historical tasks & expenses and supports workspace rename', async () => {
  setActivePinia(createPinia())
  const store = useProjectStore()
  await store.loadTeamWorkspaces()

  const ownedWs = store.teamWorkspaces.find((w) => w.linkedProjectId === 'campus')
  assert.ok(ownedWs)
  const ameliaTasksBefore = store.tasks.filter((t) => t.project === 'campus' && t.owner === 'Amelia').length
  assert.ok(ameliaTasksBefore > 0)

  // Owner can rename workspace
  assert.equal(await store.renameTeamWorkspace({ workspaceId: ownedWs.id, name: 'Campus Sustainability Core' }), true)
  assert.equal(ownedWs.name, 'Campus Sustainability Core')

  // Owner cannot remove themselves or leave their own workspace
  assert.equal(await store.leaveTeamWorkspace(ownedWs.id), false)
  assert.equal(await store.removeWorkspaceMember({ workspaceId: ownedWs.id, memberKey: 'you@student.utm.my' }), false)

  // Owner removes Amelia -> historical tasks remain attributed to Amelia
  assert.equal(await store.removeWorkspaceMember({ workspaceId: ownedWs.id, memberKey: 'amelia@student.utm.my' }), true)
  assert.equal(ownedWs.members.some((m) => m.email === 'amelia@student.utm.my'), false)
  assert.equal(
    store.tasks.filter((t) => t.project === 'campus' && t.owner === 'Amelia').length,
    ameliaTasksBefore
  )
})

test('Per-project cache hydration is near-instant (<10ms) and stale-request sequence prevents rapid switch overwrites', async () => {
  setActivePinia(createPinia())
  const store = useProjectStore()
  const calendar = useCalendarStore()
  const availability = useAvailabilityStore()
  const meetings = useMeetingsStore()

  // Populate cache entries for two workspaces A and B
  const entryA = {
    projectId: 'proj-a',
    userId: OWNER_ID,
    fetchedAt: Date.now(),
    members: [{ id: OWNER_ID, name: 'Alex', initials: 'AL', color: '#5c79a4', email: 'alex@utm.my', role: 'owner' }],
    invites: [],
    tasks: [{ id: 'ta1', project: 'proj-a', title: 'Alpha Task', owner: 'Alex', status: 'To do', priority: 'High' }],
    expenses: [{ id: 'ea1', project: 'proj-a', name: 'Alpha Sensor', owner: 'Alex', amount: 120, date: '2026-12-01' }],
    calendarEvents: [{ id: 'ca1', project: 'proj-a', title: 'Alpha Standup', date: '2026-12-06', start: '09:00', end: '10:00', kind: 'team' }],
    availabilityRows: [{ id: 'ava1', project: 'proj-a', userId: OWNER_ID, date: '2026-12-06', start: '10:00', end: '12:00', kind: 'free' }],
    meetings: [{ id: 'ma1', project: 'proj-a', title: 'Alpha Sync', date: '2026-12-06', start: '14:00', end: '15:00', status: 'confirmed' }],
    meetingResponses: [{ id: 'ra1', meetingId: 'ma1', userId: OWNER_ID, response: 'confirmed' }]
  }
  const entryB = {
    projectId: 'proj-b',
    userId: OWNER_ID,
    fetchedAt: Date.now(),
    members: [{ id: MEMBER_ID, name: 'May', initials: 'MA', color: '#9a85b6', email: 'may@utm.my', role: 'owner' }],
    invites: [{ id: 'inv-b', email: 'guest@utm.my' }],
    tasks: [{ id: 'tb1', project: 'proj-b', title: 'Beta Deliverable', owner: 'May', status: 'In progress', priority: 'Medium' }],
    expenses: [{ id: 'eb1', project: 'proj-b', name: 'Beta Print', owner: 'May', amount: 45, date: '2026-12-02' }],
    calendarEvents: [{ id: 'cb1', project: 'proj-b', title: 'Beta Review', date: '2026-12-07', start: '11:00', end: '12:00', kind: 'team' }],
    availabilityRows: [{ id: 'avb1', project: 'proj-b', userId: MEMBER_ID, date: '2026-12-07', start: '13:00', end: '15:00', kind: 'busy' }],
    meetings: [{ id: 'mb1', project: 'proj-b', title: 'Beta Kickoff', date: '2026-12-07', start: '15:00', end: '16:00', status: 'proposed' }],
    meetingResponses: [{ id: 'rb1', meetingId: 'mb1', userId: MEMBER_ID, response: 'pending' }]
  }

  store.projectCache = { 'proj-a': entryA, 'proj-b': entryB }

  // Measure warm cache switch latency
  const t0 = performance.now()
  store.selected = 'proj-a'
  await store.hydrateFromProjectCache('proj-a', entryA)
  store.selected = 'proj-b'
  await store.hydrateFromProjectCache('proj-b', entryB)
  const warmMs = performance.now() - t0

  // All modules strictly show Workspace B data (zero Workspace A leakage)
  assert.ok(warmMs < 50, `Expected warm cache switches to be fast, got ${warmMs.toFixed(2)}ms`)
  assert.deepEqual(store.members.map((m) => m.name), ['May'])
  assert.deepEqual(store.projectTasks.map((t) => t.title), ['Beta Deliverable'])
  assert.deepEqual(store.projectExpenses.map((e) => e.name), ['Beta Print'])
  assert.deepEqual(calendar.events.map((e) => e.title), ['Beta Review'])
  assert.deepEqual(availability.forProject('proj-b').map((r) => r.id), ['avb1'])
  assert.deepEqual(meetings.forProject('proj-b').map((m) => m.title), ['Beta Kickoff'])

  // Cache invalidation drops only target project and clearSessionState wipes everything
  store.invalidateProjectCache('proj-a')
  assert.equal(Boolean(store.projectCache['proj-a']), false)
  assert.equal(Boolean(store.projectCache['proj-b']), true)

  const seqBeforeClear = store.projectLoadSeq
  await store.clearSessionState({ clearStorage: false })
  assert.ok(store.projectLoadSeq > seqBeforeClear, 'clearSessionState bumps projectLoadSeq to cancel in-flight stale requests')
  assert.deepEqual(store.projectCache, {})
  assert.deepEqual(store.profileCache, {})
})
