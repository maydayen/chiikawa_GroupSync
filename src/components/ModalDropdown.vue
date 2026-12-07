<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Icon from './Icon.vue'

/*
 * Teleported, flip-aware dropdown for fields inside scrollable modals.
 * The menu renders in a Teleport (nearest open <dialog>, else <body>) and is
 * positioned fixed against the trigger's viewport rect, so the modal's
 * overflow-y scroll container, footer and stacking contexts can never clip it.
 * Opening direction auto-flips: downward by default, upward when there is
 * insufficient space below. Repositions on scroll/resize while open.
 */
const props = defineProps({
  modelValue: { type: String, default: '' },
  options: { type: Array, required: true }, // [{ value, label, initials, color, meBadge?, icon? }]
  ariaLabel: { type: String, default: '' },
  placeholder: { type: String, default: 'Select...' },
  disabled: { type: Boolean, default: false },
  menuMaxHeight: { type: Number, default: 220 }
})
const emit = defineEmits(['update:modelValue', 'change'])

const open = ref(false)
const triggerEl = ref(null)
const menuEl = ref(null)
const teleportTarget = ref('body')
const pos = ref({ top: 0, left: 0, width: 0, maxHeight: 220, openUp: false })

const selected = computed(() => props.options.find(o => o.value === props.modelValue) || null)

function resolveTeleportTarget() {
  const openDialog = triggerEl.value?.closest?.('dialog[open]')
  teleportTarget.value = openDialog || 'body'
}

function updatePosition() {
  if (!triggerEl.value) return
  const rect = triggerEl.value.getBoundingClientRect()
  const gap = 6
  const spaceBelow = window.innerHeight - rect.bottom - 12
  const spaceAbove = rect.top - 12
  // Flip upward when below-space can't fit a few items but above-space is better
  const openUp = spaceBelow < Math.min(props.menuMaxHeight, 180) && spaceAbove > spaceBelow
  const available = openUp ? spaceAbove : spaceBelow
  const maxHeight = Math.max(120, Math.min(props.menuMaxHeight, available))
  // Match the trigger width at minimum, growing to the widest option so
  // member names never clip; capped to the viewport.
  const widestOption = menuEl.value ? Math.ceil(menuEl.value.scrollWidth + 12) : 0
  const width = Math.max(Math.round(rect.width), Math.min(widestOption, window.innerWidth - 16))
  pos.value = {
    top: openUp ? Math.max(8, rect.top - gap) : rect.bottom + gap,
    // bottom anchor for upward opening keeps the menu glued to the trigger
    bottom: openUp ? window.innerHeight - rect.top + gap : null,
    left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
    width,
    maxHeight,
    openUp
  }
}

function openMenu() {
  if (props.disabled || open.value) return
  resolveTeleportTarget()
  updatePosition()
  open.value = true
  nextTick(() => updatePosition())
}
function closeMenu(returnFocus = false) {
  if (!open.value) return
  open.value = false
  if (returnFocus) nextTick(() => triggerEl.value?.focus())
}
function toggleMenu() { open.value ? closeMenu(true) : openMenu() }

function choose(option) {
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
onMounted(() => {
  document.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('resize', onWindowChange)
  window.addEventListener('scroll', onWindowChange, true)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPointerDown, true)
  window.removeEventListener('resize', onWindowChange)
  window.removeEventListener('scroll', onWindowChange, true)
})
defineExpose({ close: () => closeMenu(false), isOpen: () => open.value })
</script>

<template>
  <div class="modal-dd" :class="{ open }">
    <button
      ref="triggerEl"
      type="button"
      class="modal-dd-trigger"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-label="ariaLabel || undefined"
      :disabled="disabled"
      @click.stop="toggleMenu"
      @keydown="onTriggerKeydown"
    >
      <slot name="trigger" :selected="selected">
        <span v-if="selected" class="modal-dd-value">{{ selected.label }}</span>
        <span v-else class="modal-dd-placeholder">{{ placeholder }}</span>
      </slot>
      <Icon name="ChevronDown" :size="15" class="modal-dd-chevron" />
    </button>

    <Teleport :to="teleportTarget">
      <Transition name="modal-dd-pop">
        <div
          v-if="open"
          ref="menuEl"
          class="modal-dd-menu modal-dd-menu-teleported"
          role="listbox"
          :aria-label="ariaLabel || 'Options'"
          :class="{ 'open-up': pos.openUp }"
          :style="{
            top: pos.openUp ? 'auto' : pos.top + 'px',
            bottom: pos.openUp ? pos.bottom + 'px' : 'auto',
            left: pos.left + 'px',
            width: pos.width + 'px',
            maxHeight: pos.maxHeight + 'px'
          }"
        >
          <button
            v-for="opt in options"
            :key="opt.value"
            type="button"
            role="option"
            class="modal-dd-item"
            :class="{ selected: opt.value === modelValue }"
            :aria-selected="opt.value === modelValue"
            @click.stop="choose(opt)"
          >
            <span class="modal-dd-item-main">
              <span v-if="opt.color && opt.initials" class="modal-dd-avatar" :style="{ background: opt.color }">{{ opt.initials }}</span>
              <Icon v-else-if="opt.icon" :name="opt.icon" :size="14" class="modal-dd-option-icon" />
              <span class="modal-dd-item-label">{{ opt.label }}</span>
              <em v-if="opt.meBadge" class="modal-dd-me-badge">(Me)</em>
            </span>
            <Icon v-if="opt.value === modelValue" name="Check" :size="14" class="modal-dd-check" />
          </button>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style>
