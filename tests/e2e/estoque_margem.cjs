// Teste de navegador: Estoque (saldo derivado do livro de vendas), Margem e DRE no Financeiro, aviso de listas prontas. Fixtures genéricas.
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const PORT = 8822, BASE = `http://127.0.0.1:${PORT}/`;
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br|jsdelivr|supabase\.co/, r => r.abort());
  const page = await ctx.newPage();
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge|net::/.test(m.text())) errors.push("console: " + m.text()); });
  const go = async v => { await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(300); };
  await page.goto(BASE + "?nicho=bamba"); await page.waitForTimeout(700);
  const T = new Date().toISOString().slice(0, 10);
  await go("estoque");
  ok(await page.locator('.nav[data-view="estoque"]:not(.hidden)').count() === 1, "menu mostra Estoque no nicho Bamba");
  ok(await page.locator("#esSemInicio").count() === 1 && (await page.locator("#esSaldo").textContent()).trim() === "–", "sem início: não inventa saldo");
  await page.click("#esCount");
  await page.fill("#esCountDate", T);
  await page.fill("#esCount0", "120");
  await page.fill("#esCount1", "84");
  await page.click("#esCountSave");
  ok(await page.locator("#esCountSave").isVisible(), "contagem inicial exige a quantidade de cada sabor");
  await page.fill("#esCount2", "36");
  await page.click("#esCountSave");
  ok((await page.locator("#esSaldo").textContent()).trim() === "240" && await page.locator("#esSemInicio").count() === 0, "entrada de 240 latas define início e saldo");
  ok((await page.locator("#esTbl").textContent()).includes("Guaraná: 120 latas · Cola: 84 latas · Açaí: 36 latas"), "estoque inicial guarda a contagem por sabor na nota");
  await page.evaluate(async () => { const v = await import("/js/vendas.js"); const d = new Date().toISOString().slice(0, 10);
    v.addEntry("bamba", { account_id: "x", name: "Cliente Exemplo", kind: "venda", date: d, latas: 36, valor: 192.24, valor_fonte: "informado" });
    v.addEntry("bamba", { account_id: "x", name: "Cliente Exemplo", kind: "bonificacao", date: d, latas: 6 });
    v.addEntry("bamba", { account_id: "y", name: "Cliente Omie", kind: "venda", periodo: "1/07 a 15/12", latas: 500, valor: 2000, fonte: "Omie" });
    v.addEntry("bamba", { account_id: "z", name: "Cliente Omie 2", kind: "venda", date: d, latas: 100, valor: 400, fonte: "Omie (carga)" }); });
  await go("contas"); await go("estoque");
    ok((await page.locator("#esSaldo").textContent()).trim() === "198", "venda (36) e bonificação (6) baixam o saldo; carga do Omie não baixa");
  ok((await page.locator("#esVend").textContent()).trim() === "36" && /6 bonificadas/.test(await page.locator("#esBon").locator("xpath=..").textContent()), "saídas por venda e bonificação aparecem separadas");
  await page.fill("#esMin", "200"); await page.locator("#esMin").dispatchEvent("change"); await page.waitForTimeout(250);
  ok(await page.locator("#esBaixo").count() === 1, "aviso de estoque baixo abaixo do mínimo");
  await page.click("#esNew"); await page.waitForTimeout(100);
  await page.selectOption("#mvTipo", "amostra"); await page.fill("#mvQtd", "12"); await page.click("#mvSave"); await page.waitForTimeout(250);
  ok((await page.locator("#esSaldo").textContent()).trim() === "186", "amostra de degustação baixa o saldo");
  ok(await page.evaluate(async () => (await import("/js/permissoes.js")).viewArea("estoque")) === "estoque", "Estoque segue a permissão da área estoque");
  ok(await page.evaluate(async () => { const m = await import("/js/kvsync.js"); return m.isSyncKey("m14_estoque_bamba") && m.isSyncKey("m14_fin_cfg_bamba"); }), "estoque e custo entram na sincronização com o banco");
  // outro nicho sem catálogo/rota não tem estoque
  await page.goto(BASE + "?nicho=advocacia"); await page.waitForTimeout(600);
  ok(await page.locator('.nav[data-view="estoque"]:not(.hidden)').count() === 0, "nicho sem produtos não mostra Estoque");
  await page.goto(BASE + "?nicho=bamba"); await page.waitForTimeout(600);
  // Financeiro: margem e DRE
  await page.evaluate(async () => { const s = await import("/js/store.js"); const d = new Date().toISOString().slice(0, 10);
    s.putItem("finEntries", { kind: "receita", status: "pago", paid_at: d, due_date: d, amount: 1000, description: "Receita exemplo" });
    const cat = s.items("finCategories").find(c => /imposto/i.test(c.name)) || s.putItem("finCategories", { kind: "despesa", name: "Impostos" });
    s.putItem("finEntries", { kind: "despesa", status: "pago", paid_at: d, due_date: d, amount: 100, category_id: cat.id, description: "Imposto exemplo" }); });
  await go("financeiro"); await page.click('[data-ft="margem"]'); await page.waitForTimeout(300);
  ok(await page.locator("#mgDreMes").count() === 1 && await page.locator("#mgDreAno").count() === 1, "aba Margem e DRE com mês a mês e ano a ano");
  ok(/R\$\s*1\.000,00/.test(await page.locator('#mgDreMes tr[data-r="rec"]').textContent()) && /R\$\s*900,00/.test(await page.locator('#mgDreMes tr[data-r="liq"]').textContent()), "DRE: receita bruta 1.000, impostos 100, líquida 900");
  const semCusto = await page.locator('#mgTbl tr[data-m="margem"]').textContent();
  ok(/–/.test(semCusto) && await page.locator("#mgCusto").inputValue() === "", "sem custo por lata a margem fica em branco (não inventa)");
  ok(/Desconto dado/.test(await page.locator("#mgTbl").textContent()), "mostra o efeito do desconto sobre a tabela");
  await page.fill("#mgCusto", "3"); await page.locator("#mgCusto").dispatchEvent("change"); await page.waitForTimeout(300);
  const comCusto = clean(await page.locator('#mgTbl tr[data-m="margem"]').textContent());
  // receita 192,24 + 400 (carga Omie datada) = 592,24; custo 136 latas × 3 = 408; bonificação 6 × 3 = 18 => 166,24
  ok(/R\$\s*166,24/.test(comCusto), "com custo R$ 3,00: margem = 592,24 − 408 − 18 = 166,24 (" + comCusto + ")");
  ok(/R\$\s*134,00/.test(await page.locator('#mgTbl tr[data-m="desc"]').textContent()), "desconto = tabela (136 × 5,34 = 726,24) − praticado (592,24) = 134,00");
  // listas prontas
  await page.evaluate(() => { localStorage.setItem("m14_import_vendas_omie", JSON.stringify({ text: "CLIENTE EXEMPLO, 10 latas" })); });
  await go("contas"); await page.waitForTimeout(300);
  ok(await page.locator("#seedNotice").count() === 1 && /Omie/.test(await page.locator("#seedNotice").textContent()), "Carteira avisa que há lista pronta para importar");
  await page.click("#seedGo"); await page.waitForTimeout(300);
  ok(/CLIENTE EXEMPLO/.test(await page.locator("#scTxt").inputValue()), "o aviso abre a importação já com a lista");
  ok(errors.length === 0, "sem erros no console" + (errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
function clean(s) { return String(s || "").replace(/\s+/g, " ").trim(); }
