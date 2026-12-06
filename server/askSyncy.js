import { GoogleGenAI } from '@google/genai'
import { createWithFallback, getServerApiKey, HttpError, parseJsonResponse } from './gemini.js'
import { createUserSupabaseClient, runRagAssistant, SYNCKITA_PLATFORM_GUIDE } from './rag.js'
import { runTaskDistributionAssistant } from './taskDistribution.js'

export const INTENTS = {
  PROJECT_INFORMATION: 'PROJECT_INFORMATION',
  TASK_DISTRIBUTION: 'TASK_DISTRIBUTION',
  PROJECT_ANALYSIS: 'PROJECT_ANALYSIS',
  GENERAL_CONVERSATION: 'GENERAL_CONVERSATION',
  AMBIGUOUS: 'AMBIGUOUS'
}

export const PIPELINES = {
  [INTENTS.PROJECT_INFORMATION]: 'rag',
  [INTENTS.PROJECT_ANALYSIS]: 'rag',
  [INTENTS.TASK_DISTRIBUTION]: 'task_distribution',
  [INTENTS.GENERAL_CONVERSATION]: 'general',
  [INTENTS.AMBIGUOUS]: 'clarification'
}

const INTENT_SCHEMA = {
  type: 'text',
  mime_type: 'application/json',
  schema: {
    type: 'object',
    properties: {
      intent: {
        type: 'string',
        enum: [
          INTENTS.PROJECT_INFORMATION,
          INTENTS.TASK_DISTRIBUTION,
          INTENTS.PROJECT_ANALYSIS,
          INTENTS.GENERAL_CONVERSATION,
          INTENTS.AMBIGUOUS
        ]
      },
      confidence: { type: 'number' },
      clarificationQuestion: {
        type: 'string',
        description: 'Only when intent is AMBIGUOUS: a short polite question asking what the user needs.'
      },
      reason: { type: 'string' }
    },
    required: ['intent', 'confidence']
  }
}

/**
 * Deterministic rule-based intent classification for clear, unambiguous user phrasings.
 * Returns null when the phrasing should be evaluated by the LLM classifier.
 */
