import { inflateRawSync } from 'node:zlib'
import { todayKey, weekStart as currentWeekStart, futureSlots, preferredTimeZone } from '../src/utils/dateTime.js'
import { productivityPrefsFromDb } from '../src/utils/taskPlanning.js'
import {
  buildDeterministicFallbackPlan,
  resolveMemberProfiles,
  validateAndRepairPlan
} from './planValidator.js'
import {
  extractDeadlineFromText,
  extractPdfTextFromBase64,
  parseFlexibleDate
} from './pdfExtract.js'

export const ILMU_BASE_URL = String(process.env.ILMU_BASE_URL || 'https://api.ilmu.ai/v1').replace(/\/$/, '')
export const ILMU_CHAT_MODELS = [
  process.env.ILMU_MODEL || 'ilmu-glm-5.3-flash',
  'ilmu-glm-5.3',
  'ilmu-mini-v3.3'
].filter((m, i, a) => m && a.indexOf(m) === i)
export const ILMU_VISION_MODELS = [
  process.env.ILMU_VISION_MODEL || 'ilmu-vision-v1.3',
  'ilmu-glm-5.3'
].filter((m, i, a) => m && a.indexOf(m) === i)
export const ILMU_EMBEDDING_MODEL = process.env.ILMU_EMBEDDING_MODEL || 'ilmu-embedding-v1'

const MAX_BODY_BYTES = 6 * 1024 * 1024
const DEFAULT_TIMEOUT_MS = 45000

const CHECKPOINTS_FORMAT = {
  type: 'text',
  mime_type: 'application/json',
  schema: {
    type: 'object',
    properties: {
      reply: { type: 'string', description: 'Concise conversational verdict on the draft against the rubric.' },
      ready: { type: 'boolean', description: 'True when every checkpoint is met.' },
      checkpoints: {
        type: 'array',
        description: 'Course-specific submission checkpoints derived from the rubric, in rubric order.',
        items: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Short checkpoint label, e.g. "Methodology with budget justification".' },
            met: { type: 'boolean', description: 'True when the draft satisfies this criterion.' },
            note: { type: 'string', description: 'One sentence: what was found or what is missing.' }
          },
          required: ['title', 'met']
        }
      }
    },
    required: ['reply', 'checkpoints']
  }
}

const SIGNALS_FORMAT = {
  type: 'text',
  mime_type: 'application/json',
  schema: {
    type: 'object',
    properties: {
      reply: { type: 'string', description: 'One or two sentences summarising overall project health.' },
      alerts: {
        type: 'array',
        description: '2-4 concrete, specific risk alerts. Each must cite real names/numbers from the provided data.',
        items: {
          type: 'object',
          properties: {
            severity: { type: 'string', enum: ['High', 'Medium', 'Low'] },
            title: { type: 'string', description: 'Short headline, e.g. "AT has 2 overdue tasks blocking the final report".' },
            detail: { type: 'string', description: 'Why it matters and what to do next, one or two sentences.' },
            teammate: { type: 'string', description: 'Exact member name to nudge, or empty string when not aimed at one person.' },
            stalled: { type: 'boolean', description: 'True when a gentle reminder message would help.' }
          },
          required: ['severity', 'title', 'detail']
        }
      }
    },
    required: ['reply', 'alerts']
  }
}

const NUDGE_FORMAT = {
  type: 'text',
  mime_type: 'application/json',
  schema: {
    type: 'object',
    properties: {
      message: { type: 'string', description: 'A polite, ready-to-paste WhatsApp/Telegram reminder addressed to the teammate. 2-4 sentences, warm tone, references the specific task and deadline, offers help.' }
    },
    required: ['message']
  }
}

const SUMMARY_FORMAT = {
  type: 'text',
  mime_type: 'application/json',
  schema: {
    type: 'object',
    properties: {
      reply: { type: 'string', description: 'A fair contribution summary for peer review, mentioning each member by name with concrete numbers from the data.' }
    },
    required: ['reply']
  }
}

const DRAFT_SUMMARY_FORMAT = {
  type: 'text',
  mime_type: 'application/json',
  schema: {
    type: 'object',
    properties: {
      reply: { type: 'string', description: '2-4 sentence overview of what the draft covers and its completeness.' },
      workItems: {
        type: 'array',
        description: 'The concrete pieces of work the draft already contains, e.g. "Calculations for short line model", "Two results tables".',
        items: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Short label of the completed work item.' },
            detail: { type: 'string', description: 'One sentence describing what was actually done.' }
          },
          required: ['title']
        }
      },
      nextSteps: {
        type: 'array',
        description: 'The remaining work the user still needs to do to finish the submission, derived from rubric gaps and missing sections.',
        items: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Short label of the remaining work.' },
            detail: { type: 'string', description: 'One sentence on what to produce.' }
          },
          required: ['title']
        }
      }
    },
    required: ['reply', 'workItems']
  }
}

const TASK_DISTRIBUTION_FORMAT = {
  type: 'text',
  mime_type: 'application/json',
  schema: {
    type: 'object',
    properties: {
      reply: {
        type: 'string',
        description: 'Concise conversational response explaining the adaptive task breakdown, target date choices, or requested edits.'
      },
      summary: {
        type: 'string',
        description: 'One-sentence summary of the overall workload balance and scheduling strategy.'
      },
      assumptions: {
        type: 'array',
        items: { type: 'string' },
        description: 'Explicit assumptions made where project details or confirmed availability were missing.'
      },
      missingInfoQuestions: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional follow-up questions if critical assignment details are missing.'
      },
      tasks: {
        type: 'array',
        description: 'List of distributed project tasks assigned across authorized team members.',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            description: { type: 'string' },
            owner: { type: 'string', description: 'Exact authorized member name.' },
            ownerUserId: { type: 'string', description: 'Exact authorized member user ID when provided.' },
            priority: { type: 'string', enum: ['High', 'Medium', 'Low'] },
            complexity: { type: 'string', enum: ['High', 'Medium', 'Low'] },
            due: { type: 'string', description: 'Official deadline in YYYY-MM-DD format.' },
            officialDeadline: { type: 'string', description: 'Official deadline in YYYY-MM-DD format.' },
            targetDate: { type: 'string', description: 'Recommended AI completion target in YYYY-MM-DD format, earlier than officialDeadline when feasible.' },
            estimatedHours: { type: 'number', description: 'Estimated effort in hours (e.g. 2, 3.5, 6).' },
            effort: { type: 'string', description: 'Short estimate such as 2h, 4h, or 1d.' },
            rubricRequirement: { type: 'string', description: 'Specific rubric criterion or mandatory deliverable this task satisfies.' },
            dependsOn: { type: 'array', items: { type: 'string' }, description: 'Prerequisite task IDs or exact titles that must finish first.' },
            suggestedSessions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  date: { type: 'string', description: 'YYYY-MM-DD' },
                  start: { type: 'string', description: 'HH:MM 24h' },
                  end: { type: 'string', description: 'HH:MM 24h' }
                },
                required: ['date', 'start', 'end']
              }
            },
            explanation: { type: 'string', description: 'Concise explanation of why this member, effort balance, and target date are suitable.' },
            schedulingRisk: { type: 'string', description: 'Scheduling risk if no earlier feasible target exists; never invent unavailable time.' }
          },
          required: ['title', 'owner', 'priority', 'due', 'targetDate', 'estimatedHours', 'explanation']
        }
      }
    },
    required: ['reply', 'tasks']
  }
}

const PROJECT_METADATA_FORMAT = {
  type: 'text',
  mime_type: 'application/json',
  schema: {
    type: 'object',
    properties: {
      projectName: {
        type: 'string',
        description: 'Concise project or assignment title found in the document (max 60 characters).'
      },
      course: {
        type: 'string',
        description: 'Course code, subject name, or short label found in the document (e.g. ENV302, SECV3032), or empty string if none.'
      },
      dueDate: {
        type: 'string',
        description: 'Final assignment/project submission deadline in YYYY-MM-DD format if mentioned in the document, or empty string if none.'
      }
    },
    required: ['projectName', 'course']
  }
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function cleanBase64(raw) {
  const str = String(raw || '').trim()
  if (!str) return ''
  return str.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '')
}

export function getServerApiKey(overrideKey) {
  const key = String(overrideKey || process.env.ILMU_API_KEY || '').trim()
  if (!key) {
    throw new HttpError(500, 'ILMU API key is not configured on the server. Set ILMU_API_KEY in your environment.')
  }
  return key
}

export function parseJsonResponse(text) {
  if (!text) {
    throw new Error('ILMU returned an empty response.')
  }
  const cleaned = String(text)
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim()
  try {
    return JSON.parse(cleaned)
  } catch {
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1))
    }
    throw new Error('Could not parse structured JSON from ILMU response.')
  }
}

export function isRateLimitError(err) {
  const msg = String(err?.message || err || '')
  return err?.status === 429 || /\b429\b|rate limit|quota|resource_exhausted|too many requests/i.test(msg)
}

function formatJsonSchemaGuidance(responseFormat) {
  const schema = responseFormat?.schema || (responseFormat?.type === 'object' ? responseFormat : null)
  if (!schema) return ''
  return [
    'OUTPUT REQUIREMENT: Respond strictly with a valid JSON object matching this exact schema (no markdown fences or extra commentary):',
    JSON.stringify(schema)
  ].join('\n')
}

/**
 * Extract plain readable text from a base64-encoded DOCX archive using Node's
 * built-in zlib without third-party dependencies.
 */
