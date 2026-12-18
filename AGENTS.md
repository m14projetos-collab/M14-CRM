# AGENTS.md: contexto para assistentes (ChatGPT, Claude, Copilot)

Leia este arquivo inteiro antes de mudar qualquer coisa. Ele diz o que o projeto é, como está organizado,
o que está pronto, o que falta e as regras que não podem ser quebradas.

## 1. O que é

**M14 CRM / M14 Plataforma**: CRM multinicho com campanhas de captação, Kanban por nicho, cobranças/mensalidades
e base para financeiro, fiscal, agenda, alunos e produtos. Dono: Michel (M14 Projetos), vendedor B2B, não programador.
Explique tudo em **português do Brasil simples**. Nunca diga que algo foi testado ou publicado sem ter testado de verdade.

- Site: GitHub Pages, `https://m14projetos-collab.github.io/M14-CRM/` (deploy automático no push para `main`).
- Banco: Supabase projeto **"CRM test Swile"** (`yjomvwnxqinbmoqyeyre`), usado pelo Michel com autorização dele **só com tabelas `m14_`** (as `crm_*` do Swile não se tocam). Multiempresa por `org_id` + RLS. Empresa do Michel: slug `m14`. Passo a passo: `docs/supabase-passo-a-passo.md`. Migrações aplicadas no banco real: 01 a 11.
- Sem banco configurado, o app funciona 100% local (localStorage).

## 2. Proibido (não negociável)

