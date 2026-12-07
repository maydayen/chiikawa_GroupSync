import { AsyncLocalStorage } from 'node:async_hooks'

const MAX_BACKLOG_ENTRIES = 60
const traceStorage = new AsyncLocalStorage()
const backlogEntries = []
let traceSeq = 0

function summarizeInput(payload = {}) {
  const fileName = String(payload?.fileName || payload?.rubric?.fileName || '').trim()
  const fileMimeType = String(payload?.fileMimeType || payload?.rubric?.fileMimeType || '').trim()
  const rawBase64 = String(payload?.fileBase64 || payload?.rubric?.fileBase64 || '').replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '')
  const documentText = String(payload?.documentText || payload?.rubricText || payload?.rubric?.content || payload?.message || '')
  return {
    fileName: fileName || '',
    fileMimeType: fileMimeType || '',
    approxFileKb: rawBase64 ? Math.round((rawBase64.length * 0.75) / 1024) : 0,
    inputChars: documentText.length,
    projectName: String(payload?.projectName || payload?.workspace?.project?.name || '').trim()
  }
}

export function getActiveAiTrace() {
  return traceStorage.getStore() || null
}

export function recordAiStage(name, { status = 'ok', durationMs = 0, detail = '' } = {}, explicitTrace = null) {
  const trace = explicitTrace || getActiveAiTrace()
  if (!trace) return
  trace.stages.push({
    name: String(name || 'step'),
    status: status === 'error' || status === 'warn' ? status : 'ok',
    durationMs: Math.max(0, Math.round(Number(durationMs) || 0)),
    detail: String(detail || '').slice(0, 400)
  })
}

export function setAiTraceMeta(patch = {}, explicitTrace = null) {
  const trace = explicitTrace || getActiveAiTrace()
  if (!trace || !patch || typeof patch !== 'object') return
  if (patch.model) trace.model = String(patch.model)
  if (patch.fallbackReason) trace.fallbackReason = String(patch.fallbackReason).slice(0, 500)
  if (Array.isArray(patch.warnings) && patch.warnings.length) {
    trace.warnings = [...new Set([...trace.warnings, ...patch.warnings.map(w => String(w || '').slice(0, 300)).filter(Boolean)])].slice(0, 12)
  }
  if (patch.extraction) {
    trace.extraction = { ...(trace.extraction || {}), ...patch.extraction }
  }
}

function pushBacklogEntry(entry) {
  backlogEntries.unshift(entry)
  if (backlogEntries.length > MAX_BACKLOG_ENTRIES) {
    backlogEntries.length = MAX_BACKLOG_ENTRIES
  }
  if (!process.env.NODE_TEST_CONTEXT) {
    const failedStage = entry.stages.find(s => s.status === 'error') || entry.stages.find(s => s.status === 'warn')
    const stageInfo = failedStage ? ` stage=${failedStage.name} (${failedStage.detail})` : ''
    const errInfo = entry.error?.message ? ` err="${entry.error.message}"` : ''
    console.log(
      `[AI-BACKLOG] ${entry.id} action=${entry.action} status=${entry.status} total=${entry.totalMs}ms model=${entry.model || '-'}${stageInfo}${errInfo}`
    )
  }
}

export async function runWithAiTrace(action, payload, fn) {
  const startedMs = Date.now()
  const trace = {
    id: `ai-${startedMs.toString(36)}-${++traceSeq}`,
    action: String(action || 'unknown'),
    startedAt: new Date(startedMs).toISOString(),
    status: 'running',
    totalMs: 0,
    model: '',
    input: summarizeInput(payload),
    extraction: null,
    stages: [],
    fallbackReason: '',
    warnings: [],
    error: null
  }

  return traceStorage.run(trace, async () => {
    try {
      const result = await fn(trace)
      trace.totalMs = Math.max(0, Date.now() - startedMs)

      const usedFallback = Boolean(result?.usedFallback || result?.validation?.usedFallback)
      const fbReason = result?.fallbackReason || result?.validation?.fallbackReason || trace.fallbackReason || ''
      if (fbReason) trace.fallbackReason = String(fbReason).slice(0, 500)

      const collectedWarnings = []
      if (Array.isArray(result?.extractionStatus?.warnings)) collectedWarnings.push(...result.extractionStatus.warnings)
      if (Array.isArray(result?.validation?.warnings)) {
        for (const w of result.validation.warnings) {
          collectedWarnings.push(typeof w === 'string' ? w : w?.message || '')
        }
      }
      if (Array.isArray(result?.validation?.errors)) {
        for (const e of result.validation.errors) {
          collectedWarnings.push(typeof e === 'string' ? e : e?.message || '')
        }
      }
      if (collectedWarnings.length) {
        setAiTraceMeta({ warnings: collectedWarnings }, trace)
      }

      trace.status = usedFallback ? 'fallback' : 'ok'
      pushBacklogEntry({ ...trace })
      return result
    } catch (err) {
      trace.totalMs = Math.max(0, Date.now() - startedMs)
      trace.status = 'error'
      const lastErrorStage = [...trace.stages].reverse().find(s => s.status === 'error')?.name || 'request'
      trace.error = {
        status: Number(err?.status) || 500,
        stage: lastErrorStage,
        message: String(err?.message || err || 'Unknown AI error').slice(0, 500)
      }
      pushBacklogEntry({ ...trace })
      throw err
    }
  })
}

export function getAiBacklog(limit = 30) {
  const safeLimit = Math.max(1, Math.min(MAX_BACKLOG_ENTRIES, Number(limit) || 30))
  return backlogEntries.slice(0, safeLimit)
}

export function clearAiBacklog() {
  backlogEntries.length = 0
}
