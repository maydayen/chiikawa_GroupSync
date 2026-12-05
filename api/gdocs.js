import { handleNodeGdocsRequest } from '../server/gdocs.js'

export default async function handler(req, res) {
  return handleNodeGdocsRequest(req, res, {
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    sessionSecret: process.env.GOOGLE_SESSION_SECRET
  })
}
