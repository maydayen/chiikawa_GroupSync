<template>
  <button type="button" class="otter-button" :aria-label="`Syncy: ${status}. Activate to replay reaction`" @click="react">
  <svg
    v-if="variant === 'habitat'"
    class="sync-otter habitat-syncy"
    :class="[
      `mood-${status}`,
      `pose-${pose}`,
      `env-${environment}`,
      {
        moving: animated,
        'is-waving': waving,
        'is-focused-email': focusedField === 'email',
        'is-focused-password': focusedField === 'password',
        'is-password-visible': focusedField === 'password' && passwordVisible,
        'has-error': hasError,
        'has-notice': hasNotice
      }
    ]"
    :data-syncy-env="environment"
    viewBox="-12 -20 304 350"
    aria-hidden="true"
  >
    <defs>
      <radialGradient id="syncy-lantern-halo" cx="116" cy="244" r="62" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#FFEBA8" stop-opacity="0.62"/>
        <stop offset="0.42" stop-color="#FFD07E" stop-opacity="0.28"/>
        <stop offset="0.78" stop-color="#F7B26A" stop-opacity="0.08"/>
        <stop offset="1" stop-color="#F7B26A" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="syncy-lantern-glass" cx="116" cy="245" r="22" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#FFFDF0"/>
        <stop offset="0.52" stop-color="#FFE294"/>
        <stop offset="1" stop-color="#F3AF5F"/>
      </radialGradient>
    </defs>
    <g :key="revision" class="habitat-idle">
      <g class="tail" stroke="#19274E" stroke-width="5" stroke-linejoin="round">
        <path d="M172 276 Q226 270 238 232 Q246 212 258 225 Q274 248 252 280 Q228 304 176 297Z" fill="#46588F"/>
        <path d="M212 274 Q238 262 253 236 Q257 252 248 268 Q232 283 208 286Z" fill="#273867" stroke="none"/>
      </g>
      <g class="greeting-paw">
        <path d="M195 202 Q226 196 248 175 Q262 162 272 172 Q280 184 260 202 Q236 220 198 218Z" fill="#46588F" stroke="#19274E" stroke-width="5.5" stroke-linejoin="round"/>
        <ellipse cx="255" cy="180" rx="5.5" ry="4.5" transform="rotate(-28 255 180)" fill="#6C81BD" opacity="0.72"/>
        <path d="M258 170 L254 174 M264 176 L259 179" stroke="#19274E" stroke-width="2.6" stroke-linecap="round"/>
      </g>
      <path d="M91 164 Q66 196 66 250 Q66 300 140 300 Q214 300 214 250 Q214 196 189 164Z" fill="#35477F" stroke="#19274E" stroke-width="6"/>
      <path d="M176 176 Q198 202 200 245 Q194 210 174 184Z" fill="#475B96" opacity="0.55"/>
      <ellipse cx="140" cy="242" rx="51" ry="47" fill="#F8F3EA"/>
      <g class="planner-wrap">
      <g class="planner" transform="translate(88, 200) rotate(-7 28 32)">
        <rect x="4" y="5" width="56" height="68" rx="8" fill="#19274E" opacity="0.14"/>
        <rect x="5" y="4" width="56" height="66" rx="7" fill="#FFFDF8" stroke="#19274E" stroke-width="3.5"/>
        <path d="M56 12 V62 M11 66 H53" stroke="#D5DFEE" stroke-width="1.8" stroke-linecap="round"/>
        <rect x="0" y="0" width="54" height="64" rx="7" fill="#274986" stroke="#19274E" stroke-width="4"/>
        <rect x="0" y="0" width="10" height="64" rx="5" fill="#1E386A" stroke="#19274E" stroke-width="4"/>
        <rect x="43" y="1" width="4" height="62" rx="1.5" fill="#E3C387"/>
        <path d="M18 20 H36 M18 29 H31" stroke="#DCE8FC" stroke-width="2.6" stroke-linecap="round" opacity="0.88"/>
        <circle cx="21" cy="43" r="3.5" fill="#77B3FA"/>
        <path d="M28 43 H37" stroke="#A6C4F0" stroke-width="2.2" stroke-linecap="round" opacity="0.8"/>
        <path d="M29 64 V75 L33.5 71.5 L38 75 V64Z" fill="#E39A6D" stroke="#19274E" stroke-width="2.2" stroke-linejoin="round"/>
      </g>
      </g>
      <!-- Evening Easter egg: small warm glowing lantern replacing the notebook -->
      <g class="syncy-evening-lantern">
        <circle class="lantern-halo" cx="116" cy="244" r="62" fill="url(#syncy-lantern-halo)"/>
        <path d="M104 216 C104 203 128 203 128 216" fill="none" stroke="#19274E" stroke-width="4.2" stroke-linecap="round"/>
        <path d="M105 215 C105 205 127 205 127 215" fill="none" stroke="#E3C387" stroke-width="1.8" stroke-linecap="round"/>
        <rect x="111" y="211" width="10" height="6" rx="3" fill="#2A3E70" stroke="#19274E" stroke-width="3"/>
        <path d="M97 224 Q116 213 135 224 Z" fill="#2A3E70" stroke="#19274E" stroke-width="3.6" stroke-linejoin="round"/>
        <rect x="99" y="224" width="34" height="39" rx="7" fill="url(#syncy-lantern-glass)" stroke="#19274E" stroke-width="3.6"/>
        <path class="lantern-flame" d="M116 234 Q122 243 121 249 A5 5 0 0 1 111 249 Q110 243 116 234 Z" fill="#FFFDF4" opacity="0.95"/>
        <circle cx="116" cy="247" r="2.2" fill="#FFD17A"/>
        <path d="M106 225 V262 M126 225 V262" stroke="#19274E" stroke-width="2.4" stroke-linecap="round" opacity="0.58"/>
        <rect x="95" y="262" width="42" height="9" rx="4.5" fill="#2A3E70" stroke="#19274E" stroke-width="3.6"/>
        <path d="M102 266 H130" stroke="#E3C387" stroke-width="1.8" stroke-linecap="round" opacity="0.72"/>
      </g>
      <g class="paw left-paw">
        <ellipse cx="83" cy="238" rx="25" ry="15" transform="rotate(-24 83 238)" fill="#46588F" stroke="#19274E" stroke-width="5.5"/>
        <path class="syncy-evening-paw-glow" d="M91 224 Q105 229 102 243 Q96 248 89 248" fill="none" stroke="#FFE49E" stroke-width="3.4" stroke-linecap="round"/>
        <path d="M92 232 L100 230" stroke="#19274E" stroke-width="3.5" stroke-linecap="round"/>
      </g>
      <!-- Morning variation: small warm ceramic coffee mug cradled neatly by right paw -->
      <g class="syncy-morning-cup">
        <g class="cup-steam" fill="none" stroke="#FFF9EE" stroke-width="2.4" stroke-linecap="round">
          <path class="steam-wisp steam-a" d="M170 218 Q166 210 171 203"/>
          <path class="steam-wisp steam-b" d="M180 216 Q184 208 179 200"/>
        </g>
        <path d="M193 236 C203 236 204 251 193 251" fill="none" stroke="#19274E" stroke-width="4" stroke-linecap="round"/>
        <path d="M193 236 C201 236 202 251 193 251" fill="none" stroke="#FFFDF8" stroke-width="1.6" stroke-linecap="round"/>
        <path d="M159 228 H193 L191 259 Q190 267 176 267 Q162 267 161 259 Z" fill="#FFFDF8" stroke="#19274E" stroke-width="3.8" stroke-linejoin="round"/>
        <path d="M161 241 H191 L190 253 H162 Z" fill="#E6A97B" opacity="0.86"/>
        <ellipse cx="176" cy="228" rx="17" ry="4.5" fill="#7D5239" stroke="#19274E" stroke-width="3.2"/>
        <path d="M168 228 Q176 226 184 228" stroke="#C8956C" stroke-width="1.8" stroke-linecap="round" opacity="0.75"/>
        <g class="morning-right-paw">
          <ellipse cx="198" cy="252" rx="22" ry="13.5" transform="rotate(24 198 252)" fill="#46588F" stroke="#19274E" stroke-width="5.2"/>
          <path d="M190 247 L182 245" stroke="#19274E" stroke-width="3.2" stroke-linecap="round"/>
        </g>
      </g>
      <g class="head">
        <path d="M51 65 Q37 54 24 65 Q8 82 31 99 Q20 125 28 150 Q40 185 140 185 Q240 185 252 150 Q260 125 249 99 Q272 82 256 65 Q243 54 229 65 Q198 17 140 17 Q82 17 51 65Z" fill="#33457F" stroke="#19274E" stroke-width="6" stroke-linejoin="round"/>
        <path d="M141 20 Q199 22 229 68 Q244 61 253 68 Q266 81 245 94Z" fill="#5367A1"/>
        <path d="M29 123 Q53 114 80 128 Q104 140 121 123 Q140 103 159 123 Q176 140 200 128 Q227 114 251 123 Q257 156 229 170 Q200 184 140 182 Q80 184 51 170 Q23 156 29 123Z" fill="#F8F3EA"/>
        <ellipse class="syncy-cheek" cx="64" cy="148" rx="10" ry="5.5" fill="#E48F96" opacity="0.24"/>
        <ellipse class="syncy-cheek" cx="216" cy="148" rx="10" ry="5.5" fill="#E48F96" opacity="0.24"/>
        <!-- Night variation: soft indigo sleep mask resting cleanly above the forehead -->
        <g class="syncy-night-mask">
          <path d="M56 59 Q74 49 88 47 M224 59 Q206 49 192 47" fill="none" stroke="#233262" stroke-width="5" stroke-linecap="round"/>
          <path d="M84 44 C84 32 106 27 125 32 Q140 36 155 32 C174 27 196 32 196 44 C196 56 177 62 158 59 Q140 55 122 59 C103 62 84 56 84 44 Z" fill="#5D72BD" stroke="#19274E" stroke-width="4.2" stroke-linejoin="round"/>
          <path d="M94 39 Q114 33 132 37 M148 37 Q166 33 186 39" fill="none" stroke="#8CA1E8" stroke-width="2.4" stroke-linecap="round" opacity="0.72"/>
          <path d="M103 47 Q112 52 121 47 M159 47 Q168 52 177 47" fill="none" stroke="#DCE5FF" stroke-width="2.2" stroke-linecap="round" opacity="0.82"/>
        </g>
        <g class="brows" stroke="#F8F3EA" stroke-width="7" stroke-linecap="round">
          <path v-if="status === 'thinking'" d="M85 75 L98 79 M182 77 H195"/>
          <path v-else-if="hasError" d="M84 82 Q91 77 98 79 M182 79 Q189 77 196 82"/>
          <path v-else-if="pose === 'signup' || hasNotice" d="M85 77 Q91.5 73 98 77 M182 77 Q188.5 73 195 77"/>
          <path v-else-if="environment === 'morning'" d="M85 77 Q91.5 74 98 77 M182 77 Q188.5 74 195 77"/>
          <path v-else d="M85 79 H98 M182 79 H195"/>
        </g>
        <g class="eyes" fill="#F8F3EA">
          <ellipse cx="92" cy="105" rx="7" ry="11"/>
          <ellipse cx="188" cy="105" rx="7" ry="11"/>
          <!-- Morning subtle bright sparkle -->
          <g class="syncy-morning-glints" fill="#FFFFFF">
            <circle cx="94.5" cy="100.5" r="2.1"/>
            <circle cx="190.5" cy="100.5" r="2.1"/>
          </g>
        </g>
        <path d="M126 132 Q140 126 154 132 Q158 137 146 147 Q140 152 134 147 Q122 137 126 132Z" fill="#19274E"/>
        <g fill="none" stroke="#19274E" stroke-width="4.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M48 145 L66 140 M54 157 L70 149 M232 145 L214 140 M226 157 L210 149"/>
          <template v-if="status === 'thinking'">
            <path d="M128 160 Q140 164 152 158"/>
          </template>
          <template v-else-if="pose === 'signup' || hasNotice">
            <path d="M116 153 Q140 182 164 153 Q140 162 116 153Z" fill="#19274E" stroke-width="3.5"/>
            <path d="M128 164 Q140 159 152 164 Q146 171 140 171 Q134 171 128 164Z" fill="#DC7A82" stroke="none"/>
          </template>
          <template v-else>
            <path d="M140 149 V157"/>
            <path d="M119 156 Q129.5 168 140 157 Q150.5 168 161 156"/>
          </template>
        </g>
      </g>
    </g>
  </svg>
  <svg v-else class="sync-otter" :class="[`mood-${status}`, { moving: animated }]" :style="{ '--pebble': palette[status] || palette.normal }" viewBox="-12 -20 304 350" aria-hidden="true">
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
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
const props = defineProps({
  status: { type: String, default: 'normal' },
  animated: { type: Boolean, default: true },
  notificationKey: { type: [String, Number], default: 0 },
  variant: { type: String, default: 'default' },
  pose: { type: String, default: 'signin' },
  environment: { type: String, default: 'daytime' },
  focusedField: { type: String, default: '' },
  passwordVisible: { type: Boolean, default: false },
  hasError: { type: Boolean, default: false },
  hasNotice: { type: Boolean, default: false }
})
const emit = defineEmits(['activate'])
const revision = ref(0)
const waving = ref(false)
let waveTimer