function extractDocxTextFromBase64(base64) {
  try {
    const buf = Buffer.from(base64, 'base64')
    const targetName = Buffer.from('word/document.xml', 'utf8')
    let offset = 0
    while (offset <= buf.length - 30) {
      const idx = buf.indexOf(targetName, offset)
      if (idx === -1) break
      // Local file header signature PK\x03\x04 sits 30 bytes + nameLen before compressed data
      const headerStart = idx - 30
      if (headerStart >= 0 && buf.readUInt32LE(headerStart) === 0x04034b50) {
        const compression = buf.readUInt16LE(headerStart + 8)
        const compressedSize = buf.readUInt32LE(headerStart + 18)
        const nameLen = buf.readUInt16LE(headerStart + 26)
        const extraLen = buf.readUInt16LE(headerStart + 28)
        const dataStart = headerStart + 30 + nameLen + extraLen
        let xmlBuf = null
        if (compression === 0 && compressedSize > 0) {
          xmlBuf = buf.subarray(dataStart, dataStart + compressedSize)
        } else if (compression === 8) {
          const slice = compressedSize > 0 ? buf.subarray(dataStart, dataStart + compressedSize) : buf.subarray(dataStart)
          xmlBuf = inflateRawSync(slice)
        }
        if (xmlBuf) {
          const xml = xmlBuf.toString('utf8')
          return xml
            .replace(/<\/w:p>/g, '\n')
            .replace(/<\/w:tr>/g, '\n')
            .replace(/<w:tab\/>/g, ' ')
            .replace(/<[^>]+>/g, '')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .replace(/[ \t]+\n/g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .trim()
        }
      }
      offset = idx + 1
    }
  } catch {
    return ''
  }
  return ''
}

function resolveAttachmentPayload({ fileBase64 = '', fileMimeType = '', fileName = '', prompt = '' } = {}) {
  const cleanedBase64 = cleanBase64(fileBase64)
  if (!cleanedBase64) {
    return { mode: 'text', userContent: prompt, requiresVision: false, extractedText: '' }
  }

  const mime = String(fileMimeType || '').trim().toLowerCase()
  const lowerName = String(fileName || '').toLowerCase()

  // 1. Images -> OpenAI-compatible image_url content block routed to ilmu-vision-v1.3
  if (/^image\//.test(mime) || /\.(png|jpe?g|webp|gif)$/i.test(lowerName)) {
    const safeMime = /^image\//.test(mime) ? mime : 'image/png'
    return {
      mode: 'vision',
      requiresVision: true,
      extractedText: '',
      userContent: [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: `data:${safeMime};base64,${cleanedBase64}` } }
      ]
    }
  }

  // 2. PDF -> extract readable text directly when possible (reliable across all ILMU models & faster);
  // fall back to ILMU file content block for scanned/image-only PDFs.
  if (mime === 'application/pdf' || /\.pdf$/i.test(lowerName)) {
    const pdfText = extractPdfTextFromBase64(cleanedBase64)
    if (pdfText && pdfText.length >= 80) {
      return {
        mode: 'text',
        requiresVision: false,
        extractedText: pdfText,
        userContent: `${prompt}\n\nExtracted PDF content (${fileName || 'document.pdf'}):\n"""\n${pdfText.slice(0, 18000)}\n"""`
      }
    }
    return {
      mode: 'pdf',
      requiresVision: false,
      extractedText: '',
      userContent: [
        { type: 'text', text: prompt },
        {
          type: 'file',
          file: {
            filename: fileName || 'document.pdf',
            file_data: `data:application/pdf;base64,${cleanedBase64}`
          }
        }
      ]
    }
  }

  // 3. Plain text / Markdown / CSV / JSON -> decode UTF-8 directly into prompt
  if (/^(text\/|application\/(json|xml|csv|javascript))/.test(mime) || /\.(txt|md|markdown|csv|json)$/i.test(lowerName)) {
    const decoded = Buffer.from(cleanedBase64, 'base64').toString('utf8').trim()
    return {
      mode: 'text',
      requiresVision: false,
      extractedText: decoded,
      userContent: decoded ? `${prompt}\n\nAttached file (${fileName || 'text'}):\n"""\n${decoded.slice(0, 18000)}\n"""` : prompt
    }
  }

  // 4. DOCX -> extract document.xml text cleanly
  if (mime.includes('wordprocessingml') || /\.docx$/i.test(lowerName)) {
    const docxText = extractDocxTextFromBase64(cleanedBase64)
    if (docxText) {
      return {
        mode: 'text',
        requiresVision: false,
        extractedText: docxText,
        userContent: `${prompt}\n\nExtracted DOCX content (${fileName || 'document.docx'}):\n"""\n${docxText.slice(0, 18000)}\n"""`
      }
    }
  }

  throw new HttpError(
    400,
    `Unsupported file format (${fileName || mime || 'binary'}). Please upload a PDF, DOCX, TXT, Markdown, CSV, JSON, or image file — or paste the document text directly.`
  )
}

function classifyIlmuHttpFailure(status, payload, rawText = '') {
  const errMsg = String(payload?.error?.message || payload?.message || payload?.error || rawText || '').trim()
  if (status === 401 || status === 403) {
    return new HttpError(status, 'ILMU API authentication failed. Verify your server ILMU_API_KEY.')
  }
  if (status === 402 || /insufficient|credit|balance|quota/i.test(errMsg)) {
    return new HttpError(status === 402 ? 402 : 429, errMsg || 'ILMU API credits or quota exhausted. Please check your ILMU Console balance.')
  }
  if (status === 429) {
    return new HttpError(429, errMsg || 'ILMU API rate limit reached. Please wait a moment and try again.')
  }
  if (status === 400 || status === 404 || status === 422) {
    return new HttpError(status, errMsg || `ILMU API rejected the request (${status}).`)
  }
  return new HttpError(status >= 500 && status < 600 ? status : 502, errMsg || `ILMU API error (${status}).`)
}

async function callIlmuEndpoint(path, body, { apiKey, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch } = {}) {
  const key = getServerApiKey(apiKey)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let response
  try {
    response = await fetchImpl(`${ILMU_BASE_URL}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body),
      signal: controller.signal
    })
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new HttpError(504, 'ILMU API request timed out. Please try again.')
    }
    throw new HttpError(502, 'Could not reach the ILMU API server. Please check network connectivity and try again.')
  } finally {
    clearTimeout(timer)
  }

  const rawText = await response.text()
  let parsed = null
  try {
    parsed = rawText ? JSON.parse(rawText) : null
  } catch {
    parsed = null
  }

  if (!response.ok) {
    throw classifyIlmuHttpFailure(response.status, parsed, rawText)
  }
  return parsed
}

function extractChatText(data) {
  const content = data?.choices?.[0]?.message?.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content.map(part => (typeof part?.text === 'string' ? part.text : '')).join('')
  }
  return ''
}

export async function createChatCompletionWithFallback({
  apiKey,
  systemInstruction = '',
  messages = null,
  prompt = '',
  attachment = null,
  responseFormat = null,
  temperature = 0.4,
  maxTokens = undefined,
  models = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = fetch
}) {
  const key = getServerApiKey(apiKey)
  let userContent = prompt
  let useVision = false

  if (attachment && (attachment.fileBase64 || attachment.fileMimeType)) {
    const resolved = resolveAttachmentPayload({
      fileBase64: attachment.fileBase64,
      fileMimeType: attachment.fileMimeType,
      fileName: attachment.fileName,
      prompt
    })
    userContent = resolved.userContent
    useVision = resolved.requiresVision
  }

  const candidateModels = Array.isArray(models) && models.length
    ? models
    : (useVision ? ILMU_VISION_MODELS : ILMU_CHAT_MODELS)

  const schemaNote = formatJsonSchemaGuidance(responseFormat)
  const fullSystem = [String(systemInstruction || '').trim(), schemaNote].filter(Boolean).join('\n\n')

  const builtMessages = []
  if (fullSystem) builtMessages.push({ role: 'system', content: fullSystem })
  if (Array.isArray(messages) && messages.length) {
    builtMessages.push(...messages)
  } else {
    builtMessages.push({ role: 'user', content: userContent })
  }

  let lastErr = null
  for (const model of candidateModels) {
    try {
      const requestBody = {
        model,
        messages: builtMessages,
        temperature,
        stream: false
      }
      if (typeof maxTokens === 'number' && maxTokens > 0) requestBody.max_tokens = maxTokens
      if (responseFormat) requestBody.response_format = { type: 'json_object' }

      const data = await callIlmuEndpoint('/chat/completions', requestBody, { apiKey: key, timeoutMs, fetchImpl })
      const outputText = extractChatText(data)
      if (!String(outputText || '').trim()) {
        throw new HttpError(502, 'ILMU API returned an empty response. Please try again.')
      }
      return {
        id: data?.id || null,
        model: data?.model || model,
        outputText,
        usage: data?.usage || null
      }
    } catch (err) {
      lastErr = err
      const shouldRetry = isRateLimitError(err) || (err?.status === 404 && /model/i.test(err.message || ''))
      if (shouldRetry) continue
      throw err
    }
  }

  if (isRateLimitError(lastErr)) {
    throw new HttpError(429, 'ILMU API rate limit reached across available models. Please wait a moment and click Retry.')
  }
  throw lastErr
}

export async function streamIlmuChatCompletion({
  apiKey,
  systemInstruction = '',
  messages = null,
  prompt = '',
  model = ILMU_CHAT_MODELS[0],
  temperature = 0.5,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = fetch,
  onChunk = null
}) {
  const key = getServerApiKey(apiKey)
  const builtMessages = []
  if (String(systemInstruction || '').trim()) {
    builtMessages.push({ role: 'system', content: String(systemInstruction).trim() })
  }
  if (Array.isArray(messages) && messages.length) {
    builtMessages.push(...messages)
  } else {
    builtMessages.push({ role: 'user', content: prompt })
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let response
  try {
    response = await fetchImpl(`${ILMU_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ model, messages: builtMessages, temperature, stream: true }),
      signal: controller.signal
    })
  } catch (err) {
    clearTimeout(timer)
    if (err?.name === 'AbortError') throw new HttpError(504, 'ILMU streaming request timed out.')
    throw new HttpError(502, 'Could not reach the ILMU streaming endpoint.')
  }

  if (!response.ok) {
    clearTimeout(timer)
    const errText = await response.text()
    let parsed = null
    try { parsed = JSON.parse(errText) } catch { parsed = null }
    throw classifyIlmuHttpFailure(response.status, parsed, errText)
  }

  let outputText = ''
  let modelUsed = model
  const reader = response.body?.getReader?.()
  if (!reader) {
    clearTimeout(timer)
    throw new HttpError(502, 'Streaming body unavailable from ILMU response.')
  }

  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() || ''
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('data:')) continue
        const payload = trimmed.slice(5).trim()
        if (!payload || payload === '[DONE]') continue
        try {
          const chunkJson = JSON.parse(payload)
          if (chunkJson.model) modelUsed = chunkJson.model
          const delta = chunkJson?.choices?.[0]?.delta?.content || ''
          if (delta) {
            outputText += delta
            if (typeof onChunk === 'function') onChunk(delta, outputText)
          }
        } catch {
          // Ignore malformed partial SSE frames cleanly
        }
      }
    }
  } finally {
    clearTimeout(timer)
  }

  return { model: modelUsed, outputText }
}

