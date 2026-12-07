-- =============================================================================
-- Synkita Workspace Authorisation & Data Isolation Hardening Migration
-- =============================================================================
-- REVIEW BEFORE RUNNING ON SHARED/DEPLOYED SUPABASE DATABASE.
--
-- Fixes confirmed RLS vulnerabilities:
--   1. Enables RLS explicitly on ALL core project tables (projects,
--      project_members, tasks, expenses, resources, requirements,
--      contribution_events, project_invites, calendar_events, availability,
--      meetings, meeting_responses, team_workspaces, team_workspace_members).
--   2. Removes pending-invite SELECT bypass on `projects` and `project_members`
--      so unaccepted invitees cannot read private project metadata or rosters.
--   3. Adds security-definer helpers `is_project_owner` and
--      `is_project_access_allowed` so policies are recursion-free and consistently
--      grant access ONLY to project owners or accepted `project_members`.
--   4. Hardens `is_workspace_member` and `team_workspaces` /
--      `team_workspace_members` policies so pending workspace invites
--      (`status = 'invited'`) cannot view or modify workspace data before
--      explicit acceptance.
--   5. Tightens `accept_invite_by_token`, `accept_matching_invites`, and
--      `accept_workspace_invite` to validate `status = 'pending'` / `'invited'`.
--
-- Optional read-only diagnostic queries (run separately BEFORE this migration
-- to inspect any unexpected/manually-created permissive policies or disabled RLS):
--
--   select tablename, rowsecurity
--   from pg_tables
--   where schemaname = 'public'
--   order by tablename;
--
--   select schemaname, tablename, policyname, roles, cmd, qual, with_check
--   from pg_policies
--   where schemaname = 'public'
--   order by tablename, policyname;
-- =============================================================================

begin;

