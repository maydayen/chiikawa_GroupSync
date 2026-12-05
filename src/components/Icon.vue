<script setup>
import { ChevronDown, ChevronRight, Circle, RefreshCw, Sprout, LayoutDashboard, ListTodo, CalendarDays, CalendarClock, Wallet, Sparkles, CircleHelp, Menu, Bell, BellRing, X, CheckCircle2, Plus, CheckCheck, Clock3, Users, Info, Search, GitBranch, GitPullRequest, GitCommitHorizontal, ExternalLink, Folder, FileCode, Printer, Link2, Activity, BarChart3, AlertTriangle, User, Eye, Unlink, Upload, FileText, ArrowLeft, ArrowRight, Minus, Send, Trash2, RotateCcw, MessageSquare, Pencil, Play } from 'lucide-vue-next'
const icons={ChevronDown,ChevronRight,Circle,RefreshCw,Sprout,LayoutDashboard,ListTodo,CalendarDays,CalendarClock,Wallet,Sparkles,CircleHelp,Menu,Bell,BellRing,X,CheckCircle2,Plus,CheckCheck,Clock3,Users,Info,Search,GitBranch,GitPullRequest,GitCommitHorizontal,ExternalLink,Folder,FileCode,Printer,Link2,Activity,BarChart3,AlertTriangle,User,Eye,Unlink,Upload,FileText,ArrowLeft,ArrowRight,Minus,Send,Trash2,RotateCcw,MessageSquare,Pencil,Play}
defineProps({name:{type:String,default:'Circle'},size:{type:Number,default:20}})
</script>
<template><component :is="icons[name] || icons.Circle" :size="size" :stroke-width="1.7" aria-hidden="true"/></template>
