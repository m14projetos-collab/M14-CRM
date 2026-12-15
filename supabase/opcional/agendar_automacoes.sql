-- M14 · OPCIONAL: agenda as automações para rodarem sozinhas no servidor (sem aba aberta).
-- Pré-requisitos: migração 09 (20261215000900_automacoes.sql) aplicada.
-- Precisa da extensão pg_cron (no painel do Supabase: Integrations > Cron, ou Database > Extensions > pg_cron).
-- SÓ RODE COM AUTORIZAÇÃO DO MICHEL: é mudança em produção. Não tem custo extra de IA nem de envio de mensagem;
-- o job só grava avisos internos (tabela m14_notifications).
-- Frequência: a cada 30 minutos. As datas são comparadas no fuso de cada empresa (m14_orgs.timezone ou o da configuração).

create extension if not exists pg_cron;

-- remove o agendamento anterior com o mesmo nome (se existir) e cria de novo
select cron.unschedule(jobid) from cron.job where jobname = 'm14-automacoes';
select cron.schedule('m14-automacoes', '*/30 * * * *', $$select public.m14_run_automations()$$);

-- Conferir: select * from cron.job where jobname = 'm14-automacoes';
-- Últimas execuções: select * from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'm14-automacoes') order by start_time desc limit 10;
-- Desligar: select cron.unschedule(jobid) from cron.job where jobname = 'm14-automacoes';
