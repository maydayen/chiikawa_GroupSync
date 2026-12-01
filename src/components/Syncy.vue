<template>
  <button type="button" class="otter-button" :aria-label="`Syncy: ${status}. Activate to replay reaction`" @click="react">
  <svg class="sync-otter" :class="[`mood-${status}`, { moving: animated }]" :style="{ '--pebble': palette[status] || palette.normal }" viewBox="-12 -20 304 350" aria-hidden="true">
    <g :key="revision" class="floating">
      <g class="tail" stroke="#19274E" stroke-width="5" stroke-linejoin="round">
        <path d="M170 271 Q224 263 231 221 Q238 199 251 213 Q272 238 252 273 Q229 302 175 293Z" fill="#46588F"/>
        <path d="M213 267 Q240 255 255 228 Q259 244 251 258 Q236 275 211 278Z" fill="#273867" stroke="none"/>
      </g>
      <path d="M91 164 Q65 195 65 249 Q65 302 140 302 Q215 302 215 249 Q215 195 189 164Z" fill="#35477F" stroke="#19274E" stroke-width="6"/>
      <ellipse cx="140" cy="242" rx="52" ry="49" fill="#F8F3EA"/>
      <g class="head">
        <path d="M51 65 Q37 54 24 65 Q8 82 31 99 Q20 125 28 150 Q40 185 140 185 Q240 185 252 150 Q260 125 249 99 Q272 82 256 65 Q243 54 229 65 Q198 17 140 17 Q82 17 51 65Z" fill="#33457F" stroke="#19274E" stroke-width="6" stroke-linejoin="round"/>
        <path d="M141 20 Q199 22 229 68 Q244 61 253 68 Q266 81 245 94Z" fill="#5367A1"/>
        <path d="M29 123 Q53 114 80 128 Q104 140 121 123 Q140 103 159 123 Q176 140 200 128 Q227 114 251 123 Q257 156 229 170 Q200 184 140 182 Q80 184 51 170 Q23 156 29 123Z" fill="#F8F3EA"/>
        <g class="brows" stroke="#F8F3EA" stroke-width="7" stroke-linecap="round">
          <path v-if="status === 'urgent'" d="M80 68 L103 84 M177 84 L200 68"/>
          <path v-else-if="status === 'warning'" d="M80 83 Q92 83 103 69 M177 69 Q188 83 200 83"/>
          <path v-else-if="status === 'thinking'" d="M85 76 L100 82 M182 72 H195"/>
          <path v-else d="M85 80 H98 M182 80 H195"/>
        </g>
        <g v-if="status === 'success'" fill="none" stroke="#F8F3EA" stroke-width="5" stroke-linecap="round"><path d="M85 108 Q92 96 99 108 M181 108 Q188 96 195 108"/></g>
        <g v-else-if="status === 'resting'" fill="none" stroke="#F8F3EA" stroke-width="4" stroke-linecap="round"><path d="M85 105 Q92 112 99 105 M181 105 Q188 112 195 105"/></g>
        <g v-else class="eyes" fill="#F8F3EA"><ellipse cx="92" cy="105" rx="7" ry="11"/><ellipse cx="188" cy="105" rx="7" ry="11"/></g>
        <path d="M126 132 Q140 126 154 132 Q158 137 146 147 Q140 152 134 147 Q122 137 126 132Z" fill="#19274E"/>
        <g fill="none" stroke="#19274E" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M48 145 L66 140 M54 157 L70 149 M232 145 L214 140 M226 157 L210 149"/>
          <path v-if="status === 'warning'" d="M113 166 Q140 144 167 166"/>
          <path v-else-if="status === 'urgent'" d="M112 167 Q140 139 168 167" stroke-width="7"/>
          <path v-else-if="status === 'success'" d="M114 152 Q140 188 166 152 Q140 163 114 152Z" fill="#19274E"/>
          <path v-else-if="status === 'thinking' || status === 'resting'" d="M133 160 H147"/>
          <path v-else d="M103 153 Q112 174 140 158 Q168 174 177 153"/>
        </g>
        <path v-if="status === 'warning'" d="M222 83 Q212 100 212 105 A10 10 0 0 0 232 105 Q232 100 222 83Z" fill="#69D9FF" stroke="#19274E" stroke-width="2"/>
      </g>
      <g class="pebble">
        <path d="M127 179 Q140 177 153 179 Q159 180 165 188 L183 211 Q190 221 183 231 L161 257 Q156 263 147 263 H133 Q124 263 119 257 L97 231 Q90 221 97 211 L115 188 Q121 180 127 179Z" fill="var(--pebble)" stroke="#19274E" stroke-width="5" stroke-linejoin="round"/>
        <g v-if="status === 'warning' || status === 'urgent'" fill="#FFFFFF"><rect x="134" y="195" width="12" height="31" rx="6"/><circle cx="140" cy="239" r="6"/></g>
        <path v-else-if="status === 'success'" d="M121 221 L135 234 L159 207" stroke="white" stroke-width="7" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
        <g v-else class="sync-mark" fill="none" stroke="#FFFFFF" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M121 215 A21 21 0 0 1 158 209 L161 214 M161 202 V214 H149 M159 227 A21 21 0 0 1 122 233 L119 228 M119 240 V228 H131"/>
        </g>
      </g>
      <g class="paw left-paw"><ellipse cx="92" cy="235" rx="28" ry="17" transform="rotate(-36 92 235)" fill="#46588F" stroke="#19274E" stroke-width="6"/><path d="M100 226 L109 224" stroke="#19274E" stroke-width="4" stroke-linecap="round"/></g>
      <g class="paw right-paw"><ellipse cx="188" cy="235" rx="28" ry="17" transform="rotate(36 188 235)" fill="#46588F" stroke="#19274E" stroke-width="6"/><path d="M180 226 L171 224" stroke="#19274E" stroke-width="4" stroke-linecap="round"/></g>
      <g v-if="status === 'urgent'" class="steam" fill="none" stroke="#F32342" stroke-width="4" stroke-linecap="round"><path d="M12 110 Q0 100 10 91 M268 110 Q280 100 270 91"/></g>
      <g v-if="status === 'warning' || status === 'urgent'" class="alert-marks" fill="none" stroke="var(--pebble)" stroke-width="7" stroke-linecap="round">
        <path d="M28 35 L15 23 M38 19 L33 5 M252 35 L265 23 M242 19 L247 5"/>
      </g>
    </g>
  </svg>
  </button>
