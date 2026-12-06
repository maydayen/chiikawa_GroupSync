<script setup>
import { computed, nextTick, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useProjectStore } from '../../stores/project'
import { analyzeDocumentForTasks, refineTasksInConversation } from '../../services/ilmuService'
import Icon from '../../components/Icon.vue'
import Otter from '../../components/Otter.vue'
import AppSelect from '../../components/AppSelect.vue'
import './analysis.css'

const s = useProjectStore()
const router = useRouter()

const promptInput = ref('')
const loading = ref(false)
const errorMessage = ref('')
const chatScroll = ref(null)

const quickPrompts = [
  'Balance workload evenly across the team',
  'Add a final review and QA task',
  'Break down the largest task into smaller steps'
]

const memberLoad = computed(() =>
  s.teamWithInvites.map(m => ({
    ...m,
    count: s.distributedTasks.filter(t => t.owner === m.name).length
  }))
)

const hasDocument = computed(() => Boolean(s.contributionDoc.fileName || s.contributionDoc.content.trim()))

async function scrollChatToBottom() {
  await nextTick()
  if (chatScroll.value) {
    chatScroll.value.scrollTop = chatScroll.value.scrollHeight
  }
}

async function runInitialAnalysis() {
  if (loading.value) return
  const requestProject = s.selected
  loading.value = true
  errorMessage.value = ''

  if (!s.analysisMessages.length) {
    const docLabel = s.contributionDoc.fileName || 'your project brief'
    s.analysisMessages.push({
      id: `u-${Date.now()}`,
      role: 'user',
      text: `Analyze ${docLabel} and distribute tasks across ${s.teamWithInvites.length} ${s.teamWithInvites.length === 1 ? 'person' : 'people'}.`
    })
  }
  await scrollChatToBottom()

  try {
    const result = await analyzeDocumentForTasks({
      documentText: s.contributionDoc.content,
      fileName: s.contributionDoc.fileName,
      fileMimeType: s.contributionDoc.fileMimeType,
      fileBase64: s.contributionDoc.fileBase64,
      members: s.teamWithInvites,
      projectName: s.project.name,
      projectDue: s.project.due,
      today: s.today
    })
    if(s.selected !== requestProject) return
    if(!Array.isArray(result?.tasks) || !result.tasks.length) throw new Error('No tasks were generated. Please retry or add more project details.')
    s.distributedTasks = result.tasks
    s.analysisSummary = result.summary
    s.analysisInteractionId = result.interactionId
    s.analysisMessages.push({
      id: `a-${Date.now()}`,
      role: 'assistant',
      text: result.reply
    })
  } catch (err) {
    errorMessage.value = err?.message || 'Failed to analyze document with ILMU AI.'
  } finally {
    loading.value = false
    await scrollChatToBottom()
  }
}

async function sendFollowUp(textOverride) {
  const text = (typeof textOverride === 'string' ? textOverride : promptInput.value).trim()
  if (!text || loading.value) return

  if (typeof textOverride !== 'string') {
    promptInput.value = ''
  }

  s.analysisMessages.push({
    id: `u-${Date.now()}`,
    role: 'user',
    text
  })
  const requestProject = s.selected
  loading.value = true
  errorMessage.value = ''
  await scrollChatToBottom()

  try {
    const result = await refineTasksInConversation({
      message: text,
      currentTasks: s.distributedTasks,
      members: s.teamWithInvites,
      previousInteractionId: s.analysisInteractionId,
      history: s.analysisMessages.slice(0, -1),
      projectName: s.project.name,
      today: s.today
    })
    if(s.selected !== requestProject) return
    if(!Array.isArray(result?.tasks) || !result.tasks.length) throw new Error('No tasks were generated. Please retry or add more project details.')
    s.distributedTasks = result.tasks
    if (result.summary) s.analysisSummary = result.summary
    if (result.interactionId) s.analysisInteractionId = result.interactionId
    s.analysisMessages.push({
      id: `a-${Date.now()}`,
      role: 'assistant',
      text: result.reply
    })
  } catch (err) {
    errorMessage.value = err?.message || 'Failed to update tasks with ILMU AI.'
  } finally {
    loading.value = false
    await scrollChatToBottom()
  }
}

function backToSetup() {
  // Keep the analysis stage: setup must redirect back here after resubmitting,
  // while the route guard still blocks un-onboarded projects from reaching us.
  router.push('/setup')
}

function saveToProject() {
  s.applyDistributedTasksToProject()
  router.push('/dashboard')
}

onMounted(() => {
  if (!s.distributedTasks.length && hasDocument.value) {
    runInitialAnalysis()
  }
})
</script>

