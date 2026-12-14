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
