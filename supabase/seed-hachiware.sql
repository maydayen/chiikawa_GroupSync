-- Seed "Sustainable Campus" and "Design Studio" (projects, tasks, schedule,
-- availability, and budget expenses) into Supabase for hachiware@gmail.com.
-- Prerequisite: sign up / sign in once as hachiware@gmail.com in the app so
-- auth.users contains that account, then run this script in Supabase SQL Editor.

do $$
declare
  v_uid uuid;
  v_campus_id uuid;
  v_studio_id uuid;
begin
  select id into v_uid
  from auth.users
  where lower(email) = 'hachiware@gmail.com'
  limit 1;

  if v_uid is null then
    raise exception 'Account hachiware@gmail.com not found in auth.users. Sign in or sign up once with hachiware@gmail.com in the app first, then re-run this script.';
  end if;

  -- Ensure profile exists with display_name = 'hachiware'
  insert into public.profiles (id, display_name, email)
  values (v_uid, 'hachiware', 'hachiware@gmail.com')
  on conflict (id) do update
    set display_name = 'hachiware',
        email = 'hachiware@gmail.com';

  -- ===== 1. Sustainable Campus =====
  select id into v_campus_id
  from public.projects
  where owner_id = v_uid and name = 'Sustainable Campus'
  limit 1;

  if v_campus_id is null then
    insert into public.projects (name, course, owner_id, due_date, budget, currency)
    values ('Sustainable Campus', 'ENV302 · Group assignment', v_uid, date '2026-12-08', 500.00, 'MYR')
    returning id into v_campus_id;

    insert into public.project_members (project_id, user_id, role)
    values (v_campus_id, v_uid, 'owner')
    on conflict (project_id, user_id) do nothing;

    -- Tasks (Task Distribution)
    insert into public.tasks (project_id, title, assignee_id, due_date, status, priority) values
      (v_campus_id, 'Complete student survey analysis', null, date '2026-11-30', 'in_progress', 'high'),
      (v_campus_id, 'Design the final presentation', v_uid, date '2026-12-03', 'in_progress', 'high'),
      (v_campus_id, 'Write sustainability recommendations', null, date '2026-12-04', 'todo', 'medium'),
      (v_campus_id, 'Review report against the rubric', null, date '2026-12-06', 'review', 'medium'),
      (v_campus_id, 'Research campus energy use', v_uid, date '2026-11-28', 'done', 'medium'),
      (v_campus_id, 'Draft the project proposal', null, date '2026-11-28', 'done', 'medium'),
      (v_campus_id, 'Collect student responses', null, date '2026-11-28', 'done', 'medium'),
      (v_campus_id, 'Outline the final report', null, date '2026-11-28', 'done', 'medium'),
      (v_campus_id, 'Compare case studies', v_uid, date '2026-11-28', 'done', 'medium'),
      (v_campus_id, 'Define project objectives', null, date '2026-11-28', 'done', 'medium');

    -- Expenses (Budget)
    insert into public.expenses (project_id, paid_by, description, amount, spent_on) values
      (v_campus_id, v_uid, 'Presentation materials', 48.00, date '2026-11-28'),
      (v_campus_id, v_uid, 'Survey printing', 32.00, date '2026-11-29'),
      (v_campus_id, v_uid, 'Prototype supplies', 105.00, date '2026-11-30');

    -- Calendar Events (Schedule)
    insert into public.calendar_events (project_id, title, date, start_time, end_time, kind, location, note, created_by) values
      (v_campus_id, 'Weekly team check-in', date '2026-12-01', '09:00', '10:00', 'team', 'Library · Room 2', 'Share progress and decide the next step.', v_uid),
      (v_campus_id, 'Research & writing', date '2026-12-01', '10:30', '12:00', 'focus', '', 'A quiet block to bring the report together.', v_uid),
      (v_campus_id, 'Design review', date '2026-12-03', '14:00', '15:00', 'team', 'Studio 4', 'Review the presentation with the team.', v_uid),
      (v_campus_id, 'First draft milestone', date '2026-12-04', '11:00', '11:30', 'deadline', '', 'Share a draft for team feedback.', v_uid);

    -- Availability (Schedule availability for hachiware)
    insert into public.availability (project_id, user_id, date, start_time, end_time, kind, note) values
      (v_campus_id, v_uid, date '2026-12-01', '13:00', '15:00', 'busy', 'Class: Statistics'),
      (v_campus_id, v_uid, date '2026-12-03', '09:00', '11:00', 'busy', 'Lecture'),
      (v_campus_id, v_uid, date '2026-12-02', '14:00', '18:00', 'available', 'Free for group work')
    on conflict (project_id, user_id, date, start_time) do nothing;
  end if;

  -- ===== 2. Design Studio =====
  select id into v_studio_id
  from public.projects
  where owner_id = v_uid and name = 'Design Studio'
  limit 1;

  if v_studio_id is null then
    insert into public.projects (name, course, owner_id, due_date, budget, currency)
    values ('Design Studio', 'DES201 · Team project', v_uid, date '2026-12-15', 200.00, 'MYR')
    returning id into v_studio_id;

    insert into public.project_members (project_id, user_id, role)
    values (v_studio_id, v_uid, 'owner')
    on conflict (project_id, user_id) do nothing;
  end if;
end $$;
