# Synkita (GroupSync)

**Stay connected. Stay in sync.**  
Built for **ILMUcode: Jom Bina Hackathon** (organised by YTL AI Labs Sdn. Bhd.) using **ILMUcode**.

- **Live Web App:** https://chiikawagroupsync-production.up.railway.app/#/
- **GitHub Repository:** https://github.com/maydayen/chiikawa_GroupSync
- **Demo Video (≤ 2 mins):** `[Add link to 2-minute demo video]`
- **Timezone:** MYT (UTC+8)

---

## 1. The Problem & Real User

University student teams frequently manage group assignments across disconnected tools—scattered chat threads, conflicting class timetables, unclear task ownership, untracked GitHub/Google Docs work, and manual budget tracking.

- **Target Real User:** `[Describe your Real User — e.g., Fellow Malaysian university student / project teammate outside the hackathon team]`
- **Problem Solved:** Centralises brief onboarding, team workspace invitations, fair AI-assisted task distribution, timetable/meeting scheduling, expense tracking (`RM`), and live GitHub & Google Docs contribution tracking inside one shared workspace.
- **Real User Usage Proof & Consent:** `[Add summary + link/screenshots showing Real User usage; confirmed informed consent under Section 16 & PDPA 2010]`

---

## 2. Hackathon Alignment Checklist

- [x] **Working Product (40%)** — Live deployed web application with persistent shared workspaces (Supabase) and offline/local demo mode fallback.
- [x] **Real-World Usefulness (30%)** — Solves everyday student group coordination (briefs, tasks, availability, meetings, `RM` expenses, docs/code tracking) for a Real User.
- [x] **Creativity (20%)** — Unified 3-mode AI agent (**Ask Syncy**) combining Project Intelligence (RAG), General AI Task Distribution, and confirmation-gated Project Actions alongside an interactive mascot companion.
- [x] **Demo & Presentation (10%)** — `[Attach ≤ 2-minute demo video URL before 8 Dec 2026, 11:59am MYT]`
- [x] **Made with ILMUcode** — Developed during Hackathon Build Week (1–8 Dec 2026) using ILMUcode.
- [x] **Privacy & Safety (Sections 16, 17.6, 19)** — Real User consent obtained; no sensitive personal data (health, financial accounts, religion, IC) collected; no secrets or API keys committed to the repository.

---

## 3. Team Information

| Role | Name | University | Email |
|---|---|---|---|
| **Team Lead** | `[Name]` | `[University]` | `[University Email]` |
| Member 2 | `[Name]` | `[University]` | `[University Email]` |
| Member 3 | `[Name]` | `[University]` | `[University Email]` |
| Member 4 | `[Name]` | `[University]` | `[University Email]` |

*(1–4 participants from the same Malaysian university per Section 5.1.)*

---

## 4. Key Features Implemented

### Workspace & Team Management
- **Document-First Project Setup:** Upload or paste a project brief/rubric first; automatically detects the project title and course/label in the background (with full manual editing) and enters the workspace directly.
- **Reusable Team Workspaces & Email Invites:** Create and manage teams under **Your team**, invite members by email (status stays **Pending** until the invited user confirms via the emailed invitation link or in-app), match teams to project headcounts, and delete standalone teams.
- **Role-Safe Shared Sync:** Real-time collaboration powered by Supabase PostgreSQL, Row-Level Security (RLS), Google OAuth (PKCE), email/password auth, and an Edge Function (`send-project-invite`) for invitation emails.

### Project Coordination & Overview
- **Overview Dashboard:** Progress bar, status breakdown (`To do`, `In progress`, `Review`, `Done`), deadline health, `RM` budget summary, rubric check drawer, weekly schedule preview, and inline project title/course editing.
- **Schedule & Team Availability (MYT UTC+8):** Day/Week/Month calendar views, drag-to-reschedule and resize, custom block colors, personal busy/free availability tracking, AI class timetable screenshot extraction, and meeting proposals with member RSVP & attendance tracking.
- **Budget & Resources (`RM`):** Track shared project expenses, payer balances, and total budget allocation.
- **GitHub & Google Docs Integrations:** Connect project repositories and Google Docs links to inspect commits, pull requests, document edits, and completion signals alongside project tasks.

