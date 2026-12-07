# Synkita — Adaptive AI Task Planning & Intelligent Notifications

## 1. Audit of Current AI Task Distribution & Notification Weaknesses

1. **No per-user productivity preferences in Supabase:** `ProfilePage.vue` previously stored only browser-local UI settings (`synkita-profile-preferences` in `localStorage`), with no per-user `working_style`, preferred completion buffer, working hours, session duration, daily workload cap, or skill/task preferences persisted per authenticated user.
2. **Official deadlines conflated with AI target dates:** `public.tasks` stored only `due_date date`. Both `server/ilmu.js` (`analyzeDocumentForTasks`) and `server/taskDistribution.js` (`runTaskDistributionAssistant`) assigned a single `due` date per task, often scheduling work blocks on the official deadline itself with zero review buffer.
3. **Binary overdue classification:** `src/stores/metrics.js` (`overdue`) and `TasksPage.vue` only separated `Done` vs `Overdue` (`due < today`). Missing an internal AI target could not be represented separately from missing the official assignment deadline.
4. **No deterministic post-validation of ILMU AI proposals:** `server/taskDistribution.js` passed team names, open task counts, and a 5-item `busySample` to ILMU, but did not deterministically verify user IDs, `targetDate <= officialDeadline`, circular dependencies, prerequisite ordering, realistic daily/total capacity, review time, or mandatory rubric coverage. Unknown owners silently fell back to round-robin `idx % members.length`.
5. **Rigid calendar scheduling assumptions:** `src/stores/planner.js` hardcoded `09:00–18:00` and assumed every gap between calendar events was available project work time rather than using confirmed availability and per-user working hours/session caps.
6. **No adaptive replanning loop:** No deviation detector for missed targets, effort overruns, delayed prerequisites, or availability changes, and no structured approval-gated recovery workflow that preserves original targets and planning history.
7. **Ephemeral notifications:** `projectStore.notifications` was an in-memory array (max 30) with no Supabase persistence, no notification modes (`Minimal`, `Smart Adaptive`, `Proactive`, `Daily Summary`), no quiet-hour handling (including midnight-spanning ranges), no deduplication, and no scheduled backend monitoring.

---

## 2. Target Multi-Phase Architecture (Reusing Existing ILMU + Supabase Stack)

```
┌──────────────────────────────────────────────────────────────────────┐
│ Vue Frontend (Existing 5-Module Navigation, Light + Dark Themes)     │
│  • ProfilePage: Productivity Preferences (Ph 1) & Notification Prefs │
│  • TasksPage / Overview / Meetings / AI Assistant / Bell Popover     │
└───────────────────────────────┬──────────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────────┐
│ Pinia Stores & Deterministic Domain Layer                            │
│  • src/utils/taskPlanning.js (Ph 1: buffers, targets, 7-state status)│
│  • src/stores/productivityPreferences.js (Ph 1: per-user Supabase)   │
│  • server/planValidator.js (Ph 2: deterministic plan validation)     │
│  • server/replanning.js (Ph 3: deviation detection & recovery)       │
│  • src/stores/notifications.js + server/notificationMonitor.js (Ph 4)│
└───────────────────────────────┬──────────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────────┐
│ Existing Server & Supabase Infrastructure                            │
│  • ILMU AI API (server/ilmu.js — server-side ILMU_API_KEY only)      │
│  • Supabase Postgres + strict RLS + Realtime                         │
│  • Supabase Cron / Edge Function (15-min deterministic monitoring)   │
└──────────────────────────────────────────────────────────────────────┘
```

---

## 3. Phase 1 Completed Foundation

- **SQL Migration (review before running):** `supabase/migration-adaptive-planning-phase1.sql`
  - `public.user_productivity_preferences` with strict RLS (self write; self + authorized project co-member read for AI planning; no pending-invite bypass).
  - Non-destructive `ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS` for `ai_target_date`, `revised_target_date`, `estimated_effort_hours`, `remaining_effort_hours`, `completed_at`, `depends_on_task_ids`, `planning_history`.
- **Domain & Store Layer:**
  - `src/utils/taskPlanning.js` (4 working styles, flexible buffer resolution, dependency-aware target calculation with risk reporting, 7-state task status classifier, immutable `planningHistory` revision helper).
  - `src/stores/productivityPreferences.js` (per-user Supabase + per-user `localStorage` fallback, reset on sign-out/account switch, pre-migration graceful degradation).
  - `src/stores/supabaseMaps.js` & `src/stores/project.js` (backwards-compatible extended task mapping + automatic pre-migration column fallback + `updateTaskTarget` that never alters official `due`).
- **UI Integration:**
  - `ProfilePage.vue` Productivity Preferences section (Early Planner / Balanced / Deadline-Focused / Custom + work hours, session length, max daily workload, skills).
  - `TasksPage.vue` Official deadline vs AI target date + Suggest button + compact Target Status & Effort badges (no extra columns).

---

## 4. Detailed Phase 2 Integration Plan (Next Phase)

### Goal
Upgrade the existing ILMU-powered task distribution (`server/taskDistribution.js` and `server/ilmu.js`) with structured project + preference + availability context and a deterministic validation/repair engine — keeping all existing endpoints, ILMU API provider, and approval-before-save guarantees intact.

