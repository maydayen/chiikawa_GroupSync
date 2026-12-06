-- =============================================================================
-- Synkita Workspace -> Project (1:N) Hierarchy & Leave Request Safeguard
-- =============================================================================
-- REVIEW BEFORE RUNNING ON SHARED/DEPLOYED SUPABASE DATABASE.
-- DO NOT EXECUTE AUTOMATICALLY WITHOUT APPROVAL.
--
-- Non-destructive & backward-compatible migration building on:
--   - supabase/schema.sql
--   - supabase/migration-shared.sql
--   - supabase/migration-workspaces.sql
--   - supabase/migration-rls-isolation.sql
--   - supabase/migration-workspace-permissions.sql
--
-- What this migration adds:
--   1. Adds nullable `workspace_id` FK on `public.projects` referencing
--      `public.team_workspaces(id) on delete set null` so ONE workspace can
--      contain MULTIPLE independent projects without duplicating workspaces.
--   2. Safely backfills `projects.workspace_id` ONLY from existing explicit
--      `team_workspaces.linked_project_id` links. Never merges or deletes
--      existing workspaces or projects.
--   3. Enforces workspace authorization on project creation (INSERT policy on
--      `public.projects`) and adds RPC `add_workspace_members_to_project` so
--      active workspace members join a new project in the same workspace
--      without duplicate invitations.
--   4. Creates `public.workspace_leave_requests` with strict RLS and
--      `approve_workspace_leave_request` RPC so normal members can request to
--      leave, withdraw pending requests, and owners can approve/decline while
--      preserving all historical tasks, contributions, and financial records.
-- =============================================================================

begin;

-- ===== 1. 1:N relationship: projects.workspace_id -> team_workspaces(id) =====
alter table public.projects
  add column if not exists workspace_id uuid references public.team_workspaces(id) on delete set null;

create index if not exists idx_projects_workspace_id
  on public.projects (workspace_id)
  where workspace_id is not null;

-- Safe non-destructive backfill ONLY from explicit existing linked_project_id pointers.
-- Does NOT consolidate or delete separate workspaces even if members overlap.
update public.projects p
set workspace_id = w.id
from public.team_workspaces w
where w.linked_project_id = p.id
  and p.workspace_id is null;

-- Enforce workspace authorization when creating a project inside a workspace.
drop policy if exists "projects create" on public.projects;
drop policy if exists "projects authorized insert" on public.projects;
create policy "projects authorized insert"
  on public.projects
  for insert
  to authenticated
  with check (
    owner_id = auth.uid()
    and (
      workspace_id is null
      or public.is_workspace_member(workspace_id, auth.uid())
    )
  );

