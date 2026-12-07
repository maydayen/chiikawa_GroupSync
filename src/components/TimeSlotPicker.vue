<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'

/*
 * Segmented work-session time picker for the Task modal: each side renders
 * [HH:MM] and [AM/PM] segments inside one rounded field. Clicking a field
 * opens a teleported three-column panel (hour / minute / period) so every
 * section of the time can be edited independently, styled to match the
 * modal's dropdown design. Values stay in 24h "HH:mm" via v-model:start /
 * v-model:end so the existing save/conflict logic is untouched.
 */
const props = defineProps({
  start: { type: String, default: '09:00' },
  end: { type: String, default: '10:00' },
  startLabel: { type: String, default: 'Work session start time' },
  endLabel: { type: String, default: 'Work session end time' }
})
const emit = defineEmits(['update:start', 'update:end'])

const HOUR_OPTIONS = Array.from({ length: 12 }, (_, i) => i + 1)
const MINUTE_OPTIONS = Array.from({ length: 12 }, (_, i) => i * 5)
const PERIOD_OPTIONS = ['AM', 'PM']

const openField = ref(null) // 'start' | 'end'
const panelStyle = ref({})
const startEl = ref(null)
const endEl = ref(null)

function parse(hhmm, fallbackH, fallbackM) {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(hhmm || ''))
  if (!m) return { h: fallbackH, m: fallbackM }
  return { h: Number(m[1]), m: Number(m[2]) }
}
const parts = computed(() => ({
  start: parse(props.start, 9, 0),
  end: parse(props.end, 10, 0)
}))
const current = computed(() => (openField.value ? parts.value[openField.value] : null))
function h12(h) { const x = h % 12; return x === 0 ? 12 : x }
function period(h) { return h < 12 ? 'AM' : 'PM' }
function pad(n) { return String(n).padStart(2, '0') }
function to24(h12v, per) { let h = h12v % 12; if (per === 'PM') h += 12; return h }

function setPart(key, val) {
  const field = openField.value
  if (!field) return
  const cur = parts.value[field]
  let { h, m } = cur
  if (key === 'h') h = to24(val, period(cur.h))
  else if (key === 'm') m = val
  else if (key === 'p') h = to24(h12(cur.h), val)
  emit(field === 'start' ? 'update:start' : 'update:end', `${pad(h)}:${pad(m)}`)
}

function toggle(field) {
  if (openField.value === field) { closePanel(); return }
  openField.value = field
  nextTick(updatePanelPos)
}
function closePanel() { openField.value = null }

function updatePanelPos() {
  const el = openField.value === 'start' ? startEl.value : endEl.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const spaceBelow = window.innerHeight - rect.bottom - 12
  const spaceAbove = rect.top - 12
  const openUp = spaceBelow < 240 && spaceAbove > spaceBelow
  panelStyle.value = {
    left: Math.max(8, Math.min(rect.left, window.innerWidth - 268)) + 'px',
    ...(openUp
      ? { bottom: (window.innerHeight - rect.top + 6) + 'px' }
      : { top: (rect.bottom + 6) + 'px' })
  }
}
function onPointerDown(e) {
  if (!openField.value) return
  const panel = document.querySelector('.ts-panel')
  if (panel?.contains(e.target)) return
  if (startEl.value?.contains(e.target) || endEl.value?.contains(e.target)) return
  closePanel()
}
function onReposition() { if (openField.value) updatePanelPos() }
function onKeydown(e) {
  if (e.key === 'Escape' && openField.value) { e.stopPropagation(); closePanel() }
}
onMounted(() => {
  document.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('resize', onReposition)
  window.addEventListener('scroll', onReposition, true)
  document.addEventListener('keydown', onKeydown, true)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPointerDown, true)
  window.removeEventListener('resize', onReposition)
  window.removeEventListener('scroll', onReposition, true)
  document.removeEventListener('keydown', onKeydown, true)
})
</script>

