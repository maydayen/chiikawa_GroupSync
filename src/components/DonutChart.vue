<script setup>
import {computed, ref} from 'vue'
const props=defineProps({
 title:{type:String,default:'Team Budget by Category'},
 // items: [{label, value}] — value in RM
 items:{type:Array,default:()=>[]},
 centerLabel:{type:String,default:'Total spent'},
 centerValue:{type:String,default:''},
 // currently selected category (highlighted), or ''
 activeCategory:{type:String,default:''},
 total:{type:Number,default:0}
})
const emit=defineEmits(['select'])
const PALETTE=['#34D399','#6366F1','#FBBF24','#FB7185','#A5B4FC','#5EEAD4']
// Fallback only: items that carry an explicit color (e.g. Budget page's
// progress palette) keep it so segments and legend dots stay in sync.
const TAU=Math.PI*2,SIZE=220,CX=SIZE/2,CY=SIZE/2,R=88,INNER=56
const GAP_ANGLE=0.028 // radians of white gap between slices
const hover=ref('')

const slices=computed(()=>{
 const items=props.items.filter(i=>Number(i.value)>0)
 const total=items.reduce((sum,i)=>sum+i.value,0)
 if(!total)return []
 let start=-Math.PI/2 // begin at 12 o'clock
 return items.map((item,idx)=>{
  const frac=item.value/total
  const sweep=frac*TAU
  const single=items.length===1
  const a0=start+(single?0:GAP_ANGLE/2), a1=start+sweep-(single?0:GAP_ANGLE/2)
  start+=sweep
  const large=sweep-GAP_ANGLE>Math.PI?1:0
  const x0=CX+R*Math.cos(a0), y0=CY+R*Math.sin(a0)
  const x1=CX+R*Math.cos(a1), y1=CY+R*Math.sin(a1)
  const xi0=CX+INNER*Math.cos(a1), yi0=CY+INNER*Math.sin(a1)
  const xi1=CX+INNER*Math.cos(a0), yi1=CY+INNER*Math.sin(a0)
  const mid=a0+(a1-a0)/2
  const labelR=(R+INNER)/2
  return {
   ...item,color:item.color||PALETTE[idx%PALETTE.length],percent:Math.round(frac*100),fullCircle:single,
   path:`M ${x0} ${y0} A ${R} ${R} 0 ${large} 1 ${x1} ${y1} L ${xi0} ${yi0} A ${INNER} ${INNER} 0 ${large} 0 ${xi1} ${yi1} Z`,
   labelX:CX+labelR*Math.cos(mid), labelY:CY+labelR*Math.sin(mid),
   showLabel:frac>=0.09 && (a1-a0)>GAP_ANGLE
  }
 })
})
const overallTotal=computed(()=>props.total||props.items.reduce((t,i)=>t+i.value,0))
function money(v){return 'RM '+Number(v).toFixed(2)}
function pick(label){emit('select',label)}
</script>
<template>
 <div class="donut-widget">
  <h3 class="donut-title">{{title}}</h3>
  <div class="donut-body">
   <div class="donut-chart-wrap">
    <svg :width="SIZE" :height="SIZE" viewBox="0 0 220 220" role="img" aria-label="Donut chart of team budget by category">
     <g v-if="!slices.length">
      <circle :cx="CX" :cy="CY" :r="R" class="donut-empty-ring"/>
      <circle :cx="CX" :cy="CY" :r="INNER" class="donut-empty-hole"/>
      <text :x="CX" :y="CY" text-anchor="middle" class="donut-center-label">No data yet</text>
     </g>
     <g v-else>
      <circle v-if="slices.length===1" :cx="CX" :cy="CY" :r="(R+INNER)/2" fill="transparent" :stroke="slices[0].color" :stroke-width="R-INNER" />
      <path v-else v-for="(s,i) in slices" :key="i" :d="s.path" :fill="s.color" class="donut-slice"
        :class="{active:activeCategory===s.label, dim:hover&&hover!==s.label}"
        @click="pick(s.label)" @mouseenter="hover=s.label" @mouseleave="hover=''">
       <title>{{s.label}} · {{money(s.value)}} ({{s.percent}}%) — click to filter</title>
      </path>
      <g v-for="(s,i) in slices" :key="'l'+i">
       <text v-if="s.showLabel" :x="s.labelX" :y="s.labelY+4" text-anchor="middle" class="donut-slice-label" style="pointer-events:none">{{s.percent}}%</text>
      </g>
      <text :x="CX" :y="CY-4" text-anchor="middle" class="donut-center-label">{{centerLabel}}</text>
      <text :x="CX" :y="CY+14" text-anchor="middle" class="donut-center-value">{{centerValue||money(overallTotal)}}</text>
     </g>
    </svg>
   </div>
   <ul class="donut-legend">
    <li v-for="(s,i) in slices" :key="i" class="donut-legend-row"
      :class="{active:activeCategory===s.label, dim:hover&&hover!==s.label}"
      @click="pick(s.label)" @mouseenter="hover=s.label" @mouseleave="hover=''">
     <span class="donut-dot" :style="{background:s.color}"></span>
     <span class="donut-name">{{s.label}}</span>
     <span class="donut-pct">{{s.percent}}%</span>
     <strong class="donut-value">{{money(s.value)}}</strong>
    </li>
    <li v-if="!slices.length" class="donut-empty">No expenses recorded yet.</li>
   </ul>
  </div>
 </div>
</template>
