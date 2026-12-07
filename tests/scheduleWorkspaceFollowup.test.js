import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createPinia, setActivePinia } from 'pinia'
import {
  partitionDayEventsForRange,
  layoutEventsInRange,
  clusterAndCapOverlappingEvents,
  formatOutsideHoursLabel
} from '../src/features/meetings/calendar.js'
import {
  resolveProjectParentWorkspaceId,
  projectsForWorkspace,
  groupProjectsByWorkspace,
  inspectWorkspaceProjectAssociations
} from '../src/stores/workspaceHierarchy.js'
import { useProjectStore } from '../src/stores/project.js'

const DAY_START = 7 * 60   // 07:00
const DAY_END = 21 * 60    // 21:00

test('1. Overlapping events cap to maxVisibleLanes and surface a +N more badge containing all overlapping events', () => {
  const overlapping = [
    { id: 'e1', title: 'Project Setup and Initial Architecture', date: '2026-12-10', start: '10:00', end: '12:00', owner: 'Jun Wei', kind: 'team-tasks' },
    { id: 'e2', title: 'Database Schema Design', date: '2026-12-10', start: '10:00', end: '11:30', owner: 'May Yan', kind: 'team-tasks' },
    { id: 'e3', title: 'UI Wireframe Polish', date: '2026-12-10', start: '10:30', end: '12:00', owner: 'Aina', kind: 'team-tasks' },
    { id: 'e4', title: 'API Contract Review', date: '2026-12-10', start: '10:45', end: '11:45', owner: 'Toh Shee Thong', kind: 'team-tasks' }
  ]

  const placed = layoutEventsInRange(overlapping, DAY_START, DAY_END)
  // Without capping, all 4 squeeze into 4 tiny columns
  assert.equal(placed[0].columns, 4)

  // With Week view cap of 2 visible lanes, events keep readable width and emit "+2 more"
  const { visibleEvents, overflowBadges } = clusterAndCapOverlappingEvents(placed, 2)
  assert.equal(visibleEvents.length, 2)
  assert.ok(visibleEvents.every((ev) => ev.displayColumns === 2))
  assert.equal(overflowBadges.length, 1)
  assert.equal(overflowBadges[0].hiddenCount, 2)
  assert.equal(overflowBadges[0].label, '+2 more')
  // Popover receives ALL 4 overlapping events (including different members' legitimate events)
  assert.equal(overflowBadges[0].allEvents.length, 4)
  assert.deepEqual(
    overflowBadges[0].allEvents.map((e) => e.id).sort(),
    ['e1', 'e2', 'e3', 'e4']
  )

  // Two side-by-side events fit cleanly within 2 lanes with zero overflow badge
  const twoPlaced = layoutEventsInRange(overlapping.slice(0, 2), DAY_START, DAY_END)
  const twoCapped = clusterAndCapOverlappingEvents(twoPlaced, 2)
  assert.equal(twoCapped.visibleEvents.length, 2)
  assert.equal(twoCapped.overflowBadges.length, 0)
})

test('2. Daytime range exposes View evening/earlier indicators for both partial boundary-crossing and fully outside events', () => {
  const lateCrossing = {
    id: 'e-2015',
    title: 'Project Setup and Initial Architecture',
    date: '2026-12-10',
    start: '20:15',
    end: '22:00',
    kind: 'team-tasks'
  }
  const partLate = partitionDayEventsForRange([lateCrossing], DAY_START, DAY_END)
  assert.equal(partLate.after.length, 0)
  assert.equal(partLate.extendsAfter.length, 1)
  assert.equal(partLate.visible[0].clippedBottom, true)
  assert.equal(
    formatOutsideHoursLabel(partLate.after.length, partLate.extendsAfter.length, 'after'),
    'View evening events'
  )
  // Original stored times must not be mutated
  assert.equal(lateCrossing.start, '20:15')
  assert.equal(lateCrossing.end, '22:00')

  const earlyCrossing = {
    id: 'e-0600',
    title: 'Early Deploy',
    date: '2026-12-10',
    start: '06:00',
    end: '08:00',
    kind: 'team-tasks'
  }
  const partEarly = partitionDayEventsForRange([earlyCrossing], DAY_START, DAY_END)
  assert.equal(partEarly.before.length, 0)
  assert.equal(partEarly.extendsBefore.length, 1)
  assert.equal(
    formatOutsideHoursLabel(partEarly.before.length, partEarly.extendsBefore.length, 'before'),
    'View earlier events'
  )

  // Fully outside evening events still display "+N evening events"
  const fullyLate = [
    { id: 'l1', title: 'Late sync', date: '2026-12-10', start: '21:15', end: '22:00', kind: 'team' },
    { id: 'l2', title: 'Night qa', date: '2026-12-10', start: '22:15', end: '23:00', kind: 'team-tasks' }
  ]
  const partFullyLate = partitionDayEventsForRange(fullyLate, DAY_START, DAY_END)
  assert.equal(partFullyLate.after.length, 2)
  assert.equal(partFullyLate.extendsAfter.length, 2)
  assert.equal(
    formatOutsideHoursLabel(partFullyLate.after.length, partFullyLate.extendsAfter.length, 'after'),
    '+2 evening events'
  )
})