export async function createIlmuEmbedding(text, {
  apiKey,
  model = ILMU_EMBEDDING_MODEL,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = fetch
} = {}) {
  const input = String(text || '').trim().slice(0, 4000)
  if (!input) return null
  const data = await callIlmuEndpoint(
    '/embeddings',
    { model, input },
    { apiKey, timeoutMs, fetchImpl }
  )
  const vec = data?.data?.[0]?.embedding
  return Array.isArray(vec) && vec.length ? vec : null
}

function normalizeTasks(rawTasks, members, fallbackDue) {
  const memberNames = (Array.isArray(members) ? members : [])
    .map(m => String(m?.name || '').trim())
    .filter(Boolean)
  const safeMembers = memberNames.length ? memberNames : ['You']
  const list = Array.isArray(rawTasks) ? rawTasks : []

  return list.map((item, idx) => {
    const rawOwner = String(item?.owner || '').trim()
    const matchedOwner = safeMembers.find(name => name.toLowerCase() === rawOwner.toLowerCase())
      || safeMembers[idx % safeMembers.length]
    const rawPriority = String(item?.priority || 'Medium').trim()
    const priority = ['High', 'Medium', 'Low'].includes(rawPriority) ? rawPriority : 'Medium'
    const due = /^\d{4}-\d{2}-\d{2}$/.test(String(item?.due || '')) ? item.due : fallbackDue

    return {
      id: String(item?.id || `ai-${Date.now()}-${idx}`),
      title: String(item?.title || `Task ${idx + 1}`).trim(),
      description: String(item?.description || '').trim(),
      owner: matchedOwner,
      priority,
      due,
      effort: String(item?.effort || '2h').trim()
    }
  })
}

function buildSystemInstruction(members, projectName, today, { timeZone = preferredTimeZone() } = {}) {
  const memberList = (Array.isArray(members) ? members : [])
    .map(m => String(m?.name || '').trim())
    .filter(Boolean)
  const safeList = memberList.length ? memberList : ['You']
  return [
    `You are Syncy, an adaptive academic AI project planner for "${projectName}".`,
    `Today's date is ${today} (timezone: ${timeZone}).`,
    `Authorized team (${safeList.length} ${safeList.length === 1 ? 'person' : 'people'}): ${safeList.join(', ')}.`,
    'Planning rules:',
    '1. Every task owner MUST be an exact authorized member name (and matching ownerUserId when supplied). Never invent users.',
    '2. Separate `due` / `officialDeadline` (the real assignment deadline) from `targetDate` (Syncy recommended completion target). Plan `targetDate` earlier than `officialDeadline` to allow review, corrections, and unexpected delays; never set identical target and official deadlines by default.',
    '3. Balance workload by estimated effort hours, complexity, existing workload, and availability — NEVER by task count alone. Avoid overloading one skilled member with all hard tasks.',
    '4. Respect each member’s workingStyle (`early_planner` ~48h buffer, `balanced` ~24h, `deadline_focused` ~5h, `custom`) as a flexible preference. Never infer laziness, ability, or contribution quality from working style.',
    '5. Task dependencies, official deadlines, review requirements, and realistic working capacity ALWAYS take priority over personal working-style preferences.',
    '6. Do not assume every free gap between classes is available project work time. Use confirmed availability when supplied; otherwise list assumptions explicitly in `assumptions`.',
    '7. Include clear `rubricRequirement`, `dependsOn` prerequisites, `suggestedSessions`, concise `explanation`, and report `schedulingRisk` when no earlier feasible target exists instead of inventing time.',
    '8. In follow-up refinement messages, update the task plan according to user feedback and clearly explain what changed in `reply`.'
  ].join('\n')
}

function buildTeamContextSection({ members = [], memberPreferences = {}, existingTasks = [], availability = [] }) {
  const profiles = resolveMemberProfiles(members, memberPreferences)
  const teamPayload = profiles.map((p) => {
    const openOwned = (Array.isArray(existingTasks) ? existingTasks : [])
      .filter((t) => t?.status !== 'Done' && String(t?.owner || '').trim().toLowerCase() === p.name.toLowerCase())
    const memberAvail = (Array.isArray(availability) ? availability : []).filter((a) => {
      const aName = String(a?.member || a?.memberName || '').trim().toLowerCase()
      const aUid = String(a?.userId || a?.user_id || '').trim()
      return (p.id && aUid && aUid === p.id) || (aName && aName === p.name.toLowerCase())
    })
    return {
      userId: p.id || undefined,
      name: p.name,
      role: p.role,
      skills: p.skills,
      workingStyle: p.prefs.workingStyle,
      preferredBufferHours: p.preferredBufferHours,
      preferredWorkHours: `${p.prefs.preferredWorkStart}-${p.prefs.preferredWorkEnd}`,
      preferredSessionMinutes: p.prefs.preferredSessionMinutes,
      maxDailyWorkloadHours: p.prefs.maxDailyWorkloadHours,
      existingOpenTasks: openOwned.slice(0, 12).map((t) => ({
        title: t.title,
        due: t.due || '',
        priority: t.priority || 'Medium',
        effort: t.estimatedHours ? `${t.estimatedHours}h` : (t.effort || '2h')
      })),
      confirmedAvailableSlots: memberAvail.filter((a) => a.kind === 'available').slice(0, 12).map((a) => `${a.date} ${a.start}-${a.end}`),
      busySlots: memberAvail.filter((a) => a.kind === 'busy').slice(0, 12).map((a) => `${a.date} ${a.start}-${a.end}${a.note ? ` (${a.note})` : ''}`)
    }
  })
  return `Structured team profiles, working preferences, existing workload, and availability:\n${JSON.stringify(teamPayload, null, 2)}`
}

export async function detectProjectMetadata({
  documentText = '',
  fileName = '',
  fileMimeType = '',
  fileBase64 = '',
  apiKey
}) {
  const cleanedBase64 = cleanBase64(fileBase64)
  const isPdf = String(fileMimeType || '').toLowerCase() === 'application/pdf' || /\.pdf$/i.test(String(fileName || ''))
  const extractedPdfText = (!String(documentText || '').trim() && cleanedBase64 && isPdf)
    ? extractPdfTextFromBase64(cleanedBase64)
    : ''
  const effectiveText = String(documentText || '').trim() || extractedPdfText
  const hasBinaryDoc = Boolean(cleanedBase64 && fileMimeType && !extractedPdfText)
  const docSection = effectiveText
    ? `Document content:\n"""\n${effectiveText.slice(0, 12000)}\n"""`
    : hasBinaryDoc
      ? `The uploaded document (${fileName || 'project brief'}) is attached. Read it carefully.`
      : ''

  if (!docSection && !fileName) {
    throw new HttpError(400, 'Document content or file is required to detect project metadata.')
  }

  const prompt = [
    fileName ? `Uploaded file name: ${fileName}` : null,
    docSection,
    'Extract the project name (or assignment title), the course code/label, and the final submission deadline (YYYY-MM-DD) mentioned in this document.'
  ].filter(Boolean).join('\n\n')

  const completion = await createChatCompletionWithFallback({
    apiKey,
    systemInstruction: [
      'You extract project setup metadata from an uploaded assignment brief or project document.',
      'Return projectName (concise, accurate title <= 60 chars, derived from the document title/topic or file name if needed), course (course code such as ENV302 / SECV3032 or subject label, or empty string if absent), and dueDate (final submission deadline in YYYY-MM-DD format, or empty string if absent).',
      'Never invent unrelated course codes or dates.'
    ].join('\n'),
    prompt,
    attachment: hasBinaryDoc ? { fileBase64: cleanedBase64, fileMimeType, fileName } : null,
    responseFormat: PROJECT_METADATA_FORMAT,
    temperature: 0.2
  })

  const parsed = parseJsonResponse(completion.outputText)
  const detectedDue = parseFlexibleDate(parsed.dueDate) || extractDeadlineFromText(effectiveText)
  return {
    projectName: String(parsed.projectName || '').trim().slice(0, 60),
    course: String(parsed.course || '').trim().slice(0, 60),
    dueDate: detectedDue,
    ...(extractedPdfText ? { extractedText: extractedPdfText.slice(0, 18000) } : {})
  }
}

