import { defineStore } from 'pinia'
export const useCalendarStore=defineStore('calendar',{
 state:()=>({events:[
  {id:'kickoff',project:'campus',title:'Weekly team check-in',date:'2026-12-01',start:'09:00',end:'10:00',kind:'team',location:'Library · Room 2',note:'Share progress and decide the next step.'},
  {id:'focus',project:'campus',title:'Research & writing',date:'2026-12-01',start:'10:30',end:'12:00',kind:'focus',location:'',note:'A quiet block to bring the report together.'},
  {id:'review',project:'campus',title:'Design review',date:'2026-12-03',start:'14:00',end:'15:00',kind:'team',location:'Studio 4',note:'Review the presentation with the team.'},
  {id:'milestone',project:'campus',title:'First draft milestone',date:'2026-12-04',start:'11:00',end:'11:30',kind:'deadline',location:'',note:'Share a draft for team feedback.'}
 ]}),
 actions:{save(event){const index=this.events.findIndex(e=>e.id===event.id);if(index>=0)this.events[index]={...event};else this.events.push({...event,id:crypto.randomUUID()})},remove(id){this.events=this.events.filter(e=>e.id!==id)}}
})
