<script setup>
import Syncy from '../../components/Syncy.vue'

defineProps({
  busy: Boolean,
  mode: { type: String, default: 'signin' },
  environment: { type: String, default: 'daytime' },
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
  <div class="habitat" :class="[`mode-${mode}`, `env-${environment}`]" :data-environment="environment">
    <!-- Layered sky backdrops for silky crossfades without gradient-jump artifacts -->
    <div class="habitat-sky-layer sky-morning" :class="{ active: environment === 'morning' }" aria-hidden="true" />
    <div class="habitat-sky-layer sky-daytime" :class="{ active: environment === 'daytime' }" aria-hidden="true" />
    <div class="habitat-sky-layer sky-evening" :class="{ active: environment === 'evening' }" aria-hidden="true" />
    <div class="habitat-sky-layer sky-night" :class="{ active: environment === 'night' }" aria-hidden="true" />

    <svg class="habitat-sky" viewBox="0 0 480 340" preserveAspectRatio="xMidYMin slice" fill="none" aria-hidden="true">
      <defs>
        <!-- Morning sunrise halo -->
        <radialGradient id="habitat-sun-halo-morning" cx="372" cy="112" r="160" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="#FFF7DF" stop-opacity="0.96" />
          <stop offset="0.34" stop-color="#FFDDB0" stop-opacity="0.56" />
          <stop offset="0.72" stop-color="#FFCFA8" stop-opacity="0.18" />
          <stop offset="1" stop-color="#FFCFA8" stop-opacity="0" />
        </radialGradient>

        <!-- Daytime sun halo (original) -->
        <radialGradient id="habitat-sun-halo" cx="386" cy="72" r="148" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="#FFF9E3" stop-opacity="0.95" />
          <stop offset="0.32" stop-color="#FFEBB8" stop-opacity="0.52" />
          <stop offset="0.7" stop-color="#FFE9BA" stop-opacity="0.16" />
          <stop offset="1" stop-color="#FFE9BA" stop-opacity="0" />
        </radialGradient>

        <!-- Evening golden-hour setting sun halo -->
        <radialGradient id="habitat-sun-halo-evening" cx="376" cy="194" r="166" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="#FFF4D1" stop-opacity="0.95" />
          <stop offset="0.28" stop-color="#FFC58F" stop-opacity="0.62" />
          <stop offset="0.64" stop-color="#F59AA4" stop-opacity="0.24" />
          <stop offset="1" stop-color="#F59AA4" stop-opacity="0" />
        </radialGradient>

        <!-- Night moonlight halo & soft violet aurora veil -->
        <radialGradient id="habitat-moon-halo" cx="378" cy="74" r="118" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="#E7EEFF" stop-opacity="0.48" />
          <stop offset="0.38" stop-color="#A8BEF0" stop-opacity="0.22" />
          <stop offset="1" stop-color="#7E97D9" stop-opacity="0" />
        </radialGradient>
        <linearGradient id="habitat-aurora-ribbon-a" x1="20" y1="32" x2="360" y2="148" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="#7B8CE0" stop-opacity="0" />
          <stop offset="0.35" stop-color="#907CD4" stop-opacity="0.26" />
          <stop offset="0.72" stop-color="#6B98CE" stop-opacity="0.22" />
          <stop offset="1" stop-color="#6B98CE" stop-opacity="0" />
        </linearGradient>
        <linearGradient id="habitat-aurora-ribbon-b" x1="90" y1="78" x2="450" y2="176" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="#8A76CF" stop-opacity="0" />
          <stop offset="0.45" stop-color="#678CD0" stop-opacity="0.22" />
          <stop offset="0.8" stop-color="#9A82D9" stop-opacity="0.18" />
          <stop offset="1" stop-color="#9A82D9" stop-opacity="0" />
        </linearGradient>

        <!-- Reactive cloud gradient -->
        <linearGradient id="habitat-cloud-grad" x1="0" y1="0" x2="0" y2="1">
          <stop class="hab-stop" offset="0" style="stop-color: var(--hab-cloud-top)" stop-opacity="0.92" />
          <stop class="hab-stop" offset="1" style="stop-color: var(--hab-cloud-bottom)" stop-opacity="0.82" />
        </linearGradient>
      </defs>

      <!-- Nighttime subtle violet-indigo aurora ribbons, stars & crescent moon -->
      <g class="celestial-group celestial-night">
        <path
          d="M-12 72 Q96 28 214 66 Q326 102 446 44 L446 96 Q328 144 210 108 Q94 74 -12 118 Z"
          fill="url(#habitat-aurora-ribbon-a)"
        />
        <path
          d="M36 124 Q166 76 296 118 Q392 146 492 98 L492 142 Q390 184 290 156 Q162 120 36 164 Z"
          fill="url(#habitat-aurora-ribbon-b)"
        />

        <!-- Elegant stars positioned outside the central greeting area -->
        <g class="night-stars" fill="#EEF3FF">
          <circle class="star star-a" cx="42" cy="36" r="1.4" />
          <circle class="star star-b" cx="88" cy="24" r="1.1" />
          <circle class="star star-c" cx="136" cy="46" r="1.5" />
          <circle class="star star-b" cx="192" cy="22" r="1.1" />
          <circle class="star star-a" cx="272" cy="26" r="1.3" />
          <circle class="star star-c" cx="318" cy="42" r="1.5" />
          <circle class="star star-a" cx="434" cy="34" r="1.4" />
          <circle class="star star-b" cx="452" cy="84" r="1.2" />
          <circle class="star star-c" cx="62" cy="112" r="1.2" />
          <circle class="star star-a" cx="104" cy="156" r="1.1" />
          <circle class="star star-b" cx="416" cy="146" r="1.3" />
          <circle class="star star-c" cx="28" cy="170" r="1.1" />
          <!-- Delicate 4-point star sparkles -->
          <path class="star star-a" d="M68 58 L70 52 L72 58 L78 60 L72 62 L70 68 L68 62 L62 60 Z" opacity="0.88" />
          <path class="star star-c" d="M304 66 L305.5 61.5 L307 66 L311.5 67.5 L307 69 L305.5 73.5 L304 69 L299.5 67.5 Z" opacity="0.82" />
          <path class="star star-b" d="M442 118 L443.2 114.5 L444.4 118 L448 119.2 L444.4 120.4 L443.2 124 L442 120.4 L438.4 119.2 Z" opacity="0.78" />
        </g>

        <!-- Soft moonlight halo & crisp crescent moon -->
        <circle cx="378" cy="74" r="118" fill="url(#habitat-moon-halo)" />
        <circle cx="378" cy="74" r="30" fill="#DDE8FF" opacity="0.14" />
        <path
          d="M385 52 A22 22 0 1 0 398 89 A18.5 18.5 0 1 1 385 52 Z"
          fill="#F7F3DE"
        />
      </g>

      <!-- Morning gentle sunrise sun -->
      <g class="celestial-group celestial-morning">
        <circle cx="372" cy="112" r="160" fill="url(#habitat-sun-halo-morning)" />
        <circle cx="372" cy="112" r="24" fill="#FFF7DC" opacity="0.94" />
        <circle cx="372" cy="112" r="36" fill="#FFE6B8" opacity="0.36" />
      </g>

      <!-- Daytime sunlight glow (original) -->
      <g class="celestial-group celestial-daytime">
        <circle cx="386" cy="72" r="148" fill="url(#habitat-sun-halo)" />
        <circle cx="386" cy="72" r="24" fill="#FFF8DC" opacity="0.92" />
        <circle cx="386" cy="72" r="34" fill="#FFF4CC" opacity="0.32" />
      </g>

      <!-- Evening setting sun near horizon -->
      <g class="celestial-group celestial-evening">
        <circle cx="376" cy="194" r="166" fill="url(#habitat-sun-halo-evening)" />
        <circle cx="376" cy="194" r="26" fill="#FFF1C9" opacity="0.94" />
        <circle cx="376" cy="194" r="40" fill="#FFC58D" opacity="0.38" />
      </g>

      <!-- Soft stylised clouds positioned to keep central greeting text unobstructed -->
      <g class="habitat-clouds">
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
            class="hab-fill"
            d="M38 196 H114 C119 196 123 192 123 188 C123 184 119 180 114 180 C111 173 104 168 95 168 C87 168 80 172 77 179 C73 177 69 176 64 176 C55 176 47 183 46 191 C41 191 38 193 38 196 Z"
            style="fill: var(--hab-cloud-horizon)"
            opacity="0.46"
          />
        </g>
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
            <stop class="hab-stop" offset="0" style="stop-color: var(--hab-mist-top)" stop-opacity="0" />
            <stop class="hab-stop" offset="0.65" style="stop-color: var(--hab-mist-mid)" stop-opacity="0.55" />
            <stop class="hab-stop" offset="1" style="stop-color: var(--hab-mist-bottom)" stop-opacity="0.85" />
          </linearGradient>
          <linearGradient id="habitat-far-hills" x1="240" y1="126" x2="240" y2="230" gradientUnits="userSpaceOnUse">
            <stop class="hab-stop" offset="0" style="stop-color: var(--hab-far-hill-top)" />
            <stop class="hab-stop" offset="1" style="stop-color: var(--hab-far-hill-bottom)" />
          </linearGradient>
          <linearGradient id="habitat-mid-hills" x1="240" y1="154" x2="240" y2="242" gradientUnits="userSpaceOnUse">
            <stop class="hab-stop" offset="0" style="stop-color: var(--hab-mid-hill-top)" />
            <stop class="hab-stop" offset="1" style="stop-color: var(--hab-mid-hill-bottom)" />
          </linearGradient>
          <linearGradient id="habitat-far-bank" x1="240" y1="194" x2="240" y2="260" gradientUnits="userSpaceOnUse">
            <stop class="hab-stop" offset="0" style="stop-color: var(--hab-far-bank-top)" />
            <stop class="hab-stop" offset="1" style="stop-color: var(--hab-far-bank-bottom)" />
          </linearGradient>
          <linearGradient id="habitat-water" x1="240" y1="228" x2="240" y2="430" gradientUnits="userSpaceOnUse">
            <stop class="hab-stop" offset="0" style="stop-color: var(--hab-water-0)" />
            <stop class="hab-stop" offset="0.38" style="stop-color: var(--hab-water-1)" />
            <stop class="hab-stop" offset="0.78" style="stop-color: var(--hab-water-2)" />
            <stop class="hab-stop" offset="1" style="stop-color: var(--hab-water-3)" />
          </linearGradient>
          <radialGradient id="habitat-sun-reflection" cx="322" cy="272" r="118" gradientUnits="userSpaceOnUse">
            <stop class="hab-stop" offset="0" style="stop-color: var(--hab-reflect-0); stop-opacity: var(--hab-reflect-opacity)" />
            <stop class="hab-stop" offset="0.55" style="stop-color: var(--hab-reflect-1)" stop-opacity="0.18" />
            <stop class="hab-stop" offset="1" style="stop-color: var(--hab-reflect-1)" stop-opacity="0" />
          </radialGradient>
          <radialGradient id="habitat-night-syncy-glow" cx="240" cy="278" r="126" gradientUnits="userSpaceOnUse">
            <stop offset="0" stop-color="#AFC6F5" stop-opacity="0.26" />
            <stop offset="0.55" stop-color="#6F89C9" stop-opacity="0.1" />
            <stop offset="1" stop-color="#6F89C9" stop-opacity="0" />
          </radialGradient>
          <radialGradient id="habitat-evening-lantern-ground" cx="214" cy="322" r="64" gradientUnits="userSpaceOnUse">
            <stop offset="0" stop-color="#FFE6A3" stop-opacity="0.46" />
            <stop offset="0.52" stop-color="#FFC278" stop-opacity="0.2" />
            <stop offset="1" stop-color="#FFC278" stop-opacity="0" />
          </radialGradient>
          <linearGradient id="habitat-stone-top" x1="240" y1="294" x2="240" y2="366" gradientUnits="userSpaceOnUse">
            <stop class="hab-stop" offset="0" style="stop-color: var(--hab-stone-0)" />
            <stop class="hab-stop" offset="0.55" style="stop-color: var(--hab-stone-1)" />
            <stop class="hab-stop" offset="1" style="stop-color: var(--hab-stone-2)" />
          </linearGradient>
          <linearGradient id="habitat-pebble-warm" x1="0" y1="0" x2="0" y2="1">
            <stop class="hab-stop" offset="0" style="stop-color: var(--hab-pebble-warm-0)" />
            <stop class="hab-stop" offset="1" style="stop-color: var(--hab-pebble-warm-1)" />
          </linearGradient>
          <linearGradient id="habitat-pebble-cool" x1="0" y1="0" x2="0" y2="1">
            <stop class="hab-stop" offset="0" style="stop-color: var(--hab-pebble-cool-0)" />
            <stop class="hab-stop" offset="1" style="stop-color: var(--hab-pebble-cool-1)" />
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
          class="hab-fill"
          d="M326 159 Q384 128 442 147 Q466 155 488 149 L488 175 Q436 164 388 180 Q352 191 326 159 Z"
          style="fill: var(--hab-far-hill-sheen)"
          opacity="0.55"
        />

        <!-- Mid-distant hills -->
        <path
          d="M-8 242 V186 Q56 162 122 184 Q178 202 240 206 Q304 208 364 178 Q424 152 488 176 V242 Z"
          fill="url(#habitat-mid-hills)"
        />
        <path
          class="hab-fill"
          d="M358 180 Q422 153 488 176 V198 Q432 184 378 202 Z"
          style="fill: var(--hab-mid-hill-sheen)"
          opacity="0.4"
        />

        <!-- Middle-ground far shoreline & soft foliage -->
        <path
          d="M-8 250 V218 Q62 204 134 222 Q188 235 244 234 Q308 232 372 212 Q428 198 488 214 V250 Z"
          fill="url(#habitat-far-bank)"
        />
        <!-- Tasteful distant tree/shrub clusters -->
        <g class="hab-fill" style="fill: var(--hab-tree-dark)">
          <circle cx="34" cy="212" r="18" />
          <circle class="hab-fill" cx="58" cy="208" r="22" style="fill: var(--hab-tree-mid)" />
          <circle cx="84" cy="216" r="15" />
          <circle class="hab-fill" cx="404" cy="204" r="20" style="fill: var(--hab-tree-mid)" />
          <circle cx="432" cy="198" r="24" />
          <circle class="hab-fill" cx="460" cy="207" r="18" style="fill: var(--hab-tree-mid)" />
        </g>
        <g class="hab-fill" style="fill: var(--hab-tree-light)" opacity="0.55">
          <circle cx="56" cy="201" r="12" />
          <circle cx="406" cy="196" r="11" />
          <circle cx="432" cy="190" r="13" />
        </g>

        <!-- Calm river -->
        <path
          d="M-8 244 Q74 228 164 238 Q242 246 322 234 Q404 222 488 236 V434 H-8 Z"
          fill="url(#habitat-water)"
        />

        <!-- Subtle reflections of shore & sky on water -->
        <path
          class="hab-fill"
          d="M0 245 Q64 239 124 249 Q88 261 28 259 L0 264 Z"
          style="fill: var(--hab-shore-shadow)"
          opacity="0.24"
        />
        <path
          class="hab-fill"
          d="M480 237 Q418 232 362 244 Q404 257 458 253 L480 258 Z"
          style="fill: var(--hab-shore-shadow)"
          opacity="0.24"
        />
        <ellipse cx="322" cy="274" rx="98" ry="40" fill="url(#habitat-sun-reflection)" />

        <!-- Soft moonlit atmosphere behind Syncy in Night mode so navy silhouette stays crisp -->
        <ellipse class="night-syncy-halo" cx="240" cy="278" rx="126" ry="86" fill="url(#habitat-night-syncy-glow)" />

        <!-- Calm water reflection strokes & gentle ripples -->
        <g class="hab-stroke" style="stroke: var(--hab-water-stroke)" stroke-linecap="round">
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
        <ellipse class="water-ripple hab-stroke" cx="240" cy="345" rx="116" ry="22" style="stroke: var(--hab-water-stroke)" stroke-width="2" stroke-opacity="0.5" />
        <path class="hab-stroke" d="M144 362 Q240 385 336 361" style="stroke: var(--hab-water-stroke)" stroke-width="2" stroke-opacity="0.36" stroke-linecap="round" />

        <!-- Central flat river stone where Syncy sits -->
        <path
          d="M136 336 Q142 308 182 303 Q208 294 242 296 Q276 294 302 304 Q338 309 344 335 Q338 361 240 364 Q150 364 136 336 Z"
          fill="url(#habitat-stone-top)"
        />
        <!-- Lit flat stone edge highlight -->
        <path
          class="hab-stroke"
          d="M158 317 Q240 299 322 317"
          style="stroke: var(--hab-stone-highlight)"
          stroke-opacity="0.65"
          stroke-width="2.5"
          stroke-linecap="round"
        />
        <!-- Waterline shadow on stone base -->
        <path
          class="hab-fill"
          d="M142 343 Q240 366 338 342 Q326 359 240 362 Q154 360 142 343 Z"
          style="fill: var(--hab-stone-shadow)"
          opacity="0.35"
        />
        <!-- Grounded contact shadow directly beneath Syncy -->
        <ellipse class="hab-fill" cx="240" cy="328" rx="64" ry="11" style="fill: var(--hab-contact-shadow)" opacity="0.26" />
        <!-- Subtle warm lantern reflection on the stone beside Syncy in Evening mode -->
        <ellipse class="evening-lantern-ground" cx="214" cy="322" rx="54" ry="13" fill="url(#habitat-evening-lantern-ground)" />

        <!-- Flanking midground river stones -->
        <path d="M62 322 Q68 304 92 303 Q116 303 122 320 Q116 333 90 333 Q65 333 62 322 Z" fill="url(#habitat-pebble-cool)" />
        <path d="M358 318 Q364 298 390 297 Q416 297 422 316 Q415 330 388 331 Q363 331 358 318 Z" fill="url(#habitat-pebble-warm)" />
      </svg>

      <!-- Syncy Focal Layer (preserved original mascot; hidden when the habitat is used as a wallpaper) -->
      <div v-if="showMascot" class="habitat-host">
        <Syncy
          variant="habitat"
          :status="busy ? 'thinking' : 'normal'"
          :pose="mode"
          :environment="environment"
          :focused-field="focusedField"
          :password-visible="passwordVisible"
          :has-error="hasError"
          :has-notice="hasNotice"
        />
      </div>

      <!-- Foreground Layer: Framing Riverbanks, Smooth Stones, Reeds, Greenery & Night Fireflies -->
      <svg class="habitat-foreground" viewBox="0 0 480 430" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="fg-bank-left" x1="20" y1="330" x2="120" y2="430" gradientUnits="userSpaceOnUse">
            <stop class="hab-stop" offset="0" style="stop-color: var(--hab-fg-bank-top)" />
            <stop class="hab-stop" offset="1" style="stop-color: var(--hab-fg-bank-bottom)" />
          </linearGradient>
          <linearGradient id="fg-bank-right" x1="460" y1="320" x2="360" y2="430" gradientUnits="userSpaceOnUse">
            <stop class="hab-stop" offset="0" style="stop-color: var(--hab-fg-bank-top)" />
            <stop class="hab-stop" offset="1" style="stop-color: var(--hab-fg-bank-bottom)" />
          </linearGradient>
        </defs>

        <!-- Foreground mossy riverbanks -->
        <path d="M-8 344 Q52 332 96 360 Q134 385 152 434 H-8 Z" fill="url(#fg-bank-left)" />
        <path d="M488 334 Q428 326 384 358 Q346 385 332 434 H488 Z" fill="url(#fg-bank-right)" />

        <!-- Smooth foreground river stones -->
        <g>
          <path d="M32 360 Q34 338 62 336 Q90 335 98 356 Q96 373 64 374 Q34 374 32 360 Z" fill="url(#habitat-pebble-warm)" />
          <path class="hab-stroke" d="M44 348 Q64 340 86 346" style="stroke: var(--hab-stone-highlight)" stroke-opacity="0.45" stroke-width="2" stroke-linecap="round" />
          <path d="M84 382 Q88 366 110 365 Q132 365 138 380 Q131 394 109 394 Q88 394 84 382 Z" fill="url(#habitat-pebble-cool)" />
          <path d="M388 352 Q390 330 418 328 Q446 327 454 348 Q451 364 420 366 Q392 366 388 352 Z" fill="url(#habitat-pebble-cool)" />
          <path class="hab-stroke" d="M402 340 Q420 332 442 338" style="stroke: var(--hab-stone-highlight)" stroke-opacity="0.4" stroke-width="2" stroke-linecap="round" />
          <path d="M352 380 Q356 364 378 363 Q398 363 404 378 Q397 391 376 391 Q357 391 352 380 Z" fill="url(#habitat-pebble-warm)" />
        </g>

        <!-- Foreground reeds, cattails & riverside greenery -->
        <g class="reed-cluster-left">
          <path class="hab-stroke" d="M36 372 Q32 314 18 272" style="stroke: var(--hab-reed-dark)" stroke-width="3.2" stroke-linecap="round" />
          <path class="hab-stroke" d="M52 374 Q56 308 42 258" style="stroke: var(--hab-reed-mid)" stroke-width="3.2" stroke-linecap="round" />
          <path class="hab-stroke" d="M68 378 Q82 318 82 262" style="stroke: var(--hab-reed-light)" stroke-width="3" stroke-linecap="round" />
          <path class="hab-stroke" d="M45 278 L41 253" style="stroke: var(--hab-cattail-dark)" stroke-width="8.5" stroke-linecap="round" />
          <path class="hab-stroke" d="M82 280 L83 257" style="stroke: var(--hab-cattail-light)" stroke-width="8" stroke-linecap="round" />
          <path class="hab-fill" d="M44 358 Q18 332 14 306 Q36 318 44 358 Z" style="fill: var(--hab-leaf-mid)" />
          <path class="hab-fill" d="M62 364 Q88 334 104 328 Q92 352 62 364 Z" style="fill: var(--hab-leaf-light)" />
          <path class="hab-fill" d="M52 378 Q28 362 12 364 Q26 378 52 378 Z" style="fill: var(--hab-leaf-dark)" />
        </g>

        <g class="reed-cluster-right">
          <path class="hab-stroke" d="M412 366 Q406 314 416 266" style="stroke: var(--hab-reed-mid)" stroke-width="3.2" stroke-linecap="round" />
          <path class="hab-stroke" d="M428 368 Q438 312 446 276" style="stroke: var(--hab-reed-light)" stroke-width="3" stroke-linecap="round" />
          <path class="hab-stroke" d="M444 374 Q456 332 466 304" style="stroke: var(--hab-reed-dark)" stroke-width="3" stroke-linecap="round" />
          <path class="hab-stroke" d="M414 284 L417 260" style="stroke: var(--hab-cattail-dark)" stroke-width="8.5" stroke-linecap="round" />
          <path class="hab-fill" d="M416 356 Q392 328 378 326 Q392 348 416 356 Z" style="fill: var(--hab-leaf-light)" />
          <path class="hab-fill" d="M432 360 Q458 332 468 316 Q456 346 432 360 Z" style="fill: var(--hab-leaf-mid)" />
          <path class="hab-fill" d="M426 376 Q450 364 468 368 Q450 382 426 376 Z" style="fill: var(--hab-leaf-dark)" />
        </g>

        <!-- Minimal warm fireflies near the reeds (Night only) -->
        <g class="night-fireflies">
          <g class="firefly firefly-a">
            <circle cx="92" cy="296" r="6" fill="#FCE8A6" opacity="0.22" />
            <circle cx="92" cy="296" r="2" fill="#FFF4CC" />
          </g>
          <g class="firefly firefly-b">
            <circle cx="118" cy="336" r="5" fill="#FCE8A6" opacity="0.2" />
            <circle cx="118" cy="336" r="1.7" fill="#FFF4CC" />
          </g>
          <g class="firefly firefly-c">
            <circle cx="386" cy="288" r="6" fill="#FCE8A6" opacity="0.22" />
            <circle cx="386" cy="288" r="2" fill="#FFF4CC" />
          </g>
          <g class="firefly firefly-a">
            <circle cx="364" cy="330" r="4.8" fill="#FCE8A6" opacity="0.18" />
            <circle cx="364" cy="330" r="1.6" fill="#FFF4CC" />
          </g>
          <g class="firefly firefly-b">
            <circle cx="60" cy="248" r="4.6" fill="#FCE8A6" opacity="0.18" />
            <circle cx="60" cy="248" r="1.5" fill="#FFF4CC" />
          </g>
        </g>
      </svg>
    </div>
  </div>
</template>

<style scoped>
/* ===== Daytime defaults (retain existing daytime habitat verbatim) ===== */
.habitat {
  --hab-cloud-top: #FFFFFF;
  --hab-cloud-bottom: #E3F2FE;
  --hab-cloud-horizon: #FFFFFF;
  --hab-cloud-opacity: 1;

  --hab-mist-top: #DDF0FE;
  --hab-mist-mid: #EAF6FF;
  --hab-mist-bottom: #F1F8FE;

  --hab-far-hill-top: #8EB7DC;
  --hab-far-hill-bottom: #B1D0EB;
  --hab-far-hill-sheen: #B6D6EE;

  --hab-mid-hill-top: #5E8EB8;
  --hab-mid-hill-bottom: #84B1D3;
  --hab-mid-hill-sheen: #99C1DF;

  --hab-far-bank-top: #609D7F;
  --hab-far-bank-bottom: #3E7662;
  --hab-tree-dark: #457E69;
  --hab-tree-mid: #58947A;
  --hab-tree-light: #74B08F;

  --hab-water-0: #76B4E5;
  --hab-water-1: #4A8BC7;
  --hab-water-2: #336BA6;
  --hab-water-3: #26548A;
  --hab-shore-shadow: #356D72;
  --hab-reflect-0: #FFF5D4;
  --hab-reflect-1: #D7EEFF;
  --hab-reflect-opacity: 0.34;
  --hab-water-stroke: #E9F6FF;

  --hab-stone-0: #DFE6F0;
  --hab-stone-1: #C1CDE0;
  --hab-stone-2: #7B90AE;
  --hab-stone-highlight: #F4F8FD;
  --hab-stone-shadow: #4A648A;
  --hab-contact-shadow: #1D3158;
  --hab-pebble-warm-0: #E2E4EC;
  --hab-pebble-warm-1: #9CA9BE;
  --hab-pebble-cool-0: #C9D5E4;
  --hab-pebble-cool-1: #7B8FA9;

  --hab-fg-bank-top: #48826C;
  --hab-fg-bank-bottom: #244A40;
  --hab-reed-dark: #316353;
  --hab-reed-mid: #3D7862;
  --hab-reed-light: #4D8D72;
  --hab-cattail-dark: #7A573F;
  --hab-cattail-light: #856147;
  --hab-leaf-dark: #3B725E;
  --hab-leaf-mid: #529175;
  --hab-leaf-light: #67A484;

  position: relative;
  width: 100%;
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  background: #89C8F8;
  isolation: isolate;
  overflow: hidden;
}

/* ===== Morning (05:00–10:59): Peach-blue sunrise, fresh greens, turquoise water ===== */
.habitat.env-morning {
  --hab-cloud-top: #FFFDF9;
  --hab-cloud-bottom: #FFE4CC;
  --hab-cloud-horizon: #FFF3E5;
  --hab-cloud-opacity: 0.96;

  --hab-mist-top: #FFEAD8;
  --hab-mist-mid: #FFF2E4;
  --hab-mist-bottom: #FFF8F0;

  --hab-far-hill-top: #99BBD8;
  --hab-far-hill-bottom: #C8D9EA;
  --hab-far-hill-sheen: #E8E3E8;

  --hab-mid-hill-top: #6B9AB1;
  --hab-mid-hill-bottom: #98C0CE;
  --hab-mid-hill-sheen: #C7DFDF;

  --hab-far-bank-top: #6EB48A;
  --hab-far-bank-bottom: #498A6D;
  --hab-tree-dark: #4D9271;
  --hab-tree-mid: #65AA85;
  --hab-tree-light: #8DD4A6;

  --hab-water-0: #76C7CF;
  --hab-water-1: #4AA2B5;
  --hab-water-2: #337D97;
  --hab-water-3: #265F7C;
  --hab-shore-shadow: #337477;
  --hab-reflect-0: #FFE4B8;
  --hab-reflect-1: #FCE7D2;
  --hab-reflect-opacity: 0.48;
  --hab-water-stroke: #FFF4E6;

  --hab-stone-0: #ECE8E4;
  --hab-stone-1: #CFD3DC;
  --hab-stone-2: #8B9BB2;
  --hab-stone-highlight: #FFF9EF;
  --hab-stone-shadow: #4D6C86;
  --hab-contact-shadow: #1D3554;
  --hab-pebble-warm-0: #EEEAE4;
  --hab-pebble-warm-1: #ABB2C0;
  --hab-pebble-cool-0: #D1DDE6;
  --hab-pebble-cool-1: #829BB0;

  --hab-fg-bank-top: #549679;
  --hab-fg-bank-bottom: #2C5B4D;
  --hab-reed-dark: #3B755F;
  --hab-reed-mid: #4B8F72;
  --hab-reed-light: #5EA784;
  --hab-cattail-dark: #846046;
  --hab-cattail-light: #936D50;
  --hab-leaf-dark: #438169;
  --hab-leaf-mid: #5FA683;
  --hab-leaf-light: #79BE98;
}

/* ===== Evening (17:00–18:59): Golden hour peach/pink/lavender, purple mountains ===== */
.habitat.env-evening {
  --hab-cloud-top: #FFECE0;
  --hab-cloud-bottom: #F2B5B5;
  --hab-cloud-horizon: #FFE2C8;
  --hab-cloud-opacity: 0.94;

  --hab-mist-top: #F7C2B6;
  --hab-mist-mid: #FFD6B8;
  --hab-mist-bottom: #FFE5C6;

  --hab-far-hill-top: #7A699E;
  --hab-far-hill-bottom: #AB8FB9;
  --hab-far-hill-sheen: #E8B5BA;

  --hab-mid-hill-top: #5C5080;
  --hab-mid-hill-bottom: #8873A1;
  --hab-mid-hill-sheen: #DAA7AF;

  --hab-far-bank-top: #5E786B;
  --hab-far-bank-bottom: #3D5451;
  --hab-tree-dark: #4B655D;
  --hab-tree-mid: #647C6A;
  --hab-tree-light: #C4AC7B;

  --hab-water-0: #8B84B8;
  --hab-water-1: #60649B;
  --hab-water-2: #41497D;
  --hab-water-3: #2C3561;
  --hab-shore-shadow: #3E4668;
  --hab-reflect-0: #FFD398;
  --hab-reflect-1: #F4A59B;
  --hab-reflect-opacity: 0.56;
  --hab-water-stroke: #FFE4C2;

  --hab-stone-0: #E7DAD3;
  --hab-stone-1: #BCA8B2;
  --hab-stone-2: #766884;
  --hab-stone-highlight: #FFE7C4;
  --hab-stone-shadow: #4D4569;
  --hab-contact-shadow: #251F42;
  --hab-pebble-warm-0: #E6D4CC;
  --hab-pebble-warm-1: #9A8799;
  --hab-pebble-cool-0: #C6BBCF;
  --hab-pebble-cool-1: #776E8E;

  --hab-fg-bank-top: #4B6A5F;
  --hab-fg-bank-bottom: #29403E;
  --hab-reed-dark: #3B5B51;
  --hab-reed-mid: #4F705E;
  --hab-reed-light: #6E8264;
  --hab-cattail-dark: #745143;
  --hab-cattail-light: #89614D;
  --hab-leaf-dark: #455D54;
  --hab-leaf-mid: #6C8368;
  --hab-leaf-light: #969B6D;
}

/* ===== Night (19:00–04:59): Midnight indigo, subtle violet aurora, soft moonlight ===== */
.habitat.env-night {
  --hab-cloud-top: #506194;
  --hab-cloud-bottom: #334270;
  --hab-cloud-horizon: #4D5E8F;
  --hab-cloud-opacity: 0.42;

  --hab-mist-top: #314270;
  --hab-mist-mid: #3D5084;
  --hab-mist-bottom: #475C92;

  --hab-far-hill-top: #293660;
  --hab-far-hill-bottom: #3B4B78;
  --hab-far-hill-sheen: #5A70A6;

  --hab-mid-hill-top: #1E2C50;
  --hab-mid-hill-bottom: #30416C;
  --hab-mid-hill-sheen: #4E669A;

  --hab-far-bank-top: #25454B;
  --hab-far-bank-bottom: #182F38;
  --hab-tree-dark: #1D3741;
  --hab-tree-mid: #284952;
  --hab-tree-light: #3E6472;

  --hab-water-0: #30497D;
  --hab-water-1: #223763;
  --hab-water-2: #18284B;
  --hab-water-3: #121E3A;
  --hab-shore-shadow: #152540;
  --hab-reflect-0: #D2E3FF;
  --hab-reflect-1: #8BA8E2;
  --hab-reflect-opacity: 0.36;
  --hab-water-stroke: #BDD4FA;

  --hab-stone-0: #8597B8;
  --hab-stone-1: #5E6F91;
  --hab-stone-2: #364564;
  --hab-stone-highlight: #CADAF7;
  --hab-stone-shadow: #1D2944;
  --hab-contact-shadow: #0F172B;
  --hab-pebble-warm-0: #7B8BA8;
  --hab-pebble-warm-1: #485673;
  --hab-pebble-cool-0: #697C9E;
  --hab-pebble-cool-1: #3A4B6B;

  --hab-fg-bank-top: #234346;
  --hab-fg-bank-bottom: #142830;
  --hab-reed-dark: #1B363D;
  --hab-reed-mid: #24474F;
  --hab-reed-light: #315960;
  --hab-cattail-dark: #4F3D3B;
  --hab-cattail-light: #5E4845;
  --hab-leaf-dark: #1A373E;
  --hab-leaf-mid: #274B52;
  --hab-leaf-light: #346066;
}

/* Smooth GPU-composited sky backdrop crossfade */
.habitat-sky-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 0;
  opacity: 0;
  transition: opacity 0.9s ease;
}

.habitat-sky-layer.active {
  opacity: 1;
}

.sky-morning {
  background:
    radial-gradient(ellipse 76% 58% at 84% 26%, rgba(255, 224, 178, 0.72) 0%, transparent 66%),
    radial-gradient(ellipse 68% 52% at 14% 12%, rgba(164, 212, 248, 0.56) 0%, transparent 68%),
    linear-gradient(180deg, #98C9F2 0%, #C6E0F6 34%, #F4D8CE 70%, #FFE8D4 100%);
}

.sky-daytime {
  background: linear-gradient(180deg, #5BA8EB 0%, #89C8F8 36%, #BDE2FD 68%, #DFF1FE 100%);
}

.sky-evening {
  background:
    radial-gradient(ellipse 74% 58% at 12% 8%, rgba(164, 144, 214, 0.76) 0%, transparent 68%),
    radial-gradient(ellipse 72% 54% at 88% 18%, rgba(238, 152, 174, 0.64) 0%, transparent 68%),
    radial-gradient(ellipse 84% 54% at 76% 64%, rgba(255, 206, 148, 0.84) 0%, transparent 66%),
    linear-gradient(180deg, #9B8ECA 0%, #DB9DB7 38%, #F5B9A9 72%, #FFE1B8 100%);
}

.sky-night {
  background:
    radial-gradient(ellipse 80% 42% at 22% 16%, rgba(124, 102, 192, 0.34) 0%, transparent 68%),
    radial-gradient(ellipse 74% 38% at 78% 28%, rgba(88, 122, 198, 0.30) 0%, transparent 70%),
    radial-gradient(ellipse 64% 34% at 50% 48%, rgba(114, 96, 178, 0.22) 0%, transparent 70%),
    linear-gradient(180deg, #16203E 0%, #1F2D57 38%, #2C3668 72%, #31416F 100%);
}

/* Smooth SVG color transitions across time boundaries */
.hab-stop {
  transition: stop-color 0.85s ease, stop-opacity 0.85s ease;
}

.hab-fill {
  transition: fill 0.85s ease;
}

.hab-stroke {
  transition: stroke 0.85s ease;
}

.habitat-clouds {
  opacity: var(--hab-cloud-opacity);
  transition: opacity 0.85s ease;
}

/* Celestial fade transitions */
.celestial-group {
  opacity: 0;
  transition: opacity 0.9s ease;
}

.habitat.env-morning .celestial-morning,
.habitat.env-daytime .celestial-daytime,
.habitat.env-evening .celestial-evening,
.habitat.env-night .celestial-night {
  opacity: 1;
}

.night-syncy-halo,
.evening-lantern-ground {
  opacity: 0;
  transition: opacity 0.9s ease;
}

.habitat.env-night .night-syncy-halo {
  opacity: 1;
}

.habitat.env-evening .evening-lantern-ground {
  opacity: 1;
}

.night-fireflies {
  opacity: 0;
  transition: opacity 0.9s ease;
}

.habitat.env-night .night-fireflies {
  opacity: 1;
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
  transition: filter 0.85s ease;
}

.habitat.env-morning .habitat-host {
  filter: drop-shadow(0 6px 12px rgba(96, 74, 62, 0.14));
}

.habitat.env-evening .habitat-host {
  filter: drop-shadow(0 8px 14px rgba(68, 42, 74, 0.2));
}

.habitat.env-night .habitat-host {
  filter: drop-shadow(0 0 18px rgba(186, 208, 255, 0.26)) drop-shadow(0 8px 14px rgba(10, 16, 36, 0.42));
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

/* Lightweight, restrained ambient animations */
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

.habitat.env-night .star-a {
  animation: star-twinkle 4.8s ease-in-out infinite;
}

.habitat.env-night .star-b {
  animation: star-twinkle 6.2s ease-in-out 1.4s infinite;
}

.habitat.env-night .star-c {
  animation: star-twinkle 5.5s ease-in-out 2.6s infinite;
}

.firefly {
  transform-box: fill-box;
  transform-origin: center;
}

.habitat.env-night .firefly-a {
  animation: firefly-float 7.5s ease-in-out infinite;
}

.habitat.env-night .firefly-b {
  animation: firefly-float 9.2s ease-in-out 1.8s infinite reverse;
}

.habitat.env-night .firefly-c {
  animation: firefly-float 8.4s ease-in-out 3.1s infinite;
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

@keyframes star-twinkle {
  0%, 100% { opacity: 0.48; }
  50% { opacity: 0.98; }
}

@keyframes firefly-float {
  0%, 100% { transform: translate(0, 0); opacity: 0.42; }
  50% { transform: translate(4px, -7px); opacity: 0.92; }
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
  .habitat-sky-layer,
  .hab-stop,
  .hab-fill,
  .hab-stroke,
  .habitat-clouds,
  .celestial-group,
  .night-syncy-halo,
  .evening-lantern-ground,
  .night-fireflies,
  .habitat-host {
    transition: none;
  }

  .cloud,
  .water-ripple,
  .reed-cluster-left,
  .reed-cluster-right,
  .star,
  .firefly {
    animation: none !important;
  }
}
</style>
