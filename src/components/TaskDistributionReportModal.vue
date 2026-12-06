<script setup>
import { formatTimestamp } from '../utils/dateTime.js'
import { computed } from 'vue'
import Icon from './Icon.vue'
import AppSelect from './AppSelect.vue'
import TaskDistributionReportBody from './TaskDistributionReportBody.vue'
import { printTaskDistributionReportPdf } from '../utils/taskDistributionReportPdf'

const props = defineProps({
  report: { type: Object, required: true },
  reports: { type: Array, default: () => [] },
  loading: { type: Boolean, default: false },
  canConfirm: { type: Boolean, default: false }
})

const emit = defineEmits(['close', 'selectReport', 'regenerate', 'confirmProposal'])

const meta = computed(() => props.report?.meta || {})

function formatDateTime(iso) {
  if (!iso) return 'Pending confirmation'
  try {
    return formatTimestamp(iso)
  } catch {
    return iso
  }
}

function exportPdf() {
  printTaskDistributionReportPdf(props.report)
}
</script>

<template>
  <div class="td-report-backdrop" role="dialog" aria-modal="true" aria-label="AI Task Distribution Report Preview" @click.self="emit('close')" @keydown.esc="emit('close')">
    <div class="td-report-modal">
      <header class="td-report-header">
        <div class="td-report-title">
          <div class="td-report-badge-row">
            <span class="td-report-eyebrow">Syncy Assistant · Formal Documentation</span>
            <span class="td-report-status" :class="`st-${meta.approvalStatus || 'pending'}`">
              {{ meta.approvalStatusLabel || 'Pending User Confirmation' }}
            </span>
          </div>
          <h2>{{ meta.reportTitle || 'AI Task Distribution Report' }}</h2>
          <p>{{ meta.projectName }} · Generated {{ formatDateTime(meta.generatedAt) }}</p>
        </div>

        <div class="td-report-toolbar">
          <AppSelect
            v-if="reports.length > 1"
            class="td-report-history-select"
            :model-value="report.id"
            :options="reports.map((r) => ({ value: r.id, label: `${formatDateTime(r.meta?.generatedAt)} · ${r.meta?.approvalStatus === 'confirmed' ? 'Approved' : 'Draft'}` }))"
            aria-label="Select report version"
            compact
            @update:model-value="emit('selectReport', $event)"
          />
          <button type="button" class="button secondary" :disabled="loading" @click="emit('regenerate')">
            <Icon name="RefreshCw" :size="14" />
            <span>{{ loading ? 'Generating…' : 'Regenerate' }}</span>
          </button>
          <button v-if="canConfirm && meta.approvalStatus === 'pending'" type="button" class="button primary" @click="emit('confirmProposal')">
            <Icon name="CheckCircle2" :size="14" />
            <span>Confirm &amp; Approve</span>
          </button>
          <button type="button" class="button secondary" @click="exportPdf">
            <Icon name="Printer" :size="14" />
            <span>Export PDF</span>
          </button>
          <button type="button" class="icon-button" aria-label="Close report preview" @click="emit('close')">
            <Icon name="X" :size="18" />
          </button>
        </div>
      </header>

      <div class="td-report-body">
        <TaskDistributionReportBody :report="report" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.td-report-backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
  background: rgba(15, 23, 42, 0.48);
  backdrop-filter: blur(4px);
  display: grid;
  place-items: center;
  padding: 20px;
}

.td-report-modal {
  width: min(980px, 100%);
  max-height: 90vh;
  background: #FFFFFF;
  border: 1px solid #E2E8F0;
  border-radius: 16px;
  box-shadow: 0 24px 60px rgba(15, 23, 42, 0.24);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: #1E293B;
}

.td-report-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 22px;
  border-bottom: 1px solid #E2E8F0;
  background: #F8FAFC;
}

.td-report-badge-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}

.td-report-eyebrow {
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: #475569;
}

.td-report-status {
  font-size: 10.5px;
  font-weight: 700;
  padding: 2px 9px;
  border-radius: 999px;
}

.td-report-status.st-confirmed {
  background: #DCFCE7;
  color: #166534;
}

.td-report-status.st-pending {
  background: #FEF3C7;
  color: #92400E;
}

.td-report-status.st-discarded {
  background: #F1F5F9;
  color: #64748B;
}

.td-report-title h2 {
  margin: 0 0 2px;
  font-size: 1.15rem;
  color: #132B55;
}

.td-report-title p {
  margin: 0;
  font-size: 12px;
  color: #64748B;
}

.td-report-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.td-report-toolbar .button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 34px;
  padding: 6px 12px;
  font-size: 12px;
}

.td-report-history-select {
  border: 1px solid #CBD5E1;
  border-radius: 8px;
  padding: 6px 26px 6px 10px;
  font-size: 12px;
  background: #FFFFFF;
  color: #1E293B;
}

.td-report-body {
  overflow-y: auto;
  padding: 20px 24px 28px;
}
</style>
