import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

const SESSION_COOKIE = 'groupsync_google_session'
const OAUTH_STATE_COOKIE = 'groupsync_google_oauth_state'
const MAX_BODY_BYTES = 2 * 1024 * 1024

const GOOGLE_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.activity.readonly',
  'https://www.googleapis.com/auth/documents.readonly'
].join(' ')

export class GoogleHttpError extends Error {
  constructor(status, message, code = 'GOOGLE_ERROR') {
    super(message)
    this.status = status
    this.code = code
  }
}

export function parseGoogleDocId(input) {
  const raw = String(input || '').trim()
  if (!raw) throw new GoogleHttpError(400, 'Enter a Google Docs URL or document ID.', 'INVALID_DOC')

  const urlMatch = raw.match(/docs\.google\.com\/document\/d\/([A-Za-z0-9_-]+)/i)
  if (urlMatch) return urlMatch[1]

  const idMatch = raw.match(/^([A-Za-z0-9_-]{16,})$/)
  if (idMatch) return idMatch[1]

  throw new GoogleHttpError(400, 'Invalid Google Docs URL or document ID.', 'INVALID_DOC')
}

function getSessionSecret(config = {}) {
  const raw = config.sessionSecret || process.env.GOOGLE_SESSION_SECRET || config.clientSecret || process.env.GOOGLE_CLIENT_SECRET || 'groupsync-google-dev-secret'
  return createHash('sha256').update(String(raw)).digest()
}

export function encryptGoogleSession(payload, config = {}) {
  const key = getSessionSecret(config)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`
}

export function decryptGoogleSession(token, config = {}) {
  if (!token || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const key = getSessionSecret(config)
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parts[0], 'base64url'))
    decipher.setAuthTag(Buffer.from(parts[1], 'base64url'))
    const decrypted = Buffer.concat([decipher.update(Buffer.from(parts[2], 'base64url')), decipher.final()]).toString('utf8')
    return JSON.parse(decrypted)
  } catch {
    return null
  }
}

function parseCookies(cookieHeader) {
  const out = {}
  for (const part of String(cookieHeader || '').split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    const k = part.slice(0, idx).trim()
    const v = part.slice(idx + 1).trim()
    if (k) out[k] = decodeURIComponent(v)
  }
  return out
}

function formatCookie(name, value, { maxAge = 60 * 60 * 24 * 7, secure = false } = {}) {
  const attrs = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`]
  if (secure) attrs.push('Secure')
  return attrs.join('; ')
}

function isSecureRequest(req) {
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase()
  return proto === 'https'
}

async function googleFetch(url, { token = '', method = 'GET', body = null, fetchImpl = fetch } = {}) {
  const headers = { Accept: 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== null) headers['Content-Type'] = 'application/json'

  const res = await fetchImpl(url, {
    method,
    headers,
    ...(body !== null ? { body: JSON.stringify(body) } : {})
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    if (res.status === 401) {
      throw new GoogleHttpError(401, 'Google authorization expired or was revoked. Reconnect your Google account.', 'GOOGLE_UNAUTHORIZED')
    }
    if (res.status === 429 || (res.status === 403 && /quota|rate/i.test(data?.error?.message || ''))) {
      throw new GoogleHttpError(429, 'Google API quota limit reached. Please wait a moment and try again.', 'GOOGLE_RATE_LIMIT')
    }
    if (res.status === 404) {
      throw new GoogleHttpError(404, 'Google Docs document not found or was deleted.', 'GOOGLE_NOT_FOUND')
    }
    if (res.status === 403) {
      throw new GoogleHttpError(403, data?.error?.message || 'Permission denied for this Google Docs document.', 'GOOGLE_FORBIDDEN')
    }
    throw new GoogleHttpError(res.status, data?.error?.message || `Google API error (${res.status}).`, 'GOOGLE_API_ERROR')
  }
  return data
}

export async function refreshGoogleAccessToken(session, config = {}, fetchImpl = fetch) {
  const clientId = config.clientId || process.env.GOOGLE_CLIENT_ID || ''
  const clientSecret = config.clientSecret || process.env.GOOGLE_CLIENT_SECRET || ''
  if (!session?.refreshToken || !clientId || !clientSecret) return session

  const res = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: session.refreshToken,
      grant_type: 'refresh_token'
    }).toString()
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data?.access_token) {
    throw new GoogleHttpError(401, 'Google session could not be refreshed. Please reconnect your Google account.', 'GOOGLE_UNAUTHORIZED')
  }
  return {
    ...session,
    accessToken: data.access_token,
    expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000
  }
}

