-- SyncKita / GroupSync Dual-Intelligence Ask Syncy RAG & Chat Migration.
-- Builds on supabase/schema.sql and supabase/migration-shared.sql.
-- Run in Supabase SQL Editor. Uses pgvector + hybrid full-text search with strict RLS.

create extension if not exists vector;

-- ===== Optional member skills/roles metadata on project_members for Task Distribution =====
alter table public.project_members
  add column if not exists title_role text not null default '',
  add column if not exists skills text[] not null default '{}';

-- ===== 1. Knowledge Documents (chunk parent records, deduplicated via content_hash) =====
create table if not exists public.knowledge_documents (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects(id) on delete cascade,
  source_type text not null,
  source_id text not null,
  title text not null,
  content text not null,
  content_hash text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  unique (project_id, source_type, source_id)
);

create index if not exists idx_knowledge_documents_project
  on public.knowledge_documents (project_id, source_type);

-- ===== 2. Knowledge Chunks (vector + keyword searchable chunks) =====
create table if not exists public.knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.knowledge_documents(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  chunk_index integer not null default 0,
  chunk_content text not null,
  embedding vector(768),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_knowledge_chunks_project
  on public.knowledge_chunks (project_id);

create index if not exists idx_knowledge_chunks_fts
  on public.knowledge_chunks using gin (to_tsvector('english', chunk_content));

-- ===== 3. Ask Syncy Conversation History =====
create table if not exists public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  title text not null default 'Ask Syncy',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_ai_conversations_user_project
  on public.ai_conversations (user_id, project_id, updated_at desc);

create table if not exists public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.ai_conversations(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  intent text not null default '',
  pipeline text not null default '',
  content text not null,
  sources jsonb not null default '[]'::jsonb,
  proposal jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_ai_messages_conversation
  on public.ai_messages (conversation_id, created_at asc);

-- ===== Row Level Security =====
alter table public.knowledge_documents enable row level security;
alter table public.knowledge_chunks enable row level security;
alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;

-- Knowledge documents & chunks: global platform docs (project_id is null) readable by authenticated users;
-- project docs readable & writable only by members of that project.
drop policy if exists "knowledge_documents select" on public.knowledge_documents;
create policy "knowledge_documents select" on public.knowledge_documents for select to authenticated
  using (project_id is null or public.is_project_member(project_id, auth.uid()));

drop policy if exists "knowledge_documents write" on public.knowledge_documents;
create policy "knowledge_documents write" on public.knowledge_documents for all to authenticated
  using (project_id is not null and public.is_project_member(project_id, auth.uid()))
  with check (project_id is not null and public.is_project_member(project_id, auth.uid()));

drop policy if exists "knowledge_chunks select" on public.knowledge_chunks;
create policy "knowledge_chunks select" on public.knowledge_chunks for select to authenticated
  using (project_id is null or public.is_project_member(project_id, auth.uid()));

drop policy if exists "knowledge_chunks write" on public.knowledge_chunks;
create policy "knowledge_chunks write" on public.knowledge_chunks for all to authenticated
  using (project_id is not null and public.is_project_member(project_id, auth.uid()))
  with check (project_id is not null and public.is_project_member(project_id, auth.uid()));

-- Conversations: owner + member check
drop policy if exists "ai_conversations self select" on public.ai_conversations;
create policy "ai_conversations self select" on public.ai_conversations for select to authenticated
  using (user_id = auth.uid() and public.is_project_member(project_id, auth.uid()));

drop policy if exists "ai_conversations self write" on public.ai_conversations;
create policy "ai_conversations self write" on public.ai_conversations for all to authenticated
  using (user_id = auth.uid() and public.is_project_member(project_id, auth.uid()))
  with check (user_id = auth.uid() and public.is_project_member(project_id, auth.uid()));

drop policy if exists "ai_messages self select" on public.ai_messages;
create policy "ai_messages self select" on public.ai_messages for select to authenticated
  using (
    exists (
      select 1 from public.ai_conversations c
      where c.id = conversation_id
        and c.user_id = auth.uid()
        and public.is_project_member(c.project_id, auth.uid())
    )
  );

drop policy if exists "ai_messages self write" on public.ai_messages;
create policy "ai_messages self write" on public.ai_messages for all to authenticated
  using (
    exists (
      select 1 from public.ai_conversations c
      where c.id = conversation_id
        and c.user_id = auth.uid()
        and public.is_project_member(c.project_id, auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.ai_conversations c
      where c.id = conversation_id
        and c.user_id = auth.uid()
        and public.is_project_member(c.project_id, auth.uid())
    )
  );

-- ===== Hybrid Vector + Keyword Retrieval RPC (strictly scoped by project & membership) =====
create or replace function public.match_knowledge_chunks(
  p_project_id uuid,
  p_query_embedding vector(768) default null,
  p_query_text text default '',
  p_match_count integer default 8
)
returns table (
  id uuid,
  document_id uuid,
  source_type text,
  title text,
  chunk_content text,
  metadata jsonb,
  similarity double precision
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    c.id,
    c.document_id,
    d.source_type,
    d.title,
    c.chunk_content,
    c.metadata,
    (
      case
        when p_query_embedding is not null and c.embedding is not null
          then 1 - (c.embedding <=> p_query_embedding)
        else 0.0
      end
      +
      case
        when coalesce(trim(p_query_text), '') <> ''
          then ts_rank(to_tsvector('english', c.chunk_content), plainto_tsquery('english', p_query_text)) * 0.35
        else 0.0
      end
    ) as similarity
  from public.knowledge_chunks c
  join public.knowledge_documents d on d.id = c.document_id
  where (
    (c.project_id = p_project_id and public.is_project_member(p_project_id, auth.uid()))
    or c.project_id is null
  )
  order by similarity desc, c.created_at desc
  limit greatest(1, least(coalesce(p_match_count, 8), 25));
$$;