### AI Features (Syncy)
- **Ask Syncy (Unified 3-Mode Agent):**
  1. **Project Intelligence (RAG):** Answers questions across live tasks, meetings, budget, GitHub, and Google Docs with cited sources.
  2. **Task Distribution (General AI):** Generates editable workload recommendations based on team size, skills, and deadlines before applying.
  3. **Project Actions:** Prepares explicit confirmation preview cards (**Confirm & Execute / Cancel**) before updating project status, resources, meetings, or budget.
- **Formal Task Distribution Report:** Generates a structured 9-section academic/management report with charts, workload statistics, and PDF export inside **Syncy assistant**.

---

## 5. Tech Stack & Third-Party Credits (Section 9.4)

- **Development Platform:** ILMUcode
- **Frontend:** Vue 3 (`^3.5.0`), Vue Router (`^4.5.0`, hash history), Pinia (`^3.0.0`), Vite (`^6.0.0`), Lucide Icons (`lucide-vue-next`)
- **Backend / BaaS:** Supabase (`@supabase/supabase-js ^2.120.0`) — Auth, PostgreSQL, RLS, Realtime, Edge Functions
- **AI API:** ILMU API (`https://api.ilmu.ai/v1` — `ilmu-glm-5.3-flash`, `ilmu-glm-5.3`, `ilmu-vision-v1.3`, `ilmu-embedding-v1`) via serverless endpoints (`api/analysis.js`, `server/ilmu.js`)
- **Integrations:** GitHub API & OAuth (`api/github.js`, `server/github.js`), Google Docs API & OAuth (`api/gdocs.js`, `server/gdocs.js`)
- **Hosting:** Railway

---

## 6. Local Development & Setup

### Prerequisites
- Node.js 22 LTS (or newer LTS)
- npm and Git

### Install & Run Locally

```sh
git clone https://github.com/maydayen/chiikawa_GroupSync.git
cd chiikawa_GroupSync
npm ci
npm run dev
```

Open the local URL printed by Vite (default: `http://127.0.0.1:5173`).  
*(When Supabase environment variables are omitted, the app runs in local demo mode automatically.)*

### Build, Preview, and Test

```sh
npm run build     # Production build to dist/
npm run preview   # Preview production build
npm test          # Run Node.js test suite (node --test tests/*.test.js)
```

---

## 7. Environment Variables & Database Setup

Copy `.env.example` to `.env` (never commit `.env` or real secrets):

| Variable | Scope | Purpose |
|---|---|---|
| `VITE_SUPABASE_URL` | Client (`VITE_`) | Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` / `VITE_SUPABASE_PUBLISHABLE_KEY` | Client (`VITE_` public-safe) | Supabase anonymous/publishable key |
| `ILMU_API_KEY` | Server-only | ILMU AI analysis, Ask Syncy, RAG embeddings, timetable OCR, and reports |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_WEBHOOK_SECRET`, `GITHUB_SESSION_SECRET` | Server-only (optional) | GitHub OAuth & webhooks |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_SESSION_SECRET` | Server-only (optional) | Google Docs integration |

### Supabase SQL Migrations
Run the SQL scripts in `supabase/` inside the **Supabase SQL Editor** for full shared functionality:
1. `supabase/schema.sql` & `supabase/migration-shared.sql` — Core tables, RLS policies, calendar events, invites
2. `supabase/migration-workspaces.sql` — Reusable team workspaces & member invitations
3. `supabase/migration-availability.sql` — Team availability & meeting proposals
4. `supabase/migration-github.sql` & `supabase/migration-gdocs.sql` — GitHub & Google Docs sync metadata
5. `supabase/migration-rag.sql`, `supabase/migration-actions.sql`, `supabase/migration-task-distribution-reports.sql` — Ask Syncy RAG, action logs, and report history

### Supabase Auth URL Configuration (Production Deployment)
In **Supabase Dashboard → Authentication → URL Configuration**:
- **Site URL:** `https://chiikawagroupsync-production.up.railway.app`
- **Redirect URLs:** `https://chiikawagroupsync-production.up.railway.app/**`

