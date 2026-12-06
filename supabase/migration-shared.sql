-- GroupSync shared-workspace migration. Run in the Supabase SQL editor.
-- Builds on the proposal in schema.sql: adds profiles, project invites,
-- calendar events, and RLS policies keyed on project membership.

-- Ensure columns required by src/stores/project.js exist on core tables.
alter table public.projects add column if not exists course text not null default 'Custom project';
alter table public.tasks add column if not exists created_at timestamptz not null default now();

-- ===== Profiles (one row per auth user) =====
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  email text not null default '',
  color text not null default '#5c79a4',
  created_at timestamptz not null default now()
);

-- Project id used by helper functions below.
create or replace function public.is_project_member(pid uuid, uid uuid)
returns boolean language sql security definer set search_path = public stable as $$
  select exists (select 1 from public.project_members m where m.project_id = pid and m.user_id = uid)
$$;

-- ===== Invites: the project owner enters teammate emails here =====
create table if not exists public.project_invites (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  email text not null, -- normalized lowercase
  invited_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique(project_id, email)
);

-- Email-invite acceptance: each invite carries a secret token embedded in the
-- emailed Accept Invitation link, and a status for the pending/accepted lifecycle.
alter table public.project_invites add column if not exists token uuid not null default gen_random_uuid();
alter table public.project_invites add column if not exists status text not null default 'pending';
create unique index if not exists project_invites_token_key on public.project_invites (token);

-- Called by the /#/invite page after the invitee signs in: verifies the token
-- matches the invite AND the signed-in email matches the invite's email, then
-- adds them as a member and marks the invite accepted.
create or replace function public.accept_invite_by_token(invite_token uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  inv record;
  pid uuid;
begin
  if auth.uid() is null or auth.email() is null then
    raise exception 'You must be signed in to accept an invitation.';
  end if;
  select * into inv from public.project_invites where token = invite_token;
  if not found then
    raise exception 'This invitation link is invalid or has already been used.';
  end if;
  if lower(inv.email) <> lower(auth.email()) then
    raise exception 'This invitation was sent to % — sign in with that email to accept it.', inv.email;
  end if;
  pid := inv.project_id;
  insert into public.project_members (project_id, user_id, role)
  values (pid, auth.uid(), 'member')
  on conflict (project_id, user_id) do nothing;
  update public.project_invites set status = 'accepted' where id = inv.id;
  return pid;
end $$;

grant execute on function public.accept_invite_by_token(uuid) to authenticated;

-- ===== Calendar events =====
create table if not exists public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  title text not null,
  date date not null,
  start_time text not null,
  end_time text not null,
  kind text not null default 'team' check (kind in ('team','focus','deadline','milestone','meeting')),
  location text not null default '',
  note text not null default '',
  color text not null default '',
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

-- Custom block color for calendar events (idempotent for existing installs)
alter table public.calendar_events add column if not exists color text not null default '';

-- ===== Auto-join on first sign-in: turn matching invites into membership =====
create or replace function public.accept_matching_invites()
returns trigger language plpgsql security definer set search_path = public as $$
declare pid uuid;
begin
  update public.profiles p
    set display_name = coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), new.raw_user_meta_data->>'name', split_part(coalesce(new.email, ''), '@', 1)),
        email = coalesce(new.email, '')
    where p.id = new.id and p.display_name = '';
  for pid in select project_id from public.project_invites where email = lower(new.email)
  loop
    insert into public.project_members (project_id, user_id, role)
    values (pid, new.id, 'member')
    on conflict (project_id, user_id) do nothing;
    delete from public.project_invites where project_id = pid and email = lower(new.email);
  end loop;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.accept_matching_invites();

-- ===== Auto-create profile on signup (covers users created before this migration) =====
create or replace function public.create_missing_profile()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, display_name)
  values (new.id, coalesce(new.email, ''),
          coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(coalesce(new.email, ''), '@', 1)))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_create_profile on auth.users;
create trigger on_auth_create_profile
  after insert on auth.users
  for each row execute function public.create_missing_profile();

-- ===== Row level security =====
alter table public.profiles enable row level security;
alter table public.project_invites enable row level security;
alter table public.calendar_events enable row level security;

-- Profiles: readable by anyone signed in; editable only by the owner.
drop policy if exists "profiles readable" on public.profiles;
create policy "profiles readable" on public.profiles for select to authenticated using (true);
drop policy if exists "profiles self update" on public.profiles;
create policy "profiles self update" on public.profiles for update to authenticated using (auth.uid() = id);

-- Projects: visible to members and to users with a matching pending invite.
drop policy if exists "projects member or invited" on public.projects;
create policy "projects member or invited" on public.projects for select to authenticated
  using (public.is_project_member(id, auth.uid()) or
    exists (select 1 from public.project_invites i where i.project_id = id and i.email = auth.email()));

-- Anyone signed in may create a project; they become its owner member.
drop policy if exists "projects create" on public.projects;
create policy "projects create" on public.projects for insert to authenticated
  with check (owner_id = auth.uid());

drop policy if exists "projects member update" on public.projects;
create policy "projects member update" on public.projects for update to authenticated
  using (public.is_project_member(id, auth.uid()));

drop policy if exists "projects owner delete" on public.projects;
create policy "projects owner delete" on public.projects for delete to authenticated
  using (owner_id = auth.uid());

