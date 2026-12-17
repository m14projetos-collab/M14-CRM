// M14 CRM — Vendas e bonificação (nichos de rota, ex.: Bamba): livro com cada entrega (cliente, data, latas, valor), separando
// venda faturada de bonificação. Pedidos lançados na Rota e cargas do Omie entram aqui sozinhos; totais por cliente e gerais,
// filtros (período, cliente, tipo) e relatórios (tela, impressão/PDF, Excel, CSV).
// Regras: bonificação NÃO é compra; data de pedido que a fonte não traz fica vazia (só o período); valor só aparece para quem tem
// acesso ao Financeiro; valor por lata de pedido novo = tabela on trade × latas, marcado como estimado.
import { state, niche, nicheAccounts, uid, todayIso, nowIso } from "./store.js";
import { esc, $, toast, openModal, ic, fmtDate, download, csvCell } from "./ui.js";
import { canView, canEdit } from "./permissoes.js";
import { xlsxBlob } from "./xlsx.js";
import { printHtml } from "./revenda.js";
import { defaultPay, payFieldsHtml, bindPayFields, readPay, payLabel } from "./condicoes.js";
import { parseNum } from "./revenda.js";

export const LEDGER_KEY = "m14_vendas_";
const brl = v => "R$ " + (Number(v) || 0).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const pct = v => (v * 100).toFixed(1).replace(".", ",") + "%";
const hasAmount = e => e.valor != null && e.valor !== "" && Number.isFinite(Number(e.valor));
export const addDays = (iso, d) => { const t = new Date(iso + "T12:00:00"); t.setDate(t.getDate() + d); return t.toISOString().slice(0, 10); };

