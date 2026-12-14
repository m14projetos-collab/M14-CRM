# M14 CRM: plano para virar plataforma completa

Versão de 14/12/2026. Escrito para decisão do Michel. Separo **fato verificado** (com fonte), **estimativa** (conta feita aqui, com premissa) e **hipótese** (precisa validar com o cliente).

## 1. Resumo e recomendação

1. **Dá para fazer tudo o que foi pedido**, mas não de uma vez. O caminho seguro é em fatias, cada uma utilizável sozinha. A primeira fatia (campanhas, página de captura, cobranças, nichos Escola e Reparos) está neste PR.
2. **Banco de dados:** um único projeto Supabase novo, dedicado ao M14 ("M14 Plataforma"), com várias empresas dentro dele separadas por `org_id` + RLS. Um projeto por cliente só para quem exigir isolamento por contrato. Não misturar dados de clientes (escola, Redilar) no projeto do CRM Swile.
3. **Supabase é necessário já no primeiro cliente real**, não para a demonstração. Sem banco, o sistema funciona num navegador só; com cliente pagante você precisa de: vários usuários, lead chegando de qualquer celular, webhook de pagamento e backup.
4. **Pagamento:** Asaas como primeiro provedor (sem mensalidade, boleto/Pix/cartão/link, assinatura, NFS-e, webhooks). A conta Asaas é **do cliente** (a escola, a Redilar), não sua: o dinheiro cai para eles e você não vira intermediário financeiro.
5. **WhatsApp:** hoje, envio em 1 clique (gratuito, você confirma). Automático só pela API oficial (Cloud API), com modelos aprovados e opt-in. Nada de disparo em massa por número comum.

## 2. Pesquisa dos nichos

Limitação: o buscador desta sessão não retornou discussões do Reddit nem de fóruns brasileiros (a busca restrita ao reddit.com foi rejeitada pelo proxy). Usei sites de fornecedores, Sebrae, legislação e documentação oficial. Conversas de fórum ficam como próximo passo de validação com os próprios clientes.

### 2.1 Escola particular pequena

