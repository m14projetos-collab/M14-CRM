\set ON_ERROR_STOP 1
\pset tuples_only on
-- Equipe, papel professor, turmas, presença e Hub do dono da plataforma (migração 07). Roda depois do 20.
create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$
begin if c then raise notice 'OK  %', msg; else raise exception 'FALHA  %', msg; end if; end $$;
grant execute on function pg_temp.ok(boolean,text) to authenticated, anon;
insert into auth.users values ('55555555-5555-5555-5555-555555555555','dona@escolasol.com'),
  ('66666666-6666-6666-6666-666666666666','ana.prof@escolasol.com'),
  ('77777777-7777-7777-7777-777777777777','beto.prof@escolasol.com'),
  ('88888888-8888-8888-8888-888888888888','michel@m14.com') on conflict do nothing;
select m14_admin_create_org('Escola Sol', 'dona@escolasol.com', 'escola-sol');
select m14_admin_add_member('escola-sol', 'ana.prof@escolasol.com', 'professor');
select m14_admin_add_member('escola-sol', 'beto.prof@escolasol.com', 'professor');
do $$ begin perform m14_admin_add_member('escola-sol', 'beto.prof@escolasol.com', 'diretor'); raise exception 'FALHA papel inválido'; exception when raise_exception then raise notice 'OK  papel inválido é recusado'; end $$;

-- dona cadastra equipe, turmas, família, alunos
set role authenticated; select set_config('request.jwt.claim.sub','55555555-5555-5555-5555-555555555555',false);
insert into m14_staff (id, name, job, contract, weekly_hours, login_user_id) values
  ('5a000000-0000-0000-0000-000000000001','Ana Lima','professor','clt',40,'66666666-6666-6666-6666-666666666666'),
  ('5a000000-0000-0000-0000-000000000002','Beto Reis','professor','horista',20,'77777777-7777-7777-7777-777777777777'),
  ('5a000000-0000-0000-0000-000000000003','Carla Secretaria','secretaria','clt',44,null);
insert into m14_classes (id, name, grade, shift, school_year, teacher_id) values
  ('c1000000-0000-0000-0000-000000000001','1º A','1º ano','manha',2027,'5a000000-0000-0000-0000-000000000001'),
  ('c1000000-0000-0000-0000-000000000002','2º A','2º ano','tarde',2027,'5a000000-0000-0000-0000-000000000002');
insert into m14_accounts (id, niche, name, phone) values ('a0000000-0000-0000-0000-0000000000f1','escola','Família Costa','21966665555');
insert into m14_students (id, account_id, name, class_id, guardian_consent_at, guardian_consent_by) values
  ('57000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-0000000000f1','Lia Costa','c1000000-0000-0000-0000-000000000001', now(), 'Mãe (Família Costa)'),
  ('57000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-0000000000f1','Rui Costa','c1000000-0000-0000-0000-000000000002', now(), 'Mãe (Família Costa)');
insert into m14_charges (account_id, niche, description, amount, due_date) values ('a0000000-0000-0000-0000-0000000000f1','escola','Mensalidade',900,current_date - 5);
select pg_temp.ok((select count(*) from m14_staff) = 3 and (select org_id from m14_classes limit 1) = (select id from m14_orgs where slug='escola-sol'), 'equipe e turmas na empresa certa');
reset role;

-- professora Ana: só a turma dela
set role authenticated; select set_config('request.jwt.claim.sub','66666666-6666-6666-6666-666666666666',false);
select pg_temp.ok((select count(*) from m14_classes) = 1 and (select name from m14_classes) = '1º A', 'professora vê só a própria turma');
select pg_temp.ok((select count(*) from m14_students) = 1 and (select name from m14_students) = 'Lia Costa', 'professora vê só os alunos da turma dela');
select pg_temp.ok((select count(*) from m14_accounts) = 0 and (select count(*) from m14_charges) = 0 and (select count(*) from m14_fin_entries) = 0, 'professora não vê famílias, cobranças nem financeiro');
select pg_temp.ok((select count(*) from m14_staff) = 1, 'professora vê só o próprio cadastro na equipe');
select pg_temp.ok((select role from m14_members) = 'professor' and (select count(*) from m14_orgs) = 1, 'professora lê o próprio papel e a empresa');
insert into m14_attendance (class_id, student_id, staff_id, day, status) values
  ('c1000000-0000-0000-0000-000000000001','57000000-0000-0000-0000-000000000001','5a000000-0000-0000-0000-000000000001', current_date, 'presente');
insert into m14_attendance (class_id, student_id, day, status) values
  ('c1000000-0000-0000-0000-000000000001','57000000-0000-0000-0000-000000000001', current_date, 'falta')
  on conflict (class_id, student_id, day) do update set status = excluded.status;
select pg_temp.ok((select status from m14_attendance) = 'falta' and (select count(*) from m14_attendance) = 1, 'professora lança e corrige a chamada (uma por aluno/dia)');
do $$ begin insert into m14_attendance (class_id, student_id, day, status) values ('c1000000-0000-0000-0000-000000000002','57000000-0000-0000-0000-000000000002', current_date, 'presente');
  raise exception 'FALHA lançou em turma alheia'; exception when insufficient_privilege then raise notice 'OK  professora não lança presença em turma de outro professor'; end $$;
do $$ begin insert into m14_attendance (class_id, student_id, day, status) values ('c1000000-0000-0000-0000-000000000001','57000000-0000-0000-0000-000000000002', current_date - 1, 'presente');
  raise exception 'FALHA aluno de outra turma'; exception when insufficient_privilege then raise notice 'OK  não marca presença de aluno que ela não vê'; end $$;
