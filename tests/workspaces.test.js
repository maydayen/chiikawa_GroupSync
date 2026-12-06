import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { useProjectStore } from '../src/stores/project.js'

test('Your team workspaces load joined workspaces, support creating workspaces and inviting members with live headcount updates', async () => {
  setActivePinia(createPinia())
  const store = useProjectStore()

  const loaded = await store.loadTeamWorkspaces()
  assert.ok(loaded.length >= 3)
  assert.ok(store.matchingWorkspacesForSize(4).some(w => w.name === 'Sustainable Campus Team'))
  assert.ok(store.matchingWorkspacesForSize(3).some(w => w.name === 'Design Studio Squad'))
  assert.ok(store.matchingWorkspacesForSize(2).some(w => w.name === 'Lab Partner Pair'))

  // Create a brand new workspace (starts with 1 owner) and invite 2 teammates -> becomes 3-person workspace
  const created = await store.createTeamWorkspace({ name: 'Capstone Alpha' })
  assert.ok(created?.id)
  assert.equal(created.members.length, 1)
  assert.ok(store.matchingWorkspacesForSize(1).some(w => w.id === created.id))

  // Reject invalid & duplicate invites cleanly
  assert.equal(await store.inviteToWorkspace({ workspaceId: created.id, email: 'not-an-email' }), false)
  assert.equal(await store.inviteToWorkspace({ workspaceId: created.id, email: 'Aina@utm.my' }), true)
  assert.equal(created.members.find(m => m.email === 'aina@utm.my')?.status, 'invited')
  assert.equal(await store.inviteToWorkspace({ workspaceId: created.id, email: 'aina@utm.my' }), false)
  assert.equal(await store.inviteToWorkspace({ workspaceId: created.id, email: 'farid@utm.my' }), true)
  assert.equal(created.members.find(m => m.email === 'farid@utm.my')?.status, 'invited')

  // Confirming an invite switches status from pending ('invited') to active ('active')
  await store.acceptWorkspaceInvite(`ws-local-${created.id}::${encodeURIComponent('aina@utm.my')}`)
  assert.equal(created.members.find(m => m.email === 'aina@utm.my')?.status, 'active')

  assert.equal(created.members.length, 3)
  assert.ok(store.matchingWorkspacesForSize(3).some(w => w.id === created.id && w.name === 'Capstone Alpha'))
  assert.equal(store.matchingWorkspacesForSize(7).length, 0)

  // Removing a member updates count cleanly and protects owner
  const ownerKey = created.members[0].email || created.members[0].id
  assert.equal(await store.removeWorkspaceMember({ workspaceId: created.id, memberKey: ownerKey }), false)
  assert.equal(await store.removeWorkspaceMember({ workspaceId: created.id, memberKey: 'farid@utm.my' }), true)
  assert.equal(created.members.length, 2)

  // Deleting a team removes it from joinedWorkspaces and headcount matching
  assert.equal(await store.deleteTeamWorkspace(created.id), true)
  assert.equal(store.joinedWorkspaces.some(w => w.id === created.id), false)
  assert.equal(store.matchingWorkspacesForSize(2).some(w => w.id === created.id), false)
})

test('saveContributionSetup preserves assigned workspace members instead of generic placeholders', async () => {
  setActivePinia(createPinia())
  const store = useProjectStore()
  await store.loadTeamWorkspaces()

  const ws = store.matchingWorkspacesForSize(3)[0]
  const ok = store.saveContributionSetup({
    content: 'Build mobile app and API for sustainability metrics.',
    teamSize: 3,
    assignedMembers: ws.members
  })
  assert.equal(ok, true)
  assert.equal(store.teamSize, 3)
  assert.deepEqual(store.members.map(m => m.name), ws.members.map(m => m.name))
})
