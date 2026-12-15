\set ON_ERROR_STOP 1
\pset tuples_only on
-- Automações no servidor (migração 09). Roda depois do 40 (usa a empresa Redilar do teste 10; dono = 1111).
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

-- dados: como o dono da Redilar (o gatilho preenche org_id)
set role authenticated; select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
insert into m14_accounts (id, niche, name, stage, created_at, last_touch_at) values
  ('a9000000-0000-0000-0000-000000000001', 'reparos', 'Auto Follow-up', 2, now() - interval '3 days', now() - interval '1 day'),
  ('a9000000-0000-0000-0000-000000000002', 'reparos', 'Auto Parado', 3, now() - interval '40 days', now() - interval '20 days'),
  ('a9000000-0000-0000-0000-000000000003', 'reparos', 'Auto Recente', 2, now(), now()),
  ('a9000000-0000-0000-0000-000000000004', 'bamba', 'Auto Cliente Bamba', 5, now() - interval '60 days', now() - interval '25 days'),
  ('a9000000-0000-0000-0000-000000000005', 'reparos', 'Auto Perdido', 0, now() - interval '60 days', now() - interval '60 days');
update m14_accounts set custom = jsonb_build_object('ultimo_pedido', to_char((now() at time zone 'America/Sao_Paulo')::date - 30, 'YYYY-MM-DD')) where id = 'a9000000-0000-0000-0000-000000000004';
insert into m14_activities (id, account_id, niche, kind, title, due_date) values
  ('b9000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-000000000001', 'reparos', 'task', 'Ligar de volta', (now() at time zone 'America/Sao_Paulo')::date - 2),
  ('b9000000-0000-0000-0000-000000000003', 'a9000000-0000-0000-0000-000000000003', 'reparos', 'task', 'Mandar orçamento', (now() at time zone 'America/Sao_Paulo')::date + 2);
select pg_temp.err($q$insert into m14_notifications (org_id, rule, dedupe_key, title) select id, 'followup', 'x', 'x' from m14_orgs where slug = 'redilar'$q$, 'usuário não cria notificação pela API');
select pg_temp.err($q$select m14_run_automations()$q$, 'usuário não roda o motor de todas as empresas');
select pg_temp.err($q$select m14_run_automations_org((select id from m14_orgs where slug = 'redilar'))$q$, 'usuário não roda o motor de uma empresa escolhida');
reset role;
set role anon;
select pg_temp.err($q$select * from m14_notifications$q$, 'anônimo não lê notificações');
select pg_temp.err($q$select m14_run_automations_now()$q$, 'anônimo não roda automações');
reset role;

-- 1. rodada do agendador (como o pg_cron faz)
select pg_temp.ok(m14_run_automations() >= 4, 'agendador cria os avisos');
select pg_temp.ok((select count(*) from m14_notifications where dedupe_key = 'followup:b9000000-0000-0000-0000-000000000001') = 1, 'follow-up vencido gera aviso');
select pg_temp.ok((select count(*) from m14_notifications where rule = 'stalled' and account_id = 'a9000000-0000-0000-0000-000000000002') = 1, 'negócio parado há 20 dias gera aviso (prazo 14)');
select pg_temp.ok((select count(*) from m14_notifications where rule = 'no_next' and account_id = 'a9000000-0000-0000-0000-000000000002') = 1, 'oportunidade sem tarefa gera aviso de sem próxima ação');
select pg_temp.ok((select count(*) from m14_notifications where account_id = 'a9000000-0000-0000-0000-000000000003') = 0, 'oportunidade recente com tarefa futura não gera aviso');
select pg_temp.ok((select count(*) from m14_notifications where rule = 'reorder' and account_id = 'a9000000-0000-0000-0000-000000000004') = 1, 'cliente Bamba (fase 5) com pedido há 30 dias gera recompra');
select pg_temp.ok((select count(*) from m14_notifications where account_id = 'a9000000-0000-0000-0000-000000000004' and rule in ('stalled','no_next')) = 0, 'cliente Bamba na fase 5 não conta como oportunidade aberta');
select pg_temp.ok((select count(*) from m14_notifications where account_id = 'a9000000-0000-0000-0000-000000000005') = 0, 'perdido não gera aviso');

