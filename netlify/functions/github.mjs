import { Readable } from 'node:stream'
import { handleNodeGithubRequest } from '../../server/github.js'

export default async function handler(req) {
  const headers = {}
  req.headers.forEach((v, k) => { headers[k] = v })
  const rawBody = req.method === 'POST' ? await req.text() : undefined
  const nodeReq = Readable.from(rawBody ? [rawBody] : [])
  nodeReq.method = req.method
  nodeReq.url = req.url
  nodeReq.headers = headers

  let statusCode = 200
  const outHeaders = {}
  let responseBody = ''

  const nodeRes = {
    get statusCode() { return statusCode },
    set statusCode(code) { statusCode = code },
    setHeader(k, v) { outHeaders[k] = v },
    end(chunk = '') { responseBody = String(chunk) }
  }

  await handleNodeGithubRequest(nodeReq, nodeRes, {
    clientId: process.env.GITHUB_CLIENT_ID,
    clientSecret: process.env.GITHUB_CLIENT_SECRET,
    webhookSecret: process.env.GITHUB_WEBHOOK_SECRET,
    sessionSecret: process.env.GITHUB_SESSION_SECRET
  })

  return new Response(responseBody, { status: statusCode, headers: outHeaders })
}
