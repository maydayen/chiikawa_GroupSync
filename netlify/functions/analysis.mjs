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
    const authHeader = String(req.headers.get('authorization') || '').trim()
    const tokenMatch = /^Bearer\s+(.+)$/i.exec(authHeader)
    const result = await handleAnalysisPayload(body, {
      apiKey: process.env.GEMINI_API_KEY,
      supabaseUrl: process.env.VITE_SUPABASE_URL,
      supabaseAnonKey:
        process.env.VITE_SUPABASE_ANON_KEY ||
        process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
        process.env.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY,
      accessToken: tokenMatch ? tokenMatch[1].trim() : ''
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
