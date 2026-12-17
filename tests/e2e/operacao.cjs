// Teste de navegador das telas de operação: agenda + link público, produtos/pedidos, financeiro/fiscal, alunos.
// Modo local (sem banco). Rode: node tests/e2e/operacao.cjs   (SHOTS=pasta para salvar as prévias)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const PORT = 8803, BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = process.env.SHOTS || require("os").tmpdir() + "/m14-previas-operacao/"; require("fs").mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br/, r => r.abort());
  await ctx.addInitScript(() => { window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return { opener: 1 }; }; });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push("pageerror: " + e.message + " @ " + (e.stack || "").split("\n").slice(1, 3).join(" | ")));
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge|blob:x/.test(m.text())) errors.push("console: " + m.text()); });
  const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.M14.state)));
  const go = async v => { await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(150); };
  const closeModals = async () => { for (let i = 0; i < 3; i++) { if (!(await page.locator(".modal-bg").count())) break; await page.keyboard.press("Escape"); await page.waitForTimeout(80); } };

  await page.goto(BASE);
  await page.evaluate(() => { localStorage.setItem("m14_crm_v1", JSON.stringify({ activeNiche: "reparos", profile: { name: "Michel", company: "Redilar", phone: "21 99999-0000" },
    accounts: [{ id: "acc-1", niche: "reparos", name: "Carla Mendes", phone: "(21) 98888-1111", stage: 6, custom: {} }], activities: [] })); });
  await page.reload(); await page.waitForTimeout(300);

  // 0. telas novas renderizam; Alunos só no nicho Escola
  for (const v of ["atendimentos", "produtos", "financeiro"]) { await go(v); ok(await page.locator("#view .page-head h1").count() === 1, "tela " + v + " renderiza"); }
  ok(await page.locator('.nav[data-view="alunos"]').isHidden(), "menu Alunos escondido fora do nicho Escola");
  ok(await page.locator('.nav[data-view="atendimentos"] use').getAttribute("href") === "#i-clock", "menu usa ícone de linha (sem emoji)");

  // 1. agenda: serviços do nicho, horários e link
  await go("atendimentos");
  ok((await page.textContent("#view")).includes("Para começar"), "agenda vazia orienta o primeiro passo");
  await page.click("#agSvc"); await page.click("#svSeed"); await page.waitForTimeout(100);
  const nSvc = (await S()).services.length;
  ok(nSvc >= 3 && (await S()).services.every(s => s.price === null && s.bookable), "serviços do nicho carregados sem preço (" + nSvc + ")");
  await page.locator("[data-se]").first().click();
  await page.fill("#sfPrice", "150"); await page.fill("#sfDur", "60"); await page.click("#sfOk"); await page.waitForTimeout(80);
  ok((await S()).services.some(s => s.price === 150), "preço do serviço editado");
  await closeModals();
  await page.click("#agHours");
  for (const wd of [1, 2, 3, 4, 5, 6, 0]) await page.check(`[data-on="${wd}"]`);
  await page.fill('[data-s2="1"]', "13:00"); await page.fill('[data-e2="1"]', "17:00");
  await page.selectOption("#hrSlot", "60"); await page.click("#hrOk"); await page.waitForTimeout(80);
  ok((await S()).availability.length === 8, "horários salvos (7 dias + tarde de segunda)");
  await page.click("#agLink"); await page.fill("#lkNotice", "0"); await page.click("#lkOk"); await page.waitForTimeout(150);
  const url = await page.inputValue("#lkUrl");
  ok(/agendar\.html#/.test(url) && (await S()).bookingLinks[0].token.length >= 24, "link de agendamento gerado (token ≥ 24)");
  await closeModals();

  // 2. cliente agenda sozinho pelo celular (mesmo navegador = modo local)
  const bk = await ctx.newPage();
  bk.on("pageerror", e => errors.push("agendar pageerror: " + e.message));
  await bk.setViewportSize({ width: 390, height: 844 });
  await bk.goto(url); await bk.waitForSelector("button.svc");
  ok((await bk.textContent(".org")).includes("Redilar"), "página pública mostra a empresa");
  await bk.screenshot({ path: SHOTS + "01_agendar_servico.png" });
  const svcName = (await S()).services.find(s => s.price === 150).name;
  await bk.locator("button.svc", { hasText: svcName }).click();
  let picked = false;
  const chips = bk.locator("button.chip.day");
  for (let i = 1; i < Math.min(8, await chips.count()) && !picked; i++) {
    await chips.nth(i).click(); await bk.waitForTimeout(120);
    if (await bk.locator("button.chip:not(.day)").count()) picked = true;
  }
  ok(picked, "dias mostram horários livres");
  await bk.screenshot({ path: SHOTS + "02_agendar_horarios.png" });
  await bk.locator("button.chip:not(.day)").first().click();
  await bk.fill("#bName", "Maria Nova"); await bk.fill("#bPhone", "(21) 96666-2222"); await bk.fill("#bAddr", "Rua A, 10 - Tijuca");
  await bk.click("button.go");
  ok((await bk.textContent(".err")).includes("autorização"), "sem consentimento não agenda");
  await bk.check("#bConsent"); await bk.check("#bOptin");
  await bk.screenshot({ path: SHOTS + "03_agendar_dados.png" });
  await bk.click("button.go"); await bk.waitForSelector(".ok-ic");
  ok((await bk.textContent("h1")).includes("Pedido recebido"), "cliente vê confirmação do pedido");
  await bk.screenshot({ path: SHOTS + "04_agendar_recebido.png" });
  await page.bringToFront(); await page.waitForTimeout(400);
  let st = await S();
  const maria = st.accounts.find(a => a.name === "Maria Nova");
  ok(maria && maria.consent_lgpd && maria.whatsapp_optin && maria.niche === "reparos", "pedido criou cliente com consentimento e opt-in WhatsApp");
  const ap = st.appointments.find(a => maria && a.account_id === maria.id);
  ok(ap && ap.status === "pendente" && ap.source === "autoagendamento", "agendamento entrou como A confirmar");
  ok(st.activities.some(t => maria && t.account_id === maria.id && /Confirmar agendamento/.test(t.title)), "tarefa de confirmação criada");
  ok((await page.textContent("#badgeAtend")).trim() === "1", "contador do menu mostra 1 a confirmar");
  // pedido repetido no mesmo horário é recusado no CRM (modo local)
  await page.evaluate(a => { localStorage.setItem("m14_booking_inbox", JSON.stringify([{ t: window.M14.state.bookingLinks[0].token, service_id: a.service_id, starts_at: a.starts_at, name: "Outro", phone: "21955550000", consent: true }])); }, ap);
  await page.reload(); await page.waitForTimeout(300);
  ok((await S()).appointments.length === 1, "horário já ocupado não gera segundo agendamento");
  await go("atendimentos");
  await page.screenshot({ path: SHOTS + "05_agenda_semana.png", fullPage: true });

  // 3. confirmar, concluir e cobrar
  await page.locator("[data-apwa]").first().click(); await page.waitForTimeout(100);
  const opened = await page.evaluate(() => window.__opened.slice(-1)[0] || "");
  ok(/wa\.me\/5521966662222/.test(opened) && /Confirmando/.test(decodeURIComponent(opened)), "confirmação pelo WhatsApp em 1 clique (wa.me)");
  await page.locator("[data-apok]").first().click(); await page.waitForTimeout(100);
  ok((await S()).appointments[0].status === "confirmado", "agendamento confirmado");
  await page.locator(".apcard").first().click(); await page.waitForSelector("#apDone");
  await page.click("#apDone"); await page.waitForTimeout(150);
  st = await S();
  const chAp = st.charges.find(c => c.account_id === maria.id);
  ok(st.appointments[0].status === "concluido" && chAp && chAp.amount === 150, "concluir gera cobrança de R$ 150");
  // agendamento manual com conflito pede confirmação
  await page.click("#agNew"); await page.selectOption("#apAcc", "acc-1");
  await page.fill("#apDay", ap.starts_at.slice(0, 10) === new Date(ap.starts_at).toISOString().slice(0, 10) ? await page.evaluate(s => { const d = new Date(s); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }, ap.starts_at) : "");
  await page.fill("#apTime", await page.evaluate(s => { const d = new Date(s); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); }, ap.starts_at));
  await page.click("#apSave"); await page.waitForTimeout(100);
  ok(await page.locator("#confirmOk, .modal [data-ok]").count() > 0 || (await page.textContent("body")).includes("Já existe atendimento"), "conflito de horário pede confirmação");
  await closeModals();

  // 4. produtos e pedidos (infoproduto)
  await go("produtos");
  await page.click("#prNewP"); await page.fill("#pdName", "Guia de manutenção preventiva"); await page.selectOption("#pdKind", "infoproduto");
  await page.fill("#pdPrice", "49.9"); await page.fill("#pdUrl", "http://inseguro.example/guia"); await page.click("#pdOk"); await page.waitForTimeout(80);
  ok((await S()).products.length === 0, "infoproduto recusa link sem https");
  await page.fill("#pdUrl", "https://exemplo.com.br/guia"); await page.click("#pdOk"); await page.waitForTimeout(80);
  ok((await S()).products.length === 1, "infoproduto cadastrado");
  await closeModals();
  await page.click("#prNewO"); await page.selectOption("#odAcc", "acc-1");
  const pid = (await S()).products[0].id;
  await page.selectOption("#odAdd", pid); await page.locator("[data-rq]").first().fill("2");
  ok((await page.textContent("#odTotal")).includes("99,80"), "total do pedido = 2 × 49,90");
  await page.screenshot({ path: SHOTS + "06_pedido.png" });
  await page.click("#odCharge"); await page.waitForTimeout(150);
  st = await S();
  const ord = st.orders[0]; const chOrd = st.charges.find(c => c.id === ord.charge_id);
  ok(ord && chOrd && chOrd.amount === 99.8 && ord.status === "aberto", "pedido gera cobrança de R$ 99,80");
  const abertoSemCobranca = await page.evaluate(async () => {
    const { putItem, state } = await import("/js/store.js");
    return putItem("orders", { account_id: state.accounts[0].id, status: "aberto", items: [{ description: "Pedido editável", qty: 1, unit_price: 19 }] }).id;
  });
  await go("pedidos");
  await page.locator(`[data-order-edit="${abertoSemCobranca}"]`).click();
  ok(await page.locator("#odSave").isVisible(), "Editar no histórico reabre um pedido em aberto sem cobrança");
  await page.locator("#modalRoot button[aria-label=Fechar]").click();
  await page.locator(`[data-order-delete="${abertoSemCobranca}"]`).click();
  await page.click("#confirmOk");
  ok(await page.locator(`[data-oe="${abertoSemCobranca}"]`).count() === 0, "excluir pedido sem cobrança tira o pedido do histórico");
  ok(await page.locator(`[data-order-delete="${ord.id}"]`).count() === 0, "pedido com cobrança não oferece excluir no histórico");
  const removable = await page.evaluate(async () => {
    const s = await import("/js/store.js");
    const o = s.putItem("orders", { account_id: s.state.accounts[0].id, status: "aberto", items: [{ description: "Pedido removível", qty: 1, unit_price: 19 }] });
    s.addOrderNote(o, "Pedido removível criado", "Teste");
    return { orderId: o.id, chargeId: (await s.linkOrderCharge(o, { niche: s.state.activeNiche, account_id: o.account_id, description: "Cobrança removível", amount: 19, due_date: s.todayIso(2) })).id };
  });
  await go("cobrancas");
  await page.locator(`[data-ce="${removable.chargeId}"]`).click();
  await page.click("#chDel");
  await page.click("#confirmOk");
  const removed = await S();
  ok(!removed.orders.some(o => o.id === removable.orderId) && !removed.activities.some(a => a.id === removable.orderId) &&
    !removed.charges.some(c => c.id === removable.chargeId), "excluir cobrança remove pedido e nota da ficha");
  // pagamento (como faria o webhook ou o botão "Pago" em Cobranças)
  await page.evaluate(async id => { const s = await import("./js/store.js"); s.upsertCharge({ id, status: "paga", paid_amount: 99.8, paid_at: new Date().toISOString() }); window.M14.render(); }, chOrd.id);
  st = await S();
  ok(st.orders[0].status === "pago", "cobrança paga marca o pedido como pago");
  const fe = st.finEntries.find(e => e.id === chOrd.id);
  ok(fe && fe.charge_id === chOrd.id && fe.kind === "receita" && fe.status === "pago", "cobrança paga vira receita (mesmo id da cobrança)");
  await go("produtos"); await page.locator("[data-odl]").first().click(); await page.waitForTimeout(100);
  const deliv = await page.evaluate(() => decodeURIComponent(window.__opened.slice(-1)[0] || ""));
  ok((await S()).orders[0].status === "entregue" && deliv.includes("https://exemplo.com.br/guia"), "entrega envia o link do infoproduto pelo WhatsApp");
  await page.screenshot({ path: SHOTS + "07_produtos_pedidos.png", fullPage: true });
  await go("pedidos");
  ok(await page.locator("[data-oe]").count() === 1 && (await page.locator("#view h1").textContent()) === "Pedidos", "menu Pedidos abre o histórico e inclui entregues");
  for (const p of ["today", "week", "month"]) {
    await page.selectOption("#prPeriodo", p);
    ok(await page.locator("[data-oe]").count() === 1, "pedido de hoje aparece no filtro " + p);
  }
  await page.selectOption("#prPeriodo", "custom");
  await page.fill("#prAte", "2000-01-01");
  await page.locator("#prFiltros button").click();
  ok(await page.locator("[data-oe]").count() === 0, "período anterior exclui o pedido");
  await page.selectOption("#prPeriodo", "all");
  await page.fill("#prBusca", ord.id.replace(/-/g, "").slice(0, 6));
  await page.locator("#prFiltros button").click();
  ok(await page.locator("[data-oe]").count() === 1, "busca encontra pedido pelo número");
  await page.fill("#prBusca", "");
  await page.locator("#prFiltros button").click();

  // 5. financeiro e fiscal
  await go("financeiro");
  const entrou = await page.locator(".metric .v").first().textContent();
  ok(/R\$\s?(99|100)/.test(entrou), "entrou no mês inclui a cobrança paga (" + entrou.trim() + ")");
  await page.click("#fnNew"); await page.fill("#feDesc", "Aluguel da oficina"); await page.fill("#feAmt", "1200");
  await page.selectOption("#feRep", "3"); await page.click("#feOk"); await page.waitForTimeout(100);
  st = await S();
  ok(st.finEntries.filter(e => e.description === "Aluguel da oficina" && e.kind === "despesa").length === 3, "despesa fixa repetida em 3 meses");
  ok(st.finCategories.length >= 10, "categorias padrão criadas");
  await page.locator("[data-fpay]").first().click(); await page.waitForTimeout(80);
  ok((await S()).finEntries.some(e => e.description === "Aluguel da oficina" && e.status === "pago"), "baixa de conta a pagar em 1 clique");
  await page.screenshot({ path: SHOTS + "08_financeiro.png", fullPage: true });
  await page.click('[data-ft="fluxo"]'); await page.waitForTimeout(80);
  ok(await page.locator(".cash-m").count() === 6, "fluxo de caixa de 6 meses");
  await page.screenshot({ path: SHOTS + "09_fluxo.png", fullPage: true });
  await page.click('[data-ft="fiscal"]'); await page.waitForTimeout(80);
  await page.locator("[data-fnf]").first().click(); await page.fill("#nfNum", "2026/123"); await page.click("#nfOk"); await page.waitForTimeout(100);
  st = await S();
  ok(st.fiscalDocs.some(d => d.number === "2026/123" && d.status === "emitida") && st.charges.some(c => c.nfse_number === "2026/123"), "número da NFS-e registrado na cobrança e no fiscal");
  await page.screenshot({ path: SHOTS + "10_fiscal.png", fullPage: true });
  const csv = await page.evaluate(() => new Promise(res => { const o = URL.createObjectURL; URL.createObjectURL = b => { b.text().then(res); URL.createObjectURL = o; return "blob:x"; }; document.querySelector("#fnCsv").click(); }));
  ok(csv.split("\n")[0].includes("tipo;descricao;categoria") && csv.includes("Aluguel da oficina"), "exporta CSV para o contador");

  // 6. ficha do cliente: abas Agenda e Pedidos
  await page.evaluate(() => window.M14.ctx.openAccount("acc-1")); await page.waitForTimeout(150);
  ok(await page.locator('[data-tab="atend"]').count() === 1 && await page.locator('[data-tab="alunos"]').count() === 0, "ficha tem aba Agenda (e não Alunos fora da Escola)");
  await page.click('[data-tab="pedidos"]'); await page.waitForTimeout(80);
  ok((await page.textContent('[data-pane="pedidos"]')).includes("Entregue"), "aba Pedidos lista o pedido do cliente");
  await page.click('[data-tab="atend"]'); await page.waitForTimeout(80);
  ok(await page.locator('[data-pane="atend"] button').count() > 0, "aba Agenda abre");
  await closeModals();

  // 7. Escola: alunos e mensalidades
  await page.evaluate(() => { const s = window.M14.state; s.activeNiche = "escola"; localStorage.setItem("m14_crm_v1", JSON.stringify(s)); });
  await page.reload(); await page.waitForTimeout(300);
  ok(await page.locator('.nav[data-view="alunos"]').isVisible(), "menu Alunos aparece na Escola");
  await go("alunos"); await page.click("#stNew");
  await page.selectOption("#stAcc", "__new"); await page.fill("#stAccName", "Família Souza"); await page.fill("#stAccPhone", "(21) 97777-6666");
  await page.fill("#stName", "Pedro Souza"); await page.fill("#stGrade", "1º ano"); await page.fill("#stClass", "A");
  await page.click("#stOk"); await page.waitForSelector("#msOk");
  await page.fill("#msAmt", "900"); await page.fill("#msCount", "12"); await page.click("#msOk"); await page.waitForTimeout(150);
  st = await S();
  const pedro = st.students.find(s => s.name === "Pedro Souza");
  const fam = pedro && st.accounts.find(a => a.id === pedro.account_id);
  ok(pedro && fam && fam.name === "Família Souza", "aluno ligado à família (responsável financeiro)");
  ok(st.charges.filter(c => c.student_id === pedro.id && c.amount === 900).length === 12, "12 mensalidades geradas para o aluno");
  ok(fam.stage === 6, "família com aluno ativo vai para Matriculado");
  await page.screenshot({ path: SHOTS + "11_alunos.png", fullPage: true });
  await page.evaluate(id => window.M14.ctx.openAccount(id), fam.id); await page.waitForTimeout(120);
  await page.click('[data-tab="alunos"]'); await page.waitForTimeout(80);
  ok((await page.textContent('[data-pane="alunos"]')).includes("Pedro Souza"), "ficha da família mostra o aluno");
  await closeModals();

  // 8. celular: nada vaza da largura da tela
  await page.setViewportSize({ width: 390, height: 844 });
  for (const v of ["atendimentos", "alunos", "produtos", "financeiro"]) {
    await go(v);
    const w = await page.evaluate(() => document.documentElement.scrollWidth);
    ok(w <= 392, "celular: " + v + " sem rolagem lateral (" + w + "px)");
  }
  await go("atendimentos"); await page.screenshot({ path: SHOTS + "12_agenda_celular.png", fullPage: true });
  await go("financeiro"); await page.screenshot({ path: SHOTS + "13_financeiro_celular.png", fullPage: true });

  await page.goto(BASE + "?nicho=bamba#financeiro");
  await page.click('[data-ft="fiscal"]');
  const fiscalCount = (await S()).fiscalDocs.length;
  await page.click("#fsPrepararTeste");
  await page.fill('#nfseTestForm [name="name"]', "Empresa de Teste");
  await page.fill('#nfseTestForm [name="cnpj"]', "12345678000100");
  await page.fill('#nfseTestForm [name="amount"]', "5000");
  await page.click("#nfseTestForm button");
  ok(!(await page.locator("#nfseTestPreview").isVisible()), "homologação rejeita CNPJ com dígitos inválidos");
  await page.fill('#nfseTestForm [name="cnpj"]', "12345678000195");
  await page.click("#nfseTestForm button");
  const preview = await page.inputValue("#nfseTestPreview textarea");
  ok(/HOMOLOGAÇÃO/.test(preview) && /170601/.test(preview) && /5\.000,00/.test(preview), "prévia de homologação contém código nacional, classificação e valor");
  ok((await page.locator("#nfseTestForm a").getAttribute("href")) === "https://www.producaorestrita.nfse.gov.br/EmissorNacional" &&
    (await S()).fiscalDocs.length === fiscalCount, "fluxo aponta para produção restrita e não registra nota fiscal");

  ok(errors.length === 0, "sem erros de JavaScript" + (errors.length ? ": " + errors.join(" || ") : ""));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