1. Não usar os projetos Supabase **M14 OS** (`fgjknghpqtrldsvyjoxb`) nem **fieldos-crm**. O projeto `yjomvwnxqinbmoqyeyre` ("CRM test Swile") só pode receber objetos `m14_` (decisão do Michel); **nunca** altere, leia em massa ou apague as tabelas `crm_*` do Swile.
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
css/app.css           visual "premium": IBM Plex, sem emojis, ícones de linha, tema claro/escuro; bloco final "Acabamento premium" (sombras suaves no claro, profundidade por luminância no escuro, gráficos com grade --chart-grid)
js/niches.js          SÓ DADOS dos nichos (fases, campos, modelos de mensagem, cadência, objeções, catálogo)
js/store.js           estado (localStorage m14_crm_v1) + sincronização Supabase (upsert por tabela)
js/kvsync.js          dados que só viviam no navegador (leads captados, metas, fila/histórico dos agentes, preferências, roteiro) sincronizados com a tabela m14_kv (migração 10). Lista de chaves em KV_PREFIXES; chaves de IA/segredos nunca entram. Ver docs/dados-no-banco.md
js/permissoes.js      áreas, níveis (none/view/edit) e cargos por nicho; esconde menu e avisa somente leitura. O banco aplica (migração 11, m14_can). Ver docs/permissoes.md
js/config.js          URL e chave PUBLICÁVEL do Supabase padrão (só em https; nunca service_role)
js/app.js             telas: Início, Kanban, Carteira, ficha, Configurações; tema claro/escuro/sistema (m14_crm_theme) e menu recolhível (m14_side_collapsed)
js/dashboard.js       Início: período (hoje/semana/mês/trimestre/ano/personalizado), indicadores com comparação e clique para ver registros; fórmulas em docs/indicadores.md
js/pipeline.js        Pipeline: Kanban e Lista (m14_pipe_view), prioridade por regras, painel lateral, mover por teclado (Alt + setas) com confirmação no banco e reversão (store.moveStageSafe)
js/carteira.js        Carteira: situação (ativo/prospect/inativo/perdido/reativação), prazos ajustáveis (m14_carteira_cfg), busca com telefone normalizado
js/prospect.js        prospecção (Receita/BrasilAPI) e importação CSV (importRows: aceita map e dryRun; duplicado por CNPJ ou telefone em todos os nichos; detectColumns)
js/importar.js        Carteira > Importar CSV: escolhe o arquivo, mostra cada campo com a coluna reconhecida (corrigível), prévia sem gravar (novos, duplicados, inválidos, sem consentimento, fora da rota) e só então importa
js/campaigns.js       Campanhas: links UTM, página de captura, métricas (CPL, CAC, conversão)
js/billing.js         Cobranças: parcelas, régua d-3/d0/d+1/d+5, Pix BR Code, WhatsApp 1 clique, recibo
js/capture.js         lógica da captura.html (consentimento obrigatório, honeypot)
js/agenda.js          Atendimentos: serviços, horários, semana, link de agendamento, concluir e cobrar
js/booking-core.js    cálculo de horários livres (mesma regra de m14_public_slots no banco)
js/students.js        Alunos (Escola): família = responsável financeiro, mensalidades por aluno, rematrícula
js/relatorios.js      Relatórios em 5 abas (Visão geral, Prospecção, Clientes, Vendas, Pipeline): cada aba gera uma lista de linhas filtrada (período, região, segmento, clique no gráfico) e indicadores, gráficos, tabela e exportação saem dela. Exportar: CSV/XLSX (js/xlsx.js, sem biblioteca)/PDF/resumo; perfil externo bloqueia campos pessoais e internos
js/automacoes.js      Automações e avisos (sino): follow-up vencido, negócio parado, sem próxima ação, recompra. Com banco: lê m14_notifications (geradas no servidor por m14_run_automations, pg_cron) e "Verificar agora" chama m14_run_automations_now. Sem banco: mesmas regras rodam com o app aberto (m14_auto_cfg, m14_notif_local, m14_auto_runs). Nunca envia mensagem
js/xlsx.js            gerador .xlsx mínimo (zip sem compressão, texto inlineStr protegido contra fórmula)
js/revenda.js         Calculadora de revenda (markup/margem/preço, validações; campos de texto com parseNum, aceita 5,34 e 5.34; venda em packs com preço por pack; bonificação por regra compra X ganha Y, por sabor) e proposta versionada (custom.propostas da conta, cópia congelada dos preços; PDF pela impressão; texto copiável; custo interno nunca aparece); catálogo do nicho (n.productCatalog; Bamba = R$ 5,34/lata informado pelo Michel, custo da Bamba vazio; bonificação calcBonus, cenários do cliente clientScenarios, pack 6 latas = premissa editável), sem duplicar por código/nome)
js/products.js        Produtos e pedidos: catálogo, pedido gera cobrança, entrega de infoproduto por wa.me
js/finance.js         Financeiro e fiscal: lançamentos, categorias, fluxo 6 meses, resultado, NFS-e registrada, CSV
js/team.js            Equipe: funcionários (função, vínculo, horas), por nicho no modo local
js/attendance.js      Turmas e presença (Escola): turmas, chamada, relatório de frequência (75% e Conselho Tutelar)
js/hub.js             Hub M14: visão do dono da plataforma (RPC m14_platform_overview; demonstração local por nicho); Nova empresa/Editar
js/theme.js           marca do cliente: contraste WCAG (ensureContrast, brandTokens, applyBrand), leitura e redução do logo
js/access.js          acessos: convites por papel, membros, mensagem de convite; modais do Hub (newOrgModal, editOrgModal)
js/leads.js           Captar leads por área: Nominatim + Overpass (OpenStreetMap, ODbL) → banco de leads local (localStorage m14_leadpool_<nicho>), CNPJ colado/sugerido por IA (sempre conferido na BrasilAPI: cidade, bairro, nome), quadro societário público (nome + qualificação, sem CPF), importação para o funil; área fora da rota vira "Novas áreas captadas"
js/metas.js           Metas do mês (localStorage m14_goals), atingimento e ritmo por dias úteis, gráficos semanais SVG, briefing por regras + "Sugestões da IA" (só totais), Roteiro de ligações (fila, resultado → próxima tarefa), roteiros de visita/ligação (n.visitScript/n.callScript)
js/route.js           Rota de visitas (nichos com `route`, ex. Bamba): áreas/bairros, roteiro do dia, Maps/Waze, Visitei/Degustação/Pedido, recompra, metas; abas Planejamento / Agenda (tarefas por dia, remarcar, Feito) / Histórico (visitas, degustações, pedidos por período, CSV) em sessionStorage m14_rota_tab
js/os.js              Ordens de serviço e assinatura (nichos com `workOrders`: Resolve Lá, Reparos): OS em custom.os da conta (número, data/período, reagendamentos com motivo, técnico, checklist, peças e serviços, cobertura da assinatura, orçamento por WhatsApp com clique, aprovação, concluir e cobrar); assinatura em custom.assinatura (valor padrão por nicho em m14_os_cfg, mensalidades via createSeries); fotos só no aparelho (m14_os_fotos)
js/ferramentas.js     Ferramentas por nicho (`tools`): ficha técnica e CMV (Restaurantes, m14_cmv_fichas) e simulador de honorários (Advocacia, custom.honorarios_sim). Sem valores prontos
js/agentes.js         Agentes por regras (sem IA paga): Assistente Pessoal (lê o CRM: visitas de hoje, follow-ups vencidos, sem próxima ação, recompra, parados; resumo copiável para o gerente), SDR (prioridade, duplicado por CNPJ/telefone), Qualificador (nota 1–5 com evidência), Agendador (dia útil com folga), Pós-venda. Fila de aprovação (m14_agent_queue_<nicho>): ajustar texto cria nova versão e invalida a aprovação; executar só a versão aprovada; chave de dedupe. Auditoria em m14_agent_audit_<nicho>. Mensagem só abre o WhatsApp/e-mail; quem envia é o usuário. Rotina automática (m14_agent_cfg, última em m14_agent_auto_<nicho>): ao abrir o app e a cada 30 min cria tarefas internas sozinha (desligável) e deixa rascunhos de SDR/Pós-venda na fila; badge #badgeAgentes. Testes que contam tarefas desligam a rotina com m14_agent_cfg {auto:false}
js/agenda_cal.js      Agenda Dia / Semana / Mês / Lista (sessionStorage m14_ag_view, m14_ag_date, m14_ag_filter; resumo do período, filtros Tudo/A fazer/Visitas/Feitos, cartões por tipo): tarefas abertas, atividades feitas e atendimentos
js/contato.js         contato em 1 clique: WhatsApp, ligar, e-mail (Gmail ou Outlook em nova aba, ou app do aparelho; m14_email_provider), site, Google Maps (rota) e Waze
js/cnpj_lote.js       "Achar CNPJs" na Carteira: confere na BrasilAPI (cidade + bairro ou nome + ATIVA, regra da Captação); só preenche campos vazios de quem confere; o resto fica intacto e vai para o relatório; registro em m14_cnpj_lote_<nicho>
js/cnpj_auto.js       CNPJ automático: base da Receita por município (data/receita/<UF>/<municipio>.json, gerada todo mês por scripts/base_receita.py no workflow "Base da Receita" e publicada pelo deploy) → casamento por telefone, nome sem palavras genéricas e rua+número/bairro (empate não escolhe sozinho) → conferência na BrasilAPI (cidade, bairro ou nome e ATIVA). Captar leads roda sozinho depois de captar (m14_cnpj_auto_<nicho>) e tem "Achar e conferir todos"; a Carteira (cnpj_lote) usa a mesma base. Só grava o que a Receita confirma; o resto fica com cnpj_busca.status (nao_encontrado, ambiguo, nao_confere, erro, sem_base)
js/clientes_sem_compra.js  Carteira (nichos de rota): importa a lista "NOME, dd/mm, R$ valor, N dias" sem duplicar (nome igual = atualiza última compra; parecido = você decide), guarda a última compra como pedido histórico + tarefa de reativação, e completa dados SÓ de fonte confirmada (lead já captado; OpenStreetMap com nome e cidade batendo; CNPJ só se a Receita confirmar), cada dado com origem em custom.dados_origem; o resto fica "a confirmar". A lista real NUNCA vai ao Git (repositório público): vem da caixa de texto ou da chave m14_import_clientes_sem_compra
js/vendas.js          Vendas e bonificação (nichos de rota): livro m14_vendas_<nicho> com cada entrega (cliente, data, latas, valor, boleto), venda faturada x bonificação (bonificação NÃO é compra), totais por cliente/geral, proporção bonif./venda, filtros e relatórios (tela, impressão/PDF, Excel, CSV). Pedido lançado na Rota e cargas do Omie entram sozinhos; valor só com acesso ao Financeiro; valor de pedido novo = latas × tabela, marcado estimado; data que a fonte não traz fica vazia (só período)
js/condicoes.js       bloco Condições comerciais na ficha (pagamento, entrega, mínimo, vencimento previsto do boleto = pedido + prazo, latas do Omie, conflitos)
js/ambulante.js       Desafio Bamba Ambulante (n.challenge): ambulantes indicados (custom.ambulante), funil, convertidos (fase 5+), bônus = lotes de 5 × R$ 300, prazo editável (não informado pela Bamba), simulador R$ 5/lata + 1 pack a cada 3. Config em m14_desafio_ambulante
js/eventos.js         Eventos (n.eventPolicy): cadastro e funil + checagem pela Cartilha BAMBA 2.0 (venda x bonificação, contrapartidas, região/comunidade foco, estrutura, CEO). Só critérios, sem valores (a cartilha não traz). Uso interno. Chave m14_eventos_<nicho>
js/bamba_arte.js      identidade Bamba SÓ no Desafio Ambulante e Eventos (faixa .bamba-hero e cabeçalho de PDF com logo, latas e cores da marca; Eventos sai carimbado USO INTERNO). Só material já existente
js/saude.js           Configurações > Saúde das integrações: testa no navegador BrasilAPI, CNPJá, OSM, Overpass, IBGE, base da Receita, CDN, Supabase, sync, chave/modelo da IA (sem gerar texto, sem custo), rotina dos agentes e memória
js/estoque.js        Estoque (nichos com catálogo ou rota): movimentos manuais em m14_estoque_<nicho> (entrada, amostra, perda, ajuste), início do controle e mínimo; vendas e bonificação do livro (js/vendas.js) baixam sozinhas a partir do início; carga histórica do Omie não baixa. Saldo em latas; sem início não mostra saldo
js/margem.js         aba Margem e DRE dentro do Financeiro: margem e efeito do desconto sobre a tabela (livro de vendas), custo por lata a preencher (m14_fin_cfg_<nicho>, nunca vai ao cliente), DRE simples em regime de caixa, mês × mês anterior × mesmo mês do ano anterior e ano × ano
js/organizar.js      Carteira: etiquetas coloridas (custom.etiquetas, definições m14_tags_<nicho>), visões salvas (m14_views_<nicho>), duplicados por CNPJ/telefone/nome com mesclar e desfazer (log m14_merge_log_<nicho>); só preenche campos vazios, move histórico, cobranças e vendas
js/sigilo.js          campos `private: true` e nichos `confidential`: fora de exportação, relatórios, captura pública e IA
js/ops-ui.js          peças comuns das telas de operação (escolher cliente, wa.me, moeda)
js/studio.js          Estúdio de nichos · js/agent.js assistente (Gemini, chave só na aba) · js/ui.js utilidades
supabase/migrations/  FONTE DA VERDADE do banco, em ordem (01 base · 02 campanhas/cobranças · 03 multiempresa · 04 módulos · 05 auditoria · 06 agenda pública · 07 equipe/presença/hub · 08 marca/convites/onboarding · 09 automações)
supabase/opcional/    SQL que muda produção e só roda com autorização do Michel (agendar_automacoes.sql = pg_cron a cada 30 min)
supabase/seed.sql     modelos por nicho (serviços, produtos, categorias), sem preços
supabase/m14_plataforma_completo.sql  GERADO por scripts/montar_sql.sh (migrations + seed). Não edite à mão
supabase/schema.sql, supabase/migracao_02_*.sql   LEGADO (banco de um usuário só). Não evoluir; use migrations/
supabase/functions/   Edge Functions (Deno): lead-webhook, asaas-cobrar, asaas-webhook, whatsapp-send, _shared/util.ts
supabase/functions/.env.example  lista de segredos (sem valores)
tests/sql/            teste do banco em PostgreSQL local (stub do auth do Supabase)
tests/functions/      teste das Edge Functions com fetch simulado (Node 22)
tests/e2e/            teste do app no navegador (Playwright)
tests/visual/         teste visual: 5 telas × 390/820/1440 px, nota 0–100 contra a baseline versionada (tests/visual/baseline/), rolagem horizontal e texto cortado. Ver docs/teste-visual.md
docs/                 plano, pagamentos, passo a passo do Supabase, seguranca.md (checklist), benchmark-nichos.md
```

## 4. Modelo de dados (multiempresa)

- `m14_orgs` (empresa cliente: `slug`, `plan`, `active`, `monthly_fee` e `contract_start` = o que paga ao M14) e `m14_members` (`org_id`, `user_id`, `role` owner|admin|member|professor).
- Papel `professor`: `m14_is_member` NÃO inclui professor. Ele só passa por `m14_teaches(class_id)` (é o `teacher_id` da turma, ligado por `m14_staff.login_user_id`):
  lê as turmas dele, os alunos dessas turmas e lança/corrige presença (até amanhã). Não lê contas, cobranças, financeiro. `m14_in_org` = qualquer papel.
- `m14_staff` (equipe; sem salário), `m14_classes` (turma com `teacher_id`), `m14_attendance` (única por turma+aluno+dia; o gatilho
  `m14_attendance_check` exige que o aluno esteja na turma). `m14_students` ganhou `class_id`, `guardian_consent_at`, `guardian_consent_by` (LGPD art. 14).
- Hub: `m14_platform_admins` (ninguém lê pela API) + `m14_is_platform_admin()` + `m14_platform_overview()` (só números agregados por empresa; recusa com 42501 quem não é admin da plataforma).
- Marca: `m14_orgs.theme` jsonb (só `color` #RRGGBB, `logo` data URL png/jpeg/webp ≤ 200 mil caracteres, `name` ≤ 60; CHECK `m14_valid_theme`). Dono/admin grava por `m14_set_org_theme`. `m14_public_booking_info` devolve `theme` (cor e logo).
- Convites: `m14_invites` (org_id, email, role, staff_id, expires_at 14 dias). Gatilho `m14_invites_guard` impede, pela API, convite de dono e mexer em aceite.
  `m14_accept_invites()` roda a cada login (store.js pullRole): só com e-mail confirmado, só da empresa atual do usuário. Membros: `m14_org_members`, `m14_set_member_role`, `m14_remove_member`.
- Hub/onboarding: `m14_platform_create_org`, `m14_platform_update_org`, `m14_platform_invite` (só admin da plataforma).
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
- Administração (só SQL Editor): `m14_admin_create_org`, `m14_admin_add_member`, `m14_admin_seed_org`, `m14_admin_link_staff`
  (liga funcionário ao login pelo e-mail; entra como professor), `m14_admin_add_platform_admin`, `m14_admin_set_contract`.

## 5. Convenções

- Sem build, sem framework, sem CDN de CSS. ES modules. `node --check js/*.js` precisa passar (o deploy checa).
- Visual: sem emojis na interface; ícones via `ic("nome")` (sprite em index.html); cor só para fases e marca do nicho.
- Nicho novo: só dados em `js/niches.js` (+ modelos em `supabase/seed.sql`). Flags: `pf` (pessoa física, esconde CNPJ),
  `consentRequired`, `catalog`, `route` (áreas/bairros + metas; liga a tela Rota de visitas e o filtro por bairro na importação),
  `workOrders` (tela Ordens de serviço), `subscription` ({ name, fee, dueDay, source }), `osChecklist`, `tools` (["cmv"] ou ["honorarios"]),
  `confidential` (observações não vão para a IA) e campo com `private: true` (sigiloso).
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
sudo -u postgres psql -d m14plat -f tests/sql/30_teste_equipe_presenca_hub.sql # depois do 20 (banco novo; não roda 2x)
sudo -u postgres psql -d m14plat -f tests/sql/40_teste_marca_convites.sql      # depois do 30 (banco novo; não roda 2x)
sudo -u postgres psql -d m14plat -f tests/sql/50_teste_automacoes.sql          # depois do 40; regras, fuso, sem repetir, RLS dos avisos
sudo -u postgres psql -d m14plat -f tests/sql/60_teste_kv.sql                  # depois do 50; m14_kv: RLS por empresa, professor sem acesso, limite de 2 MB
sudo -u postgres psql -d m14plat -f tests/sql/70_teste_permissoes.sql          # depois do 60; permissões por área, matrícula, auditoria, convite com cargo
# Edge Functions (Node 22, sem rede)
node --experimental-strip-types --no-warnings tests/functions/test_functions.mjs "$PWD"
# app no navegador (Playwright instalado)
node tests/e2e/campanhas_cobrancas.cjs
node tests/e2e/permissoes_cargos.cjs         # permissões/cargos/matrícula na tela (banco simulado)
node tests/e2e/kv_sync.cjs                    # sincronização com banco SIMULADO (o banco real é testado em tests/sql/60)
node tests/e2e/operacao.cjs          # agenda + link público, pedidos, financeiro/fiscal, alunos, celular
node tests/e2e/equipe_presenca_hub.cjs  # equipe, turmas, chamada, relatório 75%/Conselho Tutelar, consentimento, Hub, papel professor
node tests/e2e/bamba_rota.cjs           # nicho Bamba · Rota Zona Sul: roteiro, Maps/Waze, visita → degustação → pedido → recompra, importação por bairro, celular
node tests/e2e/bamba_captacao.cjs      # Captar leads (mapa/Receita/IA simulados), sócios + LGPD, metas, briefing, ligações, otimizar rota, celular
node tests/e2e/bamba_logo.cjs           # logo oficial da Bamba no menu e na troca de nicho; link direto ?nicho=bamba#rota
node tests/e2e/pipeline.cjs             # Kanban/Lista, prioridade, teclado, perda com motivo, reversão quando o banco recusa, painel lateral, celular
node tests/e2e/revenda.cjs              # catálogo Bamba R$ 5,34 e sem duplicar, bonificação e ganho do cliente, calculadora (caso R$ 5 + 100% = R$ 10), proposta versionada, preço muda e versão antiga fica
node tests/e2e/relatorios.cjs           # 5 abas, filtros e clique no gráfico, exportação igual à tela (CSV/XLSX conferidos), perfil externo, fórmula bloqueada, resumo
node tests/e2e/nichos_operacao.cjs      # Resolve Lá: assinatura R$ 59,90 configurável, OS, reagendamento, checklist, foto, orçamento de peça, concluir e cobrar; CMV; honorários; sigilo Advocacia/Clínicas
node tests/e2e/rota_abas.cjs            # Rota em abas: agenda por dia, remarcar, feito, histórico por período/tipo, CSV, celular
node tests/e2e/automacoes.cjs           # sino: 4 regras, sem repetir, marcar lido, abrir ficha, prazos/fuso, desligar, banco simulado chama o servidor, celular
node tests/e2e/agentes_agenda.cjs       # Assistente Pessoal, fila de aprovação/auditoria/dedupe, SDR/Qualificador/Agendador/Pós-venda, Agenda Dia/Semana/Mês/Lista, Gmail/Maps/Waze, Achar CNPJs (BrasilAPI simulada), celular
node tests/e2e/cnpj_auto.cjs           # CNPJ automático: casamento com a base (nome+rua+número, telefone, empate, genérico), conferência na Receita, escolher no empate, Achar e conferir todos, Carteira, celular
node tests/e2e/modernizacao.cjs         # tema claro/escuro/sistema, menu recolhível, Início com período, Carteira por abas, busca por telefone
node tests/e2e/bamba_condicoes_eventos.cjs  # PDF de condições on trade (36 latas, D+2, boleto 7 dias) + PDF antigo mantido, clientes sem compra (importar/dedupe/completar com fonte simulada), Desafio Ambulante, Eventos pela cartilha
node tests/e2e/saude_cnpj.cjs           # consulta de CNPJ com reserva (BrasilAPI -> CNPJá; 404 não troca de fonte) e tela Saúde das integrações
node tests/e2e/estoque_margem.cjs       # estoque (saldo derivado, mínimo, amostra, Omie não baixa), margem com custo em branco/preenchido, desconto, DRE mês e ano, aviso de listas prontas
node tests/e2e/organizar.cjs           # etiquetas, visões salvas, duplicados (mesclar e desfazer)
node tests/e2e/importar_csv.cjs        # importar CSV com mapeamento de colunas e prévia (não grava na prévia, duplicados, CNPJ inválido, HTML no cabeçalho)
node tests/visual/teste_visual.cjs      # regressão visual (Início, Carteira, Pipeline, Relatórios, Rota em 390/820/1440); --atualizar só para mudança de visual aprovada
node tests/e2e/marca_login_hub.cjs      # marca/contraste, tela de entrada, esqueci a senha, convites, Hub Nova empresa (banco SIMULADO por stubs)
```

## 7. Estado em 14/12/2026

| Item | Estado |
|---|---|
| App local: Kanban multinicho, prospecção, campanhas + página de captura, cobranças/mensalidades, régua, Pix, recibo | Pronto, testado no navegador (55 verificações) |
| Banco multiempresa (migrations 01–06 + seed) | Pronto, testado em PostgreSQL local (39 + 27 verificações + atualização de banco antigo). **Não rodado no Supabase real** |
| Edge Functions lead-webhook, whatsapp-send, asaas-webhook, asaas-cobrar | Esqueletos testados com simulação (16 verificações). **Não implantados, não testados com Asaas/Meta reais** |
| Telas Atendimentos (agenda + link público), Alunos, Produtos e pedidos, Financeiro e fiscal | Prontas no modo local, testadas no navegador (50 verificações). Sincronização com o banco escrita, **não testada contra Supabase real** |
| Página agendar.html com banco | Chama as funções m14_public_* (testadas no PostgreSQL local); a chamada HTTP real ao Supabase **não foi testada** |
| Equipe, Turmas e presença, consentimento do responsável, Hub M14, papel professor (migração 07) | Telas prontas no modo local, testadas no navegador (50 verificações); banco testado no PostgreSQL local (27). **Não testado no Supabase real** |
| Marca do cliente, tela de entrada, recuperação de senha, convites por papel, Hub Nova empresa/Editar (migração 08) | Banco testado no PostgreSQL local (55); telas testadas no navegador com banco simulado (65). **Não testado no Supabase real; envio de e-mail precisa de SMTP próprio** (ver docs/seguranca.md) |
| Nicho Bamba · Rota Zona Sul + tela Rota de visitas (docs/bamba-rota-zona-sul.md) | Pronto no modo local, testado no navegador (46 verificações). Sem migração: usa atividades (`meeting` + `channel`) e `custom`. Roteiro do dia e metas só no aparelho. Condições comerciais da Bamba pendentes |
| Captar leads (mapa + Receita), metas/briefing, Roteiro de ligações, otimizar ordem da rota (15/12/2026) | Testado no navegador com APIs simuladas (62 verificações, tests/e2e/bamba_captacao.cjs). Chamadas reais a Nominatim/Overpass/BrasilAPI dependem da rede do usuário. Banco de leads e metas só no aparelho |
| Automações (migração 09): avisos de follow-up vencido, negócio parado, sem próxima ação, recompra, com prazos e fuso por empresa | Banco testado no PostgreSQL local (36); tela testada no navegador (31). Em 15/12/2026, com autorização do Michel, migração 09 e pg_cron (job `m14-automacoes`, a cada 30 min) aplicados no projeto Supabase CRM test Swile (yjomvwnxqinbmoqyeyre, só tabelas m14_). 1ª execução ok (0 avisos: a empresa ainda não tem contas no banco) |
| Etapa 6 (15/12/2026): nicho Resolve Lá (assinatura + OS), OS também em Reparos, CMV (Restaurantes), honorários e sigilo (Advocacia), sigilo (Clínicas) | Modo local, testado no navegador (50). Sem migração: OS e assinatura ficam em `m14_accounts.custom`. **Fotos só no aparelho** (precisa do Supabase Storage). Cobertura da assinatura é o que o usuário marcar; o contrato define o que cobre |
| Etapa 7 (15/12/2026): Agentes por regras com fila de aprovação e auditoria, Agenda Dia/Semana/Mês, contato em 1 clique (Gmail, Maps, Waze), Achar CNPJs | Modo local, testado no navegador (73) com BrasilAPI simulada. Fila, auditoria e registro de CNPJ ficam no aparelho (ainda sem tabela no banco). Agentes não usam IA; a sugestão de CNPJ por IA só roda com a chave do usuário e é sempre conferida na Receita |
| CNPJ automático na Captar leads e na Carteira (base da Receita mensal + BrasilAPI) | Testado no navegador com base e BrasilAPI simuladas (31). Testes que contam consultas à Receita desligam com m14_cnpj_auto_<nicho> {on:false}. A base depende do GitHub conseguir baixar os dados abertos da Receita |
| App usa org do usuário sem seletor de empresa | Limitação: um login = uma empresa |

## 8. Backlog priorizado

Base: pesquisa de lacunas de 14/12/2026 (Escola, Reparos residenciais, transversal), documento
"M14: lacunas por nicho e prioridades" (https://claude.ai/artifact/K7QTcGYkjw4yFVd2CX7Q1x). Valor e esforço são estimativas, não medições.

0. **Rodar o banco no Supabase real** (Michel, pelo passo a passo) e testar login + sincronização com dados de teste. Pré-requisito de tudo que usa banco.
1. FEITO (fatia 1): Equipe, papel professor, Turmas e presença com relatório (75% e Conselho Tutelar), consentimento do responsável, Hub M14.
2. **Fatia 2: Reparos (piloto Redilar)**. Orçamento discriminado (mão de obra, materiais, prazo) com validade padrão de 10 dias (CDC art. 40)
   → aprovação do cliente (link ou WhatsApp) → ordem de serviço (número, endereço, técnico, horário previsto/realizado, diagnóstico,
   materiais usados, valor, assinatura) → "Concluir e cobrar". Garantia de 90 dias com lembrete (CDC art. 26). Técnico (`m14_staff`) no atendimento e rota do dia.
   Antes: importar a base de clientes da Redilar (CSV → Contas, dedupe por telefone).
3. **Fatia 3**: fotos antes/depois na OS (Supabase Storage, bucket privado por `org_id`, URLs assinadas); notas e boletim (Escola).
4. **Fatia 4**: comunicados por turma pela API oficial do WhatsApp (opt-in, template aprovado); portal do cliente (aprovar orçamento, ver boletos e recibos).
5. **Asaas real**: chave do cliente em Secrets, `ASAAS_ORG_ID`, webhook cadastrado, botão "Emitir boleto/Pix" chamando `asaas-cobrar`.
6. **WhatsApp oficial**: número verificado, templates aprovados, botão "Enviar pela API" chamando `whatsapp-send`; webhook de status.
7. **Segredos por empresa** no Supabase Vault (`m14_org_integrations`) em vez de um único segredo.
8. **Seletor de empresa** no app (um login em várias empresas). FEITO: convite de equipe por e-mail e onboarding pelo Hub (migração 08).
8b. Do benchmark (docs/benchmark-nichos.md): portal do cliente (aprovar orçamento, boletos), pedido de avaliação pós-serviço, Kanban de pedidos para restaurantes, prazos/andamentos para advocacia, comunicados por turma. MFA para o admin da plataforma.
9. Agenda: lembrete automático na véspera (só WhatsApp oficial + opt-in), captcha na página pública se aparecer abuso. Recorrência (manutenção preventiva).
10. Produtos: entrega automática do infoproduto quando o webhook confirmar o pagamento.
11. Fiscal: emissão de NFS-e via provedor (o Asaas emite) e registro em `m14_fiscal_docs`.
12. Meta Lead Ads em produção (`lead-webhook?src=meta`), com pergunta de consentimento no formulário.
13. Depois: offline completo no celular, folha de pagamento (melhor integrar com o contador do que calcular encargos aqui).

## 9. Decisões já tomadas (não reabrir sem o Michel)

- Banco: um banco para todas as empresas, isolamento por `org_id` + RLS. Em 15/12/2026 o Michel autorizou usar o projeto "CRM test Swile" só com `m14_` (substitui a ideia de projeto novo por enquanto).
- Provedor de pagamento recomendado: **Asaas** (conta do próprio cliente). Ainda não confirmado pelo Michel.
- Swile CRM continua separado e intocado.

## 10. Como trabalhamos (fluxo obrigatório)

1. **Incremental e sem destruir**: preserve a arquitetura e as funções existentes. Mudança nova = módulo novo ou ajuste pequeno.
2. **Branch + PR**: trabalhe em branch própria, abra PR contra `main`, rode os testes e **peça OK do Michel antes de publicar** (merge). Merge na `main` = produção (GitHub Pages).
3. **SQL no banco real só com OK explícito do Michel**. Mostre antes o que vai rodar. Aplicar pelo **SQL Editor do Supabase** (o pedido de confirmação de ferramentas automáticas costuma expirar). SQL sempre aditivo e idempotente, em nova migração `supabase/migrations/`.
4. **Só declare o que foi testado de verdade.** Diga o que é "verificado", o que é "simulado" (as suítes e2e usam APIs simuladas) e o que depende do navegador do Michel (BrasilAPI, CNPJá, mapa, login e sincronização reais).
5. **Não invente dados** (preços, custos, clientes, saldos). Campo desconhecido fica em branco ou "a confirmar".
6. **Repositório é PÚBLICO**: nunca commite nomes reais de clientes, valores de compra, chaves, senhas ou tokens. Dados reais do Michel vão pela tabela `m14_kv` (linha privada, RLS) ou pela tela de importação.
7. **Segredos**: chave de IA (Gemini) é do Michel e só vale na aba dele; `service_role`/secret só em Edge Function Secrets. Peça ao Michel; não peça no chat nem grave no Git.
8. **Sem custo novo** (IA paga, API paga) sem aprovação. A tela Saúde das integrações só checa a chave, nunca gera texto.
9. Visual premium e sem emojis; português do Brasil simples; datas dd/mm/aaaa; dinheiro R$ 1.234,56.
10. Ao terminar: rode `node --check js/*.js` e as suítes e2e afetadas (todas antes do PR), atualize este arquivo (estrutura, testes, estado), suba o `CACHE` em `sw.js` e descreva no PR o que mudou e o que não foi verificado.

### Deploy
- Push na `main` dispara `Checks` (checagem de sintaxe e testes) e `Deploy GitHub Pages`. Site: https://m14projetos-collab.github.io/M14-CRM/ . O sandbox de desenvolvimento não alcança github.io: confie no status dos workflows.
- Se o deploy falhar com "No artifacts github-pages" (falha esporádica do GitHub), rode de novo pelo workflow `deploy.yml` (workflow_dispatch na `main`).
- Service worker (`sw.js`, `CACHE = "m14-crm-vNN"`): suba o número quando mudar arquivos do app.

## 11. Estado em 16/12/2026 (resumo para quem assume)

Publicado na `main` (PR #6 a #18): modernização (tema, menu, Início com período, Carteira, Pipeline, Revenda/proposta, Relatórios 5 abas, automações, nichos Resolve Lá/Restaurantes/Advocacia/Clínicas, agentes por regras, agenda, CNPJ automático), "tudo no Supabase" (`m14_kv`, migração 10), permissões por pessoa e cargos (migração 11), pacote Bamba (condições on trade, clientes sem compra, Desafio Ambulante, Eventos, Vendas e bonificação, forma de pagamento), Saúde das integrações, CNPJ com reserva (BrasilAPI e depois CNPJá), visual Bamba no Ambulante e Eventos, **Estoque** (`js/estoque.js`) e **Margem e DRE** no Financeiro (`js/margem.js`).

Banco real (projeto `yjomvwnxqinbmoqyeyre`): migrações 01 a 11 aplicadas; empresa `m14` (owner: o Michel); `m14_kv` com duas linhas privadas de importação: `m14_import_clientes_sem_compra` (15 clientes) e `m14_import_vendas_omie` (26 clientes). Elas aparecem na Carteira como "Revisar e importar" e entram com antes/depois, sem duplicar.

### Fatos da Bamba (fonte: Michel / PDF "Condição Comercial RJ ON TRADE" / Cartilha BAMBA 2.0)
- Preço ao ponto: **R$ 5,34 por lata (valor da NF)**; lata de 269 ml; pack de 6; **pedido mínimo 36 latas (6 packs)**; entrega **D+2 para a capital**; pagamento padrão **boleto 7 dias** (o app permite escolher boleto, Pix, cartão, dinheiro, transferência ou outro, com prazo editável).
- O PDF **não** traz exclusividade, comissão nem frete: ficam "a confirmar".
- **Desafio Bamba Ambulante**: R$ 5 por lata ao ambulante; 1 pack de bonificação a cada 3 comprados; a cada 5 ambulantes que viram ponto de venda, R$ 300 de bonificação ao representante. Prazo do desafio **não informado** (campo editável).
- **Eventos**: guia interno da Cartilha BAMBA 2.0 (critérios, sem valores). Nunca vai ao cliente.
- **Custo por lata para o Michel: ainda não informado.** Fica em branco em Financeiro > Margem e DRE. Custo, margem e DRE nunca vão para proposta, catálogo ou PDF do cliente.
- O deck "BAMBA COM V01" é pitch para investidores: **não** usar como material de cliente.
- Cores da marca: azul #001F5F, verde #49AE53, rosa #FFAABF; logo em `icons/bamba-logo.png`; latas em `icons/bamba/`.

### Pendências abertas
- Exclusão de pedidos: aplicar migração 13 antes de publicar. Pedido sem cobrança pode sair de Pedidos. Ao excluir a cobrança vinculada, somem o pedido, seus itens e a nota automática identificável. Cobranças com histórico de pagamento, financeiro, fiscal ou de provedor ficam protegidas. O estoque de entregas excluídas é devolvido.
- Agente M14: briefing, análise e rascunho editável no Início, Relatórios, Campanhas, Rota de visitas e Atendimentos. Usa agregados, a chave da aba e a escolha manual da conversa no WhatsApp.
- Início da Bamba: pedidos comerciais da ficha mais pedidos históricos da Rota alimentam o indicador e a meta. O botão Editar metas abre o mesmo editor de Relatórios. `modernizacao.cjs` cobre contagem, exclusões, fuso e edição.
- Gemini: o padrão é `gemini-3.5-flash-lite`. Preferências salvas como `gemini-2.5-flash` usam o modelo substituto. O teste `bamba_captacao.cjs` cobre o novo modelo e a pesquisa com a API simulada. A chamada real depende da chave nesta aba.
- Menu Pedidos abre o histórico com busca por número ou cliente e períodos de criação. Em Cobranças, o indicador Em atraso abre títulos vencidos e o resumo por cliente.
- Pedido On Trade da Bamba: usa a ficha e o catálogo para montar venda e bonificação por pack, com horário, observação e pagamento. Copia o texto para envio manual no WhatsApp. Antes de publicar, aplicar a migração 12 (campo `m14_orders.on_trade`) no Supabase autorizado.
- Sincronização: a leitura tenta renovar a sessão uma vez quando recebe HTTP 401. Um erro de leitura aparece no CRM e os botões de atualização só confirmam o download quando a leitura funciona. O teste `kv_sync.cjs` cobre a recuperação e a recusa HTTP 403 com APIs simuladas.
- Michel: abrir Carteira > Clientes sem compra e importar as listas; lançar a entrada inicial do estoque; informar o custo por lata; testar login e sincronização reais em outro aparelho.
- A confirmar com a Bamba: exclusividade, comissão, frete, prazo do desafio, se o ambulante precisa de CNPJ/MEI, nome do cliente do evento de setembro no Arpoador.
- Base da Receita (CNPJ em lote): o download pelo GitHub é bloqueado; hoje o app consulta CNPJ um a um (BrasilAPI e CNPJá de reserva). Plano B: rodar `scripts/base_receita.py` no computador do Michel.
- Itens dentro de uma mesma área de permissão ainda não são separados (ex.: ver margem dentro de Estoque).
- Rota offline (sem sinal na rua): combinado com o Michel começar na semana de 21/12/2026. Hoje o app só guarda o que já carregou; falta cache da rota do dia e fila de registros para enviar quando voltar o sinal.
- Ideias: agentes no servidor (Edge Function; precisa de OK e custo de IA), Asaas real, WhatsApp oficial, fotos da OS no Storage.

### Ajustes da auditoria da Bamba em 17/12/2026

- Financeiro > Minhas comissões calcula a taxa mensal sobre pedidos comerciais On Trade marcados pelo vendedor a partir de 16/12/2026. O fechamento pessoal usa armazenamento local separado por usuário. O painel de MEI acompanha o faturamento fiscal informado com os tetos oficiais de 2026 a 2028.
- Novos pedidos On Trade trazem prazo de até três dias e o pedido salvo oferece confirmação ao cliente por rascunho no WhatsApp. O formulário aponta para a consulta estadual da SEFAZ-RJ.

- Início, Rota e Relatórios consultam a mesma lista de pedidos comerciais da Bamba. Relatórios respeita bairro e segmento, mostra situação e origem, preserva centavos e usa o custo configurado no Financeiro.
- Metas comerciais da Bamba são salvas por mês em `m14_goals`. O editor preserva valores legados no mês corrente ao salvar a primeira meta mensal. A meta mensal de pedidos é compartilhada com a Rota.
- Início, Vendas e Relatórios usam o cabeçalho da Bamba. A área principal ocupa a largura do celular, Pedidos mostra as ações por cartão e Vendas separa histórico de venda e de bonificação por filtro.
- A contagem inicial registra a data, o total e a quantidade por sabor na nota. O livro de estoque ainda controla saldo agregado em latas. O custo continua opcional no Financeiro.
- Saúde das integrações sinaliza quando a base mensal da Receita está indisponível. A consulta individual continua disponível para CNPJs conhecidos.
- Os testes de navegador usam registros fictícios. As mudanças usam as tabelas e chaves existentes.
