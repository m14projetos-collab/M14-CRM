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
