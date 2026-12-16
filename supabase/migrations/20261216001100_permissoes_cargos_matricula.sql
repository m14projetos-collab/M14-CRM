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