<template>
  <div class="ts-picker">
    <div ref="startEl" class="ts-field" :class="{ open: openField === 'start' }">
      <button type="button" class="ts-seg" :aria-label="startLabel" :aria-expanded="openField === 'start'" @click.stop="toggle('start')">
        {{ pad(h12(parts.start.h)) }}<span class="ts-colon">:</span>{{ pad(parts.start.m) }}
      </button>
      <button type="button" class="ts-seg ts-seg-period" :aria-label="startLabel + ' — AM or PM'" @click.stop="toggle('start')">
        {{ period(parts.start.h) }}
      </button>
    </div>
    <span class="ts-sep" aria-hidden="true">–</span>
    <div ref="endEl" class="ts-field" :class="{ open: openField === 'end' }">
      <button type="button" class="ts-seg" :aria-label="endLabel" :aria-expanded="openField === 'end'" @click.stop="toggle('end')">
        {{ pad(h12(parts.end.h)) }}<span class="ts-colon">:</span>{{ pad(parts.end.m) }}
      </button>
      <button type="button" class="ts-seg ts-seg-period" :aria-label="endLabel + ' — AM or PM'" @click.stop="toggle('end')">
        {{ period(parts.end.h) }}
      </button>
    </div>

    <Teleport to="body">
      <Transition name="ts-pop">
        <div v-if="openField && current" class="ts-panel" :style="panelStyle" role="listbox" :aria-label="openField === 'start' ? startLabel : endLabel" @click.stop>
          <div class="ts-col" aria-label="Hour">
            <button v-for="hOpt in HOUR_OPTIONS" :key="'h' + hOpt" type="button" role="option"
              class="ts-opt" :class="{ selected: h12(current.h) === hOpt }"
              :aria-selected="h12(current.h) === hOpt"
              @click.stop="setPart('h', hOpt)">{{ hOpt }}</button>
          </div>
          <div class="ts-col" aria-label="Minute">
            <button v-for="mOpt in MINUTE_OPTIONS" :key="'m' + mOpt" type="button" role="option"
              class="ts-opt" :class="{ selected: current.m === mOpt }"
              :aria-selected="current.m === mOpt"
              @click.stop="setPart('m', mOpt)">{{ pad(mOpt) }}</button>
          </div>
          <div class="ts-col ts-col-period" aria-label="AM or PM">
            <button v-for="pOpt in PERIOD_OPTIONS" :key="pOpt" type="button" role="option"
              class="ts-opt" :class="{ selected: period(current.h) === pOpt }"
              :aria-selected="period(current.h) === pOpt"
              @click.stop="setPart('p', pOpt)">{{ pOpt }}</button>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style>
/* Fields live inside the teleported task modal; the panel is teleported to
   <body>, so all styling here is global but namespaced under .ts-*. */
.ts-picker { display: flex; align-items: center; gap: 6px; width: 100%; }
.ts-field {
  display: flex;
  flex: 1;
  min-width: 0;
  height: 36px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #ffffff;
  overflow: hidden;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.ts-field.open, .ts-field:focus-within { border-color: #8f82ee; box-shadow: 0 0 0 3px rgba(143, 130, 238, 0.16); }
.ts-seg {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  color: #334155;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 1px;
  font-variant-numeric: tabular-nums;
  padding: 0 4px;
  transition: background 0.15s ease;
}
.ts-seg:hover { background: #f1f5f9; }
.ts-seg-period { flex: 0 0 44px; border-left: 1px solid #e2e8f0; font-weight: 600; font-size: 12px; color: #64748b; }
.ts-colon { opacity: 0.55; margin: 0 1px; }
.ts-sep { color: #94a3b8; font-size: 13px; flex-shrink: 0; }

.ts-panel {
  position: fixed;
  z-index: 400;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  padding: 6px;
  box-shadow: 0 14px 32px rgba(15, 23, 42, 0.14), 0 2px 6px rgba(15, 23, 42, 0.05);
  display: flex;
  gap: 6px;
}
.ts-col {
  display: flex;
  flex-direction: column;
  gap: 2px;
  overflow-y: auto;
  max-height: 216px;
  min-width: 52px;
  scrollbar-width: thin;
  scrollbar-color: #cbd5e1 transparent;
}
.ts-col-period { min-width: 64px; overflow-y: auto; }
.ts-opt {
  border: none;
  background: transparent;
  border-radius: 8px;
  padding: 6px 8px;
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  color: #334155;
  cursor: pointer;
  text-align: center;
  font-variant-numeric: tabular-nums;
  transition: background 0.15s ease, color 0.15s ease;
}
.ts-opt:hover { background: #f1f5f9; }
.ts-opt.selected { background: #eef2ff; color: #4338ca; font-weight: 600; }
.ts-pop-enter-active, .ts-pop-leave-active { transition: opacity 0.15s ease, transform 0.15s ease; }
.ts-pop-enter-from, .ts-pop-leave-to { opacity: 0; transform: scale(0.97) translateY(-4px); }

/* Dark theme: fields sit inside the themed modal overlay; the panel attaches
   to <body> so it keys off html[data-workspace-theme] like other teleports. */
.task-detail-overlay[data-modal-theme="midnight-aurora"] .ts-field { background: var(--tdm-input); border-color: var(--tdm-border); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .ts-field.open,
.task-detail-overlay[data-modal-theme="midnight-aurora"] .ts-field:focus-within { border-color: #8f82ee; }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .ts-seg { color: var(--tdm-text); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .ts-seg:hover { background: var(--tdm-overlay); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .ts-seg-period { border-left-color: var(--tdm-border); color: var(--tdm-text-secondary); }
.task-detail-overlay[data-modal-theme="midnight-aurora"] .ts-sep { color: var(--tdm-text-muted); }
html[data-workspace-theme="midnight-aurora"] .ts-panel {
  background: var(--dm-overlay);
  border-color: rgba(146, 178, 240, 0.24);
  box-shadow: 0 22px 54px rgba(3, 6, 14, 0.78), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  scrollbar-color: #4d5e7e transparent;
}
html[data-workspace-theme="midnight-aurora"] .ts-opt { color: var(--dm-text-secondary); }
html[data-workspace-theme="midnight-aurora"] .ts-opt:hover { background: rgba(125, 166, 240, 0.14); }
html[data-workspace-theme="midnight-aurora"] .ts-opt.selected { background: rgba(125, 166, 240, 0.2); color: var(--dm-text); }
</style>
