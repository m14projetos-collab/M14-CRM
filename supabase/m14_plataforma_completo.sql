-- M14 Plataforma — SQL COMPLETO (gerado por scripts/montar_sql.sh; não edite à mão).
set client_min_messages = warning;
-- Cole tudo no SQL Editor de um projeto Supabase NOVO e clique em Run. Pode rodar de novo sem estragar nada.

-- >>>>> supabase/migrations/20261214000100_base.sql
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

-- >>>>> supabase/migrations/20261214000200_campanhas_cobrancas.sql
-- =============================================================================
-- M14 CRM — Migração 02: campanhas de captação, cobranças e captura pública de leads.
-- Rode DEPOIS do schema.sql. Idempotente: pode rodar mais de uma vez.
-- Cria só objetos com prefixo m14_ (não toca em outras tabelas do projeto).
-- Segurança:
--   * m14_campaigns e m14_charges: cada usuário só vê e altera as próprias linhas (RLS).
--   * m14_capture_lead: única porta pública (anon). Só grava se o token da campanha for válido,
--     a campanha estiver ativa e o lead tiver aceitado o contato (LGPD). Limite de volume por campanha.
--   * m14_payment_events: só o servidor (Edge Function com service role) escreve. Ninguém lê pelo app.
-- =============================================================================

-- 1. CAMPANHAS
create table if not exists public.m14_campaigns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  niche text not null,
  name text not null check (length(name) between 1 and 160),
  channel text,
  status text not null default 'ativa' check (status in ('ativa','pausada')),
  start_date date,
  end_date date,
  budget numeric(14,2) not null default 0 check (budget >= 0),
  token text not null unique check (length(token) >= 24),
  page jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists m14_campaigns_user_idx on public.m14_campaigns(user_id, niche);

-- 2. COBRANÇAS (avulsas e parcelas de mensalidade: series_id agrupa as parcelas)
create table if not exists public.m14_charges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  account_id uuid not null references public.m14_accounts(id) on delete cascade,
  niche text,
  series_id uuid,
  installment integer,
  installments integer,
  description text not null check (length(description) between 1 and 200),
  amount numeric(14,2) not null check (amount > 0),
  due_date date not null,
  status text not null default 'aberta' check (status in ('aberta','paga','cancelada')),
  method text,
  payment_url text check (payment_url is null or payment_url = '' or payment_url ~* '^https://'),
  provider text not null default 'manual',
  provider_id text,
  paid_at timestamptz,
  paid_amount numeric(14,2),
  nfse_number text,
  reminders jsonb not null default '[]'::jsonb,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists m14_charges_user_due_idx on public.m14_charges(user_id, due_date);
create index if not exists m14_charges_account_idx on public.m14_charges(account_id);
create unique index if not exists m14_charges_provider_uq on public.m14_charges(provider, provider_id) where provider_id is not null and provider_id <> '';

-- 3. EVENTOS DE PAGAMENTO (idempotência do webhook do provedor)
create table if not exists public.m14_payment_events (
  id text primary key,                -- id do evento enviado pelo provedor
  provider text not null,
  event text,
  payload jsonb not null,
  received_at timestamptz not null default now()
);

-- 4. updated_at automático
drop trigger if exists m14_campaigns_updated on public.m14_campaigns;
create trigger m14_campaigns_updated before update on public.m14_campaigns for each row execute function public.m14_set_updated_at();
drop trigger if exists m14_charges_updated on public.m14_charges;
create trigger m14_charges_updated before update on public.m14_charges for each row execute function public.m14_set_updated_at();

-- 5. RLS
alter table public.m14_campaigns enable row level security;
alter table public.m14_charges enable row level security;
alter table public.m14_payment_events enable row level security;   -- sem políticas: só service role

drop policy if exists "m14 owner campaigns" on public.m14_campaigns;
create policy "m14 owner campaigns" on public.m14_campaigns for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "m14 owner charges" on public.m14_charges;
create policy "m14 owner charges" on public.m14_charges for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.m14_accounts a where a.id = account_id and a.user_id = (select auth.uid()))
  );

revoke all on public.m14_campaigns, public.m14_charges, public.m14_payment_events from anon;
revoke all on public.m14_payment_events from authenticated;
grant select, insert, update, delete on public.m14_campaigns, public.m14_charges to authenticated;

-- 6. CAPTURA PÚBLICA DE LEADS (chamada pela página captura.html com a chave pública)
create or replace function public.m14_capture_lead(p_token text, p_lead jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.m14_campaigns%rowtype;
  v_name text := btrim(coalesce(p_lead->>'name', ''));
  v_phone text := left(btrim(coalesce(p_lead->>'phone', '')), 20);
  v_digits text := regexp_replace(coalesce(p_lead->>'phone', ''), '\D', '', 'g');
  v_email text := lower(left(btrim(coalesce(p_lead->>'email', '')), 160));
  v_extra text := left(btrim(coalesce(p_lead->>'extra', '')), 500);
  v_key text := coalesce(p_lead->>'extra_key', '');
  v_custom jsonb;
  v_dup uuid;
  v_acc uuid;
begin
  if p_token is null or length(p_token) < 24 then
    raise exception 'campanha invalida' using errcode = '22023';
  end if;
  select * into c from public.m14_campaigns
   where token = p_token and status = 'ativa' and (end_date is null or end_date >= current_date);
  if not found then
    raise exception 'campanha invalida ou encerrada' using errcode = '22023';
  end if;
  if coalesce((p_lead->>'consent')::boolean, false) is not true then
    raise exception 'consentimento obrigatorio' using errcode = '22023';
  end if;
  if length(v_name) < 2 or length(v_name) > 120 then
    raise exception 'nome invalido' using errcode = '22023';
  end if;
  if length(v_digits) < 10 or length(v_digits) > 13 then
    raise exception 'telefone invalido' using errcode = '22023';
  end if;
  if v_email <> '' and v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then
    v_email := '';
  end if;
  -- limite simples contra abuso: até 60 cadastros por campanha a cada 10 minutos
  if (select count(*) from public.m14_accounts a
       where a.user_id = c.user_id and a.custom->>'_campaign' = c.id::text and a.created_at > now() - interval '10 minutes') >= 60 then
    raise exception 'muitos cadastros, tente mais tarde' using errcode = '54000';
  end if;

  -- duplicado (mesmo telefone no nicho do dono): registra nota e não cria outro card
  select a.id into v_dup from public.m14_accounts a
   where a.user_id = c.user_id and a.niche = c.niche
     and right(regexp_replace(coalesce(a.phone, ''), '\D', '', 'g'), 9) = right(v_digits, 9)
   limit 1;
  if v_dup is not null then
    insert into public.m14_activities (user_id, account_id, niche, kind, title, notes, done_at)
    values (c.user_id, v_dup, c.niche, 'note', left('Novo cadastro pela campanha ' || c.name, 200), nullif(v_extra, ''), now());
    return jsonb_build_object('status', 'duplicado');
  end if;

  v_custom := jsonb_build_object('_campaign', c.id::text);
  if v_extra <> '' and v_key ~ '^[a-z][a-z0-9_]{0,39}$' then
    v_custom := v_custom || jsonb_build_object(v_key, v_extra);
  end if;
  if jsonb_typeof(p_lead->'utm') = 'object' then
    v_custom := v_custom || jsonb_build_object('_utm', (
      select coalesce(jsonb_object_agg(k, left(v, 80)), '{}'::jsonb)
        from jsonb_each_text(p_lead->'utm') as t(k, v)
       where k in ('utm_source','utm_medium','utm_campaign','utm_content','utm_term')));
  end if;

  insert into public.m14_accounts (user_id, niche, name, phone, email, stage, source, notes, custom, consent_lgpd, consent_at, consent_source)
  values (c.user_id, c.niche, v_name, v_phone, nullif(v_email, ''), 1, left('Campanha: ' || c.name, 200),
          case when v_key !~ '^[a-z][a-z0-9_]{0,39}$' or v_key = 'interesse' then nullif(v_extra, '') else null end,
          v_custom, true, now(), left('Página de captura (' || c.name || ')', 200))
  returning id into v_acc;

  insert into public.m14_activities (user_id, account_id, niche, kind, title, due_date, channel)
  values (c.user_id, v_acc, c.niche, 'task', 'Responder o lead da campanha', current_date, 'WhatsApp');

  return jsonb_build_object('status', 'ok');
end;
$$;

revoke all on function public.m14_capture_lead(text, jsonb) from public;
grant execute on function public.m14_capture_lead(text, jsonb) to anon, authenticated;

notify pgrst, 'reload schema';

-- >>>>> supabase/migrations/20261214000300_multiempresa.sql
-- =============================================================================
-- M14 Plataforma — Migração 03: MULTIEMPRESA (um banco, várias empresas clientes).
-- Ordem no projeto novo: 1) schema.sql  2) migracao_02_campanhas_cobrancas.sql  3) este arquivo.
-- Idempotente: pode rodar mais de uma vez.
--
-- O que muda:
--   * m14_orgs (empresas clientes) e m14_members (quem é de qual empresa, com papel).
--   * Todas as tabelas m14_ ganham org_id. A RLS deixa de ser "dono da linha" e passa a ser
--     "membro da empresa": quem é da Redilar vê só a Redilar; quem é da escola vê só a escola.
--   * O app não precisa mandar org_id: um gatilho preenche com a empresa do usuário
--     (ou a da conta, para atividades e cobranças; ou a da campanha, para leads capturados).
--   * Empresa com active = false fica bloqueada (ex.: cliente que cancelou o contrato).
--   * Excluir um usuário NÃO apaga mais os dados da empresa (user_id vira "criado por").
--   * Empresas e membros são criados por você no SQL Editor (funções no fim do arquivo).
--     O app não cria empresa sozinho: usuário sem empresa não grava nada.
-- =============================================================================

-- 1. EMPRESAS E MEMBROS
create table if not exists public.m14_orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 2 and 120),
  slug text unique check (slug is null or slug ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  plan text not null default 'piloto',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.m14_members (
  org_id uuid not null references public.m14_orgs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','admin','member')),
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index if not exists m14_members_user_idx on public.m14_members(user_id);

drop trigger if exists m14_orgs_updated on public.m14_orgs;
create trigger m14_orgs_updated before update on public.m14_orgs for each row execute function public.m14_set_updated_at();

-- 2. FUNÇÕES DE APOIO (security definer: leem membros sem depender da RLS; search_path vazio)
create or replace function public.m14_is_member(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.m14_members m join public.m14_orgs o on o.id = m.org_id
     where m.org_id = p_org and m.user_id = (select auth.uid()) and o.active);
$$;

create or replace function public.m14_is_admin(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.m14_members m join public.m14_orgs o on o.id = m.org_id
     where m.org_id = p_org and m.user_id = (select auth.uid()) and o.active and m.role in ('owner','admin'));
$$;

-- empresa padrão de um usuário: a mais antiga em que ele é membro (uma empresa por login nesta fase)
create or replace function public.m14_default_org(p_user uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select m.org_id from public.m14_members m join public.m14_orgs o on o.id = m.org_id
   where m.user_id = p_user and o.active
   order by m.created_at, m.org_id limit 1;
$$;

revoke all on function public.m14_is_member(uuid), public.m14_is_admin(uuid), public.m14_default_org(uuid) from public, anon;
grant execute on function public.m14_is_member(uuid), public.m14_is_admin(uuid), public.m14_default_org(uuid) to authenticated;

-- 3. org_id EM TODAS AS TABELAS + user_id vira "criado por" (sem apagar dados ao excluir usuário)
alter table public.m14_accounts      add column if not exists org_id uuid references public.m14_orgs(id) on delete cascade;
alter table public.m14_activities    add column if not exists org_id uuid references public.m14_orgs(id) on delete cascade;
alter table public.m14_niche_configs add column if not exists org_id uuid references public.m14_orgs(id) on delete cascade;
alter table public.m14_campaigns     add column if not exists org_id uuid references public.m14_orgs(id) on delete cascade;
alter table public.m14_charges       add column if not exists org_id uuid references public.m14_orgs(id) on delete cascade;
alter table public.m14_payment_events add column if not exists org_id uuid references public.m14_orgs(id) on delete set null;

do $$
declare r record;
begin
  -- troca "on delete cascade" do user_id por "on delete set null"
  for r in
    select c.conrelid::regclass as tbl, c.conname
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
     where c.contype = 'f' and c.confrelid = 'auth.users'::regclass and a.attname = 'user_id'
       and c.conrelid::regclass::text in ('m14_accounts','m14_activities','m14_niche_configs','m14_campaigns','m14_charges',
                                          'public.m14_accounts','public.m14_activities','public.m14_niche_configs','public.m14_campaigns','public.m14_charges')
       and c.confdeltype = 'c'
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
    execute format('alter table %s add constraint %I foreign key (user_id) references auth.users(id) on delete set null', r.tbl, r.conname);
  end loop;
end $$;

-- 4. DADOS QUE JÁ EXISTEM (projeto novo: nada a fazer). Cada usuário antigo vira dono de uma empresa própria.
do $$
declare u record; v_org uuid;
begin
  for u in
    select distinct x.user_id from (
      select user_id from public.m14_accounts where org_id is null union
      select user_id from public.m14_activities where org_id is null union
      select user_id from public.m14_niche_configs where org_id is null union
      select user_id from public.m14_campaigns where org_id is null union
      select user_id from public.m14_charges where org_id is null) x
     where x.user_id is not null
  loop
    v_org := public.m14_default_org(u.user_id);
    if v_org is null then
      insert into public.m14_orgs (name)
      values (left('Empresa de ' || coalesce((select email from auth.users where id = u.user_id), u.user_id::text), 120))
      returning id into v_org;
      insert into public.m14_members (org_id, user_id, role) values (v_org, u.user_id, 'owner') on conflict do nothing;
    end if;
    update public.m14_accounts      set org_id = v_org where user_id = u.user_id and org_id is null;
    update public.m14_niche_configs set org_id = v_org where user_id = u.user_id and org_id is null;
    update public.m14_campaigns     set org_id = v_org where user_id = u.user_id and org_id is null;
  end loop;
  update public.m14_activities t set org_id = a.org_id from public.m14_accounts a where t.account_id = a.id and t.org_id is null;
  update public.m14_charges t    set org_id = a.org_id from public.m14_accounts a where t.account_id = a.id and t.org_id is null;
end $$;

alter table public.m14_accounts      alter column org_id set not null;
alter table public.m14_activities    alter column org_id set not null;
alter table public.m14_niche_configs alter column org_id set not null;
alter table public.m14_campaigns     alter column org_id set not null;
alter table public.m14_charges       alter column org_id set not null;

-- configuração de nicho passa a ser da empresa (todos da equipe veem o mesmo funil)
do $$
begin
  if exists (select 1 from pg_constraint where conrelid = 'public.m14_niche_configs'::regclass and contype = 'p'
              and conname = 'm14_niche_configs_pkey'
              and (select array_agg(attname::text order by attname) from pg_attribute
                    where attrelid = conrelid and attnum = any (conkey)) = array['niche_id','user_id']) then
    alter table public.m14_niche_configs drop constraint m14_niche_configs_pkey;
    alter table public.m14_niche_configs add constraint m14_niche_configs_pkey primary key (org_id, niche_id);
  end if;
end $$;
alter table public.m14_niche_configs alter column user_id drop not null;
alter table public.m14_accounts      alter column user_id drop not null;
alter table public.m14_activities    alter column user_id drop not null;
alter table public.m14_campaigns     alter column user_id drop not null;
alter table public.m14_charges       alter column user_id drop not null;

-- CNPJ único por empresa (antes era por usuário)
drop index if exists public.m14_accounts_user_niche_cnpj_uq;
create unique index if not exists m14_accounts_org_niche_cnpj_uq on public.m14_accounts(org_id, niche, cnpj) where cnpj is not null and cnpj <> '';
create index if not exists m14_accounts_org_niche_idx on public.m14_accounts(org_id, niche);
create index if not exists m14_activities_org_idx on public.m14_activities(org_id);
create index if not exists m14_campaigns_org_idx on public.m14_campaigns(org_id, niche);
create index if not exists m14_charges_org_due_idx on public.m14_charges(org_id, due_date);

-- 5. GATILHO QUE PREENCHE org_id (o app continua igual) e impede trocar de empresa
create or replace function public.m14_fill_org()
returns trigger language plpgsql security definer set search_path = '' as $$
-- Genérico: serve para todas as tabelas m14_ que têm org_id (inclusive as da migração 04).
-- 1) Na criação, descobre a empresa: pela conta/pedido ligado, pela campanha (lead capturado)
--    ou pela empresa padrão do usuário logado.
-- 2) Na alteração, a linha nunca muda de empresa.
-- 3) Sempre confere que conta, serviço, produto, pedido, cobrança, categoria e aluno ligados
--    são da MESMA empresa (impede misturar dados de clientes diferentes).
declare
  j jsonb := to_jsonb(new);
  v_org uuid;
  r record;
