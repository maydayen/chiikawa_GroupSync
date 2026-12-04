<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import Icon from '../../components/Icon.vue'
import Otter from '../../components/Otter.vue'
import './welcome-premium.css'
const audience = ref('team'), organized = ref(false), arranging = ref(false), switching = ref(false), settling = ref(false)
const stage = ref(null), play = ref(null)
const nodes = new Map()
let animations = [], frame = 0, disposed = false, settled = 0
const groups = [
 {id:'calendar',label:'Weekly calendar',items:[
  {id:'schedule',title:'Weekly Schedule',icon:'CalendarDays',tone:'blue',kind:'schedule'},
  {id:'meeting',title:'Team Meeting',meta:'Tue / 10:00',icon:'Users',tone:'blue'},
  {id:'discussion',title:'Group Discussion',meta:'Wed / 14:00',icon:'MessageSquare',tone:'purple'},
  {id:'room',title:'Book Room',meta:'Thu / 09:00',icon:'CalendarDays',tone:'mint'}]},
 {id:'tasks',label:'Project tasks',items:[
  {id:'checklist',title:'Project Checklist',icon:'ListTodo',tone:'purple',kind:'checklist'},
  {id:'design',title:'Design UI',meta:'In progress',icon:'CheckCircle2',tone:'purple'},
  {id:'slides',title:'Draft Slides',meta:'To do',icon:'FileText',tone:'blue'}]},
 {id:'deadlines',label:'Upcoming deadlines',items:[
  {id:'deadline',title:'Assignment Deadline',meta:'Friday / 5 PM',icon:'Clock3',tone:'rose'},
  {id:'proposal',title:'Submit Proposal',meta:'Tomorrow',icon:'FileText',tone:'amber'}]},
 {id:'team',label:'Team collaboration',items:[
  {id:'team',title:'Team Members',icon:'Users',tone:'blue',kind:'team'}]}
]
function bind(id,node){ if(node) nodes.set(id,node); else nodes.delete(id) }
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
function cancelMotion(){ animations.forEach(a=>a.cancel()); animations=[]; cancelAnimationFrame(frame) }
async function arrange(){
 // Debounce: ignore clicks while any part of the transition (headline
 // crossfade, card motion or the replay pause) is still in flight.
 if(arranging.value||switching.value) return
 switching.value=true
 settling.value=!reduced()
 cancelMotion()
 clearTimeout(settled)
 // Release focus while its visual position moves; restore it without scrolling below.
 play.value?.blur()
 // Capture the direction before flipping: true when this click replays the
 // organised demonstration back to scattered first.
 const replaying=organized.value
 const elements=[...nodes.values()]
 const first=elements.map(el=>el.getBoundingClientRect())
 arranging.value=true; organized.value=!organized.value
 stage.value?.style.setProperty('--px','0'); stage.value?.style.setProperty('--py','0')
 await nextTick()
 if(disposed) return
 if(!reduced()) {
  animations=elements.map((el,index)=>{
   const end=el.getBoundingClientRect(),start=first[index]
   const dx=start.left-end.left,dy=start.top-end.top,sx=start.width/end.width,sy=start.height/end.height
   return el.animate([
    {transform:`translate(${dx}px,${dy}px) scale(${sx},${sy})`,offset:0},
    {transform:'translate(0,-3px) scale(1.012)',offset:.84},
    {transform:'translate(0,0) scale(1)',offset:1}
   ],{duration:1400,delay:index*55,easing:'cubic-bezier(.22,.75,.18,1)',fill:'backwards'})
  })
 }
 // Supporting text and CTA fade back in from 350ms (their own CSS delays
 // stagger them to ~400/500ms) — removing .settling triggers those
 // transitions while the cards are still moving.
 const fadeBack=setTimeout(()=>{if(!disposed)settling.value=false},reduced()?0:350)
 // The click lock covers the whole transformation so rapid clicks can never
 // desync the states. A replay holds a little longer so the scattered
 // state can breathe before the demonstration runs again automatically.
 const hold=reduced()?0:(replaying?2200:1600)
 settled=setTimeout(()=>{
  if(disposed) return
  clearTimeout(fadeBack)
  animations=[]; arranging.value=false
  if(replaying&&!reduced()){
   // Replay demo: release the lock, let the scattered state breathe for a
   // beat, then run the organised demonstration again automatically — the
   // loop stays continuous and intentional without overlapping animations.
   switching.value=false
   settled=setTimeout(()=>{if(!disposed)arrange()},600)
   return
  }
  switching.value=false
  play.value?.focus({preventScroll:true})
 },hold)
}
function pointer(event){
 if(organized.value||arranging.value||reduced()||event.pointerType!=='mouse')return
 const box=stage.value.getBoundingClientRect(),x=(event.clientX-box.left)/box.width-.5,y=(event.clientY-box.top)/box.height-.5
 cancelAnimationFrame(frame)
 frame=requestAnimationFrame(()=>{stage.value?.style.setProperty('--px',String(x));stage.value?.style.setProperty('--py',String(y))})
}
function resetPointer(){stage.value?.style.setProperty('--px','0');stage.value?.style.setProperty('--py','0')}
onMounted(()=>window.addEventListener('resize',cancelMotion,{passive:true}))
onBeforeUnmount(()=>{disposed=true;cancelMotion();clearTimeout(settled);window.removeEventListener('resize',cancelMotion)})
</script>
<template>
 <div class="welcome-page welcome-premium">
  <section ref="stage" class="gs-stage" :class="{organized,arranging,'stage-switching':switching,settling}" @pointermove="pointer" @pointerleave="resetPointer" aria-label="Interactive GroupSync preview">
   <div class="gs-aurora aurora-one" aria-hidden="true"></div><div class="gs-aurora aurora-two" aria-hidden="true"></div><div class="gs-cursor-light" aria-hidden="true"></div>
   <nav class="gs-nav" aria-label="Welcome navigation"><RouterLink to="/" class="gs-wordmark">GroupSync<span>.</span></RouterLink><div><RouterLink to="/login">Sign in</RouterLink><RouterLink class="gs-nav-action" to="/login">Explore workspace</RouterLink></div></nav>
   <div class="gs-copy">
    <span class="gs-eyebrow"><span></span>{{organized?'A shared plan. A clear next step.':'A little less chaos. A lot more together.'}}</span>
    <Transition name="gs-headline">
     <h1 v-if="!organized" key="scattered">Less chaos.<br><span>More together.</span></h1><h1 v-else key="organized">Everything <span>in sync.</span></h1>
    </Transition>
    <p>{{organized?'One workspace. One schedule. Everyone on the same page.':"Bring your team's tasks, schedules and deadlines together in one shared workspace."}}</p>
    <div class="gs-actions"><RouterLink to="/login" class="gs-primary">Find your flow</RouterLink><button ref="play" :disabled="arranging" :aria-expanded="organized" aria-controls="gs-workspace" @click="arrange"><Icon :name="organized?'RotateCcw':'Play'" :size="16"/>{{arranging?'Bringing it together...':organized?'Replay demo':'See how it works'}}</button></div>
   </div>
   <div class="gs-workspace-frame" :class="{visible:organized}" aria-hidden="true"><div><span class="gs-mini-brand">GroupSync.</span><span>YOUR TEAM WORKSPACE</span><span class="gs-frame-state">In sync</span></div></div>
   <div id="gs-workspace" class="gs-deck" :aria-busy="arranging">
    <section v-for="group in groups" :key="group.id" class="gs-slot" :class="'slot-'+group.id" :aria-label="group.label">
     <span v-show="organized && group.id==='deadlines'" class="gs-slot-label">Upcoming deadlines</span>
     <article v-for="(item,index) in group.items" :key="item.id" :ref="el=>bind(item.id,el)" class="gs-card" :class="['item-'+item.id,'tone-'+item.tone,{'is-panel':item.kind}]" :data-card-id="item.id" :style="{'--delay':(-index*1.7)+'s'}">
      <div class="gs-parallax"><div class="gs-surface"><div class="gs-card-title"><Icon :name="item.icon" :size="17"/><strong>{{item.title}}</strong><span v-if="item.meta">{{item.meta}}</span></div>
       <div v-if="item.kind==='schedule'" class="gs-mini-week"><span v-for="(day,i) in ['M','T','W','T','F']" :key="i" :class="{today:i===1}">{{day}}<b>{{i+7}}</b></span></div>
       <div v-if="item.kind==='checklist'" class="gs-mini-checklist"><span><Icon name="CheckCircle2" :size="14"/>Research complete</span><i><b></b></i></div>
       <div v-if="item.kind==='team'" class="gs-people"><span v-for="(person,i) in ['YL','AT','ML','SK']" :key="person" :class="'person-'+i">{{person}}</span><small>Different strengths.<br><b>One shared goal.</b></small></div>
      </div></div>
     </article>
    </section>
   </div>
   <div class="gs-syncy"><Otter :state="arranging?'thinking':organized?'success':'normal'"/><span>{{organized?'Together, we have got this.':'A little help from Syncy.'}}</span></div>
   <p class="sr-only" role="status">{{arranging?(organized?'Scattering back to the start.':'Organizing your project.'):organized?'Calendar, tasks, deadlines and team are now organized.':'Ten project items, ready to come together.'}}</p>
  </section>
  <section class="welcome-companion" id="how-it-works"><div class="companion-orbit" aria-hidden="true"></div><span class="welcome-note">A friendly face in your corner.</span><h2>A little clarity.<br>A lot more together.</h2><p>Syncy keeps the next step in sight,<br>so your team has space to do its best work.</p><div class="audience-switch" aria-label="Choose your perspective"><button :class="{chosen:audience==='team'}" :aria-pressed="audience==='team'" @click="audience='team'">For the whole team</button><button :class="{chosen:audience==='you'}" :aria-pressed="audience==='you'" @click="audience='you'">For your peace of mind</button></div><p class="audience-description" aria-live="polite">{{audience==='team'?'A shared plan everyone can see, with space for every contribution.':'Know what matters today, without keeping it all in your head.'}}</p><div class="welcome-principles"><div><Icon name="ListTodo"/><h3>A clear next step</h3><p>Give every task an owner and room to move forward.</p></div><div><Icon name="CalendarDays"/><h3>Time, well shared</h3><p>Bring meetings and milestones into one calendar.</p></div><div><Icon name="Sparkles"/><h3>A thoughtful check-in</h3><p>See project signals without another wall of messages.</p></div></div><RouterLink class="button primary" to="/login">Meet your workspace</RouterLink><small class="welcome-demo-note">Explore the demo. No account needed.</small></section>
  <footer class="welcome-footer"><span class="welcome-brand">GroupSync.</span><span>Stay connected. Stay in sync.</span><RouterLink to="/login">Enter demo</RouterLink></footer>
 </div>
</template>