export async function analyzeDocumentForTasks({
  documentText = '',
  fileName = '',
  fileMimeType = '',
  fileBase64 = '',
  members = [],
  memberPreferences = {},
  availability = [],
  existingTasks = [],
  rubricRequirements = [],
  projectName = 'Project',
  projectDue = '',
  today = todayKey(),
  timeZone = preferredTimeZone(),
  calendarEvents = [],
  allowFallback = false,
  apiKey,
  fetchImpl = fetch
}) {
  const safeMembers = Array.isArray(members) ? members : []
  const cleanedBase64 = cleanBase64(fileBase64)
  const isPdf = String(fileMimeType || '').toLowerCase() === 'application/pdf' || /\.pdf$/i.test(String(fileName || ''))
  const isDocx = String(fileMimeType || '').toLowerCase().includes('wordprocessingml') || /\.docx$/i.test(String(fileName || ''))
  const extractedAttachmentText = !String(documentText || '').trim() && cleanedBase64
    ? (isPdf ? extractPdfTextFromBase64(cleanedBase64) : (isDocx ? extractDocxTextFromBase64(cleanedBase64) : ''))
    : ''
  const effectiveDocumentText = String(documentText || '').trim() || extractedAttachmentText
  const resolvedProjectDue = parseFlexibleDate(projectDue) || extractDeadlineFromText(effectiveDocumentText)
  // If we extracted readable text from the PDF/DOCX, send clean text directly (faster & avoids file-block rejections)
  const hasBinaryDoc = Boolean(cleanedBase64 && fileMimeType && !extractedAttachmentText)
  const docSection = effectiveDocumentText
    ? `Document content:\n"""\n${effectiveDocumentText.slice(0, 18000)}\n"""`
    : hasBinaryDoc
      ? `The uploaded document (${fileName || 'project document'}) is attached. Read its contents carefully.`
      : 'No raw text was extracted from the file; infer a practical project plan from the project name and file name and note your assumptions.'

  const calendarEventsSection = Array.isArray(calendarEvents) && calendarEvents.length
    ? 'Existing calendar bookings to avoid when scheduling working sessions:\n'
      + calendarEvents.slice(0, 40).map(e => `${e.date} ${e.start}-${e.end} ${e.title}`).join('\n')
    : ''

  const teamContextSection = buildTeamContextSection({
    members: safeMembers,
    memberPreferences,
    existingTasks,
    availability
  })

  const prompt = [
    `Project: ${projectName}`,
    fileName ? `Uploaded file name: ${fileName}` : null,
    `Official project deadline: ${resolvedProjectDue || 'Not specified (extract any final deadline from the document or state assumption clearly)'}`,
    teamContextSection,
    docSection,
    calendarEventsSection,
    'Analyze this assignment brief and produce a realistic, effort-balanced task distribution plan covering EVERY milestone and technical/rubric requirement in the brief, with separate official deadlines (`due` matching brief milestones/final deadline), personalized AI completion targets (`targetDate`), dependencies, rubric requirement mappings, feasible working sessions, and concise explanations.'
  ].filter(Boolean).join('\n\n')

  const systemInstruction = buildSystemInstruction(safeMembers, projectName, today, { timeZone })
  let completion = null
  let parsed = null

  try {
    completion = await createChatCompletionWithFallback({
      apiKey,
      systemInstruction,
      prompt,
      attachment: hasBinaryDoc ? { fileBase64: cleanedBase64, fileMimeType, fileName } : null,
      responseFormat: TASK_DISTRIBUTION_FORMAT,
      temperature: 0.35,
      fetchImpl
    })
    parsed = parseJsonResponse(completion.outputText)
  } catch (err) {
    if (!allowFallback && err instanceof HttpError && err.status === 500 && /ILMU_API_KEY/.test(err.message)) {
      throw err
    }
    const isInvalidJsonError = (err instanceof HttpError && err.status === 502) || /structured JSON|empty response/i.test(String(err?.message || ''))
    if (!allowFallback && !isInvalidJsonError) {
      throw err
    }
    return buildDeterministicFallbackPlan({
      documentText: effectiveDocumentText,
      existingTasks,
      members: safeMembers,
      memberPreferences,
      availability,
      calendarEvents,
      projectName,
      projectDeadline: resolvedProjectDue,
      rubricRequirements,
      today,
      timeZone,
      fallbackReason: isInvalidJsonError
        ? 'ILMU returned an invalid plan format; generated a validated deterministic plan instead.'
        : `ILMU AI is currently unavailable (${err?.message || 'connection issue'}); generated a validated deterministic baseline plan.`
    })
  }

  let validation = validateAndRepairPlan({
    tasks: Array.isArray(parsed?.tasks) ? parsed.tasks : [],
    members: safeMembers,
    memberPreferences,
    existingTasks,
    availability,
    calendarEvents,
    projectDeadline: resolvedProjectDue,
    rubricText: effectiveDocumentText,
    rubricRequirements,
    today,
    timeZone
  })

  if (validation.requiresRevision) {
    try {
      const errorList = validation.errors.map((e) => `- [${e.code}] ${e.message}`).join('\n')
      const revisedCompletion = await createChatCompletionWithFallback({
        apiKey,
        systemInstruction,
        prompt: [
          'The previous AI task plan failed deterministic validation:',
          errorList,
          'Previous tasks JSON:',
          JSON.stringify(parsed?.tasks || [], null, 2),
          'Fix all structural errors (remove circular/unresolved dependencies, use only authorized owners, ensure targets <= official deadlines) and return the corrected JSON plan.'
        ].join('\n\n'),
        responseFormat: TASK_DISTRIBUTION_FORMAT,
        temperature: 0.2,
        fetchImpl
      })
      const revisedParsed = parseJsonResponse(revisedCompletion.outputText)
      const revisedValidation = validateAndRepairPlan({
        tasks: Array.isArray(revisedParsed?.tasks) ? revisedParsed.tasks : [],
        members: safeMembers,
        memberPreferences,
        existingTasks,
        availability,
        calendarEvents,
        projectDeadline: resolvedProjectDue,
        rubricText: effectiveDocumentText,
        rubricRequirements,
        today,
        timeZone
      })
      if (revisedValidation.tasks.length && revisedValidation.errors.length <= validation.errors.length) {
        completion = revisedCompletion
        parsed = revisedParsed
        validation = revisedValidation
      }
    } catch {
      // Keep the deterministically repaired plan from the initial pass
    }
  }

  if (!validation.tasks.length) {
    return buildDeterministicFallbackPlan({
      documentText: effectiveDocumentText,
      existingTasks,
      members: safeMembers,
      memberPreferences,
      availability,
      calendarEvents,
      projectName,
      projectDeadline: resolvedProjectDue,
      rubricRequirements,
      today,
      timeZone,
      fallbackReason: 'ILMU returned zero usable tasks; generated a validated deterministic baseline plan.'
    })
  }

  const assumptions = [
    ...(Array.isArray(parsed?.assumptions) ? parsed.assumptions.map(String) : []),
    ...validation.assumptions
  ]

  return {
    interactionId: completion?.id || null,
    detectedDeadline: resolvedProjectDue || '',
    extractedDocumentText: extractedAttachmentText ? extractedAttachmentText.slice(0, 18000) : '',
    reply: String(parsed?.reply || 'Here is the adaptive task distribution based on your document and team preferences.').trim(),
    summary: String(parsed?.summary || '').trim(),
    assumptions: [...new Set(assumptions)],
    missingInfoQuestions: Array.isArray(parsed?.missingInfoQuestions) ? parsed.missingInfoQuestions.map(String) : [],
    tasks: validation.tasks,
    validation: {
      valid: validation.valid,
      usedFallback: false,
      errors: validation.errors,
      warnings: validation.warnings,
      adjustments: validation.adjustments,
      assumptions: [...new Set(assumptions)],
      workloadSummary: validation.workloadSummary,
      missingRubricItems: validation.missingRubricItems
    }
  }
}

