<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Check, ChevronDown } from 'lucide-vue-next'

const props = defineProps({
  modelValue: { type: [String, Number], default: '' },
  options: { type: Array, required: true }, // [{ value, label }] or primitives
  label: { type: String, default: '' },
  ariaLabel: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
  compact: { type: Boolean, default: false },
  fullWidth: { type: Boolean, default: false }
})
const emit = defineEmits(['update:modelValue', 'change'])

const normalized = computed(() =>
  props.options.map(o => typeof o === 'object' ? o : { value: o, label: String(o) })
)
const selectedLabel = computed(() =>
  normalized.value.find(o => o.value === props.modelValue)?.label ?? String(props.modelValue ?? '')
)

const open = ref(false)
const triggerEl = ref(null)
const menuEl = ref(null)
const teleportTarget = ref('body')
const pos = ref({ top: 0, left: 0, width: 0, maxHeight: 260 })
const highlighted = ref(-1)

function resolveTeleportTarget() {
  const openDialog = triggerEl.value?.closest?.('dialog[open]')
  teleportTarget.value = openDialog || 'body'
}

function updatePosition() {
  if (!triggerEl.value) return
  const rect = triggerEl.value.getBoundingClientRect()
  const width = Math.min(Math.max(Math.round(rect.width), 148), window.innerWidth - 16)
  const spaceBelow = window.innerHeight - rect.bottom - 12
  const spaceAbove = rect.top - 12
  const openUp = spaceBelow < 200 && spaceAbove > spaceBelow
  const available = openUp ? spaceAbove : spaceBelow
  const maxHeight = Math.max(120, Math.min(280, available))
  const menuHeight = menuEl.value ? Math.min(menuEl.value.scrollHeight + 12, maxHeight) : Math.min(normalized.value.length * 36 + 14, maxHeight)
  pos.value = {
    top: openUp
      ? Math.max(8, rect.top - menuHeight - 6)
      : Math.min(rect.bottom + 5, Math.max(8, window.innerHeight - menuHeight - 8)),
    left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
    width,
    maxHeight
  }
}

function openMenu() {
  if (props.disabled || open.value) return
  resolveTeleportTarget()
  updatePosition()
  open.value = true
  highlighted.value = normalized.value.findIndex(o => o.value === props.modelValue)
  nextTick(() => {
    updatePosition()
    focusHighlighted()
  })
}
function closeMenu(returnFocus = false) {
  if (!open.value) return
  open.value = false
  highlighted.value = -1
  if (returnFocus) nextTick(() => triggerEl.value?.focus())
}
function toggleMenu() { open.value ? closeMenu(true) : openMenu() }

function focusHighlighted() {
  const items = menuEl.value?.querySelectorAll('[role="option"]')
  items?.[Math.max(0, highlighted.value)]?.focus()
}
function onMenuKeydown(event) {
  const items = menuEl.value?.querySelectorAll('[role="option"]') || []
  if (!items.length) return
  const index = Array.from(items).indexOf(document.activeElement)
  if (event.key === 'Escape') { event.preventDefault(); closeMenu(true) }
  else if (event.key === 'ArrowDown') { event.preventDefault(); highlighted.value = (highlighted.value + 1) % items.length; items[highlighted.value]?.focus() }
  else if (event.key === 'ArrowUp') { event.preventDefault(); highlighted.value = (highlighted.value - 1 + items.length) % items.length; items[highlighted.value]?.focus() }
  else if (event.key === 'Home') { event.preventDefault(); highlighted.value = 0; items[0]?.focus() }
  else if (event.key === 'End') { event.preventDefault(); highlighted.value = items.length - 1; items[items.length - 1]?.focus() }
  else if ((event.key === 'Enter' || event.key === ' ') && index > -1) { event.preventDefault(); choose(normalized.value[index]) }
  else if (event.key === 'Tab') { closeMenu(false) }
}
function choose(option) {
  if (option.value === props.modelValue) { closeMenu(true); return }
  emit('update:modelValue', option.value)
  emit('change', option.value)
  closeMenu(true)
}
function onPointerDown(event) {
  if (!open.value) return
  if (!triggerEl.value?.contains(event.target) && !menuEl.value?.contains(event.target)) closeMenu(false)
}
function onWindowChange() { if (open.value) updatePosition() }
function onTriggerKeydown(event) {
  if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    if (!open.value) openMenu()
  } else if (event.key === 'Escape' && open.value) {
    event.preventDefault()
    closeMenu(true)
  }
}
watch(() => props.disabled, v => { if (v) closeMenu(false) })
onMounted(() => { document.addEventListener('pointerdown', onPointerDown, true); window.addEventListener('resize', onWindowChange); window.addEventListener('scroll', onWindowChange, true) })
onBeforeUnmount(() => { document.removeEventListener('pointerdown', onPointerDown, true); window.removeEventListener('resize', onWindowChange); window.removeEventListener('scroll', onWindowChange, true) })
</script>

