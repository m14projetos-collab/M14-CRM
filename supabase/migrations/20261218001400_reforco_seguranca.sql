-- M14 Plataforma — 14: reforço de segurança (auditoria de 18/12/2026). Seguro para rodar mais de uma vez.
-- Não apaga dados nem muda regras de acesso das telas; só fecha brechas pequenas apontadas pelo Security Advisor.

-- 1) m14_default_org(p_user): qualquer usuário logado podia perguntar a empresa de OUTRO usuário (sabendo o id dele).
--    Agora só responde para o próprio login. Dentro do banco (migrações, SQL Editor, gatilhos sem login) segue igual.
create or replace function public.m14_default_org(p_user uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select m.org_id from public.m14_members m join public.m14_orgs o on o.id = m.org_id
   where m.user_id = p_user and o.active
     and ((select auth.uid()) is null or p_user = (select auth.uid()))
   order by m.created_at, m.org_id limit 1;
$$;
revoke all on function public.m14_default_org(uuid) from public, anon;
grant execute on function public.m14_default_org(uuid) to authenticated;

-- 2) Funções auxiliares de validação não precisam ser chamadas por visitante sem login (anon) pela API.
do $$
declare f text;
begin
  foreach f in array array['public.m14_kv_area(text)', 'public.m14_valid_perms(jsonb)', 'public.m14_valid_theme(jsonb)'] loop
    if to_regprocedure(f) is not null then
      execute format('revoke execute on function %s from public, anon', f);
      execute format('grant execute on function %s to authenticated, service_role', f);
    end if;
  end loop;
end $$;

-- 3) Nenhuma tabela nova do M14 pode nascer sem RLS: quem rodar este arquivo é avisado se existir alguma.
do $$
declare r record;
begin
  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'm14\_%' and not c.relrowsecurity loop
    raise warning 'Tabela % está SEM RLS: ative antes de usar (alter table public.% enable row level security).', r.relname, r.relname;
  end loop;
end $$;
