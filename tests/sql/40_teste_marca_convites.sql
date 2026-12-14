\set ON_ERROR_STOP 1
\pset tuples_only on
-- Marca do cliente (white-label), convites por papel, equipe e onboarding pelo Hub (migração 08). Roda depois do 30.
create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$
begin if c then raise notice 'OK  %', msg; else raise exception 'FALHA  %', msg; end if; end $$;
-- executa q e exige erro (qualquer um); se não der erro, falha o teste
create or replace function pg_temp.err(q text, msg text) returns void language plpgsql as $$
begin
  execute q;
  raise exception 'FALHA (passou sem erro)  %', msg using errcode = 'P0099';
exception when sqlstate 'P0099' then raise;
when others then raise notice 'OK  % [%]', msg, left(sqlerrm, 70);
end $$;
grant execute on function pg_temp.ok(boolean,text), pg_temp.err(text,text) to authenticated, anon;

-- dona da Escola Sol (owner) = 5555; professores 6666/7777; Michel (admin da plataforma) = 8888; Redilar dono = 1111
-- 1. MARCA
set role authenticated; select set_config('request.jwt.claim.sub','55555555-5555-5555-5555-555555555555',false);
select m14_set_org_theme('{"color":"#0F766E","name":"Escola Sol","logo":"data:image/png;base64,iVBORw0KGgo="}');
select pg_temp.ok((select theme->>'color' from m14_orgs where slug = 'escola-sol') = '#0F766E', 'dona salva a cor e o logo da marca');
select pg_temp.err($q$select m14_set_org_theme('{"color":"red"}')$q$, 'cor fora do padrão #rrggbb é recusada');
select pg_temp.err($q$select m14_set_org_theme('{"logo":"data:image/svg+xml;base64,PHN2Zz4="}')$q$, 'logo SVG é recusado (só png, jpeg, webp)');
select pg_temp.err($q$select m14_set_org_theme('{"logo":"javascript:alert(1)"}')$q$, 'logo que não é imagem é recusado');
select pg_temp.err($q$select m14_set_org_theme('{"css":"body{}"}')$q$, 'campo estranho no tema é recusado');
select pg_temp.err($q$select m14_set_org_theme(jsonb_build_object('logo', 'data:image/png;base64,' || repeat('A', 200001)))$q$, 'logo grande demais é recusado');
select pg_temp.err($q$update m14_orgs set theme = '{"color":"#000000"}' where slug = 'escola-sol'$q$, 'tema não muda por update direto pela API');
select set_config('request.jwt.claim.sub','66666666-6666-6666-6666-666666666666',false);
select pg_temp.err($q$select m14_set_org_theme('{"color":"#111111"}')$q$, 'professor não muda a marca');
reset role;

-- 2. CONVITES
insert into auth.users (id, email, email_confirmed_at) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'nova.sec@escolasol.com', null),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'prof.novo@escolasol.com', now());
insert into m14_staff (org_id, name, job, email) select id, 'Professor Novo', 'professor', 'prof.novo@escolasol.com' from m14_orgs where slug = 'escola-sol';
set role authenticated; select set_config('request.jwt.claim.sub','55555555-5555-5555-5555-555555555555',false);
insert into m14_invites (email, role) values ('Nova.Sec@EscolaSol.com', 'member');
insert into m14_invites (email, role, staff_id) select 'prof.novo@escolasol.com', 'professor', id from m14_staff where name = 'Professor Novo';
insert into m14_invites (email, role) values ('dono@redilar.com', 'member');
insert into m14_invites (email, role, expires_at) values ('vencido@escolasol.com', 'member', now() - interval '1 day');
select pg_temp.ok((select count(*) from m14_invites) = 4 and (select email from m14_invites where role = 'member' order by created_at limit 1) = 'nova.sec@escolasol.com', 'dona cria convites (e-mail guardado em minúsculas)');
select pg_temp.ok((select count(distinct org_id) from m14_invites) = 1 and (select org_id from m14_invites limit 1) = (select id from m14_orgs where slug = 'escola-sol'), 'convite vai para a empresa da dona (org automático)');
select pg_temp.err($q$insert into m14_invites (email, role) values ('x@y.com', 'owner')$q$, 'convite de dono pelo app é recusado');
select pg_temp.err($q$insert into m14_invites (email, role, accepted_at) values ('y@y.com', 'member', now())$q$, 'convite não pode nascer aceito');
select pg_temp.err($q$update m14_invites set accepted_at = now() where email = 'vencido@escolasol.com'$q$, 'aceite não pode ser forjado por update');
select pg_temp.err($q$insert into m14_invites (email, role) values ('nova.sec@escolasol.com', 'admin')$q$, 'não duplica convite pendente para o mesmo e-mail');
select set_config('request.jwt.claim.sub','66666666-6666-6666-6666-666666666666',false);
select pg_temp.err($q$insert into m14_invites (email, role) values ('z@z.com', 'member')$q$, 'professor não convida');
select pg_temp.ok((select count(*) from m14_invites) = 0, 'professor não vê convites');
select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
select pg_temp.ok((select count(*) from m14_invites) = 0, 'dono de outra empresa não vê convites da escola');

