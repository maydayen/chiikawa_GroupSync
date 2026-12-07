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
  z-index: 400;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(15, 23, 42, 0.45);
  backdrop-filter: blur(2px);
  -webkit-backdrop-filter: blur(2px);
}

.confirm-modal-card {
  background: #ffffff;
  border-radius: 20px;
  max-width: 420px;
  width: 100%;
  padding: 28px 32px;
  text-align: center;
  box-shadow: 0 20px 45px rgba(15, 23, 42, 0.18);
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
  width: 48px;
  height: 48px;
  border-radius: 14px;
  background: #fef2f2;
  color: #dc2626;
  display: grid;
  place-items: center;
  margin: 0 auto 14px;
}

.confirm-modal-title {
  font-family: 'Plus Jakarta Sans', 'Inter', system-ui, sans-serif;
  font-size: 18px;
  font-weight: 700;
  color: #0f172a;
  letter-spacing: -0.2px;
  margin: 0 0 8px;
  text-align: center;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

.confirm-modal-body {
  font-size: 13.5px;
  line-height: 1.6;
  color: #475569;
  margin: 0 0 20px;
}

.confirm-modal-body strong {
  color: #0f172a;
  font-weight: 600;
}

.confirm-modal-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
}

.btn-modal-cancel {
  background: #ffffff;
  color: #334155;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  padding: 9px 18px;
  font-size: 13px;
  font-weight: 500;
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
  gap: 6px;
  background: #dc2626;
  color: #ffffff;
  border: none;
  border-radius: 10px;
  padding: 9px 18px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s ease, transform 0.15s ease;
}

.btn-modal-danger:hover {
  background: #B91C1C;
  transform: translateY(-1px);
}
@media (max-width: 479px) {
  .confirm-modal-card {
    padding: 22px 18px;
    border-radius: 16px;
  }
  .confirm-modal-actions {
    flex-direction: column-reverse;
    align-items: stretch;
  }
  .btn-modal-cancel,
  .btn-modal-danger {
    min-height: 44px;
    justify-content: center;
    width: 100%;
  }
}
</style>
