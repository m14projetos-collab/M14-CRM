// Teste de segurança: injeta texto malicioso (HTML/JS) em todos os campos que o usuário ou um lead pode digitar
// e percorre todas as telas de todos os nichos. Nada pode virar marcação ou executar script.
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const PORT = 8830, BASE = `http://127.0.0.1:${PORT}/`;
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const P = tag => `<img src=x data-xss="${tag}" onerror="(window.__xss=window.__xss||[]).push('${tag}')">"'><svg data-xss="${tag}" onload="(window.__xss=window.__xss||[]).push('${tag}')">`;
const JSURL = "javascript:(window.__xss=window.__xss||[]).push('href')";
const NICHES = ["restaurantes", "bebidas", "bamba", "ambulante", "copa", "sconr", "advocacia", "beneficios", "contabilidade", "clinicas", "saas", "escola", "reparos", "resolvela", "personalizado"];
const VIEWS = ["hoje", "agentes", "contas", "pipeline", "agenda", "ligacoes", "captar", "prospeccao", "rota", "ambulante", "eventos", "vendas", "campanhas", "cobrancas", "atendimentos", "os", "alunos", "produtos", "pedidos", "estoque", "financeiro", "presenca", "equipe", "relatorios", "ferramentas", "playbook", "hub", "nichos", "config"];
const CUSTOM = "acesso_imovel advogados aluno amostra_em ano_letivo apps_delivery assinatura_status bairro canal_compra carteiras categorias clientes_carteira colaboradores comodato contrato_meses convenios data_servico delivery dia_pedido dor especialidade faturamento_faixa funcionarios garantia_ate geladeira horario_visita interesse latas_semana licenca_alcool mesas oab_uf obs_clinica pagador_doc pagamento parceria pedidos periodo processos proxima_preventiva publico regime resumo_caso sabores salas serie servico stack status_aluno tipo_imovel turno ultimo_pedido vencimento".split(" ");

function seed() {
  const now = new Date().toISOString(), today = now.slice(0, 10);
  const st = { version: 1, activeNiche: "restaurantes", profile: { name: P("perfil"), company: P("empresa"), phone: "" },
    accounts: [], activities: [], campaigns: [], charges: [], brand: { color: "#123456", logo: "", name: P("marca") },
    services: [], appointments: [], availability: [], bookingLinks: [], students: [], products: [], orders: [],
    finCategories: [], finEntries: [], fiscalDocs: [], staff: [], classes: [], attendance: [] };
  NICHES.forEach((n, i) => {
    for (let s = 0; s <= 6; s++) {
      const id = `acc-${n}-${s}`, custom = {};
      CUSTOM.forEach(k => { custom[k] = P("custom." + k); });
      st.accounts.push({ id, niche: n, name: P("name"), legal_name: P("legal_name"), cnpj: P("cnpj"), cnae: P("cnae"), segment: P("segment"),
        city: P("city"), uf: "RJ", address: P("address"), phone: "21999990000", email: P("email") + "@x.com", website: JSURL, instagram: P("instagram"),
        contact_name: P("contact_name"), contact_role: P("contact_role"), stage: s, qty: 10, unit_value: 5, competitor: P("competitor"),
        source: P("source"), tags: P("tags"), notes: P("notes"), custom, lost_reason: P("lost_reason"), consent_source: P("consent_source"),
        created_at: now, updated_at: now, last_contact_at: now, next_step: P("next_step") });
      st.activities.push({ id: `act-${n}-${s}`, account_id: id, niche: n, kind: "task", title: P("act.title"), notes: P("act.notes"), due_date: today, done: false, created_at: now });
      st.activities.push({ id: `act2-${n}-${s}`, account_id: id, niche: n, kind: "note", title: P("act2.title"), notes: P("act2.notes"), done: true, created_at: now });
      st.charges.push({ id: `ch-${n}-${s}`, account_id: id, niche: n, description: P("charge.description"), amount: 10, due_date: today, status: "pending", created_at: now });
    }
    st.campaigns.push({ id: `camp-${n}`, niche: n, name: P("campaign.name"), channel: P("campaign.channel"), notes: P("campaign.notes"), token: "t" + i, created_at: now });
    st.services.push({ id: `sv-${n}`, niche: n, name: P("service.name"), description: P("service.description"), duration_min: 30, price: 10, bookable: true, active: true });
    st.products.push({ id: `pr-${n}`, niche: n, kind: "produto", name: P("product.name"), sku: P("sku"), description: P("product.description"), price: 10, cost: 5, stock: 3, delivery_url: JSURL, active: true });
    st.appointments.push({ id: `ap-${n}`, account_id: `acc-${n}-1`, service_id: `sv-${n}`, starts_at: today + "T13:00:00.000Z", ends_at: today + "T13:30:00.000Z", status: "scheduled", address: P("ap.address"), notes: P("ap.notes") });
    st.orders.push({ id: `or-${n}`, account_id: `acc-${n}-5`, status: "open", total: 10, notes: P("order.notes"), created_at: now, items: [{ id: "it" + i, description: P("item.description"), qty: 1, unit_price: 10 }] });
  });
  st.students.push({ id: "stu1", account_id: "acc-escola-5", name: P("student.name"), grade: P("grade"), class_name: P("class_name"), status: "ativo", notes: P("student.notes") });
  st.staff.push({ id: "stf1", name: P("staff.name"), job: P("staff.job"), email: "a@b.c", active: true, notes: P("staff.notes") });
  st.classes.push({ id: "cl1", name: P("class.name"), grade: P("class.grade"), teacher_id: "stf1", active: true });
  st.finCategories.push({ id: "fc1", kind: "despesa", name: P("fincat.name") });
  st.finEntries.push({ id: "fe1", kind: "despesa", category_id: "fc1", supplier: P("supplier"), description: P("fin.description"), amount: 5, due_date: today, status: "pending", notes: P("fin.notes") });
  st.fiscalDocs.push({ id: "fd1", kind: "nfse", status: "issued", number: P("fiscal.number"), amount: 5, pdf_url: JSURL, error: P("fiscal.error") });
  st.bookingLinks.push({ id: "bl1", niche: "clinicas", token: "tok", title: P("booking.title"), active: true });
  return st;
}