-- ===== 1. Recursion-free authorisation helper functions =====
create or replace function public.is_project_owner(pid uuid, uid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select uid is not null and exists (
    select 1 from public.projects p
    where p.id = pid and p.owner_id = uid
  )
$$;

create or replace function public.is_project_member(pid uuid, uid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select uid is not null and exists (
    select 1 from public.project_members m
    where m.project_id = pid and m.user_id = uid
  )
$$;

create or replace function public.is_project_access_allowed(pid uuid, uid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select uid is not null and (
    public.is_project_owner(pid, uid)
    or public.is_project_member(pid, uid)
  )
$$;

-- Active workspace membership ONLY: pending (`status = 'invited'`) rows do NOT qualify.
create or replace function public.is_workspace_member(wid uuid, uid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select uid is not null and (
    exists (
      select 1 from public.team_workspaces w
      where w.id = wid and w.owner_id = uid
    )
    or exists (
      select 1 from public.team_workspace_members m
      where m.workspace_id = wid
        and m.user_id = uid
        and m.status = 'active'
    )
  )
$$;

-- ===== 2. Enforce RLS on all core project & collaboration tables =====
alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.project_invites enable row level security;
alter table public.tasks enable row level security;
alter table public.expenses enable row level security;
alter table public.calendar_events enable row level security;
alter table public.availability enable row level security;
alter table public.meetings enable row level security;
alter table public.meeting_responses enable row level security;
alter table public.resources enable row level security;
alter table public.requirements enable row level security;
alter table public.contribution_events enable row level security;

-- Drop any legacy or manually-added permissive policies on core project tables
-- so no stale `USING (true)` policy can bypass isolation.
do $$
declare
  pol record;
begin
  for pol in
    select tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename in (
        'projects', 'project_members', 'project_invites',
        'tasks', 'expenses', 'calendar_events',
        'availability', 'meetings', 'meeting_responses',
        'resources', 'requirements', 'contribution_events'
      )
  loop
    execute format('drop policy if exists %I on public.%I', pol.policyname, pol.tablename);
  end loop;
end $$;

-- ===== 3. Strict project & membership policies (no pending-invite leakage) =====
create policy "projects owner or member select"
  on public.projects for select to authenticated
  using (owner_id = auth.uid() or public.is_project_member(id, auth.uid()));

create policy "projects owner insert"
  on public.projects for insert to authenticated
  with check (owner_id = auth.uid());

create policy "projects owner or member update"
  on public.projects for update to authenticated
  using (owner_id = auth.uid() or public.is_project_member(id, auth.uid()))
  with check (owner_id = auth.uid() or public.is_project_member(id, auth.uid()));

create policy "projects owner delete"
  on public.projects for delete to authenticated
  using (owner_id = auth.uid());

-- project_members: readable only by owner or accepted members; writable only by owner.
create policy "project_members authorized select"
  on public.project_members for select to authenticated
  using (public.is_project_access_allowed(project_id, auth.uid()));

create policy "project_members owner insert"
  on public.project_members for insert to authenticated
  with check (public.is_project_owner(project_id, auth.uid()));

create policy "project_members owner delete"
  on public.project_members for delete to authenticated
  using (public.is_project_owner(project_id, auth.uid()));

-- project_invites: readable/creatable/updatable by project owner or accepted members;
-- deletable by project owner. Pending invitees accept via accept_invite_by_token RPC.
create policy "project_invites authorized select"
  on public.project_invites for select to authenticated
  using (public.is_project_access_allowed(project_id, auth.uid()));

create policy "project_invites authorized insert"
  on public.project_invites for insert to authenticated
  with check (
    public.is_project_access_allowed(project_id, auth.uid())
    and invited_by = auth.uid()
  );

create policy "project_invites authorized update"
  on public.project_invites for update to authenticated
  using (public.is_project_access_allowed(project_id, auth.uid()))
  with check (public.is_project_access_allowed(project_id, auth.uid()));

create policy "project_invites owner delete"
  on public.project_invites for delete to authenticated
  using (public.is_project_owner(project_id, auth.uid()));

-- ===== 4. Project-scoped child tables =====
create policy "tasks authorized select"
  on public.tasks for select to authenticated
  using (public.is_project_access_allowed(project_id, auth.uid()));
create policy "tasks authorized write"
  on public.tasks for all to authenticated
  using (public.is_project_access_allowed(project_id, auth.uid()))
  with check (public.is_project_access_allowed(project_id, auth.uid()));

create policy "expenses authorized select"
  on public.expenses for select to authenticated
  using (public.is_project_access_allowed(project_id, auth.uid()));
create policy "expenses authorized write"
  on public.expenses for all to authenticated
  using (public.is_project_access_allowed(project_id, auth.uid()))
  with check (public.is_project_access_allowed(project_id, auth.uid()));

create policy "calendar_events authorized select"
  on public.calendar_events for select to authenticated
  using (public.is_project_access_allowed(project_id, auth.uid()));
create policy "calendar_events authorized write"
  on public.calendar_events for all to authenticated
  using (public.is_project_access_allowed(project_id, auth.uid()))
  with check (public.is_project_access_allowed(project_id, auth.uid()));

create policy "availability authorized select"
  on public.availability for select to authenticated
  using (public.is_project_access_allowed(project_id, auth.uid()));
create policy "availability authorized write"
  on public.availability for all to authenticated
  using (public.is_project_access_allowed(project_id, auth.uid()))
  with check (public.is_project_access_allowed(project_id, auth.uid()));

create policy "meetings authorized select"
  on public.meetings for select to authenticated
  using (public.is_project_access_allowed(project_id, auth.uid()));
create policy "meetings authorized write"
  on public.meetings for all to authenticated
  using (public.is_project_access_allowed(project_id, auth.uid()))
  with check (public.is_project_access_allowed(project_id, auth.uid()));

create policy "meeting_responses authorized select"
  on public.meeting_responses for select to authenticated
  using (
    exists (
      select 1 from public.meetings mt
      where mt.id = meeting_responses.meeting_id
        and public.is_project_access_allowed(mt.project_id, auth.uid())
    )
  );
create policy "meeting_responses authorized write"
  on public.meeting_responses for all to authenticated
  using (
    exists (
      select 1 from public.meetings mt
      where mt.id = meeting_responses.meeting_id
        and public.is_project_access_allowed(mt.project_id, auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.meetings mt
      where mt.id = meeting_responses.meeting_id
        and public.is_project_access_allowed(mt.project_id, auth.uid())
    )
  );

create policy "resources authorized select"
  on public.resources for select to authenticated
  using (public.is_project_access_allowed(project_id, auth.uid()));
create policy "resources authorized write"
  on public.resources for all to authenticated
  using (public.is_project_access_allowed(project_id, auth.uid()))
  with check (public.is_project_access_allowed(project_id, auth.uid()));

create policy "requirements authorized select"
  on public.requirements for select to authenticated
  using (public.is_project_access_allowed(project_id, auth.uid()));
create policy "requirements authorized write"
  on public.requirements for all to authenticated
  using (public.is_project_access_allowed(project_id, auth.uid()))
  with check (public.is_project_access_allowed(project_id, auth.uid()));

create policy "contribution_events authorized select"
  on public.contribution_events for select to authenticated
  using (public.is_project_access_allowed(project_id, auth.uid()));
create policy "contribution_events authorized write"
  on public.contribution_events for all to authenticated
  using (public.is_project_access_allowed(project_id, auth.uid()))
  with check (public.is_project_access_allowed(project_id, auth.uid()));

-- ===== 5. Harden invite acceptance functions =====
create or replace function public.accept_invite_by_token(invite_token uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  inv record;
  pid uuid;
begin
  if auth.uid() is null or auth.email() is null then
    raise exception 'You must be signed in to accept an invitation.';
  end if;
  select * into inv
  from public.project_invites
  where token = invite_token and status = 'pending';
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

-- Only auto-convert genuinely pending invites on brand-new account creation.
create or replace function public.accept_matching_invites()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare pid uuid;
begin
  update public.profiles p
    set display_name = coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), new.raw_user_meta_data->>'name', split_part(coalesce(new.email, ''), '@', 1)),
        email = coalesce(new.email, '')
    where p.id = new.id and p.display_name = '';
  for pid in
    select project_id from public.project_invites
    where lower(email) = lower(coalesce(new.email, ''))
      and status = 'pending'
  loop
    insert into public.project_members (project_id, user_id, role)
    values (pid, new.id, 'member')
    on conflict (project_id, user_id) do nothing;
    update public.project_invites
      set status = 'accepted'
      where project_id = pid
        and lower(email) = lower(coalesce(new.email, ''))
        and status = 'pending';
  end loop;
  return new;
end $$;

-- ===== 6. Harden team_workspaces & team_workspace_members (if installed) =====
do $$
declare
  pol record;
begin
  if to_regclass('public.team_workspaces') is not null
     and to_regclass('public.team_workspace_members') is not null then
    alter table public.team_workspaces enable row level security;
    alter table public.team_workspace_members enable row level security;

    for pol in
      select tablename, policyname
      from pg_policies
      where schemaname = 'public'
        and tablename in ('team_workspaces', 'team_workspace_members')
    loop
      execute format('drop policy if exists %I on public.%I', pol.policyname, pol.tablename);
    end loop;

    -- Strictly active members or owners only (pending invitees accept via accept_workspace_invite RPC).
    create policy "team_workspaces active member select"
      on public.team_workspaces for select to authenticated
      using (public.is_workspace_member(id, auth.uid()));

    create policy "team_workspaces owner insert"
      on public.team_workspaces for insert to authenticated
      with check (owner_id = auth.uid());

    create policy "team_workspaces active member update"
      on public.team_workspaces for update to authenticated
      using (public.is_workspace_member(id, auth.uid()))
      with check (public.is_workspace_member(id, auth.uid()));

    create policy "team_workspaces owner delete"
      on public.team_workspaces for delete to authenticated
      using (owner_id = auth.uid());

    create policy "team_workspace_members active member select"
      on public.team_workspace_members for select to authenticated
      using (public.is_workspace_member(workspace_id, auth.uid()));

    create policy "team_workspace_members active member write"
      on public.team_workspace_members for all to authenticated
      using (public.is_workspace_member(workspace_id, auth.uid()))
      with check (public.is_workspace_member(workspace_id, auth.uid()));

    create or replace function public.accept_workspace_invite(invite_member_id uuid)
    returns uuid
    language plpgsql
    security definer
    set search_path = public
    as $fn$
    declare
      m_row record;
      clean_name text;
    begin
      if auth.uid() is null or auth.email() is null then
        raise exception 'You must be signed in to confirm a workspace invitation.';
      end if;
      select * into m_row
      from public.team_workspace_members
      where id = invite_member_id and status = 'invited';
      if not found then
        raise exception 'This workspace invitation link is invalid or has already been confirmed.';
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
    end $fn$;

    grant execute on function public.accept_workspace_invite(uuid) to authenticated;
  end if;
end $$;

-- ===== 7. Grant table privileges to authenticated role (RLS policies enforce isolation) =====
grant usage on schema public to anon, authenticated;
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'profiles', 'projects', 'project_members', 'project_invites',
    'tasks', 'expenses', 'calendar_events',
    'availability', 'meetings', 'meeting_responses',
    'resources', 'requirements', 'contribution_events',
    'team_workspaces', 'team_workspace_members',
    'ai_pending_actions', 'ai_action_audit_logs',
    'knowledge_documents', 'knowledge_chunks',
    'github_repositories', 'github_commits', 'github_pull_requests',
    'google_documents', 'google_doc_revisions', 'google_doc_section_contributions',
    'task_distribution_reports', 'user_productivity_preferences'
  ]
  loop
    if to_regclass(format('public.%I', tbl)) is not null then
      execute format('grant select, insert, update, delete on table public.%I to authenticated', tbl);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;
