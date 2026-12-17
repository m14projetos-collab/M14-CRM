// Teste de navegador da etapa 4: Relatórios em 5 abas com período, região, segmento e filtro por clique no gráfico;
// exportação CSV/XLSX/PDF igual à tela, seleção de campos, perfil externo sem telefone/e-mail/custo/margem,
// proteção contra fórmula em planilha e resumo copiado. Modo local. Rode: node tests/e2e/relatorios.cjs
const { chromium } = require("playwright");
const { spawn, execFileSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
const PORT = 8812, BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = process.env.SHOTS || os.tmpdir() + "/m14-previas-relatorios/"; fs.mkdirSync(SHOTS, { recursive: true });
const DL = fs.mkdtempSync(path.join(os.tmpdir(), "m14-dl-"));
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
// O app usa o dia de São Paulo no nicho Bamba; as fixtures precisam do mesmo "hoje" (senão falha entre 00h e 03h UTC).
const day = d => { const x = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo" })); x.setDate(x.getDate() + d); return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0"); };
const ts = d => new Date(day(d) + "T12:00:00").toISOString();

(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", path.resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true, permissions: ["clipboard-read", "clipboard-write"] });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br/, r => r.abort());
  await ctx.addInitScript(() => { window.__opened = []; window.open = u => { window.__opened.push(String(u)); return { opener: 1 }; }; window.__prints = 0; window.print = () => { window.__prints++; }; try { sessionStorage.setItem("m14_gate_skip", "1"); } catch (e) {} });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push("pageerror: " + e.message));
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge/.test(m.text())) errors.push("console: " + m.text()); });
  const go = async v => { await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(150); };
  const tab = async k => { await page.click(`[data-rt="${k}"]`); await page.waitForTimeout(150); };
  const rowsN = async () => page.locator("#repTable tbody tr").count();
  const save = async (btn, name) => { const [d] = await Promise.all([page.waitForEvent("download"), page.click(btn)]); const p = path.join(DL, name); await d.saveAs(p); return p; };

  const mk = (id, name, extra) => Object.assign({ id, niche: "bamba", name, segment: "Bar", city: "Rio de Janeiro", uf: "RJ", stage: 1, qty: 48, unit_value: 6, custom: { bairro: "Ipanema" }, created_at: ts(-1), updated_at: ts(-1) }, extra || {});
  const accounts = [
    mk("r1", "=HYPERLINK(\"http://x\")", { phone: "(21) 99999-0001", contact_name: "Ana", email: "ana@exemplo.com" }),
    mk("r2", "Café Leblon", { segment: "Café / cafeteria", custom: { bairro: "Leblon" }, stage: 2, phone: "(21) 99999-0002" }),
    mk("r3", "Padaria Ipanema", { segment: "Padaria", stage: 3 }),
    mk("r4", "Empório Cliente", { stage: 5, created_at: ts(-80), custom: { bairro: "Ipanema", pedidos: 2, ultimo_pedido: day(-2) }, phone: "(21) 99999-0004", email: "compras@emporio.example" }),
    mk("r5", "Bar Perdido", { stage: 0, lost_at: ts(-2), lost_reason: "Preço", created_at: ts(-60) })
  ];
  const activities = [
    { id: "p1", account_id: "r4", niche: "bamba", kind: "meeting", channel: "Pedido", title: "Pedido: 48 latas", done_at: ts(-2), created_at: ts(-2) },
    { id: "v1", account_id: "r2", niche: "bamba", kind: "meeting", channel: "Visita", title: "Visita", done_at: ts(-1), created_at: ts(-1) }
  ];
  const products = [{ id: "pp1", niche: "bamba", name: "Bamba Guaraná lata 269 ml", kind: "produto", price: 6, cost: 4.5, active: true, created_at: ts(-5), updated_at: ts(-5) }];
  await page.goto(BASE);
  await page.evaluate(d => { localStorage.setItem("m14_crm_v1", JSON.stringify(Object.assign({ activeNiche: "bamba", profile: { name: "Michel", company: "Bamba", phone: "" } }, d))); }, { accounts, activities, products });
  await page.evaluate(() => {
    sessionStorage.setItem("m14_period", JSON.stringify({ kind: "mes" }));
    localStorage.setItem("m14_fin_cfg_bamba", JSON.stringify({ custoLata: "4,50" }));
  });
  await page.reload(); await page.waitForTimeout(300);
  await go("relatorios");

  // 1. abas
  ok((await page.locator("[data-rt]").count()) === 5, "5 abas: Visão geral, Prospecção, Clientes, Vendas, Pipeline");
  ok((await page.locator(".goals").count()) === 1, "Visão geral mantém as metas do mês");
  ok((await page.textContent("#view")).includes("Por bairro"), "Visão geral mostra distribuição por bairro");
  ok((await rowsN()) === 7, "funil com 6 fases + perdido");
  await page.screenshot({ path: SHOTS + "01_visao_geral.png" });

  // 2. Prospecção: período, filtros, clique no gráfico
  await tab("prospeccao");
  const nProsp = await rowsN();
  ok(nProsp === 3, "Prospecção: 3 leads criados no mês (os antigos ficam de fora)");
  await page.selectOption("#repSeg", "Padaria"); await page.waitForTimeout(150);
  ok((await rowsN()) === 1, "filtro de segmento");
  await page.click("#repClear"); await page.waitForTimeout(150);
  await page.click('[data-dk="regiao"][data-dv="Leblon"]'); await page.waitForTimeout(150);
  ok((await rowsN()) === 1 && (await page.textContent("#repTable")).includes("Café Leblon"), "clicar na barra Leblon filtra a tabela");
  ok((await page.textContent("#repCount")) === "1", "contador acompanha o filtro do gráfico");
  ok((await page.locator(".kpi .v").first().textContent()) === "1", "indicadores acompanham o filtro do gráfico");
  await page.click("#repDrillX"); await page.waitForTimeout(150);
  ok((await rowsN()) === nProsp, "tirar o filtro do gráfico volta tudo");
  await page.click('[data-period="hoje"]'); await page.waitForTimeout(150);
  ok((await page.locator(".empty").count()) === 1, "período Hoje sem cadastros mostra vazio");
  await page.click('[data-period="mes"]'); await page.waitForTimeout(150);
  await page.screenshot({ path: SHOTS + "02_prospeccao.png" });

  // 3. exportar igual à tela + proteção de fórmula
  await page.click("#repExport"); await page.waitForTimeout(150);
  ok((await page.textContent("#exCount")) === String(nProsp), "prévia da exportação tem o mesmo número de registros da tela");
  const csv = fs.readFileSync(await save("#exCsv", "p.csv"), "utf8");
  const lines = csv.replace(/^﻿/, "").trim().split(/\r\n/);
  ok(lines.length === nProsp + 1, "CSV com cabeçalho + " + nProsp + " linhas");
  ok(csv.includes("'=HYPERLINK"), "CSV: nome que começa com = vira texto (apóstrofo)");
  ok(csv.includes("99999-0001"), "uso interno leva o telefone");
  const xp = await save("#exXlsx", "p.xlsx");
  const sheet = execFileSync("python3", ["-I", "-c", "import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);print(z.testzip());print(z.read('xl/worksheets/sheet1.xml').decode())", xp]).toString();
  ok(sheet.startsWith("None"), "XLSX é um zip válido");
  ok(sheet.includes("'=HYPERLINK") && !sheet.includes("<f>"), "XLSX: texto protegido e sem fórmulas");
  ok((sheet.match(/<row /g) || []).length === nProsp + 1, "XLSX com as mesmas linhas da tela");
  // perfil externo
  await page.click('[data-pf="externo"]'); await page.waitForTimeout(100);
  ok(await page.locator('[data-col="telefone"]').isDisabled() && !(await page.locator('[data-col="telefone"]').isChecked()), "perfil externo: telefone desmarcado e bloqueado");
  ok(!(await page.textContent("#exPrev")).includes("Telefone") && !(await page.textContent("#exPrev")).includes("99999"), "prévia externa sem telefone");
  await page.uncheck('[data-col="origem"]'); await page.waitForTimeout(80);
  const csvE = fs.readFileSync(await save("#exCsv", "pe.csv"), "utf8");
  ok(!csvE.includes("99999") && !csvE.includes("Telefone") && !csvE.includes("Ana") && !csvE.includes("Origem"), "CSV externo sem telefone, contato e campo desmarcado");
  await page.click("#exCopy"); await page.waitForTimeout(100);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  ok(clip.includes("Relatório Prospecção") && clip.includes("Novos leads: 3") && !clip.includes("99999"), "resumo copiado com totais e sem dados pessoais");
  await page.click("#exPdf"); await page.waitForTimeout(100);
  ok((await page.evaluate(() => window.__prints)) === 1 && !(await page.textContent("#printDoc")).includes("99999") && (await page.textContent("#printDoc")).includes("versão para terceiros"), "PDF externo sem telefone e identificado");
  await page.click("#exWa"); await page.waitForTimeout(80);
  ok((await page.evaluate(() => window.__opened.pop())).startsWith("https://wa.me/?text="), "WhatsApp abre só com clique, com o resumo");
  await page.screenshot({ path: SHOTS + "03_exportar_externo.png" });
  await page.click('[data-pf="interno"]'); await page.click('[data-col="origem"]'); await page.keyboard.press("Escape"); await page.waitForTimeout(100);

  // 4. Clientes, Vendas (custo/margem internos), Pipeline
  await tab("clientes");
  ok((await rowsN()) === 1 && (await page.textContent("#repTable")).includes("Empório Cliente"), "Clientes: só quem já comprou");
  await tab("vendas");
  ok((await rowsN()) === 1 && (await page.textContent("#repTable")).includes("288"), "Vendas: pedido de 48 latas × R$ 6 = R$ 288");
  ok((await page.textContent("#repTable")).includes("25%"), "margem interna (6 − 4,50) ÷ 6 = 25% visível no uso interno");
  ok((await page.textContent("#view")).includes("Motivos de perda no período"), "Vendas mostra motivos de perda");
  await page.click("#repExport"); await page.click('[data-pf="externo"]'); await page.waitForTimeout(80);
  const csvV = fs.readFileSync(await save("#exCsv", "v.csv"), "utf8");
  ok(!csvV.includes("Custo interno") && !csvV.includes("Margem interna") && csvV.includes("288"), "exportação externa de Vendas sem custo e margem internos");
  await page.keyboard.press("Escape"); await page.waitForTimeout(80);
  await page.screenshot({ path: SHOTS + "04_vendas.png" });
  await tab("pipeline");
  ok((await rowsN()) === 3, "Pipeline: 3 oportunidades em aberto");
  await page.focus("#rtab-pipeline"); await page.keyboard.press("ArrowRight"); await page.waitForTimeout(150);
  ok(await page.evaluate(() => document.activeElement && document.activeElement.id === "rtab-visao"), "setas do teclado trocam de aba");
  await page.evaluate(async () => {
    const { putItem } = await import("/js/store.js");
    putItem("orders", { account_id: "r2", status: "aberto", on_trade: { tipo: "misto" },
      items: [{ qty: 6, unit_price: 5.34 }, { qty: 6, unit_price: 0 }] });
    window.M14.render();
  });
  const countKpi = () => page.locator(".rep-kpis .kpi").filter({ hasText: "Pedidos no período" }).locator(".v").innerText();
  await page.selectOption("#repReg", "Leblon");
  ok((await countKpi()).trim() === "1", "Visão geral: bairro inclui apenas o pedido On Trade daquele bairro");
  await tab("vendas");
  ok((await rowsN()) === 1 && (await page.textContent("#repTable")).includes("32,04"), "Vendas: pedido On Trade usa o preço dos itens e respeita o filtro");
  ok((await page.locator(".rep-kpis .kpi").filter({ hasText: "Latas" }).locator(".v").innerText()).trim() === "6", "Vendas: bonificação não entra nas latas comerciais");
  await page.selectOption("#repReg", "");

  // 5. celular
  await page.setViewportSize({ width: 390, height: 844 }); await tab("vendas");
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "celular: relatórios sem rolagem lateral da página");
  await page.screenshot({ path: SHOTS + "05_celular.png", fullPage: true });

  ok(!errors.length, "sem erros no console: " + errors.join(" | "));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
