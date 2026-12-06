-- Seed "Sustainable Campus" and "Design Studio" (projects, tasks, schedule,
-- availability, and budget expenses) into Supabase for demo@gmail.com.
-- Idempotent and non-duplicating: safe to re-run at any time.

do $$
declare
  v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  v_uid uuid;
  v_campus_id uuid;
  v_studio_id uuid;
begin
  select id into v_uid
  from auth.users
  where lower(email) = 'demo@gmail.com'
  limit 1;

  if v_uid is null then
    raise exception 'Account demo@gmail.com not found in auth.users. Sign in or sign up once with demo@gmail.com in the app first, then re-run this script.';
  end if;

  -- Ensure profile exists for demo@gmail.com
  insert into public.profiles (id, display_name, email)
  values (v_uid, 'demo', 'demo@gmail.com')
  on conflict (id) do update
    set display_name = 'demo',
        email = 'demo@gmail.com';

  -- ===== 1. Sustainable Campus =====
  select id into v_campus_id
  from public.projects
  where owner_id = v_uid and name = 'Sustainable Campus'
  limit 1;

  if v_campus_id is null then
    insert into public.projects (name, course, owner_id, due_date, budget, currency)
    values ('Sustainable Campus', 'ENV302 · Group assignment', v_uid, (v_today + 7), 500.00, 'MYR')
    returning id into v_campus_id;
  end if;

  insert into public.project_members (project_id, user_id, role)
  values (v_campus_id, v_uid, 'owner')
  on conflict (project_id, user_id) do nothing;

  insert into public.tasks (project_id, title, assignee_id, due_date, status, priority)
  select v_campus_id, t.title, t.assignee_id, t.due_date, t.status, t.priority
  from (values
    ('Complete student survey analysis', null::uuid, (v_today + -1), 'in_progress', 'high'),
    ('Design the final presentation', v_uid, (v_today + 2), 'in_progress', 'high'),
    ('Write sustainability recommendations', null::uuid, (v_today + 3), 'todo', 'medium'),
    ('Review report against the rubric', null::uuid, (v_today + 5), 'review', 'medium'),
    ('Research campus energy use', v_uid, (v_today + -3), 'done', 'medium'),
    ('Draft the project proposal', null::uuid, (v_today + -3), 'done', 'medium'),
    ('Collect student responses', null::uuid, (v_today + -3), 'done', 'medium'),
    ('Outline the final report', null::uuid, (v_today + -3), 'done', 'medium'),
    ('Compare case studies', v_uid, (v_today + -3), 'done', 'medium'),
    ('Define project objectives', null::uuid, (v_today + -3), 'done', 'medium')
  ) as t(title, assignee_id, due_date, status, priority)
  where not exists (
    select 1 from public.tasks existing
    where existing.project_id = v_campus_id and existing.title = t.title
  );

  insert into public.expenses (project_id, paid_by, description, amount, spent_on)
  select v_campus_id, v_uid, e.description, e.amount, e.spent_on
  from (values
    ('Presentation materials', 48.00, (v_today + -3)),
    ('Survey printing', 32.00, (v_today + -2)),
    ('Prototype supplies', 105.00, (v_today + -1))
  ) as e(description, amount, spent_on)
  where not exists (
    select 1 from public.expenses existing
    where existing.project_id = v_campus_id and existing.description = e.description
  );

  insert into public.calendar_events (project_id, title, date, start_time, end_time, kind, location, note, created_by)
  select v_campus_id, c.title, c.date, c.start_time, c.end_time, c.kind, c.location, c.note, v_uid
  from (values
    ('Weekly team check-in', (v_today + 1), '09:00', '10:00', 'team', 'Library · Room 2', 'Share progress and decide the next step.'),
    ('Research & writing', (v_today + 1), '10:30', '12:00', 'focus', '', 'A quiet block to bring the report together.'),
    ('Design review', (v_today + 2), '14:00', '15:00', 'team', 'Studio 4', 'Review the presentation with the team.'),
    ('First draft milestone', (v_today + 7), '11:00', '11:30', 'deadline', '', 'Share a draft for team feedback.')
  ) as c(title, date, start_time, end_time, kind, location, note)
  where not exists (
    select 1 from public.calendar_events existing
    where existing.project_id = v_campus_id and existing.title = c.title
  );

  insert into public.availability (project_id, user_id, date, start_time, end_time, kind, note)
  select a.project_id,a.user_id,a.date,a.start_time,a.end_time,a.kind,a.note
  from (values (v_campus_id, v_uid, (v_today + 0), '13:00', '15:00', 'busy', 'Class: Statistics'),
    (v_campus_id, v_uid, (v_today + 2), '09:00', '11:00', 'busy', 'Lecture'),
    (v_campus_id, v_uid, (v_today + 1), '14:00', '18:00', 'available', 'Free for group work')) as a(project_id,user_id,date,start_time,end_time,kind,note)
  where not exists(select 1 from public.availability existing
    where existing.project_id=a.project_id and existing.user_id=a.user_id
      and existing.start_time=a.start_time and existing.kind=a.kind and existing.note=a.note)
  on conflict (project_id, user_id, date, start_time) do nothing;

  -- ===== 2. Design Studio =====
  select id into v_studio_id
  from public.projects
  where owner_id = v_uid and name = 'Design Studio'
  limit 1;

  if v_studio_id is null then
    insert into public.projects (name, course, owner_id, due_date, budget, currency)
    values ('Design Studio', 'DES201 · Team project', v_uid, (v_today + 14), 200.00, 'MYR')
    returning id into v_studio_id;
  end if;

  insert into public.project_members (project_id, user_id, role)
  values (v_studio_id, v_uid, 'owner')
  on conflict (project_id, user_id) do nothing;

  insert into public.tasks (project_id, title, assignee_id, due_date, status, priority)
  select v_studio_id, t.title, t.assignee_id, t.due_date, t.status, t.priority
  from (values
    ('Create moodboard & visual style guide', v_uid, (v_today + 2), 'done', 'high'),
    ('Sketch user flow & low-fi wireframes', null::uuid, (v_today + 5), 'done', 'high'),
    ('Build interactive Figma prototype', v_uid, (v_today + 9), 'in_progress', 'high'),
    ('Conduct usability testing with 5 peers', null::uuid, (v_today + 11), 'todo', 'medium'),
    ('Refine accessibility & color contrast', null::uuid, (v_today + 12), 'review', 'medium'),
    ('Prepare final studio critique deck', v_uid, (v_today + 14), 'todo', 'high')
  ) as t(title, assignee_id, due_date, status, priority)
  where not exists (
    select 1 from public.tasks existing
    where existing.project_id = v_studio_id and existing.title = t.title
  );

  insert into public.expenses (project_id, paid_by, description, amount, spent_on)
  select v_studio_id, v_uid, e.description, e.amount, e.spent_on
  from (values
    ('Foam board & print proofs', 36.50, (v_today + 1)),
    ('UI icon kit & stock assets', 45.00, (v_today + 4))
  ) as e(description, amount, spent_on)
  where not exists (
    select 1 from public.expenses existing
    where existing.project_id = v_studio_id and existing.description = e.description
  );

  insert into public.calendar_events (project_id, title, date, start_time, end_time, kind, location, note, created_by)
  select v_studio_id, c.title, c.date, c.start_time, c.end_time, c.kind, c.location, c.note, v_uid
  from (values
    ('Design critique & wireframe check-in', (v_today + 6), '10:00', '11:00', 'team', 'Design Lab 2', 'Walk through wireframes and align on component hierarchy.'),
    ('Prototype user testing session', (v_today + 10), '14:00', '15:30', 'focus', 'Studio 1', 'Run usability tests and capture feedback notes.')
  ) as c(title, date, start_time, end_time, kind, location, note)
  where not exists (
    select 1 from public.calendar_events existing
    where existing.project_id = v_studio_id and existing.title = c.title
  );
end $$;