-- Allow project owners to add active members of the project's parent workspace
-- directly into `project_members` without sending duplicate workspace invitations.
create or replace function public.add_workspace_members_to_project(
  pid uuid,
  member_user_ids uuid[]
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  proj_ws_id uuid;
  proj_owner uuid;
  uid uuid;
  inserted_count integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.';
  end if;

  select workspace_id, owner_id into proj_ws_id, proj_owner
  from public.projects
  where id = pid;

  if not found then
    raise exception 'Project not found.';
  end if;

  if proj_owner <> auth.uid() then
    raise exception 'Only the project creator can assign initial project participants.';
  end if;

  if proj_ws_id is null then
    raise exception 'Project is not linked to a team workspace.';
  end if;

  if not public.is_workspace_member(proj_ws_id, auth.uid()) then
    raise exception 'You are not an active member of the parent workspace.';
  end if;

  foreach uid in array coalesce(member_user_ids, array[]::uuid[]) loop
    if uid is not null and uid <> auth.uid() and public.is_workspace_member(proj_ws_id, uid) then
      insert into public.project_members (project_id, user_id, role)
      values (pid, uid, 'member')
      on conflict (project_id, user_id) do nothing;
      if found then
        inserted_count := inserted_count + 1;
      end if;
    end if;
  end loop;

  return inserted_count;
end
$$;

grant execute on function public.add_workspace_members_to_project(uuid, uuid[]) to authenticated;

-- ===== 2. Leave Workspace Request, Approval & Withdrawal Safeguard =====
create table if not exists public.workspace_leave_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.team_workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  reason text not null default '',
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uniq_pending_leave_request_per_member
  on public.workspace_leave_requests (workspace_id, user_id)
  where status = 'pending';

create index if not exists idx_workspace_leave_requests_ws_status
  on public.workspace_leave_requests (workspace_id, status);

create or replace function public.touch_workspace_leave_requests_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

drop trigger if exists trg_workspace_leave_requests_updated_at on public.workspace_leave_requests;
create trigger trg_workspace_leave_requests_updated_at
  before update on public.workspace_leave_requests
  for each row execute function public.touch_workspace_leave_requests_updated_at();

alter table public.workspace_leave_requests enable row level security;

-- Requester sees their own requests; workspace owner sees all requests for their workspace.
drop policy if exists "leave requests select self or owner" on public.workspace_leave_requests;
create policy "leave requests select self or owner"
  on public.workspace_leave_requests
  for select
  to authenticated
  using (
    user_id = auth.uid()
    or public.is_workspace_owner(workspace_id, auth.uid())
  );

-- Active non-owner workspace members can submit a pending leave request for themselves.
drop policy if exists "leave requests insert active member" on public.workspace_leave_requests;
create policy "leave requests insert active member"
  on public.workspace_leave_requests
  for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and status = 'pending'
    and public.is_workspace_member(workspace_id, auth.uid())
    and not public.is_workspace_owner(workspace_id, auth.uid())
  );

-- Requester can withdraw their own pending request; owner can reject pending requests.
-- (Approval runs via SECURITY DEFINER RPC below so membership removal is atomic.)
drop policy if exists "leave requests update withdraw or reject" on public.workspace_leave_requests;
create policy "leave requests update withdraw or reject"
  on public.workspace_leave_requests
  for update
  to authenticated
  using (
    status = 'pending'
    and (
      user_id = auth.uid()
      or public.is_workspace_owner(workspace_id, auth.uid())
    )
  )
  with check (
    (user_id = auth.uid() and status = 'withdrawn')
    or (public.is_workspace_owner(workspace_id, auth.uid()) and status in ('approved', 'rejected'))
  );

-- Atomic owner approval: marks request approved and revokes workspace + associated
-- project memberships while strictly preserving historical tasks, contributions,
-- expenses, and receipts.
create or replace function public.approve_workspace_leave_request(request_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  req record;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.';
  end if;

  select * into req
  from public.workspace_leave_requests
  where id = request_id;

  if not found then
    raise exception 'Leave request not found.';
  end if;

  if req.status <> 'pending' then
    raise exception 'This leave request is no longer pending.';
  end if;

  if not public.is_workspace_owner(req.workspace_id, auth.uid()) then
    raise exception 'Only the workspace owner can approve leave requests.';
  end if;

  update public.workspace_leave_requests
    set status = 'approved',
        reviewed_by = auth.uid(),
        reviewed_at = now()
    where id = req.id;

  -- Remove non-owner workspace membership
  delete from public.team_workspace_members
    where workspace_id = req.workspace_id
      and user_id = req.user_id
      and role <> 'owner';

  -- Remove non-owner membership across all projects belonging to this workspace
  -- (tasks, expenses, contribution_events remain untouched).
  delete from public.project_members pm
    using public.projects p
    where pm.project_id = p.id
      and pm.user_id = req.user_id
      and pm.role <> 'owner'
      and (
        p.workspace_id = req.workspace_id
        or exists (
          select 1 from public.team_workspaces w
          where w.id = req.workspace_id and w.linked_project_id = p.id
        )
      );

  return req.workspace_id;
end
$$;

grant execute on function public.approve_workspace_leave_request(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
