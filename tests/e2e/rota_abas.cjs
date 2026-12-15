// Teste de navegador: Rota de visitas em abas (Planejamento, Agenda, Histórico). Rode: node tests/e2e/rota_abas.cjs
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs");
const PORT = 8814, BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = process.env.SHOTS || require("os").tmpdir() + "/m14-previas-rota-abas/"; fs.mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const day = d => { const x = new Date(); x.setDate(x.getDate() + d); return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0"); };
const ts = d => new Date(day(d) + "T15:30:00").toISOString();

(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br/, r => r.abort());
  await ctx.addInitScript(() => { try { sessionStorage.setItem("m14_gate_skip", "1"); } catch (e) {} });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push("pageerror: " + e.message));
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge/.test(m.text())) errors.push("console: " + m.text()); });
  const go = async v => { await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(150); };

  const mk = (id, name, b, extra) => Object.assign({ id, niche: "bamba", name, segment: "Bar", city: "Rio de Janeiro", uf: "RJ", stage: 2, qty: 0, unit_value: 0, custom: { bairro: b }, created_at: ts(-20), updated_at: ts(-1), last_touch_at: ts(-1) }, extra || {});
  const accounts = [mk("r1", "Bar Ipanema", "Ipanema"), mk("r2", "Café Leblon", "Leblon", { stage: 3 }), mk("r3", "Empório Botafogo", "Botafogo", { stage: 5, custom: { bairro: "Botafogo", pedidos: 1, ultimo_pedido: day(-2) } }), mk("r4", "Quiosque Perdido", "Leme", { stage: 0 })];
  const T = (id, acc, title, due, ch) => ({ id, account_id: acc, niche: "bamba", kind: "task", title, due_date: due, channel: ch || "", created_at: ts(-5) });
  const M = (id, acc, ch, title, d, notes) => ({ id, account_id: acc, niche: "bamba", kind: "meeting", channel: ch, title, notes: notes || "", done_at: ts(d), created_at: ts(d) });
  const activities = [
    T("t1", "r1", "Degustação no ponto", day(-1), "Visita"),
    T("t2", "r2", "Retorno da degustação", day(0), "WhatsApp"),
    T("t3", "r3", "Recompra", day(3), "WhatsApp"),
    T("t4", "r4", "Tarefa de perdido", day(0)),
    M("m1", "r1", "Visita", "Visita feita", -1, "dono pediu amostra"),
    M("m2", "r2", "Visita", "Visita feita", -6),
    M("m3", "r2", "Degustação", "Degustação: Guaraná", -4),
    M("m4", "r3", "Pedido", "Pedido: 48 latas (Guaraná, Cola)", -2),
    M("m5", "r3", "Visita", "Visita feita", -45)
  ];
  await page.goto(BASE);
  await page.evaluate(d => { localStorage.setItem("m14_crm_v1", JSON.stringify(Object.assign({ activeNiche: "bamba", profile: { name: "Michel", company: "Bamba", phone: "" } }, d))); }, { accounts, activities });
  await page.reload(); await page.waitForTimeout(300);
  await go("rota");

  // Planejamento continua igual
  ok(await page.locator('.rota-tabs [data-rtab]').count() === 3, "3 abas: Planejamento, Agenda, Histórico");
  ok(await page.locator('[data-rtab="plan"][aria-selected="true"]').count() === 1 && await page.locator("#rtNew").isVisible(), "abre em Planejamento com o roteiro do dia");

  // Agenda
  await page.click('[data-rtab="agenda"]'); await page.waitForTimeout(150);
  ok(await page.locator('[data-rtab="agenda"][aria-selected="true"]').count() === 1, "aba Agenda ativa");
  const txt = await page.textContent("main");
  ok(/Atrasadas/.test(txt) && await page.locator('[data-day="late"] [data-task="t1"]').count() === 1, "tarefa vencida em Atrasadas");
  ok(await page.locator(`[data-day="${day(0)}"] [data-task="t2"]`).count() === 1 && /Hoje/.test(txt), "retorno de hoje em Hoje");
  ok(await page.locator(`[data-day="${day(3)}"] [data-task="t3"]`).count() === 1, "recompra daqui a 3 dias no dia certo");
  ok(await page.locator('[data-task="t4"]').count() === 0, "ponto perdido não entra na agenda");
  await page.screenshot({ path: SHOTS + "01_rota_agenda.png" });
  await page.reload(); await page.waitForTimeout(300); await go("rota");
  ok(await page.locator('[data-rtab="agenda"][aria-selected="true"]').count() === 1, "aba lembrada ao recarregar");
  await page.click('[data-task="t1"] [data-add="r1"]'); await page.waitForTimeout(150);
  ok(await page.evaluate(() => (window.M14.state.routePlans.bamba || {}).ids.includes("r1")), "Roteiro põe o ponto no roteiro de hoje");
  ok(await page.locator('[data-task="t1"] .tag.ok').count() === 1, "mostra No roteiro");
  await page.fill('[data-resched="t2"]', day(5)); await page.dispatchEvent('[data-resched="t2"]', "change"); await page.waitForTimeout(150);
  ok(await page.evaluate(() => window.M14.state.activities.find(x => x.id === "t2").due_date) === day(5) && await page.locator(`[data-day="${day(5)}"] [data-task="t2"]`).count() === 1, "remarcar muda a data e o dia na agenda");
  await page.click('[data-done="t3"]'); await page.waitForTimeout(150);
  ok(await page.evaluate(() => !!window.M14.state.activities.find(x => x.id === "t3").done_at) && await page.locator('[data-task="t3"]').count() === 0, "Feito fecha a tarefa e tira da agenda");

  // Histórico
  await page.click('[data-rtab="hist"]'); await page.waitForTimeout(150);
  ok(await page.textContent("#rhVis") === "2" && await page.textContent("#rhDeg") === "1" && await page.textContent("#rhPed") === "1", "30 dias: 2 visitas, 1 degustação, 1 pedido (visita de 45 dias fora)");
  ok((await page.textContent("main")).includes("48 latas informadas"), "soma latas dos pedidos");
  ok((await page.textContent("main")).includes("dono pediu amostra"), "observação da visita aparece");
  await page.screenshot({ path: SHOTS + "02_rota_historico.png" });
  await page.click('[data-hdays="90"]'); await page.waitForTimeout(120);
  ok(await page.textContent("#rhVis") === "3", "90 dias inclui a visita antiga");
  await page.click('[data-hkind="Pedido"]'); await page.waitForTimeout(120);
  ok(await page.locator(".hist-row").count() === 1 && (await page.textContent(".hist-row")).includes("Empório Botafogo"), "filtro Pedidos mostra só o pedido");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#rhCsv")]);
  const csv = fs.readFileSync(await dl.path(), "utf8");
  ok(csv.split("\n").length === 2 && csv.includes("Empório Botafogo") && csv.includes(";48;"), "CSV tem o mesmo que a tela");
  await page.click('[data-hkind=""]'); await page.click('[data-hdays="30"]'); await page.waitForTimeout(100);

  // registrar visita no Planejamento aparece no Histórico
  await page.click('[data-rtab="plan"]'); await page.waitForTimeout(150);
  await page.click('[data-stop="r1"] [data-visit="r1"]'); await page.waitForTimeout(200);
  const okBtn = page.locator(".modal .btn.pri").last(); await okBtn.click(); await page.waitForTimeout(200);
  await page.click('[data-rtab="hist"]'); await page.waitForTimeout(150);
  ok(await page.textContent("#rhVis") === "3", "visita registrada no roteiro entra no histórico");

  // celular
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('[data-rtab="agenda"]'); await page.waitForTimeout(150);
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "celular: agenda sem rolagem lateral");
  await page.screenshot({ path: SHOTS + "03_celular_rota_agenda.png" });
  await page.click('[data-rtab="hist"]'); await page.waitForTimeout(150);
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "celular: histórico sem rolagem lateral");

  ok(!errors.length, "sem erros no console: " + errors.join(" | "));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
