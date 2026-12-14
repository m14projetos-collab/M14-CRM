# Benchmark por nicho: o que pegar de cada concorrente

Pesquisa de 14/12/2026. Fonte: páginas públicas dos produtos ou de reviews. Nada de marca, tela ou código copiado: só a **ideia de função**,
reescrita do jeito do M14. "Fato" = está na fonte. "Hipótese" = leitura nossa, sem medição.

| Nicho | Referência | O que fazem bem (fato, com fonte) | O que o M14 faz com isso | Estado no M14 |
|---|---|---|---|---|
| Restaurantes | Saipos ([como funciona](https://saipos.com/como-funciona)) | Pedidos de vários canais (iFood e outros) num Kanban único; integração de entrega; financeiro; estoque; cardápio digital; relatórios; NFC-e; atendente no WhatsApp; comanda/KDS | Kanban de pedidos por status (novo, preparo, saiu, entregue) usando `m14_orders`; cardápio = catálogo de produtos com link público | Produtos e pedidos prontos; Kanban de pedidos e cardápio público no backlog. Integração iFood exige credenciamento (hipótese: fora do escopo do piloto) |
| Advocacia | Astrea / Projuris (comparativo da Aurum, que é dona do Astrea: [link](https://www.aurum.com.br/blog/astrea-vs-projuris/)) | Captura de publicações e prazos; acompanhamento de processos; honorários com boleto/Pix; fluxos em Kanban; permissões; portal do cliente; IA | Prazos como atividades com alerta; honorários pelas Cobranças; portal do cliente (backlog). Captura automática de publicações depende de fornecedor pago (hipótese) | Kanban, cobranças e permissões prontos; prazos/andamentos e portal no backlog |
| Escola | Proesc Agenda ([App Store](https://apps.apple.com/br/app/proesc-agenda/id6455595994)) | Mensagens filtradas por turma; financeiro na tela inicial; calendário; rematrícula no app; carteirinha digital; vários alunos por responsável | Comunicados por turma (WhatsApp oficial + opt-in); família com vários alunos; rematrícula | Turmas, chamada, família/mensalidades e rematrícula prontos; comunicados por turma no backlog (fatia 4) |
| Reparos residenciais | Jobber ([perfil no Software Advice](https://www.softwareadvice.com/field-service-management/jobber-profile/)) | Orçamento com follow-up; área do cliente 24h para aprovar e pagar; agendamento online; despacho e rota; cobrança com lembrete; pedido de avaliação; SMS de duas vias | Orçamento → aprovação → OS → garantia 90 dias (fatia 2, piloto Redilar); agendamento público (pronto); pedido de avaliação no Google após concluir (backlog) | Agendamento pronto; orçamento/OS é a próxima fatia |
| Transversal | Todos acima | Permissões por papel e acesso de equipe | Papéis dono/admin/equipe/professor com convite por e-mail | **Feito nesta rodada** |
| Transversal (white-label) | Prática comum em SaaS B2B (hipótese, sem fonte específica) | Cliente vê a própria marca | Cor, logo e nome por empresa, com contraste garantido; também nas páginas públicas | **Feito nesta rodada** |

Notas:
- Preços dos concorrentes não foram usados: as fontes que achamos eram inconsistentes (ex.: Jobber) e o site oficial estava fora do ar na consulta.
- O comparativo Astrea vs Projuris é escrito pela Aurum (dona do Astrea): tratar como material de marketing.
- Prioridade sugerida (estimativa, não medição): 1) orçamento/OS para Reparos (cliente piloto real), 2) portal do cliente, 3) comunicados por turma, 4) Kanban de pedidos para restaurantes, 5) prazos para advocacia.
