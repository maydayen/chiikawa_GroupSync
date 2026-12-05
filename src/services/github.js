const API_BASE = String(import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')
const GITHUB_ENDPOINT = `${API_BASE}/api/github`

async function postGithub(payload) {
  let response
  try {
    response = await fetch(GITHUB_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(payload)
    })
  } catch {
    throw new Error('Could not reach the GitHub integration server. Check your connection and try again.')
  }

  let data = null
  try {
    data = await response.json()
  } catch {
    data = null
  }

  if (!response.ok) {
    const err = new Error(data?.error || `GitHub request failed (${response.status}).`)
    err.status = response.status
    err.code = data?.code || 'GITHUB_ERROR'
    throw err
  }

  return data
}

export function getGithubOAuthStartUrl() {
  return `${GITHUB_ENDPOINT}?action=oauth-start`
}

export async function fetchGithubStatus(verify = false) {
  return postGithub({ action: 'status', verify })
}

export async function disconnectGithubAccount() {
  return postGithub({ action: 'disconnect' })
}

export async function fetchAccessibleRepositories() {
  return postGithub({ action: 'repos' })
}

export async function syncGithubRepository(repository) {
  return postGithub({ action: 'sync', repository })
}

export async function sendGithubWebhookEvent(eventType, payload, deliveryId) {
  let response
  try {
    response = await fetch(`${GITHUB_ENDPOINT}?action=webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': eventType,
        ...(deliveryId ? { 'X-GitHub-Delivery': deliveryId } : {})
      },
      body: JSON.stringify(payload)
    })
  } catch {
    throw new Error('Could not reach the GitHub webhook endpoint.')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(data?.error || `Webhook processing failed (${response.status}).`)
  }
  return data
}
