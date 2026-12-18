// Teste de regressão visual do M14 CRM (escrito do zero para este repositório).
// Ciclo: abrir as telas principais em 3 larguras → tirar captura → comparar com a baseline versionada
// → dar uma nota de 0 a 100 por tela → checar rolagem horizontal e elementos cortados.
//
// Uso:
//   node tests/visual/teste_visual.cjs                 compara com a baseline
//   node tests/visual/teste_visual.cjs --atualizar     grava as capturas atuais como nova baseline
//   node tests/visual/teste_visual.cjs --limite=99     nota mínima para passar (padrão 99,5; ou VISUAL_LIMITE)
//   node tests/visual/teste_visual.cjs --telas=hoje,rota --larguras=390
//   node tests/visual/teste_visual.cjs --sem-layout    só compara pixels (pula overflow/cortados)
//   node tests/visual/teste_visual.cjs --simular-defeito   injeta um defeito para provar que o teste reprova
//
// Sem dependência nova: usa o Playwright que já roda os testes e2e. A diferença de pixels é calculada
// num <canvas> dentro do próprio Chromium (não precisa de pngjs/pixelmatch).
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const RAIZ = path.resolve(__dirname, "../..");
const DIR_BASE = path.join(__dirname, "baseline");
const DIR_SAIDA = path.join(__dirname, "resultado");
const PORT = 8825, BASE = `http://127.0.0.1:${PORT}/`;

// Telas e larguras. O nicho Bamba é o único com Rota, então todas as telas usam ele (dados de exemplo do próprio app).
const TELAS = [
  { id: "hoje", nome: "Início" },
  { id: "contas", nome: "Carteira" },
  { id: "pipeline", nome: "Pipeline" },
  { id: "relatorios", nome: "Relatórios" },
  { id: "rota", nome: "Rota" },
];
const LARGURAS = [390, 820, 1440];
const ALTURA = 900;
// Relógio fixo: as telas mostram datas e "hoje"; sem isso a baseline mudaria todo dia.
const RELOGIO = new Date("2026-12-15T12:00:00-03:00");
// Diferença por canal (0-255) abaixo disso é tratada como ruído de antialias.
const TOLERANCIA_CANAL = 24;

const args = process.argv.slice(2);
const arg = (k) => { const a = args.find(x => x.startsWith(`--${k}=`)); return a ? a.split("=")[1] : null; };
const ATUALIZAR = args.includes("--atualizar");
const SEM_LAYOUT = args.includes("--sem-layout");
// Prova de que o teste pega defeito: injeta uma mudança de visual e um elemento largo demais (só nesta execução, não muda o app).
const SIMULAR = args.includes("--simular-defeito");
const LIMITE = Number(String(arg("limite") || process.env.VISUAL_LIMITE || "99.5").replace(",", "."));
const telas = arg("telas") ? TELAS.filter(t => arg("telas").split(",").includes(t.id)) : TELAS;
const larguras = arg("larguras") ? arg("larguras").split(",").map(Number) : LARGURAS;

// CSS só do teste (não muda o app): congela animações, transições e o cursor piscando.
// Dados fictícios e fixos (repositório público: nada de cliente real). Datas relativas ao relógio fixo.
const DIA = 864e5;
const ts = (d) => new Date(RELOGIO.getTime() + d * DIA).toISOString();
const dia = (d) => ts(d).slice(0, 10);
const mk = (id, name, seg, bairro, extra) => Object.assign({ id, niche: "bamba", name, segment: seg, city: "Rio de Janeiro", uf: "RJ", stage: 1, qty: 48, unit_value: 5.34,
  phone: "(21) 90000-00" + id.slice(1).padStart(2, "0"), custom: { bairro }, created_at: ts(-20), updated_at: ts(-1), last_touch_at: ts(-1) }, extra || {});
