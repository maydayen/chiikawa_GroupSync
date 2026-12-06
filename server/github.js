import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const SESSION_COOKIE = 'groupsync_gh_session'
const OAUTH_STATE_COOKIE = 'groupsync_gh_oauth_state'
const MAX_BODY_BYTES = 2 * 1024 * 1024
const MAX_DELIVERIES = 500
const processedDeliveries = new Set()

export class GithubHttpError extends Error {
  constructor(status, message, code = 'GITHUB_ERROR') {
    super(message)
    this.status = status
    this.code = code
  }
}

export function parseRepoInput(input) {
  const raw = String(input || '').trim()
  if (!raw) throw new GithubHttpError(400, 'Enter a GitHub repository URL or owner/repo slug.', 'INVALID_REPO')

  const urlMatch = raw.match(/github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git|\/.*)?$/i)
  if (urlMatch) {
    return { owner: urlMatch[1], repo: urlMatch[2], fullName: `${urlMatch[1]}/${urlMatch[2]}` }
  }

  const slugMatch = raw.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/)
  if (slugMatch) {
    return { owner: slugMatch[1], repo: slugMatch[2], fullName: `${slugMatch[1]}/${slugMatch[2]}` }
  }

  throw new GithubHttpError(400, 'Repository must be formatted as owner/repo or https://github.com/owner/repo.', 'INVALID_REPO')
}

function getSessionSecret(config = {}) {
  const raw = config.sessionSecret || process.env.GITHUB_SESSION_SECRET || config.clientSecret || process.env.GITHUB_CLIENT_SECRET || 'groupsync-dev-session-secret'
  return createHash('sha256').update(String(raw)).digest()
}

export function encryptSessionPayload(payload, config = {}) {
  const key = getSessionSecret(config)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const json = JSON.stringify(payload)
  const encrypted = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`
}

export function decryptSessionPayload(token, config = {}) {
  if (!token || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const key = getSessionSecret(config)
    const iv = Buffer.from(parts[0], 'base64url')
    const tag = Buffer.from(parts[1], 'base64url')
    const encrypted = Buffer.from(parts[2], 'base64url')
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(tag)
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8')
    return JSON.parse(decrypted)
  } catch {
    return null
  }
}

export function parseCookies(cookieHeader) {
  const out = {}
  const raw = String(cookieHeader || '')
  if (!raw) return out
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    const k = part.slice(0, idx).trim()
    const v = part.slice(idx + 1).trim()
    if (k) out[k] = decodeURIComponent(v)
  }
  return out
}

function formatCookie(name, value, { maxAge = 60 * 60 * 24 * 7, secure = false } = {}) {
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`
  ]
  if (secure) attrs.push('Secure')
  return attrs.join('; ')
}

function isSecureRequest(req) {
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase()
  return proto === 'https'
}

