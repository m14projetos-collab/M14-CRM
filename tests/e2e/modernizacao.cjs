// Teste de navegador da modernização (etapa 1): tema claro/escuro/sistema, menu recolhível,
// Início com período e indicadores clicáveis, Carteira por abas com busca por telefone normalizado.
// Modo local (sem banco). Rode: node tests/e2e/modernizacao.cjs   (SHOTS=pasta para salvar as prévias)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const PORT = 8809, BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = process.env.SHOTS || require("os").tmpdir() + "/m14-previas-modernizacao/"; require("fs").mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const day = d => { const x = new Date(); x.setDate(x.getDate() + d); return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0"); };
const ts = d => new Date(day(d) + "T12:00:00").toISOString();

(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: "dark" });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br/, r => r.abort());
  await ctx.addInitScript(() => { window.open = () => ({ opener: 1 }); try { sessionStorage.setItem("m14_gate_skip", "1"); } catch (e) {} });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push("pageerror: " + e.message));
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge/.test(m.text())) errors.push("console: " + m.text()); });
  const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.M14.state)));
  const go = async v => { await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(150); };
  const closeModals = async () => { for (let i = 0; i < 3; i++) { if (!(await page.locator(".modal-bg").count())) break; await page.keyboard.press("Escape"); await page.waitForTimeout(80); } };
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);

  const mk = (id, name, extra) => Object.assign({ id, niche: "bamba", name, segment: "Café / cafeteria", city: "Rio de Janeiro", uf: "RJ", stage: 1, qty: 0, unit_value: 0, custom: { bairro: "Ipanema" }, created_at: ts(-40), updated_at: ts(-1) }, extra || {});
  const accounts = [
    mk("a1", "Café Ativo Ipanema", { stage: 6, qty: 120, unit_value: 6, won_at: ts(-3), contact_name: "Ana Souza", phone: "(21) 98888-1234", custom: { bairro: "Ipanema", pedidos: 3, ultimo_pedido: day(-5) } }),
    mk("a2", "Padaria Recompra Leblon", { stage: 6, qty: 60, unit_value: 6, won_at: ts(-60), phone: "+55 21 97777-0000", custom: { bairro: "Leblon", pedidos: 2, ultimo_pedido: day(-30) } }),
    mk("a3", "Empório Inativo Botafogo", { stage: 5, won_at: ts(-90), email: "compras@emporio.example", custom: { bairro: "Botafogo", pedidos: 1, ultimo_pedido: day(-60) } }),
    mk("a4", "Bar Prospect Copacabana", { stage: 3, qty: 48, unit_value: 6, created_at: ts(0), custom: { bairro: "Copacabana" } }),
    mk("a5", "Quiosque Perdido Leme", { stage: 0, lost_at: ts(-120), lost_reason: "Sem espaço na geladeira", custom: { bairro: "Leme" } }),
    mk("a6", "Academia Nova Gávea", { stage: 1, created_at: ts(0), custom: { bairro: "Gávea" } })
  ];
  const activities = [
    { id: "t1", account_id: "a4", niche: "bamba", kind: "task", title: "Retorno da degustação", due_date: day(-2), channel: "WhatsApp", created_at: ts(-4) },
    { id: "o1", account_id: "a1", niche: "bamba", kind: "meeting", channel: "Pedido", title: "Pedido: 48 latas", done_at: ts(-5), created_at: ts(-5) },
    { id: "on-note", account_id: "a1", niche: "bamba", kind: "note", title: "Pedido On Trade criado", created_at: ts(0) }
  ];
  const order = (id, status, tipo, created_at = ts(0)) => ({ id, account_id: "a1", status, on_trade: { tipo }, created_at });
  const orders = [order("ab1234-sale", "aberto", "venda"), order("000001-cancel", "cancelado", "venda"), order("000002-bonus", "aberto", "bonificacao"), order("000003-old", "pago", "venda", "2026-05-01T01:30:00Z")];
  await page.goto(BASE);
  await page.evaluate(({ accounts, activities, orders }) => { localStorage.setItem("m14_crm_v1", JSON.stringify({ activeNiche: "bamba", profile: { name: "Michel Alessandro", company: "Bamba", phone: "" }, accounts, activities, orders })); }, { accounts, activities, orders });
  await page.reload(); await page.waitForTimeout(300);

  // 1. tema: sistema (escuro emulado) → claro → escuro; preferência persistida
  ok(await theme() === "dark", "sem preferência salva, segue o sistema (escuro)");
  ok((await page.evaluate(() => document.documentElement.dataset.themePref)) === "system", "preferência inicial = sistema");
  await page.screenshot({ path: SHOTS + "01_inicio_escuro.png" });
  await page.click("#btnTheme");
  ok(await page.locator("#themeMenu").isVisible(), "seletor de tema abre com 3 opções");
  ok((await page.locator('#themeMenu [aria-checked="true"]').getAttribute("data-theme-pref")) === "system", "opção Sistema marcada");
  await page.keyboard.press("ArrowDown"); await page.keyboard.press("Escape");
  ok(await page.locator("#themeMenu").isHidden(), "Esc fecha o seletor de tema");
  await page.click("#btnTheme"); await page.click('#themeMenu [data-theme-pref="light"]'); await page.waitForTimeout(100);
  ok(await theme() === "light" && (await page.evaluate(() => localStorage.getItem("m14_crm_theme"))) === "light", "Claro aplicado e salvo");
  await page.reload(); await page.waitForTimeout(250);
  ok(await theme() === "light", "tema claro mantido depois de recarregar");
  ok((await page.evaluate(() => document.documentElement.onclick)) === null, "seletor não registra clique no documento inteiro");

  // 2. menu: grupos e recolher
  const groups = await page.$$eval(".side .nav-title", ts => ts.filter(t => t.offsetParent).map(t => t.textContent));
  ok(["Comercial", "Campo", "Receita", "Operação", "Inteligência"].every(g => groups.includes(g)), "menu agrupado: " + groups.join(", "));
  ok((await page.textContent('.nav[data-view="hoje"]')).includes("Início") && (await page.textContent('.nav[data-view="contas"]')).includes("Carteira"), "Início e Carteira no menu");
  await page.click("#btnCollapse"); await page.waitForTimeout(250);
  const w = await page.evaluate(() => document.getElementById("side").getBoundingClientRect().width);
  ok(w < 90, "menu recolhido mostra só ícones (" + Math.round(w) + " px)");
  ok((await page.getAttribute('.nav[data-view="pipeline"]', "title")) === "Pipeline", "item recolhido tem dica com o nome");
  await page.screenshot({ path: SHOTS + "02_menu_recolhido.png" });
  await page.reload(); await page.waitForTimeout(250);
  ok(await page.evaluate(() => document.documentElement.classList.contains("side-collapsed")), "menu recolhido continua depois de recarregar");
  await page.keyboard.press("["); await page.waitForTimeout(250);
  ok(!(await page.evaluate(() => document.documentElement.classList.contains("side-collapsed"))), "tecla [ expande o menu");

  // 3. Início: indicadores e período
  await go("hoje");
  ok(await page.locator(".kpi").count() >= 10, "Início mostra os indicadores comerciais");
  const kpi = async id => (await page.locator(`.kpi[data-kpi="${id}"]`).first().textContent()).replace(/\s+/g, " ");
  ok((await kpi("won")).includes("720"), "vendas fechadas no mês = valor estimado do cliente ganho (120 × R$ 6)");
  const ordersCard = page.locator('.kpi[data-kpi="orders"]:not(.lead)');
  ok((await ordersCard.locator(".v").textContent()).trim() === "2", "pedidos no mês incluem ficha e Rota, sem cancelamento, bonificação exclusiva ou nota duplicada");
  const routeCounts = await page.evaluate(async () => {
    const { routeStats, routeHistory } = await import("/js/route.js");
    const n = window.M14.ctx.niche();
    return [routeStats(n).ordersMonth, routeHistory(n, 30, "Pedido").map(x => x.title)];
  });
  ok(routeCounts[0] === 2 && routeCounts[1].includes("Pedido #AB1234"), "Rota contabiliza e lista os pedidos comerciais da ficha");
  ok((await page.textContent(".goal-of")).includes("2 de 15"), "meta mensal usa a mesma contagem");
  await ordersCard.click();
  const orderDetails = await page.textContent(".modal");
  ok(orderDetails.includes("#AB1234") && orderDetails.includes("Pedido: 48 latas") && !orderDetails.includes("#000002"), "detalhe do indicador mostra as linhas que entraram na meta");
  await closeModals();
  const dateCheck = await page.evaluate(async () => {
    const { bambaCommercialOrders, bambaOrdersInRange } = await import("/js/products.js");
    const rows = bambaCommercialOrders();
    return [bambaOrdersInRange(rows, [new Date(2026, 3, 30), new Date(2026, 4, 1)]).some(o => o.title === "Pedido #000003"),
      bambaOrdersInRange(rows, [new Date(2026, 4, 1), new Date(2026, 4, 2)]).some(o => o.title === "Pedido #000003")];
  });
  ok(dateCheck[0] && !dateCheck[1], "pedido logo após meia-noite UTC pertence ao dia anterior em São Paulo");
  await page.click("#homeEditGoals");
  await page.fill("#g_pedidos", "12");
  await page.getByRole("button", { name: "Salvar metas" }).click();
  ok((await page.textContent(".goal-of")).includes("2 de 12") && await page.locator("#homeEditGoals").isVisible(), "meta editada e atualizada sem sair do Início");
  await page.reload();
  ok((await page.textContent(".goal-of")).includes("2 de 12"), "meta editada continua salva após recarregar");
  await page.click("#homeEditGoals");
  const currentMonth = await page.inputValue("#gMonth");
  const [year, month] = currentMonth.split("-").map(Number);
  const nextMonth = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
  await page.fill("#gMonth", nextMonth);
  await page.fill("#g_pedidos", "24");
  await page.getByRole("button", { name: "Salvar metas" }).click();
  ok((await page.textContent(".goal-of")).includes("2 de 12"), "editar a meta do próximo mês preserva a meta atual");
  await page.click("#homeEditGoals");
  await page.fill("#gMonth", nextMonth);
  ok(await page.inputValue("#g_pedidos") === "24", "meta do próximo mês fica disponível ao selecionar o mês");
  await closeModals();
  ok((await kpi("late")).includes("1"), "follow-ups vencidos = 1");
  ok((await kpi("newLeads")).includes("2"), "novos leads no mês = 2");
  ok((await kpi("reorder")).includes("2"), "recompra vencida = 2 (último pedido acima de 21 dias)");
  ok((await page.textContent("#view")).includes("Meta do mês"), "meta mensal aparece no período Mês");
  ok((await page.textContent("#view")).includes("Briefing do dia"), "briefing do dia mantido");
  await page.click('.kpi[data-kpi="late"]'); await page.waitForTimeout(100);
  ok((await page.textContent(".modal")).includes("Bar Prospect Copacabana"), "clique no indicador abre os registros relacionados");
  await closeModals();
  await page.click('[data-period="hoje"]'); await page.waitForTimeout(100);
  ok((await kpi("won")).includes("Nenhum fechamento") || (await kpi("won")).includes("0"), "período Hoje: nenhum fechamento");
  ok((await page.textContent("#view")).includes("Escolha Mês"), "fora do Mês a meta pede o período mensal");
  await page.click('[data-period="custom"]'); await page.waitForTimeout(100);
  ok(await page.locator("#pFrom").count() === 1, "período personalizado mostra as datas");
  await page.fill("#pFrom", day(-10)); await page.fill("#pTo", day(0)); await page.locator("#pTo").dispatchEvent("change"); await page.waitForTimeout(100);
  ok((await kpi("won")).includes("720"), "período personalizado de 10 dias inclui o ganho de 3 dias atrás");
  ok((await page.textContent(".formula summary")) === "Como cada indicador é calculado", "fórmulas visíveis na tela");
  await page.click('[data-period="mes"]'); await page.waitForTimeout(100);
  await page.screenshot({ path: SHOTS + "03_inicio_claro.png", fullPage: true });

  // 4. Carteira: abas e busca
  await go("contas");
  const tabN = async k => Number((await page.textContent(`#tab-${k} .n`)).trim());
  ok(await tabN("todos") === 6, "aba Todos = 6");
  ok(await tabN("ativos") === 2, "aba Ativos = 2 (pedido nos últimos 42 dias)");
  ok(await tabN("prospects") === 2, "aba Prospects = 2");
  ok(await tabN("inativos") === 2, "aba Inativos = 2 (sem compra há 60 dias + perdido)");
  ok(await tabN("reativacao") === 3, "aba Reativação = 3 (recompra vencida, inativo, perdido há 120 dias)");
  await page.click("#tab-reativacao"); await page.waitForTimeout(100);
  ok((await page.textContent("tbody")).includes("recompra vencida"), "Reativação explica o motivo");
  await page.keyboard.press("ArrowRight"); await page.waitForTimeout(100);
  ok((await page.getAttribute("#tab-todos", "aria-selected")) === "true", "setas do teclado trocam de aba");
  await page.fill("#fQ", "21988881234"); await page.waitForTimeout(400);
  ok(await page.locator("tbody tr").count() === 1 && (await page.textContent("tbody")).includes("Café Ativo"), "busca por telefone sem máscara acha (21) 98888-1234");
  await page.fill("#fQ", "+55 (21) 97777-0000"); await page.waitForTimeout(400);
  ok((await page.textContent("tbody")).includes("Padaria Recompra"), "busca com +55 e máscara acha o mesmo telefone");
  await page.fill("#fQ", "compras@emporio"); await page.waitForTimeout(400);
  ok((await page.textContent("tbody")).includes("Empório"), "busca por e-mail");
  await page.fill("#fQ", "copacabana"); await page.waitForTimeout(400);
  ok((await page.textContent("tbody")).includes("Bar Prospect"), "busca por bairro/região");
  await page.fill("#fQ", "ana souza"); await page.waitForTimeout(400);
  ok((await page.textContent("tbody")).includes("Café Ativo"), "busca por contato");
  await page.click("#fClear"); await page.waitForTimeout(100);
  await page.selectOption("#fReg", "Leblon"); await page.waitForTimeout(100);
  ok(await page.locator("tbody tr").count() === 1, "filtro por região");
  await page.click("#fClear"); await page.waitForTimeout(100);

  // registrar contato e agendar retorno
  await page.click('[data-log="a6"]'); await page.waitForTimeout(120);
  await page.selectOption("#lcCh", "call"); await page.fill("#lcTx", "Falei com o gerente, pediu visita sexta");
  await page.click("#lcOk"); await page.waitForTimeout(100);
  let st = await S();
  ok(st.activities.some(x => x.account_id === "a6" && x.kind === "call" && x.notes.includes("gerente")), "registrar contato grava na ficha");
  ok(st.activities.some(x => x.account_id === "a6" && x.kind === "task" && x.title === "Próximo contato"), "registrar contato agenda o próximo");
  ok(st.accounts.find(a => a.id === "a6").stage === 1, "registrar contato não muda a fase");
  await page.click('[data-ret="a5"]'); await page.waitForTimeout(120);
  await page.fill("#rtTitle", "Reativação com degustação"); await page.fill("#rtDate", day(7)); await page.click("#rtOk"); await page.waitForTimeout(100);
  st = await S();
  ok(st.activities.some(x => x.account_id === "a5" && x.kind === "task" && x.title === "Reativação com degustação" && x.due_date === day(7)), "agendar retorno cria tarefa com data");
  // prazos ajustáveis
  await page.click("#btnCartCfg"); await page.waitForTimeout(120);
  await page.fill("#cc_inativoDias", "20"); await page.click("#ccOk"); await page.waitForTimeout(100);
  ok(await tabN("ativos") === 1, "prazo de inatividade ajustável (20 dias → 1 ativo)");
  await page.evaluate(() => localStorage.removeItem("m14_carteira_cfg")); await go("hoje"); await go("contas");
  await page.screenshot({ path: SHOTS + "04_carteira.png" });

  // 5. outros nichos continuam funcionando (Carteira genérica)
  await page.evaluate(() => { const s = window.M14.state; s.activeNiche = "restaurantes"; window.M14.render(); });
  await go("contas");
  ok(await page.locator(".tabsbar").count() === 1 && (await page.textContent("#view h1")) === "Carteira", "Carteira funciona em nicho sem rota");
  ok(await page.locator('.nav[data-view="rota"]').isHidden() && await page.locator(".nav-campo").isHidden(), "grupo Campo some em nicho sem rota");
  await page.evaluate(() => { const s = window.M14.state; s.activeNiche = "bamba"; window.M14.render(); });

  // 6. escuro, tablet e celular
  await page.click("#btnTheme"); await page.click('#themeMenu [data-theme-pref="dark"]'); await page.waitForTimeout(120);
  await go("contas"); await page.screenshot({ path: SHOTS + "05_carteira_escura.png" });
  const contrast = await page.evaluate(() => { const c = s => getComputedStyle(document.querySelector(s)); const lum = rgb => { const v = rgb.match(/\d+/g).slice(0, 3).map(Number).map(x => { x /= 255; return x <= .03928 ? x / 12.92 : Math.pow((x + .055) / 1.055, 2.4); }); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
    const a = lum(c("#view h1").color), b = lum(getComputedStyle(document.body).backgroundColor); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05); });
  ok(contrast >= 7, "tema escuro: título legível (" + contrast.toFixed(1) + ":1)");
  await page.setViewportSize({ width: 820, height: 1180 }); await go("hoje"); await page.waitForTimeout(150);
  ok(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), "tablet: Início sem rolagem lateral");
  await page.screenshot({ path: SHOTS + "06_tablet_inicio.png" });
  await page.setViewportSize({ width: 390, height: 844 }); await go("contas"); await page.waitForTimeout(150);
  ok(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), "celular: Carteira sem rolagem lateral da página");
  await page.screenshot({ path: SHOTS + "07_celular_carteira.png" });
  await go("hoje"); await page.screenshot({ path: SHOTS + "08_celular_inicio.png", fullPage: true });
  ok(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), "celular: Início sem rolagem lateral");
  ok(await page.evaluate(() => document.querySelector("#view").getBoundingClientRect().width >= window.innerWidth - 1), "celular: Início usa a largura da tela, sem coluna fantasma");
  await page.click("#btnMenu"); await page.waitForTimeout(250);
  ok(await page.locator("#side").evaluate(e => e.classList.contains("open")), "celular: menu abre pelo botão");
  await page.screenshot({ path: SHOTS + "09_celular_menu.png" });

  ok(!errors.length, "sem erros no console: " + errors.join(" | "));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
