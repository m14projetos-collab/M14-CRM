// Teste de navegador da etapa 3: catálogo da Bamba (R$ 5,34 por lata, informado pelo Michel) sem duplicar, bonificação e ganho do cliente, Calculadora de revenda (fórmulas e validações),
// proposta versionada (cópia congelada: mudar o preço do catálogo não altera a versão salva; custo interno não aparece).
// Modo local. Rode: node tests/e2e/revenda.cjs   (SHOTS=pasta das prévias)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const PORT = 8811, BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = process.env.SHOTS || require("os").tmpdir() + "/m14-previas-revenda/"; require("fs").mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const day = d => { const x = new Date(); x.setDate(x.getDate() + d); return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0"); };
const ts = d => new Date(day(d) + "T12:00:00").toISOString();
const clean = s => String(s || "").replace(/\s+/g, " ").trim();

(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, permissions: ["clipboard-read", "clipboard-write"] });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br/, r => r.abort());
  await ctx.addInitScript(() => { window.open = () => ({ opener: 1 }); window.__prints = 0; window.print = () => { window.__prints++; }; try { sessionStorage.setItem("m14_gate_skip", "1"); } catch (e) {} });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push("pageerror: " + e.message));
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge/.test(m.text())) errors.push("console: " + m.text()); });
  const go = async v => { await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(150); };
  const prods = () => page.evaluate(() => JSON.parse(JSON.stringify(window.M14.state.products.filter(p => p.niche === "bamba"))));
  const txt = async s => clean(await page.locator(s).textContent());

  const accounts = [{ id: "c1", niche: "bamba", name: "Café Proposta Ipanema", contact_name: "Carla", phone: "(21) 97777-1111", stage: 3, qty: 48, unit_value: 0, custom: { bairro: "Ipanema" }, created_at: ts(-10), updated_at: ts(-1), last_touch_at: ts(-1) }];
  await page.goto(BASE);
  await page.evaluate(({ accounts }) => { localStorage.setItem("m14_crm_v1", JSON.stringify({ activeNiche: "bamba", profile: { name: "Michel Alessandro", company: "Representante Bamba", phone: "" }, accounts, activities: [] })); }, { accounts });
  await page.reload(); await page.waitForTimeout(300);

  // 1. catálogo do nicho: R$ 5,34 (informado pelo Michel), sem custo inventado, sem duplicar
  await go("produtos"); await page.click('[data-pt="catalogo"]'); await page.waitForTimeout(120);
  await page.click("#prSeed"); await page.waitForTimeout(150);
  let ps = await prods();
  ok(ps.length === 3, "carregar catálogo cria os 3 sabores (Guaraná, Cola, Açaí)");
  ok(ps.every(p => p.price === 5.34), "os 3 sabores entram com o preço ao ponto R$ 5,34 informado");
  ok(ps.every(p => p.cost == null), "custo da Bamba não inventado: continua vazio");
  ok((await page.locator(".tag.warn", { hasText: "pendente" }).count()) === 0, "nenhum item pendente de preço");
  ok((await page.locator(".tbl td.num", { hasText: "R$ 5,34" }).count()) === 3, "tabela mostra R$ 5,34 nos 3 sabores");
  await page.click("#prSeed"); await page.waitForTimeout(150);
  ok((await prods()).length === 3, "carregar de novo não duplica");
  await page.screenshot({ path: SHOTS + "01_catalogo_preco.png" });
  // vitrine com imagens ilustrativas do deck e catálogo para o cliente
  ok((await page.locator("#prVitrine img").count()) === 3, "vitrine mostra a imagem dos 3 sabores");
  ok(await page.evaluate(() => [...document.querySelectorAll("#prVitrine img")].every(i => i.complete && i.naturalWidth > 100)), "as 3 imagens carregam (arquivos do próprio app)");
  ok((await page.locator("#prVitrine img").evaluateAll(l => l.every(i => /\(imagem ilustrativa\)/.test(i.alt)))), "texto alternativo marca como imagem ilustrativa");
  ok((await txt("#prFacts")).includes("24 kcal") && (await txt("#prFacts")).includes("0 mg") && (await txt("#prFacts")).includes("bambadobrasil.com"), "ficha nutricional do site oficial (24 kcal, 3 g fibras, sódio 0 mg) com a fonte");
  await page.screenshot({ path: SHOTS + "01b_vitrine.png" });
  await page.evaluate(() => { window.__prints = 0; });
  await page.click("#prPrint"); await page.waitForTimeout(150);
  const catDoc = clean(await page.locator("#printDoc").textContent());
  ok((await page.evaluate(() => window.__prints)) === 1 && catDoc.includes("Catálogo Bamba") && catDoc.includes("R$ 5,34") && catDoc.includes("R$ 32,04 por pack de 6") && catDoc.includes("Açaí") && catDoc.includes("24 kcal") && catDoc.includes("pack de 6 latas") && !/custo|margem|investidor|54,90/i.test(catDoc), "catálogo do cliente imprime sabores e preço ao ponto, sem custo, margem ou dado de investidor");
  ok((await page.locator("#printDoc img").count()) === 4, "catálogo do cliente leva o logo e as 3 imagens");
  await page.evaluate(() => { window.__prints = 0; document.documentElement.classList.remove("printing-doc"); });
  // item sem preço (ex.: criado antes) é completado ao carregar o catálogo, mas preço digitado nunca é sobrescrito
  await page.evaluate(() => { const P = window.M14.state.products; P.find(p => p.sku === "BAMBA-COL-269").price = null; P.find(p => p.sku === "BAMBA-ACA-269").price = 6; });
  await page.click("#prSeed"); await page.waitForTimeout(150);
  ps = await prods();
  ok(ps.find(p => p.sku === "BAMBA-COL-269").price === 5.34 && ps.find(p => p.sku === "BAMBA-ACA-269").price === 6 && ps.length === 3, "carregar de novo completa só o preço vazio e não sobrescreve o que foi digitado (R$ 6,00)");
  await page.evaluate(() => { window.M14.state.products.find(p => p.sku === "BAMBA-ACA-269").price = 5.34; });

  // 2. calculadora
  await page.click('[data-pt="revenda"]'); await page.waitForTimeout(120);
  ok((await page.locator('#rvProd option[disabled]').count()) === 0, "com preço no catálogo, os 3 itens podem ser usados na calculadora");
  await page.fill("#rvCost", "5"); await page.fill("#rvVal", "100"); await page.fill("#rvQty", "100"); await page.waitForTimeout(80);
  ok(await txt("#rvPrice") === "R$ 10,00", "custo R$ 5 + markup 100% = venda R$ 10,00");
  ok(await txt("#rvProfit") === "R$ 5,00", "lucro R$ 5,00");
  ok(await txt("#rvMargin") === "50%", "margem 50%");
  ok(await txt("#rvMarkup") === "100%", "markup 100%");
  ok(await txt("#rvMonth") === "R$ 500,00", "lucro no mês com 100 unidades");
  ok(await page.evaluate(() => document.activeElement && document.activeElement.id === "rvQty"), "digitar não tira o foco do campo");
  await page.click('[data-rvm="margem"]'); await page.fill("#rvVal", "50"); await page.waitForTimeout(80);
  ok(await txt("#rvPrice") === "R$ 10,00" && await txt("#rvMarkup") === "100%", "margem 50% sobre R$ 5 = R$ 10,00 (markup 100%)");
  await page.fill("#rvVal", "100"); await page.waitForTimeout(80);
  ok((await page.locator("#rvErr").count()) && (await txt("#rvErr")).includes("menor que 100%"), "margem de 100% é recusada");
  await page.fill("#rvVal", "120"); await page.waitForTimeout(80);
  ok(!!(await page.locator("#rvErr").count()), "margem acima de 100% é recusada");
  await page.click('[data-rvm="preco"]'); await page.fill("#rvVal", "8"); await page.waitForTimeout(80);
  ok(await txt("#rvMarkup") === "60%" && await txt("#rvMargin") === "37,5%", "preço R$ 8 sobre custo R$ 5: markup 60%, margem 37,5%");
  await page.fill("#rvVal", "4"); await page.waitForTimeout(80);
  ok((await page.locator(".notice.bad").textContent()).includes("prejuízo"), "preço abaixo do custo avisa prejuízo");
  await page.fill("#rvCost", "0"); await page.waitForTimeout(80);
  ok((await txt("#rvErr")).includes("custo maior que zero"), "custo zero é recusado (sem divisão por zero)");
  ok(!/NaN|Infinity/.test(await page.locator("#view").textContent()), "nunca mostra NaN ou Infinity");
  await page.fill("#rvCost", "5"); await page.fill("#rvVal", "10"); await page.waitForTimeout(80);
  await page.screenshot({ path: SHOTS + "02_calculadora.png" });

  // 3. preço do catálogo vira opção da calculadora
  const gua = (await prods()).find(p => p.sku === "BAMBA-GUA-269");
  await page.evaluate(id => { const p = window.M14.state.products.find(x => x.id === id); p.price = 6; p.cost = 4.2; }, gua.id);
  await go("hoje"); await go("produtos"); await page.click('[data-pt="revenda"]'); await page.waitForTimeout(100);
  await page.selectOption("#rvProd", gua.id); await page.waitForTimeout(80);
  ok((await page.inputValue("#rvCost")) === "6", "escolher item do catálogo preenche o custo com o preço ao ponto");

  // 4. proposta versionada pelo painel do Pipeline
  await go("pipeline"); await page.click('.kcard[data-id="c1"] .n'); await page.waitForTimeout(150);
  await page.click("#dpProp"); await page.waitForTimeout(150);
  ok(await page.locator("#ppSave").isVisible(), "painel abre a proposta com formulário da versão 1");
  if (await page.locator("#ppMode_lata").count()) await page.click("#ppMode_lata"); await page.selectOption("#ppAdd", gua.id); await page.waitForTimeout(80);
  const cola = (await prods()).find(p => p.sku === "BAMBA-COL-269");
  await page.evaluate(id => { window.M14.state.products.find(x => x.id === id).price = null; }, cola.id);
  await page.keyboard.press("Escape"); await go("hoje"); await go("pipeline"); await page.click('.kcard[data-id="c1"] .n'); await page.waitForTimeout(150);
  await page.click("#dpProp"); await page.waitForTimeout(150);
  if (await page.locator("#ppMode_lata").count()) await page.click("#ppMode_lata"); await page.selectOption("#ppAdd", gua.id); await page.waitForTimeout(80);
  if (await page.locator("#ppMode_lata").count()) await page.click("#ppMode_lata"); await page.selectOption("#ppAdd", cola.id); await page.waitForTimeout(80);
  ok((await page.locator(".modal .notice", { hasText: "Preço pendente" }).textContent()).includes("Preço pendente"), "item sem preço avisa que é pendente");
  await page.click("#ppSave"); await page.waitForTimeout(80);
  ok((await page.locator(".toast").textContent()).includes("Bamba Cola"), "não salva com preço vazio");
  await page.fill('[data-q="0"]', "48"); await page.press('[data-q="0"]', "Tab"); await page.waitForTimeout(60);
  await page.fill('[data-q="1"]', "24"); await page.press('[data-q="1"]', "Tab"); await page.waitForTimeout(60);
  await page.fill('[data-u="1"]', "6.5"); await page.press('[data-u="1"]', "Tab"); await page.waitForTimeout(60);
  await page.fill("#ppMk", "60"); await page.press("#ppMk", "Tab"); await page.waitForTimeout(80);
  ok(await txt("#ppTot") === "R$ 444,00", "total = 48 × 6,00 + 24 × 6,50 = R$ 444,00");
  ok(clean(await page.locator("#ppRows").textContent()).includes("R$ 9,60"), "revenda sugerida com markup 60%: R$ 9,60");
  await page.fill("#ppNotes", "Entrega combinada com a Bamba.");
  await page.screenshot({ path: SHOTS + "03_proposta_nova.png" });
  await page.click("#ppSave"); await page.waitForTimeout(150);
  let acc = await page.evaluate(() => JSON.parse(JSON.stringify(window.M14.state.accounts.find(a => a.id === "c1"))));
  ok(acc.custom.propostas.length === 1 && acc.custom.propostas[0].v === 1, "versão 1 salva na conta");
  const docTxt = clean(await page.locator(".modal .prop-doc").textContent());
  ok(docTxt.includes("R$ 444,00") && docTxt.includes("Versão 1"), "proposta mostra total e versão");
  ok(!docTxt.includes("4,20"), "custo interno (R$ 4,20) não aparece na proposta");
  ok(docTxt.includes("37,5%"), "margem do ponto calculada (9,60 sobre 6,00 = 37,5%)");
  await page.click("#ppCopy"); await page.waitForTimeout(150);
  const clip = clean(await page.evaluate(() => navigator.clipboard.readText()));
  ok(clip.includes("48 latas × Bamba Guaraná lata 269 ml: R$ 6,00") && clip.includes("Total: R$ 444,00") && !clip.includes("4,20"), "texto copiado com itens e total, sem custo interno");
  await page.click("#ppPdf"); await page.waitForTimeout(100);
  ok((await page.evaluate(() => window.__prints)) === 1 && (await page.locator("#printDoc .prop-doc").count()) === 1, "PDF usa a impressão só com a proposta");
  ok(await page.evaluate(() => window.M14.state.activities.filter(x => x.account_id === "c1" && /Proposta versão 1/.test(x.title)).length) >= 3, "histórico registra salvar, copiar e PDF");

  // 5. mudança de preço não altera a versão salva; nova versão usa o preço novo
  await page.keyboard.press("Escape"); await page.waitForTimeout(80);
  await page.evaluate(id => { window.M14.state.products.find(x => x.id === id).price = 7; }, gua.id);
  await page.click("#dpProp"); await page.waitForTimeout(150);
  ok((clean(await page.locator(".modal .prop-doc").textContent())).includes("R$ 444,00"), "depois do aumento de preço a versão 1 continua R$ 444,00");
  await page.click("#ppNew"); if (await page.locator("#ppMode_lata").count()) await page.click("#ppMode_lata"); await page.selectOption("#ppAdd", gua.id); await page.waitForTimeout(80);
  await page.fill('[data-q="0"]', "48"); await page.press('[data-q="0"]', "Tab"); await page.waitForTimeout(60);
  ok(await txt("#ppTot") === "R$ 336,00", "nova versão usa o preço novo (48 × 7,00)");
  await page.click("#ppSave"); await page.waitForTimeout(150);
  acc = await page.evaluate(() => JSON.parse(JSON.stringify(window.M14.state.accounts.find(a => a.id === "c1"))));
  ok(acc.custom.propostas.length === 2 && acc.custom.propostas[0].items[0].unit_price === 6 && acc.custom.propostas[1].items[0].unit_price === 7, "versões 1 e 2 guardadas com os preços de cada momento");
  await page.click('[data-pv="1"]'); await page.waitForTimeout(80);
  ok((clean(await page.locator(".modal .prop-doc").textContent())).includes("R$ 444,00"), "dá para reabrir a versão 1");
  await page.screenshot({ path: SHOTS + "04_proposta_versoes.png" });
  await page.click("#ppWa"); await page.waitForTimeout(150);
  ok(await page.evaluate(() => window.M14.state.activities.some(x => x.account_id === "c1" && x.kind === "whatsapp")), "WhatsApp só abre com clique e registra o contato");

  // 5b. bonificação e ganho do cliente (calculadora): 96 latas pagas + 1 pack (6) grátis, preço R$ 5,34
  await page.keyboard.press("Escape"); await page.waitForTimeout(80);
  await go("hoje"); await go("produtos"); await page.click('[data-pt="revenda"]'); await page.waitForTimeout(150);
  ok((await page.inputValue("#rbUnit")) === "5.34" && (await page.inputValue("#rbRetail")) === "9.15", "calculadora traz R$ 5,34 do catálogo e o varejo de referência R$ 9,15 (54,90 ÷ 6)");
  await page.click("#rbMode_lata"); await page.waitForTimeout(60);
  const setQ = async v => { for (const i of [0, 1, 2]) await page.fill("#rbQ" + i, String(v)); await page.waitForTimeout(80); };
  await setQ(32);
  ok((await txt("#rbUnits")).startsWith("96") && !(await txt("#rbUnits")).includes("grátis"), "bonificação vem desligada: 96 latas, preço normal");
  await page.check("#rbRuleOn"); await page.click('[data-rule="5,1"]'); await page.waitForTimeout(80);
  ok((await txt("#rbUnits")).startsWith("115") && await txt("#rbEff") === "R$ 4,46", "regra 5+1 com 96 pagas: 19 grátis, 115 latas, R$ 4,46 por lata");
  await page.click('[data-rule="3,1"]'); await page.waitForTimeout(80);
  ok((await txt("#rbUnits")).startsWith("128") && await txt("#rbEff") === "R$ 4,01", "atalho 3+1 editável: 32 grátis, R$ 4,01 por lata");
  await page.fill("#rbBuy", "16"); await page.fill("#rbGet", "1"); await page.waitForTimeout(80);
  ok((await txt("#rbRuleHint")).includes("faltam 6 latas a escolher"), "cliente ainda não escolheu o sabor dos 6 grátis: aviso, preço não muda");
  await page.fill("#rbF2", "4"); await page.fill("#rbF1", "2"); await page.waitForTimeout(80);
  ok((await txt("#rbRuleHint")).includes("todos escolhidos"), "bonificação por sabor: 4 de Cola + 2 de Guaraná = 6 escolhidos"); await page.fill("#rbCost", "3"); await page.waitForTimeout(80);
  await page.fill("#rbVol", "96"); await page.waitForTimeout(80);
  ok(await txt("#rbTotal") === "R$ 512,64", "total pago 96 × R$ 5,34 = R$ 512,64");
  ok((await txt("#rbUnits")).startsWith("102"), "recebe 102 latas (96 pagas + 6 grátis)");
  ok(await txt("#rbEff") === "R$ 5,03" && await txt("#rbDisc") === "5,9%", "preço efetivo R$ 5,03 por lata e desconto de 5,9% da bonificação");
  ok((await txt("#rbIntProfit")).includes("R$ 206,64") && await txt("#rbIntNo") === "R$ 224,64", "lucro interno com bonificação R$ 206,64 (sem ela R$ 224,64)");
  const cell = (i, f) => txt(`tr[data-scen="${i}"] [data-f="${f}"]`);
  ok(await cell(0, "price") === "R$ 9,90" && await cell(1, "price") === "R$ 10,90" && await cell(2, "price") === "R$ 11,90", "preços sugeridos de venda terminam em ,90 (conservador, provável, otimista)");
  ok(await cell(1, "unit") === "R$ 5,87" && await cell(1, "pack") === "R$ 35,22" && await cell(1, "month") === "R$ 563,52", "cenário provável: R$ 5,87 por lata, R$ 35,22 por pack de 6, R$ 563,52 no mês");
  ok(await cell(0, "month") === "R$ 233,76" && await cell(2, "month") === "R$ 989,28", "conservador (50% do volume) R$ 233,76 e otimista (150%) R$ 989,28 no mês");
  const sc = clean(await page.locator(".scen").textContent());
  ok(sc.includes("53,9%") && sc.includes("Referência verificada") && sc.includes("R$ 9,15") && sc.includes("R$ 4,12") && sc.includes("promessa de lucro"), "margem 53,9%, referência verificada de varejo R$ 9,15 e aviso de que não é promessa de lucro");
  await page.fill('[data-sm="1"][data-k="markup"]', "150"); await page.waitForTimeout(80);
  ok(await cell(1, "price") === "R$ 13,90", "markup do cenário é editável (150% → R$ 13,90)");
  await page.fill('[data-sm="1"][data-k="markup"]', "90"); await page.waitForTimeout(80);
  await setQ(0);
  ok((await page.locator("#rbErr").count()) === 1 && !/NaN|Infinity/.test(await page.locator("#view").textContent()), "sem latas pagas: mensagem clara, sem NaN");
  await setQ(32);
  await page.screenshot({ path: SHOTS + "06_bonificacao_ganho_cliente.png", fullPage: true });

  // 5c. proposta com bonificação e "quanto o cliente ganha"
  await go("pipeline"); await page.click('.kcard[data-id="c1"] .n'); await page.waitForTimeout(150);
  await page.click("#dpProp"); await page.waitForTimeout(150); await page.click("#ppNew"); await page.waitForTimeout(80);
  const aca = (await prods()).find(p => p.sku === "BAMBA-ACA-269");
  if (await page.locator("#ppMode_lata").count()) await page.click("#ppMode_lata"); await page.selectOption("#ppAdd", aca.id); await page.waitForTimeout(80);
  await page.fill('[data-q="0"]', "96"); await page.press('[data-q="0"]', "Tab"); await page.waitForTimeout(60);
  ok((await page.locator('[data-b]').count()) === 0 && !(await page.locator("#ppRows").textContent()).includes("Grátis"), "proposta nova: bonificação desligada, sem coluna de grátis");
  await page.check("#ppBon"); await page.fill("#ppBuy", "16"); await page.press("#ppBuy", "Tab"); await page.fill("#ppGet", "1"); await page.press("#ppGet", "Tab"); await page.waitForTimeout(80);
  await page.fill('[data-b="0"]', "6"); await page.press('[data-b="0"]', "Tab"); await page.waitForTimeout(80);
  ok((await txt("#ppRuleHint")).includes("todos escolhidos"), "proposta: 6 grátis pela regra 16+1, sabor escolhido");
  await page.check("#ppCli"); await page.waitForTimeout(80);
  await page.fill("#ppCVol", "96"); await page.press("#ppCVol", "Tab"); await page.waitForTimeout(80);
  ok(await txt("#ppTot") === "R$ 512,64", "total da proposta não muda com a bonificação (R$ 512,64)");
  await page.screenshot({ path: SHOTS + "07_proposta_nova_bonificacao.png" });
  await page.click("#ppSave"); await page.waitForTimeout(150);
  const doc = clean(await page.locator(".modal .prop-doc").textContent());
  ok(doc.includes("+6 grátis") && doc.includes("R$ 5,03") && doc.includes("R$ 512,64"), "proposta mostra +6 grátis, preço efetivo R$ 5,03 e total R$ 512,64");
  ok(doc.includes("Quanto o cliente ganha") && doc.includes("R$ 10,90") && doc.includes("R$ 35,22") && doc.includes("R$ 563,52") && doc.includes("Referência verificada"), "proposta traz preço sugerido, ganho por lata, por pack e por mês, com a referência verificada");
  ok(doc.includes("promessa de lucro") && !doc.includes("R$ 3,00") && !doc.includes("206,64"), "aviso de premissa presente e custo/lucro interno do representante ausentes");
  const accB = await page.evaluate(() => JSON.parse(JSON.stringify(window.M14.state.accounts.find(a => a.id === "c1"))));
  const pB = accB.custom.propostas[accB.custom.propostas.length - 1];
  ok(pB.items[0].bonus_qty === 6 && pB.client && pB.client.rows.length === 3 && pB.client.eff === 5.03 && pB.client.vol === 96, "proposta guarda bonificação e cenários congelados (versão)");
  await page.screenshot({ path: SHOTS + "08_proposta_ganho_cliente.png" });
  await page.click("#ppCopy"); await page.waitForTimeout(150);
  const clipB = clean(await page.evaluate(() => navigator.clipboard.readText()));
  ok(clipB.includes("Bonificação (compra 16, ganha 1): 6 latas grátis") && clipB.includes("Quanto você pode ganhar") && clipB.includes("R$ 10,90") && !clipB.includes("3,00"), "texto copiado traz bonificação e ganho do cliente, sem custo interno");

  // 5d. matemática conferida à mão (funções puras)
  const M = await page.evaluate(async () => {
    const m = await import("/js/revenda.js");
    const a = m.calcResale(5, "markup", 100), b = m.calcResale(4, "margem", 20), c = m.calcResale(5.34, "markup", 90), d = m.calcBonus({ unit: 5.34, paid: 30, bonus: 6, cost: 3 });
    return { a, b, c, d, rf: [m.ruleFree(30, 5, 1), m.ruleFree(4, 5, 1), m.ruleFree(96, 16, 1), m.ruleFree(5, 0, 1), m.ruleFree(30, 3, 1), m.ruleFree(35, 5, 2)],
      sp: [m.shelfPrice(10.146), m.shelfPrice(10.95), m.shelfPrice(9.9), m.shelfPrice(5)], pn: ["5,34", "5.34", "1.234,56", "R$ 5,34", "", "abc", " 7 "].map(x => m.parseNum(x)) };
  });
  ok(M.a.price === 10 && M.a.profit === 5 && M.a.margin === 0.5 && M.a.markup === 1, "R$ 5 com markup 100% = R$ 10, lucro R$ 5, margem 50%");
  ok(M.b.price === 5 && M.b.profit === 1 && M.b.markup === 0.25, "custo R$ 4 com margem 20% = R$ 5, markup 25%");
  ok(M.c.price === 10.15 && M.c.profit === 4.81 && Math.abs(M.c.margin - 4.81 / 10.15) < 1e-9, "R$ 5,34 com markup 90% = R$ 10,15 (10,146 arredondado), lucro R$ 4,81");
  ok(M.d.total === 160.2 && M.d.units === 36 && M.d.eff === 4.45 && Math.abs(M.d.discount - 1 / 6) < 1e-9, "30 latas a R$ 5,34 + 6 grátis: total R$ 160,20, 36 latas, R$ 4,45 por lata, desconto 16,7%");
  ok(M.d.internal.costTotal === 108 && M.d.internal.profit === 52.2 && M.d.internal.noBonusProfit === 70.2 && Math.abs(M.d.internal.margin - 52.2 / 160.2) < 1e-9, "custo R$ 3: custo total R$ 108 (paga as 6 grátis), lucro R$ 52,20 (R$ 70,20 sem bonificar)");
  ok(JSON.stringify(M.rf) === JSON.stringify([6, 0, 6, 0, 10, 14]), "regra compra X ganha Y: 30→5+1=6; 4→0; 96→16+1=6; regra vazia=0; 30→3+1=10; 35→5+2=14");
  ok(JSON.stringify(M.sp) === JSON.stringify([10.9, 11.9, 9.9, 5.9]), "preço de prateleira sobe para o próximo ,90");
  ok(M.pn[0] === 5.34 && M.pn[1] === 5.34 && M.pn[2] === 1234.56 && M.pn[3] === 5.34 && M.pn[4] === 0 && Number.isNaN(M.pn[5]) && M.pn[6] === 7, "digitação aceita 5,34 / 5.34 / 1.234,56 / R$ 5,34; vazio=0; texto inválido=NaN");

  // 5e. digitar tecla a tecla: "5,34" não pode virar "345"
  await page.reload(); await page.waitForTimeout(400); // zera o estado da calculadora (campos novos)
  await go("produtos"); await page.click('[data-pt="revenda"]'); await page.waitForTimeout(150);
  await page.click("#rvCost"); await page.keyboard.type("5,34", { delay: 40 });
  ok((await page.inputValue("#rvCost")) === "5,34", "calculadora de revenda: custo digitado tecla a tecla fica 5,34");
  await page.click("#rvVal"); await page.keyboard.type("90", { delay: 40 });
  ok((await txt("#rvPrice")) === "R$ 10,15" && (await txt("#rvMargin")) === "47,4%", "R$ 5,34 + markup 90% → R$ 10,15, margem 47,4%");
  await page.click("#rbUnit"); await page.fill("#rbUnit", ""); await page.keyboard.type("5,34", { delay: 40 });
  ok((await page.inputValue("#rbUnit")) === "5,34", "preço por lata digitado tecla a tecla fica 5,34 (não 345)");
  ok((await page.inputValue("#rbPP")) === "32.04", "preço por pack calculado na hora: 5,34 × 6 = R$ 32,04");
  await page.keyboard.press("ArrowLeft"); await page.keyboard.press("ArrowLeft"); await page.keyboard.type("9", { delay: 40 });
  ok((await page.inputValue("#rbUnit")) === "5,934" && (await page.evaluate(() => document.activeElement.id)) === "rbUnit", "cursor continua onde estava e o campo mantém o foco");
  await page.fill("#rbUnit", ""); await page.keyboard.type("5.34", { delay: 40 });
  ok((await page.inputValue("#rbUnit")) === "5.34", "ponto também é aceito");
  await page.click("#rbCost"); await page.keyboard.type("3,5", { delay: 40 });
  ok((await page.inputValue("#rbCost")) === "3,5", "custo digitado com vírgula");
  await page.click("#rbPP"); await page.fill("#rbPP", ""); await page.keyboard.type("30,00", { delay: 40 });
  ok((await page.inputValue("#rbUnit")) === "5" && (await page.inputValue("#rbPP")) === "30,00", "digitar o preço do pack R$ 30,00 ajusta a lata para R$ 5,00");
  await page.fill("#rbPP", ""); await page.keyboard.type("32,04", { delay: 40 });
  ok((await page.inputValue("#rbUnit")) === "5.34", "pack R$ 32,04 volta a lata para R$ 5,34");

  // 5f. packs: padrão é vender em packs (5 packs = 30 latas), bonificação em packs
  await page.fill("#rbCost", "3");
  ok((await page.locator("#rbMode_pack.on").count()) === 1, "o padrão é vender em packs");
  await page.fill("#rbQ0", "2"); await page.fill("#rbQ1", "2"); await page.fill("#rbQ2", "1"); await page.waitForTimeout(80);
  ok(await txt("#rbTotal") === "R$ 160,20" && (await txt("#rbUnits")).startsWith("30") && (await txt("#rbPacks")).startsWith("5"), "5 packs (2+2+1) = 30 latas a R$ 5,34 = R$ 160,20");
  ok((await txt("#rbPackEff")) === "R$ 32,04 / R$ 32,04", "pack: tabela R$ 32,04 e efetivo igual sem bonificação");
  await page.check("#rbRuleOn"); await page.click('[data-rule="5,1"]'); await page.waitForTimeout(80);
  ok((await txt("#rbUnits")).startsWith("36") && await txt("#rbEff") === "R$ 4,45" && await txt("#rbDisc") === "16,7%", "compra 5 packs, ganha 1: 36 latas, R$ 4,45 por lata, desconto 16,7%");
  ok((await txt("#rbPackEff")) === "R$ 32,04 / R$ 26,70" && (await txt("#rbPacks")).startsWith("5 + 1 grátis"), "pack efetivo R$ 26,70 (160,20 ÷ 6 packs) e 5 pagos + 1 grátis");
  ok((await txt("#rbRuleHint")).includes("1 packs (6 latas) grátis") && (await txt("#rbRuleHint")).includes("faltam 1 packs a escolher"), "regra em packs: 1 pack (6 latas) grátis, sabor a escolher");
  await page.fill("#rbF2", "1"); await page.waitForTimeout(80);
  ok((await txt("#rbRuleHint")).includes("todos escolhidos"), "cliente escolheu o pack grátis de Cola");
  ok((await txt("#rbIntProfit")).includes("R$ 52,20") && await txt("#rbIntNo") === "R$ 70,20", "lucro interno com bonificação de 1 pack R$ 52,20 (R$ 70,20 sem)");
  ok(await cell(1, "unit") === "R$ 6,45" && await cell(1, "pack") === "R$ 38,70", "ganho do cliente com custo R$ 4,45: venda R$ 10,90 → R$ 6,45 por lata e R$ 38,70 por pack");
  await page.screenshot({ path: SHOTS + "09_calculadora_packs.png", fullPage: true });

  // 5g. proposta em packs
  await page.keyboard.press("Escape"); await page.waitForTimeout(80);
  await go("pipeline"); await page.click('.kcard[data-id="c1"] .n'); await page.waitForTimeout(150);
  await page.click("#dpProp"); await page.waitForTimeout(150); await page.click("#ppNew"); await page.waitForTimeout(80);
  ok((await page.locator("#ppMode_pack.on").count()) === 1, "proposta nova também vende em packs por padrão");
  await page.selectOption("#ppAdd", aca.id); await page.waitForTimeout(80);
  await page.fill('[data-q="0"]', "5"); await page.press('[data-q="0"]', "Tab"); await page.waitForTimeout(60);
  ok((await txt("#ppTot")) === "R$ 160,20" && (await txt("#ppRows")).includes("R$ 32,04"), "5 packs de Açaí = R$ 160,20; coluna mostra R$ 32,04 por pack");
  await page.click("#ppSave"); await page.waitForTimeout(150);
  const docP = clean(await page.locator(".modal .prop-doc").textContent());
  ok(docP.includes("5 packs de 6 (30 latas)") && docP.includes("R$ 32,04") && docP.includes("R$ 5,34 por lata") && docP.includes("R$ 160,20"), "proposta em packs: 5 packs de 6 (30 latas), R$ 32,04 por pack, total R$ 160,20");
  await page.screenshot({ path: SHOTS + "10_proposta_packs.png" });

  // 6. celular
  await page.keyboard.press("Escape"); await page.setViewportSize({ width: 390, height: 844 }); await go("produtos"); await page.click('[data-pt="revenda"]'); await page.waitForTimeout(150);
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "celular: calculadora sem rolagem lateral");
  await page.screenshot({ path: SHOTS + "05_celular_calculadora.png", fullPage: true });

  ok(!errors.length, "sem erros no console: " + errors.join(" | "));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
