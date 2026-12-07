<script setup>
defineOptions({ name: 'BudgetPage' })
import {computed, ref} from 'vue'
import {useProjectStore} from '../../stores/project'
import {useAuthStore} from '../../stores/auth'
import DonutChart from '../../components/DonutChart.vue'
import BarChart from '../../components/BarChart.vue'
import Icon from '../../components/Icon.vue'
import AppSelect from '../../components/AppSelect.vue'
import FileField from '../../components/FileField.vue'
import './budget.css'

const s=useProjectStore()
const auth=useAuthStore()
const defaultOwner=computed(()=>{
 const uid=auth.user?.id
 if(uid){
  const me=s.members.find(m=>m.id===uid)
  if(me?.name)return me.name
 }
 return s.members[0]?.name||'You'
})

/* ===== Form state ===== */
const show=ref(false),editingId=ref(null),name=ref(''),owner=ref(defaultOwner.value),amount=ref(0),date=ref(s.today),category=ref('Materials'),customCategory=ref(''),receiptName=ref(''),receiptData=ref(''),receiptInput=ref(null)
const CATEGORIES=['Materials','Transport','Food & drinks','Software & services','Fees','Other']
const MAX_RECEIPT_BYTES=2*1024*1024

/* ===== KPI bar ===== */
const budgetEdit=ref(false),budgetValue=ref(0)
const remaining=computed(()=>s.project.budget-s.spent)
const overBudget=computed(()=>s.spent>s.project.budget)
const usedPct=computed(()=>s.project.budget?Math.min(100,(s.spent/s.project.budget)*100):0)
function openBudgetEdit(){budgetValue.value=s.project.budget;budgetEdit.value=true}
function saveBudget(){if(s.updateBudget(budgetValue.value))budgetEdit.value=false}

/* ===== Category grouping (saved category, keyword fallback for legacy rows) ===== */
const CATEGORY_RULES=[
 ['Materials',/material|supply|printing|poster|prototype|stationery|equip/i],
 ['Transport',/fare|transport|bus|petrol|parking|toll|ticket/i],
 ['Food & drinks',/food|drink|meal|lunch|dinner|coffee|catering|snack/i],
 ['Software & services',/software|subscription|license|saas|domain|hosting|cloud|print service/i],
 ['Fees',/fee|registration|submission|licence|permit/i]
]
function categoryOf(e){return e.category||CATEGORY_RULES.find(([,re])=>re.test(e.name))?.[0]||'Other'}
// Chart palette matching the Dashboard "Project progress" bar exactly:
// Complete emerald, In-progress periwinkle, Review amber, To-do coral,
// plus soft lavender for a 5th slot.
const PROGRESS_PALETTE=['#4ADE80','#7B8FF7','#FCD34D','#F87171','#A78BFA']
function categoryItemsWithColors(source){
 const buckets=new Map()
 for(const e of source){const label=categoryOf(e);buckets.set(label,(buckets.get(label)||0)+e.amount)}
 return [...buckets.entries()]
  .map(([label,value])=>({label,value}))
  .sort((a,b)=>b.value-a.value)
  .map((item,i)=>({...item,color:PROGRESS_PALETTE[i%PROGRESS_PALETTE.length]}))
}
const categoryItems=computed(()=>categoryItemsWithColors(filteredExpenses.value))
const allCategoryItems=computed(()=>categoryItemsWithColors(s.projectExpenses))

/* ===== Per-person spending ===== */
const memberItems=computed(()=>{
 const spent=new Map()
 for(const e of filteredExpenses.value){spent.set(e.owner,(spent.get(e.owner)||0)+e.amount)}
 const usedColors=new Set()
 return s.members.map((m,i)=>{
  // Same palette order as the Project progress bar; per-member assignment is
  // deterministic (by roster order) so bars and legend dots always match.
  let color=PROGRESS_PALETTE[i%PROGRESS_PALETTE.length]
  if(usedColors.has(color))color=PROGRESS_PALETTE.find(c=>!usedColors.has(c))||PROGRESS_PALETTE[usedColors.size%PROGRESS_PALETTE.length]
  usedColors.add(color)
  return {label:m.name,value:spent.get(m.name)||0,color}
 }).sort((a,b)=>b.value-a.value)
})