export async function refineTasksInConversation({
  message,
  currentTasks = [],
  members = [],
  memberPreferences = {},
  availability = [],
  history = [],
  previousInteractionId = null,
  projectName = 'Project',
  projectDue = '',
  today = todayKey(),
  timeZone = preferredTimeZone(),
  calendarEvents = [],
  allowFallback = false,
  apiKey,
  fetchImpl = fetch
}) {
  const cleanMessage = String(message || '').trim()
  if (!cleanMessage) {
    throw new HttpError(400, 'Follow-up message is required.')
  }

  const safeMembers = Array.isArray(members) ? members : []
  const calendarEventsSection = Array.isArray(calendarEvents) && calendarEvents.length
    ? 'Existing calendar bookings to avoid when re-scheduling working sessions:\n'
      + calendarEvents.slice(0, 40).map(e => `${e.date} ${e.start}-${e.end} ${e.title}`).join('\n')
    : ''
  const teamContextSection = buildTeamContextSection({
    members: safeMembers,
    memberPreferences,
    existingTasks: [],
    availability
  })

  const historyMessages = (Array.isArray(history) ? history : [])
    .slice(-6)
    .filter(m => m?.text || m?.content)
    .map(m => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: String(m.text || m.content || '').slice(0, 600)
    }))

  const prompt = [
    teamContextSection,
    'Current task distribution JSON (including any manual edits the user made):',
    JSON.stringify(Array.isArray(currentTasks) ? currentTasks : [], null, 2),
    calendarEventsSection,
    `User request: ${cleanMessage} — preserve official deadlines unless explicitly asked to change them, keep AI targetDate realistic and earlier than official deadline when feasible, and avoid session overlaps.`
  ].filter(Boolean).join('\n\n')

  const systemInstruction = buildSystemInstruction(safeMembers, projectName, today, { timeZone })
  let completion = null
  let parsed = null

  try {
    completion = await createChatCompletionWithFallback({
      apiKey,
      systemInstruction,
      messages: [...historyMessages, { role: 'user', content: prompt }],
      responseFormat: TASK_DISTRIBUTION_FORMAT,
      temperature: 0.35,
      fetchImpl
    })
    parsed = parseJsonResponse(completion.outputText)
  } catch (err) {
    if (!allowFallback && err instanceof HttpError && err.status === 500 && /ILMU_API_KEY/.test(err.message)) {
      throw err
    }
    const isInvalidJsonError = (err instanceof HttpError && err.status === 502) || /structured JSON|empty response/i.test(String(err?.message || ''))
    if (!allowFallback && !isInvalidJsonError) {
      throw err
    }
    const validation = validateAndRepairPlan({
      tasks: Array.isArray(currentTasks) ? currentTasks : [],
      members: safeMembers,
      memberPreferences,
      availability,
      calendarEvents,
      projectDeadline: projectDue,
      today,
      timeZone
    })
    return {
      interactionId: previousInteractionId || null,
      usedFallback: true,
      reply: `Could not complete AI refinement (${err?.message || 'invalid AI response'}); re-validated your current plan deterministically.`,
      summary: 'Re-validated existing task plan safely.',
      tasks: validation.tasks,
      validation
    }
  }

  const validation = validateAndRepairPlan({
    tasks: Array.isArray(parsed?.tasks) ? parsed.tasks : currentTasks,
    members: safeMembers,
    memberPreferences,
    availability,
    calendarEvents,
    projectDeadline: projectDue,
    today,
    timeZone
  })

  return {
    interactionId: completion?.id || previousInteractionId || null,
    reply: String(parsed?.reply || 'Updated the task distribution based on your feedback.').trim(),
    summary: String(parsed?.summary || '').trim(),
    assumptions: [...new Set([
      ...(Array.isArray(parsed?.assumptions) ? parsed.assumptions.map(String) : []),
      ...validation.assumptions
    ])],
    tasks: validation.tasks,
    validation: {
      valid: validation.valid,
      errors: validation.errors,
      warnings: validation.warnings,
      adjustments: validation.adjustments,
      assumptions: validation.assumptions,
      workloadSummary: validation.workloadSummary,
      missingRubricItems: validation.missingRubricItems
    }
  }
}

export async function verifySubmission({
  rubricText = '',
  draftText = '',
  fileName = '',
  fileMimeType = '',
  fileBase64 = '',
  projectName = 'Project',
  today = todayKey(),
  apiKey
}) {
  const rubric = String(rubricText || '').trim()
  if (!rubric) {
    throw new HttpError(400, 'Paste an assignment brief or rubric first.')
  }

  const cleanedBase64 = cleanBase64(fileBase64)
  const hasBinaryDoc = Boolean(cleanedBase64 && fileMimeType)
  const draftSection = String(draftText || '').trim()
    ? `Draft content:\n"""\n${String(draftText).trim().slice(0, 18000)}\n"""`
    : hasBinaryDoc
      ? `The uploaded draft (${fileName || 'submission draft'}) is attached. Read its contents carefully.`
      : ''

  const prompt = [
    `Project: ${projectName}`,
    `Today's date: ${today}`,
    'Assignment rubric / brief:',
    `"""\n${rubric.slice(0, 12000)}\n"""`,
    draftSection,
    draftSection || hasBinaryDoc
      ? 'Grade this draft against every rubric criterion. Convert the rubric into a checklist of course-specific submission checkpoints (do not keep generic ones), mark each met or not met, and for unmet ones say exactly what is missing.'
      : 'No draft is attached yet. Convert the rubric into course-specific submission checkpoints with met=false and notes describing what a strong submission would include.'
  ].filter(Boolean).join('\n\n')

  const completion = await createChatCompletionWithFallback({
    apiKey,
    systemInstruction: 'You are Syncy, a meticulous submission verifier. Judge drafts only against the provided rubric criteria. Be specific about gaps, citing section names from the rubric.',
    prompt,
    attachment: hasBinaryDoc ? { fileBase64: cleanedBase64, fileMimeType, fileName } : null,
    responseFormat: CHECKPOINTS_FORMAT,
    temperature: 0.3
  })

  const parsed = parseJsonResponse(completion.outputText)
  const checkpoints = (Array.isArray(parsed.checkpoints) ? parsed.checkpoints : []).map((c, i) => ({
    title: String(c?.title || `Checkpoint ${i + 1}`).trim(),
    met: Boolean(c?.met),
    note: String(c?.note || '').trim()
  }))
  if (!checkpoints.length) {
    throw new HttpError(500, 'ILMU did not return usable checkpoints. Try again.')
  }
  return {
    reply: String(parsed.reply || 'Here is the verification of your draft against the rubric.').trim(),
    ready: checkpoints.every(c => c.met),
    checkpoints
  }
}

export async function summarizeDraft({
  rubricText = '',
  draftText = '',
  fileName = '',
  fileMimeType = '',
  fileBase64 = '',
  projectName = 'Project',
  today = todayKey(),
  apiKey
}) {
  const cleanedBase64 = cleanBase64(fileBase64)
  const hasBinaryDoc = Boolean(cleanedBase64 && fileMimeType)
  const draft = String(draftText || '').trim()
  if (!draft && !hasBinaryDoc) {
    throw new HttpError(400, 'Add a draft first — upload a file, paste text, or attach a link in the verifier panel.')
  }

  const rubric = String(rubricText || '').trim()
  const draftSection = draft
    ? `Draft content:\n"""\n${draft.slice(0, 18000)}\n"""`
    : `The uploaded draft (${fileName || 'submission draft'}) is attached. Read its contents carefully.`
  const prompt = [
    `Project: ${projectName}`,
    `Today's date: ${today}`,
    rubric ? `Assignment rubric for context:\n"""\n${rubric.slice(0, 8000)}\n"""` : null,
    draftSection,
    'Summarise what work this draft already contains as short, scannable bullet points (one sentence each, factual, based only on the draft), and list the remaining work needed to finish the submission.'
  ].filter(Boolean).join('\n\n')

  const completion = await createChatCompletionWithFallback({
    apiKey,
    systemInstruction: 'You are Syncy, a precise project summariser. Describe only work that is actually present in the draft — never invent sections. Keep every bullet to one short sentence so the user can check progress at a glance.',
    prompt,
    attachment: hasBinaryDoc ? { fileBase64: cleanedBase64, fileMimeType, fileName } : null,
    responseFormat: DRAFT_SUMMARY_FORMAT,
    temperature: 0.3
  })

  const parsed = parseJsonResponse(completion.outputText)
  const workItems = (Array.isArray(parsed.workItems) ? parsed.workItems : []).map((w, i) => ({
    title: String(w?.title || `Work item ${i + 1}`).trim(),
    detail: String(w?.detail || '').trim()
  })).filter(w => w.title)
  if (!workItems.length) {
    throw new HttpError(500, 'ILMU did not return a usable summary. Try again.')
  }
  return {
    reply: String(parsed.reply || '').trim(),
    workItems,
    nextSteps: (Array.isArray(parsed.nextSteps) ? parsed.nextSteps : []).map((n, i) => ({
      title: String(n?.title || `Next step ${i + 1}`).trim(),
      detail: String(n?.detail || '').trim()
    })).filter(n => n.title).slice(0, 6)
  }
}

export async function generateProjectSignals({
  tasks = [],
  members = [],
  expenses = [],
  budget = 0,
  events = [],
  due = '',
  today = todayKey(),
  apiKey
}) {
  const snapshot = JSON.stringify({ tasks, members, expenses, budget, events, due, today }, null, 1)
  const completion = await createChatCompletionWithFallback({
    apiKey,
    systemInstruction: 'You are Syncy, a proactive project coordinator. From the workspace snapshot, surface 2-4 concrete risk alerts that cite real names and numbers (overdue tasks, uneven workload, budget usage, unscheduled deadlines, gaps between task due dates and calendar blocks). Set teammate to the exact member name when the alert needs a reminder, and stalled=true when a polite nudge would help.',
    prompt: `Workspace snapshot:\n${snapshot}\n\nIdentify the 2-4 most important risks in this team's project right now.`,
    responseFormat: SIGNALS_FORMAT,
    temperature: 0.4
  })
  const parsed = parseJsonResponse(completion.outputText)
  const alerts = (Array.isArray(parsed.alerts) ? parsed.alerts : []).slice(0, 4).map((a, i) => ({
    id: `alert-${Date.now()}-${i}`,
    severity: ['High', 'Medium', 'Low'].includes(a?.severity) ? a.severity : 'Medium',
    title: String(a?.title || `Alert ${i + 1}`).trim(),
    detail: String(a?.detail || '').trim(),
    teammate: String(a?.teammate || '').trim(),
    stalled: Boolean(a?.stalled)
  }))
  if (!alerts.length) {
    throw new HttpError(500, 'ILMU did not return usable alerts. Try again.')
  }
  return { reply: String(parsed.reply || '').trim(), alerts }
}

