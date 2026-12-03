<script setup>
import Syncy from './Syncy.vue'
defineProps({ state: { type: String, default: 'normal' } })
defineEmits(['activate'])
</script>
<template><Syncy class="otter" :status="state === 'sleeping' ? 'resting' : state" @activate="$emit('activate', $event)" /></template>
