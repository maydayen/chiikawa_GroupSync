# Date, time and schedule foundation

## Root cause and audit

`src/stores/project.js` stored `today: '2026-12-01'` as ordinary state. Both calendars, task overdue checks and Syncy's mood consumed it. `workspacePersistence.js` also saved/restored that value in `groupsync-workspaces-v1`, so refreshing could never advance the date.

Other fixed references were in:

- `DashboardPage.vue`, `TasksPage.vue`, `TaskDistributionPage.vue`: new-task deadline defaults.
- `server/gemini.js`: current-date, timetable-week, meeting-week and fallback project-deadline defaults.
- `server/taskDistribution.js` and `src/stores/githubAnalytics.js`: fallback current dates.
- `project.js`, `calendar.js`, `availability.js` and `supabase/seed-demo.sql`: dated sample projects, tasks, events, availability and expenses.

Server action/RAG/report fallbacks also used UTC date truncation, which differs from Malaysia's date near midnight. Calendar/meeting/availability records stored a date and text times without an explicit timezone or absolute start/end. Calendar writes could fail silently while optimistic changes remained visible.

Historical GitHub/Google Docs demonstration activity and fixed test fixtures remain historical records. Existing saved tasks, project deadlines and event dates are not moved forward automatically.

## Shared behavior

`src/utils/dateTime.js` provides civil-date validation/arithmetic, Monday-based week boundaries, consistent display formatting, zoned clock parts, wall-time/UTC conversion, event-day segmentation, duration-preserving moves, future-slot filtering and remaining working minutes. It uses native `Intl` and `Date`; no new dependency is needed.

`src/stores/clock.js` maintains one minute-aligned timer. It refreshes after focus, sleep/visibility changes and saved preference changes. The default timezone is `Asia/Kuala_Lumpur`; the existing profile preference is used when valid. Project `today`, `now`, overdue checks, countdowns, deadline notices and Syncy's existing mood derive from this clock. Old persisted `today` is discarded. Manual calendar navigation is retained; a view following today advances at midnight.

Date-only deadlines remain `YYYY-MM-DD` and are never converted into UTC dates. Absolute event timestamps are UTC ISO strings. The calendar and Overview still use the same Pinia event store. Events spanning midnight are segmented for display, while editing targets the original event. Calendar saves read back the committed row; rejected saves restore the previous event and show an error. Dragging and meeting rescheduling preserve elapsed duration.

UI deadline notices are advisory and local; no automatic email, scheduled worker or Feasibility Engine was added. `remainingWorkingMinutes` is a foundation helper using weekdays and a configurable daily window (default 09:00–18:00), not a holiday-aware feasibility model.

## Supabase setup required before deploying this frontend

1. Use the existing project's Supabase SQL Editor. Ensure the repository's existing schema and shared-workspace migrations are already installed.
2. Run [`supabase/migration-date-time.sql`](../supabase/migration-date-time.sql) after `migration-shared.sql`. It is additive and can be rerun. Do **not** recreate the tables.
3. It adds `time_zone`, `end_date`, `starts_at` and `ends_at` to `calendar_events`, `meetings` and `availability`. The absolute fields use `timestamptz`. Legacy rows are interpreted in Asia/Kuala_Lumpur; original civil date/time fields are preserved. Valid legacy times are backfilled; malformed legacy text times are left for explicit correction.
4. A trigger derives and validates absolute timestamps on writes, including existing backend callers that still write civil date/time fields. It rejects nonpositive durations. The old same-day availability check is replaced with an absolute-time check, preserving historical rows through `NOT VALID`.
5. The migration exposes `current_server_time()` and RLS-respecting `project_deadline_status(project_uuid, timezone)`. Future deadline workers must use database `now()` through this function, not a browser-supplied date. Keep service-role credentials server-side. Existing RLS and project memberships remain in force.
6. Keep existing `VITE_SUPABASE_URL` and publishable/anon-key configuration. No new environment variable is required. Deploy the frontend after the migration; without it, new calendar writes will report missing-column errors.

For a future worker or a manual SQL Editor check:

```sql
select public.current_server_time();
-- Substitute a project you are authorized to inspect:
select * from public.project_deadline_status('YOUR-PROJECT-UUID', 'Asia/Kuala_Lumpur');
select date, start_time, end_date, end_time, time_zone, starts_at, ends_at
from public.calendar_events where project_id = 'YOUR-PROJECT-UUID';
```

SQL Editor normally uses an elevated role. Also verify these calls through an authenticated project member to exercise RLS. No live Supabase migration or write was performed in this checkout: only `.env.example` is available.

## Demo dates

