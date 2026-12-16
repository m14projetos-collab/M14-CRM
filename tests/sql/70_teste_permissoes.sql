\set ON_ERROR_STOP 1
\pset tuples_only on
-- Permissões por pessoa, cargos e matrícula (migração 11). Roda depois do 60 (usa Redilar: dono 1111 e membro a9999999; Escola Sol: professor 6666).
create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$
begin if c then raise notice 'OK  %', msg; else raise exception 'FALHA  %', msg; end if; end $$;
create or replace function pg_temp.err(q text, msg text) returns void language plpgsql as $$
begin
  execute q;
  raise exception 'FALHA (passou sem erro)  %', msg using errcode = 'P0099';
exception when sqlstate 'P0099' then raise;
when others then raise notice 'OK  % [%]', msg, left(sqlerrm, 70);
end $$;
grant execute on function pg_temp.ok(boolean,text), pg_temp.err(text,text) to authenticated, anon;

-- 1. matrícula: todos têm, é única por empresa e não muda
select pg_temp.ok((select count(*) from m14_members where matricula is null) = 0, 'todos os membros têm matrícula');
select pg_temp.ok((select count(*) from (select org_id, matricula from m14_members group by 1,2 having count(*) > 1) d) = 0, 'matrícula é única por empresa');
select pg_temp.ok((select matricula from m14_members where user_id = '11111111-1111-1111-1111-111111111111') = 'M0001', 'dono da empresa é a matrícula M0001');
update m14_members set matricula = 'X9999' where user_id = 'a9999999-0000-0000-0000-000000000001';
select pg_temp.ok((select matricula from m14_members where user_id = 'a9999999-0000-0000-0000-000000000001') = 'M0003', 'a matrícula não muda por atualização');

-- dados de apoio (como dono)
set role authenticated; select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
insert into m14_accounts (id, name, niche, stage) values ('c0000000-0000-0000-0000-000000000070', 'Cliente Permissões', 'reparos', 1);
insert into m14_products (id, name, stock, price) values ('d0000000-0000-0000-0000-000000000070', 'Produto teste permissões', 10, 5);
insert into m14_charges (account_id, description, amount, due_date) values ('c0000000-0000-0000-0000-000000000070', 'Cobrança perm', 100, current_date);
insert into m14_kv (key, value) values ('m14_leadpool_reparos', '{"x":1}'), ('m14_route_state', '{"y":1}'), ('m14_goals', '{"z":1}');
reset role;

-- 2. membro antigo (perms nulo) continua com acesso total
set role authenticated; select set_config('request.jwt.claim.sub','a9999999-0000-0000-0000-000000000001',false);
select pg_temp.ok((select count(*) from m14_accounts where id = 'c0000000-0000-0000-0000-000000000070') = 1, 'membro sem restrição continua vendo tudo');
select pg_temp.ok((select count(*) from m14_charges) >= 1 and (select count(*) from m14_kv) >= 3, 'membro sem restrição vê cobranças e chaves');
reset role;

-- 3. dono restringe: comercial edita, estoque só vê, financeiro nenhum, campo/captação nenhum
set role authenticated; select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
select m14_set_member_access('a9999999-0000-0000-0000-000000000001', 'vendedor', '{"comercial":"edit","estoque":"view","relatorios":"view"}'::jsonb);
select pg_temp.err($q$select m14_set_member_access('a9999999-0000-0000-0000-000000000001', 'x', '{"comercial":"tudo"}'::jsonb)$q$, 'nível inválido é recusado');
select pg_temp.err($q$select m14_set_member_access('a9999999-0000-0000-0000-000000000001', 'x', '{"inventada":"edit"}'::jsonb)$q$, 'área inexistente é recusada');
select pg_temp.err($q$select m14_set_member_access('11111111-1111-1111-1111-111111111111', 'x', '{}'::jsonb)$q$, 'ninguém muda o próprio acesso');
reset role;
select pg_temp.ok((select cargo from m14_members where user_id = 'a9999999-0000-0000-0000-000000000001') = 'vendedor', 'cargo gravado');

