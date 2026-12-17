// Teste de navegador: condições on trade (PDF novo, o antigo continua), clientes sem compra (importar, sem duplicar, completar dados),
// Desafio Bamba Ambulante e Eventos (cartilha). Dados fictícios; nenhum cliente real no repositório (ele é público).
// Rode: NODE_PATH=$(npm root -g) node tests/e2e/bamba_condicoes_eventos.cjs
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const PORT = 8820, BASE = `http://127.0.0.1:${PORT}/`;
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const clean = s => String(s || "").replace(/\s+/g, " ").trim();

(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br/, r => r.abort());
  await ctx.addInitScript(() => { window.open = url => { window.__opened = url; return { opener: 1 }; }; window.__prints = 0; window.print = () => { window.__prints++; }; try { sessionStorage.setItem("m14_gate_skip", "1"); localStorage.setItem("m14_agent_cfg", JSON.stringify({ auto: false })); } catch (e) {} });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push("pageerror: " + e.message));
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge/.test(m.text())) errors.push("console: " + m.text()); });
  const go = async v => { await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(250); };
  const mod = (path, fn, arg) => page.evaluate(async ([p, f, a]) => { const m = await import(p); return await m[f](...(a || [])); }, [path, fn, arg]);

  await page.goto(BASE); await page.waitForTimeout(400);
  await page.evaluate(() => { const s = window.M14.state; s.activeNiche = "bamba"; s.accounts.push({ id: "ex1", niche: "bamba", name: "Bar Exemplo Existente", stage: 5, city: "Rio de Janeiro", custom: { pedidos: 2, ultimo_pedido: "2026-09-01" }, created_at: "2026-08-01T10:00:00Z", updated_at: "2026-09-01T10:00:00Z" }); window.M14.render(); });

  // 1. nicho: condições on trade só com o que o PDF traz
  const n = await page.evaluate(() => { const n = window.M14.ctx.niche(); return { terms: n.terms, ch: n.challenge, ev: !!n.eventPolicy, price: n.productCatalog.map(p => p.price), seg: n.segments.includes("Ambulante (praia / rua)") }; });
  ok(n.terms.minCans === 36 && n.terms.minPacks === 6 && n.terms.delivery === "D+2 para a capital" && n.terms.payment === "Boleto 7 dias" && n.terms.unitNF === 5.34, "condições do PDF: 36 latas, D+2, boleto 7 dias, R$ 5,34");
  ok(n.price.every(p => p === 5.34), "preço do catálogo continua R$ 5,34 (o PDF confirma)");
  ok(!("exclusividade" in n.terms) && !("comissao" in n.terms) && !("frete" in n.terms), "nada inventado: exclusividade, comissão e frete não constam");
  ok(n.ch.pricePerCan === 5 && n.ch.rewardPer === 5 && n.ch.rewardValue === 300 && n.seg && n.ev, "desafio, segmento ambulante e política de eventos presentes");

  // 2. dois PDFs: o antigo continua e o novo existe
  await go("produtos"); await page.click('[data-pt="catalogo"]'); await page.waitForTimeout(120);
  await page.click("#prSeed"); await page.waitForTimeout(150);
  ok(await page.locator("#prPrint").count() === 1 && await page.locator("#prTerms").count() === 1, "os dois botões de PDF existem");
  await page.evaluate(() => { window.__prints = 0; });
  await page.click("#prPrint"); await page.waitForTimeout(150);
  const oldDoc = clean(await page.locator("#printDoc").textContent());
  ok(oldDoc.includes("Catálogo Bamba") && await page.locator("#printDoc img").count() === 4, "PDF antigo (catálogo com imagens) mantido");
  await page.evaluate(() => { document.documentElement.classList.remove("printing-doc"); window.__prints = 0; });
  await page.click("#prTerms"); await page.waitForTimeout(150);
  const newDoc = clean(await page.locator("#printDoc").textContent());
  ok(newDoc.includes("36 latas") && newDoc.includes("D+2") && newDoc.includes("Boleto 7 dias") && newDoc.includes("R$ 5,34") && newDoc.includes("O democrático"), "PDF novo traz as condições e os sabores do PDF");
  ok(!/custo|margem|investidor|54,90/i.test(newDoc), "PDF novo não expõe custo, margem, investidor nem preço ao consumidor");
  await page.evaluate(() => { document.documentElement.classList.remove("printing-doc"); });

  // 3. proposta: observações com as condições e aviso abaixo do mínimo
  await go("produtos"); await page.click('[data-pt="revenda"]'); await page.waitForTimeout(150);
  await page.evaluate(() => { document.querySelector("[data-prop], #ppNew") });
  const hasAcc = await page.evaluate(async () => { const m = await import("/js/revenda.js"); m.proposalModal("ex1", window.M14.ctx, window.M14.state.products.filter(p => p.niche === "bamba")); return true; });
  await page.waitForTimeout(200);
  if (await page.locator("#ppNew").count()) await page.click("#ppNew");
  await page.waitForTimeout(100);
  const notes = await page.locator("#ppNotes").inputValue();
  ok(/36 latas/.test(notes) && /D\+2/.test(notes), "observações da proposta já vêm com mínimo e entrega do PDF");
  ok(await page.locator("#ppPayForma").inputValue() === "boleto" && await page.locator("#ppPayDias").inputValue() === "7", "forma de pagamento padrão = boleto em 7 dias (PDF), editável");
  if (await page.locator("#ppMode_lata").count()) await page.click("#ppMode_lata");
  const first = await page.evaluate(() => window.M14.state.products.find(p => p.niche === "bamba").id);
  await page.selectOption("#ppAdd", first); await page.waitForTimeout(100);
  await page.fill('[data-q="0"]', "12"); await page.dispatchEvent('[data-q="0"]', "change"); await page.waitForTimeout(100);
  ok(await page.locator("#ppMinWarn").count() === 1, "abaixo de 36 latas: aviso (não bloqueia)");
  await page.fill('[data-q="0"]', "36"); await page.dispatchEvent('[data-q="0"]', "change"); await page.waitForTimeout(100);
  ok(await page.locator("#ppMinWarn").count() === 0, "com 36 latas o aviso some");
  await page.evaluate(() => { document.querySelector("#modalRoot").innerHTML = ""; });

  // 4. clientes sem compra: leitura da lista
  const LIST = "- CLIENTE ALFA, 27/07, R$ 192,15, 126 dias\n- Bar Exemplo Existente, 05/10, R$ 1.200,50, 56 dias\n- CLIENTE BETA, 31/12, R$ 100,00\nlinha quebrada";
  const parsed = await mod("/js/clientes_sem_compra.js", "parseList", [LIST, "2026-11-30"]);
  ok(parsed.rows.length === 3 && parsed.bad.length === 1, "lista lida: 3 linhas boas, 1 não reconhecida");
  ok(parsed.rows[0].date === "2026-07-27" && parsed.rows[0].value === 192.15 && parsed.rows[1].value === 1200.5, "datas e valores (R$ 1.200,50) corretos");
  ok(parsed.rows[2].date === "2025-12-31", "data sem ano que cairia no futuro vira ano anterior");

  // 5. importar pela tela: sem duplicar, histórico de pedido, sem inventar contato
  await go("contas"); await page.waitForTimeout(200);
  await page.click("#btnSemCompra"); await page.waitForTimeout(200);
  await page.fill("#scTxt", "- CLIENTE ALFA, 27/07/2026, R$ 192,15, 126 dias\n- Bar Exemplo Existente, 05/10/2026, R$ 300,00, 56 dias\n- CLIENTE GAMA, 14/10/2026, R$ 256,19");
  await page.click("#scPrev"); await page.waitForTimeout(150);
  const tbl = clean(await page.locator("#scTbl").textContent());
  ok(/CLIENTE ALFA.*Novo/.test(tbl) && /Bar Exemplo Existente.*Já existe/.test(tbl), "prévia marca novo e já existe");
  await page.click("#scDo"); await page.waitForTimeout(300);
  const acc = await page.evaluate(() => { const s = window.M14.state; return { n: s.accounts.filter(a => a.niche === "bamba").length, alfa: s.accounts.find(a => a.name === "CLIENTE ALFA"), ex: s.accounts.find(a => a.id === "ex1"), acts: s.activities.filter(x => /importado/i.test(x.title)).length, tasks: s.activities.filter(t => t.kind === "task" && /Reativar/.test(t.title)).length }; });
  ok(acc.n === 3, "2 criados + 1 já existente (total 3, sem duplicar)");
  ok(acc.alfa.stage === 5 && acc.alfa.custom.ultimo_pedido === "2026-07-27" && acc.alfa.custom.valor_ultimo_pedido === 192.15, "cliente novo: fase de cliente, última compra e valor guardados");
  ok(!acc.alfa.phone && !acc.alfa.address && !acc.alfa.cnpj && !acc.alfa.contact_name, "nada inventado: telefone, endereço, CNPJ e contato vazios");
  ok(acc.ex.custom.ultimo_pedido === "2026-10-05", "conta existente só atualiza a última compra (mais recente)");
  ok(acc.acts === 3 && acc.tasks === 3, "pedido histórico e tarefa de reativação criados");
  const cls = await page.evaluate(async () => { const m = await import("/js/carteira.js"); const s = window.M14.state; const n = window.M14.ctx.niche(); const a = s.accounts.find(x => x.name === "CLIENTE ALFA"); return Object.keys(m).join(",") + "|" + (m.classify ? m.classify(a, n, m.carteiraCfg(n)).situacao || JSON.stringify(m.classify(a, n, m.carteiraCfg(n))) : ""); });
  ok(/inativo|reativ/i.test(cls), "cliente de 126 dias aparece como inativo/reativação na Carteira");

  // 6. completar dados: só fonte confirmada; ambíguo e não achado ficam "a confirmar"
  await page.evaluate(() => {
    const k = "m14_leadpool_bamba"; const pool = { leads: { l1: { id: "l1", name: "Cliente Alfa", address: "Rua Teste 10", bairro: "Centro", phone: "(21) 3000-0000", website: "https://alfa.example", status: "novo" } }, runs: [] };
    localStorage.setItem(k, JSON.stringify(pool));
  });
  const res = await page.evaluate(async () => {
    const m = await import("/js/clientes_sem_compra.js"); const s = window.M14.state, n = window.M14.ctx.niche();
    const alfa = s.accounts.find(a => a.name === "CLIENTE ALFA"), gama = s.accounts.find(a => a.name === "CLIENTE GAMA");
    const calls = []; const fetcher = async q => { calls.push(q); return q === "CLIENTE GAMA" ? [{ lat: "-22.9", lon: "-43.2", class: "amenity", name: "Outro Lugar", display_name: "Outro Lugar, Rio de Janeiro, Rio de Janeiro", address: { city: "Rio de Janeiro", road: "Rua X" } }] : []; };
    const r1 = await m.enrichOne(alfa, n, fetcher); const r2 = await m.enrichOne(gama, n, fetcher);
    const a2 = s.accounts.find(a => a.id === alfa.id), g2 = s.accounts.find(a => a.id === gama.id);
    return { r1, r2, alfa: a2, gama: g2, calls: calls.length };
  });
  ok(res.alfa.phone === "(21) 3000-0000" && /Rua Teste 10/.test(res.alfa.address) && res.alfa.website === "https://alfa.example", "achou na base de leads: telefone, endereço e site preenchidos");
  ok(res.alfa.custom.dados_origem.phone && /lead já captado/.test(res.alfa.custom.dados_origem.phone.fonte), "cada dado guarda a origem");
  ok(res.alfa.custom.a_confirmar.includes("CNPJ") && res.alfa.custom.a_confirmar.includes("contato"), "o que não achou fica a confirmar");
  ok(res.r2.status === "nao_achou" && !res.gama.phone && !res.gama.address, "mapa com nome diferente é rejeitado: nada gravado");
  ok(res.calls === 1, "só consulta o mapa quando falta dado (lead cobriu endereço e telefone)");
  await page.evaluate(() => { document.querySelector("#modalRoot").innerHTML = ""; });


  // 6b. lista de volume (Omie): faturada x só bonificação, sem sobrescrever, conflito sinalizado
  await go("contas"); await page.waitForTimeout(200);
  await page.click("#btnSemCompra"); await page.waitForTimeout(200);
  await page.fill("#scTxt", "26 clientes do período\nCom venda faturada\n\n* CLIENTE ALFA LTDA: 36 latas\n* CLIENTE NOVO UM &amp; CIA LTDA: 72 latas\n\nSó bonificação\n\n* Bar Exemplo Existente: 36 latas\n* CLIENTE NOVO DOIS: 48 latas");
  await page.click("#scPrev"); await page.waitForTimeout(200);
  const sum = clean(await page.locator("#vSum").textContent());
  ok(/4 clientes/.test(sum) && /2 já existiam/.test(sum) && /2 novos/.test(sum) && /Faturada: 2 clientes, 108 latas/.test(sum) && /Só bonificação: 2 clientes, 84 latas/.test(sum), "resumo: 4 clientes, 2 já existiam, 2 novos, 108 faturadas, 84 bonificadas");
  const vt = clean(await page.locator("#vTbl").textContent());
  ok(/Bar Exemplo Existente.*registra uma compra.*só bonificação/.test(vt) && /CLIENTE NOVO UM & CIA/.test(vt), "conflito com a lista sem compra sinalizado e &amp; decodificado");
  ok(/última compra.*→.*108|última compra.*→ 36 latas só em bonificação/.test(vt) || /→ 36 latas só em bonificação/.test(vt), "mostra antes → depois");
  const before = await page.evaluate(() => { const a = window.M14.state.accounts.find(x => x.id === "ex1"); return JSON.stringify([a.stage, a.custom.ultimo_pedido, a.custom.valor_ultimo_pedido]); });
  await page.click("#vDo"); await page.waitForTimeout(300);
  const vres = await page.evaluate(() => { const s = window.M14.state, f = n => s.accounts.find(a => a.name === n); const ex = f("Bar Exemplo Existente");
    return { ex: JSON.stringify([ex.stage, ex.custom.ultimo_pedido, ex.custom.valor_ultimo_pedido]), exB: ex.custom.latas_bonificadas, conf: !!ex.custom.conflito_venda, alfa: f("CLIENTE ALFA").custom.latas_faturadas, n1: f("CLIENTE NOVO UM & CIA LTDA"), n2: f("CLIENTE NOVO DOIS"), count: s.accounts.filter(a => a.niche === "bamba").length }; });
  ok(vres.ex === before && vres.exB === 36 && vres.conf, "conta existente: compra anterior preservada, bonificação guardada, conflito marcado");
  ok(vres.alfa === 36 && vres.n1.stage === 5 && vres.n1.custom.latas_faturadas === 72 && !vres.n1.custom.ultimo_pedido, "faturada: cliente (fase 1º pedido), sem inventar data de pedido");
  ok(vres.n2.stage === 3 && vres.n2.custom.latas_bonificadas === 48 && !vres.n2.custom.latas_faturadas, "só bonificação: não vira comprador (fase Degustação)");
  ok(vres.n2.custom.praca_confirmar === true && vres.n1.city === "Rio de Janeiro", "praça: Rio de Janeiro conforme pedido, marcada a confirmar");
  ok(vres.count === 5, "sem duplicar: 3 contas anteriores + 2 novas");
  await page.evaluate(() => { document.querySelector("#modalRoot").innerHTML = ""; });

  // 6c. Vendas e bonificação: somas, filtros, pedido novo entra sozinho, relatórios e permissão de valores
  await go("vendas"); await page.waitForTimeout(250);
  ok((await page.locator("#kVenda").textContent()).trim() === "108" && (await page.locator("#kBonif").textContent()).trim() === "84", "livro: 108 latas faturadas e 84 bonificadas");
  ok((await page.locator("#kRatio").textContent()).includes("77,8%"), "proporção bonificação/venda = 77,8%");
  ok(/período 01\/07\/2026 a 15\/12\/2026/.test(await page.locator("#vdRows").textContent()), "sem data de pedido inventada: mostra só o período da fonte");
  await page.click('[data-vd-kind="bonificacao"]'); await page.waitForTimeout(200);
  ok((await page.locator("#kVenda").textContent()).trim() === "0" && (await page.locator("#kBonif").textContent()).trim() === "84", "filtro por tipo");
  await page.click('[data-vd-kind=""]'); await page.waitForTimeout(200);
  await page.evaluate(async () => { const m = await import("/js/route.js"); const a = window.M14.state.accounts.find(x => x.name === "CLIENTE ALFA"); m.registerOrder(a, 36, "", window.M14.ctx.niche()); window.M14.render(); });
  await page.waitForTimeout(250);
  ok((await page.locator("#kVenda").textContent()).trim() === "144", "pedido novo lançado na Rota entra nas somas sem digitar de novo (108 + 36)");
  const ord = await page.evaluate(() => { const a = window.M14.state.accounts.find(x => x.name === "CLIENTE ALFA"); const l = JSON.parse(localStorage.getItem("m14_vendas_bamba")); const e = l.find(x => x.fonte === "pedido lançado na Rota"); return { due: a.custom.venc, today: a.custom.ultimo_pedido, e }; });
  const d7 = new Date(ord.today + "T12:00:00"); d7.setDate(d7.getDate() + 7);
  ok(ord.due === d7.toISOString().slice(0, 10) && ord.e.venc === ord.due && ord.e.forma === "boleto" && ord.e.prazo === 7 && ord.e.valor === 192.24 && /estimado/.test(ord.e.valor_fonte), "boleto vence em 7 dias; valor marcado como estimado (36 × R$ 5,34)");
  ok((await page.locator("#kValor").count()) === 1 && /R\$ 192,24/.test(await page.locator("#kValor").textContent()), "com acesso ao Financeiro: mercadoria faturada aparece");
  await page.selectOption("#fAcc", { label: "CLIENTE ALFA" }); await page.waitForTimeout(200);
  ok((await page.locator("#kVenda").textContent()).trim() === "72", "filtro por cliente (36 do Omie + 36 do pedido)");
  await page.selectOption("#fAcc", ""); await page.waitForTimeout(150);
  await page.click("#vdBon"); await page.waitForTimeout(100);
  await page.selectOption("#enAcc", { label: "CLIENTE NOVO DOIS" }); await page.fill("#enQty", "12"); await page.click("#enSave"); await page.waitForTimeout(200);
  ok((await page.locator("#kBonif").textContent()).trim() === "96", "bonificação lançada à mão entra na soma");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#vdXlsx")]);
  ok(/vendas-bonificacao-.*\.xlsx$/.test(dl.suggestedFilename()), "Excel gerado");
  await page.evaluate(() => { window.__prints = 0; }); await page.click("#vdPrint"); await page.waitForTimeout(150);
  const pr = clean(await page.locator("#printDoc").textContent());
  ok((await page.evaluate(() => window.__prints)) === 1 && /Histórico de vendas e bonificação/.test(pr) && /Mercadoria faturada/.test(pr) && /Bonificação não é compra/.test(pr), "relatório para impressão/PDF");
  await page.evaluate(() => { document.documentElement.classList.remove("printing-doc"); });
  // sem acesso ao Financeiro: valores somem da tela e do relatório
  await page.evaluate(() => { const s = window.M14.sync; s.user = { id: "u1" }; s.role = "member"; s.perms = { comercial: "edit", campo: "edit" }; window.M14.render(); });
  await page.waitForTimeout(250);
  ok((await page.locator("#kValor").count()) === 0 && !/Valor/.test(await page.locator("#vdRows thead").textContent()), "sem Financeiro: nenhum valor na tela");
  await page.click("#vdPrint"); await page.waitForTimeout(150);
  ok(!/Mercadoria faturada/.test(clean(await page.locator("#printDoc").textContent())), "sem Financeiro: relatório impresso sem valores");
  await page.evaluate(() => { document.documentElement.classList.remove("printing-doc"); const s = window.M14.sync; s.user = null; s.role = null; s.perms = null; window.M14.render(); });
  // ficha: condições comerciais com vencimento do boleto
  const cond = await page.evaluate(async () => { const m = await import("/js/condicoes.js"); const a = window.M14.state.accounts.find(x => x.name === "CLIENTE ALFA"); return m.condicoesHtml(a, window.M14.ctx.niche()).replace(/<[^>]+>/g, " ").replace(/\s+/g, " "); });
  ok(/Boleto 7 dias/.test(cond) && /D\+2/.test(cond) && /36 latas/.test(cond) && /Vencimento previsto/.test(cond) && /Boleto 7 dias/.test(cond), "ficha mostra pagamento, entrega, mínimo e vencimento do boleto");
  await page.evaluate(() => { document.querySelector("#modalRoot").innerHTML = ""; });

  // 6d. forma de pagamento escolhida por pedido: Pix à vista sem vencimento; cartão com prazo editável; ledger e relatório mostram
  await page.evaluate(async () => { const m = await import("/js/route.js"); const a = window.M14.state.accounts.find(x => x.name === "CLIENTE NOVO UM & CIA LTDA"); m.registerOrder(a, 36, "", window.M14.ctx.niche(), { forma: "pix", dias: 0 }); const b = window.M14.state.accounts.find(x => x.name === "CLIENTE GAMA"); m.registerOrder(b, 36, "", window.M14.ctx.niche(), { forma: "cartao", dias: 30 }); window.M14.render(); });
  const pays = await page.evaluate(() => { const l = JSON.parse(localStorage.getItem("m14_vendas_bamba")); const f = n => l.filter(x => x.name === n && x.forma).pop(); return { pix: f("CLIENTE NOVO UM & CIA LTDA"), card: f("CLIENTE GAMA") }; });
  ok(pays.pix.forma === "pix" && pays.pix.prazo === 0 && pays.pix.venc === "", "Pix à vista: sem vencimento");
  ok(pays.card.forma === "cartao" && pays.card.prazo === 30 && pays.card.venc > pays.card.date, "cartão em 30 dias: vencimento previsto depois do pedido");
  await go("vendas"); await page.waitForTimeout(250);
  ok(/Pix à vista/.test(await page.locator("#vdRows").textContent()) && /Cartão 30 dias/.test(await page.locator("#vdRows").textContent()), "histórico mostra a forma de pagamento de cada venda");
  await page.click("#vdVenda"); await page.waitForTimeout(100);
  await page.selectOption("#enPayForma", "pix"); await page.waitForTimeout(50);
  ok(await page.locator("#enPayDias").inputValue() === "0", "trocar para Pix zera o prazo (editável)");
  await page.evaluate(() => { document.querySelector("#modalRoot").innerHTML = ""; });

  // 7. Desafio Bamba Ambulante
  await go("ambulante"); await page.waitForTimeout(250);
  ok(await page.locator('.nav[data-view="ambulante"]:not(.hidden)').count() === 1, "menu mostra Desafio Ambulante no nicho Bamba");
  ok((await page.locator("#ambTotal").textContent()).trim() === "0" && /R\$ 0,00/.test(await page.locator("#ambBonus").textContent()), "começa zerado");
  ok(await page.locator("#ambPrazo").count() === 1, "avisa que o prazo não foi informado");
  for (let i = 1; i <= 6; i++) {
    await page.click("#ambNew"); await page.waitForTimeout(80);
    await page.fill("#ambName", "Ambulante Teste " + i); await page.click("#ambSave"); await page.waitForTimeout(120);
  }
  ok((await page.locator("#ambTotal").textContent()).trim() === "6", "6 ambulantes indicados");
  for (let i = 0; i < 5; i++) { await page.locator("[data-conv]").first().click(); await page.waitForTimeout(120); }
  ok((await page.locator("#ambConv").textContent()).trim() === "5" && /R\$ 300,00/.test(await page.locator("#ambBonus").textContent()), "5 convertidos = R$ 300,00 de bonificação");
  ok(/faltam 5/.test(await page.locator("#ambNext").textContent()), "próximo lote: faltam 5");
  await page.fill("#cfgRec", "100,00"); await page.dispatchEvent("#cfgRec", "change"); await page.waitForTimeout(150);
  ok(/R\$ 200,00/.test(await page.locator("#ambBal").textContent()), "saldo a receber desconta o já recebido");
  const today = new Date().toISOString().slice(0, 10);
  await page.fill("#cfgIni", "2099-01-01"); await page.dispatchEvent("#cfgIni", "change"); await page.waitForTimeout(150);
  ok((await page.locator("#ambConv").textContent()).trim() === "0", "período do desafio no futuro: ninguém conta");
  await page.fill("#cfgIni", ""); await page.dispatchEvent("#cfgIni", "change"); await page.waitForTimeout(150);
  // simulador: 6 packs, 3+1 => 2 grátis, 8 packs = 48 latas, paga 36 latas × R$ 5 = R$ 180
  ok((await page.locator("#simPk").textContent()).trim() === "8" && (await page.locator("#simCans").textContent()).trim() === "48" && /R\$ 180,00/.test(await page.locator("#simPay").textContent()), "simulador: 6 packs + 2 grátis = 48 latas por R$ 180,00");
  ok(/R\$ 3,75/.test(await page.locator("#simEff").textContent()), "preço efetivo R$ 3,75 por lata");
  await page.fill("#simSell", "8,00"); await page.dispatchEvent("#simSell", "change"); await page.waitForTimeout(150);
  ok(/R\$ 204,00/.test(await page.locator("#simMargin").textContent()), "com preço de venda R$ 8,00: fica com R$ 204,00 (48 × 8 − 180)");
  const dsave = await page.evaluate(() => JSON.parse(localStorage.getItem("m14_desafio_ambulante") || "{}"));
  ok(dsave.recebido === 100, "configuração do desafio salva (sincroniza com o banco pela chave m14_desafio_)");

  // 8. Eventos pela cartilha
  const ev = (o) => mod("/js/eventos.js", "evaluate", [Object.assign({ tipo: "terceiro", bonif: 0, regiao: "RJ · Botafogo", comunidade: "Música", estrutura: "carrinho", contrapartidas: [], execucao: [] }, o)]);
  ok((await ev({})).verdict === "ok", "100% venda, região e comunidade foco: autorizado");
  ok((await ev({ bonif: 50 })).verdict === "ok", "até 50% bonificação: autorizado");
  ok((await ev({ bonif: 70, contrapartidas: ["x"] })).verdict === "ceo", "venda abaixo de 50%: aprovação do CEO");
  ok((await ev({ bonif: 100 })).verdict === "nao", "sem venda e sem contrapartida: não participar");
  ok((await ev({ bonif: 100, contrapartidas: ["x"] })).verdict === "ceo", "100% bonificação com contrapartida: CEO");
  ok((await ev({ regiao: "fora" })).verdict === "ceo" && (await ev({ comunidade: "fora" })).verdict === "ceo", "fora de região ou comunidade foco: CEO");
  ok((await ev({ estrutura: "bandeja" })).verdict === "nao", "volante em bandejas: não permitido");
  ok((await ev({ estrutura: "baldinho", pessoas: 30 })).verdict === "ok" && (await ev({ estrutura: "baldinho", pessoas: 80 })).verdict === "ceo", "baldinho só com menos de 50 pessoas");
  ok((await ev({ bonif: 70, contrapartidas: ["x"], ceoOk: true })).verdict === "ok_ceo", "exceção com OK do CEO marcada");
  await go("eventos"); await page.waitForTimeout(250);
  await page.click("#evNew"); await page.waitForTimeout(120);
  await page.fill("#evNome", "Feira Exemplo"); await page.fill("#evPes", "300"); await page.fill("#evBonif", "80");
  await page.selectOption("#evReg", "RJ · Leme"); await page.selectOption("#evCom", "Música"); await page.waitForTimeout(100);
  ok(/Precisa de aprovação do CEO/.test(await page.locator("#evVerdict").textContent()), "formulário mostra o veredito ao vivo");
  await page.check('[data-ctr="0"]'); await page.click("#evSave"); await page.waitForTimeout(200);
  ok(await page.locator("#evTbl tbody tr").count() === 1 && /Feira Exemplo/.test(await page.locator("#evTbl").textContent()), "evento salvo na lista");
  const evSaved = await page.evaluate(() => JSON.parse(localStorage.getItem("m14_eventos_bamba") || "[]"));
  ok(evSaved.length === 1 && evSaved[0].bonif === 80, "evento guardado (chave m14_eventos_, sincroniza com o banco)");


  // 8b. visual Bamba e PDFs das duas áreas
  ok(await page.locator("#bambaHero .bamba-hero-logo").count() === 1 && await page.locator("#bambaHero .bamba-hero-cans img").count() === 3 && await page.locator("#bambaInterno").count() === 1, "Eventos: faixa Bamba com logo, 3 latas e selo de uso interno");
  await page.click("#evPrint"); await page.waitForTimeout(200);
  const evDoc = await page.locator("#printDoc").innerHTML(), evTxt = await page.locator("#printDoc").textContent();
  ok(await page.locator("#bambaDocInterno").count() === 1 && /USO INTERNO/.test(evTxt), "PDF de Eventos carimbado USO INTERNO");
  ok(/bamba-logo/.test(evDoc) && /icons\/bamba\/acai\.jpg/.test(evDoc) && /#49AE53/i.test(evDoc) && /Feira Exemplo/.test(evTxt), "PDF de Eventos tem logo, latas, cores da marca e o evento");
  await go("ambulante"); await page.waitForTimeout(250);
  ok(await page.locator("#bambaHero").count() === 1 && await page.locator("#bambaInterno").count() === 0, "Ambulante: faixa Bamba, sem selo interno");
  await page.click("#ambPrint"); await page.waitForTimeout(200);
  const amDoc = await page.locator("#printDoc").innerHTML(), amTxt = await page.locator("#printDoc").textContent();
  ok(/bamba-logo/.test(amDoc) && await page.locator("#bambaDocInterno").count() === 0 && /Bonificação acumulada/.test(amTxt) && !/custo/i.test(amTxt), "PDF do Desafio: marca Bamba, não interno, sem custo");
  await go("pipeline"); await page.waitForTimeout(200);
  ok(await page.locator(".bamba-hero").count() === 0, "o resto do app não ganhou a faixa Bamba");
  await go("config"); await page.waitForTimeout(250);
  ok(await page.locator("#saudePanel").count() === 1 && await page.locator("#saudeRun").count() === 1, "Configurações mostra Saúde das integrações");

  // 9. permissões: as novas telas pertencem à área Comercial
  const area = await page.evaluate(async () => { const m = await import("/js/permissoes.js"); return [m.viewArea("ambulante"), m.viewArea("eventos")]; });
  ok(area[0] === "comercial" && area[1] === "comercial", "ambulante e eventos seguem a permissão de Comercial");
  const kv = await page.evaluate(async () => { const m = await import("/js/kvsync.js"); return ["m14_desafio_ambulante", "m14_eventos_bamba", "m14_vendas_bamba", "m14_import_clientes_sem_compra"].map(m.isSyncKey); });
  ok(kv.every(Boolean), "as novas chaves entram na sincronização com o banco");

  // 10. Pedido On Trade na ficha de um cliente novo, com venda e bonificação.
  await page.evaluate(async () => {
    const { upsertAccount } = await import("/js/store.js");
    const a = upsertAccount({ niche: "bamba", name: "Novo ponto de teste", cnpj: "00000000000191",
      email: "pedido@example.test", phone: "2130000000", address: "Rua Teste, 10 · CEP 22222-000" });
    window.M14.ctx.openAccount(a.id);
  });
  await page.click('[data-act="pedido"]');
  await page.selectOption("#otTipo", "misto");
  await page.fill("#otEntrega", "9h às 12h");
  await page.fill("#otVenda1", "2");
  await page.fill("#otBonus0", "1");
  ok(await page.locator("#otTipoCliente").inputValue() === "novo", "cliente sem histórico começa como novo");
  await page.fill("#otObs", "Receber pela portaria.");
  await page.click("#otSalvar");
  ok(await page.locator("#otSalvar").count() === 1, "cliente novo exige inscrição estadual antes de salvar");
  await page.fill("#otIE", "ISENTO");
  await page.fill("#otObs", "");
  await page.click("#otSalvar");
  ok(await page.locator("#otSalvar").count() === 1, "observação obrigatória impede salvar");
  await page.fill("#otObs", "Receber pela portaria.");
  await page.selectOption("#otPayForma", "pix");
  const pedidoMsg = await page.locator("#otMsg").inputValue();
  ok(/^NOVO CLIENTE — NOVO PEDIDO\nCliente: Novo ponto de teste\nCNPJ: .*\nInscrição estadual: ISENTO\nE-mail: pedido@example.test\nTelefone: .*\nEndereço: .*\nObservação de entrega: Receber pela portaria\.\nHorário de entrega: 9h às 12h\nPrazo de entrega: até 3 dias\n\nPedido:/.test(pedidoMsg), "mensagem do novo cliente segue a sequência solicitada");
  await page.selectOption("#otTipoCliente", "recorrente");
  const recorrente = await page.locator("#otMsg").inputValue();
  ok(/^NOVO PEDIDO — CLIENTE RECORRENTE/.test(recorrente) && !/Inscrição estadual:/.test(recorrente), "pedido recorrente omite inscrição estadual");
  await page.selectOption("#otTipoCliente", "novo");
  ok(/2 packs de Bamba Cola.*64,08/.test(pedidoMsg) && /1 pack de Bamba Guaraná.*bonificação/.test(pedidoMsg) &&
    /Pagamento: Pix/.test(pedidoMsg), "mensagem discrimina venda, bonificação e forma combinada");
  await page.selectOption("#otTipo", "bonificacao");
  const bonusMsg = await page.locator("#otMsg").inputValue();
  ok(/Só bonificação/.test(bonusMsg) && /Total: R\$\s*0,00/.test(bonusMsg) && !/Bamba Cola/.test(bonusMsg), "só bonificação não cobra os itens de venda");
  await page.selectOption("#otTipo", "venda");
  ok(!/Bamba Guaraná/.test(await page.locator("#otMsg").inputValue()), "pedido sem bonificação omite os packs de brinde");
  await page.selectOption("#otTipo", "misto");
  await page.check("#otMinhaVenda");
  await page.click("#otSalvar");
  const pedido = await page.evaluate(() => window.M14.state.orders.at(-1));
  ok(pedido.on_trade.tipo === "misto" && pedido.total === 64.08 && pedido.items.some(i => i.qty === 6 && i.unit_price === 0), "pedido guardado com valor da venda e bonificação sem cobrança");
  await page.keyboard.press("Escape");
  await go("pedidos");
  await page.locator(`[data-oe="${pedido.id}"]`).click();
  await page.click("#otConfirmar");
  const confirmation = new URL(await page.evaluate(() => window.__opened));
  const confirmationText = confirmation.searchParams.get("text");
  ok(confirmation.hostname === "wa.me" && confirmationText.includes("até 3 dias") && confirmationText.includes("bonificação") && confirmationText.includes("64,08"), "confirmação do cliente abre um rascunho com prazo, itens e total");
  await page.keyboard.press("Escape");
  await go("financeiro");
  await page.click('[data-ft="comissao"]');
  const report = await page.textContent("#fnBody");
  ok(pedido.on_trade.comissaoTitular === "local" && report.includes("64,08") && report.includes("1,60"), "só a venda do titular gera comissão de 2,5% no fechamento");
  await page.fill("#bcRate", "3.5");
  await page.fill("#bcRevenue", "80000");
  await page.click("#bcConfig button");
  ok((await page.textContent("#fnBody")).includes("2,24") && (await page.textContent("#fnBody")).includes("limite de alerta"), "taxa editável recalcula a comissão e o faturamento próximo ao teto gera aviso");
  await page.click("#bcNew");
  await page.selectOption('#bcEntry [name="type"]', "combustivel");
  await page.fill('#bcEntry [name="amount"]', "100");
  await page.check('#bcEntry [name="paid"]');
  await page.click("#bcEntry button");
  ok((await page.textContent("#fnBody")).includes("4.902,24") && (await page.textContent("#fnBody")).includes("-R$ 100,00"), "combustível pago reduz o líquido previsto e o caixa");
  await go("pedidos");
  await page.locator(`[data-order-delete="${pedido.id}"]`).click();
  await page.click("#confirmOk");
  await page.waitForFunction(id => !window.M14.state.orders.some(o => o.id === id), pedido.id);
  const afterDelete = await page.evaluate(async id => {
    const s = await import("/js/store.js");
    const p = await import("/js/products.js");
    return { note: s.state.activities.some(a => a.id === id), count: p.bambaCommercialOrders().some(o => o.title === "Pedido #" + id.slice(0, 6).toUpperCase()) };
  }, pedido.id);
  ok(!afterDelete.note && !afterDelete.count, "pedido da Bamba excluído sai da ficha e da contagem comercial");

  ok(errors.length === 0, "sem erros no console" + (errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
