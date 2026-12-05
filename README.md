# GroupSync

**Stay connected. Stay in sync.** A student project workspace with Syncy, an interactive illustrated SVG otter companion.

## Start the website

Prerequisites: Node.js 22 LTS (or newer supported LTS), npm, and Git. Run commands in a terminal; VS Code's terminal works.

```sh
git clone https://github.com/maydayen/chiikawa_GroupSync.git
cd chiikawa_GroupSync
git switch web-design-foundation
npm ci
npm run dev
```

Open the Local URL printed by Vite, normally http://127.0.0.1:5173. Keep the terminal running. Press Ctrl+C to stop. If that port is occupied, use the different port Vite prints.

Already cloned the repository? Save or commit your work, then run:

```sh
git fetch origin
git switch web-design-foundation
git pull --ff-only
npm ci
npm run dev
```

No API keys, Supabase project, or Python installation are needed for the frontend demo. Google Fonts supplies Plus Jakarta Sans for welcome/sign-in pages; these fall back to system sans-serif offline. The workspace uses the native system sans-serif stack for a compact, crisp interface.

## Build, preview, and test

```sh
npm run build
npm run preview
npm test
```

The build writes static assets to dist/. Preview serves that build, normally at http://127.0.0.1:4173. Hash routing supports static hosting without route rewrites. Tests cover project calculations, calendar date navigation, event validation, and overlapping event layouts; browser checks are also needed for layout and interactions.

## Schedule: availability, AI timetable import & meeting coordination

The Schedule page sidebar adds team coordination panels (work in demo mode too; shared sync requires the migration below):

1. **Run `supabase/migration-availability.sql`** in the Supabase SQL editor. It creates `availability`, `meetings`, and `meeting_responses` tables with row-level security for project members, and adds them to realtime.
2. **My availability** — mark yourself busy or free per date/time; members see each other's busy days in the Team availability panel.
3. **Timetable screenshot** — upload a class timetable image and "Extract schedule with AI" reads it (OCR via Gemini) into a checklist; tick the events you want and add them to the calendar.
4. **Meetings** — propose a meeting, or click "AI: suggest best slots" to get ranked time slots from everyone's availability, busy calendar events, and the desired duration. Propose one with a click.
5. **Confirm / reject** — members respond to proposed meetings; response avatars show who confirmed. When all confirm, the meeting is marked confirmed.
6. **Attendance** — after a confirmed meeting, the proposer ticks who attended.

## Shared team workspaces (Supabase + Gmail sign-in)

Team members sign in with Google and see the same projects, tasks, schedule, and expenses. Inviting someone is just entering their Gmail in the sidebar: when they sign in with that email they join the project automatically.

### One-time setup

