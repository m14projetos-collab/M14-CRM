// Teste de navegador: Equipe, Turmas e presença (Escola), consentimento do responsável e Hub M14.
// Modo local (sem banco). Rode: node tests/e2e/equipe_presenca_hub.cjs   (SHOTS=pasta para salvar as prévias)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const PORT = 8804, BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = process.env.SHOTS || require("os").tmpdir() + "/m14-previas-equipe/"; require("fs").mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const iso = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const dayAgo = k => { const d = new Date(); d.setDate(d.getDate() - k); return iso(d); };
(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br/, r => r.abort());
  await ctx.addInitScript(() => { window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return { opener: 1 }; }; });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push("pageerror: " + e.message + " @ " + (e.stack || "").split("\n").slice(1, 3).join(" | ")));
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge/.test(m.text())) errors.push("console: " + m.text()); });
  const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.M14.state)));
  const go = async v => { await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(150); };
  const closeModals = async () => { for (let i = 0; i < 3; i++) { if (!(await page.locator(".modal-bg").count())) break; await page.keyboard.press("Escape"); await page.waitForTimeout(80); } };
  const toastHas = async t => { try { await page.waitForFunction(t => (document.getElementById("toastRoot") || {}).textContent.includes(t), t, { timeout: 1500 }); return true; } catch (e) { console.log("   toast atual:", await page.textContent("#toastRoot")); return false; } };

  const now = new Date().toISOString(), old = new Date(Date.now() - 20 * 86400000).toISOString();
  await page.goto(BASE);
  await page.evaluate(({ now, old, past }) => {
    localStorage.setItem("m14_crm_v1", JSON.stringify({ activeNiche: "escola", profile: { name: "Michel", company: "Escola Sol", phone: "" },
      accounts: [
        { id: "fam-1", niche: "escola", name: "Família Costa", phone: "(21) 97777-1111", stage: 6, custom: {}, created_at: now, updated_at: now },
        { id: "fam-2", niche: "escola", name: "Família Lima", phone: "(21) 97777-2222", stage: 6, custom: {}, created_at: now, updated_at: now },
        { id: "rep-1", niche: "reparos", name: "Carla Mendes", phone: "(21) 98888-1111", stage: 6, custom: {}, created_at: old, updated_at: old }],
      activities: [],
      charges: [{ id: "ch-1", niche: "reparos", account_id: "rep-1", description: "Reparo", amount: 300, due_date: past, status: "aberta", created_at: old, updated_at: old },
                { id: "ch-2", niche: "escola", account_id: "fam-1", description: "Mensalidade", amount: 900, due_date: "2099-01-10", status: "aberta", created_at: now, updated_at: now }],
      students: [
        { id: "s1", account_id: "fam-1", name: "Ana Costa", status: "ativo", custom: {} },
        { id: "s2", account_id: "fam-2", name: "Bruno Lima", status: "ativo", custom: {} },
        { id: "s3", account_id: "fam-1", name: "Caio Costa", status: "ativo", custom: {} },
        { id: "s4", account_id: "fam-2", name: "Duda Lima", status: "transferido", custom: {} }] }));
  }, { now, old, past: dayAgo(30) });
  await page.reload(); await page.waitForTimeout(300);

  // 0. menus
  ok(await page.locator('.nav[data-view="equipe"]').isVisible(), "menu Equipe visível");
  ok(await page.locator('.nav[data-view="presenca"]').isVisible(), "menu Turmas e presença visível na Escola");
  ok(await page.locator('.nav[data-view="hub"]').isVisible(), "menu Hub M14 visível");
  ok(await page.locator('.nav[data-view="presenca"] use').getAttribute("href") === "#i-checklist", "ícone de linha (sem emoji)");

  // 1. Equipe
  await go("equipe");
  ok((await page.textContent("#view")).includes("Nenhum funcionário"), "equipe vazia orienta o cadastro");
  await page.click("#tmNew"); await page.waitForTimeout(80); await page.fill("#sfName", "Ana Professora"); await page.fill("#sfEmail", "ana@escola");
  await page.click("#sfOk"); await page.waitForTimeout(80);
  ok(await toastHas("E-mail inválido"), "e-mail inválido é recusado");
  await page.fill("#sfEmail", "ana@escolasol.com"); await page.fill("#sfHours", "20"); await page.fill("#sfPhone", "(21) 96666-1111");
  await page.click("#sfOk"); await page.waitForSelector(".modal-bg", { state: "detached" });
  await page.click("#tmNew"); await page.waitForSelector("#sfHours"); await page.waitForTimeout(80); await page.fill("#sfName", "Beto Secretaria"); await page.selectOption("#sfJob", "secretaria"); await page.selectOption("#sfContract", "pj");
  await page.fill("#sfHours", "90"); await page.click("#sfOk"); await page.waitForTimeout(80);
  ok(await toastHas("de 0 a 80"), "carga horária acima de 80h é recusada");
  await page.fill("#sfHours", "40"); await page.click("#sfOk"); await page.waitForTimeout(100);
  let st = await S();
  ok(st.staff.length === 2 && st.staff.every(s => s.id && s.niche === "escola"), "2 funcionários salvos com id e nicho");
  const ana = st.staff.find(s => s.name === "Ana Professora");
  ok(ana.job === "professor" && ana.contract === "clt" && ana.weekly_hours === 20, "função, vínculo e horas salvos");
  ok((await page.textContent("#view")).includes("60") , "soma de horas por semana (60)");
  ok(await page.locator("#tmTable a.icon-btn.wa").count() === 1, "WhatsApp só para quem tem telefone");
  await page.screenshot({ path: SHOTS + "01_equipe.png" });

  // 2. Turmas
  await go("presenca");
  ok((await page.textContent("#view")).includes("Crie as turmas primeiro"), "chamada sem turma orienta");
  await page.click('[data-pt="turmas"]'); await page.waitForTimeout(80);
  await page.click("#tuNew"); await page.waitForTimeout(80); await page.fill("#tuName", "5º ano A"); await page.fill("#tuGrade", "5º ano"); await page.selectOption("#tuShift", "manha");
  const opts = await page.locator("#tuTeacher option").allTextContents();
  ok(opts.includes("Ana Professora") && !opts.includes("Beto Secretaria"), "só professores e coordenação na lista de professor");
  await page.selectOption("#tuTeacher", { label: "Ana Professora" }); await page.click("#tuOk"); await page.waitForTimeout(100);
  st = await S(); const turma = st.classes[0];
  ok(st.classes.length === 1 && turma.teacher_id === ana.id && turma.school_year === new Date().getFullYear(), "turma salva com professor e ano letivo");
  await page.click(`[data-tus="${turma.id}"]`); await page.waitForTimeout(80);
  ok(await page.locator("[data-cs]").count() === 3, "só alunos ativos aparecem para entrar na turma (3)");
  ok(await page.locator(".check-list .tag.warn").count() === 3, "aviso de consentimento pendente nos 3 alunos");
  for (const id of ["s1", "s2", "s3"]) await page.check(`[data-cs="${id}"]`);
  await page.click("#csOk"); await page.waitForTimeout(100);
  st = await S();
  ok(["s1", "s2", "s3"].every(id => st.students.find(s => s.id === id).class_id === turma.id), "alunos ligados à turma");
  ok((await page.locator("#view td.num").first().textContent()).trim() === "3", "turma mostra 3 alunos");
  await page.screenshot({ path: SHOTS + "02_turmas.png" });

  // 3. Consentimento do responsável no aluno (LGPD art. 14)
  await go("alunos");
  ok(await page.locator("#view .tag.warn", { hasText: "sem consentimento" }).count() >= 3, "lista de alunos sinaliza sem consentimento");
  await page.click('[data-se="s1"]'); await page.waitForTimeout(100);
  ok(await page.inputValue("#stClassId") === turma.id, "ficha do aluno mostra a turma da chamada");
  await page.check("#stConsent"); await page.click("#stOk"); await page.waitForTimeout(80);
  ok(await toastHas("quem autorizou"), "consentimento exige o nome de quem autorizou");
  await page.fill("#stConsentBy", "Marina Costa (mãe)");
  await page.screenshot({ path: SHOTS + "03_aluno_consentimento.png" });
  await page.click("#stOk"); await page.waitForTimeout(120); await closeModals();
  st = await S(); const s1 = st.students.find(s => s.id === "s1");
  ok(s1.guardian_consent_at && s1.guardian_consent_by === "Marina Costa (mãe)" && s1.class_id === turma.id, "consentimento registrado com data e nome; turma mantida");

  // 4. Chamada
  await page.evaluate(({ cid, days }) => {
    const st = window.M14.state; const mk = (sid, day, status) => st.attendance.push({ id: sid + day, niche: "escola", class_id: cid, student_id: sid, day, status, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    days.forEach((d, i) => { mk("s1", d, "presente"); mk("s2", d, i < 3 ? "falta" : "presente"); mk("s3", d, i === 0 ? "falta" : (i === 1 ? "atraso" : "presente")); });
    window.M14.render();
  }, { cid: turma.id, days: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(dayAgo) });
  await go("presenca"); await page.click('[data-pt="chamada"]'); await page.waitForTimeout(80);
  ok(await page.locator(".call-row").count() === 3, "chamada lista os 3 alunos da turma");
  ok((await page.textContent("#view")).includes("chamada não lançada"), "mostra que a chamada de hoje não foi lançada");
  await page.click("#caSave"); await page.waitForTimeout(80);
  ok(await toastHas("Falta marcar 3"), "não salva chamada incompleta");
  await page.click("#caAll"); await page.click('.call-row[data-sid="s2"] [data-st="falta"]');
  ok((await page.textContent("#caCount")).includes("3 de 3"), "contador de marcados");
  await page.screenshot({ path: SHOTS + "04_chamada.png" });
  await page.click("#caSave"); await page.waitForTimeout(100);
  st = await S(); const today = iso(new Date());
  const todays = st.attendance.filter(a => a.day === today);
  ok(todays.length === 3 && todays.find(a => a.student_id === "s2").status === "falta" && todays.every(a => a.staff_id === ana.id), "chamada salva (3 registros, professor ligado)");
  await page.click('.call-row[data-sid="s2"] [data-st="justificada"]'); await page.click("#caSave"); await page.waitForTimeout(100);
  st = await S();
  ok(st.attendance.filter(a => a.day === today).length === 3 && st.attendance.find(a => a.day === today && a.student_id === "s2").status === "justificada", "corrigir a chamada atualiza sem duplicar");
  ok(await toastHas("1 registro"), "só o registro alterado é gravado");
  const far = new Date(); far.setDate(far.getDate() + 5);
  await page.fill("#caDay", iso(far)); await page.dispatchEvent("#caDay", "change"); await page.waitForTimeout(80);
  ok(await toastHas("antecedência"), "chamada no futuro (mais de 1 dia) é recusada");

  // 5. Relatório
  await page.click('[data-pt="relatorio"]'); await page.waitForTimeout(80);
  await page.fill("#rpFrom", dayAgo(15)); await page.dispatchEvent("#rpFrom", "change"); await page.waitForTimeout(100);
  const rowOf = async name => (await page.locator("#rpTable tr", { hasText: name }).textContent()) || "";
  const rb = await rowOf("Bruno Lima"), ra = await rowOf("Ana Costa"), rc = await rowOf("Caio Costa");
  ok(/63,6%/.test(rb) && rb.includes("abaixo de 75%") && rb.includes("Conselho Tutelar"), "Bruno: 63,6% (4 faltas em 11), alerta 75% e Conselho Tutelar");
  ok(/100%/.test(ra) && !ra.includes("Conselho"), "Ana: 100%, sem alerta");
  ok(/90,9%/.test(rc) && rc.includes("Conselho Tutelar") && !rc.includes("abaixo de 75%"), "Caio: 90,9% (atraso conta como presença), só aviso ao Conselho (faltas > 7,5%)");
  ok((await page.textContent("#view")).includes("7,5% das aulas"), "regra do Conselho Tutelar explicada (30% de 25%)");
  await page.evaluate(() => { document.getElementById("toastRoot").innerHTML = ""; });
  await page.screenshot({ path: SHOTS + "05_relatorio.png", fullPage: true });
  await page.uncheck("#rpJust"); await page.waitForTimeout(100);
  ok(/70%/.test(await rowOf("Bruno Lima")), "sem contar a justificada: Bruno 70% (3 faltas em 10)");
  await page.check("#rpJust"); await page.waitForTimeout(80);
  await page.selectOption("#rpTeacher", ana.id); await page.waitForTimeout(80);
  ok(await page.locator("#rpTable tbody tr").count() === 3, "filtro por professor");
  await page.fill("#rpFrom", today); await page.dispatchEvent("#rpFrom", "change"); await page.waitForTimeout(80);
  ok(/0%/.test(await rowOf("Bruno Lima")) && (await page.textContent("#view")).includes("1 chamadas"), "filtro por período (só hoje)");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#rpCsv")]);
  const csv = require("fs").readFileSync(await dl.path(), "utf8");
  ok(/frequencia_pct/.test(csv) && /Bruno Lima/.test(csv) && dl.suggestedFilename().startsWith("frequencia-"), "planilha de frequência exportada");

  // 6. Hub M14 (demonstração local)
  await go("hub");
  ok((await page.textContent("#view")).includes("Demonstração local"), "hub explica o modo demonstração");
  const hrows = await page.locator("#hbTable tbody tr").allTextContents();
  ok(hrows.length === 2, "hub lista 2 empresas (nichos com clientes)");
  const rep = hrows.find(t => t.includes("Reparos")) || "";
  ok(rep.includes("Vermelho") && /sem uso há (19|20) dias/.test(rep) && rep.includes("300"), "Reparos vermelho (sem uso há 20 dias) e R$ 300 vencido");
  const esc = hrows.find(t => t.includes("Escola")) || "";
  ok(esc.includes("Verde"), "Escola verde (em uso, leads e carteira em dia)");
  await page.fill('[data-fee="escola"]', "199.90"); await page.dispatchEvent('[data-fee="escola"]', "change"); await page.waitForTimeout(100);
  ok((await page.locator(".metric").first().textContent()).includes("199,90"), "receita mensal M14 soma a mensalidade (R$ 199,90)");
  ok(!(await page.textContent("#view")).includes("97777"), "hub não mostra telefones de clientes finais");
  await page.evaluate(() => { document.getElementById("toastRoot").innerHTML = ""; });
  await page.screenshot({ path: SHOTS + "06_hub.png", fullPage: true });

  // 7. Login de professor: só Turmas e presença
  await page.evaluate(() => { window.M14.sync.role = "professor"; location.hash = "financeiro"; window.M14.render(); });
  await page.waitForTimeout(200);
  const vis = await page.$$eval(".nav", bs => bs.filter(b => !b.classList.contains("hidden") && b.offsetParent).map(b => b.dataset.view));
  ok(vis.join(",") === "presenca,config", "professor vê só Turmas e presença e Configurações (" + vis.join(",") + ")");
  ok((await page.textContent("#view h1")) === "Turmas e presença" && !(await page.locator('[data-pt="turmas"]').count()), "professor cai na chamada, sem aba Turmas");
  await page.evaluate(() => { window.M14.sync.role = ""; window.M14.render(); });

  // 8. Fora da Escola: sem Turmas e presença; Equipe por nicho
  await page.evaluate(() => { window.M14.state.activeNiche = "reparos"; location.hash = "equipe"; window.M14.render(); });
  await page.waitForTimeout(150);
  ok(await page.locator('.nav[data-view="presenca"]').isHidden(), "Turmas e presença escondido fora da Escola");
  ok((await page.textContent("#view")).includes("Nenhum funcionário"), "equipe é separada por nicho");
  await page.evaluate(() => { window.M14.state.activeNiche = "escola"; window.M14.render(); });

  // 9. Celular
  await page.setViewportSize({ width: 390, height: 844 });
  await go("presenca"); await page.click('[data-pt="chamada"]'); await page.waitForTimeout(120);
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  ok(sw <= 391, "chamada cabe na tela do celular (" + sw + "px)");
  await page.screenshot({ path: SHOTS + "07_chamada_celular.png" });

  ok(errors.length === 0, "sem erros no console" + (errors.length ? ": " + errors.join(" || ") : ""));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
