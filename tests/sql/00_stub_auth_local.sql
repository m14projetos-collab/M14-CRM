drop database if exists m14plat;
create database m14plat;
\c m14plat
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;
create schema auth;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz default now(), last_sign_in_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to service_role;
insert into auth.users values
 ('11111111-1111-1111-1111-111111111111','dono@redilar.com'),
 ('22222222-2222-2222-2222-222222222222','dir@escola.com'),
 ('33333333-3333-3333-3333-333333333333','tecnico@redilar.com'),
 ('44444444-4444-4444-4444-444444444444','sem.empresa@x.com');
