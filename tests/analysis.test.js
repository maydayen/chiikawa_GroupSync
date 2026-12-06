import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { handleAnalysisPayload, handleNodeAnalysisRequest } from '../server/gemini.js'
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

test('handleAnalysisPayload requires a non-empty message for refine and a server API key', async () => {
  const prevKey = process.env.GEMINI_API_KEY
  delete process.env.GEMINI_API_KEY
  try {
    await assert.rejects(
      () => handleAnalysisPayload({ action: 'refine', message: '   ' }),
      err => err.status === 400
    )
    await assert.rejects(
      () => handleAnalysisPayload({ action: 'analyze', documentText: 'Build app' }),
      err => err.status === 500 && /GEMINI_API_KEY/.test(err.message)
    )
    await assert.rejects(
      () => handleAnalysisPayload({ action: 'overall-report', projectName: 'Test' }),
      err => err.status === 500 && /GEMINI_API_KEY/.test(err.message)
    )
    await assert.rejects(
      () => handleAnalysisPayload({ action: 'detect-metadata', fileName: 'brief.pdf' }),
      err => err.status === 500 && /GEMINI_API_KEY/.test(err.message)
    )
  } finally {
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey
    }
  }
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