export function verifyWebhookSignature(rawBody, signatureHeader, secret) {
  if (!secret) return true
  const sig = String(signatureHeader || '').trim()
  if (!sig.startsWith('sha256=')) return false
  const expected = 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex')
  const a = Buffer.from(sig, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

export function recordDeliveryId(deliveryId, seen = processedDeliveries) {
  const id = String(deliveryId || '').trim()
  if (!id) return false
  if (seen.has(id)) return true
  if (seen.size >= MAX_DELIVERIES) {
    const oldest = seen.values().next().value
    if (oldest !== undefined) seen.delete(oldest)
  }
  seen.add(id)
  return false
}

export function mapPullRequestStatus(pr, reviews = []) {
  if (pr.merged_at || pr.merged) return 'Merged'
  if (pr.state === 'closed') return 'Closed'
  const latestByReviewer = new Map()
  for (const r of reviews) {
    const reviewer = r.user?.login || r.reviewer_username || 'unknown'
    if (r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED') {
      latestByReviewer.set(reviewer, r.state)
    }
  }
  const states = [...latestByReviewer.values()]
  if (states.includes('APPROVED') && !states.includes('CHANGES_REQUESTED')) return 'Approved'
  if (reviews.length > 0 || (pr.requested_reviewers && pr.requested_reviewers.length > 0)) return 'Under Review'
  return 'Open'
}

export function normalizeWebhookEvent(eventType, payload) {
  const repoFullName = payload?.repository?.full_name || ''
  if (eventType === 'push') {
    const branch = String(payload?.ref || '').replace(/^refs\/heads\//, '') || payload?.repository?.default_branch || 'main'
    if (payload?.deleted) {
      return { eventType, repoFullName, deletedBranch: branch, commits: [], fileChanges: [], pullRequests: [], reviews: [] }
    }
    const commits = []
    const fileChanges = []
    for (const c of payload?.commits || []) {
      const sha = c.id || c.sha
      const authorUsername = c.author?.username || payload?.sender?.login || ''
      const authorName = c.author?.name || authorUsername || 'Unknown'
      const added = c.added || []
      const modified = c.modified || []
      const removed = c.removed || []
      const allFiles = [
        ...added.map(f => ({ path: f, status: 'added' })),
        ...modified.map(f => ({ path: f, status: 'modified' })),
        ...removed.map(f => ({ path: f, status: 'deleted' }))
      ]
      commits.push({
        sha,
        message: c.message || '',
        author: authorName,
        authorUsername,
        date: c.timestamp || new Date().toISOString(),
        filesChanged: allFiles.length,
        additions: Number(c.additions || 0),
        deletions: Number(c.deletions || 0),
        files: allFiles.map(f => f.path),
        branch,
        url: c.url || ''
      })
      for (const f of allFiles) {
        fileChanges.push({
          commitSha: sha,
          filePath: f.path,
          changeType: f.status,
          additions: 0,
          deletions: 0,
          authorUsername,
          authorName,
          date: c.timestamp || new Date().toISOString()
        })
      }
    }
    return { eventType, repoFullName, commits, fileChanges, pullRequests: [], reviews: [] }
  }

  if (eventType === 'pull_request' && payload?.pull_request) {
    const pr = payload.pull_request
    return {
      eventType,
      repoFullName,
      commits: [],
      fileChanges: [],
      pullRequests: [{
        number: pr.number,
        title: pr.title,
        description: pr.body || '',
        creator: pr.user?.login || 'unknown',
        sourceBranch: pr.head?.ref || '',
        targetBranch: pr.base?.ref || 'main',
        createdAt: pr.created_at,
        updatedAt: pr.updated_at,
        filesChanged: Number(pr.changed_files || 0),
        additions: Number(pr.additions || 0),
        deletions: Number(pr.deletions || 0),
        status: mapPullRequestStatus(pr, []),
        url: pr.html_url || ''
      }],
      reviews: []
    }
  }

  if ((eventType === 'pull_request_review' || eventType === 'pull_request_review_comment') && payload?.pull_request) {
    const pr = payload.pull_request
    const r = payload.review || payload.comment || {}
    return {
      eventType,
      repoFullName,
      commits: [],
      fileChanges: [],
      pullRequests: [{
        number: pr.number,
        title: pr.title,
        description: pr.body || '',
        creator: pr.user?.login || 'unknown',
        sourceBranch: pr.head?.ref || '',
        targetBranch: pr.base?.ref || 'main',
        createdAt: pr.created_at,
        updatedAt: pr.updated_at,
        filesChanged: Number(pr.changed_files || 0),
        additions: Number(pr.additions || 0),
        deletions: Number(pr.deletions || 0),
        status: mapPullRequestStatus(pr, r.state ? [r] : []),
        url: pr.html_url || ''
      }],
      reviews: [{
        id: String(r.id || `rev-${Date.now()}`),
        prNumber: pr.number,
        reviewer: r.user?.login || payload?.sender?.login || 'unknown',
        state: String(r.state || 'COMMENTED').toUpperCase(),
        commentsCount: eventType === 'pull_request_review_comment' ? 1 : 0,
        body: r.body || '',
        submittedAt: r.submitted_at || r.created_at || new Date().toISOString()
      }]
    }
  }

  return { eventType, repoFullName, commits: [], fileChanges: [], pullRequests: [], reviews: [] }
}

async function githubFetch(url, { token = '', fetchImpl = fetch } = {}) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'SyncKita-GroupSync/1.0',
    'X-GitHub-Api-Version': '2022-11-28'
  }
  if (token) headers.Authorization = `Bearer ${token}`

  const res = await fetchImpl(url, { headers })
  const rateLimit = {
    remaining: res.headers.get('x-ratelimit-remaining') !== null ? Number(res.headers.get('x-ratelimit-remaining')) : null,
    limit: res.headers.get('x-ratelimit-limit') !== null ? Number(res.headers.get('x-ratelimit-limit')) : null,
    resetAt: res.headers.get('x-ratelimit-reset') ? new Date(Number(res.headers.get('x-ratelimit-reset')) * 1000).toISOString() : null
  }

  let data = null
  try {
    data = await res.json()
  } catch {
    data = null
  }

  if (!res.ok) {
    if (res.status === 401) {
      throw new GithubHttpError(401, 'GitHub authorization expired or was revoked. Reconnect your GitHub account.', 'GITHUB_UNAUTHORIZED')
    }
    if (res.status === 403 && rateLimit.remaining === 0) {
      throw new GithubHttpError(429, `GitHub API rate limit exceeded. Resets at ${rateLimit.resetAt || 'soon'}.`, 'GITHUB_RATE_LIMIT')
    }
    if (res.status === 403 || res.status === 404) {
      throw new GithubHttpError(res.status, data?.message || 'Repository not found or access denied. Connect a GitHub account with access.', 'GITHUB_ACCESS_DENIED')
    }
    throw new GithubHttpError(res.status, data?.message || `GitHub API error (${res.status}).`, 'GITHUB_API_ERROR')
  }

  const link = res.headers.get('link') || ''
  const nextMatch = link.match(/<([^>]+)>;\s*rel="next"/)
  const lastMatch = link.match(/<([^>]+)>;\s*rel="last"/)
  let lastPage = null
  if (lastMatch) {
    try {
      const pageNum = Number(new URL(lastMatch[1]).searchParams.get('page'))
      if (Number.isFinite(pageNum) && pageNum > 0) lastPage = pageNum
    } catch { /* ignore invalid Link URL */ }
  }
  return { data, nextUrl: nextMatch ? nextMatch[1] : null, lastPage, rateLimit }
}

async function githubFetchPaginated(initialUrl, { token = '', maxPages = 3, fetchImpl = fetch } = {}) {
  const items = []
  let url = initialUrl
  let page = 0
  let rateLimit = null
  let lastPage = null
  while (url && page < maxPages) {
    const res = await githubFetch(url, { token, fetchImpl })
    rateLimit = res.rateLimit
    if (res.lastPage) lastPage = res.lastPage
    if (Array.isArray(res.data)) items.push(...res.data)
    url = res.nextUrl
    page += 1
  }
  return { items, lastPage, rateLimit }
}

export async function fetchRepositorySyncData(repoInput, { token = '', fetchImpl = fetch } = {}) {
  const { owner, repo } = parseRepoInput(repoInput)
  const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`

  const repoRes = await githubFetch(base, { token, fetchImpl })
  const repoMeta = repoRes.data
  if (repoMeta.private && !token) {
    throw new GithubHttpError(403, 'Private repositories require an authorized GitHub account.', 'PRIVATE_REPO_FORBIDDEN')
  }

  const [contribRes, commitsRes, pullsRes] = await Promise.all([
    githubFetchPaginated(`${base}/contributors?per_page=100`, { token, maxPages: 2, fetchImpl }),
    githubFetchPaginated(`${base}/commits?per_page=20`, { token, maxPages: 2, fetchImpl }),
    githubFetchPaginated(`${base}/pulls?state=all&per_page=20`, { token, maxPages: 2, fetchImpl })
  ])

  const commitSlice = commitsRes.items.slice(0, 20)
  const commitDetails = []
  for (let i = 0; i < commitSlice.length; i += 5) {
    const batch = commitSlice.slice(i, i + 5)
    const detailed = await Promise.all(
      batch.map(async (c) => {
        try {
          const detail = await githubFetch(`${base}/commits/${encodeURIComponent(c.sha)}`, { token, fetchImpl })
          return { summary: c, detail: detail.data }
        } catch {
          return { summary: c, detail: null }
        }
      })
    )
    commitDetails.push(...detailed)
  }

  const commits = []
  const fileChanges = []
  const defaultBranch = repoMeta.default_branch || 'main'

  for (const { summary, detail } of commitDetails) {
    const sha = summary.sha
    const authorUsername = summary.author?.login || summary.commit?.author?.name || ''
    const authorName = summary.commit?.author?.name || authorUsername || 'Unknown'
    const committedAt = summary.commit?.author?.date || new Date().toISOString()
    const files = Array.isArray(detail?.files) ? detail.files : []
    const additions = Number(detail?.stats?.additions ?? files.reduce((s, f) => s + Number(f.additions || 0), 0))
    const deletions = Number(detail?.stats?.deletions ?? files.reduce((s, f) => s + Number(f.deletions || 0), 0))

    commits.push({
      sha,
      message: summary.commit?.message || '',
      author: authorName,
      authorUsername,
      date: committedAt,
      filesChanged: files.length,
      additions,
      deletions,
      files: files.map(f => f.filename),
      branch: defaultBranch,
      url: summary.html_url || ''
    })

    for (const f of files) {
      fileChanges.push({
        commitSha: sha,
        filePath: f.filename,
        changeType: f.status || 'modified',
        additions: Number(f.additions || 0),
        deletions: Number(f.deletions || 0),
        authorUsername,
        authorName,
        date: committedAt
      })
    }
  }

  const pullSlice = pullsRes.items.slice(0, 20)
  const pullRequests = []
  const reviews = []

  for (let i = 0; i < pullSlice.length; i += 4) {
    const batch = pullSlice.slice(i, i + 4)
    const enriched = await Promise.all(
      batch.map(async (pr) => {
        const [prDetailRes, prFilesRes, prReviewsRes] = await Promise.all([
          githubFetch(`${base}/pulls/${pr.number}`, { token, fetchImpl }).catch(() => ({ data: pr })),
          githubFetchPaginated(`${base}/pulls/${pr.number}/files?per_page=100`, { token, maxPages: 1, fetchImpl }).catch(() => ({ items: [] })),
          githubFetchPaginated(`${base}/pulls/${pr.number}/reviews?per_page=100`, { token, maxPages: 1, fetchImpl }).catch(() => ({ items: [] }))
        ])
        return {
          pr: prDetailRes.data || pr,
          files: prFilesRes.items || [],
          reviews: prReviewsRes.items || []
        }
      })
    )

    for (const { pr, files, reviews: prReviews } of enriched) {
      const additions = Number(pr.additions ?? files.reduce((s, f) => s + Number(f.additions || 0), 0))
      const deletions = Number(pr.deletions ?? files.reduce((s, f) => s + Number(f.deletions || 0), 0))
      pullRequests.push({
        number: pr.number,
        title: pr.title || '',
        description: pr.body || '',
        creator: pr.user?.login || 'unknown',
        sourceBranch: pr.head?.ref || '',
        targetBranch: pr.base?.ref || defaultBranch,
        createdAt: pr.created_at,
        updatedAt: pr.updated_at,
        reviewers: [...new Set([
          ...prReviews.map(r => r.user?.login).filter(Boolean),
          ...(pr.requested_reviewers || []).map(r => r.login).filter(Boolean)
        ])],
        filesChanged: Number(pr.changed_files ?? files.length),
        filePaths: files.map(f => f.filename),
        additions,
        deletions,
        status: mapPullRequestStatus(pr, prReviews),
        url: pr.html_url || ''
      })

      for (const r of prReviews) {
        reviews.push({
          id: String(r.id),
          prNumber: pr.number,
          reviewer: r.user?.login || 'unknown',
          state: String(r.state || 'COMMENTED').toUpperCase(),
          commentsCount: r.body ? 1 : 0,
          body: r.body || '',
          submittedAt: r.submitted_at || pr.updated_at
        })
      }
    }
  }

  const contributorCommitsTotal = contribRes.items.reduce(
    (sum, c) => sum + Number(c?.contributions || 0),
    0
  )
  const estimatedMinCommitCount = commitsRes.lastPage > 2 ? (commitsRes.lastPage - 1) * 20 + 1 : 0
  const totalCommits = Math.max(commits.length, contributorCommitsTotal, estimatedMinCommitCount)

  return {
    repository: {
      owner: repoMeta.owner?.login || owner,
      name: repoMeta.name || repo,
      fullName: repoMeta.full_name || `${owner}/${repo}`,
      visibility: repoMeta.private ? 'private' : (repoMeta.visibility || 'public'),
      defaultBranch,
      contributorCount: contribRes.items.length,
      totalCommits,
      updatedAt: repoMeta.updated_at || repoMeta.pushed_at || new Date().toISOString(),
      htmlUrl: repoMeta.html_url || `https://github.com/${owner}/${repo}`
    },
    contributors: contribRes.items.map(c => ({
      username: c.login,
      avatarUrl: c.avatar_url || '',
      profileUrl: c.html_url || '',
      contributions: Number(c.contributions || 0)
    })),
    commits,
    fileChanges,
    pullRequests,
    reviews,
    rateLimit: pullsRes.rateLimit || commitsRes.rateLimit || repoRes.rateLimit,
    syncedAt: new Date().toISOString()
  }
}