export function classifyIntentDeterministic(message) {
  const clean = String(message || '').trim()
  if (!clean) {
    return {
      intent: INTENTS.AMBIGUOUS,
      pipeline: PIPELINES.AMBIGUOUS,
      confidence: 1,
      clarificationQuestion: 'Hi! How can I help with your project — would you like an update/analysis, or would you like me to recommend a task distribution?'
    }
  }

  // 1. Ambiguous ultra-short / underspecified prompts
  if (/^(help|tasks?|fix|change|modify|update|syncy|check|status|plan)\s*[?!.]*$/i.test(clean)) {
    return {
      intent: INTENTS.AMBIGUOUS,
      pipeline: PIPELINES.AMBIGUOUS,
      confidence: 0.9,
      clarificationQuestion: 'Could you clarify what you would like me to do? For example, ask about your project progress/tasks, or ask me to distribute or rebalance tasks across your team.'
    }
  }

  // 2. General conversation: greetings or "how does SyncKita/Task Distribution work?"
  if (
    /^(hi|hello|hey|yo|howdy|good\s*(morning|afternoon|evening)|thanks|thank\s+you|who\s+are\s+you|what\s+can\s+you\s+do)\b(\s+syncy)?[\s!?.]*$/i.test(clean) ||
    /^(explain|describe|tell\s+me)\s+how\s+(task\s*distribution|syncy|rag|synckita|schedule|budget)\s+works?\b/i.test(clean) ||
    /^how\s+does\s+(task\s*distribution|ask\s*syncy|synckita)\s+work\b/i.test(clean)
  ) {
    return { intent: INTENTS.GENERAL_CONVERSATION, pipeline: PIPELINES.GENERAL_CONVERSATION, confidence: 0.95 }
  }

  // 3. Explicit factual questions about existing assignments / counts / statuses (must stay RAG, never Task Distribution!)
  if (
    /^(who\s+(is|are)\s+(assigned|responsible|handling|doing|working\s+on)|which\s+tasks?\s+(are|is)|how\s+many\s+tasks?|what\s+has\s+each|who\s+has\s+the\s+highest\s+workload)\b/i.test(clean)
  ) {
    const isAnalysis = /\b(highest\s+workload|contributes?|most|performance|compare|on\s+track|risk)\b/i.test(clean)
    const intent = isAnalysis ? INTENTS.PROJECT_ANALYSIS : INTENTS.PROJECT_INFORMATION
    return { intent, pipeline: PIPELINES[intent], confidence: 0.94 }
  }

  // 4. Task distribution / allocation / rebalancing requests -> General AI Task Distribution
  const wantsDistribution =
    /\b(distribute|redistribute|re-distribute|allocate|reallocate|rebalance|re-balance|reorganise|reorganize|divide)\b.*\b(task|tasks|work|workload|responsibilities|remaining)\b/i.test(clean) ||
    /^(assign|reassign)\b/i.test(clean) ||
    /\b(assign|reassign)\b.*\b(to\s+(someone|a\s+member|team|hachiware|demo|amelia|marcus|sarah|\w+)|based\s+on\s+(skill|skills|expertise|availability))\b/i.test(clean) ||
    /\b(recommend|suggest)\s+(how\s+to\s+divide|who\s+should\s+(handle|do|take)|a\s+task\s+(allocation|distribution))\b/i.test(clean) ||
    /\b(generate|create|build|make)\s+(a|an)?\s*(task\s+(allocation|distribution)\s*plan|allocation\s+plan)\b/i.test(clean)

  if (wantsDistribution) {
    return { intent: INTENTS.TASK_DISTRIBUTION, pipeline: PIPELINES.TASK_DISTRIBUTION, confidence: 0.94 }
  }

  // 5. Project analysis requests -> RAG with live database metrics
  if (
    /\b(on\s+track|contributes?\s+(the\s+)?most|contribution|analy[sz]e\s+(our|the)\s+(project|team|progress|contributions)|project\s+risks?|main\s+problems|performance\s+report|bottleneck|compare\s+member)\b/i.test(clean)
  ) {
    return { intent: INTENTS.PROJECT_ANALYSIS, pipeline: PIPELINES.PROJECT_ANALYSIS, confidence: 0.93 }
  }

  // 6. Project information requests -> RAG
  if (
    /\b(project\s+overview|current\s+project\s+progress|overdue|github\s+activity|google\s*docs?\s+(progress|activity|revisions?)|budget|expenses|spent|meetings?|schedule|availability|deadline|rubric|uploaded\s+link)\b/i.test(clean)
  ) {
    return { intent: INTENTS.PROJECT_INFORMATION, pipeline: PIPELINES.PROJECT_INFORMATION, confidence: 0.92 }
  }

  return null
}

export async function classifyAskSyncyIntent(message, { history = [], apiKey } = {}) {
  const fast = classifyIntentDeterministic(message)
  if (fast) return fast

  const ai = new GoogleGenAI({ apiKey: getServerApiKey(apiKey), apiVersion: 'v1beta' })
  const recent = (Array.isArray(history) ? history : [])
    .slice(-4)
    .map(m => `${m.role === 'user' ? 'User' : 'Syncy'}: ${String(m.text || m.content || '').slice(0, 220)}`)
    .join('\n')

  const interaction = await createWithFallback(ai, {
    system_instruction: [
      'Classify the user request for Ask Syncy into one intent:',
      '- PROJECT_INFORMATION: Asking factual questions about project details, existing assignees, task counts, overdue items, deadlines, budget, meetings, GitHub, or Google Docs.',
      '- TASK_DISTRIBUTION: Asking to distribute, allocate, assign, reassign, rebalance, divide tasks, or generate an allocation plan.',
      '- PROJECT_ANALYSIS: Asking for progress evaluation, risks, contribution comparisons, workload analysis, or "are we on track?".',
      '- GENERAL_CONVERSATION: Greetings, casual chat, or asking how SyncKita features work.',
      '- AMBIGUOUS: Request is too vague to determine safely.',
      'CRITICAL: Asking "Who is assigned to Task X?" is PROJECT_INFORMATION, NOT TASK_DISTRIBUTION.'
    ].join('\n'),
    input: `${recent ? `Recent context:\n${recent}\n\n` : ''}User message: ${String(message || '').trim()}`,
    response_format: INTENT_SCHEMA
  })

  const parsed = parseJsonResponse(interaction.output_text)
  const intent = INTENTS[parsed.intent] || INTENTS.PROJECT_INFORMATION
  return {
    intent,
    pipeline: PIPELINES[intent],
    confidence: Number(parsed.confidence) || 0.75,
    clarificationQuestion: String(parsed.clarificationQuestion || '').trim()
  }
}

