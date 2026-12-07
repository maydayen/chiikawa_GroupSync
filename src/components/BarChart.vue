<script setup>
import {computed, ref, onMounted, onBeforeUnmount} from 'vue'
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
const PAD={top:16,bottom:26,left:8,right:8}
const MIN_W=240,DEFAULT_W=320,HEIGHT=180

// The chart fills the space left by the sidebar/legend, so its width must be
// measured from the container rather than hardcoded — otherwise collapsing the
// sidebar or resizing the window leaves the SVG mis-sized or overflowing.
const body=ref(null)
const bodyW=ref(0)
let resizeObserver=null
onMounted(()=>{
 if(!('ResizeObserver' in window))return
 resizeObserver=new ResizeObserver(entries=>{
  for(const entry of entries)bodyW.value=entry.contentRect.width
 })
 if(body.value)resizeObserver.observe(body.value)
})
onBeforeUnmount(()=>{resizeObserver?.disconnect();resizeObserver=null})

const stacked=computed(()=>bodyW.value>0&&bodyW.value<430)
// In stacked mode the legend drops below the chart, so the SVG gets the full
// row width; otherwise it shares the row with the legend pills.
const legendW=computed(()=>stacked.value?0:Math.min(175,Math.max(0,bodyW.value*0.42)))
const WIDTH=computed(()=>{
 const usable=bodyW.value>0?bodyW.value-legendW.value-16:DEFAULT_W
 return Math.max(MIN_W,Math.round(usable))
})
const chartW=computed(()=>WIDTH.value-PAD.left-PAD.right)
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
 const slot=chartW.value/n
 const barW=Math.min(44,slot*0.55)
 const lineY=equalShareY.value
 return data.value.map((item,i)=>{
  const h=Math.max(3,(item.value/maxValue.value)*chartH)
  const x=PAD.left+slot*i+(slot-barW)/2
  const y=PAD.top+chartH-h
  // Nudge the value label up when it would sit on the dashed reference line
  let labelY=y-4
  if(lineY!==null&&Math.abs(labelY-lineY)<9)labelY=Math.min(labelY,lineY-10)
  return {...item,x,w:barW,h,y,labelY,color:item.color||'#7DA6F0',cx:x+barW/2,
   name:shortName(item.label,slot),
   share:props.items.length?Math.round(item.value/props.items.reduce((t,j)=>t+j.value,0)*100):0}
 })
})
// Dashed reference line: y position from the chart's own scale; drawn only
// when the share actually falls inside the plotting area.
const equalShareY=computed(()=>{
 if(!(props.equalShare>0)||props.equalShare>maxValue.value)return null
 return PAD.top+chartH-(props.equalShare/maxValue.value)*chartH
})
function money(v){return props.unit+' '+Number(v).toFixed(2)}
function shortMoney(v){return props.unit+' '+Number(v).toFixed(0)}
// Long member names are truncated to fit their slot instead of pushing bars
// together or spilling outside the SVG.
function shortName(label,slot){
 const max=Math.max(4,Math.floor(slot/6.5))
 if(!label||label.length<=max)return label
 return label.slice(0,max-1)+'…'
}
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
  <div v-else ref="body" class="bar-body" :class="{stacked}">
   <svg :width="WIDTH" :height="HEIGHT" :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" preserveAspectRatio="none" role="img" aria-label="Bar chart of expenses per person" class="bar-svg">
    <!-- Reference line renders first so bars and gridlines sit on top of it -->
    <line v-if="equalShareY!==null"
     :x1="PAD.left" :x2="WIDTH-PAD.right"
     :y1="equalShareY" :y2="equalShareY" class="equal-share-line"/>
    <line v-for="(g,i) in gridlines" :key="'g'+i" :x1="PAD.left" :y1="g.y" :x2="WIDTH-PAD.right" :y2="g.y" class="bar-gridline" stroke-width="1"/>
    <g v-for="(b,i) in barGeometry" :key="i" class="bar-group"
      :class="{active:activeLabel===b.label, dim:hover&&hover!==b.label}"
      @click="pick(b.label)" @mouseenter="hover=b.label" @mouseleave="hover=''">
     <rect :x="b.x" :y="b.y" :width="b.w" :height="b.h" :rx="5" :fill="b.color" class="bar-rect">
      <title>{{b.label}} · {{money(b.value)}} ({{b.share}}%) — click to filter</title>
     </rect>
     <text :x="b.cx" :y="b.labelY" text-anchor="middle" class="bar-value-label" style="pointer-events:none">{{shortMoney(b.value)}}</text>
     <text :x="b.cx" :y="HEIGHT-8" text-anchor="middle" class="bar-name-label" style="pointer-events:none">{{b.name}}</text>
    </g>
   </svg>
   <ul class="bar-legend">
    <li v-for="(b,i) in barGeometry" :key="'l'+i" class="bar-legend-row"
      :class="{active:activeLabel===b.label, dim:hover&&hover!==b.label}"
      @click="pick(b.label)" @mouseenter="hover=b.label" @mouseleave="hover=''">
     <span class="donut-dot" :style="{background:b.color}"></span>
     <span class="donut-name" :title="b.label">{{b.label}}</span>
     <strong class="donut-value">{{money(b.value)}}</strong>
    </li>
   </ul>

  </div>
 </div>
</template>
