# Indicadores do Início e regras da Carteira

Tudo é calculado na hora, no navegador, a partir do que está cadastrado (contas, atividades e cobranças).
Nenhum número é estimado pelo sistema além do que a própria ficha diz (quantidade × valor unitário).
Datas no fuso do aparelho. O período padrão é o mês corrente; a comparação usa o período anterior de mesmo tamanho.

## Período

| Opção | Início | Fim (exclusivo) | Período anterior |
|---|---|---|---|
| Hoje | 00:00 de hoje | 00:00 de amanhã | ontem |
| Semana | segunda-feira | segunda seguinte | semana anterior |
| Mês | dia 1 | dia 1 do mês seguinte | mês anterior |
| Trimestre | 1º dia do trimestre | 1º dia do trimestre seguinte | trimestre anterior |
| Ano | 1º de janeiro | 1º de janeiro seguinte | ano anterior |
| Período | data inicial | dia seguinte à data final | mesmo número de dias antes |

## Indicadores

| Indicador | Fórmula | Data de referência | Observação |
|---|---|---|---|
| Vendas fechadas (Bamba: pontos que viraram clientes) | Σ (quantidade × valor unitário) das contas que viraram cliente no período | `won_at` | Valor é a estimativa da ficha. Sem preço cadastrado, mostra só a contagem |
| Pedidos no período (nichos de rota) | Contagem dos registros de Pedido da Rota. Na Bamba, soma também os pedidos comerciais da ficha | Rota: `done_at` ou `created_at`. Ficha: `created_at` | Na Bamba, a contagem usa o fuso de São Paulo e exclui cancelados e pedidos só de bonificação. Só vê pedidos da ficha quem pode ver Operação |
| Meta do mês | realizado ÷ meta mensal | mês corrente | Progresso no período Mês. Na Bamba, quem pode editar Relatórios também pode editar as metas pelo Início |
| Pipeline aberto | Σ valor das oportunidades em aberto | hoje (foto) | Em aberto = antes de virar cliente (Bamba: fases 1 a 4; demais: 1 a 5) |
| Previsão ponderada | Σ valor × probabilidade da fase | hoje (foto) | Estimativa, não garantia. Só aparece se as fases têm probabilidade |
| Follow-ups vencidos | nº de tarefas abertas com data < hoje | `due_date` | As de hoje aparecem à parte |
| Sem próxima atividade | nº de oportunidades em aberto sem tarefa aberta | hoje | |
| Negócios parados | oportunidades em aberto sem interação nem mudança de fase há N dias | última atividade | N = 14 (ajustável em Carteira > Prazos) |
| Carteira ativa | clientes com compra dentro do prazo de inatividade | `custom.ultimo_pedido` ou `won_at` | |
| Recompra vencida (rota) | clientes com último pedido há ≥ prazo de recompra | `custom.ultimo_pedido` | Bamba: 21 dias (premissa) |
| Novos leads | nº de contas cadastradas | `created_at` | |
| Taxa de conversão | ganhos ÷ (ganhos + perdidos) | `won_at` / `lost_at` | Denominador = negócios decididos no período |
| Faturado | Σ cobranças não canceladas | `due_date` | Só quando há cobranças |
| Recebido | Σ valor pago (ou valor) das cobranças pagas | `paid_at` | Só quando há cobranças |

Fechado, faturado e recebido são eventos diferentes: um fechamento de dezembro pode ser faturado em janeiro.

## Carteira: situação de cada conta

| Situação | Regra |
|---|---|
| Prospect | negócio em aberto (antes de virar cliente) |
| Ativo | cliente com compra (último pedido ou ganho) há até X dias. X = 2 × prazo de recompra em nicho de rota (Bamba: 42), 90 nos demais |
| Inativo | cliente sem compra há mais de X dias |
| Perdido | marcado como perdido (aparece na aba Inativos) |
| Reativação (lista de ação) | cliente inativo, cliente com recompra vencida, ou perdido há 90+ dias |

Os prazos ficam neste aparelho (localStorage `m14_carteira_cfg`) e podem ser mudados em Carteira > Prazos.

## Limitações conhecidas

- As contas ainda não têm "responsável": os números são da empresa inteira. Filtro por responsável fica para quando a base guardar isso.
- Valor de venda da Bamba depende do preço por lata ao ponto, que a Bamba ainda não confirmou. Sem preço, o valor fica zerado e a tela avisa.
- Busca por telefone ignora máscara, `+55` e zero inicial (`(21) 98888-1234` = `21988881234` = `+55 21 98888-1234`).

## Pipeline (etapa 2)

| Regra | Como é calculada |
|---|---|
| Tempo na fase | Dias desde o último registro "Fase: …" da conta; sem registro, desde o cadastro |
| Prioridade Alta | Próxima ação atrasada, ou sem interação há N dias (Carteira > Prazos, padrão 14), ou sem próxima ação e valor no quartil mais alto das oportunidades abertas (só com 4+ valores) |
| Prioridade Média | Sem próxima ação, ou próxima ação para hoje |
| Previsão ponderada | Soma de valor × probabilidade da fase, só oportunidades abertas e filtradas |
| Mudança de fase | Grava na tela na hora; com login, espera a confirmação do banco. Se o banco recusar, a fase, as datas de ganho/perda e o registro de histórico voltam ao que eram e aparece um aviso |

## Calculadora de revenda e proposta (etapa 3)

| Fórmula | Definição |
|---|---|
| Markup | (preço − custo) ÷ custo |
| Margem | (preço − custo) ÷ preço |
| Preço pelo markup | custo × (1 + markup) |
| Preço pela margem | custo ÷ (1 − margem). Margem de 100% ou mais é recusada |
| Teste | custo R$ 5,00 com markup 100% = venda R$ 10,00, lucro R$ 5,00, margem 50% |

