# AGENTS.md: contexto para assistentes (ChatGPT, Claude, Copilot)

Leia este arquivo inteiro antes de mudar qualquer coisa. Ele diz o que o projeto é, como está organizado,
o que está pronto, o que falta e as regras que não podem ser quebradas.

## 1. O que é

**M14 CRM / M14 Plataforma**: CRM multinicho com campanhas de captação, Kanban por nicho, cobranças/mensalidades
e base para financeiro, fiscal, agenda, alunos e produtos. Dono: Michel (M14 Projetos), vendedor B2B, não programador.
Explique tudo em **português do Brasil simples**. Nunca diga que algo foi testado ou publicado sem ter testado de verdade.

- Site: GitHub Pages, `https://m14projetos-collab.github.io/M14-CRM/` (deploy automático no push para `main`).
- Banco: Supabase **novo e dedicado**, projeto `M14 Plataforma` (multiempresa). Passo a passo: `docs/supabase-passo-a-passo.md`.
- Sem banco configurado, o app funciona 100% local (localStorage).

## 2. Proibido (não negociável)

1. Não usar os projetos Supabase **M14 OS** (`fgjknghpqtrldsvyjoxb`), **fieldos-crm** nem o do **Swile CRM** (`yjomvwnxqinbmoqyeyre`).
2. Não alterar o repositório `crm-swile`.
3. Nenhum segredo no front-end ou no Git: chave Asaas, token WhatsApp/Meta, `service_role`/`secret` só em Edge Function Secrets.
   O front só usa a URL do projeto e a chave pública (`sb_publishable_...`).
4. WhatsApp automático **só pela API oficial (Cloud API)**, só com template aprovado e só para quem deu opt-in
   (`m14_accounts.whatsapp_optin = true`). Sem disparo em massa. Sem isso, o app usa o link `wa.me` (1 clique, humano envia).
5. LGPD: nunca filtrar pessoas por CPF ou restrição de crédito; lead de pessoa física só entra com consentimento.
   CPF só em `custom.pagador_doc`, para emitir boleto.
6. Escola: nada de ameaça pedagógica na cobrança (Lei 9.870/1999, art. 6º). Multa limitada a 2% no app.
7. Nunca desligar a RLS nem criar política `using (true)` para `anon` em tabela com dados de clientes.
8. Mudança em produção (rodar SQL no Supabase real, deploy de função, gasto) só com confirmação do Michel.
9. Não inventar números (preços, taxas, resultados). Se não tiver fonte, deixe em branco ou marque como estimativa.

## 3. Estrutura

```
index.html            app (SPA, sem build). Ícones SVG em sprite no próprio HTML
captura.html          página pública de captação (config da campanha no #hash em base64)
agendar.html          página pública de autoagendamento (js/agendar.js; funções m14_public_*)
css/app.css           visual "premium": IBM Plex, sem emojis, ícones de linha, tema claro/escuro
js/niches.js          SÓ DADOS dos nichos (fases, campos, modelos de mensagem, cadência, objeções, catálogo)
js/store.js           estado (localStorage m14_crm_v1) + sincronização Supabase (upsert por tabela)
js/app.js             telas: Hoje, Kanban, Contas, ficha, Configurações
js/prospect.js        prospecção (Receita/BrasilAPI) e importação CSV (importRows)
js/campaigns.js       Campanhas: links UTM, página de captura, métricas (CPL, CAC, conversão)
js/billing.js         Cobranças: parcelas, régua d-3/d0/d+1/d+5, Pix BR Code, WhatsApp 1 clique, recibo
js/capture.js         lógica da captura.html (consentimento obrigatório, honeypot)
js/agenda.js          Atendimentos: serviços, horários, semana, link de agendamento, concluir e cobrar
js/booking-core.js    cálculo de horários livres (mesma regra de m14_public_slots no banco)
js/students.js        Alunos (Escola): família = responsável financeiro, mensalidades por aluno, rematrícula
js/products.js        Produtos e pedidos: catálogo, pedido gera cobrança, entrega de infoproduto por wa.me
js/finance.js         Financeiro e fiscal: lançamentos, categorias, fluxo 6 meses, resultado, NFS-e registrada, CSV
js/ops-ui.js          peças comuns das telas de operação (escolher cliente, wa.me, moeda)
js/studio.js          Estúdio de nichos · js/agent.js assistente (Gemini, chave só na aba) · js/ui.js utilidades
supabase/migrations/  FONTE DA VERDADE do banco, em ordem (01 base · 02 campanhas/cobranças · 03 multiempresa · 04 módulos · 05 auditoria · 06 agenda pública)
supabase/seed.sql     modelos por nicho (serviços, produtos, categorias), sem preços
supabase/m14_plataforma_completo.sql  GERADO por scripts/montar_sql.sh (migrations + seed). Não edite à mão
supabase/schema.sql, supabase/migracao_02_*.sql   LEGADO (banco de um usuário só). Não evoluir; use migrations/
supabase/functions/   Edge Functions (Deno): lead-webhook, asaas-cobrar, asaas-webhook, whatsapp-send, _shared/util.ts
supabase/functions/.env.example  lista de segredos (sem valores)
tests/sql/            teste do banco em PostgreSQL local (stub do auth do Supabase)
tests/functions/      teste das Edge Functions com fetch simulado (Node 22)
tests/e2e/            teste do app no navegador (Playwright)
docs/                 plano, pagamentos, passo a passo do Supabase
```