const FIXTURE = {
  activeNiche: "bamba", profile: { name: "Usuário Teste", company: "Empresa Exemplo", phone: "" },
  accounts: [
    mk("v1", "Bar Exemplo Ipanema", "Bar / boteco", "Ipanema", { stage: 1 }),
    mk("v2", "Café Exemplo Leblon", "Cafeteria", "Leblon", { stage: 2, contact_name: "Contato A" }),
    mk("v3", "Padaria Exemplo Gávea", "Padaria", "Gávea", { stage: 3, qty: 24 }),
    mk("v4", "Empório Exemplo Botafogo", "Empório / mercearia", "Botafogo", { stage: 4, qty: 72 }),
    mk("v5", "Restaurante Exemplo Copacabana", "Restaurante natural / saudável", "Copacabana", { stage: 5, qty: 96, custom: { bairro: "Copacabana", pedidos: 2, ultimo_pedido: dia(-10) } }),
    mk("v6", "Quiosque Exemplo Leme", "Quiosque de praia", "Leme", { stage: 0, lost_at: ts(-8), lost_reason: "Preço" }),
    mk("v7", "Lanchonete Exemplo Flamengo", "Lanchonete", "Flamengo", { stage: 2, created_at: ts(-3) }),
  ],
  activities: [
    { id: "a1", account_id: "v2", niche: "bamba", kind: "task", title: "Levar amostra", due_date: dia(-1), channel: "Visita", created_at: ts(-3) },
    { id: "a2", account_id: "v3", niche: "bamba", kind: "task", title: "Ligar para o responsável", due_date: dia(0), channel: "Ligação", created_at: ts(-2) },
    { id: "a3", account_id: "v4", niche: "bamba", kind: "task", title: "Enviar condições", due_date: dia(2), channel: "WhatsApp", created_at: ts(-1) },
    { id: "a4", account_id: "v1", niche: "bamba", kind: "meeting", title: "Visita feita", channel: "Visita", done_at: ts(-2), created_at: ts(-2) },
  ],
};

const CSS_ESTAVEL = `*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}
#toastRoot{display:none!important}`;

// Roda dentro da página: procura rolagem horizontal e elementos visíveis que saem da tela ou têm texto cortado.
function auditarLayout() {
  const vw = document.documentElement.clientWidth;
  const out = { larguraTela: vw, larguraConteudo: document.documentElement.scrollWidth, foraDaTela: [], textoCortado: [] };
  const desc = (el) => {
    let s = el.tagName.toLowerCase();
    if (el.id) s += "#" + el.id;
    else if (el.classList.length) s += "." + [...el.classList].slice(0, 2).join(".");
    const t = (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40);
    return t ? `${s} "${t}"` : s;
  };
  const visivel = (el, r) => {
    if (r.width < 1 || r.height < 1) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) > 0;
  };
  // Um ancestral com overflow-x diferente de visible "segura" o elemento (rolagem interna é intencional, ex.: Kanban).
  const contido = (el) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const ox = getComputedStyle(p).overflowX;
      if (ox !== "visible") return true;
    }
    return false;
  };
  const todos = document.querySelectorAll("body *");
  for (const el of todos) {
    if (el.closest("svg") && el.tagName.toLowerCase() !== "svg") continue;
    if (el.closest(".sr-only,[aria-hidden='true'],#toastRoot")) continue;
    const r = el.getBoundingClientRect();
    if (!visivel(el, r)) continue;
    const pos = getComputedStyle(el).position;
    if (pos === "fixed" && (r.right <= 0 || r.left >= vw)) continue; // gaveta/menu escondido fora da tela de propósito
    if ((r.right > vw + 1 || r.left < -1) && !contido(el)) {
      // registra só o mais externo de cada galho, para não repetir pai e filhos
      if (!out.foraDaTela.some(o => o.el.contains(el))) out.foraDaTela.push({ el, d: desc(el), left: Math.round(r.left), right: Math.round(r.right) });
    }
    // texto cortado sem reticências: overflow escondido e o conteúdo é mais largo que a caixa
    const cs = getComputedStyle(el);
    if ((cs.overflowX === "hidden" || cs.overflow === "hidden") && cs.textOverflow !== "ellipsis"
        && el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0
        && [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) {
      out.textoCortado.push({ d: desc(el), visto: el.clientWidth, precisa: el.scrollWidth });
    }
  }
  out.foraDaTela = out.foraDaTela.map(({ d, left, right }) => ({ d, left, right }));
  return out;
}

