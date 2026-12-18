# Segurança do M14 Plataforma: checklist

Atualizado em 18/12/2026 (auditoria completa; ver seção 0). Divide o que **já está no código e foi testado** (PostgreSQL local e navegador) do que
**só pode ser feito ou verificado no Supabase real**. Nada aqui foi testado num projeto Supabase de verdade ainda.

## 0. Auditoria de 18/12/2026

**Banco real (projeto "CRM test Swile", lido em 18/12/2026, só leitura):** 38 tabelas no schema `public`, todas com RLS;
visitante sem login (anon) não tem permissão de leitura nem escrita em nenhuma; nenhum bucket de Storage; 0 fatores de MFA cadastrados;
Security Advisor sem nenhum alerta de nível ERROR. Alertas WARN: 4 funções públicas com token (captura e agendamento, de propósito),
23 funções internas executáveis por usuário logado (todas checam empresa/papel por dentro) e "proteção de senha vazada" desligada.

| Item novo | Como funciona | Teste |
|---|---|---|
| Content-Security-Policy nas 3 páginas | Só scripts do próprio site e do jsdelivr (biblioteca do Supabase); conexões só com Supabase e as APIs usadas; sem plugins, `<base>`, formulários externos nem iframes | `tests/seguranca/estatico.mjs` (CI) e todas as suítes e2e (violação de CSP aparece como erro) |
| Anti-clickjacking | O GitHub Pages não manda `X-Frame-Options`; o app se recusa a abrir dentro de outro site | revisão |
| Link público adulterado | Captura e agendamento só enviam dados para `https://<projeto>.supabase.co` | revisão + CSP |
| Ids seguros | Backup importado ou armazenamento corrompido com id fora de `[A-Za-z0-9_.:-]` é descartado (ids vão em atributos HTML) | `tests/e2e/seguranca_xss.cjs` |
| XSS em todos os nichos | Texto malicioso em todos os campos de conta, atividade, cobrança, campanha, produto, pedido, aluno, equipe, financeiro, nicho criado | `tests/e2e/seguranca_xss.cjs` (16 nichos × 29 telas + ficha) |
| Isolamento total | Para cada uma das 28 tabelas com `org_id`, um usuário da empresa A não lê, altera nem apaga nada da B; anon não lê nada; nenhuma política "aberta"; toda função `security definer` com `search_path` fixo; visitante só executa as 4 funções com token | `tests/sql/90` (CI) |
| Migração 14 | `m14_default_org` não revela a empresa de outro usuário; funções de validação fechadas para anon | `tests/sql/90` |

**Depende do Michel (painel do Supabase/GitHub):** ligar "Leaked password protection" e MFA (TOTP) para o login de administrador;
CAPTCHA no cadastro se aparecer abuso; SMTP próprio; avaliar deixar os repositórios privados (hoje são públicos);
aplicar a migração 14 pelo SQL Editor.

## 1. Já feito no código (testado localmente)

