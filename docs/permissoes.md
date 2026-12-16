# Permissões por pessoa, cargos e matrícula (migração 11)

## Regra
- **Dono e administrador**: acesso total, sempre.
- **Membro sem restrição** (todos os que já existiam): continua com acesso total até o dono restringir.
- **Membro com permissões**: cada área vale `Sem acesso`, `Só ver` ou `Ver e alterar`. Área fora da lista = sem acesso.
- **Professor**: igual antes (só as próprias turmas, alunos delas e chamada).

## Áreas
Comercial, Captação e Receita, Campo, Campanhas, Operação, Estoque e produtos, Financeiro, Relatórios da equipe, Escola (só no nicho escola), Equipe.
O relatório de margem e lucro fica na área **Financeiro**, separado dos relatórios da equipe.

## Onde é aplicado
No **banco**, por políticas RLS restritivas (`m14_can(org, área, 'read'|'write')`) em cada tabela. As telas só espelham: escondem o menu, voltam para o Início se a pessoa abrir o endereço de uma área sem acesso e mostram aviso em áreas só de leitura. Os dados de `m14_kv` (leads, roteiro, metas) seguem a área da chave (`m14_kv_area`).
Limite atual: dentro de uma área a regra vale para a área inteira (ex.: Comercial inclui Carteira, Pipeline, Agenda e Ligações). Itens separados dentro da mesma área ficam para uma próxima etapa.

## Cargos por nicho
`js/permissoes.js` lista os cargos de cada nicho (Bamba sem professor; Escola com professor e coordenação; SaaS com TI e desenvolvedor; Advocacia com advogado, assistente e estagiário; Reparos com técnico de manutenção). Escolher o cargo sugere as permissões; o dono ajusta área por área em Equipe, Acessos, botão Acesso. O convite já leva cargo e permissões.

## Matrícula
Cada pessoa recebe uma matrícula por empresa (M0001, M0002...), gerada pelo banco e que nunca muda. A auditoria (`m14_audit_log.matricula`) grava a matrícula de quem criou, alterou ou apagou contas, cobranças, pedidos, produtos e atividades.
