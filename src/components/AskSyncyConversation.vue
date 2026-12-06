<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useProjectStore } from '../stores/project'
import { useCalendarStore } from '../stores/calendar'
import { useAvailabilityStore } from '../stores/availability'
import { useMeetingsStore } from '../stores/meetings'
import { useGithubStore } from '../stores/github'
import { useGdocsStore } from '../stores/gdocs'
import { useAskSyncyStore } from '../stores/askSyncy'
import { renderMarkdown } from '../utils/markdown'
import Icon from './Icon.vue'

const store = useProjectStore()
const calendar = useCalendarStore()
const availabilityStore = useAvailabilityStore()
const meetingsStore = useMeetingsStore()
const githubStore = useGithubStore()
const gdocsStore = useGdocsStore()
const askSyncy = useAskSyncyStore()

const chatInput = ref('')
const chatScroll = ref(null)
const showActionAudit = ref(false)

const messages = computed(() => askSyncy.messagesFor(store.selected))
const auditLogs = computed(() => askSyncy.auditLogsFor(store.selected))
const actionExecutingId = computed(() => askSyncy.actionExecutingId)
const loading = computed(() => askSyncy.loading)
const error = computed(() => askSyncy.error)
const lastText = computed(() => askSyncy.lastUserMessage)

function pipelineBadgeLabel(pipeline) {
  if (pipeline === 'rag') return 'RAG · Live Data'
  if (pipeline === 'task_distribution') return 'AI Task Distribution'
  if (pipeline === 'action_management') return 'Project Action'
  if (pipeline === 'general') return 'General Chat'
  if (pipeline === 'clarification') return 'Clarify'
  return ''
}

async function scrollChat() {
  await nextTick()
  if (chatScroll.value) chatScroll.value.scrollTop = chatScroll.value.scrollHeight
}

function hydrateProjectChat() {
  if (!store.selected) return
  if (!messages.value.length) askSyncy.loadHistory(store.selected)
  askSyncy.loadActionAuditLogs(store.selected)
}

onMounted(hydrateProjectChat)
watch(() => store.selected, hydrateProjectChat)
watch(() => messages.value.length, scrollChat)

async function sendMessage(textOverride) {
  const text = String(typeof textOverride === 'string' ? textOverride : chatInput.value).trim()
  if (!text || loading.value) return
  if (typeof textOverride !== 'string') chatInput.value = ''
  await scrollChat()
  await askSyncy.sendMessage({
    message: text,
    projectStore: store,
    calendarStore: calendar,
    availabilityStore,
    meetingsStore,
    githubStore,
    gdocsStore
  })
  await scrollChat()
}

async function confirmAction(msgId) {
  await askSyncy.executePendingAction({
    projectId: store.selected,
    msgId,
    projectStore: store,
    calendarStore: calendar,
    availabilityStore,
    meetingsStore,
    githubStore,
    gdocsStore
  })
}

async function cancelAction(msgId) {
  await askSyncy.cancelPendingAction({
    projectId: store.selected,
    msgId
  })
}

async function confirmProposal(msgId) {
  await askSyncy.confirmProposal({
    projectId: store.selected,
    msgId,
    projectStore: store
  })
}

function discardProposal(msgId) {
  askSyncy.discardProposal({
    projectId: store.selected,
    msgId
  })
}

function startNewChat() {
  askSyncy.startNewConversation(store.selected)
}

defineExpose({ sendMessage })
</script>

