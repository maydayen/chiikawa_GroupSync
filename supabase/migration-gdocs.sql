-- GroupSync / SyncKita Google Docs Contribution Tracking migration.
-- Builds on supabase/schema.sql and supabase/migration-shared.sql.
-- Note: OAuth access/refresh tokens are stored encrypted/server-side only
-- and never exposed to client queries.

create table if not exists public.google_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade unique,
  google_email text not null default '',
  display_name text not null default '',
  avatar_url text not null default '',
  scope text not null default '',
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.google_documents (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  document_id text not null,
  title text not null,
  document_url text not null default '',
  owner_name text not null default 'Unknown',
  owner_email text not null default '',
  status text not null default 'connected' check (status in ('connected','synchronising','failed','disconnected')),
  last_error text not null default '',
  modified_at timestamptz,
  last_synced_at timestamptz,
  linked_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (project_id, document_id)
);

create table if not exists public.google_doc_revisions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  document_id text not null,
  revision_id text not null,
  editor_name text not null default 'Unknown Editor',
  editor_email text not null default '',
  modified_at timestamptz not null,
  section_name text not null default 'Section not identified',
  change_type text not null default 'modified' check (change_type in ('added','deleted','modified')),
  summary text not null default '',
  unique (project_id, document_id, revision_id)
);

create table if not exists public.google_doc_activities (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  document_id text not null,
  external_activity_id text not null,
  actor_name text not null default 'Unknown Editor',
  actor_email text not null default '',
  action_type text not null default 'edit',
  occurred_at timestamptz not null,
  unique (project_id, external_activity_id)
);

create table if not exists public.google_doc_section_contributions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  document_id text not null,
  section_name text not null,
  contributor_name text not null,
  activity_type text not null default 'modified' check (activity_type in ('added','deleted','modified')),
  last_activity_at timestamptz not null,
  unique (project_id, document_id, section_name, contributor_name)
);

create table if not exists public.task_gdocs_links (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  task_id uuid not null references public.tasks(id) on delete cascade,
  document_id text not null,
  section_name text not null default '',
  link_source text not null default 'auto' check (link_source in ('auto','manual')),
  verified_by uuid references auth.users(id),
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.google_doc_sync_logs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  document_id text not null,
  status text not null default 'success' check (status in ('success','duplicate','error')),
  summary text not null default '',
  created_at timestamptz not null default now()
);

alter table public.google_accounts enable row level security;
alter table public.google_documents enable row level security;
alter table public.google_doc_revisions enable row level security;
alter table public.google_doc_activities enable row level security;
alter table public.google_doc_section_contributions enable row level security;
alter table public.task_gdocs_links enable row level security;
alter table public.google_doc_sync_logs enable row level security;

drop policy if exists "google_accounts self select" on public.google_accounts;
create policy "google_accounts self select" on public.google_accounts for select to authenticated
  using (auth.uid() = user_id);
drop policy if exists "google_accounts self write" on public.google_accounts;
create policy "google_accounts self write" on public.google_accounts for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "google_documents member select" on public.google_documents;
create policy "google_documents member select" on public.google_documents for select to authenticated
  using (public.is_project_member(project_id, auth.uid()));
drop policy if exists "google_documents member write" on public.google_documents;
create policy "google_documents member write" on public.google_documents for all to authenticated
  using (public.is_project_member(project_id, auth.uid())) with check (public.is_project_member(project_id, auth.uid()));

drop policy if exists "google_doc_revisions member select" on public.google_doc_revisions;
create policy "google_doc_revisions member select" on public.google_doc_revisions for select to authenticated
  using (public.is_project_member(project_id, auth.uid()));
drop policy if exists "google_doc_revisions member write" on public.google_doc_revisions;
create policy "google_doc_revisions member write" on public.google_doc_revisions for all to authenticated
  using (public.is_project_member(project_id, auth.uid())) with check (public.is_project_member(project_id, auth.uid()));

drop policy if exists "google_doc_activities member select" on public.google_doc_activities;
create policy "google_doc_activities member select" on public.google_doc_activities for select to authenticated
  using (public.is_project_member(project_id, auth.uid()));
drop policy if exists "google_doc_activities member write" on public.google_doc_activities;
create policy "google_doc_activities member write" on public.google_doc_activities for all to authenticated
  using (public.is_project_member(project_id, auth.uid())) with check (public.is_project_member(project_id, auth.uid()));

drop policy if exists "google_doc_section_contributions member select" on public.google_doc_section_contributions;
create policy "google_doc_section_contributions member select" on public.google_doc_section_contributions for select to authenticated
  using (public.is_project_member(project_id, auth.uid()));
drop policy if exists "google_doc_section_contributions member write" on public.google_doc_section_contributions;
create policy "google_doc_section_contributions member write" on public.google_doc_section_contributions for all to authenticated
  using (public.is_project_member(project_id, auth.uid())) with check (public.is_project_member(project_id, auth.uid()));

drop policy if exists "task_gdocs_links member select" on public.task_gdocs_links;
create policy "task_gdocs_links member select" on public.task_gdocs_links for select to authenticated
  using (public.is_project_member(project_id, auth.uid()));
drop policy if exists "task_gdocs_links member write" on public.task_gdocs_links;
create policy "task_gdocs_links member write" on public.task_gdocs_links for all to authenticated
  using (public.is_project_member(project_id, auth.uid())) with check (public.is_project_member(project_id, auth.uid()));

drop policy if exists "google_doc_sync_logs member select" on public.google_doc_sync_logs;
create policy "google_doc_sync_logs member select" on public.google_doc_sync_logs for select to authenticated
  using (public.is_project_member(project_id, auth.uid()));
drop policy if exists "google_doc_sync_logs member write" on public.google_doc_sync_logs;
create policy "google_doc_sync_logs member write" on public.google_doc_sync_logs for all to authenticated
  using (public.is_project_member(project_id, auth.uid())) with check (public.is_project_member(project_id, auth.uid()));
