import { defineStore } from 'pinia'
import { progress, overdue, mascotState } from './metrics'

export const useProjectStore = defineStore('project', {
  state: () => ({
    displayName: '',
    selected: 'campus',
    today: '2026-12-01',
    members: [
      { name: 'You', initials: 'YL', color: '#5c79a4' },
      { name: 'Amelia', initials: 'AT', color: '#9a85b6' },
      { name: 'Marcus', initials: 'ML', color: '#629a91' },
      { name: 'Sarah', initials: 'SK', color: '#c69a5c' }
    ],
    projects: [
      { id: 'campus', name: 'Sustainable Campus', course: 'ENV302 · Group assignment', due: 'Dec 08, 2026', budget: 500 },
      { id: 'studio', name: 'Design Studio', course: 'DES201 · Team project', due: 'Dec 15, 2026', budget: 200 }
    ],
    tasks: [
      { id: 1, project: 'campus', title: 'Complete student survey analysis', owner: 'Amelia', due: '2026-11-30', status: 'In progress', priority: 'High' },
      { id: 2, project: 'campus', title: 'Design the final presentation', owner: 'You', due: '2026-12-03', status: 'In progress', priority: 'High' },
      { id: 3, project: 'campus', title: 'Write sustainability recommendations', owner: 'Marcus', due: '2026-12-04', status: 'To do', priority: 'Medium' },
      { id: 4, project: 'campus', title: 'Review report against the rubric', owner: 'Sarah', due: '2026-12-06', status: 'Review', priority: 'Medium' },
      ...['Research campus energy use', 'Draft the project proposal', 'Collect student responses', 'Outline the final report', 'Compare case studies', 'Define project objectives'].map((title, i) => ({
        id: i + 5,
        project: 'campus',
        title,
        owner: ['You', 'Amelia', 'Marcus', 'Sarah'][i % 4],
        due: '2026-11-28',
        status: 'Done',
        priority: 'Medium'
      })),
      { id: 101, project: 'studio', title: 'Create low-fidelity wireframes', owner: 'You', due: '2026-12-05', status: 'In progress', priority: 'High' },
      { id: 102, project: 'studio', title: 'Conduct user usability testing', owner: 'Sarah', due: '2026-12-09', status: 'To do', priority: 'Medium' },
      { id: 103, project: 'studio', title: 'Finalize design system palette', owner: 'Amelia', due: '2026-11-29', status: 'Done', priority: 'Low' }
    ],
    expenses: [
      { id: 1, project: 'campus', name: 'Presentation materials', owner: 'You', amount: 48, date: '2026-11-28' },
      { id: 2, project: 'campus', name: 'Survey printing', owner: 'Marcus', amount: 32, date: '2026-11-29' },
      { id: 3, project: 'campus', name: 'Prototype supplies', owner: 'Sarah', amount: 105, date: '2026-11-30' },
      { id: 4, project: 'studio', name: 'Figma & icon assets', owner: 'You', amount: 25, date: '2026-11-30' }
    ],
    meetings: [],
    notice: '',
    assistantOpen: false
  }),
  getters: {
    project: (s) => s.projects.find((p) => p.id === s.selected),
    projectTasks: (s) => s.tasks.filter((t) => t.project === s.selected),
    projectExpenses: (s) => s.expenses.filter((e) => e.project === s.selected),
    completion() {
      return progress(this.projectTasks)
    },
    late() {
      return overdue(this.projectTasks, this.today)
    },
    mood() {
      return mascotState(this.projectTasks, this.today)
    },
    spent() {
      return this.projectExpenses.reduce((sum, e) => sum + e.amount, 0)
    }
  },
  actions: {
    notify(message) {
      this.notice = message
    },
    addTask(task) {
      this.tasks.push({
        status: 'To do',
        ...task,
        id: Date.now(),
        project: this.selected
      })
      this.notify('Task added to the project.')
    },
    updateTask(id, updates) {
      const target = this.tasks.find((t) => t.id === id)
      if (target) {
        Object.assign(target, updates)
        this.notify('Task updated.')
      }
    },
    deleteTask(id) {
      const index = this.tasks.findIndex((t) => t.id === id)
      if (index > -1) {
        this.tasks.splice(index, 1)
        this.notify('Task removed.')
      }
    },
    addExpense(expense) {
      this.expenses.push({ ...expense, id: Date.now(), project: this.selected })
      this.notify('Expense recorded in this demo.')
    },
    resetNotice() {
      this.notice = ''
    }
  }
})