(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route(u => !/^http:\/\/127\.0\.0\.1:/.test(String(u)), r => r.abort());
  const data = JSON.stringify(seed());
  await ctx.addInitScript(d => { if (!sessionStorage.getItem("__seeded")) { localStorage.setItem("m14_crm_v1", d); sessionStorage.setItem("__seeded", "1"); } }, data);
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push("pageerror: " + e.message));
  page.on("dialog", d => d.dismiss());
  const hits = () => page.evaluate(() => ({ ran: (window.__xss || []).splice(0), el: document.querySelectorAll("[data-xss]").length,
    href: Array.from(document.querySelectorAll("a[href],iframe[src],form[action]")).filter(a => /^\s*javascript:/i.test(a.getAttribute("href") || a.getAttribute("src") || a.getAttribute("action") || "")).length }));
  await page.goto(BASE + "?nicho=restaurantes"); await page.waitForTimeout(900);
  // nicho criado pelo usuário (cópia) com nome, etapa e campo maliciosos
  const customId = await page.evaluate(async src => {
    const p = (0, eval)(src); const s = await import("/js/store.js"); const id = s.createCustomNiche("restaurantes", p("niche.name"));
    const n = s.state.customNiches.find(x => x.id === id);
    if (Array.isArray(n.stages)) n.stages = n.stages.map((st, i) => typeof st === "object" ? Object.assign({}, st, { name: p("stage" + i), label: p("stage" + i) }) : p("stage" + i));
    if (Array.isArray(n.fields)) n.fields.push({ key: "k1", label: p("field.label"), type: "text" });
    s.state.accounts.filter(a => a.niche === "restaurantes").slice(0, 4).forEach(a => s.state.accounts.push(Object.assign({}, a, { id: a.id + "-c", niche: id })));
    s.saveNow(); return id;
  }, P.toString());
  const bad = []; let rendered = 0;
  const ONLY = (process.env.NICHOS || "").split(",").filter(Boolean);
  for (const n of NICHES.concat([customId]).filter(x => !ONLY.length || ONLY.includes(x) || (x === customId && ONLY.includes("custom")))) {
    await page.evaluate(async n => { const s = await import("/js/store.js"); s.state.activeNiche = n; s.saveNow(); }, n);
    if (process.env.DBG) console.log("nicho", n, new Date().toISOString());
    await page.goto(BASE + "?nicho=" + n + "#hoje"); await page.waitForTimeout(500);
    for (const v of VIEWS) {
      await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(220);
      const h = await hits(); if (h.ran.length || h.el || h.href) bad.push(`${n}/${v}: ${JSON.stringify(h)}`);
      if (await page.evaluate(() => document.querySelector("#view").textContent.includes("<img src=x data-xss"))) rendered++;
    }
    // abre a ficha de uma conta em cada etapa
    await page.evaluate(v => { location.hash = v; }, "contas"); await page.waitForTimeout(250);
    for (let s = 0; s <= 6; s += 3) {
      const opened = await page.evaluate(async id => { const a = await import("/js/app.js").catch(() => null); if (a && a.openAccount) { a.openAccount(id); return true; } const el = document.querySelector(`[data-open="${id}"],[data-acc="${id}"],[data-id="${id}"]`); if (el) { el.click(); return true; } return false; }, `acc-${n}-${s}`);
      await page.waitForTimeout(250);
      const h = await hits(); if (h.ran.length || h.el || h.href) bad.push(`${n}/ficha-${s} (${opened}): ${JSON.stringify(h)}`);
      await page.keyboard.press("Escape"); await page.waitForTimeout(100);
    }
  }
  ok(rendered >= 30, "o texto malicioso aparece como texto em " + rendered + " telas (prova de que o teste exercita a renderização)");
  ok(bad.length === 0, "nenhum campo vira HTML ou script em " + (NICHES.length + 1) + " nichos × " + VIEWS.length + " telas" + (bad.length ? ":\n  " + bad.slice(0, 25).join("\n  ") : ""));
  ok(errors.length === 0, "sem erros de página" + (errors.length ? ": " + Array.from(new Set(errors)).slice(0, 8).join(" | ") : ""));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