export function extractDocsContent(docJson) {
  const body = docJson?.body?.content || []
  const lines = []
  let tablesCount = 0

  for (const el of body) {
    if (el.paragraph) {
      const text = (el.paragraph.elements || [])
        .map(pe => pe.textRun?.content || '')
        .join('')
        .replace(/\n+$/, '')
      if (text.trim()) {
        const style = el.paragraph.paragraphStyle?.namedStyleType || ''
        if (style.startsWith('HEADING_')) {
          const level = Math.min(6, Math.max(1, Number(style.replace('HEADING_', '')) || 2))
          lines.push(`${'#'.repeat(level)} ${text.trim()}`)
        } else {
          lines.push(text.trim())
        }
      }
    } else if (el.table) {
      tablesCount += 1
      const rows = (el.table.tableRows || []).map(row =>
        (row.tableCells || []).map(cell =>
          (cell.content || [])
            .map(c => (c.paragraph?.elements || []).map(pe => pe.textRun?.content || '').join('').trim())
            .filter(Boolean)
            .join(' ')
        ).join(' | ')
      ).filter(Boolean)
      if (rows.length) lines.push(`[Table ${tablesCount}] ${rows.join(' / ')}`)
    }
  }
  return { text: lines.join('\n'), tablesCount }
}

export async function fetchGoogleDocSyncData(docInput, { token = '', fetchImpl = fetch } = {}) {
  if (!token) {
    throw new GoogleHttpError(401, 'Connect your Google account first to access Google Docs.', 'NOT_CONNECTED')
  }
  const documentId = parseGoogleDocId(docInput)
  const fileMeta = await googleFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(documentId)}?fields=id,name,webViewLink,modifiedTime,owners(displayName,emailAddress)`,
    { token, fetchImpl }
  )

  const [permsRes, revsRes, docRes, actRes] = await Promise.all([
    googleFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(documentId)}/permissions?fields=permissions(id,displayName,emailAddress,role,type)`, { token, fetchImpl }).catch(() => ({ permissions: [] })),
    googleFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(documentId)}/revisions?fields=revisions(id,modifiedTime,lastModifyingUser(displayName,emailAddress))&pageSize=30`, { token, fetchImpl }).catch(() => ({ revisions: [] })),
    googleFetch(`https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}`, { token, fetchImpl }).catch(() => null),
    googleFetch('https://driveactivity.googleapis.com/v2/activity:query', {
      token,
      method: 'POST',
      body: { itemName: `items/${documentId}`, pageSize: 25 },
      fetchImpl
    }).catch(() => ({ activities: [] }))
  ])

  const owner = fileMeta.owners?.[0] || {}
  const collaborators = (permsRes.permissions || [])
    .filter(p => p.displayName || p.emailAddress)
    .map(p => ({
      name: p.displayName || p.emailAddress || 'Collaborator',
      email: p.emailAddress || '',
      role: p.role || 'writer'
    }))

  const revisions = (revsRes.revisions || []).map(r => ({
    revisionId: String(r.id),
    documentId,
    editorName: r.lastModifyingUser?.displayName || 'Unknown Editor',
    editorEmail: r.lastModifyingUser?.emailAddress || '',
    modifiedAt: r.modifiedTime || fileMeta.modifiedTime || new Date().toISOString()
  }))

  const activities = (actRes.activities || []).map((a, idx) => ({
    id: `act-${documentId}-${idx}`,
    documentId,
    actorName: a.actors?.[0]?.user?.knownUser?.personName || 'Unknown Editor',
    actionType: a.primaryActionDetail?.edit ? 'edit' : 'activity',
    occurredAt: a.timestamp || a.timeRange?.endTime || fileMeta.modifiedTime || new Date().toISOString()
  }))

  const extracted = docRes ? extractDocsContent(docRes) : { text: '', tablesCount: 0 }

  return {
    document: {
      documentId,
      title: fileMeta.name || docRes?.title || 'Untitled Document',
      url: fileMeta.webViewLink || `https://docs.google.com/document/d/${documentId}/edit`,
      ownerName: owner.displayName || 'Unknown',
      ownerEmail: owner.emailAddress || '',
      modifiedAt: fileMeta.modifiedTime || new Date().toISOString(),
      collaborators,
      contentText: extracted.text,
      tablesCount: extracted.tablesCount
    },
    revisions,
    activities,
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
    if (total > MAX_BODY_BYTES) throw new GoogleHttpError(413, 'Request body too large.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function sendJson(res, status, data, extraHeaders = {}) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v)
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

export async function handleGdocsPayload(payload, { session = null, config = {}, fetchImpl = fetch } = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new GoogleHttpError(400, 'Request body must be a JSON object.')
  }
  const clientId = config.clientId || process.env.GOOGLE_CLIENT_ID || ''
  const clientSecret = config.clientSecret || process.env.GOOGLE_CLIENT_SECRET || ''
  const oauthConfigured = Boolean(clientId && clientSecret)

  let activeSession = session
  if (activeSession?.accessToken && activeSession.expiresAt && Date.now() > activeSession.expiresAt - 60000) {
    activeSession = await refreshGoogleAccessToken(activeSession, config, fetchImpl)
  }
  const token = activeSession?.accessToken || ''

  if (payload.action === 'status') {
    return {
      oauthConfigured,
      connected: Boolean(activeSession?.user && token),
      user: activeSession?.user || null,
      refreshedSession: activeSession !== session ? activeSession : null
    }
  }

  if (payload.action === 'disconnect') {
    return { connected: false, user: null, clearCookie: true }
  }

  if (payload.action === 'files') {
    if (!token) throw new GoogleHttpError(401, 'Connect your Google account first to browse Google Drive documents.', 'NOT_CONNECTED')
    const data = await googleFetch(
      "https://www.googleapis.com/drive/v3/files?q=mimeType%3D'application%2Fvnd.google-apps.document'%20and%20trashed%3Dfalse&fields=files(id,name,webViewLink,modifiedTime)&orderBy=modifiedTime%20desc&pageSize=25",
      { token, fetchImpl }
    )
    return {
      files: (data.files || []).map(f => ({
        documentId: f.id,
        title: f.name,
        url: f.webViewLink || `https://docs.google.com/document/d/${f.id}/edit`,
        modifiedAt: f.modifiedTime
      })),
      refreshedSession: activeSession !== session ? activeSession : null
    }
  }

  if (payload.action === 'sync') {
    const result = await fetchGoogleDocSyncData(payload.documentUrl || payload.documentId || '', { token, fetchImpl })
    return { ...result, refreshedSession: activeSession !== session ? activeSession : null }
  }

  throw new GoogleHttpError(400, 'Unsupported Google Docs action.')
}

