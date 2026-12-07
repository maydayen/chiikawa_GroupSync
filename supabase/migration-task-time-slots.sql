-- Per-task scheduled time window (primary work slot) so the Schedule page can
-- derive task blocks directly from the tasks table, even before any
-- calendar_events rows are synced for the task.
alter table public.tasks
  add column if not exists start_time text,
  add column if not exists end_time text;

-- Backfill from any linked calendar_events rows (first session per task).
update public.tasks t
set start_time = ce.start_time, end_time = ce.end_time
from (
  select distinct on (source_task_id) source_task_id, start_time, end_time, date, start_time as s
  from public.calendar_events
  where source_task_id is not null
  order by source_task_id, date asc, start_time asc
) ce
where ce.source_task_id = t.id::text
  and (t.start_time is null or t.end_time is null);