<template>
  <section class="syncy-inline-chat" :class="{ 'has-thread': messages.length || loading || showActionAudit || error }" aria-label="Ask Syncy conversation">
    <div v-if="showActionAudit && auditLogs.length" class="syncy-audit-panel">
      <div class="syncy-audit-head">
        <strong>Action Audit Log ({{ auditLogs.length }})</strong>
        <button type="button" class="text-link" @click="showActionAudit = false">Hide</button>
      </div>
      <div class="syncy-audit-list">
        <div v-for="log in auditLogs.slice(0, 10)" :key="log.id" class="syncy-audit-row">
          <div>
            <strong>{{ log.summary || log.action_type }}</strong>
            <small>{{ log.approved_by_name || 'User' }} · {{ new Date(log.executed_at).toLocaleString() }}</small>
          </div>
          <span class="syncy-audit-status" :class="`st-${String(log.action_status || '').toLowerCase()}`">{{ log.action_status }}</span>
        </div>
      </div>
    </div>

    <div v-if="messages.length || loading" ref="chatScroll" class="syncy-inline-messages">
      <div v-for="msg in messages" :key="msg.id" class="chat-bubble" :class="msg.role">
        <div class="chat-role-row">
          <span class="chat-role">{{ msg.role === 'user' ? 'You' : 'Ask Syncy' }}</span>
          <span v-if="msg.role === 'assistant' && pipelineBadgeLabel(msg.pipeline)" class="syncy-pipeline-tag" :class="`pipe-${msg.pipeline}`">
            {{ pipelineBadgeLabel(msg.pipeline) }}
          </span>
        </div>
        <div v-if="msg.role === 'assistant'" class="syncy-md-body" v-html="renderMarkdown(msg.text)"></div>
        <p v-else>{{ msg.text }}</p>

        <div v-if="msg.proposal && msg.proposal.allocations?.length" class="syncy-proposal-card">
          <div class="syncy-proposal-head">
            <strong>Proposed Allocation ({{ msg.proposal.stats?.totalTasks || msg.proposal.allocations.length }} tasks · {{ msg.proposal.stats?.totalEstimatedHours || 0 }}h)</strong>
            <span class="syncy-proposal-status" :class="`st-${msg.proposal.status}`">
              {{ msg.proposal.status === 'confirmed' ? 'Saved' : msg.proposal.status === 'discarded' ? 'Discarded' : 'Pending confirmation' }}
            </span>
          </div>

          <div class="syncy-proposal-list">
            <div v-for="item in msg.proposal.allocations" :key="item.id" class="syncy-proposal-row">
              <div class="syncy-prop-title">
                <strong>{{ item.title }}</strong>
                <small>{{ item.reason }}</small>
                <small v-if="item.availabilityWarning" class="syncy-prop-warn">{{ item.availabilityWarning }}</small>
              </div>
              <div class="syncy-prop-controls">
                <select
                  v-model="item.owner"
                  :disabled="msg.proposal.status !== 'pending'"
                  :aria-label="`Owner for ${item.title}`"
                  @change="item.editedByUser = true"
                >
                  <option v-for="m in store.members" :key="m.name" :value="m.name">{{ m.name }}</option>
                </select>
                <input
                  v-model="item.effort"
                  type="text"
                  :disabled="msg.proposal.status !== 'pending'"
                  :aria-label="`Effort for ${item.title}`"
                  placeholder="2h"
                  @change="item.effortEditedByUser = true"
                />
                <select
                  v-model="item.priority"
                  :disabled="msg.proposal.status !== 'pending'"
                  :aria-label="`Priority for ${item.title}`"
                  class="syncy-prop-priority"
                  @change="item.editedByUser = true"
                >
                  <option value="High">High</option>
                  <option value="Medium">Medium</option>
                  <option value="Low">Low</option>
                </select>
              </div>
            </div>
          </div>

          <ul v-if="msg.proposal.imbalanceNotes?.length" class="syncy-prop-notes">
            <li v-for="(note, idx) in msg.proposal.imbalanceNotes" :key="idx">{{ note }}</li>
          </ul>

          <div v-if="msg.proposal.status === 'pending'" class="syncy-proposal-actions">
            <button type="button" class="button secondary" @click="discardProposal(msg.id)">Discard</button>
            <button type="button" class="button primary" @click="confirmProposal(msg.id)">Confirm &amp; Apply</button>
          </div>
        </div>

        <div v-if="msg.pendingAction" class="syncy-action-card">
          <div class="syncy-action-head">
            <strong>{{ msg.pendingAction.previewTitle || 'Confirm Action' }}</strong>
            <span class="syncy-action-status" :class="`act-${String(msg.pendingAction.status || 'PENDING').toLowerCase()}`">
              {{
                msg.pendingAction.status === 'EXECUTED'
                  ? 'Executed'
                  : msg.pendingAction.status === 'CANCELLED'
                    ? 'Cancelled'
                    : msg.pendingAction.status === 'EXPIRED'
                      ? 'Expired'
                      : msg.pendingAction.status === 'FAILED'
                        ? 'Needs Refresh'
                        : 'Awaiting Confirmation'
              }}
            </span>
          </div>

          <table v-if="msg.pendingAction.rows?.length" class="syncy-action-table">
            <thead>
              <tr>
                <th>Field</th>
                <th>Current</th>
                <th>Proposed</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(r, rIdx) in msg.pendingAction.rows" :key="rIdx">
                <td><strong>{{ r.field }}</strong></td>
                <td>{{ r.current }}</td>
                <td class="syncy-action-proposed">{{ r.proposed }}</td>
              </tr>
            </tbody>
          </table>

          <ul v-if="msg.pendingAction.warnings?.length" class="syncy-prop-notes">
            <li v-for="(w, wIdx) in msg.pendingAction.warnings" :key="wIdx">{{ w }}</li>
          </ul>

          <div v-if="msg.pendingAction.status === 'EXECUTED' && msg.pendingAction.resultMessage" class="syncy-action-result" v-html="renderMarkdown(msg.pendingAction.resultMessage)"></div>
          <p v-else-if="msg.pendingAction.errorMessage" class="syncy-action-error">{{ msg.pendingAction.errorMessage }}</p>

          <div v-if="msg.pendingAction.status === 'PENDING'" class="syncy-proposal-actions">
            <button
              type="button"
              class="button secondary"
              :disabled="actionExecutingId === msg.pendingAction.id"
              @click="cancelAction(msg.id)"
            >
              Cancel
            </button>
            <button
              type="button"
              class="button primary"
              :disabled="actionExecutingId === msg.pendingAction.id"
              @click="confirmAction(msg.id)"
            >
              {{ actionExecutingId === msg.pendingAction.id ? 'Executing…' : 'Confirm & Execute' }}
            </button>
          </div>
        </div>

        <div v-if="msg.sources?.length" class="syncy-sources">
          <span>Sources:</span>
          <span v-for="src in msg.sources" :key="src.id" class="syncy-source-chip" :title="src.snippet">{{ src.title }}</span>
        </div>
      </div>

      <div v-if="loading" class="chat-bubble assistant thinking">
        <span class="chat-role">Ask Syncy</span>
        <p class="syncy-thinking-line">
          <span class="syncy-thinking-dots" aria-hidden="true"><i></i><i></i><i></i></span>
          Routing request &amp; analyzing…
        </p>
      </div>
    </div>

    <div v-if="error" class="analysis-error" role="alert">
      <span>{{ error }}</span>
      <button v-if="lastText" type="button" class="text-link" @click="sendMessage(lastText)">Retry</button>
    </div>

    <form class="syncy-inline-form" @submit.prevent="sendMessage()">
      <span class="syncy-inline-bar-icon" aria-hidden="true"><Icon name="Sparkles" :size="16" /></span>
      <input
        v-model="chatInput"
        type="text"
        :disabled="loading"
        placeholder="Ask Syncy anything about your project…"
        aria-label="Message Ask Syncy"
      />
      <button
        v-if="auditLogs.length"
        type="button"
        class="syncy-inline-tool"
        :class="{ 'is-active': showActionAudit }"
        title="Action history & audit log"
        aria-label="Toggle action audit history"
        @click="showActionAudit = !showActionAudit"
      >
        <Icon name="Clock" :size="15" />
      </button>
      <button
        v-if="messages.length"
        type="button"
        class="syncy-inline-tool"
        title="New conversation"
        aria-label="Start new conversation"
        @click="startNewChat"
      >
        <Icon name="Plus" :size="15" />
      </button>
      <button type="submit" class="syncy-inline-send" :disabled="loading || !chatInput.trim()" aria-label="Send message">
        <Icon name="Send" :size="16" />
      </button>
    </form>
  </section>
</template>
