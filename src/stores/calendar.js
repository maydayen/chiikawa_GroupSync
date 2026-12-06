import { defineStore } from 'pinia'
import { supabase, isDemoMode } from '../services/supabase.js'
import { eventToDb, eventFromDb } from './supabaseMaps.js'
import { planTaskEvents } from './planner.js'

function isUuid(val) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val || ''))
}

export const useCalendarStore=defineStore('calendar',{
 state:()=>({events:[
  {id:'kickoff',project:'campus',title:'Weekly team check-in',date:'2026-12-01',start:'09:00',end:'10:00',kind:'team',location:'Library · Room 2',note:'Share progress and decide the next step.'},
  {id:'focus',project:'campus',title:'Research & writing',date:'2026-12-01',start:'10:30',end:'12:00',kind:'personal',location:'',note:'A quiet block to bring the report together.'},
  {id:'review',project:'campus',title:'Design review',date:'2026-12-03',start:'14:00',end:'15:00',kind:'team',location:'Studio 4',note:'Review the presentation with the team.'},
  {id:'milestone',project:'campus',title:'First draft milestone',date:'2026-12-04',start:'11:00',end:'11:30',kind:'deadline',location:'',note:'Share a draft for team feedback.'}
 ]}),
 actions:{
  async loadFor(projectId){
    if(isDemoMode)return
    const{data,error}=await supabase.from('calendar_events').select('*').eq('project_id',projectId).order('date')
    if(error)return
    this.events=data.map(eventFromDb)
  },
  async save(event){
    const index=this.events.findIndex(e=>e.id===event.id)
    if(index>=0)this.events[index]={...event}
    else this.events.push({...event,id:crypto.randomUUID()})
    if(isDemoMode)return
    const stored=this.events.find(e=>e.title===event.title&&e.date===event.date&&e.start===event.start)
    const row={project_id:event.project,...eventToDb(event)}
    // Events edited before the realtime sync replaced their local id would hit
    // the update branch with an unknown id, silently matching 0 rows — then the
    // realtime reload restores the old version and the next edit inserts a
    // duplicate. Guard: only take the update branch when the id is a real DB uuid.
    const isRealDbId=event.id&&!String(event.id).startsWith('ai-task-')&&isUuid(String(event.id))
    if(isRealDbId){
      await supabase.from('calendar_events').update(eventToDb(event)).eq('id',event.id)
    }else{
      const{data}=await supabase.from('calendar_events').insert(row).select('*').single()
      if(data){
        this.events=this.events.filter(e=>e!==stored)
        const local=this.events.findIndex(e=>e.id===event.id)
        if(local>=0)this.events[local]=eventFromDb(data)
      }
    }
  },
  async remove(id){
    this.events=this.events.filter(e=>e.id!==id)
    if(isDemoMode)return
    await supabase.from('calendar_events').delete().eq('id',id)
  },
  async addPlannedTaskEvents(planned){
    this.events=[...this.events.filter(e=>!e.id.startsWith('ai-task-')||e.project!==planned.project),...planned.events]
    if(isDemoMode)return
    const rows=planned.events.map(e=>({project_id:planned.project,...eventToDb(e)}))
    if(rows.length){
      const{data}=await supabase.from('calendar_events').insert(rows).select('*')
      if(data){
        // Replace the local placeholder ids with the database ids so later
        // edits and deletes target real rows.
        const saved=data.map(eventFromDb)
        this.events=this.events.filter(e=>!String(e.id).startsWith('ai-task-')||e.project!==planned.project)
        this.events=[...this.events,...saved]
      }
    }
  }
 }
})
