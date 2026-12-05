import { Readable } from 'node:stream'
import { handleNodeGdocsRequest } from '../../server/gdocs.js'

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

  await handleNodeGdocsRequest(nodeReq, nodeRes, {
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    sessionSecret: process.env.GOOGLE_SESSION_SECRET
  })

  return new Response(responseBody, { status: statusCode, headers: outHeaders })
}
