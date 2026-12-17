// M14 CRM — Estoque (nichos com catálogo de produtos ou rota, ex.: Bamba). Controle em LATAS, com packs de n.pack.size.
// Movimentos manuais (entrada, amostra/degustação, perda, ajuste) em m14_estoque_<nicho>. As SAÍDAS DE VENDA e de BONIFICAÇÃO
// vêm do livro de Vendas e bonificação (js/vendas.js): pedido lançado na Rota ou entrada manual, a partir do início do controle.
// Cargas históricas (Omie) NÃO baixam estoque: são anteriores ao controle. Nada de saldo inventado: sem "início", o saldo fica em branco.
import { niche, todayIso, uid, nowIso } from "./store.js";
import { esc, $, toast, openModal, ic, fmtDate } from "./ui.js";
import { parseNum } from "./revenda.js";
import { loadLedger } from "./vendas.js";

export const EST_KEY = "m14_estoque_", CFG_KEY = "m14_estoque_cfg_";
export const TIPOS = { entrada: ["Entrada (compra da Bamba)", 1], amostra: ["Saída: amostra / degustação", -1], perda: ["Saída: perda ou avaria", -1], ajuste_mais: ["Ajuste de inventário (+)", 1], ajuste_menos: ["Ajuste de inventário (−)", -1] };
const rd = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? d; } catch (e) { return d; } };
const wr = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { toast("Memória do navegador cheia."); } };
export const hasStock = n => !!(n && ((n.productCatalog || []).length || n.route));
export const moves = nid => { const v = rd(EST_KEY + nid, []); return Array.isArray(v) ? v : []; };
export const stockCfg = nid => Object.assign({ inicio: "", minimo: "" }, rd(CFG_KEY + nid, {}));
const num = v => { const x = Number(v); return Number.isFinite(x) ? x : 0; };

/** Saídas vindas do livro de vendas: só lançamentos com data a partir do início e que não são carga histórica do Omie. */
export function ledgerOut(nid, inicio) {
  return loadLedger(nid).filter(e => e.date && inicio && e.date >= inicio && !/omie/i.test(e.fonte || "") && num(e.latas) > 0);
}
/** Saldo em latas = movimentos manuais − saídas de venda e bonificação do livro. `null` enquanto o controle não começou. */
export function balance(nid) {
  const c = stockCfg(nid); if (!c.inicio) return null;
  const ms = moves(nid).filter(m => m.date >= c.inicio);
  let entradas = 0, manualOut = 0; ms.forEach(m => { const s = (TIPOS[m.tipo] || [0, 0])[1]; if (s > 0) entradas += num(m.qty); else manualOut += num(m.qty); });
  const led = ledgerOut(nid, c.inicio), vend = led.filter(e => e.kind === "venda").reduce((t, e) => t + num(e.latas), 0), bon = led.filter(e => e.kind === "bonificacao").reduce((t, e) => t + num(e.latas), 0);
  return { entradas, manualOut, vend, bon, saldo: entradas - manualOut - vend - bon, inicio: c.inicio };
}

