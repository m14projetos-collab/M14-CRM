\set ON_ERROR_STOP 1
\pset tuples_only on
-- Agenda pública (migração 06). Roda depois do 10_teste_multiempresa.sql, no mesmo banco.
create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$
begin if c then raise notice 'OK  %', msg; else raise exception 'FALHA  %', msg; end if; end $$;
grant execute on function pg_temp.ok(boolean,text) to authenticated, anon;
select m14_admin_create_org('Agenda Teste', 'sem.empresa@x.com', 'agenda-teste');

-- dono configura serviço, horários e link
set role authenticated; select set_config('request.jwt.claim.sub','44444444-4444-4444-4444-444444444444',false);
insert into m14_services (id, niche, name, duration_min, price, bookable) values
  ('5e000000-0000-0000-0000-000000000001','reparos','Visita técnica',60,120,true),
  ('5e000000-0000-0000-0000-000000000002','reparos','Serviço interno',60,null,false);
insert into m14_availability (weekday, start_time, end_time, slot_min) select d, '08:00', '12:00', 60 from generate_series(0,6) d;
insert into m14_booking_links (niche, token, title, min_notice_h, days_ahead, page)
  values ('reparos', 'tok_agenda_teste_agenda_teste_0001', 'Agende sua visita', 0, 14, '{"org":"Agenda Teste Ltda"}');
select pg_temp.ok((select org_id from m14_booking_links) = (select id from m14_orgs where slug='agenda-teste'), 'link recebe a empresa automaticamente');
insert into m14_accounts (id, niche, name, phone) values ('a0000000-0000-0000-0000-0000000000a1','reparos','Cliente Antigo','(21) 97777-1111');
-- ocupa 09:00 do dia de teste (daqui a 3 dias, fuso de São Paulo)
insert into m14_appointments (account_id, service_id, starts_at, ends_at, status)
  select 'a0000000-0000-0000-0000-0000000000a1', '5e000000-0000-0000-0000-000000000001',
         ((now() at time zone 'America/Sao_Paulo')::date + 3 + time '09:00') at time zone 'America/Sao_Paulo',
         ((now() at time zone 'America/Sao_Paulo')::date + 3 + time '10:00') at time zone 'America/Sao_Paulo', 'confirmado';
reset role;
-- outra empresa (Redilar) com horário no mesmo dia/hora não pode bloquear esta
insert into m14_appointments (org_id, account_id, starts_at, ends_at)
  select o.id, a.id, ((now() at time zone 'America/Sao_Paulo')::date + 3 + time '10:00') at time zone 'America/Sao_Paulo',
         ((now() at time zone 'America/Sao_Paulo')::date + 3 + time '11:00') at time zone 'America/Sao_Paulo'
    from m14_orgs o join m14_accounts a on a.org_id = o.id where o.slug = 'redilar' limit 1;

-- visitante anônimo
set role anon; select set_config('request.jwt.claim.sub','',false);
do $$ begin perform count(*) from m14_booking_links; raise exception 'FALHA anon leu links'; exception when insufficient_privilege then raise notice 'OK  anon não lê a tabela de links'; end $$;
do $$ begin perform count(*) from m14_appointments; raise exception 'FALHA anon leu agenda'; exception when insufficient_privilege then raise notice 'OK  anon não lê agendamentos'; end $$;
select pg_temp.ok((select m14_public_booking_info('tok_agenda_teste_agenda_teste_0001')->>'org') = 'Agenda Teste Ltda', 'info pública traz o nome da empresa');
select pg_temp.ok((select jsonb_array_length(m14_public_booking_info('tok_agenda_teste_agenda_teste_0001')->'services')) = 1, 'só serviços com agendamento aparecem (1 de 2)');
select pg_temp.ok(position('Cliente Antigo' in m14_public_booking_info('tok_agenda_teste_agenda_teste_0001')::text) = 0, 'info pública não expõe clientes');
do $$ begin perform m14_public_booking_info('tok_invalido_invalido_invalido_000'); raise exception 'FALHA token inválido'; exception when invalid_parameter_value then raise notice 'OK  token inválido é recusado'; end $$;
select pg_temp.ok(m14_public_slots('tok_agenda_teste_agenda_teste_0001','5e000000-0000-0000-0000-000000000001',(now() at time zone 'America/Sao_Paulo')::date + 3)
  = '["08:00", "10:00", "11:00"]'::jsonb, 'horários livres descontam o ocupado (09:00) e ignoram outra empresa');
