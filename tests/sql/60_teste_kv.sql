\set ON_ERROR_STOP 1
\pset tuples_only on
-- Dados do navegador no banco (migração 10, m14_kv). Roda depois do 50 (usa as empresas Redilar e Escola Sol dos testes anteriores).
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

-- dono da Redilar grava (o gatilho preenche a empresa)
set role authenticated; select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);
insert into m14_kv (key, value) values ('m14_leadpool_bamba', '{"leads":[{"name":"Bar do Arpoador"}]}'::jsonb);
select pg_temp.ok((select count(*) from m14_kv) = 1, 'dono grava e lê a própria chave');
select pg_temp.ok((select org_id from m14_kv) = (select id from m14_orgs where slug = 'redilar'), 'empresa preenchida pelo gatilho');
select pg_temp.ok((select updated_by from m14_kv) = '11111111-1111-1111-1111-111111111111', 'quem gravou fica registrado');
-- regravar (upsert) muda o carimbo do servidor
create temp table t0 as select updated_at from m14_kv;
select pg_sleep(0.05);
insert into m14_kv (key, value) values ('m14_leadpool_bamba', '{"leads":[]}'::jsonb) on conflict (org_id, key) do update set value = excluded.value;
select pg_temp.ok((select value from m14_kv) = '{"leads":[]}'::jsonb and (select k.updated_at from m14_kv k) > (select updated_at from t0), 'upsert atualiza o valor e o carimbo do servidor');
select pg_temp.err($q$insert into m14_kv (key, value) values ('Chave Inválida!', '{}')$q$, 'chave fora do padrão é recusada');
select pg_temp.err($q$insert into m14_kv (key, value) values ('outra_coisa', '{}')$q$, 'chave sem o prefixo m14_ é recusada');
select pg_temp.err($q$insert into m14_kv (key, value) select 'm14_grande', to_jsonb(repeat('x', 2100000))$q$, 'valor acima de 2 MB é recusado');
update m14_kv set org_id = (select id from m14_orgs where slug = 'escola-sol');
select pg_temp.ok((select org_id from m14_kv) = (select id from m14_orgs where slug = 'redilar'), 'a linha não troca de empresa (o gatilho ignora a troca)');
reset role;

-- outra empresa não vê, não altera e não apaga; grava a própria chave de mesmo nome
set role authenticated; select set_config('request.jwt.claim.sub','55555555-5555-5555-5555-555555555555',false);
select pg_temp.ok((select count(*) from m14_kv) = 0, 'outra empresa não enxerga as chaves da Redilar');
update m14_kv set value = '{"x":1}'; delete from m14_kv;
reset role;
select pg_temp.ok((select count(*) from m14_kv where org_id = (select id from m14_orgs where slug = 'redilar')) = 1, 'outra empresa não altera nem apaga a chave alheia');
set role authenticated; select set_config('request.jwt.claim.sub','55555555-5555-5555-5555-555555555555',false);
insert into m14_kv (key, value) values ('m14_leadpool_bamba', '{"leads":["escola"]}'::jsonb);
select pg_temp.ok((select count(*) from m14_kv) = 1, 'mesma chave em outra empresa é outra linha');
reset role;
select pg_temp.ok((select count(*) from m14_kv) = 2, 'duas linhas no total (uma por empresa)');

-- sem empresa e anônimo
insert into auth.users (id, email) values ('bbbbbbbb-0000-0000-0000-000000000009', 'solto@x.com') on conflict do nothing;
set role authenticated; select set_config('request.jwt.claim.sub','bbbbbbbb-0000-0000-0000-000000000009',false);
select pg_temp.err($q$insert into m14_kv (key, value) values ('m14_teste', '{}')$q$, 'usuário sem empresa não grava');
select pg_temp.ok((select count(*) from m14_kv) = 0, 'usuário sem empresa não lê');
reset role;
set role anon;
select pg_temp.err($q$select * from m14_kv$q$, 'anônimo não lê');
select pg_temp.err($q$insert into m14_kv (key, value) values ('m14_teste', '{}')$q$, 'anônimo não grava');
reset role;

-- professor (papel sem acesso comercial) não lê nem grava
set role authenticated; select set_config('request.jwt.claim.sub','66666666-6666-6666-6666-666666666666',false);
select pg_temp.ok((select count(*) from m14_kv) = 0, 'professor não lê as chaves comerciais');
select pg_temp.err($q$insert into m14_kv (key, value) values ('m14_teste', '{}')$q$, 'professor não grava');
reset role;
\echo TODOS OS TESTES DO KV PASSARAM
