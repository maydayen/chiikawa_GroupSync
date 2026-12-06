<script setup>
defineProps({
  size: { type: Number, default: 28 }
})
</script>

<template>
  <svg
    class="synkita-logo"
    :style="{ height: `${size}px` }"
    xmlns="http://www.w3.org/2000/svg"
    viewBox="3 8 94 76"
    fill="none"
    stroke="currentColor"
    stroke-width="4"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M15 38C3 28 10 17 23 24C37 5 63 5 77 24C90 17 97 28 85 38C91 50 92 65 81 73C69 83 31 83 19 73C8 65 9 50 15 38Z"/>
    <path d="M30 32H36M64 32H70M33 41V46M67 41V46"/>
    <path d="M45 54Q50 50 55 54L50 59Z" fill="currentColor" stroke-width="2"/>
    <path d="M50 59Q43 66 38 62M50 59Q57 66 62 62" stroke-width="3.2"/>
  </svg>
</template>

<style scoped>
.synkita-logo {
  display: block;
  width: auto;
  aspect-ratio: 94 / 76;
  flex-shrink: 0;
  color: var(--theme-sidebar-brand, #223457);
  background: transparent;
}
</style>