select pg_temp.ok(m14_public_slots('tok_agenda_teste_agenda_teste_0001','5e000000-0000-0000-0000-000000000001',(now() at time zone 'America/Sao_Paulo')::date + 30) = '[]'::jsonb, 'fora do prazo do link: sem horários');
do $$ begin perform m14_public_slots('tok_agenda_teste_agenda_teste_0001','5e000000-0000-0000-0000-000000000002',current_date + 3); raise exception 'FALHA serviço interno'; exception when invalid_parameter_value then raise notice 'OK  serviço sem agendamento é recusado'; end $$;
-- reserva
select pg_temp.ok(m14_public_book('tok_agenda_teste_agenda_teste_0001','5e000000-0000-0000-0000-000000000001',
  ((now() at time zone 'America/Sao_Paulo')::date + 3 + time '10:00') at time zone 'America/Sao_Paulo',
  '{"name":"Maria Nova","phone":"21 96666-2222","consent":true,"whatsapp_optin":true,"address":"Rua A, 10"}')->>'status' = 'ok', 'cliente novo agenda 10:00');
do $$ begin perform m14_public_book('tok_agenda_teste_agenda_teste_0001','5e000000-0000-0000-0000-000000000001',
  ((now() at time zone 'America/Sao_Paulo')::date + 3 + time '10:00') at time zone 'America/Sao_Paulo', '{"name":"Outro","phone":"21955550000","consent":true}');
  raise exception 'FALHA reservou horário ocupado'; exception when raise_exception then raise notice 'OK  mesmo horário não pode ser reservado duas vezes'; end $$;
do $$ begin perform m14_public_book('tok_agenda_teste_agenda_teste_0001','5e000000-0000-0000-0000-000000000001',
  ((now() at time zone 'America/Sao_Paulo')::date + 3 + time '10:30') at time zone 'America/Sao_Paulo', '{"name":"Outro","phone":"21955550000","consent":true}');
  raise exception 'FALHA horário fora da grade'; exception when raise_exception then raise notice 'OK  horário fora da grade é recusado'; end $$;
do $$ begin perform m14_public_book('tok_agenda_teste_agenda_teste_0001','5e000000-0000-0000-0000-000000000001',
  ((now() at time zone 'America/Sao_Paulo')::date + 3 + time '11:00') at time zone 'America/Sao_Paulo', '{"name":"Sem","phone":"21955550000","consent":false}');
  raise exception 'FALHA sem consentimento'; exception when invalid_parameter_value then raise notice 'OK  agendamento exige consentimento'; end $$;
select pg_temp.ok(m14_public_book('tok_agenda_teste_agenda_teste_0001','5e000000-0000-0000-0000-000000000001',
  ((now() at time zone 'America/Sao_Paulo')::date + 3 + time '11:00') at time zone 'America/Sao_Paulo',
  '{"name":"Cliente Antigo 2","phone":"21977771111","consent":true}')->>'status' = 'ok', 'cliente já cadastrado agenda 11:00');
reset role;
select pg_temp.ok((select count(*) from m14_accounts where name='Maria Nova' and whatsapp_optin and consent_lgpd and stage=1
  and org_id=(select id from m14_orgs where slug='agenda-teste')) = 1, 'cliente novo criado na empresa certa, com consentimento e opt-in');
