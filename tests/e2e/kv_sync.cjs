// Teste de navegador da sincronização de dados do navegador com o banco (m14_kv). O Supabase é SIMULADO por um cliente falso na página:
// valida o comportamento do app (o que é enviado, o que nunca é enviado, conflitos, importação, sem migração). O banco real é validado em tests/sql/60.
// Rode: node tests/e2e/kv_sync.cjs
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const PORT = 8818, BASE = `http://127.0.0.1:${PORT}/`;
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };

(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br/, r => r.abort());
  await ctx.addInitScript(() => { window.open = () => ({ opener: 1 }); try { sessionStorage.setItem("m14_gate_skip", "1"); } catch (e) {} });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push("pageerror: " + e.message));
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge/.test(m.text())) errors.push("console: " + m.text()); });
  await page.goto(BASE); await page.waitForTimeout(400);

  // 0. config padrão só em https (aqui é http://127.0.0.1: não pode ligar sozinho)
  ok(await page.evaluate(() => window.M14.sync.cfg().url === "" || !window.M14.sync.cfg().url), "em http (localhost/testes) o app NÃO liga no banco sozinho");
  const cfgHttps = await page.evaluate(async () => { const { DEFAULT_SB } = await import("/js/config.js"); return DEFAULT_SB; });
  ok(/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(cfgHttps.url) && /^sb_publishable_/.test(cfgHttps.key), "config padrão: URL do projeto + chave publicável (nunca service_role/secret)");

  // cliente falso: guarda as linhas por (key) e conta chamadas
  await page.evaluate(async () => {
    const { kv } = await import("/js/kvsync.js"); window.__kv = kv;
    const db = { rows: {}, calls: [], clock: 1000, missing: false };
    window.__db = db;
    const stamp = () => new Date(Date.UTC(2026, 11, 16, 12, 0, 0) + (db.clock += 1000)).toISOString();
    window.__fake = { auth: {
      async refreshSession() {
        db.renovacoes = (db.renovacoes || 0) + 1;
        db.readStatus = null;
        return { data: { session: { user: { id: "u1" } } }, error: null };
      }
    }, from(t) {
      const q = { t, op: null, row: null, k: null };
      const b = {
        select(cols) { if (q.op === "upsert") { q.sel = true; return b; } q.op = "select"; return b; },
        upsert(row) { q.op = "upsert"; q.row = row; return b; },
        delete() { q.op = "delete"; return b; },
        eq(c, v) { q.k = v; return b; },
        maybeSingle() { return run(); },
        then(res, rej) { return run().then(res, rej); }
      };
      async function run() {
        db.calls.push({ op: q.op, key: q.k || (q.row && q.row.key) });
        if (db.missing) return { data: null, error: { code: "42P01", message: 'relation "public.m14_kv" does not exist' } };
        if (q.op === "select" && db.readStatus) return { status: db.readStatus, error: { message: "Leitura recusada" } };
        if (q.op === "select") return { data: Object.entries(db.rows).map(([key, r]) => ({ key, value: r.value, updated_at: r.updated_at })), error: null };
        if (q.op === "upsert") { const r = { value: JSON.parse(JSON.stringify(q.row.value)), updated_at: stamp() }; db.rows[q.row.key] = r; return { data: { updated_at: r.updated_at }, error: null }; }
        if (q.op === "delete") { delete db.rows[q.k]; return { data: null, error: null }; }
      }
      return b;
    } };
    const s = window.M14.sync; s.client = window.__fake; s.getClient = async () => window.__fake; s.user = { id: "u1", email: "teste@m14.test" };
  });
  const wait = ms => page.waitForTimeout(ms);
  const callsOf = op => page.evaluate(op => window.__db.calls.filter(c => c.op === op).map(c => c.key), op);

  // 1. importação única: o que só existe no navegador sobe; segredos e UI nunca
  await page.evaluate(() => {
    localStorage.setItem("m14_leadpool_bamba", JSON.stringify([{ id: "l1", name: "Quiosque Arpoador", cnpj: "" }]));
    localStorage.setItem("m14_goals", JSON.stringify({ visitas: 40 }));
    localStorage.setItem("m14_crm_gemini_key", "AIzaSEGREDO");
    localStorage.setItem("m14_crm_theme", "dark");
    localStorage.setItem("m14_os_fotos", "data:image/png;base64,AAAA");
    window.M14.state.routeGoals = { visitas: 12 }; window.M14.state.routePlans = { seg: ["a", "b"] }; window.M14.render();
  });
  await page.evaluate(() => window.__kv.pullAll()); await wait(200);
  let rows = await page.evaluate(() => Object.keys(window.__db.rows).sort());
  ok(rows.includes("m14_leadpool_bamba") && rows.includes("m14_goals"), "importação: leads captados e metas sobem para o banco");
  ok(rows.includes("m14_route_state"), "importação: roteiro e metas de visita (dentro do estado) sobem como m14_route_state");
  ok(!rows.some(k => /gemini|theme|fotos/.test(k)), "chave de IA, tema e fotos NUNCA vão ao banco");
  const dbVal = await page.evaluate(() => window.__db.rows.m14_leadpool_bamba.value);
  ok(Array.isArray(dbVal) && dbVal[0].name === "Quiosque Arpoador", "o conteúdo chega íntegro (JSON, não texto)");
  await wait(2300);   // os agentes também gravam chaves na abertura: deixa o envio automático assentar
  ok(await page.evaluate(() => window.__kv.pending() === 0), "depois do envio nada fica pendente");

  // 2. gravação nova é enviada sozinha (debounce) e só das chaves da lista
  await wait(300); await page.evaluate(() => { window.__db.calls.length = 0; localStorage.setItem("m14_leadpool_bamba", JSON.stringify([{ id: "l1", name: "Quiosque Arpoador" }, { id: "l2", name: "Quiosque Leblon" }])); localStorage.setItem("m14_crm_theme", "light"); });
  ok(await page.evaluate(() => window.__kv.pending() === 1), "gravar um lead marca 1 item pendente (tema não conta)");
  await wait(2200);
  ok((await callsOf("upsert")).join() === "m14_leadpool_bamba", "em ~1,5 s só a chave alterada é enviada");
  ok(await page.evaluate(() => window.__db.rows.m14_leadpool_bamba.value.length === 2), "banco recebeu a versão nova");

  // 3. baixar do banco (outro aparelho mexeu)
  await page.evaluate(() => { window.__db.rows.m14_goals = { value: { visitas: 99 }, updated_at: "2026-12-16T13:00:00.000Z" }; });
  const r3 = await page.evaluate(() => window.__kv.pullAll());
  ok(r3.baixou === 1 && await page.evaluate(() => JSON.parse(localStorage.getItem("m14_goals")).visitas === 99), "mudança vinda do banco chega ao navegador");
  ok(await page.evaluate(() => window.__kv.pending() === 0), "baixar não gera reenvio (sem eco)");

  // 4. conflito: mexi aqui e o banco também → vale o daqui
  await page.evaluate(() => { window.__kv.available = true; localStorage.setItem("m14_goals", JSON.stringify({ visitas: 7 })); window.__db.rows.m14_goals = { value: { visitas: 55 }, updated_at: "2026-12-16T14:00:00.000Z" }; });
  await page.evaluate(() => { clearTimeout(window.__kv.timer); return window.__kv.pullAll(); }); await wait(200);
  ok(await page.evaluate(() => JSON.parse(localStorage.getItem("m14_goals")).visitas === 7), "conflito: alteração pendente deste navegador não é sobrescrita");
  ok(await page.evaluate(() => window.__db.rows.m14_goals.value.visitas === 7), "e ela é enviada ao banco");

  // 5. primeira sincronização com os dois lados diferentes: banco vale, cópia local guardada
  await page.evaluate(() => { localStorage.setItem("m14_lead_prefs", JSON.stringify({ a: 1 })); localStorage.removeItem("m14_kv_meta"); window.__db.rows = { m14_lead_prefs: { value: { a: 2 }, updated_at: "2026-12-16T15:00:00.000Z" } }; });
  await page.evaluate(() => { clearTimeout(window.__kv.timer); return window.__kv.pullAll(); });
  ok(await page.evaluate(() => JSON.parse(localStorage.getItem("m14_lead_prefs")).a === 2), "primeira sincronização: o banco vale");
  ok(await page.evaluate(() => JSON.parse(localStorage.getItem("m14_kvbak_m14_lead_prefs")).a === 1), "…e a cópia deste navegador fica guardada em m14_kvbak_*");

  // 6. roteiro vindo do banco
  await page.evaluate(() => { window.__db.rows.m14_route_state = { value: { routePlans: { ter: ["x"] }, routeGoals: { visitas: 30 }, routeMode: "driving" }, updated_at: "2026-12-16T16:00:00.000Z" }; localStorage.removeItem("m14_kv_meta"); });
  await page.evaluate(() => { clearTimeout(window.__kv.timer); return window.__kv.pullAll(); });
  ok(await page.evaluate(() => window.M14.state.routeMode === "driving" && window.M14.state.routeGoals.visitas === 30 && !!window.M14.state.routePlans.ter), "roteiro e metas de visita do banco entram no estado");

  // 7. remover chave local remove no banco
  await page.evaluate(() => { localStorage.removeItem("m14_goals"); });
  await wait(2200);
  ok(!(await page.evaluate(() => "m14_goals" in window.__db.rows)), "apagar uma chave também apaga no banco");

  // 8. sem a migração 10: segue local, sem erro e avisa
  await page.evaluate(() => { window.__db.missing = true; window.__kv.available = null; });
  const r8 = await page.evaluate(() => window.__kv.pullAll());
  ok(r8.semMigracao === true && await page.evaluate(() => window.__kv.available === false), "tabela ausente: marca indisponível sem estourar erro");
  ok(/migração 10/.test(await page.evaluate(() => window.__kv.statusText())), "o status diz que falta aplicar a migração 10");
  await page.evaluate(() => localStorage.setItem("m14_leadpool_bamba", "[]")); await wait(100);
  ok(await page.evaluate(() => localStorage.getItem("m14_leadpool_bamba") === "[]"), "sem migração os dados continuam salvos localmente");
  await page.evaluate(() => { window.__db.missing = false; window.__kv.available = null; });

  // 9. sem login nada é enviado
  await page.evaluate(() => { window.__db.calls.length = 0; window.M14.sync.user = null; localStorage.setItem("m14_goals", "{}"); });
  await wait(2000);
  ok((await page.evaluate(() => window.__db.calls.length)) === 0, "sem login nenhuma chamada ao banco");

  // 10. lista de chaves
  const keys = await page.evaluate(async () => { const m = await import("/js/kvsync.js"); return { a: m.isSyncKey("m14_agent_queue_bamba"), b: m.isSyncKey("m14_crm_gemini_key"), c: m.isSyncKey("m14_geo_cache"), d: m.isSyncKey("m14_leadpool_x_token"), e: m.isSyncKey("outra") }; });
  ok(keys.a && !keys.b && !keys.c && !keys.d && !keys.e, "isSyncKey: fila dos agentes sim; chave de IA, cache e nomes com token/segredo não");

  const r11 = await page.evaluate(async () => {
    window.M14.sync.user = { id: "u1", email: "teste@m14.test" };
    window.__db.readStatus = 403;
    try { await window.__kv.pullAll(); } catch (e) { /* erro esperado */ }
    const recusado = window.__kv.statusText().includes("Leitura recusada") && !window.__db.renovacoes;
    window.__db.readStatus = 401;
    window.__db.rows.m14_vendas_bamba = {
      value: [{ account_id: "conta-teste", kind: "bonificacao", latas: 36 }],
      updated_at: "2026-12-16T18:00:00.000Z"
    };
    await window.__kv.pullAll();
    return { recusado, renovacoes: window.__db.renovacoes, erro: window.__kv.lastError,
      latas: JSON.parse(localStorage.getItem("m14_vendas_bamba"))[0].latas };
  });
  ok(r11.recusado, "erro de permissão permanece visível e não tenta renovar em HTTP 403");
  ok(r11.renovacoes === 1 && !r11.erro && r11.latas === 36, "HTTP 401 renova a sessão uma vez, baixa a bonificação e limpa o erro");

  ok(errors.length === 0, "nenhum erro no console/página" + (errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
