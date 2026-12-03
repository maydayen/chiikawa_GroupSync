import { handleNodeAnalysisRequest } from '../server/gemini.js'

/**
 * Vercel serverless endpoint for Gemini task analysis and refinement.
 */
export default async function handler(req, res) {
  return handleNodeAnalysisRequest(req, res, {
    apiKey: process.env.GEMINI_API_KEY
  })
}
