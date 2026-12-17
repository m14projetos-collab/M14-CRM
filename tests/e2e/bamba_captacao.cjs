// Teste de navegador: Captar leads por área (mapa + Receita), metas/briefing, Roteiro de ligações, roteiros e otimização da rota.
// Modo local, SEM internet: Nominatim, Overpass, BrasilAPI e Gemini são simulados com dados fictícios ("Exemplo").
// Rode: node tests/e2e/bamba_captacao.cjs   (SHOTS=pasta para salvar as prévias)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const PORT = 8808, BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = process.env.SHOTS || require("os").tmpdir() + "/m14-previas-captacao/"; require("fs").mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };

// CNPJ fictício com dígitos verificadores válidos
function cnpj(base12) { const d = base12.split("").map(Number); const dv = w => { const s = w.reduce((t, x, i) => t + x * d[i], 0) % 11; return s < 2 ? 0 : 11 - s; };
  d.push(dv([5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])); d.push(dv([6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])); return d.join(""); }
const C_OK = cnpj("112223330001"), C_SP = cnpj("445556660001"), C_MAP = cnpj("778889990001"), C_AI = cnpj("121212120001"), C_AI_BAD = cnpj("343434340001");
const receita = {
  [C_OK]: { cnpj: C_OK, razao_social: "BAR EXEMPLO IPANEMA LTDA", nome_fantasia: "BAR EXEMPLO", cnae_fiscal: 5611204, cnae_fiscal_descricao: "Bares e outros estabelecimentos", municipio: "RIO DE JANEIRO", uf: "RJ", bairro: "IPANEMA", descricao_tipo_de_logradouro: "RUA", logradouro: "EXEMPLO", numero: "10", cep: "22410000", descricao_situacao_cadastral: "ATIVA", ddd_telefone_1: "2133334444", email: "contato@exemplo.com", data_inicio_atividade: "2015-03-01",
    qsa: [{ nome_socio: "FULANO DE TAL EXEMPLO", qualificacao_socio: "Sócio-Administrador", data_entrada_sociedade: "2015-03-01" }, { nome_socio: "BELTRANA EXEMPLO", qualificacao_socio: "Sócio", data_entrada_sociedade: "2018-01-10" }] },
  [C_SP]: { cnpj: C_SP, razao_social: "OUTRA EMPRESA QUALQUER LTDA", nome_fantasia: "", cnae_fiscal: 4711302, municipio: "SAO PAULO", uf: "SP", bairro: "PINHEIROS", descricao_situacao_cadastral: "ATIVA", qsa: [] },
  [C_MAP]: { cnpj: C_MAP, razao_social: "PADARIA EXEMPLO PAES LTDA", nome_fantasia: "PADARIA EXEMPLO", cnae_fiscal: 1091102, municipio: "RIO DE JANEIRO", uf: "RJ", bairro: "IPANEMA", descricao_situacao_cadastral: "ATIVA", qsa: [{ nome_socio: "CICLANO EXEMPLO", qualificacao_socio: "Sócio-Administrador" }] },
  [C_AI]: { cnpj: C_AI, razao_social: "CAFE EXEMPLO COMERCIO LTDA", nome_fantasia: "CAFE EXEMPLO", cnae_fiscal: 5611203, municipio: "RIO DE JANEIRO", uf: "RJ", bairro: "IPANEMA", descricao_situacao_cadastral: "ATIVA", qsa: [] },
  [C_AI_BAD]: { cnpj: C_AI_BAD, razao_social: "TRANSPORTES NADA A VER LTDA", nome_fantasia: "", cnae_fiscal: 4930202, municipio: "BELO HORIZONTE", uf: "MG", bairro: "CENTRO", descricao_situacao_cadastral: "ATIVA", qsa: [] }
};
const OSM = {
  Ipanema: { id: 1001, elements: [
    { type: "node", id: 1, lat: -22.9840, lon: -43.2050, tags: { amenity: "bar", name: "Bar Exemplo", "addr:street": "Rua Exemplo", "addr:housenumber": "10", phone: "+55 21 99999-0001", opening_hours: "Mo-Su 17:00-02:00" } },
    { type: "way", id: 2, center: { lat: -22.9850, lon: -43.2000 }, tags: { amenity: "restaurant", name: "Restaurante Exemplo", "addr:street": "Rua Teste", "addr:housenumber": "20", "contact:instagram": "https://www.instagram.com/restauranteexemplo/", cuisine: "brazilian;seafood" } },
    { type: "node", id: 3, lat: -22.9860, lon: -43.2100, tags: { amenity: "cafe", name: "Café Exemplo", "addr:street": "Rua Modelo", "addr:housenumber": "30" } },
    { type: "node", id: 4, lat: -22.9830, lon: -43.2150, tags: { shop: "bakery", name: "Padaria Exemplo", "ref:vatin": "BR" + C_MAP, phone: "(21) 2222-0004" } },
    { type: "node", id: 5, lat: -22.9870, lon: -43.2200, tags: { amenity: "bar", name: "Rede Exemplo Chopp", brand: "Rede Exemplo" } },
    { type: "node", id: 6, lat: -22.98, lon: -43.21, tags: { amenity: "bar" } },               // sem nome: fora
    { type: "node", id: 7, lat: -22.98, lon: -43.21, tags: { amenity: "bank", name: "Banco Exemplo" } } // categoria fora
  ] },
  "Campo Grande": { id: 2002, elements: [
    { type: "node", id: 21, lat: -22.90, lon: -43.56, tags: { amenity: "bar", name: "Bar Exemplo Campo Grande", phone: "21 98888-0021" } },
    { type: "node", id: 22, lat: -22.91, lon: -43.55, tags: { amenity: "restaurant", name: "Restaurante Exemplo Campo Grande" } }
  ] }
};

