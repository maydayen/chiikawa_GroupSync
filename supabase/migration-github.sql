-- GroupSync / SyncKita GitHub Contribution Tracking migration.
-- Builds on supabase/schema.sql and supabase/migration-shared.sql.
-- Note: OAuth access tokens are stored encrypted/server-side only and never
-- exposed to client queries via RLS-protected tables.

-- ===== Connected GitHub identities (public metadata per SyncKita user) =====
create table if not exists public.github_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade unique,
  github_user_id bigint not null,
  github_username text not null,
  avatar_url text not null default '',
  profile_url text not null default '',
  scope text not null default '',
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ===== Linked GitHub repository per SyncKita project =====
create table if not exists public.github_repositories (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade unique,
  owner text not null,
  name text not null,
  full_name text not null,
  html_url text not null default '',
  visibility text not null default 'public' check (visibility in ('public','private','internal')),
  default_branch text not null default 'main',
  contributor_count integer not null default 0,
  status text not null default 'connected' check (status in ('connected','synchronising','failed','disconnected')),
  last_error text not null default '',
  linked_by uuid references auth.users(id),
  repo_updated_at timestamptz,
  last_synced_at timestamptz,
  created_at timestamptz not null default now()
);

-- ===== Commits retrieved from GitHub =====
create table if not exists public.github_commits (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  repository_id uuid references public.github_repositories(id) on delete cascade,
  sha text not null,
  message text not null,
  author_name text not null,
  author_username text not null default '',
  branch text not null default 'main',
  commit_url text not null default '',
  files_changed integer not null default 0,
  additions integer not null default 0,
  deletions integer not null default 0,
  committed_at timestamptz not null,
  unique (project_id, sha)
);

-- ===== File-level changes per commit (preserves multiple contributors per file) =====
create table if not exists public.github_file_changes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  commit_sha text not null,
  file_path text not null,
  module_name text not null default 'root',
  change_type text not null default 'modified' check (change_type in ('added','modified','deleted','renamed')),
  additions integer not null default 0,
  deletions integer not null default 0,
  author_username text not null default '',
  committed_at timestamptz not null,
  unique (project_id, commit_sha, file_path)
);

-- ===== Pull requests =====
create table if not exists public.github_pull_requests (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  pr_number integer not null,
  title text not null,
  description text not null default '',
  creator_username text not null default '',
  source_branch text not null default '',
  target_branch text not null default 'main',
  status text not null default 'open' check (status in ('open','under_review','approved','merged','closed')),
  files_changed integer not null default 0,
  additions integer not null default 0,
  deletions integer not null default 0,
  html_url text not null default '',
  created_at_github timestamptz not null,
  updated_at_github timestamptz not null,
  unique (project_id, pr_number)
);

-- ===== Pull request code reviews =====
create table if not exists public.github_reviews (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  pr_number integer not null,
  external_review_id text not null,
  reviewer_username text not null,
  review_state text not null check (review_state in ('APPROVED','CHANGES_REQUESTED','COMMENTED','DISMISSED','PENDING')),
  comment_count integer not null default 0,
  body text not null default '',
  reviewed_at timestamptz not null,
  unique (project_id, external_review_id)
);

-- ===== Links between SyncKita tasks and GitHub commits / PRs / branches =====
create table if not exists public.task_github_links (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  task_id uuid not null references public.tasks(id) on delete cascade,
  link_source text not null default 'auto' check (link_source in ('auto','manual')),
  commit_sha text,
  pr_number integer,
  branch_name text,
  issue_number integer,
  created_at timestamptz not null default now()
);

-- ===== Synchronisation & webhook delivery audit log (deduplicates deliveries) =====
create table if not exists public.github_sync_logs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  delivery_id text,
  event_type text not null,
  status text not null default 'success' check (status in ('success','duplicate','error')),
  summary text not null default '',
  created_at timestamptz not null default now(),
  unique (project_id, delivery_id)
);

