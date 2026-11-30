# GroupSync

Stay connected. Stay in sync.

Responsive Vue 3 / JavaScript design foundation for a university group-project coordinator. Includes five feature routes, Pinia demo state, shared UI, a layered SVG/CSS otter, and a minimal FastAPI skeleton.

## Run the frontend

```sh
npm install
npm run dev
npm run build
npm test
```

## Run the API skeleton

```sh
cd backend
python -m venv .venv
# Activate your environment, then:
pip install -r requirements.txt
uvicorn app.main:app --reload
```

GET /api/v1/health is the only implemented endpoint. The frontend does not call a backend yet.

## Demo boundaries

All people, projects, tasks and expenses are fictional. The demo date is fixed at 2026-12-01 so overdue examples remain reproducible. Changes exist in memory only and reset on reload. Project switching, task creation/status/filtering, expense entry, availability selection and manual checklist interactions are implemented. Authentication, persistent storage, OCR, external integrations, receipt uploads, team scheduling and AI analysis are intentionally not implemented.

See docs/ARCHITECTURE.md for module ownership and API conventions, docs/DESIGN.md for the visual system, and supabase/schema.sql for the initial schema proposal. Review the database proposal before applying it to a real Supabase project.