/* Teleported menu: fixed positioning + full self-contained styling (the menu
   leaves the parent's scoped-style scope once teleported to <body>/<dialog>,
   so trigger/menu/item look-and-feel lives here rather than in the page). */
.modal-dd-menu-teleported {
  position: fixed;
  z-index: 400;
  transform-origin: top left;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  padding: 5px;
  box-shadow: 0 14px 32px rgba(15, 23, 42, 0.14), 0 2px 6px rgba(15, 23, 42, 0.05);
  overflow-y: auto;
  display: grid;
  gap: 2px;
  scrollbar-width: thin;
  scrollbar-color: #cbd5e1 transparent;
}
.modal-dd-menu-teleported.open-up {
  transform-origin: bottom left;
}
.modal-dd-menu-teleported .modal-dd-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border: none;
  background: transparent;
  border-radius: 8px;
  font-size: 13.5px;
  font-weight: 500;
  color: #334155;
  text-transform: none;
  letter-spacing: normal;
  cursor: pointer;
  text-align: left;
  transition: background 0.15s ease, color 0.15s ease;
}
.modal-dd-menu-teleported .modal-dd-item:hover {
  background: #f1f5f9;
}
.modal-dd-menu-teleported .modal-dd-item.selected {
  background: #eef2ff;
  color: #4338ca;
  font-weight: 600;
}
.modal-dd-menu-teleported .modal-dd-item-main {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.modal-dd-menu-teleported .modal-dd-item-label {
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.modal-dd-menu-teleported .modal-dd-avatar {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  display: inline-grid;
  place-items: center;
  color: #fff;
  font-size: 10px;
  font-weight: 600;
  flex-shrink: 0;
}
.modal-dd-menu-teleported .modal-dd-option-icon {
  color: #64748b;
  flex-shrink: 0;
}
.modal-dd-menu-teleported .modal-dd-check {
  color: #4338ca;
  flex-shrink: 0;
}
.modal-dd-menu-teleported .modal-dd-me-badge {
  font-style: normal;
  font-size: 11px;
  color: #8795a3;
  font-weight: 500;
  flex-shrink: 0;
}
.modal-dd-menu-teleported .modal-dd-pop-enter-active,
.modal-dd-menu-teleported .modal-dd-pop-leave-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}
.modal-dd-pop-enter-active,
.modal-dd-pop-leave-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}
.modal-dd-pop-enter-from,
.modal-dd-pop-leave-to {
  opacity: 0;
  transform: scale(0.97) translateY(-4px);
}
.modal-dd-menu-teleported.open-up.modal-dd-pop-enter-from,
.modal-dd-menu-teleported.open-up.modal-dd-pop-leave-to {
  transform: scale(0.97) translateY(4px);
}

/* Dark + special-edition themes: teleported overlays attach to <body>, so
   tokens come from html[data-workspace-theme] (set by App.vue on workspace
   routes) — mirroring .as-menu handling in themes.css. */
html[data-workspace-theme="midnight-aurora"] .modal-dd-menu-teleported {
  background: var(--dm-overlay);
  border-color: rgba(146, 178, 240, 0.24);
  box-shadow: 0 22px 54px rgba(3, 6, 14, 0.78), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  scrollbar-color: #4d5e7e transparent;
}
html[data-workspace-theme="midnight-aurora"] .modal-dd-menu-teleported .modal-dd-item {
  color: var(--dm-text-secondary);
}
html[data-workspace-theme="midnight-aurora"] .modal-dd-menu-teleported .modal-dd-item:hover {
  background: rgba(125, 166, 240, 0.14);
}
html[data-workspace-theme="midnight-aurora"] .modal-dd-menu-teleported .modal-dd-item.selected {
  background: rgba(125, 166, 240, 0.2);
  color: var(--dm-text);
}
html[data-workspace-theme="midnight-aurora"] .modal-dd-menu-teleported .modal-dd-item-label {
  color: var(--dm-text-secondary);
}
html[data-workspace-theme="midnight-aurora"] .modal-dd-menu-teleported .modal-dd-item.selected .modal-dd-item-label {
  color: var(--dm-text);
}
html[data-workspace-theme="midnight-aurora"] .modal-dd-menu-teleported .modal-dd-check {
  color: var(--dm-accent-text);
}
html[data-workspace-theme="midnight-aurora"] .modal-dd-menu-teleported .modal-dd-placeholder {
  color: var(--dm-text-muted);
}
html[data-workspace-theme="midnight-aurora"] .modal-dd-menu-teleported .modal-dd-me-badge {
  color: var(--dm-text-muted);
}
</style>
