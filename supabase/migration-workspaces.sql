-- SyncKita Reusable Team Workspaces & Member Invite Migration
-- Builds on supabase/schema.sql and supabase/migration-shared.sql.
-- Run in Supabase SQL Editor. Enforces strict workspace-membership RLS.

create table if not exists public.team_workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  linked_project_id uuid references public.projects(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.team_workspace_members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  email text not null,
  display_name text not null default '',
  color text not null default '#5c79a4',
  role text not null default 'member' check (role in ('owner', 'member')),
  status text not null default 'active' check (status in ('active', 'invited')),
  invited_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (workspace_id, email)
);

create index if not exists idx_team_workspace_members_ws
  on public.team_workspace_members (workspace_id);

create index if not exists idx_team_workspace_members_user
  on public.team_workspace_members (user_id);

create or replace function public.is_workspace_member(wid uuid, uid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.team_workspaces w
    where w.id = wid and w.owner_id = uid
  ) or exists (
    select 1 from public.team_workspace_members m
    where m.workspace_id = wid and m.user_id = uid
  )
$$;

-- Auto-activate pending workspace invites when an invited email creates an account
create or replace function public.accept_matching_workspace_invites()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare clean_name text;
begin
  clean_name := coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), new.raw_user_meta_data->>'name', split_part(coalesce(new.email, ''), '@', 1));
  update public.team_workspace_members
    set user_id = new.id,
        status = 'active',
        display_name = case when display_name = '' then clean_name else display_name end
    where lower(email) = lower(coalesce(new.email, ''))
      and user_id is null;
  return new;
end $$;

drop trigger if exists on_auth_user_created_workspace on auth.users;
create trigger on_auth_user_created_workspace
  after insert on auth.users
  for each row execute function public.accept_matching_workspace_invites();

alter table public.team_workspaces enable row level security;
alter table public.team_workspace_members enable row level security;

drop policy if exists "team_workspaces select" on public.team_workspaces;
create policy "team_workspaces select"
  on public.team_workspaces
  for select
  to authenticated
  using (
    public.is_workspace_member(id, auth.uid())
    or exists (
      select 1 from public.team_workspace_members m
      where m.workspace_id = id and lower(m.email) = lower(auth.email())
    )
  );

drop policy if exists "team_workspaces insert" on public.team_workspaces;
create policy "team_workspaces insert"
  on public.team_workspaces
  for insert
  to authenticated
  with check (owner_id = auth.uid());

drop policy if exists "team_workspaces update" on public.team_workspaces;
create policy "team_workspaces update"
  on public.team_workspaces
  for update
  to authenticated
  using (public.is_workspace_member(id, auth.uid()));

drop policy if exists "team_workspaces delete" on public.team_workspaces;
create policy "team_workspaces delete"
  on public.team_workspaces
  for delete
  to authenticated
  using (owner_id = auth.uid());

drop policy if exists "team_workspace_members select" on public.team_workspace_members;
create policy "team_workspace_members select"
  on public.team_workspace_members
  for select
  to authenticated
  using (
    public.is_workspace_member(workspace_id, auth.uid())
    or lower(email) = lower(auth.email())
  );

drop policy if exists "team_workspace_members write" on public.team_workspace_members;
create policy "team_workspace_members write"
  on public.team_workspace_members
  for all
  to authenticated
  using (public.is_workspace_member(workspace_id, auth.uid()))
  with check (public.is_workspace_member(workspace_id, auth.uid()));

-- Confirm a pending workspace invitation when the invited user clicks Accept Invitation
create or replace function public.accept_workspace_invite(invite_member_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  m_row record;
  clean_name text;
begin
  if auth.uid() is null or auth.email() is null then
    raise exception 'You must be signed in to confirm a workspace invitation.';
  end if;
  select * into m_row from public.team_workspace_members where id = invite_member_id;
  if not found then
    raise exception 'This workspace invitation link is invalid or has already been removed.';
  end if;
  if lower(m_row.email) <> lower(auth.email()) then
    raise exception 'This invitation was sent to % — sign in with that email to confirm it.', m_row.email;
  end if;
  clean_name := coalesce(nullif(m_row.display_name, ''), split_part(m_row.email, '@', 1));
  update public.team_workspace_members
    set status = 'active',
        user_id = auth.uid(),
        display_name = clean_name
    where id = m_row.id;
  return m_row.workspace_id;
end $$;

grant execute on function public.accept_workspace_invite(uuid) to authenticated;

notify pgrst, 'reload schema';
