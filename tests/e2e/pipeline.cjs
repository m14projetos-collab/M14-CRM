// Teste de navegador do Pipeline (modernização, etapa 2): Kanban e Lista com os mesmos filtros, prioridade por regras,
// mover pelo seletor e pelo teclado (Alt + setas) com validação, histórico e reversão quando o banco recusa, painel lateral.
// Modo local; a falha do banco é simulada trocando sync.pushAccount. Rode: node tests/e2e/pipeline.cjs   (SHOTS=pasta das prévias)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const PORT = 8810, BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = process.env.SHOTS || require("os").tmpdir() + "/m14-previas-pipeline/"; require("fs").mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const day = d => { const x = new Date(); x.setDate(x.getDate() + d); return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0"); };
const ts = d => new Date(day(d) + "T12:00:00").toISOString();

(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br/, r => r.abort());
  await ctx.addInitScript(() => { window.open = () => ({ opener: 1 }); try { sessionStorage.setItem("m14_gate_skip", "1"); } catch (e) {} });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push("pageerror: " + e.message));
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge/.test(m.text())) errors.push("console: " + m.text()); });
  const acc = id => page.evaluate(id => JSON.parse(JSON.stringify(window.M14.state.accounts.find(a => a.id === id))), id);
  const stageActs = id => page.evaluate(id => window.M14.state.activities.filter(x => x.account_id === id && x.kind === "stage").length, id);
  const go = async v => { await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(150); };
  // o seletor "Mover para" só aparece em tela de toque; no computador o teste dispara a mesma troca
  const moveSel = (id, v) => page.evaluate(({ id, v }) => { const s = document.querySelector(`[data-move="${id}"]`); s.value = v; s.dispatchEvent(new Event("change")); }, { id, v });
  const noHScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

  const mk = (id, name, extra) => Object.assign({ id, niche: "bamba", name, segment: "Bar / boteco", city: "Rio de Janeiro", uf: "RJ", stage: 1, qty: 48, unit_value: 6, custom: { bairro: "Ipanema" }, created_at: ts(-20), updated_at: ts(-1), last_touch_at: ts(-1) }, extra || {});
  const accounts = [
    mk("b1", "Bar Atrasado Ipanema", { stage: 2, contact_name: "Bruno", phone: "(21) 98888-4321" }),
    mk("b2", "Café Sem Passo Leblon", { stage: 3, qty: 24, custom: { bairro: "Leblon" } }),
    mk("b3", "Padaria Em Dia Gávea", { stage: 1, qty: 12, custom: { bairro: "Gávea" } }),
    mk("b4", "Empório Cliente Botafogo", { stage: 5, qty: 96, won_at: null, custom: { bairro: "Botafogo", pedidos: 1, ultimo_pedido: day(-3) } }),
    mk("b5", "Quiosque Perdido Leme", { stage: 0, lost_at: ts(-10), lost_reason: "Preço", custom: { bairro: "Leme" } })
  ];
  const activities = [
    { id: "t1", account_id: "b1", niche: "bamba", kind: "task", title: "Levar amostra", due_date: day(-2), channel: "Visita", created_at: ts(-3) },
    { id: "t3", account_id: "b3", niche: "bamba", kind: "task", title: "Ligar para o dono", due_date: day(3), channel: "Ligação", created_at: ts(-1) },
    { id: "t4", account_id: "b4", niche: "bamba", kind: "task", title: "Repor estoque", due_date: day(5), channel: "Visita", created_at: ts(-1) },
    { id: "s2", account_id: "b2", niche: "bamba", kind: "stage", title: "Fase: Visita feita para Degustação", done_at: ts(-9), created_at: ts(-9) }
  ];
  await page.goto(BASE);
  await page.evaluate(({ accounts, activities }) => { localStorage.setItem("m14_crm_v1", JSON.stringify({ activeNiche: "bamba", profile: { name: "Michel Alessandro", company: "Bamba", phone: "" }, accounts, activities })); }, { accounts, activities });
  await page.reload(); await page.waitForTimeout(300);
  await go("pipeline");

  // 1. Kanban, prioridade e tempo na fase
  ok((await page.locator(".kcol").count()) === 6, "Kanban com as 6 fases da Bamba");
  ok((await page.locator('[data-pv="kanban"]').getAttribute("aria-selected")) === "true", "aba Kanban selecionada por padrão");
  ok((await page.locator('.kcard[data-id="b1"] .chip.prio').textContent()) === "Alta", "próxima ação atrasada = prioridade Alta");
  ok((await page.locator('.kcard[data-id="b2"] .chip.prio').textContent()) === "Média", "sem próxima ação = prioridade Média");
  ok(!(await page.locator('.kcard[data-id="b3"] .chip.prio').count()), "ação futura = prioridade Normal (sem selo)");
  ok((await page.locator('.kcard[data-id="b2"] .kc-age').textContent()).trim() === "9d", "tempo na fase conta desde a última mudança de fase (9 dias)");
  ok((await page.locator('.kcard[data-id="b1"] .m').textContent()).includes("Ipanema") && (await page.locator('.kcard[data-id="b1"] .m').textContent()).includes("Bruno"), "card mostra contato e bairro");
  ok((await page.locator('.kcard[data-id="b4"] .next').textContent()).includes("Repor estoque"), "cliente com tarefa mostra a próxima ação");
  await page.screenshot({ path: SHOTS + "01_pipeline_kanban.png" });

  // 2. teclado: Alt + seta direita move e grava histórico; foco volta ao card
  const h3 = await stageActs("b3");
  await page.focus('.kcard[data-id="b3"]'); await page.keyboard.press("Alt+ArrowRight"); await page.waitForTimeout(150);
  ok((await acc("b3")).stage === 2, "Alt + seta direita: Mapeado para Visita feita");
  ok((await stageActs("b3")) === h3 + 1, "mudança registrada no histórico");
  ok(await page.evaluate(() => document.activeElement && document.activeElement.dataset.id === "b3"), "foco continua no card movido");
  ok(!!(await page.locator('.kcol[data-stage="2"] .kcard[data-id="b3"]').count()), "card aparece na coluna nova");
  await page.keyboard.press("Alt+ArrowLeft"); await page.waitForTimeout(150);
  ok((await acc("b3")).stage === 1, "Alt + seta esquerda volta uma fase");

  // 3. perdido exige motivo; cancelar não muda nada
  await moveSel("b2", "0"); await page.waitForTimeout(120);
  ok(await page.locator("#lrOk").isVisible(), "marcar perdido pede o motivo");
  await page.click(".modal [data-x]"); await page.waitForTimeout(120);
  ok((await acc("b2")).stage === 3, "cancelar a perda mantém a fase");
  await moveSel("b2", "0"); await page.waitForTimeout(120);
  await page.selectOption("#lr", { index: 1 }); await page.click("#lrOk"); await page.waitForTimeout(150);
  const b2 = await acc("b2");
  ok(b2.stage === 0 && !!b2.lost_reason && !!b2.lost_at, "perdido com motivo e data");

  // 4. virar cliente pede confirmação
  await moveSel("b3", "5"); await page.waitForTimeout(120);
  ok(await page.locator("#confirmOk").isVisible(), "mover para 1º pedido pede confirmação");
  ok((await page.locator(".modal-b").textContent()).includes("Rota de visitas"), "confirmação lembra de registrar o Pedido na Rota");
  await page.click(".modal [data-no]"); await page.waitForTimeout(120);
  ok((await acc("b3")).stage === 1, "cancelar mantém a fase");

  // 5. reversão: banco recusa → card volta, histórico desfeito, aviso na tela
  await page.evaluate(() => { const s = window.M14.sync; window.__bk = { u: s.user, pa: s.pushAccount, pv: s.pushActivity, da: s.deleteActivity, le: s.lastError };
    s.user = { id: "teste" }; s.lastError = "sem conexão"; s.pushAccount = async () => false; s.pushActivity = async () => true; s.deleteActivity = async () => true; });
  const h1 = await stageActs("b1");
  await page.focus('.kcard[data-id="b1"]'); await page.keyboard.press("Alt+ArrowRight"); await page.waitForTimeout(250);
  ok((await acc("b1")).stage === 2, "banco recusou: fase voltou para Visita feita");
  ok((await stageActs("b1")) === h1, "banco recusou: registro de histórico removido");
  ok(!!(await page.locator('.kcol[data-stage="2"] .kcard[data-id="b1"]').count()), "banco recusou: card voltou para a coluna original");
  ok((await page.locator(".toast").textContent()).includes("Não foi possível salvar"), "aviso de falha na tela");
  ok(!(await page.evaluate(() => JSON.parse(localStorage.getItem("m14_crm_v1")).accounts.find(a => a.id === "b1").stage !== 2)), "aparelho também guarda a fase original");
  await page.evaluate(() => { const s = window.M14.sync, b = window.__bk; s.user = b.u; s.pushAccount = b.pa; s.pushActivity = b.pv; s.deleteActivity = b.da; s.lastError = b.le; });

  // 6. filtros
  await page.fill("#pQ", "98888 4321"); await page.waitForTimeout(400);
  ok((await page.locator(".kcard").count()) === 1 && !!(await page.locator('.kcard[data-id="b1"]').count()), "busca por telefone em outro formato acha o card");
  ok(await page.evaluate(() => document.activeElement && document.activeElement.id === "pQ"), "busca mantém o foco no campo");
  await page.click("#pClear"); await page.waitForTimeout(150);
  await page.selectOption("#pPrio", "alta"); await page.waitForTimeout(150);
  ok((await page.locator(".kcard").count()) === 1, "filtro de prioridade Alta");
  await page.selectOption("#pPrio", ""); await page.check("#pLate"); await page.waitForTimeout(150);
  ok((await page.locator(".kcard").count()) === 1, "filtro só atrasados");
  await page.uncheck("#pLate"); await page.selectOption("#pReg", "Gávea"); await page.waitForTimeout(150);
  ok((await page.locator(".kcard").count()) === 1 && !!(await page.locator('.kcard[data-id="b3"]').count()), "filtro por bairro");
  await page.click("#pClear"); await page.waitForTimeout(150);

  // 7. Lista: mesmos filtros, total, persistência da aba
  await page.click('[data-pv="lista"]'); await page.waitForTimeout(150);
  ok((await page.locator("#pipeList tbody tr").count()) === 3, "Lista com as 3 oportunidades (sem perdidos)");
  ok((await page.locator("#pipeList tfoot").textContent()).includes("3"), "rodapé da Lista soma as oportunidades");
  await page.selectOption("#pSort", "value"); await page.waitForTimeout(150);
  ok((await page.locator("#pipeList tbody tr").first().getAttribute("data-row")) === "b4", "ordenar por valor coloca o maior primeiro");
  await page.screenshot({ path: SHOTS + "02_pipeline_lista.png" });
  await page.reload(); await page.waitForTimeout(300);
  ok(!!(await page.locator("#pipeList").count()), "aba Lista lembrada ao recarregar");

  // 8. painel lateral
  await page.click('#pipeList tr[data-row="b1"]'); await page.waitForTimeout(150);
  ok(await page.locator("#pipePanel").isVisible(), "clique na linha abre o painel lateral");
  ok((await page.locator("#pipePanel .drawer-h .t").textContent()) === "Bar Atrasado Ipanema", "painel mostra a empresa");
  await page.fill("#dpQty", "100"); await page.fill("#dpUnit", "5");
  ok((await page.locator("#dpVal").textContent()).includes("500"), "valor recalcula ao digitar");
  await page.fill("#dpNext", "Voltar com degustação"); await page.fill("#dpNextDate", day(1));
  await page.selectOption("#dpStage", "3");
  await page.screenshot({ path: SHOTS + "03_painel_lateral.png" });
  await page.click("#dpSave"); await page.waitForTimeout(200);
  const b1 = await acc("b1");
  ok(b1.qty === 100 && b1.unit_value === 5, "painel salva quantidade e preço");
  ok(b1.stage === 3, "painel muda a fase");
  ok(await page.evaluate(() => window.M14.state.activities.some(x => x.account_id === "b1" && x.kind === "task" && x.title === "Voltar com degustação")), "painel cria a próxima ação");
  ok(await page.locator("#pipePanel").isVisible(), "painel continua aberto depois de salvar");
  ok((await page.locator("#pipePanel").textContent()).includes("Voltar com degustação") || (await page.locator("#pipePanel").textContent()).includes("Levar amostra"), "painel atualizado com a próxima ação");
  await page.keyboard.press("Escape"); await page.waitForTimeout(100);
  ok(!(await page.locator("#pipePanel").count()), "Esc fecha o painel");
  await page.click('[data-pv="kanban"]'); await page.waitForTimeout(150);
  await page.focus('.kcard[data-id="b3"]'); await page.keyboard.press("Enter"); await page.waitForTimeout(150);
  ok(await page.locator("#pipePanel").isVisible(), "Enter no card abre o painel");
  await go("hoje");
  ok(!(await page.locator("#pipePanel").count()), "painel fecha ao trocar de tela");

  // 9. perdidos: reativar
  await go("pipeline"); await page.click("#btnLost"); await page.waitForTimeout(120);
  await page.click('[data-react="b5"]'); await page.waitForTimeout(200);
  ok((await acc("b5")).stage === 2, "reativar perdido volta para Visita feita");
  ok(await page.evaluate(() => window.M14.state.activities.some(x => x.account_id === "b5" && x.kind === "task" && x.title === "Reativação")), "reativação cria tarefa");

  // 10. celular
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(150);
  ok(await noHScroll(), "celular: Pipeline sem rolagem lateral da página");
  await page.screenshot({ path: SHOTS + "04_celular_pipeline.png" });
  await page.click('.kcard[data-id="b3"] .n'); await page.waitForTimeout(150);
  ok((await page.locator("#pipePanel").evaluate(e => e.getBoundingClientRect().width)) <= 390, "celular: painel cabe na tela");
  await page.screenshot({ path: SHOTS + "05_celular_painel.png" });
  await page.click("#dpClose");

  ok(!errors.length, "sem erros no console: " + errors.join(" | "));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
