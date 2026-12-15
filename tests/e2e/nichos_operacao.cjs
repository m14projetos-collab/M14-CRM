// Teste de navegador da etapa 6: Resolve Lá (assinatura + ordens de serviço), Restaurantes (CMV), Advocacia (honorários + sigilo),
// Clínicas (sigilo). Rode: node tests/e2e/nichos_operacao.cjs
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs");
const PORT = 8815, BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = process.env.SHOTS || require("os").tmpdir() + "/m14-previas-nichos/"; fs.mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0; const errors = [];
const clean = s => String(s || "").replace(/\u00a0/g, " ");
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const day = d => { const x = new Date(); x.setDate(x.getDate() + d); return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0"); };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==", "base64");

(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true, locale: "pt-BR" });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br/, r => r.abort());
  await ctx.addInitScript(() => { window.__opened = []; window.open = u => { window.__opened.push(String(u)); return { opener: 1 }; }; try { sessionStorage.setItem("m14_gate_skip", "1"); if (!localStorage.getItem("m14_agent_cfg")) localStorage.setItem("m14_agent_cfg", JSON.stringify({ auto: false })); } catch (e) {} });  // contagem de tarefas sem a rotina dos agentes (testada em agentes_agenda.cjs)
  const page = await ctx.newPage();
  { const tc = page.textContent.bind(page); page.textContent = async (...a) => clean(await tc(...a)); }
  page.on("pageerror", e => errors.push("pageerror: " + e.message));
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge/.test(m.text())) errors.push("console: " + m.text()); });
  const go = async v => { await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(200); };
  const S = () => page.evaluate(() => window.M14.state);
  const acc = id => page.evaluate(id => window.M14.state.accounts.find(a => a.id === id), id);
  const confirm = async () => { await page.waitForSelector("#confirmOk"); await page.click("#confirmOk"); await page.waitForTimeout(150); };
  const seed = async (niche, accounts) => { await page.evaluate(d => { localStorage.clear(); sessionStorage.setItem("m14_gate_skip", "1"); localStorage.setItem("m14_crm_v1", JSON.stringify({ activeNiche: d.niche, profile: { name: "Michel", company: "Resolve Lá", phone: "" }, accounts: d.accounts, activities: [] })); }, { niche, accounts }); await page.reload(); await page.waitForTimeout(350); };
  const mk = (id, niche, name, extra) => Object.assign({ id, niche, name, phone: "21999990000", city: "Rio de Janeiro", uf: "RJ", stage: 2, qty: 0, unit_value: 0, custom: {}, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }, extra || {});

  await page.goto(BASE);
  // ===================== Resolve Lá
  await seed("resolvela", [mk("c1", "resolvela", "Ana Souza", { custom: { bairro: "Tijuca" } }), mk("c2", "resolvela", "Bruno Lima")]);
  ok(await page.locator('.nav[data-view="os"]').isVisible() && !(await page.locator('.nav[data-view="rota"]').isVisible()), "Resolve Lá: menu Ordens de serviço aparece");
  await go("os");
  await page.click('[data-ostab="assin"]'); await page.waitForTimeout(150);
  ok((await page.textContent("main")).includes("R$ 59,90"), "assinatura: valor padrão R$ 59,90");
  await page.click("#osFee"); await page.waitForTimeout(100);
  await page.fill("#ofFee", "0"); await page.click("#ofOk"); await page.waitForTimeout(100);
  ok((await page.textContent(".toast")).includes("maior que zero"), "valor padrão zero é recusado");
  await page.fill("#ofFee", "64.9"); await page.click("#ofOk"); await page.waitForTimeout(150);
  ok((await page.textContent("main")).includes("R$ 64,90"), "valor padrão configurável (R$ 64,90)");
  await page.click("#osNewSub"); await page.waitForTimeout(150);
  ok(await page.inputValue("#sbFee") === "64.9", "nova assinatura já vem com o valor padrão");
  await page.selectOption("#sbAcc", "c1"); await page.selectOption("#sbTipo", "Apartamento"); await page.fill("#sbEnd", "Rua Conde de Bonfim, 100, Tijuca");
  await page.fill("#sbFee", "59.90"); await page.fill("#sbCount", "12"); await page.click("#sbOk"); await page.waitForTimeout(200);
  let st = await S(); let a1 = st.accounts.find(a => a.id === "c1");
  ok(a1.custom.assinatura && a1.custom.assinatura.status === "ativa" && a1.custom.assinatura.fee === 59.9 && a1.custom.tipo_imovel === "Apartamento" && a1.address.includes("Conde de Bonfim"), "assinante e imóvel gravados na ficha");
  ok((st.charges || []).filter(c => c.account_id === "c1" && c.amount === 59.9).length === 12, "12 mensalidades de R$ 59,90 em Cobranças");
  ok(a1.stage === 6, "assinatura ativa leva o cliente para a fase Assinante");
  ok(await page.textContent("#osKSubs") === "1" && (await page.textContent("#osKMrr")).includes("59,90"), "assinantes ativos e receita recorrente");
  await page.click("#osNewSub"); await page.waitForTimeout(150); await page.selectOption("#sbAcc", "c1"); await page.click("#sbOk"); await page.waitForTimeout(150);
  ok((await page.textContent(".toast")).includes("já tem assinatura"), "não duplica assinatura ativa");
  await page.keyboard.press("Escape");
  await page.click('[data-subpause="c1"]'); await page.waitForTimeout(150);
  ok((await acc("c1")).custom.assinatura.status === "pausada" && await page.textContent("#osKSubs") === "0", "pausar assinatura tira da receita recorrente");
  await page.click('[data-subresume="c1"]'); await page.waitForTimeout(150);

  // OS
  await page.click('[data-ostab="os"]'); await page.waitForTimeout(150);
  await page.click("#osNew"); await page.waitForTimeout(200);
  await page.selectOption("#osAcc", "c1"); await page.fill("#osServ", "Trocar resistência do chuveiro"); await page.fill("#osTec", "Carlos");
  await page.fill("#osDate", day(-1)); await page.click("#osSave"); await page.waitForTimeout(120);
  ok((await page.textContent(".toast")).includes("passado"), "OS com data no passado é recusada");
  await page.fill("#osDate", day(2)); await page.selectOption("#osPer", "Manhã");
  await page.click("#osAddServ"); let rows = page.locator("#osItems tr");
  await rows.nth(0).locator('[data-k="desc"]').fill("Mão de obra"); await rows.nth(0).locator('[data-k="valor"]').fill("80");
  await page.click("#osAddPeca"); rows = page.locator("#osItems tr");
  await rows.nth(1).locator('[data-k="desc"]').fill("Resistência 220V"); await rows.nth(1).locator('[data-k="qtd"]').fill("1"); await rows.nth(1).locator('[data-k="valor"]').fill("45.5");
  await page.waitForTimeout(100);
  ok(await page.isChecked("#osCob") && (await page.textContent("#osTotal")).includes("45,50"), "assinante: mão de obra coberta, total = só a peça (R$ 45,50)");
  await page.uncheck("#osCob"); await page.waitForTimeout(80);
  ok((await page.textContent("#osTotal")).includes("125,50"), "sem cobertura: total R$ 125,50");
  await page.check("#osCob");
  await page.setInputFiles("#osFotoIn", { name: "antes.png", mimeType: "image/png", buffer: PNG }); await page.waitForTimeout(400);
  ok(await page.locator("#osFotos img").count() === 1, "foto anexada à OS");
  await page.click("#osSave"); await page.waitForTimeout(250);
  st = await S(); a1 = st.accounts.find(a => a.id === "c1"); let os1 = a1.custom.os[0];
  ok(os1 && os1.num === 1 && os1.status === "agendada" && os1.agendada_para === day(2) && os1.itens.length === 2, "OS 1 salva na ficha, agendada");
  const task = st.activities.find(x => x.id === os1.task_id);
  ok(task && task.kind === "task" && task.due_date === day(2) && task.title.includes("OS 1"), "visita da OS virou tarefa na agenda");
  ok(await page.evaluate(id => (JSON.parse(localStorage.getItem("m14_os_fotos") || "{}")[id] || []).length, os1.id) === 1, "foto guardada só no aparelho");
  ok(await page.textContent("#osKAbertas") === "1", "1 OS aberta no painel");
  await page.screenshot({ path: SHOTS + "01_resolvela_os_lista.png" });

  // reagendar
  await page.click(`[data-osopen="${os1.id}"]`); await page.waitForTimeout(250);
  await page.screenshot({ path: SHOTS + "02_resolvela_os_ficha.png" });
  await page.click("#osResch"); await page.waitForTimeout(150);
  await page.fill("#rsDate", day(-3)); await page.click("#rsOk"); await page.waitForTimeout(120);
  ok((await page.textContent(".toast")).includes("passado"), "reagendar para o passado é recusado");
  await page.fill("#rsDate", day(5)); await page.selectOption("#rsPer", "Tarde"); await page.fill("#rsWhy", "cliente viaja"); await page.click("#rsOk"); await page.waitForTimeout(250);
  st = await S(); os1 = st.accounts.find(a => a.id === "c1").custom.os[0];
  ok(os1.agendada_para === day(5) && os1.periodo === "Tarde" && os1.reagendamentos.length === 1 && os1.reagendamentos[0].de === day(2) && os1.reagendamentos[0].motivo === "cliente viaja", "reagendamento grava de/para/motivo");
  ok(st.activities.find(x => x.id === os1.task_id).due_date === day(5) && st.activities.filter(x => x.kind === "task" && !x.done_at && x.account_id === "c1").length === 1, "tarefa da visita mudou de data, sem duplicar");
  // orçamento
  await page.click(`[data-osopen="${os1.id}"]`); await page.waitForTimeout(250);
  ok((await page.textContent("#osReschHist")).includes("cliente viaja"), "histórico de reagendamento na OS");
  await page.click("#osWa"); await page.waitForTimeout(250);
  const wa = await page.evaluate(() => window.__opened.slice(-1)[0] || "");
  const txt = decodeURIComponent(wa.split("text=")[1] || "");
  ok(wa.startsWith("https://wa.me/5521999990000") && txt.includes("Resistência 220V") && txt.includes("Total: R$") && txt.includes("45,50"), "orçamento da peça abre no WhatsApp com itens e total (envio pelo usuário)");
  ok((await acc("c1")).custom.os[0].status === "aguardando", "OS fica aguardando aprovação");
  await page.click(`[data-osopen="${os1.id}"]`); await page.waitForTimeout(250); await page.click("#osAprov"); await page.waitForTimeout(200);
  ok((await acc("c1")).custom.os[0].aprovado_em && (await acc("c1")).custom.os[0].status === "agendada", "aprovação registrada");
  // concluir
  await page.click(`[data-osopen="${os1.id}"]`); await page.waitForTimeout(250);
  await page.click("#osDone"); await page.waitForTimeout(150);
  ok((await page.textContent(".modal-bg:last-child")).includes("sem marcar"), "concluir com checklist incompleto pede confirmação");
  await page.click("[data-no]"); await page.waitForTimeout(150);
  const cks = page.locator("[data-ck]"); for (let i = 0; i < await cks.count(); i++) await cks.nth(i).check();
  await page.click("#osDone"); await page.waitForTimeout(150);
  await confirm();   // gerar cobrança
  st = await S(); os1 = st.accounts.find(a => a.id === "c1").custom.os[0];
  ok(os1.status === "concluida" && os1.checklist.every(x => x.ok) && os1.cobranca_id, "OS concluída com checklist completo e cobrança");
  ok(st.charges.some(c => c.id === os1.cobranca_id && c.amount === 45.5), "cobrança da OS = R$ 45,50 (só a peça)");
  ok(!!st.activities.find(x => x.id === os1.task_id).done_at, "tarefa da visita fechada ao concluir");
  ok((await page.evaluate(() => window.__opened.length)) === 1, "nada foi aberto ou enviado sozinho (só o orçamento clicado)");
  await page.click('[data-osf="todas"]'); await page.waitForTimeout(100);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#osCsv")]);
  const csv = fs.readFileSync(await dl.path(), "utf8");
  ok(csv.includes("Trocar resistência") && csv.includes("Concluída") && csv.includes(";45.5"), "CSV das OS igual à tela");
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(150);
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "celular: OS sem rolagem lateral");
  await page.screenshot({ path: SHOTS + "03_celular_os.png" });
  await page.setViewportSize({ width: 1440, height: 900 });

  // ===================== Restaurantes: CMV
  await seed("restaurantes", [mk("r1", "restaurantes", "Cantina Teste")]);
  ok(await page.locator('.nav[data-view="ferramentas"]').isVisible() && (await page.textContent('.nav[data-view="ferramentas"]')).includes("CMV"), "Restaurantes: menu CMV aparece");
  ok(!(await page.locator('.nav[data-view="os"]').isVisible()), "Restaurantes não mostra OS");
  await go("ferramentas");
  await page.fill("#cmNome", "Parmegiana"); await page.fill("#cmPreco", "0");
  let r = page.locator("#cmIng tr").nth(0); await r.locator('[data-k="nome"]').fill("Filé"); await r.locator('[data-k="qtd"]').fill("0.2"); await r.locator('[data-k="custo"]').fill("40");
  await page.waitForTimeout(80);
  ok((await page.textContent("#cmErr")).includes("preço de venda"), "preço zero mostra erro");
  await page.click("#cmAdd"); r = page.locator("#cmIng tr").nth(1); await r.locator('[data-k="nome"]').fill("Molho"); await r.locator('[data-k="qtd"]').fill("1"); await r.locator('[data-k="custo"]').fill("2");
  await page.fill("#cmPreco", "40"); await page.waitForTimeout(80);
  ok((await page.textContent("#cmCusto")).includes("10,00") && (await page.textContent("#cmCmv")).includes("25") && (await page.textContent("#cmMargem")).includes("30,00"), "custo R$ 10, CMV 25%, margem R$ 30");
  await page.fill("#cmMeta", "20"); await page.waitForTimeout(80);
  ok((await page.textContent("#cmPrecoMeta")).includes("50,00") && await page.locator("#cmCmv.bad-t").count() === 1, "meta 20%: preço sugerido R$ 50 e CMV marcado acima da meta");
  await page.fill("#cmMeta", "120"); await page.waitForTimeout(80);
  ok((await page.textContent("#cmErr")).includes("entre 0% e 100%"), "meta inválida recusada");
  await page.fill("#cmMeta", "30"); await page.click("#cmSalvar"); await page.waitForTimeout(150);
  ok((await page.textContent("main")).includes("Parmegiana") && (await page.evaluate(() => JSON.parse(localStorage.getItem("m14_cmv_fichas")).restaurantes.length)) === 1, "ficha salva");
  await page.screenshot({ path: SHOTS + "04_restaurantes_cmv.png" });

  // ===================== Advocacia: honorários + sigilo
  await seed("advocacia", [mk("l1", "advocacia", "Escritório Cliente", { notes: "nota interna", custom: { resumo_caso: "SEGREDO-CASO-123", oab_uf: "OAB/RJ" } })]);
  ok((await page.textContent('.nav[data-view="ferramentas"]')).includes("Honorários"), "Advocacia: menu Honorários");
  await go("ferramentas");
  await page.fill("#hoFixo", "6000"); await page.fill("#hoEnt", "1000"); await page.fill("#hoParc", "5"); await page.fill("#hoBase", "100000"); await page.fill("#hoPct", "20"); await page.waitForTimeout(80);
  ok((await page.textContent("#hoRFixo")).includes("6.000,00") && (await page.textContent("main")).includes("5× R$ 1.000,00") && (await page.textContent("#hoRExito")).includes("20.000,00") && (await page.textContent("#hoRTotal")).includes("26.000,00"), "honorários: fixo 6 mil (1 mil + 5× 1 mil), êxito 20 mil, total 26 mil");
  await page.fill("#hoEnt", "7000"); await page.waitForTimeout(80);
  ok((await page.textContent("#hoErr")).includes("entrada"), "entrada maior que o fixo é recusada");
  await page.fill("#hoEnt", "1000"); await page.selectOption("#hoAcc", "l1"); await page.click("#hoSalvar"); await page.waitForTimeout(150);
  ok((await acc("l1")).custom.honorarios_sim.total === 26000, "simulação salva na ficha");
  await page.screenshot({ path: SHOTS + "05_advocacia_honorarios.png" });
  await go("contas");
  const [dl2] = await Promise.all([page.waitForEvent("download"), page.click("#btnCsv")]);
  const csv2 = fs.readFileSync(await dl2.path(), "utf8");
  ok(!csv2.includes("SEGREDO-CASO-123") && !csv2.includes("Resumo do caso") && csv2.includes("OAB/RJ"), "exportação de contas não leva o campo sigiloso");
  const brief = await page.evaluate(async () => { const ag = await import("./js/agent.js"); const st = window.M14.state; const { niche } = await import("./js/store.js"); return ag.accountBrief(st.accounts.find(a => a.id === "l1"), niche()); });
  ok(!brief.includes("SEGREDO-CASO-123") && !brief.includes("nota interna") && brief.includes("OAB/RJ"), "texto para a IA não leva campo sigiloso nem observações");
  await page.evaluate(() => window.M14.ctx.openAccount("l1")); await page.waitForTimeout(250);
  ok((await page.textContent(".modal")).includes("Resumo do caso · sigiloso") && await page.inputValue("#cf_resumo_caso") === "SEGREDO-CASO-123", "na ficha o campo aparece marcado como sigiloso");
  await page.keyboard.press("Escape");

  // ===================== Clínicas: sigilo
  await seed("clinicas", [mk("k1", "clinicas", "Clínica Teste", { custom: { obs_clinica: "DADO-CLINICO-XYZ", salas: 3 } })]);
  await go("contas");
  const [dl3] = await Promise.all([page.waitForEvent("download"), page.click("#btnCsv")]);
  const csv3 = fs.readFileSync(await dl3.path(), "utf8");
  ok(!csv3.includes("DADO-CLINICO-XYZ") && !csv3.includes("Observação clínica"), "Clínicas: observação clínica fora da exportação");
  await go("relatorios"); await page.waitForTimeout(200);
  ok(!(await page.textContent("main")).includes("DADO-CLINICO-XYZ"), "Clínicas: observação clínica fora dos relatórios");

  ok(!errors.length, "sem erros no console: " + errors.join(" | "));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
