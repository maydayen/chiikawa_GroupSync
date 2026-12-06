import { handleNodeAnalysisRequest } from '../server/ilmu.js'

/**
 * Vercel serverless endpoint for ILMU AI analysis and refinement.
 */
export default async function handler(req, res) {
  return handleNodeAnalysisRequest(req, res, {
    apiKey: process.env.ILMU_API_KEY
  })
}