</template>
<script setup>
import { ref, watch } from 'vue'
const props = defineProps({
  status: { type: String, default: 'normal' },
  animated: { type: Boolean, default: true },
  notificationKey: { type: [String, Number], default: 0 }
})
const emit = defineEmits(['activate'])
const revision = ref(0)
watch(() => [props.status, props.notificationKey], () => revision.value++)
function react() { revision.value++; emit('activate', props.status) }
const palette = { normal: '#477CF5', thinking: '#9254F4', success: '#16B86A', warning: '#FFB000', urgent: '#F32342', resting: '#96A1B5' }
</script>
<style scoped>
.otter-button { display: inline-grid; place-items: center; border: 0; padding: 0; background: transparent; cursor: pointer; width: 100%; }
.otter-button:focus-visible { outline: 3px solid #477CF5; outline-offset: 4px; border-radius: 12px; }
.sync-otter { width: 100%; max-width: 280px; overflow: visible; }
.floating, .head, .tail, .eyes, .sync-mark, .paw { transform-box: fill-box; }
.floating { transform-origin: center; }
.head { transform-origin: center bottom; }
.tail { transform-origin: left bottom; }
.eyes, .sync-mark { transform-origin: center; }
.moving.mood-normal .floating, .moving.mood-thinking .floating { animation: float 3s ease-in-out infinite; }
.moving.mood-normal .tail, .moving.mood-success .tail { animation: wag 2.4s ease-in-out infinite; }
.moving.mood-normal .eyes { animation: blink 5s infinite; }
.moving.mood-thinking .sync-mark { animation: spin 2s linear infinite; }
.moving.mood-thinking .head { animation: tilt 2.6s ease-in-out infinite; }
.moving.mood-success .floating { animation: bounce .8s ease-in-out 3; }
.moving.mood-warning .floating { animation: attention 1.15s ease-in-out 3; }
.moving.mood-urgent .floating { animation: alarm .45s ease-in-out 5; }
.moving.mood-urgent .head { animation: alert .45s ease-in-out 5; }
.moving.mood-warning .alert-marks, .moving.mood-urgent .alert-marks { transform-box: fill-box; transform-origin: center; animation: emphasize 1s ease-in-out 3; }
.moving.mood-resting .floating { animation: breathe 4s ease-in-out infinite; }
.moving.mood-success .left-paw { transform-origin: right bottom; animation: wave .65s ease-in-out 3; }
.moving.mood-urgent .steam { transform-box: fill-box; transform-origin: center; animation: emphasize .55s ease-in-out 4; }
@keyframes wave { 0%,100% { transform: rotate(0); } 50% { transform: rotate(45deg) translateY(-13px); } }
@keyframes float { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-7px); } }
@keyframes wag { 0%,100% { transform: rotate(-3deg); } 50% { transform: rotate(7deg); } }
@keyframes blink { 0%,45%,49%,100% { transform: scaleY(1); } 47% { transform: scaleY(.08); } }
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes tilt { 0%,100% { transform: rotate(-2deg); } 50% { transform: rotate(4deg); } }
@keyframes bounce { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-10px); } }
@keyframes alert { 0%,100% { transform: rotate(0); } 25% { transform: rotate(-6deg); } 75% { transform: rotate(6deg); } }
@keyframes attention { 0%,100% { transform: translateY(0); } 40% { transform: translateY(-12px); } 65% { transform: translateY(-3px); } }
@keyframes alarm { 0%,100% { transform: translateX(0); } 25% { transform: translate(-8px,-9px) rotate(-3deg); } 75% { transform: translate(8px,-2px) rotate(3deg); } }
@keyframes emphasize { 0%,100% { transform: scale(1); } 50% { transform: scale(1.1); } }
@keyframes breathe { 0%,100% { transform: scale(1); } 50% { transform: scale(1.015,.99); } }
@media (prefers-reduced-motion: reduce) { .sync-otter * { animation: none !important; } }
</style>