export async function draftNudgeMessage({
  teammate = '',
  alertTitle = '',
  alertDetail = '',
  tasks = [],
  events = [],
  today = todayKey(),
  apiKey
}) {
  const cleanTeammate = String(teammate || '').trim()
  if (!cleanTeammate) {
    throw new HttpError(400, 'Choose a teammate to nudge.')
  }
  const context = JSON.stringify({ teammate: cleanTeammate, alertTitle, alertDetail, tasks, events, today }, null, 1)
  const completion = await createChatCompletionWithFallback({
    apiKey,
    systemInstruction: 'You write short, warm reminder messages for student teammates. Address the teammate by name, reference the specific overdue or stalled work and its deadline, offer help, and keep it to 2-4 sentences. No markdown formatting, no emoji lists.',
    prompt: `Context:\n${context}\n\nWrite the reminder message for ${cleanTeammate}.`,
    responseFormat: NUDGE_FORMAT,
    temperature: 0.5
  })
  const parsed = parseJsonResponse(completion.outputText)
  return { message: String(parsed.message || '').trim() }
}

export async function summarizeTeamProgress({
  tasks = [],
  members = [],
  expenses = [],
  budget = 0,
  projectName = 'Project',
  today = todayKey(),
  apiKey
}) {
  const snapshot = JSON.stringify({ tasks, members, expenses, budget, projectName, today }, null, 1)
  const completion = await createChatCompletionWithFallback({
    apiKey,
    systemInstruction: 'You write fair, evidence-based contribution summaries for peer review. Mention every member by name with concrete numbers (tasks completed, in progress, expenses covered). Stay neutral and kind; note gaps without blaming.',
    prompt: `Workspace data:\n${snapshot}\n\nSummarise each member's contribution for a peer review.`,
    responseFormat: SUMMARY_FORMAT,
    temperature: 0.4
  })
  const parsed = parseJsonResponse(completion.outputText)
  return { reply: String(parsed.reply || '').trim() }
}

const SCHEDULE_EXTRACTION_FORMAT = {
  type: 'text',
  mime_type: 'application/json',
  schema: {
    type: 'object',
    properties: {
      reply: { type: 'string' },
      events: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            date: { type: 'string' },
            start: { type: 'string' },
            end: { type: 'string' },
            kind: { type: 'string' }
          },
          required: ['title', 'date', 'start', 'end']
        }
      }
    },
    required: ['reply', 'events']
  }
}

const SLOT_SUGGESTION_FORMAT = {
  type: 'text',
  mime_type: 'application/json',
  schema: {
    type: 'object',
    properties: {
      reply: { type: 'string' },
      slots: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            date: { type: 'string' },
            start: { type: 'string' },
            end: { type: 'string' },
            score: { type: 'number' },
            reason: { type: 'string' }
          },
          required: ['date', 'start', 'end', 'score', 'reason']
        }
      }
    },
    required: ['reply', 'slots']
  }
}

export async function extractScheduleFromImage({ fileBase64 = '', fileMimeType = 'image/png', referenceDate = currentWeekStart(todayKey()), timeZone = preferredTimeZone(), apiKey }) {
  const cleanedBase64 = cleanBase64(fileBase64)
  if (!cleanedBase64) throw new HttpError(400, 'A timetable image is required.')

  const safeMime = /^image\//i.test(String(fileMimeType || '')) ? fileMimeType : 'image/png'
  const completion = await createChatCompletionWithFallback({
    apiKey,
    systemInstruction: 'You read timetable screenshots for student teams and extract the class/activity schedule as structured events. Times are 24h HH:MM. If the image is a weekly timetable without dates, map rows to the week starting on the given reference date (Monday). Use kind busy for classes and lectures.',
    prompt: `Reference date (the coming Monday): ${referenceDate}. Timezone: ${timeZone}. Extract every class/activity shown in this timetable screenshot as events.`,
    attachment: { fileBase64: cleanedBase64, fileMimeType: safeMime, fileName: 'timetable.png' },
    models: ILMU_VISION_MODELS,
    responseFormat: SCHEDULE_EXTRACTION_FORMAT,
    temperature: 0.2
  })
  const parsed = parseJsonResponse(completion.outputText)
  return { reply: String(parsed.reply || '').trim(), events: Array.isArray(parsed.events) ? parsed.events : [] }
}

export async function suggestMeetingSlots({ availability = [], busyEvents = [], members = [], weekStart = currentWeekStart(todayKey()), durationMinutes = 60, today = todayKey(), timeZone = preferredTimeZone(), apiKey }) {
  const snapshot = JSON.stringify({ availability, busyEvents, members, weekStart, durationMinutes }, null, 1)
  const completion = await createChatCompletionWithFallback({
    apiKey,
    systemInstruction: 'You recommend meeting slots for a student team. Use each member availability (available blocks) and avoid their busy blocks and existing calendar events. Prefer times inside the stated week, working hours 08:00-22:00 in the supplied timezone. Rank slots by how many members are free. Return at most 5 slots.',
    prompt: `Reference week start: ${weekStart}\nCurrent server time: ${new Date().toISOString()}\nTimezone: ${timeZone}\nToday: ${today}\nDesired duration: ${durationMinutes} minutes\n\nWorkspace data:\n${snapshot}\n\nSuggest the best meeting slots.`,
    responseFormat: SLOT_SUGGESTION_FORMAT,
    temperature: 0.3
  })
  const parsed = parseJsonResponse(completion.outputText)
  return { reply: String(parsed.reply || '').trim(), slots: futureSlots(Array.isArray(parsed.slots) ? parsed.slots : [], Date.now(), timeZone) }
}

const GITHUB_INSIGHTS_FORMAT = {
  type: 'text',
  mime_type: 'application/json',
  schema: {
    type: 'object',
    properties: {
      reply: {
        type: 'string',
        description: 'Direct, evidence-based answer citing exact commits, files, pull requests, reviews, and tasks from the provided context.'
      },
      observations: {
        type: 'array',
        description: '2-4 concise contribution or workload suggestions grounded strictly in the provided data.',
        items: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['contribution', 'imbalance', 'attention'] },
            title: { type: 'string' },
            detail: { type: 'string' }
          },
          required: ['kind', 'title', 'detail']
        }
      }
    },
    required: ['reply', 'observations']
  }
}

const GITHUB_REPORT_FORMAT = {
  type: 'text',
  mime_type: 'application/json',
  schema: {
    type: 'object',
    properties: {
      overallProgress: { type: 'string' },
      workloadDistribution: { type: 'string' },
      potentialDelays: { type: 'string' },
      areasRequiringAttention: { type: 'array', items: { type: 'string' } },
      suggestedNextActions: { type: 'array', items: { type: 'string' } }
    },
    required: ['overallProgress', 'workloadDistribution', 'potentialDelays', 'areasRequiringAttention', 'suggestedNextActions']
  }
}

export async function analyzeGithubContributions({
  question = '',
  githubContext = {},
  tasks = [],
  members = [],
  projectName = 'Project',
  today = todayKey(),
  isDemoData = false,
  apiKey
}) {
  const snapshot = JSON.stringify({
    projectName,
    today,
    dataSource: isDemoData ? 'demo_sample_repository' : 'live_github_repository',
    members: (Array.isArray(members) ? members : []).map(m => m?.name).filter(Boolean),
    tasks: (Array.isArray(tasks) ? tasks : []).slice(0, 40),
    github: githubContext
  }, null, 1)

  const userQuestion = String(question || '').trim() || 'Summarise this week’s GitHub contributions, module coverage, pending pull requests, and potential workload imbalances.'

  const completion = await createChatCompletionWithFallback({
    apiKey,
    systemInstruction: [
      `You are Syncy, the AI contribution advisor for "${projectName}".`,
      'Ground every claim strictly in the provided GitHub repository context and SyncKita task records. Never invent commits, PRs, files, or numbers.',
      'Important fairness rules:',
      '- Never equate commit count with actual effort or engineering quality.',
      '- Never assume a member with fewer commits is inactive; explicitly check non-coding tasks (documentation, research, testing, design, meeting coordination) and code reviews.',
      '- Frame all workload and progress observations as helpful suggestions for the team to review, not absolute facts.'
    ].join('\n'),
    prompt: `Workspace & GitHub data:\n${snapshot.slice(0, 24000)}\n\nQuestion: ${userQuestion}`,
    responseFormat: GITHUB_INSIGHTS_FORMAT,
    temperature: 0.3
  })

  const parsed = parseJsonResponse(completion.outputText)
  return {
    reply: String(parsed.reply || '').trim(),
    observations: Array.isArray(parsed.observations) ? parsed.observations : []
  }
}