export async function runGeneralConversation({ message, history = [], apiKey }) {
  const ai = new GoogleGenAI({ apiKey: getServerApiKey(apiKey), apiVersion: 'v1beta' })
  const platformSummary = SYNCKITA_PLATFORM_GUIDE.map(d => `${d.title}:\n${d.content}`).join('\n\n')
  const recent = (Array.isArray(history) ? history : [])
    .slice(-6)
    .map(m => `${m.role === 'user' ? 'User' : 'Ask Syncy'}: ${String(m.text || m.content || '').slice(0, 350)}`)
    .join('\n')

  const interaction = await createWithFallback(ai, {
    system_instruction: [
      'You are Ask Syncy, the friendly and concise AI project companion in SyncKita.',
      'Answer greetings warmly or explain SyncKita platform features accurately using the platform reference below.',
      'Do not invent live project numbers in general conversation mode; if the user wants live project numbers, offer to look up their project data.',
      '',
      platformSummary
    ].join('\n'),
    input: `${recent ? `Recent messages:\n${recent}\n\n` : ''}User: ${String(message || '').trim()}`
  })

  return {
    reply: String(interaction.output_text || 'Hi! I am Syncy. Ask me about your project status, GitHub/Google Docs activity, or ask me to propose a fair task distribution.').trim(),
    sources: [
      {
        id: 'platform-guide',
        sourceType: 'platform_guide',
        title: 'SyncKita Platform Guide',
        snippet: 'Overview of SyncKita workspace features and Ask Syncy capabilities.'
      }
    ]
  }
}

export async function handleAskSyncyPayload(payload, { apiKey, supabaseUrl, supabaseAnonKey, accessToken } = {}) {
  const message = String(payload?.message || '').trim()
  if (!message) {
    throw new HttpError(400, 'Please enter a message for Ask Syncy.')
  }

  const history = Array.isArray(payload?.history) ? payload.history : []
  const classification = await classifyAskSyncyIntent(message, { history, apiKey })

  if (classification.intent === INTENTS.AMBIGUOUS) {
    return {
      intent: INTENTS.AMBIGUOUS,
      pipeline: PIPELINES.AMBIGUOUS,
      clarificationNeeded: true,
      reply: classification.clarificationQuestion || 'Could you share a bit more detail? Would you like me to check your project progress/info, or propose a task distribution?',
      sources: [],
      proposal: null
    }
  }

  if (classification.intent === INTENTS.GENERAL_CONVERSATION) {
    const general = await runGeneralConversation({ message, history, apiKey })
    return {
      intent: INTENTS.GENERAL_CONVERSATION,
      pipeline: PIPELINES.GENERAL_CONVERSATION,
      clarificationNeeded: false,
      reply: general.reply,
      sources: general.sources,
      proposal: null
    }
  }

  const supabaseClient = createUserSupabaseClient({
    supabaseUrl,
    supabaseAnonKey,
    accessToken: accessToken || payload?.accessToken
  })

  if (classification.intent === INTENTS.TASK_DISTRIBUTION) {
    const dist = await runTaskDistributionAssistant({
      message,
      history,
      projectId: payload?.projectId || payload?.workspace?.project?.id || '',
      workspace: payload?.workspace || {},
      supabaseClient,
      apiKey
    })
    return {
      intent: INTENTS.TASK_DISTRIBUTION,
      pipeline: PIPELINES.TASK_DISTRIBUTION,
      clarificationNeeded: Boolean(dist.clarificationNeeded),
      reply: dist.reply,
      sources: dist.sources || [],
      proposal: dist.proposal || null
    }
  }

  // INTENTS.PROJECT_INFORMATION or INTENTS.PROJECT_ANALYSIS -> RAG Pipeline
  const rag = await runRagAssistant({
    message,
    history,
    projectId: payload?.projectId || payload?.workspace?.project?.id || '',
    workspace: payload?.workspace || {},
    supabaseClient,
    apiKey
  })
  return {
    intent: classification.intent,
    pipeline: PIPELINES[classification.intent],
    clarificationNeeded: false,
    reply: rag.reply,
    sources: rag.sources || [],
    proposal: null,
    metrics: rag.metrics,
    dataSource: rag.dataSource
  }
}