---

## 8. GitHub Contribution Tracking — Time & Sync Limitations

Live repository syncing (`server/github.js`) and analytics (`src/stores/githubAnalytics.js`) operate under the following time, rate-limit, and capacity constraints:

### Time Windows & Expirations
- **GitHub API Rate-Limit Window:** **60 minutes (3,600s)** rolling window from the first request (`x-ratelimit-reset` Unix timestamp).
  - **Unauthenticated (public repo without GitHub OAuth):** **60 requests / hour** per IP. Because a single full sync (`fetchRepositorySyncData`) fetches repo metadata, contributors, commits, per-commit file diffs, and pull-request details/files/reviews (up to ~85–105 requests for an active repo), an active repository can exhaust the unauthenticated quota in **1 sync**.
  - **Authenticated (with GitHub OAuth connected):** **5,000 requests / hour** per user (~47+ full syncs/hour).
- **How to Calculate Reset Time (MYT UTC+8):**
  - Error responses display `GitHub API rate limit exceeded. Resets at <ISO UTC timestamp>.` Add **8 hours** to convert UTC to MYT (`UTC+8`), or compute `ceil((reset * 1000 - Date.now()) / 60000)` minutes remaining.
  - Check remaining quota anytime in PowerShell (does not consume core API quota):
    ```powershell
    (Invoke-RestMethod https://api.github.com/rate_limit).rate | Select-Object limit, remaining, @{N='ResetMYT';E={[DateTimeOffset]::FromUnixTimeSeconds($_.reset).ToOffset([TimeSpan]::FromHours(8))}}
    ```
- **OAuth Session & Handshake Expiry:** Encrypted GitHub session cookie persists for **7 days** (`604,800s`) unless disconnected or revoked (`401`); the OAuth login state cookie expires after **10 minutes** (`600s`).
- **AI Request Timeouts:** GitHub AI insights and weekly reports enforce a **60-second** client timeout and **45-second** server LLM timeout.
- **Sync Frequency & Timeline Window:** No automatic background polling timer (syncs run manually via **Sync** or via GitHub webhooks). The activity timeline has no fixed day cutoff (e.g., last 7/30 days); instead, history depth is bounded by the synced item limits below.

### Record & Payload Caps per Sync
- **Commits:** Latest **20 commits** on the repository's default branch (`default_branch`).
- **Pull Requests:** Latest **20 PRs** (`state=all`), with up to **100 files** and **100 reviews** per PR.
- **Contributors & Repos:** Up to **200 contributors** (`per_page=100`, 2 pages) and top **50** recently updated accessible repos when signing in.
- **Webhooks & AI Context:** Retains the latest **15** webhook logs in UI state, tracks **500** delivery IDs for deduplication (`2 MB` max body), and forwards up to **30 files / 15 recent commits / 4 active modules** to ILMU AI.
- **Automated Tests (`npm test`):** `tests/github.test.js` uses mocked `fetch` and never consumes live GitHub API quota.

---

## 9. Repository Structure

```text
├── api/            # Serverless handlers (analysis, github, gdocs)
├── server/         # Server AI (ILMU), RAG, task distribution, reports, actions, OAuth
├── src/
│   ├── components/ # Reusable UI components, charts, icons, Syncy mascot
│   ├── features/   # welcome, setup, dashboard, analysis, meetings, budget, assistant, invite
│   ├── services/   # Supabase, ILMU, GitHub, and Google Docs client wrappers
│   └── stores/     # Pinia state stores (project, calendar, auth, askSyncy, availability, meetings)
├── supabase/       # SQL schema, migrations, and send-project-invite Edge Function
└── tests/          # Automated unit tests (node --test)
```