-- ===== Row Level Security =====
alter table public.github_accounts enable row level security;
alter table public.github_repositories enable row level security;
alter table public.github_commits enable row level security;
alter table public.github_file_changes enable row level security;
alter table public.github_pull_requests enable row level security;
alter table public.github_reviews enable row level security;
alter table public.task_github_links enable row level security;
alter table public.github_sync_logs enable row level security;

drop policy if exists "github_accounts self select" on public.github_accounts;
create policy "github_accounts self select" on public.github_accounts for select to authenticated
  using (auth.uid() = user_id);
drop policy if exists "github_accounts self write" on public.github_accounts;
create policy "github_accounts self write" on public.github_accounts for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "github_repositories member select" on public.github_repositories;
create policy "github_repositories member select" on public.github_repositories for select to authenticated
  using (public.is_project_member(project_id, auth.uid()));
drop policy if exists "github_repositories member write" on public.github_repositories;
create policy "github_repositories member write" on public.github_repositories for all to authenticated
  using (public.is_project_member(project_id, auth.uid()))
  with check (public.is_project_member(project_id, auth.uid()));

drop policy if exists "github_commits member select" on public.github_commits;
create policy "github_commits member select" on public.github_commits for select to authenticated
  using (public.is_project_member(project_id, auth.uid()));
drop policy if exists "github_commits member write" on public.github_commits;
create policy "github_commits member write" on public.github_commits for all to authenticated
  using (public.is_project_member(project_id, auth.uid()))
  with check (public.is_project_member(project_id, auth.uid()));

drop policy if exists "github_file_changes member select" on public.github_file_changes;
create policy "github_file_changes member select" on public.github_file_changes for select to authenticated
  using (public.is_project_member(project_id, auth.uid()));
drop policy if exists "github_file_changes member write" on public.github_file_changes;
create policy "github_file_changes member write" on public.github_file_changes for all to authenticated
  using (public.is_project_member(project_id, auth.uid()))
  with check (public.is_project_member(project_id, auth.uid()));

drop policy if exists "github_pull_requests member select" on public.github_pull_requests;
create policy "github_pull_requests member select" on public.github_pull_requests for select to authenticated
  using (public.is_project_member(project_id, auth.uid()));
drop policy if exists "github_pull_requests member write" on public.github_pull_requests;
create policy "github_pull_requests member write" on public.github_pull_requests for all to authenticated
  using (public.is_project_member(project_id, auth.uid()))
  with check (public.is_project_member(project_id, auth.uid()));

drop policy if exists "github_reviews member select" on public.github_reviews;
create policy "github_reviews member select" on public.github_reviews for select to authenticated
  using (public.is_project_member(project_id, auth.uid()));
drop policy if exists "github_reviews member write" on public.github_reviews;
create policy "github_reviews member write" on public.github_reviews for all to authenticated
  using (public.is_project_member(project_id, auth.uid()))
  with check (public.is_project_member(project_id, auth.uid()));

drop policy if exists "task_github_links member select" on public.task_github_links;
create policy "task_github_links member select" on public.task_github_links for select to authenticated
  using (public.is_project_member(project_id, auth.uid()));
drop policy if exists "task_github_links member write" on public.task_github_links;
create policy "task_github_links member write" on public.task_github_links for all to authenticated
  using (public.is_project_member(project_id, auth.uid()))
  with check (public.is_project_member(project_id, auth.uid()));

drop policy if exists "github_sync_logs member select" on public.github_sync_logs;
create policy "github_sync_logs member select" on public.github_sync_logs for select to authenticated
  using (public.is_project_member(project_id, auth.uid()));
drop policy if exists "github_sync_logs member write" on public.github_sync_logs;
create policy "github_sync_logs member write" on public.github_sync_logs for all to authenticated
  using (public.is_project_member(project_id, auth.uid()))
  with check (public.is_project_member(project_id, auth.uid()));
