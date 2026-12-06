<script setup>
import Syncy from '../../components/Syncy.vue'

defineProps({
  busy: Boolean,
  mode: { type: String, default: 'signin' },
  focusedField: { type: String, default: '' },
  passwordVisible: { type: Boolean, default: false },
  hasError: { type: Boolean, default: false },
  hasNotice: { type: Boolean, default: false },
  // Set false when the habitat is reused as a background wallpaper so the
  // embedded Syncy mascot doesn't duplicate the caller's own foreground one.
  showMascot: { type: Boolean, default: true }
})
</script>

<template>
  <div class="habitat" :class="`mode-${mode}`">
    <svg class="habitat-sky" viewBox="0 0 480 340" preserveAspectRatio="xMidYMin slice" fill="none" aria-hidden="true">
      <defs>
        <radialGradient id="habitat-sun-halo" cx="386" cy="72" r="148" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="#FFF9E3" stop-opacity="0.95" />
          <stop offset="0.32" stop-color="#FFEBB8" stop-opacity="0.52" />
          <stop offset="0.7" stop-color="#FFE9BA" stop-opacity="0.16" />
          <stop offset="1" stop-color="#FFE9BA" stop-opacity="0" />
        </radialGradient>
        <linearGradient id="habitat-cloud-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.92" />
          <stop offset="1" stop-color="#E3F2FE" stop-opacity="0.82" />
        </linearGradient>
      </defs>

      <!-- Gentle sunlight glow -->
      <circle cx="386" cy="72" r="148" fill="url(#habitat-sun-halo)" />
      <circle cx="386" cy="72" r="24" fill="#FFF8DC" opacity="0.92" />
      <circle cx="386" cy="72" r="34" fill="#FFF4CC" opacity="0.32" />

      <!-- Soft stylised clouds positioned to keep central greeting text unobstructed -->
      <g class="cloud cloud-left">
        <path
          d="M20 96 H112 C120 96 126 90 126 83 C126 76 120 71 113 71 C111 60 101 52 89 52 C80 52 72 57 68 64 C64 61 59 59 53 59 C41 59 32 68 31 79 C24 79 20 84 20 91 Z"
          fill="url(#habitat-cloud-grad)"
        />
      </g>
      <g class="cloud cloud-right">
        <path
          d="M340 138 H446 C454 138 460 132 460 125 C460 118 454 112 446 112 C443 99 431 90 417 90 C406 90 396 96 391 105 C386 101 380 99 373 99 C360 99 349 109 348 122 C343 122 340 128 340 134 Z"
          fill="url(#habitat-cloud-grad)"
          opacity="0.88"
        />
      </g>
      <g class="cloud cloud-horizon">
        <path
          d="M38 196 H114 C119 196 123 192 123 188 C123 184 119 180 114 180 C111 173 104 168 95 168 C87 168 80 172 77 179 C73 177 69 176 64 176 C55 176 47 183 46 191 C41 191 38 193 38 196 Z"
          fill="#FFFFFF"
          opacity="0.46"
        />
      </g>
    </svg>

    <div class="habitat-greeting">
      <slot name="greeting" />
    </div>

    <div class="habitat-stage">
      <!-- Background & Midground Scenic Layers -->
      <svg class="habitat-landscape" viewBox="0 0 480 430" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="habitat-horizon-mist" x1="240" y1="80" x2="240" y2="235" gradientUnits="userSpaceOnUse">
            <stop offset="0" stop-color="#DDF0FE" stop-opacity="0" />
            <stop offset="0.65" stop-color="#EAF6FF" stop-opacity="0.55" />
            <stop offset="1" stop-color="#F1F8FE" stop-opacity="0.85" />
          </linearGradient>
          <linearGradient id="habitat-far-hills" x1="240" y1="126" x2="240" y2="230" gradientUnits="userSpaceOnUse">
            <stop offset="0" stop-color="#8EB7DC" />
            <stop offset="1" stop-color="#B1D0EB" />
          </linearGradient>
          <linearGradient id="habitat-mid-hills" x1="240" y1="154" x2="240" y2="242" gradientUnits="userSpaceOnUse">
            <stop offset="0" stop-color="#5E8EB8" />
            <stop offset="1" stop-color="#84B1D3" />
          </linearGradient>
          <linearGradient id="habitat-far-bank" x1="240" y1="194" x2="240" y2="260" gradientUnits="userSpaceOnUse">
            <stop offset="0" stop-color="#609D7F" />
            <stop offset="1" stop-color="#3E7662" />
          </linearGradient>
          <linearGradient id="habitat-water" x1="240" y1="228" x2="240" y2="430" gradientUnits="userSpaceOnUse">
            <stop offset="0" stop-color="#76B4E5" />
            <stop offset="0.38" stop-color="#4A8BC7" />
            <stop offset="0.78" stop-color="#336BA6" />
            <stop offset="1" stop-color="#26548A" />
          </linearGradient>
          <radialGradient id="habitat-sun-reflection" cx="322" cy="272" r="110" gradientUnits="userSpaceOnUse">
            <stop offset="0" stop-color="#FFF5D4" stop-opacity="0.34" />
            <stop offset="0.55" stop-color="#D7EEFF" stop-opacity="0.16" />
            <stop offset="1" stop-color="#CBE7FF" stop-opacity="0" />
          </radialGradient>
          <linearGradient id="habitat-stone-top" x1="240" y1="294" x2="240" y2="366" gradientUnits="userSpaceOnUse">
            <stop offset="0" stop-color="#DFE6F0" />
            <stop offset="0.55" stop-color="#C1CDE0" />
            <stop offset="1" stop-color="#7B90AE" />
          </linearGradient>
          <linearGradient id="habitat-pebble-warm" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#E2E4EC" />
            <stop offset="1" stop-color="#9CA9BE" />
          </linearGradient>
          <linearGradient id="habitat-pebble-cool" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#C9D5E4" />
            <stop offset="1" stop-color="#7B8FA9" />
          </linearGradient>
          <linearGradient id="habitat-bank-fg" x1="0" y1="320" x2="0" y2="430" gradientUnits="userSpaceOnUse">
            <stop offset="0" stop-color="#467E6A" />
            <stop offset="1" stop-color="#254C42" />
          </linearGradient>
        </defs>

        <!-- Atmospheric horizon glow -->
        <rect x="0" y="80" width="480" height="155" fill="url(#habitat-horizon-mist)" />

        <!-- Background: Distant mountains & hills with low central valley for Syncy -->
        <path
          d="M-8 228 V164 Q44 128 102 152 Q156 174 214 184 Q270 190 328 158 Q386 126 444 146 Q466 154 488 148 V228 Z"
          fill="url(#habitat-far-hills)"
        />
        <path
          d="M326 159 Q384 128 442 147 Q466 155 488 149 L488 175 Q436 164 388 180 Q352 191 326 159 Z"
          fill="#B6D6EE"
          opacity="0.55"
        />

        <!-- Mid-distant hills -->
        <path
          d="M-8 242 V186 Q56 162 122 184 Q178 202 240 206 Q304 208 364 178 Q424 152 488 176 V242 Z"
          fill="url(#habitat-mid-hills)"
        />
        <path
          d="M358 180 Q422 153 488 176 V198 Q432 184 378 202 Z"
          fill="#99C1DF"
          opacity="0.4"
        />

        <!-- Middle-ground far shoreline & soft foliage -->
        <path
          d="M-8 250 V218 Q62 204 134 222 Q188 235 244 234 Q308 232 372 212 Q428 198 488 214 V250 Z"
          fill="url(#habitat-far-bank)"
        />
        <!-- Tasteful distant tree/shrub clusters -->
        <g fill="#457E69">
          <circle cx="34" cy="212" r="18" />
          <circle cx="58" cy="208" r="22" fill="#58947A" />
          <circle cx="84" cy="216" r="15" />
          <circle cx="404" cy="204" r="20" fill="#58947A" />
          <circle cx="432" cy="198" r="24" />
          <circle cx="460" cy="207" r="18" fill="#58947A" />
        </g>
        <g fill="#74B08F" opacity="0.55">
          <circle cx="56" cy="201" r="12" />
          <circle cx="406" cy="196" r="11" />
          <circle cx="432" cy="190" r="13" />
        </g>

        <!-- Calm blue river -->
        <path
          d="M-8 244 Q74 228 164 238 Q242 246 322 234 Q404 222 488 236 V434 H-8 Z"
          fill="url(#habitat-water)"
        />

        <!-- Subtle reflections of shore & sky on water -->
        <path
          d="M0 245 Q64 239 124 249 Q88 261 28 259 L0 264 Z"
          fill="#356D72"
          opacity="0.22"
        />
        <path
          d="M480 237 Q418 232 362 244 Q404 257 458 253 L480 258 Z"
          fill="#356D72"
          opacity="0.22"
        />
        <ellipse cx="322" cy="274" rx="92" ry="38" fill="url(#habitat-sun-reflection)" />

        <!-- Calm water reflection strokes & gentle ripples -->
        <g stroke="#E9F6FF" stroke-linecap="round">
          <path d="M98 256 H154" stroke-width="2" stroke-opacity="0.48" />
          <path d="M294 252 H356" stroke-width="2" stroke-opacity="0.52" />
          <path d="M44 282 H96" stroke-width="2" stroke-opacity="0.38" />
          <path d="M366 278 H426" stroke-width="2" stroke-opacity="0.42" />
          <path d="M278 267 H336" stroke-width="2.2" stroke-opacity="0.55" />
          <path d="M292 280 H332" stroke-width="1.8" stroke-opacity="0.42" />
          <path d="M168 386 H252" stroke-width="2.2" stroke-opacity="0.34" />
          <path d="M278 400 H332" stroke-width="2" stroke-opacity="0.3" />
          <path d="M138 408 H194" stroke-width="1.8" stroke-opacity="0.26" />
        </g>

        <!-- Stone ripple ring -->
        <ellipse class="water-ripple" cx="240" cy="345" rx="116" ry="22" stroke="#E5F4FF" stroke-width="2" stroke-opacity="0.5" />
        <path d="M144 362 Q240 385 336 361" stroke="#DFF1FF" stroke-width="2" stroke-opacity="0.36" stroke-linecap="round" />

        <!-- Central flat river stone where Syncy sits -->
        <path
          d="M136 336 Q142 308 182 303 Q208 294 242 296 Q276 294 302 304 Q338 309 344 335 Q338 361 240 364 Q150 364 136 336 Z"
          fill="url(#habitat-stone-top)"
        />
        <!-- Sunlit flat stone edge highlight -->
        <path
          d="M158 317 Q240 299 322 317"
          stroke="#F4F8FD"
          stroke-opacity="0.65"
          stroke-width="2.5"
          stroke-linecap="round"
        />
        <!-- Waterline shadow on stone base -->
        <path
          d="M142 343 Q240 366 338 342 Q326 359 240 362 Q154 360 142 343 Z"
          fill="#4A648A"
          opacity="0.35"
        />
        <!-- Grounded contact shadow directly beneath Syncy -->
        <ellipse cx="240" cy="328" rx="64" ry="11" fill="#1D3158" opacity="0.22" />

        <!-- Flanking midground river stones -->
        <path d="M62 322 Q68 304 92 303 Q116 303 122 320 Q116 333 90 333 Q65 333 62 322 Z" fill="url(#habitat-pebble-cool)" />
        <path d="M358 318 Q364 298 390 297 Q416 297 422 316 Q415 330 388 331 Q363 331 358 318 Z" fill="url(#habitat-pebble-warm)" />
      </svg>

      <!-- Syncy Focal Layer (hidden when the habitat is used as a wallpaper) -->
      <div v-if="showMascot" class="habitat-host">
        <Syncy
          variant="habitat"
          :status="busy ? 'thinking' : 'normal'"
          :pose="mode"
          :focused-field="focusedField"
          :password-visible="passwordVisible"
          :has-error="hasError"
          :has-notice="hasNotice"
        />
      </div>

      <!-- Foreground Layer: Framing Riverbanks, Smooth Stones, Reeds & Greenery -->
      <svg class="habitat-foreground" viewBox="0 0 480 430" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="fg-bank-left" x1="20" y1="330" x2="120" y2="430" gradientUnits="userSpaceOnUse">
            <stop offset="0" stop-color="#48826C" />
            <stop offset="1" stop-color="#244A40" />
          </linearGradient>
          <linearGradient id="fg-bank-right" x1="460" y1="320" x2="360" y2="430" gradientUnits="userSpaceOnUse">
            <stop offset="0" stop-color="#48826C" />
            <stop offset="1" stop-color="#244A40" />
          </linearGradient>
        </defs>

        <!-- Foreground mossy riverbanks -->
        <path d="M-8 344 Q52 332 96 360 Q134 385 152 434 H-8 Z" fill="url(#fg-bank-left)" />
        <path d="M488 334 Q428 326 384 358 Q346 385 332 434 H488 Z" fill="url(#fg-bank-right)" />

        <!-- Smooth foreground river stones -->
        <g>
          <path d="M32 360 Q34 338 62 336 Q90 335 98 356 Q96 373 64 374 Q34 374 32 360 Z" fill="url(#habitat-pebble-warm)" />
          <path d="M44 348 Q64 340 86 346" stroke="#FFFFFF" stroke-opacity="0.45" stroke-width="2" stroke-linecap="round" />
          <path d="M84 382 Q88 366 110 365 Q132 365 138 380 Q131 394 109 394 Q88 394 84 382 Z" fill="url(#habitat-pebble-cool)" />
          <path d="M388 352 Q390 330 418 328 Q446 327 454 348 Q451 364 420 366 Q392 366 388 352 Z" fill="url(#habitat-pebble-cool)" />
          <path d="M402 340 Q420 332 442 338" stroke="#FFFFFF" stroke-opacity="0.4" stroke-width="2" stroke-linecap="round" />
          <path d="M352 380 Q356 364 378 363 Q398 363 404 378 Q397 391 376 391 Q357 391 352 380 Z" fill="url(#habitat-pebble-warm)" />
        </g>

        <!-- Foreground reeds, cattails & riverside greenery -->
        <g class="reed-cluster-left">
          <path d="M36 372 Q32 314 18 272" stroke="#316353" stroke-width="3.2" stroke-linecap="round" />
          <path d="M52 374 Q56 308 42 258" stroke="#3D7862" stroke-width="3.2" stroke-linecap="round" />
          <path d="M68 378 Q82 318 82 262" stroke="#4D8D72" stroke-width="3" stroke-linecap="round" />
          <path d="M45 278 L41 253" stroke="#7A573F" stroke-width="8.5" stroke-linecap="round" />
          <path d="M82 280 L83 257" stroke="#856147" stroke-width="8" stroke-linecap="round" />
          <path d="M44 358 Q18 332 14 306 Q36 318 44 358 Z" fill="#529175" />
          <path d="M62 364 Q88 334 104 328 Q92 352 62 364 Z" fill="#67A484" />
          <path d="M52 378 Q28 362 12 364 Q26 378 52 378 Z" fill="#3B725E" />
        </g>

        <g class="reed-cluster-right">
          <path d="M412 366 Q406 314 416 266" stroke="#3D7862" stroke-width="3.2" stroke-linecap="round" />
          <path d="M428 368 Q438 312 446 276" stroke="#4D8D72" stroke-width="3" stroke-linecap="round" />
          <path d="M444 374 Q456 332 466 304" stroke="#316353" stroke-width="3" stroke-linecap="round" />
          <path d="M414 284 L417 260" stroke="#7A573F" stroke-width="8.5" stroke-linecap="round" />
          <path d="M416 356 Q392 328 378 326 Q392 348 416 356 Z" fill="#67A484" />
          <path d="M432 360 Q458 332 468 316 Q456 346 432 360 Z" fill="#529175" />
          <path d="M426 376 Q450 364 468 368 Q450 382 426 376 Z" fill="#3B725E" />
        </g>
      </svg>
    </div>
  </div>
