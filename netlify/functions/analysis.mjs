import { errorStatus, handleAnalysisPayload } from '../../server/gemini.js'

/**
 * Netlify Functions v2 endpoint for Gemini task analysis and refinement.
 */
export default async function handler(req) {
  if (req.method !== 'POST') {
    return Response.json(
      { error: 'Method not allowed. Use POST.' },
      { status: 405, headers: { Allow: 'POST' } }
    )
  }

  try {
    const body = await req.json()
    const result = await handleAnalysisPayload(body, {
      apiKey: process.env.GEMINI_API_KEY
    })
    return Response.json(result, { status: 200 })
  } catch (err) {
    const status = err instanceof SyntaxError ? 400 : errorStatus(err)
    return Response.json(
      { error: err?.message || 'Failed to run Gemini analysis on the server.' },
      { status }
    )
  }
}