export async function handleNodeGdocsRequest(req, res, config = {}) {
  const fetchImpl = config.fetchImpl || fetch
  const clientId = config.clientId || process.env.GOOGLE_CLIENT_ID || ''
  const clientSecret = config.clientSecret || process.env.GOOGLE_CLIENT_SECRET || ''
  const secure = isSecureRequest(req)
  const query = getQuery(req)
  const cookies = parseCookies(req.headers?.cookie)

  if (req.method === 'GET' && query.action === 'oauth-start') {
    if (!clientId || !clientSecret) {
      return sendJson(res, 501, {
        error: 'Google OAuth is not configured on this server (missing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET). Use Demo Mode to explore Google Docs tracking.'
      })
    }
    const state = randomBytes(16).toString('hex')
    const redirectUri = `${getOrigin(req)}/api/gdocs?action=oauth-callback`
    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth')
    authUrl.searchParams.set('client_id', clientId)
    authUrl.searchParams.set('redirect_uri', redirectUri)
    authUrl.searchParams.set('response_type', 'code')
    authUrl.searchParams.set('scope', GOOGLE_SCOPES)
    authUrl.searchParams.set('access_type', 'offline')
    authUrl.searchParams.set('prompt', 'consent')
    authUrl.searchParams.set('state', state)

    res.statusCode = 302
    res.setHeader('Set-Cookie', formatCookie(OAUTH_STATE_COOKIE, state, { maxAge: 600, secure }))
    res.setHeader('Location', authUrl.toString())
    res.end()
    return
  }

  if (req.method === 'GET' && query.action === 'oauth-callback') {
    const appTarget = `${getOrigin(req)}/#/assistant?tab=docs`
    if (query.error) {
      res.statusCode = 302
      res.setHeader('Location', `${appTarget}&gdocs_error=${encodeURIComponent(query.error)}`)
      res.end()
      return
    }
    const expectedState = cookies[OAUTH_STATE_COOKIE]
    if (!query.code || !query.state || !expectedState || query.state !== expectedState) {
      res.statusCode = 302
      res.setHeader('Location', `${appTarget}&gdocs_error=${encodeURIComponent('Google authorization check failed. Please try again.')}`)
      res.end()
      return
    }

    try {
      const tokenRes = await fetchImpl('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          code: query.code,
          redirect_uri: `${getOrigin(req)}/api/gdocs?action=oauth-callback`,
          grant_type: 'authorization_code'
        }).toString()
      })
      const tokenData = await tokenRes.json()
      if (!tokenRes.ok || !tokenData.access_token) {
        throw new Error(tokenData.error_description || 'Could not exchange Google authorization code.')
      }

      const userInfo = await googleFetch('https://www.googleapis.com/oauth2/v3/userinfo', { token: tokenData.access_token, fetchImpl })
      const sessionCookieValue = encryptGoogleSession({
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token || '',
        expiresAt: Date.now() + Number(tokenData.expires_in || 3600) * 1000,
        user: {
          email: userInfo.email || '',
          name: userInfo.name || userInfo.email || 'Google User',
          avatarUrl: userInfo.picture || ''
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
      res.setHeader('Location', `${appTarget}&gdocs_error=${encodeURIComponent(err?.message || 'Google authorization failed.')}`)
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
    const body = JSON.parse(rawBody.toString('utf8') || '{}')
    const session = decryptGoogleSession(cookies[SESSION_COOKIE], config)
    const result = await handleGdocsPayload(body, { session, config, fetchImpl })

    const headers = {}
    if (result.clearCookie) {
      headers['Set-Cookie'] = formatCookie(SESSION_COOKIE, '', { maxAge: 0, secure })
    } else if (result.refreshedSession) {
      headers['Set-Cookie'] = formatCookie(SESSION_COOKIE, encryptGoogleSession(result.refreshedSession, config), { maxAge: 60 * 60 * 24 * 7, secure })
    }
    delete result.refreshedSession
    return sendJson(res, 200, result, headers)
  } catch (err) {
    const status = err instanceof SyntaxError ? 400 : (err?.status >= 400 && err?.status < 600 ? err.status : 500)
    const headers = err?.status === 401 ? { 'Set-Cookie': formatCookie(SESSION_COOKIE, '', { maxAge: 0, secure }) } : {}
    return sendJson(res, status, { error: err?.message || 'Google Docs request failed.', code: err?.code || 'GOOGLE_ERROR' }, headers)
  }
}
