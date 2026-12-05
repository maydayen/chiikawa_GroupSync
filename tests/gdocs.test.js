import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parseGoogleDocId,
  encryptGoogleSession,
  decryptGoogleSession,
  extractDocsContent,
  fetchGoogleDocSyncData,
  handleGdocsPayload
} from '../server/gdocs.js'
import { handleAnalysisPayload } from '../server/gemini.js'
import {
  detectSections,
  diffSnapshots,
  matchGoogleEditorToMember,
  aggregateSectionContributions,
  linkDocsToTasks,
  computeGdocsCompletionPercent
} from '../src/stores/gdocsAnalytics.js'
import { createDemoGdocsData } from '../src/stores/gdocsDemo.js'

function mockRes(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data
  }
}

test('Google Docs URL parsing, session encryption, and disconnect', async () => {
  assert.equal(parseGoogleDocId('https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/edit'), '1AbCdEfGhIjKlMnOpQrStUvWxYz123456')
  assert.throws(() => parseGoogleDocId('invalid'), err => err.status === 400)

  const session = { accessToken: 'ya29.secret', user: { email: 'a@utm.my', name: 'Amelia' }, expiresAt: Date.now() + 3600000 }
  const encrypted = encryptGoogleSession(session, { sessionSecret: 'gdocs-sec' })
  assert.ok(!encrypted.includes('ya29.secret'))
  assert.deepEqual(decryptGoogleSession(encrypted, { sessionSecret: 'gdocs-sec' }), session)

  const status = await handleGdocsPayload({ action: 'status' }, { session, config: { clientId: 'cid', clientSecret: 'csec' } })
  assert.equal(status.connected, true)
  assert.equal(status.oauthConfigured, true)

  const disc = await handleGdocsPayload({ action: 'disconnect' }, { session })
  assert.equal(disc.connected, false)
  assert.equal(disc.clearCookie, true)
})

test('fetchGoogleDocSyncData retrieves metadata, collaborators, revisions, and handles Unknown Editor & errors', async () => {
  const docId = '1AbCdEfGhIjKlMnOpQrStUvWxYz123456'
  const synced = await fetchGoogleDocSyncData(docId, {
    token: 'valid-token',
    fetchImpl: async (url) => {
      if (url.includes('/permissions')) return mockRes({ permissions: [{ displayName: 'Amelia', emailAddress: 'amelia@utm.my', role: 'writer' }] })
      if (url.includes('/revisions')) return mockRes({ revisions: [{ id: 'r1', modifiedTime: '2026-12-05T10:00:00Z', lastModifyingUser: {} }] })
      if (url.includes('docs.googleapis.com')) return mockRes({
        title: 'Final Report',
        body: {
          content: [
            { paragraph: { paragraphStyle: { namedStyleType: 'HEADING_1' }, elements: [{ textRun: { content: 'Introduction\n' } }] } },
            { paragraph: { elements: [{ textRun: { content: 'Initial paragraph.\n' } }] } }
          ]
        }
      })
      if (url.includes('driveactivity.googleapis.com')) return mockRes({ activities: [] })
      return mockRes({ id: docId, name: 'Final Report', webViewLink: `https://docs.google.com/document/d/${docId}/edit`, modifiedTime: '2026-12-05T10:00:00Z', owners: [{ displayName: 'You', emailAddress: 'you@utm.my' }] })
    }
  })

  assert.equal(synced.document.title, 'Final Report')
  assert.equal(synced.revisions[0].editorName, 'Unknown Editor')
  assert.match(synced.document.contentText, /# Introduction/)

  await assert.rejects(
    () => fetchGoogleDocSyncData(docId, { token: 'bad', fetchImpl: async () => mockRes({}, 401) }),
    err => err.status === 401
  )
  await assert.rejects(
    () => fetchGoogleDocSyncData(docId, { token: 'ok', fetchImpl: async () => mockRes({}, 404) }),
    err => err.status === 404
  )
})

test('section detection, snapshot diffing, multi-contributor preservation, and non-auto-completing task links', () => {
  const prev = '# Introduction\nOld intro line.\n# Methodology\nSurvey of 50 students.'
  const next = '# Introduction\nUpdated intro line.\n# Methodology\nSurvey of 50 students.\n# Conclusion\nNew conclusion.'

  const sections = detectSections(next, ['Custom Appendix'])
  assert.equal(sections.length, 3)

  const diff = diffSnapshots(prev, next)
  assert.equal(diff.counts.modified, 1)
  assert.equal(diff.counts.added, 2)

  const members = [{ name: 'You' }, { name: 'Amelia' }, { name: 'Marcus' }]
  assert.equal(matchGoogleEditorToMember('', '', members), 'Unknown Editor')

  const demo = createDemoGdocsData()
  const revs = [
    ...demo.revisions,
    { revisionId: 'rev-599', documentId: 'demo-doc-final-report', editorName: 'Marcus', editorEmail: 'marcus@student.utm.my', modifiedAt: '2026-12-05T11:00:00Z', sectionName: 'Introduction', changeType: 'added' }
  ]
  const secContribs = aggregateSectionContributions(revs, members)
  const intro = secContribs.find(s => s.sectionName === 'Introduction')
  assert.equal(intro.contributors.length, 2)

  const tasks = [{ id: 1, title: 'Write Literature Review', owner: 'Amelia', status: 'In progress' }]
  const linked = linkDocsToTasks(tasks, demo.documents, demo.revisions)
  assert.equal(linked[0].hasEvidence, true)
  assert.equal(linked[0].sectionName, 'Literature Review')
  // Editing activity must NEVER auto-complete a SyncKita task
  assert.equal(tasks[0].status, 'In progress')

  assert.equal(computeGdocsCompletionPercent({ documents: [] }), 0)
  assert.ok(computeGdocsCompletionPercent({ documents: [], uploadedLinks: ['https://docs.google.com/document/d/abc/edit'] }) > 0)
  const docPct = computeGdocsCompletionPercent({
    documents: demo.documents,
    sectionContributions: secContribs,
    taskLinks: linked
  })
  assert.ok(docPct > 0 && docPct <= 100)
})

test('AI docs insights and report require server GEMINI_API_KEY', async () => {
  const prevKey = process.env.GEMINI_API_KEY
  delete process.env.GEMINI_API_KEY
  try {
    await assert.rejects(
      () => handleAnalysisPayload({ action: 'docs-insights', question: 'Who edited Introduction?' }),
      err => err.status === 500 && /GEMINI_API_KEY/.test(err.message)
    )
    await assert.rejects(
      () => handleAnalysisPayload({ action: 'docs-report', docsContext: {} }),
      err => err.status === 500 && /GEMINI_API_KEY/.test(err.message)
    )
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey
  }
})
