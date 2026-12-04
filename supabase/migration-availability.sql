-- Availability & meeting coordination migration. Run in the Supabase SQL editor
-- (after migration-shared.sql). Adds member availability, meeting proposals,
-- and per-member responses/attendance with the same RLS + realtime pattern.

-- ===== Availability: each member's busy/available blocks per date =====
create table if not exists public.availability (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  start_time text not null,
  end_time text not null,
  kind text not null default 'busy' check (kind in ('busy','available')),
  note text not null default '',
  created_at timestamptz not null default now(),
  check (end_time > start_time),
  unique (project_id, user_id, date, start_time)
);

-- ===== Meeting proposals =====
create table if not exists public.meetings (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  title text not null,
  date date not null,
  start_time text not null,
  end_time text not null,
  status text not null default 'proposed' check (status in ('proposed','confirmed','cancelled')),
  proposed_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

-- ===== Per-member responses + attendance =====
create table if not exists public.meeting_responses (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.meetings(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  response text not null default 'pending' check (response in ('confirmed','rejected','pending')),
  attended boolean not null default false,
  responded_at timestamptz,
  unique (meeting_id, user_id)
);

-- ===== Row level security (same pattern as calendar_events) =====
alter table public.availability enable row level security;
alter table public.meetings enable row level security;
alter table public.meeting_responses enable row level security;

drop policy if exists "availability select" on public.availability;
create policy "availability select" on public.availability for select to authenticated
  using (exists (select 1 from public.project_members m where m.project_id = availability.project_id and m.user_id = auth.uid()));
drop policy if exists "availability write" on public.availability;
create policy "availability write" on public.availability for all to authenticated
  using (exists (select 1 from public.project_members m where m.project_id = availability.project_id and m.user_id = auth.uid()))
  with check (exists (select 1 from public.project_members m where m.project_id = availability.project_id and m.user_id = auth.uid()));

drop policy if exists "meetings select" on public.meetings;
create policy "meetings select" on public.meetings for select to authenticated
  using (exists (select 1 from public.project_members m where m.project_id = meetings.project_id and m.user_id = auth.uid()));
drop policy if exists "meetings write" on public.meetings;
create policy "meetings write" on public.meetings for all to authenticated
  using (exists (select 1 from public.project_members m where m.project_id = meetings.project_id and m.user_id = auth.uid()))
  with check (exists (select 1 from public.project_members m where m.project_id = meetings.project_id and m.user_id = auth.uid()));

drop policy if exists "responses select" on public.meeting_responses;
create policy "responses select" on public.meeting_responses for select to authenticated
  using (exists (select 1 from public.project_members m
    join public.meetings mt on mt.id = meeting_responses.meeting_id
    where mt.project_id = m.project_id and m.user_id = auth.uid()));
drop policy if exists "responses write" on public.meeting_responses;
create policy "responses write" on public.meeting_responses for all to authenticated
  using (exists (select 1 from public.project_members m
    join public.meetings mt on mt.id = meeting_responses.meeting_id
    where mt.project_id = m.project_id and m.user_id = auth.uid()))
  with check (exists (select 1 from public.project_members m
    join public.meetings mt on mt.id = meeting_responses.meeting_id
    where mt.project_id = m.project_id and m.user_id = auth.uid()));

-- ===== Realtime =====
alter publication supabase_realtime add table public.availability;
alter publication supabase_realtime add table public.meetings;
alter publication supabase_realtime add table public.meeting_responses;
