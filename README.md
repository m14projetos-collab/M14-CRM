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
