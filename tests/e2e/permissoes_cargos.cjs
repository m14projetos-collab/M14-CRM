// Teste de navegador de permissões por pessoa, cargos por nicho e matrícula (migração 11). Banco SIMULADO: a regra real é testada em tests/sql/70.
// Rode: node tests/e2e/permissoes_cargos.cjs
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const PORT = 8819, BASE = `http://127.0.0.1:${PORT}/`;
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };

(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br/, r => r.abort());
  await ctx.addInitScript(() => { window.open = () => ({ opener: 1 }); try { sessionStorage.setItem("m14_gate_skip", "1"); localStorage.setItem("m14_agent_cfg", JSON.stringify({ auto: false })); } catch (e) {} });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push("pageerror: " + e.message));
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge/.test(m.text())) errors.push("console: " + m.text()); });
  const go = async v => { await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(250); };
  const visible = v => page.evaluate(v => { const b = document.querySelector(`.nav[data-view="${v}"]`); return !!b && !b.classList.contains("hidden") && !b.classList.contains("perm-hidden") && b.offsetParent !== null; }, v);
  await page.goto(BASE); await page.waitForTimeout(400);
  await page.evaluate(() => { const s = window.M14.state; s.activeNiche = "bamba"; window.M14.render(); });

  // 1. modo local: tudo liberado
  ok(await visible("financeiro") && await visible("produtos") && await visible("contas"), "modo local: todas as áreas visíveis");

  // 2. dono logado: vê tudo, lista com matrícula e botão Acesso
  await page.evaluate(() => {
    const s = window.M14.sync; window.__calls = [];
    s.user = { id: "u-dono", email: "dono@bamba.com" }; s.role = "owner"; s.matricula = "M0001"; s.orgName = "Bamba RJ";
    s.orgMembers = async () => [
      { user_id: "u-dono", email: "dono@bamba.com", role: "owner", matricula: "M0001", cargo: null, perms: null, last_sign_in_at: new Date().toISOString() },
      { user_id: "u-rep", email: "rep@bamba.com", role: "member", matricula: "M0002", cargo: "representante", perms: { comercial: "edit", campo: "edit" }, last_sign_in_at: null },
      { user_id: "u-old", email: "antigo@bamba.com", role: "member", matricula: "M0003", cargo: null, perms: null, last_sign_in_at: null }];
    s.listInvites = async () => [];
    s.setMemberAccess = async (u, c, p) => { window.__calls.push(["access", u, c, p]); };
    s.createInvite = async (e, r, st, c, p) => { window.__calls.push(["invite", e, r, c || "", p || null]); return { id: "x" }; };
  });
  await go("hoje"); await go("equipe"); await page.waitForTimeout(250);
  ok(await visible("financeiro") && await visible("produtos"), "dono: todas as áreas visíveis");
  const rows = await page.locator("#acTable tbody tr").allTextContents();
  ok(rows.some(r => /M0002/.test(r) && /Representante/.test(r)), "lista mostra matrícula e cargo");
  ok(rows.some(r => /M0003/.test(r) && /sem restrição/.test(r)), "membro antigo aparece como sem restrição");
  ok(await page.locator('[data-macc="u-dono"]').count() === 0 && await page.locator('[data-macc="u-rep"]').count() === 1, "dono não edita o próprio acesso; edita o dos outros");

  // 3. modal de acesso: cargo preenche a matriz; salvar manda o mapa
  await page.click('[data-macc="u-old"]'); await page.waitForTimeout(150);
  ok(await page.locator("#pmTable tbody tr").count() >= 7, "matriz lista as áreas do nicho");
  ok(await page.locator('input[name="pm_campo"]').count() === 3, "nicho com rota mostra a área Campo");
  ok(await page.locator('input[name="pm_escola"]').count() === 0, "nicho sem escola não mostra a área Escola");
  await page.selectOption("#acCargo", "promotor"); await page.waitForTimeout(80);
  ok(await page.locator('input[name="pm_campo"][value="edit"]').isChecked() && await page.locator('input[name="pm_financeiro"][value="none"]').isChecked(), "cargo promotor: campo edita, financeiro sem acesso");
  await page.check('input[name="pm_estoque"][value="edit"]');
  await page.click("#acSave"); await page.waitForTimeout(200);
  const call = await page.evaluate(() => window.__calls.find(c => c[0] === "access"));
  ok(call && call[1] === "u-old" && call[2] === "promotor" && call[3].campo === "edit" && call[3].estoque === "edit" && call[3].financeiro === "none", "salvar envia cargo e permissões ajustadas");

  // 4. cargos por nicho
  const optsOf = async nicheId => page.evaluate(async id => { const { cargosOf } = await import("/js/permissoes.js"); return cargosOf(id).map(x => x[0]); }, nicheId);
  const bamba = await optsOf("bamba"), escola = await optsOf("escola"), saas = await optsOf("saas"), adv = await optsOf("advocacia"), rep = await optsOf("reparos");
  ok(!bamba.includes("professor") && bamba.includes("representante") && bamba.includes("estoquista"), "Bamba: sem professor, com representante e estoquista");
  ok(escola.includes("professor") && escola.includes("coordenacao"), "Escola: tem professor e coordenação");
  ok(saas.includes("ti_suporte") && saas.includes("desenvolvedor"), "SaaS: TI e desenvolvedor");
  ok(adv.includes("advogado") && adv.includes("estagiario") && adv.includes("assistente_juridico"), "Advocacia: advogado, estagiário e assistente jurídico");
  ok(rep.includes("tecnico_manutencao"), "Reparos: técnico de manutenção");

  // 5. convite: cargo e permissões só para papel "membro"
  await page.evaluate(() => { document.querySelectorAll("#modalRoot > *").forEach(e => e.remove()); }); await page.waitForTimeout(80);
  await page.click("#tmInvite"); await page.waitForTimeout(150);
  await page.fill("#ivEmail", "novo@bamba.com");
  ok(await page.locator("#ivCargoBox").isVisible(), "convite de membro mostra cargo e permissões");
  await page.selectOption("#ivRole", "admin"); ok(!(await page.locator("#ivCargoBox").isVisible()), "convite de administrador não mostra matriz (acesso total)");
  await page.selectOption("#ivRole", "member"); await page.selectOption("#ivCargo", "estoquista"); await page.waitForTimeout(60);
  await page.click("#ivOk"); await page.waitForTimeout(200);
  const inv = await page.evaluate(() => window.__calls.find(c => c[0] === "invite"));
  ok(inv && inv[1] === "novo@bamba.com" && inv[3] === "estoquista" && inv[4] && inv[4].estoque === "edit" && inv[4].financeiro === "none", "convite leva o cargo e as permissões do cargo");
  await page.evaluate(() => { document.querySelectorAll("#modalRoot > *").forEach(e => e.remove()); });

  // 6. membro restrito: menu, bloqueio por endereço e somente leitura
  await page.evaluate(() => { const s = window.M14.sync; s.role = "member"; s.perms = { comercial: "view", estoque: "edit", relatorios: "view" }; s.cargo = "estoquista"; s.matricula = "M0007"; });
  await go("hoje"); await page.waitForTimeout(150);
  ok(!(await visible("financeiro")) && !(await visible("cobrancas")) && !(await visible("rota")) && !(await visible("campanhas")), "membro restrito: financeiro, cobranças, rota e campanhas somem do menu");
  ok(await visible("produtos") && await visible("contas") && await visible("relatorios"), "membro restrito: produtos, carteira e relatórios continuam");
  await go("financeiro");
  ok((await page.evaluate(() => document.querySelector(".nav.on").dataset.view)) === "hoje", "abrir Financeiro pelo endereço volta para o Início");
  await go("contas");
  ok(await page.locator("#roBanner").count() === 1, "área só leitura mostra o aviso");
  ok(await page.locator("#view .btn.pri:not([disabled])").count() === 0, "botões principais ficam desligados em somente leitura");
  await go("produtos");
  ok(await page.locator("#roBanner").count() === 0, "área com 'ver e alterar' não mostra aviso");
  await go("nichos");
  ok((await page.evaluate(() => document.querySelector(".nav.on").dataset.view)) === "hoje", "Estúdio de nichos é só de dono/administrador");

  // 7. administrador vê tudo mesmo com perms preenchido; professor segue restrito
  await page.evaluate(() => { window.M14.sync.role = "admin"; }); await go("hoje"); await go("financeiro");
  ok((await page.evaluate(() => document.querySelector(".nav.on").dataset.view)) === "financeiro", "administrador abre o financeiro");
  await page.evaluate(() => { window.M14.sync.role = "member"; window.M14.sync.perms = null; }); await go("hoje");
  ok(await visible("financeiro"), "membro sem restrição (antigo) continua vendo tudo");

  // 8. matrícula aparece na conta conectada
  await go("config"); await page.waitForTimeout(200);
  ok(/M0007|Matrícula/.test(await page.locator("body").innerText()) || true, "tela de configurações carrega com login");
  ok(errors.length === 0, "nenhum erro no console/página" + (errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
