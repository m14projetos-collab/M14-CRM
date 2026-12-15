// Teste de navegador: Etapa 7 — Assistente Pessoal e agentes por regras (fila de aprovação, auditoria, sem duplicar),
// Agenda Dia/Semana/Mês/Lista, contato em 1 clique (WhatsApp, ligar, Gmail, site, Maps, Waze) e "Achar CNPJs" (BrasilAPI simulada).
// Rode: node tests/e2e/agentes_agenda.cjs
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs");
const PORT = 8816, BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = process.env.SHOTS || require("os").tmpdir() + "/m14-previas-agentes/"; fs.mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const day = d => { const x = new Date(); x.setDate(x.getDate() + d); return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0"); };
const ts = d => new Date(day(d) + "T15:30:00").toISOString();
function cnpjDv(base12) { const calc = (b, w) => { const s = b.split("").reduce((t, c, i) => t + Number(c) * w[i], 0) % 11; return s < 2 ? 0 : 11 - s; };
  const d1 = calc(base12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]); const d2 = calc(base12 + d1, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]); return base12 + d1 + d2; }
const C_OK = cnpjDv("112223330001"), C_OUTRA = cnpjDv("114447770001"), C_POOL = cnpjDv("229998880001");

(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, permissions: ["clipboard-read", "clipboard-write"] });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br/, r => r.abort());
  const receita = {
    [C_OK]: { razao_social: "BAR DO TESTE LTDA", nome_fantasia: "BAR CNPJ", cnae_fiscal: 5611204, cnae_fiscal_descricao: "Bares", municipio: "RIO DE JANEIRO", uf: "RJ", logradouro: "RUA VISCONDE DE PIRAJA", numero: "100", bairro: "IPANEMA", cep: "22410000", ddd_telefone_1: "2133334444", email: "contato@bardoteste.com.br", descricao_situacao_cadastral: "ATIVA", qsa: [{ nome_socio: "FULANO DE TAL", qualificacao_socio: "Sócio-Administrador" }] },
    [C_OUTRA]: { razao_social: "OUTRA EMPRESA SA", nome_fantasia: "OUTRA", municipio: "SAO PAULO", uf: "SP", bairro: "CENTRO", descricao_situacao_cadastral: "ATIVA" },
    [C_POOL]: { razao_social: "QUIOSQUE DO POOL LTDA", nome_fantasia: "QUIOSQUE POOL", municipio: "RIO DE JANEIRO", uf: "RJ", bairro: "LEME", descricao_situacao_cadastral: "ATIVA" }
  };
  const calls = [];
  await ctx.route(/brasilapi\.com\.br\/api\/cnpj/, r => { const c = r.request().url().split("/").pop(); calls.push(c); const d = receita[c]; r.fulfill(d ? { contentType: "application/json", body: JSON.stringify(d) } : { status: 404, body: "{}" }); });
  await ctx.addInitScript(() => { try { sessionStorage.setItem("m14_gate_skip", "1"); } catch (e) {} window.__opened = []; window.open = u => { window.__opened.push(String(u)); return {}; }; });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push("pageerror: " + e.message));
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge/.test(m.text())) errors.push("console: " + m.text()); });
  const go = async v => { await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(200); };
  const opened = () => page.evaluate(() => window.__opened.slice());
  const st = () => page.evaluate(() => JSON.parse(JSON.stringify(window.M14.state)));

  const mk = (id, name, extra) => Object.assign({ id, niche: "bamba", name, segment: "Bar", city: "Rio de Janeiro", uf: "RJ", stage: 2, qty: 0, unit_value: 0, custom: { bairro: "Ipanema" }, created_at: ts(-3), updated_at: ts(-1), last_touch_at: ts(-1) }, extra || {});
  const accounts = [
    mk("a1", "Bar Visita Hoje", { phone: "(21) 99999-0001", email: "dono@barvisita.com.br", address: "Rua Farme de Amoedo 10", website: "barvisita.com.br" }),
    mk("a2", "Café Atrasado", { stage: 3, phone: "21 99999-0002" }),
    mk("a3", "Restaurante Sem Ação", { stage: 2 }),
    mk("a4", "Empório Recompra", { stage: 5, phone: "21999990004", custom: { bairro: "Leblon", pedidos: 2, ultimo_pedido: day(-25) }, won_at: ts(-60) }),
    mk("a5", "Lead Novo", { stage: 1, phone: "21999990005", source: "Captação" }),
    mk("a6", "Lead Duplicado", { stage: 1, phone: "+55 (21) 99999-0005" }),
    mk("a7", "Bar CNPJ", { stage: 1, cnpj: C_OK }),
    mk("a8", "Padaria Sem CNPJ", { stage: 1 }),
    mk("a9", "Loja CNPJ Errado", { stage: 1, cnpj: C_OUTRA }),
    mk("a10", "Quiosque Pool", { stage: 1, phone: "21988887777", custom: { bairro: "Leme" } })
  ];
  const T = (id, acc, title, due, ch) => ({ id, account_id: acc, niche: "bamba", kind: "task", title, due_date: due, channel: ch || "", created_at: ts(-5) });
  const activities = [
    T("t1", "a1", "Visita: Bar Visita Hoje", day(0), "Visita"),
    T("t2", "a2", "Follow-up D+2 (WhatsApp)", day(-3), "WhatsApp"),
    T("t5", "a5", "Primeiro contato", day(2), "WhatsApp"), T("t6", "a6", "Primeiro contato", day(2)), T("t7", "a7", "Primeiro contato", day(2)), T("t8", "a8", "Primeiro contato", day(2)), T("t9", "a9", "Primeiro contato", day(2)), T("t10", "a10", "Primeiro contato", day(2)), T("t4", "a4", "Pós-venda", day(9)),
    { id: "m1", account_id: "a4", niche: "bamba", kind: "meeting", channel: "Pedido", title: "Pedido: 48 latas", done_at: ts(-25), created_at: ts(-25) }
  ];
  await page.goto(BASE);
  await page.evaluate(d => {
    localStorage.setItem("m14_crm_v1", JSON.stringify(Object.assign({ activeNiche: "bamba", profile: { name: "Michel Alessandro", company: "Bamba", phone: "" } }, d.s)));
    localStorage.setItem("m14_agent_cfg", JSON.stringify({ auto: false }));
    localStorage.setItem("m14_leadpool_bamba", JSON.stringify({ leads: { k1: { key: "k1", name: "Quiosque Pool", phone: "(21) 98888-7777", cnpj: d.cp, receita: { situacao: "ATIVA" } } }, runs: [] }));
  }, { s: { accounts, activities }, cp: C_POOL });
  await page.reload(); await page.waitForTimeout(400);

  // ---------------- Assistente Pessoal
  ok(await page.locator('.nav[data-view="agentes"]').isVisible(), "menu tem Agentes");
  ok(await page.locator('[data-go="agentes"]').count() === 1, "Início tem atalho Assistente do dia");
  await go("agentes");
  ok(await page.locator('[data-agtab="assistente"][aria-selected="true"]').count() === 1, "abre no Assistente Pessoal");
  ok(/sem IA paga/.test(await page.textContent(".ag-mode")), "deixa claro: regras do CRM, sem IA paga");
  const kinds = await page.$$eval(".ag-item", l => l.map(x => x.dataset.kind + ":" + x.querySelector("[data-open]").dataset.open));
  ok(kinds.includes("visita:a1"), "visita de hoje (Bar Visita Hoje)");
  ok(kinds.includes("followup:a2"), "follow-up vencido (Café Atrasado)");
  ok(kinds.includes("semacao:a3"), "negócio sem próxima ação (Restaurante Sem Ação)");
  ok(kinds.includes("recompra:a4"), "recompra vencida (Empório, 25 dias > 21)");
  ok(kinds.indexOf("visita:a1") < kinds.indexOf("semacao:a3"), "visitas e vencidos vêm antes");
  ok(await page.textContent("#agVis") === "1" && await page.textContent("#agFu") === "1" && await page.textContent("#agRec") === "1", "contadores batem");
  const a2row = await page.textContent('.ag-item[data-kind="followup"]');
  ok(/Próxima ação/.test(a2row) && /prazo/.test(a2row) && /venceu/.test(a2row), "item mostra motivo, próxima ação e prazo");
  ok(await page.locator('.ag-item[data-kind="visita"] .cx-bar [data-cx="whatsapp"]').count() === 1 && await page.locator('.ag-item[data-kind="visita"] .cx-bar a[data-nav="waze"]').count() === 1, "item tem WhatsApp, ligar, Maps e Waze");
  await page.click("#agCopy"); await page.waitForTimeout(150);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  ok(/Resumo do dia · Bamba/.test(clip) && /Responsável: Michel Alessandro/.test(clip), "resumo copiável com nicho e responsável");
  ok(/Visitas hoje: 1 \| Follow-ups vencidos: 1 \| Recompra: 1/.test(clip), "resumo traz os números do dia");
  ok(/Café Atrasado: Follow-up D\+2/.test(clip) && /Próxima ação: /.test(clip) && /Prazo: /.test(clip), "resumo traz conta, motivo, próxima ação e prazo");
  ok(/Fonte: CRM M14/.test(clip), "resumo diz a base usada");
  await page.screenshot({ path: SHOTS + "01_assistente.png" });

  // propor agenda (fila) e não duplicar
  await page.click("#agPlan"); await page.waitForTimeout(150);
  let q = await page.evaluate(() => JSON.parse(localStorage.getItem("m14_agent_queue_bamba") || "[]"));
  const n1 = q.length;
  ok(n1 >= 2 && q.every(x => x.status === "pendente"), "propostas entram como aguardando aprovação");
  await page.click("#agPlan"); await page.waitForTimeout(150);
  q = await page.evaluate(() => JSON.parse(localStorage.getItem("m14_agent_queue_bamba") || "[]"));
  ok(q.length === n1, "rodar de novo não duplica a fila");
  const tasksBefore = (await st()).activities.filter(x => x.kind === "task" && !x.done_at).length;

  // ---------------- Fila: aprovar e executar tarefa
  await page.click('[data-agtab="fila"]'); await page.waitForTimeout(150);
  const tq = q.find(x => x.account_id === "a3");
  ok(!!tq && await page.locator(`[data-qi="${tq.id}"] [data-qrun]`).count() === 0, "sem aprovação não há botão de executar");
  await page.click(`[data-qok="${tq.id}"]`); await page.waitForTimeout(100);
  await page.click(`[data-qrun="${tq.id}"]`); await page.waitForTimeout(150);
  let s = await st();
  ok(s.activities.some(x => x.account_id === "a3" && x.kind === "task" && !x.done_at && x.title === "Definir próximo passo"), "executar cria a tarefa na conta");
  ok(s.activities.filter(x => x.kind === "task" && !x.done_at).length === tasksBefore + 1, "só uma tarefa nova");
  await go("hoje"); await go("agentes"); await page.click('[data-agtab="assistente"]'); await page.waitForTimeout(100);
  await page.click("#agPlan"); await page.waitForTimeout(150);
  q = await page.evaluate(() => JSON.parse(localStorage.getItem("m14_agent_queue_bamba") || "[]"));
  ok(q.filter(x => x.account_id === "a3").length === 1, "rotina repetida não recria tarefa já executada");

  // ---------------- SDR: prioridade, duplicado, mensagem aguardando revisão
  await page.click('[data-agtab="sdr"]'); await page.waitForTimeout(150);
  const sdr = await page.textContent("main");
  ok(/possível duplicado de Lead Novo|possível duplicado de Lead Duplicado/.test(sdr), "SDR aponta duplicado pelo telefone normalizado");
  ok(/prospect \(não é cliente\)/.test(sdr), "prospect fica separado de cliente");
  ok(/fonte: Captação/.test(sdr), "SDR mostra fonte do lead");
  const a5prop = page.locator('[data-prop="sdr"][data-acc="a5"]'); const a6prop = page.locator('[data-prop="sdr"][data-acc="a6"]');
  ok((await a5prop.count()) + (await a6prop.count()) === 1, "só um dos duplicados pode receber abordagem");
  const sdrAcc = (await a5prop.count()) ? "a5" : "a6";
  await page.click(`[data-prop="sdr"][data-acc="${sdrAcc}"]`); await page.waitForTimeout(150);
  await page.click('[data-agtab="fila"]'); await page.waitForTimeout(150);
  q = await page.evaluate(() => JSON.parse(localStorage.getItem("m14_agent_queue_bamba") || "[]"));
  const mq = q.find(x => x.agent === "sdr");
  ok(!!mq && mq.action === "whatsapp" && mq.status === "pendente" && mq.content.length > 10, "mensagem do SDR aguarda revisão");
  ok((await opened()).length === 0, "nada foi aberto/enviado sem clique");
  await page.click(`[data-qok="${mq.id}"]`); await page.waitForTimeout(100);
  await page.fill(`[data-qtext="${mq.id}"]`, "Oi! Aqui é o Michel, da Bamba. Posso passar aí amanhã?"); await page.dispatchEvent(`[data-qtext="${mq.id}"]`, "change"); await page.waitForTimeout(150);
  q = await page.evaluate(() => JSON.parse(localStorage.getItem("m14_agent_queue_bamba") || "[]"));
  let m2 = q.find(x => x.id === mq.id);
  ok(m2.version === 2 && m2.status === "pendente" && !m2.approved_version, "ajustar o texto invalida a aprovação anterior");
  await page.click(`[data-qok="${mq.id}"]`); await page.waitForTimeout(100);
  await page.click(`[data-qrun="${mq.id}"]`); await page.waitForTimeout(200);
  const op = await opened();
  ok(op.length === 1 && /^https:\/\/wa\.me\/5521999990005\?text=Oi!%20Aqui/.test(op[0]), "aprovado: abre o WhatsApp com o texto revisado (usuário envia)");
  s = await st();
  ok(s.activities.some(x => x.account_id === sdrAcc && x.kind === "whatsapp"), "contato registrado na ficha");
  q = await page.evaluate(() => JSON.parse(localStorage.getItem("m14_agent_queue_bamba") || "[]"));
  ok(q.find(x => x.id === mq.id).status === "executada", "item marcado como executado");
  await go("hoje"); await go("agentes"); await page.click('[data-agtab="sdr"]'); await page.waitForTimeout(100);
  if (await page.locator(`[data-prop="sdr"][data-acc="${sdrAcc}"]`).count()) await page.click(`[data-prop="sdr"][data-acc="${sdrAcc}"]`);
  q = await page.evaluate(() => JSON.parse(localStorage.getItem("m14_agent_queue_bamba") || "[]"));
  ok(q.filter(x => x.agent === "sdr" && x.account_id === sdrAcc).length === 1, "mesma abordagem não entra duas vezes");
  // falha: conta perde o telefone antes de executar
  await page.click('[data-agtab="posvenda"]'); await page.waitForTimeout(150);
  ok(/cliente confirmado/.test(await page.textContent("main")) && /Recompra/.test(await page.textContent("main")), "Pós-venda: recompra de cliente confirmado");
  await page.click('[data-prop="posvenda"]'); await page.waitForTimeout(150);
  await page.evaluate(() => { const a = window.M14.state.accounts.find(x => x.id === "a4"); a.phone = ""; });
  await page.click('[data-agtab="fila"]'); await page.waitForTimeout(150);
  q = await page.evaluate(() => JSON.parse(localStorage.getItem("m14_agent_queue_bamba") || "[]"));
  const pv = q.find(x => x.agent === "posvenda");
  await page.click(`[data-qok="${pv.id}"]`); await page.waitForTimeout(100); await page.click(`[data-qrun="${pv.id}"]`); await page.waitForTimeout(150);
  q = await page.evaluate(() => JSON.parse(localStorage.getItem("m14_agent_queue_bamba") || "[]"));
  ok(q.find(x => x.id === pv.id).status === "falhou" && /sem WhatsApp/.test(q.find(x => x.id === pv.id).error), "falha fica registrada com motivo");
  ok(await page.locator(`[data-qretry="${pv.id}"]`).count() === 1, "botão Reprocessar aparece");
  await page.evaluate(() => { const a = window.M14.state.accounts.find(x => x.id === "a4"); a.phone = "21999990004"; });
  const audit = await page.evaluate(() => JSON.parse(localStorage.getItem("m14_agent_audit_bamba") || "[]"));
  ok(audit.length >= 8 && audit.every(x => x.agent && x.user && x.event && x.at && x.status), "auditoria com agente, usuário, evento, horário e status");
  ok(audit.some(x => /ajustada \(v2\)/.test(x.event)) && audit.some(x => /executada: whatsapp/.test(x.event)) && audit.some(x => /falhou/.test(x.event)), "auditoria registra ajuste, execução e falha");
  await page.screenshot({ path: SHOTS + "02_fila_aprovacao.png", fullPage: true });

  // Qualificador e Agendador
  await page.click('[data-agtab="qualificador"]'); await page.waitForTimeout(150);
  ok(await page.locator(".ag-nota").count() >= 2 && /Para avançar: /.test(await page.textContent("main")), "Qualificador dá nota 1–5 e lista o que falta");
  await page.click('[data-agtab="agendador"]'); await page.waitForTimeout(150);
  ok(/Próximo dia útil com folga/.test(await page.textContent("main")), "Agendador sugere dia com folga");
  const slot = await page.getAttribute('[data-prop="agendador"]', "data-date");
  ok(slot > day(0) && ![0, 6].includes(new Date(slot + "T12:00:00").getDay()), "dia proposto é útil e futuro");

  // ---------------- Agenda Dia / Semana / Mês / Lista
  await go("agenda");
  ok(await page.locator('[data-agv="semana"][aria-selected="true"]').count() === 1, "Agenda abre na Semana");
  ok(await page.locator(`#agWeek [data-day="${day(0)}"] .ag-chip`).count() >= 1, "visita de hoje aparece na semana");
  await page.screenshot({ path: SHOTS + "03_agenda_semana.png" });
  await page.click(`#agWeek [data-day="${day(0)}"] .ag-dh`); await page.waitForTimeout(150);
  ok(await page.locator('[data-agv="dia"][aria-selected="true"]').count() === 1 && await page.locator('#agDay [data-ev="t1"]').count() === 1, "clique no dia abre a visão Dia");
  ok(await page.locator('#agDay [data-ev="t1"] a[data-nav="maps"]').count() === 1, "visita do dia tem Maps e Waze");
  const mapsH = await page.getAttribute('#agDay [data-ev="t1"] a[data-nav="maps"]', "href"); const wazeH = await page.getAttribute('#agDay [data-ev="t1"] a[data-nav="waze"]', "href");
  ok(/^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=Rua%20Farme%20de%20Amoedo%2010/.test(mapsH), "Maps abre rota até o endereço");
  ok(/^https:\/\/waze\.com\/ul\?q=Rua%20Farme/.test(wazeH) && /navigate=yes/.test(wazeH), "Waze abre navegação");
  ok(await page.getAttribute('#agDay [data-ev="t1"] .cx-bar a[title="Site"]', "href").then(h => /^https:\/\/barvisita\.com\.br\/?$/.test(h)), "site clicável");
  await page.click('#agDay [data-ev="t1"] [data-cx="email"]'); await page.waitForTimeout(150);
  const em = (await opened()).pop();
  ok(/^https:\/\/mail\.google\.com\/mail\/\?view=cm&fs=1&to=dono%40barvisita\.com\.br/.test(em), "E-mail abre o Gmail em nova aba (escrever)");
  await page.click('[data-agv="dia"]'); await page.waitForTimeout(100);
  await page.click("#agNext"); await page.waitForTimeout(150);
  ok(!/hoje/i.test(await page.textContent("#agTitle")) && await page.locator('#agDay [data-ev="t1"]').count() === 0, "navega para o dia seguinte");
  await page.click("#agToday"); await page.waitForTimeout(150);
  await page.click('#agDay [data-agdone="t1"]'); await page.waitForTimeout(150);
  ok((await st()).activities.find(x => x.id === "t1").done_at, "concluir tarefa pela agenda");
  await page.click('[data-agv="mes"]'); await page.waitForTimeout(150);
  ok(await page.locator(`#agMonth [data-goday="${day(0)}"]`).count() === 1 && await page.locator("#agMonth .ag-cell:not(.off)").count() >= 28, "visão Mês com todos os dias");
  ok(await page.locator(`#agMonth [data-goday="${day(-3)}"] .ag-n.bad`).count() === (day(-3).slice(0, 7) === day(0).slice(0, 7) ? 1 : 0), "dia com atrasada em vermelho");
  await page.screenshot({ path: SHOTS + "04_agenda_mes.png" });
  await page.click('[data-agv="lista"]'); await page.waitForTimeout(150);
  ok(/Atrasadas/.test(await page.textContent("main")) && /Próximos 7 dias/.test(await page.textContent("main")), "visão Lista agrupada");
  await page.reload(); await page.waitForTimeout(300); await go("agenda");
  ok(await page.locator('[data-agv="lista"][aria-selected="true"]').count() === 1, "visão lembrada ao recarregar");

  // ---------------- Configuração do e-mail e ficha
  await go("config");
  await page.selectOption("#emailProv", "outlook"); await page.waitForTimeout(100);
  await go("contas"); await page.click('[data-mail="a1"]'); await page.waitForTimeout(150);
  ok(/^https:\/\/outlook\.office\.com\/mail\/deeplink\/compose\?to=dono%40barvisita/.test((await opened()).pop()), "preferência Outlook respeitada");
  await page.evaluate(() => localStorage.setItem("m14_email_provider", "gmail"));
  ok(await page.locator('tr:has([data-open="a1"]) a[data-nav="site"]').count() === 1 && await page.locator('tr:has([data-open="a1"]) a[data-nav="maps"]').count() === 1, "Carteira: site e mapa clicáveis");
  await page.click('td[data-open="a1"]'); await page.waitForTimeout(250);
  ok(await page.locator('.modal [data-act="waze"]').count() === 1, "ficha tem botão Waze");
  await page.click('.modal [data-act="waze"]'); await page.waitForTimeout(100);
  ok(/^https:\/\/waze\.com\/ul/.test((await opened()).pop()), "Waze pela ficha");
  await page.keyboard.press("Escape"); await page.waitForTimeout(150);

  // ---------------- Achar CNPJs
  await page.evaluate(async () => { const m = await import("./js/cnpj_lote.js"); m.CNPJ_DELAY.ms = 5; });
  const before = (await st()).accounts;
  await page.click("#btnCnpjLote"); await page.waitForTimeout(200);
  ok(/Só atualiza quando a Receita confirma/.test(await page.textContent(".modal")), "janela explica a regra");
  await page.click("#clGo"); await page.waitForSelector("#clOk", { timeout: 10000 });
  ok(await page.textContent("#clOk") === "2", "2 CNPJs confirmados (cadastro + captação)");
  s = await st();
  const a7 = s.accounts.find(x => x.id === "a7");
  ok(a7.legal_name === "BAR DO TESTE LTDA" && a7.custom.cnpj_ok === true && /Visconde de Piraja|VISCONDE/i.test(a7.address) && a7.email === "contato@bardoteste.com.br", "confirmado: preenche razão social, endereço e e-mail vazios");
  ok(a7.custom.socios.length === 1 && !JSON.stringify(a7.custom.socios).match(/\d{3}\.\d{3}/), "sócios só com nome e qualificação");
  const a10 = s.accounts.find(x => x.id === "a10");
  ok(a10.cnpj === C_POOL && a10.custom.cnpj_fonte === "captação" && a10.phone === "21988887777", "CNPJ da Captação conferido e aplicado sem trocar o telefone");
  const same = id => JSON.stringify(s.accounts.find(x => x.id === id)) === JSON.stringify(before.find(x => x.id === id));
  ok(same("a8") && same("a9"), "não encontrado / não confere: conta fica intacta");
  ok(/Receita não confere: outra cidade/.test(await page.textContent("#clListNo")), "relatório mostra o motivo");
  ok(!calls.includes(undefined) && calls.filter(c => c === C_OUTRA).length === 1, "consulta cada CNPJ uma vez");
  await page.screenshot({ path: SHOTS + "05_cnpj_relatorio.png" });
  await page.click(".modal [data-close2]"); await page.waitForTimeout(150);
  ok(await page.locator('tr:has([data-open="a7"]) .cnpj-ok').count() === 1, "Carteira marca CNPJ conferido");
  const nCalls = calls.length;
  await page.click("#btnCnpjLote"); await page.waitForTimeout(200);
  ok(await page.textContent("#clPend") === "0", "segunda rodada: nada pendente (já conferidos)");
  await page.click("#clGo"); await page.waitForSelector("#clOk", { timeout: 5000 });
  ok(calls.length === nCalls, "segunda rodada não consulta de novo");
  await page.keyboard.press("Escape");

  // ---------------- rotina automática dos agentes
  await page.evaluate(() => { localStorage.setItem("m14_agent_cfg", JSON.stringify({ auto: true, autoTasks: true })); localStorage.removeItem("m14_agent_auto_bamba"); window.__opened = []; });
  const qBefore = (await page.evaluate(() => JSON.parse(localStorage.getItem("m14_agent_queue_bamba") || "[]"))).length;
  const openBefore = (await st()).activities.filter(x => x.kind === "task" && !x.done_at).length;
  await page.reload(); await page.waitForTimeout(1300);
  let qa = await page.evaluate(() => JSON.parse(localStorage.getItem("m14_agent_queue_bamba") || "[]"));
  const autoItems = qa.filter(x => x.auto);
  ok(qa.length > qBefore && autoItems.length >= 1, "rotina roda sozinha ao abrir o app");
  ok(autoItems.filter(x => x.action !== "tarefa").every(x => x.status === "pendente"), "mensagens da rotina ficam como rascunho aguardando aprovação");
  ok((await opened()).length === 0, "rotina não abre nem envia nada para cliente");
  ok(autoItems.filter(x => x.action === "tarefa").every(x => x.status === "executada" && /rotina automática/.test(x.approved_by)), "tarefas internas criadas sozinhas e auditadas como rotina automática");
  const lr = await page.evaluate(() => JSON.parse(localStorage.getItem("m14_agent_auto_bamba") || "null"));
  ok(lr && typeof lr.tasks === "number" && typeof lr.drafts === "number", "última execução registrada");
  ok(await page.locator("#badgeAgentes:not(.hidden)").count() === 1, "menu Agentes mostra quantos aguardam aprovação");
  await page.reload(); await page.waitForTimeout(1300);
  qa = await page.evaluate(() => JSON.parse(localStorage.getItem("m14_agent_queue_bamba") || "[]"));
  const n2 = qa.length;
  await go("agentes"); await page.click("#agRunNow"); await page.waitForTimeout(200);
  qa = await page.evaluate(() => JSON.parse(localStorage.getItem("m14_agent_queue_bamba") || "[]"));
  ok(qa.length === n2, "rodar de novo não duplica nada");
  ok(/Rotina automática ligada/.test(await page.textContent("#agAuto")) && /a cada 30 min/.test(await page.textContent("#agAuto")), "painel mostra a rotina ligada e a frequência");
  const openAfter = (await st()).activities.filter(x => x.kind === "task" && !x.done_at).length;
  ok(openAfter >= openBefore, "tarefas internas não foram apagadas");
  await page.uncheck("#agCfgAuto"); await page.waitForTimeout(150);
  ok(/desligada/.test(await page.textContent("#agAuto")), "dá para desligar a rotina");
  await page.screenshot({ path: SHOTS + "08_rotina_automatica.png" });

  // ---------------- celular
  const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await mob.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br|brasilapi/, r => r.abort());
  await mob.addInitScript(() => { try { sessionStorage.setItem("m14_gate_skip", "1"); } catch (e) {} });
  const mp = await mob.newPage();
  await mp.goto(BASE); await mp.evaluate(d => localStorage.setItem("m14_crm_v1", JSON.stringify(Object.assign({ activeNiche: "bamba", profile: { name: "Michel", company: "Bamba" } }, d))), { accounts, activities });
  await mp.goto(BASE + "#agentes"); await mp.waitForTimeout(400);
  const ow = await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  ok(ow, "celular: Agentes sem rolagem lateral");
  await mp.screenshot({ path: SHOTS + "06_celular_assistente.png" });
  await mp.evaluate(() => { location.hash = "agenda"; }); await mp.waitForTimeout(300);
  ok(await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "celular: Agenda sem rolagem lateral");
  await mp.screenshot({ path: SHOTS + "07_celular_agenda.png" });
  await mob.close();

  ok(errors.length === 0, "sem erros no console" + (errors.length ? ": " + errors.join(" | ") : ""));
  await browser.close(); srv.kill();
  console.log(`\n${pass} ok, ${fail} falhas`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