function triggerWave() {
  if (!props.animated || props.variant !== 'habitat') return
  waving.value = false
  clearTimeout(waveTimer)
  requestAnimationFrame(() => {
    waving.value = true
    waveTimer = setTimeout(() => { waving.value = false }, 1850)
  })
}

onMounted(() => {
  if (props.variant === 'habitat') triggerWave()
})

onBeforeUnmount(() => clearTimeout(waveTimer))

watch(() => [props.status, props.notificationKey], () => {
  if (props.variant !== 'habitat') revision.value++
})

watch(() => props.pose, (next, prev) => {
  if (props.variant === 'habitat' && next !== prev) triggerWave()
})

function react() {
  if (props.variant === 'habitat') triggerWave()
  else revision.value++
  emit('activate', props.status)
}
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

/* Habitat assistant variant: grounded posture, natural blinking, calm breathing, opening wave, and form reactions */
.habitat-syncy { max-width: none; }
.habitat-syncy .habitat-idle { transform-box: fill-box; transform-origin: center bottom; }
.habitat-syncy .head,
.habitat-syncy .brows,
.habitat-syncy .eyes,
.habitat-syncy .greeting-paw,
.habitat-syncy .planner { transition: transform .48s cubic-bezier(.22, 1, .36, 1), opacity .48s ease; }
.habitat-syncy .greeting-paw { transform-box: view-box; transform-origin: 196px 206px; }
.habitat-syncy .brows { transform-box: fill-box; transform-origin: center; }
.habitat-syncy .planner-wrap { transform-box: fill-box; transform-origin: center; transition: transform .48s cubic-bezier(.22, 1, .36, 1), opacity .48s ease; }
.habitat-syncy .steam-wisp { transform-box: fill-box; transform-origin: center bottom; }
.habitat-syncy .syncy-morning-cup,
.habitat-syncy .syncy-evening-lantern,
.habitat-syncy .syncy-evening-paw-glow,
.habitat-syncy .syncy-night-mask,
.habitat-syncy .syncy-morning-glints {
  opacity: 0;
  transition: opacity .55s ease, transform .55s cubic-bezier(.22, 1, .36, 1);
}
.habitat-syncy .syncy-morning-cup { transform-box: fill-box; transform-origin: center bottom; transform: translateY(6px) scale(.94); }
.habitat-syncy .syncy-evening-lantern { transform-box: fill-box; transform-origin: center; transform: translateY(4px) scale(.95); }
.habitat-syncy .syncy-night-mask { transform-box: fill-box; transform-origin: center; transform: translateY(-4px) scale(.96); }
.habitat-syncy .lantern-halo,
.habitat-syncy .lantern-flame { transform-box: fill-box; transform-origin: center; }
.habitat-syncy .syncy-cheek { transition: opacity .55s ease; }

