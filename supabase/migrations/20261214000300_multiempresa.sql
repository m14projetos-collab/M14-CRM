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
