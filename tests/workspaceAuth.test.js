import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import {
  isAuthorizedProject,
  filterAuthorizedProjects,
  hasProjectMembership,
  isAuthorizedWorkspace,
  filterAuthorizedWorkspaces,
  clearAccountStorageCaches
} from '../src/stores/workspaceAuth.js'
import { useProjectStore } from '../src/stores/project.js'
import { useCalendarStore } from '../src/stores/calendar.js'
import { useAvailabilityStore } from '../src/stores/availability.js'
import { useMeetingsStore } from '../src/stores/meetings.js'
import { useAskSyncyStore } from '../src/stores/askSyncy.js'
import { fetchLiveProjectSnapshot } from '../server/rag.js'

const MAYYAN = '11111111-1111-4111-8111-111111111111'
const JS_CHEW = '22222222-2222-4222-8222-222222222222'
const NJUNWEI = '33333333-3333-4333-8333-333333333333'
const TOH = '44444444-4444-4444-8444-444444444444'

const PROJ_OWNED = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const PROJ_SHARED_ACCEPTED = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const PROJ_ISHOWSPEED = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const PROJ_PENDING_INVITE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'

test('Project authorisation allows owners and accepted members, and denies unrelated, pending-invite, and unauthenticated users', () => {
  const rawProjects = [
    { id: PROJ_OWNED, name: 'My Capstone', owner_id: MAYYAN },
    { id: PROJ_SHARED_ACCEPTED, name: 'Accepted Team Project', owner_id: JS_CHEW },
    {
      id: PROJ_ISHOWSPEED,
      name: 'ISHOWSPEED',
      owner_id: JS_CHEW,
      project_members: [{ user_id: JS_CHEW }, { user_id: NJUNWEI }, { user_id: TOH }]
    },
    {
      id: PROJ_PENDING_INVITE,
      name: 'Pending Invite Only',
      owner_id: NJUNWEI,
      project_members: [{ user_id: NJUNWEI }]
    }
  ]

  // Only PROJ_SHARED_ACCEPTED is an accepted membership row for MAYYAN.
  const acceptedIds = new Set([PROJ_SHARED_ACCEPTED])

  // 1. Project owner accesses their own project
  assert.equal(isAuthorizedProject(rawProjects[0], MAYYAN, acceptedIds), true)

  // 2. Accepted team member accesses shared project
  assert.equal(isAuthorizedProject(rawProjects[1], MAYYAN, acceptedIds), true)

  // 3. Unrelated user (mayyanlee3004) denied access to ISHOWSPEED
  assert.equal(isAuthorizedProject(rawProjects[2], MAYYAN, acceptedIds), false)
  assert.equal(
    hasProjectMembership(
      [{ user_id: JS_CHEW }, { user_id: NJUNWEI }, { user_id: TOH }],
      MAYYAN,
      JS_CHEW
    ),
    false
  )

  // 4. Pending invite recipient denied access before acceptance
  assert.equal(isAuthorizedProject(rawProjects[3], MAYYAN, acceptedIds), false)

  // 5. Unauthenticated user denied access to all projects
  assert.deepEqual(filterAuthorizedProjects(rawProjects, '', acceptedIds), [])
  assert.deepEqual(filterAuthorizedProjects(rawProjects, null, acceptedIds), [])

  // Filter leaves strictly owned + accepted-member projects
  const allowed = filterAuthorizedProjects(rawProjects, MAYYAN, acceptedIds)
  assert.deepEqual(
    allowed.map((p) => p.id),
    [PROJ_OWNED, PROJ_SHARED_ACCEPTED]
  )
})

