<script setup>
import {computed, ref} from 'vue'
import {useProjectStore} from '../../stores/project'
import Panel from '../../components/Panel.vue'
import DonutChart from '../../components/DonutChart.vue'
import BarChart from '../../components/BarChart.vue'
import Icon from '../../components/Icon.vue'
import './donut.css'
const s=useProjectStore(),show=ref(false),editingId=ref(null),name=ref(''),owner=ref('You'),amount=ref(0),date=ref(s.today),receiptName=ref(''),receiptData=ref(''),receiptInput=ref(null),budgetEdit=ref(false),budgetValue=ref(0),category=ref('Materials'),customCategory=ref('')
const CATEGORIES=['Materials','Transport','Food & drinks','Software & services','Fees','Other']
const MAX_RECEIPT_BYTES=2*1024*1024

function openBudgetEdit(){budgetValue.value=s.project.budget;budgetEdit.value=true}
function saveBudget(){if(s.updateBudget(budgetValue.value))budgetEdit.value=false}

/* Group expenses by their saved category; keyword rules only cover legacy records without one */
const CATEGORY_RULES=[
 ['Materials',/material|supply|printing|poster|prototype|stationery|equip/i],
 ['Transport',/fare|transport|bus|petrol|parking|toll|ticket/i],
 ['Food & drinks',/food|drink|meal|lunch|dinner|coffee|catering|snack/i],
 ['Software & services',/software|subscription|license|saas|domain|hosting|cloud|print service/i],
 ['Fees',/fee|registration|submission|licence|permit/i]
]
const categoryItems=computed(()=>{
 const buckets=new Map()
 for(const e of s.projectExpenses){
  const label=e.category||CATEGORY_RULES.find(([,re])=>re.test(e.name))?.[0]||'Other'
  buckets.set(label,(buckets.get(label)||0)+e.amount)
 }
 return [...buckets.entries()].map(([label,value])=>({label,value})).sort((a,b)=>b.value-a.value)
})
/* Per-person spending, colored from the member avatar palette */
const memberItems=computed(()=>{
 const buckets=new Map()
 for(const e of s.projectExpenses){
  buckets.set(e.owner,(buckets.get(e.owner)||0)+e.amount)
 }
 const fallback=['#7DA6F0','#9FD682','#FF93A5','#C5B4E3','#63CCC9','#FFE169']
 return [...buckets.entries()]
  .map(([label,value],i)=>{
   const member=s.members.find(m=>m.name===label)
   return {label,value,color:member?.color||fallback[i%fallback.length]}
  })
  .sort((a,b)=>b.value-a.value)
})

