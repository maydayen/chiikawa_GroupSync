<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { Check, ChevronDown } from 'lucide-vue-next'

const props = defineProps({
  modelValue: { type: String, default: 'To do' },
  taskTitle: { type: String, default: 'task' }
})

const emit = defineEmits(['update:modelValue', 'change'])

const options = [
  { value: 'To do', label: 'To Do', tone: 'tone-todo', dot: '#e9969a' },
  { value: 'In progress', label: 'In Progress', tone: 'tone-progress', dot: '#8fa3e8' },
  { value: 'Review', label: 'Review', tone: 'tone-review', dot: '#e6bc63' },
  { value: 'Done', label: 'Complete', tone: 'tone-done', dot: '#7fc9a1' }
]

const open = ref(false)
const triggerEl = ref(null)
const menuEl = ref(null)
const pos = reactive({ top: 0, left: 0 })

const activeOption = computed(
  () => options.find((opt) => opt.value === props.modelValue) || options[0]
)

function updatePosition() {
  if (!triggerEl.value) return
  const rect = triggerEl.value.getBoundingClientRect()
  const menuW = 152
  const menuH = 156
  const left = Math.max(8, Math.min(rect.right - menuW, window.innerWidth - menuW - 8))
  const fitsBelow = rect.bottom + 6 + menuH <= window.innerHeight - 8
  const top = fitsBelow ? rect.bottom + 6 : Math.max(8, rect.top - menuH - 6)
  pos.top = Math.round(top)
  pos.left = Math.round(left)
}

function focusItems() {
  if (!menuEl.value) return []
  return Array.from(menuEl.value.querySelectorAll('[role="menuitemradio"]'))
}

async function openMenu(focusCurrent = false) {
  updatePosition()
  open.value = true
  await nextTick()
  updatePosition()
  if (focusCurrent) {
    const items = focusItems()
    const current = items.find((el) => el.getAttribute('aria-checked') === 'true') || items[0]
    current?.focus()
  }
}

function closeMenu(returnFocus = false) {
  if (!open.value) return
  open.value = false
  if (returnFocus) nextTick(() => triggerEl.value?.focus())
}

function toggleMenu() {
  if (open.value) closeMenu(false)
  else openMenu(false)
}

function choose(value) {
  if (value !== props.modelValue) {
    emit('update:modelValue', value)
    emit('change', value)
  }
  closeMenu(true)
}

function onTriggerKeydown(event) {
  if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    if (!open.value) openMenu(true)
    else closeMenu(true)
  } else if (event.key === 'Escape' && open.value) {
    event.preventDefault()
    closeMenu(true)
  }
}

function onMenuKeydown(event) {
  const items = focusItems()
  if (!items.length) return
  const idx = items.indexOf(document.activeElement)
  if (event.key === 'Escape') {
    event.preventDefault()
    closeMenu(true)
  } else if (event.key === 'ArrowDown') {
    event.preventDefault()
    items[(idx + 1 + items.length) % items.length]?.focus()
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    items[(idx - 1 + items.length) % items.length]?.focus()
  } else if (event.key === 'Tab') {
    closeMenu(false)
  }
}

function onPointerDown(event) {
  if (!open.value) return
  if (!triggerEl.value?.contains(event.target) && !menuEl.value?.contains(event.target)) {
    closeMenu(false)
  }
}

function onViewportChange() {
  if (open.value) updatePosition()
}

onMounted(() => {
  window.addEventListener('pointerdown', onPointerDown)
  window.addEventListener('resize', onViewportChange, { passive: true })
  window.addEventListener('scroll', onViewportChange, { capture: true, passive: true })
})

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onPointerDown)
  window.removeEventListener('resize', onViewportChange)
  window.removeEventListener('scroll', onViewportChange, { capture: true })
})
</script>

<template>
  <button
    ref="triggerEl"
    type="button"
    class="ov-status-trigger"
    :class="[activeOption.tone, { open }]"
    aria-haspopup="menu"
    :aria-expanded="open"
    :aria-label="`Status for ${taskTitle}: ${activeOption.label}`"
    @click.stop="toggleMenu"
    @keydown="onTriggerKeydown"
  >
    <span class="ov-status-label">{{ activeOption.label }}</span>
    <ChevronDown class="ov-status-caret" :class="{ rotated: open }" :size="12" :stroke-width="2.1" aria-hidden="true" />
  </button>

  <Teleport to="body">
    <Transition name="ov-menu-fade">
      <div
        v-if="open"
        ref="menuEl"
        class="ov-status-menu"
        role="menu"
        :aria-label="`Change status for ${taskTitle}`"
        :style="{ top: pos.top + 'px', left: pos.left + 'px' }"
        @keydown="onMenuKeydown"
      >
        <button
          v-for="opt in options"
          :key="opt.value"
          type="button"
          role="menuitemradio"
          class="ov-status-option"
          :class="{ active: opt.value === modelValue }"
          :aria-checked="opt.value === modelValue"
          @click="choose(opt.value)"
        >
          <span class="ov-opt-dot" :style="{ background: opt.dot }" aria-hidden="true"></span>
          <span class="ov-opt-text">{{ opt.label }}</span>
          <Check v-if="opt.value === modelValue" class="ov-opt-check" :size="13" :stroke-width="2.4" aria-hidden="true" />
        </button>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.ov-status-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 98px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.36);
  background: #f1f5f9;
  color: #475569;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.3;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  transition: filter 0.14s ease, box-shadow 0.14s ease;
}

.ov-status-trigger:hover {
  filter: brightness(0.97);
  box-shadow: 0 2px 6px rgba(23, 38, 80, 0.08);
}

.ov-status-trigger.tone-done {
  background: #ecfdf5;
  border-color: #a7f3d0;
  color: #047857;
}

.ov-status-trigger.tone-progress {
  background: #eef2ff;
  border-color: #c7d2fe;
  color: #4338ca;
}

.ov-status-trigger.tone-review {
  background: #fffbeb;
  border-color: #fde68a;
  color: #b45309;
}

.ov-status-trigger.tone-todo {
  background: #fff1f2;
  border-color: #fecdd3;
  color: #be123c;
}

.ov-status-caret {
  opacity: 0.78;
  transition: transform 0.15s ease;
  flex-shrink: 0;
}

.ov-status-caret.rotated {
  transform: rotate(180deg);
}
</style>

<style>
.ov-status-menu {
  position: fixed;
  z-index: 120;
  width: 152px;
  padding: 5px;
  border-radius: 12px;
  background: #ffffff;
  border: 1px solid #dce4f2;
  box-shadow: 0 12px 30px rgba(23, 38, 80, 0.14), 0 2px 6px rgba(23, 38, 80, 0.06);
  display: grid;
  gap: 2px;
}

.ov-status-option {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 9px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #1e293b;
  font-size: 12.5px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  transition: background 0.12s ease;
}

.ov-status-option:hover,
.ov-status-option:focus-visible {
  background: #f1f5fc;
  outline: none;
}

.ov-status-option.active {
  background: #eef2ff;
  color: #1d2e5f;
  font-weight: 650;
}

.ov-opt-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.ov-opt-text {
  flex: 1;
}

.ov-opt-check {
  color: #3858c8;
  flex-shrink: 0;
}

.ov-menu-fade-enter-active,
.ov-menu-fade-leave-active {
  transition: opacity 0.12s ease, transform 0.12s ease;
}

.ov-menu-fade-enter-from,
.ov-menu-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
