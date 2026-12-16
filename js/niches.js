// M14 CRM — Registro de nichos (só dados, sem lógica de tela).
// Cada nicho define: o que se vende, campos próprios, funil, valor, CNAEs de prospecção,
// modelos de WhatsApp/e-mail, playbook (perguntas, objeções, cadência) e o prompt do Agente de IA.
// Nada aqui é número de mercado: valores, volumes e preços são sempre preenchidos pelo usuário.
// Variáveis aceitas nos modelos: {empresa} {contato} {cargo} {cidade} {vendedor} {empresa_vendedor} {oferta} {segmento} {concorrente}

/** Funil padrão em 6 fases (colunas lado a lado, uma cor por fase) + Perdido (fase 0). */
export const DEFAULT_STAGES = [
  { name: "Novo lead", prob: 10, color: "#3B6FD8" },
  { name: "Contato feito", prob: 20, color: "#0E8FA8" },
  { name: "Diagnóstico", prob: 40, color: "#7352C7" },
  { name: "Proposta", prob: 60, color: "#D23F3F" },
  { name: "Negociação", prob: 80, color: "#B8459B" },
  { name: "Ganho", prob: 100, color: "#22955A" }
];

export const PORTES = [
  { code: "01", label: "Microempresa (ME)" },
  { code: "03", label: "Empresa de Pequeno Porte (EPP)" },
  { code: "05", label: "Demais (médias e grandes)" }
];

export const UFS = ["AC","AL","AP","AM","BA","CE","DF","ES","GO","MA","MT","MS","MG","PA","PB","PR","PE","PI","RJ","RN","RS","RO","RR","SC","SP","SE","TO"];

const WA_BASE = [
  { id: "wa-abertura", name: "Abertura (1º contato)", text: "Olá, {contato}! Tudo bem? Sou {vendedor}, da {empresa_vendedor}. Trabalho com {oferta} para {segmento} em {cidade}. Posso te fazer 2 perguntas rápidas para ver se faz sentido para a {empresa}?" },
  { id: "wa-followup", name: "Follow-up D+2", text: "Oi, {contato}! Passando para retomar nossa conversa sobre {oferta}. Faz sentido marcarmos 15 minutos esta semana? Tenho terça ou quinta à tarde." },
  { id: "wa-proposta", name: "Envio de proposta", text: "{contato}, conforme combinamos, segue a proposta para a {empresa}. Qualquer dúvida me chama aqui. Podemos revisar juntos amanhã?" },
  { id: "wa-reativar", name: "Reativação", text: "Oi, {contato}! Faz um tempo que conversamos sobre {oferta}. Mudou alguma coisa aí na {empresa} desde então? Se fizer sentido, retomo com uma condição atualizada." }
];

const EMAIL_BASE = [
  { id: "em-abertura", name: "Abertura", subject: "{empresa} + {empresa_vendedor}", body: "Olá, {contato},\n\nSou {vendedor}, da {empresa_vendedor}. Ajudamos {segmento} com {oferta}.\n\nVocê teria 15 minutos esta semana para eu entender o cenário da {empresa} e ver se faz sentido?\n\nAbraço,\n{vendedor}" },
  { id: "em-proposta", name: "Proposta", subject: "Proposta — {empresa}", body: "Olá, {contato},\n\nConforme conversamos, segue a proposta para a {empresa}.\n\nResumo:\n- O que entregamos: {oferta}\n- Próximo passo sugerido: alinharmos os detalhes em uma call de 20 minutos.\n\nFico à disposição,\n{vendedor}" }
];

const CADENCE_BASE = [
  { day: 0, channel: "WhatsApp", title: "Primeiro contato" },
  { day: 2, channel: "Ligação", title: "Follow-up por ligação" },
  { day: 5, channel: "E-mail", title: "E-mail com material/caso" },
  { day: 9, channel: "WhatsApp", title: "Último toque da cadência" }
];

const OBJ_BASE = [
  { q: "Não tenho tempo agora.", a: "Entendo. Por isso proponho 15 minutos, com hora marcada. Se não fizer sentido nesse tempo, eu mesmo encerro. Terça ou quinta fica melhor?" },
  { q: "Está caro.", a: "Caro em relação a quê? Vamos comparar com o custo atual (tempo, perdas, retrabalho). Se a conta não fechar a seu favor, não faz sentido seguir." },
  { q: "Já tenho fornecedor.", a: "Ótimo, então você já sabe o valor disso. O que você mudaria no fornecedor atual, se pudesse? Muitas vezes a conversa começa por aí." },
  { q: "Me manda por e-mail.", a: "Mando sim. Para não mandar algo genérico: qual é a sua prioridade hoje? Com isso eu personalizo e te ligo depois para tirar dúvidas." }
];