export async function generateWeeklyGithubReport({
  githubContext = {},
  tasks = [],
  members = [],
  projectName = 'Project',
  today = todayKey(),
  isDemoData = false,
  apiKey
}) {
  const snapshot = JSON.stringify({
    projectName,
    today,
    dataSource: isDemoData ? 'demo_sample_repository' : 'live_github_repository',
    members,
    tasks: (Array.isArray(tasks) ? tasks : []).slice(0, 40),
    github: githubContext
  }, null, 1)

  const completion = await createChatCompletionWithFallback({
    apiKey,
    systemInstruction: [
      `You are Syncy generating a weekly team contribution analysis for "${projectName}".`,
      'Cite only real numbers, files, PRs, reviews, and tasks present in the context.',
      'Recognize non-coding contributions (documentation, research, testing, design, reviews) alongside commits. Present insights as constructive suggestions.'
    ].join('\n'),
    prompt: `Generate the AI analysis section for the weekly contribution report using:\n${snapshot.slice(0, 24000)}`,
    responseFormat: GITHUB_REPORT_FORMAT,
    temperature: 0.3
  })

  const parsed = parseJsonResponse(completion.outputText)
  return {
    overallProgress: String(parsed.overallProgress || '').trim(),
    workloadDistribution: String(parsed.workloadDistribution || '').trim(),
    potentialDelays: String(parsed.potentialDelays || '').trim(),
    areasRequiringAttention: Array.isArray(parsed.areasRequiringAttention) ? parsed.areasRequiringAttention : [],
    suggestedNextActions: Array.isArray(parsed.suggestedNextActions) ? parsed.suggestedNextActions : []
  }
}

export async function analyzeDocsContributions({
  question = '',
  docsContext = {},
  tasks = [],
  members = [],
  projectName = 'Project',
  today = todayKey(),
  isDemoData = false,
  apiKey
}) {
  const snapshot = JSON.stringify({
    projectName,
    today,
    dataSource: isDemoData ? 'demo_sample_documents' : 'live_google_docs',
    members: (Array.isArray(members) ? members : []).map(m => m?.name).filter(Boolean),
    tasks: (Array.isArray(tasks) ? tasks : []).slice(0, 40),
    docs: docsContext
  }, null, 1)

  const userQuestion = String(question || '').trim() || 'Summarise recent Google Docs editing activity, section coverage, and writing tasks needing attention.'

  const completion = await createChatCompletionWithFallback({
    apiKey,
    systemInstruction: [
      `You are Syncy, the AI documentation coordinator for "${projectName}".`,
      'Ground every claim strictly in the provided Google Docs metadata, revision/activity records, section contributions, and SyncKita task records.',
      'Important rules:',
      '- Google Docs revisions may merge multiple edits; never claim keystroke-level precision.',
      '- Never equate a lack of recorded revision activity with a lack of actual work (members may be researching, drafting offline, or coordinating).',
      '- Clearly distinguish verified Google activity from estimated section attribution, and frame observations as helpful suggestions.'
    ].join('\n'),
    prompt: `Workspace & Google Docs data:\n${snapshot.slice(0, 24000)}\n\nQuestion: ${userQuestion}`,
    responseFormat: GITHUB_INSIGHTS_FORMAT,
    temperature: 0.3
  })

  const parsed = parseJsonResponse(completion.outputText)
  return {
    reply: String(parsed.reply || '').trim(),
    observations: Array.isArray(parsed.observations) ? parsed.observations : []
  }
}

export async function generateWeeklyDocsReport({
  docsContext = {},
  tasks = [],
  members = [],
  projectName = 'Project',
  today = todayKey(),
  isDemoData = false,
  apiKey
}) {
  const snapshot = JSON.stringify({
    projectName,
    today,
    dataSource: isDemoData ? 'demo_sample_documents' : 'live_google_docs',
    members,
    tasks: (Array.isArray(tasks) ? tasks : []).slice(0, 40),
    docs: docsContext
  }, null, 1)

  const completion = await createChatCompletionWithFallback({
    apiKey,
    systemInstruction: [
      `You are Syncy generating a documentation contribution report for "${projectName}".`,
      'Cite only real document titles, sections, revision records, and tasks present in the context.',
      'Distinguish verified Google activity from estimated section attribution, and never equate fewer revisions with lack of effort.'
    ].join('\n'),
    prompt: `Generate the AI analysis section for the documentation contribution report using:\n${snapshot.slice(0, 24000)}`,
    responseFormat: GITHUB_REPORT_FORMAT,
    temperature: 0.3
  })

  const parsed = parseJsonResponse(completion.outputText)
  return {
    overallProgress: String(parsed.overallProgress || '').trim(),
    workloadDistribution: String(parsed.workloadDistribution || '').trim(),
    potentialDelays: String(parsed.potentialDelays || '').trim(),
    areasRequiringAttention: Array.isArray(parsed.areasRequiringAttention) ? parsed.areasRequiringAttention : [],
    suggestedNextActions: Array.isArray(parsed.suggestedNextActions) ? parsed.suggestedNextActions : []
  }
}

const OVERALL_REPORT_FORMAT = {
  type: 'text',
  mime_type: 'application/json',
  schema: {
    type: 'object',
    properties: {
      executiveSummary: { type: 'string', description: 'Formal executive summary covering project status, scope, and readiness.' },
      overallPerformance: { type: 'string', description: 'Formal assessment of schedule adherence, budget utilization, GitHub development progress, and Google Docs progress.' },
      rubricAlignment: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: 'Evaluation of how current tasks, repositories, and documents align with the project rubric / brief.' },
          coveredAreas: { type: 'array', items: { type: 'string' } },
          gapsOrRisks: { type: 'array', items: { type: 'string' } }
        },
        required: ['summary', 'coveredAreas', 'gapsOrRisks']
      },
      taskDistributionAnalysis: { type: 'string', description: 'Formal analysis of task allocation, workload fairness, and coding vs. documentation balance across members.' },
      memberSummary: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            memberName: { type: 'string' },
            roleFocus: { type: 'string' },
            statusNote: { type: 'string' }
          },
          required: ['memberName', 'statusNote']
        }
      },
      recommendations: { type: 'array', items: { type: 'string' } }
    },
    required: ['executiveSummary', 'overallPerformance', 'rubricAlignment', 'taskDistributionAnalysis', 'memberSummary', 'recommendations']
  }
}

export async function generateOverallProjectReport({
  projectName = 'Project',
  course = '',
  due = 'TBD',
  today = todayKey(),
  completionPercent = 0,
  budget = 0,
  spent = 0,
  members = [],
  tasks = [],
  rubric = {},
  uploadedLinks = {},
  github = {},
  gdocs = {},
  apiKey
}) {
  const cleanedBase64 = cleanBase64(rubric?.fileBase64 || '')
  const hasBinaryRubric = Boolean(cleanedBase64 && rubric?.fileMimeType)
  const rubricText = String(rubric?.content || '').trim()

  const snapshot = JSON.stringify({
    projectName,
    course,
    due,
    today,
    completionPercent,
    budget,
    spent,
    rubricSource: {
      fileName: rubric?.fileName || '',
      hasAttachedFile: hasBinaryRubric,
      briefExcerpt: rubricText ? rubricText.slice(0, 8000) : ''
    },
    uploadedLinks,
    members,
    tasks: (Array.isArray(tasks) ? tasks : []).slice(0, 60),
    github,
    gdocs
  }, null, 1)

  const textPrompt = [
    `Generate a formal, academic/professional Project & Task Distribution Report for "${projectName}".`,
    'Incorporate:',
    '1. The uploaded project rubric / assignment brief (attached or excerpted in rubricSource).',
    '2. The task distribution across every member (tasks, priorities, due dates, statuses, GitHub & Google Docs evidence).',
    '3. The uploaded project links (GitHub repositories & Google Docs) and their completion percentages and activity.',
    '',
    `Workspace & evidence snapshot:\n${snapshot.slice(0, 22000)}`
  ].join('\n')

  const completion = await createChatCompletionWithFallback({
    apiKey,
    systemInstruction: [
      `You are Syncy, the AI project coordinator preparing a formal evaluation report for "${projectName}".`,
      'Write in clear, formal, objective language suitable for project submission or team review.',
      'Ground every claim strictly in the provided rubric/brief, task records, uploaded links, GitHub data, and Google Docs data.',
      'Cite real member names, task titles/IDs, percentages, deadlines, and uploaded links. Recognize both technical and non-coding/documentation contributions equally.'
    ].join('\n'),
    prompt: textPrompt,
    attachment: hasBinaryRubric ? { fileBase64: cleanedBase64, fileMimeType: rubric.fileMimeType, fileName: rubric.fileName } : null,
    responseFormat: OVERALL_REPORT_FORMAT,
    temperature: 0.3
  })

  const parsed = parseJsonResponse(completion.outputText)
  return {
    executiveSummary: String(parsed.executiveSummary || '').trim(),
    overallPerformance: String(parsed.overallPerformance || '').trim(),
    rubricAlignment: {
      summary: String(parsed.rubricAlignment?.summary || '').trim(),
      coveredAreas: Array.isArray(parsed.rubricAlignment?.coveredAreas) ? parsed.rubricAlignment.coveredAreas : [],
      gapsOrRisks: Array.isArray(parsed.rubricAlignment?.gapsOrRisks) ? parsed.rubricAlignment.gapsOrRisks : []
    },
    taskDistributionAnalysis: String(parsed.taskDistributionAnalysis || '').trim(),
    memberSummary: Array.isArray(parsed.memberSummary) ? parsed.memberSummary : [],
    recommendations: Array.isArray(parsed.recommendations) ? parsed.recommendations : []
  }
}

