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
