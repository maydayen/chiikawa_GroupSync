<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { Check, ChevronDown } from 'lucide-vue-next'

const props = defineProps({
  modelValue: { type: String, default: 'To do' },
  taskTitle: { type: String, default: 'task' }
})

const emit = defineEmits(['update:modelValue', 'change'])

const options = [
  { value: 'To do', label: 'To Do', tone: 'tone-todo', dot: '#f87171' },
  { value: 'In progress', label: 'In Progress', tone: 'tone-progress', dot: '#818cf8' },
  { value: 'Review', label: 'Review', tone: 'tone-review', dot: '#fbbf24' },
  { value: 'Done', label: 'Complete', tone: 'tone-done', dot: '#4ade80' }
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
    <span class="ov-status-main">
      <span class="ov-trigger-dot" :style="{ background: activeOption.dot }" aria-hidden="true"></span>
      <span class="ov-status-label">{{ activeOption.label }}</span>
    </span>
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
  gap: 8px;
  min-width: 108px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid rgba(36, 53, 82, 0.12);
  background: #F1F3F5;
  color: #434E5E;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.3;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  transition: background-color 0.14s ease, border-color 0.14s ease;
}

.ov-status-main {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}

.ov-trigger-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.ov-status-trigger:hover {
  filter: brightness(0.97);
}

.ov-status-trigger:focus-visible {
  outline: 2px solid #637FA6;
  outline-offset: 2px;
}

/* Pill tones match the List view status pills (TaskDistributionPage):
   To Do rose #fff1f2/#be123c · In Progress indigo #eef2ff/#4338ca ·
   Review amber #fffbeb/#b45309 · Complete mint #ecfdf5/#047857 */
.ov-status-trigger.tone-done {
  background: #ecfdf5;
  border-color: rgba(4, 120, 87, 0.22);
  color: #047857;
}

.ov-status-trigger.tone-progress {
  background: #eef2ff;
  border-color: rgba(67, 56, 202, 0.22);
  color: #4338ca;
}

.ov-status-trigger.tone-review {
  background: #fffbeb;
  border-color: rgba(180, 83, 9, 0.24);
  color: #b45309;
}

.ov-status-trigger.tone-todo {
  background: #fff1f2;
  border-color: rgba(190, 18, 60, 0.2);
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
  border-radius: 10px;
  background: #ffffff;
  border: 1px solid #DDE3EC;
  box-shadow: 0 8px 20px rgba(36, 53, 82, 0.1), 0 1px 3px rgba(36, 53, 82, 0.05);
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
  border-radius: 7px;
  background: transparent;
  color: #243552;
  font-size: 12.5px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.ov-status-option:hover,
.ov-status-option:focus-visible {
  background: #F1F3F5;
  outline: none;
}

.ov-status-option.active {
  background: #EDF2F8;
  color: #243552;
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
  color: #637FA6;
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
