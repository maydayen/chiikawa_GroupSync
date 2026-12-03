# Onboarding integration investigation

Base: main at 99dd9f1. Integration branch: integration/onboarding-flow-fix.

## Root cause and revert history

PR #12 (f38bf30) merged main into ContributionTracking. Its resolution replaced ContributionTracking onboarding in DashboardPage, overview.css, project.js, TasksPage and styles.css with main versions. Main's welcome links went to login, whose enter action set a demo session and opened the seeded campus dashboard. The onboarding store fields remained but the UI that consumed them was gone.

PR #13 (bb4a9b3) therefore did not restore onboarding. Its revert c2b5df8 only removed a 37-line unused server schema; it did not restore the lost frontend. ContributionTracking later reverted PR #12 in 060fcc8, which also removes newer main task/dashboard features. A blanket merge or revert-of-revert would not safely combine the desired behavior.

The existing integration/contribution-onboarding commit 3eecdaf was selectively reused as a restoration baseline, then corrected. Its demo guard bypass, premature onboarding completion, global analysis state and reset-to-campus behavior were removed. The unused server schema was excluded from the final diff.

## Result

Welcome opens project setup. Syncy accepts a prompt or uploaded requirements. Analysis remains gated until tasks are reviewed and saved; the save opens main's existing dashboard. Failed requests remain retryable. A new workspace starts empty, with its own ID; sample tasks, expenses and calendar events retain their sample project IDs. Existing task CRUD, dashboard controls, schedule and budget components remain in place.

Onboarding completion is project-specific. Project switching saves/restores each project's analysis context and team. Generated data and calendar events persist under groupsync-workspaces-v1 in localStorage. The old groupsync-demo-session flag no longer bypasses onboarding. Invalid storage starts fresh; unavailable/full storage keeps in-memory data and reports a warning when saving fails. Browser-local storage is not account authentication or cloud sync. Briefs and attachments are retained in this browser; use non-sensitive test documents.

## Validation and merge gate

- Production build and 16 automated tests pass.
- Browser: welcome -> prompt -> analysis response -> Save to overview -> generated dashboard.
- Browser: new project -> TXT requirements upload -> analysis response -> generated dashboard.
- Browser: blocked premature Tasks navigation; failed request stays in analysis with Retry; retry succeeds.
- Browser: task status change survives reload; switching to sample and back preserves generated tasks, team and completion.
- Browser: no console warnings/errors after successful flows.
- AI success responses in browser QA came from a deterministic local fixture, not Gemini. No GEMINI_API_KEY was available. Live Gemini prompt/PDF generation must pass before merging. No merge has been performed.

## Run

Use Node.js 22+ and npm ci. Put GEMINI_API_KEY in an untracked .env file, then npm run dev. Open the printed URL, start a project, provide a brief, review generated tasks and choose Save to overview. Run npm test and npm run build.

For deterministic browser QA only, run node tests/fixtures/analysis-server.mjs in one terminal. In another PowerShell terminal set $env:VITE_API_BASE_URL='http://127.0.0.1:5180' and run npm run dev -- --port 5177. Use tests/fixtures/project-brief.txt for upload. Remove the environment override before live Gemini verification. The fixture is never imported by the production app.