do $$ begin insert into m14_attendance (class_id, student_id, day, status) values ('c1000000-0000-0000-0000-000000000001','57000000-0000-0000-0000-000000000001', current_date + 30, 'presente');
  raise exception 'FALHA data futura'; exception when insufficient_privilege then raise notice 'OK  professor não lança chamada de data futura'; end $$;
delete from m14_attendance;
select pg_temp.ok((select count(*) from m14_attendance) = 1, 'professora não apaga chamada (só administrador)');
do $$ begin update m14_classes set teacher_id = '5a000000-0000-0000-0000-000000000002'; if found then raise exception 'FALHA professora mudou turma'; end if; raise notice 'OK  professora não altera turmas'; end $$;
do $$ begin perform m14_platform_overview(); raise exception 'FALHA hub aberto'; exception when insufficient_privilege then raise notice 'OK  hub fechado para quem não é dono da plataforma'; end $$;
reset role;

-- professor Beto: não vê a chamada da Ana
set role authenticated; select set_config('request.jwt.claim.sub','77777777-7777-7777-7777-777777777777',false);
select pg_temp.ok((select count(*) from m14_attendance) = 0 and (select count(*) from m14_students) = 1, 'outro professor não vê a chamada da turma alheia');
reset role;

-- dona: vê tudo e filtra frequência
set role authenticated; select set_config('request.jwt.claim.sub','55555555-5555-5555-5555-555555555555',false);
select pg_temp.ok((select count(*) from m14_attendance) = 1 and (select count(*) from m14_students) = 2, 'dona vê toda a presença e todos os alunos');
do $$ begin insert into m14_attendance (class_id, student_id, day, status) values ('c1000000-0000-0000-0000-000000000001','57000000-0000-0000-0000-000000000099', current_date, 'presente'); raise exception 'FALHA aluno inexistente';
  exception when others then raise notice 'OK  presença exige aluno existente'; end $$;
reset role;
-- isolamento: outra empresa (Redilar) não vê nada da escola
set role authenticated; select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
select pg_temp.ok((select count(*) from m14_staff) = 0 and (select count(*) from m14_classes) = 0 and (select count(*) from m14_attendance) = 0, 'outra empresa não vê equipe, turmas nem presença da escola');
do $$ begin insert into m14_classes (name, teacher_id) values ('Invasão','5a000000-0000-0000-0000-000000000001'); raise exception 'FALHA professor de outra empresa';
  exception when insufficient_privilege then raise notice 'OK  turma não aceita professor de outra empresa'; end $$;
reset role;
set role anon;
do $$ begin perform count(*) from m14_attendance; raise exception 'FALHA anon'; exception when insufficient_privilege then raise notice 'OK  anon não lê presença'; end $$;
reset role;

-- Hub do Michel
select m14_admin_add_platform_admin('michel@m14.com');
select m14_admin_set_contract('escola-sol', 'piloto', 0, current_date);
select count(*) as n_orgs from m14_orgs \gset
set role authenticated; select set_config('request.jwt.claim.sub','88888888-8888-8888-8888-888888888888',false);
select pg_temp.ok(jsonb_array_length(m14_platform_overview()) = :n_orgs, 'hub lista todas as empresas');
reset role;
set role authenticated; select set_config('request.jwt.claim.sub','88888888-8888-8888-8888-888888888888',false);
select pg_temp.ok((select (e->>'overdue_amount')::numeric from jsonb_array_elements(m14_platform_overview()) e where e->>'slug' = 'escola-sol') = 900
  and (select (e->>'users')::int from jsonb_array_elements(m14_platform_overview()) e where e->>'slug' = 'escola-sol') = 3, 'hub mostra vencido (900) e usuários (3) da escola');
select pg_temp.ok(position('Família Costa' in m14_platform_overview()::text) = 0 and position('21966665555' in m14_platform_overview()::text) = 0, 'hub não expõe nomes nem telefones de clientes finais');
select pg_temp.ok((select count(*) from m14_accounts) = 0, 'dono da plataforma não lê dados das empresas pelo app');
reset role;
set role anon;
do $$ begin perform m14_platform_overview(); raise exception 'FALHA anon hub'; exception when insufficient_privilege then raise notice 'OK  anon não abre o hub'; end $$;
reset role;
-- Ligar funcionário ao login
insert into auth.users (id, email) values ('99999999-9999-9999-9999-999999999999', 'carla.prof@escolasol.com');
insert into m14_staff (org_id, name, job, email) select id, 'Carla', 'professor', 'Carla.Prof@escolasol.com' from m14_orgs where slug = 'escola-sol';
select m14_admin_link_staff('escola-sol', 'carla.prof@escolasol.com');
do $$ begin
  if (select login_user_id from m14_staff where name = 'Carla') <> '99999999-9999-9999-9999-999999999999' then raise exception 'FALHA link staff'; end if;
  if (select role from m14_members m join m14_orgs o on o.id = m.org_id where o.slug = 'escola-sol' and m.user_id = '99999999-9999-9999-9999-999999999999') <> 'professor' then raise exception 'FALHA link staff papel'; end if;
  raise notice 'OK  funcionário ligado ao login entra como professor';
end $$;
do $$ begin perform m14_admin_link_staff('escola-sol', 'ninguem@x.com'); raise exception 'FALHA link sem usuário'; exception when raise_exception then if sqlerrm like 'FALHA%' then raise; end if; raise notice 'OK  link sem usuário é recusado'; end $$;
\echo TODOS OS TESTES DE EQUIPE, PRESENCA E HUB PASSARAM
