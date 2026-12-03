<script setup>
import { computed, ref, onBeforeUnmount } from 'vue'
const props=defineProps({status:{type:String,default:'normal'}})
const emit=defineEmits(['activate'])
const reacting=ref(false)
let timer
const signal=computed(()=>({normal:'',thinking:'…',success:'✓',warning:'!',urgent:'!',resting:'z'})[props.status] || '')
function activate(){reacting.value=false;requestAnimationFrame(()=>{reacting.value=true});clearTimeout(timer);timer=setTimeout(()=>{reacting.value=false},700);emit('activate')}
onBeforeUnmount(()=>clearTimeout(timer))
</script>
<template>
 <button type="button" class="syncy-3d" :class="[status,{reacting}]" :aria-label="`Syncy: ${status}. Activate to replay reaction`" @click="activate">
  <img src="/assets/syncy-3d.png" width="1280" height="1280" alt="" decoding="async" draggable="false">
  <span v-if="signal" class="syncy-signal" aria-hidden="true">{{signal}}</span>
 </button>
</template>
<style scoped>
.syncy-3d{position:relative;display:inline-block;background:none;border:0;padding:0;aspect-ratio:1;vertical-align:middle;isolation:isolate;cursor:pointer}
.syncy-3d img{display:block;width:100%;height:100%;object-fit:contain;transition:transform .3s cubic-bezier(.2,.7,.3,1);user-select:none}
.syncy-3d:hover img{transform:translateY(-3px) rotate(-2deg)}
.syncy-signal{position:absolute;top:16%;right:5%;width:24px;height:24px;display:grid;place-items:center;background:#e9f1f8;color:#456280;border:2px solid #fff;border-radius:50%;font-size:14px;font-weight:700;box-shadow:0 3px 12px #334b6310}
.warning .syncy-signal,.urgent .syncy-signal{background:#f4e5c5;color:#87632b}.success .syncy-signal{background:#dcefe5;color:#33634f}
.resting img{opacity:.8}.reacting img{animation:syncy-hello .65s cubic-bezier(.2,.7,.3,1)}
@keyframes syncy-hello{0%,100%{transform:translateY(0) rotate(0)}30%{transform:translateY(-7px) rotate(-4deg)}65%{transform:translateY(-2px) rotate(3deg)}}
@media(prefers-reduced-motion:reduce){.syncy-3d img{transition:none}.syncy-3d:hover img{transform:none}.reacting img{animation:none}}
</style>
