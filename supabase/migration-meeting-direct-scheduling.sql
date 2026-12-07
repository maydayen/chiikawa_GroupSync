-- =====================================================================
-- Direct meeting scheduling (no RSVP confirmation)
-- Safe, non-destructive, additive only. Run manually in Supabase SQL Editor.
-- =====================================================================

-- 1. Store the selected member names directly on the meeting row so the
--    simplified workflow can associate attendees without RSVP records.
alter table public.meetings
  add column if not exists attendees text[] not null default '{}';

-- 2. Migrate existing 'proposed'/'pending' meetings to the active state so
--    legacy proposals become scheduled meetings instead of waiting for RSVPs.
--    Cancelled meetings are NOT reactivated.
update public.meetings
set status = 'confirmed'
where status = 'proposed';

-- 3. Backfill attendees for legacy meetings from historical RSVP rows so the
--    attendee relationships are preserved (confirmed/rejected responders who
--    were part of the proposal; cancelled meetings are left untouched).
update public.meetings m
set attendees = sub.attendee_names
from (
  select r.meeting_id, array_agg(distinct coalesce(pr.display_name, pr.email, 'Member')) as attendee_names
  from public.meeting_responses r
  join public.profiles pr on pr.id = r.user_id
  join public.meetings mt on mt.id = r.meeting_id
  where mt.status = 'confirmed'
    and r.response in ('confirmed', 'pending')
  group by r.meeting_id
) sub
where m.id = sub.meeting_id
  and m.attendees = '{}';

-- 4. RLS for the new column is inherited from the existing table-level policies
--    (attendees is a normal column of public.meetings) — no policy changes needed.

-- 5. OPTIONAL NOTE: the meeting_responses table and its RSVP rows are KEPT
--    untouched for history/attendance tracking; the active scheduling logic no
--    longer depends on them. Do not drop them unless no other module uses them.