-- aceite
select set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000001',false);
select pg_temp.ok((m14_accept_invites()->>'reason') = 'email_nao_confirmado', 'e-mail não confirmado não aceita convite');
reset role; update auth.users set email_confirmed_at = now() where id = 'aaaaaaaa-0000-0000-0000-000000000001';
set role authenticated; select set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000001',false);
select pg_temp.ok((m14_accept_invites()->>'accepted')::int = 1, 'e-mail confirmado aceita o convite');
select pg_temp.ok((m14_accept_invites()->>'accepted')::int = 0, 'aceitar de novo não duplica');
select pg_temp.ok((select count(*) from m14_members where user_id = 'aaaaaaaa-0000-0000-0000-000000000001' and role = 'member') = 1, 'nova secretária entra como equipe (member)');
select set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000002',false);
select pg_temp.ok((m14_accept_invites()->>'accepted')::int = 1, 'professor novo aceita');
select pg_temp.ok((select login_user_id from m14_staff where name = 'Professor Novo') = 'aaaaaaaa-0000-0000-0000-000000000002', 'cadastro em Equipe ligado ao login pelo convite');
select pg_temp.ok((select count(*) from m14_accounts) = 0, 'professor convidado não lê contas');
select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
select pg_temp.ok((m14_accept_invites()->>'other_org')::int = 1, 'quem já é de outra empresa não entra (um login = uma empresa)');
reset role;
select pg_temp.ok((select count(*) from m14_members m join m14_orgs o on o.id = m.org_id where m.user_id = '11111111-1111-1111-1111-111111111111' and o.slug = 'escola-sol') = 0, 'dono da Redilar continua fora da escola');
insert into auth.users (id, email) values ('aaaaaaaa-0000-0000-0000-000000000003', 'vencido@escolasol.com');
set role authenticated; select set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000003',false);
select pg_temp.ok((m14_accept_invites()->>'accepted')::int = 0, 'convite vencido não vale');
reset role;
select pg_temp.ok((select count(*) from m14_audit_log where table_name = 'm14_invites') >= 4, 'convites entram na auditoria');

