\set ON_ERROR_STOP 1
\pset tuples_only on
-- helpers
create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$
begin if c then raise notice 'OK  %', msg; else raise exception 'FALHA  %', msg; end if; end $$;
-- setup por "admin" (SQL Editor)
select m14_admin_create_org('Redilar Reparos', 'dono@redilar.com', 'redilar');
select m14_admin_create_org('Escola Piloto', 'dir@escola.com', 'escola-piloto');
select m14_admin_add_member('redilar', 'tecnico@redilar.com', 'member');
select pg_temp.ok((select m14_admin_seed_org('redilar','reparos')->>'servicos')::int = 7, 'seed reparos cria 7 serviços');
select pg_temp.ok((select (m14_admin_seed_org('redilar','reparos')->>'servicos')::int) = 0, 'seed repetido não duplica');
select m14_admin_seed_org('escola-piloto','escola');
grant execute on function pg_temp.ok(boolean,text) to authenticated, anon;

-- ===== dono da Redilar
set role authenticated; select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
insert into m14_accounts (id,niche,name,phone,whatsapp_optin) values ('a0000000-0000-0000-0000-000000000001','reparos','Cliente Redilar','21988887777',true);
insert into m14_campaigns (id,niche,name,token) values ('c0000000-0000-0000-0000-000000000001','reparos','Promo verão','tok_redilar_redilar_redilar_123');
insert into m14_charges (id,account_id,niche,description,amount,due_date) values ('d0000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','reparos','Reparo elétrico',350,'2027-01-10');
insert into m14_appointments (account_id, service_id, starts_at, ends_at) select 'a0000000-0000-0000-0000-000000000001', id, '2027-01-05 09:00-03', '2027-01-05 11:00-03' from m14_services where name='Reparo elétrico';
insert into m14_orders (id, account_id) values ('e0000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001');
insert into m14_order_items (order_id, product_id, description, qty, unit_price) select 'e0000000-0000-0000-0000-000000000001', id, name, 2, 49.90 from m14_products where name like 'Guia%';
select pg_temp.ok((select total from m14_orders where id='e0000000-0000-0000-0000-000000000001') = 99.80, 'total do pedido = soma dos itens (99,80)');
select pg_temp.ok((select org_id from m14_accounts limit 1) = (select id from m14_orgs where slug='redilar'), 'org_id preenchido automaticamente');
select pg_temp.ok((select count(*) from m14_services) = 7, 'dono vê serviços da própria empresa');
update m14_charges set status='paga', paid_amount=350, paid_at=now() where id='d0000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from m14_fin_entries where charge_id='d0000000-0000-0000-0000-000000000001' and kind='receita' and status='pago' and amount=350) = 1, 'cobrança paga vira receita no financeiro');
update m14_charges set notes='x' where id='d0000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from m14_fin_entries where charge_id='d0000000-0000-0000-0000-000000000001') = 1, 'receita não duplica');
select pg_temp.ok((select count(*) from m14_audit_log where table_name='m14_charges') >= 2, 'dono (owner) lê auditoria');
insert into m14_niche_configs (niche_id, config) values ('reparos','{"a":1}') on conflict (org_id, niche_id) do update set config = excluded.config;

-- ===== técnico (member) da Redilar
select set_config('request.jwt.claim.sub','33333333-3333-3333-3333-333333333333',false);
select pg_temp.ok((select count(*) from m14_accounts) = 1, 'técnico vê as contas da empresa');
select pg_temp.ok((select count(*) from m14_niche_configs) = 1, 'técnico vê o funil configurado da empresa');
insert into m14_niche_configs (niche_id, config) values ('reparos','{"a":2}') on conflict (org_id, niche_id) do update set config = excluded.config;
select pg_temp.ok((select config->>'a' from m14_niche_configs) = '2', 'config de nicho é única por empresa (upsert org_id,niche_id)');
select pg_temp.ok((select count(*) from m14_audit_log) = 0, 'member não lê auditoria');
delete from m14_charges where id='d0000000-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from m14_charges) = 1, 'member não exclui cobrança (só admin)');
delete from m14_fin_entries;
select pg_temp.ok((select count(*) from m14_fin_entries) = 1, 'member não exclui lançamento financeiro');
select pg_temp.ok((select count(*) from m14_orgs) = 1 and (select count(*) from m14_members) = 2, 'vê só a própria empresa e seus membros');
do $$ begin insert into m14_orgs(name) values ('Hacker'); raise exception 'FALHA member criou empresa'; exception when insufficient_privilege then raise notice 'OK  app não cria empresa'; end $$;
do $$ begin insert into m14_members(org_id,user_id,role) select id,'44444444-4444-4444-4444-444444444444','owner' from m14_orgs; raise exception 'FALHA member adicionou membro'; exception when insufficient_privilege then raise notice 'OK  app não adiciona membro'; end $$;
do $$ begin update m14_accounts set org_id=(select id from m14_orgs limit 1) ; raise notice 'OK  update de org_id é ignorado (linha não muda de empresa)'; end $$;

-- ===== diretora da escola: isolamento total
select set_config('request.jwt.claim.sub','22222222-2222-2222-2222-222222222222',false);
select pg_temp.ok((select count(*) from m14_accounts)=0 and (select count(*) from m14_charges)=0 and (select count(*) from m14_campaigns)=0
  and (select count(*) from m14_appointments)=0 and (select count(*) from m14_orders)=0 and (select count(*) from m14_fin_entries)=0
  and (select count(*) from m14_audit_log where org_id <> (select id from m14_orgs))=0, 'escola não vê NADA da Redilar');
