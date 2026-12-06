<script setup>
import {computed, ref} from 'vue'
 const props=defineProps({
 title:{type:String,default:'Spending by Person'},
 // items: [{label, value, color?}]
 items:{type:Array,default:()=>[]},
 unit:{type:String,default:'RM'},
 maxHint:{type:Number,default:0},
 equalShare:{type:Number,default:0},
 // currently selected member (highlighted), or ''
 activeLabel:{type:String,default:''}
})
const emit=defineEmits(['select'])
const PAD={top:14,bottom:26,left:8,right:8}
const WIDTH=320,HEIGHT=180
const chartW=WIDTH-PAD.left-PAD.right
const chartH=HEIGHT-PAD.top-PAD.bottom
const hover=ref('')

const data=computed(()=>props.items)
const maxValue=computed(()=>{
 const values=data.value.map(i=>i.value)
 const hint=props.maxHint>0?props.maxHint:0
 return Math.max(1,...values,hint)
})
const barGeometry=computed(()=>{
 const n=data.value.length
 if(!n)return []
 const slot=chartW/n
 const barW=Math.min(44,slot*0.55)
 return data.value.map((item,i)=>{
  const h=Math.max(3,(item.value/maxValue.value)*chartH)
  const x=PAD.left+slot*i+(slot-barW)/2
  return {...item,x,w:barW,h,y:PAD.top+chartH-h,color:item.color||'#7DA6F0',cx:x+barW/2,share:props.items.length?Math.round(item.value/props.items.reduce((t,j)=>t+j.value,0)*100):0}
 })
})
function money(v){return props.unit+' '+Number(v).toFixed(2)}
function shortMoney(v){return props.unit+' '+Number(v).toFixed(0)}
const gridlines=computed(()=>{
 const step=maxValue.value/3
 return [1,2,3].map(i=>({y:PAD.top+chartH-(i*step/maxValue.value)*chartH,label:shortMoney(i*step)}))
})
function pick(label){emit('select',label)}
</script>
<template>
 <div class="donut-widget">
  <h3 class="donut-title">{{title}}</h3>
  <div v-if="!barGeometry.length" class="bar-empty">No expenses recorded yet.</div>
  <div v-else class="bar-body">
   <svg :width="WIDTH" :height="HEIGHT" :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" role="img" aria-label="Bar chart of expenses per person" class="bar-svg">
    <g v-if="equalShare>0 && equalShare<=maxValue" class="equal-share-mark">
     <line :x1="PAD.left" :x2="WIDTH-PAD.right" :y1="PAD.top+chartH-(equalShare/maxValue)*chartH" :y2="PAD.top+chartH-(equalShare/maxValue)*chartH" class="equal-share-line"/>
     <text :x="WIDTH-PAD.right" :y="PAD.top+chartH-(equalShare/maxValue)*chartH-4" text-anchor="end" class="equal-share-label">Equal share · {{money(equalShare)}}</text>
    </g>
    <line v-for="(g,i) in gridlines" :key="'g'+i" :x1="PAD.left" :y1="g.y" :x2="WIDTH-PAD.right" :y2="g.y" class="bar-gridline" stroke-width="1"/>
    <g v-for="(b,i) in barGeometry" :key="i" class="bar-group"
      :class="{active:activeLabel===b.label, dim:hover&&hover!==b.label}"
      @click="pick(b.label)" @mouseenter="hover=b.label" @mouseleave="hover=''">
     <rect :x="b.x" :y="b.y" :width="b.w" :height="b.h" :rx="5" :fill="b.color" class="bar-rect">
      <title>{{b.label}} · {{money(b.value)}} ({{b.share}}%) — click to filter</title>
     </rect>
     <text :x="b.cx" :y="b.y-4" text-anchor="middle" class="bar-value-label" style="pointer-events:none">{{shortMoney(b.value)}}</text>
     <text :x="b.cx" :y="HEIGHT-8" text-anchor="middle" class="bar-name-label" style="pointer-events:none">{{b.label}}</text>
    </g>
   </svg>
   <ul class="bar-legend">
    <li v-for="(b,i) in barGeometry" :key="'l'+i" class="bar-legend-row"
      :class="{active:activeLabel===b.label, dim:hover&&hover!==b.label}"
      @click="pick(b.label)" @mouseenter="hover=b.label" @mouseleave="hover=''">
     <span class="donut-dot" :style="{background:b.color}"></span>
     <span class="donut-name">{{b.label}}</span>
     <strong class="donut-value">{{money(b.value)}}</strong>
    </li>
   </ul>

  </div>
 </div>
</template>