| Item | Como funciona | Teste |
|---|---|---|
| Isolamento entre empresas | Toda tabela de negócio tem `org_id`; RLS com `m14_is_member` / `m14_is_admin`; o gatilho `m14_fill_org` recusa ligar registros de empresas diferentes | `tests/sql/10` |
| Nenhuma chave secreta no front | O app só guarda a URL do projeto e a chave pública (`sb_publishable_...`). Asaas, WhatsApp e `service_role` só em Edge Function Secrets | revisão + `tests/functions` |
| Papéis | `owner`, `admin`, `member` (equipe/técnicos), `professor` (só as turmas dele) | `tests/sql/30`, `tests/sql/40` |
| Convite por e-mail | Dono/admin registra o convite (`m14_invites`). A pessoa cria a própria senha. O convite só é aceito no login **com e-mail confirmado** e vale 14 dias. Ninguém se convida como dono pela API | `tests/sql/40` |
| Troca de papel e remoção | Só dono/admin. Ninguém muda o próprio papel. O papel de dono não muda pela tela. Só o dono mexe em administradores | `tests/sql/40` |
| Onboarding pelo Hub | `m14_platform_create_org`, `m14_platform_update_org`, `m14_platform_invite` só para quem está em `m14_platform_admins` (cadastrado no SQL Editor) | `tests/sql/40` |
| Marca do cliente | `theme` validado no banco: só `color` (#RRGGBB), `logo` (imagem PNG/JPEG/WebP em data URL, até 200 mil caracteres) e `name` (até 60). Sem SVG (evita script embutido) | `tests/sql/40` |
| Contraste | A cor da marca ganha texto branco ou escuro, o que passar de 4,5:1 (WCAG AA). Texto na cor da marca é escurecido se precisar | `tests/e2e/marca_login_hub.cjs` |
| Senha | Mínimo de 8 caracteres no app. "Esqueci a senha" responde a mesma mensagem exista ou não o e-mail | e2e |
| Auditoria | `m14_audit_log` registra alterações das tabelas principais, inclusive convites; só admin lê | `tests/sql/10`, `40` |
| Páginas públicas | Captura e agendamento usam funções com token, limite por empresa e consentimento obrigatório | `tests/sql/10`, `20` |
| Funções do banco | Toda função `security definer` usa `set search_path = ''` | revisão |

## 2. Depende do Supabase real (fazer no painel e verificar)

Nada abaixo dá para testar daqui: o ambiente de desenvolvimento não acessa `supabase.co`.

1. **Rodar a migração 08** (arquivo completo `supabase/m14_plataforma_completo.sql`). Precisa da sua confirmação, é mudança em produção.
2. **Authentication > URL Configuration**: Site URL = endereço do app; em **Redirect URLs** inclua o mesmo endereço.
   Sem isso, o link de "Esqueci a senha" e o de confirmação voltam para `localhost:3000` (padrão do Supabase).
3. **Confirmar e-mail ligado** (padrão nos projetos hospedados). O aceite de convite depende disso.
4. **E-mail próprio (SMTP)**: o serviço de e-mail padrão do Supabase **só entrega para os e-mails da equipe do projeto
   e no máximo 2 mensagens por hora** ([documentação](https://supabase.com/docs/guides/auth/auth-smtp)).
   Para clientes reais receberem confirmação e recuperação de senha, configure um SMTP (Resend, Brevo, Amazon SES etc.).
   Preço e limite gratuito de cada provedor: conferir no site deles antes de escolher.
   Sem SMTP, a saída é criar o login em **Authentication > Users > Add user** com **Auto Confirm User** e mandar a senha provisória à pessoa por um canal seguro.
5. **Cadastro aberto (Allow new users to sign up)**: o "Primeiro acesso" precisa dele **ligado**. Quem se cadastrar sem convite
   não vê nada (a RLS não dá acesso a nenhuma empresa). Se preferir fechado, crie os logins manualmente (item 4).
6. **Proteção de senha vazada e política de senha** (Authentication > Policies / Passwords): avaliar se está disponível no seu plano.
7. **CAPTCHA** no login/cadastro (Authentication > Bot and Abuse Protection) se aparecer cadastro automatizado.
8. **MFA** (segundo fator) para o seu login de administrador da plataforma: recomendado antes de ter clientes pagantes. O app ainda não tem a tela de MFA.
9. **Backups**: o plano gratuito tem limites e o projeto pausa sem uso. Backup diário e recuperação a um ponto no tempo (PITR) são de planos pagos; decidir junto com o plano.
10. **Advisors** (Database > Advisors > Security): rodar depois da migração e corrigir alertas.
11. **Teste real com dados de teste**: dois logins de empresas diferentes, conferir que um não vê o outro; convite de professor; esqueci a senha.

## 3. Limitações conhecidas

- Um login pertence a uma empresa (sem seletor de empresa). Convite para outra empresa fica pendente e aparece como `other_org`.
- O logo fica no banco como imagem pequena (até ~150 KB). Arquivos grandes (fotos de OS) vão para o Storage, em fatia futura.
- Sessão do Supabase fica no `localStorage` do navegador (padrão da biblioteca). Em computador compartilhado, use "Sair".

## Sigilo por nicho (15/12/2026)

- Campos com `private: true` (Advocacia: resumo do caso; Clínicas: observação clínica) aparecem só na ficha, com a marca "sigiloso".
- Não entram na exportação de contas, nos relatórios, no formulário público de campanha nem no texto enviado à IA.
- Em nichos `confidential` (Advocacia, Clínicas), as observações livres da conta também não vão para a IA.
- Clínicas: dado de saúde é dado sensível (LGPD, art. 11). O CRM não é prontuário: evite registrar diagnóstico.
- Limitação: o campo continua no `custom` da conta no banco, protegido pela RLS da empresa (quem é membro lê). Não há permissão por campo.
