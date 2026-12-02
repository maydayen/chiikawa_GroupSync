import { GoogleGenAI } from '@google/genai'

const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen']
const MAX_BODY_BYTES = 6 * 1024 * 1024

const TASK_DISTRIBUTION_FORMAT = {
  type: 'text',
  mime_type: 'application/json',
  schema: {
    type: 'object',
    properties: {
      reply: {
        type: 'string',
        description: 'Concise conversational response explaining the task breakdown or the requested edits.'
      },
      summary: {
        type: 'string',
        description: 'One-sentence summary of the overall task distribution.'
      },
      tasks: {
        type: 'array',
        description: 'List of distributed project tasks assigned across the team members.',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            description: { type: 'string' },
            owner: { type: 'string' },
            priority: { type: 'string', enum: ['High', 'Medium', 'Low'] },
            due: { type: 'string', description: 'Due date in YYYY-MM-DD format' },
            effort: { type: 'string', description: 'Short estimate such as 2h, 4h, or 1d' }
          },
          required: ['title', 'owner', 'priority']
        }
      }
    },
    required: ['reply', 'tasks']
  }
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function getServerApiKey(overrideKey) {
  const key = String(overrideKey || process.env.GEMINI_API_KEY || '').trim()
  if (!key) {
    throw new HttpError(500, 'Gemini API key is not configured on the server. Set GEMINI_API_KEY in your environment.')
  }
  return key
}

function parseJsonResponse(text) {
  if (!text) {
    throw new Error('Gemini returned an empty response.')
  }
  const cleaned = text.trim().replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/i, '').trim()
  try {
    return JSON.parse(cleaned)
  } catch {
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1))
    }
    throw new Error('Could not parse structured task distribution from Gemini response.')
  }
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

function buildSystemInstruction(members, projectName, today) {
  const memberList = (Array.isArray(members) ? members : [])
    .map(m => String(m?.name || '').trim())
    .filter(Boolean)
  const safeList = memberList.length ? memberList : ['You']
  return [
    `You are Syncy, a practical AI project coordinator for "${projectName}".`,
    `Today's date is ${today}.`,
    `The team has ${safeList.length} ${safeList.length === 1 ? 'person' : 'people'}: ${safeList.join(', ')}.`,
    'Analyze the user document/requirements and create a balanced, actionable task distribution across ALL team members.',
    'Every task owner MUST be one of the exact team member names listed above.',
    'Provide realistic YYYY-MM-DD due dates starting from today or later, clear titles, concise descriptions, priorities (High, Medium, Low), and effort estimates.',
    'When the user asks to edit, add, remove, split, or reassign tasks in follow-up messages, update the task list accordingly and explain what changed in "reply".'
  ].join('\n')
}

export function isRateLimitError(err) {
  const msg = String(err?.message || err || '')
  return err?.status === 429 || /\b429\b|rate limit|quota|resource_exhausted/i.test(msg)
}

async function createWithFallback(ai, baseParams) {
  let lastErr = null
  for (const model of MODELS) {
    try {
      return await ai.interactions.create({ ...baseParams, model })
    } catch (err) {
      lastErr = err
      if (isRateLimitError(err)) {
        continue
      }
      throw err
    }
  }
  if (isRateLimitError(lastErr)) {
    throw new HttpError(429, 'Gemini API rate limit reached across available Free Tier models. Please wait ~60 seconds and click Retry.')
  }
  throw lastErr
}

