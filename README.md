# M14 CRM

CRM multinicho do M14. Cada nicho é um CRM completo: campos próprios, funil de 6 fases (cores por fase), modelos de WhatsApp e e-mail, playbook (descoberta, objeções, cadência), prospecção por CNAE e prompt do Agente de IA.

Nichos que já vêm prontos: Restaurantes & Food Service, Bebidas (PDVs e distribuição), Advocacia, Benefícios corporativos (modelo Swile), Escritórios de contabilidade, Clínicas/saúde/estética, Tecnologia & SaaS B2B, Leads pessoas físicas (base própria, com consentimento) e Nicho personalizado. Todos editáveis no **Estúdio de nichos**; dá para duplicar, criar, exportar e importar nichos.

## Como funciona

- **Local primeiro:** sem configurar nada, tudo fica salvo no navegador (localStorage).
- **Supabase (opcional):** banco **M14 Plataforma** (multiempresa). Siga `docs/supabase-passo-a-passo.md`: rode `supabase/m14_plataforma_completo.sql` num projeto novo, crie as empresas e cole a URL e a chave pública em Configurações. Cada empresa só vê os próprios dados (RLS por empresa).
- **Prospecção:** filtro por CNAE, UF, município e porte.
  - Lista completa e gratuita: `scripts/prospectar_receita.py` sobre os Dados Abertos do CNPJ da Receita Federal; o CSV gerado é importado em Prospecção.
  - Por CNPJ: consulta na BrasilAPI (um por vez).
  - Busca rápida: links para Google Maps, Google, LinkedIn e CNPJá.
- **Agente de IA:** Google Gemini com a chave do usuário (fica só na aba, nunca vai para backup nem banco).
- **PWA:** pode ser instalado no celular.

## LGPD

Sem filtro por restrição de CPF ou dados de crédito. Pessoa física só com consentimento registrado (data e origem). Faixa etária só sobre a própria base.

## Estrutura

```
index.html          shell da aplicação
css/app.css         estilos
js/niches.js        registro de nichos (só dados)
js/store.js         estado local + sincronização Supabase
js/app.js           telas (Hoje, Contas, Ficha, Pipeline, Agenda, Playbook, Relatórios, Configurações)
js/prospect.js      prospecção
js/studio.js        estúdio de nichos
js/agent.js         Agente de IA
supabase/schema.sql banco (idempotente)
scripts/prospectar_receita.py  lista grátis da Receita
```

Sem etapa de build. Para rodar local: `python3 -m http.server` na pasta e abrir http://localhost:8000.

## Campanhas e cobranças (dez/2026)

- **Campanhas:** página de captura pública (`captura.html`) com aceite LGPD, links com UTM por canal, importação de leads do Meta Lead Ads/Google Forms e CPL/CAC por campanha. Os leads entram na 1ª fase do Kanban com a cadência criada.
- **Cobranças:** mensalidades (parcelas), cobranças avulsas, Pix copia e cola com valor, link de pagamento, régua de lembretes pelo WhatsApp em 1 clique, baixa manual com NFS-e.
- **Nichos novos:** Escola (captação e mensalidades) e Reparos residenciais.
- Banco: rode `supabase/migracao_02_campanhas_cobrancas.sql` depois do `schema.sql`.
- Plano completo e decisões: `docs/plano-m14-plataforma.md`. Pagamentos automáticos (Asaas): `docs/pagamentos.md`.

## M14 Plataforma: banco multiempresa (dez/2026)

- Banco versionado em `supabase/migrations/` (+ `supabase/seed.sql`); arquivo único para o SQL Editor gerado por `scripts/montar_sql.sh`.
- Empresas, equipe e papéis; alunos, serviços e agenda, produtos e pedidos, financeiro, fiscal, mensagens, auditoria.
- Edge Functions (esqueletos, não implantados): `lead-webhook`, `asaas-cobrar`, `asaas-webhook`, `whatsapp-send`. Segredos: `supabase/functions/.env.example`.
- Para assistentes de IA que forem continuar o projeto: leia `AGENTS.md`.

## Operação (dez/2026)

- **Atendimentos:** serviços com duração e preço, horários de atendimento, semana com situação de cada visita, confirmação e lembrete pelo WhatsApp em 1 clique, "Concluir e cobrar" (gera a cobrança).
- **Link de agendamento** (`agendar.html`): o cliente escolhe serviço, dia e horário livre pelo celular, com aceite LGPD e opt-in opcional de WhatsApp. O pedido entra como "A confirmar" com tarefa. Sem banco funciona só como demonstração no mesmo navegador.
- **Alunos** (nicho Escola): aluno ligado à família, turma, situação, mensalidades por aluno, rematrícula.
- **Produtos e pedidos:** produto, serviço avulso, infoproduto (link https), mensalidade e assinatura; pedido gera cobrança; entrega envia o link do infoproduto pelo WhatsApp.
- **Financeiro e fiscal:** contas a pagar e a receber, despesas fixas repetidas, categorias, fluxo de caixa de 6 meses, resultado do mês, notas registradas e CSV para o contador. Cobranças pagas entram sozinhas como receita.

## Equipe, turmas e presença, Hub M14 (dez/2026)

- **Equipe** (todos os nichos): funcionários com função, vínculo (CLT, PJ...), carga horária e turmas. Sem salário: folha fica com o contador.
- **Turmas e presença** (nicho Escola): turmas com professor, chamada do dia (presente, falta, justificada, atraso), relatório por turma, professor e período, com alerta abaixo de 75% (LDB art. 24, VI) e de aviso ao Conselho Tutelar (LDB art. 12, VIII: faltas acima de 30% do limite de 25%, ou seja 7,5% das aulas). Planilha CSV.
- **Consentimento do responsável** no cadastro do aluno (LGPD art. 14): data e nome de quem autorizou.
- **Papel professor**: com o banco, o professor entra e vê só as turmas dele e a chamada.
- **Hub M14**: visão do dono da plataforma sobre todas as empresas (mensalidade M14, usuários, clientes, leads, recebido, vencido, último uso e saúde verde/amarelo/vermelho). Sem banco, mostra uma demonstração por nicho.

## Marca do cliente, login e onboarding (dez/2026)

- **Marca por empresa (white-label)**: cor, logo e nome da empresa no app e nas páginas de captura e agendamento. O contraste é checado (WCAG AA, 4,5:1) e o texto é ajustado se precisar. Sem marca própria, usa a cor do nicho.
- **Tela de entrada** quando o banco está configurado: entrar, esqueci a senha (link por e-mail), primeiro acesso de convidado, ou continuar só neste navegador.
- **Convites da equipe por papel** (Administrador, Equipe/técnicos, Professor) em Equipe > Acessos ao sistema; trocar papel e remover acesso.
- **Hub M14**: Nova empresa (nicho, marca, dono, plano, mensalidade) e Editar, sem SQL Editor.
- Segurança e o que falta configurar no Supabase real: `docs/seguranca.md`. Benchmark por nicho: `docs/benchmark-nichos.md`.