select pg_temp.ok((select count(*) from m14_accounts where org_id=(select id from m14_orgs where slug='agenda-teste')) = 2, 'telefone repetido reaproveita o cliente (sem duplicar)');
select pg_temp.ok((select count(*) from m14_appointments where source='autoagendamento' and status='pendente') = 2, 'pedidos entram como pendentes de confirmação');
select pg_temp.ok((select count(*) from m14_activities where title like 'Confirmar agendamento:%') = 2, 'tarefa "Confirmar agendamento" criada');
-- link desativado
update m14_booking_links set active=false where token='tok_agenda_teste_agenda_teste_0001';
set role anon;
do $$ begin perform m14_public_booking_info('tok_agenda_teste_agenda_teste_0001'); raise exception 'FALHA link desativado'; exception when invalid_parameter_value then raise notice 'OK  link desativado para de funcionar'; end $$;
reset role;

-- cobrança paga → receita (mesmo id), pedido pago, NFS-e registrada; estorno volta tudo
set role authenticated; select set_config('request.jwt.claim.sub','44444444-4444-4444-4444-444444444444',false);
insert into m14_charges (id, account_id, niche, description, amount, due_date) values ('d0000000-0000-0000-0000-0000000000a1','a0000000-0000-0000-0000-0000000000a1','reparos','Pedido #A1',80,current_date);
insert into m14_orders (id, account_id, charge_id) values ('e0000000-0000-0000-0000-0000000000a1','a0000000-0000-0000-0000-0000000000a1','d0000000-0000-0000-0000-0000000000a1');
update m14_charges set status='paga', paid_amount=80, paid_at=now() where id='d0000000-0000-0000-0000-0000000000a1';
select pg_temp.ok((select count(*) from m14_fin_entries where id='d0000000-0000-0000-0000-0000000000a1' and charge_id=id and status='pago') = 1, 'receita usa o mesmo id da cobrança (app e banco não duplicam)');
select pg_temp.ok((select status from m14_orders where id='e0000000-0000-0000-0000-0000000000a1') = 'pago', 'pedido ligado passa a pago');
insert into m14_fin_entries (id, kind, charge_id, account_id, description, amount, status, paid_at) values ('d0000000-0000-0000-0000-0000000000a1','receita','d0000000-0000-0000-0000-0000000000a1','a0000000-0000-0000-0000-0000000000a1','Pedido #A1',80,'pago',current_date)
  on conflict (id) do update set description = excluded.description;
select pg_temp.ok((select count(*) from m14_fin_entries where charge_id='d0000000-0000-0000-0000-0000000000a1') = 1, 'upsert do app sobre a receita não duplica');
update m14_charges set nfse_number='2027/15' where id='d0000000-0000-0000-0000-0000000000a1';
select pg_temp.ok((select count(*) from m14_fiscal_docs where id='d0000000-0000-0000-0000-0000000000a1' and number='2027/15' and status='emitida') = 1, 'número da NFS-e vira registro fiscal');
update m14_charges set status='aberta', paid_amount=null, paid_at=null where id='d0000000-0000-0000-0000-0000000000a1';
select pg_temp.ok((select status from m14_fin_entries where id='d0000000-0000-0000-0000-0000000000a1') = 'cancelado'
  and (select status from m14_orders where id='e0000000-0000-0000-0000-0000000000a1') = 'aberto', 'estorno cancela a receita e reabre o pedido');
-- aluno na cobrança: só da mesma empresa
do $$ begin insert into m14_charges (account_id, niche, description, amount, due_date, student_id)
  select 'a0000000-0000-0000-0000-0000000000a1','reparos','X',1,current_date, id from m14_students limit 1;
  if not found then raise notice 'OK  (sem alunos de outra empresa para testar)'; else raise exception 'FALHA aluno de outra empresa'; end if;
  exception when insufficient_privilege then raise notice 'OK  cobrança não aceita aluno de outra empresa'; end $$;
reset role;
\echo TODOS OS TESTES DA AGENDA PASSARAM
