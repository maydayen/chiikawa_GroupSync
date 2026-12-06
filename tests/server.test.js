import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { handleAppRequest } from '../server/index.js'

function mockReqRes({ method = 'GET', url = '/', headers = {} } = {}) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.headers = headers
  let body = ''
  const resHeaders = {}
  const res = {
    statusCode: 0,
    headersSent: false,
    setHeader(k, v) { resHeaders[k.toLowerCase()] = v },
    end(chunk) {
      if (chunk) body += chunk
      this.headersSent = true
    }
  }
  return { req, res, getResult: () => ({ status: res.statusCode, headers: resHeaders, body }) }
}

test('handleAppRequest serves /health and /api/github OAuth routes as JSON/redirects instead of SPA HTML', async () => {
  const health = mockReqRes({ url: '/health' })
  await handleAppRequest(health.req, health.res)
  assert.equal(health.getResult().status, 200)
  assert.deepEqual(JSON.parse(health.getResult().body), { ok: true })

  const statusCall = mockReqRes({ method: 'POST', url: '/api/github' })
  statusCall.req.body = { action: 'status' }
  await handleAppRequest(statusCall.req, statusCall.res, {
    env: { GITHUB_CLIENT_ID: 'cid', GITHUB_CLIENT_SECRET: 'csec' }
  })
  const parsedStatus = JSON.parse(statusCall.getResult().body)
  assert.equal(statusCall.getResult().status, 200)
  assert.equal(parsedStatus.oauthConfigured, true)

  const oauthStart = mockReqRes({
    url: '/api/github?action=oauth-start',
    headers: {
      host: 'chiikawagroupsync-production.up.railway.app',
      'x-forwarded-proto': 'https'
    }
  })
  await handleAppRequest(oauthStart.req, oauthStart.res, {
    env: { GITHUB_CLIENT_ID: 'cid', GITHUB_CLIENT_SECRET: 'csec' }
  })
  const oauthResult = oauthStart.getResult()
  assert.equal(oauthResult.status, 302)
  const loc = new URL(oauthResult.headers.location)
  assert.equal(
    loc.searchParams.get('redirect_uri'),
    'https://chiikawagroupsync-production.up.railway.app/api/github?action=oauth-callback'
  )
})