async function readRawBody(req) {
  if (typeof req.body === 'string') return Buffer.from(req.body, 'utf8')
  if (Buffer.isBuffer(req.body)) return req.body
  if (req.body && typeof req.body === 'object') return Buffer.from(JSON.stringify(req.body), 'utf8')

  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > MAX_BODY_BYTES) {
      throw new GithubHttpError(413, 'Request body exceeds 2 MB limit.', 'PAYLOAD_TOO_LARGE')
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function sendJson(res, status, data, extraHeaders = {}) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v)
  }
  res.end(JSON.stringify(data))
}

function getQuery(req) {
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  return Object.fromEntries(url.searchParams.entries())
}

function getOrigin(req) {
  const proto = String(req.headers?.['x-forwarded-proto'] || 'http').split(',')[0].trim()
  const host = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '127.0.0.1:5173').split(',')[0].trim()
  return `${proto}://${host}`
}

export async function handleGithubPayload(payload, { session = null, config = {}, fetchImpl = fetch } = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new GithubHttpError(400, 'Request body must be a JSON object.')
  }

  const clientId = config.clientId || process.env.GITHUB_CLIENT_ID || ''
  const clientSecret = config.clientSecret || process.env.GITHUB_CLIENT_SECRET || ''
  const webhookSecret = config.webhookSecret || process.env.GITHUB_WEBHOOK_SECRET || ''
  const oauthConfigured = Boolean(clientId && clientSecret)
  const token = session?.accessToken || ''

  if (payload.action === 'status') {
    if (token && payload.verify) {
      try {
        const res = await githubFetch('https://api.github.com/user', { token, fetchImpl })
        return {
          oauthConfigured,
          webhookConfigured: Boolean(webhookSecret),
          connected: true,
          user: {
            id: res.data.id,
            login: res.data.login,
            name: res.data.name || res.data.login,
            avatarUrl: res.data.avatar_url || '',
            profileUrl: res.data.html_url || ''
          }
        }
      } catch (err) {
        if (err?.status === 401) {
          return {
            oauthConfigured,
            webhookConfigured: Boolean(webhookSecret),
            connected: false,
            revoked: true,
            user: null,
            error: err.message
          }
        }
        throw err
      }
    }
    return {
      oauthConfigured,
      webhookConfigured: Boolean(webhookSecret),
      connected: Boolean(session?.user && token),
      user: session?.user || null
    }
  }

  if (payload.action === 'disconnect') {
    return { connected: false, user: null, clearCookie: true }
  }

  if (payload.action === 'repos') {
    if (!token) {
      throw new GithubHttpError(401, 'Connect your GitHub account first to list accessible repositories.', 'NOT_CONNECTED')
    }
    const { items, rateLimit } = await githubFetchPaginated(
      'https://api.github.com/user/repos?sort=updated&per_page=50&affiliation=owner,collaborator,organization_member',
      { token, maxPages: 1, fetchImpl }
    )
    return {
      repositories: items.map(r => ({
        id: r.id,
        owner: r.owner?.login || '',
        name: r.name,
        fullName: r.full_name,
        visibility: r.private ? 'private' : (r.visibility || 'public'),
        defaultBranch: r.default_branch || 'main',
        updatedAt: r.updated_at || r.pushed_at,
        htmlUrl: r.html_url
      })),
      rateLimit
    }
  }

  if (payload.action === 'sync') {
    const repoInput = payload.repository || payload.repoUrl || ''
    return fetchRepositorySyncData(repoInput, { token, fetchImpl })
  }

  throw new GithubHttpError(400, 'Unsupported GitHub action.')
}