/* Morning: warm cup cradled by right paw, fresh expression, subtle rising steam */
.habitat-syncy.env-morning .greeting-paw { opacity: 0; pointer-events: none; }
.habitat-syncy.env-morning .syncy-morning-cup { opacity: 1; transform: translateY(0) scale(1); }
.habitat-syncy.env-morning .syncy-morning-glints { opacity: 0.92; }
.habitat-syncy.env-morning .head { transform: translateY(-1px); }
.habitat-syncy.env-morning.moving .steam-a { animation: cup-steam 3.6s ease-in-out infinite; }
.habitat-syncy.env-morning.moving .steam-b { animation: cup-steam 4.2s ease-in-out 1.1s infinite; }

/* Evening: warm lantern Easter egg replacing notebook with gentle golden glow & paw reflection */
.habitat-syncy.env-evening .planner-wrap { opacity: 0; pointer-events: none; }
.habitat-syncy.env-evening .syncy-evening-lantern { opacity: 1; transform: translateY(0) scale(1); }
.habitat-syncy.env-evening .syncy-evening-paw-glow { opacity: 0.62; }
.habitat-syncy.env-evening.moving .lantern-halo { animation: lantern-glow 4.6s ease-in-out infinite; }
.habitat-syncy.env-evening.moving .lantern-flame { animation: lantern-flicker 3.8s ease-in-out infinite; }

