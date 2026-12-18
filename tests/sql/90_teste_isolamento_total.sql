-- Varredura de isolamento: para TODA tabela do M14 com org_id, um usuário da empresa A não lê, não altera e não apaga
-- nada da empresa B; visitante sem login (anon) não lê nada. Também confere que nenhuma tabela public está sem RLS.
-- Rode depois do SQL completo (stub local de auth em tests/sql/00).
\set ON_ERROR_STOP 1
\pset tuples_only on
create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$
begin if c then raise notice 'OK  %', msg; else raise exception 'FALHA  %', msg; end if; end $$;
grant execute on function pg_temp.ok(boolean,text) to authenticated, anon;

-- duas empresas de nichos diferentes, cada uma com dados em várias tabelas
insert into auth.users(id,email) values ('a1111111-0000-0000-0000-000000000001','dono.a@teste.local'),('b2222222-0000-0000-0000-000000000002','dono.b@teste.local') on conflict do nothing;
select m14_admin_create_org('Empresa A (advocacia)', 'dono.a@teste.local', 'iso-a');
select m14_admin_create_org('Empresa B (bamba)', 'dono.b@teste.local', 'iso-b');
select m14_admin_seed_org('iso-a','advocacia');
select m14_admin_seed_org('iso-b','bamba');
select m14_admin_seed_org('iso-b','reparos');

set role authenticated;
select set_config('request.jwt.claim.sub','b2222222-0000-0000-0000-000000000002',false);
insert into m14_accounts (id,niche,name,phone,notes) values ('bb000000-0000-0000-0000-000000000001','bamba','Cliente sigiloso B','21900000000','dado sensível');
insert into m14_activities (account_id,niche,kind,title) values ('bb000000-0000-0000-0000-000000000001','bamba','note','nota interna B');
insert into m14_campaigns (niche,name,token) values ('bamba','Campanha B','tok_iso_b_iso_b_iso_b_iso_b_1234');
insert into m14_charges (account_id,niche,description,amount,due_date) values ('bb000000-0000-0000-0000-000000000001','bamba','Cobrança B',10,'2027-01-10');
insert into m14_orders (id,account_id) values ('bb000000-0000-0000-0000-0000000000e1','bb000000-0000-0000-0000-000000000001');
insert into m14_kv (key,value) values ('m14_leads_v1','{"x":1}'::jsonb) on conflict do nothing;
insert into m14_invites (email,role) values ('novo.b@teste.local','member');
reset role;

-- A também tem dados (para o teste de "A vê só o seu" não passar com tabela vazia)
set role authenticated;
select set_config('request.jwt.claim.sub','a1111111-0000-0000-0000-000000000001',false);
insert into m14_accounts (niche,name,notes) values ('advocacia','Cliente A','sigilo advocatício');
reset role;

-- varredura genérica
do $$
declare
  t text; a uuid; b uuid; n_b int; n int; leaks text := ''; tested int := 0; with_b int := 0;
begin
  select id into a from public.m14_orgs where slug = 'iso-a';
  select id into b from public.m14_orgs where slug = 'iso-b';
  for t in select c.table_name from information_schema.columns c join information_schema.tables x using (table_schema, table_name)
            where c.table_schema = 'public' and c.column_name = 'org_id' and x.table_type = 'BASE TABLE' order by 1 loop
    execute format('select count(*) from public.%I where org_id = $1', t) into n_b using b;   -- como dono do banco (sem RLS)
    if n_b > 0 then with_b := with_b + 1; end if;
    tested := tested + 1;
    perform set_config('request.jwt.claim.sub', 'a1111111-0000-0000-0000-000000000001', true);
    execute 'set local role authenticated';
    begin
      execute format('select count(*) from public.%I where org_id is distinct from $1', t) into n using a;
      if n > 0 then leaks := leaks || format(' %s: lê %s linha(s) de outra empresa;', t, n); end if;
      begin
        execute format('update public.%I set org_id = org_id where org_id = $1', t) using b;
        get diagnostics n = row_count;
        if n > 0 then leaks := leaks || format(' %s: altera %s linha(s) de B;', t, n); end if;
      exception when insufficient_privilege or check_violation or raise_exception then null; end;
      begin
        execute format('delete from public.%I where org_id = $1', t) using b;
        get diagnostics n = row_count;
        if n > 0 then leaks := leaks || format(' %s: apaga %s linha(s) de B;', t, n); end if;
      exception when insufficient_privilege or foreign_key_violation or raise_exception then null; end;
    exception when insufficient_privilege then null;   -- tabela sem acesso nenhum para o usuário: isolado
    end;
    execute 'reset role';
    -- visitante sem login
    execute 'set local role anon';
    begin
      execute format('select count(*) from public.%I', t) into n;
      if n > 0 then leaks := leaks || format(' %s: visitante sem login lê %s linha(s);', t, n); end if;
    exception when insufficient_privilege then null;
    end;
    execute 'reset role';
  end loop;
  perform pg_temp.ok(leaks = '', 'nenhum vazamento entre empresas em ' || tested || ' tabelas com org_id (' || with_b || ' com dados de B)' || coalesce(nullif(':' || leaks, ':'), ''));
  perform pg_temp.ok(with_b >= 10, 'a varredura teve dados reais de B em ' || with_b || ' tabelas');
end $$;

-- dados de B continuam lá (nada foi apagado pela tentativa de A)
select pg_temp.ok((select count(*) from m14_accounts where id = 'bb000000-0000-0000-0000-000000000001') = 1, 'conta de B intacta após tentativas de A');

-- nenhuma tabela public sem RLS
select pg_temp.ok(not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity), 'todas as tabelas do schema public têm RLS');
-- nenhuma política "aberta" (using true) para quem não é admin do banco
select pg_temp.ok(not exists (select 1 from pg_policies where schemaname = 'public' and (qual = 'true' or with_check = 'true') and ('anon' = any(roles) or 'public' = any(roles))), 'nenhuma política libera tudo para visitante');
-- funções privilegiadas (security definer) sempre com search_path fixo
select pg_temp.ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')), 'toda função security definer tem search_path fixo');
-- empresa de outro usuário não é revelada
set role authenticated;
select set_config('request.jwt.claim.sub','a1111111-0000-0000-0000-000000000001',false);
select pg_temp.ok(m14_default_org('b2222222-0000-0000-0000-000000000002'::uuid) is null, 'm14_default_org não revela a empresa de outro usuário');
select pg_temp.ok(m14_default_org('a1111111-0000-0000-0000-000000000001'::uuid) = (select id from m14_orgs where slug = 'iso-a'), 'm14_default_org responde para o próprio login');
reset role;
-- só funções públicas de propósito ficam abertas para visitante (captura e agendamento, com token)
select pg_temp.ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute') and p.proname not in ('m14_capture_lead','m14_public_book','m14_public_booking_info','m14_public_slots')), 'visitante só executa as 4 funções públicas com token');
\echo TODOS OS TESTES DE ISOLAMENTO PASSARAM