1. **Create a free Supabase project** at [supabase.com](https://supabase.com). Open **SQL Editor** and paste the whole of `supabase/migration-shared.sql`, then run it. This creates the tables, row-level security policies, and the auto-join-on-invite triggers.
2. **Enable sign-in providers** in **Authentication → Providers**:
   - *Google*: needs an OAuth client from [Google Cloud Console](https://console.cloud.google.com/apis/credentials) (add your Supabase redirect URI, shown on the provider page). Teammates can then click **Continue with Google**.
   - *Email*: enable it and turn off "Confirm email" for friction-free magic links if you prefer — the app also supports **Email me a sign-in link** without Google setup.
3. **Add the keys** to `.env` locally, and to **Netlify → Site configuration → Environment variables**:

   ```
   VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
   VITE_SUPABASE_ANON_KEY=eyJ...
   ```

   These two are safe to expose (that is what the anon key is designed for); row-level security protects the data. The `GEMINI_API_KEY` remains server-only.

4. In **Authentication → URL Configuration**, add your site URL (e.g. `http://127.0.0.1:5173` and your Netlify URL) to the redirect allow-list.

### How it works

- **Demo mode** still runs when the Supabase variables are missing: in-memory data, no sign-in required, nothing synced.
- Signed-in users get a **shared workspace**: every task, expense, calendar event, and budget change is written to Supabase and broadcast to teammates in real time.
- **Add member** (sidebar) invites by email; pending invites show as dashed avatars and become members on that person's first sign-in.
- All database access is protected by RLS: only project members (or invited emails) can read or write a project's data.

## Deploy to Netlify (enables the Gemini task analysis for everyone)

The Gemini analysis runs on a serverless function (`netlify/functions/analysis.mjs`); the API key stays on the server and is never sent to browsers.

1. Push this branch to GitHub.
2. In Netlify: **Add new site → Import an existing project**, pick the repo.
3. Netlify reads `netlify.toml` automatically (build `npm run build`, publish `dist`, functions in `netlify/functions/`). No extra settings needed.
4. In **Site configuration → Environment variables**, add `GEMINI_API_KEY` with your Google AI Studio key. Do **not** use a `VITE_` prefix — that would embed the key into the public bundle.
5. Deploy. The frontend calls `/api/analysis`, which `netlify.toml` redirects to the function, so the analysis works on every device.

Local development keeps working unchanged: `npm run dev` serves the same endpoint through the Vite plugin in `vite.config.js` using the key in your local `.env`.

## Optional backend skeleton

The frontend demo runs independently of the backend. To try the FastAPI health route, install Python 3.10+ and run from the repository root:

### Windows PowerShell

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload
```

### macOS / Linux

```sh
cd backend
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
cp .env.example .env
.venv/bin/python -m uvicorn app.main:app --reload
```

Open http://127.0.0.1:8000/api/v1/health or http://127.0.0.1:8000/docs. Only health is implemented. Never commit .env or API keys. The database schema is a proposal with RLS enabled and no access policies; review and implement membership policies before real use.

## Try the design

- Start on the blue/lavender welcome page with ten scattered glass cards. Select **See how it works** to arrange those same cards into calendar, tasks, deadlines, and team sections in place, or **Scatter again** to replay. The desktop hero keeps the same height throughout; reduced-motion preferences skip the animation. Choose **Find your flow** to meet Syncy on the demo sign-in page. Enter an optional first name and continue to the workspace; no password or real account is required.
- Routes: `/#/` welcome, `/#/login` demo sign-in, `/#/dashboard`, `/#/tasks`, `/#/meetings`, `/#/budget`, and `/#/assistant`.
- The rebuilt workspace uses compact glass navigation and one continuous white work surface. The Overview replaces the old hero and large statistic cards with a slim progress strip, weekly schedule, priority tasks, and a small Syncy panel.
- Filter the overview schedule, change weeks, or select a day to update its agenda. Click an appointment to open that event directly in the full calendar. The overview previews weekdays from 08:00 to 18:00; the full schedule has all seven days and the complete 07:00–22:00 range.
- Switch between demo projects in the sidebar.
- Create a task, filter the list, or change its status. On phones, rows adapt into labelled task cards.
- Status controls have visible downward chevrons, hover shadows, and keyboard focus feedback. Status labels: To do, In progress, Review, Completed. Completed uses the internal value Done.
- Record an expense and see totals update.
- In Meetings & schedule, switch between Day, Week, and Month views. Use Today, the period arrows, or the mini calendar to navigate. Click an empty time or **Create event** to add a meeting, focus session, or milestone; click an existing event to edit or delete it.
- Events use MYT (UTC+8), support times between 07:00 and 22:00, and appear side by side when they overlap. Category checkboxes filter the desktop calendar. On phones, Day view provides the clearest detail; Week view scrolls horizontally.
- Tap Syncy to open the floating assistant. On the assistant page, tap the mascot to replay its reaction and preview each expression.
- Complete the overdue task to see Syncy's project mood change. Animations respect reduced-motion preferences.

## Team structure

- src/features/: welcome/sign-in, dashboard, tasks, meetings/calendar, budget, assistant.
- src/components/: shared panels/icons, original illustrated Syncy.vue and its Otter.vue compatibility adapter.
- src/workspace.css and src/features/dashboard/overview.css: compact workspace and schedule-led overview styles.
- src/stores/: Pinia demo data and deterministic project calculations.
- backend/app/: separate routes, services and central configuration.
- supabase/schema.sql: initial database proposal.
- docs/ARCHITECTURE.md and docs/DESIGN.md: contracts and design decisions.

Use separate feature branches for individual modules. This design work lives on web-design-foundation and is reviewed through a draft PR before merging to main. Changes are grouped into separate descriptive commits for mascot, status pills, typography, adaptive layout, and documentation.

## Demo boundaries

People, projects, tasks and expenses are fictional. The reference date is fixed at 2026-12-01. Changes exist in memory and reset on reload. The sign-in page is a design demo, not authentication. A tab-scoped session flag is stored in sessionStorage, but project edits and the optional name remain in memory. Persistent storage, OCR, GitHub/Google Docs connections, Google Calendar sync, receipt uploads, automatic team availability matching, and AI analysis are not connected. The submission checklist does not certify readiness. Task counts are not a measure of contribution quality.
