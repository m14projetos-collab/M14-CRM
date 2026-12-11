# M14 CRM

CRM multinicho do M14. Cada nicho é um CRM completo: campos próprios, funil de 6 fases (cores por fase), modelos de WhatsApp e e-mail, playbook (descoberta, objeções, cadência), prospecção por CNAE e prompt do Agente de IA.

Nichos que já vêm prontos: Restaurantes & Food Service, Bebidas (PDVs e distribuição), Advocacia, Benefícios corporativos (modelo Swile), Escritórios de contabilidade, Clínicas/saúde/estética, Tecnologia & SaaS B2B, Leads pessoas físicas (base própria, com consentimento) e Nicho personalizado. Todos editáveis no **Estúdio de nichos**; dá para duplicar, criar, exportar e importar nichos.

## Como funciona

- **Local primeiro:** sem configurar nada, tudo fica salvo no navegador (localStorage).
- **Supabase (opcional):** rode `supabase/schema.sql` no SQL Editor, coloque a URL e a chave pública em Configurações e entre com e-mail e senha. Tabelas com prefixo `m14_` e RLS por usuário (cada login só vê as próprias linhas).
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
