-- =============================================================================
-- M14 CRM — schema do Supabase (PostgreSQL). Idempotente: pode rodar mais de uma vez.
-- Segurança desde o início: cada usuário logado só lê e escreve as próprias linhas (RLS).
-- Tabelas com prefixo m14_ para conviver com outros sistemas no mesmo projeto sem conflito.
-- Cole no SQL Editor do Supabase e clique em Run.
-- =============================================================================

create extension if not exists "pgcrypto";

-- 1. CONTAS / LEADS (uma linha por empresa ou lead, de qualquer nicho)
create table if not exists public.m14_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  niche text not null,
  name text not null,
  legal_name text,
  cnpj text,
  cnae text,
  segment text,
  city text,
  uf text,
  address text,
  phone text,
  email text,
  website text,
  instagram text,
  contact_name text,
  contact_role text,
  stage integer not null default 1 check (stage between 0 and 6),   -- 0 = perdido, 1..6 = fases do funil do nicho
  qty numeric(14,2) not null default 0,
  unit_value numeric(14,2) not null default 0,
  competitor text,
  source text,
  tags text,
  notes text,
  custom jsonb not null default '{}'::jsonb,                          -- campos próprios do nicho
  lost_reason text,
  -- Só para leads pessoa física (nicho "base própria"): consentimento LGPD
  consent_lgpd boolean,
  consent_at timestamptz,
  consent_source text,
  birth_date date,
  won_at timestamptz,
  lost_at timestamptz,
  last_touch_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists m14_accounts_user_niche_idx on public.m14_accounts(user_id, niche);
create unique index if not exists m14_accounts_user_niche_cnpj_uq on public.m14_accounts(user_id, niche, cnpj) where cnpj is not null and cnpj <> '';

-- 2. ATIVIDADES (tarefas, notas, ligações, mensagens, mudanças de fase)
create table if not exists public.m14_activities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  account_id uuid not null references public.m14_accounts(id) on delete cascade,
  niche text,
  kind text not null default 'task' check (kind in ('task','note','call','whatsapp','email','meeting','stage')),
  title text not null,
  due_date date,
  done_at timestamptz,
  channel text,
  notes text,
  created_at timestamptz not null default now()
);
create index if not exists m14_activities_account_idx on public.m14_activities(account_id);
create index if not exists m14_activities_open_idx on public.m14_activities(user_id, due_date) where kind = 'task' and done_at is null;

-- 3. CONFIGURAÇÃO DE NICHOS (edições do Estúdio de nichos e nichos personalizados)
create table if not exists public.m14_niche_configs (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  niche_id text not null,
  is_custom boolean not null default false,
  config jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, niche_id)
);

-- 4. updated_at automático
create or replace function public.m14_set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end; $$;

drop trigger if exists m14_accounts_updated on public.m14_accounts;
create trigger m14_accounts_updated before update on public.m14_accounts
  for each row execute function public.m14_set_updated_at();
drop trigger if exists m14_niche_configs_updated on public.m14_niche_configs;
create trigger m14_niche_configs_updated before update on public.m14_niche_configs
  for each row execute function public.m14_set_updated_at();

-- 5. RLS: dono da linha, e só usuário logado (nada para anon)
alter table public.m14_accounts enable row level security;
alter table public.m14_activities enable row level security;
alter table public.m14_niche_configs enable row level security;

drop policy if exists "m14 owner accounts" on public.m14_accounts;
create policy "m14 owner accounts" on public.m14_accounts for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "m14 owner activities" on public.m14_activities;
create policy "m14 owner activities" on public.m14_activities for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.m14_accounts a where a.id = account_id and a.user_id = (select auth.uid()))
  );

drop policy if exists "m14 owner niche configs" on public.m14_niche_configs;
create policy "m14 owner niche configs" on public.m14_niche_configs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on public.m14_accounts, public.m14_activities, public.m14_niche_configs from anon;
grant select, insert, update, delete on public.m14_accounts, public.m14_activities, public.m14_niche_configs to authenticated;

notify pgrst, 'reload schema';
