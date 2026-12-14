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
