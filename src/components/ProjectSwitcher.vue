<script setup>
import { nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { Check, ChevronDown, Plus, Sprout, Trash2 } from 'lucide-vue-next'

const props = defineProps({
  projects: { type: Array, default: () => [] },
  selectedId: { type: String, default: '' },
  activeProject: { type: Object, default: () => ({ name: 'Project', course: '' }) },
  collapsed: { type: Boolean, default: false },
  canDelete: { type: Boolean, default: false },
  showNewProject: { type: Boolean, default: true }
})

const emit = defineEmits(['select', 'new-project', 'delete-project', 'tooltip-enter', 'tooltip-leave'])

const open = ref(false)
const triggerEl = ref(null)
const menuEl = ref(null)

const pos = reactive({ top: 0, left: 0, width: 236 })

function updatePosition() {
  if (!triggerEl.value) return
  const rect = triggerEl.value.getBoundingClientRect()
  const isMobile = window.innerWidth <= 767
  const useSidePopover = props.collapsed && !isMobile

  if (useSidePopover) {
    const width = 248
    const left = Math.min(rect.right + 10, window.innerWidth - width - 12)
    const top = Math.max(12, Math.min(rect.top, window.innerHeight - 280))
    pos.top = Math.round(top)
    pos.left = Math.round(left)
    pos.width = width
  } else {
    const width = Math.min(Math.max(Math.round(rect.width), 228), window.innerWidth - 24)
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))
    const top = Math.min(rect.bottom + 6, window.innerHeight - 220)
    pos.top = Math.round(top)
    pos.left = Math.round(left)
    pos.width = width
  }
}

function getFocusableItems() {
  if (!menuEl.value) return []
  return Array.from(menuEl.value.querySelectorAll('[role="menuitemradio"], [role="menuitem"]'))
}

async function openMenu(focusFirst = false) {
  emit('tooltip-leave')
  updatePosition()
  open.value = true
  await nextTick()
  updatePosition()
  if (focusFirst) {
    const items = getFocusableItems()
    const current = items.find((el) => el.getAttribute('aria-checked') === 'true') || items[0]
    current?.focus()
  }
}

function closeMenu(returnFocus = false) {
  if (!open.value) return
  open.value = false
  if (returnFocus) {
    nextTick(() => triggerEl.value?.focus())
  }
}

function toggleMenu() {
  if (open.value) closeMenu(false)
  else openMenu(false)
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
  const items = getFocusableItems()
  if (!items.length) return
  const index = items.indexOf(document.activeElement)

  if (event.key === 'Escape') {
    event.preventDefault()
    closeMenu(true)
  } else if (event.key === 'ArrowDown') {
    event.preventDefault()
    items[(index + 1 + items.length) % items.length]?.focus()
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    items[(index - 1 + items.length) % items.length]?.focus()
  } else if (event.key === 'Home') {
    event.preventDefault()
    items[0]?.focus()
  } else if (event.key === 'End') {
    event.preventDefault()
    items[items.length - 1]?.focus()
  } else if (event.key === 'Tab') {
    closeMenu(false)
  }
}

function selectProject(id) {
  emit('select', id)
  closeMenu(true)
}

function handleNewProject() {
  closeMenu(false)
  emit('new-project')
}

function handleDeleteProject() {
  closeMenu(false)
  emit('delete-project')
}

function onPointerDown(event) {
  if (!open.value) return
  const inTrigger = triggerEl.value?.contains(event.target)
  const inMenu = menuEl.value?.contains(event.target)
  if (!inTrigger && !inMenu) closeMenu(false)
}

function onWindowChange() {
  if (open.value) updatePosition()
}

function onTriggerHover(event) {
  if (props.collapsed && !open.value) {
    emit('tooltip-enter', event, props.activeProject?.name || 'Switch project')
  }
}

watch(
  () => props.collapsed,
  () => {
    if (open.value) closeMenu(false)
  }
)

onMounted(() => {
  window.addEventListener('pointerdown', onPointerDown)
  window.addEventListener('resize', onWindowChange, { passive: true })
  window.addEventListener('scroll', onWindowChange, { capture: true, passive: true })
})

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onPointerDown)
  window.removeEventListener('resize', onWindowChange)
  window.removeEventListener('scroll', onWindowChange, { capture: true })
})
</script>

