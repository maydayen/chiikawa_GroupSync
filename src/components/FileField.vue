<script setup>
import { computed, ref } from 'vue'
import { FileText, Paperclip, X } from 'lucide-vue-next'

const props = defineProps({
  // File object currently attached (or null)
  file: { type: Object, default: null },
  // Display name when the caller tracks a name separately (e.g. parsed docs)
  fileName: { type: String, default: '' },
  // Human-readable size string, e.g. "1.2 MB" — shown when provided
  fileSize: { type: String, default: '' },
  // accept attribute for the hidden native input
  accept: { type: String, default: '' },
  // Instructional copy
  hint: { type: String, default: '' },
  formats: { type: String, default: '' },
  // Accessible label for the hidden input
  ariaLabel: { type: String, default: 'Attach a file' },
  disabled: { type: Boolean, default: false },
  compact: { type: Boolean, default: false }
})
const emit = defineEmits(['select', 'clear'])

const inputEl = ref(null)
const dragging = ref(false)
const displayName = computed(() => props.fileName || props.file?.name || '')
const hasFile = computed(() => Boolean(displayName.value))

function emitFile(file) {
  if (file) emit('select', file)
}
function onChange(event) {
  emitFile(event.target.files?.[0])
}
function onDrop(event) {
  dragging.value = false
  if (props.disabled) return
  emitFile(event.dataTransfer?.files?.[0])
}
function clear() {
  if (inputEl.value) inputEl.value.value = ''
  emit('clear')
}
function browse() {
  if (!props.disabled) inputEl.value?.click()
}
defineExpose({ open: browse })
</script>

<template>
  <div class="file-field" :class="{ compact, hasFile }">
    <input
      ref="inputEl"
      type="file"
      class="sr-only"
      :accept="accept || undefined"
      :aria-label="ariaLabel"
      :disabled="disabled"
      @change="onChange"
    >

    <div
      v-if="!hasFile"
      class="ff-dropzone"
      :class="{ dragging }"
      role="button"
      tabindex="0"
      :aria-label="ariaLabel"
      @click="browse"
      @keydown.enter.prevent="browse"
      @keydown.space.prevent="browse"
      @dragover.prevent="dragging = true"
      @dragleave.prevent="dragging = false"
      @drop.prevent="onDrop"
    >
      <span class="ff-icon" aria-hidden="true"><Paperclip :size="16" :stroke-width="1.8" /></span>
      <span class="ff-copy">
        <strong>Attach a file</strong>
        <small v-if="formats">{{ formats }}</small>
        <small v-else-if="hint">{{ hint }}</small>
      </span>
    </div>

    <div v-else class="ff-chip">
      <span class="ff-chip-icon" aria-hidden="true"><FileText :size="16" :stroke-width="1.8" /></span>
      <span class="ff-chip-meta">
        <strong>{{ displayName }}</strong>
        <small v-if="fileSize">{{ fileSize }}</small>
      </span>
      <button type="button" class="ff-remove" aria-label="Remove attached file" @click="clear">
        <X :size="14" :stroke-width="2" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<style>
.file-field {
  width: 100%;
  font-family: inherit;
}
.ff-dropzone {
  display: flex;
  align-items: center;
  gap: 11px;
  width: 100%;
  padding: 13px 15px;
  border: 1.5px dashed #c3cdf0;
  border-radius: 12px;
  background: #fbfcff;
  cursor: pointer;
  text-align: left;
  transition: border-color 150ms ease, background 150ms ease, box-shadow 150ms ease;
}
.ff-dropzone:hover,
.ff-dropzone.dragging {
  border-color: #8f82ee;
  background: #f5f3ff;
  box-shadow: 0 2px 10px rgba(143, 130, 238, 0.12);
}
.ff-dropzone:focus-visible {
  outline: none;
  border-color: #8f82ee;
  box-shadow: 0 0 0 3px rgba(143, 130, 238, 0.18);
}
.ff-icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 9px;
  background: linear-gradient(145deg, #e4edff, #ebe4ff);
  color: #3652ab;
  flex-shrink: 0;
}
.ff-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.ff-copy strong {
  font-size: 13px;
  font-weight: 600;
  color: #2c3a74;
}
.ff-copy small {
  font-size: 11.5px;
  color: #8a94b3;
  line-height: 1.4;
}
.ff-chip {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 13px;
  border: 1px solid #dbe3f6;
  border-radius: 12px;
  background: #f7f9ff;
}
.ff-chip-icon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: linear-gradient(145deg, #e4edff, #ebe4ff);
  color: #3652ab;
  flex-shrink: 0;
}
.ff-chip-meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}
.ff-chip-meta strong {
  font-size: 12.5px;
  font-weight: 600;
  color: #2c3a74;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ff-chip-meta small {
  font-size: 11px;
  color: #8a94b3;
}
.ff-remove {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #7d88ad;
  cursor: pointer;
  transition: background 150ms ease, color 150ms ease;
}
.ff-remove:hover {
  background: #ffe9e9;
  color: #a5484d;
}
.ff-remove:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3px rgba(143, 130, 238, 0.24);
}
.file-field.compact .ff-dropzone {
  padding: 9px 12px;
}
.file-field.compact .ff-icon {
  width: 28px;
  height: 28px;
}
.file-field.compact .ff-copy strong {
  font-size: 12px;
}
@media (prefers-reduced-motion: reduce) {
  .ff-dropzone,
  .ff-remove {
    transition: none !important;
  }
}
</style>