## 4. Modelo de dados (multiempresa)

- `m14_orgs` (empresa cliente: `slug`, `plan`, `active`) e `m14_members` (`org_id`, `user_id`, `role` owner|admin|member).
- Toda tabela de negócio tem `org_id`. **O app não envia `org_id`**: o gatilho `m14_fill_org()` preenche
  (pela conta/pedido ligado, pela campanha do lead ou pela empresa padrão do usuário) e **recusa** ligar registros de empresas diferentes.
  Linha nunca muda de empresa. `user_id` = "criado por" (excluir usuário não apaga dados).
- RLS: `m14_is_member(org_id)` para ler/gravar; `m14_is_admin(org_id)` para excluir cobranças, financeiro e fiscal e para ler a auditoria.
  Empresa com `active = false` perde o acesso e a captura pública para.
- Tabelas: `m14_accounts` (leads/clientes; `stage` 0..6; `custom` jsonb por nicho; consentimento e opt-in WhatsApp),
  `m14_activities`, `m14_niche_configs` (PK `org_id,niche_id`), `m14_campaigns` (token público ≥ 24), `m14_charges`
  (parcelas por `series_id`; status aberta|paga|cancelada; vencida é calculada), `m14_payment_events` (idempotência de webhook, só servidor),
  `m14_students`, `m14_services`, `m14_appointments`, `m14_availability`, `m14_products`, `m14_orders`, `m14_order_items`
  (total recalculado por gatilho), `m14_fin_categories`, `m14_fin_entries` (cobrança paga gera receita automaticamente, uma vez),
  `m14_fiscal_docs` (registro de NFS-e/recibos), `m14_messages` (log do WhatsApp, só servidor grava), `m14_audit_log`, `m14_niche_templates`.
- Público (anon): `m14_capture_lead(token, lead)` (captação) e `m14_public_booking_info`, `m14_public_slots`, `m14_public_book`
  (agendamento por `m14_booking_links.token`: só serviços com `bookable`, horário recalculado no servidor no fuso `m14_orgs.timezone`,
  trava por empresa, consentimento obrigatório, limite 30/10min por empresa e 3 pendentes por telefone, cliente reaproveitado pelo telefone).
- Cobrança paga (gatilho `m14_charge_to_fin`): cria a receita com **o mesmo id da cobrança** (o app faz igual, então não duplica),
  marca o pedido ligado como pago e, se tiver `nfse_number`, registra em `m14_fiscal_docs` (também com o id da cobrança). Estorno desfaz.
- Administração (só SQL Editor): `m14_admin_create_org`, `m14_admin_add_member`, `m14_admin_seed_org`.

## 5. Convenções

- Sem build, sem framework, sem CDN de CSS. ES modules. `node --check js/*.js` precisa passar (o deploy checa).
- Visual: sem emojis na interface; ícones via `ic("nome")` (sprite em index.html); cor só para fases e marca do nicho.
- Nicho novo: só dados em `js/niches.js` (+ modelos em `supabase/seed.sql`). Flags: `pf` (pessoa física, esconde CNPJ),
  `consentRequired`, `catalog`.
- Objeto novo no store: depois de `Object.assign(defaults, patch)` faça `if (!x.id) x.id = uid()` (patch com `id: undefined` apaga o id).
- Banco: mudança = **nova** migração `supabase/migrations/AAAAMMDDHHMMSS_nome.sql`, idempotente
  (`if not exists`, `drop policy if exists`), depois `bash scripts/montar_sql.sh`. Toda tabela nova: `org_id`, gatilho
  `m14_fill_org`, RLS por empresa, `revoke all ... from anon`. Funções `security definer` sempre com `set search_path = ''`.