- Custo zero ou vazio é recusado (evita divisão por zero). Preço abaixo do custo mostra aviso de prejuízo.
- Proposta: cada versão guarda itens, quantidades e preços do momento (custom.propostas, até 20 versões). Mudar o catálogo não altera versões salvas.
- A proposta mostra preço ao ponto, total, revenda sugerida e margem do ponto. O custo do catálogo (interno) nunca entra no texto, no PDF nem no WhatsApp.
- Catálogo Bamba: só sabores e lata (deck oficial). Preço ao ponto fica pendente até a Bamba enviar a tabela.

## Relatórios por abas (etapa 4)

| Aba | Registros (linhas da tabela e da exportação) | Depende do período? |
|---|---|---|
| Visão geral | Funil: contas por fase hoje, valor e ponderado. Indicadores "no período": novos leads, pedidos (rota) ou vendas, conversão | Funil não; indicadores sim |
| Prospecção | Contas cadastradas no período; contatos = interações (sem tarefas e mudanças de fase) no período | Sim |
| Clientes | Contas na fase de cliente (rota: 1º pedido ou mais), com situação da Carteira | Não (retrato de hoje) |
| Vendas | Bamba: pedidos da ficha e da Rota, com origem e situação. Outros nichos: ganhos no período (valor da ficha), ou lançamentos da Rota quando disponível | Sim |
| Pipeline | Oportunidades em aberto, valor, probabilidade, ponderado, próxima ação, dias na fase | Não |

- Filtros de região e segmento e o clique numa barra do gráfico valem para indicadores, tabela e exportação ao mesmo tempo.
- Na Bamba, Início, Rota e Relatórios contam os pedidos comerciais pela data de São Paulo. Pedidos cancelados, notas automáticas e pedidos só de bonificação ficam fora. Em um pedido misto, só as latas vendidas entram no total comercial.
- Pedidos da ficha usam o valor dos itens para quem tem acesso ao Financeiro. Na Rota, o valor é estimado pelo preço da ficha quando disponível. Total e ticket médio usam os pedidos com valor conhecido. Vendas e bonificação segue o livro de lançamentos e do Omie.
- Na Bamba, o custo interno usa o custo por lata em Financeiro › Margem e DRE. Nos outros nichos, usa a média dos custos cadastrados. A margem é (valor − custo) ÷ valor. Sem custo cadastrado, o campo fica em branco.
- Metas comerciais da Bamba têm vigência por mês. A Rota consulta a mesma meta mensal de pedidos do Início e de Relatórios.
- Perfil "Compartilhar com terceiros": telefone, e-mail, contato, custo e margem internos não entram e não podem ser marcados. O resumo copiado leva só totais.
- Planilhas: texto que começa com =, +, - ou @ recebe apóstrofo (CSV e XLSX). No XLSX texto é sempre célula de texto, nunca fórmula.
- Permissão no servidor: a exportação usa só o que o login carregou do banco, que já passou pela RLS da empresa. Não há rota de exportação que leia o banco por fora.

## Automações (avisos no sino)

Regras iguais no servidor (`m14_run_automations_org`, migração 09) e no modo local (`js/automacoes.js`). "Hoje" é a data no fuso da empresa (padrão America/Sao_Paulo).

| Regra | Dispara quando | Prazo padrão | Chave que impede repetir |
|---|---|---|---|
| Follow-up vencido | tarefa aberta com data < hoje − tolerância | tolerância 0 dias | `followup:<tarefa>` |
| Negócio parado | conta em negociação (fase 1 até antes de cliente) sem contato há ≥ N dias | 14 dias | `stalled:<conta>:<data do último contato>` |
| Sem próxima ação | conta em negociação sem tarefa aberta e último contato há ≥ N dias | 2 dias | `no_next:<conta>:<data do último contato>` |
| Recompra | cliente com último pedido há ≥ N dias | 21 dias (premissa da Bamba) | `reorder:<conta>:<data do último pedido>` |

- Último contato = maior data entre `last_touch_at`, atividades registradas (tarefas não contam) e criação da conta.
- Um novo contato ou um novo pedido muda a chave, então o aviso volta a aparecer se o problema voltar.
- Avisos são internos. Nada é enviado ao cliente: WhatsApp e e-mail só abrem com clique do usuário.
- Sem a migração 09 e o agendamento (`supabase/opcional/agendar_automacoes.sql`), as regras só rodam com o app aberto (ao abrir e a cada 5 minutos).

## Ordens de serviço e assinatura (Resolve Lá, Reparos)

- Total da OS = soma(qtd × valor das peças) + soma(qtd × valor dos serviços) − serviços cobertos pela assinatura (quando marcado).
- Receita recorrente = soma da mensalidade de cada assinante com assinatura **ativa** (pausada e cancelada não entram).
- Assinantes ativos = contas do nicho com `custom.assinatura.status = "ativa"`.
- Reagendar exige data de hoje em diante; guarda de, para, período e motivo, e move a tarefa da visita (sem duplicar).

## CMV (Restaurantes)

- Custo do prato = soma(quantidade usada × custo por unidade de cada ingrediente).
- CMV % = custo do prato ÷ preço de venda × 100. Margem de contribuição = preço − custo.
- Preço para a meta = custo ÷ (meta de CMV ÷ 100). A meta é sua; o app não sugere valor.

## Honorários (Advocacia)

- Êxito estimado = proveito econômico estimado × % de êxito. Total no melhor cenário = fixo + êxito.
- Parcela = (fixo − entrada) ÷ número de parcelas. Entrada não pode passar do fixo.
