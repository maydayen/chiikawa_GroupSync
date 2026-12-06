import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  handleAnalysisPayload,
  handleNodeAnalysisRequest,
  parseJsonResponse,
  createChatCompletionWithFallback,
  createIlmuEmbedding
} from '../server/ilmu.js'
import { inferProjectMetadataFallback } from '../src/features/setup/setupMetadata.js'

test('handleAnalysisPayload rejects invalid payloads and unsupported actions', async () => {
  await assert.rejects(
    () => handleAnalysisPayload(null),
    err => err.status === 400
  )
  await assert.rejects(
    () => handleAnalysisPayload({ action: 'unknown' }),
    err => err.status === 400
  )
})

test('handleAnalysisPayload requires a non-empty message for refine and a server ILMU_API_KEY', async () => {
  const prevKey = process.env.ILMU_API_KEY
  delete process.env.ILMU_API_KEY
  try {
    await assert.rejects(
      () => handleAnalysisPayload({ action: 'refine', message: '   ' }),
      err => err.status === 400
    )
    await assert.rejects(
      () => handleAnalysisPayload({ action: 'analyze', documentText: 'Build app' }),
      err => err.status === 500 && /ILMU_API_KEY/.test(err.message)
    )
    await assert.rejects(
      () => handleAnalysisPayload({ action: 'overall-report', projectName: 'Test' }),
      err => err.status === 500 && /ILMU_API_KEY/.test(err.message)
    )
    await assert.rejects(
      () => handleAnalysisPayload({ action: 'detect-metadata', fileName: 'brief.pdf' }),
      err => err.status === 500 && /ILMU_API_KEY/.test(err.message)
    )
  } finally {
    if (prevKey !== undefined) {
      process.env.ILMU_API_KEY = prevKey
    }
  }
})

test('parseJsonResponse parses raw and fenced JSON and rejects malformed text', () => {
  assert.deepEqual(parseJsonResponse('{"ok":true,"count":2}'), { ok: true, count: 2 })
  assert.deepEqual(parseJsonResponse('```json\n{"reply":"done"}\n```'), { reply: 'done' })
  assert.deepEqual(parseJsonResponse('Here is the result:\n{"projectName":"Demo","course":"CS101"}'), {
    projectName: 'Demo',
    course: 'CS101'
  })
  assert.throws(() => parseJsonResponse(''), /empty response/i)
  assert.throws(() => parseJsonResponse('not valid json'), /Could not parse structured JSON/i)
})

test('createChatCompletionWithFallback sends OpenAI-compatible payload, falls back on 429, and classifies errors', async () => {
  const calls = []
  const fallbackFetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization })
    if (calls.length === 1) {
      return { ok: false, status: 429, async text() { return JSON.stringify({ error: { message: 'rate limited' } }) } }
    }
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({
          id: 'chatcmpl-1',
          model: calls[1].body.model,
          choices: [{ message: { content: '{"reply":"ok"}' } }],
          usage: { total_tokens: 12 }
        })
      }
    }
  }

  const res = await createChatCompletionWithFallback({
    apiKey: 'test-ilmu-key',
    systemInstruction: 'Be concise.',
    prompt: 'Hello',
    responseFormat: { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] },
    fetchImpl: fallbackFetch
  })
  assert.equal(calls.length, 2)
  assert.equal(calls[0].auth, 'Bearer test-ilmu-key')
  assert.equal(calls[0].body.response_format.type, 'json_object')
  assert.equal(res.outputText, '{"reply":"ok"}')

  await assert.rejects(
    () => createChatCompletionWithFallback({
      apiKey: 'bad-key',
      prompt: 'Hello',
      fetchImpl: async () => ({ ok: false, status: 401, async text() { return '{"error":"unauthorized"}' } })
    }),
    err => err.status === 401 && /authentication failed/i.test(err.message)
  )

  await assert.rejects(
    () => createChatCompletionWithFallback({
      apiKey: 'test-key',
      prompt: 'Hello',
      fetchImpl: async () => {
        const e = new Error('aborted')
        e.name = 'AbortError'
        throw e
      }
    }),
    err => err.status === 504 && /timed out/i.test(err.message)
  )
})

test('createIlmuEmbedding calls /embeddings with ILMU_EMBEDDING_MODEL', async () => {
  const seen = []
  const vec = await createIlmuEmbedding('project scope', {
    apiKey: 'test-ilmu-key',
    fetchImpl: async (url, init) => {
      seen.push({ url, body: JSON.parse(init.body) })
      return {
        ok: true,
        status: 200,
        async text() { return JSON.stringify({ data: [{ embedding: [0.1, 0.2, 0.3] }] }) }
      }
    }
  })
  assert.equal(seen[0].url.endsWith('/embeddings'), true)
  assert.deepEqual(vec, [0.1, 0.2, 0.3])
})

test('inferProjectMetadataFallback detects project name and course code from uploaded brief', () => {
  const fromDoc = inferProjectMetadataFallback({
    text: 'Course: SECV3032\n# Campus Waste Tracker App\nBuild a recycling tracker.',
    fileName: 'assignment_brief.pdf'
  })
  assert.equal(fromDoc.projectName, 'Campus Waste Tracker App')
  assert.equal(fromDoc.course, 'SECV3032')

  const fromFilename = inferProjectMetadataFallback({
    text: '',
    fileName: 'ENV302_solar_microgrid_proposal.pdf'
  })
  assert.equal(fromFilename.course, 'ENV302')
  assert.match(fromFilename.projectName, /solar microgrid proposal/i)
})

test('handleNodeAnalysisRequest rejects non-POST methods with 405', async () => {
  const req = new EventEmitter()
  req.method = 'GET'
  const headers = {}
  let body = ''
  const res = {
    statusCode: 0,
    setHeader(k, v) { headers[k] = v },
    end(chunk) { body = chunk }
  }

  await handleNodeAnalysisRequest(req, res)
  assert.equal(res.statusCode, 405)
  assert.equal(headers.Allow, 'POST')
  assert.match(body, /Method not allowed/)
})
