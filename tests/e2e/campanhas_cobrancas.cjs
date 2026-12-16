const { chromium } = require("playwright");
const { spawn } = require("child_process");
const PORT = 8802, BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = process.env.SHOTS || require("os").tmpdir() + "/m14-previas/"; require("fs").mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await ctx.addInitScript(() => { window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return { opener: 1 }; }; });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push("pageerror: " + e.message + " @ " + (e.stack || "").split("\n").slice(1, 4).join(" | ")));
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource/.test(m.text())) errors.push("console: " + m.text()); });
  await page.goto(BASE);
  await page.evaluate(() => { localStorage.setItem("m14_crm_v1", JSON.stringify({ activeNiche: "escola", profile: { name: "Michel", company: "Escola Horizonte", phone: "21 99999-0000" }, accounts: [], activities: [] })); });
  await page.reload(); await page.waitForTimeout(300);

  // 0. regressão: todas as telas renderizam
  for (const v of ["hoje", "contas", "pipeline", "agenda", "prospeccao", "campanhas", "cobrancas", "playbook", "relatorios", "nichos", "config"]) {
    await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(120);
    ok(await page.locator("#view .page-head, #view h1").count() > 0, "tela " + v + " renderiza");
  }
  ok((await page.textContent("#nicheName")).includes("Escola"), "nicho Escola ativo");
  // Pix BR Code: exemplo oficial do manual do BCB (CRC 1D3D)
  const pix = await page.evaluate(async () => { const b = await import("./js/billing.js"); return { crc: b.crc16("123456789"), p: b.pixPayload({ key: "123e4567-e12b-12d1-a456-426655440000", name: "Fulano de Tal", city: "BRASILIA" }) }; });
  ok(pix.crc === "29B1", "CRC16-CCITT de 123456789 = 29B1");
  ok(pix.p === "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D", "Pix copia e cola igual ao exemplo do BCB");

  // 1. campanha
  await page.evaluate(() => { location.hash = "campanhas"; }); await page.waitForTimeout(150);
  await page.click("#cpNew");
  await page.fill("#cmName", "Matrículas 2027 - Instagram");
  await page.fill("#cmBudget", "600");
  ok((await page.inputValue("#cmTitle")).includes("visita"), "página com textos padrão da escola");
  await page.click("#cmSave"); await page.waitForTimeout(200);
  const capUrl = await page.inputValue(".modal input[readonly]");
  ok(/captura\.html#/.test(capUrl), "link da página de captura gerado");
  const metaUrl = await page.locator("[data-copy]").nth(1).getAttribute("data-copy");
  ok(/utm_source=meta&utm_medium=paid_social&utm_campaign=matriculas-2027-instagram/.test(metaUrl), "link com UTM por canal");
  await page.screenshot({ path: SHOTS + "01_links_campanha.png" });
  await page.keyboard.press("Escape");

  // 2. página de captura (mesmo navegador = modo local)
  const cap = await ctx.newPage();
  cap.on("pageerror", e => errors.push("captura pageerror: " + e.message));
  await cap.setViewportSize({ width: 390, height: 844 });
  await cap.goto(metaUrl); await cap.waitForTimeout(500); if (!(await cap.locator("form").count())) console.log("CAPTURA:", metaUrl.slice(0, 200), await cap.evaluate(() => { const b = location.hash.slice(1).replace(/-/g, "+").replace(/_/g, "/"); try { return decodeURIComponent(escape(atob(b + "===".slice((b.length + 3) % 4)))); } catch (e) { return "ERR " + e.message + " len " + b.length; } }));
  await cap.waitForSelector("form", { timeout: 5000 });
  ok((await cap.textContent("h1")).includes("Agende uma visita"), "captura mostra título");
  ok((await cap.textContent(".org")).includes("Escola Horizonte"), "captura mostra o negócio");
  await cap.screenshot({ path: SHOTS + "02_captura_celular.png" });
  await cap.fill("#fName", "Ana Souza"); await cap.fill("#fPhone", "(21) 97777-6666"); await cap.fill("#fExtra", "1º ano do fundamental");
  await cap.click("button.go");
  ok((await cap.textContent(".err")).includes("autorização"), "sem aceite LGPD não envia");
  await cap.check("#fConsent"); await cap.click("button.go"); await cap.waitForSelector(".ok-ic");
  ok(await cap.locator("a.wa").count() === 1, "após enviar oferece WhatsApp do negócio");
  await cap.screenshot({ path: SHOTS + "03_captura_enviado.png" });
  await page.waitForTimeout(400);
  const st = await page.evaluate(() => { const s = window.M14.state; const a = s.accounts.find(x => x.name === "Ana Souza"); return a && { stage: a.stage, camp: a.custom._campaign, serie: a.custom.serie, utm: a.custom._utm, consent: a.consent_lgpd, tasks: s.activities.filter(t => t.account_id === a.id && t.kind === "task").length, cid: s.campaigns[0].id }; });
  ok(st && st.stage === 1 && st.camp === st.cid, "lead caiu no Kanban (fase 1) vinculado à campanha");
  ok(st && st.serie === "1º ano do fundamental" && st.utm && st.utm.utm_source === "meta", "série e UTM gravados");
  ok(st && st.consent === true && st.tasks === 1, "consentimento e tarefa da cadência criados");
  // duplicado
  await cap.goto("about:blank"); await cap.goto(metaUrl); await cap.waitForSelector("form");
  await cap.fill("#fName", "Ana S."); await cap.fill("#fPhone", "21977776666"); await cap.check("#fConsent"); await cap.click("button.go"); await cap.waitForSelector(".ok-ic");
  await page.waitForTimeout(400);
  ok(await page.evaluate(() => window.M14.state.accounts.filter(a => /Ana/.test(a.name)).length) === 1, "cadastro duplicado não cria outro card");
  // honeypot
  await cap.goto("about:blank"); await cap.goto(metaUrl); await cap.waitForSelector("form");
  await cap.evaluate(() => { document.getElementById("fCompany").value = "spam"; });
  await cap.fill("#fName", "Robo"); await cap.fill("#fPhone", "21911112222"); await cap.check("#fConsent"); await cap.click("button.go"); await page.waitForTimeout(400);
  ok(await page.evaluate(() => !window.M14.state.accounts.some(a => a.name === "Robo")), "honeypot descarta robô");
  await cap.goto("about:blank"); await cap.goto(BASE + "captura.html#lixo"); ok((await cap.textContent("h1")).includes("inválido"), "link quebrado mostra aviso");
  await cap.close();
  await page.evaluate(() => { location.hash = "pipeline"; }); await page.waitForTimeout(150);
  ok((await page.textContent('.kcol[data-stage="1"]')).includes("Ana Souza"), "lead visível na coluna Novo interessado");
  await page.evaluate(() => { location.hash = "campanhas"; }); await page.waitForTimeout(150);
  ok((await page.textContent("#view .tbl")).replace(/\s/g, " ").includes("R$ 600"), "CPL calculado (600 / 1 lead)");
  // importação CSV na campanha
  await page.click("[data-cimp]");
  await page.setInputFiles("#imFile", { name: "leads.csv", mimeType: "text/csv", buffer: Buffer.from("full_name,phone_number,email\nCarlos Lima,p:+5521966665555,carlos@ex.com\n") });
  ok((await page.textContent(".modal")).includes("Confirme") || await page.evaluate(() => !window.M14.state.accounts.some(a => a.name === "Carlos Lima")), "importar exige confirmação LGPD");
  await page.check("#imOk");
  await page.setInputFiles("#imFile", { name: "leads.csv", mimeType: "text/csv", buffer: Buffer.from("full_name,phone_number,email\nCarlos Lima,p:+5521966665555,carlos@ex.com\n") });
  await page.waitForTimeout(200);
  ok(await page.evaluate(() => { const a = window.M14.state.accounts.find(a => a.name === "Carlos Lima"); return a && a.custom._campaign === window.M14.state.campaigns[0].id && a.phone === "+5521966665555"; }), "CSV do Meta Lead Ads importado na campanha");
  await page.keyboard.press("Escape");
  await page.screenshot({ path: SHOTS + "04_campanhas.png" });

  // 3. cobranças
  await page.evaluate(() => { location.hash = "cobrancas"; }); await page.waitForTimeout(150);
  await page.click("#bgCfg"); await page.fill("#cfKey", "12.345.678/0001-95"); await page.fill("#cfCity", "Rio de Janeiro"); await page.fill("#cfMulta", "5"); await page.click("#cfOk");
  ok(await page.evaluate(() => window.M14.state.billingCfg.multa) === 2, "multa limitada a 2% (CDC)");
  await page.click("#bgSeries");
  await page.selectOption("#srAcc", { label: "Ana Souza" }); await page.fill("#srAmt", "1250"); await page.fill("#srDay", "10"); await page.fill("#srCount", "12");
  await page.click("#srSave"); await page.waitForTimeout(150);
  const ser = await page.evaluate(() => { const c = window.M14.state.charges; return { n: c.length, s: new Set(c.map(x => x.series_id)).size, last: c[11] && c[11].installment, day: c.every(x => x.due_date.endsWith("-10")) }; });
  ok(ser.n === 12 && ser.s === 1 && ser.last === 12 && ser.day, "mensalidade gerou 12 parcelas no dia 10");
  // cobrança vencida ontem (régua d+1)
  await page.evaluate(async () => { const s = await import("./js/store.js"); const a = s.state.accounts.find(x => x.name === "Ana Souza"); s.upsertCharge({ niche: "escola", account_id: a.id, description: "Taxa de matrícula", amount: 400, due_date: s.todayIso(-1), method: "pix" }); window.M14.render(); });
  await page.waitForTimeout(100);
  ok((await page.textContent("#badgeCob")).trim() === "1", "badge da régua no menu");
  ok((await page.textContent("#view")).includes("1 dia em atraso"), "régua mostra etapa 1 dia em atraso");
  await page.screenshot({ path: SHOTS + "05_cobrancas.png" });
  await page.click("[data-rg]"); await page.waitForTimeout(150);
  const wa = await page.evaluate(() => window.__opened.at(-1));
  ok(/^https:\/\/wa\.me\/5521977776666\?text=/.test(wa), "WhatsApp aberto para o responsável");
  const msg = decodeURIComponent(wa.split("text=")[1]);
  ok(/Taxa de matrícula/.test(msg) && /R\$\s?400,00/.test(msg) && /000201.*6304[0-9A-F]{4}$/m.test(msg), "mensagem com valor e Pix copia e cola");
  ok(!/\bprovas?\b|documentos?/i.test(msg), "mensagem de escola sem ameaça pedagógica");
  ok(await page.evaluate(() => window.M14.state.charges.find(c => c.description === "Taxa de matrícula").reminders.length === 1), "envio registrado na régua");
  ok(await page.evaluate(async () => (await import("./js/billing.js")).reguaQueue().length === 0), "régua zera após o envio");
  ok(await page.evaluate(() => window.M14.state.activities.some(a => a.kind === "whatsapp" && /Cobrança enviada/.test(a.title))), "envio registrado no histórico da ficha");
  // baixa
  await page.locator("#bgAtraso").click(); await page.waitForTimeout(100);
  ok(await page.locator("#bgClientesAtrasados [data-bg-cliente]").count() === 1 &&
    /dia de atraso/.test(await page.locator("#bgClientesAtrasados").textContent()), "indicador Em atraso abre vencidas agrupadas por cliente com dias de atraso");
  await page.locator("#bgClientesAtrasados [data-bg-cliente]").click();
  ok(await page.locator("#bgLimparCliente").isVisible() && await page.locator("[data-cp]").count() === 1, "selecionar cliente filtra suas cobranças vencidas");
  await page.click("[data-cp]"); await page.fill("#pyNf", "2027/000123"); await page.click("#pyOk"); await page.waitForTimeout(150);
  ok(await page.evaluate(() => { const c = window.M14.state.charges.find(c => c.description === "Taxa de matrícula"); return c.status === "paga" && c.paid_amount === 400 && c.nfse_number === "2027/000123"; }), "baixa manual com NFS-e");
  ok((await page.textContent(".metrics")).replace(/\s/g, " ").includes("R$ 400"), "recebido no mês atualizado");
  // link inválido rejeitado
  await page.click("#bgNew"); await page.selectOption("#chAcc", { label: "Carlos Lima" }); await page.fill("#chAmt", "90"); await page.fill("#chUrl", "javascript:alert(1)"); await page.click("#chSave");
  ok(await page.locator("#chSave").count() === 1, "link javascript: rejeitado");
  await page.fill("#chUrl", "https://www.asaas.com/c/abc123"); await page.click("#chSave"); await page.waitForTimeout(100);
  ok(await page.evaluate(() => window.M14.state.charges.some(c => c.payment_url === "https://www.asaas.com/c/abc123")), "cobrança avulsa com link salvo");
  await page.locator("[data-fs=todas]").click(); await page.waitForTimeout(100);
  await page.screenshot({ path: SHOTS + "06_cobrancas_todas.png" });
  // ficha > cobranças
  await page.evaluate(() => { const a = window.M14.state.accounts.find(x => x.name === "Ana Souza"); window.M14.ctx.openAccount(a.id); });
  await page.click('[data-tab="cobrancas"]'); await page.waitForTimeout(100);
  ok(await page.locator('[data-pane="cobrancas"] tbody tr').count() === 13, "aba Cobranças da ficha lista 13 cobranças");
  ok(await page.locator("#a_cnpj").count() === 0, "ficha de família sem bloco CNPJ");
  await page.screenshot({ path: SHOTS + "07_ficha_cobrancas.png" });
  await page.keyboard.press("Escape");
  await page.evaluate(() => { location.hash = "hoje"; }); await page.waitForTimeout(150);
  ok((await page.textContent("#view")).includes("A receber no mês"), "Hoje mostra o painel financeiro");
  await page.screenshot({ path: SHOTS + "08_hoje_financeiro.png" });

  // 4. reparos: importar carteira existente sem exigir consentimento de marketing
  await page.evaluate(() => { window.M14.state.activeNiche = "reparos"; location.hash = "prospeccao"; window.M14.render(); }); await page.waitForTimeout(150);
  await page.selectOption("#csvStage", "6");
  await page.setInputFiles("#csvFile", { name: "redilar.csv", mimeType: "text/csv", buffer: Buffer.from("nome;telefone;bairro;cidade;uf\nMaria Alves;21988887777;Tijuca;Rio de Janeiro;RJ\nJosé Prado;21977778888;Méier;Rio de Janeiro;RJ\nMaria Alves;21988887777;Tijuca;Rio de Janeiro;RJ\n") });
  await page.waitForTimeout(200);
  const rp = await page.evaluate(() => window.M14.state.accounts.filter(a => a.niche === "reparos").map(a => ({ s: a.stage, b: a.custom.bairro, c: !!a.consent_lgpd, w: !!a.won_at })));
  ok(rp.length === 2 && rp.every(x => x.s === 6 && x.w && !x.c) && rp[0].b === "Tijuca", "carteira importada como Concluído, sem duplicar, com bairro");
  // b2c continua exigindo consentimento
  await page.evaluate(() => { window.M14.state.activeNiche = "b2c"; window.M14.render(); }); await page.waitForTimeout(100);
  await page.setInputFiles("#csvFile", { name: "b.csv", mimeType: "text/csv", buffer: Buffer.from("nome;telefone;consentimento\nSem Aceite;21900001111;nao\nCom Aceite;21900002222;sim\n") });
  await page.waitForTimeout(150);
  ok(await page.evaluate(() => { const l = window.M14.state.accounts.filter(a => a.niche === "b2c"); return l.length === 1 && l[0].name === "Com Aceite"; }), "nicho B2C continua exigindo consentimento");
  // restaurantes (B2B) segue com CNPJ
  await page.evaluate(() => { window.M14.state.activeNiche = "restaurantes"; window.M14.render(); window.M14.ctx.newAccount(); }); await page.waitForTimeout(100);
  ok(await page.locator("#a_cnpj").count() === 1, "nicho B2B mantém CNPJ na ficha");
  await page.keyboard.press("Escape");
  // dark
  await page.evaluate(() => { window.M14.state.activeNiche = "escola"; location.hash = "cobrancas"; window.M14.render(); document.documentElement.dataset.theme = "dark"; }); await page.waitForTimeout(150);
  await page.screenshot({ path: SHOTS + "09_cobrancas_escuro.png" });
  // celular
  await page.setViewportSize({ width: 390, height: 844 }); await page.evaluate(() => { document.documentElement.dataset.theme = "light"; location.hash = "campanhas"; }); await page.waitForTimeout(150);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(overflow <= 1, "celular sem rolagem horizontal em Campanhas (" + overflow + ")");
  await page.screenshot({ path: SHOTS + "10_campanhas_celular.png" });
  await page.evaluate(() => { location.hash = "cobrancas"; }); await page.waitForTimeout(150);
  const overflow2 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow2 > 1) console.log("WIDE:", await page.evaluate(() => [...document.querySelectorAll("#view *")].filter(e => e.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 6).map(e => e.tagName + "." + e.className + " " + Math.round(e.getBoundingClientRect().right))));
  ok(overflow2 <= 1, "celular sem rolagem horizontal em Cobranças (" + overflow2 + ")");
  await page.screenshot({ path: SHOTS + "11_cobrancas_celular.png", fullPage: false });
  // persistência
  await page.reload(); await page.waitForTimeout(300);
  ok(await page.evaluate(() => window.M14.state.charges.length === 14 && window.M14.state.campaigns.length === 1), "cobranças e campanhas persistem após recarregar");

  ok(errors.length === 0, "sem erros de JavaScript" + (errors.length ? ": " + errors.join(" | ") : ""));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
