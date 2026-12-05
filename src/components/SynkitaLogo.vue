<script setup>
defineProps({
  size: { type: Number, default: 30 }
})
</script>

<template>
  <svg
    class="synkita-logo"
    :width="Math.round(size * 1.32)"
    :height="size"
    viewBox="0 0 280 206"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <path
      d="M52 64 Q36 52 22 65 Q7 81 30 100 Q19 127 28 153 Q42 188 140 188 Q238 188 252 153 Q261 127 250 100 Q273 81 258 65 Q244 52 228 64 Q198 16 140 16 Q82 16 52 64 Z"
      stroke="#223457"
      stroke-width="13"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
    <path
      d="M26 130 Q72 98 114 122 Q140 102 166 122 Q208 98 254 130"
      stroke="#223457"
      stroke-width="10.5"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
    <path
      d="M82 78 H102 M178 78 H198"
      stroke="#223457"
      stroke-width="11"
      stroke-linecap="round"
    />
    <path
      d="M79 104 Q92 88 105 104 M175 104 Q188 88 201 104"
      stroke="#223457"
      stroke-width="10.5"
      stroke-linecap="round"
    />
    <path
      d="M123 128 Q140 121 157 128 Q161 134 146 146 Q140 152 134 146 Q119 134 123 128 Z"
      fill="#223457"
    />
    <path
      d="M102 149 Q117 173 140 148 Q163 173 178 149"
      stroke="#223457"
      stroke-width="11"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
    <path
      d="M55 135 L78 142 M57 154 L76 157 M225 135 L202 142 M223 154 L204 157"
      stroke="#223457"
      stroke-width="9"
      stroke-linecap="round"
    />
  </svg>
</template>

<style scoped>
.synkita-logo {
  display: block;
  flex-shrink: 0;
  background: transparent;
}
</style>