function openAdd(){editingId.value=null;name.value='';owner.value='You';amount.value=0;date.value=s.today;receiptName.value='';receiptData.value='';category.value='Materials';customCategory.value='';show.value=true}
function openEdit(expense){editingId.value=expense.id;name.value=expense.name;owner.value=expense.owner;amount.value=expense.amount;date.value=expense.date;receiptName.value=expense.receiptName||'';receiptData.value=expense.receiptData||'';const saved=expense.category||'';if(saved&&CATEGORIES.includes(saved)){category.value=saved;customCategory.value=''}else if(saved){category.value='Other';customCategory.value=saved}else{category.value='Materials';customCategory.value=''}show.value=true}
function cancel(){show.value=false;editingId.value=null}
function resolvedCategory(){
 if(category.value!=='Other')return category.value
 const custom=customCategory.value.trim()
 return custom||'Other'
}
function onReceiptChange(event){
 const file=event.target?.files?.[0]
 if(!file){receiptName.value='';receiptData.value='';return}
 if(file.size>MAX_RECEIPT_BYTES){s.notify('Receipt is too large. Please attach a file under 2 MB in this demo.');if(receiptInput.value)receiptInput.value.value='';return}
 receiptName.value=file.name
 const reader=new FileReader()
 reader.onload=()=>{if(typeof reader.result==='string')receiptData.value=reader.result}
 reader.readAsDataURL(file)
}
function clearReceipt(){receiptName.value='';receiptData.value='';if(receiptInput.value)receiptInput.value.value=''}
function save(){
 const parsed=Number(amount.value)
 if(!name.value.trim()){s.notify('Give the expense a description before saving.');return}
 if(!Number.isFinite(parsed)||parsed<=0){s.notify('Enter an amount greater than RM 0.');return}
 if(!date.value){s.notify('Choose the date of the expense.');return}
 const changes={name:name.value.trim(),owner:owner.value,amount:Math.round(parsed*100)/100,date:date.value,category:resolvedCategory(),receiptName:receiptName.value,receiptData:receiptData.value}
 if(editingId.value){s.updateExpense(editingId.value,changes)}else{s.addExpense(changes)}
 cancel()
}
function remove(expense){if(editingId.value===expense.id)cancel();s.removeExpense(expense.id)}
function openReceipt(expense){if(expense.receiptData)window.open(expense.receiptData,'_blank','noopener')}
</script>
<template><div class="page-heading"><div><p class="eyebrow">EVERY CONTRIBUTION COUNTS</p><h1>A clear view of the shared pot<span class="accent">.</span></h1><p>Keep project spending transparent, down to the last ringgit.</p></div><button class="button primary" @click="show?cancel():openAdd()"><Icon :name="show?'X':'Plus'"/>{{show?'Close form':'Record expense'}}</button></div><form v-if="show" class="panel form-grid" @submit.prevent="save"><label class="span-all">Expense description<input v-model="name" required maxlength="120"></label><label>Paid by<select v-model="owner"><option v-for="m in s.members">{{m.name}}</option></select></label><label>Amount (RM)<input v-model="amount" type="number" min="0.01" step="0.01" required></label><label>Category<select v-model="category" aria-label="Expense category"><option v-for="c in CATEGORIES" :key="c" :value="c">{{c}}</option></select></label><label v-if="category==='Other'">Write your own category<input v-model="customCategory" type="text" maxlength="40" placeholder="e.g. Decorations, Gifts…" aria-label="Custom category name"></label><label>Date<input v-model="date" type="date" required></label><label class="span-all">Receipt / invoice (optional)<span v-if="receiptName" class="receipt-chosen"><Icon name="FileText" :size="14"/><span class="receipt-name">{{receiptName}}</span><button type="button" class="icon-button" aria-label="Remove attached receipt" @click="clearReceipt"><Icon name="X" :size="14"/></button></span><span v-else class="receipt-upload"><input ref="receiptInput" type="file" accept="image/*,application/pdf" @change="onReceiptChange"><span class="receipt-hint">Attach an image or PDF · under 2 MB · demo only, not persisted</span></span></label><div class="form-actions span-all"><button v-if="editingId" type="button" class="button secondary delete-link" @click="remove(s.projectExpenses.find(e=>e.id===editingId))"><Icon name="Trash2" :size="15"/>Delete</button><span v-else class="span-flex"></span><button type="button" class="button secondary" @click="cancel">Cancel</button><button class="button primary">{{editingId?'Update expense':'Save expense'}}</button></div></form><div class="budget-chart-row"><DonutChart title="Team Budget by Category" :items="categoryItems" center-label="Spent" :center-value="'RM '+s.spent.toFixed(2)"/><BarChart title="Spending by Person" :items="memberItems" :max-hint="0"/></div>
<div class="budget-summary compact"><Panel title="Project budget"><template #action><button v-if="!budgetEdit" class="icon-button" aria-label="Edit project budget" @click="openBudgetEdit"><Icon name="Pencil" :size="15"/></button></template><strong v-if="!budgetEdit" class="big-number">RM {{s.project.budget.toFixed(2)}}</strong><div v-else class="budget-edit"><input v-model="budgetValue" type="number" min="0" step="0.01" class="budget-input" aria-label="New budget amount" @keyup.enter="saveBudget"><div class="budget-edit-actions"><button class="button secondary" @click="budgetEdit=false">Cancel</button><button class="button primary" @click="saveBudget">Set budget</button></div></div></Panel><Panel title="Spent so far"><strong class="big-number">RM {{s.spent.toFixed(2)}}</strong></Panel><Panel title="Available to your team"><strong class="big-number" :class="{'late-text':s.spent>s.project.budget}">RM {{(s.project.budget-s.spent).toFixed(2)}}</strong></Panel></div><Panel title="Expense ledger" subtitle="Demo records · Changes are not saved after reload"><div class="table-wrap"><table><thead><tr><th>Expense</th><th>Category</th><th>Paid by</th><th>Date</th><th>Amount</th><th>Receipt</th><th class="actions-col"><span class="sr-only">Actions</span></th></tr></thead><tbody><tr v-for="e in s.projectExpenses" :key="e.id" :class="{'editing-row':e.id===editingId}"><td><strong>{{e.name}}</strong></td><td><span class="category-chip">{{e.category||'Other'}}</span></td><td>{{e.owner}}</td><td>{{e.date}}</td><td>RM {{e.amount.toFixed(2)}}</td><td class="receipt-cell"><button v-if="e.receiptData" type="button" class="receipt-view" :aria-label="`Open receipt for ${e.name}`" @click="openReceipt(e)"><Icon name="FileText" :size="14"/><span>{{e.receiptName||'receipt'}}</span></button><span v-else class="receipt-none">—</span></td><td class="actions-col"><button class="icon-button" :aria-label="`Edit ${e.name}`" @click="openEdit(e)"><Icon name="Pencil" :size="15"/></button></td></tr></tbody></table><div v-if="!s.projectExpenses.length" class="empty-state">No expenses yet. Record the first team purchase.</div></div></Panel><p class="integration-note">Receipts attach to the demo in memory only; donated resource tracking will be added in the budget module.</p></template>