export function renderEstoque(el, ctx) {
  const n = niche(); if (!hasStock(n)) { el.innerHTML = `<div class="empty">Este nicho não usa controle de estoque.</div>`; return; }
  const c = stockCfg(n.id), b = balance(n.id), pack = (n.pack && n.pack.size) || 6, min = c.minimo === "" ? null : num(c.minimo);
  const list = moves(n.id).sort((x, y) => (y.date || "").localeCompare(x.date || "") || String(y.at || "").localeCompare(String(x.at || "")));
  const low = b && min !== null && b.saldo <= min;
  const initialCount = n.id === "bamba" && !b && !list.length;
  const pk = v => `${Math.floor(v / pack)} packs${v % pack ? " + " + (v % pack) + " latas" : ""}`;
  el.innerHTML = `
    <div class="page-head"><div><h1>Estoque</h1><p>Em latas (pack = ${pack}). Vendas e bonificações lançadas em Vendas e bonificação baixam o saldo sozinhas, a partir do início do controle. Entradas, amostras, perdas e ajustes são lançados aqui.</p></div>
      <div class="row">${initialCount ? `<button class="btn pri" id="esCount">${ic("plus")}Registrar contagem inicial</button>` : ""}<button class="btn ${initialCount ? "" : "pri"}" id="esNew">${ic("plus")}Lançar movimento</button></div></div>
    ${b ? "" : `<div class="notice warn" id="esSemInicio">O controle ainda não começou. Lance uma entrada com o que você tem hoje (ela define a data de início) para o saldo aparecer. O app não inventa saldo.</div>`}
    ${low ? `<div class="notice bad" id="esBaixo">Estoque baixo: ${b.saldo} latas, no mínimo ou abaixo (mínimo ${min}). Hora de pedir reposição.</div>` : ""}
    <div class="grid-4" id="esKpi" style="margin-top:10px">
      <div class="kpi"><div class="kpi-l">Saldo atual</div><div class="kpi-v" id="esSaldo">${b ? b.saldo : "–"}</div><div class="kpi-s">${b ? esc(pk(Math.max(0, b.saldo))) : "sem início"}</div></div>
      <div class="kpi"><div class="kpi-l">Entradas</div><div class="kpi-v" id="esEnt">${b ? b.entradas : "–"}</div></div>
      <div class="kpi"><div class="kpi-l">Saídas por venda</div><div class="kpi-v" id="esVend">${b ? b.vend : "–"}</div></div>
      <div class="kpi"><div class="kpi-l">Bonificação, amostras e perdas</div><div class="kpi-v" id="esBon">${b ? b.bon + b.manualOut : "–"}</div><div class="kpi-s">${b ? `${b.bon} bonificadas · ${b.manualOut} amostras/perdas/ajustes` : ""}</div></div>
    </div>
    <div class="grid-2" style="margin-top:12px">
      <section class="panel"><div class="panel-h"><h3>Configuração</h3></div><div class="panel-b stack">
        <label class="fld"><span>Início do controle (data da contagem inicial)</span><input class="input" type="date" id="esIni" value="${esc(c.inicio)}"></label>
        <label class="fld"><span>Estoque mínimo (latas) para avisar reposição</span><input class="input" id="esMin" value="${esc(c.minimo)}" placeholder="ex.: 72"></label>
        <div class="small muted">Cargas históricas do Omie não baixam estoque (são de antes do controle).</div></div></section>
      <section class="panel"><div class="panel-h"><h3>Movimentos</h3></div><div class="panel-b">
        ${list.length ? `<div class="tbl-wrap"><table class="tbl" id="esTbl"><thead><tr><th>Data</th><th>Tipo</th><th class="r">Latas</th><th>Nota</th><th></th></tr></thead><tbody>${list.map(m => `<tr><td>${m.date ? esc(fmtDate(m.date)) : ""}</td><td>${esc((TIPOS[m.tipo] || [m.tipo])[0])}</td><td class="r num">${(TIPOS[m.tipo] || [0, 1])[1] < 0 ? "−" : "+"}${num(m.qty)}</td><td class="small">${esc(m.nota || "")}</td><td class="r"><button class="btn sm ghost" data-del="${m.id}">Excluir</button></td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">Nenhum movimento lançado.</div>`}</div></section>
    </div>`;
  const saveCfg = () => { wr(CFG_KEY + n.id, { inicio: $("#esIni", el).value, minimo: $("#esMin", el).value.trim() }); ctx.render(); };
  $("#esIni", el).onchange = saveCfg; $("#esMin", el).onchange = saveCfg;
  $("#esNew", el).onclick = () => moveModal(n, ctx);
  const count = $("#esCount", el);
  if (count) count.onclick = () => initialCountModal(n, ctx);
  el.querySelectorAll("[data-del]").forEach(x => x.onclick = () => { wr(EST_KEY + n.id, moves(n.id).filter(m => m.id !== x.dataset.del)); ctx.render(); });
}

function initialCountModal(n, ctx) {
  const flavors = ["Guaraná", "Cola", "Açaí"];
  const m = openModal({ title: "Contagem inicial da Bamba", body: `<div class="stack">
    <label class="fld"><span>Data da contagem</span><input class="input" type="date" id="esCountDate" required max="${todayIso()}"></label>
    <div class="grid-3">${flavors.map((label, i) => `<label class="fld"><span>${label} (latas)</span><input class="input" type="number" min="0" step="1" required id="esCount${i}"></label>`).join("")}</div>
    <div class="hint">Digite 0 se não houver latas de um sabor. O total inicia o controle de estoque e a nota guarda a quantidade de cada sabor.</div>
    <div class="row"><button class="btn pri" id="esCountSave">Salvar contagem</button></div></div>` });
  $("#esCountSave", m).onclick = () => {
    const invalid = $("input:invalid", m);
    if (invalid) { invalid.reportValidity(); return; }
    const quantities = flavors.map((_, i) => $("#esCount" + i, m).valueAsNumber);
    const qty = quantities.reduce((sum, amount) => sum + amount, 0);
    const date = $("#esCountDate", m).value;
    if (stockCfg(n.id).inicio || moves(n.id).length) { toast("O controle de estoque já foi iniciado."); m.close(); ctx.render(); return; }
    const nota = flavors.map((label, i) => `${label}: ${quantities[i]} latas`).join(" · ");
    wr(EST_KEY + n.id, [{ id: uid(), tipo: "entrada", qty, date, nota, at: nowIso() }]);
    if (!moves(n.id).length) return;
    wr(CFG_KEY + n.id, { ...stockCfg(n.id), inicio: date });
    m.close(); toast("Contagem inicial registrada."); ctx.render();
  };
}
function moveModal(n, ctx) {
  const m = openModal({ title: "Lançar movimento de estoque", body: `<div class="stack">
    <label class="fld"><span>Tipo</span><select class="input" id="mvTipo">${Object.entries(TIPOS).map(([k, v]) => `<option value="${k}">${esc(v[0])}</option>`).join("")}</select></label>
    <div class="grid-2"><label class="fld"><span>Quantidade em latas</span><input class="input" id="mvQtd"></label><label class="fld"><span>Data</span><input class="input" type="date" id="mvData" value="${todayIso()}"></label></div>
    <label class="fld"><span>Nota (opcional)</span><input class="input" id="mvNota"></label>
    <div class="row"><div class="grow small muted" id="mvMsg"></div><button class="btn pri" id="mvSave">Salvar</button></div></div>` });
  $("#mvSave", m).onclick = () => {
    const q = parseNum($("#mvQtd", m).value); if (!(q > 0)) { $("#mvMsg", m).textContent = "Informe uma quantidade maior que zero."; return; }
    const l = moves(n.id); l.push({ id: uid(), tipo: $("#mvTipo", m).value, qty: Math.round(q), date: $("#mvData", m).value || todayIso(), nota: $("#mvNota", m).value.trim(), at: nowIso() });
    wr(EST_KEY + n.id, l);
    const c = stockCfg(n.id); if (!c.inicio) wr(CFG_KEY + n.id, Object.assign(c, { inicio: $("#mvData", m).value || todayIso() }));
    m.close(); toast("Movimento lançado."); ctx.render();
  };
}