- Edge Function: segredos só por `Deno.env.get`; ler dados do usuário com o JWT dele (`restAsUser`, respeita RLS);
  chave de serviço (`restService`) só depois de validar quem pede.
- Textos para o usuário em português do Brasil; datas dd/mm/aaaa; dinheiro R$ 1.234,56.

## 6. Como testar

```bash
# banco (precisa de PostgreSQL 16 local)
bash scripts/montar_sql.sh
sudo -u postgres psql -f tests/sql/00_stub_auth_local.sql
sudo -u postgres psql -d m14plat -f supabase/m14_plataforma_completo.sql   # rode 2x: tem que passar as duas
sudo -u postgres psql -d m14plat -f tests/sql/10_teste_multiempresa.sql      # deve terminar com "TODOS OS TESTES PASSARAM"
sudo -u postgres psql -d m14plat -f tests/sql/20_teste_agenda_publica.sql    # depois do 10; "TODOS OS TESTES DA AGENDA PASSARAM"
# Edge Functions (Node 22, sem rede)
node --experimental-strip-types --no-warnings tests/functions/test_functions.mjs "$PWD"
# app no navegador (Playwright instalado)
node tests/e2e/campanhas_cobrancas.cjs
node tests/e2e/operacao.cjs          # agenda + link público, pedidos, financeiro/fiscal, alunos, celular
```

## 7. Estado em 14/12/2026

| Item | Estado |
|---|---|
| App local: Kanban multinicho, prospecção, campanhas + página de captura, cobranças/mensalidades, régua, Pix, recibo | Pronto, testado no navegador (55 verificações) |
| Banco multiempresa (migrations 01–06 + seed) | Pronto, testado em PostgreSQL local (39 + 27 verificações + atualização de banco antigo). **Não rodado no Supabase real** |
| Edge Functions lead-webhook, whatsapp-send, asaas-webhook, asaas-cobrar | Esqueletos testados com simulação (16 verificações). **Não implantados, não testados com Asaas/Meta reais** |
| Telas Atendimentos (agenda + link público), Alunos, Produtos e pedidos, Financeiro e fiscal | Prontas no modo local, testadas no navegador (50 verificações). Sincronização com o banco escrita, **não testada contra Supabase real** |
| Página agendar.html com banco | Chama as funções m14_public_* (testadas no PostgreSQL local); a chamada HTTP real ao Supabase **não foi testada** |
| App usa org do usuário sem seletor de empresa | Limitação: um login = uma empresa |

## 8. Backlog priorizado

1. **Rodar o banco no Supabase real** (Michel, pelo passo a passo) e testar login + sincronização com dados de teste.
2. **Piloto Redilar**: importar a base de clientes (CSV → Contas, fase "Concluído", dedupe por telefone), cadastrar serviços com preço.
3. FEITO: Agenda, autoagendamento, Financeiro, Alunos, Produtos/pedidos (telas). Próximo nelas: agenda por técnico (`assigned_to`),
   lembrete automático na véspera (só com WhatsApp oficial + opt-in), captcha na página pública se aparecer abuso.
7. **Asaas real**: chave do cliente em Secrets, `ASAAS_ORG_ID`, webhook cadastrado, botão "Emitir boleto/Pix" chamando `asaas-cobrar`.
8. **WhatsApp oficial**: número verificado, templates aprovados, botão "Enviar pela API" chamando `whatsapp-send`; webhook de status (entregue/lida).
9. **Multiempresa de verdade nos segredos**: guardar chaves Asaas/WhatsApp por empresa no Supabase Vault (`m14_org_integrations`) em vez de um único segredo.
10. **Seletor de empresa** no app (quem atende várias empresas) e tela de equipe (convidar por e-mail via função admin).
11. Produtos: entrega automática do infoproduto quando o webhook confirmar o pagamento (hoje é 1 clique em "Entregar").
12. **Fiscal**: emissão de NFS-e via provedor (o Asaas emite NFS-e) e registro em `m14_fiscal_docs`.
13. Meta Lead Ads em produção (`lead-webhook?src=meta`), com pergunta de consentimento no formulário.

## 9. Decisões já tomadas (não reabrir sem o Michel)

- Banco: Supabase novo **M14 Plataforma**, um banco para todas as empresas, isolamento por `org_id` + RLS (escolhido em 14/12/2026).
- Provedor de pagamento recomendado: **Asaas** (conta do próprio cliente). Ainda não confirmado pelo Michel.
- Swile CRM continua separado e intocado.