begin
  if tg_op = 'UPDATE' then
    new.org_id := old.org_id;
  end if;
  if new.org_id is null and coalesce(j->>'account_id', '') <> '' then
    select a.org_id into new.org_id from public.m14_accounts a where a.id = (j->>'account_id')::uuid;
  end if;
  if new.org_id is null and coalesce(j->>'order_id', '') <> '' then
    execute 'select org_id from public.m14_orders where id = $1' into new.org_id using (j->>'order_id')::uuid;
  end if;
  if new.org_id is null and tg_table_name = 'm14_accounts' and coalesce(j#>>'{custom,_campaign}', '') ~ '^[0-9a-f-]{36}$' then
    select c.org_id into new.org_id from public.m14_campaigns c where c.id = (j#>>'{custom,_campaign}')::uuid;
  end if;
  if new.org_id is null then
    new.org_id := public.m14_default_org(coalesce((select auth.uid()), (j->>'user_id')::uuid));
  end if;
  if new.org_id is null then
    raise exception 'Usuário sem empresa no M14. Peça ao administrador para incluir seu e-mail.' using errcode = '42501';
  end if;
  for r in
    select * from (values ('account_id','m14_accounts'), ('service_id','m14_services'), ('product_id','m14_products'),
                          ('order_id','m14_orders'), ('charge_id','m14_charges'), ('category_id','m14_fin_categories'),
                          ('student_id','m14_students')) as m(k, t)
  loop
    if coalesce(j->>r.k, '') <> '' then
      v_org := null;
      execute format('select org_id from public.%I where id = $1', r.t) into v_org using (j->>r.k)::uuid;
      if v_org is distinct from new.org_id then
        raise exception 'Registro ligado (%) não pertence a esta empresa.', r.k using errcode = '42501';
      end if;
    end if;
  end loop;
  return new;
end; $$;

do $$
declare t text;
begin
  foreach t in array array['m14_accounts','m14_activities','m14_niche_configs','m14_campaigns','m14_charges'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_org', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.m14_fill_org()', t || '_org', t);
  end loop;
end $$;

-- 6. RLS POR EMPRESA (substitui as políticas "dono da linha")
alter table public.m14_orgs enable row level security;
alter table public.m14_members enable row level security;

drop policy if exists "m14 owner accounts" on public.m14_accounts;
drop policy if exists "m14 owner activities" on public.m14_activities;
drop policy if exists "m14 owner niche configs" on public.m14_niche_configs;
drop policy if exists "m14 owner campaigns" on public.m14_campaigns;
drop policy if exists "m14 owner charges" on public.m14_charges;

drop policy if exists "m14 org accounts" on public.m14_accounts;
create policy "m14 org accounts" on public.m14_accounts for all to authenticated
  using ((select public.m14_is_member(org_id))) with check ((select public.m14_is_member(org_id)));

drop policy if exists "m14 org activities" on public.m14_activities;
create policy "m14 org activities" on public.m14_activities for all to authenticated
  using ((select public.m14_is_member(org_id)))
  with check ((select public.m14_is_member(org_id))
              and exists (select 1 from public.m14_accounts a where a.id = account_id and a.org_id = m14_activities.org_id));

drop policy if exists "m14 org niche configs" on public.m14_niche_configs;
create policy "m14 org niche configs" on public.m14_niche_configs for all to authenticated
  using ((select public.m14_is_member(org_id))) with check ((select public.m14_is_member(org_id)));

drop policy if exists "m14 org campaigns" on public.m14_campaigns;
create policy "m14 org campaigns" on public.m14_campaigns for all to authenticated
  using ((select public.m14_is_member(org_id))) with check ((select public.m14_is_member(org_id)));

-- cobranças: equipe lê, cria e atualiza; só dono/admin exclui
drop policy if exists "m14 org charges read" on public.m14_charges;
drop policy if exists "m14 org charges insert" on public.m14_charges;
drop policy if exists "m14 org charges update" on public.m14_charges;
drop policy if exists "m14 org charges delete" on public.m14_charges;
create policy "m14 org charges read" on public.m14_charges for select to authenticated
  using ((select public.m14_is_member(org_id)));
create policy "m14 org charges insert" on public.m14_charges for insert to authenticated
  with check ((select public.m14_is_member(org_id))
              and exists (select 1 from public.m14_accounts a where a.id = account_id and a.org_id = m14_charges.org_id));
create policy "m14 org charges update" on public.m14_charges for update to authenticated
  using ((select public.m14_is_member(org_id)))
  with check ((select public.m14_is_member(org_id))
              and exists (select 1 from public.m14_accounts a where a.id = account_id and a.org_id = m14_charges.org_id));
create policy "m14 org charges delete" on public.m14_charges for delete to authenticated
  using ((select public.m14_is_admin(org_id)));

-- empresas e membros: só leitura pelo app (gestão pelas funções abaixo)
drop policy if exists "m14 orgs read" on public.m14_orgs;
create policy "m14 orgs read" on public.m14_orgs for select to authenticated
  using ((select public.m14_is_member(id)));
drop policy if exists "m14 members read" on public.m14_members;
create policy "m14 members read" on public.m14_members for select to authenticated
  using ((select public.m14_is_member(org_id)));

revoke all on public.m14_orgs, public.m14_members from anon, authenticated;
grant select on public.m14_orgs, public.m14_members to authenticated;
revoke all on public.m14_accounts, public.m14_activities, public.m14_niche_configs, public.m14_campaigns, public.m14_charges from anon;

-- 7. CAPTURA PÚBLICA: agora por empresa (duplicado e limite contam a empresa inteira)
create or replace function public.m14_capture_lead(p_token text, p_lead jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.m14_campaigns%rowtype;
  v_name text := btrim(coalesce(p_lead->>'name', ''));
  v_phone text := left(btrim(coalesce(p_lead->>'phone', '')), 20);
  v_digits text := regexp_replace(coalesce(p_lead->>'phone', ''), '\D', '', 'g');
  v_email text := lower(left(btrim(coalesce(p_lead->>'email', '')), 160));
  v_extra text := left(btrim(coalesce(p_lead->>'extra', '')), 500);
  v_key text := coalesce(p_lead->>'extra_key', '');
  v_custom jsonb;
  v_dup uuid;
  v_acc uuid;
begin
  if p_token is null or length(p_token) < 24 then
    raise exception 'campanha invalida' using errcode = '22023';
  end if;
  select cp.* into c from public.m14_campaigns cp join public.m14_orgs o on o.id = cp.org_id
   where cp.token = p_token and cp.status = 'ativa' and o.active
     and (cp.end_date is null or cp.end_date >= current_date);
  if not found then
    raise exception 'campanha invalida ou encerrada' using errcode = '22023';
  end if;
  if coalesce((p_lead->>'consent')::boolean, false) is not true then
    raise exception 'consentimento obrigatorio' using errcode = '22023';
  end if;
  if length(v_name) < 2 or length(v_name) > 120 then
    raise exception 'nome invalido' using errcode = '22023';
  end if;
  if length(v_digits) < 10 or length(v_digits) > 13 then
    raise exception 'telefone invalido' using errcode = '22023';
  end if;
  if v_email <> '' and v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then
    v_email := '';
  end if;
  if (select count(*) from public.m14_accounts a
       where a.org_id = c.org_id and a.custom->>'_campaign' = c.id::text and a.created_at > now() - interval '10 minutes') >= 60 then
    raise exception 'muitos cadastros, tente mais tarde' using errcode = '54000';
  end if;

  select a.id into v_dup from public.m14_accounts a
   where a.org_id = c.org_id and a.niche = c.niche
     and right(regexp_replace(coalesce(a.phone, ''), '\D', '', 'g'), 9) = right(v_digits, 9)
   limit 1;
  if v_dup is not null then
    insert into public.m14_activities (org_id, user_id, account_id, niche, kind, title, notes, done_at)
    values (c.org_id, c.user_id, v_dup, c.niche, 'note', left('Novo cadastro pela campanha ' || c.name, 200), nullif(v_extra, ''), now());
    return jsonb_build_object('status', 'duplicado');
  end if;

  v_custom := jsonb_build_object('_campaign', c.id::text);
  if v_extra <> '' and v_key ~ '^[a-z][a-z0-9_]{0,39}$' then
    v_custom := v_custom || jsonb_build_object(v_key, v_extra);
  end if;
  if jsonb_typeof(p_lead->'utm') = 'object' then
    v_custom := v_custom || jsonb_build_object('_utm', (
      select coalesce(jsonb_object_agg(k, left(v, 80)), '{}'::jsonb)
        from jsonb_each_text(p_lead->'utm') as t(k, v)
       where k in ('utm_source','utm_medium','utm_campaign','utm_content','utm_term')));
  end if;

  insert into public.m14_accounts (org_id, user_id, niche, name, phone, email, stage, source, notes, custom, consent_lgpd, consent_at, consent_source)
  values (c.org_id, c.user_id, c.niche, v_name, v_phone, nullif(v_email, ''), 1, left('Campanha: ' || c.name, 200),
          case when v_key !~ '^[a-z][a-z0-9_]{0,39}$' or v_key = 'interesse' then nullif(v_extra, '') else null end,
          v_custom, true, now(), left('Página de captura (' || c.name || ')', 200))
  returning id into v_acc;

  insert into public.m14_activities (org_id, user_id, account_id, niche, kind, title, due_date, channel)
  values (c.org_id, c.user_id, v_acc, c.niche, 'task', 'Responder o lead da campanha', current_date, 'WhatsApp');

  return jsonb_build_object('status', 'ok');
end;
$$;
revoke all on function public.m14_capture_lead(text, jsonb) from public;
grant execute on function public.m14_capture_lead(text, jsonb) to anon, authenticated;

-- 8. GESTÃO DE EMPRESAS (rode no SQL Editor; não ficam expostas ao app)
-- Cria a empresa e coloca o dono. O dono precisa já ter login (Authentication > Users).
create or replace function public.m14_admin_create_org(p_name text, p_owner_email text, p_slug text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_user uuid; v_org uuid;
begin
  select id into v_user from auth.users where lower(email) = lower(btrim(p_owner_email));
  if v_user is null then
    raise exception 'Usuário % não encontrado. Crie o login em Authentication > Users primeiro.', p_owner_email;
  end if;
  insert into public.m14_orgs (name, slug) values (btrim(p_name), nullif(lower(btrim(coalesce(p_slug, ''))), ''))
  on conflict (slug) do update set name = excluded.name
  returning id into v_org;
  insert into public.m14_members (org_id, user_id, role) values (v_org, v_user, 'owner')
  on conflict (org_id, user_id) do update set role = 'owner';
  return v_org;
end; $$;

-- Inclui (ou muda o papel de) alguém da equipe de uma empresa.
create or replace function public.m14_admin_add_member(p_org_slug text, p_email text, p_role text default 'member')
returns void language plpgsql security definer set search_path = '' as $$
declare v_user uuid; v_org uuid;
begin
  if p_role not in ('owner','admin','member') then raise exception 'Papel inválido: %', p_role; end if;
  select id into v_org from public.m14_orgs where slug = lower(btrim(p_org_slug));
  if v_org is null then raise exception 'Empresa % não encontrada', p_org_slug; end if;
  select id into v_user from auth.users where lower(email) = lower(btrim(p_email));
  if v_user is null then raise exception 'Usuário % não encontrado', p_email; end if;
  insert into public.m14_members (org_id, user_id, role) values (v_org, v_user, p_role)
  on conflict (org_id, user_id) do update set role = excluded.role;
end; $$;

-- Só o SQL Editor (postgres/service role) executa estas duas.
revoke all on function public.m14_admin_create_org(text, text, text) from public, anon, authenticated;
revoke all on function public.m14_admin_add_member(text, text, text) from public, anon, authenticated;
revoke all on function public.m14_fill_org() from public, anon, authenticated;

notify pgrst, 'reload schema';

-- >>>>> supabase/migrations/20261214000400_modulos.sql
-- =============================================================================
-- M14 Plataforma — Migração 04: módulos de operação por empresa.
--   Alunos (Escola) · Serviços e agenda (Reparos/Clínicas) · Produtos e pedidos (inclui infoprodutos)
--   Financeiro (contas a pagar/receber) · Fiscal (registro de NFS-e/recibos) · Mensagens (WhatsApp)
--   Opt-in de WhatsApp nas contas · Modelos por nicho (seed) e função para aplicar na empresa.
-- Rode depois da 03. Idempotente. Todas as tabelas: org_id + RLS "membro da empresa" + gatilho m14_fill_org.
-- O app (front) ainda NÃO usa estas tabelas: elas estão prontas para as próximas telas (ver AGENTS.md).
-- =============================================================================

-- 0. OPT-IN DE WHATSAPP (obrigatório para mensagens automáticas pela API oficial)
alter table public.m14_accounts add column if not exists whatsapp_optin boolean not null default false;
alter table public.m14_accounts add column if not exists whatsapp_optin_at timestamptz;
alter table public.m14_accounts add column if not exists whatsapp_optin_source text;

-- 1. ALUNOS (a conta = família/responsável financeiro; um responsável pode ter vários alunos)
create table if not exists public.m14_students (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.m14_orgs(id) on delete cascade,
  user_id uuid default auth.uid() references auth.users(id) on delete set null,
  account_id uuid not null references public.m14_accounts(id) on delete cascade,
  name text not null check (length(name) between 2 and 120),
  birth_date date,
  grade text,                 -- série / ano
  class_name text,            -- turma
  shift text check (shift is null or shift in ('manha','tarde','integral','noite')),
  status text not null default 'ativo' check (status in ('interessado','ativo','trancado','transferido','concluido')),
  enrolled_at date,
  left_at date,
  notes text,
  custom jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists m14_students_org_idx on public.m14_students(org_id, status);
create index if not exists m14_students_account_idx on public.m14_students(account_id);

-- 2. SERVIÇOS (catálogo) E AGENDA
create table if not exists public.m14_services (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.m14_orgs(id) on delete cascade,
  user_id uuid default auth.uid() references auth.users(id) on delete set null,
  niche text,
  name text not null check (length(name) between 2 and 120),
  description text,
  duration_min integer not null default 60 check (duration_min between 5 and 1440),
  price numeric(14,2) check (price is null or price >= 0),   -- null = "sob orçamento"
  bookable boolean not null default false,                   -- aparece no autoagendamento
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists m14_services_org_idx on public.m14_services(org_id, active);

create table if not exists public.m14_appointments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.m14_orgs(id) on delete cascade,
  user_id uuid default auth.uid() references auth.users(id) on delete set null,
  account_id uuid not null references public.m14_accounts(id) on delete cascade,
  service_id uuid references public.m14_services(id) on delete set null,
  assigned_to uuid references auth.users(id) on delete set null,   -- técnico / professor / profissional
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'pendente' check (status in ('pendente','confirmado','em_andamento','concluido','cancelado','nao_compareceu')),
  source text not null default 'crm' check (source in ('crm','autoagendamento','whatsapp','importacao')),
  address text,
  price numeric(14,2) check (price is null or price >= 0),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index if not exists m14_appointments_org_time_idx on public.m14_appointments(org_id, starts_at);
create index if not exists m14_appointments_account_idx on public.m14_appointments(account_id);

-- horários que a empresa abre para o cliente marcar sozinho (autoagendamento: próxima fase)
create table if not exists public.m14_availability (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.m14_orgs(id) on delete cascade,
  user_id uuid default auth.uid() references auth.users(id) on delete set null,
  assigned_to uuid references auth.users(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),   -- 0 = domingo
  start_time time not null,
  end_time time not null,
  slot_min integer not null default 60 check (slot_min between 15 and 480),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_time > start_time)
);
create index if not exists m14_availability_org_idx on public.m14_availability(org_id, weekday);

-- 3. PRODUTOS E PEDIDOS (produto físico, serviço avulso, infoproduto, mensalidade)
create table if not exists public.m14_products (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.m14_orgs(id) on delete cascade,
  user_id uuid default auth.uid() references auth.users(id) on delete set null,
  niche text,
  kind text not null default 'produto' check (kind in ('produto','servico','infoproduto','mensalidade','assinatura')),
  name text not null check (length(name) between 2 and 160),
  sku text,
  description text,
  price numeric(14,2) check (price is null or price >= 0),
  cost numeric(14,2) check (cost is null or cost >= 0),
  stock numeric(14,3),                                         -- null = não controla estoque
  delivery_url text check (delivery_url is null or delivery_url = '' or delivery_url ~* '^https://'),  -- infoproduto
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists m14_products_org_idx on public.m14_products(org_id, active);
create unique index if not exists m14_products_org_sku_uq on public.m14_products(org_id, sku) where sku is not null and sku <> '';

create table if not exists public.m14_orders (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.m14_orgs(id) on delete cascade,
  user_id uuid default auth.uid() references auth.users(id) on delete set null,
  account_id uuid not null references public.m14_accounts(id) on delete cascade,
  charge_id uuid references public.m14_charges(id) on delete set null,
  status text not null default 'aberto' check (status in ('aberto','pago','entregue','cancelado')),
  total numeric(14,2) not null default 0 check (total >= 0),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists m14_orders_org_idx on public.m14_orders(org_id, status);

create table if not exists public.m14_order_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.m14_orgs(id) on delete cascade,
  order_id uuid not null references public.m14_orders(id) on delete cascade,
  product_id uuid references public.m14_products(id) on delete set null,
  description text not null,
  qty numeric(14,3) not null default 1 check (qty > 0),
  unit_price numeric(14,2) not null check (unit_price >= 0),
  created_at timestamptz not null default now()
);
create index if not exists m14_order_items_order_idx on public.m14_order_items(order_id);

-- total do pedido sempre igual à soma dos itens
create or replace function public.m14_order_total()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_order uuid := coalesce(new.order_id, old.order_id);
begin
  update public.m14_orders o
     set total = coalesce((select sum(round(i.qty * i.unit_price, 2)) from public.m14_order_items i where i.order_id = v_order), 0)
   where o.id = v_order;
  return null;
end; $$;
drop trigger if exists m14_order_items_total on public.m14_order_items;
create trigger m14_order_items_total after insert or update or delete on public.m14_order_items
  for each row execute function public.m14_order_total();

-- 4. FINANCEIRO (receitas e despesas; cobranças pagas podem virar lançamento de receita)
create table if not exists public.m14_fin_categories (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.m14_orgs(id) on delete cascade,
  user_id uuid default auth.uid() references auth.users(id) on delete set null,
  kind text not null check (kind in ('receita','despesa')),
  name text not null check (length(name) between 2 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists m14_fin_categories_uq on public.m14_fin_categories(org_id, kind, lower(name));

create table if not exists public.m14_fin_entries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.m14_orgs(id) on delete cascade,
  user_id uuid default auth.uid() references auth.users(id) on delete set null,
  kind text not null check (kind in ('receita','despesa')),
  category_id uuid references public.m14_fin_categories(id) on delete set null,
  account_id uuid references public.m14_accounts(id) on delete set null,   -- cliente (receita)
  charge_id uuid references public.m14_charges(id) on delete set null,
  supplier text,                                                          -- fornecedor (despesa)
  description text not null check (length(description) between 1 and 200),
  amount numeric(14,2) not null check (amount > 0),
  competence date not null default date_trunc('month', current_date)::date,   -- mês de competência
  due_date date,
  paid_at date,
  status text not null default 'previsto' check (status in ('previsto','pago','cancelado')),
  doc_number text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists m14_fin_entries_org_idx on public.m14_fin_entries(org_id, competence);
create unique index if not exists m14_fin_entries_charge_uq on public.m14_fin_entries(charge_id) where charge_id is not null;

-- cobrança marcada como paga gera (uma única vez) a receita no financeiro
create or replace function public.m14_charge_to_fin()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'paga' and (tg_op = 'INSERT' or old.status is distinct from 'paga') then
    insert into public.m14_fin_entries (org_id, user_id, kind, account_id, charge_id, description, amount, competence, due_date, paid_at, status)
    values (new.org_id, new.user_id, 'receita', new.account_id, new.id, left(new.description, 200),
            coalesce(new.paid_amount, new.amount), date_trunc('month', new.due_date)::date, new.due_date,
            coalesce(new.paid_at::date, current_date), 'pago')
    on conflict (charge_id) where charge_id is not null do update
      set amount = excluded.amount, paid_at = excluded.paid_at, status = 'pago';
  elsif tg_op = 'UPDATE' and old.status = 'paga' and new.status <> 'paga' then
    update public.m14_fin_entries set status = 'cancelado' where charge_id = new.id;
  end if;
  return null;
end; $$;
drop trigger if exists m14_charges_fin on public.m14_charges;
create trigger m14_charges_fin after insert or update of status, paid_amount, paid_at on public.m14_charges
  for each row execute function public.m14_charge_to_fin();

-- 5. FISCAL (registro das notas e recibos emitidos; a emissão em si é pelo provedor — ver docs)
create table if not exists public.m14_fiscal_docs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.m14_orgs(id) on delete cascade,
  user_id uuid default auth.uid() references auth.users(id) on delete set null,
  kind text not null check (kind in ('nfse','nfe','nfce','recibo')),
  status text not null default 'pendente' check (status in ('pendente','emitida','cancelada','erro')),
  account_id uuid references public.m14_accounts(id) on delete set null,
  charge_id uuid references public.m14_charges(id) on delete set null,
  number text,
  series text,
  issued_at timestamptz,
  amount numeric(14,2) check (amount is null or amount >= 0),
  provider text not null default 'manual',
  provider_id text,
  pdf_url text check (pdf_url is null or pdf_url = '' or pdf_url ~* '^https://'),
  xml_url text check (xml_url is null or xml_url = '' or xml_url ~* '^https://'),
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists m14_fiscal_docs_org_idx on public.m14_fiscal_docs(org_id, issued_at);

-- 6. MENSAGENS (registro de envios pela API oficial do WhatsApp; só o servidor grava status)
create table if not exists public.m14_messages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.m14_orgs(id) on delete cascade,
  user_id uuid default auth.uid() references auth.users(id) on delete set null,
  account_id uuid references public.m14_accounts(id) on delete set null,
  charge_id uuid references public.m14_charges(id) on delete set null,
  channel text not null default 'whatsapp' check (channel in ('whatsapp','email','sms')),
  direction text not null default 'out' check (direction in ('out','in')),
  template text,
  body text,
  status text not null default 'fila' check (status in ('fila','enviada','entregue','lida','falhou')),
  provider_id text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists m14_messages_org_idx on public.m14_messages(org_id, created_at);
create unique index if not exists m14_messages_provider_uq on public.m14_messages(provider_id) where provider_id is not null;

-- 7. GATILHOS (updated_at + empresa) E RLS EM TODAS AS NOVAS TABELAS
do $$
declare t text;
begin
  foreach t in array array['m14_students','m14_services','m14_appointments','m14_availability','m14_products',
                           'm14_orders','m14_order_items','m14_fin_categories','m14_fin_entries','m14_fiscal_docs','m14_messages'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_org', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.m14_fill_org()', t || '_org', t);
    if t <> 'm14_order_items' then
      execute format('drop trigger if exists %I on public.%I', t || '_updated', t);
      execute format('create trigger %I before update on public.%I for each row execute function public.m14_set_updated_at()', t || '_updated', t);
    end if;
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('drop policy if exists %I on public.%I', 'm14 org read', t);
    execute format('drop policy if exists %I on public.%I', 'm14 org insert', t);
    execute format('drop policy if exists %I on public.%I', 'm14 org update', t);
    execute format('drop policy if exists %I on public.%I', 'm14 org delete', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.m14_is_member(org_id)))', 'm14 org read', t);
    if t = 'm14_messages' then
      -- mensagens: a equipe só lê; quem grava é a Edge Function (service role)
      execute format('revoke insert, update, delete on public.%I from authenticated', t);
      execute format('grant select on public.%I to authenticated', t);
      continue;
    end if;
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select public.m14_is_member(org_id)))', 'm14 org insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select public.m14_is_member(org_id))) with check ((select public.m14_is_member(org_id)))', 'm14 org update', t);
    if t in ('m14_fin_entries','m14_fin_categories','m14_fiscal_docs') then
      -- financeiro e fiscal: só dono/admin exclui
      execute format('create policy %I on public.%I for delete to authenticated using ((select public.m14_is_admin(org_id)))', 'm14 org delete', t);
    else
      execute format('create policy %I on public.%I for delete to authenticated using ((select public.m14_is_member(org_id)))', 'm14 org delete', t);
    end if;
  end loop;
end $$;

-- 8. MODELOS POR NICHO (catálogo global, só leitura; preenchido pelo seed.sql)
create table if not exists public.m14_niche_templates (
  niche text not null,
  kind text not null check (kind in ('servico','produto','categoria_receita','categoria_despesa')),
  name text not null,
  data jsonb not null default '{}'::jsonb,   -- ex.: {"duration_min":90,"bookable":true,"product_kind":"infoproduto"}
  primary key (niche, kind, name)
);
alter table public.m14_niche_templates enable row level security;
drop policy if exists "m14 templates read" on public.m14_niche_templates;
create policy "m14 templates read" on public.m14_niche_templates for select to authenticated using (true);
revoke all on public.m14_niche_templates from anon, authenticated;
grant select on public.m14_niche_templates to authenticated;

-- Aplica o modelo do nicho a uma empresa (serviços, produtos e categorias). Preços ficam em branco:
-- cada empresa define os seus. Rode no SQL Editor: select m14_admin_seed_org('redilar', 'reparos');
create or replace function public.m14_admin_seed_org(p_org_slug text, p_niche text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_org uuid; n_serv int := 0; n_prod int := 0; n_cat int := 0;
begin
  select id into v_org from public.m14_orgs where slug = lower(btrim(p_org_slug));
  if v_org is null then raise exception 'Empresa % não encontrada', p_org_slug; end if;

  insert into public.m14_services (org_id, user_id, niche, name, duration_min, bookable)
  select v_org, null, t.niche, t.name, coalesce((t.data->>'duration_min')::int, 60), coalesce((t.data->>'bookable')::boolean, false)
    from public.m14_niche_templates t
   where t.niche = p_niche and t.kind = 'servico'
     and not exists (select 1 from public.m14_services s where s.org_id = v_org and lower(s.name) = lower(t.name));
  get diagnostics n_serv = row_count;

  insert into public.m14_products (org_id, user_id, niche, kind, name)
  select v_org, null, t.niche, coalesce(t.data->>'product_kind', 'produto'), t.name
    from public.m14_niche_templates t
   where t.niche = p_niche and t.kind = 'produto'
     and not exists (select 1 from public.m14_products p where p.org_id = v_org and lower(p.name) = lower(t.name));
  get diagnostics n_prod = row_count;

  insert into public.m14_fin_categories (org_id, user_id, kind, name)
  select v_org, null, case t.kind when 'categoria_receita' then 'receita' else 'despesa' end, t.name
    from public.m14_niche_templates t
   where t.niche in (p_niche, '_todos') and t.kind in ('categoria_receita','categoria_despesa')
  on conflict do nothing;
  get diagnostics n_cat = row_count;

  return jsonb_build_object('servicos', n_serv, 'produtos', n_prod, 'categorias', n_cat);
end; $$;
revoke all on function public.m14_admin_seed_org(text, text) from public, anon, authenticated;
revoke all on function public.m14_order_total(), public.m14_charge_to_fin() from public, anon, authenticated;

notify pgrst, 'reload schema';

-- >>>>> supabase/migrations/20261214000500_auditoria.sql
-- =============================================================================
-- M14 Plataforma — Migração 05: AUDITORIA (quem mudou o quê, quando).
-- Registra criação, alteração e exclusão nas tabelas sensíveis. Só dono/admin da empresa lê.
-- Ninguém altera ou apaga o log pelo app. Rode depois da 04. Idempotente.
-- =============================================================================

create table if not exists public.m14_audit_log (
  id bigint generated always as identity primary key,
  org_id uuid,                      -- sem FK de propósito: o log sobrevive à exclusão da empresa
  user_id uuid,                     -- quem fez (null = sistema / webhook / SQL Editor)
  table_name text not null,
  row_id text,
  action text not null check (action in ('INSERT','UPDATE','DELETE')),
  changed jsonb,                    -- UPDATE: só os campos que mudaram {campo: [antes, depois]}
  snapshot jsonb,                   -- INSERT: linha nova · DELETE: linha apagada
  at timestamptz not null default now()
);
create index if not exists m14_audit_org_at_idx on public.m14_audit_log(org_id, at desc);

create or replace function public.m14_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  o jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  n jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  d jsonb;
  v_org uuid;
begin
  v_org := coalesce((n->>'org_id')::uuid, (o->>'org_id')::uuid);
  if tg_table_name = 'm14_orgs' then v_org := coalesce((n->>'id')::uuid, (o->>'id')::uuid); end if;
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(k, jsonb_build_array(o->k, n->k)) into d
      from jsonb_object_keys(n) k
     where k not in ('updated_at') and (o->k) is distinct from (n->k);
    if d is null then return null; end if;   -- nada mudou de verdade
  end if;
  insert into public.m14_audit_log (org_id, user_id, table_name, row_id, action, changed, snapshot)
  values (v_org,
          (select auth.uid()), tg_table_name,
          coalesce(n->>'id', o->>'id', n->>'user_id', o->>'user_id'), tg_op, d,
          case when tg_op = 'INSERT' then n when tg_op = 'DELETE' then o end);
  return null;
end; $$;
revoke all on function public.m14_audit() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['m14_orgs','m14_members','m14_accounts','m14_charges','m14_students','m14_appointments',
                           'm14_orders','m14_fin_entries','m14_fiscal_docs','m14_campaigns','m14_products'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_audit', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.m14_audit()', t || '_audit', t);
  end loop;
end $$;

alter table public.m14_audit_log enable row level security;
drop policy if exists "m14 audit admin read" on public.m14_audit_log;
create policy "m14 audit admin read" on public.m14_audit_log for select to authenticated
  using (org_id is not null and (select public.m14_is_admin(org_id)));
revoke all on public.m14_audit_log from anon, authenticated;
grant select on public.m14_audit_log to authenticated;

notify pgrst, 'reload schema';

-- >>>>> supabase/migrations/20261214000600_agenda_publica.sql
-- M14 Plataforma — migração 06: agenda pública (cliente agenda sozinho), aluno na cobrança,
-- e cobrança paga → financeiro/fiscal/pedido com o MESMO id usado pelo app (evita duplicar).
-- Idempotente: pode rodar de novo sem estragar nada.

-- 1. Fuso da empresa (os horários livres são calculados no fuso dela)
alter table public.m14_orgs add column if not exists timezone text not null default 'America/Sao_Paulo';

-- 2. Mensalidade ligada ao aluno (Escola)
alter table public.m14_charges add column if not exists student_id uuid references public.m14_students(id) on delete set null;
create index if not exists m14_charges_student_idx on public.m14_charges(student_id) where student_id is not null;

-- 3. Links públicos de agendamento (um por nicho/empresa; o token vai no link)
create table if not exists public.m14_booking_links (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.m14_orgs(id) on delete cascade,
  user_id uuid default auth.uid() references auth.users(id) on delete set null,
  niche text,
  token text not null unique check (length(token) between 24 and 80),
  title text check (title is null or length(title) <= 120),
  active boolean not null default true,
  min_notice_h integer not null default 2 check (min_notice_h between 0 and 720),
  days_ahead integer not null default 21 check (days_ahead between 1 and 90),
  page jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists m14_booking_links_org_idx on public.m14_booking_links(org_id);

drop trigger if exists m14_booking_links_org on public.m14_booking_links;
create trigger m14_booking_links_org before insert or update on public.m14_booking_links for each row execute function public.m14_fill_org();
drop trigger if exists m14_booking_links_updated on public.m14_booking_links;
create trigger m14_booking_links_updated before update on public.m14_booking_links for each row execute function public.m14_set_updated_at();
alter table public.m14_booking_links enable row level security;
revoke all on public.m14_booking_links from anon;
grant select, insert, update, delete on public.m14_booking_links to authenticated;
drop policy if exists "m14 org read" on public.m14_booking_links;
drop policy if exists "m14 org insert" on public.m14_booking_links;
drop policy if exists "m14 org update" on public.m14_booking_links;
drop policy if exists "m14 org delete" on public.m14_booking_links;
create policy "m14 org read" on public.m14_booking_links for select to authenticated using ((select public.m14_is_member(org_id)));
create policy "m14 org insert" on public.m14_booking_links for insert to authenticated with check ((select public.m14_is_member(org_id)));
create policy "m14 org update" on public.m14_booking_links for update to authenticated using ((select public.m14_is_member(org_id))) with check ((select public.m14_is_member(org_id)));
create policy "m14 org delete" on public.m14_booking_links for delete to authenticated using ((select public.m14_is_admin(org_id)));

-- 4. Cobrança paga → lançamento de receita (id = id da cobrança), pedido pago, nota registrada
create or replace function public.m14_charge_to_fin()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'paga' then
    insert into public.m14_fin_entries (id, org_id, user_id, kind, account_id, charge_id, description, amount, competence, due_date, paid_at, status)
    values (new.id, new.org_id, new.user_id, 'receita', new.account_id, new.id, left(new.description, 200),
            coalesce(new.paid_amount, new.amount), date_trunc('month', new.due_date)::date, new.due_date,
            coalesce(new.paid_at::date, current_date), 'pago')
    on conflict (id) do update
      set amount = excluded.amount, paid_at = excluded.paid_at, status = 'pago';
    update public.m14_orders set status = 'pago' where charge_id = new.id and status = 'aberto';
  elsif tg_op = 'UPDATE' and old.status = 'paga' then
    update public.m14_fin_entries set status = 'cancelado' where charge_id = new.id;
    update public.m14_orders set status = 'aberto' where charge_id = new.id and status = 'pago';
  end if;
  if coalesce(new.nfse_number, '') <> '' and (tg_op = 'INSERT' or old.nfse_number is distinct from new.nfse_number) then
    insert into public.m14_fiscal_docs (id, org_id, user_id, kind, status, account_id, charge_id, number, issued_at, amount, provider)
    values (new.id, new.org_id, new.user_id, 'nfse', 'emitida', new.account_id, new.id, left(new.nfse_number, 60), now(),
            coalesce(new.paid_amount, new.amount), 'manual')
    on conflict (id) do update set number = excluded.number, status = 'emitida';
  end if;
  return null;
end; $$;
drop trigger if exists m14_charges_fin on public.m14_charges;
create trigger m14_charges_fin after insert or update of status, paid_amount, paid_at, nfse_number on public.m14_charges
  for each row execute function public.m14_charge_to_fin();
revoke all on function public.m14_charge_to_fin() from public, anon, authenticated;

-- 5. FUNÇÕES PÚBLICAS DO AGENDAMENTO (anon). Só devolvem o mínimo: nome da empresa, serviços
--    marcados como "aceita agendamento" e horários livres (nunca nomes de outros clientes).

-- link ativo + empresa ativa (uso interno)
create or replace function public.m14_booking_link(p_token text)
returns public.m14_booking_links language sql stable security definer set search_path = '' as $$
  select l.* from public.m14_booking_links l join public.m14_orgs o on o.id = l.org_id
   where p_token is not null and length(p_token) between 24 and 80 and l.token = p_token and l.active and o.active
   limit 1;
$$;
revoke all on function public.m14_booking_link(text) from public, anon, authenticated;

create or replace function public.m14_public_booking_info(p_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare l public.m14_booking_links; v_org text;
begin
  l := public.m14_booking_link(p_token);
  if l.id is null then raise exception 'link invalido' using errcode = '22023'; end if;
  select coalesce(nullif(l.page->>'org', ''), o.name) into v_org from public.m14_orgs o where o.id = l.org_id;
  return jsonb_build_object(
    'org', left(v_org, 60), 'title', l.title, 'days_ahead', l.days_ahead, 'min_notice_h', l.min_notice_h,
    'services', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'description', left(coalesce(s.description, ''), 140),
                                                             'duration_min', s.duration_min, 'price', s.price) order by s.name)
                            from public.m14_services s
                           where s.org_id = l.org_id and s.active and s.bookable and (s.niche is null or l.niche is null or s.niche = l.niche)), '[]'::jsonb));
end; $$;

-- horários livres ("HH:MI") de um serviço num dia, no fuso da empresa
create or replace function public.m14_public_slots(p_token text, p_service uuid, p_day date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  l public.m14_booking_links; s public.m14_services; v_tz text; v_now_local timestamp; v_earliest timestamptz;
  r record; t int; v_start timestamptz; v_end timestamptz; out text[] := '{}';
begin
  l := public.m14_booking_link(p_token);
  if l.id is null then raise exception 'link invalido' using errcode = '22023'; end if;
  select * into s from public.m14_services where id = p_service and org_id = l.org_id and active and bookable;
  if not found then raise exception 'servico invalido' using errcode = '22023'; end if;
  select timezone into v_tz from public.m14_orgs where id = l.org_id;
  v_tz := coalesce(nullif(v_tz, ''), 'America/Sao_Paulo');
  v_now_local := now() at time zone v_tz;
  if p_day is null or p_day < v_now_local::date or p_day > v_now_local::date + l.days_ahead then return '[]'::jsonb; end if;
  v_earliest := now() + make_interval(hours => l.min_notice_h);
  for r in select a.start_time, a.end_time, a.slot_min from public.m14_availability a
            where a.org_id = l.org_id and a.active and a.weekday = extract(dow from p_day)::int loop
    t := extract(epoch from r.start_time)::int / 60;
    while t + s.duration_min <= extract(epoch from r.end_time)::int / 60 loop
      v_start := (p_day + make_interval(mins => t)) at time zone v_tz;
      v_end := v_start + make_interval(mins => s.duration_min);
      if v_start >= v_earliest and not exists (
           select 1 from public.m14_appointments x
            where x.org_id = l.org_id and x.status not in ('cancelado','nao_compareceu')
              and x.starts_at < v_end and x.ends_at > v_start) then
        out := array_append(out, to_char(make_time(t / 60, t % 60, 0), 'HH24:MI'));
      end if;
      t := t + greatest(15, r.slot_min);
    end loop;
  end loop;
  return coalesce((select jsonb_agg(x order by x) from (select distinct unnest(out) as x) u), '[]'::jsonb);
end; $$;

-- cria o pedido de agendamento (status "pendente": a empresa confirma pelo WhatsApp)
create or replace function public.m14_public_book(p_token text, p_service uuid, p_start timestamptz, p_lead jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  l public.m14_booking_links; s public.m14_services; v_tz text; v_local timestamp; v_end timestamptz;
  v_name text := btrim(coalesce(p_lead->>'name', ''));
  v_phone text := left(btrim(coalesce(p_lead->>'phone', '')), 20);
  v_digits text := regexp_replace(coalesce(p_lead->>'phone', ''), '\D', '', 'g');
  v_email text := lower(left(btrim(coalesce(p_lead->>'email', '')), 160));
  v_addr text := left(btrim(coalesce(p_lead->>'address', '')), 200);
  v_notes text := left(btrim(coalesce(p_lead->>'notes', '')), 500);
  v_optin boolean := coalesce((p_lead->>'whatsapp_optin')::boolean, false);
  v_acc uuid; v_appt uuid; v_owner uuid;
begin
  l := public.m14_booking_link(p_token);
  if l.id is null then raise exception 'link invalido' using errcode = '22023'; end if;
  if coalesce((p_lead->>'consent')::boolean, false) is not true then raise exception 'consentimento obrigatorio' using errcode = '22023'; end if;
  if length(v_name) < 2 or length(v_name) > 120 then raise exception 'nome invalido' using errcode = '22023'; end if;
  if length(v_digits) < 10 or length(v_digits) > 13 then raise exception 'telefone invalido' using errcode = '22023'; end if;
  if v_email <> '' and v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then v_email := ''; end if;
  select * into s from public.m14_services where id = p_service and org_id = l.org_id and active and bookable;
  if not found then raise exception 'servico invalido' using errcode = '22023'; end if;

  -- uma reserva por vez por empresa (evita dois clientes no mesmo horário)
  perform pg_advisory_xact_lock(hashtextextended('m14_book:' || l.org_id::text, 0));

  -- limite: 30 pedidos públicos em 10 minutos por empresa; 3 pendentes por telefone
  if (select count(*) from public.m14_appointments x where x.org_id = l.org_id and x.source = 'autoagendamento'
        and x.created_at > now() - interval '10 minutes') >= 30 then
    raise exception 'muitos pedidos, tente mais tarde' using errcode = '54000';
  end if;

  -- o horário precisa ser um dos horários livres calculados pelo servidor
  select timezone into v_tz from public.m14_orgs where id = l.org_id;
  v_tz := coalesce(nullif(v_tz, ''), 'America/Sao_Paulo');
  v_local := p_start at time zone v_tz;
  if p_start is null or not (public.m14_public_slots(p_token, p_service, v_local::date) ? to_char(v_local, 'HH24:MI'))
     or date_trunc('minute', v_local) <> v_local then
    raise exception 'horario ocupado ou fora da agenda' using errcode = 'P0001';
  end if;
  v_end := p_start + make_interval(mins => s.duration_min);

  -- cliente: reaproveita pelo telefone (mesma empresa e nicho), senão cria com o consentimento
  select a.id into v_acc from public.m14_accounts a
   where a.org_id = l.org_id and (l.niche is null or a.niche = l.niche)
     and right(regexp_replace(coalesce(a.phone, ''), '\D', '', 'g'), 9) = right(v_digits, 9)
   order by a.created_at limit 1;
  if v_acc is not null and (select count(*) from public.m14_appointments x where x.account_id = v_acc and x.status = 'pendente') >= 3 then
    raise exception 'muitos pedidos pendentes para este telefone' using errcode = '54000';
  end if;
  v_owner := coalesce(l.user_id, (select m.user_id from public.m14_members m where m.org_id = l.org_id and m.role = 'owner' order by m.created_at limit 1));
  if v_acc is null then
    insert into public.m14_accounts (org_id, user_id, niche, name, phone, email, address, stage, source, consent_lgpd, consent_at, consent_source,
                                     whatsapp_optin, whatsapp_optin_at, whatsapp_optin_source)
    values (l.org_id, v_owner, coalesce(l.niche, s.niche, 'personalizado'), v_name, v_phone, nullif(v_email, ''), nullif(v_addr, ''), 1,
            'Autoagendamento', true, now(), 'Página de agendamento', v_optin, case when v_optin then now() end,
            case when v_optin then 'Página de agendamento' end)
    returning id into v_acc;
  elsif v_optin then
    update public.m14_accounts set whatsapp_optin = true, whatsapp_optin_at = now(), whatsapp_optin_source = 'Página de agendamento'
     where id = v_acc and not whatsapp_optin;
  end if;

  insert into public.m14_appointments (org_id, user_id, account_id, service_id, starts_at, ends_at, status, source, address, price, notes)
  values (l.org_id, v_owner, v_acc, s.id, p_start, v_end, 'pendente', 'autoagendamento', nullif(v_addr, ''), s.price, nullif(v_notes, ''))
  returning id into v_appt;

  insert into public.m14_activities (org_id, user_id, account_id, niche, kind, title, due_date, notes)
  values (l.org_id, v_owner, v_acc, coalesce(l.niche, s.niche, 'personalizado'), 'task',
          left('Confirmar agendamento: ' || s.name || ' em ' || to_char(v_local, 'DD/MM HH24:MI'), 200), current_date, nullif(v_notes, ''));

  return jsonb_build_object('status', 'ok', 'id', v_appt);
end; $$;

revoke all on function public.m14_public_booking_info(text) from public;
revoke all on function public.m14_public_slots(text, uuid, date) from public;
revoke all on function public.m14_public_book(text, uuid, timestamptz, jsonb) from public;
grant execute on function public.m14_public_booking_info(text) to anon, authenticated;
grant execute on function public.m14_public_slots(text, uuid, date) to anon, authenticated;
grant execute on function public.m14_public_book(text, uuid, timestamptz, jsonb) to anon, authenticated;

notify pgrst, 'reload schema';

-- >>>>> supabase/migrations/20261214000700_equipe_presenca_hub.sql
-- M14 Plataforma — migração 07: equipe (funcionários), papel "professor", turmas, presença (Escola)
-- e Hub de controle do dono da plataforma (Michel). Idempotente.

-- 1. PAPEL "professor": vê só as próprias turmas, alunos delas e lança presença.
--    Não vê clientes/famílias, cobranças, financeiro nem campanhas.
alter table public.m14_members drop constraint if exists m14_members_role_check;
alter table public.m14_members add constraint m14_members_role_check check (role in ('owner','admin','member','professor'));

-- "membro completo" (dono, admin, membro): o que já existia. Professor fica de fora de propósito.
create or replace function public.m14_is_member(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.m14_members m join public.m14_orgs o on o.id = m.org_id
     where m.org_id = p_org and m.user_id = (select auth.uid()) and o.active and m.role in ('owner','admin','member'));
$$;
-- qualquer pessoa da empresa, inclusive professor
create or replace function public.m14_in_org(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.m14_members m join public.m14_orgs o on o.id = m.org_id
     where m.org_id = p_org and m.user_id = (select auth.uid()) and o.active);
$$;
revoke all on function public.m14_in_org(uuid) from public, anon;
grant execute on function public.m14_in_org(uuid) to authenticated;

-- cada pessoa lê o próprio vínculo e a própria empresa (o app precisa saber o papel)
drop policy if exists "m14 members read own" on public.m14_members;
create policy "m14 members read own" on public.m14_members for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "m14 orgs read own" on public.m14_orgs;
create policy "m14 orgs read own" on public.m14_orgs for select to authenticated using ((select public.m14_in_org(id)));

create or replace function public.m14_admin_add_member(p_org_slug text, p_email text, p_role text default 'member')
returns void language plpgsql security definer set search_path = '' as $$
declare v_user uuid; v_org uuid;
begin
  if p_role not in ('owner','admin','member','professor') then raise exception 'Papel inválido: %', p_role; end if;
  select id into v_org from public.m14_orgs where slug = lower(btrim(p_org_slug));
  if v_org is null then raise exception 'Empresa % não encontrada', p_org_slug; end if;
  select id into v_user from auth.users where lower(email) = lower(btrim(p_email));
  if v_user is null then raise exception 'Usuário % não encontrado', p_email; end if;
  insert into public.m14_members (org_id, user_id, role) values (v_org, v_user, p_role)
  on conflict (org_id, user_id) do update set role = excluded.role;
end; $$;
revoke all on function public.m14_admin_add_member(text, text, text) from public, anon, authenticated;

-- 2. EQUIPE (funcionários). Sem salário nesta fase: folha fica com o contador.
create table if not exists public.m14_staff (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.m14_orgs(id) on delete cascade,
  user_id uuid default auth.uid() references auth.users(id) on delete set null,
  login_user_id uuid references auth.users(id) on delete set null,   -- login dessa pessoa no M14 (opcional)
  name text not null check (length(name) between 2 and 120),
  job text not null default 'outro' check (job in ('professor','coordenacao','secretaria','administrativo','tecnico','atendimento','servicos_gerais','outro')),
  email text,
  phone text,
  contract text check (contract is null or contract in ('clt','pj','estagio','horista','autonomo','voluntario')),
  weekly_hours numeric(5,1) check (weekly_hours is null or weekly_hours between 0 and 80),
  hired_at date,
  left_at date,
  active boolean not null default true,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists m14_staff_org_idx on public.m14_staff(org_id, active);
create unique index if not exists m14_staff_login_uq on public.m14_staff(org_id, login_user_id) where login_user_id is not null;

-- 3. TURMAS
create table if not exists public.m14_classes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.m14_orgs(id) on delete cascade,
  user_id uuid default auth.uid() references auth.users(id) on delete set null,
  name text not null check (length(name) between 1 and 80),
  grade text,
  shift text check (shift is null or shift in ('manha','tarde','integral','noite')),
  school_year integer check (school_year is null or school_year between 2000 and 2100),
  teacher_id uuid references public.m14_staff(id) on delete set null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists m14_classes_org_idx on public.m14_classes(org_id, active);

alter table public.m14_students add column if not exists class_id uuid references public.m14_classes(id) on delete set null;
alter table public.m14_students add column if not exists guardian_consent_at timestamptz;     -- LGPD art. 14, §1º
alter table public.m14_students add column if not exists guardian_consent_by text;
create index if not exists m14_students_class_idx on public.m14_students(class_id);

-- 4. PRESENÇA (uma marcação por aluno, turma e dia)
create table if not exists public.m14_attendance (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.m14_orgs(id) on delete cascade,
  user_id uuid default auth.uid() references auth.users(id) on delete set null,
  class_id uuid not null references public.m14_classes(id) on delete cascade,
  student_id uuid not null references public.m14_students(id) on delete cascade,
  staff_id uuid references public.m14_staff(id) on delete set null,   -- quem lançou
  day date not null,
  status text not null check (status in ('presente','falta','justificada','atraso')),
  note text check (note is null or length(note) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (class_id, student_id, day)
);
create index if not exists m14_attendance_org_day_idx on public.m14_attendance(org_id, day);
create index if not exists m14_attendance_student_idx on public.m14_attendance(student_id, day);

-- professor da turma? (pelo login ligado ao cadastro da equipe)
create or replace function public.m14_teaches(p_class uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.m14_classes c
      join public.m14_staff s on s.id = c.teacher_id and s.active
      join public.m14_members m on m.org_id = c.org_id and m.user_id = s.login_user_id
      join public.m14_orgs o on o.id = c.org_id and o.active
     where c.id = p_class and s.login_user_id = (select auth.uid()));
$$;
revoke all on function public.m14_teaches(uuid) from public, anon;
grant execute on function public.m14_teaches(uuid) to authenticated;

-- 5. GATILHO DE EMPRESA: agora também confere turma e funcionário ligados
create or replace function public.m14_fill_org()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  j jsonb := to_jsonb(new);
  v_org uuid;
  r record;
begin
  if tg_op = 'UPDATE' then
    new.org_id := old.org_id;
  end if;
  if new.org_id is null and coalesce(j->>'account_id', '') <> '' then
    select a.org_id into new.org_id from public.m14_accounts a where a.id = (j->>'account_id')::uuid;
  end if;
  if new.org_id is null and coalesce(j->>'order_id', '') <> '' then
    execute 'select org_id from public.m14_orders where id = $1' into new.org_id using (j->>'order_id')::uuid;
  end if;
  if new.org_id is null and coalesce(j->>'class_id', '') <> '' and tg_table_name <> 'm14_students' then
    execute 'select org_id from public.m14_classes where id = $1' into new.org_id using (j->>'class_id')::uuid;
  end if;
  if new.org_id is null and tg_table_name = 'm14_accounts' and coalesce(j#>>'{custom,_campaign}', '') ~ '^[0-9a-f-]{36}$' then
    select c.org_id into new.org_id from public.m14_campaigns c where c.id = (j#>>'{custom,_campaign}')::uuid;
  end if;
  if new.org_id is null then
    new.org_id := public.m14_default_org(coalesce((select auth.uid()), (j->>'user_id')::uuid));
  end if;
  if new.org_id is null then
    raise exception 'Usuário sem empresa no M14. Peça ao administrador para incluir seu e-mail.' using errcode = '42501';
  end if;
  for r in
    select * from (values ('account_id','m14_accounts'), ('service_id','m14_services'), ('product_id','m14_products'),
                          ('order_id','m14_orders'), ('charge_id','m14_charges'), ('category_id','m14_fin_categories'),
                          ('student_id','m14_students'), ('class_id','m14_classes'), ('staff_id','m14_staff'),
                          ('teacher_id','m14_staff')) as m(k, t)
  loop
    if coalesce(j->>r.k, '') <> '' then
      v_org := null;
      execute format('select org_id from public.%I where id = $1', r.t) into v_org using (j->>r.k)::uuid;
      if v_org is distinct from new.org_id then
        raise exception 'Registro ligado (%) não pertence a esta empresa.', r.k using errcode = '42501';
      end if;
    end if;
  end loop;
  return new;
end; $$;
revoke all on function public.m14_fill_org() from public, anon, authenticated;

-- 6. GATILHOS + RLS das tabelas novas
do $$
declare t text;
begin
  foreach t in array array['m14_staff','m14_classes','m14_attendance'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_org', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.m14_fill_org()', t || '_org', t);
    execute format('drop trigger if exists %I on public.%I', t || '_updated', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.m14_set_updated_at()', t || '_updated', t);
    execute format('drop trigger if exists %I on public.%I', t || '_audit', t);
    if t <> 'm14_attendance' then   -- presença é volumosa: fica fora da auditoria (tem user_id/staff_id e datas)
      execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.m14_audit()', t || '_audit', t);
    end if;
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', 'm14 org read', t);
    execute format('drop policy if exists %I on public.%I', 'm14 org insert', t);
    execute format('drop policy if exists %I on public.%I', 'm14 org update', t);
    execute format('drop policy if exists %I on public.%I', 'm14 org delete', t);
    execute format('drop policy if exists %I on public.%I', 'm14 teacher read', t);
    execute format('drop policy if exists %I on public.%I', 'm14 teacher insert', t);
    execute format('drop policy if exists %I on public.%I', 'm14 teacher update', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.m14_is_member(org_id)))', 'm14 org read', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select public.m14_is_member(org_id)))', 'm14 org insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select public.m14_is_member(org_id))) with check ((select public.m14_is_member(org_id)))', 'm14 org update', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select public.m14_is_admin(org_id)))', 'm14 org delete', t);
  end loop;
end $$;

-- professor: lê o próprio cadastro, as próprias turmas, os alunos delas e a presença delas; lança presença nelas
create policy "m14 teacher read" on public.m14_staff for select to authenticated
  using (login_user_id = (select auth.uid()) and (select public.m14_in_org(org_id)));
create policy "m14 teacher read" on public.m14_classes for select to authenticated
  using ((select public.m14_teaches(id)));
create policy "m14 teacher read" on public.m14_attendance for select to authenticated
  using ((select public.m14_teaches(class_id)));
create policy "m14 teacher insert" on public.m14_attendance for insert to authenticated
  with check ((select public.m14_teaches(class_id)) and day <= current_date + 1);
create policy "m14 teacher update" on public.m14_attendance for update to authenticated
  using ((select public.m14_teaches(class_id))) with check ((select public.m14_teaches(class_id)));
drop policy if exists "m14 teacher read" on public.m14_students;
create policy "m14 teacher read" on public.m14_students for select to authenticated
  using (class_id is not null and (select public.m14_teaches(class_id)));

-- a chamada só aceita aluno que está (hoje) nessa turma; o histórico fica mesmo se ele mudar de turma depois
create or replace function public.m14_attendance_check()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.student_id is distinct from old.student_id or new.class_id is distinct from old.class_id then
    if not exists (select 1 from public.m14_students s where s.id = new.student_id and s.class_id = new.class_id) then
      raise exception 'Aluno não pertence a esta turma.' using errcode = '42501';
    end if;
  end if;
  return new;
end; $$;
revoke all on function public.m14_attendance_check() from public, anon, authenticated;
drop trigger if exists m14_attendance_check on public.m14_attendance;
create trigger m14_attendance_check before insert or update on public.m14_attendance for each row execute function public.m14_attendance_check();

-- 7. HUB DO DONO DA PLATAFORMA (Michel): visão de todas as empresas. Só quem está em m14_platform_admins.
create table if not exists public.m14_platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.m14_platform_admins enable row level security;
revoke all on public.m14_platform_admins from anon, authenticated;

alter table public.m14_orgs add column if not exists monthly_fee numeric(12,2) check (monthly_fee is null or monthly_fee >= 0);   -- quanto a empresa paga ao M14
alter table public.m14_orgs add column if not exists contract_start date;

create or replace function public.m14_is_platform_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.m14_platform_admins p where p.user_id = (select auth.uid()));
$$;
revoke all on function public.m14_is_platform_admin() from public, anon;
grant execute on function public.m14_is_platform_admin() to authenticated;

-- Um resumo por empresa. Só números agregados: nenhum nome, telefone ou dado de cliente final.
create or replace function public.m14_platform_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.m14_is_platform_admin() then
    raise exception 'acesso restrito ao administrador da plataforma' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(row_to_json(x) order by x.name) from (
      select o.id, o.name, o.slug, o.plan, o.active, o.monthly_fee, o.contract_start, o.created_at,
        (select count(*) from public.m14_members m where m.org_id = o.id) as users,
        (select count(*) from public.m14_accounts a where a.org_id = o.id) as accounts,
        (select count(*) from public.m14_accounts a where a.org_id = o.id and a.created_at > now() - interval '30 days') as leads_30d,
        (select count(*) from public.m14_accounts a where a.org_id = o.id and a.stage = 6 and a.won_at > now() - interval '30 days') as won_30d,
        (select coalesce(sum(coalesce(c.paid_amount, c.amount)), 0) from public.m14_charges c where c.org_id = o.id and c.status = 'paga' and c.paid_at > now() - interval '30 days') as paid_30d,
        (select coalesce(sum(c.amount), 0) from public.m14_charges c where c.org_id = o.id and c.status = 'aberta') as open_amount,
        (select coalesce(sum(c.amount), 0) from public.m14_charges c where c.org_id = o.id and c.status = 'aberta' and c.due_date < current_date) as overdue_amount,
        (select array_agg(distinct a.niche) from public.m14_accounts a where a.org_id = o.id) as niches,
        greatest((select max(a.updated_at) from public.m14_accounts a where a.org_id = o.id),
                 (select max(t.created_at) from public.m14_activities t where t.org_id = o.id),
                 (select max(c.updated_at) from public.m14_charges c where c.org_id = o.id),
                 (select max(p.updated_at) from public.m14_attendance p where p.org_id = o.id)) as last_activity
      from public.m14_orgs o) x), '[]'::jsonb);
end; $$;
revoke all on function public.m14_platform_overview() from public, anon;
grant execute on function public.m14_platform_overview() to authenticated;

-- Rode no SQL Editor: select m14_admin_add_platform_admin('seu@email.com');
create or replace function public.m14_admin_add_platform_admin(p_email text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_user uuid;
begin
  select id into v_user from auth.users where lower(email) = lower(btrim(p_email));
  if v_user is null then raise exception 'Usuário % não encontrado', p_email; end if;
  insert into public.m14_platform_admins (user_id) values (v_user) on conflict do nothing;
end; $$;
-- Rode no SQL Editor: select m14_admin_set_contract('redilar', 'piloto', 0, '2027-01-01');
create or replace function public.m14_admin_set_contract(p_org_slug text, p_plan text, p_fee numeric, p_start date default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.m14_orgs set plan = coalesce(nullif(btrim(p_plan), ''), plan), monthly_fee = p_fee, contract_start = coalesce(p_start, contract_start)
   where slug = lower(btrim(p_org_slug));
  if not found then raise exception 'Empresa % não encontrada', p_org_slug; end if;
end; $$;
revoke all on function public.m14_admin_add_platform_admin(text), public.m14_admin_set_contract(text, text, numeric, date) from public, anon, authenticated;

-- Rode no SQL Editor: select m14_admin_link_staff('escola-sol', 'ana@escola.com');
-- Liga o cadastro em Equipe (mesmo e-mail) ao login da pessoa. Se ela ainda não é membro, entra como professor.
create or replace function public.m14_admin_link_staff(p_org_slug text, p_email text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_user uuid; v_org uuid; v_n int;
begin
  select id into v_org from public.m14_orgs where slug = lower(btrim(p_org_slug));
  if v_org is null then raise exception 'Empresa % não encontrada', p_org_slug; end if;
  select id into v_user from auth.users where lower(email) = lower(btrim(p_email));
  if v_user is null then raise exception 'Usuário % não encontrado (a pessoa precisa criar o login antes)', p_email; end if;
  update public.m14_staff set login_user_id = v_user where org_id = v_org and lower(email) = lower(btrim(p_email));
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'Nenhum funcionário com o e-mail % na empresa %', p_email, p_org_slug; end if;
  insert into public.m14_members (org_id, user_id, role) values (v_org, v_user, 'professor') on conflict (org_id, user_id) do nothing;
end; $$;
revoke all on function public.m14_admin_link_staff(text, text) from public, anon, authenticated;

notify pgrst, 'reload schema';

-- >>>>> supabase/migrations/20261214000800_marca_convites_onboarding.sql
-- =============================================================================
-- M14 Plataforma — Migração 08: MARCA DO CLIENTE (white-label), CONVITES e ONBOARDING pelo Hub.
-- 1. m14_orgs.theme (cor da marca + logo pequeno) com validação no banco; quem muda: dono/admin da empresa
--    (m14_set_org_theme) ou o administrador da plataforma (m14_platform_update_org).
-- 2. m14_invites: dono/admin convida por e-mail com papel (admin, member, professor). A pessoa cria a conta
--    com o MESMO e-mail; ao entrar, o app chama m14_accept_invites() e ela vira membro. Sem chave de serviço.
-- 3. Hub: m14_platform_create_org (empresa + nicho + tema + convite do dono), m14_platform_update_org.
-- 4. m14_org_members(): dono/admin vê e-mail e papel da equipe; m14_set_member_role / m14_remove_member.
-- Rode depois da 07. Idempotente.
-- =============================================================================

-- 1. MARCA ---------------------------------------------------------------------
alter table public.m14_orgs add column if not exists theme jsonb not null default '{}'::jsonb;

-- Valida o tema: só "color" (#rrggbb), "logo" (data:image png/jpeg/webp em base64, até ~150 KB) e "name" (nome exibido).
create or replace function public.m14_valid_theme(t jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select t is not null and jsonb_typeof(t) = 'object'
     and not exists (select 1 from jsonb_object_keys(t) k where k not in ('color','logo','name'))
     and (t->>'color' is null or t->>'color' ~ '^#[0-9a-fA-F]{6}$')
     and (t->>'logo' is null or t->>'logo' = '' or (t->>'logo' ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$' and length(t->>'logo') <= 200000))
     and (t->>'name' is null or length(t->>'name') <= 60);
$$;
do $$ begin
  alter table public.m14_orgs add constraint m14_orgs_theme_valid check (public.m14_valid_theme(theme));
exception when duplicate_object then null; end $$;

-- Dono ou admin muda a marca da própria empresa.
create or replace function public.m14_set_org_theme(p_theme jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_org uuid := public.m14_default_org((select auth.uid()));
begin
  if v_org is null or not public.m14_is_admin(v_org) then
    raise exception 'Só o dono ou um administrador da empresa muda a marca' using errcode = '42501';
  end if;
  if not public.m14_valid_theme(coalesce(p_theme, '{}'::jsonb)) then raise exception 'Tema inválido'; end if;
  update public.m14_orgs set theme = coalesce(p_theme, '{}'::jsonb), updated_at = now() where id = v_org;
end; $$;
revoke all on function public.m14_set_org_theme(jsonb) from public, anon;
grant execute on function public.m14_set_org_theme(jsonb) to authenticated;

-- 2. CONVITES --------------------------------------------------------------------
create table if not exists public.m14_invites (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.m14_orgs(id) on delete cascade,
  user_id uuid default auth.uid() references auth.users(id) on delete set null,   -- quem convidou
  email text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 200),
  role text not null default 'member' check (role in ('owner','admin','member','professor')),
  staff_id uuid references public.m14_staff(id) on delete set null,
  expires_at timestamptz not null default now() + interval '14 days',
  accepted_at timestamptz,
  accepted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists m14_invites_pending_uq on public.m14_invites(org_id, lower(email)) where accepted_at is null;
create index if not exists m14_invites_email_idx on public.m14_invites(lower(email)) where accepted_at is null;

drop trigger if exists m14_invites_fill_org on public.m14_invites;
create trigger m14_invites_fill_org before insert or update on public.m14_invites for each row execute function public.m14_fill_org();
drop trigger if exists m14_invites_audit on public.m14_invites;
create trigger m14_invites_audit after insert or update or delete on public.m14_invites for each row execute function public.m14_audit();

-- Pelo app ninguém cria convite de dono, nem marca convite como aceito.
create or replace function public.m14_invites_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    if new.role = 'owner' then raise exception 'Convite de dono só pelo Hub M14' using errcode = '42501'; end if;
    if tg_op = 'INSERT' and (new.accepted_at is not null or new.accepted_by is not null) then raise exception 'Convite novo não pode vir aceito'; end if;
    if tg_op = 'UPDATE' and (new.accepted_at is distinct from old.accepted_at or new.accepted_by is distinct from old.accepted_by) then
      raise exception 'Aceite só pela função m14_accept_invites'; end if;
  end if;
  new.email := lower(btrim(new.email));
  new.updated_at := now();
  return new;
end; $$;
drop trigger if exists m14_invites_guard on public.m14_invites;
create trigger m14_invites_guard before insert or update on public.m14_invites for each row execute function public.m14_invites_guard();

alter table public.m14_invites enable row level security;
drop policy if exists "m14 invites admin" on public.m14_invites;
create policy "m14 invites admin" on public.m14_invites for all to authenticated
  using ((select public.m14_is_admin(org_id))) with check ((select public.m14_is_admin(org_id)));
revoke all on public.m14_invites from anon, authenticated;
grant select, insert, update, delete on public.m14_invites to authenticated;

-- Ao entrar, o app chama esta função. Só vale para e-mail CONFIRMADO. Um login = uma empresa nesta fase:
-- se a pessoa já é membro de outra empresa, o convite fica pendente (status "outra_empresa").
create or replace function public.m14_accept_invites()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_email text; v_confirmed timestamptz; r record; v_ok int := 0; v_skip int := 0; v_cur uuid;
begin
  if v_uid is null then raise exception 'Entre primeiro' using errcode = '42501'; end if;
  select lower(email), email_confirmed_at into v_email, v_confirmed from auth.users where id = v_uid;
  if v_email is null or v_confirmed is null then return jsonb_build_object('accepted', 0, 'reason', 'email_nao_confirmado'); end if;
  for r in select * from public.m14_invites i
            where lower(i.email) = v_email and i.accepted_at is null and i.expires_at > now()
            order by i.created_at loop
    select m.org_id into v_cur from public.m14_members m where m.user_id = v_uid order by m.created_at limit 1;
    if v_cur is not null and v_cur <> r.org_id then v_skip := v_skip + 1; continue; end if;
    insert into public.m14_members (org_id, user_id, role) values (r.org_id, v_uid, r.role)
    on conflict (org_id, user_id) do nothing;                       -- já é membro: mantém o papel atual
    update public.m14_staff set login_user_id = v_uid
     where org_id = r.org_id and login_user_id is null
       and (id = r.staff_id or (r.staff_id is null and lower(email) = v_email));
    update public.m14_invites set accepted_at = now(), accepted_by = v_uid where id = r.id;
    v_ok := v_ok + 1;
  end loop;
  return jsonb_build_object('accepted', v_ok, 'other_org', v_skip);
end; $$;
revoke all on function public.m14_accept_invites() from public, anon;
grant execute on function public.m14_accept_invites() to authenticated;

-- 3. EQUIPE COM E-MAIL (só dono/admin) -------------------------------------------
drop function if exists public.m14_org_members();   -- a migração 11 amplia as colunas; o drop deixa rodar de novo sem erro
create or replace function public.m14_org_members()
returns table (user_id uuid, email text, role text, created_at timestamptz, last_sign_in_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare v_org uuid := public.m14_default_org((select auth.uid()));
begin
  if v_org is null or not public.m14_is_admin(v_org) then raise exception 'Só dono ou administrador' using errcode = '42501'; end if;
  return query select m.user_id, u.email::text, m.role, m.created_at, u.last_sign_in_at
    from public.m14_members m join auth.users u on u.id = m.user_id where m.org_id = v_org order by m.created_at;
end; $$;
revoke all on function public.m14_org_members() from public, anon;
grant execute on function public.m14_org_members() to authenticated;

-- Muda papel. Regras: ninguém mexe no próprio papel; só o dono promove a admin ou mexe em admin; dono não muda pelo app.
create or replace function public.m14_set_member_role(p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_org uuid := public.m14_default_org(v_uid); v_me text; v_old text;
begin
  if p_role not in ('admin','member','professor') then raise exception 'Papel inválido: %', p_role; end if;
  select role into v_me from public.m14_members where org_id = v_org and user_id = v_uid;
  if v_me not in ('owner','admin') then raise exception 'Só dono ou administrador' using errcode = '42501'; end if;
  if p_user = v_uid then raise exception 'Você não pode mudar o próprio papel' using errcode = '42501'; end if;
  select role into v_old from public.m14_members where org_id = v_org and user_id = p_user;
  if v_old is null then raise exception 'Pessoa não é da sua empresa'; end if;
  if v_old = 'owner' then raise exception 'O papel de dono só muda pelo Hub M14' using errcode = '42501'; end if;
  if (v_old = 'admin' or p_role = 'admin') and v_me <> 'owner' then raise exception 'Só o dono mexe em administradores' using errcode = '42501'; end if;
  update public.m14_members set role = p_role where org_id = v_org and user_id = p_user;
end; $$;

create or replace function public.m14_remove_member(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_org uuid := public.m14_default_org(v_uid); v_me text; v_old text;
begin
  select role into v_me from public.m14_members where org_id = v_org and user_id = v_uid;
  if v_me not in ('owner','admin') then raise exception 'Só dono ou administrador' using errcode = '42501'; end if;
  if p_user = v_uid then raise exception 'Você não pode remover a si mesmo' using errcode = '42501'; end if;
  select role into v_old from public.m14_members where org_id = v_org and user_id = p_user;
  if v_old is null then raise exception 'Pessoa não é da sua empresa'; end if;
  if v_old = 'owner' or (v_old = 'admin' and v_me <> 'owner') then raise exception 'Sem permissão para remover esta pessoa' using errcode = '42501'; end if;
  delete from public.m14_members where org_id = v_org and user_id = p_user;
  update public.m14_staff set login_user_id = null where org_id = v_org and login_user_id = p_user;
end; $$;
revoke all on function public.m14_set_member_role(uuid, text), public.m14_remove_member(uuid) from public, anon;
grant execute on function public.m14_set_member_role(uuid, text), public.m14_remove_member(uuid) to authenticated;

-- 4. HUB: ONBOARDING DE EMPRESA NOVA (só administrador da plataforma) ---------------------
create or replace function public.m14_platform_create_org(p_name text, p_slug text, p_niche text, p_owner_email text,
  p_theme jsonb default '{}'::jsonb, p_plan text default 'piloto', p_fee numeric default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v_user uuid; v_slug text := lower(btrim(coalesce(p_slug, ''))); v_email text := lower(btrim(coalesce(p_owner_email, ''))); v_seed jsonb;
begin
  if not public.m14_is_platform_admin() then raise exception 'acesso restrito ao administrador da plataforma' using errcode = '42501'; end if;
  if v_slug !~ '^[a-z0-9][a-z0-9-]{1,40}$' then raise exception 'Identificador inválido: use letras minúsculas, números e hífen'; end if;
  if exists (select 1 from public.m14_orgs where slug = v_slug) then raise exception 'Já existe uma empresa com o identificador %', v_slug; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'E-mail do dono inválido'; end if;
  if not public.m14_valid_theme(coalesce(p_theme, '{}'::jsonb)) then raise exception 'Tema inválido'; end if;
  if p_fee is not null and p_fee < 0 then raise exception 'Mensalidade inválida'; end if;
  insert into public.m14_orgs (name, slug, plan, monthly_fee, contract_start, theme)
  values (btrim(p_name), v_slug, coalesce(nullif(btrim(p_plan), ''), 'piloto'), p_fee, current_date, coalesce(p_theme, '{}'::jsonb))
  returning id into v_org;
  if nullif(btrim(coalesce(p_niche, '')), '') is not null then
    v_seed := public.m14_admin_seed_org(v_slug, p_niche);
  end if;
  select id into v_user from auth.users where lower(email) = v_email;
  if v_user is not null and not exists (select 1 from public.m14_members where user_id = v_user) then
    insert into public.m14_members (org_id, user_id, role) values (v_org, v_user, 'owner');
    return jsonb_build_object('org_id', v_org, 'owner', 'adicionado', 'seed', v_seed);
  end if;
  insert into public.m14_invites (org_id, email, role, user_id) values (v_org, v_email, 'owner', (select auth.uid()));
  return jsonb_build_object('org_id', v_org, 'owner', 'convidado', 'seed', v_seed);
end; $$;

-- Ajustes no Hub: nome, plano, mensalidade, ativa/inativa, tema. Campo ausente = não muda.
create or replace function public.m14_platform_update_org(p_org uuid, p_patch jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.m14_is_platform_admin() then raise exception 'acesso restrito ao administrador da plataforma' using errcode = '42501'; end if;
  if p_patch ? 'theme' and not public.m14_valid_theme(p_patch->'theme') then raise exception 'Tema inválido'; end if;
  if p_patch ? 'monthly_fee' and (p_patch->>'monthly_fee')::numeric < 0 then raise exception 'Mensalidade inválida'; end if;
  update public.m14_orgs set
    name = coalesce(nullif(btrim(p_patch->>'name'), ''), name),
    plan = coalesce(nullif(btrim(p_patch->>'plan'), ''), plan),
    monthly_fee = case when p_patch ? 'monthly_fee' then (p_patch->>'monthly_fee')::numeric else monthly_fee end,
    active = case when p_patch ? 'active' then (p_patch->>'active')::boolean else active end,
    theme = case when p_patch ? 'theme' then p_patch->'theme' else theme end,
    updated_at = now()
  where id = p_org;
  if not found then raise exception 'Empresa não encontrada'; end if;
end; $$;

-- Convite extra pelo Hub (ex.: trocar o dono que não entrou)
create or replace function public.m14_platform_invite(p_org uuid, p_email text, p_role text default 'owner')
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.m14_is_platform_admin() then raise exception 'acesso restrito ao administrador da plataforma' using errcode = '42501'; end if;
  if p_role not in ('owner','admin','member','professor') then raise exception 'Papel inválido'; end if;
  insert into public.m14_invites (org_id, email, role, user_id) values (p_org, lower(btrim(p_email)), p_role, (select auth.uid()))
  on conflict (org_id, lower(email)) where accepted_at is null do update set role = excluded.role, expires_at = now() + interval '14 days';
end; $$;
revoke all on function public.m14_platform_create_org(text, text, text, text, jsonb, text, numeric),
  public.m14_platform_update_org(uuid, jsonb), public.m14_platform_invite(uuid, text, text) from public, anon;
grant execute on function public.m14_platform_create_org(text, text, text, text, jsonb, text, numeric),
  public.m14_platform_update_org(uuid, jsonb), public.m14_platform_invite(uuid, text, text) to authenticated;

-- Hub: inclui tema e convites pendentes na visão geral (só números e marca; nada de clientes finais).
create or replace function public.m14_platform_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.m14_is_platform_admin() then
    raise exception 'acesso restrito ao administrador da plataforma' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(row_to_json(x) order by x.name) from (
      select o.id, o.name, o.slug, o.plan, o.active, o.monthly_fee, o.contract_start, o.created_at, o.theme,
        (select count(*) from public.m14_members m where m.org_id = o.id) as users,
        (select count(*) from public.m14_invites i where i.org_id = o.id and i.accepted_at is null and i.expires_at > now()) as pending_invites,
        (select count(*) from public.m14_accounts a where a.org_id = o.id) as accounts,
        (select count(*) from public.m14_accounts a where a.org_id = o.id and a.created_at > now() - interval '30 days') as leads_30d,
        (select count(*) from public.m14_accounts a where a.org_id = o.id and a.stage = 6 and a.won_at > now() - interval '30 days') as won_30d,
        (select coalesce(sum(coalesce(c.paid_amount, c.amount)), 0) from public.m14_charges c where c.org_id = o.id and c.status = 'paga' and c.paid_at > now() - interval '30 days') as paid_30d,
        (select coalesce(sum(c.amount), 0) from public.m14_charges c where c.org_id = o.id and c.status = 'aberta') as open_amount,
        (select coalesce(sum(c.amount), 0) from public.m14_charges c where c.org_id = o.id and c.status = 'aberta' and c.due_date < current_date) as overdue_amount,
        (select array_agg(distinct a.niche) from public.m14_accounts a where a.org_id = o.id) as niches,
        greatest((select max(a.updated_at) from public.m14_accounts a where a.org_id = o.id),
                 (select max(t.created_at) from public.m14_activities t where t.org_id = o.id),
                 (select max(c.updated_at) from public.m14_charges c where c.org_id = o.id),
                 (select max(p.updated_at) from public.m14_attendance p where p.org_id = o.id)) as last_activity
      from public.m14_orgs o) x), '[]'::jsonb);
end; $$;
revoke all on function public.m14_platform_overview() from public, anon;
grant execute on function public.m14_platform_overview() to authenticated;

-- Página pública de agendamento mostra a marca da empresa (cor e logo; é pública de propósito). Mantém os campos antigos.
create or replace function public.m14_public_booking_info(p_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare l public.m14_booking_links; v_org text; v_theme jsonb;
begin
  l := public.m14_booking_link(p_token);
  if l.id is null then raise exception 'link invalido' using errcode = '22023'; end if;
  select coalesce(nullif(l.page->>'org', ''), nullif(o.theme->>'name', ''), o.name), o.theme into v_org, v_theme from public.m14_orgs o where o.id = l.org_id;
  return jsonb_build_object(
    'org', left(v_org, 60), 'title', l.title, 'days_ahead', l.days_ahead, 'min_notice_h', l.min_notice_h,
    'theme', jsonb_build_object('color', v_theme->>'color', 'logo', v_theme->>'logo'),
    'services', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'description', left(coalesce(s.description, ''), 140),
                                                             'duration_min', s.duration_min, 'price', s.price) order by s.name)
                            from public.m14_services s
                           where s.org_id = l.org_id and s.active and s.bookable and (s.niche is null or l.niche is null or s.niche = l.niche)), '[]'::jsonb));
end; $$;
revoke all on function public.m14_public_booking_info(text) from public;
grant execute on function public.m14_public_booking_info(text) to anon, authenticated;

notify pgrst, 'reload schema';

-- >>>>> supabase/migrations/20261215000900_automacoes.sql
-- M14 · Migração 09: automações comerciais que rodam no servidor (sem depender de aba aberta).
-- Regras: follow-up vencido, negócio parado, oportunidade sem próxima ação, recompra vencida.
-- Cada regra gera uma notificação interna com chave única (dedupe): rodar de novo não repete o aviso.
-- Nada é enviado para fora (sem WhatsApp/e-mail automático): o aviso aparece no sino do app.
-- O agendamento (pg_cron) NÃO está aqui: fica em supabase/opcional/agendar_automacoes.sql e só roda com autorização.
-- Idempotente: pode rodar mais de uma vez.

-- 1. Configuração por empresa
create table if not exists public.m14_automation_settings (
  org_id uuid primary key references public.m14_orgs(id) on delete cascade,
  enabled boolean not null default true,
  timezone text,                                           -- vazio = fuso da empresa (m14_orgs.timezone)
  followup boolean not null default true,
  followup_grace_days integer not null default 0 check (followup_grace_days between 0 and 30),
  stalled boolean not null default true,
  stalled_days integer not null default 14 check (stalled_days between 1 and 365),
  no_next boolean not null default true,
  no_next_days integer not null default 2 check (no_next_days between 0 and 60),   -- só avisa depois de N dias sem próxima ação
  reorder boolean not null default true,
  reorder_days integer not null default 21 check (reorder_days between 1 and 365),
  customer_stage jsonb not null default '{"bamba":5}'::jsonb,                      -- fase em que vira cliente, por nicho (padrão 6)
  updated_at timestamptz not null default now(),
  check (timezone is null or timezone ~ '^[A-Za-z_]+(/[A-Za-z_+-]+)*$')
);
alter table public.m14_automation_settings enable row level security;
revoke all on public.m14_automation_settings from anon;
grant select, insert, update on public.m14_automation_settings to authenticated;
drop policy if exists m14_auto_settings_read on public.m14_automation_settings;
create policy m14_auto_settings_read on public.m14_automation_settings for select to authenticated using (public.m14_is_member(org_id));
drop policy if exists m14_auto_settings_write on public.m14_automation_settings;
create policy m14_auto_settings_write on public.m14_automation_settings for insert to authenticated with check (public.m14_is_admin(org_id));
drop policy if exists m14_auto_settings_update on public.m14_automation_settings;
create policy m14_auto_settings_update on public.m14_automation_settings for update to authenticated using (public.m14_is_admin(org_id)) with check (public.m14_is_admin(org_id));

-- 2. Notificações internas (o servidor cria; o usuário só lê e marca como lida)
create table if not exists public.m14_notifications (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.m14_orgs(id) on delete cascade,
  account_id uuid references public.m14_accounts(id) on delete cascade,
  rule text not null check (rule in ('followup','stalled','no_next','reorder')),
  dedupe_key text not null,
  title text not null,
  body text,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (org_id, dedupe_key)
);
create index if not exists m14_notifications_org_idx on public.m14_notifications(org_id, created_at desc);
alter table public.m14_notifications enable row level security;
revoke all on public.m14_notifications from anon;
revoke insert, delete on public.m14_notifications from authenticated;
drop policy if exists m14_notif_read on public.m14_notifications;
create policy m14_notif_read on public.m14_notifications for select to authenticated using (public.m14_is_member(org_id));
drop policy if exists m14_notif_mark on public.m14_notifications;
create policy m14_notif_mark on public.m14_notifications for update to authenticated using (public.m14_is_member(org_id)) with check (public.m14_is_member(org_id));
-- pela API só dá para mudar read_at
revoke update on public.m14_notifications from authenticated;
grant update (read_at) on public.m14_notifications to authenticated;
grant select on public.m14_notifications to authenticated;

-- 3. Histórico de execuções
create table if not exists public.m14_automation_runs (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.m14_orgs(id) on delete cascade,
  ran_at timestamptz not null default now(),
  local_date date not null,
  created integer not null default 0,
  source text not null default 'cron' check (source in ('cron','manual'))
);
create index if not exists m14_automation_runs_org_idx on public.m14_automation_runs(org_id, ran_at desc);
alter table public.m14_automation_runs enable row level security;
revoke all on public.m14_automation_runs from anon, authenticated;
grant select on public.m14_automation_runs to authenticated;
drop policy if exists m14_auto_runs_read on public.m14_automation_runs;
create policy m14_auto_runs_read on public.m14_automation_runs for select to authenticated using (public.m14_is_member(org_id));

-- 4. Motor das regras (uma empresa). Datas comparadas no fuso da empresa.
create or replace function public.m14_run_automations_org(p_org uuid, p_source text default 'cron')
returns integer language plpgsql security definer set search_path = '' as $$
declare
  s public.m14_automation_settings;
  v_tz text; v_today date; v_n integer := 0; v_k integer;
begin
  select * into s from public.m14_automation_settings where org_id = p_org;
  if not found then s := row(p_org, true, null, true, 0, true, 14, true, 2, true, 21, '{"bamba":5}'::jsonb, now())::public.m14_automation_settings; end if;
  if not s.enabled then return 0; end if;
  if not exists (select 1 from public.m14_orgs where id = p_org and active) then return 0; end if;
  select coalesce(s.timezone, o.timezone, 'America/Sao_Paulo') into v_tz from public.m14_orgs o where o.id = p_org;
  begin v_today := (now() at time zone v_tz)::date; exception when others then v_tz := 'America/Sao_Paulo'; v_today := (now() at time zone v_tz)::date; end;

  -- follow-up vencido: tarefa aberta com data antes de hoje (menos a tolerância). Uma vez por tarefa.
  if s.followup then
    insert into public.m14_notifications (org_id, account_id, rule, dedupe_key, title, body)
    select p_org, a.id, 'followup', 'followup:' || t.id, 'Follow-up vencido: ' || a.name, t.title || ' (era para ' || to_char(t.due_date, 'DD/MM/YYYY') || ')'
      from public.m14_activities t join public.m14_accounts a on a.id = t.account_id
     where t.org_id = p_org and t.kind = 'task' and t.done_at is null and t.due_date < v_today - s.followup_grace_days
    on conflict (org_id, dedupe_key) do nothing;
    get diagnostics v_k = row_count; v_n := v_n + v_k;
  end if;

  -- oportunidades em aberto com a data do último toque (interação ou mudança de fase; sem toque = cadastro)
  create temp table if not exists _m14_open (id uuid, name text, last_touch date, has_task boolean) on commit drop;
  truncate _m14_open;
  insert into _m14_open
  select a.id, a.name,
         (greatest(coalesce(a.last_touch_at, a.created_at), coalesce((select max(x.created_at) from public.m14_activities x where x.account_id = a.id and x.kind <> 'task'), a.created_at)) at time zone v_tz)::date,
         exists (select 1 from public.m14_activities x where x.account_id = a.id and x.kind = 'task' and x.done_at is null)
    from public.m14_accounts a
   where a.org_id = p_org and a.stage >= 1 and a.stage < coalesce((s.customer_stage ->> a.niche)::int, 6);

  -- negócio parado: N dias sem toque. Um aviso por período parado (a chave muda quando há novo toque).
  if s.stalled then
    insert into public.m14_notifications (org_id, account_id, rule, dedupe_key, title, body)
    select p_org, o.id, 'stalled', 'stalled:' || o.id || ':' || o.last_touch, 'Negócio parado: ' || o.name, 'Sem interação desde ' || to_char(o.last_touch, 'DD/MM/YYYY') || ' (' || (v_today - o.last_touch) || ' dias)'
      from _m14_open o where v_today - o.last_touch >= s.stalled_days
    on conflict (org_id, dedupe_key) do nothing;
    get diagnostics v_k = row_count; v_n := v_n + v_k;
  end if;

  -- sem próxima ação: oportunidade aberta sem tarefa, há N dias do último toque.
  if s.no_next then
    insert into public.m14_notifications (org_id, account_id, rule, dedupe_key, title, body)
    select p_org, o.id, 'no_next', 'no_next:' || o.id || ':' || o.last_touch, 'Sem próxima ação: ' || o.name, 'Defina o próximo passo (último contato em ' || to_char(o.last_touch, 'DD/MM/YYYY') || ')'
      from _m14_open o where not o.has_task and v_today - o.last_touch >= s.no_next_days
    on conflict (org_id, dedupe_key) do nothing;
    get diagnostics v_k = row_count; v_n := v_n + v_k;
  end if;

  -- recompra: cliente com último pedido há N dias ou mais. Um aviso por pedido.
  if s.reorder then
    insert into public.m14_notifications (org_id, account_id, rule, dedupe_key, title, body)
    select p_org, a.id, 'reorder', 'reorder:' || a.id || ':' || (a.custom ->> 'ultimo_pedido'), 'Recompra vencida: ' || a.name, 'Último pedido em ' || to_char((a.custom ->> 'ultimo_pedido')::date, 'DD/MM/YYYY')
      from public.m14_accounts a
     where a.org_id = p_org and a.stage >= coalesce((s.customer_stage ->> a.niche)::int, 6)
       and (a.custom ->> 'ultimo_pedido') ~ '^\d{4}-\d{2}-\d{2}$'
       and v_today - (a.custom ->> 'ultimo_pedido')::date >= s.reorder_days
    on conflict (org_id, dedupe_key) do nothing;
    get diagnostics v_k = row_count; v_n := v_n + v_k;
  end if;

  insert into public.m14_automation_runs (org_id, local_date, created, source) values (p_org, v_today, v_n, case when p_source = 'manual' then 'manual' else 'cron' end);
  return v_n;
end $$;
revoke all on function public.m14_run_automations_org(uuid, text) from public, anon, authenticated;

-- 5. Todas as empresas ativas (é o que o agendador chama)
create or replace function public.m14_run_automations()
returns integer language plpgsql security definer set search_path = '' as $$
declare r record; v integer := 0;
begin
  for r in select id from public.m14_orgs where active loop v := v + public.m14_run_automations_org(r.id, 'cron'); end loop;
  return v;
end $$;
revoke all on function public.m14_run_automations() from public, anon, authenticated;

-- 6. Rodar agora (botão no app): só dono/admin, só a própria empresa
create or replace function public.m14_run_automations_now()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  select m.org_id into v_org from public.m14_members m join public.m14_orgs o on o.id = m.org_id
   where m.user_id = (select auth.uid()) and m.role in ('owner','admin') and o.active order by m.created_at limit 1;
  if v_org is null then raise exception 'Só o dono ou um administrador pode rodar as automações.' using errcode = '42501'; end if;
  return public.m14_run_automations_org(v_org, 'manual');
end $$;
revoke all on function public.m14_run_automations_now() from public, anon;
grant execute on function public.m14_run_automations_now() to authenticated;

-- >>>>> supabase/migrations/20261216001000_kv_dados_do_navegador.sql
-- M14 · Migração 10: guarda no banco o que até agora só ficava no navegador.
-- Leads captados, metas, fila e histórico dos agentes, preferências e configurações por nicho (ver docs/dados-no-banco.md).
-- Uma linha por empresa e por chave (chave = nome que o app já usa, ex.: m14_leadpool_bamba). O valor é JSON.
-- Só ADICIONA (tabela nova). Não mexe em nenhuma tabela existente, nem nas do Swile (crm_*).
-- Idempotente: pode rodar mais de uma vez.

create table if not exists public.m14_kv (
  org_id uuid not null references public.m14_orgs(id) on delete cascade,
  key text not null check (key ~ '^m14_[a-z0-9_]{1,100}$'),
  value jsonb not null check (pg_column_size(value) <= 2000000),   -- até ~2 MB por chave (lista de leads grande cabe)
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (org_id, key)
);

-- empresa da linha: o mesmo gatilho das outras tabelas (descobre pela empresa padrão do usuário e nunca deixa trocar)
drop trigger if exists m14_kv_org on public.m14_kv;
create trigger m14_kv_org before insert or update on public.m14_kv for each row execute function public.m14_fill_org();

-- carimbo de data do SERVIDOR a cada gravação (o app compara versões sem depender do relógio do aparelho)
create or replace function public.m14_kv_stamp()
returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); new.updated_by := (select auth.uid()); return new; end; $$;
drop trigger if exists m14_kv_stamp on public.m14_kv;
create trigger m14_kv_stamp before insert or update on public.m14_kv for each row execute function public.m14_kv_stamp();

alter table public.m14_kv enable row level security;
revoke all on public.m14_kv from anon;
grant select, insert, update, delete on public.m14_kv to authenticated;
-- só "membro completo" (dono, admin, membro) lê e grava; professor fica de fora, como nas demais tabelas comerciais
drop policy if exists m14_kv_read on public.m14_kv;
create policy m14_kv_read on public.m14_kv for select to authenticated using (public.m14_is_member(org_id));
drop policy if exists m14_kv_insert on public.m14_kv;
create policy m14_kv_insert on public.m14_kv for insert to authenticated with check (public.m14_is_member(org_id));
drop policy if exists m14_kv_update on public.m14_kv;
create policy m14_kv_update on public.m14_kv for update to authenticated using (public.m14_is_member(org_id)) with check (public.m14_is_member(org_id));
drop policy if exists m14_kv_delete on public.m14_kv;
create policy m14_kv_delete on public.m14_kv for delete to authenticated using (public.m14_is_member(org_id));

-- >>>>> supabase/migrations/20261216001100_permissoes_cargos_matricula.sql
-- M14 · Migração 11: permissões por pessoa (áreas e itens), cargos por nicho e matrícula na auditoria.
-- Só ADICIONA: colunas novas, funções novas e políticas RESTRITIVAS novas por cima das que já existem (não troca nenhuma).
-- Não mexe em nenhuma tabela do Swile (crm_*). Idempotente: pode rodar mais de uma vez. Ver docs/permissoes.md.
--
-- Regras:
--   * dono e administrador: acesso total, sempre.
--   * membro com perms = null (todos os que já existem): continua com acesso total (nada muda até o dono restringir).
--   * membro com perms preenchido: cada área vale none (sem acesso), view (só vê) ou edit (vê e altera). Área que não está na lista = none.
--   * professor: continua só com o que a migração 07 já dá (turmas, alunos delas, chamada); equipe só leitura.

-- 1. COLUNAS --------------------------------------------------------------------------------------------
alter table public.m14_members add column if not exists cargo text check (cargo is null or cargo ~ '^[a-z_]{2,40}$');
alter table public.m14_members add column if not exists perms jsonb;
alter table public.m14_members add column if not exists matricula text;
alter table public.m14_orgs add column if not exists matricula_seq integer not null default 0;
alter table public.m14_invites add column if not exists cargo text check (cargo is null or cargo ~ '^[a-z_]{2,40}$');
alter table public.m14_invites add column if not exists perms jsonb;
alter table public.m14_audit_log add column if not exists matricula text;

-- 2. VALIDAÇÃO DO MAPA DE PERMISSÕES --------------------------------------------------------------------
create or replace function public.m14_valid_perms(p jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select p is null or (jsonb_typeof(p) = 'object'
    and not exists (select 1 from jsonb_each(p) e
                     where e.key not in ('comercial','captacao','campo','campanhas','operacao','estoque','financeiro','relatorios','escola','equipe')
                        or e.value not in ('"none"'::jsonb, '"view"'::jsonb, '"edit"'::jsonb)));
$$;
alter table public.m14_members drop constraint if exists m14_members_perms_check;
alter table public.m14_members add constraint m14_members_perms_check check (public.m14_valid_perms(perms));
alter table public.m14_invites drop constraint if exists m14_invites_perms_check;
alter table public.m14_invites add constraint m14_invites_perms_check check (public.m14_valid_perms(perms));

-- 3. MATRÍCULA: número por pessoa e por empresa (M0001, M0002...), gerado sozinho --------------------------
create or replace function public.m14_member_matricula()
returns trigger language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if new.matricula is null or new.matricula = '' then
    update public.m14_orgs set matricula_seq = matricula_seq + 1 where id = new.org_id returning matricula_seq into n;
    new.matricula := 'M' || lpad(coalesce(n, 1)::text, 4, '0');
  end if;
  return new;
end; $$;
revoke all on function public.m14_member_matricula() from public, anon, authenticated;
drop trigger if exists m14_members_matricula on public.m14_members;
create trigger m14_members_matricula before insert on public.m14_members for each row execute function public.m14_member_matricula();

-- quem já existe recebe matrícula na ordem de entrada
do $$
declare r record; n integer;
begin
  for r in select org_id, user_id from public.m14_members where matricula is null order by created_at, user_id loop
    update public.m14_orgs set matricula_seq = matricula_seq + 1 where id = r.org_id returning matricula_seq into n;
    update public.m14_members set matricula = 'M' || lpad(n::text, 4, '0') where org_id = r.org_id and user_id = r.user_id;
  end loop;
end $$;
create unique index if not exists m14_members_matricula_uq on public.m14_members(org_id, matricula);

-- a matrícula nunca muda pelo app
create or replace function public.m14_member_keep_matricula()
returns trigger language plpgsql set search_path = '' as $$
begin new.matricula := old.matricula; return new; end; $$;
drop trigger if exists m14_members_keep_matricula on public.m14_members;
create trigger m14_members_keep_matricula before update on public.m14_members for each row execute function public.m14_member_keep_matricula();

-- 4. PODE? -----------------------------------------------------------------------------------------------
-- p_level: 'read' ou 'write'. Usada pelas políticas abaixo e pelo app.
create or replace function public.m14_can(p_org uuid, p_area text, p_level text default 'read')
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare m record; v text; need int := case when p_level = 'write' then 2 else 1 end; have int;
begin
  select mm.role, mm.perms into m from public.m14_members mm join public.m14_orgs o on o.id = mm.org_id
   where mm.org_id = p_org and mm.user_id = (select auth.uid()) and o.active;
  if not found then return false; end if;
  if m.role in ('owner','admin') then return true; end if;
  if m.role = 'professor' then return p_area = 'escola' or (p_area = 'equipe' and p_level = 'read'); end if;
  if m.perms is null then return true; end if;                       -- membro antigo: acesso completo até o dono restringir
  v := m.perms ->> p_area;
  have := case v when 'edit' then 2 when 'view' then 1 else 0 end;
  return have >= need;
end; $$;
revoke all on function public.m14_can(uuid, text, text) from public, anon;
grant execute on function public.m14_can(uuid, text, text) to authenticated;

-- área de cada chave da tabela m14_kv (leads, metas, roteiro...)
create or replace function public.m14_kv_area(p_key text)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_key like 'm14\_leadpool\_%' or p_key like 'm14\_cnpj\_%' or p_key in ('m14_lead_prefs','m14_crm_prospect_prefs') then 'captacao'
    when p_key = 'm14_route_state' then 'campo'
    when p_key in ('m14_cmv_fichas','m14_os_cfg') then 'operacao'
    else 'comercial' end;
$$;

-- 5. POLÍTICAS RESTRITIVAS (somem com o acesso, nunca dão acesso a mais) ------------------------------------
do $$
declare x record;
begin
  for x in select * from (values
      ('m14_accounts','comercial'),('m14_activities','comercial'),
      ('m14_campaigns','campanhas'),('m14_messages','campanhas'),
      ('m14_charges','financeiro'),('m14_fin_categories','financeiro'),('m14_fin_entries','financeiro'),('m14_fiscal_docs','financeiro'),
      ('m14_services','operacao'),('m14_availability','operacao'),('m14_appointments','operacao'),('m14_booking_links','operacao'),
      ('m14_orders','operacao'),('m14_order_items','operacao'),
      ('m14_products','estoque'),
      ('m14_students','escola'),('m14_classes','escola'),('m14_attendance','escola'),
      ('m14_staff','equipe')) as v(t, a) loop
    execute format('drop policy if exists %I on public.%I', 'm14 area read', x.t);
    execute format('create policy %I on public.%I as restrictive for select to authenticated using ((select public.m14_can(org_id, %L, ''read'')))', 'm14 area read', x.t, x.a);
    if x.t = 'm14_messages' then continue; end if;   -- mensagens: ninguém grava pelo app
    execute format('drop policy if exists %I on public.%I', 'm14 area insert', x.t);
    execute format('create policy %I on public.%I as restrictive for insert to authenticated with check ((select public.m14_can(org_id, %L, ''write'')))', 'm14 area insert', x.t, x.a);
    execute format('drop policy if exists %I on public.%I', 'm14 area update', x.t);
    execute format('create policy %I on public.%I as restrictive for update to authenticated using ((select public.m14_can(org_id, %L, ''write''))) with check ((select public.m14_can(org_id, %L, ''write'')))', 'm14 area update', x.t, x.a, x.a);
    execute format('drop policy if exists %I on public.%I', 'm14 area delete', x.t);
    execute format('create policy %I on public.%I as restrictive for delete to authenticated using ((select public.m14_can(org_id, %L, ''write'')))', 'm14 area delete', x.t, x.a);
  end loop;
end $$;

-- m14_kv: a área depende da chave
drop policy if exists "m14 area read" on public.m14_kv;
create policy "m14 area read" on public.m14_kv as restrictive for select to authenticated using ((select public.m14_can(org_id, public.m14_kv_area(key), 'read')));
drop policy if exists "m14 area insert" on public.m14_kv;
create policy "m14 area insert" on public.m14_kv as restrictive for insert to authenticated with check ((select public.m14_can(org_id, public.m14_kv_area(key), 'write')));
drop policy if exists "m14 area update" on public.m14_kv;
create policy "m14 area update" on public.m14_kv as restrictive for update to authenticated
  using ((select public.m14_can(org_id, public.m14_kv_area(key), 'write'))) with check ((select public.m14_can(org_id, public.m14_kv_area(key), 'write')));
drop policy if exists "m14 area delete" on public.m14_kv;
create policy "m14 area delete" on public.m14_kv as restrictive for delete to authenticated using ((select public.m14_can(org_id, public.m14_kv_area(key), 'write')));

-- 6. CARGOS: a ficha da Equipe aceita mais funções (a lista exibida depende do nicho, no app) -------------------
alter table public.m14_staff drop constraint if exists m14_staff_job_check;
alter table public.m14_staff add constraint m14_staff_job_check check (job ~ '^[a-z_]{2,40}$');

-- 7. ACESSO POR PESSOA: só dono/administrador define; admin só mexe em quem não é admin/dono ----------------------
create or replace function public.m14_set_member_access(p_user uuid, p_cargo text, p_perms jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_org uuid := public.m14_default_org(v_uid); v_me text; v_old text;
begin
  select role into v_me from public.m14_members where org_id = v_org and user_id = v_uid;
  if v_me not in ('owner','admin') then raise exception 'Só dono ou administrador' using errcode = '42501'; end if;
  select role into v_old from public.m14_members where org_id = v_org and user_id = p_user;
  if v_old is null then raise exception 'Pessoa não é da sua empresa'; end if;
  if v_old = 'owner' then raise exception 'O dono sempre tem acesso a tudo' using errcode = '42501'; end if;
  if v_old = 'admin' and v_me <> 'owner' then raise exception 'Só o dono mexe em administradores' using errcode = '42501'; end if;
  if p_user = v_uid then raise exception 'Você não pode mudar o próprio acesso' using errcode = '42501'; end if;
  if not public.m14_valid_perms(p_perms) then raise exception 'Mapa de permissões inválido'; end if;
  update public.m14_members set cargo = nullif(btrim(p_cargo), ''), perms = p_perms where org_id = v_org and user_id = p_user;
end; $$;
revoke all on function public.m14_set_member_access(uuid, text, jsonb) from public, anon;
grant execute on function public.m14_set_member_access(uuid, text, jsonb) to authenticated;

-- lista da equipe agora mostra matrícula, cargo e permissões
drop function if exists public.m14_org_members();
create or replace function public.m14_org_members()
returns table (user_id uuid, email text, role text, created_at timestamptz, last_sign_in_at timestamptz, matricula text, cargo text, perms jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare v_org uuid := public.m14_default_org((select auth.uid()));
begin
  if v_org is null or not public.m14_is_admin(v_org) then raise exception 'Só dono ou administrador' using errcode = '42501'; end if;
  return query select m.user_id, u.email::text, m.role, m.created_at, u.last_sign_in_at, m.matricula, m.cargo, m.perms
    from public.m14_members m join auth.users u on u.id = m.user_id where m.org_id = v_org order by m.created_at;
end; $$;
revoke all on function public.m14_org_members() from public, anon;
grant execute on function public.m14_org_members() to authenticated;

-- convite já leva cargo e permissões; ao aceitar, a pessoa entra com eles
create or replace function public.m14_accept_invites()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_email text; v_confirmed timestamptz; r record; v_ok int := 0; v_skip int := 0; v_cur uuid;
begin
  if v_uid is null then raise exception 'Entre primeiro' using errcode = '42501'; end if;
  select lower(email), email_confirmed_at into v_email, v_confirmed from auth.users where id = v_uid;
  if v_email is null or v_confirmed is null then return jsonb_build_object('accepted', 0, 'reason', 'email_nao_confirmado'); end if;
  for r in select * from public.m14_invites i
            where lower(i.email) = v_email and i.accepted_at is null and i.expires_at > now()
            order by i.created_at loop
    select m.org_id into v_cur from public.m14_members m where m.user_id = v_uid order by m.created_at limit 1;
    if v_cur is not null and v_cur <> r.org_id then v_skip := v_skip + 1; continue; end if;
    insert into public.m14_members (org_id, user_id, role, cargo, perms) values (r.org_id, v_uid, r.role, r.cargo, r.perms)
    on conflict (org_id, user_id) do nothing;
    update public.m14_staff set login_user_id = v_uid
     where org_id = r.org_id and login_user_id is null
       and (id = r.staff_id or (r.staff_id is null and lower(email) = v_email));
    update public.m14_invites set accepted_at = now(), accepted_by = v_uid where id = r.id;
    v_ok := v_ok + 1;
  end loop;
  return jsonb_build_object('accepted', v_ok, 'other_org', v_skip);
end; $$;
revoke all on function public.m14_accept_invites() from public, anon;
grant execute on function public.m14_accept_invites() to authenticated;

-- 8. AUDITORIA COM MATRÍCULA: cada alteração mostra quem fez (e-mail fica no login; aqui o número) ---------------
create or replace function public.m14_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  o jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  n jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  d jsonb;
  v_org uuid;
  v_mat text;
begin
  v_org := coalesce((n->>'org_id')::uuid, (o->>'org_id')::uuid);
  if tg_table_name = 'm14_orgs' then v_org := coalesce((n->>'id')::uuid, (o->>'id')::uuid); end if;
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(k, jsonb_build_array(o->k, n->k)) into d
      from jsonb_object_keys(n) k
     where k not in ('updated_at') and (o->k) is distinct from (n->k);
    if d is null then return null; end if;
  end if;
  select m.matricula into v_mat from public.m14_members m where m.org_id = v_org and m.user_id = (select auth.uid());
  insert into public.m14_audit_log (org_id, user_id, table_name, row_id, action, changed, snapshot, matricula)
  values (v_org, (select auth.uid()), tg_table_name,
          coalesce(n->>'id', o->>'id', n->>'user_id', o->>'user_id'), tg_op, d,
          case when tg_op = 'INSERT' then n when tg_op = 'DELETE' then o end, v_mat);
  return null;
end; $$;
revoke all on function public.m14_audit() from public, anon, authenticated;

-- também registra atividades (mensagens enviadas, visitas, pedidos lançados) e entradas de estoque/cobrança já cobertas
drop trigger if exists m14_activities_audit on public.m14_activities;
create trigger m14_activities_audit after insert or update or delete on public.m14_activities for each row execute function public.m14_audit();
drop trigger if exists m14_order_items_audit on public.m14_order_items;
create trigger m14_order_items_audit after insert or update or delete on public.m14_order_items for each row execute function public.m14_audit();

notify pgrst, 'reload schema';

-- >>>>> supabase/migrations/20261216001200_pedido_on_trade.sql
-- Dados do pedido Bamba On Trade, sob as políticas existentes de m14_orders.
alter table public.m14_orders add column if not exists on_trade jsonb;
notify pgrst, 'reload schema';

-- >>>>> supabase/migrations/20261216001300_excluir_pedido_cobranca.sql
-- Cobrança excluída remove seu pedido. Pedido sem cobrança pode ser apagado direto.
alter table public.m14_orders drop constraint if exists m14_orders_charge_id_fkey;
alter table public.m14_orders add constraint m14_orders_charge_id_fkey
  foreign key (charge_id) references public.m14_charges(id) on delete cascade;
create index if not exists m14_orders_charge_idx on public.m14_orders(charge_id) where charge_id is not null;

drop policy if exists "m14 order delete without charge" on public.m14_orders;
create policy "m14 order delete without charge" on public.m14_orders
  as restrictive for delete to authenticated using (charge_id is null);

create or replace function public.m14_guard_linked_charge_delete()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if pg_trigger_depth() = 1 and exists (select 1 from public.m14_orders where charge_id = old.id)
    and (old.status = 'paga' or old.paid_at is not null or coalesce(old.paid_amount, 0) > 0
      or nullif(old.nfse_number, '') is not null or nullif(old.provider_id, '') is not null
      or exists (select 1 from public.m14_fin_entries where charge_id = old.id)
      or exists (select 1 from public.m14_fiscal_docs where charge_id = old.id)) then
    raise exception 'Esta cobrança tem registro de pagamento, financeiro, fiscal ou do provedor.' using errcode = '23514';
  end if;
  return old;
end;
$$;
revoke all on function public.m14_guard_linked_charge_delete() from public, anon, authenticated;
drop trigger if exists m14_guard_linked_charge_delete on public.m14_charges;
create trigger m14_guard_linked_charge_delete before delete on public.m14_charges
  for each row execute function public.m14_guard_linked_charge_delete();

create or replace function public.m14_keep_order_charge()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.charge_id is not null and new.charge_id is distinct from old.charge_id then
    raise exception 'O vínculo do pedido só é removido pela exclusão da cobrança.' using errcode = '23514';
  end if;
  return new;
end;
$$;
drop trigger if exists m14_keep_order_charge on public.m14_orders;
create trigger m14_keep_order_charge before update of charge_id on public.m14_orders
  for each row execute function public.m14_keep_order_charge();

create or replace function public.m14_cleanup_deleted_order()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.status = 'entregue' then
    update public.m14_products p set stock = p.stock + returned.qty
    from (select product_id, sum(qty) as qty from public.m14_order_items
          where order_id = old.id and product_id is not null group by product_id) returned
    where p.id = returned.product_id and p.org_id = old.org_id and p.stock is not null;
  end if;

  -- As notas antigas do On Trade não tinham referência. Só remove uma correspondência inequívoca.
  delete from public.m14_activities a
  where a.org_id = old.org_id and a.account_id = old.account_id and a.kind = 'note' and (
    a.id = old.id
    or (a.title = 'Pedido #' || upper(left(replace(old.id::text, '-', ''), 6)) || ' criado'
        and not exists (select 1 from public.m14_orders o where o.id <> old.id and o.account_id = old.account_id
          and left(replace(o.id::text, '-', ''), 6) = left(replace(old.id::text, '-', ''), 6)))
    or (old.on_trade is not null and old.on_trade <> '{}'::jsonb and a.title = 'Pedido On Trade criado'
        and a.created_at between old.created_at and old.created_at + interval '5 seconds'
        and 1 = (select count(*) from public.m14_activities b where b.account_id = a.account_id
          and b.kind = 'note' and b.title = a.title
          and b.created_at between old.created_at and old.created_at + interval '5 seconds')
        and not exists (select 1 from public.m14_orders o where o.id <> old.id and o.account_id = old.account_id
          and o.on_trade is not null and o.on_trade <> '{}'::jsonb
          and a.created_at between o.created_at and o.created_at + interval '5 seconds')));
  return old;
end;
$$;
revoke all on function public.m14_cleanup_deleted_order() from public, anon, authenticated;
drop trigger if exists m14_cleanup_deleted_order on public.m14_orders;
create trigger m14_cleanup_deleted_order before delete on public.m14_orders
  for each row execute function public.m14_cleanup_deleted_order();

-- Só notas novas com o identificador do pedido usam este canal.
create or replace function public.m14_guard_order_note()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.channel = 'Pedido do CRM' then
    perform 1 from public.m14_orders o where o.id = new.id and o.account_id = new.account_id
      and o.org_id = new.org_id for key share;
    if not found then raise exception 'O pedido desta nota não existe.' using errcode = '23503'; end if;
  end if;
  return new;
end;
$$;
revoke all on function public.m14_guard_order_note() from public, anon, authenticated;
drop trigger if exists m14_z_guard_order_note on public.m14_activities;
-- O preenchimento de org_id ocorre antes deste gatilho, por ordem alfabética.
create trigger m14_z_guard_order_note before insert or update on public.m14_activities
  for each row execute function public.m14_guard_order_note();

create or replace function public.m14_delete_order(p_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.m14_orders where id = p_id and charge_id is null;
  if not found then
    raise exception 'Pedido indisponível para excluir. Se tiver cobrança, exclua em Cobranças.' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.m14_delete_charge(p_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.m14_charges where id = p_id;
  if not found then raise exception 'Cobrança indisponível para excluir.' using errcode = '42501'; end if;
end;
$$;
revoke all on function public.m14_delete_order(uuid), public.m14_delete_charge(uuid) from public, anon;
grant execute on function public.m14_delete_order(uuid), public.m14_delete_charge(uuid) to authenticated;

-- Trava o pedido durante a emissão para uma exclusão concorrente não deixar cobrança órfã.
create or replace function public.m14_charge_order(p_id uuid, p_due date, p_method text)
returns public.m14_charges language plpgsql security invoker set search_path = '' as $$
declare
  pedido public.m14_orders;
  cobranca public.m14_charges;
begin
  select * into pedido from public.m14_orders where id = p_id for update;
  if not found or pedido.status <> 'aberto' or pedido.total <= 0 then
    raise exception 'Pedido indisponível para gerar cobrança.' using errcode = '42501';
  end if;
  if pedido.charge_id is not null then
    select * into cobranca from public.m14_charges where id = pedido.charge_id;
    if found then return cobranca; end if;
    raise exception 'O pedido já tem cobrança.' using errcode = '42501';
  end if;
  insert into public.m14_charges(org_id, niche, account_id, description, amount, due_date, method)
    select pedido.org_id, a.niche, a.id, 'Pedido #' || upper(left(replace(pedido.id::text, '-', ''), 6)),
      pedido.total, p_due, p_method
    from public.m14_accounts a where a.id = pedido.account_id
    returning * into cobranca;
  if not found then raise exception 'Cliente indisponível.' using errcode = '42501'; end if;
  update public.m14_orders set charge_id = cobranca.id where id = pedido.id;
  if not found then raise exception 'Sem permissão para atualizar o pedido.' using errcode = '42501'; end if;
  return cobranca;
end;
$$;
revoke all on function public.m14_charge_order(uuid, date, text) from public, anon;
grant execute on function public.m14_charge_order(uuid, date, text) to authenticated;

notify pgrst, 'reload schema';

-- >>>>> supabase/migrations/20261218001400_reforco_seguranca.sql
-- M14 Plataforma — 14: reforço de segurança (auditoria de 18/12/2026). Seguro para rodar mais de uma vez.
-- Não apaga dados nem muda regras de acesso das telas; só fecha brechas pequenas apontadas pelo Security Advisor.

-- 1) m14_default_org(p_user): qualquer usuário logado podia perguntar a empresa de OUTRO usuário (sabendo o id dele).
--    Agora só responde para o próprio login. Dentro do banco (migrações, SQL Editor, gatilhos sem login) segue igual.
create or replace function public.m14_default_org(p_user uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select m.org_id from public.m14_members m join public.m14_orgs o on o.id = m.org_id
   where m.user_id = p_user and o.active
     and ((select auth.uid()) is null or p_user = (select auth.uid()))
   order by m.created_at, m.org_id limit 1;
$$;
revoke all on function public.m14_default_org(uuid) from public, anon;
grant execute on function public.m14_default_org(uuid) to authenticated;

-- 2) Funções auxiliares de validação não precisam ser chamadas por visitante sem login (anon) pela API.
do $$
declare f text;
begin
  foreach f in array array['public.m14_kv_area(text)', 'public.m14_valid_perms(jsonb)', 'public.m14_valid_theme(jsonb)'] loop
    if to_regprocedure(f) is not null then
      execute format('revoke execute on function %s from public, anon', f);
      execute format('grant execute on function %s to authenticated, service_role', f);
    end if;
  end loop;
end $$;

-- 3) Nenhuma tabela nova do M14 pode nascer sem RLS: quem rodar este arquivo é avisado se existir alguma.
do $$
declare r record;
begin
  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'm14\_%' and not c.relrowsecurity loop
    raise warning 'Tabela % está SEM RLS: ative antes de usar (alter table public.% enable row level security).', r.relname, r.relname;
  end loop;
end $$;

-- >>>>> supabase/seed.sql
-- =============================================================================
-- M14 Plataforma — SEED: modelos por nicho (serviços, produtos e categorias financeiras).
-- Rode depois das migrações. Idempotente. NÃO cria empresas nem dados de clientes.
-- Preços ficam em branco de propósito: cada empresa define os seus.
-- Para aplicar numa empresa: select m14_admin_seed_org('<slug-da-empresa>', '<nicho>');
-- =============================================================================
insert into public.m14_niche_templates (niche, kind, name, data) values
  -- Reparos e manutenção residencial
  ('reparos','servico','Visita técnica e orçamento','{"duration_min":60,"bookable":true}'),
  ('reparos','servico','Reparo hidráulico','{"duration_min":120,"bookable":true}'),
  ('reparos','servico','Reparo elétrico','{"duration_min":120,"bookable":true}'),
  ('reparos','servico','Instalação (chuveiro, torneira, luminária)','{"duration_min":60,"bookable":true}'),
  ('reparos','servico','Montagem de móveis','{"duration_min":120,"bookable":true}'),
  ('reparos','servico','Pintura','{"duration_min":480,"bookable":false}'),
  ('reparos','servico','Manutenção preventiva','{"duration_min":180,"bookable":true}'),
  ('reparos','produto','Plano de manutenção preventiva','{"product_kind":"assinatura"}'),
  ('reparos','produto','Guia digital de cuidados com a casa','{"product_kind":"infoproduto"}'),
  ('reparos','categoria_despesa','Peças e materiais','{}'),
  ('reparos','categoria_despesa','Ferramentas e equipamentos','{}'),
  -- Bamba · Rota Zona Sul (refri de fibra, lata 269 ml; preço ao ponto vem da Bamba)
  ('bamba','produto','Bamba Guaraná lata 269 ml','{"product_kind":"produto"}'),
  ('bamba','produto','Bamba Cola lata 269 ml','{"product_kind":"produto"}'),
  ('bamba','produto','Bamba Açaí lata 269 ml','{"product_kind":"produto"}'),
  ('bamba','servico','Degustação no ponto de venda','{"duration_min":30,"bookable":false}'),
  ('bamba','categoria_receita','Comissão de vendas Bamba','{}'),
  ('bamba','categoria_despesa','Deslocamento da rota','{}'),
  -- Escola
  ('escola','servico','Visita à escola','{"duration_min":60,"bookable":true}'),
  ('escola','servico','Entrevista de matrícula','{"duration_min":45,"bookable":true}'),
  ('escola','servico','Aula experimental','{"duration_min":60,"bookable":true}'),
  ('escola','produto','Mensalidade','{"product_kind":"mensalidade"}'),
  ('escola','produto','Taxa de matrícula','{"product_kind":"servico"}'),
  ('escola','produto','Material didático','{"product_kind":"produto"}'),
  ('escola','produto','Uniforme','{"product_kind":"produto"}'),
  ('escola','produto','Atividade extracurricular','{"product_kind":"assinatura"}'),
  ('escola','categoria_receita','Mensalidades','{}'),
  ('escola','categoria_receita','Matrículas','{}'),
  ('escola','categoria_despesa','Material pedagógico','{}'),
  -- Restaurantes
  ('restaurantes','servico','Reunião de apresentação','{"duration_min":30,"bookable":true}'),
  ('restaurantes','servico','Degustação','{"duration_min":60,"bookable":true}'),
  -- Advocacia
  ('advocacia','servico','Consulta inicial','{"duration_min":60,"bookable":true}'),
  ('advocacia','servico','Análise de contrato','{"duration_min":120,"bookable":false}'),
  ('advocacia','categoria_receita','Honorários','{}'),
  -- Clínicas
  ('clinicas','servico','Consulta','{"duration_min":50,"bookable":true}'),
  ('clinicas','servico','Retorno','{"duration_min":30,"bookable":true}'),
  -- Contabilidade
  ('contabilidade','servico','Reunião de diagnóstico','{"duration_min":60,"bookable":true}'),
  ('contabilidade','produto','Honorário mensal','{"product_kind":"mensalidade"}'),
  -- Categorias comuns a todos os nichos
  ('_todos','categoria_receita','Venda de serviços','{}'),
  ('_todos','categoria_receita','Venda de produtos','{}'),
  ('_todos','categoria_receita','Infoprodutos','{}'),
  ('_todos','categoria_receita','Mensalidades e assinaturas','{}'),
  ('_todos','categoria_despesa','Aluguel','{}'),
  ('_todos','categoria_despesa','Folha de pagamento','{}'),
  ('_todos','categoria_despesa','Impostos','{}'),
  ('_todos','categoria_despesa','Marketing e anúncios','{}'),
  ('_todos','categoria_despesa','Tarifas bancárias e de cobrança','{}'),
  ('_todos','categoria_despesa','Software e sistemas','{}'),
  ('_todos','categoria_despesa','Transporte e combustível','{}')
on conflict (niche, kind, name) do update set data = excluded.data;
