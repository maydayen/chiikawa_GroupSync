-- =============================================================================
-- Synkita Workspace Owner & Member Permissions RLS Migration
-- =============================================================================
-- REVIEW BEFORE RUNNING ON SHARED/DEPLOYED SUPABASE DATABASE.
-- Builds on supabase/migration-workspaces.sql and supabase/migration-rls-isolation.sql.
--
-- Enforces strict database-level owner vs. member permissions:
--   1. Workspace Owner ONLY:
--      - Invite members (INSERT into team_workspace_members / project_invites)
--      - Update workspace details / rename (UPDATE on team_workspaces)
--      - Delete workspace (DELETE on team_workspaces)
--      - Remove non-owner members or cancel pending invites (DELETE where role <> 'owner')
--      - Cannot remove themselves as owner (enforced via role <> 'owner')
--   2. Workspace Member (normal member):
--      - View workspace and member roster (SELECT)
--      - Cannot invite, update/rename, delete workspace, remove others, or cancel invites
--      - Can voluntarily leave by deleting ONLY their own non-owner membership row
--   3. Preserves all historical records:
--      - tasks, expenses, contribution_events, meetings, and availability reference
--        projects(id) and auth.users(id), NOT project_members / team_workspace_members,
--        so leaving or removing a member never deletes historical work or financial records.
-- =============================================================================

begin;

-- Recursion-free owner check helpers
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

create or replace function public.is_workspace_owner(wid uuid, uid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select uid is not null and exists (
    select 1 from public.team_workspaces w
    where w.id = wid and w.owner_id = uid
  )
$$;

-- ===== 1. Project memberships & invites: owner-only admin + member voluntary leave =====
drop policy if exists "owners remove members" on public.project_members;
drop policy if exists "project_members owner delete" on public.project_members;
drop policy if exists "project_members owner remove or self leave" on public.project_members;
create policy "project_members owner remove or self leave"
  on public.project_members for delete to authenticated
  using (
    -- Owner can remove non-owner members (never themselves)
    (public.is_project_owner(project_id, auth.uid()) and role <> 'owner')
    -- Normal members can voluntarily leave (never an owner row)
    or (user_id = auth.uid() and role <> 'owner')
  );

-- Invites: only project owners can create, update, or cancel pending invitations;
-- accepted members can still read pending invites for roster visibility.
drop policy if exists "invites create by members" on public.project_invites;
drop policy if exists "project_invites authorized insert" on public.project_invites;
drop policy if exists "project_invites owner insert" on public.project_invites;
create policy "project_invites owner insert"
  on public.project_invites for insert to authenticated
  with check (
    public.is_project_owner(project_id, auth.uid())
    and invited_by = auth.uid()
  );

drop policy if exists "project_invites authorized update" on public.project_invites;
drop policy if exists "project_invites owner update" on public.project_invites;
create policy "project_invites owner update"
  on public.project_invites for update to authenticated
  using (public.is_project_owner(project_id, auth.uid()))
  with check (public.is_project_owner(project_id, auth.uid()));

drop policy if exists "invites delete by owners" on public.project_invites;
drop policy if exists "project_invites owner delete" on public.project_invites;
create policy "project_invites owner delete"
  on public.project_invites for delete to authenticated
  using (public.is_project_owner(project_id, auth.uid()));

-- ===== 2. Standalone Team Workspaces: owner-only admin + member voluntary leave =====
do $$
begin
  if to_regclass('public.team_workspaces') is not null
     and to_regclass('public.team_workspace_members') is not null then

    -- Only owner can rename / update or delete a team workspace
    drop policy if exists "team_workspaces update" on public.team_workspaces;
    drop policy if exists "team_workspaces active member update" on public.team_workspaces;
    drop policy if exists "team_workspaces owner update" on public.team_workspaces;
    create policy "team_workspaces owner update"
      on public.team_workspaces for update to authenticated
      using (owner_id = auth.uid())
      with check (owner_id = auth.uid());

    drop policy if exists "team_workspaces delete" on public.team_workspaces;
    drop policy if exists "team_workspaces owner delete" on public.team_workspaces;
    create policy "team_workspaces owner delete"
      on public.team_workspaces for delete to authenticated
      using (owner_id = auth.uid());

    -- Replace overly broad "for all" write policy on team_workspace_members
    drop policy if exists "team_workspace_members write" on public.team_workspace_members;
    drop policy if exists "team_workspace_members active member write" on public.team_workspace_members;
    drop policy if exists "team_workspace_members owner insert" on public.team_workspace_members;
    drop policy if exists "team_workspace_members owner update" on public.team_workspace_members;
    drop policy if exists "team_workspace_members owner remove or self leave" on public.team_workspace_members;

    -- Owner-only invite / add member
    create policy "team_workspace_members owner insert"
      on public.team_workspace_members for insert to authenticated
      with check (public.is_workspace_owner(workspace_id, auth.uid()));

    -- Owner-only member updates (invite acceptance continues via SECURITY DEFINER RPC)
    create policy "team_workspace_members owner update"
      on public.team_workspace_members for update to authenticated
      using (public.is_workspace_owner(workspace_id, auth.uid()))
      with check (public.is_workspace_owner(workspace_id, auth.uid()));

    -- Owner removes non-owner members / cancels invites; normal member can voluntarily leave
    create policy "team_workspace_members owner remove or self leave"
      on public.team_workspace_members for delete to authenticated
      using (
        (public.is_workspace_owner(workspace_id, auth.uid()) and role <> 'owner')
        or (user_id = auth.uid() and role <> 'owner')
      );
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