/* Night: cozy sleep mask resting above forehead with original open welcoming eyes & pose */
.habitat-syncy.env-night .syncy-night-mask { opacity: 1; transform: translateY(0) scale(1); }
.habitat-syncy.env-night .syncy-cheek { opacity: 0.3; }
.habitat-syncy.env-night.moving .habitat-idle { animation-duration: 5.8s; }
.habitat-syncy.env-night.moving .tail { animation-duration: 6.4s; }

.habitat-syncy.moving .habitat-idle { animation: habitat-breathe 4.8s ease-in-out infinite; }
.habitat-syncy.moving .tail { animation: habitat-tail 5.6s ease-in-out infinite; }
.habitat-syncy.moving .eyes { animation: habitat-blink 5.4s ease-in-out infinite; }
.habitat-syncy.moving.is-waving .greeting-paw { animation: habitat-wave 1.8s cubic-bezier(.25, .8, .25, 1) 1; }
.habitat-syncy.pose-signup .greeting-paw { transform: rotate(-7deg); }
.habitat-syncy.pose-signup .head { transform: rotate(1.5deg); }
.habitat-syncy.is-focused-email .head { transform: rotate(3.5deg) translateY(-1px); }
.habitat-syncy.is-focused-email .brows { transform: translateY(-2px); }
.habitat-syncy.is-focused-email .greeting-paw { transform: rotate(-4deg); }
.habitat-syncy.is-focused-password .head { transform: rotate(-2.5deg); }
.habitat-syncy.is-focused-password:not(.is-password-visible) .eyes { transform: translateY(-2.5px) scaleY(.88); }
.habitat-syncy.is-focused-password.is-password-visible .brows { transform: translateY(-2.5px); }
.habitat-syncy.mood-thinking .head { transform: rotate(-4deg); }
.habitat-syncy.has-error .head { transform: rotate(-2deg) translateY(1px); }
.habitat-syncy.has-notice .head { transform: rotate(2deg) translateY(-1px); }
.habitat-syncy.has-notice .greeting-paw { transform: rotate(-8deg); }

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
@keyframes habitat-breathe { 0%,100% { transform: scaleY(1) translateY(0); } 50% { transform: scaleY(1.012) translateY(-1.5px); } }
@keyframes habitat-tail { 0%,100% { transform: rotate(-1.5deg); } 50% { transform: rotate(2.5deg); } }
@keyframes habitat-blink { 0%,46%,50%,100% { transform: scaleY(1); } 48% { transform: scaleY(.08); } }
@keyframes habitat-wave { 0% { transform: rotate(0); } 22% { transform: rotate(-14deg); } 42% { transform: rotate(4deg); } 64% { transform: rotate(-12deg); } 84% { transform: rotate(2deg); } 100% { transform: rotate(0); } }
@keyframes cup-steam { 0%,100% { transform: translateY(0); opacity: 0.32; } 50% { transform: translateY(-4px); opacity: 0.78; } }
@keyframes lantern-glow { 0%,100% { transform: scale(1); opacity: 0.84; } 50% { transform: scale(1.06); opacity: 1; } }
@keyframes lantern-flicker { 0%,100% { transform: scale(1); opacity: 0.92; } 50% { transform: scale(1.04, 1.06); opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .sync-otter * { animation: none !important; transition: none !important; } }
</style>
