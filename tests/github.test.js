import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { EventEmitter } from 'node:events'
import {
  parseRepoInput,
  encryptSessionPayload,
  decryptSessionPayload,
  verifyWebhookSignature,
  recordDeliveryId,
  mapPullRequestStatus,
  normalizeWebhookEvent,
  fetchRepositorySyncData,
  handleGithubPayload,
  handleNodeGithubRequest
} from '../server/github.js'
import { handleAnalysisPayload } from '../server/ilmu.js'
import {
  extractTaskCodes,
  matchGithubUserToMember,
  aggregateFileContributions,
  aggregateModuleContributions,
  buildMemberStats,
  linkGithubToTasks,
  detectWorkloadImbalances,
  computeGithubCompletionPercent,
  buildMemberWorkSummary
} from '../src/stores/githubAnalytics.js'
import { createDemoGithubData } from '../src/stores/githubDemo.js'

function mockResponse(data, { status = 200, headers = {} } = {}) {
  const map = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]))
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (k) => map.get(String(k).toLowerCase()) ?? null
    },
    json: async () => data
  }
}

test('GitHub account session encryption, status, revocation, and disconnect', async () => {
  const payload = { accessToken: 'gho_secret_token', user: { id: 1, login: 'amelia-t', name: 'Amelia' } }
  const encrypted = encryptSessionPayload(payload, { sessionSecret: 'test-secret' })
  assert.ok(!encrypted.includes('gho_secret_token'))
  assert.deepEqual(decryptSessionPayload(encrypted, { sessionSecret: 'test-secret' }), payload)

  const statusRes = await handleGithubPayload({ action: 'status' }, {
    session: payload,
    config: { clientId: 'cid', clientSecret: 'csec' }
  })
  assert.equal(statusRes.connected, true)
  assert.equal(statusRes.user.login, 'amelia-t')
  assert.equal(statusRes.oauthConfigured, true)

  const revokedRes = await handleGithubPayload({ action: 'status', verify: true }, {
    session: payload,
    fetchImpl: async () => mockResponse({ message: 'Bad credentials' }, { status: 401 })
  })
  assert.equal(revokedRes.connected, false)
  assert.equal(revokedRes.revoked, true)

  const disc = await handleGithubPayload({ action: 'disconnect' }, { session: payload })
  assert.equal(disc.connected, false)
  assert.equal(disc.clearCookie, true)
})

