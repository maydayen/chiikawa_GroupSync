<script setup>
import Icon from './Icon.vue'
import { watch, onBeforeUnmount } from 'vue'

const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: 'Are you sure?' },
  confirmLabel: { type: String, default: 'Confirm' },
  cancelLabel: { type: String, default: 'Cancel' },
  confirmIcon: { type: String, default: 'Trash2' },
  danger: { type: Boolean, default: true }
})
const emit = defineEmits(['confirm', 'close'])

function close() { emit('close') }
function confirm() { emit('confirm') }
function onKeydown(e) { if (e.key === 'Escape' && props.open) close() }

watch(() => props.open, (open) => {
  if (open) window.addEventListener('keydown', onKeydown)
  else window.removeEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <Teleport to="body">
    <Transition name="confirm-modal">
      <div
        v-if="open"
        class="confirm-modal-backdrop"
        role="dialog"
        aria-modal="true"
        :aria-label="title"
        @click.self="close"
      >
        <div class="confirm-modal-card">
          <div class="confirm-modal-icon"><Icon :name="confirmIcon" :size="24" :stroke-width="1.8" /></div>
          <h2 class="confirm-modal-title">{{ title }}</h2>
          <div class="confirm-modal-body"><slot /></div>
          <div class="confirm-modal-actions">
            <button type="button" class="btn-modal-cancel" @click="close">{{ cancelLabel }}</button>
            <button type="button" class="btn-modal-danger" @click="confirm">
              <Icon :name="confirmIcon" :size="15" />
              <span>{{ confirmLabel }}</span>
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style>
/* ===== Reusable confirmation modal (standard CSS, no Tailwind) ===== */
.confirm-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(15, 23, 42, 0.35);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
}

.confirm-modal-card {
  background: #FFFFFF;
  border-radius: 28px;
  max-width: 440px;
  width: 100%;
  padding: 32px 28px 28px;
  text-align: center;
  box-shadow: 0 20px 48px rgba(15, 23, 42, 0.14);
}

.confirm-modal-enter-active,
.confirm-modal-leave-active { transition: opacity 0.18s ease; }
.confirm-modal-enter-active .confirm-modal-card,
.confirm-modal-leave-active .confirm-modal-card { transition: transform 0.18s ease; }
.confirm-modal-enter-from,
.confirm-modal-leave-to { opacity: 0; }
.confirm-modal-enter-from .confirm-modal-card { transform: scale(0.94); }
.confirm-modal-leave-to .confirm-modal-card { transform: scale(0.96); }

.confirm-modal-icon {
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: #FEE2E2;
  color: #DC2626;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 18px;
}

.confirm-modal-title {
  font-family: 'Plus Jakarta Sans', 'Inter', system-ui, sans-serif;
  font-size: 22px;
  font-weight: 700;
  color: #191D3A;
  letter-spacing: -0.02em;
  margin: 0 0 10px;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

.confirm-modal-body {
  font-size: 14.5px;
  line-height: 1.55;
  color: #5A627A;
  margin: 0 0 24px;
}

.confirm-modal-body strong {
  color: #191D3A;
  font-weight: 600;
}

.confirm-modal-actions {
  display: flex;
  justify-content: center;
  gap: 12px;
}

.btn-modal-cancel {
  background: #FFFFFF;
  color: #334155;
  border: 1px solid #E2E8F0;
  border-radius: 12px;
  padding: 11px 22px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}

.btn-modal-cancel:hover {
  background: #F8FAFC;
  border-color: #CBD5E1;
}

.btn-modal-danger {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  background: #DC2626;
  color: #FFFFFF;
  border: none;
  border-radius: 12px;
  padding: 11px 22px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s ease, transform 0.15s ease;
}

.btn-modal-danger:hover {
  background: #B91C1C;
  transform: translateY(-1px);
}
</style>
