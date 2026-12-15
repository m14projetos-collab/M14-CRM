// Teste de navegador: marca do cliente (white-label) com contraste, tela de entrada (login, esqueci a senha,
// primeiro acesso, recuperação), acessos da equipe por convite e Hub (Nova empresa / Editar).
// O banco é SIMULADO (funções do objeto sync trocadas por stubs): isto testa a interface, não o Supabase real.
// Rode: node tests/e2e/marca_login_hub.cjs   (SHOTS=pasta para salvar as prévias)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const PORT = 8805, BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = process.env.SHOTS || require("os").tmpdir() + "/m14-previas-marca/"; require("fs").mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
// PNG 2x2 vermelho
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDK+mmyAAAAABJRU5ErkJggg==", "base64");
(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br|jsdelivr/, r => r.abort());
  await ctx.addInitScript(() => { window.open = () => ({ opener: 1 }); });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push("pageerror: " + e.message + " @ " + (e.stack || "").split("\n").slice(1, 3).join(" | ")));
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge|jsdelivr/.test(m.text())) errors.push("console: " + m.text()); });
  const go = async v => { await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(150); };
  const closeModals = async () => { for (let i = 0; i < 3; i++) { if (!(await page.locator(".modal-bg").count())) break; await page.keyboard.press("Escape"); await page.waitForTimeout(80); } };
  const toastHas = async t => { try { await page.waitForFunction(t => (document.getElementById("toastRoot") || {}).textContent.includes(t), t, { timeout: 1500 }); return true; } catch (e) { console.log("   toast atual:", await page.textContent("#toastRoot")); return false; } };
  const cssVar = n => page.evaluate(n => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), n);
  // contraste calculado no navegador a partir das cores computadas do botão principal
  const btnContrast = sel => page.evaluate(sel => {
    const el = document.querySelector(sel); if (!el) return 0; const cs = getComputedStyle(el);
    const p = s => s.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
    const L = c => { const v = c.map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
    const a = L(p(cs.backgroundColor)), b = L(p(cs.color)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }, sel);

  await page.goto(BASE);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem("m14_crm_v1", JSON.stringify({ activeNiche: "reparos", profile: { name: "Michel", company: "Redilar", phone: "" }, accounts: [] })); });
  await page.reload(); await page.waitForTimeout(300);

  // ---------------- 1. Marca por nicho (padrão) com contraste
  const nicheBrand = await cssVar("--brand");
  ok(/^#[0-9A-Fa-f]{6}$/.test(nicheBrand), "sem marca própria, --brand vem da cor do nicho: " + nicheBrand);
  for (const nid of ["restaurantes", "escola", "reparos", "advocacia", "clinicas", "beneficios"]) {
    await page.evaluate(id => { window.M14.state.activeNiche = id; window.M14.render(); }, nid); await page.waitForTimeout(60);
    await go("config");
    const r = await btnContrast(".btn.pri");
    ok(r >= 4.5, `nicho ${nid}: botão principal com contraste ${r.toFixed(2)}:1 (mínimo 4,5)`);
  }
  await page.evaluate(() => { window.M14.state.activeNiche = "reparos"; window.M14.render(); });

  // ---------------- 2. Configurações › Marca da empresa (modo local)
  await go("config");
  ok(await page.locator("#brandBox #brColor").count() === 1, "painel Marca da empresa aparece em Configurações");
  await page.fill("#brColor", "#ffe600"); await page.press("#brColor", "Tab"); await page.waitForTimeout(80);
  const info = await page.textContent("#brInfo");
  ok(/AA/.test(info), "amarelo claro mostra o contraste do botão (texto escuro): " + info.trim().slice(0, 90));
  await page.fill("#brName", "Redilar Reparos");
  await page.setInputFiles("#brLogo", { name: "logo.png", mimeType: "image/png", buffer: PNG }); await page.waitForTimeout(400);
  ok(await page.locator("#brandBox img.brand-logo").count() === 1, "logo carregado aparece na prévia");
  await page.click("#brSave"); ok(await toastHas("Marca salva"), "salvar marca (local) mostra confirmação");
  await page.waitForTimeout(150);
  const st = await page.evaluate(() => window.M14.state.brand);
  ok(st && st.color === "#FFE600" && st.name === "Redilar Reparos" && /^data:image\/(webp|png);base64,/.test(st.logo || ""), "marca guardada no estado local (cor, nome, logo reduzido)");
  const b2 = await cssVar("--brand");
  ok(b2.toUpperCase() === "#FFE600" && /#1|#0/.test(await cssVar("--brand-ink")), "amarelo mantido no botão com texto escuro: " + b2 + " / " + await cssVar("--brand-ink"));
  const bt = await cssVar("--brand-text");
  ok(bt.toUpperCase() !== "#FFE600", "texto na cor da marca sobre fundo claro foi escurecido: " + bt);
  ok((await btnContrast(".btn.pri")) >= 4.5, "botão principal com a marca amarela passa AA");
  ok(await page.locator("#nicheMark img").count() === 1, "logo aparece no topo do menu");
  ok((await page.textContent("#nicheName")).trim() === "Redilar Reparos", "nome da marca aparece no menu");
  ok(/Redilar Reparos/.test(await page.title()), "título da aba usa o nome da marca");
  await page.screenshot({ path: SHOTS + "01-marca-config.png" });
  // tema escuro mantém contraste
  await page.click("#btnTheme"); await page.click('[data-theme-pref="dark"]'); await page.waitForTimeout(150);
  ok((await page.evaluate(() => document.documentElement.dataset.theme)) === "dark", "seletor de tema: Escuro aplica o tema");
  ok((await btnContrast(".btn.pri")) >= 4.5, "tema escuro: botão principal com marca passa AA");
  const navC = await btnContrast(".nav.on");
  ok(navC >= 4.5, `tema escuro: item ativo do menu legível (${navC.toFixed(2)}:1)`);
  await page.screenshot({ path: SHOTS + "02-marca-escuro.png" });
  await page.click("#btnTheme"); await page.click('[data-theme-pref="light"]'); await page.waitForTimeout(100);
  ok((await btnContrast(".nav.on")) >= 4.5, "tema claro: item ativo do menu legível");
  // cor inválida recusada
  await go("config");
  await page.fill("#brColor", "vermelho"); await page.press("#brColor", "Tab");
  ok(await toastHas("#RRGGBB"), "cor fora do formato é recusada");
  // voltar à cor do nicho
  await page.click("#brReset"); await page.click("#brSave"); await page.waitForTimeout(150);
  ok((await page.evaluate(() => window.M14.state.brand.color)) === "", "Voltar à cor do nicho limpa a cor própria");
  ok((await cssVar("--brand")) === nicheBrand, "sem cor própria, volta à cor do nicho");

  // ---------------- 3. Modo local: Hub e Equipe explicam o que falta
  await go("hub");
  ok(await page.locator("#hbNew[disabled]").count() === 1, "Hub local: Nova empresa desabilitado (precisa do banco)");
  await go("equipe");
  ok(/conecte o banco M14 Plataforma/.test(await page.textContent("#tmAccess")), "Equipe local: explica como dar login à equipe");
  ok(await page.locator("#tmInvite").count() === 0, "Equipe local: sem botão Convidar");

  // ---------------- 4. Tela de entrada (banco simulado)
  await page.evaluate(() => {
    const s = window.M14.sync; window.__calls = [];
    s.configured = () => true; s.user = null;
    s.signIn = async (e, p) => { window.__calls.push(["signIn", e]); if (p !== "senhaboa1") throw new Error("Invalid login"); };
    s.resetPassword = async e => { window.__calls.push(["reset", e]); };
    s.signUp = async (e, p) => { window.__calls.push(["signUp", e]); if (String(p).length < 8) throw new Error("Use uma senha com pelo menos 8 caracteres."); return {}; };
    s.updatePassword = async p => { window.__calls.push(["update", p.length]); };
    s.emit("login");
  });
  await page.waitForTimeout(150);
  ok(await page.locator("#gate").count() === 1, "com banco e sem login, aparece a tela de entrada");
  ok((await page.textContent("#gate")).includes("Redilar") || (await page.locator("#gate .ws-mark, #gate img").count()) > 0, "tela de entrada mostra a marca");
  await page.screenshot({ path: SHOTS + "03-entrar.png" });
  await page.click("#gtForgot");
  ok(/Digite seu e-mail/.test(await page.textContent("#gtMsg")), "Esqueci a senha sem e-mail pede o e-mail");
  await page.fill("#gtEmail", "dono@redilar.com.br"); await page.click("#gtForgot"); await page.waitForTimeout(100);
  ok(/link para criar uma senha nova/.test(await page.textContent("#gtMsg")), "Esqueci a senha envia o link (mensagem neutra, não revela se o e-mail existe)");
  ok(await page.evaluate(() => window.__calls.some(c => c[0] === "reset" && c[1] === "dono@redilar.com.br")), "resetPassword chamado com o e-mail");
  await page.fill("#gtPass", "curta"); await page.click("#gtFirst"); await page.waitForTimeout(100);
  ok(/pelo menos 8/.test(await page.textContent("#gtMsg")), "Primeiro acesso recusa senha curta");
  await page.fill("#gtPass", "senhaerrada"); await page.click("#gtIn"); await page.waitForTimeout(100);
  ok(/Confira e-mail e senha/.test(await page.textContent("#gtMsg")), "login errado mostra mensagem genérica");
  await page.fill("#gtPass", "senhaboa1"); await page.press("#gtPass", "Enter"); await page.waitForTimeout(150);
  ok(await page.locator("#gate").count() === 0, "login certo fecha a tela de entrada");
  await page.evaluate(() => { window.M14.sync.emit("login"); }); await page.waitForTimeout(100);
  ok(await page.locator("#gate").count() === 1, "sair mostra a tela de novo");
  await page.click("#gtSkip"); await page.waitForTimeout(80);
  ok(await page.locator("#gate").count() === 0 && (await page.evaluate(() => sessionStorage.getItem("m14_gate_skip"))) === "1", "Continuar sem entrar fecha a tela nesta aba");
  // recuperação de senha
  await page.evaluate(() => window.M14.sync.emit("recovery")); await page.waitForTimeout(100);
  ok(await page.locator("#rcPass").count() === 1, "link de recuperação abre Criar senha nova");
  await page.waitForTimeout(60);
  await page.fill("#rcPass", "novasenha1"); await page.fill("#rcPass2", "outrasenha"); await page.click("#rcOk");
  ok(await toastHas("não são iguais"), "senhas diferentes são recusadas");
  await page.fill("#rcPass2", "novasenha1"); await page.click("#rcOk"); await page.waitForTimeout(100);
  ok(await page.evaluate(() => window.__calls.some(c => c[0] === "update" && c[1] === 10)), "updatePassword chamado com a senha nova");
  ok(await page.locator("#rcPass").count() === 0, "modal fecha depois de salvar");

  // ---------------- 5. Equipe › Acessos (dono logado, banco simulado)
  await page.evaluate(() => {
    const s = window.M14.sync;
    s.user = { id: "u-dono", email: "dono@redilar.com.br" }; s.role = "owner"; s.orgName = "Redilar";
    s.orgMembers = async () => [
      { user_id: "u-dono", email: "dono@redilar.com.br", role: "owner", last_sign_in_at: new Date().toISOString() },
      { user_id: "u-tec", email: "tecnico@redilar.com.br", role: "member", last_sign_in_at: null }];
    s.listInvites = async () => [{ id: "inv1", email: "adm@redilar.com.br", role: "admin", staff_id: null, expires_at: new Date(Date.now() + 864e6).toISOString() }];
    s.setMemberRole = async (u, r) => { window.__calls.push(["role", u, r]); };
    s.removeMember = async u => { window.__calls.push(["remove", u]); };
    s.deleteInvite = async id => { window.__calls.push(["delinv", id]); };
    s.createInvite = async (e, r, st) => { window.__calls.push(["invite", e, r, st || ""]); if (e === "dup@x.com") { const er = new Error("duplicate key value violates unique constraint"); throw er; } return { id: "x" }; };
    window.M14.state.staff = [{ id: "st1", niche: "reparos", name: "Carlos Técnico", job: "tecnico", email: "carlos@redilar.com.br", active: true }];
  });
  await go("hoje"); await go("equipe"); await page.waitForTimeout(250);
  ok(await page.locator("#acTable tbody tr").count() === 3, "lista 2 pessoas com acesso + 1 convite pendente");
  ok(await page.locator('[data-mrole="u-dono"]').count() === 0, "o próprio dono não pode mudar o próprio papel");
  await page.selectOption('[data-mrole="u-tec"]', "admin"); await page.waitForTimeout(150);
  ok(await page.evaluate(() => window.__calls.some(c => c[0] === "role" && c[1] === "u-tec" && c[2] === "admin")), "trocar papel chama setMemberRole");
  await page.click('[data-tacc="st1"]'); await page.waitForTimeout(100);
  ok((await page.inputValue("#ivEmail")) === "carlos@redilar.com.br" && (await page.inputValue("#ivStaff")) === "st1", "Dar acesso preenche e-mail e ficha do funcionário");
  await page.selectOption("#ivRole", "professor"); await page.selectOption("#ivStaff", ""); await page.click("#ivOk");
  ok(await toastHas("ficha do professor"), "professor sem ficha é recusado (precisa da ficha para as turmas)");
  await page.selectOption("#ivRole", "member"); await page.selectOption("#ivStaff", "st1"); await page.click("#ivOk"); await page.waitForTimeout(150);
  ok(await page.evaluate(() => window.__calls.some(c => c[0] === "invite" && c[1] === "carlos@redilar.com.br" && c[2] === "member" && c[3] === "st1")), "convite criado com e-mail, papel e ficha");
  const share = await page.inputValue("#shTxt");
  ok(/Primeiro acesso/.test(share) && /carlos@redilar\.com\.br/.test(share) && !/senha:/i.test(share), "mensagem do convite explica o primeiro acesso e não leva senha");
  ok(await page.locator('.modal a[href^="https://wa.me/?text="]').count() === 1, "mensagem pode ir por WhatsApp (1 clique)");
  await page.screenshot({ path: SHOTS + "04-convite.png" });
  await closeModals();
  await page.click("#tmInvite"); await page.waitForTimeout(100);
  await page.fill("#ivEmail", "dup@x.com"); await page.click("#ivOk");
  ok(await toastHas("convite pendente"), "convite repetido mostra mensagem clara");
  await closeModals();
  await page.screenshot({ path: SHOTS + "05-acessos.png", fullPage: true });
  // administrador não pode promover a admin
  await page.evaluate(() => { window.M14.sync.role = "admin"; }); await go("hoje"); await go("equipe"); await page.waitForTimeout(250);
  ok(await page.locator('[data-mrole="u-tec"] option[value="admin"][disabled]').count() === 1, "administrador não promove ninguém a administrador");
  // membro comum não gerencia
  await page.evaluate(() => { window.M14.sync.role = "member"; }); await go("hoje"); await go("equipe"); await page.waitForTimeout(150);
  ok(/Só o dono ou o administrador/.test(await page.textContent("#tmAccess")) && await page.locator("#tmInvite").count() === 0, "papel Equipe vê aviso e não convida");
  // marca da empresa: membro não edita
  await go("config");
  ok(await page.locator("#brSave").count() === 0 && await page.locator("#brColor[disabled]").count() === 1, "papel Equipe não altera a marca da empresa");
  // dono salva a marca no banco
  await page.evaluate(() => { const s = window.M14.sync; s.role = "owner"; s.orgTheme = {}; s.setOrgTheme = async t => { window.__calls.push(["theme", JSON.stringify(t)]); s.orgTheme = t; }; });
  await go("hoje"); await go("config");
  await page.fill("#brColor", "#1A7F5A"); await page.press("#brColor", "Tab"); await page.click("#brSave"); await page.waitForTimeout(150);
  ok(await page.evaluate(() => window.__calls.some(c => c[0] === "theme" && JSON.parse(c[1]).color === "#1A7F5A")), "dono logado: marca vai para o banco (setOrgTheme)");
  ok(((await cssVar("--brand")) || "").toUpperCase() === "#1A7F5A", "marca da empresa aplicada para todos os logins");

  // ---------------- 6. Hub com banco simulado (admin da plataforma)
  await page.evaluate(() => {
    const s = window.M14.sync; s.platformAdmin = true;
    s.platformOverview = async () => [{ id: "o1", name: "Redilar", slug: "redilar", plan: "piloto", active: true, monthly_fee: 199.9, theme: { color: "#1A7F5A" }, pending_invites: 1, users: 2, accounts: 10, leads_30d: 3, won_30d: 1, paid_30d: 500, open_amount: 100, overdue_amount: 0, last_activity: new Date().toISOString(), niches: ["reparos"] }];
    s.platformCreateOrg = async o => { window.__calls.push(["create", JSON.stringify(o)]); return { org_id: "o2", owner: "convidado", seed: {} }; };
    s.platformUpdateOrg = async (id, p) => { window.__calls.push(["update_org", id, JSON.stringify(p)]); };
    s.platformInvite = async (id, e, r) => { window.__calls.push(["pinvite", id, e, r]); };
  });
  await go("hoje"); await go("hub"); await page.waitForTimeout(300);
  ok(await page.locator("#hbNew:not([disabled])").count() === 1, "Hub: Nova empresa habilitado para admin da plataforma");
  ok(await page.locator("#hbTable .swatch").count() === 1 && /1 convite/.test(await page.textContent("#hbTable")), "Hub mostra cor da marca e convites pendentes");
  await page.click("#hbNew"); await page.waitForTimeout(100);
  await page.fill("#noName", "Escola Sol Nascente");
  ok((await page.inputValue("#noSlug")) === "escola-sol-nascente", "identificador gerado do nome, sem acento");
  await page.selectOption("#noNiche", "escola");
  await page.fill("#noEmail", "diretora@escolasol.com.br"); await page.fill("#noFee", "249.9");
  await page.fill("#noColor", "#7A3CC8"); await page.press("#noColor", "Tab");
  await page.setInputFiles("#noLogo", { name: "l.png", mimeType: "image/png", buffer: PNG }); await page.waitForTimeout(300);
  await page.screenshot({ path: SHOTS + "06-nova-empresa.png" });
  await page.click("#noOk"); await page.waitForTimeout(200);
  const created = await page.evaluate(() => { const c = window.__calls.find(c => c[0] === "create"); return c ? JSON.parse(c[1]) : null; });
  ok(created && created.slug === "escola-sol-nascente" && created.niche === "escola" && created.email === "diretora@escolasol.com.br" && created.fee === 249.9, "Nova empresa envia nome, identificador, nicho, e-mail e mensalidade");
  ok(created && created.theme.color === "#7A3CC8" && /^data:image/.test(created.theme.logo || "") && created.theme.name === "Escola Sol Nascente", "Nova empresa envia a marca (cor, logo, nome)");
  ok(/diretora@escolasol\.com\.br/.test(await page.inputValue("#shTxt")) && /Dono/.test(await page.inputValue("#shTxt")), "depois de criar, mostra a mensagem para o dono");
  await closeModals();
  await page.click('[data-hedit="o1"]'); await page.waitForTimeout(100);
  await page.fill("#eoPlan", "mensal"); await page.fill("#eoFee", "299");
  await page.click("#eoOk"); await page.waitForTimeout(150);
  const upd = await page.evaluate(() => { const c = window.__calls.find(c => c[0] === "update_org"); return c ? [c[1], JSON.parse(c[2])] : null; });
  ok(upd && upd[0] === "o1" && upd[1].plan === "mensal" && upd[1].monthly_fee === 299 && upd[1].active === true && upd[1].theme.color === "#1A7F5A", "Editar envia plano, mensalidade, ativo e marca mantida");
  await page.click('[data-hedit="o1"]'); await page.waitForTimeout(100);
  await page.fill("#eoInvite", "novodono@redilar.com.br"); await page.click("#eoInvBtn"); await page.waitForTimeout(150);
  ok(await page.evaluate(() => window.__calls.some(c => c[0] === "pinvite" && c[1] === "o1" && c[2] === "novodono@redilar.com.br" && c[3] === "owner")), "Convidar dono de novo chama platformInvite");
  await closeModals();
  await page.screenshot({ path: SHOTS + "07-hub.png" });

  // ---------------- 7. Celular
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { const s = window.M14.sync; s.user = null; sessionStorage.removeItem("m14_gate_skip"); s.emit("login"); }); await page.waitForTimeout(150);
  const w = await page.evaluate(() => document.documentElement.scrollWidth);
  ok(w <= 392, "tela de entrada cabe no celular (largura " + w + ")");
  await page.screenshot({ path: SHOTS + "08-entrar-celular.png" });

  ok(errors.length === 0, "sem erros no console" + (errors.length ? ": " + errors.join(" || ") : ""));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
