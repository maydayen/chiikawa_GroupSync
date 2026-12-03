<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import Icon from '../../components/Icon.vue'
import Otter from '../../components/Otter.vue'
import './welcome-premium.css'

const audience = ref('team')
const organized = ref(false)
const arranging = ref(false)
const scene = ref(null), composition = ref(null), previewHeading = ref(null), howButton = ref(null)
const checked = ref(['research']), reminderRead = ref(false), selectedDay = ref(1)
const cardNodes = new Map()
let animations = [], disposed = false
const cards = [
 { id:'deadlines', title:'Upcoming deadlines', icon:'Clock3', section:'Your next milestones', tone:'blue' },
 { id:'schedule', title:'Weekly schedule', icon:'CalendarDays', section:'Calendar', tone:'lavender' },
 { id:'checklist', title:'Project checklist', icon:'ListTodo', section:'Tasks', tone:'sage' },
 { id:'reminder', title:'Reminder', icon:'Bell', section:'Reminders', tone:'peach' },
 { id:'team', title:'Team members', icon:'Users', section:'Team workspace', tone:'blue' }
]
const weekdays=['T','W','T','F','S']
const dayNotes=['Research and planning','Time to bring ideas together','Team sync at 2:00 PM','A little room to focus','Review the week, together']
const team=[{initials:'YL',name:'You',role:'Design',color:'#667c9c'},{initials:'AT',name:'Amelia',role:'Research',color:'#a297b9'},{initials:'ML',name:'Marcus',role:'Writing',color:'#88a79a'},{initials:'SK',name:'Sarah',role:'Review',color:'#b9a38b'}]
function bindCard(id,node){if(node)cardNodes.set(id,node);else cardNodes.delete(id)}
function cancelMotion(){animations.forEach(animation=>animation.cancel());animations=[]}
function motionIsReduced(){return window.matchMedia('(prefers-reduced-motion: reduce)').matches}
async function arrangeCards(next=true){
 if(arranging.value)return
 if(organized.value===next){composition.value?.scrollIntoView({behavior:motionIsReduced()?'instant':'smooth',block:'start'});return}
 cancelMotion()
 const first=new Map([...cardNodes].map(([id,node])=>[id,node.getBoundingClientRect()]))
 arranging.value=true
 organized.value=next
 await nextTick()
 if(disposed)return
 if(!motionIsReduced()){
  animations=[...cardNodes].map(([id,node],index)=>{
   const start=first.get(id),end=node.getBoundingClientRect()
   return node.animate([
    {transform:`translate(${start.left-end.left}px, ${start.top-end.top}px) scale(${start.width/end.width}, ${start.height/end.height})`},
    {transform:'translate(0, 0) scale(1)'}
   ],{duration:780,delay:index*38,easing:'cubic-bezier(.22,1,.36,1)',fill:'backwards'})
  })
  await Promise.allSettled(animations.map(animation=>animation.finished))
 }
 if(disposed)return
 animations=[]
 arranging.value=false
 if(next){previewHeading.value?.focus({preventScroll:true});composition.value?.scrollIntoView({behavior:motionIsReduced()?'instant':'smooth',block:'start'})}
 else{howButton.value?.focus({preventScroll:true});scene.value?.scrollIntoView({behavior:motionIsReduced()?'instant':'smooth',block:'start'})}
}
onMounted(()=>window.addEventListener('resize',cancelMotion,{passive:true}))
onBeforeUnmount(()=>{disposed=true;cancelMotion();window.removeEventListener('resize',cancelMotion)})
</script>
<template>
 <div class="welcome-page welcome-premium">
  <section ref="scene" class="welcome-sky" :class="{'is-organized':organized,'is-arranging':arranging}">
   <div class="welcome-halo halo-blue" aria-hidden="true"></div><div class="welcome-halo halo-lavender" aria-hidden="true"></div>
   <nav class="welcome-nav" aria-label="Welcome navigation">
    <RouterLink to="/" class="welcome-brand"><span class="welcome-logo"><Icon name="RefreshCw" :size="18"/></span>GroupSync<span class="welcome-wordmark-dot">.</span></RouterLink>
    <div class="welcome-links"><button :disabled="arranging" @click="arrangeCards(true)">How it works</button><RouterLink to="/login">Sign in</RouterLink></div>
    <RouterLink to="/login" class="nav-cta">Explore the workspace</RouterLink>
   </nav>
   <div class="welcome-intro">
    <span class="welcome-eyebrow"><Icon name="Sparkles" :size="14"/>A little less chaos. A lot more together.</span>
    <h1>Less chaos.<br><span>More together.</span></h1>
    <p>One calm space for your group project.<br>Clear tasks, shared time, and a companion who keeps you in sync.</p>
    <div class="welcome-hero-actions"><RouterLink class="button welcome-primary" to="/login">Find your flow</RouterLink><button ref="howButton" class="button welcome-demo-control" :disabled="arranging" :aria-expanded="organized" aria-controls="welcome-workspace" @click="arrangeCards(true)"><span class="how-play" aria-hidden="true">▷</span>{{arranging?'Bringing it together…':'See how it works'}}</button><div class="hero-syncy"><Otter state="normal"/><span>Hi, I’m Syncy.</span></div></div>
    <span class="welcome-caption">A shared plan. A little peace of mind.</span>
   </div>
   <div ref="composition" id="welcome-workspace" class="card-composition" :class="{'organized-workspace':organized}" :aria-busy="arranging">
    <header v-show="organized" class="composition-heading"><div><span class="composition-kicker"><Icon name="RefreshCw" :size="14"/>ONE SHARED WORKSPACE</span><h2 ref="previewHeading" tabindex="-1">Everything finds its place.</h2><p>The same plans. A little more in sync.</p></div><button class="scatter-button" :disabled="arranging" @click="arrangeCards(false)"><Icon name="RotateCcw" :size="14"/>Scatter again</button></header>
    <div class="scene-cards">
     <article v-for="card in cards" :key="card.id" :ref="node=>bindCard(card.id,node)" class="scene-card" :class="`card-${card.id}`" :data-card-id="card.id" :aria-label="card.title">
      <div class="float-card" :class="`card-tone-${card.tone}`">
       <span v-show="organized" class="card-section-label">{{card.section}}</span>
       <header class="float-card-heading"><span class="card-icon"><Icon :name="card.icon" :size="16"/></span><h3>{{card.title}}</h3><span class="card-decoration" aria-hidden="true">···</span></header>
       <template v-if="card.id==='deadlines'"><div class="deadline-preview-row"><span class="deadline-date"><small>DEC</small><strong>08</strong></span><div><strong>Project proposal</strong><span>Final draft · 5:00 PM</span></div><span class="card-mini-badge">Soon</span></div><div class="deadline-preview-row secondary-deadline"><span class="deadline-date"><small>DEC</small><strong>12</strong></span><div><strong>Team presentation</strong><span>One step at a time.</span></div></div></template>
       <template v-else-if="card.id==='schedule'"><div class="mini-schedule-month"><span>December 2026</span><span>01–05</span></div><div class="mini-schedule-days"><button v-for="(day,index) in weekdays" :key="index" :aria-label="`Preview December ${index+1}`" :aria-pressed="selectedDay===index" :class="{selected:selectedDay===index}" @click="selectedDay=index"><span>{{day}}</span><strong>{{index+1}}</strong></button></div><div class="mini-week-grid" aria-label="Example weekly schedule"><div v-for="n in 5" :key="n" :class="{selected:selectedDay===n-1}" class="mini-week-column"></div><span class="mini-event event-research">Research</span><span class="mini-event event-team">Team sync</span><span class="mini-event event-review">Review</span></div><div class="mini-schedule-note"><span class="tiny-dot"></span>{{dayNotes[selectedDay]}}</div></template>
       <template v-else-if="card.id==='checklist'"><p class="card-project-name">Sustainable Campus <span>{{checked.length}}/3</span></p><label v-for="item in [{id:'research',label:'Gather the research'},{id:'draft',label:'Bring the story together'},{id:'review',label:'Review with the team'}]" :key="item.id" class="welcome-check"><input type="checkbox" v-model="checked" :value="item.id"><span>{{item.label}}</span></label><div class="checklist-progress"><span :style="{width:checked.length/3*100+'%'}"></span></div></template>
       <template v-else-if="card.id==='reminder'"><span class="reminder-time">{{reminderRead?'A LITTLE LESS TO THINK ABOUT':'A GENTLE HEADS-UP'}}</span><h4>{{reminderRead?'You’re all set.':'A little team time.'}}</h4><p>{{reminderRead?'Your team check-in is on your radar.':'Your project check-in starts in 30 minutes.'}}</p><button class="reminder-action" :aria-pressed="reminderRead" @click="reminderRead=!reminderRead"><Icon :name="reminderRead?'CheckCheck':'CheckCircle2'" :size="14"/>{{reminderRead?'Noted':'Got it, thanks'}}</button></template>
       <template v-else-if="card.id==='team'"><div class="welcome-team-avatars"><span v-for="member in team" :key="member.initials" :style="{background:member.color}" :title="member.name">{{member.initials}}</span></div><p>Different strengths.<br><strong>One shared goal.</strong></p><div v-show="organized" class="organized-team-members"><span v-for="member in team" :key="member.name"><strong>{{member.name}}</strong><small>{{member.role}}</small></span></div></template>
      </div>
     </article>
    </div>
    <div v-show="organized" class="composition-footer"><span><Icon name="CheckCircle2" :size="15"/>A place for every part of your project.</span><RouterLink to="/login">Explore your workspace</RouterLink></div>
   </div>
   <p class="arrangement-status sr-only" role="status">{{arranging?'Organizing your cards.':organized?'Your five cards are now organized into calendar, tasks, reminders, milestones, and team workspace sections.':'Five project cards, ready to come together.'}}</p>
   <div class="welcome-scene-foot" v-show="!organized"><span class="scene-foot-line"></span>Less chasing. More creating.<span class="scene-foot-line"></span></div>
  </section>
  <section class="welcome-companion" id="how-it-works"><div class="companion-orbit" aria-hidden="true"></div><span class="welcome-note">A friendly face in your corner.</span><h2>A little clarity.<br>A lot more together.</h2><p>Syncy keeps the next step in sight,<br>so your team has space to do its best work.</p><div class="audience-switch" aria-label="Choose your perspective"><button :class="{chosen:audience==='team'}" :aria-pressed="audience==='team'" @click="audience='team'">For the whole team</button><button :class="{chosen:audience==='you'}" :aria-pressed="audience==='you'" @click="audience='you'">For your peace of mind</button></div><p class="audience-description" aria-live="polite">{{audience==='team'?'A shared plan everyone can see, with space for every contribution.':'Know what matters today, without keeping it all in your head.'}}</p><div class="welcome-principles"><div><Icon name="ListTodo"/><h3>A clear next step</h3><p>Give every task an owner and room to move forward.</p></div><div><Icon name="CalendarDays"/><h3>Time, well shared</h3><p>Bring meetings and milestones into one calendar.</p></div><div><Icon name="Sparkles"/><h3>A thoughtful check-in</h3><p>See project signals without another wall of messages.</p></div></div><RouterLink class="button primary" to="/login">Meet your workspace</RouterLink><small class="welcome-demo-note">Explore the demo. No account needed.</small></section>
  <footer class="welcome-footer"><span class="welcome-brand"><Icon name="RefreshCw" :size="18"/>GroupSync</span><span>Stay connected. Stay in sync.</span><RouterLink to="/login">Enter demo</RouterLink></footer>
 </div>
</template>