<template>
  <div class="app-select" :class="{ compact, fullWidth, open, disabled }">
    <button
      ref="triggerEl"
      type="button"
      class="as-trigger"
      :class="{ open, compact }"
      :disabled="disabled"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-label="ariaLabel || label || undefined"
      @click="toggleMenu"
      @keydown="onTriggerKeydown"
    >
      <span class="as-value">{{ selectedLabel }}</span>
      <ChevronDown class="as-chevron" :class="{ rotated: open }" :size="14" :stroke-width="2" aria-hidden="true" />
    </button>

    <Teleport :to="teleportTarget">
      <Transition name="as-menu">
        <div
          v-if="open"
          ref="menuEl"
          class="as-menu"
          :class="{ compact }"
          role="listbox"
          :aria-label="ariaLabel || label || 'Options'"
          :style="{ top: pos.top + 'px', left: pos.left + 'px', width: pos.width + 'px', maxHeight: pos.maxHeight + 'px' }"
          tabindex="-1"
          @keydown="onMenuKeydown"
        >
          <button
            v-for="(option, index) in normalized"
            :key="option.value"
            type="button"
            role="option"
            class="as-option"
            :class="{ selected: option.value === modelValue, highlighted: index === highlighted }"
            :aria-selected="option.value === modelValue"
            :tabindex="-1"
            @click="choose(option)"
            @mousemove="highlighted = index"
          >
            <span class="as-option-label">{{ option.label }}</span>
            <Check v-if="option.value === modelValue" class="as-option-check" :size="14" :stroke-width="2.2" aria-hidden="true" />
          </button>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style>
.app-select {
  position: relative;
  display: inline-block;
  font-family: inherit;
}
.app-select.fullWidth {
  display: block;
  width: 100%;
}
.app-select.fullWidth .as-trigger {
  width: 100%;
}
.as-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-height: 36px;
  padding: 7px 11px;
  border: 1px solid var(--theme-border, #d9dff0);
  border-radius: 10px;
  background: var(--theme-surface-card, #fff);
  color: var(--theme-ink, #172650);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.25;
  cursor: pointer;
  text-align: left;
  transition: border-color 150ms ease, box-shadow 150ms ease, background 150ms ease;
}
.as-trigger:hover:not(:disabled) {
  border-color: var(--theme-border-strong, #b9c4ec);
}
.as-trigger.open {
  border-color: var(--theme-accent, #8f82ee);
  box-shadow: 0 0 0 3px var(--theme-focus-ring, rgba(143, 130, 238, 0.16));
}
.as-trigger:focus-visible {
  outline: none;
  border-color: var(--theme-accent, #8f82ee);
  box-shadow: 0 0 0 3px var(--theme-focus-ring, rgba(143, 130, 238, 0.2));
}
.as-trigger:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.as-trigger.compact {
  min-height: 32px;
  padding: 5px 10px;
  font-size: 12.5px;
  border-radius: 9px;
}
.as-value {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.as-chevron {
  flex-shrink: 0;
  color: #6a76a0;
  transition: transform 150ms cubic-bezier(0.22, 1, 0.36, 1);
}
.as-chevron.rotated {
  transform: rotate(180deg);
}
.as-menu {
  position: fixed;
  z-index: 160;
  overflow-y: auto;
  overscroll-behavior: contain;
  background: #fff;
  border: 1px solid #e3e7f5;
  border-radius: 12px;
  box-shadow: 0 12px 36px rgba(43, 61, 116, 0.16), 0 2px 8px rgba(43, 61, 116, 0.08);
  padding: 6px;
  scrollbar-width: thin;
  scrollbar-color: #c5cdea transparent;
}
.as-menu-enter-active,
.as-menu-leave-active {
  transition: opacity 140ms cubic-bezier(0.22, 1, 0.36, 1), transform 140ms cubic-bezier(0.22, 1, 0.36, 1);
}
.as-menu-enter-from,
.as-menu-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.985);
}
.as-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #2c3a74;
  font: inherit;
  font-size: 13.5px;
  font-weight: 500;
  line-height: 1.35;
  text-align: left;
  cursor: pointer;
}
.as-option.highlighted {
  background: #eef1fc;
}
.as-option.selected {
  color: #3d52ab;
  font-weight: 600;
  background: #e9edfb;
}
.as-option.selected.highlighted {
  background: #e2e8fa;
}
.as-option-check {
  flex-shrink: 0;
  color: #5462c8;
}
.as-menu.compact .as-option {
  padding: 6px 9px;
  font-size: 12.5px;
}
@media (max-width: 767px), (pointer: coarse) {
  .as-trigger:not(.compact) {
    min-height: 42px;
  }
  .as-option {
    min-height: 40px;
    padding: 9px 11px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .as-menu-enter-active,
  .as-menu-leave-active,
  .as-chevron {
    transition: none !important;
  }
}
</style>