-- 2. dedupe: rodar de novo não repete
select pg_temp.ok((select m14_run_automations_org(id) from m14_orgs where slug = 'redilar') = 0, 'segunda rodada não cria avisos repetidos');
select pg_temp.ok((select count(*) from m14_automation_runs where org_id = (select id from m14_orgs where slug = 'redilar')) = 2, 'histórico de execuções registrado');

-- 3. novo toque reabre o ciclo de "parado" só quando parar de novo
update m14_accounts set last_touch_at = now() - interval '15 days' where id = 'a9000000-0000-0000-0000-000000000002';
select m14_run_automations_org(id) from m14_orgs where slug = 'redilar';
select pg_temp.ok((select count(*) from m14_notifications where rule = 'stalled' and account_id = 'a9000000-0000-0000-0000-000000000002') = 2, 'novo período parado gera um novo aviso, uma vez');

-- 4. configuração: prazos e regras desligadas; só admin grava
insert into auth.users (id, email) values ('a9999999-0000-0000-0000-000000000001', 'membro.auto@redilar.com') on conflict do nothing;
insert into m14_members (org_id, user_id, role) select id, 'a9999999-0000-0000-0000-000000000001', 'member' from m14_orgs where slug = 'redilar' on conflict (org_id, user_id) do update set role = 'member';
set role authenticated; select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
insert into m14_automation_settings (org_id, stalled_days, reorder, timezone) select id, 30, false, 'America/Manaus' from m14_orgs where slug = 'redilar';
select pg_temp.ok((select stalled_days from m14_automation_settings) = 30, 'dono grava os prazos');
select pg_temp.err($q$update m14_automation_settings set timezone = 'drop table x;' $q$, 'fuso inválido é recusado');
-- membro comum lê mas não altera
select set_config('request.jwt.claim.sub','a9999999-0000-0000-0000-000000000001',false);
select pg_temp.ok((select count(*) from m14_automation_settings) = 1, 'membro lê a configuração');
update m14_automation_settings set stalled_days = 1;
select pg_temp.ok((select stalled_days from m14_automation_settings) = 30, 'membro não altera a configuração (RLS)');
select pg_temp.err($q$select m14_run_automations_now()$q$, 'membro comum não roda as automações');
select pg_temp.ok((select count(*) from m14_notifications) >= 5, 'membro vê os avisos da empresa');
update m14_notifications set read_at = now() where rule = 'followup';
select pg_temp.ok((select count(*) from m14_notifications where read_at is not null) = 1, 'membro marca aviso como lido');
select pg_temp.err($q$update m14_notifications set title = 'x'$q$, 'membro não altera o texto do aviso');
select pg_temp.err($q$delete from m14_notifications$q$, 'membro não apaga avisos');
-- outra empresa não vê
select set_config('request.jwt.claim.sub','55555555-5555-5555-5555-555555555555',false);
select pg_temp.ok((select count(*) from m14_notifications where org_id = (select id from m14_orgs where slug = 'redilar')) = 0, 'outra empresa não vê os avisos da Redilar');
-- dono roda agora pelo app; recompra desligada não gera
select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
update m14_accounts set custom = jsonb_build_object('ultimo_pedido', to_char((now() at time zone 'America/Sao_Paulo')::date - 40, 'YYYY-MM-DD')) where id = 'a9000000-0000-0000-0000-000000000004';
select pg_temp.ok(m14_run_automations_now() >= 0, 'dono roda as automações pelo app');
select pg_temp.ok((select count(*) from m14_notifications where rule = 'reorder') = 1, 'regra de recompra desligada não cria aviso novo');
select pg_temp.ok((select source from m14_automation_runs order by id desc limit 1) = 'manual', 'execução manual fica no histórico');
reset role;

-- 5. empresa inativa não roda
update m14_orgs set active = false where slug = 'redilar';
select pg_temp.ok((select m14_run_automations_org(id) from m14_orgs where slug = 'redilar') = 0, 'empresa inativa não gera avisos');
update m14_orgs set active = true where slug = 'redilar';

\echo 'TODOS OS TESTES DAS AUTOMACOES PASSARAM'
