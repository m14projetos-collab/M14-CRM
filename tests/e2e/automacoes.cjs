// Teste de navegador da etapa 5: automações e avisos (sino). Modo local: regras rodam com o app aberto, sem repetir avisos;
// configuração de prazos/fuso; histórico de execuções; nada enviado sozinho. Modo banco SIMULADO: lê avisos do servidor e
// "Verificar agora" chama m14_run_automations_now. Rode: node tests/e2e/automacoes.cjs
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const PORT = 8813, BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = process.env.SHOTS || require("os").tmpdir() + "/m14-previas-automacoes/"; require("fs").mkdirSync(SHOTS, { recursive: true });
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
  await ctx.addInitScript(() => { window.__opened = []; window.open = u => { window.__opened.push(String(u)); return { opener: 1 }; }; try { sessionStorage.setItem("m14_gate_skip", "1"); } catch (e) {} });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push("pageerror: " + e.message));
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge/.test(m.text())) errors.push("console: " + m.text()); });
  const go = async v => { await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(150); };
  const badge = async () => (await page.locator("#badgeBell").isHidden()) ? 0 : Number(await page.textContent("#badgeBell"));
  const local = () => page.evaluate(() => JSON.parse(localStorage.getItem("m14_notif_local") || "[]"));

  const mk = (id, name, extra) => Object.assign({ id, niche: "bamba", name, segment: "Bar", city: "Rio de Janeiro", uf: "RJ", stage: 2, qty: 0, unit_value: 0, custom: { bairro: "Ipanema" }, created_at: ts(-5), updated_at: ts(-1), last_touch_at: ts(-1) }, extra || {});
  const accounts = [
    mk("f1", "Bar Follow-up Vencido"),
    mk("f2", "Café Parado", { stage: 3, created_at: ts(-40), last_touch_at: ts(-20) }),
    mk("f3", "Padaria Em Dia", { created_at: ts(0), last_touch_at: ts(0) }),
    mk("f4", "Empório Recompra", { stage: 5, created_at: ts(-60), last_touch_at: ts(-30), custom: { bairro: "Leblon", pedidos: 1, ultimo_pedido: day(-30) } }),
    mk("f5", "Quiosque Perdido", { stage: 0, lost_at: ts(-50), created_at: ts(-60), last_touch_at: ts(-60) })
  ];
  const activities = [
    { id: "tk1", account_id: "f1", niche: "bamba", kind: "task", title: "Ligar de volta", due_date: day(-2), channel: "Ligação", created_at: ts(-3) },
    { id: "tk3", account_id: "f3", niche: "bamba", kind: "task", title: "Levar amostra", due_date: day(2), channel: "Visita", created_at: ts(0) }
  ];
  await page.goto(BASE);
  await page.evaluate(d => { localStorage.setItem("m14_crm_v1", JSON.stringify(Object.assign({ activeNiche: "bamba", profile: { name: "Michel", company: "Bamba", phone: "" } }, d))); }, { accounts, activities });
  await page.reload(); await page.waitForTimeout(400);

  // 1. avaliação ao abrir (modo local)
  let l = await local();
  ok(l.some(x => x.key === "followup:tk1"), "follow-up vencido vira aviso");
  ok(l.some(x => x.rule === "stalled" && x.account_id === "f2"), "negócio parado há 20 dias vira aviso (prazo 14)");
  ok(l.some(x => x.rule === "no_next" && x.account_id === "f2"), "oportunidade sem tarefa vira aviso de sem próxima ação");
  ok(l.some(x => x.rule === "reorder" && x.account_id === "f4"), "cliente com pedido há 30 dias vira aviso de recompra (prazo 21)");
  ok(!l.some(x => x.account_id === "f3" || x.account_id === "f5"), "em dia e perdido não geram aviso");
  ok(!l.some(x => x.account_id === "f4" && x.rule !== "reorder"), "cliente (fase 1º pedido) não conta como oportunidade parada");
  ok(await badge() === l.length && l.length === 4, "sino mostra 4 avisos não lidos");
  await page.reload(); await page.waitForTimeout(400);
  ok((await local()).length === 4, "recarregar não repete avisos (dedupe)");
  ok((await page.evaluate(() => window.__opened.length)) === 0, "nenhuma mensagem enviada ou aberta sozinha");

  // 2. painel do sino
  await page.click("#btnBell"); await page.waitForTimeout(150);
  ok(await page.locator("#notifPanel").isVisible() && (await page.locator(".notif-list li").count()) === 4, "painel de avisos lista os 4");
  ok((await page.textContent("#notifPanel")).includes("modo local"), "painel diz que é modo local");
  await page.screenshot({ path: SHOTS + "01_sino_avisos.png" });
  await page.click("#nfRun"); await page.waitForTimeout(150);
  ok((await page.textContent(".toast")).includes("Nenhum aviso novo"), "Verificar agora sem novidade não duplica");
  await page.click('[data-nread="followup:tk1"]'); await page.waitForTimeout(150);
  ok(await badge() === 3 && (await page.locator(".notif-list li").count()) === 3, "marcar como lido tira do sino");
  await page.click('[data-nf="todos"]'); await page.waitForTimeout(80);
  ok((await page.locator(".notif-list li.read").count()) === 1, "aba Todos mostra o lido");
  await page.click('[data-nopen="f4"]'); await page.waitForTimeout(200);
  ok(await page.locator(".modal").isVisible() && (await page.textContent(".modal")).includes("Empório Recompra"), "Abrir leva à ficha do cliente");
  ok(await badge() === 2, "abrir também marca como lido");
  await page.keyboard.press("Escape"); await page.waitForTimeout(100);

  // 3. novo fato gera aviso novo uma vez
  await page.evaluate(() => { const a = window.M14.state.activities; a.push({ id: "tk9", account_id: "f3", niche: "bamba", kind: "task", title: "Confirmar pedido", due_date: (() => { const x = new Date(); x.setDate(x.getDate() - 2); return x.toISOString().slice(0, 10); })(), channel: "", created_at: new Date().toISOString() }); });
  await page.click("#btnBell"); await page.waitForTimeout(100); await page.click("#nfRun"); await page.waitForTimeout(150);
  ok((await page.textContent(".toast")).includes("1 aviso novo") && await badge() === 3, "tarefa que venceu gera 1 aviso novo");
  await page.click("#nfRun"); await page.waitForTimeout(150);
  ok(await badge() === 3, "verificar de novo não repete");
  await page.click("#nfCfg"); await page.waitForTimeout(250);

  // 4. configuração
  ok(await page.locator("#autoPanel").isVisible(), "Configurar automações abre o painel em Configurações");
  ok((await page.textContent("#autoPanel")).includes("supabase/opcional/agendar_automacoes.sql"), "painel explica a dependência do servidor para rodar sem aba aberta");
  ok((await page.locator("#auRuns li").count()) >= 3, "histórico de execuções");
  await page.fill("#au_stalled_days", "400"); await page.click("#auSave"); await page.waitForTimeout(120);
  ok((await page.textContent(".toast")).includes("fora do limite"), "prazo fora do limite é recusado");
  await page.fill("#au_stalled_days", "30"); await page.uncheck("#au_reorder"); await page.selectOption("#au_tz", "America/Manaus"); await page.click("#auSave"); await page.waitForTimeout(150);
  const cfg = await page.evaluate(() => JSON.parse(localStorage.getItem("m14_auto_cfg")));
  ok(cfg.stalled_days === 30 && cfg.reorder === false && cfg.timezone === "America/Manaus", "prazo, regra desligada e fuso salvos");
  await page.evaluate(() => { localStorage.removeItem("m14_notif_local"); });
  await page.click("#auRun"); await page.waitForTimeout(150);
  l = await local();
  ok(!l.some(x => x.rule === "reorder") && !l.some(x => x.rule === "stalled"), "com recompra desligada e parado = 30 dias, esses avisos não aparecem");
  ok(l.some(x => x.rule === "followup"), "follow-up continua ligado");
  await page.screenshot({ path: SHOTS + "02_configurar_automacoes.png" });
  await page.uncheck("#au_enabled"); await page.click("#auSave"); await page.waitForTimeout(100);
  await page.evaluate(() => { localStorage.removeItem("m14_notif_local"); }); await page.click("#auRun"); await page.waitForTimeout(150);
  ok((await local()).length === 0, "automações desligadas não geram avisos");
  await page.check("#au_enabled"); await page.click("#auSave"); await page.waitForTimeout(100);

  // 5. banco SIMULADO: lê avisos do servidor e roda pelo servidor
  await page.evaluate(() => {
    const s = window.M14.sync; window.__calls = [];
    s.user = { id: "u1", email: "dono@exemplo.com" }; s.status = "online"; s.orgId = "org1";
    s.table = async () => { window.__calls.push("table"); return window.__calls.filter(x => x === "table").length % 2 ? [{ id: "n1", account_id: "f2", rule: "stalled", dedupe_key: "stalled:f2:x", title: "Negócio parado: Café Parado", body: "do servidor", created_at: new Date().toISOString(), read_at: null }] : [{ ran_at: new Date().toISOString(), created: 1, source: "cron" }]; };
    s.rpc = async name => { window.__calls.push("rpc:" + name); return 0; };
    s.listeners.forEach(f => f("online"));
  });
  await page.waitForTimeout(300);
  await page.click("#btnBell"); await page.waitForTimeout(150);
  ok((await page.textContent("#notifPanel")).includes("gerados pelo servidor") && (await page.textContent("#notifPanel")).includes("do servidor"), "com banco, o sino mostra os avisos do servidor");
  await page.click("#nfRun"); await page.waitForTimeout(200);
  ok(await page.evaluate(() => window.__calls.includes("rpc:m14_run_automations_now")), "Verificar agora chama a função do servidor");
  await page.keyboard.press("Escape");

  // 6. celular
  await page.setViewportSize({ width: 390, height: 844 }); await go("hoje");
  await page.click("#btnBell"); await page.waitForTimeout(150);
  ok((await page.locator("#notifPanel").evaluate(e => e.getBoundingClientRect().width)) <= 390, "celular: painel de avisos cabe na tela");
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "celular: sem rolagem lateral");
  await page.screenshot({ path: SHOTS + "03_celular_avisos.png" });

  ok(!errors.length, "sem erros no console: " + errors.join(" | "));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
