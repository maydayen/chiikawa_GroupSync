import { handleNodeGithubRequest } from '../server/github.js'

export default async function handler(req, res) {
  return handleNodeGithubRequest(req, res, {
    clientId: process.env.GITHUB_CLIENT_ID,
    clientSecret: process.env.GITHUB_CLIENT_SECRET,
    webhookSecret: process.env.GITHUB_WEBHOOK_SECRET,
    sessionSecret: process.env.GITHUB_SESSION_SECRET
  })
}