/* ===== Equal split settlement ===== */const equalShare=computed(()=>s.members.length?s.spent/s.members.length:0)
const showSettlement=ref(false)
const settlement=computed(()=>{
 const paid=new Map()
 for(const e of s.projectExpenses){paid.set(e.owner,(paid.get(e.owner)||0)+e.amount)}
 return s.members.map(m=>({label:m.name,value:(paid.get(m.name)||0)-equalShare.value,color:m.color}))
 .sort((a,b)=>b.value-a.value)
})

/* ===== Filtering (from charts) ===== */
const activeCategory=ref(''),activeOwner=ref('')
function toggleCategory(label){activeCategory.value=activeCategory.value===label?'':label}
function toggleOwner(label){activeOwner.value=activeOwner.value===label?'':label}
const hasFilter=computed(()=>Boolean(activeCategory.value||activeOwner.value))
function clearFilters(){activeCategory.value='';activeOwner.value=''}
const filteredExpenses=computed(()=>s.projectExpenses.filter(e=>
 (!activeCategory.value||categoryOf(e)===activeCategory.value)&&(!activeOwner.value||e.owner===activeOwner.value)))
// Always offer the full record-form category list first, then any custom
// categories that exist on recorded expenses but aren't in the standard set.
const filterOptions=computed(()=>{
 const recorded=[...new Set(s.projectExpenses.map(categoryOf))]
 return [...CATEGORIES, ...recorded.filter(c=>!CATEGORIES.includes(c))].sort((a,b)=>a.localeCompare(b))
})

/* ===== Expense log ===== */
const quickCategory=ref('')
const sortOrder=ref('date') // 'date' | 'price' | 'name'
const sortOptions=[
 { value: 'date', label: 'Newest first' },
 { value: 'price', label: 'Price: high → low' },
 { value: 'name', label: 'Name: A → Z' }
]
const logExpenses=computed(()=>{
 let list=filteredExpenses.value
 if(quickCategory.value)list=list.filter(e=>categoryOf(e)===quickCategory.value)
 if(sortOrder.value==='price')list=[...list].sort((a,b)=>b.amount-a.amount)
 else if(sortOrder.value==='name')list=[...list].sort((a,b)=>a.name.localeCompare(b.name,undefined,{sensitivity:'base'}))
 else list=[...list].sort((a,b)=>b.date.localeCompare(a.date))
 return list
})
function remove(expense){if(editingId.value===expense.id)cancel();s.removeExpense(expense.id)}

/* ===== Form handlers ===== */
function openAdd(){editingId.value=null;name.value='';owner.value=defaultOwner.value;amount.value=0;date.value=s.today;category.value='Materials';customCategory.value='';receiptName.value='';receiptData.value='';show.value=true}
function openEdit(expense){editingId.value=expense.id;name.value=expense.name;owner.value=expense.owner;amount.value=expense.amount;date.value=expense.date;receiptName.value=expense.receiptName||'';receiptData.value=expense.receiptData||'';receiptFile.value=null;const saved=expense.category||'';if(saved&&CATEGORIES.includes(saved)){category.value=saved;customCategory.value=''}else if(saved){category.value='Other';customCategory.value=saved}else{category.value='Materials';customCategory.value=''}show.value=true}
function cancel(){show.value=false;editingId.value=null}
function resolvedCategory(){if(category.value!=='Other')return category.value;const custom=customCategory.value.trim();return custom||'Other'}
const receiptFile=ref(null)
function onReceiptFile(file){
 if(!file){receiptName.value='';receiptData.value='';receiptFile.value=null;return}
 receiptFile.value=file
 onReceiptChange({target:{files:[file]}})
}
function onReceiptChange(event){
 const file=event.target?.files?.[0]
 if(!file){receiptName.value='';receiptData.value='';return}
 if(file.size>MAX_RECEIPT_BYTES){s.notify('Receipt is too large. Please attach a file under 2 MB.');if(receiptInput.value)receiptInput.value.value='';return}
 receiptName.value=file.name
 const reader=new FileReader()
 reader.onload=()=>{if(typeof reader.result==='string')receiptData.value=reader.result}
 reader.readAsDataURL(file)
}
function clearReceipt(){receiptName.value='';receiptData.value='';receiptFile.value=null;if(receiptInput.value)receiptInput.value.value=''}
function save(){
 const parsed=Number(amount.value)
 if(!name.value.trim()){s.notify('Give the expense a description before saving.');return}
 if(!Number.isFinite(parsed)||parsed<=0){s.notify('Enter an amount greater than RM 0.');return}
 if(!date.value){s.notify('Choose the date of the expense.');return}
 const changes={name:name.value.trim(),owner:owner.value,amount:Math.round(parsed*100)/100,date:date.value,category:resolvedCategory(),receiptName:receiptName.value,receiptData:receiptData.value}
 if(editingId.value){s.updateExpense(editingId.value,changes)}else{s.addExpense(changes)}
 cancel()
}
function openReceipt(expense){if(expense.receiptData)window.open(expense.receiptData,'_blank','noopener')}
</script>
<template><div class="budget-page">
<div class="budget-heading"><div><p class="eyebrow">EVERY CONTRIBUTION COUNTS</p><h1>A clear view of the shared pot<span class="accent">.</span></h1><p>Keep project spending transparent, down to the last ringgit.</p></div><button class="budget-btn budget-btn-primary" @click="show?cancel():openAdd()"><Icon :name="show?'X':'Plus'" :size="15"/>{{show?'Close form':'Record expense'}}</button></div>