New local sample data uses a saved seed-day anchor. Refreshing restores saved events rather than shifting them. For an existing local sample workspace, select Sustainable Campus and use **Profile → Reset demo dates**. The confirmation scopes the reset to known sample IDs; user-created rows and genuine workspaces are retained. This control is available only in local demo mode.

For a Supabase demonstration account, the existing `supabase/seed-demo.sql` now creates missing sample data relative to database current time. Team check-in is tomorrow, review in two days, milestone in seven days, and the example overdue task yesterday. Re-running it skips existing sample entries even when the day changes. It does not redate existing shared workspaces; use a fresh demo workspace/account for a new presentation dataset. It is never run automatically by the frontend.

## Changed files

| Area | Files |
| --- | --- |
| Clock and utilities | `src/utils/dateTime.js`, `src/stores/clock.js`, `src/main.js`, `src/stores/theme.js` |
| Project and demo persistence | `src/stores/project.js`, `metrics.js`, `demoDates.js`, `workspacePersistence.js`, `src/features/profile/ProfilePage.vue`, `supabase/seed-demo.sql` |
| Schedule and availability | `src/stores/calendar.js`, `availability.js`, `meetings.js`, `supabaseMaps.js`, `src/services/calendarPersistence.js`, `src/features/meetings/MeetingsPage.vue`, `calendar.js`, `useTeamAvailability.js`, `supabase/migration-date-time.sql` |
| Overview, tasks and notices | `src/features/dashboard/DashboardPage.vue`, `src/features/tasks/TasksPage.vue`, `src/features/analysis/TaskDistributionPage.vue`, `src/App.vue` |
| Planning and AI date context | `src/stores/planner.js`, `allocation.js`, `githubAnalytics.js`, `src/services/gemini.js`, `server/gemini.js`, `actions.js`, `rag.js`, `taskDistribution.js`, `taskDistributionReport.js` |
| Timestamp display only | `src/features/assistant/AssistantPage.vue`, `GdocsDashboard.vue`, `GithubDashboard.vue`, `src/components/TaskDistributionReportBody.vue`, `TaskDistributionReportModal.vue`, `src/utils/taskDistributionReportPdf.js` |
| Verification | `tests/dateTime.test.js`, `tests/calendar.test.js`, `tests/planner.test.js` |

Welcome/login, branding, mascot assets, Gmail invitation services and authentication/onboarding behavior are unchanged.

## Verification

Automated checks completed: all 78 tests pass and the production build succeeds.

```sh
npm test
npm run build
```

Tests cover Malaysia midnight, Sunday/Monday, month/year/leap boundaries, local date formatting, UTC mapping near midnight, another user timezone, DST gaps, cross-midnight segments, duration-preserving moves, saved workspace reloads, obsolete-date removal, genuine-date preservation, explicit sample reset, overdue/completed tasks, live Syncy mood, future-slot filtering, and project-scoped Supabase writes with failure propagation. Supabase persistence uses a mocked client; this does not replace a live database test.

Manual checks after applying the migration:

1. Start with `npm run dev`, sign in normally and open a project. Check that Overview and Schedule show today's date in your profile timezone and the same current week.
2. Go to another month, then click **Today**. Check Month, Week and Day views; select Saturday and Sunday. Next/previous navigation must remain correct across December/January and February/March.
3. Create a uniquely named event, drag it to another day/time, and check its duration. Open Overview, then refresh both pages: the same updated event must remain. Inspect the row's UTC fields in Supabase. A 00:15 Malaysia event should have a start timestamp at 16:15 UTC on the previous date.
4. Create an event at 23:30 ending 00:30 on the following date; use the full-day timeframe and end-date field. Check both days and drag it across a month/year boundary.
5. With a test event, interrupt connectivity while saving a drag. Expect an error and restoration of the prior position, not a successful-looking unsaved change.
6. Change Profile timezone to New York/London. Event wall times should change while the stored instant and task deadline dates remain the same. Restore your preferred timezone afterward.
7. Check tasks due yesterday, today, tomorrow, and a completed historical task. Only unfinished past-due tasks are overdue. Check the notification popover and Syncy. Leave the app open across local midnight (or run the injected-clock unit test) to verify automatic rollover.
8. Request new meeting recommendations; returned slots must start in the future. Upload a timetable and check its reference week and local times against availability.
9. In a local sample workspace, reset sample dates explicitly, then refresh. Confirm the new dates stay fixed and a manually created historical event remains unchanged. Switch to a genuine project and verify its dates are untouched.

Browser verification was attempted but the in-app browser could not attach. The manual visual/drag checks above and live Supabase verification remain deployment checks. The production build retains existing chunk-size and mixed static/dynamic import warnings.
