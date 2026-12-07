import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { deflateSync } from 'node:zlib'
import {
  handleAnalysisPayload,
  handleNodeAnalysisRequest,
  parseJsonResponse,
  createChatCompletionWithFallback,
  createIlmuEmbedding,
  extractPdfTextFromBase64,
  detectProjectMetadata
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

function buildSamplePdfBase64(contentStreamText, padBytes = 0) {
  const compressed = deflateSync(Buffer.from(contentStreamText, 'latin1'))
  const header = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Length ' + compressed.length + ' /Filter /FlateDecode >>\nstream\n', 'latin1')
  const mid = Buffer.from('\nendstream\nendobj\n', 'latin1')
  const pad = padBytes > 0 ? Buffer.alloc(padBytes, 0x20) : Buffer.alloc(0)
  const footer = Buffer.from('%%EOF', 'latin1')
  return Buffer.concat([header, compressed, mid, pad, footer]).toString('base64')
}

test('extractPdfTextFromBase64 extracts text from FlateDecode streams and protects large PDFs from token overflow', async () => {
  const pdfStream = 'BT /F1 12 Tf 72 720 Td (SECV3032 Transaction Management) Tj T* [(Topic 6: ) -20 (ACID Properties)] TJ ET'
  const normalBase64 = buildSamplePdfBase64(pdfStream)
  const extracted = extractPdfTextFromBase64(normalBase64)
  assert.match(extracted, /SECV3032 Transaction Management/)
  assert.match(extracted, /Topic 6: ACID Properties/)

  // Simulate a >1.1M base64 PDF (~1.2MB base64): must send extracted text rather than raw base64 file block
  const oversizedBase64 = buildSamplePdfBase64(pdfStream, 900_000)
  assert.equal(oversizedBase64.length > 1_100_000, true)

  const sentPayloads = []
  const res = await createChatCompletionWithFallback({
    apiKey: 'test-key',
    prompt: 'Analyze this brief.',
    attachment: {
      fileBase64: oversizedBase64,
      fileMimeType: 'application/pdf',
      fileName: 'DP Topic 6 - Transaction Management.pdf'
    },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body)
      sentPayloads.push(body)
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({ id: 'ok-1', model: body.model, choices: [{ message: { content: '{"ok":true}' } }] })
        }
      }
    }
  })
  assert.equal(res.outputText, '{"ok":true}')
  assert.equal(typeof sentPayloads[0].messages[0].content, 'string')
  assert.match(sentPayloads[0].messages[0].content, /SECV3032 Transaction Management/)

  // Verify context-limit 400 on a smaller PDF falls back cleanly to extracted text
  let attempt = 0
  const retryRes = await createChatCompletionWithFallback({
    apiKey: 'test-key',
    prompt: 'Summarize PDF',
    attachment: { fileBase64: normalBase64, fileMimeType: 'application/pdf', fileName: 'brief.pdf' },
    fetchImpl: async (_url, init) => {
      attempt++
      if (attempt === 1) {
        return {
          ok: false,
          status: 400,
          async text() {
            return JSON.stringify({ error: { message: 'This model\'s maximum context length is 1000000 tokens.' } })
          }
        }
      }
      const body = JSON.parse(init.body)
      assert.equal(typeof body.messages[0].content, 'string')
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({ id: 'ok-2', model: body.model, choices: [{ message: { content: '{"retried":true}' } }] })
        }
      }
    }
  })
  assert.equal(attempt, 2)
  assert.equal(retryRes.outputText, '{"retried":true}')

  // Oversized image-only PDF with no selectable text gracefully falls back in detectProjectMetadata
  const emptyOversizedPdf = Buffer.from(`%PDF-1.4\n${' '.repeat(900_000)}\n%%EOF`, 'latin1').toString('base64')
  const meta = await detectProjectMetadata({
    fileBase64: emptyOversizedPdf,
    fileMimeType: 'application/pdf',
    fileName: 'DP Topic 6 - Transaction Management.pdf',
    apiKey: 'test-key'
  })
  assert.equal(meta.projectName, 'DP Topic 6 Transaction Management')
})

test('AI backlog records stage-by-stage traces and supports ai-logs and ai-logs-clear actions', async () => {
  await handleAnalysisPayload({ action: 'ai-logs-clear' })
  await assert.rejects(
    () => handleAnalysisPayload({ action: 'refine', message: '   ' }),
    err => err.status === 400
  )
  const { logs } = await handleAnalysisPayload({ action: 'ai-logs', limit: 10 })
  assert.equal(logs.length, 1)
  assert.equal(logs[0].action, 'refine')
  assert.equal(logs[0].status, 'error')
  assert.equal(logs[0].error.status, 400)
  assert.match(logs[0].error.message, /Follow-up message is required/i)

  const cleared = await handleAnalysisPayload({ action: 'ai-logs-clear' })
  assert.equal(cleared.ok, true)
  const afterClear = await handleAnalysisPayload({ action: 'ai-logs' })
  assert.equal(afterClear.logs.length, 0)
})
