<script setup>
import { computed, onBeforeUnmount, watch } from 'vue'
import Icon from '../../components/Icon.vue'
import AvailabilityPanels from './AvailabilityPanels.vue'

const props = defineProps({
  open: { type: String, default: null },
  selected: { type: String, required: true }
})
const emit = defineEmits(['close', 'open'])
const titles = {
  availability: { eyebrow: 'WHEN ARE YOU FREE?', title: 'My availability' },
  timetable: { eyebrow: 'AI TIMETABLE IMPORT', title: 'Import timetable (OCR)' },
  meetings: { eyebrow: 'COORDINATE YOUR TEAM', title: 'Propose meeting' }
}
const heading = computed(() => titles[props.open] || { eyebrow: '', title: '' })

// Map modal tab to the panel section it should show.
const sectionFor = { availability: 'availability', timetable: 'timetable', meetings: 'meetings' }
const section = computed(() => sectionFor[props.open] || 'all')
const tabs = [
  { id: 'availability', label: 'My hours', icon: 'Clock' },
  { id: 'timetable', label: 'Import Timetable (OCR)', icon: 'Upload' }
]

function onKeydown(e) {
  if (e.key === 'Escape' && props.open) emit('close')
}
watch(() => props.open, (value) => {
  if (value) window.addEventListener('keydown', onKeydown)
  else window.removeEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>
<template>
  <Teleport to="body">
    <Transition name="modal">
      <div v-if="open" class="modal-root" @keydown.esc="emit('close')">
        <div class="modal-scrim" @click="emit('close')"></div>
        <aside class="modal-panel" role="dialog" aria-modal="true" :aria-label="heading.title">
          <header class="drawer-header">
            <div>
              <p class="eyebrow">{{ heading.eyebrow }}</p>
              <h2>{{ heading.title }}</h2>
            </div>
            <button type="button" class="icon-button drawer-close" aria-label="Close panel" @click="emit('close')"><Icon name="X" /></button>
          </header>
          <div v-if="props.open==='availability' || props.open==='timetable'" class="drawer-tabs" role="tablist" aria-label="Availability tools">
            <button v-for="tab in tabs" :key="tab.id" type="button" role="tab" :aria-selected="props.open===tab.id" :class="{active:props.open===tab.id}" @click="emit('open',tab.id)"><Icon :name="tab.icon" :size="14"/>{{ tab.label }}</button>
          </div>
          <div class="drawer-body">
            <AvailabilityPanels :selected="selected" :section="section" @availability-changed="emit('availability-changed')" />
          </div>
        </aside>
      </div>
    </Transition>
  </Teleport>
</template>
<style>
.modal-root{position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;padding:20px}
.modal-scrim{position:absolute;inset:0;background:#1c2e3f55;backdrop-filter:blur(2px)}
.modal-panel{position:relative;width:min(640px,100vw);max-height:calc(100dvh - 40px);background:#fff;border-radius:20px;box-shadow:0 24px 70px #1c2e3f3d;display:flex;flex-direction:column;overflow:hidden}
.drawer-header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:24px 26px 18px;border-bottom:1px solid #edf0f1;position:relative;z-index:2}
.drawer-header h2{font-size:19px;font-weight:650;letter-spacing:-.4px;margin:4px 0 0;color:#111827}
.drawer-header .eyebrow{margin-bottom:4px}
.drawer-body{flex:1;overflow-y:auto;padding:20px 26px 30px}
.drawer-body .avail-panels{border-top:0;margin-top:0;padding-top:0}
.drawer-body .avail-panel{padding-bottom:20px;border-bottom:1px solid #f1f4f6;margin-bottom:16px}
.drawer-body .avail-panel:last-child{border-bottom:0}
.modal-enter-active,.modal-leave-active{transition:opacity .18s ease}
.modal-enter-active .modal-panel,.modal-leave-active .modal-panel{transition:transform .2s cubic-bezier(.32,.72,.35,1)}
.modal-enter-from,.modal-leave-to{opacity:0}
.modal-enter-from .modal-panel,.modal-leave-to .modal-panel{transform:scale(.96) translateY(8px)}
.drawer-tabs{display:flex;gap:4px;padding:14px 26px 0;border-bottom:1px solid #edf0f1;background:#fbfcfd}
.drawer-tabs button{display:inline-flex;align-items:center;gap:6px;border:0;background:transparent;border-radius:8px 8px 0 0;padding:9px 14px;font-size:.75rem;font-weight:600;color:#6b7280;cursor:pointer;border-bottom:2px solid transparent;transition:color .15s ease,border-color .15s ease}
.drawer-tabs button:hover{color:#111827}
.drawer-tabs button.active{color:#111827;border-bottom-color:#283b47;background:#fff}
@media (max-width: 640px) {
  .modal-root { padding: 10px; }
  .modal-panel { max-height: calc(100dvh - 20px); border-radius: 16px; }
  .drawer-header { padding: 16px 16px 14px; }
  .drawer-tabs { padding: 10px 14px 0; flex-wrap: wrap; }
  .drawer-tabs button { min-height: 40px; }
  .drawer-body { padding: 16px; }
}
</style>
