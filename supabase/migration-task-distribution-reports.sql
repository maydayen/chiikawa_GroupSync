-- SyncKita AI Task Distribution Report & Approved Allocation History Migration
-- Builds on supabase/schema.sql, supabase/migration-shared.sql, and supabase/migration-rag.sql.
-- Run in Supabase SQL Editor. Enforces project membership via strict RLS.

create table if not exists public.task_distribution_reports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  approved_by uuid references auth.users(id) on delete set null,
  approved_by_name text not null default '',
  approval_status text not null default 'draft'
    check (approval_status in ('draft', 'approved', 'superseded', 'discarded')),
  project_name text not null,
  report_title text not null,
  generated_at timestamptz not null default now(),
  approved_at timestamptz,
  proposal_snapshot jsonb not null default '{}'::jsonb,
  approved_allocations jsonb not null default '[]'::jsonb,
  report_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_task_distribution_reports_project
  on public.task_distribution_reports (project_id, generated_at desc);

create index if not exists idx_task_distribution_reports_status
  on public.task_distribution_reports (project_id, approval_status);

alter table public.task_distribution_reports enable row level security;

drop policy if exists "task_distribution_reports select" on public.task_distribution_reports;
create policy "task_distribution_reports select"
  on public.task_distribution_reports
  for select
  to authenticated
  using (public.is_project_member(project_id, auth.uid()));

drop policy if exists "task_distribution_reports insert" on public.task_distribution_reports;
create policy "task_distribution_reports insert"
  on public.task_distribution_reports
  for insert
  to authenticated
  with check (
    created_by = auth.uid()
    and public.is_project_member(project_id, auth.uid())
  );

drop policy if exists "task_distribution_reports update" on public.task_distribution_reports;
create policy "task_distribution_reports update"
  on public.task_distribution_reports
  for update
  to authenticated
  using (public.is_project_member(project_id, auth.uid()))
  with check (public.is_project_member(project_id, auth.uid()));

drop policy if exists "task_distribution_reports delete" on public.task_distribution_reports;
create policy "task_distribution_reports delete"
  on public.task_distribution_reports
  for delete
  to authenticated
  using (public.is_project_member(project_id, auth.uid()));
