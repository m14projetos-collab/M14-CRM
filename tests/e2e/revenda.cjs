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
  await page.selectOption("#ppAdd", gua.id); await page.waitForTimeout(80);
  const cola = (await prods()).find(p => p.sku === "BAMBA-COL-269");
  await page.evaluate(id => { window.M14.state.products.find(x => x.id === id).price = null; }, cola.id);
  await page.keyboard.press("Escape"); await go("hoje"); await go("pipeline"); await page.click('.kcard[data-id="c1"] .n'); await page.waitForTimeout(150);
  await page.click("#dpProp"); await page.waitForTimeout(150);
  await page.selectOption("#ppAdd", gua.id); await page.waitForTimeout(80);
  await page.selectOption("#ppAdd", cola.id); await page.waitForTimeout(80);
  ok((await page.locator(".modal .notice").textContent()).includes("Preço pendente"), "item sem preço avisa que é pendente");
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
  ok(clip.includes("48 × Bamba Guaraná lata 269 ml: R$ 6,00") && clip.includes("Total: R$ 444,00") && !clip.includes("4,20"), "texto copiado com itens e total, sem custo interno");
  await page.click("#ppPdf"); await page.waitForTimeout(100);
  ok((await page.evaluate(() => window.__prints)) === 1 && (await page.locator("#printDoc .prop-doc").count()) === 1, "PDF usa a impressão só com a proposta");
  ok(await page.evaluate(() => window.M14.state.activities.filter(x => x.account_id === "c1" && /Proposta versão 1/.test(x.title)).length) >= 3, "histórico registra salvar, copiar e PDF");

  // 5. mudança de preço não altera a versão salva; nova versão usa o preço novo
  await page.keyboard.press("Escape"); await page.waitForTimeout(80);
  await page.evaluate(id => { window.M14.state.products.find(x => x.id === id).price = 7; }, gua.id);
  await page.click("#dpProp"); await page.waitForTimeout(150);
  ok((clean(await page.locator(".modal .prop-doc").textContent())).includes("R$ 444,00"), "depois do aumento de preço a versão 1 continua R$ 444,00");
  await page.click("#ppNew"); await page.selectOption("#ppAdd", gua.id); await page.waitForTimeout(80);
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
  const setQ = async v => { for (const i of [0, 1, 2]) await page.fill("#rbQ" + i, String(v)); await page.waitForTimeout(80); };
  await setQ(32);
  ok((await txt("#rbUnits")).startsWith("96") && !(await txt("#rbUnits")).includes("grátis"), "bonificação vem desligada: 96 latas, preço normal");
  await page.check("#rbRuleOn"); await page.click('[data-rule="5,1"]'); await page.waitForTimeout(80);
  ok((await txt("#rbUnits")).startsWith("115") && await txt("#rbEff") === "R$ 4,46", "regra 5+1 com 96 pagas: 19 grátis, 115 latas, R$ 4,46 por lata");
  await page.click('[data-rule="3,1"]'); await page.waitForTimeout(80);
  ok((await txt("#rbUnits")).startsWith("128") && await txt("#rbEff") === "R$ 4,01", "atalho 3+1 editável: 32 grátis, R$ 4,01 por lata");
  await page.fill("#rbBuy", "16"); await page.fill("#rbGet", "1"); await page.waitForTimeout(80);
  ok((await txt("#rbRuleHint")).includes("faltam 6 a escolher"), "cliente ainda não escolheu o sabor dos 6 grátis: aviso, preço não muda");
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
  await page.selectOption("#ppAdd", aca.id); await page.waitForTimeout(80);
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
  ok(clipB.includes("Bonificação (compra 16, ganha 1): 6 grátis") && clipB.includes("Quanto você pode ganhar") && clipB.includes("R$ 10,90") && !clipB.includes("3,00"), "texto copiado traz bonificação e ganho do cliente, sem custo interno");

  // 6. celular
  await page.keyboard.press("Escape"); await page.setViewportSize({ width: 390, height: 844 }); await go("produtos"); await page.click('[data-pt="revenda"]'); await page.waitForTimeout(150);
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "celular: calculadora sem rolagem lateral");
  await page.screenshot({ path: SHOTS + "05_celular_calculadora.png", fullPage: true });

  ok(!errors.length, "sem erros no console: " + errors.join(" | "));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