// Roda numa página em branco: compara dois PNG (base64) pixel a pixel e devolve a nota e a imagem de diferença.
async function compararNoNavegador(page, pngA, pngB) {
  return page.evaluate(async ({ a, b, tol }) => {
    const carregar = async (b64) => createImageBitmap(await (await fetch("data:image/png;base64," + b64)).blob());
    const [ia, ib] = await Promise.all([carregar(a), carregar(b)]);
    const W = Math.max(ia.width, ib.width), H = Math.max(ia.height, ib.height);
    const px = (img) => { const c = new OffscreenCanvas(W, H); const g = c.getContext("2d"); g.drawImage(img, 0, 0); return g.getImageData(0, 0, W, H).data; };
    const da = px(ia), db = px(ib);
    const c = new OffscreenCanvas(W, H); const g = c.getContext("2d"); const out = g.createImageData(W, H); const o = out.data;
    let dif = 0; let y0 = H, y1 = -1;
    for (let i = 0; i < da.length; i += 4) {
      const fora = (i / 4 % W) >= Math.min(ia.width, ib.width) || Math.floor(i / 4 / W) >= Math.min(ia.height, ib.height);
      const d = fora || Math.abs(da[i] - db[i]) > tol || Math.abs(da[i + 1] - db[i + 1]) > tol || Math.abs(da[i + 2] - db[i + 2]) > tol;
      if (d) {
        dif++; o[i] = 230; o[i + 1] = 30; o[i + 2] = 60; o[i + 3] = 255;
        const y = Math.floor(i / 4 / W); if (y < y0) y0 = y; if (y > y1) y1 = y;
      } else { // pixel igual: versão clarinha da baseline, para dar contexto
        const l = (da[i] + da[i + 1] + da[i + 2]) / 3; o[i] = o[i + 1] = o[i + 2] = 200 + l / 255 * 55; o[i + 3] = 255;
      }
    }
    g.putImageData(out, 0, 0);
    const blob = await c.convertToBlob({ type: "image/png" });
    const buf = new Uint8Array(await blob.arrayBuffer()); let s = ""; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return { total: W * H, dif, nota: 100 * (1 - dif / (W * H)), tamA: [ia.width, ia.height], tamB: [ib.width, ib.height], faixa: dif ? [y0, y1] : null, png: btoa(s) };
  }, { a: pngA.toString("base64"), b: pngB.toString("base64"), tol: TOLERANCIA_CANAL });
}

