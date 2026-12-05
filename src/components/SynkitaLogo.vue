<script setup>
defineProps({
  size: { type: Number, default: 28 }
})
</script>

<template>
  <svg
    class="synkita-logo"
    :width="Math.round(size * 1.14)"
    :height="size"
    viewBox="0 0 64 56"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <path
      d="M15 17 C7 15 4.5 23 11 28 C9 43 18 49 32 49 C46 49 55 43 53 28 C59.5 23 57 15 49 17 C43 7.5 21 7.5 15 17 Z"
      stroke="#223457"
      stroke-width="4.4"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
    <path
      d="M20 24.5 H26 M38 24.5 H44"
      stroke="#223457"
      stroke-width="3.6"
      stroke-linecap="round"
    />
    <circle cx="23" cy="33.5" r="3" fill="#223457" />
    <circle cx="41" cy="33.5" r="3" fill="#223457" />
  </svg>
</template>

<style scoped>
.synkita-logo {
  display: block;
  flex-shrink: 0;
  background: transparent;
}
</style>
