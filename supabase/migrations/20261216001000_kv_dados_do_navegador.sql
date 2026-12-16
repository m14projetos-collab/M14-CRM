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