export const NICHES = [
  {
    id: "restaurantes",
    tools: ["cmv"],
    mark: "Rs",
    name: "Restaurantes & Food Service",
    color: "#C2410C",
    tagline: "Restaurantes, bares, lanchonetes, dark kitchens e padarias.",
    offer: "sistema de gestão e delivery para restaurantes",
    entity: { singular: "Restaurante", plural: "Restaurantes" },
    personas: ["Dono(a) / Sócio(a)", "Gerente", "Chef / Cozinha", "Financeiro", "Marketing"],
    segments: ["Restaurante", "Lanchonete / Hamburgueria", "Pizzaria", "Bar", "Dark kitchen", "Padaria / Confeitaria", "Cafeteria", "Food truck"],
    value: { qtyLabel: "Nº de unidades", unitLabel: "Mensalidade por unidade (R$)", resultLabel: "Receita mensal" },
    competitorLabel: "Sistema atual",
    competitors: ["Caderno / planilha", "Saipos", "Consumer", "Anota AI", "Goomer", "Takeat", "iFood (gestor de pedidos)", "Outro"],
    fields: [
      { key: "mesas", label: "Nº de mesas", type: "number" },
      { key: "delivery", label: "Faz delivery?", type: "bool" },
      { key: "apps_delivery", label: "Apps de delivery", type: "text", placeholder: "iFood, 99Food, Keeta, próprio…" },
      { key: "faturamento_faixa", label: "Faturamento mensal (faixa informada)", type: "select", options: ["Não informado", "Até R$ 50 mil", "R$ 50–150 mil", "R$ 150–500 mil", "Acima de R$ 500 mil"] },
      { key: "dor", label: "Principal dor", type: "select", options: ["Pedidos perdidos/atrasados", "Taxas dos apps", "Controle de estoque/CMV", "Financeiro/caixa", "Equipe/escala", "Marketing/clientes recorrentes"] }
    ],
    cnaes: [
      { code: "5611-2/01", label: "Restaurantes e similares" },
      { code: "5611-2/03", label: "Lanchonetes, casas de chá, de sucos e similares" },
      { code: "5611-2/04", label: "Bares sem entretenimento" },
      { code: "5611-2/05", label: "Bares com entretenimento" },
      { code: "5612-1/00", label: "Serviços ambulantes de alimentação" },
      { code: "5620-1/04", label: "Alimentos preparados para consumo domiciliar" },
      { code: "4721-1/02", label: "Padaria e confeitaria (revenda)" },
      { code: "1091-1/02", label: "Padaria e confeitaria (produção própria)" }
    ],
    discovery: [
      "Quantos pedidos por dia vocês fazem no salão e no delivery?",
      "Quanto do delivery passa pelos apps e quanto é canal próprio?",
      "Como vocês controlam estoque e CMV hoje?",
      "Quem decide sobre sistemas e quem opera no dia a dia?",
      "O que mais dá dor de cabeça no fechamento do caixa?"
    ],
    objections: [
      { q: "Já uso o sistema do iFood.", a: "Ele resolve o pedido do app. A pergunta é: e o salão, o estoque e o cliente que pede direto? Vamos ver o que hoje fica fora dele." },
      { q: "Minha equipe não vai aprender.", a: "Faz sentido a preocupação. Como seria se o treinamento fosse feito no seu horário de menor movimento, com alguém do nosso lado acompanhando a primeira semana?" },
      ...OBJ_BASE
    ],
    notes: ["Melhor horário de contato: entre 14h e 17h (fora do pico de almoço e jantar).", "Visita presencial converte melhor que e-mail neste nicho."],
    agentPrompt: "Você apoia um vendedor B2B que vende para restaurantes e food service. Fale a língua do dono de restaurante: pedidos, CMV, delivery, taxas de apps, equipe e caixa. Seja prático e direto."
  },
  {
    id: "bebidas",
    mark: "Bb",
    name: "Bebidas (PDVs e distribuição)",
    color: "#A16207",
    tagline: "Bares, adegas, mercados, conveniências e distribuidoras que compram bebidas.",
    offer: "fornecimento de bebidas com entrega programada",
    entity: { singular: "Ponto de venda", plural: "Pontos de venda" },
    personas: ["Dono(a)", "Comprador(a)", "Gerente de loja", "Gerente de bar"],
    segments: ["Bar", "Restaurante", "Adega", "Mercado / Minimercado", "Conveniência", "Distribuidora", "Casa de eventos", "Hotel"],
    value: { qtyLabel: "Volume mensal (caixas)", unitLabel: "Preço médio por caixa (R$)", resultLabel: "Compra mensal" },
    competitorLabel: "Fornecedor atual",
    competitors: ["Distribuidor regional", "Indústria direto (app B2B)", "Atacarejo", "Vários fornecedores", "Outro"],
    fields: [
      { key: "categorias", label: "Categorias de interesse", type: "text", placeholder: "cerveja, chope, vinho, destilados, água, refrigerante…" },
      { key: "comodato", label: "Precisa de freezer/chopeira em comodato?", type: "bool" },
      { key: "dia_pedido", label: "Dia preferido de pedido/entrega", type: "select", options: ["Não informado", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"] },
      { key: "pagamento", label: "Forma de pagamento", type: "select", options: ["Não informado", "À vista", "Boleto 7 dias", "Boleto 14 dias", "Boleto 28 dias", "Cartão"] },
      { key: "licenca_alcool", label: "Vende bebida alcoólica (alvará ok)?", type: "bool" }
    ],
    cnaes: [
      { code: "5611-2/04", label: "Bares sem entretenimento" },
      { code: "5611-2/05", label: "Bares com entretenimento" },
      { code: "5611-2/01", label: "Restaurantes e similares" },
      { code: "4723-7/00", label: "Comércio varejista de bebidas (adegas)" },
      { code: "4712-1/00", label: "Minimercados, mercearias e armazéns" },
      { code: "4711-3/02", label: "Supermercados" },
      { code: "4635-4/02", label: "Atacado de cerveja, chope e refrigerante" },
      { code: "4635-4/99", label: "Atacado de outras bebidas" }
    ],
    discovery: [
      "Quais bebidas mais giram aqui e em que dias?",
      "Com que frequência vocês fazem pedido e quem recebe a mercadoria?",
      "Já faltou produto no fim de semana? O que aconteceu?",
      "Como é o prazo de pagamento que vocês têm hoje?",
      "Precisam de equipamento (freezer, chopeira) ou material de ponto de venda?"
    ],
    objections: [
      { q: "O preço do meu fornecedor é menor.", a: "Pode ser na caixa. Vamos somar frete, prazo, ruptura no fim de semana e bonificação. O que pesa mais para você: preço unitário ou não faltar produto?" },
      { q: "Não tenho espaço para estoque.", a: "Por isso a entrega programada: você compra menos por vez e recebe com mais frequência. Qual dia da semana funciona melhor?" },
      ...OBJ_BASE
    ],
    notes: ["Venda de bebida alcoólica exige o PDV regularizado; não venda para menores e respeite as regras de publicidade de bebidas alcoólicas."],
    agentPrompt: "Você apoia um vendedor B2B de bebidas que atende bares, restaurantes, adegas, mercados e distribuidoras. Fale de giro, mix, ruptura, prazo de pagamento, comodato e entrega. Nunca sugira venda a menores nem publicidade irregular de bebida alcoólica."
  },
  {
    // Piloto Bamba (dez/2026): rota de captação de pontos de venda na Zona Sul do Rio.
    // Fatos do produto com fonte: deck oficial "Deck_BAMBA_COM V01" (ago/2026), site bambadobrasil.com e imprensa — ver docs/bamba-rota-zona-sul.md.
    // Condições on trade RJ (bares, padarias, restaurantes, cafeterias): PDF "BAMBA Condição Comercial RJ ON TRADE" recebido do Michel em 16/12/2026 (ver n.terms). Exclusividade, comissão e frete NÃO constam do PDF.
    id: "bamba",
    mark: "Bm",
    logo: "icons/bamba-logo.png",      // logo oficial, extraído do deck da Bamba (p. 1)
    name: "Bamba · Rota Zona Sul",
    color: "#001F5F",                  // azul-marinho do deck; rosa #FFAABF e verde #49AE53 vêm no próprio logo
    tagline: "Pontos de venda da Zona Sul do Rio para o refrigerante funcional Bamba.",
    offer: "o Bamba, refri de fibra prebiótico sem açúcar adicionado (Guaraná, Cola e Açaí, lata de 269 ml)",
    entity: { singular: "Ponto de venda", plural: "Pontos de venda" },
    personas: ["Dono(a) / Sócio(a)", "Gerente", "Comprador(a)", "Chef / Barista", "Responsável pelo caixa"],
    segments: ["Café / cafeteria", "Padaria", "Restaurante", "Restaurante natural / saudável", "Bar", "Lanchonete / casa de sucos", "Hortifruti / empório", "Mercado de bairro", "Academia / estúdio", "Hotel / pousada", "Quiosque de praia", "Ambulante (praia / rua)", "Coworking / escritório", "Outro"],
    stages: [
      { name: "Mapeado", prob: 10, color: "#3B6FD8" },
      { name: "Visita feita", prob: 25, color: "#0E8FA8" },
      { name: "Degustação", prob: 45, color: "#7352C7" },
      { name: "Condições enviadas", prob: 60, color: "#D23F3F" },
      { name: "1º pedido", prob: 80, color: "#B8459B" },
      { name: "Recorrente", prob: 100, color: "#22955A" }
    ],
    // Sabores e lata: deck oficial e site da Bamba. Preço ao ponto R$ 5,34 por lata: informado pelo Michel em 15/12/2026 (a tabela escrita da Bamba ainda não chegou).
    // O custo (quanto o Michel paga à Bamba) NÃO está informado: fica em branco até ele digitar.
    productCatalog: [
      { name: "Bamba Guaraná lata 269 ml", sku: "BAMBA-GUA-269", image: "icons/bamba/guarana.jpg", price: 5.34, tagline: "O democrático", description: "Um guaraná moderno: menos doce, menos pesado, muito mais equilibrado. Valor NF ao ponto R$ 5,34 por lata (tabela on trade RJ da Bamba)." },
      { name: "Bamba Cola lata 269 ml", sku: "BAMBA-COL-269", image: "icons/bamba/cola.jpg", price: 5.34, tagline: "A resposta brasileira", description: "O clássico reinventado com capim-limão e gengibre. Sem cafeína. Valor NF ao ponto R$ 5,34 por lata (tabela on trade RJ da Bamba)." },
      { name: "Bamba Açaí lata 269 ml", sku: "BAMBA-ACA-269", image: "icons/bamba/acai.jpg", price: 5.34, tagline: "O autoral", description: "Pioneiro no açaí com gás: o sabor mais inesperado e mais brasileiro da linha. Valor NF ao ponto R$ 5,34 por lata (tabela on trade RJ da Bamba)." }
    ],
    // Condições da tabela on trade RJ da Bamba (PDF recebido em 16/12/2026; clientes: bares, padarias, restaurantes, cafeterias). Só o que consta no PDF.
    terms: { source: "PDF \"BAMBA Condição Comercial RJ ON TRADE\" (Bamba), recebido em 16/12/2026", audience: "bares, padarias, restaurantes e cafeterias", unitNF: 5.34, minCans: 36, minPacks: 6, delivery: "D+2 para a capital", payment: "Boleto 7 dias", paymentDays: 7 },
    // Desafio Bamba Ambulante (comunicado da Bamba, recebido do Michel em 16/12/2026). O prazo do desafio não foi informado: é campo editável na tela.
    challenge: { id: "ambulante", name: "Desafio Bamba Ambulante", pricePerCan: 5, bonusBuyPacks: 3, bonusFreePacks: 1, kit: ["ombrelone", "isopor personalizado", "banner", "cardápio"], rewardPer: 5, rewardValue: 300, source: "comunicado da Bamba (Desafio Bamba Ambulante), recebido em 16/12/2026" },
    eventPolicy: { source: "Cartilha BAMBA 2.0 / Eventos (guia de consulta interna da Bamba), recebida em 16/12/2026" },
    // Pack de 6 latas: é o pack vendido ao consumidor no site da Bamba (R$ 54,90). O fardo/pack vendido ao ponto pode ser outro: ajustável na calculadora.
    pack: { size: 6, label: "pack", source: "site oficial da Bamba, conferido em 16/12/2026 (pack do consumidor: 6 latas de 269 ml)", consumerPrice: 54.9 },
    // Ficha do produto copiada do site oficial (bambadobrasil.com), conferida em 16/12/2026. Só o que está publicado lá; o site não traz ingredientes, validade nem condições de revenda.
    facts: { portion: "lata de 269 ml", rows: [["Valor energético", "24 kcal"], ["Fibras", "3 g (12% VD)"], ["Vitamina C", "30 mg (30% VD)"], ["Açúcares naturais", "6 g"], ["Açúcares adicionados", "0 g"], ["Sódio", "0 mg"]], claims: ["Refri de fibra prebiótico", "Baixo teor calórico", "Fonte de fibras", "Rico em vitamina C", "Vegano", "Zero sódio", "Sem açúcar adicionado"], source: "bambadobrasil.com (site oficial) e PDF de condições on trade RJ da Bamba" },
    value: { qtyLabel: "Latas por mês (estimativa)", unitLabel: "Preço por lata ao ponto (R$)", resultLabel: "Compra mensal estimada" },
    competitorLabel: "Refrigerante que vende hoje",
    competitors: ["Coca-Cola / Fanta / Sprite", "Guaraná Antarctica / Pepsi", "Linha zero açúcar das grandes marcas", "Kombucha / refrigerante natural", "Água com gás / tônica", "Só sucos naturais", "Não vende refrigerante", "Outro"],
    fields: [
      { key: "bairro", label: "Bairro", type: "select", options: ["Leme", "Copacabana", "Arpoador", "Ipanema", "Leblon", "Lagoa", "Jardim Botânico", "Gávea", "Humaitá", "Botafogo", "Urca", "Flamengo", "Laranjeiras", "Cosme Velho", "Catete", "Glória", "São Conrado", "Vidigal", "Rocinha"] },
      { key: "horario_visita", label: "Melhor horário para visita", type: "text", placeholder: "ex.: 10h–11h30, fora do pico" },
      { key: "publico", label: "Público principal", type: "select", options: ["Não informado", "Saudável / fitness", "Família", "Turista", "Trabalhador / escritório", "Jovem / universitário", "Misto"] },
      { key: "geladeira", label: "Geladeira para bebidas", type: "select", options: ["Não informado", "Própria, com espaço", "Própria, sem espaço", "Cedida por outra marca", "Não tem"] },
      { key: "sabores", label: "Sabores de interesse", type: "text", placeholder: "Açaí, Cola, Guaraná" },
      { key: "latas_semana", label: "Potencial (latas por semana)", type: "number" },
      { key: "canal_compra", label: "Como vai comprar", type: "select", options: ["A definir com a Bamba", "Pelo representante", "Distribuidor", "Site da Bamba"] },
      { key: "amostra_em", label: "Degustação feita em", type: "date" },
      { key: "pedidos", label: "Pedidos registrados", type: "number" },
      { key: "ultimo_pedido", label: "Último pedido em", type: "date" }
    ],
    // Rota: bairros oficiais da Zona Sul (Prefeitura do Rio) agrupados por vizinhança para caber num turno de visitas.
    route: {
      city: "Rio de Janeiro", uf: "RJ",
      areas: [
        { id: "ipa-leb", name: "Arpoador, Ipanema, Leblon e Lagoa", bairros: ["Arpoador", "Ipanema", "Leblon", "Lagoa"] },
        { id: "gav-jb", name: "Gávea, Jardim Botânico e Humaitá", bairros: ["Gávea", "Jardim Botânico", "Humaitá"] },
        { id: "bot-urca", name: "Botafogo e Urca", bairros: ["Botafogo", "Urca"] },
        { id: "fla-lar", name: "Flamengo, Laranjeiras, Catete e Glória", bairros: ["Flamengo", "Laranjeiras", "Cosme Velho", "Catete", "Glória"] },
        { id: "copa", name: "Copacabana e Leme", bairros: ["Copacabana", "Leme"] },
        { id: "sconr", name: "São Conrado, Vidigal e Rocinha", bairros: ["São Conrado", "Vidigal", "Rocinha"] }
      ],
      // Metas iniciais: premissa editável (8 visitas por dia × 5 dias). Não são números da Bamba.
      goals: { visitas_semana: 40, degustacoes_semana: 12, pedidos_mes: 15, recompra_dias: 21 }
    },
    cnaes: [
      { code: "5611-2/03", label: "Lanchonetes, cafés, casas de chá e de sucos" },
      { code: "5611-2/01", label: "Restaurantes e similares" },
      { code: "4721-1/02", label: "Padaria e confeitaria (predominância de revenda)" },
      { code: "1091-1/02", label: "Padaria e confeitaria (produção própria)" },
      { code: "5611-2/04", label: "Bares sem entretenimento" },
      { code: "4729-6/99", label: "Empórios e produtos alimentícios em geral" },
      { code: "4724-5/00", label: "Hortifrutigranjeiros" },
      { code: "4712-1/00", label: "Minimercados, mercearias e armazéns" },
      { code: "9313-1/00", label: "Academias (condicionamento físico)" },
      { code: "5510-8/01", label: "Hotéis" }
    ],
    discovery: [
      "Quais refrigerantes vocês vendem hoje e qual gira mais (lata, pet, vidro)?",
      "Os clientes pedem opção sem açúcar ou mais natural? O que vocês oferecem quando pedem?",
      "Guaraná e cola são os sabores de volume; o Açaí é o diferencial. Qual combina mais com o seu público?",
      "Quanto de refrigerante em lata sai por semana, mais ou menos?",
      "A geladeira é de vocês ou cedida por alguma marca? Tem regra de exclusividade nela?",
      "Quem decide a entrada de um produto novo e qual o melhor dia e horário para falar com essa pessoa?",
      "Como vocês compram bebidas hoje: distribuidor, atacarejo ou direto da marca? Com que frequência?",
      "Topa uma degustação com a equipe ou com clientes para sentir a aceitação antes do pedido?"
    ],
    objections: [
      { q: "Ninguém conhece essa marca.", a: "A marca é nova, mas o fundador criou o Gin Amazzoni e o produto é do jeito que o brasileiro gosta: guaraná e cola. Por isso a degustação: em vez de apostar no escuro, a sua equipe e alguns clientes provam hoje. Se a aceitação for boa, começamos com um pedido pequeno e medimos o giro." },
      { q: "Meu cliente quer Coca.", a: "Ele continua tendo Coca. A ideia é ter uma opção para quem pede algo sem açúcar adicionado e mais natural, que hoje sai daqui sem comprar ou leva água. É complemento, não troca." },
      { q: "Está caro.", a: "Comparado a quê? É um produto de proposta diferente: refri de fibra, sem açúcar adicionado, 24 kcal e 6 g de açúcar da própria fruta, cerca de 1/5 de um refrigerante comum segundo o material da marca. O ponto é a margem por lata e o giro no seu público. Vamos fazer a conta com o seu preço de venda." },
      { q: "A geladeira é da outra marca.", a: "Entendo, e não quero criar problema com o seu fornecedor. Tem um espaço no balcão, numa geladeira sua ou no expositor do caixa? Começamos pequeno onde não há restrição." },
      { q: "Não tenho espaço para estoque.", a: "A lata é de 269 ml e o pedido pode começar pequeno. Me diz quanto cabe e qual dia da semana é melhor para receber." },
      ...OBJ_BASE.filter(o => !/caro/i.test(o.q))
    ],
    waTemplates: [
      { id: "wa-abertura", name: "Pós-visita (mesmo dia)", text: "Oi, {contato}! Aqui é {vendedor}, que passou hoje na {empresa} com o Bamba. Obrigado pela atenção! Como combinamos, te mando aqui as informações do produto: Açaí, Cola e Guaraná, lata de 269 ml, 24 kcal, sem açúcar adicionado e com fibra prebiótica. Qual o melhor dia para eu voltar com a degustação?" },
      { id: "wa-followup", name: "Pós-degustação D+2", text: "Oi, {contato}! E aí, o que a equipe e os clientes acharam do Bamba? Qual sabor fez mais sucesso? Se fizer sentido, já te passo as condições para um primeiro pedido pequeno." },
      { id: "wa-proposta", name: "Condições para 1º pedido", text: "{contato}, seguem as condições para a {empresa} começar com o Bamba:\n- Sabores: \n- Quantidade: \n- Preço por lata: \n- Entrega: \n- Pagamento: \nPosso confirmar o pedido?" },
      { id: "wa-recompra", name: "Recompra", text: "Oi, {contato}! Passando para ver como está o giro do Bamba aí na {empresa}. Quer que eu já programe a reposição? Qual sabor está saindo mais?" },
      { id: "wa-reativar", name: "Reativação", text: "Oi, {contato}! Aqui é {vendedor}, do Bamba. Vou passar pela região nesta semana. Posso deixar uma degustação para a equipe provar?" },
      { id: "wa-captado", name: "Primeiro contato (lead captado, antes da visita)", text: "Oi! Aqui é {vendedor}, represento o Bamba no Rio, um refri de fibra sem açúcar adicionado (Guaraná, Cola e Açaí, lata de 269 ml). Estou visitando pontos aí na região esta semana. Com quem eu falo sobre bebidas na {empresa} e qual o melhor horário para passar com uma degustação rápida? Se preferir não receber mensagens, é só me avisar." }
    ],
    // Roteiros de campo e de telefone (Playbook e tela Ligações). Sem preço nem condição: isso vem da Bamba.
    visitScript: [
      "Antes de sair: monte o roteiro por área, otimize a ordem e leve latas geladas dos três sabores para degustação.",
      "Chegue fora do pico (evite almoço e happy hour). Confira o horário bom na ficha.",
      "No balcão: \"Oi, sou {vendedor}, represento o Bamba, um refri de fibra sem açúcar adicionado. Quem cuida das bebidas aqui?\"",
      "Com quem decide: uma pergunta de descoberta (o que vende hoje, se pedem opção sem açúcar, quem fornece).",
      "Degustação: ofereça Guaraná e Cola primeiro (volume) e Açaí como diferencial. Deixe a pessoa provar sem pressa.",
      "Objeção: use as respostas do Playbook. Nada de prometer preço, prazo ou exclusividade antes de a Bamba confirmar.",
      "Feche o próximo passo: degustação com a equipe, envio das condições ou 1º pedido pequeno, com dia marcado.",
      "Na calçada: registre Visita/Degustação no app e mande a mensagem pós-visita no WhatsApp."
    ],
    callScript: [
      "\"Bom dia, aqui é {vendedor}, represento o Bamba, um refrigerante de fibra sem açúcar adicionado. Falo com quem cuida das bebidas?\"",
      "Se não for a pessoa: peça o nome de quem decide e o melhor dia e horário para passar. Registre na ficha.",
      "Com quem decide: \"Os clientes pedem opção sem açúcar ou mais natural? O que vocês oferecem hoje?\"",
      "Objetivo da ligação é a VISITA com degustação, não vender por telefone: \"Passo aí amanhã às 10h com latas geladas para a equipe provar, pode ser?\"",
      "Confirme o WhatsApp para mandar o resumo do produto (use o modelo Primeiro contato).",
      "Marque o resultado: Agendou visita, Retornar depois, Não atendeu ou Sem interesse."
    ],
    emailTemplates: [
      { id: "em-abertura", name: "Apresentação do Bamba", subject: "Bamba na {empresa}", body: "Olá, {contato},\n\nSou {vendedor} e represento o Bamba no Rio. É um refrigerante funcional: sabores Açaí, Cola e Guaraná, lata de 269 ml, 24 kcal, sem açúcar adicionado, com fibra prebiótica e vitamina C, vegano.\n\nPosso passar aí para uma degustação rápida com a equipe?\n\nAbraço,\n{vendedor}" },
      { id: "em-proposta", name: "Condições do 1º pedido", subject: "Condições — Bamba para {empresa}", body: "Olá, {contato},\n\nConforme combinamos, seguem as condições para o primeiro pedido:\n- Sabores e quantidades:\n- Preço por lata:\n- Entrega:\n- Pagamento:\n\nFico à disposição,\n{vendedor}" }
    ],
    cadence: [
      { day: 0, channel: "Visita", title: "Visita de apresentação" },
      { day: 0, channel: "WhatsApp", title: "Mensagem pós-visita" },
      { day: 3, channel: "Visita", title: "Degustação no ponto" },
      { day: 5, channel: "WhatsApp", title: "Retorno da degustação" },
      { day: 10, channel: "Visita", title: "Revisita para fechar o 1º pedido" }
    ],
    notes: [
      "Condições on trade RJ da Bamba (PDF de 16/12/2026): valor NF R$ 5,34 por lata, pedido mínimo de 36 latas (6 packs de 6), entrega D+2 para a capital, boleto em 7 dias. Exclusividade de território, comissão e frete NÃO constam do PDF: não prometa antes de receber por escrito.",
      "Guaraná e Cola são os sabores de volume; Açaí é o sabor que posiciona a marca (deck oficial, p. 19). Comece o mix pelos de volume.",
      "Fale só o que está no rótulo e no material oficial (24 kcal, 6 g de açúcar da fruta, 0 g de açúcar adicionado, 3 g de fibra prebiótica, 0 mg de sódio, vitamina C, vegano). Não diga que emagrece nem que trata qualquer coisa.",
      "Geladeira cedida por outra marca pode ter regra de exclusividade: pergunte antes de colocar o produto nela.",
      "Venda só para empresa (CNPJ). Nada de filtrar pessoas por CPF ou crédito."
    ],
    lostReasons: ["Preço", "Não quis marca nova", "Sem espaço/geladeira", "Exclusividade com outra marca", "Degustação não agradou", "Sem resposta", "Não era o perfil", "Outro"],
    agentPrompt: "Você apoia um representante que visita pontos de venda (cafés, padarias, restaurantes, empórios, academias, hotéis, quiosques) na Zona Sul do Rio para vender o Bamba, refrigerante funcional sem açúcar adicionado (Açaí, Cola, Guaraná; lata 269 ml; 24 kcal; 3 g de fibra prebiótica; vitamina C; vegano). Ajude com abordagem de balcão, degustação, objeções e recompra. Nunca invente preço, condição comercial, prazo ou alegação de saúde: se faltar dado, diga que depende da Bamba."
  },
  {
    id: "advocacia",
    tools: ["honorarios"],
    confidential: true,
    mark: "Ad",
    name: "Advocacia",
    color: "#475569",
    tagline: "Escritórios de advocacia e departamentos jurídicos.",
    offer: "software jurídico para gestão de processos e prazos",
    entity: { singular: "Escritório", plural: "Escritórios" },
    personas: ["Sócio(a)", "Advogado(a) responsável", "Gestor(a) administrativo", "Controladoria jurídica"],
    segments: ["Trabalhista", "Cível", "Tributário", "Família e sucessões", "Previdenciário", "Empresarial", "Criminal", "Full service"],
    value: { qtyLabel: "Nº de usuários (advogados)", unitLabel: "Preço por usuário (R$)", resultLabel: "Receita mensal" },
    competitorLabel: "Ferramenta atual",
    competitors: ["Planilha / agenda", "Projuris", "Astrea", "ADVBOX", "Easyjur", "Outro"],
    fields: [
      { key: "oab_uf", label: "Seccional da OAB", type: "text", placeholder: "OAB/RJ" },
      { key: "processos", label: "Processos ativos (informado)", type: "number" },
      { key: "advogados", label: "Nº de advogados", type: "number" },
      { key: "dor", label: "Principal dor", type: "select", options: ["Controle de prazos", "Captação de clientes", "Financeiro/honorários", "Produtividade da equipe", "Relatórios para clientes"] },
      { key: "resumo_caso", label: "Resumo do caso", type: "text", private: true, placeholder: "Sigiloso: não entra em relatórios, exportações nem na IA" }
    ],
    cnaes: [
      { code: "6911-7/01", label: "Serviços advocatícios" },
      { code: "6911-7/02", label: "Atividades auxiliares da justiça" },
      { code: "6911-7/03", label: "Agente de propriedade industrial" }
    ],
    discovery: [
      "Como vocês controlam prazos processuais hoje?",
      "Já perderam ou quase perderam um prazo? O que aconteceu?",
      "Como é feito o controle de honorários e cobranças?",
      "Quantas pessoas precisam acessar o sistema?",
      "Quem decide sobre ferramentas no escritório?"
    ],
    objections: [
      { q: "Advogado não tem tempo para treinamento.", a: "Concordo. Por isso a implantação é feita com a controladoria ou o administrativo, e o advogado usa só o que precisa. Quem cuida dos prazos hoje?" },
      { q: "Meus dados são sigilosos.", a: "Correto, e isso é obrigação do escritório. Vale checarmos juntos as garantias de segurança e LGPD do contrato antes de qualquer decisão." },
      ...OBJ_BASE
    ],
    notes: ["Se você vende marketing para advogados, respeite as regras de publicidade da OAB (Provimento 205/2021): nada de captação ou mercantilização.", "Contato preferido: e-mail e LinkedIn; ligação só com horário combinado."],
    agentPrompt: "Você apoia um vendedor B2B que atende escritórios de advocacia. Use linguagem sóbria e precisa. Respeite as regras de publicidade da OAB (Provimento 205/2021) e nunca sugira captação indevida de clientes."
  },
  {
    id: "beneficios",
    mark: "Bc",
    name: "Benefícios corporativos (modelo Swile)",
    color: "#6D28D9",
    tagline: "Empresas com equipes CLT: VR, VA, multibenefícios e premiação.",
    offer: "cartão multibenefícios (refeição, alimentação, mobilidade e mais)",
    entity: { singular: "Empresa", plural: "Empresas" },
    personas: ["RH / DP", "Head de Pessoas", "Financeiro / CFO", "Compras", "Sócio(a)"],
    segments: ["Tecnologia", "Saúde", "Indústria", "Varejo", "Serviços", "Logística", "Construção", "Educação"],
    value: { qtyLabel: "Vidas (colaboradores elegíveis)", unitLabel: "Ticket médio por vida (R$/mês)", resultLabel: "TPV mensal" },
    competitorLabel: "Operadora atual",
    competitors: ["Alelo", "Ticket", "VR", "Pluxee (ex-Sodexo)", "Caju", "Flash", "iFood Benefícios", "Swile", "Não tem", "Outra"],
    fields: [
      { key: "colaboradores", label: "Nº total de colaboradores", type: "number" },
      { key: "vencimento", label: "Vencimento do contrato atual", type: "date" },
      { key: "regime", label: "Regime tributário", type: "select", options: ["Não informado", "Lucro Real", "Lucro Presumido", "Simples Nacional"] },
      { key: "carteiras", label: "Carteiras de interesse", type: "text", placeholder: "refeição, alimentação, mobilidade, saúde, premiação…" }
    ],
    cnaes: [],
    discovery: [
      "Quantos colaboradores recebem VR/VA hoje e qual o valor médio?",
      "Qual operadora vocês usam e quando vence o contrato?",
      "O que o RH ouve de reclamação dos colaboradores sobre o cartão?",
      "Quem participa da decisão: RH, financeiro, compras?",
      "A empresa é Lucro Real? (impacta o incentivo do PAT)"
    ],
    objections: [
      { q: "Estou no meio do contrato.", a: "Perfeito, então temos tempo de fazer bem feito. Quando vence? Já deixo a análise pronta para a janela de troca." },
      { q: "Trocar dá muito trabalho para o RH.", a: "Esse é o ponto que mais pesa, com razão. Como é a operação hoje de emissão e 2ª via? Vamos medir o esforço atual antes de falar de troca." },
      ...OBJ_BASE
    ],
    notes: ["Regras do PAT mudam: confirme sempre a legislação vigente antes de citar incentivo fiscal.", "O CRM do Swile continua separado e no ar; este nicho é um modelo genérico."],
    agentPrompt: "Você apoia um executivo de vendas de benefícios corporativos (VR, VA, multibenefícios). Fale com RH e financeiro sobre experiência do colaborador, operação do DP e custo. Não cite números de incentivo fiscal sem que o usuário tenha informado a base."
  },
  {
    id: "contabilidade",
    mark: "Ct",
    name: "Escritórios de contabilidade",
    color: "#0369A1",
    tagline: "Contadores: clientes diretos e canal de indicação para PMEs.",
    offer: "solução para escritórios contábeis e seus clientes",
    entity: { singular: "Escritório", plural: "Escritórios" },
    personas: ["Sócio(a) contador(a)", "Gerente de departamento", "Comercial / parcerias"],
    segments: ["Contábil geral", "Fiscal / tributário", "Departamento pessoal", "Abertura de empresas", "BPO financeiro"],
    value: { qtyLabel: "Nº de licenças / clientes indicados", unitLabel: "Valor por licença (R$)", resultLabel: "Receita mensal" },
    competitorLabel: "Sistema contábil",
    competitors: ["Domínio", "Alterdata", "Questor", "Contmatic", "Nasajon", "Outro"],
    fields: [
      { key: "clientes_carteira", label: "Clientes na carteira (informado)", type: "number" },
      { key: "parceria", label: "Interesse em parceria/indicação?", type: "bool" },
      { key: "especialidade", label: "Especialidade", type: "text" }
    ],
    cnaes: [
      { code: "6920-6/01", label: "Atividades de contabilidade" },
      { code: "6920-6/02", label: "Consultoria e auditoria contábil e tributária" }
    ],
    discovery: [
      "Quantos clientes vocês atendem e de quais segmentos?",
      "O que mais consome tempo da equipe no mês?",
      "Vocês já indicam fornecedores para os clientes? Como funciona?",
      "Que sistema contábil usam e quais integrações faltam?"
    ],
    objections: [
      { q: "Não quero me expor indicando fornecedor.", a: "Faz sentido. A ideia é que a indicação traga ganho para o seu cliente e para o escritório. Que tal começarmos com 1 cliente piloto?" },
      ...OBJ_BASE
    ],
    notes: ["Contador é canal: um escritório pode abrir dezenas de PMEs. Trate como parceria, não só como venda."],
    agentPrompt: "Você apoia um vendedor B2B que trabalha com escritórios de contabilidade, como clientes e como canal de indicação para PMEs. Fale de produtividade do escritório, carteira de clientes e parceria."
  },
  {
    id: "clinicas",
    confidential: true,
    mark: "Cl",
    name: "Clínicas, saúde & estética",
    color: "#0F766E",
    tagline: "Clínicas médicas, odontológicas, de estética e terapias.",
    offer: "solução de agenda, captação e relacionamento com pacientes",
    entity: { singular: "Clínica", plural: "Clínicas" },
    personas: ["Dono(a) / Diretor(a) clínico", "Gestor(a) administrativo", "Recepção / atendimento", "Marketing"],
    segments: ["Odontologia", "Estética", "Médica", "Fisioterapia", "Psicologia", "Nutrição", "Veterinária"],
    value: { qtyLabel: "Nº de profissionais", unitLabel: "Preço por profissional (R$)", resultLabel: "Receita mensal" },
    competitorLabel: "Sistema atual",
    competitors: ["Agenda de papel / planilha", "Doctoralia", "Feegow", "iClinic", "Simples Dental", "Clinicorp", "Outro"],
    fields: [
      { key: "salas", label: "Nº de salas/cadeiras", type: "number" },
      { key: "convenios", label: "Atende convênio?", type: "bool" },
      { key: "dor", label: "Principal dor", type: "select", options: ["Faltas de pacientes", "Agenda ociosa", "Captação", "Financeiro", "Atendimento no WhatsApp"] },
      { key: "obs_clinica", label: "Observação clínica", type: "text", private: true, placeholder: "Sigiloso. Evite diagnóstico aqui: o lugar é o prontuário" }
    ],
    cnaes: [
      { code: "8630-5/04", label: "Atividade odontológica" },
      { code: "8630-5/03", label: "Atividade médica ambulatorial restrita a consultas" },
      { code: "9602-5/02", label: "Estética e outros cuidados com a beleza" },
      { code: "8650-0/04", label: "Fisioterapia" },
      { code: "8650-0/03", label: "Psicologia e psicanálise" },
      { code: "7500-1/00", label: "Atividades veterinárias" }
    ],
    discovery: [
      "Qual a taxa de faltas dos pacientes hoje, mais ou menos?",
      "Como o paciente marca consulta: telefone, WhatsApp, site?",
      "Quantos horários ficam vazios por semana?",
      "Quem cuida da agenda e do financeiro?"
    ],
    objections: [
      { q: "Paciente não gosta de robô no WhatsApp.", a: "Concordo, por isso o atendimento humano continua. A automação cuida só da confirmação e do lembrete. Quantas faltas vocês têm por semana?" },
      ...OBJ_BASE
    ],
    notes: ["Dado de paciente é dado sensível (LGPD). Guarde aqui só dados da clínica, nunca de pacientes.", "Publicidade de saúde segue regras dos conselhos (CFM, CFO etc.)."],
    agentPrompt: "Você apoia um vendedor B2B que atende clínicas de saúde e estética. Fale de agenda, faltas, captação e atendimento. Nunca peça nem registre dados de pacientes; respeite as regras dos conselhos profissionais."
  },
  {
    id: "saas",
    mark: "Sa",
    name: "Tecnologia & SaaS B2B",
    color: "#155E75",
    tagline: "Vender software ou serviços de TI para empresas.",
    offer: "software B2B por assinatura",
    entity: { singular: "Empresa", plural: "Empresas" },
    personas: ["CEO / Sócio(a)", "CTO / Head de TI", "Head de Operações", "Head Comercial", "Financeiro"],
    segments: ["PME serviços", "Varejo", "Indústria", "Software house", "Agência", "E-commerce"],
    value: { qtyLabel: "Nº de licenças", unitLabel: "Preço por licença (R$/mês)", resultLabel: "MRR" },
    competitorLabel: "Solução atual",
    competitors: ["Planilha", "Ferramenta concorrente", "Sistema próprio", "Não tem", "Outro"],
    fields: [
      { key: "funcionarios", label: "Nº de funcionários", type: "number" },
      { key: "stack", label: "Ferramentas que usa hoje", type: "text" },
      { key: "contrato_meses", label: "Prazo do contrato (meses)", type: "number" }
    ],
    cnaes: [
      { code: "6201-5/01", label: "Desenvolvimento de software sob encomenda" },
      { code: "6202-3/00", label: "Software customizável" },
      { code: "6203-1/00", label: "Software não customizável" },
      { code: "6204-0/00", label: "Consultoria em TI" },
      { code: "7311-4/00", label: "Agências de publicidade" }
    ],
    discovery: [
      "Qual processo vocês querem melhorar e como medem isso hoje?",
      "O que acontece se nada mudar nos próximos 6 meses?",
      "Quem mais participa da decisão e da aprovação do orçamento?",
      "Existe orçamento e prazo para resolver isso?"
    ],
    objections: [
      { q: "Vamos desenvolver internamente.", a: "É uma opção. Quanto custa o tempo do time nisso, incluindo manutenção? Vale comparar o custo total antes de decidir." },
      ...OBJ_BASE
    ],
    notes: ["Use MEDDPICC/BANT na qualificação: métrica, decisor, critério, processo, dor e campeão."],
    agentPrompt: "Você apoia um executivo de vendas de SaaS B2B. Use qualificação MEDDPICC, fale de ROI, MRR, implantação e adoção. Seja objetivo e consultivo."
  },
  {
    id: "b2c",
    mark: "Pf",
    name: "Leads pessoas físicas (base própria)",
    color: "#BE123C",
    tagline: "Só leads que se cadastraram com você, com consentimento (LGPD).",
    offer: "seu produto ou serviço para consumidor final",
    entity: { singular: "Lead", plural: "Leads" },
    b2c: true,
    personas: ["Titular"],
    segments: ["Site / formulário", "Instagram", "Indicação", "Evento", "WhatsApp"],
    value: { qtyLabel: "Quantidade", unitLabel: "Valor do pedido (R$)", resultLabel: "Valor" },
    competitorLabel: "Usa algo parecido hoje?",
    competitors: ["Não", "Concorrente", "Outro"],
    fields: [
      { key: "interesse", label: "Interesse declarado", type: "text" }
    ],
    cnaes: [],
    discovery: ["O que te fez procurar a gente?", "Para quando você precisa?", "Qual canal prefere para contato?"],
    objections: OBJ_BASE,
    notes: [
      "Use somente leads que deram consentimento para contato (LGPD, art. 7º). Registre a data e a origem do consentimento.",
      "Não compre listas de pessoas físicas e não use dados de crédito/CPF (como restrição no CPF) para prospectar: isso viola a LGPD e o Código de Defesa do Consumidor.",
      "Respeite o pedido de descadastro na hora e não envie mensagens em massa sem opt-in."
    ],
    agentPrompt: "Você apoia um vendedor que atende consumidores finais que se cadastraram voluntariamente. Seja cordial, breve e respeite LGPD: só contato com consentimento e opção de descadastro."
  },
  {
    id: "escola",
    students: true,
    mark: "Es",
    name: "Escola: captação e mensalidades",
    color: "#2563EB",
    tagline: "Para a escola usar: interessados, visitas, matrículas, alunos e mensalidades.",
    offer: "ensino com acompanhamento próximo das famílias",
    entity: { singular: "Família", plural: "Famílias" },
    pf: true,
    consentRequired: false,
    modules: ["campanhas", "cobrancas"],
    personas: ["Responsável financeiro", "Responsável pedagógico", "Mãe", "Pai", "Outro responsável"],
    segments: ["Educação infantil", "Ensino fundamental I", "Ensino fundamental II", "Ensino médio", "Curso livre", "Reforço / contraturno"],
    value: { qtyLabel: "Nº de alunos (filhos)", unitLabel: "Mensalidade por aluno (R$)", resultLabel: "Mensalidade total" },
    competitorLabel: "Escola atual",
    competitors: ["Primeira escola", "Escola particular", "Escola pública", "Outra"],
    fields: [
      { key: "aluno", label: "Nome do aluno", type: "text" },
      { key: "serie", label: "Série / turma pretendida", type: "text", placeholder: "Ex.: 1º ano EF" },
      { key: "turno", label: "Turno", type: "select", options: ["Não informado", "Manhã", "Tarde", "Integral"] },
      { key: "ano_letivo", label: "Ano letivo", type: "text", placeholder: "2027" },
      { key: "status_aluno", label: "Situação do aluno", type: "select", options: ["Interessado", "Matriculado", "Rematriculado", "Transferido", "Concluiu"] },
      { key: "pagador_doc", label: "CPF do responsável financeiro (só para emitir boleto)", type: "text" }
    ],
    stages: [
      { name: "Novo interessado", prob: 10, color: "#3B6FD8" },
      { name: "Contato feito", prob: 20, color: "#0E8FA8" },
      { name: "Visita agendada", prob: 40, color: "#7352C7" },
      { name: "Proposta enviada", prob: 60, color: "#D23F3F" },
      { name: "Matrícula em andamento", prob: 80, color: "#B8459B" },
      { name: "Matriculado", prob: 100, color: "#22955A" }
    ],
    cnaes: [],
    waTemplates: [
      { id: "wa-abertura", name: "Resposta ao interessado", text: "Olá, {contato}! Aqui é {vendedor}, da {empresa_vendedor}. Recebemos seu interesse e vamos adorar apresentar a escola. Qual a série do seu filho(a) para 2027? Posso já sugerir dois horários de visita?" },
      { id: "wa-followup", name: "Convite para visita", text: "Oi, {contato}! Temos horários de visita nesta semana, com tour pela escola e conversa com a coordenação. Fica melhor terça às 9h ou quinta às 15h?" },
      { id: "wa-confirma", name: "Confirmação da visita (D-1)", text: "Oi, {contato}! Passando para confirmar sua visita amanhã na {empresa_vendedor}. Se precisar remarcar, é só responder aqui." },
      { id: "wa-pos-visita", name: "Pós-visita", text: "{contato}, obrigado pela visita! Ficou alguma dúvida sobre a proposta pedagógica, horários ou valores? Posso te enviar a ficha de matrícula por aqui." },
      { id: "wa-rematricula", name: "Rematrícula", text: "Olá, {contato}! O período de rematrícula para o próximo ano começou. Quer que eu já reserve a vaga e te envie o contrato?" }
    ],
    cadence: [
      { day: 0, channel: "WhatsApp", title: "Responder o interessado em até 1 hora" },
      { day: 1, channel: "Ligação", title: "Ligar e oferecer horário de visita" },
      { day: 3, channel: "WhatsApp", title: "Reforçar convite para visita" },
      { day: 7, channel: "WhatsApp", title: "Último toque antes de pausar" }
    ],
    discovery: [
      "Para qual série e turno vocês procuram vaga?",
      "O que é mais importante para vocês na escolha da escola?",
      "Quando pretendem decidir a matrícula?",
      "Quem participa da decisão e quem cuida da parte financeira?",
      "Como o seu filho(a) está na escola atual?"
    ],
    objections: [
      { q: "A mensalidade está acima do que planejamos.", a: "Entendo. Posso mostrar o que está incluso e as condições de pagamento disponíveis? Às vezes a comparação muda quando a gente coloca material, horário estendido e atividades lado a lado." },
      { q: "Vamos visitar outras escolas antes.", a: "Faz todo sentido. Para comparar com calma, quer que eu envie um resumo da nossa proposta e reserve um segundo horário para tirarem dúvidas?" },
      ...OBJ_BASE
    ],
    lostReasons: ["Valor", "Distância", "Escolheu outra escola", "Sem vaga na série/turno", "Sem resposta", "Adiou a decisão", "Outro"],
    notes: [
      "Lei 9.870/1999, art. 6º: a escola não pode suspender provas, reter documentos ou aplicar penalidade pedagógica por inadimplência. Cobrança é assunto só com o responsável financeiro.",
      "Os dados de crianças exigem cuidado redobrado (LGPD, art. 14): colete o mínimo e só com o responsável.",
      "Captação: responda o interessado no mesmo dia. A visita é a etapa que mais pesa na decisão."
    ],
    catalog: [
      { name: "Mensalidade", price: 0 },
      { name: "Taxa de matrícula", price: 0 },
      { name: "Material didático", price: 0 },
      { name: "Uniforme", price: 0 },
      { name: "Atividade extracurricular", price: 0 }
    ],
    agentPrompt: "Você apoia a equipe de uma escola particular na captação de alunos e na relação com as famílias. Seja acolhedor, claro e nunca pressione. Respeite a LGPD (dados de crianças) e a Lei 9.870/1999 em temas de cobrança."
  },
  {
    id: "reparos",
    workOrders: true,
    mark: "Rp",
    name: "Reparos e manutenção residencial",
    color: "#0F766E",
    tagline: "Para a empresa de serviços usar: pedidos, orçamentos, agenda de visitas, cobranças e produtos.",
    offer: "reparos e manutenção residencial com hora marcada",
    entity: { singular: "Cliente", plural: "Clientes" },
    pf: true,
    consentRequired: false,
    modules: ["campanhas", "cobrancas"],
    personas: ["Morador(a)", "Proprietário(a)", "Síndico(a)", "Administradora", "Inquilino(a)"],
    segments: ["Elétrica", "Hidráulica", "Pintura", "Montagem de móveis", "Instalações", "Pequenas reformas", "Manutenção preventiva", "Ar-condicionado"],
    value: { qtyLabel: "Nº de serviços", unitLabel: "Valor por serviço (R$)", resultLabel: "Valor dos serviços" },
    competitorLabel: "Como resolvia antes",
    competitors: ["Primeira vez", "Profissional autônomo", "App de serviços", "Outra empresa", "Outro"],
    fields: [
      { key: "bairro", label: "Bairro", type: "text" },
      { key: "tipo_imovel", label: "Tipo de imóvel", type: "select", options: ["Não informado", "Apartamento", "Casa", "Comercial", "Condomínio (área comum)"] },
      { key: "servico", label: "Serviço pedido", type: "text", placeholder: "Ex.: trocar resistência do chuveiro" },
      { key: "data_servico", label: "Data do serviço", type: "date" },
      { key: "periodo", label: "Período", type: "select", options: ["A combinar", "Manhã", "Tarde", "Noite"] },
      { key: "garantia_ate", label: "Garantia até", type: "date" },
      { key: "proxima_preventiva", label: "Próxima manutenção preventiva", type: "date" },
      { key: "pagador_doc", label: "CPF/CNPJ do pagador (só para emitir boleto)", type: "text" }
    ],
    stages: [
      { name: "Novo pedido", prob: 10, color: "#3B6FD8" },
      { name: "Contato feito", prob: 25, color: "#0E8FA8" },
      { name: "Visita agendada", prob: 40, color: "#7352C7" },
      { name: "Orçamento enviado", prob: 60, color: "#D23F3F" },
      { name: "Serviço agendado", prob: 85, color: "#B8459B" },
      { name: "Concluído", prob: 100, color: "#22955A" }
    ],
    cnaes: [],
    waTemplates: [
      { id: "wa-abertura", name: "Resposta ao pedido", text: "Olá, {contato}! Aqui é {vendedor}, da {empresa_vendedor}. Recebemos seu pedido. Pode me mandar uma foto do que precisa ser feito e o seu bairro? Assim já te passo uma estimativa e um horário." },
      { id: "wa-followup", name: "Retomar orçamento", text: "Oi, {contato}! Conseguiu ver o orçamento? Tenho horário disponível nesta semana. Quer que eu reserve?" },
      { id: "wa-confirma", name: "Confirmação do serviço (D-1)", text: "Oi, {contato}! Confirmando o serviço amanhã. O técnico chega no período combinado e avisa por aqui quando estiver a caminho." },
      { id: "wa-pos", name: "Pós-serviço e avaliação", text: "{contato}, o serviço ficou como você esperava? Se puder, deixe sua avaliação. Isso ajuda muito a nossa empresa. Qualquer ajuste dentro da garantia é só chamar." },
      { id: "wa-preventiva", name: "Lembrete de manutenção preventiva", text: "Olá, {contato}! Está chegando a época da manutenção preventiva que combinamos. Quer agendar um horário?" }
    ],
    cadence: [
      { day: 0, channel: "WhatsApp", title: "Responder o pedido e pedir fotos" },
      { day: 1, channel: "WhatsApp", title: "Enviar orçamento ou agendar visita" },
      { day: 3, channel: "Ligação", title: "Retomar orçamento" },
      { day: 30, channel: "WhatsApp", title: "Pós-serviço: avaliação e próxima necessidade" }
    ],
    discovery: [
      "O que precisa ser feito? Pode mandar uma foto ou vídeo?",
      "Em qual bairro fica o imóvel?",
      "Para quando você precisa?",
      "Já tem o material ou prefere que a gente leve?",
      "Tem mais alguma coisa na casa que você gostaria de resolver na mesma visita?"
    ],
    objections: [
      { q: "Achei caro.", a: "Entendo. O valor inclui garantia do serviço e o técnico com hora marcada. Se quiser, aproveitamos a visita para resolver outro item e diluir o deslocamento." },
      { q: "Vou ver com outro profissional.", a: "Fique à vontade. Se ajudar na comparação, te mando por escrito o que está incluso e o prazo de garantia." },
      ...OBJ_BASE
    ],
    lostReasons: ["Preço", "Fechou com outro", "Sem resposta", "Resolveu sozinho", "Fora da área de atendimento", "Adiou", "Outro"],
    notes: [
      "Clientes da sua carteira podem receber mensagens sobre o serviço contratado (LGPD, art. 7º, V). Promoções e campanhas, só para quem autorizou.",
      "Cliente atendido vira recorrência: agende a próxima preventiva e peça avaliação logo após o serviço.",
      "Peça fotos antes da visita: o orçamento sai mais rápido e evita deslocamento perdido."
    ],
    catalog: [
      { name: "Visita técnica / orçamento", price: 0 },
      { name: "Hora técnica", price: 0 },
      { name: "Instalação", price: 0 },
      { name: "Material / produto", price: 0 },
      { name: "Manutenção preventiva", price: 0 }
    ],
    agentPrompt: "Você apoia uma empresa de reparos e manutenção residencial. Seja objetivo, cordial e transmita confiança: hora marcada, garantia e transparência no orçamento. Nunca invente preços ou prazos."
  },
  {
    id: "resolvela",
    mark: "RL",
    name: "Resolve Lá · manutenção por assinatura",
    color: "#C2410C",
    tagline: "Assinatura mensal de manutenção residencial: assinantes, imóveis, ordens de serviço, orçamento de peças e cobrança.",
    offer: "manutenção residencial por assinatura",
    entity: { singular: "Cliente", plural: "Clientes" },
    pf: true,
    consentRequired: false,
    workOrders: true,
    subscription: { name: "Assinatura Resolve Lá", fee: 59.90, dueDay: 10, source: "Valor de R$ 59,90 informado por você; ajuste quando mudar" },
    osChecklist: ["Confirmar o pedido com o assinante", "Proteger o local (forro, piso)", "Testar depois do serviço", "Registrar fotos antes e depois", "Limpar e recolher material", "Mostrar o resultado e pedir o OK"],
    modules: ["campanhas", "cobrancas"],
    personas: ["Morador(a)", "Proprietário(a)", "Inquilino(a)", "Síndico(a)"],
    segments: ["Elétrica", "Hidráulica", "Pintura", "Montagem de móveis", "Instalações", "Pequenos reparos", "Manutenção preventiva"],
    value: { qtyLabel: "Meses de assinatura", unitLabel: "Mensalidade (R$)", resultLabel: "Valor da assinatura" },
    competitorLabel: "Como resolvia antes",
    competitors: ["Primeira vez", "Profissional autônomo", "App de serviços", "Outra empresa", "Outro"],
    fields: [
      { key: "bairro", label: "Bairro", type: "text" },
      { key: "tipo_imovel", label: "Tipo de imóvel", type: "select", options: ["Não informado", "Apartamento", "Casa", "Comercial", "Condomínio (área comum)"] },
      { key: "assinatura_status", label: "Assinatura", type: "select", options: ["Sem assinatura", "Ativa", "Pausada", "Cancelada"] },
      { key: "acesso_imovel", label: "Acesso ao imóvel", type: "text", placeholder: "Portaria, chave, horário permitido" },
      { key: "pagador_doc", label: "CPF/CNPJ do pagador (só para emitir boleto)", type: "text" }
    ],
    stages: [
      { name: "Interessado", prob: 10, color: "#3B6FD8" },
      { name: "Contato feito", prob: 25, color: "#0E8FA8" },
      { name: "Visita de avaliação", prob: 40, color: "#7352C7" },
      { name: "Proposta enviada", prob: 60, color: "#D23F3F" },
      { name: "Contrato e 1º pagamento", prob: 85, color: "#B8459B" },
      { name: "Assinante", prob: 100, color: "#22955A" }
    ],
    cnaes: [],
    waTemplates: [
      { id: "wa-abertura", name: "Resposta ao interesse", text: "Olá, {contato}! Aqui é {vendedor}, do {empresa_vendedor}. Com a assinatura, você chama a gente quando precisar de um reparo em casa. Posso te explicar como funciona?" },
      { id: "wa-followup", name: "Retomar proposta", text: "Oi, {contato}! Conseguiu ver a proposta da assinatura? Se quiser, já deixo a primeira visita marcada." },
      { id: "wa-confirma", name: "Confirmação da visita (D-1)", text: "Oi, {contato}! Confirmando a visita técnica amanhã, no período combinado. O técnico avisa por aqui quando estiver a caminho." },
      { id: "wa-pos", name: "Pós-serviço", text: "{contato}, o serviço ficou como você esperava? Qualquer ajuste é só chamar por aqui." }
    ],
    cadence: [
      { day: 0, channel: "WhatsApp", title: "Responder o interesse e entender o imóvel" },
      { day: 1, channel: "WhatsApp", title: "Enviar a proposta da assinatura" },
      { day: 3, channel: "Ligação", title: "Retomar proposta" },
      { day: 30, channel: "WhatsApp", title: "Check-in do 1º mês de assinatura" }
    ],
    discovery: [
      "É casa ou apartamento? Próprio ou alugado?",
      "Quais reparos aparecem com mais frequência aí?",
      "Como você resolve hoje quando algo quebra?",
      "Qual o melhor período para visitas e como é o acesso ao imóvel?"
    ],
    objections: [
      { q: "Não preciso de reparo todo mês.", a: "A ideia é ter a quem chamar quando precisar, com prioridade e sem procurar profissional na hora do aperto. Se quiser, vemos quantas vezes você chamou alguém no último ano." },
      { q: "E se precisar de peça?", a: "A peça é orçada à parte, com aprovação sua antes de comprar. Você recebe o orçamento por escrito." },
      ...OBJ_BASE
    ],
    lostReasons: ["Preço", "Prefere chamar avulso", "Fechou com outro", "Sem resposta", "Fora da área", "Outro"],
    notes: [
      "O que a assinatura cobre (mão de obra, número de visitas, peças) precisa estar escrito no contrato. O app só registra o que você combinar.",
      "Peças são orçadas à parte e só compradas depois da aprovação do assinante."
    ],
    catalog: [
      { name: "Assinatura mensal", price: 0 },
      { name: "Peça / material", price: 0 },
      { name: "Serviço fora da cobertura", price: 0 }
    ],
    agentPrompt: "Você apoia uma empresa de manutenção residencial por assinatura. Seja cordial e claro sobre o que a assinatura cobre. Nunca invente preços, coberturas ou prazos."
  },
  {
    id: "personalizado",
    mark: "Np",
    name: "Nicho personalizado",
    color: "#57534E",
    tagline: "Comece em branco e configure do seu jeito.",
    offer: "seu produto ou serviço",
    entity: { singular: "Conta", plural: "Contas" },
    personas: ["Decisor", "Influenciador", "Usuário"],
    segments: ["Geral"],
    value: { qtyLabel: "Quantidade", unitLabel: "Valor unitário (R$/mês)", resultLabel: "Receita mensal" },
    competitorLabel: "Concorrente atual",
    competitors: ["Nenhum", "Outro"],
    fields: [],
    cnaes: [],
    discovery: ["Qual é o problema que você quer resolver?", "Como resolve hoje?", "Quem decide?", "Para quando?"],
    objections: OBJ_BASE,
    notes: [],
    agentPrompt: "Você apoia um vendedor B2B. Seja prático, direto e nunca invente dados."
  }
];

/** Completa um nicho com os padrões (funil, modelos, cadência) sem sobrescrever o que ele já define. */
/** Aceita só cores hexadecimais (evita CSS arbitrário vindo de um nicho importado). */
function safeColor(c, fallback) { return /^#[0-9a-f]{3,8}$/i.test(String(c || "")) ? c : fallback; }

/** Selo do nicho: logo oficial quando existe, senão as 2 letras. */
export function nicheMarkHtml(n, cls = "") {
  const e = v => String(v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  return n.logo ? `<span class="ws-mark has-logo niche-logo ${cls}"><img src="${e(n.logo)}" alt="${e(n.name)}"></span>` : `<span class="ws-mark ${cls}">${e(n.mark)}</span>`;
}

export function hydrateNiche(n) {
  const out = Object.assign({}, n);
  out.mark = (n.mark || String(n.name || "?").replace(/[^A-Za-zÀ-ÿ]/g, "").slice(0, 2) || "?").slice(0, 2);
  out.color = safeColor(n.color, "#5B6472");
  out.logo = /^icons\/[a-z0-9-]+\.(png|svg|webp)$/.test(String(n.logo || "")) ? n.logo : ""; // só arquivos do próprio app
  out.stages = (Array.isArray(n.stages) && n.stages.length === 6 ? n.stages : DEFAULT_STAGES).map((s, i) => Object.assign({}, s, { color: safeColor(s.color, DEFAULT_STAGES[i].color) }));
  out.waTemplates = Array.isArray(n.waTemplates) && n.waTemplates.length ? n.waTemplates : WA_BASE.map(t => Object.assign({}, t));
  out.emailTemplates = Array.isArray(n.emailTemplates) && n.emailTemplates.length ? n.emailTemplates : EMAIL_BASE.map(t => Object.assign({}, t));
  out.cadence = Array.isArray(n.cadence) && n.cadence.length ? n.cadence : CADENCE_BASE.map(c => Object.assign({}, c));
  out.fields = Array.isArray(n.fields) ? n.fields : [];
  out.students = !!n.students;
  out.cnaes = Array.isArray(n.cnaes) ? n.cnaes : [];
  out.objections = Array.isArray(n.objections) ? n.objections : [];
  out.discovery = Array.isArray(n.discovery) ? n.discovery : [];
  out.notes = Array.isArray(n.notes) ? n.notes : [];
  out.pf = !!(n.pf || n.b2c);                       // pessoa física: sem bloco de CNPJ
  out.consentRequired = n.consentRequired === undefined ? !!n.b2c : !!n.consentRequired; // base de marketing exige opt-in
  out.catalog = Array.isArray(n.catalog) ? n.catalog : [];
  out.lostReasons = Array.isArray(n.lostReasons) && n.lostReasons.length ? n.lostReasons : ["Preço", "Ficou com o concorrente", "Sem orçamento", "Sem resposta", "Timing", "Não era o perfil", "Outro"];
  return out;
}
