// Teste de navegador da etapa 3: catálogo da Bamba sem preço e sem duplicar, Calculadora de revenda (fórmulas e validações),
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

  // 1. catálogo do nicho: sem preço, sem duplicar
  await go("produtos"); await page.click('[data-pt="catalogo"]'); await page.waitForTimeout(120);
  await page.click("#prSeed"); await page.waitForTimeout(150);
  let ps = await prods();
  ok(ps.length === 3, "carregar catálogo cria os 3 sabores (Guaraná, Cola, Açaí)");
  ok(ps.every(p => p.price == null && p.cost == null), "nenhum preço inventado: preço e custo vazios");
  ok((await page.locator(".tag.warn", { hasText: "pendente" }).count()) === 3, "tabela marca preço pendente");
  ok((await page.locator(".notice").first().textContent()).includes("a Bamba ainda não enviou"), "aviso de tabela da Bamba pendente");
  await page.click("#prSeed"); await page.waitForTimeout(150);
  ok((await prods()).length === 3, "carregar de novo não duplica");
  await page.screenshot({ path: SHOTS + "01_catalogo_pendente.png" });

  // 2. calculadora
  await page.click('[data-pt="revenda"]'); await page.waitForTimeout(120);
  ok((await page.locator('#rvProd option[disabled]').count()) === 3, "itens sem preço não podem ser usados como custo");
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

  // 6. celular
  await page.keyboard.press("Escape"); await page.setViewportSize({ width: 390, height: 844 }); await go("produtos"); await page.click('[data-pt="revenda"]'); await page.waitForTimeout(150);
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "celular: calculadora sem rolagem lateral");
  await page.screenshot({ path: SHOTS + "05_celular_calculadora.png", fullPage: true });

  ok(!errors.length, "sem erros no console: " + errors.join(" | "));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
