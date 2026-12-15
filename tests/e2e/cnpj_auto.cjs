// Teste de navegador: CNPJ automático na Captar leads (base da Receita + conferência na BrasilAPI) e na Carteira.
// Modo local, SEM internet: mapa, base da Receita (data/receita) e BrasilAPI simulados com dados fictícios ("Exemplo").
// Rode: node tests/e2e/cnpj_auto.cjs   (SHOTS=pasta para salvar as prévias)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const PORT = 8817, BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = process.env.SHOTS || require("os").tmpdir() + "/m14-previas-cnpj-auto/"; require("fs").mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
function cnpj(base12) { const d = base12.split("").map(Number); const dv = w => { const s = w.reduce((t, x, i) => t + x * d[i], 0) % 11; return s < 2 ? 0 : 11 - s; };
  d.push(dv([5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])); d.push(dv([6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])); return d.join(""); }
const C_BAR = cnpj("101010100001"), C_SAB1 = cnpj("202020200001"), C_SAB2 = cnpj("303030300001"), C_TEL = cnpj("404040400001"), C_PAD = cnpj("505050500001"), C_ACC = cnpj("606060600001"), C_OUTRO = cnpj("707070700001"), C_CAFE = cnpj("808080800001");
const rj = (c, fantasia, razao, bairro, extra) => Object.assign({ cnpj: c, razao_social: razao, nome_fantasia: fantasia, cnae_fiscal: 5611204, municipio: "RIO DE JANEIRO", uf: "RJ", bairro, descricao_situacao_cadastral: "ATIVA", qsa: [{ nome_socio: "SOCIO EXEMPLO", qualificacao_socio: "Sócio-Administrador" }] }, extra || {});
const receita = {
  [C_BAR]: rj(C_BAR, "BAR EXEMPLO", "BAR EXEMPLO IPANEMA LTDA", "IPANEMA"),
  [C_SAB1]: rj(C_SAB1, "EXEMPLO SABOR", "EXEMPLO SABOR UM LTDA", "IPANEMA"),
  [C_SAB2]: rj(C_SAB2, "EXEMPLO SABOR", "EXEMPLO SABOR DOIS LTDA", "IPANEMA"),
  [C_TEL]: { cnpj: C_TEL, razao_social: "EMPRESA DE OUTRA CIDADE LTDA", nome_fantasia: "", cnae_fiscal: 4711302, municipio: "SAO PAULO", uf: "SP", bairro: "PINHEIROS", descricao_situacao_cadastral: "ATIVA", qsa: [] },
  [C_PAD]: rj(C_PAD, "PADARIA EXEMPLO", "PADARIA EXEMPLO PAES LTDA", "IPANEMA"),
  [C_CAFE]: rj(C_CAFE, "CAFE SEM CADASTRO", "CAFE SEM CADASTRO LTDA", "IPANEMA"),
  [C_ACC]: rj(C_ACC, "EMPORIO EXEMPLO", "EMPORIO EXEMPLO LTDA", "LEBLON")
};
// base da Receita simulada (mesmo formato do scripts/base_receita.py)
const COLS = ["cnpj", "fantasia", "razao", "logradouro", "numero", "bairro", "cep", "cnae", "tel"];
const BASE_RIO = { v: 1, mes: "2026-11", uf: "RJ", municipio: "RIO DE JANEIRO", cols: COLS, rows: [
  [C_BAR, "BAR EXEMPLO", "BAR EXEMPLO IPANEMA LTDA", "RUA EXEMPLO", "10", "IPANEMA", "22410000", "5611204", "2133334444"],
  [C_SAB1, "EXEMPLO SABOR", "EXEMPLO SABOR UM LTDA", "RUA ALFA", "1", "IPANEMA", "", "5611201", ""],
  [C_SAB2, "EXEMPLO SABOR", "EXEMPLO SABOR DOIS LTDA", "RUA BETA", "2", "IPANEMA", "", "5611201", ""],
  [C_TEL, "", "EMPRESA DE OUTRA CIDADE LTDA", "RUA GAMA", "3", "COPACABANA", "", "4711302", "2155557777"],
  [C_OUTRO, "BAR", "", "RUA DELTA", "4", "LEBLON", "", "5611204", ""],
  [C_ACC, "EMPORIO EXEMPLO", "EMPORIO EXEMPLO LTDA", "AVENIDA EXEMPLO", "50", "LEBLON", "", "4729699", ""]
] };
const BASE_ICARAI = { v: 1, mes: "2026-11", uf: "RJ", municipio: "NITEROI", bairro: "ICARAI", cols: COLS, rows: [[cnpj("909090900001"), "BAR DA PRAIA EXEMPLO", "", "RUA MOREIRA CESAR", "5", "ICARAI", "", "5611204", ""]] };
const INDEX = { v: 1, mes: "2026-11", cols: COLS, municipios: [{ uf: "RJ", municipio: "RIO DE JANEIRO", arquivo: "RJ/rio-de-janeiro.json", n: BASE_RIO.rows.length },
  { uf: "RJ", municipio: "NITEROI", n: 1, bairros: [{ bairro: "ICARAI", arquivo: "RJ/niteroi/icarai.json", n: 1 }] }] };
