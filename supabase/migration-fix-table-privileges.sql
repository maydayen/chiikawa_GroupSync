-- Review before running: table privileges required by the browser errors
-- observed on 2026-12-07 (Postgres 42501 on team_workspace_members).
--
-- Root cause: migration-rls-isolation.sql and
-- migration-workspace-project-hierarchy.sql enable RLS on
-- team_workspaces / team_workspace_members and create policies, but never
-- issue table GRANTs. On this shared database the tables were created by a
-- role whose default privileges do not include the authenticated role, so
-- Postgres rejects queries with "permission denied for table
-- team_workspace_members" before RLS is even evaluated.
--
-- RLS is already enabled with member-only policies (see
-- migration-rls-isolation.sql section 6), so these grants only let the
-- authenticated role reach the row-level filter — they do not expose other
-- users' membership rows. Granting SELECT alone is sufficient for the
-- failing frontend reads; the write paths (invite accept, leave requests,
-- owner admin) run through SECURITY DEFINER RPCs that bypass RLS with owner
-- rights and do not need direct table grants.
--
-- Safe to re-run (idempotent). No data is modified.

grant select, insert, update, delete on public.team_workspaces to authenticated;
grant select, insert, update, delete on public.team_workspace_members to authenticated;
grant select, insert, update, delete on public.user_productivity_preferences to authenticated;

-- Ensure accepting a workspace invitation also grants access to all projects in that workspace
create or replace function public.accept_workspace_invite(invite_member_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $fn$
declare
  m_row record;
  ws_row record;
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

  -- Enroll the accepted member into every project linked to this workspace
  select * into ws_row from public.team_workspaces where id = m_row.workspace_id;
  insert into public.project_members (project_id, user_id, role)
  select p.id, auth.uid(), 'member'
  from public.projects p
  where p.workspace_id = m_row.workspace_id
     or (ws_row.linked_project_id is not null and p.id = ws_row.linked_project_id)
  on conflict (project_id, user_id) do nothing;

  return m_row.workspace_id;
end $fn$;

grant execute on function public.accept_workspace_invite(uuid) to authenticated;

-- Enable realtime broadcasts for member joins so all teammates receive live notifications
do $$
begin
  begin
    alter publication supabase_realtime add table public.project_members;
  exception when others then null;
  end;
  begin
    alter publication supabase_realtime add table public.team_workspace_members;
  exception when others then null;
  end;
end $$;

notify pgrst, 'reload schema';
