# Dados do navegador no banco (m14_kv)

Até a migração 10, só contas, atividades, campanhas, cobranças e os módulos (produtos, agenda, financeiro etc.) iam para o Supabase. Leads captados, metas, roteiro, fila e histórico dos agentes e preferências ficavam só no `localStorage`. Agora vão para a tabela `m14_kv`, por empresa.

## Como funciona
- Tabela `m14_kv (org_id, key, value jsonb, updated_at, updated_by)`, chave primária `(org_id, key)`. RLS: só membros da empresa (`m14_is_member`); professor e anônimo não acessam. Limite de 2 MB por valor. `org_id` é preenchido pelo gatilho `m14_fill_org()`.
- `js/kvsync.js` observa `localStorage`: gravar uma chave da lista marca como pendente e envia em ~1,5 s (e ao fechar a aba).
- Ao entrar, baixa as chaves do banco. O que só existe neste navegador sobe (importação única, nada é apagado aqui).
- Conflito: se este navegador mexeu e o banco também, vale o daqui. Na primeira sincronização com os dois lados preenchidos, vale o banco e a cópia local fica em `m14_kvbak_<chave>`.
- Sem login, sem rede ou sem a migração 10: continua tudo local e o app avisa.
- Roteiro e metas de visita vivem dentro do estado principal e viajam como a chave `m14_route_state`.

## O que NÃO vai ao banco
Chave e modelo de IA (segredos), tema, abas, fotos de OS (`m14_os_fotos`), caches de mapa/município e avisos locais.

## Ligar o banco no site publicado
O site em https usa por padrão o projeto Supabase configurado em `js/config.js` (URL e chave publicável, públicas por desenho). Em `http://localhost` e nos testes nada liga sozinho.
Se o banco ainda não tem contas, o app oferece enviar tudo deste navegador no primeiro login.
