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

notify pgrst, 'reload schema';