const OSM = [
  { type: "node", id: 1, lat: -22.984, lon: -43.205, tags: { amenity: "bar", name: "Bar Exemplo", "addr:street": "Rua Exemplo", "addr:housenumber": "10" } },          // nome + rua + número
  { type: "node", id: 2, lat: -22.985, lon: -43.200, tags: { amenity: "restaurant", name: "Restaurante Exemplo Sabor" } },                                            // empate
  { type: "node", id: 3, lat: -22.986, lon: -43.210, tags: { amenity: "cafe", name: "Café Sem Cadastro", "addr:street": "Rua Modelo", "addr:housenumber": "30" } },   // não está na base
  { type: "node", id: 4, lat: -22.983, lon: -43.215, tags: { amenity: "bar", name: "Boteco Qualquer", phone: "(21) 5555-7777" } },                                  // acha pelo telefone, mas a Receita não confere
  { type: "node", id: 5, lat: -22.987, lon: -43.220, tags: { shop: "bakery", name: "Padaria Exemplo", "ref:vatin": "BR" + C_PAD } },                              // CNPJ veio no mapa
  { type: "node", id: 6, lat: -22.988, lon: -43.221, tags: { amenity: "bar", name: "Bar" } }                                                                        // nome só genérico
];

(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const calls = { brasil: [], base: [], gemini: [] };
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br/, r => r.abort());
  await ctx.route(/nominatim\.openstreetmap\.org/, r => r.fulfill({ contentType: "application/json", body: JSON.stringify([{ osm_type: "relation", osm_id: 1001, display_name: "Ipanema, Rio de Janeiro", boundingbox: ["-23", "-22.9", "-43.3", "-43.1"] }]) }));
  await ctx.route(/overpass-api\.de|maps\.mail\.ru|private\.coffee|kumi\.systems/, r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ elements: OSM }) }));
  await ctx.route(/\/data\/receita\//, r => { const u = r.request().url(); calls.base.push(u); r.fulfill(u.endsWith("index.json") ? { contentType: "application/json", body: JSON.stringify(INDEX) } : u.endsWith("RJ/rio-de-janeiro.json") ? { contentType: "application/json", body: JSON.stringify(BASE_RIO) } : u.endsWith("RJ/niteroi/icarai.json") ? { contentType: "application/json", body: JSON.stringify(BASE_ICARAI) } : { status: 404, body: "" }); });
  await ctx.route(/brasilapi\.com\.br\/api\/cnpj/, r => { const c = r.request().url().split("/").pop(); calls.brasil.push(c); const d = receita[c]; r.fulfill(d ? { contentType: "application/json", body: JSON.stringify(d) } : { status: 404, body: "{}" }); });
  await ctx.route(/generativelanguage\.googleapis\.com/, r => { const body = JSON.parse(r.request().postData() || "{}"); calls.gemini.push(body);
    const prompt = (body.contents || []).map(c => (c.parts || []).map(x => x.text).join("")).join("\n");
    const lines = prompt.split("\n").filter(l => /^\d+: /.test(l)); const iCafe = lines.findIndex(l => l.includes("Café Sem Cadastro")), iBar = lines.findIndex(l => /^\d+: Bar —/.test(l));
    const txt = JSON.stringify([iCafe >= 0 ? { i: iCafe, cnpj: C_CAFE, fonte: "https://exemplo.com" } : null, iBar >= 0 ? { i: iBar, cnpj: C_CAFE, fonte: "https://exemplo.com" } : null].filter(Boolean));
    r.fulfill({ contentType: "application/json", body: JSON.stringify({ candidates: [{ content: { parts: [{ text: txt }] } }] }) }); });
  await ctx.addInitScript(() => { window.open = () => ({ opener: 1 }); try { sessionStorage.setItem("m14_gate_skip", "1"); } catch (e) {} });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push("pageerror: " + e.message + " @ " + (e.stack || "").split("\n").slice(1, 3).join(" | ")));
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge/.test(m.text())) errors.push("console: " + m.text()); });
  const pool = () => page.evaluate(() => JSON.parse(localStorage.getItem("m14_leadpool_bamba") || "{}"));
  const lead = async name => Object.values((await pool()).leads).find(l => l.name === name);
  const go = async v => { await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(150); };
  const fast = () => page.evaluate(async () => { const m = await import("./js/cnpj_auto.js"); m.AUTO_DELAY.ms = 5; const l = await import("./js/cnpj_lote.js"); l.CNPJ_DELAY.ms = 5; });
  const waitIdle = async () => { for (let i = 0; i < 80; i++) { if (await page.evaluate(async () => !(await import("./js/cnpj_auto.js")).autoJob.running)) return; await page.waitForTimeout(100); } };

  await page.goto(BASE);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem("m14_agent_cfg", JSON.stringify({ auto: false }));
    localStorage.setItem("m14_crm_v1", JSON.stringify({ activeNiche: "bamba", profile: { name: "Michel Alessandro", company: "Bamba", phone: "" }, accounts: [], activities: [] })); });
  await page.reload(); await page.waitForTimeout(300); await fast();

  // 1. regras de casamento (unidade, no navegador)
  const u = await page.evaluate(async rows => {
    const m = await import("./js/cnpj_auto.js"); m.resetBaseCache();
    const b = await m.loadBase("Rio de Janeiro", "RJ");
    return { n: b.rows.length, mes: b.mes,
      bar: m.matchInBase({ name: "Bar Exemplo", address: "Rua Exemplo, 10", bairro: "Ipanema" }, b),
      generico: m.matchInBase({ name: "Bar", address: "", bairro: "Leblon" }, b),
      empate: m.matchInBase({ name: "Restaurante Exemplo Sabor", address: "", bairro: "Ipanema" }, b),
      tel: m.matchInBase({ name: "Boteco Qualquer", address: "", bairro: "Ipanema", phone: "+55 21 5555-7777" }, b),
      outraRua: m.matchInBase({ name: "Bar Exemplo", address: "Rua Longe, 999", bairro: "Botafogo" }, b),
      semBase: await m.loadBase("Petrópolis", "RJ", "Centro"),
      icarai: await m.loadBase("Niterói", "RJ", "Icaraí").then(b => ({ n: b.rows.length, hit: m.matchInBase({ name: "Bar da Praia Exemplo", address: "Rua Moreira César, 5", bairro: "Icaraí" }, b).status })),
      outroBairro: await m.loadBase("Niterói", "RJ", "Centro").then(b => m.matchInBase({ name: "Bar da Praia Exemplo", address: "", bairro: "Centro" }, b)), split: m.splitAddress("Rua Visconde de Pirajá, 123 loja 2") };
  });
  ok(u.n === 6 && u.mes === "2026-11", "base da Receita do município carregada (6 estabelecimentos, mês 2026-11)");
  ok(u.bar.status === "achado" && u.bar.cand.cnpj === C_BAR && u.bar.cand.por.includes("número"), "acha pelo nome + rua + número");
  ok(u.generico.status === "nao_encontrado", "nome só genérico (\"Bar\") não casa com nada");
  ok(u.empate.status === "ambiguo" && u.empate.cands.length === 2, "duas empresas com o mesmo nome no bairro = empate, não escolhe sozinho");
  ok(u.tel.status === "achado" && u.tel.cand.cnpj === C_TEL && u.tel.cand.por.includes("telefone"), "acha pelo telefone declarado");
  ok(u.outraRua.status !== "achado", "mesmo nome em outro endereço e bairro não é aceito");
  ok(u.semBase === null, "cidade sem base devolve vazio (sem inventar)");
  ok(u.icarai.n === 1 && u.icarai.hit === "achado", "cidade grande: baixa só o arquivo do bairro do lead e acha nele");
  ok(u.outroBairro.status === "nao_encontrado" && /bairro/.test(u.outroBairro.why), "bairro que não está na base fica Não encontrado, com o motivo");
  ok(u.split.street === "Rua Visconde de Pirajá" && u.split.number === "123", "separa rua e número do endereço do mapa");

  // 2. captar: acha e confere sozinho
  await go("captar");
  ok(await page.locator("#cpAutoBox").isVisible(), "painel CNPJ automático visível");
  ok(!(await page.locator("#cpAutoOn").isChecked()), "\"Achar sozinho depois de captar\" vem desligado (você escolhe quando buscar)");
  await page.check("#cpAutoOn");
  await page.screenshot({ path: SHOTS + "01_painel_antes.png" });
  await page.fill("#cpArea", "Ipanema"); await page.click("#cpGo");
  await page.waitForTimeout(400); await waitIdle(); await page.waitForTimeout(300);
  const bar = await lead("Bar Exemplo"), sab = await lead("Restaurante Exemplo Sabor"), cafe = await lead("Café Sem Cadastro"), bot = await lead("Boteco Qualquer"), pad = await lead("Padaria Exemplo"), gen = await lead("Bar");
  ok(bar.cnpj === C_BAR && bar.cnpj_src === "base" && bar.match.ok && bar.cnpj_busca.status === "conferido", "Bar Exemplo: CNPJ achado na base e conferido na Receita");
  ok(bar.receita.razao_social === "BAR EXEMPLO IPANEMA LTDA" && bar.receita.socios.length === 1, "razão social e sócios vêm da Receita");
  ok(!sab.cnpj && sab.cnpj_busca.status === "ambiguo" && sab.cnpj_busca.cands.length === 2, "empate fica para escolher, sem CNPJ gravado");
  ok(!cafe.cnpj && cafe.cnpj_busca.status === "nao_encontrado", "quem não está na base fica sem CNPJ, marcado Não encontrado");
  ok(!bot.cnpj && bot.cnpj_busca.status === "nao_confere" && /outra cidade/.test(bot.cnpj_busca.why), "CNPJ achado pelo telefone que a Receita não confirma NÃO é gravado");
  ok(pad.cnpj === C_PAD && pad.match.ok && pad.cnpj_busca.status === "conferido", "CNPJ que veio no mapa é conferido sozinho");
  ok(!gen.cnpj && gen.cnpj_busca.status === "nao_encontrado", "nome genérico fica Não encontrado");
  ok(!calls.brasil.includes(C_OUTRO) && calls.brasil.length === 3, "Receita só é consultada para os candidatos seguros (3 consultas): " + calls.brasil.join(","));
  ok(calls.base.filter(x => x.endsWith("rio-de-janeiro.json")).length <= 1, "base do município baixada uma vez só");
  const txt = await page.textContent("#cpAutoBox");
  ok(/2 conferidos/.test(txt) && /1 para escolher/.test(txt) && /3 não encontrados/.test(txt), "resumo: 2 conferidos, 1 para escolher, 3 não encontrados");
  ok(/Última rodada/.test(txt), "mostra o resultado da última rodada");
  ok(await page.locator(`.lead-row:has-text("Café Sem Cadastro") .tag:has-text("Não encontrado")`).count() === 1, "tag Não encontrado na linha");
  ok(await page.locator(`.lead-row:has-text("Bar Exemplo") >> text=achado na base da Receita`).count() === 1, "linha mostra a origem (base da Receita)");
  await page.screenshot({ path: SHOTS + "02_captar_cnpj_automatico.png", fullPage: true });

  // 3. escolher no empate
  ok(await page.locator(`[data-usecand="${sab.key}"]`).count() === 2, "empate mostra os 2 candidatos com botão Usar e conferir");
  await page.screenshot({ path: SHOTS + "03_escolher_cnpj.png" });
  await page.click(`[data-usecand="${sab.key}"][data-cnpj="${C_SAB2}"]`); await page.waitForTimeout(300);
  const sab2 = await lead("Restaurante Exemplo Sabor");
  ok(sab2.cnpj === C_SAB2 && sab2.match.ok && sab2.cnpj_busca.status === "conferido", "candidato escolhido é conferido e gravado");

  // 4. botão "Achar e conferir todos" com o automático desligado
  await page.uncheck("#cpAutoOn");
  ok(calls.gemini.length === 0, "sem chave de IA, nada vai para a IA");
  ok((await page.evaluate(() => JSON.parse(localStorage.getItem("m14_cnpj_auto_bamba")))).on === false, "preferência desligada é guardada");
  await page.evaluate(() => { const p = JSON.parse(localStorage.getItem("m14_leadpool_bamba")); Object.values(p.leads).forEach(l => { if (l.name === "Bar Exemplo") { l.cnpj = ""; l.cnpj_src = ""; l.match = null; l.receita = null; l.cnpj_busca = null; } }); localStorage.setItem("m14_leadpool_bamba", JSON.stringify(p)); });
  await go("hoje"); await go("captar");
  const before = calls.brasil.length;
  await page.click("#cpAutoAll"); await page.waitForTimeout(200); await waitIdle(); await page.waitForTimeout(300);
  ok((await lead("Bar Exemplo")).match.ok && calls.brasil.length > before, "Achar e conferir todos refaz e confere de novo");
  ok((await lead("Café Sem Cadastro")).cnpj === "" , "o que não foi achado continua intacto");

  // 4b. selecionar alguns e "Buscar CNPJ dos marcados" (online pela IA, conferido na Receita)
  await page.evaluate(() => sessionStorage.setItem("m14_crm_gemini_key", "chave-ficticia")); await go("hoje"); await go("captar");
  const kCafe = (await lead("Café Sem Cadastro")).key, kGen = (await lead("Bar")).key;
  await page.check(`[data-pick="${kCafe}"]`); await page.check(`[data-pick="${kGen}"]`);
  const b4 = calls.brasil.length;
  await page.click("#cpFind"); await page.waitForTimeout(300); await waitIdle(); await page.waitForTimeout(1500);
  const cafe2 = await lead("Café Sem Cadastro"), gen2 = await lead("Bar");
  ok(calls.gemini.some(b => b.tools && JSON.stringify(b).includes("Café Sem Cadastro")) && !JSON.stringify(calls.gemini).includes("Boteco Qualquer"), "Buscar CNPJ dos marcados só procura os marcados (IA com busca na web)");
  ok(cafe2.cnpj === C_CAFE && cafe2.cnpj_src === "ia" && cafe2.match.ok && cafe2.cnpj_busca.status === "conferido", "CNPJ achado online pela IA e conferido na Receita");
  ok(!gen2.cnpj && (gen2.ia_rejeitado || []).includes(C_CAFE), "CNPJ que a IA deu para o lead errado (nome não bate) é recusado");
  await page.screenshot({ path: SHOTS + "05_buscar_marcados.png" });

  // 5. Carteira: Achar CNPJs usa a mesma base
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem("m14_crm_v1")); s.accounts.push({ id: "accEmp", niche: "bamba", name: "Empório Exemplo", city: "Rio de Janeiro", uf: "RJ", address: "Avenida Exemplo, 50", stage: 2, custom: { bairro: "Leblon" } }); localStorage.setItem("m14_crm_v1", JSON.stringify(s)); });
  await page.reload(); await page.waitForTimeout(300); await fast();
  const rr = await page.evaluate(async () => { const m = await import("./js/cnpj_lote.js"); const s = await import("./js/store.js"); const r = await m.runCnpjBatch(s.niche(), { force: true }); return { c: r.confirmed.map(x => x.cnpj + "|" + x.src) }; });
  const acc = await page.evaluate(() => window.M14.state.accounts.find(a => a.id === "accEmp"));
  ok(rr.c.includes(C_ACC + "|base da Receita") && acc.cnpj === C_ACC && acc.legal_name === "EMPORIO EXEMPLO LTDA", "Carteira: Achar CNPJs acha pela base e confere na Receita");

  // 6. celular
  const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
  await mob.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br|nominatim|overpass|brasilapi|\/data\/receita\//, r => r.abort());
  await mob.addInitScript(() => { try { sessionStorage.setItem("m14_gate_skip", "1"); } catch (e) {} });
  const mp = await mob.newPage();
  mp.on("pageerror", e => errors.push("mobile pageerror: " + e.message));
  await mp.goto(BASE);
  const dump = await page.evaluate(() => ({ s: localStorage.getItem("m14_crm_v1"), p: localStorage.getItem("m14_leadpool_bamba") }));
  await mp.evaluate(d => { localStorage.setItem("m14_crm_v1", d.s); localStorage.setItem("m14_leadpool_bamba", d.p); localStorage.setItem("m14_agent_cfg", JSON.stringify({ auto: false })); }, dump);
  await mp.goto(BASE + "#captar"); await mp.waitForTimeout(400);
  const w = await mp.evaluate(() => document.documentElement.scrollWidth);
  ok(w <= 392, `celular: Captar leads sem rolagem lateral (${w}px)`);
  await mp.locator("#cpAutoBox").scrollIntoViewIfNeeded();
  await mp.screenshot({ path: SHOTS + "04_celular_cnpj.png" });
  await mob.close();

  ok(errors.length === 0, "sem erros no console: " + errors.join(" || "));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
