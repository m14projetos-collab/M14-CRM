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