<template>
  <div class="analysis-page">
    <div class="page-heading analysis-heading">
      <div>
        <h1>AI Task Analysis</h1>
        <p>
          {{ s.project.name }} <span>·</span>
          Chat with Syncy AI on the left or edit tasks directly on the right.
        </p>
      </div>
      <div class="analysis-top-actions">
        <button type="button" class="button secondary" @click="backToSetup">
          <Icon name="ArrowLeft" :size="15" />
          Edit document &amp; team
        </button>
        <button
          type="button"
          class="button primary"
          :disabled="loading || !s.distributedTasks.length"
          @click="saveToProject"
        >
          <Icon name="CheckCircle2" :size="15" />
          Save to overview
        </button>
      </div>
    </div>

    <div class="analysis-split">
      <!-- Left: Conversation -->
      <section class="analysis-chat" aria-label="AI conversation">
        <header class="analysis-pane-header">
          <div class="analysis-chat-title">
            <div class="analysis-mini-otter"><Otter :state="loading ? 'thinking' : s.mood" /></div>
            <div>
              <h2>Syncy AI</h2>
              <span>Powered by ILMU AI · {{ s.contributionDoc.fileName || (hasDocument ? 'Pasted brief' : 'No document yet') }}</span>
            </div>
          </div>
          <button
            type="button"
            class="icon-text-btn"
            :disabled="loading"
            title="Re-analyze document"
            @click="runInitialAnalysis"
          >
            <Icon name="RotateCcw" :size="14" />
            Re-analyze
          </button>
        </header>

        <div ref="chatScroll" class="analysis-messages">
          <div v-if="!s.analysisMessages.length && !loading" class="analysis-chat-empty">
            <Icon name="MessageSquare" :size="22" />
            <p v-if="hasDocument">Ready to analyze your document and distribute tasks.</p>
            <p v-else>No document uploaded yet. Add a document in Overview setup or analyze the current project.</p>
            <button type="button" class="button primary" @click="runInitialAnalysis">
              <Icon name="Sparkles" :size="15" />
              Analyze with ILMU AI
            </button>
          </div>

          <div
            v-for="msg in s.analysisMessages"
            :key="msg.id"
            class="chat-bubble"
            :class="msg.role"
          >
            <span class="chat-role">{{ msg.role === 'user' ? 'You' : 'Syncy AI' }}</span>
            <p>{{ msg.text }}</p>
          </div>

          <div v-if="loading" class="chat-bubble assistant thinking">
            <span class="chat-role">Syncy AI</span>
            <p>Analyzing document and updating task distribution…</p>
          </div>
        </div>

        <div v-if="errorMessage" class="analysis-error" role="alert">
          <span>{{ errorMessage }}</span>
          <button type="button" class="text-link" @click="runInitialAnalysis">Retry</button>
        </div>

        <div class="analysis-quick-prompts" aria-label="Quick edit suggestions">
          <button
            v-for="q in quickPrompts"
            :key="q"
            type="button"
            :disabled="loading || !s.distributedTasks.length"
            @click="sendFollowUp(q)"
          >
            {{ q }}
          </button>
        </div>

        <form class="analysis-chat-form" @submit.prevent="sendFollowUp()">
          <input
            v-model="promptInput"
            type="text"
            :disabled="loading"
            placeholder="Ask AI to edit, reassign, split, or add tasks…"
            aria-label="Message AI to edit task distribution"
          />
          <button
            type="submit"
            class="button primary"
            :disabled="loading || !promptInput.trim()"
          >
            <Icon name="Send" :size="15" />
            Send
          </button>
        </form>
      </section>

      <!-- Right: Editable Task Distribution -->
      <section class="analysis-tasks" aria-label="Task distribution">
        <header class="analysis-pane-header">
          <div>
            <h2>Task distribution</h2>
            <span>
              {{ s.distributedTasks.length }} {{ s.distributedTasks.length === 1 ? 'task' : 'tasks' }}
              · {{ s.teamWithInvites.length }} {{ s.teamWithInvites.length === 1 ? 'person' : 'people' }}
            </span>
          </div>
          <button type="button" class="button secondary" @click="s.addDistributedTask()">
            <Icon name="Plus" :size="15" />
            Add task
          </button>
        </header>

        <div v-if="s.analysisSummary" class="analysis-summary-note">
          <Icon name="Sparkles" :size="14" />
          <span>{{ s.analysisSummary }}</span>
        </div>

        <div class="analysis-workload" aria-label="Team workload distribution">
          <div v-for="member in memberLoad" :key="member.email || member.name" class="workload-pill">
            <span class="avatar" :style="{ background: member.color }">{{ member.initials }}</span>
            <span>{{ member.name }}</span>
            <strong>{{ member.count }}</strong>
          </div>
        </div>

        <div class="analysis-task-list">
          <div v-if="!s.distributedTasks.length && !loading" class="analysis-tasks-empty">
            <p>Tasks generated by ILMU AI will appear here. You can also add tasks manually.</p>
          </div>

          <article
            v-for="(task, index) in s.distributedTasks"
            :key="task.id"
            class="dist-task-card"
          >
            <div class="dist-task-top">
              <span class="dist-task-index">#{{ index + 1 }}</span>
              <input
                v-model="task.title"
                type="text"
                class="dist-title-input"
                placeholder="Task title"
                :aria-label="`Title for task ${index + 1}`"
              />
              <button
                type="button"
                class="icon-button dist-delete-btn"
                aria-label="Delete task"
                @click="s.removeDistributedTask(task.id)"
              >
                <Icon name="Trash2" :size="15" />
              </button>
            </div>

            <input
              v-model="task.description"
              type="text"
              class="dist-desc-input"
              placeholder="Add task details or deliverables…"
              :aria-label="`Description for task ${index + 1}`"
            />

            <div class="dist-task-meta">
              <label>
                <span>Assignee</span>
                <AppSelect
                  v-model="task.owner"
                  :options="s.teamWithInvites.map((m) => ({ value: m.name, label: m.name }))"
                  :aria-label="`Assignee for task ${index + 1}`"
                  compact
                  full-width
                />
              </label>

              <label>
                <span>Priority</span>
                <AppSelect
                  v-model="task.priority"
                  :options="['High', 'Medium', 'Low']"
                  :aria-label="`Priority for task ${index + 1}`"
                  compact
                  full-width
                />
              </label>

              <label>
                <span>Due date</span>
                <input v-model="task.due" type="date" :aria-label="`Due date for task ${index + 1}`" />
              </label>

              <label>
                <span>Effort</span>
                <input
                  v-model="task.effort"
                  type="text"
                  class="dist-effort-input"
                  placeholder="2h"
                  :aria-label="`Effort for task ${index + 1}`"
                />
              </label>
            </div>
          </article>
        </div>
      </section>
    </div>
  </div>
</template>