<template>
  <div class="project-switcher">
    <button
      ref="triggerEl"
      type="button"
      class="ps-trigger"
      :class="{ open, collapsed }"
      aria-haspopup="menu"
      :aria-expanded="open"
      aria-controls="synkita-project-menu"
      :aria-label="collapsed ? `Switch project: ${activeProject?.name || 'Create a workspace'}` : `Active project ${activeProject?.name || 'No project yet'}. Open project switcher`"
      :title="collapsed && !open ? activeProject?.name || 'No project yet' : undefined"
      @click="toggleMenu"
      @keydown="onTriggerKeydown"
      @mouseenter="onTriggerHover"
      @mouseleave="$emit('tooltip-leave')"
      @focus="onTriggerHover"
      @blur="$emit('tooltip-leave')"
    >
      <span class="ps-icon-badge" aria-hidden="true">
        <Sprout :size="15" :stroke-width="1.9" />
      </span>
      <span v-if="!collapsed" class="ps-copy">
        <strong class="ps-name">{{ activeProject?.name || 'No project yet' }}</strong>
        <small class="ps-meta">{{ activeProject?.name ? (activeProject.course || 'Workspace').split(' · ')[0] + ' · Team space' : 'Create a workspace' }}</small>
      </span>
      <ChevronDown v-if="!collapsed" class="ps-chevron" :class="{ rotated: open }" :size="15" :stroke-width="2" aria-hidden="true" />
    </button>

    <Teleport to="body">
      <Transition name="ps-dropdown">
        <div
          v-if="open"
          id="synkita-project-menu"
          ref="menuEl"
          class="ps-menu"
          role="menu"
          aria-label="Switch project"
          :style="{ top: pos.top + 'px', left: pos.left + 'px', width: pos.width + 'px' }"
          @keydown="onMenuKeydown"
        >
          <div class="ps-menu-heading">Switch project</div>

          <div class="ps-list">
            <div v-if="!projects.length" class="ps-empty">
             <span class="ps-empty-icon" aria-hidden="true"><Sprout :size="15" :stroke-width="1.9" /></span>
             <span class="ps-empty-copy">
               <span class="ps-empty-title">No project yet</span>
               <span class="ps-empty-desc">Create a workspace to get started</span>
             </span>
           </div>
            <button
              v-for="project in projects"
              :key="project.id"
              type="button"
              role="menuitemradio"
              class="ps-item"
              :class="{ active: project.id === selectedId }"
              :aria-checked="project.id === selectedId"
              @click="selectProject(project.id)"
            >
              <span class="ps-item-icon" aria-hidden="true">
                <Sprout :size="14" :stroke-width="1.9" />
              </span>
              <span class="ps-item-copy">
                <span class="ps-item-name">{{ project.name }}</span>
                <small v-if="project.course" class="ps-item-course">{{ project.course.split(' · ')[0] }}</small>
              </span>
              <Check v-if="project.id === selectedId" class="ps-item-check" :size="15" :stroke-width="2.2" aria-hidden="true" />
            </button>
          </div>

          <div v-if="showNewProject || canDelete" class="ps-divider" role="separator"></div>

          <div v-if="showNewProject || canDelete" class="ps-actions">
            <button
              v-if="showNewProject"
              type="button"
              role="menuitem"
              class="ps-action ps-action-new"
              @click="handleNewProject"
            >
              <Plus :size="15" :stroke-width="2" aria-hidden="true" />
              <span>New project</span>
            </button>

            <button
              v-if="canDelete"
              type="button"
              role="menuitem"
              class="ps-action ps-action-delete"
              @click="handleDeleteProject"
            >
              <Trash2 :size="14" :stroke-width="1.8" aria-hidden="true" />
              <span>Delete current project</span>
            </button>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.project-switcher {
  width: 100%;
}

.ps-trigger {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 10px;
  border-radius: 12px;
  border: 1px solid rgba(255, 255, 255, 0.85);
  background: rgba(255, 255, 255, 0.58);
  box-shadow: 0 2px 10px rgba(34, 52, 87, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.7);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  color: #172650;
  text-align: left;
  cursor: pointer;
  transition: background 150ms ease, border-color 150ms ease, box-shadow 150ms ease;
}

.ps-trigger:hover {
  background: rgba(255, 255, 255, 0.8);
  border-color: rgba(255, 255, 255, 0.96);
  box-shadow: 0 4px 14px rgba(34, 52, 87, 0.07);
}

.ps-trigger.open {
  background: rgba(255, 255, 255, 0.9);
  border-color: #c5d4f4;
  box-shadow: 0 4px 16px rgba(34, 52, 87, 0.09);
}

.ps-trigger:focus-visible {
  outline: none;
  border-color: #809be8;
  box-shadow: 0 0 0 3px rgba(96, 125, 224, 0.24);
}

