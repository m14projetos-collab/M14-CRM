// Teste de navegador do nicho Bamba · Rota Zona Sul e da tela Rota de visitas.
// Modo local (sem banco). Rode: node tests/e2e/bamba_rota.cjs   (SHOTS=pasta para salvar as prévias)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const PORT = 8806, BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = process.env.SHOTS || require("os").tmpdir() + "/m14-previas-bamba/"; require("fs").mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const daysAgo = d => { const x = new Date(); x.setDate(x.getDate() - d); return x.toISOString().slice(0, 10); };

(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br/, r => r.abort());
  await ctx.addInitScript(() => { window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return { opener: 1 }; }; try { sessionStorage.setItem("m14_gate_skip", "1"); } catch (e) {} });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push("pageerror: " + e.message + " @ " + (e.stack || "").split("\n").slice(1, 3).join(" | ")));
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge/.test(m.text())) errors.push("console: " + m.text()); });
  const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.M14.state)));
  const acc = async id => (await S()).accounts.find(a => a.id === id);
  const go = async v => { await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(150); };
  const closeModals = async () => { for (let i = 0; i < 3; i++) { if (!(await page.locator(".modal-bg").count())) break; await page.keyboard.press("Escape"); await page.waitForTimeout(80); } };

  const mk = (id, name, seg, bairro, extra) => Object.assign({ id, niche: "bamba", name, segment: seg, city: "Rio de Janeiro", uf: "RJ", stage: 1, phone: "(21) 98888-" + String(1000 + name.length), custom: bairro ? { bairro } : {} }, extra || {});
  await page.goto(BASE);
  await page.evaluate(accs => { localStorage.setItem("m14_crm_v1", JSON.stringify({ activeNiche: "bamba", profile: { name: "Michel Alessandro", company: "Bamba", phone: "" }, accounts: accs, activities: [] })); },
    [mk("p1", "Café Exemplo Ipanema", "Café / cafeteria", "Ipanema", { address: "Rua Exemplo, 100" }), mk("p2", "Padaria Exemplo Leblon", "Padaria", "Leblon"),
     mk("p3", "Empório Exemplo Botafogo", "Hortifruti / empório", "Botafogo"), mk("p4", "Quiosque Exemplo", "Quiosque de praia", "", { address: "Av. Atlântica, 1, Copacabana" }),
     mk("p5", "Restaurante Exemplo Gávea", "Restaurante natural / saudável", "Gávea", { stage: 5, custom: { bairro: "Gávea", pedidos: 1, ultimo_pedido: daysAgo(30) } }),
     mk("p6", "Academia Exemplo", "Academia / estúdio", "")]);
  await page.reload(); await page.waitForTimeout(300);

  // 0. nicho e menu
  ok((await page.textContent("#nicheName")).includes("Bamba"), "nicho Bamba ativo");
  ok(await page.locator('.nav[data-view="rota"]').isVisible(), "menu Rota de visitas visível no nicho de rota");
  ok(await page.locator('#view .page-head [data-go="rota"]').count() === 1, "Hoje tem atalho Rota de hoje");
  await go("pipeline");
  const heads = await page.locator(".kcol .khead .t span:first-child").allTextContents();
  ok(heads.join("|") === "Mapeado|Visita feita|Degustação|Condições enviadas|1º pedido|Recorrente", "funil de rota em 6 fases: " + heads.join(", "));
  ok((await page.locator('.kcard[data-id="p1"] .m').textContent()).includes("Ipanema"), "card do Kanban mostra o bairro");

  // 1. tela de rota: áreas, bairro deduzido do endereço, metas
  await go("rota");
  ok(await page.locator("#view h1").textContent() === "Rota de visitas", "tela Rota de visitas renderiza");
  ok(await page.locator(".route-areas .area").count() === 1 + 6 + 1, "6 áreas da Zona Sul + Todas + Sem bairro");
  ok((await page.locator('[data-area="copa"]').textContent()).includes("1"), "bairro deduzido do endereço (Copacabana)");
  ok((await page.locator('[data-area="_none"]').textContent()).includes("1"), "ponto sem bairro aparece em Sem bairro");
  ok((await page.textContent(".metrics")).includes("/40"), "meta padrão de visitas na semana (40)");
  ok((await page.textContent(".route-plan")).includes("Recompra atrasada") && (await page.textContent(".route-plan")).includes("Restaurante Exemplo Gávea"), "recompra atrasada listada (último pedido há 30 dias)");
  await page.click('[data-area="ipa-leb"]'); await page.waitForTimeout(100);
  ok(await page.locator('#view .route-split > .panel:first-child [data-add]').count() === 2, "área Arpoador, Ipanema, Leblon e Lagoa filtra 2 pontos");
  await page.selectOption("#rtBairro", "Leblon"); await page.waitForTimeout(100);
  ok(await page.locator('#view .route-split > .panel:first-child [data-add]').count() === 1, "filtro por bairro dentro da área");
  await page.selectOption("#rtBairro", ""); await page.waitForTimeout(100);

  // 2. roteiro e links de mapa
  await page.click("#rtAddAll"); await page.waitForTimeout(100);
  await page.click('[data-area="copa"]'); await page.waitForTimeout(100);
  await page.locator('.route-split > .panel:first-child [data-add]').first().click(); await page.waitForTimeout(100);
  let st = await S();
  ok(JSON.stringify(st.routePlans.bamba.ids) === JSON.stringify(["p1", "p2", "p4"]), "roteiro do dia com 3 paradas na ordem escolhida");
  await page.locator('[data-down="0"]').click(); await page.waitForTimeout(80);
  ok((await S()).routePlans.bamba.ids[0] === "p2", "reordenar parada (descer)");
  await page.locator('[data-maps]').first().click(); await page.waitForTimeout(80);
  let url = (await page.evaluate(() => window.__opened)).pop() || "";
  ok(url.startsWith("https://www.google.com/maps/dir/?api=1&destination=") && url.includes("waypoints=") && url.includes("travelmode=walking"), "Google Maps com destino, paradas e a pé");
  ok(decodeURIComponent(url).includes("Rua Exemplo, 100, Ipanema, Rio de Janeiro - RJ"), "parada usa endereço + bairro + cidade");
  await page.click('[data-mode="driving"]'); await page.waitForTimeout(80);
  await page.locator('[data-maps]').first().click(); await page.waitForTimeout(80);
  url = (await page.evaluate(() => window.__opened)).pop() || "";
  ok(url.includes("travelmode=driving"), "modo carro no link");
  const legs = await page.evaluate(async () => { const r = await import("./js/route.js"); const n = window.M14.state; const ids = []; for (let i = 0; i < 12; i++) ids.push("p1"); const { getNiche } = await import("./js/store.js"); return r.mapsLinks(getNiche("bamba"), ids, "walking").map(l => [l.from, l.to]); });
  ok(JSON.stringify(legs) === "[[1,10],[11,12]]", "roteiro longo dividido em trechos de até 10 paradas");
  await page.locator('[data-waze="p1"]').click(); await page.waitForTimeout(80);
  ok(((await page.evaluate(() => window.__opened)).pop() || "").startsWith("https://waze.com/ul?q="), "Waze para a parada");
  await page.screenshot({ path: SHOTS + "01_rota_roteiro.png" });

  // 3. visita → degustação → pedido → recompra
  await page.locator('[data-visit="p1"]').click(); await page.waitForTimeout(100); // espera o foco automático do modal
  await page.fill("#vsContact", "Ana (gerente)"); await page.selectOption("#vsComp", "Coca-Cola / Fanta / Sprite"); await page.selectOption("#vsFridge", "Cedida por outra marca"); await page.fill("#vsPot", "48");
  await page.fill("#vsNote", "Volto quinta 10h com degustação");
  await page.screenshot({ path: SHOTS + "02_registrar_visita.png" });
  await page.click("#vsOk"); await page.waitForTimeout(250);
  let a = await acc("p1"); st = await S();
  ok(a.stage === 2 && a.competitor === "Coca-Cola / Fanta / Sprite" && a.custom.geladeira === "Cedida por outra marca" && a.custom.latas_semana === 48 && a.contact_name === "Ana (gerente)", "visita grava fase, concorrente, geladeira, potencial e contato");
  ok(st.activities.some(x => x.account_id === "p1" && x.channel === "Visita" && x.kind === "meeting"), "visita registrada como atividade (kind permitido no banco)");
  ok(st.activities.some(x => x.account_id === "p1" && x.kind === "task" && !x.done_at && x.title === "Degustação no ponto"), "tarefa Degustação no ponto criada");
  await page.locator('[data-taste="p1"]').click(); await page.waitForTimeout(100); // espera o foco automático do modal
  await page.check('.flv[value="Guaraná"]'); await page.check('.flv[value="Açaí"]'); await page.fill("#tsNote", "Equipe gostou mais do Guaraná");
  await page.click("#tsOk"); await page.waitForTimeout(250);
  a = await acc("p1"); st = await S();
  ok(a.stage === 3 && a.custom.sabores === "Guaraná, Açaí" && !!a.custom.amostra_em, "degustação: fase Degustação, sabores e data");
  ok(st.activities.some(x => x.title === "Degustação no ponto" && x.done_at) && st.activities.some(x => x.title === "Retorno da degustação" && !x.done_at), "fecha a tarefa da degustação e agenda o retorno");
  await page.locator('[data-order="p1"]').click(); await page.waitForTimeout(100); // espera o foco automático do modal
  await page.fill("#odQty", "48"); await page.click("#odOk"); await page.waitForTimeout(250);
  a = await acc("p1"); st = await S();
  ok(a.stage === 5 && a.custom.pedidos === 1 && a.custom.ultimo_pedido === daysAgo(0) && a.qty === 48, "1º pedido: fase 1º pedido, contador, data e volume inicial");
  const rec = st.activities.find(x => x.account_id === "p1" && x.title === "Recompra" && !x.done_at);
  ok(rec && rec.due_date === (() => { const x = new Date(); x.setDate(x.getDate() + 21); return x.toISOString().slice(0, 10); })(), "lembrete de recompra em 21 dias");
  await page.locator('[data-order="p1"]').click(); await page.waitForTimeout(100); await page.fill("#odQty", "72"); await page.click("#odOk"); await page.waitForTimeout(250);
  a = await acc("p1");
  ok(a.stage === 6 && a.custom.pedidos === 2 && a.qty === 48, "2º pedido: vira Recorrente (volume estimado não é sobrescrito)");
  ok(/2 de \d+ visitados compraram|1 de 1 visitados compraram/.test(await page.textContent(".metrics")), "indicador visita para pedido");
  ok((await page.textContent(".metrics")).match(/Pedidos no mês\s*2/), "pedidos no mês contados");

  // 4. metas editáveis
  await page.click("#rtGoals"); await page.waitForTimeout(100); await page.fill("#g_visitas_semana", "30"); await page.click("#gOk"); await page.waitForTimeout(100);
  ok((await page.textContent(".metrics")).includes("1/30"), "meta de visitas editada (1/30)");

  // 5. cadastrar ponto na rua com bairro pré-preenchido
  await page.click('[data-area="bot-urca"]'); await page.waitForTimeout(80);
  await page.selectOption("#rtBairro", "Urca"); await page.waitForTimeout(80);
  await page.click("#rtNew"); await page.waitForTimeout(150);
  ok(await page.inputValue("#cf_bairro") === "Urca" && await page.inputValue("#a_city") === "Rio de Janeiro", "Cadastrar ponto já vem com bairro e cidade");
  ok(await page.locator("#cf_geladeira").count() === 1 && await page.locator("#cf_latas_semana").count() === 1, "ficha tem campos da rota (geladeira, potencial)");
  await page.screenshot({ path: SHOTS + "03_ficha_ponto.png" });
  await closeModals();

  // 6. importação: só bairros da rota entram
  const imp = await page.evaluate(async () => { const p = await import("./js/prospect.js"); const { getNiche } = await import("./js/store.js");
    return p.importRows(getNiche("bamba"), "nome;cnpj;bairro;municipio;uf\nLanchonete A;;IPANEMA;RIO DE JANEIRO;RJ\nLanchonete B;;TIJUCA;RIO DE JANEIRO;RJ\nLanchonete C;;JARDIM BOTANICO;RIO DE JANEIRO;RJ", { stage: 1, mkTask: false }); });
  st = await S();
  ok(imp.added === 2 && imp.outside === 1, "importação: 2 da Zona Sul entram, Tijuca fica de fora");
  ok(st.accounts.some(x => x.name === "Lanchonete C" && x.custom.bairro === "Jardim Botânico"), "bairro da Receita vira o bairro oficial com acento");

  // 7. prospecção, playbook, relatórios
  await go("prospeccao");
  const cmd = await page.textContent("#cmdBox");
  ok(cmd.includes('--municipio "RIO DE JANEIRO"') && cmd.includes('"COPACABANA"') && cmd.includes('"JARDIM BOTANICO"'), "comando da Receita filtra município e bairros da rota");
  ok(await page.locator("#pBairro optgroup").count() === 6, "busca no Google Maps por bairro da rota");
  await page.selectOption("#pBairro", "Leblon"); await page.locator('[data-q="maps"]').click(); await page.waitForTimeout(80);
  ok(decodeURIComponent((await page.evaluate(() => window.__opened)).pop() || "").includes("Leblon Rio de Janeiro RJ"), "Maps busca no bairro escolhido");
  await go("playbook");
  const pb = await page.textContent("#view");
  ok(pb.includes("A geladeira é da outra marca.") && pb.includes("Ninguém conhece essa marca."), "playbook com objeções de rota");
  ok(pb.includes("NÃO constam do PDF"), "playbook avisa o que o PDF de condições não traz (exclusividade, comissão, frete)");
  ok(!/R\$\s?\d/.test(pb.replace(/R\$\s?5,34/g, "")), "playbook só traz o preço R$ 5,34 informado");
  await page.screenshot({ path: SHOTS + "04_playbook.png", fullPage: true });
  await go("relatorios");
  ok((await page.textContent("#view")).includes("Por bairro"), "relatórios por bairro");
  await go("rota");
  await page.click('[data-area=""]'); await page.waitForTimeout(80);
  await page.screenshot({ path: SHOTS + "05_rota_visao_geral.png", fullPage: true });

  // 8. outros nichos não mudam
  await page.evaluate(() => { const s = window.M14.state; s.activeNiche = "restaurantes"; window.M14.render(); });
  await page.waitForTimeout(100);
  ok(await page.locator('.nav[data-view="rota"]').isHidden(), "menu Rota escondido em nicho sem rota");
  await page.evaluate(() => { const s = window.M14.state; s.activeNiche = "bamba"; window.M14.render(); });

  // 9. celular
  await page.setViewportSize({ width: 390, height: 844 }); await go("hoje"); await go("rota"); await page.waitForTimeout(150);
  const ov = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(ov <= 1, "celular sem rolagem lateral (" + ov + "px)");
  const planTop = await page.locator(".route-plan").boundingBox(); const listTop = await page.locator(".route-split > .panel:first-child").boundingBox();
  ok(planTop.y < listTop.y, "no celular o roteiro vem antes da lista");
  await page.screenshot({ path: SHOTS + "06_rota_celular.png" });
  await page.screenshot({ path: SHOTS + "07_rota_celular_inteira.png", fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; }); await go("pipeline"); await go("rota");
  await page.screenshot({ path: SHOTS + "08_rota_escuro.png" });

  ok(errors.length === 0, "sem erros no console" + (errors.length ? ": " + errors.join(" || ") : ""));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