set role authenticated; select set_config('request.jwt.claim.sub','a9999999-0000-0000-0000-000000000001',false);
select pg_temp.ok((select count(*) from m14_accounts where id = 'c0000000-0000-0000-0000-000000000070') = 1, 'comercial=edit: vê a conta');
update m14_accounts set notes = 'editado pelo vendedor' where id = 'c0000000-0000-0000-0000-000000000070';
select pg_temp.ok((select notes from m14_accounts where id = 'c0000000-0000-0000-0000-000000000070') = 'editado pelo vendedor', 'comercial=edit: altera a conta');
insert into m14_activities (account_id, kind, title) values ('c0000000-0000-0000-0000-000000000070', 'note', 'registro do vendedor');
select pg_temp.ok((select count(*) from m14_activities where title = 'registro do vendedor') = 1, 'comercial=edit: registra atividade');
select pg_temp.ok((select count(*) from m14_products) >= 1, 'estoque=view: vê produtos');
update m14_products set stock = 999 where id = 'd0000000-0000-0000-0000-000000000070';
select pg_temp.err($q$insert into m14_products (name, price) values ('Produto novo', 1)$q$, 'estoque=view: não cria produto');
select pg_temp.ok((select count(*) from m14_charges) = 0, 'financeiro sem acesso: não vê cobranças');
select pg_temp.err($q$insert into m14_charges (account_id, description, amount, due_date) values ('c0000000-0000-0000-0000-000000000070', 'x', 1, current_date)$q$, 'financeiro sem acesso: não cria cobrança');
select pg_temp.ok((select count(*) from m14_fin_entries) = 0 and (select count(*) from m14_campaigns) = 0, 'financeiro e campanhas sem acesso: nada aparece');
select pg_temp.ok((select count(*) from m14_kv where key = 'm14_goals') = 1, 'chave de metas (comercial) aparece');
select pg_temp.ok((select count(*) from m14_kv where key in ('m14_leadpool_reparos','m14_route_state')) = 0, 'leads captados (captação) e roteiro (campo) não aparecem');
select pg_temp.err($q$insert into m14_kv (key, value) values ('m14_leadpool_reparos', '{"hack":1}')$q$, 'sem captação: não grava leads');
reset role;
select pg_temp.ok((select stock from m14_products where id = 'd0000000-0000-0000-0000-000000000070') = 10, 'estoque=view: a alteração de estoque não passou');
select pg_temp.ok((select value from m14_kv where key = 'm14_leadpool_reparos' and org_id = (select id from m14_orgs where slug='redilar')) = '{"x":1}'::jsonb, 'leads do dono intactos');

-- 4. membro restrito não consegue se promover nem mexer em acesso
set role authenticated; select set_config('request.jwt.claim.sub','a9999999-0000-0000-0000-000000000001',false);
select pg_temp.err($q$select m14_set_member_access('a9999999-0000-0000-0000-000000000001', 'x', null)$q$, 'membro não define o próprio acesso');
select pg_temp.err($q$update m14_members set perms = null where user_id = 'a9999999-0000-0000-0000-000000000001'$q$, 'membro não altera as próprias restrições direto na tabela');
reset role;
select pg_temp.ok((select perms is not null from m14_members where user_id = 'a9999999-0000-0000-0000-000000000001'), 'membro não zera as próprias restrições por update direto');

-- 5. dono vê tudo sempre; lista da equipe traz matrícula, cargo e permissões
set role authenticated; select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
select pg_temp.ok((select count(*) from m14_charges) >= 1 and (select count(*) from m14_kv) >= 3, 'dono vê tudo');
select pg_temp.ok((select count(*) from m14_org_members() where matricula is not null and cargo = 'vendedor' and perms is not null) = 1, 'm14_org_members devolve matrícula, cargo e permissões');
reset role;

-- 6. outra empresa continua isolada e professor continua só com a escola
set role authenticated; select set_config('request.jwt.claim.sub','44444444-4444-4444-4444-444444444444',false);
select pg_temp.ok((select count(*) from m14_accounts where id = 'c0000000-0000-0000-0000-000000000070') = 0, 'outra empresa não vê a conta');
reset role;
set role authenticated; select set_config('request.jwt.claim.sub','66666666-6666-6666-6666-666666666666',false);
select pg_temp.ok((select count(*) from m14_accounts) = 0 and (select count(*) from m14_charges) = 0, 'professor segue sem ver clientes e cobranças');
select pg_temp.ok(public.m14_can((select org_id from m14_members where user_id = '66666666-6666-6666-6666-666666666666'), 'escola', 'write'), 'professor continua podendo lançar chamada (escola)');
reset role;

-- 7. auditoria registra a matrícula de quem alterou
select pg_temp.ok((select count(*) from m14_audit_log where table_name = 'm14_accounts' and action = 'UPDATE' and matricula = 'M0003') >= 1, 'auditoria guarda a matrícula de quem alterou a conta');
select pg_temp.ok((select count(*) from m14_audit_log where table_name = 'm14_activities' and matricula = 'M0003') >= 1, 'atividades também são auditadas com matrícula');

-- 8. convite carrega cargo e permissões; ao aceitar entram no vínculo e a matrícula é gerada
insert into auth.users (id, email, email_confirmed_at) values ('bbbbbbbb-0000-0000-0000-000000000070', 'tecnico@redilar.com', now());
set role authenticated; select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
insert into m14_invites (email, role, cargo, perms) values ('tecnico@redilar.com', 'member', 'tecnico_manutencao', '{"operacao":"edit","campo":"edit"}'::jsonb);
reset role;
set role authenticated; select set_config('request.jwt.claim.sub','bbbbbbbb-0000-0000-0000-000000000070',false);
select m14_accept_invites();
reset role;
select pg_temp.ok((select cargo = 'tecnico_manutencao' and perms ->> 'operacao' = 'edit' and matricula = 'M0004' from m14_members where user_id = 'bbbbbbbb-0000-0000-0000-000000000070'), 'convite aceito: entra com cargo, permissões e a próxima matrícula (M0004)');
set role authenticated; select set_config('request.jwt.claim.sub','bbbbbbbb-0000-0000-0000-000000000070',false);
select pg_temp.ok((select count(*) from m14_accounts) = 0, 'técnico sem comercial não vê clientes');
select pg_temp.ok((select count(*) from m14_kv where key = 'm14_route_state') = 1, 'técnico com campo vê o roteiro');
reset role;
\echo TODOS OS TESTES DE PERMISSOES PASSARAM