test('3. Strict single-parent workspace hierarchy prevents CampusPulse appearing under both Smart Campus and ILMU', () => {
  const sharedMembers = [
    { id: 'u1', name: 'May Yan', email: 'may@utm.my', role: 'owner', status: 'active' },
    { id: 'u2', name: 'Jun Wei', email: 'jw@utm.my', role: 'member', status: 'active' },
    { id: 'u3', name: 'Toh Shee Thong', email: 'tst@utm.my', role: 'member', status: 'active' },
    { id: 'u4', name: 'JS Chew', email: 'js@utm.my', role: 'member', status: 'active' }
  ]

  const workspaces = [
    {
      id: 'ws-smart-campus',
      name: 'Smart Campus',
      ownerId: 'u1',
      source: 'workspace',
      linkedProjectId: 'proj-campuspulse', // stale legacy link!
      members: sharedMembers
    },
    {
      id: 'ws-ilmu',
      name: 'ILMU',
      ownerId: 'u1',
      source: 'workspace',
      linkedProjectId: 'proj-campuspulse',
      members: sharedMembers
    },
    {
      id: 'proj-proj-campuspulse',
      name: 'CampusPulse',
      ownerId: 'u1',
      source: 'project',
      linkedProjectId: 'proj-campuspulse',
      members: sharedMembers
    }
  ]

  const projects = [
    { id: 'proj-campuspulse', name: 'CampusPulse', workspaceId: 'ws-ilmu' }
  ]

  // Authoritative parent must be ILMU (explicit workspaceId)
  assert.equal(resolveProjectParentWorkspaceId(projects[0], workspaces), 'ws-ilmu')
  assert.deepEqual(projectsForWorkspace(workspaces[0], projects, workspaces).map((p) => p.id), [])
  assert.deepEqual(projectsForWorkspace(workspaces[1], projects, workspaces).map((p) => p.id), ['proj-campuspulse'])

  const grouped = groupProjectsByWorkspace(workspaces, projects)
  // Virtual obsolete 'source: project' placeholder is omitted, while BOTH real workspaces stay distinct (never auto-merged!)
  assert.equal(grouped.length, 2)
  assert.deepEqual(grouped.map((g) => g.id), ['ws-smart-campus', 'ws-ilmu'])

  // CampusPulse appears under AT MOST ONE workspace
  const occurrences = grouped.flatMap((g) => g.projectIds).filter((id) => id === 'proj-campuspulse')
  assert.equal(occurrences.length, 1)
  assert.deepEqual(grouped.find((g) => g.id === 'ws-ilmu').projectIds, ['proj-campuspulse'])
  assert.deepEqual(grouped.find((g) => g.id === 'ws-smart-campus').projectIds, [])

  // Read-only diagnostic flags the redundant legacy links with manual approval required
  const report = inspectWorkspaceProjectAssociations(workspaces, projects)
  assert.equal(report.requiresManualApproval, true)
  assert.equal(report.dualLinkedProjects.length, 1)
  assert.equal(report.dualLinkedProjects[0].authoritativeWorkspaceId, 'ws-ilmu')
  const staleWorkspaceLink = report.redundantLegacyLinks.find((r) => r.workspaceId === 'ws-smart-campus')
  assert.ok(staleWorkspaceLink)
  assert.equal(staleWorkspaceLink.staleLinkedProjectId, 'proj-campuspulse')
})

