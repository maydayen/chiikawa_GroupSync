import { GoogleGenAI } from '@google/genai'
import { createWithFallback, getServerApiKey, HttpError, parseJsonResponse } from './gemini.js'
import { createUserSupabaseClient, runRagAssistant, SYNCKITA_PLATFORM_GUIDE } from './rag.js'
import { runTaskDistributionAssistant } from './taskDistribution.js'
import { prepareProjectAction } from './actions.js'

export const INTENTS = {
  PROJECT_INFORMATION: 'PROJECT_INFORMATION',
  TASK_DISTRIBUTION: 'TASK_DISTRIBUTION',
  PROJECT_ANALYSIS: 'PROJECT_ANALYSIS',
  PROJECT_ACTION: 'PROJECT_ACTION',
  GENERAL_CONVERSATION: 'GENERAL_CONVERSATION',
  AMBIGUOUS: 'AMBIGUOUS'
}

export const PIPELINES = {
  [INTENTS.PROJECT_INFORMATION]: 'rag',
  [INTENTS.PROJECT_ANALYSIS]: 'rag',
  [INTENTS.TASK_DISTRIBUTION]: 'task_distribution',
  [INTENTS.PROJECT_ACTION]: 'action_management',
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
          INTENTS.PROJECT_ACTION,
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
      clarificationQuestion: 'Hi! How can I help with your project — would you like an update/analysis, a task distribution plan, or to execute a project update?'
    }
  }

  // 1. Ambiguous ultra-short / underspecified prompts
  if (/^(help|tasks?|fix|change|modify|update|syncy|check|status|plan)\s*[?!.]*$/i.test(clean)) {
    return {
      intent: INTENTS.AMBIGUOUS,
      pipeline: PIPELINES.AMBIGUOUS,
      confidence: 0.9,
      clarificationQuestion: 'Could you clarify what you would like me to do? For example, ask about your project progress, distribute tasks, or ask me to update project status, links, meetings, or budget.'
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

  // 3. Explicit factual questions (must stay RAG, never Task Distribution or Project Action!)
  if (
    /^(who\s+(is|are)\s+(assigned|responsible|handling|doing|working\s+on)|which\s+tasks?\s+(are|is)|how\s+(many|much)\b|what\s+(is|are|links?|has\s+each)|when\s+is\b|show\s+(our|all|the|connected)\b)/i.test(clean)
  ) {
    const isAnalysis = /\b(highest\s+workload|contributes?|most|performance|compare|on\s+track|risk)\b/i.test(clean)
    const intent = isAnalysis ? INTENTS.PROJECT_ANALYSIS : INTENTS.PROJECT_INFORMATION
    return { intent, pipeline: PIPELINES[intent], confidence: 0.94 }
  }

  // 4. Task distribution / multi-task balancing requests -> General AI Task Distribution
  const wantsDistribution =
    /\b(distribute|redistribute|re-distribute|allocate|reallocate|rebalance|re-balance|reorganise|reorganize|divide)\b.*\b(task|tasks|work|workload|responsibilities|remaining)\b/i.test(clean) ||
    /^(assign|reassign)\b/i.test(clean) ||
    /\b(assign|reassign)\b.*\b(to\s+(someone|a\s+member|team|based\s+on)|based\s+on\s+(skill|skills|expertise|availability))\b/i.test(clean) ||
    /\b(recommend|suggest)\s+(how\s+to\s+divide|who\s+should\s+(handle|do|take)|a\s+task\s+(allocation|distribution))\b/i.test(clean) ||
    /\b(generate|create|build|make)\s+(a|an)?\s*(task\s+(allocation|distribution)\s*(plan|report)|allocation\s+(plan|report))\b/i.test(clean)

  if (wantsDistribution) {
    return { intent: INTENTS.TASK_DISTRIBUTION, pipeline: PIPELINES.TASK_DISTRIBUTION, confidence: 0.94 }
  }

  // 5. Mode 3: Direct Project Actions (status, GitHub/Docs links, meetings/schedule, budget/components, single task edits)
  const wantsAction =
    /\b(move|change|set|update|switch|mark)\b.*\bproject(?:\s+status)?\b.*\bto\b/i.test(clean) ||
    /\b(add|connect|link|replace|update|swap)\b.*\b(github|repo|repository|google\s*docs?|documentation\s+link|https?:\/\/(?:www\.)?(?:github\.com|docs\.google\.com))\b/i.test(clean) ||
    (/\b(schedule|book|arrange|add|create|reschedule|move|change|update|modify)\b.*\b(meeting|sync|discussion)\b/i.test(clean) && !/\bhow\s+does\b/i.test(clean)) ||
    /\b(add|record|log|create|change|update|modify|increase)\b.*(?:RM|MYR|\bbudget\b|\bexpense\b|\bcomponent\b|\bprice\b|\bcost\b|\bquantity\b)/i.test(clean) ||
    /\b(?:move|change|set|update)\b\s+(?:task\s+)?.+?\bto\s+(?:to\s*do|todo|in\s*progress|review|done|complete|completed)\b/i.test(clean) ||
    /\b(change|update|set|modify)\b.*\bproject\s+(?:deadline|due\s+date|name)\b/i.test(clean)

  if (wantsAction) {
    return { intent: INTENTS.PROJECT_ACTION, pipeline: PIPELINES.PROJECT_ACTION, confidence: 0.94 }
  }

  // 6. Project analysis requests -> RAG with live database metrics
  if (
    /\b(on\s+track|contributes?\s+(the\s+)?most|contribution|analy[sz]e\s+(our|the)\s+(project|team|progress|contributions)|project\s+risks?|main\s+problems|performance\s+report|bottleneck|compare\s+member)\b/i.test(clean)
  ) {
    return { intent: INTENTS.PROJECT_ANALYSIS, pipeline: PIPELINES.PROJECT_ANALYSIS, confidence: 0.93 }
  }

  // 7. Project information requests -> RAG
  if (
    /\b(project\s+overview|current\s+project\s+(progress|status)|overdue|github\s+activity|google\s*docs?\s+(progress|activity|revisions?)|budget|expenses|spent|meetings?|schedule|availability|deadline|rubric|uploaded\s+link)\b/i.test(clean)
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
      '- TASK_DISTRIBUTION: Asking to distribute, allocate, assign, reassign, rebalance, divide tasks across members, or generate a task allocation plan.',
      '- PROJECT_ACTION: Requesting a concrete modification or creation action (update project status, add/replace GitHub or Google Docs URL, schedule/reschedule meeting, add/modify budget item or total budget, create/update single task, update project deadline).',
      '- PROJECT_ANALYSIS: Asking for progress evaluation, risks, contribution comparisons, workload analysis, or "are we on track?".',
      '- GENERAL_CONVERSATION: Greetings, casual chat, or asking how SyncKita features work.',
      '- AMBIGUOUS: Request is too vague to determine safely.',
      'CRITICAL: Reading data (e.g. "How much is our budget?", "Who is assigned to Task X?", "What links are connected?") is PROJECT_INFORMATION, NOT PROJECT_ACTION.'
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

  if (classification.intent === INTENTS.PROJECT_ACTION) {
    let authUserId = payload?.userId || ''
    if (supabaseClient) {
      try {
        const { data } = await supabaseClient.auth.getUser()
        if (data?.user?.id) authUserId = data.user.id
      } catch { /* ignore */ }
    }
    const actionRes = await prepareProjectAction({
      message,
      history,
      projectId: payload?.projectId || payload?.workspace?.project?.id || '',
      workspace: payload?.workspace || {},
      supabaseClient,
      authUserId,
      apiKey
    })
    return {
      intent: INTENTS.PROJECT_ACTION,
      pipeline: PIPELINES.PROJECT_ACTION,
      clarificationNeeded: Boolean(actionRes.clarificationNeeded),
      reply: actionRes.reply,
      sources: actionRes.sources || [],
      proposal: null,
      pendingAction: actionRes.pendingAction || null
    }
  }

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
