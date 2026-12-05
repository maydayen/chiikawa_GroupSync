<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import Icon from '../../components/Icon.vue'
import Otter from '../../components/Otter.vue'
import './welcome-premium.css'
const organized = ref(false), arranging = ref(false)
const play = ref(null)
const nodes = new Map()
let animations = [], snapshots = [], disposed = false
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
// Freeze only presentation properties for the short, local content handoff.
// The moving wrapper never scales; both versions retain their natural metrics.
const snapshotProperties = `display box-sizing width height padding margin border border-radius
 background color box-shadow font-size font-weight line-height letter-spacing text-align white-space
 flex-direction flex-wrap flex-grow flex-shrink flex-basis align-items justify-content gap opacity`.split(/\s+/)
function captureCard(el) {
 const surface=el.querySelector('.gs-surface'), rect=surface.getBoundingClientRect()
 const transform=new DOMMatrixReadOnly(getComputedStyle(el).transform)
 const styles=[surface,...surface.querySelectorAll('*')].map(node=>{
  // SVG paths inherit unchanged icon styling; only freeze the root SVG box.
  if(node.namespaceURI==='http://www.w3.org/2000/svg' && node.localName!=='svg') return null
  const style=getComputedStyle(node)
  return snapshotProperties.map(p=>`${p}:${style.getPropertyValue(p)}`).join(';')
 })
 const surfaceStyle=getComputedStyle(surface)
 return {el,surface,styles,x:rect.left+rect.width/2,y:rect.top+rect.height/2,
  width:rect.width,height:rect.height,
  radius:surfaceStyle.borderRadius,padding:surfaceStyle.padding,
  angle:Math.atan2(transform.b,transform.a)*180/Math.PI}
}
function createSnapshot({surface,styles}) {
 const clone=surface.cloneNode(true)
 ;[clone,...clone.querySelectorAll('*')].forEach((node,index)=>{
  if(styles[index]) node.style.cssText=styles[index]
 })
 clone.setAttribute('aria-hidden','true')
 clone.inert=true
 clone.classList.add('gs-card-snapshot')
 clone.style.backdropFilter='none'
 return clone
}
function finishMotion() {
 // Completed movement has committed its final transform. Cancel the filled
 // effects before handing control back to the identical resting CSS.
 animations.forEach(animation=>animation.cancel())
 nodes.forEach(el=>el.style.removeProperty('transform'))
 animations=[]
 snapshots.forEach(node=>node.remove())
 snapshots=[]
}
async function arrange(){
 if(arranging.value) return
 play.value?.blur()
 const moving=!reduced(), goingOrganized=!organized.value
 // All source reads precede the one layout change; all destination reads
 // precede animation writes. No layout measurement occurs during movement.
 const cards=moving?[...nodes.values()].map(captureCard):[]
 arranging.value=true; organized.value=goingOrganized
 await nextTick()
 if(disposed) return
 if(moving) {
  const destinations=cards.map(({el,surface})=>{
   const rect=surface.getBoundingClientRect()
   const style=getComputedStyle(surface)
   return {x:rect.left+rect.width/2,y:rect.top+rect.height/2,
    width:rect.width,height:rect.height,
    radius:style.borderRadius,padding:style.padding,
    angle:parseFloat(getComputedStyle(el).getPropertyValue('--angle'))||0}
  })
  const duration=goingOrganized?820:580, stagger=goingOrganized?10:5
  const started=document.timeline.currentTime
  cards.forEach((card,index)=>{
   const end=destinations[index], {el,surface}=card, clone=createSnapshot(card)
   el.append(clone); snapshots.push(clone)
   const target=`translate3d(0,0,0) rotate(${end.angle}deg)`
   const timing={duration,delay:index*stagger,fill:'both',easing:'cubic-bezier(.3,.1,.2,1)'}
   const movement=el.animate([
    {transform:`translate3d(${card.x-end.x}px,${card.y-end.y}px,0) rotate(${card.angle}deg)`},
    {transform:target}
   ],timing)
   // True shape morph on the travelling shell: width, height, border radius
   // and padding interpolate continuously from the source pill geometry to
   // the destination card geometry while the wrapper glides and rotates.
   // The clone is absolutely positioned, so its resizing never triggers
   // page-wide layout; its frozen inner content keeps natural proportions.
   const morph=clone.animate([
    {width:card.width+'px',height:card.height+'px',borderRadius:card.radius,padding:card.padding,offset:0,easing:'cubic-bezier(.3,.1,.2,1)'},
    {width:end.width+'px',height:end.height+'px',borderRadius:end.radius,padding:end.padding,offset:1}
   ],timing)
   // Secondary inner blocks that only exist in one state crossfade briefly;
   // the shell, title and identifying icon stay visible the whole way.
   const extras=clone.querySelectorAll('.gs-mini-week,.gs-mini-checklist,.gs-people,.gs-card-title>span')
   const extrasFade=extras.length?clone.animate(
    [{opacity:1},{opacity:1,offset:.35},{opacity:.25,offset:.65},{opacity:1}],{...timing,easing:'linear'}):null
   ;[movement,morph,extrasFade].forEach(animation=>{if(animation){animation.startTime=started;animations.push(animation)}})
   movement.finished.then(()=>{if(!disposed)el.style.transform=target}).catch(()=>{})
  })
  await Promise.allSettled(animations.map(animation=>animation.finished))
 }
 if(disposed) return
 finishMotion()
 arranging.value=false
 await nextTick()
 if(!disposed) play.value?.focus({preventScroll:true})
}
function resize(){ finishMotion() }
function scrollToFeatures(){
 document.getElementById('features')?.scrollIntoView({behavior:'smooth',block:'start'})
}
onMounted(()=>window.addEventListener('resize',resize,{passive:true}))
onBeforeUnmount(()=>{disposed=true;finishMotion();window.removeEventListener('resize',resize)})
</script>
<template>
 <div class="welcome-page welcome-premium">
  <section class="gs-stage" :class="{organized,arranging}" aria-label="Interactive Synkita preview">
   <nav class="gs-nav" aria-label="Welcome navigation"><RouterLink to="/" class="gs-wordmark">Synkita<span>.</span></RouterLink><div><a href="#features" @click.prevent="scrollToFeatures">Features</a><button class="nav-link" type="button" @click="arrange">How it works</button><RouterLink to="/login">Sign in</RouterLink><RouterLink class="gs-nav-action" to="/login">Get started</RouterLink></div></nav>
   <div class="gs-copy">
    <Transition name="gs-headline"><span :key="String(organized)" class="gs-eyebrow"><span></span>{{organized?'A shared plan. A clear next step.':'A little less chaos. A lot more together.'}}</span></Transition>
    <Transition name="gs-headline">
     <h1 v-if="!organized" key="scattered">Less chaos.<br><span>More together.</span></h1><h1 v-else key="organized">Everything <span>in sync.</span></h1>
    </Transition>
    <Transition name="gs-headline"><p :key="String(organized)">{{organized?'One workspace. One schedule. Everyone on the same page.':"Bring your team's tasks, schedules and deadlines together in one shared workspace."}}</p></Transition>
    <div class="gs-actions"><RouterLink to="/login" class="gs-primary">Get started</RouterLink><button ref="play" :disabled="arranging" :aria-expanded="organized" aria-controls="gs-workspace" @click="arrange"><Icon :name="organized?'RotateCcw':'Play'" :size="16"/>{{organized?'Start over':'See how it works'}}</button></div>
   </div>
   <div class="gs-workspace-frame" :class="{visible:organized}" aria-hidden="true"><div><span class="gs-mini-brand">Synkita.</span><span>YOUR TEAM WORKSPACE</span><span class="gs-frame-state">In sync</span></div></div>
   <div id="gs-workspace" class="gs-deck" :aria-busy="arranging">
    <section v-for="group in groups" :key="group.id" class="gs-slot" :class="'slot-'+group.id" :aria-label="group.label">
     <span v-show="organized && group.id==='deadlines'" class="gs-slot-label">Upcoming deadlines</span>
     <article v-for="item in group.items" :key="item.id" :ref="el=>bind(item.id,el)" class="gs-card" :class="['item-'+item.id,'tone-'+item.tone,{'is-panel':item.kind}]" :data-card-id="item.id">
      <div class="gs-idle"><div class="gs-surface"><div class="gs-card-title"><Icon :name="item.icon" :size="17"/><strong>{{item.title}}</strong><span v-if="item.meta">{{item.meta}}</span></div>
       <div v-if="item.kind==='schedule'" class="gs-mini-week"><span v-for="(day,i) in ['M','T','W','T','F']" :key="i" :class="{today:i===1}">{{day}}<b>{{i+7}}</b></span></div>
       <div v-if="item.kind==='checklist'" class="gs-mini-checklist"><span><Icon name="CheckCircle2" :size="14"/>Research complete</span><i><b></b></i></div>
       <div v-if="item.kind==='team'" class="gs-people"><span v-for="(person,i) in ['YL','AT','ML','SK']" :key="person" :class="'person-'+i">{{person}}</span><small>Different strengths.<br><b>One shared goal.</b></small></div>
      </div></div>
     </article>
    </section>
   </div>
   <div class="gs-syncy"><Otter :state="arranging?'thinking':organized?'success':'normal'"/><span>{{organized?'Together, we have got this.':'A little help from Syncy.'}}</span></div>
   <p class="sr-only" role="status">{{arranging?(organized?'Guiding each task to its place.':'Scattering back to the start.'):organized?'Calendar, tasks, deadlines and team are now organized.':'Ten project items, ready to come together.'}}</p>
  </section>
  <section class="welcome-companion" id="features" aria-label="Synkita features">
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

  <section class="welcome-final-cta" aria-label="Get started with Synkita">
   <h2>Your next great project<br>starts here.</h2>
   <p>Less chasing. More doing. Better together.</p>
   <div class="gs-actions"><RouterLink to="/login" class="gs-primary">Get started</RouterLink><RouterLink to="/login" class="gs-secondary">Sign in</RouterLink></div>
  </section>

  <footer class="welcome-footer"><span class="welcome-brand">Synkita.</span><span>Stay connected. Stay in sync.</span><span class="footer-links"><RouterLink to="/login">Sign in</RouterLink><RouterLink to="/login">Get started</RouterLink></span></footer>
 </div>
</template>
