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
