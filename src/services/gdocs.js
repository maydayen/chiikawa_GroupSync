const API_BASE = String(import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')
const GDOCS_ENDPOINT = `${API_BASE}/api/gdocs`

async function postGdocs(payload) {
  let response
  try {
    response = await fetch(GDOCS_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(payload)
    })
  } catch {
    throw new Error('Could not reach the Google Docs integration server. Check your connection and try again.')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const err = new Error(data?.error || `Google Docs request failed (${response.status}).`)
    err.status = response.status
    err.code = data?.code || 'GOOGLE_ERROR'
    throw err
  }
  return data
}

export function getGoogleOAuthStartUrl() {
  return `${GDOCS_ENDPOINT}?action=oauth-start`
}

export async function fetchGoogleStatus() {
  return postGdocs({ action: 'status' })
}

export async function disconnectGoogleAccount() {
  return postGdocs({ action: 'disconnect' })
}

export async function fetchAccessibleGoogleDocs() {
  return postGdocs({ action: 'files' })
}

export async function syncGoogleDocument(documentUrlOrId) {
  return postGdocs({ action: 'sync', documentUrl: documentUrlOrId })
}