### Planned Modules & Changes
1. **Context Enrichment (`server/rag.js` / `server/taskDistribution.js`):**
   - Extend `fetchLiveProjectSnapshot` (RLS-enforced) to also read `user_productivity_preferences` for authorized project members (defaulting safely to `Balanced` if a member has no row or the table is not yet migrated).
   - Pass structured member profiles into ILMU: `{ userId, name, role, skills, workingStyle, preferredBufferHours, preferredWorkStart, preferredWorkEnd, preferredSessionMinutes, maxDailyWorkloadHours, confirmedAvailableSlots, busySlots, currentOpenEffortHours }`.
   - Pass structured project context: rubric/mandatory deliverables, existing tasks (with official deadlines, targets, dependencies, status, progress), project official deadline, and user timezone.
2. **Upgraded ILMU Prompt & Structured Schema (`server/taskDistribution.js`):**
   - Extend `PROPOSAL_SCHEMA` so every proposed task returns:
     - `title`, `description`, `owner`, `ownerUserId`, `estimatedHours`, `priority`, `complexity`, `rubricRequirement`, `dependsOn` (prerequisite task titles/IDs), `officialDeadline`, `targetDate`, `suggestedSessions` (`[{ date, start, end }]`), `explanation`, `assumptions`, `schedulingRisk`.
   - Prompt guardrails:
     - Balance by **estimated effort + complexity + existing workload + confirmed availability** (never task count alone).
     - Avoid overloading the strongest member repeatedly; never infer laziness or ability from working style.
     - Prioritize dependencies, official deadlines, review buffer, and realistic capacity over personal style preferences.
     - Do not assume every unbooked gap between classes is available work time.
     - Explicitly list assumptions or set `needsMoreInfo: true` when critical inputs (e.g., official deadline or deliverables) are missing.
3. **Deterministic Plan Validator (`server/planValidator.js` — new pure module):**
   - Runs immediately after ILMU returns JSON (and before presenting the proposal to the user):
     1. **Entity integrity:** Reject or flag invalid `ownerUserId` / unknown member names / nonexistent prerequisite IDs (no silent round-robin overwrite).
     2. **Deadline & target invariants:** Verify `targetDate <= officialDeadline`; apply `computeRecommendedTargetDate` from `src/utils/taskPlanning.js` when ILMU omits or violates a feasible target; flag scheduling risk if no earlier feasible target exists.
     3. **Dependency DAG check:** Detect circular dependencies (Kahn's algorithm / DFS) and verify every dependent task's `targetDate` / sessions occur **after** prerequisite `targetDate`.
     4. **Availability & conflict check:** Verify proposed `suggestedSessions` fall inside confirmed availability or preferred work hours (when confirmed availability is absent, mark as assumption), do not overlap existing calendar events/busy blocks, and respect `maxDailyWorkloadHours` and `preferredSessionMinutes`.
     5. **Workload balance & review time check:** Flag effort imbalance across members (comparing total estimated hours vs capacity) and verify review buffer before `officialDeadline`.
     6. **Rubric coverage check:** Cross-check mandatory deliverables from rubric/requirements against proposed `rubricRequirement` mappings and flag uncovered items.
   - **Auto-repair vs Re-prompt:** Deterministically repair minor target-date/session adjustments (logging every adjustment transparently); if structural errors remain (e.g., cycle, invalid users, missing mandatory deliverables), run at most **1** targeted ILMU revision pass with the exact validator error list, and if ILMU is unavailable or still invalid, return a clean deterministic fallback proposal + explicit risk report for user review.
4. **Phase 2 Tests (`tests/planValidator.test.js`):**
   - Effort-based vs task-count-based allocation checks.
   - Circular dependency detection & prerequisite-before-dependent enforcement.
   - Invalid user IDs / malformed ILMU JSON / API unavailability fallback handling.
   - Target > official deadline rejection, availability conflict detection, and missing rubric requirement warnings.

---

## 5. Subsequent Phases Overview (Phases 3–5)

- **Phase 3 (Adaptive Replanning):** `server/replanning.js` + `/api/analysis` action for deviation assessment (missed target, effort overrun, delayed prerequisite, availability change, deadline risk), preserving original target & `planning_history`, idempotency fingerprint to prevent repeat prompts when conditions haven't changed, and approval-gated recovery proposals.
- **Phase 4 (Intelligent Notifications, Preferences & 15-min Monitoring):** `supabase/migration-notifications-phase4.sql` (`notifications`, `user_notification_preferences`), 4 notification modes (`Minimal`, `Smart Adaptive`, `Proactive`, `Daily Summary`), midnight-crossing quiet hours + urgent override toggle, deterministic 15-minute Supabase Cron / Edge Function reminder job (no ILMU calls on routine ticks), deduplication & automatic cancellation when tasks complete or are deleted.
- **Phase 5 (Frontend Polish & Multi-User Verification):** Wire Overview alerts, Meetings approved AI working sessions (distinct from meetings/deadlines, deduplicated), AI Assistant review/edit/accept/reject replanning UI, Notification popover with priority/deep-links/settings shortcut, and end-to-end multi-user tests.