export async function analyzeDocumentForTasks({
  documentText = '',
  fileName = '',
  fileMimeType = '',
  fileBase64 = '',
  members = [],
  projectName = 'Project',
  projectDue = '2026-12-08',
  today = '2026-12-01',
  apiKey
}) {
  const ai = new GoogleGenAI({ apiKey: getServerApiKey(apiKey), apiVersion: 'v1beta' })
  const safeMembers = Array.isArray(members) ? members : []
  const hasBinaryDoc = Boolean(fileBase64 && fileMimeType)
  const docSection = String(documentText || '').trim()
    ? `Document content:\n"""\n${String(documentText).trim().slice(0, 18000)}\n"""`
    : hasBinaryDoc
      ? `The uploaded document (${fileName || 'project document'}) is attached. Read its contents carefully.`
      : 'No raw text was extracted from the file; infer a practical project plan from the project name and file name.'

  const prompt = [
    `Project: ${projectName}`,
    fileName ? `Uploaded file name: ${fileName}` : null,
    `Target deadline: ${projectDue}`,
    `Team size: ${safeMembers.length} (${safeMembers.map(m => m?.name).filter(Boolean).join(', ')})`,
    docSection,
    'Please analyze this document and distribute clear tasks fairly across the team.'
  ].filter(Boolean).join('\n\n')

  const input = hasBinaryDoc
    ? [
        { type: 'text', text: prompt },
        { type: 'document', data: fileBase64, mime_type: fileMimeType }
      ]
    : prompt

  const interaction = await createWithFallback(ai, {
    system_instruction: buildSystemInstruction(safeMembers, projectName, today),
    input,
    response_format: TASK_DISTRIBUTION_FORMAT
  })

  const parsed = parseJsonResponse(interaction.output_text)
  return {
    interactionId: interaction.id || null,
    reply: String(parsed.reply || 'Here is the initial task distribution based on your document.').trim(),
    summary: String(parsed.summary || '').trim(),
    tasks: normalizeTasks(parsed.tasks, safeMembers, today)
  }
}

export async function refineTasksInConversation({
  message,
  currentTasks = [],
  members = [],
  previousInteractionId = null,
  projectName = 'Project',
  today = '2026-12-01',
  apiKey
}) {
  const cleanMessage = String(message || '').trim()
  if (!cleanMessage) {
    throw new HttpError(400, 'Follow-up message is required.')
  }

  const ai = new GoogleGenAI({ apiKey: getServerApiKey(apiKey), apiVersion: 'v1beta' })
  const safeMembers = Array.isArray(members) ? members : []
  const prompt = [
    'Current task distribution JSON (including any manual edits the user made):',
    JSON.stringify(Array.isArray(currentTasks) ? currentTasks : [], null, 2),
    `User request: ${cleanMessage}`
  ].join('\n\n')

  const params = {
    system_instruction: buildSystemInstruction(safeMembers, projectName, today),
    input: prompt,
    response_format: TASK_DISTRIBUTION_FORMAT
  }

  if (previousInteractionId) {
    params.previous_interaction_id = previousInteractionId
  }

  const interaction = await createWithFallback(ai, params)
  const parsed = parseJsonResponse(interaction.output_text)
  return {
    interactionId: interaction.id || previousInteractionId || null,
    reply: String(parsed.reply || 'Updated the task distribution based on your feedback.').trim(),
    summary: String(parsed.summary || '').trim(),
    tasks: normalizeTasks(parsed.tasks, safeMembers, today)
  }
}

export async function handleAnalysisPayload(payload, { apiKey } = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new HttpError(400, 'Request body must be a JSON object.')
  }

  if (payload.action === 'analyze') {
    return analyzeDocumentForTasks({ ...payload, apiKey })
  }

  if (payload.action === 'refine') {
    return refineTasksInConversation({ ...payload, apiKey })
  }

  throw new HttpError(400, 'Unsupported analysis action. Expected "analyze" or "refine".')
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

export async function handleNodeAnalysisRequest(req, res, { apiKey } = {}) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return sendJson(res, 405, { error: 'Method not allowed. Use POST.' })
  }

  try {
    const body = await readJsonBody(req)
    const result = await handleAnalysisPayload(body, { apiKey })
    return sendJson(res, 200, result)
  } catch (err) {
    return sendJson(res, errorStatus(err), {
      error: err?.message || 'Failed to run Gemini analysis on the server.'
    })
  }
}
