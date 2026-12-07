-- =====================================================================
-- DIAGNOSTIC: run these in Supabase SQL Editor (project kovfkyatbhobjntguete)
-- to inspect the ACTUAL deployed schema, policies, and data. Read-only.
-- =====================================================================

-- 1. Actual columns on the deployed tasks table
--    EXPECTED: id, project_id, title, assignee_id, due_date, status, priority,
--    created_at, updated_at. If start_time/end_time/ai_target_date/
--    estimated_effort_hours etc. are MISSING, any payload referencing them
--    fails with 42703/PGRST204.
select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name = 'tasks'
order by ordinal_position;

-- 2. Actual status constraint values
--    EXPECTED: check constraint allowing exactly 'todo','in_progress','review','done'
select conname, pg_get_constraintdef(oid)
from pg_constraint
where conrelid = 'public.tasks'::regclass and contype = 'c';

-- 3. RLS enabled + policies actually applied to tasks
--    EXPECTED: rowsecurity = true; at least one permissive UPDATE/FOR ALL policy
--    whose qual/with_check calls is_project_access_allowed(project_id, auth.uid()).
select tablename, rowsecurity from pg_tables
where schemaname = 'public' and tablename = 'tasks';

select policyname, cmd, qual, with_check
from pg_policies
where schemaname = 'public' and tablename = 'tasks';

-- 4. The access function definition actually deployed
--    EXPECTED: security definer; owner OR project_members membership.
select prosrc from pg_proc where proname = 'is_project_access_allowed';

-- 5. Any triggers on tasks that could reject or overwrite status changes
--    EXPECTED: none (or only updated_at maintenance).
select tgname, pg_get_triggerdef(oid)
from pg_trigger
where tgrelid = 'public.tasks'::regclass and not tgisinternal;

-- 6. Membership check for YOUR current user (replace the email + project title)
--    EXPECTED: your uid appears with role 'owner' or 'member'. If NO row is
--    returned, RLS legitimately blocks your updates — that is the bug's cause.
select pm.project_id, p.title, pm.user_id, pm.role
from public.project_members pm
join public.projects p on p.id = pm.project_id
join public.profiles pr on pr.id = pm.user_id
where pr.email = '<your-email@example.com>'
  and p.title = '<project title e.g. ILMU>';

-- 7. Current status values actually stored (are they within the constraint?)
--    EXPECTED: only 'todo','in_progress','review','done'.
select status, count(*) from public.tasks group by status;

-- 8. Grant-level privileges for the authenticated role on tasks
--    EXPECTED: archeck U (UPDATE) and arcols include 's' (SELECT) for role 'authenticated'.
select grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'tasks'
order by privilege_type;

-- 9. OPTIONAL FIX (run ONLY if query 1 shows start_time/end_time missing but you
--    want task time slots persisted; safe, non-destructive, additive only):
-- alter table public.tasks
--   add column if not exists start_time text,
--   add column if not exists end_time text;