test('Workspace authorisation requires ownership or active membership and blocks pending invites', () => {
  const workspaces = [
    { id: 'ws-owned', name: 'My Team', owner_id: MAYYAN, members: [] },
    {
      id: 'ws-active',
      name: 'Accepted Squad',
      owner_id: JS_CHEW,
      members: [
        { user_id: JS_CHEW, status: 'active' },
        { user_id: MAYYAN, status: 'active' }
      ]
    },
    {
      id: 'ws-pending',
      name: 'ISHOWSPEED Squad',
      owner_id: JS_CHEW,
      members: [
        { user_id: JS_CHEW, status: 'active' },
        { user_id: MAYYAN, status: 'invited' }
      ]
    },
    {
      id: 'ws-other',
      name: 'Other Team',
      owner_id: NJUNWEI,
      members: [{ user_id: NJUNWEI, status: 'active' }, { user_id: TOH, status: 'active' }]
    }
  ]

  assert.equal(isAuthorizedWorkspace(workspaces[0], MAYYAN), true)
  assert.equal(isAuthorizedWorkspace(workspaces[1], MAYYAN), true)
  assert.equal(isAuthorizedWorkspace(workspaces[2], MAYYAN), false)
  assert.equal(isAuthorizedWorkspace(workspaces[3], MAYYAN), false)
  assert.deepEqual(
    filterAuthorizedWorkspaces(workspaces, MAYYAN).map((w) => w.id),
    ['ws-owned', 'ws-active']
  )
  assert.deepEqual(filterAuthorizedWorkspaces(workspaces, ''), [])
})

test('Account sign-out / switch clears account-scoped caches and all Pinia stores without deleting UI preferences', async () => {
  const map = new Map([
    ['synkita:selected-project', PROJ_ISHOWSPEED],
    [`synkita:selected-project:${JS_CHEW}`, PROJ_ISHOWSPEED],
    ['synkita:task-event-links', '{"c":{"1":"e1"}}'],
    ['synkita:event-colors', '{"e1":"#fff"}'],
    [`synkita:td-reports:${PROJ_ISHOWSPEED}`, '[{"id":"r1"}]'],
    ['synkita:profile-prefs', '{"theme":"midnight-aurora"}'],
    ['synkita:sidebar-width', '240']
  ])
  const mockStorage = {
    get length() { return map.size },
    key(i) { return Array.from(map.keys())[i] ?? null },
    getItem(k) { return map.has(k) ? map.get(k) : null },
    setItem(k, v) { map.set(k, String(v)) },
    removeItem(k) { map.delete(k) }
  }

  clearAccountStorageCaches(mockStorage)

  assert.equal(mockStorage.getItem('synkita:selected-project'), null)
  assert.equal(mockStorage.getItem(`synkita:selected-project:${JS_CHEW}`), null)
  assert.equal(mockStorage.getItem('synkita:task-event-links'), null)
  assert.equal(mockStorage.getItem('synkita:event-colors'), null)
  assert.equal(mockStorage.getItem(`synkita:td-reports:${PROJ_ISHOWSPEED}`), null)
  // UI preferences remain intact
  assert.equal(mockStorage.getItem('synkita:profile-prefs'), '{"theme":"midnight-aurora"}')
  assert.equal(mockStorage.getItem('synkita:sidebar-width'), '240')

  // Verify Pinia session reset wipes cross-account store data
  setActivePinia(createPinia())
  const project = useProjectStore()
  const calendar = useCalendarStore()
  const availability = useAvailabilityStore()
  const meetings = useMeetingsStore()
  const askSyncy = useAskSyncyStore()

  project.projects = [{ id: PROJ_ISHOWSPEED, name: 'ISHOWSPEED' }]
  project.selected = PROJ_ISHOWSPEED
  project.members = [{ id: JS_CHEW, name: 'JS Chew' }]
  project.tasks = [{ id: 't1', project: PROJ_ISHOWSPEED, title: 'Secret task' }]
  project.expenses = [{ id: 'e1', project: PROJ_ISHOWSPEED, name: 'Secret expense', amount: 99 }]
  project.teamWorkspaces = [{ id: 'ws-1', name: 'ISHOWSPEED' }]
  project.sharedLoadedFor = JS_CHEW
  calendar.events = [{ id: 'ev1', project: PROJ_ISHOWSPEED, title: 'Secret meeting' }]
  availability.rows = [{ id: 'a1', project: PROJ_ISHOWSPEED, userId: JS_CHEW }]
  meetings.meetings = [{ id: 'm1', project: PROJ_ISHOWSPEED, title: 'Secret sync' }]
  askSyncy.messagesByProject[PROJ_ISHOWSPEED] = [{ id: 'msg1', content: 'Private AI chat' }]

  await project.clearSessionState({ clearStorage: false })

  assert.deepEqual(project.projects, [])
  assert.deepEqual(project.members, [])
  assert.deepEqual(project.tasks, [])
  assert.deepEqual(project.expenses, [])
  assert.deepEqual(project.teamWorkspaces, [])
  assert.equal(project.sharedLoadedFor, '')
  assert.deepEqual(calendar.events, [])
  assert.deepEqual(availability.rows, [])
  assert.deepEqual(meetings.meetings, [])
  assert.deepEqual(askSyncy.messagesByProject, {})
})