export async function handleNodeGithubRequest(req, res, config = {}) {
  const fetchImpl = config.fetchImpl || fetch
  const clientId = config.clientId || process.env.GITHUB_CLIENT_ID || ''
  const clientSecret = config.clientSecret || process.env.GITHUB_CLIENT_SECRET || ''
  const webhookSecret = config.webhookSecret || process.env.GITHUB_WEBHOOK_SECRET || ''
  const secure = isSecureRequest(req)
  const query = getQuery(req)
  const cookies = parseCookies(req.headers?.cookie)

  if (req.method === 'GET' && query.action === 'oauth-start') {
    if (!clientId || !clientSecret) {
      return sendJson(res, 501, {
        error: 'GitHub OAuth is not configured on this server (missing GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET). Use Demo Mode or link a public repository.'
      })
    }
    const state = randomBytes(16).toString('hex')
    const redirectUri = `${getOrigin(req)}/api/github?action=oauth-callback`
    const authUrl = new URL('https://github.com/login/oauth/authorize')
    authUrl.searchParams.set('client_id', clientId)
    authUrl.searchParams.set('redirect_uri', redirectUri)
    authUrl.searchParams.set('scope', 'read:user repo')
    authUrl.searchParams.set('state', state)

    res.statusCode = 302
    res.setHeader('Set-Cookie', formatCookie(OAUTH_STATE_COOKIE, state, { maxAge: 600, secure }))
    res.setHeader('Location', authUrl.toString())
    res.end()
    return
  }

  if (req.method === 'GET' && query.action === 'oauth-callback') {
    const appTarget = `${getOrigin(req)}/#/assistant?tab=github`
    if (query.error) {
      res.statusCode = 302
      res.setHeader('Location', `${appTarget}&github_error=${encodeURIComponent(query.error_description || query.error)}`)
      res.end()
      return
    }
    const expectedState = cookies[OAUTH_STATE_COOKIE]
    if (!query.code || !query.state || !expectedState || query.state !== expectedState) {
      res.statusCode = 302
      res.setHeader('Location', `${appTarget}&github_error=${encodeURIComponent('GitHub authorization check failed. Please try connecting again.')}`)
      res.end()
      return
    }

    try {
      const tokenRes = await fetchImpl('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code: query.code,
          redirect_uri: `${getOrigin(req)}/api/github?action=oauth-callback`
        })
      })
      const tokenData = await tokenRes.json()
      if (!tokenRes.ok || !tokenData.access_token) {
        throw new Error(tokenData.error_description || 'Could not exchange GitHub authorization code.')
      }

      const userRes = await githubFetch('https://api.github.com/user', { token: tokenData.access_token, fetchImpl })
      const sessionCookieValue = encryptSessionPayload({
        accessToken: tokenData.access_token,
        scope: tokenData.scope || '',
        user: {
          id: userRes.data.id,
          login: userRes.data.login,
          name: userRes.data.name || userRes.data.login,
          avatarUrl: userRes.data.avatar_url || '',
          profileUrl: userRes.data.html_url || ''
        }
      }, config)

      res.statusCode = 302
      res.setHeader('Set-Cookie', [
        formatCookie(SESSION_COOKIE, sessionCookieValue, { maxAge: 60 * 60 * 24 * 7, secure }),
        formatCookie(OAUTH_STATE_COOKIE, '', { maxAge: 0, secure })
      ])
      res.setHeader('Location', appTarget)
      res.end()
    } catch (err) {
      res.statusCode = 302
      res.setHeader('Location', `${appTarget}&github_error=${encodeURIComponent(err?.message || 'GitHub authorization failed.')}`)
      res.end()
    }
    return
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST')
    return sendJson(res, 405, { error: 'Method not allowed.' })
  }

  try {
    const rawBody = await readRawBody(req)
    const githubEvent = req.headers?.['x-github-event']
    if (githubEvent || query.action === 'webhook') {
      if (webhookSecret && !verifyWebhookSignature(rawBody, req.headers?.['x-hub-signature-256'], webhookSecret)) {
        return sendJson(res, 401, { error: 'Invalid GitHub webhook signature.' })
      }
      const deliveryId = req.headers?.['x-github-delivery']
      if (recordDeliveryId(deliveryId)) {
        return sendJson(res, 200, { status: 'duplicate', deliveryId })
      }
      const parsed = JSON.parse(rawBody.toString('utf8') || '{}')
      const normalized = normalizeWebhookEvent(String(githubEvent || parsed.eventType || 'push'), parsed)
      return sendJson(res, 200, { status: 'processed', deliveryId: deliveryId || null, normalized })
    }

    const body = JSON.parse(rawBody.toString('utf8') || '{}')
    const session = decryptSessionPayload(cookies[SESSION_COOKIE], config)
    const result = await handleGithubPayload(body, { session, config, fetchImpl })

    const headers = {}
    if (result.clearCookie || result.revoked) {
      headers['Set-Cookie'] = formatCookie(SESSION_COOKIE, '', { maxAge: 0, secure })
    }
    return sendJson(res, 200, result, headers)
  } catch (err) {
    const status = err instanceof SyntaxError ? 400 : (err?.status >= 400 && err?.status < 600 ? err.status : 500)
    const headers = err?.status === 401 ? { 'Set-Cookie': formatCookie(SESSION_COOKIE, '', { maxAge: 0, secure }) } : {}
    return sendJson(res, status, { error: err?.message || 'GitHub request failed.', code: err?.code || 'GITHUB_ERROR' }, headers)
  }
}