(async () => {
  fs.mkdirSync(DIR_BASE, { recursive: true });
  fs.mkdirSync(DIR_SAIDA, { recursive: true });
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", RAIZ], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const resultados = [];
  let falhou = false;
  try {
    const comparador = await (await browser.newContext()).newPage();
    for (const w of larguras) {
      const ctx = await browser.newContext({ viewport: { width: w, height: ALTURA }, deviceScaleFactor: 1, locale: "pt-BR", timezoneId: "America/Sao_Paulo", colorScheme: "light", reducedMotion: "reduce" });
      await ctx.clock.install({ time: RELOGIO });
      // Mesmo bloqueio dos testes e2e: sem fontes externas, IBGE, CDN nem Supabase (o app roda em modo local).
      await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br|jsdelivr|supabase\.co|openstreetmap|overpass|brasilapi|cnpja/, r => r.abort());
      await ctx.addInitScript((fx) => { try { localStorage.setItem("m14_crm_v1", JSON.stringify(fx)); localStorage.setItem("m14_crm_theme", "light"); localStorage.setItem("m14_agent_cfg", JSON.stringify({ auto: false })); } catch (e) { /* ignore */ } }, FIXTURE);
      const page = await ctx.newPage();
      const erros = [];
      page.on("pageerror", e => erros.push(e.message));
      await page.goto(BASE + "?nicho=bamba#hoje");
      await page.waitForTimeout(700);
      for (const t of telas) {
        await page.evaluate(v => { location.hash = v; }, t.id);
        await page.waitForTimeout(450);
        await page.addStyleTag({ content: CSS_ESTAVEL });
        if (SIMULAR) {
          await page.addStyleTag({ content: ".page-title,h1{letter-spacing:.2em!important;color:#b00!important}" });
          await page.evaluate(() => { const d = document.createElement("div"); d.textContent = "defeito simulado"; d.style.cssText = "width:600px;height:20px;background:#fc0";
            const c = document.createElement("div"); c.textContent = "texto longo demais para a caixa"; c.style.cssText = "width:80px;overflow:hidden;white-space:nowrap";
            document.querySelector("#view").prepend(d, c); });
        }
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.evaluate(() => document.fonts && document.fonts.ready);
        await page.waitForTimeout(150);
        const nome = `${t.id}-${w}.png`;
        const atual = await page.screenshot({ fullPage: true, animations: "disabled", caret: "hide" });
        const r = { tela: t.nome, id: t.id, largura: w, arquivo: nome, erros: [...erros] };
        erros.length = 0;
        if (!SEM_LAYOUT) r.layout = await page.evaluate(auditarLayout);
        const fBase = path.join(DIR_BASE, nome);
        if ((ATUALIZAR || !fs.existsSync(fBase)) && !SIMULAR) {
          fs.writeFileSync(fBase, atual);
          r.baseline = ATUALIZAR ? "atualizada" : "criada (não havia)";
          r.nota = 100;
        } else {
          fs.writeFileSync(path.join(DIR_SAIDA, "atual-" + nome), atual);
          const c = await compararNoNavegador(comparador, fs.readFileSync(fBase), atual);
          r.nota = Math.floor(c.nota * 100) / 100;
          r.pixelsDiferentes = c.dif; r.tamanhoBaseline = c.tamA; r.tamanhoAtual = c.tamB; r.faixaY = c.faixa;
          if (c.dif) fs.writeFileSync(path.join(DIR_SAIDA, "diff-" + nome), Buffer.from(c.png, "base64"));
        }
        resultados.push(r);
      }
      await ctx.close();
    }
  } finally {
    await browser.close(); srv.kill();
  }

  // Relatório no terminal
  console.log(`\nTeste visual M14 CRM · limite ${String(LIMITE).replace(".", ",")} · ${ATUALIZAR ? "MODO ATUALIZAR BASELINE" : "comparando com tests/visual/baseline"}\n`);
  console.log("Tela         Largura   Nota     Layout");
  for (const r of resultados) {
    const problemas = [];
    if (r.layout) {
      if (r.layout.larguraConteudo > r.layout.larguraTela + 1) problemas.push(`rolagem horizontal (${r.layout.larguraConteudo}px em ${r.layout.larguraTela}px)`);
      if (r.layout.foraDaTela.length) problemas.push(`${r.layout.foraDaTela.length} elemento(s) fora da tela`);
      if (r.layout.textoCortado.length) problemas.push(`${r.layout.textoCortado.length} texto(s) cortado(s)`);
    }
    if (r.erros.length) problemas.push(`${r.erros.length} erro(s) de JavaScript`);
    const notaOk = r.nota >= LIMITE;
    r.passou = notaOk && !problemas.length;
    if (!r.passou) falhou = true;
    const nota = r.nota.toFixed(2).replace(".", ",").padStart(6);
    console.log(`${(r.passou ? "ok  " : "FAIL")} ${r.tela.padEnd(11)} ${String(r.largura).padStart(5)}px  ${nota}  ${problemas.join("; ") || "sem problemas"}${r.baseline ? "  [baseline " + r.baseline + "]" : ""}`);
    if (!notaOk && r.faixaY) console.log(`       ${r.pixelsDiferentes} px diferentes entre y=${r.faixaY[0]} e y=${r.faixaY[1]} · baseline ${r.tamanhoBaseline.join("×")} · atual ${r.tamanhoAtual.join("×")} · veja tests/visual/resultado/diff-${r.arquivo}`);
    for (const f of (r.layout?.foraDaTela || []).slice(0, 5)) console.log(`       fora da tela: ${f.d} (x ${f.left} a ${f.right})`);
    for (const f of (r.layout?.textoCortado || []).slice(0, 5)) console.log(`       texto cortado: ${f.d} (mostra ${f.visto}px de ${f.precisa}px)`);
    for (const e of r.erros.slice(0, 3)) console.log(`       erro: ${e}`);
  }
  fs.writeFileSync(path.join(DIR_SAIDA, "relatorio.json"), JSON.stringify({ quando: new Date().toISOString(), limite: LIMITE, atualizar: ATUALIZAR, resultados }, null, 2));
  // Relatório visual: baseline, atual e diferença lado a lado (abrir no navegador).
  const esc = (x) => String(x).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const linhas = resultados.map(r => {
    const img = (src, t) => `<figure><figcaption>${t}</figcaption>${src ? `<a href="${src}"><img src="${src}" loading="lazy"></a>` : "<p>—</p>"}</figure>`;
    const temAtual = fs.existsSync(path.join(DIR_SAIDA, "atual-" + r.arquivo));
    const temDiff = fs.existsSync(path.join(DIR_SAIDA, "diff-" + r.arquivo));
    const lay = r.layout ? [...r.layout.foraDaTela.map(f => "fora da tela: " + f.d), ...r.layout.textoCortado.map(f => "texto cortado: " + f.d)] : [];
    if (r.layout && r.layout.larguraConteudo > r.layout.larguraTela + 1) lay.unshift(`rolagem horizontal: ${r.layout.larguraConteudo}px em ${r.layout.larguraTela}px`);
    return `<section class="${r.passou ? "ok" : "fail"}"><h2>${esc(r.tela)} · ${r.largura}px · nota ${r.nota.toFixed(2).replace(".", ",")} ${r.passou ? "✓" : "✗"}</h2>
${lay.length ? `<ul>${lay.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
<div class="row">${img("../baseline/" + r.arquivo, "Baseline")}${img(temAtual ? "atual-" + r.arquivo : "", "Atual")}${img(temDiff ? "diff-" + r.arquivo : "", "Diferença (vermelho)")}</div></section>`;
  }).join("\n");
  fs.writeFileSync(path.join(DIR_SAIDA, "relatorio.html"), `<!doctype html><meta charset="utf-8"><title>Teste visual M14 CRM</title>
<style>body{font:14px system-ui,sans-serif;margin:24px;color:#111}section{border:1px solid #ddd;border-radius:8px;padding:12px 16px;margin:0 0 16px}
section.fail{border-color:#d33}h2{font-size:15px;margin:0 0 8px}.row{display:flex;gap:12px;align-items:flex-start}figure{margin:0;flex:1;min-width:0}
figcaption{font-size:12px;color:#666;margin-bottom:4px}img{max-width:100%;max-height:600px;border:1px solid #eee}li{color:#b00}</style>
<h1>Teste visual M14 CRM</h1><p>Limite ${String(LIMITE).replace(".", ",")} · ${resultados.filter(r => r.passou).length} de ${resultados.length} passaram · ${new Date().toLocaleString("pt-BR")}</p>
${linhas}`);
  const ok = resultados.filter(r => r.passou).length;
  const media = resultados.reduce((s, r) => s + r.nota, 0) / (resultados.length || 1);
  console.log(`\n${ok} de ${resultados.length} capturas passaram · nota média ${media.toFixed(2).replace(".", ",")} · relatório em tests/visual/resultado/relatorio.html`);
  process.exit(falhou ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