test('Server RAG fetchLiveProjectSnapshot enforces authenticated ownership/membership and blocks unauthorised project reads', async () => {
  const makeMockSupabase = ({ userId, projectRow, members }) => ({
    auth: {
      async getUser() {
        return userId ? { data: { user: { id: userId } }, error: null } : { data: { user: null }, error: null }
      }
    },
    from(table) {
      const chain = {
        select() { return chain },
        eq() { return chain },
        in() { return chain },
        order() { return chain },
        limit() { return chain },
        maybeSingle() {
          if (table === 'projects') return Promise.resolve({ data: projectRow, error: null })
          return Promise.resolve({ data: null, error: null })
        },
        then(resolve, reject) {
          if (table === 'project_members') return Promise.resolve({ data: members, error: null }).then(resolve, reject)
          if (table === 'profiles') return Promise.resolve({ data: [], error: null }).then(resolve, reject)
          return Promise.resolve({ data: [], error: null }).then(resolve, reject)
        }
      }
      return chain
    }
  })

  // Unauthenticated request -> 401
  const unauthClient = makeMockSupabase({ userId: null, projectRow: null, members: [] })
  await assert.rejects(
    () => fetchLiveProjectSnapshot({ projectId: PROJ_ISHOWSPEED, supabaseClient: unauthClient }),
    (err) => err.status === 401
  )

  // Unrelated user (even if permissive RLS returned the project row!) -> 403
  const leakyRlsClient = makeMockSupabase({
    userId: MAYYAN,
    projectRow: { id: PROJ_ISHOWSPEED, name: 'ISHOWSPEED', owner_id: JS_CHEW, budget: 100 },
    members: [{ user_id: JS_CHEW }, { user_id: NJUNWEI }, { user_id: TOH }]
  })
  await assert.rejects(
    () => fetchLiveProjectSnapshot({ projectId: PROJ_ISHOWSPEED, supabaseClient: leakyRlsClient }),
    (err) => err.status === 403
  )

  // Accepted member -> succeeds with supabase_live
  const memberClient = makeMockSupabase({
    userId: MAYYAN,
    projectRow: { id: PROJ_SHARED_ACCEPTED, name: 'Accepted Team', owner_id: JS_CHEW, budget: 250 },
    members: [{ user_id: JS_CHEW, role: 'owner' }, { user_id: MAYYAN, role: 'member' }]
  })
  const memberSnap = await fetchLiveProjectSnapshot({ projectId: PROJ_SHARED_ACCEPTED, supabaseClient: memberClient })
  assert.equal(memberSnap.dataSource, 'supabase_live')
  assert.equal(memberSnap.project.name, 'Accepted Team')

  // Owner -> succeeds with supabase_live
  const ownerClient = makeMockSupabase({
    userId: MAYYAN,
    projectRow: { id: PROJ_OWNED, name: 'My Capstone', owner_id: MAYYAN, budget: 500 },
    members: [{ user_id: MAYYAN, role: 'owner' }]
  })
  const ownerSnap = await fetchLiveProjectSnapshot({ projectId: PROJ_OWNED, supabaseClient: ownerClient })
  assert.equal(ownerSnap.dataSource, 'supabase_live')
  assert.equal(ownerSnap.project.name, 'My Capstone')
})