test('4. Workspace renaming is owner-only, validated (1-50 chars), and never renames projects or mutates IDs/members', async () => {
  setActivePinia(createPinia())
  const store = useProjectStore()
  await store.loadTeamWorkspaces()

  const projId = await store.addProject({
    name: 'CampusPulse',
    course: 'SECV3032',
    budget: 300,
    createWorkspaceName: 'Smart Campus'
  })
  const ws = store.teamWorkspaces.find((w) => w.name === 'Smart Campus')
  assert.ok(ws)
  const originalId = ws.id
  const originalMemberCount = ws.members.length
  const wsCountBefore = store.teamWorkspaces.length

  // Empty name rejected
  assert.equal(await store.renameTeamWorkspace({ workspaceId: ws.id, name: '   ' }), false)
  assert.equal(ws.name, 'Smart Campus')

  // >50 chars rejected
  assert.equal(await store.renameTeamWorkspace({ workspaceId: ws.id, name: 'A'.repeat(51) }), false)
  assert.equal(ws.name, 'Smart Campus')

  // Valid owner rename updates workspace name ONLY
  assert.equal(await store.renameTeamWorkspace({ workspaceId: ws.id, name: 'Group 4 Core Team' }), true)
  assert.equal(ws.name, 'Group 4 Core Team')
  assert.equal(ws.id, originalId)
  assert.equal(ws.members.length, originalMemberCount)
  assert.equal(store.teamWorkspaces.length, wsCountBefore)
  // Associated project name MUST remain untouched
  const proj = store.projects.find((p) => p.id === projId)
  assert.equal(proj.name, 'CampusPulse')

  // Non-owner cannot rename
  const memberOnlyWs = {
    id: 'ws-member-only',
    name: 'External Team',
    ownerId: 'someone-else',
    source: 'workspace',
    members: [
      { id: 'someone-else', name: 'Lead', email: 'lead@utm.my', role: 'owner', status: 'active' },
      { id: 'demo-user', name: 'You', email: 'you@utm.my', role: 'member', status: 'active' }
    ]
  }
  store.teamWorkspaces.push(memberOnlyWs)
  assert.equal(await store.renameTeamWorkspace({ workspaceId: memberOnlyWs.id, name: 'Hacked Name' }), false)
  assert.equal(memberOnlyWs.name, 'External Team')

  // Legacy project-derived virtual workspace must NOT rename the underlying project
  const legacyVirtual = {
    id: 'proj-' + projId,
    name: 'CampusPulse',
    ownerId: ws.ownerId,
    source: 'project',
    linkedProjectId: projId,
    members: ws.members
  }
  store.teamWorkspaces.push(legacyVirtual)
  assert.equal(await store.renameTeamWorkspace({ workspaceId: legacyVirtual.id, name: 'Should Not Rename Project' }), false)
  assert.equal(proj.name, 'CampusPulse')
})

test('5. Schedule UI, Icon registry, and App workspace rename markup expose all required follow-up controls', () => {
  const meetingsVue = readFileSync(new URL('../src/features/meetings/MeetingsPage.vue', import.meta.url), 'utf8')
  const iconVue = readFileSync(new URL('../src/components/Icon.vue', import.meta.url), 'utf8')
  const appVue = readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')

  // Daily agenda expand icon & modal
  assert.match(iconVue, /\bMaximize2\b/)
  assert.match(meetingsVue, /class="icon-button agenda-expand-btn"/)
  assert.match(meetingsVue, /ref="agendaDialog"/)
  assert.match(meetingsVue, /class="agenda-count-pill"/)

  // Overlap +N more pill & popover dialog
  assert.match(meetingsVue, /class="overlap-more-pill"/)
  assert.match(meetingsVue, /ref="overlapDialog"/)

  // Outside-hours bars sit outside .calendar-scroll so evening indicators stay visible
  const scrollIdx = meetingsVue.indexOf('<div class="calendar-scroll"')
  const topBarIdx = meetingsVue.indexOf('outside-hours-top')
  const bottomBarIdx = meetingsVue.indexOf('outside-hours-bottom')
  assert.ok(topBarIdx > 0 && topBarIdx < scrollIdx, 'Top outside-hours bar should sit above calendar-scroll')
  assert.ok(bottomBarIdx > scrollIdx, 'Bottom outside-hours bar should sit below calendar-scroll')

  // Workspace rename controls with validation & Escape cancel
  assert.match(appVue, /class="ws-rename-btn"/)
  assert.match(appVue, /class="ws-rename-form"/)
  assert.match(appVue, /@keydown\.esc\.stop="cancelRenameWorkspace"/)
  assert.match(appVue, /class="ws-rename-error"/)
  assert.match(appVue, /maxlength="50"/)
})
