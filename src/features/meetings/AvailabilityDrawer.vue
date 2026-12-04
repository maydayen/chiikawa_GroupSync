<script setup>
import { computed, onBeforeUnmount, watch } from 'vue'
import Icon from '../../components/Icon.vue'
import AvailabilityPanels from './AvailabilityPanels.vue'

const props = defineProps({
  open: { type: String, default: null },
  selected: { type: String, required: true }
})
const emit = defineEmits(['close'])

const titles = {
  availability: { eyebrow: 'WHEN ARE YOU FREE?', title: 'Set availability' },
  timetable: { eyebrow: 'AI TIMETABLE IMPORT', title: 'Import timetable (OCR)' },
  meetings: { eyebrow: 'COORDINATE YOUR TEAM', title: 'Propose meeting' }
}
const heading = computed(() => titles[props.open] || { eyebrow: '', title: '' })

// Map drawer tab to the panel section it should show.
const sectionFor = { availability: 'availability', timetable: 'timetable', meetings: 'meetings' }
const section = computed(() => sectionFor[props.open] || 'all')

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
    <Transition name="drawer">
      <div v-if="open" class="drawer-root" @keydown.esc="emit('close')">
        <div class="drawer-scrim" @click="emit('close')"></div>
        <aside class="drawer-panel" role="dialog" aria-modal="true" :aria-label="heading.title">
          <header class="drawer-header">
            <div>
              <p class="eyebrow">{{ heading.eyebrow }}</p>
              <h2>{{ heading.title }}</h2>
            </div>
            <button type="button" class="icon-button drawer-close" aria-label="Close panel" @click="emit('close')"><Icon name="X" /></button>
          </header>
          <div class="drawer-body">
            <AvailabilityPanels :selected="selected" :section="section" />
          </div>
        </aside>
      </div>
    </Transition>
  </Teleport>
</template>
<style>
.drawer-root{position:fixed;inset:0;z-index:80}
.drawer-scrim{position:absolute;inset:0;background:#1c2e3f55;backdrop-filter:blur(2px)}
.drawer-panel{position:absolute;top:0;right:0;bottom:0;width:min(480px,100vw);background:#fff;box-shadow:-18px 0 60px #1c2e3f2b;display:flex;flex-direction:column;overflow:hidden}
.drawer-header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:24px 26px 18px;border-bottom:1px solid #edf0f1;position:relative;z-index:2}
.drawer-header h2{font-size:19px;font-weight:650;letter-spacing:-.4px;margin:4px 0 0;color:#111827}
.drawer-header .eyebrow{margin-bottom:4px}
.drawer-body{flex:1;overflow-y:auto;padding:20px 26px 30px}
.drawer-body .avail-panels{border-top:0;margin-top:0;padding-top:0}
.drawer-body .avail-panel{padding-bottom:20px;border-bottom:1px solid #f1f4f6;margin-bottom:16px}
.drawer-body .avail-panel:last-child{border-bottom:0}
.drawer-enter-active,.drawer-leave-active{transition:opacity .2s ease}
.drawer-enter-active .drawer-panel,.drawer-leave-active .drawer-panel{transition:transform .25s cubic-bezier(.32,.72,.35,1)}
.drawer-enter-from,.drawer-leave-to{opacity:0}
.drawer-enter-from .drawer-panel,.drawer-leave-to .drawer-panel{transform:translateX(30px)}
</style>
