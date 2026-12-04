<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import Icon from '../../components/Icon.vue'
import Otter from '../../components/Otter.vue'
import './welcome-premium.css'
const organized = ref(false), arranging = ref(false), switching = ref(false), settling = ref(false)
const stage = ref(null), play = ref(null)
const nodes = new Map()
let animations = [], disposed = false, settled = 0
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
// Cache each card's scattered tilt once at mount: .organized zeroes --angle,
// so reading it during the organised state would return 0deg and flatten the
// reverse animation. The static .item-* stylesheet values are the source of
// truth for the scattered rotation.
const scatteredTilts=new Map()
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
function cancelMotion(){ animations.forEach(a=>a.cancel()); animations=[] }
async function arrange(){
 // State machine: scattered -> organising -> organised, or organised ->
 // resetting -> scattered. One transition at a time; rapid clicks are ignored.
 if(arranging.value||switching.value) return
 switching.value=true
 settling.value=!reduced()
 cancelMotion()
 clearTimeout(settled)
 // Release focus while its visual position moves; restore it without scrolling below.
 play.value?.blur()
 const goingOrganized=!organized.value
 const elements=[...nodes.values()]
 const first=elements.map(el=>el.getBoundingClientRect())
 // Use the cached scattered tilts (recorded at mount): reading --angle during
 // the organised state would return 0deg and flatten the reverse animation.
 const tilts=elements.map(el=>scatteredTilts.get(el.dataset.cardId)||0)
 arranging.value=true; organized.value=goingOrganized
 stage.value?.style.setProperty('--px','0'); stage.value?.style.setProperty('--py','0')
 await nextTick()
 if(disposed) return
 if(!reduced()) {
  // Magnetic docking as one continuous motion: position, rotation and size
  // are animated in a single keyframe track so there is no visible phase
  // boundary — the card glides while straightening (or re-tilting) and
  // adapting its shape, arriving at position, angle and dimensions together.
  // Rotation targets the card's own --angle custom property, so the tilt
  // resolves from the same source the scattered CSS uses and the reverse
  // animation lands already tilted (no two-step posture correction).
  // No transform scale is used anywhere: size changes are layout dimensions,
  // so text, icons and avatars keep their natural proportions throughout.
  animations=elements.map((el,index)=>{
   const end=el.getBoundingClientRect(),start=first[index]
   const dx=start.left-end.left,dy=start.top-end.top
   const drift=Math.min(Math.abs(dx),Math.abs(dy))*0.06
   // goingOrganized: start tilted (scattered angle), straighten to 0.
   // going scattered: start straight (0), tilt to the scattered angle.
   const fromRot=goingOrganized?tilts[index]:0
   const toRot=goingOrganized?0:tilts[index]
   return el.animate([
    {transform:`translate3d(${dx}px,${dy}px,0) rotate(${fromRot}deg)`,width:start.width+'px',offset:0,easing:'cubic-bezier(.3,.6,.4,1)'},
    {transform:`translate3d(${dx*.55+drift*-0.5}px,${dy*.55+drift*-1}px,0) rotate(${fromRot+(toRot-fromRot)*.5}deg)`,width:(start.width+(end.width-start.width)*.35)+'px',offset:.62,easing:'cubic-bezier(.22,1,.36,1)'},
    {transform:`translate3d(0,0,0) rotate(${toRot}deg)`,width:end.width+'px',offset:1}
   ],{duration:820,delay:index*38,fill:'backwards'})
  })
 }
 // Supporting text and CTA fade back in from 350ms (their own CSS delays
 // stagger them to ~400/500ms) — removing .settling triggers those
 // transitions while the cards are still moving.
 const fadeBack=setTimeout(()=>{if(!disposed)settling.value=false},reduced()?0:350)
 // One click-lock from the click covers the whole transformation (~1.5s:
 // glide 900ms + stagger + dock) so rapid clicks can never desync the
 // states. The transition always stops in the reached state — the user
 // decides when to run it again.
 const hold=reduced()?0:1500
 settled=setTimeout(()=>{
  if(disposed) return
  clearTimeout(fadeBack)
  animations=[]; arranging.value=false; switching.value=false
  play.value?.focus({preventScroll:true})
 },hold)
}
// Nav "How it works": bring the hero explanation into view without starting
// the animation — the demonstration stays user-controlled.
function scrollToHero(){
 stage.value?.scrollIntoView({behavior:'smooth',block:'start'})
}
function scrollToFeatures(){
 document.getElementById('features')?.scrollIntoView({behavior:'smooth',block:'start'})
}
onMounted(()=>{
 // Record each card's scattered tilt from its computed style while the
 // scattered CSS is guaranteed to be active (pre-first-transition).
 nextTick(()=>{
  if(disposed) return
  nodes.forEach((el,id)=>{scatteredTilts.set(id,parseFloat(getComputedStyle(el).getPropertyValue('--angle'))||0)})
 })
})
onBeforeUnmount(()=>{disposed=true;cancelMotion();clearTimeout(settled)})
</script>
<template>
 <div class="welcome-page welcome-premium">
  <section ref="stage" class="gs-stage" :class="{organized,arranging,'stage-switching':switching,settling}" aria-label="Interactive GroupSync preview">
   <div class="gs-aurora aurora-one" aria-hidden="true"></div><div class="gs-aurora aurora-two" aria-hidden="true"></div>
   <nav class="gs-nav" aria-label="Welcome navigation"><RouterLink to="/" class="gs-wordmark">GroupSync<span>.</span></RouterLink><div><a href="#features" @click.prevent="scrollToFeatures">Features</a><button class="nav-link" type="button" @click="seeHowItWorks">How it works</button><RouterLink to="/login">Sign in</RouterLink><RouterLink class="gs-nav-action" to="/login">Get started</RouterLink></div></nav>
   <div class="gs-copy">
    <span class="gs-eyebrow"><span></span>{{organized?'A shared plan. A clear next step.':'A little less chaos. A lot more together.'}}</span>
    <Transition name="gs-headline">
     <h1 v-if="!organized" key="scattered">Less chaos.<br><span>More together.</span></h1><h1 v-else key="organized">Everything <span>in sync.</span></h1>
    </Transition>
    <p>{{organized?'One workspace. One schedule. Everyone on the same page.':"Bring your team's tasks, schedules and deadlines together in one shared workspace."}}</p>
    <div class="gs-actions"><RouterLink to="/login" class="gs-primary">Get started</RouterLink><button ref="play" :disabled="arranging" :aria-expanded="organized" aria-controls="gs-workspace" @click="arrange"><Icon :name="organized?'RotateCcw':'Play'" :size="16"/>{{organized?'Start over':'See how it works'}}</button></div>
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
   <p class="sr-only" role="status">{{arranging?(organized?'Scattering back to the start.':'Guiding each task to its place.'):organized?'Calendar, tasks, deadlines and team are now organized.':'Ten project items, ready to come together.'}}</p>
  </section>
  <section class="welcome-companion" id="features" aria-label="GroupSync features">
   <div class="companion-orbit" aria-hidden="true"></div>
   <span class="welcome-note">Built for better collaboration</span>
   <h2>Great teamwork starts<br>with everyone in sync.</h2>
   <p>Everything your team needs to plan, collaborate and move forward, together.</p>
   <div class="feature-grid">
    <article class="feature-card"><span class="feature-icon"><Icon name="ListTodo"/></span><h3>Stay on track</h3><p>Assign tasks, track progress and keep every contribution visible.</p></article>
    <article class="feature-card"><span class="feature-icon"><Icon name="CalendarDays"/></span><h3>Find time together</h3><p>Coordinate schedules, find shared availability and plan meetings.</p></article>
    <article class="feature-card"><span class="feature-icon"><Icon name="Users"/></span><h3>Make every effort count</h3><p>Understand individual contributions and keep workloads balanced.</p></article>
    <article class="feature-card"><span class="feature-icon"><Icon name="Wallet"/></span><h3>Share resources fairly</h3><p>Manage group expenses, budgets and shared resources in one place.</p></article>
    <article class="feature-card"><span class="feature-icon"><Icon name="Sparkles"/></span><h3>Meet Syncy</h3><p>Get helpful guidance, stay on top of deadlines and keep your project moving.</p></article>
    <article class="feature-card"><span class="feature-icon"><Icon name="LayoutDashboard"/></span><h3>One shared workspace</h3><p>Keep your team connected with a clear view of what happens next.</p></article>
   </div>
  </section>

  <section class="welcome-final-cta" aria-label="Get started with GroupSync">
   <h2>Your next great project<br>starts here.</h2>
   <p>Less chasing. More doing. Better together.</p>
   <div class="gs-actions"><RouterLink to="/login" class="gs-primary">Get started</RouterLink><RouterLink to="/login" class="gs-secondary">Sign in</RouterLink></div>
  </section>

  <footer class="welcome-footer"><span class="welcome-brand">GroupSync.</span><span>Stay connected. Stay in sync.</span><span class="footer-links"><RouterLink to="/login">Sign in</RouterLink><RouterLink to="/login">Get started</RouterLink></span></footer>
 </div>
</template>
