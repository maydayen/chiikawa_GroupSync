import { futureSlots, preferredTimeZone } from '../utils/dateTime.js'
import { supabase, isDemoMode } from './supabase.js'

const API_BASE = String(import.meta.env?.VITE_API_BASE_URL || '').replace(/\/$/, '')
const ANALYSIS_ENDPOINT = `${API_BASE}/api/analysis`

async function postAnalysis(payload) {
  const headers = { 'Content-Type': 'application/json' }
  if (!isDemoMode && supabase) {
    try {
      const { data } = await supabase.auth.getSession()
      const token = data?.session?.access_token
      if (token) headers.Authorization = `Bearer ${token}`
    } catch { /* Fall back without bearer token if session lookup fails */ }
  }

  let response
  try {
    response = await fetch(ANALYSIS_ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    })
  } catch {
    throw new Error('Could not reach the analysis server. Please check your connection and try again.')
  }

  let data = null
  try {
    data = await response.json()
  } catch {
    data = null
  }

  if (!response.ok) {
    throw new Error(data?.error || `Analysis request failed (${response.status}).`)
  }

  return data
}

export async function detectProjectMetadata(params) {
  return postAnalysis({ action: 'detect-metadata', ...params })
}

export async function analyzeDocumentForTasks(params) {
  return postAnalysis({ action: 'analyze', ...params })
}

export async function refineTasksInConversation(params) {
  return postAnalysis({ action: 'refine', ...params })
}

export async function verifySubmission(params) {
  return postAnalysis({ action: 'verify', ...params })
}

export async function summarizeDraft(params) {
  return postAnalysis({ action: 'summarizeDraft', ...params })
}

export async function fetchProjectSignals(params) {
  return postAnalysis({ action: 'signals', ...params })
}

export async function requestNudgeDraft(params) {
  return postAnalysis({ action: 'nudge', ...params })
}

export async function requestProgressSummary(params) {
  return postAnalysis({ action: 'summarize', ...params })
}

export async function extractScheduleFromImage(params) {
  return postAnalysis({ action: 'extract-schedule', ...params, timeZone:preferredTimeZone() })
}

export async function suggestMeetingSlots(params) {
  const timeZone=preferredTimeZone()
  const result=await postAnalysis({ action: 'suggest-slots', ...params, timeZone })
  return {...result,slots:futureSlots(result.slots||[],Date.now(),timeZone)}
}

export async function requestGithubInsights(params) {
  return postAnalysis({ action: 'github-insights', ...params })
}

export async function requestWeeklyGithubReport(params) {
  return postAnalysis({ action: 'github-report', ...params })
}

export async function requestDocsInsights(params) {
  return postAnalysis({ action: 'docs-insights', ...params })
}

export async function requestWeeklyDocsReport(params) {
  return postAnalysis({ action: 'docs-report', ...params })
}

export async function requestOverallProjectReport(params) {
  return postAnalysis({ action: 'overall-report', ...params })
}

export async function askSyncyUnified(params) {
  return postAnalysis({ action: 'ask-syncy', ...params })
}

export async function syncProjectKnowledge(params) {
  return postAnalysis({ action: 'sync-knowledge', ...params })
}

export async function requestTaskDistributionReport(params) {
  return postAnalysis({ action: 'task-distribution-report', ...params })
}

export async function executeAskSyncyAction(params) {
  return postAnalysis({ action: 'ask-syncy-execute-action', ...params })
}

export async function cancelAskSyncyAction(params) {
  return postAnalysis({ action: 'ask-syncy-cancel-action', ...params })
}

export async function fetchAskSyncyActionLogs(params) {
  return postAnalysis({ action: 'ask-syncy-action-logs', ...params })
}