.ps-trigger.collapsed {
  width: 40px;
  height: 40px;
  padding: 0;
  margin: 0 auto;
  justify-content: center;
  gap: 0;
  border-radius: 11px;
}

.ps-icon-badge {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: linear-gradient(145deg, #e4edff, #ebe4ff);
  border: 1px solid rgba(255, 255, 255, 0.9);
  color: #3652ab;
  display: grid;
  place-items: center;
  flex-shrink: 0;
}

.ps-trigger.collapsed .ps-icon-badge {
  width: 28px;
  height: 28px;
}

.ps-copy {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.ps-name {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
  color: #172650;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ps-meta {
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
  color: #5d6e8f;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ps-chevron {
  color: #627397;
  flex-shrink: 0;
  transition: transform 160ms ease, color 150ms ease;
}

.ps-chevron.rotated {
  transform: rotate(180deg);
  color: #223457;
}

@media (max-width: 767px) {
  .ps-trigger.collapsed {
    width: 100%;
    height: auto;
    padding: 8px 10px;
    justify-content: flex-start;
    gap: 9px;
  }
  .ps-trigger,
  .ps-item,
  .ps-action-btn {
    min-height: 44px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ps-trigger,
  .ps-chevron {
    transition: none;
  }
}
</style>

<style>
/* Teleported floating dropdown overlay */
.ps-menu {
  position: fixed;
  z-index: 120;
  padding: 6px;
  border-radius: 14px;
  border: 1px solid #dbe3f4;
  background: rgba(255, 255, 255, 0.98);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  box-shadow: 0 16px 40px rgba(23, 38, 80, 0.14), 0 2px 8px rgba(23, 38, 80, 0.05);
  font-family: 'Plus Jakarta Sans', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  color: #172650;
}

.ps-menu-heading {
  padding: 6px 10px 6px;
  font-size: 10.5px;
  font-weight: 650;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: #7282a2;
}

.ps-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 224px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: #cbd6ec transparent;
}

.ps-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 9px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: #25365e;
  text-align: left;
  cursor: pointer;
  transition: background 130ms ease, color 130ms ease;
}

.ps-item:hover,
.ps-item:focus-visible {
  background: #f2f5fd;
  color: #172650;
  outline: none;
}

.ps-item.active {
  background: #ecf2ff;
  color: #172650;
}

.ps-item-icon {
  width: 24px;
  height: 24px;
  border-radius: 7px;
  background: #eef2fc;
  color: #4a63b3;
  display: grid;
  place-items: center;
  flex-shrink: 0;
}

.ps-item.active .ps-item-icon {
  background: #dce7ff;
  color: #2b4db5;
}

.ps-empty {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(96, 125, 224, 0.07);
  cursor: default;
}

.ps-empty-icon {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: linear-gradient(145deg, #e4edff, #ebe4ff);
  color: #3652ab;
  flex-shrink: 0;
}

.ps-empty-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.ps-empty-title {
  font-size: 12.5px;
  font-weight: 600;
  color: #172650;
  line-height: 1.35;
}

.ps-empty-desc {
  font-size: 11px;
  color: #758087;
  line-height: 1.35;
}

.ps-item-copy {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.ps-item-name {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ps-item.active .ps-item-name {
  font-weight: 600;
}

.ps-item-course {
  font-size: 10.5px;
  color: #7182a1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ps-item-check {
  color: #3558c4;
  flex-shrink: 0;
}

.ps-divider {
  height: 1px;
  margin: 6px 4px;
  background: #e9eff9;
}

.ps-actions {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ps-action {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  font-size: 12.5px;
  font-weight: 550;
  text-align: left;
  cursor: pointer;
  transition: background 130ms ease, color 130ms ease;
}

.ps-action-new {
  color: #2848ad;
}

.ps-action-new:hover,
.ps-action-new:focus-visible {
  background: #eef3ff;
  color: #1a358c;
  outline: none;
}

.ps-action-delete {
  color: #6c7a96;
  font-size: 12px;
  font-weight: 500;
}

.ps-action-delete:hover,
.ps-action-delete:focus-visible {
  background: #fef2f2;
  color: #b43444;
  outline: none;
}

.ps-dropdown-enter-active,
.ps-dropdown-leave-active {
  transition: opacity 150ms ease, transform 150ms cubic-bezier(0.22, 1, 0.36, 1);
  transform-origin: top left;
}

.ps-dropdown-enter-from,
.ps-dropdown-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.985);
}

@media (prefers-reduced-motion: reduce) {
  .ps-dropdown-enter-active,
  .ps-dropdown-leave-active {
    transition: none;
  }
}
</style>
