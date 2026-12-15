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