-- 3. EQUIPE: e-mails, papéis e remoção
set role authenticated; select set_config('request.jwt.claim.sub','55555555-5555-5555-5555-555555555555',false);
select pg_temp.ok((select count(*) from m14_org_members() where email = 'nova.sec@escolasol.com') = 1, 'dona vê a equipe com e-mail e papel');
select m14_set_member_role('aaaaaaaa-0000-0000-0000-000000000001', 'admin');
select pg_temp.ok((select role from m14_members where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 'admin', 'dona promove a secretária a administradora');
select pg_temp.err($q$select m14_set_member_role('55555555-5555-5555-5555-555555555555', 'member')$q$, 'ninguém muda o próprio papel');
select pg_temp.err($q$select m14_set_member_role('aaaaaaaa-0000-0000-0000-000000000001', 'owner')$q$, 'papel dono não é dado pelo app');
select set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000001',false);
select pg_temp.err($q$select m14_set_member_role('55555555-5555-5555-5555-555555555555', 'member')$q$, 'admin não rebaixa a dona');
select pg_temp.err($q$select m14_set_member_role('aaaaaaaa-0000-0000-0000-000000000002', 'admin')$q$, 'admin não cria outro admin (só a dona)');
select pg_temp.err($q$select m14_remove_member('55555555-5555-5555-5555-555555555555')$q$, 'admin não remove a dona');
select m14_set_member_role('77777777-7777-7777-7777-777777777777', 'member');
select pg_temp.ok((select role from m14_members where user_id = '77777777-7777-7777-7777-777777777777') = 'member', 'admin muda professor para equipe');
select set_config('request.jwt.claim.sub','66666666-6666-6666-6666-666666666666',false);
select pg_temp.err($q$select * from m14_org_members()$q$, 'professor não vê e-mails da equipe');
select pg_temp.err($q$select m14_remove_member('77777777-7777-7777-7777-777777777777')$q$, 'professor não remove ninguém');
select set_config('request.jwt.claim.sub','55555555-5555-5555-5555-555555555555',false);
select m14_remove_member('aaaaaaaa-0000-0000-0000-000000000002');
reset role;
select pg_temp.ok((select count(*) from m14_members where user_id = 'aaaaaaaa-0000-0000-0000-000000000002') = 0
  and (select login_user_id from m14_staff where name = 'Professor Novo') is null, 'dona remove o acesso e o cadastro de Equipe perde o login');

-- 4. HUB: ONBOARDING
set role authenticated; select set_config('request.jwt.claim.sub','55555555-5555-5555-5555-555555555555',false);
select pg_temp.err($q$select m14_platform_create_org('Pizzaria X', 'pizzaria-x', 'restaurantes', 'a@b.com')$q$, 'dono de empresa não cria empresa no Hub');
select pg_temp.err($q$select m14_platform_update_org((select id from m14_orgs limit 1), '{"active":false}')$q$, 'dono de empresa não altera empresas no Hub');
select set_config('request.jwt.claim.sub','88888888-8888-8888-8888-888888888888',false);
select pg_temp.ok((m14_platform_create_org('Pizzaria Boa', 'pizzaria-boa', 'restaurantes', 'Dono@PizzariaBoa.com', '{"color":"#C2410C"}', 'piloto', 149))->>'owner' = 'convidado', 'Michel cria empresa nova e o dono fica convidado');
select pg_temp.err($q$select m14_platform_create_org('Outra', 'pizzaria-boa', 'restaurantes', 'x@y.com')$q$, 'identificador repetido é recusado');
select pg_temp.err($q$select m14_platform_create_org('Outra', 'Pizza Boa!', 'restaurantes', 'x@y.com')$q$, 'identificador inválido é recusado');
select pg_temp.err($q$select m14_platform_create_org('Outra', 'outra-x', 'restaurantes', 'x@y.com', '{"color":"azul"}')$q$, 'tema inválido no cadastro é recusado');
select pg_temp.ok((select (e->>'pending_invites')::int from jsonb_array_elements(m14_platform_overview()) e where e->>'slug' = 'pizzaria-boa') = 1
  and (select e->'theme'->>'color' from jsonb_array_elements(m14_platform_overview()) e where e->>'slug' = 'pizzaria-boa') = '#C2410C', 'Hub mostra convite pendente e a cor da empresa nova');
reset role;
select id as pz_id from m14_orgs where slug = 'pizzaria-boa' \gset
set role authenticated; select set_config('request.jwt.claim.sub','88888888-8888-8888-8888-888888888888',false);
select m14_platform_update_org(:'pz_id', '{"monthly_fee":199.9,"plan":"mensal","theme":{"color":"#9A3412","name":"Pizzaria Boa"}}');
reset role;
select pg_temp.ok((select monthly_fee from m14_orgs where slug = 'pizzaria-boa') = 199.9 and (select plan from m14_orgs where slug = 'pizzaria-boa') = 'mensal'
  and (select theme->>'name' from m14_orgs where slug = 'pizzaria-boa') = 'Pizzaria Boa', 'Michel ajusta plano, mensalidade e marca pelo Hub');
select pg_temp.ok((select count(*) from m14_services s join m14_orgs o on o.id = s.org_id where o.slug = 'pizzaria-boa') > 0, 'empresa nova já vem com os modelos do nicho');
insert into auth.users (id, email) values ('aaaaaaaa-0000-0000-0000-000000000004', 'dono@pizzariaboa.com');
set role authenticated; select set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000004',false);
select pg_temp.ok((m14_accept_invites()->>'accepted')::int = 1, 'dono da pizzaria cria a conta e aceita');
select pg_temp.ok((select m14_is_admin(id) from m14_orgs where slug = 'pizzaria-boa'), 'dono da pizzaria entra como dono');
select pg_temp.ok((select count(*) from m14_orgs) = 1, 'dono da pizzaria só vê a própria empresa');
select set_config('request.jwt.claim.sub','88888888-8888-8888-8888-888888888888',false);
select m14_platform_update_org(:'pz_id', '{"active":false}');
select set_config('request.jwt.claim.sub','aaaaaaaa-0000-0000-0000-000000000004',false);
select pg_temp.ok(not (select coalesce(bool_or(m14_is_member(o.id)), false) from (select id from m14_orgs) o), 'empresa desativada pelo Hub perde o acesso');
reset role;
update m14_orgs set active = true where slug = 'pizzaria-boa';

-- 5. PÁGINA PÚBLICA MOSTRA A MARCA
insert into m14_booking_links (org_id, niche, token, title) select id, 'escola', 'tok_marca_escola_sol_0000000000001', 'Visita' from m14_orgs where slug = 'escola-sol';
set role anon;
select pg_temp.ok((m14_public_booking_info('tok_marca_escola_sol_0000000000001')->'theme'->>'color') = '#0F766E'
  and (m14_public_booking_info('tok_marca_escola_sol_0000000000001')->>'org') = 'Escola Sol', 'agendamento público mostra a cor e o nome da marca');
select pg_temp.err($q$select * from m14_invites$q$, 'anon não lê convites');
select pg_temp.err($q$select m14_accept_invites()$q$, 'anon não aceita convites');
reset role;
\echo TODOS OS TESTES DE MARCA, CONVITES E ONBOARDING PASSARAM
