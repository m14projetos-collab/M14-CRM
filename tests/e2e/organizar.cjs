// Teste de navegador: etiquetas coloridas, visões salvas e duplicados com mesclar/desfazer na Carteira. Fixtures genéricas.
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const PORT = 8823, BASE = `http://127.0.0.1:${PORT}/`;
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br|jsdelivr|supabase\.co/, r => r.abort());
  const page = await ctx.newPage();
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge|net::/.test(m.text())) errors.push("console: " + m.text()); });
  page.on("pageerror", e => errors.push("pageerror: " + e.message));
  const go = async v => { await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(300); };
  await page.goto(BASE + "?nicho=bamba"); await page.waitForTimeout(700);

  // fixtures genéricas
  const ids = await page.evaluate(async () => {
    const s = await import("/js/store.js");
    const mk = (name, extra) => s.upsertAccount(Object.assign({ name, niche: "bamba", stage: 1 }, extra)).id;
    const a = mk("Bar Exemplo Alfa", { phone: "(21) 99999-1111", cnpj: "" });
    const b = mk("Bar Exemplo Beta", { phone: "21 99999 2222" });
    const c = mk("Bar Exemplo Alfa Ltda", { phone: "(21) 99999-1111", email: "alfa@exemplo.test", stage: 3, city: "Rio de Janeiro" });
    const d = mk("Padaria Teste", { phone: "(21) 98888-3333" });
    s.addActivity({ account_id: c, kind: "note", title: "Nota na duplicada", body: "x" });
    return { a, b, c, d };
  });
  ok(!!ids.a && !!ids.c, "contas de teste criadas");
  await go("contas");

  // ---- etiquetas
  await page.click("#btnTags"); await page.waitForTimeout(150);
  await page.fill("#tgName", "Quiosque"); await page.selectOption("#tgColor", "verde"); await page.click("#tgAdd"); await page.waitForTimeout(150);
  await page.fill("#tgName", "Evento"); await page.selectOption("#tgColor", "rosa"); await page.click("#tgAdd"); await page.waitForTimeout(150);
  ok(await page.locator("#tgList .m14-tag").count() === 2, "cria duas etiquetas coloridas");
  await page.fill("#tgName", "quiosque"); await page.click("#tgAdd"); await page.waitForTimeout(100);
  ok(await page.locator("#tgList .m14-tag").count() === 2, "não aceita etiqueta repetida (sem diferenciar maiúscula)");
  await page.click(".modal [data-close]"); await page.waitForTimeout(150);
  ok(await page.locator("#fTag").count() === 1, "aparece o filtro por etiqueta");

  // marcar na ficha e salvar a ficha: a etiqueta não pode se perder
  await page.evaluate(id => { window.M14.ctx.openAccount(id); }, ids.d); await page.waitForTimeout(250);
  await page.click('#tagBlock [data-tgl="Quiosque"]'); await page.waitForTimeout(100);
  ok(await page.getAttribute('#tagBlock [data-tgl="Quiosque"]', "aria-pressed") === "true", "etiqueta marcada na ficha");
  const saveBtn = page.locator("#accSave, [data-save], .modal .btn.pri").last();
  await saveBtn.click(); await page.waitForTimeout(300);
  ok(await page.evaluate(async id => ((await import("/js/store.js")).accountById(id).custom.etiquetas || []).join(), ids.d) === "Quiosque", "salvar a ficha mantém a etiqueta");
  await go("contas");
  ok(await page.locator('.tbl .m14-tag[data-tag="Quiosque"]').count() === 1, "etiqueta aparece na linha da Carteira");
  await page.selectOption("#fTag", "Quiosque"); await page.waitForTimeout(250);
  ok(await page.locator(".tbl tbody tr").count() === 1, "filtrar por etiqueta mostra só quem a tem");

  // ---- visões salvas
  await page.click("#viewSave"); await page.waitForTimeout(100);
  await page.fill("#svNm", "Só quiosques"); await page.click("#svOk"); await page.waitForTimeout(300);
  ok(await page.locator('#fView option:has-text("Só quiosques")').count() === 1, "visão salva aparece na lista");
  await page.click("#fClear"); await page.waitForTimeout(250);
  ok(await page.locator(".tbl tbody tr").count() >= 4, "limpar filtros volta a lista toda");
  const vid = await page.locator('#fView option:has-text("Só quiosques")').getAttribute("value");
  await page.selectOption("#fView", vid); await page.waitForTimeout(300);
  ok(await page.locator(".tbl tbody tr").count() === 1, "aplicar a visão refaz o filtro");
  ok(await page.evaluate(async () => (await import("/js/kvsync.js")).isSyncKey("m14_views_bamba") && (await import("/js/kvsync.js")).isSyncKey("m14_tags_bamba") && (await import("/js/kvsync.js")).isSyncKey("m14_merge_log_bamba")), "visões, etiquetas e log de mescla entram na sincronização");
  await page.selectOption("#fView", vid); await page.click("#viewDel"); await page.waitForTimeout(300);
  ok(await page.locator('#fView option:has-text("Só quiosques")').count() === 0, "apagar visão");
  await page.click("#fClear"); await page.waitForTimeout(250);

  // ---- duplicados
  ok(/Duplicados \(1\)/.test(await page.locator("#btnDups").textContent()), "botão avisa 1 grupo de duplicados");
  const before = await page.evaluate(async () => { const s = await import("/js/store.js"); return { n: s.nicheAccounts().length }; });
  await page.click("#btnDups"); await page.waitForTimeout(200);
  ok(await page.locator("#dpBody [data-merge]").count() === 1, "agrupa as duas contas Alfa (mesmo telefone / nome)");
  ok(await page.locator("#dpBody").getByText("Padaria Teste").count() === 0, "conta diferente não entra no grupo");
  await page.locator(`#dpBody input[value="${ids.c}"]`).check();
  await page.click("#dpBody [data-merge]"); await page.waitForTimeout(150);
  await page.click("#confirmOk"); await page.waitForTimeout(350);
  const after = await page.evaluate(async ids => { const s = await import("/js/store.js");
    return { n: s.nicheAccounts().length, a: !!s.accountById(ids.a), c: s.accountById(ids.c), acts: s.state.activities.filter(x => x.account_id === ids.c).length }; }, ids);
  ok(after.n === before.n - 1 && !after.a && !!after.c, "mescla remove a sobra e mantém a escolhida");
  ok(after.c.phone === "(21) 99999-1111" && after.c.stage === 3, "mantém os dados da conta escolhida");
  ok(after.acts >= 1, "histórico da conta mantido");
  ok(await page.locator("#dpBody").getByText("Mesclagens recentes").count() === 1, "mostra mesclagem recente");
  await page.click("#dpBody [data-undo]"); await page.waitForTimeout(300);
  const undone = await page.evaluate(async ids => { const s = await import("/js/store.js"); return { a: !!s.accountById(ids.a), c: s.accountById(ids.c), actsC: s.state.activities.filter(x => x.account_id === ids.c).length }; }, ids);
  ok(undone.a && undone.c.stage === 3 && undone.actsC >= 1, "desfazer recria a conta removida");
  ok(await page.locator("#dpBody [data-merge]").count() === 1, "grupo volta a aparecer depois de desfazer");

  ok(errors.length === 0, "sem erros no console" + (errors.length ? ": " + errors.join(" | ") : ""));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