<!-- ===== Add/Edit form ===== -->
<form v-if="show" class="budget-card budget-form" @submit.prevent="save">
 <label class="span-all">Expense description<input v-model="name" required maxlength="120"></label>
 <label>Paid by<AppSelect v-model="owner" label="Paid by" :options="s.members.map((m) => ({ value: m.name, label: m.name }))" fullWidth /></label>
 <label>Amount (RM)<input v-model="amount" type="number" min="0.01" step="0.01" required></label>
 <label>Category<AppSelect v-model="category" aria-label="Expense category" :options="CATEGORIES" fullWidth /></label>
 <label v-if="category==='Other'">Write your own category<input v-model="customCategory" type="text" maxlength="40" placeholder="e.g. Decorations, Gifts…" aria-label="Custom category name"></label>
 <label>Date<input v-model="date" type="date" required></label>
 <label class="span-all">Receipt / invoice (optional)<FileField
    :file="receiptFile"
    :file-name="receiptName"
    :hint="'Attach an image or PDF · under 2 MB · kept with this expense'"
    :aria-label="'Attach receipt or invoice'"
    accept="image/*,application/pdf"
    compact
    @select="onReceiptFile"
    @clear="clearReceipt"
  /></label>
 <div class="budget-form-actions span-all"><button v-if="editingId" type="button" class="budget-btn budget-btn-danger" @click="remove(s.projectExpenses.find(e=>e.id===editingId))"><Icon name="Trash2" :size="15"/>Delete</button><span v-else class="span-flex"></span><button type="button" class="budget-btn budget-btn-soft" @click="cancel">Cancel</button><button class="budget-btn budget-btn-primary">{{editingId?'Update expense':'Save expense'}}</button></div>
</form>

<!-- ===== KPI strip ===== -->
<div class="budget-kpi-strip">
 <div class="kpi-slot kpi-budget">
  <span class="kpi-label">Project budget</span>
  <strong v-if="!budgetEdit" class="kpi-value">RM {{s.project.budget.toFixed(2)}}<button class="budget-icon-btn" aria-label="Edit project budget" @click="openBudgetEdit"><Icon name="Pencil" :size="14"/></button></strong>
  <div v-else class="kpi-edit"><input v-model="budgetValue" type="number" min="0" step="0.01" class="kpi-edit-input" aria-label="New budget amount" @keyup.enter="saveBudget"><button class="budget-btn budget-btn-primary kpi-save" @click="saveBudget">Save</button><button class="budget-icon-btn" aria-label="Cancel budget edit" @click="budgetEdit=false"><Icon name="X" :size="14"/></button></div>
 </div>
 <div class="kpi-slot kpi-spent"><span class="kpi-label">Spent so far</span><strong class="kpi-value">RM {{s.spent.toFixed(2)}}</strong></div>
 <div class="kpi-slot kpi-remaining" :class="{'kpi-over-card':overBudget}">
  <span class="kpi-label">Remaining</span>
  <strong class="kpi-value" :class="overBudget?'kpi-over':'kpi-ok'">{{overBudget?'-':'+'}}RM {{Math.abs(remaining).toFixed(2)}}</strong>
  <span v-if="overBudget" class="kpi-over-badge">Over budget</span>
 </div>
 <div class="kpi-slot kpi-progress-slot">
  <span class="kpi-label">{{Math.round(usedPct)}}% of budget used</span>
  <div class="kpi-progress" :class="{over:overBudget}"><i :style="{width:usedPct+'%'}"></i></div>
 </div>