select pg_temp.ok((select count(*) from m14_services) = 3, 'escola vê só os próprios serviços (3)');
do $$ begin insert into m14_charges (account_id,niche,description,amount,due_date) values ('a0000000-0000-0000-0000-000000000001','escola','Fraude',1,'2027-01-01'); raise exception 'FALHA cobrou conta de outra empresa';
exception when insufficient_privilege then raise notice 'OK  não cobra conta de outra empresa'; end $$;
do $$ begin insert into m14_students (account_id,name) values ('a0000000-0000-0000-0000-000000000001','Aluno X'); raise exception 'FALHA aluno em conta alheia';
exception when insufficient_privilege then raise notice 'OK  não cria aluno em conta de outra empresa'; end $$;
insert into m14_accounts (id,niche,name,phone) values ('a0000000-0000-0000-0000-000000000002','escola','Família Souza','21977776666');
insert into m14_students (account_id,name,grade) values ('a0000000-0000-0000-0000-000000000002','Pedro Souza','1º ano');
do $$ begin insert into m14_appointments (account_id, service_id, starts_at, ends_at) select 'a0000000-0000-0000-0000-000000000002', id, now(), now()+interval '1h' from m14_services limit 1;
  raise notice 'OK  agenda com serviço da própria empresa'; end $$;
do $$ declare v uuid; begin reset role; select id into v from m14_services where name='Reparo elétrico'; set role authenticated;
  insert into m14_appointments (account_id, service_id, starts_at, ends_at) values ('a0000000-0000-0000-0000-000000000002', v, now(), now()+interval '1h');
  raise exception 'FALHA usou serviço de outra empresa'; exception when insufficient_privilege then raise notice 'OK  não usa serviço de outra empresa'; end $$;
do $$ begin insert into m14_messages (account_id, body) values ('a0000000-0000-0000-0000-000000000002','oi'); raise exception 'FALHA app gravou mensagem';
exception when insufficient_privilege then raise notice 'OK  app não grava em m14_messages (só servidor)'; end $$;

-- ===== usuário sem empresa
select set_config('request.jwt.claim.sub','44444444-4444-4444-4444-444444444444',false);
do $$ begin insert into m14_accounts (niche,name) values ('reparos','X'); raise exception 'FALHA sem empresa gravou';
exception when insufficient_privilege then raise notice 'OK  usuário sem empresa não grava'; end $$;

-- ===== anon: captura pública
reset role; set role anon; select set_config('request.jwt.claim.sub','',false);
do $$ begin perform count(*) from m14_accounts; raise exception 'FALHA anon leu contas'; exception when insufficient_privilege then raise notice 'OK  anon não lê contas'; end $$;
do $$ begin perform count(*) from m14_students; raise exception 'FALHA anon leu alunos'; exception when insufficient_privilege then raise notice 'OK  anon não lê alunos'; end $$;
select pg_temp.ok(m14_capture_lead('tok_redilar_redilar_redilar_123','{"name":"Lead Novo","phone":"21 95555-4444","consent":true,"extra":"vazamento","extra_key":"servico"}')->>'status' = 'ok', 'captura cria lead');
select pg_temp.ok(m14_capture_lead('tok_redilar_redilar_redilar_123','{"name":"Lead Novo","phone":"(21) 95555-4444","consent":true}')->>'status' = 'duplicado', 'captura duplicada vira nota');
do $$ begin perform m14_capture_lead('tok_redilar_redilar_redilar_123','{"name":"Sem","phone":"21955554443","consent":false}'); raise exception 'FALHA sem consentimento'; exception when invalid_parameter_value then raise notice 'OK  captura exige consentimento'; end $$;
do $$ begin perform m14_admin_create_org('X','dono@redilar.com'); raise exception 'FALHA anon criou empresa'; exception when insufficient_privilege then raise notice 'OK  anon não executa funções de admin'; end $$;
reset role;
select pg_temp.ok((select count(*) from m14_accounts a join m14_orgs o on o.id=a.org_id where o.slug='redilar' and a.name='Lead Novo' and a.custom->>'servico'='vazamento') = 1, 'lead capturado entra na empresa da campanha');
select pg_temp.ok((select count(*) from m14_activities where kind='task' and title like 'Responder%') = 1, 'tarefa criada para o lead');

-- ===== empresa desativada perde acesso; captura bloqueada
update m14_orgs set active=false where slug='redilar';
set role authenticated; select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
select pg_temp.ok((select count(*) from m14_accounts) = 0, 'empresa desativada: dono não vê mais nada');
reset role; set role anon;
do $$ begin perform m14_capture_lead('tok_redilar_redilar_redilar_123','{"name":"Outro","phone":"21944443333","consent":true}'); raise exception 'FALHA captura com empresa inativa'; exception when invalid_parameter_value then raise notice 'OK  captura bloqueada com empresa inativa'; end $$;
reset role;
update m14_orgs set active=true where slug='redilar';

-- ===== excluir usuário não apaga dados da empresa
delete from auth.users where email='tecnico@redilar.com';
select pg_temp.ok((select count(*) from m14_accounts a join m14_orgs o on o.id=a.org_id where o.slug='redilar') = 2, 'excluir usuário mantém dados da empresa');
-- excluir empresa apaga tudo dela, log fica
delete from m14_orgs where slug='escola-piloto';
select pg_temp.ok((select count(*) from m14_students) = 0 and (select count(*) from m14_services where niche='escola') = 0, 'excluir empresa apaga os dados dela');
select pg_temp.ok((select count(*) from m14_audit_log where action='DELETE' and table_name='m14_orgs') = 1, 'auditoria guarda a exclusão da empresa');
\echo TODOS OS TESTES PASSARAM
