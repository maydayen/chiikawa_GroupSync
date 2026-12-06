<script setup>
import LoginHabitat from '../welcome/LoginHabitat.vue'

// phase: 'morning' | 'afternoon' | 'sunset' | 'night'
defineProps({
  phase: { type: String, default: 'afternoon' }
})

// Deterministic star field across the sky band (viewBox 0 0 480 220)
const stars = [
  [24, 18, 1.4], [58, 44, 1], [92, 12, 1.6], [130, 58, 1.1], [156, 26, 1.3],
  [188, 8, 1], [214, 40, 1.5], [248, 20, 1.1], [272, 66, 1.2], [300, 14, 1.4],
  [330, 46, 1], [352, 84, 1.2], [376, 28, 1.5], [402, 60, 1], [428, 16, 1.3],
  [452, 52, 1.2], [40, 84, 1], [110, 92, 1.2], [170, 108, 1], [228, 96, 1.3],
  [284, 112, 1], [338, 118, 1.2], [418, 100, 1.1], [466, 92, 1.3], [70, 130, 1],
  [146, 148, 1.1], [262, 150, 1], [382, 142, 1.2], [206, 170, 1], [314, 178, 1.1],
  [444, 168, 1], [98, 186, 1.2], [180, 196, 1], [358, 196, 1.1]
]
</script>

<template>
  <div class="syncy-wallpaper" :class="`phase-${phase}`" aria-hidden="true">
    <LoginHabitat class="wallpaper-scene" :show-mascot="false" />

    <!-- Sky darkening / warmth tint per time of day -->
    <div class="wallpaper-tint"></div>

    <!-- Night-only star field & moon -->
    <svg v-if="phase === 'night'" class="wallpaper-stars" viewBox="0 0 480 220" preserveAspectRatio="xMidYMin slice">
      <g fill="#FFFFFF">
        <circle
          v-for="([x, y, r], i) in stars"
          :key="i"
          :cx="x"
          :cy="y"
          :r="r"
          :opacity="0.5 + ((i * 7) % 5) / 10"
          class="star"
          :style="{ animationDelay: `${(i % 9) * 0.35}s` }"
        />
      </g>
    </svg>
    <svg v-if="phase === 'night'" class="wallpaper-moon" viewBox="0 0 60 60">
      <circle cx="30" cy="30" r="26" fill="#FFF8DC" opacity="0.16" />
      <circle cx="30" cy="30" r="16" fill="#F6F1DC" />
      <circle cx="24" cy="25" r="3.4" fill="#E3DCC0" opacity="0.8" />
      <circle cx="34" cy="34" r="2.4" fill="#E3DCC0" opacity="0.65" />
    </svg>
  </div>
</template>

<style scoped>
.syncy-wallpaper {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: 0;
  border-radius: inherit;
  overflow: hidden;
  pointer-events: none;
}

.wallpaper-scene {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

/* The login habitat centers its scene vertically; fill the card instead */
.wallpaper-scene :deep(.habitat) {
  position: absolute;
  inset: 0;
  height: 100%;
}

.wallpaper-tint {
  position: absolute;
  inset: 0;
  transition: background 0.6s ease;
}

/* Per-phase sky tint & scene filter */
.phase-morning .wallpaper-tint {
  background: linear-gradient(180deg, rgba(255, 214, 150, 0.20), rgba(255, 255, 255, 0) 60%);
}
.phase-morning .wallpaper-scene { filter: brightness(1.03); }

.phase-afternoon .wallpaper-tint {
  background: linear-gradient(180deg, rgba(186, 230, 253, 0.12), rgba(255, 255, 255, 0) 55%);
}

.phase-sunset .wallpaper-tint {
  background: linear-gradient(180deg, rgba(251, 146, 60, 0.30), rgba(129, 79, 168, 0.22) 55%, rgba(30, 41, 88, 0.26));
}
.phase-sunset .wallpaper-scene { filter: saturate(1.18) hue-rotate(-8deg) brightness(0.95); }

.phase-night .wallpaper-tint {
  background: linear-gradient(180deg, rgba(15, 23, 64, 0.60), rgba(13, 26, 68, 0.52) 60%, rgba(8, 18, 48, 0.64));
}
.phase-night .wallpaper-scene { filter: brightness(0.72) saturate(0.8); }

.wallpaper-stars,
.wallpaper-moon {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 68%;
}

.wallpaper-moon {
  inset: auto;
  top: 9%;
  right: 16%;
  width: 44px;
  height: 44px;
}

.star {
  animation: star-twinkle 3.2s ease-in-out infinite;
}

@keyframes star-twinkle {
  0%, 100% { opacity: 0.35; }
  50% { opacity: 0.95; }
}

@media (prefers-reduced-motion: reduce) {
  .star { animation: none !important; }
}
</style>
