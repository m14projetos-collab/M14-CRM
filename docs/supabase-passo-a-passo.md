# M14 Plataforma: passo a passo para criar o banco

Este guia é para fazer sozinho, sem precisar programar. Leva uns 20 minutos.
Você vai criar um projeto Supabase **novo** chamado `M14 Plataforma`. Não use o projeto do Swile nem o M14 OS.

## Antes de começar: o limite do plano gratuito

Sua organização **M14 Company** está no plano Free e já tem 2 projetos ativos (M14 OS e Futebol dos Amigos).
O plano Free permite **2 projetos ativos** e conta os projetos de todos os donos/admins da organização
([Billing FAQ do Supabase](https://supabase.com/docs/guides/platform/billing-faq)). Para criar o terceiro, escolha um caminho:

| Caminho | Custo | Observação |
|---|---|---|
| Pausar o "Futebol dos Amigos" | R$ 0 | Projeto pausado não conta no limite. Dá para reativar depois. |
| Assinar o Pro na organização | US$ 25/mês + uso | Necessário quando tiver cliente pagando (sem pausa por inatividade, backups diários). |

Recomendação: pausar o "Futebol dos Amigos" agora, usar o Free no piloto e só assinar o Pro quando o primeiro cliente pagar.
Atenção: no Free, o projeto **pausa sozinho após 1 semana sem uso**. Para cliente real, use o Pro.

## Passo 1. Criar o projeto

1. Entre em https://supabase.com/dashboard e abra a organização **M14 Company**.
2. Clique em **New project**.
3. Nome: `M14 Plataforma`. Região: **South America (São Paulo)**.
4. Senha do banco: clique em **Generate a password** e guarde num gerenciador de senhas. Não mande essa senha para ninguém, nem para assistentes de IA.
5. Clique em **Create new project** e espere uns 2 minutos.

## Passo 2. Rodar o SQL

1. No menu da esquerda, abra **SQL Editor** e clique em **New query**.
2. Abra o arquivo `supabase/m14_plataforma_completo.sql` do repositório (no GitHub, botão **Raw**), copie tudo e cole.
3. Clique em **Run**. Deve aparecer "Success. No rows returned".
   - Se o Supabase mostrar um aviso sobre RLS ou "destructive operation", pode confirmar: o arquivo só cria tabelas `m14_` e não apaga nada.
   - Pode rodar de novo quando houver versão nova do arquivo. Rode sempre o arquivo **completo**.

## Passo 3. Fechar o cadastro aberto e criar seu login

1. **Authentication > Sign In / Providers**: desligue **Allow new users to sign up**. Assim só entra quem você cadastrar.
2. **Authentication > URL Configuration**: em **Site URL** coloque `https://m14projetos-collab.github.io/M14-CRM/`.
3. **Authentication > Users > Add user > Create new user**: coloque seu e-mail e uma senha e marque **Auto Confirm User**.

## Passo 4. Criar as empresas (uma por cliente)

No **SQL Editor**, rode (trocando os e-mails):

```sql
-- sua empresa (para você usar o CRM)
select m14_admin_create_org('M14 Projetos', 'SEU-EMAIL-AQUI', 'm14');
select m14_admin_seed_org('m14', 'restaurantes');

-- piloto Redilar: crie antes o login do responsável em Authentication > Users
select m14_admin_create_org('Redilar', 'EMAIL-DO-RESPONSAVEL-REDILAR', 'redilar');
select m14_admin_seed_org('redilar', 'reparos');

-- incluir alguém da equipe (papéis: owner, admin, member, professor)
select m14_admin_add_member('redilar', 'EMAIL-DO-TECNICO', 'member');

-- escola: o professor cria o login dele; a secretaria cadastra o professor em Equipe com o MESMO e-mail;
-- depois você liga o cadastro ao login (ele entra com papel "professor")
select m14_admin_link_staff('escola-exemplo', 'EMAIL-DO-PROFESSOR');

-- Hub M14 (só para você): libera a visão de todas as empresas para o seu login
select m14_admin_add_platform_admin('SEU-EMAIL-AQUI');
-- plano e mensalidade que cada empresa paga ao M14 (aparecem no Hub)
select m14_admin_set_contract('redilar', 'piloto', 0, '2027-01-01');
```

- `m14_admin_seed_org` cria serviços, produtos e categorias do nicho **sem preço** (cada empresa define o seu).
- Quem é `professor` vê só as turmas em que é o professor responsável, os alunos dessas turmas e a chamada. Não vê contas, cobranças, financeiro nem telefones das famílias.
- O Hub M14 mostra só números somados por empresa (clientes, leads, recebido, vencido, último uso). Não mostra nomes nem telefones dos clientes das empresas.
- Quem é `member` vê e trabalha tudo da empresa, mas não exclui cobranças nem lançamentos financeiros e não vê a auditoria.
- Para bloquear um cliente que cancelou: `update m14_orgs set active = false where slug = 'redilar';` (os dados ficam guardados).
- Nesta fase, **cada login pertence a uma empresa**. Se você precisar entrar na Redilar, use um login separado para isso.

## Passo 5. Ligar o app ao banco

1. **Project Settings > API Keys**: copie a **Project URL** e a **Publishable key** (`sb_publishable_...`).
   Nunca copie a `secret` / `service_role` para o app.
2. No M14 CRM, abra **Configurações > Banco de dados**, cole a URL e a chave, clique em **Salvar conexão** e entre com o login do Passo 3.

## Passo 6 (depois). Funções do servidor: Asaas, WhatsApp e captação externa

Só quando for ligar cobrança automática, WhatsApp oficial ou formulários externos. Isso exige o Supabase CLI ou ajuda técnica.
A lista de segredos está em `supabase/functions/.env.example` (os valores vão em **Project Settings > Edge Functions > Secrets**, nunca no código).

| Função | Para quê | Estado |
|---|---|---|
| `lead-webhook` | Leads de site, n8n/Make/Zapier e Meta Lead Ads | Esqueleto testado com simulação, não implantado |
| `asaas-cobrar` | Gera boleto/Pix/cartão no Asaas | Rascunho, não implantado |
| `asaas-webhook` | Dá baixa quando o cliente paga (e lança a receita no financeiro) | Testado com simulação, não implantado |
| `whatsapp-send` | Envia modelo aprovado pela API oficial, só para quem deu opt-in | Esqueleto testado com simulação, não implantado |

Comandos (no computador, com o Supabase CLI instalado):

```bash
supabase login
supabase link --project-ref SEU_PROJECT_REF
supabase secrets set --env-file supabase/functions/.env   # arquivo com os valores reais, fora do Git
supabase functions deploy lead-webhook --no-verify-jwt
supabase functions deploy asaas-webhook --no-verify-jwt
supabase functions deploy asaas-cobrar
supabase functions deploy whatsapp-send
```

## O que foi testado e o que não foi

- **Testado** (PostgreSQL 16 local, com um "auth" simulado): o SQL completo roda duas vezes sem erro; 39 + 27 + 27 verificações (isolamento entre empresas, papéis, professor só nas turmas dele, chamada, Hub, papéis, captura pública, agendamento, financeiro automático e auditoria) passaram; atualizar um banco antigo (um usuário) também funciona.
- **Testado com simulação** (sem internet): as Edge Functions `lead-webhook` e `whatsapp-send` (13 verificações).
- **Não testado**: nada disso rodou ainda num Supabase real, nem contra Asaas ou Meta. O primeiro uso real deve ser com dados de teste.
