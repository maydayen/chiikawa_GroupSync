# Shared architecture

## Decisions
- Vue 3, Vite and JavaScript match the project brief. Hash routing permits static preview hosting without server rewrite rules.
- Each feature owns its page and may later add components, services and tests inside its own folder. Shared shell and visual primitives stay in src/components and App.vue.
- Pinia is the current demo data boundary. Replace its actions with API calls incrementally; keep deterministic deadline, budget and progress calculations separate from AI interpretation.
- FastAPI is a separate deployment. No Python backend is bundled into the static design preview.
- Do not evaluate contribution quality from commit or task counts. Display the source, limitations and review opportunity beside contribution metrics.

## Suggested team boundaries
1. Shell, shared design system, dashboard, authentication and project membership.
2. Tasks, contributions and GitHub/Google Docs adapters.
3. Meetings, availability and timetable extraction with manual correction.
4. Budget, resources and submission assistant; shared AI service ownership agreed with the team.

Use feature branches. Agree before modifying shared contracts or dependencies; do not develop directly on main. Each module owns its backend route and service files (e.g. routes/tasks.py and services/tasks.py). The foundation includes only the health route and an explicit unconfigured AI service boundary.

## API contract proposal
All versioned paths begin /api/v1. Success: {"data": ..., "error": null}. Failure: {"data": null, "error": {"code": "...", "message": "...", "fields": {}} with appropriate HTTP status. Add a global exception handler when implementing the first real module; FastAPI currently retains its default validation response. Paginated reads should include meta: {cursor, has_more}. IDs are UUIDs, amounts are decimal currency, dates are ISO dates and instants use UTC with an explicit offset. Availability must include the user's IANA time zone.

Planned routes: /projects; /projects/{id}/tasks; /projects/{id}/availability; /projects/{id}/meetings; /projects/{id}/expenses; /projects/{id}/resources; /projects/{id}/requirements; /projects/{id}/readiness.

## Security and integration gates
Validate Supabase bearer tokens server-side, verify project membership for every request, and enable RLS before connecting the frontend. Never expose service-role keys or provider secrets to Vite. Private receipt/submission storage requires membership policies, file limits and content validation. AI recommendations must be labelled, reviewable and explicitly confirmed before changing assignments or schedules. Prefer server-side deterministic calculations for scheduling and budget totals. Do not use the service role to bypass authorization.

## Incremental delivery
Start with authentication/project membership and persistent tasks. Then implement manual schedules and expenses. Add contribution adapters and AI/OCR only after manual paths work. Conduct a small student usability session on finding an overdue task, changing its status, entering an expense and finding the next meeting. No real-user testing has been performed by this implementation.
