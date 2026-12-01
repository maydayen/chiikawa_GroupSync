-- Foundation proposal: review before running on a shared Supabase project.
-- All application tables are locked down with RLS and NO policies yet.
-- Add audited project-membership policies before exposing CRUD endpoints.
create table public.projects (
 id uuid primary key default gen_random_uuid(), name text not null,
 owner_id uuid not null references auth.users(id), due_date date,
 budget numeric(12,2) not null default 0 check (budget >= 0),
 currency char(3) not null default 'MYR', created_at timestamptz not null default now()
);
create table public.project_members (
 project_id uuid references public.projects(id) on delete cascade,
 user_id uuid references auth.users(id) on delete cascade,
 role text not null check (role in ('owner','member')), primary key(project_id,user_id)
);
create table public.tasks (
 id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id) on delete cascade,
 title text not null, assignee_id uuid references auth.users(id), due_date date,
 status text not null default 'todo' check(status in ('todo','in_progress','review','done')),
 priority text not null default 'medium' check(priority in ('low','medium','high')),
 updated_at timestamptz not null default now()
);
create table public.availability (
 id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id) on delete cascade,
 user_id uuid not null references auth.users(id), starts_at timestamptz not null, ends_at timestamptz not null,
 time_zone text not null, check(ends_at > starts_at)
);
create table public.meetings (
 id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id) on delete cascade,
 title text not null, starts_at timestamptz not null, ends_at timestamptz not null,
 status text not null default 'proposed' check(status in ('proposed','confirmed','cancelled')), check(ends_at>starts_at)
);
create table public.expenses (
 id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id) on delete cascade,
 paid_by uuid not null references auth.users(id), description text not null,
 amount numeric(12,2) not null check(amount>0), receipt_path text, spent_on date not null
);
create table public.resources (
 id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id) on delete cascade,
 contributed_by uuid not null references auth.users(id), description text not null, quantity numeric not null check(quantity>0)
);
create table public.requirements (
 id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id) on delete cascade,
 description text not null, verified_by uuid references auth.users(id), verified_at timestamptz
);
create table public.contribution_events (
 id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id) on delete cascade,
 user_id uuid references auth.users(id), source text not null, external_id text not null, summary text not null,
 occurred_at timestamptz not null, unique(project_id,source,external_id)
);
alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.tasks enable row level security;
alter table public.availability enable row level security;
alter table public.meetings enable row level security;
alter table public.expenses enable row level security;
alter table public.resources enable row level security;
alter table public.requirements enable row level security;
alter table public.contribution_events enable row level security;
