<script setup>
import { ChevronDown, ChevronRight, Circle, RefreshCw, Sprout, LayoutDashboard, ListTodo, CalendarDays, Wallet, Sparkles, CircleHelp, Menu, Bell, X, CheckCircle2, Plus, CheckCheck, Clock3, Users, Info, Search, GitBranch, Upload, FileText, ArrowLeft, ArrowRight, Minus, Send, Trash2, RotateCcw, MessageSquare, Pencil } from 'lucide-vue-next'
const icons={ChevronDown,ChevronRight,Circle,RefreshCw,Sprout,LayoutDashboard,ListTodo,CalendarDays,Wallet,Sparkles,CircleHelp,Menu,Bell,X,CheckCircle2,Plus,CheckCheck,Clock3,Users,Info,Search,GitBranch,Upload,FileText,ArrowLeft,ArrowRight,Minus,Send,Trash2,RotateCcw,MessageSquare,Pencil}
defineProps({name:{type:String,default:'Circle'},size:{type:Number,default:20}})
</script>
<template><component :is="icons[name] || icons.Circle" :size="size" :stroke-width="1.7" aria-hidden="true"/></template>