-- Membership: members see each other; owners add members.
drop policy if exists "members of visible projects" on public.project_members;
create policy "members of visible projects" on public.project_members for select to authenticated
  using (exists (select 1 from public.projects p where p.id = project_id and
    (public.is_project_member(project_id, auth.uid()) or p.owner_id = auth.uid() or
     exists (select 1 from public.project_invites i where i.project_id = project_id and i.email = auth.email()))));

drop policy if exists "owners add members" on public.project_members;
create policy "owners add members" on public.project_members for insert to authenticated
  with check (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = auth.uid()));

drop policy if exists "owners remove members" on public.project_members;
create policy "owners remove members" on public.project_members for delete to authenticated
  using (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = auth.uid()));

-- Invites: members can read and create; project owners can delete.
drop policy if exists "invites readable by members" on public.project_invites;
create policy "invites readable by members" on public.project_invites for select to authenticated
  using (public.is_project_member(project_id, auth.uid()));

drop policy if exists "invites create by members" on public.project_invites;
create policy "invites create by members" on public.project_invites for insert to authenticated
  with check (public.is_project_member(project_id, auth.uid()) and invited_by = auth.uid());

drop policy if exists "invites delete by owners" on public.project_invites;
create policy "invites delete by owners" on public.project_invites for delete to authenticated
  using (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = auth.uid()));

-- Project-scoped tables share one policy pattern.
drop policy if exists "tasks select" on public.tasks;
create policy "tasks select" on public.tasks for select to authenticated
  using (public.is_project_member(project_id, auth.uid()));
drop policy if exists "tasks write" on public.tasks;
create policy "tasks write" on public.tasks for all to authenticated
  using (public.is_project_member(project_id, auth.uid()))
  with check (public.is_project_member(project_id, auth.uid()));

drop policy if exists "meetings select" on public.meetings;
create policy "meetings select" on public.meetings for select to authenticated
  using (public.is_project_member(project_id, auth.uid()));
drop policy if exists "meetings write" on public.meetings;
create policy "meetings write" on public.meetings for all to authenticated
  using (public.is_project_member(project_id, auth.uid()))
  with check (public.is_project_member(project_id, auth.uid()));

drop policy if exists "expenses select" on public.expenses;
create policy "expenses select" on public.expenses for select to authenticated
  using (public.is_project_member(project_id, auth.uid()));
drop policy if exists "expenses write" on public.expenses;
create policy "expenses write" on public.expenses for all to authenticated
  using (public.is_project_member(project_id, auth.uid()))
  with check (public.is_project_member(project_id, auth.uid()));

drop policy if exists "calendar_events select" on public.calendar_events;
create policy "calendar_events select" on public.calendar_events for select to authenticated
  using (public.is_project_member(project_id, auth.uid()));
drop policy if exists "calendar_events write" on public.calendar_events;
create policy "calendar_events write" on public.calendar_events for all to authenticated
  using (public.is_project_member(project_id, auth.uid()))
  with check (public.is_project_member(project_id, auth.uid()));

-- ===== Realtime: broadcast changes so teammates see edits live =====
alter publication supabase_realtime add table public.tasks;
alter publication supabase_realtime add table public.expenses;
alter publication supabase_realtime add table public.calendar_events;
alter publication supabase_realtime add table public.project_invites;

-- Availability & meeting coordination (see migration-availability.sql for the standalone version)
create table if not exists public.availability (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null, start_time text not null, end_time text not null,
  kind text not null default 'busy' check (kind in ('busy','available')),
  note text not null default '', created_at timestamptz not null default now(),
  check (end_time > start_time), unique (project_id, user_id, date, start_time)
);
create table if not exists public.meetings (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  title text not null, date date not null, start_time text not null, end_time text not null,
  status text not null default 'proposed' check (status in ('proposed','confirmed','cancelled')),
  proposed_by uuid references auth.users(id), created_at timestamptz not null default now()
);
create table if not exists public.meeting_responses (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.meetings(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  response text not null default 'pending' check (response in ('confirmed','rejected','pending')),
  attended boolean not null default false, responded_at timestamptz,
  unique (meeting_id, user_id)
);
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
  using (exists (select 1 from public.project_members m join public.meetings mt on mt.id = meeting_responses.meeting_id where mt.project_id = m.project_id and m.user_id = auth.uid()));
drop policy if exists "responses write" on public.meeting_responses;
create policy "responses write" on public.meeting_responses for all to authenticated
  using (exists (select 1 from public.project_members m join public.meetings mt on mt.id = meeting_responses.meeting_id where mt.project_id = m.project_id and m.user_id = auth.uid()))
  with check (exists (select 1 from public.project_members m join public.meetings mt on mt.id = meeting_responses.meeting_id where mt.project_id = m.project_id and m.user_id = auth.uid()));
alter publication supabase_realtime add table public.availability;
alter publication supabase_realtime add table public.meetings;
alter publication supabase_realtime add table public.meeting_responses;

-- ===== Ensure PostgREST can join project_members -> profiles (fixes PGRST200) =====
-- The embedded select 'profiles!inner(...)' requires a resolvable relationship.
-- If migration-shared ran before profiles existed, this FK is missing; add it and reload the schema cache.
alter table public.project_members
  drop constraint if exists project_members_user_id_fkey_profiles;
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'project_members_user_id_profiles_fkey'
      and conrelid = 'public.project_members'::regclass
  ) then
    alter table public.project_members
      add constraint project_members_user_id_profiles_fkey
      foreign key (user_id) references public.profiles(id) on delete cascade;
  end if;
end $$;
notify pgrst, 'reload schema';