export async function handleAnalysisPayload(payload, { apiKey, supabaseUrl, supabaseAnonKey, accessToken } = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new HttpError(400, 'Request body must be a JSON object.')
  }

  if (payload.action === 'ask-syncy') {
    const { handleAskSyncyPayload } = await import('./askSyncy.js')
    return handleAskSyncyPayload(payload, { apiKey, supabaseUrl, supabaseAnonKey, accessToken })
  }

  if (payload.action === 'replan') {
    const { createUserSupabaseClient } = await import('./rag.js')
    const { runAdaptiveReplanning } = await import('./replanning.js')
    const supabaseClient = createUserSupabaseClient({
      supabaseUrl,
      supabaseAnonKey,
      accessToken: accessToken || payload?.accessToken
    })
    return runAdaptiveReplanning({
      projectId: payload?.projectId || payload?.workspace?.project?.id || '',
      workspace: payload?.workspace || {},
      supabaseClient,
      lastFingerprint: payload?.lastFingerprint || '',
      force: Boolean(payload?.force),
      requirementsChanged: Boolean(payload?.requirementsChanged),
      requirementsVersion: payload?.requirementsVersion || '',
      apiKey: apiKey || process.env.ILMU_API_KEY || ''
    })
  }

  if (payload.action === 'sync-knowledge') {
    const {
      createUserSupabaseClient,
      fetchLiveProjectSnapshot,
      computeLiveMetrics,
      buildProjectKnowledgeDocuments,
      syncKnowledgeDocumentsToSupabase
    } = await import('./rag.js')
    const supabaseClient = createUserSupabaseClient({
      supabaseUrl,
      supabaseAnonKey,
      accessToken: accessToken || payload?.accessToken
    })
    const snapshot = await fetchLiveProjectSnapshot({
      projectId: payload?.projectId || payload?.workspace?.project?.id || '',
      workspace: payload?.workspace || {},
      supabaseClient
    })
    const metrics = computeLiveMetrics(snapshot)
    const docs = buildProjectKnowledgeDocuments(snapshot, metrics)
    const resolvedKey = apiKey || process.env.ILMU_API_KEY || ''
    return syncKnowledgeDocumentsToSupabase({
      supabaseClient,
      projectId: snapshot.project?.id,
      documents: docs,
      apiKey: resolvedKey
    })
  }

  if (payload.action === 'detect-metadata') {
    return detectProjectMetadata({ ...payload, apiKey })
  }

  if (payload.action === 'analyze' || payload.action === 'refine') {
    let enrichedPrefs = payload?.memberPreferences && typeof payload.memberPreferences === 'object'
      ? { ...payload.memberPreferences }
      : {}
    const token = accessToken || payload?.accessToken
    const memberIds = (Array.isArray(payload?.members) ? payload.members : [])
      .map(m => String(m?.id || m?.user_id || '').trim())
      .filter(Boolean)
    if (token && supabaseUrl && supabaseAnonKey && memberIds.length) {
      try {
        const { createUserSupabaseClient } = await import('./rag.js')
        const client = createUserSupabaseClient({ supabaseUrl, supabaseAnonKey, accessToken: token })
        if (client) {
          const { data: rows } = await client
            .from('user_productivity_preferences')
            .select('*')
            .in('user_id', memberIds)
          for (const row of rows || []) {
            if (row?.user_id) enrichedPrefs[row.user_id] = productivityPrefsFromDb(row)
          }
        }
      } catch {
        // Non-fatal: continue with client-provided or Balanced default preferences
      }
    }
    if (payload.action === 'analyze') {
      return analyzeDocumentForTasks({ ...payload, memberPreferences: enrichedPrefs, apiKey })
    }
    return refineTasksInConversation({ ...payload, memberPreferences: enrichedPrefs, apiKey })
  }

  if (payload.action === 'verify') {
    return verifySubmission({ ...payload, apiKey })
  }

  if (payload.action === 'summarizeDraft') {
    return summarizeDraft({ ...payload, apiKey })
  }

  if (payload.action === 'signals') {
    return generateProjectSignals({ ...payload, apiKey })
  }

  if (payload.action === 'nudge') {
    return draftNudgeMessage({ ...payload, apiKey })
  }

  if (payload.action === 'summarize') {
    return summarizeTeamProgress({ ...payload, apiKey })
  }

  if (payload.action === 'extract-schedule') {
    return extractScheduleFromImage({ ...payload, apiKey })
  }

  if (payload.action === 'suggest-slots') {
    return suggestMeetingSlots({ ...payload, apiKey })
  }

  if (payload.action === 'github-insights') {
    return analyzeGithubContributions({ ...payload, apiKey })
  }

  if (payload.action === 'github-report') {
    return generateWeeklyGithubReport({ ...payload, apiKey })
  }

  if (payload.action === 'docs-insights') {
    return analyzeDocsContributions({ ...payload, apiKey })
  }

  if (payload.action === 'docs-report') {
    return generateWeeklyDocsReport({ ...payload, apiKey })
  }

  if (payload.action === 'overall-report') {
    return generateOverallProjectReport({ ...payload, apiKey })
  }

  if (payload.action === 'task-distribution-report') {
    const { generateTaskDistributionReport } = await import('./taskDistributionReport.js')
    const { createUserSupabaseClient } = await import('./rag.js')
    const supabaseClient = createUserSupabaseClient({
      supabaseUrl,
      supabaseAnonKey,
      accessToken: accessToken || payload?.accessToken
    })
    return generateTaskDistributionReport({
      proposal: payload?.proposal || null,
      projectId: payload?.projectId || payload?.workspace?.project?.id || '',
      workspace: payload?.workspace || {},
      supabaseClient,
      generatedBy: payload?.generatedBy || '',
      apiKey
    })
  }

  if (payload.action === 'ask-syncy-execute-action') {
    const { createUserSupabaseClient } = await import('./rag.js')
    const { executePendingAction } = await import('./actions.js')
    const supabaseClient = createUserSupabaseClient({
      supabaseUrl,
      supabaseAnonKey,
      accessToken: accessToken || payload?.accessToken
    })
    return executePendingAction({
      pendingActionId: payload?.pendingActionId,
      projectId: payload?.projectId || payload?.workspace?.project?.id || '',
      workspace: payload?.workspace || {},
      supabaseClient,
      authUserId: payload?.userId || ''
    })
  }

  if (payload.action === 'ask-syncy-cancel-action') {
    const { createUserSupabaseClient } = await import('./rag.js')
    const { cancelPendingAction } = await import('./actions.js')
    const supabaseClient = createUserSupabaseClient({
      supabaseUrl,
      supabaseAnonKey,
      accessToken: accessToken || payload?.accessToken
    })
    return cancelPendingAction({
      pendingActionId: payload?.pendingActionId,
      projectId: payload?.projectId || payload?.workspace?.project?.id || '',
      supabaseClient,
      authUserId: payload?.userId || ''
    })
  }

  if (payload.action === 'ask-syncy-action-logs') {
    const { createUserSupabaseClient } = await import('./rag.js')
    const { fetchActionAuditLogs } = await import('./actions.js')
    const supabaseClient = createUserSupabaseClient({
      supabaseUrl,
      supabaseAnonKey,
      accessToken: accessToken || payload?.accessToken
    })
    return fetchActionAuditLogs({
      projectId: payload?.projectId || '',
      supabaseClient
    })
  }

  throw new HttpError(400, 'Unsupported analysis action.')
}

async function readJsonBody(req) {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      try {
        return JSON.parse(req.body || '{}')
      } catch {
        throw new HttpError(400, 'Invalid JSON in request body.')
      }
    }
    return req.body
  }

  const chunks = []
  let totalBytes = 0
  for await (const chunk of req) {
    totalBytes += chunk.length
    if (totalBytes > MAX_BODY_BYTES) {
      throw new HttpError(413, 'Uploaded document is too large for server analysis (max 6 MB payload).')
    }
    chunks.push(chunk)
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  try {
    return JSON.parse(raw)
  } catch {
    throw new HttpError(400, 'Invalid JSON in request body.')
  }
}

export function sendJson(res, status, data) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(data))
}

export function errorStatus(err) {
  if (typeof err?.status === 'number' && err.status >= 400 && err.status < 600) {
    return err.status
  }
  return isRateLimitError(err) ? 429 : 500
}

function extractBearer(req) {
  const auth = String(req?.headers?.authorization || req?.headers?.Authorization || '').trim()
  const match = /^Bearer\s+(.+)$/i.exec(auth)
  return match ? match[1].trim() : ''
}

export async function handleNodeAnalysisRequest(req, res, { apiKey, supabaseUrl, supabaseAnonKey, accessToken } = {}) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return sendJson(res, 405, { error: 'Method not allowed. Use POST.' })
  }

  try {
    const body = await readJsonBody(req)
    const result = await handleAnalysisPayload(body, {
      apiKey,
      supabaseUrl,
      supabaseAnonKey,
      accessToken: accessToken || extractBearer(req)
    })
    return sendJson(res, 200, result)
  } catch (err) {
    return sendJson(res, errorStatus(err), {
      error: err?.message || 'Failed to run ILMU AI analysis on the server.'
    })
  }
}
