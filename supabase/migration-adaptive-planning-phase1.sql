-- =============================================================================
-- Synkita Adaptive AI Task Planning — Phase 1 Non-Destructive SQL Migration
-- =============================================================================
-- REVIEW BEFORE RUNNING ON SHARED/DEPLOYED SUPABASE DATABASE.
-- DO NOT EXECUTE AUTOMATICALLY WITHOUT APPROVAL.
--
-- Scope (Phase 1):
--   1. Creates `public.user_productivity_preferences` keyed per authenticated
--      user (`user_id`), with strict RLS:
--        - Users can only insert/update/delete their own row.
--        - Users can read their own row, plus co-members' productivity
--          preferences ONLY when both belong to an authorized shared project
--          (used by Syncy's server-side AI planning in Phase 2).
--   2. Non-destructively extends `public.tasks` with adaptive planning columns
--      while preserving `due_date` as the authoritative official deadline:
--        - ai_target_date         (AI-recommended completion target)
--        - revised_target_date    (active revised target after replanning)
--        - estimated_effort_hours (initial estimated effort in hours)
--        - remaining_effort_hours (remaining estimated effort in hours)
--        - completed_at           (actual completion timestamp)
--        - depends_on_task_ids    (prerequisite task UUIDs within project)
--        - planning_history       (append-only JSONB revision & replan log)
-- =============================================================================

begin;

-- ===== 1. Per-user productivity preferences =====
create table if not exists public.user_productivity_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  working_style text not null default 'balanced'
    check (working_style in ('early_planner', 'balanced', 'deadline_focused', 'custom')),
  custom_buffer_hours integer
    check (custom_buffer_hours is null or (custom_buffer_hours >= 1 and custom_buffer_hours <= 336)),
  preferred_work_start text not null default '09:00'
    check (preferred_work_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  preferred_work_end text not null default '21:00'
    check (preferred_work_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  preferred_session_minutes integer not null default 90
    check (preferred_session_minutes between 15 and 240),
  max_daily_workload_hours numeric(4,1) not null default 4.0
    check (max_daily_workload_hours > 0 and max_daily_workload_hours <= 16),
  skills text[] not null default '{}',
  task_preferences text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.touch_user_productivity_preferences_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

drop trigger if exists trg_user_productivity_preferences_updated_at on public.user_productivity_preferences;
create trigger trg_user_productivity_preferences_updated_at
  before update on public.user_productivity_preferences
  for each row execute function public.touch_user_productivity_preferences_updated_at();

-- Helper: true when `viewer_id` and `target_user_id` share an authorized project
-- (either as accepted project_members or project owner). Never grants access
-- via pending invites.
create or replace function public.shares_authorized_project_with(viewer_id uuid, target_user_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select
    viewer_id is not null
    and target_user_id is not null
    and exists (
      select 1
      from public.projects p
      where (
        p.owner_id = viewer_id
        or exists (
          select 1 from public.project_members pm1
          where pm1.project_id = p.id and pm1.user_id = viewer_id
        )
      )
      and (
        p.owner_id = target_user_id
        or exists (
          select 1 from public.project_members pm2
          where pm2.project_id = p.id and pm2.user_id = target_user_id
        )
      )
    )
$$;

alter table public.user_productivity_preferences enable row level security;

drop policy if exists "productivity prefs select self or teammate" on public.user_productivity_preferences;
create policy "productivity prefs select self or teammate"
  on public.user_productivity_preferences
  for select
  to authenticated
  using (
    auth.uid() = user_id
    or public.shares_authorized_project_with(auth.uid(), user_id)
  );

drop policy if exists "productivity prefs insert self" on public.user_productivity_preferences;
create policy "productivity prefs insert self"
  on public.user_productivity_preferences
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "productivity prefs update self" on public.user_productivity_preferences;
create policy "productivity prefs update self"
  on public.user_productivity_preferences
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "productivity prefs delete self" on public.user_productivity_preferences;
create policy "productivity prefs delete self"
  on public.user_productivity_preferences
  for delete
  to authenticated
  using (auth.uid() = user_id);

grant select, insert, update, delete on table public.user_productivity_preferences to authenticated;

-- ===== 2. Separate official deadlines and AI target dates on public.tasks =====
-- `due_date` remains the authoritative official deadline for backwards
-- compatibility with all existing queries, views, and integrations.
alter table public.tasks
  add column if not exists ai_target_date date,
  add column if not exists revised_target_date date,
  add column if not exists estimated_effort_hours numeric(6,2)
    check (estimated_effort_hours is null or estimated_effort_hours > 0),
  add column if not exists remaining_effort_hours numeric(6,2)
    check (remaining_effort_hours is null or remaining_effort_hours >= 0),
  add column if not exists completed_at timestamptz,
  add column if not exists depends_on_task_ids uuid[] not null default '{}',
  add column if not exists planning_history jsonb not null default '[]'::jsonb;

create index if not exists idx_tasks_project_ai_target_date
  on public.tasks (project_id, ai_target_date)
  where status <> 'done';

create index if not exists idx_tasks_project_revised_target_date
  on public.tasks (project_id, revised_target_date)
  where status <> 'done' and revised_target_date is not null;

create index if not exists idx_tasks_project_due_date_open
  on public.tasks (project_id, due_date)
  where status <> 'done';

commit;