test('parseRepoInput validates slugs/URLs and enforces permissions and rate limits', async () => {
  assert.deepEqual(parseRepoInput('https://github.com/utm-team/synckita.git'), {
    owner: 'utm-team',
    repo: 'synckita',
    fullName: 'utm-team/synckita'
  })
  assert.deepEqual(parseRepoInput('utm-team/synckita'), {
    owner: 'utm-team',
    repo: 'synckita',
    fullName: 'utm-team/synckita'
  })
  assert.throws(() => parseRepoInput('not a repo'), err => err.status === 400)

  // Private repository without token must reject
  await assert.rejects(
    () => fetchRepositorySyncData('utm-team/private-repo', {
      token: '',
      fetchImpl: async () => mockResponse({ full_name: 'utm-team/private-repo', private: true }, { status: 200 })
    }),
    err => err.status === 403
  )

  // Rate limit 403 with remaining=0 maps to 429
  await assert.rejects(
    () => fetchRepositorySyncData('utm-team/public-repo', {
      fetchImpl: async () => mockResponse(
        { message: 'API rate limit exceeded' },
        { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' } }
      )
    }),
    err => err.status === 429 && err.code === 'GITHUB_RATE_LIMIT'
  )
})

test('fetchRepositorySyncData retrieves paginated commits, files, PRs, reviews, and contributors', async () => {
  const routes = new Map([
    ['https://api.github.com/repos/org/app', mockResponse({
      full_name: 'org/app',
      name: 'app',
      owner: { login: 'org' },
      private: false,
      visibility: 'public',
      default_branch: 'main',
      updated_at: '2026-12-04T10:00:00Z',
      html_url: 'https://github.com/org/app'
    })],
    ['https://api.github.com/repos/org/app/contributors?per_page=100', mockResponse([
      { login: 'alice', avatar_url: '', html_url: 'https://github.com/alice', contributions: 4 }
    ])],
    ['https://api.github.com/repos/org/app/commits?per_page=20', mockResponse([
      { sha: 'sha1', commit: { message: 'SK-101: Init auth', author: { name: 'Alice', date: '2026-12-03T10:00:00Z' } }, author: { login: 'alice' }, html_url: 'https://github.com/org/app/commit/sha1' }
    ], {
      headers: { link: '<https://api.github.com/repos/org/app/commits?page=2>; rel="next"' }
    })],
    ['https://api.github.com/repos/org/app/commits?page=2', mockResponse([
      { sha: 'sha2', commit: { message: 'Fix db pool', author: { name: 'Bob', date: '2026-12-04T10:00:00Z' } }, author: { login: 'bob' }, html_url: 'https://github.com/org/app/commit/sha2' }
    ])],
    ['https://api.github.com/repos/org/app/commits/sha1', mockResponse({
      stats: { additions: 50, deletions: 5 },
      files: [{ filename: 'src/auth/login.js', status: 'added', additions: 50, deletions: 5 }]
    })],
    ['https://api.github.com/repos/org/app/commits/sha2', mockResponse({
      stats: { additions: 12, deletions: 3 },
      files: [{ filename: 'src/auth/login.js', status: 'modified', additions: 12, deletions: 3 }]
    })],
    ['https://api.github.com/repos/org/app/pulls?state=all&per_page=20', mockResponse([{ number: 7 }])],
    ['https://api.github.com/repos/org/app/pulls/7', mockResponse({
      number: 7,
      title: 'SK-101: Auth PR',
      body: 'Implements login',
      state: 'open',
      user: { login: 'alice' },
      head: { ref: 'feature/sk-101' },
      base: { ref: 'main' },
      created_at: '2026-12-03T11:00:00Z',
      updated_at: '2026-12-04T11:00:00Z',
      changed_files: 1,
      additions: 62,
      deletions: 8,
      html_url: 'https://github.com/org/app/pull/7'
    })],
    ['https://api.github.com/repos/org/app/pulls/7/files?per_page=100', mockResponse([{ filename: 'src/auth/login.js', additions: 62, deletions: 8 }])],
    ['https://api.github.com/repos/org/app/pulls/7/reviews?per_page=100', mockResponse([
      { id: 99, user: { login: 'bob' }, state: 'APPROVED', body: 'LGTM', submitted_at: '2026-12-04T11:00:00Z' }
    ])]
  ])

  const synced = await fetchRepositorySyncData('org/app', {
    fetchImpl: async (url) => routes.get(url) || mockResponse({ message: `Missing mock ${url}` }, { status: 404 })
  })

  assert.equal(synced.repository.fullName, 'org/app')
  assert.equal(synced.repository.totalCommits, 4)
  assert.equal(synced.commits.length, 2)
  assert.equal(synced.fileChanges.length, 2)
  assert.equal(synced.pullRequests.length, 1)
  assert.equal(synced.pullRequests[0].status, 'Approved')
  assert.equal(synced.reviews.length, 1)
})

test('multi-contributor file tracking, member matching, PR statuses, and non-auto-completing task linking', () => {
  const members = [
    { name: 'You', initials: 'YL', color: '#5c79a4' },
    { name: 'Amelia', initials: 'AT', color: '#9a85b6' },
    { name: 'Marcus', initials: 'ML', color: '#629a91' },
    { name: 'Sarah', initials: 'SK', color: '#c69a5c' }
  ]
  const aliases = { You: 'you-dev', Amelia: 'amelia-t', Marcus: 'marcus-l', Sarah: 'sarah-k' }
  const demo = createDemoGithubData()

  assert.equal(matchGithubUserToMember('amelia-t', 'Amelia', members, aliases), 'Amelia')
  assert.deepEqual(extractTaskCodes('SK-102: Build dashboard'), ['SK-102'])

  const files = aggregateFileContributions(demo.commits, demo.fileChanges, members, aliases)
  const homeJs = files.find(f => f.filePath === 'src/dashboard/home.js')
  assert.ok(homeJs)
  assert.equal(homeJs.module, 'src/dashboard')
  // home.js was touched by You, Amelia, and Sarah — all 3 must be preserved
  assert.equal(homeJs.contributors.length, 3)
  assert.deepEqual(homeJs.contributors.map(c => c.memberName).sort(), ['Amelia', 'Sarah', 'You'])

  const stats = buildMemberStats(members, demo.commits, files, demo.pullRequests, demo.reviews, [], aliases, demo.contributors)
  const sarah = stats.find(m => m.memberName === 'Sarah')
  assert.equal(sarah.reviews, 2)
  assert.equal(sarah.commits, 2)
  assert.equal(stats.find(m => m.memberName === 'Amelia').commits, 6)

  assert.equal(mapPullRequestStatus({ state: 'open', merged_at: '2026-12-03T00:00:00Z' }), 'Merged')
  assert.equal(mapPullRequestStatus({ state: 'closed' }), 'Closed')
  assert.equal(mapPullRequestStatus({ state: 'open' }, [{ user: { login: 'bob' }, state: 'CHANGES_REQUESTED' }]), 'Under Review')

  const tasks = [
    { id: 1, title: 'Complete student survey analysis', owner: 'Amelia', due: '2026-11-30', status: 'In progress', priority: 'High' },
    { id: 2, title: 'Design presentation', owner: 'You', due: '2026-12-03', status: 'To do', priority: 'Medium' }
  ]
  const linked = linkGithubToTasks(tasks, demo.commits, demo.pullRequests, {
    2: { commitShas: [], prNumbers: [14], branches: [] }
  })
  assert.equal(linked[0].taskCode, 'SK-101')
  assert.equal(linked[0].hasEvidence, true)
  assert.equal(linked[0].pullRequests[0].number, 12)
  assert.equal(linked[1].pullRequests[0].number, 14)
  // Commits/merged PRs must NEVER auto-complete SyncKita tasks
  assert.equal(tasks[0].status, 'In progress')
  assert.equal(tasks[1].status, 'To do')

  const observations = detectWorkloadImbalances(stats, tasks, linked, '2026-12-01')
  assert.ok(observations.length >= 1)

  const workSummary = buildMemberWorkSummary({
    memberStats: stats,
    moduleRecords: aggregateModuleContributions(files),
    commits: demo.commits,
    members,
    aliases
  })
  const ameliaWork = workSummary.find(w => w.memberName === 'Amelia')
  assert.ok(ameliaWork && ameliaWork.modules.length > 0 && ameliaWork.workItems.length > 0)
  assert.match(ameliaWork.summary, /Made 6 commits/i)
  assert.ok(!ameliaWork.summary.includes('Complete student survey analysis'))

  assert.equal(computeGithubCompletionPercent({ repository: null }), 0)
  assert.ok(computeGithubCompletionPercent({ repository: null, uploadedLinks: ['https://github.com/org/app'] }) > 0)
  const pct = computeGithubCompletionPercent({
    repository: demo.repository,
    commits: demo.commits,
    pullRequests: demo.pullRequests,
    taskLinks: linked
  })
  assert.ok(pct > 0 && pct <= 100)
})

test('webhook signature verification, deduplication, normalization, and unauthorized rejection', async () => {
  const secret = 'whsec_test_123'
  const payload = {
    ref: 'refs/heads/feature/sk-102',
    repository: { full_name: 'org/app', default_branch: 'main' },
    sender: { login: 'amelia-t' },
    commits: [{
      id: 'abc1234',
      message: 'SK-102: Add webhook test',
      timestamp: '2026-12-05T08:00:00Z',
      author: { name: 'Amelia', username: 'amelia-t' },
      added: ['src/auth/session.js'],
      modified: [],
      removed: []
    }]
  }
  const raw = JSON.stringify(payload)
  const validSig = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex')

  assert.equal(verifyWebhookSignature(raw, validSig, secret), true)
  assert.equal(verifyWebhookSignature(raw, 'sha256=deadbeef', secret), false)

  const seen = new Set()
  assert.equal(recordDeliveryId('deliv-1', seen), false)
  assert.equal(recordDeliveryId('deliv-1', seen), true)

  const normalized = normalizeWebhookEvent('push', payload)
  assert.equal(normalized.commits.length, 1)
  assert.equal(normalized.commits[0].branch, 'feature/sk-102')
  assert.equal(normalized.fileChanges[0].changeType, 'added')

  // Full node handler rejects invalid signature with 401
  const reqBad = new EventEmitter()
  reqBad.method = 'POST'
  reqBad.url = '/api/github?action=webhook'
  reqBad.headers = { 'x-github-event': 'push', 'x-hub-signature-256': 'sha256=0000' }
  reqBad.body = raw
  let badBody = ''
  const resBad = { statusCode: 0, setHeader() {}, end(c) { badBody = c } }
  await handleNodeGithubRequest(reqBad, resBad, { webhookSecret: secret })
  assert.equal(resBad.statusCode, 401)
  assert.match(badBody, /Invalid GitHub webhook signature/)

  // Valid signature returns 200 processed, second delivery returns duplicate
  for (const expectedStatus of ['processed', 'duplicate']) {
    const reqOk = new EventEmitter()
    reqOk.method = 'POST'
    reqOk.url = '/api/github?action=webhook'
    reqOk.headers = {
      'x-github-event': 'push',
      'x-github-delivery': 'unique-delivery-42',
      'x-hub-signature-256': validSig
    }
    reqOk.body = raw
    let okBody = ''
    const resOk = { statusCode: 0, setHeader() {}, end(c) { okBody = c } }
    await handleNodeGithubRequest(reqOk, resOk, { webhookSecret: secret })
    assert.equal(resOk.statusCode, 200)
    assert.equal(JSON.parse(okBody).status, expectedStatus)
  }
})

test('AI GitHub insights and weekly report require server API key and validate payload', async () => {
  const prevKey = process.env.ILMU_API_KEY
  delete process.env.ILMU_API_KEY
  try {
    await assert.rejects(
      () => handleAnalysisPayload({ action: 'github-insights', question: 'Who worked on auth?' }),
      err => err.status === 500 && /ILMU_API_KEY/.test(err.message)
    )
    await assert.rejects(
      () => handleAnalysisPayload({ action: 'github-report', githubContext: {} }),
      err => err.status === 500 && /ILMU_API_KEY/.test(err.message)
    )
  } finally {
    if (prevKey !== undefined) process.env.ILMU_API_KEY = prevKey
  }
})