export function loadLedger(nid) { try { const v = JSON.parse(localStorage.getItem(LEDGER_KEY + nid) || "[]"); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
function saveLedger(nid, l) { try { localStorage.setItem(LEDGER_KEY + nid, JSON.stringify(l)); } catch (e) { toast("Memória do navegador cheia."); } }
/** Lança uma entrada. `dedupe` (opcional): substitui a entrada anterior com a mesma chave (cargas repetidas não duplicam). */
export function addEntry(nid, e) {
  const l = loadLedger(nid);
  const x = Object.assign({ id: uid(), date: "", periodo: "", pIni: "", pFim: "", valor: null, valor_fonte: "", forma: "", prazo: null, venc: "", fonte: "", nota: "", at: nowIso() }, e);
  if (x.dedupe) { const i = l.findIndex(z => z.dedupe === x.dedupe); if (i >= 0) { x.id = l[i].id; l[i] = x; saveLedger(nid, l); return x; } }
  l.push(x); saveLedger(nid, l); return x;
}

const overlap = (e, from, to) => {
  if (!from && !to) return true;
  const a = e.date || e.pIni, b = e.date || e.pFim; if (!a && !b) return true;     // sem data nem período: sempre entra
  return (!to || (a || b) <= to) && (!from || (b || a) >= from);
};
/** Filtra e soma. f = { from, to, account, kind }. */
export function summarize(entries, f) {
  f = f || {};
  const rows = entries.filter(e => overlap(e, f.from, f.to) && (!f.account || e.account_id === f.account) && (!f.kind || e.kind === f.kind));
  const by = new Map();
  rows.forEach(e => {
    const key = e.account_id || e.name;
    const client = by.get(key) || { account_id: e.account_id, name: e.name, venda: 0, bonif: 0, valor: 0, comValor: 0, ultima: "" };
    if (e.kind === "venda") {
      client.venda += Number(e.latas) || 0;
      if (hasAmount(e)) { client.valor += Number(e.valor); client.comValor++; }
    } else client.bonif += Number(e.latas) || 0;
    const day = e.date || e.pFim || "";
    if (day > client.ultima) client.ultima = day;
    by.set(key, client);
  });
  const clients = [...by.values()].sort((a, b) => (b.venda + b.bonif) - (a.venda + a.bonif));
  const venda = clients.reduce((t, c) => t + c.venda, 0), bonif = clients.reduce((t, c) => t + c.bonif, 0), valor = clients.reduce((t, c) => t + c.valor, 0);
  return { rows, clients, venda, bonif, valor, comValor: clients.some(c => c.comValor > 0), ratio: venda > 0 ? bonif / venda : null,
    semValor: rows.filter(e => e.kind === "venda" && !hasAmount(e)).length };
}

let F = { from: "", to: "", account: "", kind: "" };
const when = e => e.date ? fmtDate(e.date) : (e.periodo ? "período " + e.periodo : "sem data");
const kindLabel = k => k === "venda" ? "Venda faturada" : "Bonificação";

function matrix(s, money) {
  const head = ["Cliente", "Data / período", "Tipo", "Latas", "Pagamento", "Vencimento previsto"].concat(money ? ["Valor (R$)", "Origem do valor"] : []).concat(["Origem do lançamento", "Observação"]);
  const rows = s.rows.slice().sort((a, b) => String(b.date || b.pFim).localeCompare(String(a.date || a.pFim))).map(e => [e.name, when(e), kindLabel(e.kind), e.latas, e.forma ? payLabel(e.forma, e.prazo) : "", e.venc ? fmtDate(e.venc) : ""].concat(money ? (hasAmount(e) ? [Number(e.valor), e.valor_fonte || ""] : ["", ""]) : []).concat([e.fonte || "", e.nota || ""]));
  const tot = ["TOTAL", "", "Venda faturada", s.venda, "", ""].concat(money ? [s.comValor ? s.valor : "", s.semValor ? `${s.semValor} sem valor informado` : ""] : []).concat(["", ""]);
  const tot2 = ["TOTAL", "", "Bonificação", s.bonif, "", ""].concat(money ? ["", ""] : []).concat(["", s.ratio != null ? "Bonificação / venda: " + pct(s.ratio) : ""]);
  return [head, ...rows, tot, tot2];
}
function salesChart(s) {
  const clients = s.clients.slice(0, 5);
  if (!clients.length) return "";
  const max = Math.max(1, ...clients.map(c => Math.max(c.venda, c.bonif)));
  return `<section class="panel" style="margin-top:12px"><div class="panel-h"><h3>Volume por cliente</h3></div>
    <div class="panel-b sales-chart">${clients.map(c => `<div>
      <strong>${esc(c.name)}</strong>
      <div class="small muted">${c.venda} faturadas · ${c.bonif} bonificadas</div>
      <div class="bar" aria-hidden="true"><i style="width:${c.venda / max * 100}%"></i></div>
      <div class="bar bonus" aria-hidden="true"><i style="width:${c.bonif / max * 100}%"></i></div>
    </div>`).join("")}</div></section>`;
}
function printDoc(n, s, money) {
  return `<div class="doc"><h1>Histórico de vendas e bonificação</h1><p class="small">${esc(n.name)} · gerado em ${esc(fmtDate(todayIso()))}${F.from || F.to ? ` · período ${esc(F.from ? fmtDate(F.from) : "início")} a ${esc(F.to ? fmtDate(F.to) : "hoje")}` : ""}. Uso interno.</p>
    <table class="tbl"><tr><th>Latas faturadas</th><th>Latas bonificadas</th><th>Bonificação / venda</th>${money ? "<th>Mercadoria faturada</th>" : ""}</tr><tr><td>${s.venda}</td><td>${s.bonif}</td><td>${s.ratio != null ? pct(s.ratio) : "–"}</td>${money ? `<td>${s.comValor ? brl(s.valor) : "–"}${s.semValor ? `<div class="small">${s.semValor} entrada(s) sem valor informado</div>` : ""}</td>` : ""}</tr></table>
    <h2>Por cliente</h2><table class="tbl"><tr><th>Cliente</th><th>Faturadas</th><th>Bonificadas</th><th>Bonif./venda</th>${money ? "<th>Valor</th>" : ""}</tr>
    ${s.clients.map(c => `<tr><td>${esc(c.name)}</td><td>${c.venda}</td><td>${c.bonif}</td><td>${c.venda ? pct(c.bonif / c.venda) : "–"}</td>${money ? `<td>${c.comValor ? brl(c.valor) : "–"}</td>` : ""}</tr>`).join("")}</table>
    <p class="small">Bonificação não é compra. Entradas sem data trazem só o período da fonte.</p></div>`;
}

export function renderVendas(el, ctx) {
  const n = niche(), money = canView("financeiro"), edit = canEdit("comercial");
  const all = loadLedger(n.id), s = summarize(all, F), names = [...new Map(all.map(e => [e.account_id || e.name, e.name])).entries()].sort((a, b) => a[1].localeCompare(b[1], "pt-BR"));
  el.innerHTML = `
    <div class="page-head"><div><h1>Vendas e bonificação</h1><p>Histórico por cliente, com venda faturada separada de bonificação. Pedidos novos da Rota entram aqui sozinhos.</p></div>
      <div class="row">${edit ? `<button class="btn" id="vdBon">${ic("plus")}Lançar bonificação</button><button class="btn pri" id="vdVenda">${ic("plus")}Lançar venda</button>` : ""}</div></div>
    <div class="row" id="vdFilters" style="gap:8px;flex-wrap:wrap;margin-bottom:10px">
      <label class="fld"><span>De</span><input class="input" type="date" id="fFrom" value="${esc(F.from)}"></label>
      <label class="fld"><span>Até</span><input class="input" type="date" id="fTo" value="${esc(F.to)}"></label>
      <label class="fld"><span>Cliente</span><select class="input" id="fAcc"><option value="">Todos</option>${names.map(([k, nm]) => `<option value="${esc(k)}" ${F.account === k ? "selected" : ""}>${esc(nm)}</option>`).join("")}</select></label>
      <div class="grow"></div>
      <button class="btn ghost" id="vdPrint">${ic("download")}Imprimir / PDF</button><button class="btn ghost" id="vdCsv">CSV</button><button class="btn" id="vdXlsx">Excel</button></div>
    <div class="tabsbar" role="group" aria-label="Tipo de lançamento">${[["", "Visão geral"], ["venda", "Vendas"], ["bonificacao", "Bonificação"]].map(([k, label]) => `<button type="button" aria-pressed="${k === F.kind}" class="${k === F.kind ? "on" : ""}" data-vd-kind="${k}">${label}</button>`).join("")}</div>
    <div class="grid-4" id="vdKpi">
      <div class="kpi"><div class="kpi-l">Latas faturadas</div><div class="kpi-v" id="kVenda">${s.venda}</div></div>
      <div class="kpi"><div class="kpi-l">Latas bonificadas</div><div class="kpi-v" id="kBonif">${s.bonif}</div></div>
      <div class="kpi"><div class="kpi-l">Bonificação / venda</div><div class="kpi-v" id="kRatio">${s.ratio != null ? pct(s.ratio) : "–"}</div><div class="kpi-s">latas bonificadas ÷ faturadas</div></div>
      ${money ? `<div class="kpi"><div class="kpi-l">Mercadoria faturada</div><div class="kpi-v" id="kValor">${s.comValor ? brl(s.valor) : "–"}</div>${s.semValor ? `<div class="kpi-s">${s.semValor} lançamento(s) com valor não informado</div>` : ""}</div>` : `<div class="kpi"><div class="kpi-l">Clientes</div><div class="kpi-v" id="kCli">${s.clients.length}</div><div class="kpi-s">valores só com acesso ao Financeiro</div></div>`}
    </div>
    ${salesChart(s)}
    <div class="grid-2" style="margin-top:12px">
      <section class="panel"><div class="panel-h"><h3>Por cliente</h3></div><div class="panel-b">${s.clients.length ? `<div class="tbl-wrap"><table class="tbl" id="vdCli"><thead><tr><th>Cliente</th><th class="r">Faturadas</th><th class="r">Bonificadas</th><th class="r">Bonif./venda</th>${money ? '<th class="r">Valor</th>' : ""}</tr></thead><tbody>
        ${s.clients.map(c => `<tr><td>${esc(c.name)}</td><td class="r num">${c.venda}</td><td class="r num">${c.bonif}</td><td class="r num">${c.venda ? pct(c.bonif / c.venda) : "–"}</td>${money ? `<td class="r num">${c.comValor ? brl(c.valor) : "–"}</td>` : ""}</tr>`).join("")}</tbody></table></div>` : `<div class="empty">Nenhum lançamento neste filtro.</div>`}</div></section>
      <section class="panel"><div class="panel-h"><h3>Lançamentos</h3></div><div class="panel-b">${s.rows.length ? `<div class="tbl-wrap"><table class="tbl" id="vdRows"><thead><tr><th>Cliente</th><th>Data</th><th>Tipo</th><th class="r">Latas</th>${money ? '<th class="r">Valor</th>' : ""}<th></th></tr></thead><tbody>
        ${s.rows.slice().sort((a, b) => String(b.date || b.pFim).localeCompare(String(a.date || a.pFim))).map(e => `<tr><td>${esc(e.name)}<div class="small faint">${esc(e.fonte || "")}${e.forma ? " · " + esc(payLabel(e.forma, e.prazo)) : ""}${e.venc ? " · vence " + esc(fmtDate(e.venc)) : ""}</div></td><td class="small">${esc(when(e))}</td><td><span class="tag ${e.kind === "venda" ? "ok" : "warn"}">${kindLabel(e.kind)}</span></td><td class="r num">${esc(e.latas)}</td>${money ? `<td class="r num">${hasAmount(e) ? brl(e.valor) : "–"}${e.valor_fonte && hasAmount(e) ? `<div class="small faint">${esc(e.valor_fonte)}</div>` : ""}</td>` : ""}<td class="r">${edit ? `<button class="btn sm ghost" data-del="${e.id}" aria-label="Excluir lançamento">${ic("x")}</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">Sem lançamentos.</div>`}</div></section>
    </div>`;
  const setF = (id, k) => { $(id, el).onchange = e => { F[k] = e.target.value; ctx.render(); }; };
  setF("#fFrom", "from"); setF("#fTo", "to"); setF("#fAcc", "account");
  el.querySelectorAll("[data-vd-kind]").forEach(button => button.onclick = () => {
    F.kind = button.dataset.vdKind;
    ctx.render();
    el.querySelector("[data-vd-kind].on")?.focus();
  });
  $("#vdPrint", el).onclick = () => printHtml(printDoc(n, s, money));
  const fname = "vendas-bonificacao-" + todayIso();
  $("#vdXlsx", el).onclick = () => { download(fname + ".xlsx", xlsxBlob(matrix(s, money), "Vendas e bonificação")); toast("Planilha gerada com " + s.rows.length + " lançamentos."); };
  $("#vdCsv", el).onclick = () => { download(fname + ".csv", "﻿" + matrix(s, money).map(r => r.map(v => csvCell(typeof v === "number" ? String(v).replace(".", ",") : v, ";")).join(";")).join("\r\n"), "text/csv;charset=utf-8"); };
  el.querySelectorAll("[data-del]").forEach(b => b.onclick = () => { saveLedger(n.id, loadLedger(n.id).filter(x => x.id !== b.dataset.del)); toast("Lançamento excluído."); ctx.render(); });
  const v = $("#vdVenda", el); if (v) v.onclick = () => entryModal(n, "venda", ctx, money);
  const b = $("#vdBon", el); if (b) b.onclick = () => entryModal(n, "bonificacao", ctx, money);
}

function entryModal(n, kind, ctx, money) {
  const accs = nicheAccounts(n.id).slice().sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  const m = openModal({ title: kind === "venda" ? "Lançar venda" : "Lançar bonificação", size: "sm", body: `<div class="stack">
    <label class="fld"><span>Cliente</span><select class="input" id="enAcc"><option value="">Escolha</option>${accs.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("")}</select></label>
    <div class="grid-2"><label class="fld"><span>Data</span><input class="input" type="date" id="enDate" value="${todayIso()}"></label><label class="fld"><span>Latas</span><input class="input" id="enQty" inputmode="numeric"></label></div>
    ${kind === "venda" && money ? `<label class="fld"><span>Valor da mercadoria (R$), se souber</span><input class="input" id="enVal" placeholder="vazio = não informado"></label>` : ""}
    ${kind === "venda" && n.terms ? payFieldsHtml("enPay", defaultPay(n), n) : ""}
    <label class="fld"><span>Observação</span><input class="input" id="enNote"></label>
    <div class="row"><div class="grow small muted" id="enMsg"></div><button class="btn pri" id="enSave">Salvar</button></div></div>` });
  if (kind === "venda" && n.terms) bindPayFields(m, "enPay", n);
  $("#enSave", m).onclick = () => {
    const a = accs.find(x => x.id === $("#enAcc", m).value), q = Math.round(parseNum($("#enQty", m).value));
    if (!a) { $("#enMsg", m).textContent = "Escolha o cliente."; return; } if (!(q > 0)) { $("#enMsg", m).textContent = "Informe as latas."; return; }
    const pg = kind === "venda" && n.terms ? readPay(m, "enPay") : null, d = $("#enDate", m).value || todayIso(), ve = $("#enVal", m) ? parseNum($("#enVal", m).value) : NaN, terms = n.terms;
    addEntry(n.id, { account_id: a.id, name: a.name, kind, date: d, latas: q, valor: kind === "venda" && Number.isFinite(ve) ? ve : null, valor_fonte: kind === "venda" && Number.isFinite(ve) ? "informado" : "",
      forma: kind === "venda" && terms ? pg.forma : "", prazo: kind === "venda" && terms ? pg.dias : null, venc: kind === "venda" && terms && pg.dias > 0 ? addDays(d, pg.dias) : "", fonte: "lançamento manual", nota: $("#enNote", m).value.trim() });
    m.close(); toast("Lançamento salvo."); ctx.render();
  };
}