</div>

<!-- ===== Charts grid ===== -->
<div class="budget-charts-grid">
 <div class="budget-card chart-card">
  <DonutChart title="Team Budget by Category" :items="categoryItems" center-label="Spent" :center-value="'RM '+s.spent.toFixed(2)" :active-category="activeCategory" @select="toggleCategory"/>
  <p class="chart-hint">Click a slice or legend row to filter the expense log.</p>
 </div>
 <div class="budget-card chart-card">
  <BarChart title="Spending by Person" :items="memberItems" :active-label="activeOwner" :equal-share="equalShare" @select="toggleOwner"/>

  <div class="settlement-bar">
   <span class="equal-share">Equal share: <strong>RM {{equalShare.toFixed(2)}}</strong> / person</span>
   <button class="budget-btn budget-btn-soft" @click="showSettlement=!showSettlement">{{showSettlement?'Hide settlement balance':'Show settlement balance'}}</button>
   <div v-if="showSettlement" class="settlement-list">
    <div v-for="p in settlement" :key="p.label" class="settlement-row">
     <span class="settlement-name">{{p.label}}</span>
     <strong :class="p.value>=0?'settlement-plus':'settlement-minus'">{{p.value>=0?'+':'-'}}RM {{Math.abs(p.value).toFixed(2)}}</strong>
     <small>{{p.value>=0?'is owed':'owes'}}</small>
    </div>
   </div>
  </div>
 </div>
</div>

<!-- ===== Expense log ===== -->
<div class="budget-card expense-log-card">
 <header class="log-header">
  <h2>Recorded expenses</h2>
  <span v-if="hasFilter||quickCategory" class="filter-pill"><Icon name="ListTodo" :size="13"/>{{[activeCategory,activeOwner,quickCategory].filter(Boolean).join(' + ')}}<button class="filter-clear" @click="clearFilters();quickCategory=''">Clear filter</button></span>
  <AppSelect v-model="sortOrder" aria-label="Sort expenses" compact :options="sortOptions" />
  <AppSelect v-model="quickCategory" aria-label="Quick category filter" compact :options="[{ value: '', label: 'All categories' }, ...filterOptions.map((c) => ({ value: c, label: c }))]" />
 </header>
 <div class="table-wrap"><table>
  <thead><tr><th>Expense</th><th>Category</th><th>Paid by</th><th>Date</th><th>Amount</th><th>Receipt</th><th class="actions-col"><span class="sr-only">Actions</span></th></tr></thead>
  <tbody>
   <tr v-for="e in logExpenses" :key="e.id" :class="{'filter-hit':categoryOf(e)===activeCategory||e.owner===activeOwner,'editing-row':e.id===editingId}">
    <td data-label="Expense"><strong>{{e.name}}</strong></td>
    <td data-label="Category"><span class="category-chip" @click="toggleCategory(categoryOf(e))" :title="'Filter by '+categoryOf(e)">{{categoryOf(e)}}</span></td>
    <td data-label="Paid by">{{e.owner}}</td>
    <td data-label="Date">{{e.date}}</td>
    <td data-label="Amount">RM {{e.amount.toFixed(2)}}</td>
    <td data-label="Receipt" class="receipt-cell"><button v-if="e.receiptData" type="button" class="receipt-view" :aria-label="`Open receipt for ${e.name}`" @click="openReceipt(e)"><Icon name="FileText" :size="14"/><span>{{e.receiptName||'receipt'}}</span></button><span v-else class="receipt-none">—</span></td>
    <td data-label="Actions" class="actions-col"><button class="budget-icon-btn log-delete" :aria-label="`Delete ${e.name}`" @click="remove(e)"><Icon name="Trash2" :size="15"/></button></td>
   </tr>
  </tbody>
 </table></div>
 <div v-if="!logExpenses.length" class="empty-state">{{hasFilter||quickCategory?'No expenses match the current filter.':'No expenses yet. Record the first team purchase.'}}</div>
</div>

<p class="integration-note">Receipt attachments are stored in this browser session only (not uploaded to cloud storage yet).</p>
</div></template>