</template>

<style scoped>
.habitat {
  position: relative;
  width: 100%;
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  background: linear-gradient(180deg, #5BA8EB 0%, #89C8F8 36%, #BDE2FD 68%, #DFF1FE 100%);
  isolation: isolate;
  overflow: hidden;
}

.habitat-sky {
  position: absolute;
  inset: 0 0 auto 0;
  width: 100%;
  height: 68%;
  pointer-events: none;
  z-index: 0;
}

.habitat-greeting {
  position: relative;
  z-index: 4;
  margin-top: auto;
  padding: 36px 36px 0;
  text-align: center;
}

.habitat-stage {
  position: relative;
  width: 100%;
  aspect-ratio: 480 / 430;
  margin-top: -12%;
  z-index: 1;
}

.habitat-landscape,
.habitat-foreground {
  display: block;
  width: 100%;
  height: 100%;
}

.habitat-foreground {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 3;
}

.habitat-host {
  position: absolute;
  width: 44%;
  left: 28%;
  bottom: 23.5%;
  z-index: 2;
}

.habitat-host :deep(.otter-button) {
  width: 100%;
  display: grid;
}

.habitat-host :deep(.sync-otter) {
  display: block;
  width: 100%;
  height: auto;
}

.cloud {
  transform-box: fill-box;
  transform-origin: center;
}

.cloud-left {
  animation: cloud-drift 18s ease-in-out infinite;
}

.cloud-right {
  animation: cloud-drift 22s ease-in-out infinite reverse;
}

.cloud-horizon {
  animation: cloud-drift 26s ease-in-out infinite;
}

.water-ripple {
  transform-box: fill-box;
  transform-origin: center;
  animation: ripple 6.5s ease-in-out infinite;
}

.reed-cluster-left {
  transform-box: fill-box;
  transform-origin: bottom center;
  animation: reed-sway 7s ease-in-out infinite;
}

.reed-cluster-right {
  transform-box: fill-box;
  transform-origin: bottom center;
  animation: reed-sway 8s ease-in-out infinite reverse;
}

@keyframes cloud-drift {
  0%, 100% { transform: translateX(0); }
  50% { transform: translateX(8px); }
}

@keyframes ripple {
  0%, 100% { transform: scale(1); opacity: 0.42; }
  50% { transform: scale(1.045); opacity: 0.72; }
}

@keyframes reed-sway {
  0%, 100% { transform: rotate(-1.2deg); }
  50% { transform: rotate(1.4deg); }
}

@media (max-width: 760px) {
  .habitat-greeting {
    padding: 26px 24px 0;
  }
  .habitat-stage {
    margin-top: -10%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .cloud,
  .water-ripple,
  .reed-cluster-left,
  .reed-cluster-right {
    animation: none !important;
  }
}
</style>