Fatos verificados:
- **Lei 9.870/1999** ([Planalto](https://planalto.gov.br/ccivil_03/leis/L9870.htm)): art. 6º proíbe suspender provas, reter documentos ou aplicar penalidade pedagógica por inadimplência; desligamento só no fim do ano letivo; transferência a qualquer tempo. Art. 5º: rematrícula é direito, salvo inadimplente. Art. 1º: anuidade em 12 ou 6 parcelas iguais (ou plano que não exceda o total). Art. 2º: divulgar contrato, valor e vagas 45 dias antes do fim da matrícula.
- Ferramentas usadas no mercado combinam gestão acadêmica, financeiro e comunicação com pais (ex.: Sponte by TOTVS, ClassApp, Escolaweb, citados em [Capterra](https://www.capterra.com/p/10048539/Escolaweb/), [Portal ERP](https://portalerp.com/br/noticia/sponte-by-totvs-lanca-solucao-que-leva-inteligencia-de-dados-para-a-gestao-de-instituicoes-de-ensino)). CRMs genéricos vendem "funil de matrícula" e "motivos de perda" para escolas ([RD Station](https://www.rdstation.com/produtos/crm/solucoes/para-escolas/)).
- Provedores de cobrança publicam conteúdo específico sobre inadimplência escolar e régua de cobrança ([blog Asaas](https://blog.asaas.com/gestao-financeira-escolar/)).

Hipóteses (validar com o potencial cliente):
- O funil real é: interessado, contato, **visita** (etapa decisiva), proposta, matrícula. Pico de captação no 2º semestre para o ano seguinte, rematrícula em out/nov.
- A dor nº 1 da escola pequena é inadimplência e trabalho manual de cobrança; a nº 2 é responder interessado rápido.
- O cliente vai querer um "app para os pais" (agenda, comunicados). Isso é um produto à parte; não recomendo construir agora.

### 2.2 Reparos e manutenção residencial (Redilar)

Fatos verificados:
- Mercado grande e pulverizado: cerca de 1,6 milhão de estabelecimentos de pequenos reparos, 98% micro e pequenas, 71% MEI; o texto cita alta fidelização e que cerca de 80% das casas precisam de manutenção ao menos uma vez ao ano ([Sebrae PR, 2022](https://sebraepr.com.br/comunidade/artigo/sebrae-em-dados-servicos-de-manutencoes-residenciais)).
- Softwares de serviço de campo (Jobber, Housecall Pro nos EUA; Auvo, Field Control, Produttivo no Brasil) giram em torno de: orçamento, agenda com hora marcada, ordem de serviço com fotos e assinatura, lembretes ao cliente, fatura e pagamento online, pedido de avaliação ([Jobber](https://getjobber.com/academy/handyman/best-apps-for-handyman-business/), [Produttivo](https://www.produttivo.com.br/blog/agendamento-de-servicos)).
- Avaliações do Auvo citam falta de integração com WhatsApp e de app para o cliente final como pontos fracos ([Capterra](https://www.capterra.com/p/201778/Auvo/)). É uma brecha que o M14 pode explorar.
- Marketplaces como GetNinjas são canal de aquisição do setor ([GetNinjas](https://www.getninjas.com.br/reformas-e-reparos/marido-de-aluguel)).

Hipóteses:
- A Redilar fecha pelo WhatsApp com foto do problema; o gargalo é orçamento lento e agenda desorganizada.
- Receita recorrente vem de manutenção preventiva e de condomínios/administradoras.
- Venda de produto/infoproduto (kit de instalação, guia em vídeo) é receita complementar; começa com link de pagamento, sem loja virtual.

## 3. Escopo em módulos, por valor e esforço

| Fase | Módulo | Para quem | Valor | Esforço | Situação |
|---|---|---|---|---|---|
| 1 | Nichos Escola e Reparos (funil, campos, mensagens, cadência) | Escola, Redilar | Alto | Baixo | **Neste PR** |
| 1 | Campanhas: página de captura com LGPD, links UTM, importação de Meta Lead Ads/Google Forms, CPL/CAC | Todos | Alto | Médio | **Neste PR** |
| 1 | Cobranças: mensalidades, avulsas, Pix copia e cola, link colado, régua D-3/D0/D+1/D+5 em 1 clique, baixa manual, NFS-e nº, exportação | Todos | Alto | Médio | **Neste PR** |
| 1 | Importar carteira existente direto na fase final (Redilar) | Redilar | Alto | Baixo | **Neste PR** |
| 2 | Banco multiempresa (org_id, convites, papéis dono/equipe) | Venda para terceiros | Crítico | Médio | Próximo |
| 2 | Asaas: emitir boleto/Pix pelo CRM e baixa automática por webhook | Escola, Redilar | Alto | Médio | Rascunho das funções neste PR |
| 2 | Agenda de serviços com horários e técnico; link para o cliente pedir horário | Redilar | Alto | Médio | Próximo |
| 3 | Ordem de serviço com fotos, checklist e aceite do cliente | Redilar | Médio | Médio | Depois |
| 3 | WhatsApp Cloud API: lembretes automáticos com modelos aprovados | Todos | Alto | Alto (aprovação Meta) | Depois |
| 3 | Alunos: turmas, matrícula/rematrícula, contrato | Escola | Médio | Médio | Depois |
| 3 | Financeiro: contas a pagar, fluxo de caixa, DRE simples | Todos | Médio | Médio | Depois |
| 4 | NFS-e automática (via provedor), loja de produtos/infoprodutos, app dos pais | Sob demanda | Variável | Alto | Só com cliente pagando |

Outras ferramentas úteis para os demais nichos (mesma base): pesquisa de satisfação pós-serviço (NPS) e pedido de avaliação no Google; reativação de clientes inativos; contratos e propostas com aceite; agendamento para clínicas e escritórios.

## 4. Arquitetura para vender para empresas separadas

Pergunta: "se eu vender o de advocacia, crio um Supabase próprio para o cliente?"

| Critério | A. Um Supabase multiempresa (org_id + RLS) | B. Um projeto Supabase por cliente |
|---|---|---|
| Custo (fato: [Supabase Pricing](https://supabase.com/pricing)) | Pro US$ 25/mês para todos os clientes até os limites do plano | Pro US$ 25/mês + cerca de US$ 10/mês por projeto adicional (compute Micro). Grátis só 2 projetos ativos e pausam após 1 semana parados, inviável para cliente pagante |
| Estimativa com 10 clientes | ~US$ 25/mês | ~US$ 115/mês |
| Segurança | Isolamento por RLS no banco; a própria Supabase recomenda esse modelo ([KB](https://supabase.com/kb/faqs/database/multi-tenant-isolation)). Erro de política afeta todos: exige testes automáticos de RLS | Isolamento físico; um erro afeta um cliente só |
| LGPD | Você é operador de todos no mesmo banco; contrato de operador e registro de acesso | Mesma obrigação, mais fácil de entregar/apagar a base de um cliente |
| Esforço de manutenção | Uma migração vale para todos | Cada mudança precisa ser aplicada em N projetos |
| Personalização | Por configuração (nicho, campos, marca) | Total, mas vira N produtos diferentes |

**Recomendação:** opção A como padrão, com a opção B como plano "dedicado" mais caro para quem exigir (escritório grande, rede de escolas). O código é o mesmo; muda só a URL do banco. Por isso: sim, quando você vender o de advocacia, "já está tudo pronto": cria a organização, convida os usuários, aplica o nicho. Não precisa construir banco novo.

Ajuste necessário (fase 2): hoje as tabelas `m14_` são "por usuário" (`user_id`). Para equipe e venda a terceiros, adicionar `org_id` em todas, tabela `m14_orgs` e `m14_members` (papel dono/equipe), e trocar as políticas para "membro da organização". É uma migração aditiva, sem apagar dados.

**Quando o Supabase entra:** demonstração e piloto de uma pessoa funcionam sem banco. Primeiro cliente real: banco obrigatório (vários usuários, captação de qualquer celular, webhooks, backup).

## 5. Pagamentos, boleto e WhatsApp

Preços verificados em 14/12/2026 (podem mudar; conferir no contrato):

| Provedor | Boleto | Pix | Cartão à vista | Mensalidade | Observação |
|---|---|---|---|---|---|
| Asaas ([preços](https://www.asaas.com/precos-e-taxas)) | R$ 1,99 (R$ 0,99 nos 3 primeiros meses) | R$ 1,99 (R$ 0,99 promo) | R$ 0,49 + 2,99% | Não tem | Notificação WhatsApp R$ 0,55; NFS-e R$ 0,49; API e webhooks ([docs](https://docs.asaas.com/docs/payment-events)) |
| Stripe ([preços BR](https://stripe.com/br/payments/pricing)) | R$ 3,45 | 1,19% | 3,99% + R$ 0,39 | Não tem | Sem NFS-e; mais caro para boleto |
| Mercado Pago, Efí | Não verificado | Não verificado | Não verificado | | Páginas de tarifas não carregaram nesta sessão |

**Recomendação: Asaas**, pela combinação de boleto/Pix/cartão, assinatura, NFS-e e webhook numa conta sem mensalidade. Arquitetura: a chave de API do Asaas fica como segredo da Edge Function do Supabase, nunca no navegador ([Asaas: nunca expor a chave no front-end](https://docs.asaas.com/docs/authentication-2)). Fluxo: CRM cria a cobrança, a função `asaas-cobrar` emite no Asaas, o webhook `asaas-webhook` (validando o cabeçalho `asaas-access-token`) dá baixa automática. Os dois arquivos estão em `supabase/functions/` como rascunho, não implantados.

**WhatsApp:** a Meta cobra por mensagem de modelo desde 01/07/2025 ([Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)). Tabela em reais a partir de 01/10/2026 (fonte secundária, [ChatMaxima](https://chatmaxima.com/pt-br/whatsapp-api-pricing/brazil/)): marketing R$ 0,3217; utilidade R$ 0,0350 (grátis dentro da janela de 24h de atendimento).

Estimativa (premissa: escola com 300 alunos, 4 lembretes por mês por aluno = 1.200 mensagens):
- Pela notificação do Asaas: 1.200 × R$ 0,55 = **R$ 660/mês**.
- Pela Cloud API, categoria utilidade: 1.200 × R$ 0,035 = **R$ 42/mês** + eventual taxa de um provedor (BSP).
- Em 1 clique (como está hoje): R$ 0, com trabalho manual.
Conclusão: para volume, vale montar a Cloud API própria na fase 3; até lá, 1 clique.

## 6. Regras que o sistema já respeita

- LGPD: página de captura exige aceite; importação de leads de anúncio exige confirmação de origem; nicho de base própria (B2C) continua exigindo consentimento; nunca filtro por CPF ou restrição de crédito. CPF do pagador é pedido só para emitir boleto (execução de contrato).
- Dados de crianças (escola): coletar o mínimo e só com o responsável (LGPD, art. 14).
- Escola: mensagens de cobrança sem ameaça pedagógica (Lei 9.870/1999).
- Multa de mora limitada a 2% no app (CDC, art. 52, § 1º), sempre conforme contrato.
- NFS-e: os municípios precisavam aderir ao padrão nacional a partir de janeiro de 2026 (LC 214/2025, [Contábeis](https://www.contabeis.com.br/noticias/71679/nfs-e-nacional-sera-obrigatoria-para-municipios-a-partir-de-2026/)). Emissão automática fica para a integração com o provedor.

## 7. Decisões pendentes do Michel

1. Provedor de pagamento: Asaas (recomendado) ou outro.
2. Banco: projeto Supabase novo "M14 Plataforma" (recomendado) ou continuar no projeto do Swile.
3. Primeiro cliente piloto: escola ou Redilar. Recomendo a Redilar, porque já tem carteira para importar e o ciclo de venda é curto.
4. Preço do M14 para o cliente (fora deste documento).
