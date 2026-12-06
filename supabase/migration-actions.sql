-- SyncKita Ask Syncy Mode 3: AI Project Actions, Pending Confirmations & Audit Log Migration
-- Builds on supabase/schema.sql, supabase/migration-shared.sql, and supabase/migration-rag.sql.
-- Run in Supabase SQL Editor. Preserves existing data and enforces strict project-level RLS.

-- ===== 1. Canonical workflow status on projects (matches tasks: todo, in_progress, review, done) =====
alter table public.projects
  add column if not exists status text not null default 'todo'
  check (status in ('todo', 'in_progress', 'review', 'done'));

-- ===== 2. Optional component/category metadata on expenses (backward compatible) =====
alter table public.expenses
  add column if not exists category text not null default 'Other',
  add column if not exists quantity numeric not null default 1 check (quantity > 0),
  add column if not exists unit_price numeric,
  add column if not exists purchase_status text not null default 'purchased'
    check (purchase_status in ('planned', 'ordered', 'purchased'));

-- ===== 3. Pending AI Actions (confirmation-gated, single-use, expiring, tamper-resistant) =====
create table if not exists public.ai_pending_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  action_type text not null,
  target_type text not null,
  target_record_id text not null default '',
  summary text not null default '',
  proposed_changes jsonb not null default '{}'::jsonb,
  previous_values jsonb not null default '{}'::jsonb,
  validation_warnings jsonb not null default '[]'::jsonb,
  record_fingerprint text not null default '',
  status text not null default 'PENDING'
    check (status in ('PENDING', 'CONFIRMED', 'EXECUTED', 'CANCELLED', 'EXPIRED', 'FAILED')),
  execution_result jsonb,
  error_message text not null default '',
  expires_at timestamptz not null default (now() + interval '15 minutes'),
  created_at timestamptz not null default now(),
  confirmed_at timestamptz,
  executed_at timestamptz
);

create index if not exists idx_ai_pending_actions_user_project
  on public.ai_pending_actions (project_id, user_id, created_at desc);

create index if not exists idx_ai_pending_actions_status
  on public.ai_pending_actions (status, expires_at);

-- ===== 4. Immutable Audit Log for Ask Syncy Actions =====
create table if not exists public.ai_action_audit_logs (
  id uuid primary key default gen_random_uuid(),
  pending_action_id uuid references public.ai_pending_actions(id) on delete set null,
  user_id uuid not null references auth.users(id) on delete cascade,
  approved_by_name text not null default '',
  project_id uuid not null references public.projects(id) on delete cascade,
  action_type text not null,
  target_type text not null,
  target_record_id text not null default '',
  summary text not null default '',
  previous_values jsonb not null default '{}'::jsonb,
  new_values jsonb not null default '{}'::jsonb,
  action_status text not null check (action_status in ('EXECUTED', 'FAILED', 'CANCELLED')),
  created_at timestamptz not null default now(),
  executed_at timestamptz not null default now()
);

create index if not exists idx_ai_action_audit_logs_project
  on public.ai_action_audit_logs (project_id, executed_at desc);

-- ===== 5. Row Level Security =====
alter table public.ai_pending_actions enable row level security;
alter table public.ai_action_audit_logs enable row level security;

drop policy if exists "ai_pending_actions owner select" on public.ai_pending_actions;
create policy "ai_pending_actions owner select"
  on public.ai_pending_actions
  for select
  to authenticated
  using (user_id = auth.uid() and public.is_project_member(project_id, auth.uid()));

drop policy if exists "ai_pending_actions owner insert" on public.ai_pending_actions;
create policy "ai_pending_actions owner insert"
  on public.ai_pending_actions
  for insert
  to authenticated
  with check (user_id = auth.uid() and public.is_project_member(project_id, auth.uid()));

drop policy if exists "ai_pending_actions owner update" on public.ai_pending_actions;
create policy "ai_pending_actions owner update"
  on public.ai_pending_actions
  for update
  to authenticated
  using (user_id = auth.uid() and public.is_project_member(project_id, auth.uid()))
  with check (user_id = auth.uid() and public.is_project_member(project_id, auth.uid()));

drop policy if exists "ai_action_audit_logs member select" on public.ai_action_audit_logs;
create policy "ai_action_audit_logs member select"
  on public.ai_action_audit_logs
  for select
  to authenticated
  using (public.is_project_member(project_id, auth.uid()));

drop policy if exists "ai_action_audit_logs writer insert" on public.ai_action_audit_logs;
create policy "ai_action_audit_logs writer insert"
  on public.ai_action_audit_logs
  for insert
  to authenticated
  with check (user_id = auth.uid() and public.is_project_member(project_id, auth.uid()));

notify pgrst, 'reload schema';