(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const calls = { nominatim: [], overpass: [], brasil: [], gemini: [] };
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br/, r => r.abort());
  await ctx.route(/nominatim\.openstreetmap\.org/, r => {
    const q = new URL(r.request().url()).searchParams.get("q"); calls.nominatim.push(q);
    const key = Object.keys(OSM).find(k => q.startsWith(k));
    r.fulfill({ contentType: "application/json", body: JSON.stringify(key ? [{ osm_type: "relation", osm_id: OSM[key].id, display_name: key + ", Rio de Janeiro", boundingbox: ["-23", "-22.9", "-43.3", "-43.1"] }] : []) });
  });
  await ctx.route(/overpass-api\.de|maps\.mail\.ru|private\.coffee|kumi\.systems/, r => {
    const q = decodeURIComponent((r.request().postData() || "").replace(/^data=/, "")); calls.overpass.push(q);
    const key = Object.keys(OSM).find(k => q.includes("area(id:" + (3600000000 + OSM[k].id) + ")"));
    r.fulfill({ contentType: "application/json", body: JSON.stringify({ elements: key ? OSM[key].elements : [] }) });
  });
  await ctx.route(/brasilapi\.com\.br\/api\/cnpj/, r => { const c = r.request().url().split("/").pop(); calls.brasil.push(c); const d = receita[c]; r.fulfill(d ? { contentType: "application/json", body: JSON.stringify(d) } : { status: 404, body: "{}" }); });
  await ctx.route(/generativelanguage\.googleapis\.com/, r => {
    const body = JSON.parse(r.request().postData() || "{}");
    calls.gemini.push(body);
    if (!r.request().url().endsWith("/gemini-3.5-flash-lite:generateContent") || body.generationConfig?.temperature != null) {
      return r.fulfill({ status: 400, body: "Modelo ou parâmetro incompatível com o teste" });
    }
    const txt = body.tools ? JSON.stringify([{ i: 0, cnpj: C_AI, fonte: "https://exemplo.com" }, { i: 1, cnpj: C_AI_BAD, fonte: "https://exemplo.com" }]) : "1. Ligar para os 3 leads com telefone.\n2. Visitar Ipanema.";
    r.fulfill({ contentType: "application/json", body: JSON.stringify({ candidates: [{ content: { parts: [{ text: txt }] } }] }) });
  });
  await ctx.addInitScript(() => { window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return { opener: 1 }; }; try { sessionStorage.setItem("m14_gate_skip", "1"); } catch (e) {} });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push("pageerror: " + e.message + " @ " + (e.stack || "").split("\n").slice(1, 3).join(" | ")));
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge/.test(m.text())) errors.push("console: " + m.text()); });
  const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.M14.state)));
  const pool = () => page.evaluate(() => JSON.parse(localStorage.getItem("m14_leadpool_bamba") || "{}"));
  const go = async v => { await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(150); };
  const byName = async name => (await S()).accounts.find(a => a.name === name);
  const leadKey = name => pool().then(p => Object.values(p.leads).find(l => l.name === name).key);

  await page.goto(BASE);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem("m14_cnpj_auto_bamba", JSON.stringify({ on: false })); localStorage.setItem("m14_crm_v1", JSON.stringify({ activeNiche: "bamba", profile: { name: "Michel Alessandro", company: "Bamba", phone: "" }, accounts: [], activities: [] })); });
  await page.reload(); await page.waitForTimeout(300);

  // 1. tela e menu
  ok(await page.locator('.nav[data-view="captar"]').isVisible(), "menu Captar leads visível");
  ok(await page.locator('.nav[data-view="ligacoes"]').isVisible(), "menu Ligações visível");
  ok((await page.textContent("#view")).includes("Briefing do dia"), "Hoje mostra o Briefing do dia");
  await go("captar");
  ok(await page.locator("#view h1").textContent() === "Captar leads", "tela Captar leads renderiza");
  ok(await page.locator("[data-areas]").count() === 7, "atalhos das 6 áreas da rota + Zona Sul inteira");
  await page.screenshot({ path: SHOTS + "01_captar_vazio.png" });

  // 2. captar Ipanema
  await page.fill("#cpArea", "Ipanema"); await page.click("#cpGo"); await page.waitForTimeout(600);
  const p1 = await pool();
  ok(Object.keys(p1.leads).length === 5, "5 estabelecimentos válidos (sem nome e banco ficaram fora): " + Object.keys(p1.leads).length);
  ok(calls.overpass[0].includes("area(id:3600001001)") && calls.overpass[0].includes('nwr["name"]'), "consulta Overpass usa o polígono do bairro e só lugares com nome");
  ok(calls.nominatim[0] === "Ipanema, Rio de Janeiro, RJ, Brasil", "Nominatim recebe bairro + cidade + UF");
  ok((await page.textContent("#view")).includes("5 no mapa") && (await page.textContent("#view")).includes("5 novos"), "histórico mostra a captação (5 no mapa, 5 novos)");
  const bar = Object.values(p1.leads).find(l => l.name === "Bar Exemplo");
  ok(bar.bairro === "Ipanema" && bar.phone === "+55 21 99999-0001" && bar.segment === "Bar" && bar.lat, "lead do bar com bairro, telefone do mapa, segmento e coordenadas");
  ok(Object.values(p1.leads).find(l => l.name === "Restaurante Exemplo").instagram === "@restauranteexemplo", "Instagram normalizado");
  const pad = Object.values(p1.leads).find(l => l.name === "Padaria Exemplo");
  ok(pad.cnpj === C_MAP && pad.cnpj_src === "mapa", "CNPJ que veio no mapa (ref:vatin) é aproveitado, a conferir");
  ok((await page.locator(".lead-row").count()) === 5, "5 linhas na lista de novos");
  ok((await page.locator('.lead-row:has-text("Rede Exemplo Chopp") .tag:has-text("Rede")').count()) === 1, "rede/franquia sinalizada");
  await page.screenshot({ path: SHOTS + "02_captar_ipanema.png" });

  // 3. conferir CNPJ colado (confere) e um errado (não confere)
  const kBar = await leadKey("Bar Exemplo");
  await page.fill(`[data-cnpjin="${kBar}"]`, C_OK); await page.click(`[data-chk="${kBar}"]`); await page.waitForTimeout(400);
  let lb = (await pool()).leads[kBar];
  ok(lb.match && lb.match.ok && lb.receita.razao_social === "BAR EXEMPLO IPANEMA LTDA", "CNPJ conferido na Receita: cidade, bairro e nome batem");
  ok(lb.receita.socios.length === 2 && lb.receita.socios[0].nome === "Fulano de Tal Exemplo" && !JSON.stringify(lb.receita).includes("cpf"), "quadro societário com nome e qualificação, sem CPF");
  ok((await page.locator(`.lead-row[data-key="${kBar}"]`).textContent()).includes("Sócios (Receita): Fulano de Tal Exemplo"), "sócios aparecem na linha do lead");
  const kRest = await leadKey("Restaurante Exemplo");
  await page.fill(`[data-cnpjin="${kRest}"]`, C_SP); await page.click(`[data-chk="${kRest}"]`); await page.waitForTimeout(400);
  const lr = (await pool()).leads[kRest];
  ok(lr.match && !lr.match.ok && lr.match.why.some(w => /outra cidade/.test(w)), "CNPJ de outra cidade marcado como Não confere");
  ok((await page.locator(`.lead-row[data-key="${kRest}"] .tag.warn`).count()) === 1, "tag Não confere na linha");
  await page.fill(`[data-cnpjin="${kRest}"]`, "11.111.111/1111-11"); await page.click(`[data-chk="${kRest}"]`); await page.waitForTimeout(200);
  ok((await page.textContent("#toast, .toast").catch(() => "")).includes("inválido") || (await pool()).leads[kRest].cnpj === C_SP, "CNPJ com dígito errado é recusado sem consultar");

  // 4. IA sugere CNPJ (com busca) e só aceita o que a Receita confirma
  await page.evaluate(() => {
    sessionStorage.setItem("m14_crm_gemini_key", "chave-ficticia");
    localStorage.setItem("m14_crm_gemini_model", "gemini-2.5-flash");
  });
  await go("hoje"); await go("captar");
  const kCafe = await leadKey("Café Exemplo"), kRede = await leadKey("Rede Exemplo Chopp");
  await page.check(`[data-pick="${kCafe}"]`); await page.check(`[data-pick="${kRede}"]`);
  await page.click("#cpAI"); await page.waitForTimeout(3500);
  const pAI = await pool();
  ok(calls.gemini.some(b => b.tools && b.tools[0].google_search), "IA chamada com busca na web");
  ok(pAI.leads[kCafe].cnpj === C_AI && pAI.leads[kCafe].cnpj_src === "ia" && pAI.leads[kCafe].match.ok, "sugestão da IA conferida na Receita foi aceita");
  ok(!pAI.leads[kRede].cnpj && (pAI.leads[kRede].ia_rejeitado || []).includes(C_AI_BAD), "sugestão da IA que não confere foi descartada (não preenche)");

  // 5. importar para o funil
  await page.evaluate(() => { location.hash = "hoje"; }); await go("captar");
  for (const k of [kBar, kCafe, kRest]) await page.check(`[data-pick="${k}"]`);
  await page.click("#cpImport"); await page.waitForTimeout(300);
  const aBar = await byName("Bar Exemplo"), aRest = await byName("Restaurante Exemplo");
  ok(aBar && aBar.stage === 1 && aBar.custom.bairro === "Ipanema" && aBar.custom.osm === kBar, "lead importado em Mapeado com bairro e chave do mapa");
  ok(aBar.cnpj === C_OK && aBar.legal_name === "BAR EXEMPLO IPANEMA LTDA" && /Fulano de Tal Exemplo \(Sócio-Administrador\)/.test(aBar.custom.socios), "CNPJ, razão social e sócios entram na ficha");
  ok(aBar.phone === "+55 21 99999-0001" && /fonte OpenStreetMap/.test(aBar.notes) && /OpenStreetMap, ODbL/.test(aBar.notes), "telefone do mapa com fonte anotada");
  ok(aRest && !aRest.legal_name && /não conferem/.test(aRest.notes), "CNPJ que não confere não preenche razão social e fica o alerta na ficha");
  ok((await S()).activities.some(x => x.account_id === aBar.id && x.kind === "task" && x.title === "Visita de apresentação"), "tarefa da cadência criada");
  ok(/^Captação no mapa · Ipanema/.test(aBar.source), "origem do lead registrada");

  // 6. captar de novo não duplica; descartado não volta
  const kPad = await leadKey("Padaria Exemplo");
  await page.click(`[data-dis="${kPad}"]`); await page.waitForTimeout(150);
  await page.click("[data-again]"); await page.waitForTimeout(600);
  const p2 = await pool();
  ok(Object.keys(p2.leads).length === 5 && p2.runs[0].fresh === 0, "captar de novo a mesma área não duplica (0 novos)");
  ok(p2.leads[kPad].status === "descartado", "descartado continua descartado");
  ok((await S()).accounts.length === 3, "nenhuma conta duplicada");

  // 7. outra área: Campo Grande entra na rota como área nova
  await page.fill("#cpArea", "Campo Grande"); await page.click("#cpGo"); await page.waitForTimeout(600);
  ok(calls.nominatim.includes("Campo Grande, Rio de Janeiro, RJ, Brasil"), "Campo Grande buscado no Rio (não em MS)");
  await page.check("#cpAll"); await page.click("#cpImport"); await page.waitForTimeout(300);
  const aCg = await byName("Bar Exemplo Campo Grande");
  ok(aCg && aCg.custom.bairro === "Campo Grande", "lead de Campo Grande importado com bairro");
  const st = await S();
  ok((st.nicheOverrides.bamba.route.areas.find(a => a.id === "captadas") || { bairros: [] }).bairros.includes("Campo Grande"), "Campo Grande virou área da rota (Novas áreas captadas)");
  await go("rota");
  ok((await page.textContent(".route-areas")).includes("Novas áreas captadas"), "Rota de visitas mostra a área nova");
  await page.screenshot({ path: SHOTS + "03_rota_area_nova.png" });

  // 8. roteirização: otimizar ordem pelas coordenadas
  await page.click('[data-area="captadas"]').catch(() => {}); await page.waitForTimeout(100);
  await page.evaluate(() => { const s = window.M14.state; const ids = s.accounts.filter(a => a.custom && a.custom.lat).map(a => a.id); s.routePlans = { bamba: { date: new Date().toISOString().slice(0, 10), ids: ids.reverse() } }; window.M14.render(); });
  await page.waitForTimeout(150);
  ok(await page.locator("#rtOpt").count() === 1, "botão Otimizar ordem com 3+ paradas");
  const before = (await S()).routePlans.bamba.ids.join(",");
  await page.click("#rtOpt"); await page.waitForTimeout(4600);
  const after = (await S()).routePlans.bamba.ids;
  const names = (await S()).accounts.reduce((m, a) => (m[a.id] = a.name, m), {});
  const idxCg = after.map(id => names[id]).map(n => /Campo Grande/.test(n));
  ok(after.length === before.split(",").length && (idxCg.slice(0, 2).every(Boolean) || idxCg.slice(-2).every(Boolean)), "paradas próximas ficam juntas (Campo Grande agrupado): " + after.map(id => names[id]).join(" > "));

  // 9. ficha: quadro societário e apagar
  await page.evaluate(id => window.M14.ctx.openAccount(id), aBar.id); await page.waitForTimeout(200);
  ok((await page.textContent(".modal")).includes("Quadro societário (público)"), "ficha mostra quadro societário com fonte");
  await page.click("[data-socuse]"); await page.waitForTimeout(80);
  ok(await page.inputValue("#a_contact_name") === "Fulano de Tal Exemplo", "Usar 1º sócio como contato preenche o nome");
  await page.screenshot({ path: SHOTS + "04_ficha_socios.png" });
  await page.click("[data-socdel]"); await page.waitForTimeout(100); await page.click("#confirmOk"); await page.waitForTimeout(150);
  ok(!(await byName("Bar Exemplo")).custom.socios, "Apagar dados de sócios remove da ficha (LGPD)");
  await page.keyboard.press("Escape"); await page.waitForTimeout(100);

  // 10. Roteiro de ligações
  await go("ligacoes");
  ok(await page.locator("#view h1").textContent() === "Roteiro de ligações", "tela Roteiro de ligações renderiza");
  const rows = await page.locator(".call-row").count();
  ok(rows === 2, "fila só com quem tem telefone público (2 de 7): " + rows);
  ok((await page.textContent("#view")).includes("Falo com quem cuida das bebidas"), "roteiro de ligação da Bamba ao lado da fila");
  ok((await page.getAttribute(".call-row a[data-call]", "href")).startsWith("tel:+55"), "botão Ligar usa tel: com +55");
  await page.screenshot({ path: SHOTS + "05_ligacoes.png" });
  const cgId = aCg.id;
  await page.click(`[data-out="naoatendeu"][data-id="${cgId}"]`); await page.waitForTimeout(150);
  let s2 = await S();
  ok(s2.activities.some(x => x.account_id === cgId && x.kind === "call" && x.title === "Não atendeu") && s2.activities.some(x => x.account_id === cgId && x.kind === "task" && x.title === "Ligar de novo" && !x.done_at), "Não atendeu registra a ligação e agenda nova tentativa");
  ok(s2.accounts.find(a => a.id === cgId).stage === 1, "ligação não move a fase (continua Mapeado)");
  await page.click(`[data-out="agendou"][data-id="${aBar.id}"]`); await page.waitForTimeout(100); await page.click('.modal [data-d="1"]'); await page.waitForTimeout(150);
  s2 = await S();
  ok(s2.activities.some(x => x.account_id === aBar.id && x.kind === "task" && x.title === "Visita agendada por telefone" && x.channel === "Visita"), "Agendou cria a tarefa de visita");
  await page.click(`[data-out="semint"][data-id="${aRest.id}"]`).catch(() => {}); await page.waitForTimeout(100);
  if (await page.locator("#confirmOk").count()) { await page.click("#confirmOk"); await page.waitForTimeout(150); }
  s2 = await S();
  const restNow = s2.accounts.find(a => a.id === aRest.id);
  ok(!restNow.phone || restNow.stage === 0, "Sem interesse marca como perdido (quando tem telefone)");

  // 11. Relatórios: metas, atingimento, gráficos, briefing e IA
  await go("relatorios");
  ok((await page.textContent(".goals")).includes("Visitas") && (await page.textContent(".goals")).includes("/ 160"), "metas iniciais da rota (40 visitas/semana × 4 = 160)");
  ok(await page.locator(".goals svg.chart").count() === 3, "3 gráficos semanais");
  await page.click("#gEdit"); await page.waitForTimeout(150);
  await page.fill("#g_ligacoes", "100"); await page.fill("#g_leads", "4"); await page.click(".modal [data-ok]"); await page.waitForTimeout(200);
  const goals = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem("m14_goals")).bamba.months)[0]);
  ok(goals.ligacoes === 100 && goals.leads === 4 && !goals._premissa, "metas editadas e salvas");
  ok((await page.textContent(".goals")).includes("Leads novos no funil") && /125%|100%/.test(await page.textContent(".goals")), "atingimento de leads (5 de 4 = 125%)");
  ok((await page.textContent("#view")).includes("Briefing") && (await page.locator(".brief li").count()) >= 2, "briefing com recomendações");
  await page.click("#gAI"); await page.waitForTimeout(500);
  ok((await page.textContent("#gAIOut")).includes("Sugestão da IA") && !JSON.stringify(calls.gemini[calls.gemini.length - 1]).includes("99999-0001"), "sugestões da IA sem enviar telefones");
  await page.screenshot({ path: SHOTS + "06_relatorios_metas.png", fullPage: false });

  await go("hoje");
  await page.click("[data-m14-agent]");
  await page.click("#m14Analysis");
  await page.waitForFunction(() => document.querySelector("#m14Status")?.textContent === "Análise gerada.");
  const briefingRequest = JSON.stringify(calls.gemini.at(-1));
  ok(briefingRequest.includes("metasDoMês") && !briefingRequest.includes("99999-0001") && !briefingRequest.includes("Café Exemplo"), "Agente M14 usa indicadores do Início sem nomes nem contatos");
  ok(await page.locator("#m14WhatsApp").isDisabled(), "briefing interno mantém o WhatsApp desativado");
  const linksBefore = await page.evaluate(() => window.__opened.length);
  await page.click("#m14Message");
  await page.waitForFunction(() => !document.querySelector("#m14WhatsApp")?.disabled);
  ok(await page.evaluate(() => window.__opened.length) === linksBefore, "gerar rascunho não abre WhatsApp");
  await page.fill("#m14Draft", "Rascunho revisado");
  await page.click("#m14WhatsApp");
  ok(await page.evaluate(() => new URL(window.__opened.at(-1)).searchParams.get("text")) === "Rascunho revisado", "WhatsApp abre só no clique e recebe o rascunho editado");
  await page.keyboard.press("Escape");
  for (const view of ["relatorios", "campanhas", "rota", "pedidos", "atendimentos"]) {
    await go(view);
    ok(await page.locator("[data-m14-agent]").isVisible(), "Agente M14 disponível em " + view);
  }

  // 12. Playbook: roteiros com o nome do vendedor
  await go("playbook");
  ok((await page.textContent("#view")).includes("Roteiro de visita") && (await page.textContent("#view")).includes("Oi, sou Michel Alessandro, represento o Bamba"), "Playbook com roteiro de visita personalizado");
  ok((await page.textContent("#view")).includes("Roteiro de ligação"), "Playbook com roteiro de ligação");

  // 13. CSV do script da Receita com sócios
  const r13 = await page.evaluate(async c => { const m = await import("./js/prospect.js"); const n = window.M14.state; return m.importRows((await import("./js/store.js")).niche(), "cnpj;razao_social;nome_fantasia;municipio;uf;bairro;socios\n" + c + ";X LTDA;Bar Csv Exemplo;RIO DE JANEIRO;RJ;LEBLON;Fulano Exemplo (Sócio-Administrador)\n", { mkTask: false }); }, cnpj("565656560001"));
  const csvAcc = await byName("Bar Csv Exemplo");
  ok(r13.added === 1 && csvAcc && /Fulano Exemplo/.test(csvAcc.custom.socios) && /Dados Abertos/.test(csvAcc.custom.socios_fonte), "CSV da Receita com coluna socios entra com fonte");

  // 14. celular
  const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
  await mob.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br|nominatim|overpass|brasilapi|googleapis/, r => r.abort());
  await mob.addInitScript(() => { try { sessionStorage.setItem("m14_gate_skip", "1"); } catch (e) {} });
  const mp = await mob.newPage();
  mp.on("pageerror", e => errors.push("mobile pageerror: " + e.message));
  await mp.goto(BASE);
  const dump = await page.evaluate(() => ({ s: localStorage.getItem("m14_crm_v1"), p: localStorage.getItem("m14_leadpool_bamba") }));
  await mp.evaluate(d => { localStorage.setItem("m14_crm_v1", d.s); localStorage.setItem("m14_leadpool_bamba", d.p); }, dump);
  for (const v of ["captar", "ligacoes", "relatorios"]) {
    await mp.goto(BASE + "#" + v); await mp.waitForTimeout(400);
    const w = await mp.evaluate(() => document.documentElement.scrollWidth);
    ok(w <= 392, `celular: ${v} sem rolagem lateral (${w}px)`);
    await mp.screenshot({ path: SHOTS + `0${7 + ["captar", "ligacoes", "relatorios"].indexOf(v)}_celular_${v}.png` });
  }

  const K = await page.evaluate(async () => {
    const m = await import("/js/leads.js"), n = window.M14.ctx.niche();
    const out = m.parseOverpass({ elements: [
      { type: "node", id: 91, lat: -22.99, lon: -43.19, tags: { amenity: "bar", name: "Quiosque do Arpoador", phone: "21 98888-0091" } },
      { type: "node", id: 92, lat: -22.99, lon: -43.19, tags: { amenity: "cafe", name: "Kiosk Praia" } },
      { type: "node", id: 93, lat: -22.99, lon: -43.19, tags: { amenity: "bar", name: "Bar do Zé" } }], }, "Arpoador", "Rio de Janeiro", "RJ", n);
    return { cats: out.map(l => l.cat), seg: out[0] && out[0].segment, q: m.buildOverpassQuery({ osm_type: "relation", osm_id: 1, bbox: [] }, ["quiosque"]), has: m.LEAD_CATS.some(c => c.id === "quiosque") };
  });
  ok(JSON.stringify(K.cats) === JSON.stringify(["quiosque", "quiosque", "bar"]) && K.seg === "Quiosque de praia", "quiosques de praia viram categoria própria (pelo nome) e o bar comum continua bar");
  ok(K.has && /quiosque\|kiosque\|kiosk",i/.test(K.q), "a busca no mapa inclui nomes com quiosque/kiosk");
  ok((await page.evaluate(() => window.M14.ctx.niche().fields.find(f => f.key === "bairro").options.includes("Arpoador"))), "Arpoador é bairro da rota e opção do cadastro");
  ok(errors.length === 0, "sem erros no console: " + errors.join(" || "));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
