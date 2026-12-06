-- Run after migration-shared.sql. Additive: existing civil dates/times stay intact.
begin;
alter table public.calendar_events add column if not exists time_zone text not null default 'Asia/Kuala_Lumpur';
alter table public.calendar_events add column if not exists end_date date;
alter table public.calendar_events add column if not exists starts_at timestamptz;
alter table public.calendar_events add column if not exists ends_at timestamptz;
alter table public.meetings add column if not exists time_zone text not null default 'Asia/Kuala_Lumpur';
alter table public.meetings add column if not exists end_date date;
alter table public.meetings add column if not exists starts_at timestamptz;
alter table public.meetings add column if not exists ends_at timestamptz;
alter table public.availability add column if not exists time_zone text not null default 'Asia/Kuala_Lumpur';
alter table public.availability add column if not exists end_date date;
alter table public.availability add column if not exists starts_at timestamptz;
alter table public.availability add column if not exists ends_at timestamptz;

create or replace function public.sync_schedule_timestamps()
returns trigger language plpgsql set search_path = public as $$
begin
  if not exists(select 1 from pg_timezone_names where name=new.time_zone) then
    raise exception 'Invalid schedule timezone';
  end if;
  if tg_op='UPDATE' and new.date<>old.date and new.end_date=old.date then new.end_date=new.date; end if;
  new.end_date=coalesce(new.end_date,new.date);
  new.starts_at=(new.date+new.start_time::time) at time zone new.time_zone;
  new.ends_at=(new.end_date+new.end_time::time) at time zone new.time_zone;
  if new.ends_at<=new.starts_at then raise exception 'End must be after start'; end if;
  return new;
end $$;

do $$ declare tab text; begin
  foreach tab in array array['calendar_events','meetings','availability'] loop
    -- No changes to saved date/start_time/end_time. Only derive new absolute fields.
    execute format('update public.%I set end_date=coalesce(end_date,date), starts_at=(date+start_time::time) at time zone time_zone, ends_at=(coalesce(end_date,date)+end_time::time) at time zone time_zone where starts_at is null and start_time ~ %L and end_time ~ %L',tab,'^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$','^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$');
    execute format('drop trigger if exists sync_schedule_timestamps on public.%I',tab);
    execute format('create trigger sync_schedule_timestamps before insert or update of date,end_date,start_time,end_time,time_zone,starts_at,ends_at on public.%I for each row execute function public.sync_schedule_timestamps()',tab);
  end loop;
end $$;

-- Replace the legacy same-day-only check; untouched historical rows need not validate.
alter table public.availability drop constraint if exists availability_check;
alter table public.availability drop constraint if exists availability_absolute_range_check;
alter table public.availability add constraint availability_absolute_range_check
  check (ends_at > starts_at) not valid;

create or replace function public.current_server_time()
returns timestamptz language sql volatile security invoker as $$ select clock_timestamp() $$;
revoke all on function public.current_server_time() from public;
grant execute on function public.current_server_time() to authenticated;

-- Authoritative building block for future deadline workers. RLS still applies.
-- Never accepts a browser-supplied "today"; date-only deadlines expire after local midnight.
create or replace function public.project_deadline_status(p_project_id uuid, p_time_zone text default 'Asia/Kuala_Lumpur')
returns table(task_id uuid,due_date date,days_remaining integer,is_overdue boolean)
language sql stable security invoker set search_path=public as $$
  select t.id,t.due_date,t.due_date-(now() at time zone p_time_zone)::date,
         t.status<>'done' and t.due_date<(now() at time zone p_time_zone)::date
  from public.tasks t where t.project_id=p_project_id and t.due_date is not null;
$$;
revoke all on function public.project_deadline_status(uuid,text) from public;
grant execute on function public.project_deadline_status(uuid,text) to authenticated,service_role;
commit;
