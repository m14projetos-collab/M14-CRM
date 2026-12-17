// M14 CRM — Relatórios por abas: Visão geral, Prospecção, Clientes, Vendas, Pipeline.
// Cada aba gera UMA lista de linhas (com período, região, segmento e o filtro do gráfico clicado).
// Indicadores, gráficos, tabela e exportação (CSV, XLSX, PDF, resumo) saem dessa mesma lista: o que está na tela é o que sai no arquivo.
// Perfil externo: telefone, e-mail, contato e colunas internas (custo, margem) ficam de fora e não podem ser marcados.
import { state, nicheAccounts, accountValue, stageProb, nextTask, items, todayIso } from "./store.js";
import { esc, $, $$, money, fmtDate, toast, openModal, ic, download, csvCell } from "./ui.js";
import { getPeriod, periodRange, inR, periodBarHtml, bindPeriodBar } from "./dashboard.js";
import { classify, carteiraCfg, customerStage, isOpenDeal, regionOf, STATUS_LABEL, lastPurchase } from "./carteira.js";
import { daysInStage } from "./pipeline.js";
import { goalsPanelHtml, bindGoalsPanel, attainment } from "./metas.js";
import { bindM14, m14Button } from "./agent-m14.js";
import { bambaCommercialOrders, bambaOrdersInRange } from "./products.js";
import { canView } from "./permissoes.js";
import { brl } from "./ops-ui.js";
import { custoLata } from "./margem.js";
import { xlsxBlob, guardText } from "./xlsx.js";

export const REP_TABS = [["visao", "Visão geral"], ["prospeccao", "Prospecção"], ["clientes", "Clientes"], ["vendas", "Vendas"], ["pipeline", "Pipeline"]];
const TKEY = "m14_rep_tab";
const rep = { region: "", segment: "", drill: null };
const exp = { profile: "interno", off: {} };
const r2 = v => Math.round(v * 100) / 100;
const pct = v => v == null || !Number.isFinite(v) ? "" : (Math.round(v * 1000) / 10).toLocaleString("pt-BR") + "%";

function tabNow() { try { const t = sessionStorage.getItem(TKEY); return REP_TABS.some(x => x[0] === t) ? t : "visao"; } catch (e) { return "visao"; } }
const stageName = (n, s) => s === 0 ? "Perdido" : (n.stages[s - 1] || {}).name || "?";
const orderQty = x => { const m = String(x.title || "").match(/(\d+)\s*latas/); return m ? Number(m[1]) : 0; };
const isOrder = x => x.kind === "meeting" && x.channel === "Pedido";

function baseAccounts(n) {
  return nicheAccounts(n.id).filter(a => (!rep.region || regionOf(a, n) === rep.region) && (!rep.segment || (a.segment || "Não informado") === rep.segment));
}
function avgCost(n) {
  const c = items("products").filter(p => (p.niche === n.id || !p.niche) && Number(p.cost) > 0).map(p => Number(p.cost));
  return c.length ? c.reduce((t, v) => t + v, 0) / c.length : null;
}

/** Definição de cada aba: colunas, linhas, indicadores e gráficos. Tudo derivado das linhas já filtradas. */
function build(tab, n, r) {
  const accs = baseAccounts(n);
  const cfg = carteiraCfg(n);
  const sens = { sens: true };
  if (tab === "prospeccao") {
    const cols = [{ k: "nome", l: "Nome" }, { k: "segmento", l: "Segmento" }, { k: "regiao", l: n.route ? "Bairro" : "Região" }, { k: "fase", l: "Fase" }, { k: "origem", l: "Origem" }, { k: "criado", l: "Cadastro", t: "date" }, { k: "contatos", l: "Contatos no período", t: "int" },
      Object.assign({ k: "contato", l: "Contato" }, sens), Object.assign({ k: "telefone", l: "Telefone" }, sens)];
    const rows = accs.filter(a => inR(a.created_at, [r.from, r.to])).map(a => ({ id: a.id, nome: a.name, segmento: a.segment || "Não informado", regiao: regionOf(a, n) || "Sem região", fase: stageName(n, a.stage), origem: a.source || "Não informado", criado: String(a.created_at || "").slice(0, 10),
      contatos: state.activities.filter(x => x.account_id === a.id && x.kind !== "task" && x.kind !== "stage" && inR(x.created_at, [r.from, r.to])).length, contato: a.contact_name || "", telefone: a.phone || "", _stage: a.stage }));
    return { cols, rows, dateKey: "criado", charts: [["origem", "Por origem"], ["segmento", "Por segmento"], ["regiao", n.route ? "Por bairro" : "Por região"], ["fase", "Por fase"]],
      kpis: rs => [["Novos leads", rs.length], ["Contatados", rs.filter(x => x.contatos > 0).length], ["Avançaram de fase", rs.filter(x => x._stage >= 2).length], ["Taxa de avanço", rs.length ? pct(rs.filter(x => x._stage >= 2).length / rs.length) : "–"]] };
  }
  if (tab === "clientes") {
    const cols = [{ k: "nome", l: "Cliente" }, { k: "regiao", l: n.route ? "Bairro" : "Região" }, { k: "situacao", l: "Situação" }, { k: "ultima", l: n.route ? "Último pedido" : "Última compra", t: "date" }, { k: "pedidos", l: "Pedidos", t: "int" }, { k: "valor", l: n.value.resultLabel, t: "money" },
      Object.assign({ k: "contato", l: "Contato" }, sens), Object.assign({ k: "telefone", l: "Telefone" }, sens), Object.assign({ k: "email", l: "E-mail" }, sens)];
    const rows = accs.filter(a => a.stage >= customerStage(n)).map(a => { const k = classify(a, n, cfg); return { id: a.id, nome: a.name, regiao: regionOf(a, n) || "Sem região", situacao: k.reativar ? "Reativar" : STATUS_LABEL[k.status], ultima: lastPurchase(a), pedidos: Number((a.custom || {}).pedidos) || 0, valor: accountValue(a), contato: a.contact_name || "", telefone: a.phone || "", email: a.email || "" }; });
    return { cols, rows, charts: [["situacao", "Por situação"], ["regiao", n.route ? "Por bairro" : "Por região"]],
      kpis: rs => [["Clientes", rs.length], ["Ativos", rs.filter(x => x.situacao === "Ativo").length], ["Reativar ou recompra", rs.filter(x => x.situacao === "Reativar").length], [n.value.resultLabel + " (soma)", money(rs.reduce((t, x) => t + x.valor, 0))]],
      note: "Retrato de hoje: não depende do período." };
  }
  if (tab === "vendas") {
    const ac = n.id === "bamba" ? custoLata(n.id) : avgCost(n);
    const cols = [{ k: "data", l: "Data", t: "date" }, { k: "nome", l: "Cliente" }, { k: "regiao", l: n.route ? "Bairro" : "Região" }, { k: "tipo", l: "Tipo" }, { k: "qtd", l: n.route ? "Latas" : "Quantidade", t: "int" }, { k: "valor", l: n.id === "bamba" ? "Valor do pedido" : "Valor estimado", t: "money" },
      { k: "custo", l: "Custo interno", t: "money", internal: true }, { k: "margem", l: "Margem interna", t: "pct", internal: true }];
    const rows = [];
    const ids = new Set(accs.map(a => a.id));
    const bamba = n.id === "bamba";
    if (bamba) cols.splice(4, 0, { k: "status", l: "Situação" }, { k: "origem", l: "Origem" });
    const sales = bamba ? bambaOrdersInRange(bambaCommercialOrders(), [r.from, r.to])
      : n.route ? state.activities.filter(x => isOrder(x) && inR(x.done_at || x.created_at, [r.from, r.to])) : [];
    sales.filter(x => ids.has(x.account_id)).forEach(x => {
      const a = accs.find(y => y.id === x.account_id);
      const q = x.qty ?? orderQty(x), unit = Number(a.unit_value) || 0;
      const val = bamba && x.source === "Pedidos" ? (canView("financeiro") ? x.value : null) : (q && unit ? r2(q * unit) : null);
      const cost = ac != null && q && (!bamba || canView("financeiro")) ? r2(ac * q) : null;
      rows.push({ id: a.id, data: x.day || String(x.done_at || x.created_at).slice(0, 10), nome: a.name, regiao: regionOf(a, n) || "Sem região",
        tipo: "Pedido", status: x.status, origem: x.source, qtd: q, valor: val, custo: cost, margem: cost != null && val > 0 ? (val - cost) / val : null });
    });
    accs.filter(a => a.won_at && inR(a.won_at, [r.from, r.to])).forEach(a => {
      const unit = Number(a.unit_value) || 0;
      rows.push({ id: a.id, data: String(a.won_at).slice(0, 10), nome: a.name, regiao: regionOf(a, n) || "Sem região", tipo: n.route ? "Virou recorrente" : "Venda fechada", qtd: Number(a.qty) || 0, valor: n.route ? 0 : accountValue(a), custo: !n.route && ac != null ? r2(ac * (Number(a.qty) || 0)) : null, margem: !n.route && ac != null && unit > 0 ? (unit - ac) / unit : null });
    });
    rows.sort((x, y) => String(y.data).localeCompare(String(x.data)));
    const lost = accs.filter(a => a.stage === 0 && inR(a.lost_at, [r.from, r.to]));
    return { cols, rows, dateKey: "data", charts: [["tipo", "Por tipo"], ["regiao", n.route ? "Por bairro" : "Por região"]], lostReasons: lost,
      kpis: rs => {
        const ped = n.route ? rs.filter(x => x.tipo === "Pedido") : rs;
        const known = ped.filter(x => x.valor != null);
        const value = known.reduce((t, x) => t + x.valor, 0);
        return [[n.route ? "Pedidos" : "Vendas", ped.length], [n.route ? "Latas" : "Itens", ped.reduce((t, x) => t + x.qtd, 0)],
          [bamba ? "Total com valor disponível" : "Valor estimado", known.length ? brl(value) : "–"], ["Ticket médio", known.length ? brl(value / known.length) : "–"]];
      },
      note: bamba ? "Inclui pedidos comerciais da ficha e da Rota. Na Rota, o valor pode ser estimado pelo preço da ficha. O total e o ticket usam os valores disponíveis." : "Valor = quantidade × valor unitário da ficha (estimativa)." };
  }
  if (tab === "pipeline") {
    const cols = [{ k: "nome", l: "Oportunidade" }, { k: "fase", l: "Fase" }, { k: "regiao", l: n.route ? "Bairro" : "Região" }, { k: "valor", l: "Valor", t: "money" }, { k: "prob", l: "Prob.", t: "pct" }, { k: "ponderado", l: "Ponderado", t: "money" }, { k: "proxima", l: "Próxima ação" }, { k: "quando", l: "Data", t: "date" }, { k: "dias", l: "Dias na fase", t: "int" },
      Object.assign({ k: "contato", l: "Contato" }, sens), Object.assign({ k: "telefone", l: "Telefone" }, sens)];
    const rows = accs.filter(a => isOpenDeal(a, n)).map(a => { const t = nextTask(a.id); const p = stageProb(a, n) / 100; return { id: a.id, nome: a.name, fase: stageName(n, a.stage), _stage: a.stage, regiao: regionOf(a, n) || "Sem região", valor: accountValue(a), prob: p, ponderado: r2(accountValue(a) * p), proxima: t ? t.title : "Sem próxima ação", quando: t ? t.due_date : "", dias: daysInStage(a), contato: a.contact_name || "", telefone: a.phone || "" }; })
      .sort((x, y) => x._stage - y._stage || y.valor - x.valor);
    return { cols, rows, charts: [["fase", "Por fase"], ["regiao", n.route ? "Por bairro" : "Por região"]],
      kpis: rs => [["Em aberto", rs.length], ["Valor", money(rs.reduce((t, x) => t + x.valor, 0))], ["Previsão ponderada", money(rs.reduce((t, x) => t + x.ponderado, 0))], ["Sem próxima ação", rs.filter(x => !x.quando).length]],
      note: "Retrato de hoje: não depende do período. Previsão ponderada é estimativa." };
  }
  // visão geral: funil por fase (contas cadastradas, hoje) + indicadores do período
  const cols = [{ k: "fase", l: "Fase" }, { k: "contas", l: "Contas", t: "int" }, { k: "valor", l: "Valor", t: "money" }, { k: "prob", l: "Prob.", t: "pct" }, { k: "ponderado", l: "Ponderado", t: "money" }];
  const rows = [...n.stages.map((s, i) => { const l = accs.filter(a => a.stage === i + 1); const v = l.reduce((t, a) => t + accountValue(a), 0); return { fase: s.name, contas: l.length, valor: v, prob: s.prob / 100, ponderado: r2(v * s.prob / 100) }; }),
    (() => { const l = accs.filter(a => a.stage === 0); return { fase: "Perdido", contas: l.length, valor: l.reduce((t, a) => t + accountValue(a), 0), prob: 0, ponderado: 0 }; })()];
  const created = accs.filter(a => inR(a.created_at, [r.from, r.to])).length;
  const won = accs.filter(a => inR(a.won_at, [r.from, r.to])).length, lostP = accs.filter(a => a.stage === 0 && inR(a.lost_at, [r.from, r.to])).length;
  const ids = new Set(accs.map(a => a.id));
  const orders = n.id === "bamba" ? bambaOrdersInRange(bambaCommercialOrders(), [r.from, r.to]).filter(x => ids.has(x.account_id)).length
    : n.route ? state.activities.filter(x => ids.has(x.account_id) && isOrder(x) && inR(x.done_at || x.created_at, [r.from, r.to])).length : null;
  return { cols, rows, chartsCustom: "funnel", fixedBars: [[accs.map(a => ({ regiao: regionOf(a, n) || "Sem região" })), "regiao", n.route ? "Por bairro" : "Por região"], [accs.map(a => ({ segmento: a.segment || "Não informado" })), "segmento", "Por segmento"], [accs.filter(a => a.stage === 0).map(a => ({ motivo: a.lost_reason || "Sem motivo" })), "motivo", "Motivos de perda (todos)"]],
    kpis: () => [["Novos leads no período", created], n.route ? ["Pedidos no período", orders] : ["Vendas no período", won], ["Conversão no período", won + lostP ? pct(won / (won + lostP)) : "–"], ["Previsão ponderada (hoje)", money(rows.reduce((t, x) => t + x.ponderado, 0))]],
    note: "Funil = retrato de hoje. Indicadores com \"no período\" usam o período escolhido." };
}

const fmtCell = (c, v) => v === null || v === undefined || v === "" ? "" : c.t === "money" ? brl(v) : c.t === "pct" ? pct(v) : c.t === "date" ? fmtDate(v) : String(v);
function applyDrill(rows) { return rep.drill ? rows.filter(x => String(x[rep.drill.k]) === rep.drill.v) : rows; }
function barsHtml(rows, key, title, fixed) {
  const m = {}; rows.forEach(x => { const k = String(x[key] ?? "Não informado"); m[k] = (m[k] || 0) + 1; });
  const list = Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 10); const mx = Math.max(1, ...list.map(x => x[1]));
  return `<section class="panel"><div class="panel-h"><h3>${esc(title)}</h3></div><div class="panel-b">${list.length ? list.map(([k, v]) => (fixed ? `<div class="barrow">` : `<button class="barrow bar-btn ${rep.drill && rep.drill.k === key && rep.drill.v === k ? "on" : ""}" data-dk="${esc(key)}" data-dv="${esc(k)}" aria-label="Filtrar ${esc(k)}: ${v}">`) + `<div class="row between small"><span>${esc(k)}</span><b class="num">${v}</b></div><div class="bar"><i style="width:${v / mx * 100}%"></i></div>${fixed ? "</div>" : "</button>"}`).join("") : '<div class="muted small">Sem dados.</div>'}</div></section>`;
}
function lineHtml(rows, key, r) {
  const days = Math.round((r.to - r.from) / 864e5); const unit = days <= 31 ? "dia" : days <= 120 ? "semana" : "mes";
  const buckets = []; const d = new Date(r.from);
  while (d < r.to && buckets.length < 400) { const a = new Date(d); if (unit === "dia") d.setDate(d.getDate() + 1); else if (unit === "semana") d.setDate(d.getDate() + 7); else d.setMonth(d.getMonth() + 1); buckets.push([a, new Date(Math.min(d, r.to))]); }
  const vals = buckets.map(b => rows.filter(x => inR(x[key], b)).length); const mx = Math.max(1, ...vals);
  const W = 600, H = 170, L = 30, R = 10, T = 14, B = 24;
  const step = mx <= 4 ? 1 : Math.ceil(mx / 4); const top = step * Math.ceil(mx / step);
  const px = i => buckets.length > 1 ? L + i * (W - L - R) / (buckets.length - 1) : (W + L) / 2, py = v => H - B - v / top * (H - B - T);
  const pts = vals.map((v, i) => [px(i), py(v)]);
  // curva suave (Catmull-Rom → Bézier), sem passar do eixo
  const path = pts.map((p, i) => { if (!i) return `M${p[0]},${p[1]}`; const p0 = pts[i - 2] || pts[i - 1], p1 = pts[i - 1], p3 = pts[i + 1] || p; const c1 = [p1[0] + (p[0] - p0[0]) / 6, Math.min(H - B, p1[1] + (p[1] - p0[1]) / 6)], c2 = [p[0] - (p3[0] - p1[0]) / 6, Math.min(H - B, p[1] - (p3[1] - p1[1]) / 6)]; return `C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p[0]},${p[1]}`; }).join(" ");
  const ticks = []; for (let v = 0; v <= top; v += step) ticks.push(v);
  const col = "var(--brand-text, var(--brand))"; const showPts = vals.length <= 40;
  return `<section class="panel"><div class="panel-h"><h3>Evolução no período</h3><span class="meta">por ${unit === "mes" ? "mês" : unit} · total ${vals.reduce((s, v) => s + v, 0)}</span></div><div class="panel-b"><svg class="linechart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolução: ${vals.join(", ")}">
    <defs><linearGradient id="lcFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".18"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
    <g class="grid">${ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${py(v)}" y2="${py(v)}"/><text class="ax" x="${L - 6}" y="${py(v) + 3}" text-anchor="end">${v}</text>`).join("")}</g>
    <g style="color:${col}"><path d="${path} L${pts[pts.length - 1][0]},${H - B} L${pts[0][0]},${H - B} Z" fill="url(#lcFill)"/>
    <path d="${path}" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"/>
    ${vals.map((v, i) => `<circle class="pt" cx="${px(i)}" cy="${py(v)}" r="${showPts ? 3 : 0}" stroke="currentColor"><title>${esc(fmtDate(buckets[i][0].toISOString().slice(0, 10)))}: ${v}</title></circle>`).join("")}</g>
    <text x="${L}" y="${H - 4}" class="ax">${esc(fmtDate(buckets[0][0].toISOString().slice(0, 10)))}</text><text x="${W - R}" y="${H - 4}" text-anchor="end" class="ax">${esc(r.label.split(" a ").pop())}</text></svg></div></section>`;
}
function funnelHtml(rows) {
  const mx = Math.max(1, ...rows.map(x => x.contas));
  return `<section class="panel"><div class="panel-h"><h3>Funil por fase</h3></div><div class="panel-b">${rows.map(x => `<button class="barrow bar-btn ${rep.drill && rep.drill.v === x.fase ? "on" : ""}" data-dk="fase" data-dv="${esc(x.fase)}"><div class="row between small"><span>${esc(x.fase)}</span><span class="num muted">${x.contas}, ${esc(money(x.valor))}</span></div><div class="bar"><i style="width:${x.contas / mx * 100}%"></i></div></button>`).join("")}</div></section>`;
}
function tableHtml(def, rows) {
  if (!rows.length) return '<div class="empty boxed">Nenhum registro com estes filtros.</div>';
  return `<div class="tbl-wrap"><table class="tbl" id="repTable"><thead><tr>${def.cols.map(c => `<th class="${["money", "int", "pct"].includes(c.t) ? "r" : ""}">${esc(c.l)}${c.internal ? ' <span class="tag">interno</span>' : ""}</th>`).join("")}</tr></thead><tbody>
    ${rows.slice(0, 200).map(x => `<tr ${x.id ? `data-open="${x.id}"` : ""}>${def.cols.map(c => `<td class="${["money", "int", "pct"].includes(c.t) ? "r num" : ""}">${esc(fmtCell(c, x[c.k]))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
    ${rows.length > 200 ? `<div class="hint">Mostrando 200 de ${rows.length}. A exportação leva todas.</div>` : ""}`;
}

export function renderRelatorios(el, ctx) {
  const n = ctx.niche(); const tab = tabNow(); const per = getPeriod(); const r = periodRange(per, n);
  const def = build(tab, n, r); const rows = applyDrill(def.rows);
  const all = nicheAccounts(n.id);
  const regions = [...new Set(all.map(a => regionOf(a, n)).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const segs = [...new Set(all.map(a => a.segment || "Não informado"))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const kp = def.kpis(rows);
  el.innerHTML = `<div class="page-head"><div><h1>Relatórios</h1><p>${esc(n.name)} · dados que o seu login pode ver neste aparelho ou no banco.</p></div>
      <div class="row">${m14Button()}<button class="btn pri" id="repExport">${ic("download")}Exportar ou compartilhar</button></div></div>
    <div class="tabsbar" role="tablist" aria-label="Relatórios">${REP_TABS.map(([k, l]) => `<button role="tab" id="rtab-${k}" aria-selected="${tab === k}" class="${tab === k ? "on" : ""}" data-rt="${k}">${l}</button>`).join("")}</div>
    ${periodBarHtml(per, "", r)}
    <div class="toolbar">${regions.length ? `<select class="input" id="repReg" aria-label="Região"><option value="">Todas as regiões</option>${regions.map(x => `<option ${rep.region === x ? "selected" : ""}>${esc(x)}</option>`).join("")}</select>` : ""}
      <select class="input" id="repSeg" aria-label="Segmento"><option value="">Todos os segmentos</option>${segs.map(x => `<option ${rep.segment === x ? "selected" : ""}>${esc(x)}</option>`).join("")}</select>
      ${rep.drill ? `<span class="chip prospect" id="repDrill">Filtro do gráfico: ${esc(rep.drill.v)} <button class="icon-btn" id="repDrillX" aria-label="Tirar filtro do gráfico">${ic("x")}</button></span>` : ""}
      ${rep.region || rep.segment || rep.drill ? `<button class="btn ghost sm" id="repClear">${ic("x")}Limpar filtros</button>` : ""}</div>
    ${tab === "visao" && n.id !== "bamba" ? goalsPanelHtml(n) : ""}
    <div class="kpis rep-kpis" style="margin-top:12px">${kp.map(([l, v]) => `<div class="kpi static"><div class="l">${esc(l)}</div><div class="v num">${esc(String(v))}</div></div>`).join("")}</div>
    ${def.note ? `<div class="hint" style="margin:6px 0 10px">${esc(def.note)}</div>` : ""}
    <div class="grid g2" style="margin-top:12px">
      ${def.chartsCustom === "funnel" ? funnelHtml(def.rows) : ""}
      ${def.dateKey ? lineHtml(applyDrill(def.rows), def.dateKey, r) : ""}
      ${(def.charts || []).map(([k, t]) => barsHtml(def.rows, k, t)).join("")}
      ${def.lostReasons ? barsHtml(def.lostReasons.map(a => ({ motivo: a.lost_reason || "Sem motivo" })), "motivo", "Motivos de perda no período", true) : ""}
      ${(def.fixedBars || []).map(([list, k, t]) => barsHtml(list, k, t, true)).join("")}
    </div>
    ${tab === "visao" && n.id === "bamba" ? goalsPanelHtml(n) : ""}
    <section class="panel" style="margin-top:12px"><div class="panel-h"><h3>Registros</h3><span class="meta" id="repCount">${rows.length}</span></div><div class="panel-b flush">${tableHtml(def, rows)}</div></section>
    <details class="formula" style="margin-top:12px"><summary>Como os números são calculados</summary><div class="small" style="line-height:1.6">Indicadores, gráficos, tabela e exportação usam a mesma lista de registros. Período: ${esc(r.label)}. Clique numa barra para filtrar a tabela. Fórmulas em docs/indicadores.md.</div></details>`;
  const re = () => ctx.render();
  $$("[data-rt]", el).forEach(b => b.onclick = () => { try { sessionStorage.setItem(TKEY, b.dataset.rt); } catch (e) { /* ignore */ } rep.drill = null; re(); });
  $(".tabsbar", el).onkeydown = e => { if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return; const i = REP_TABS.findIndex(x => x[0] === tab); const nx = REP_TABS[(i + (e.key === "ArrowRight" ? 1 : REP_TABS.length - 1)) % REP_TABS.length][0]; try { sessionStorage.setItem(TKEY, nx); } catch (er) { /* ignore */ } rep.drill = null; re(); setTimeout(() => { const b = document.getElementById("rtab-" + nx); if (b) b.focus(); }, 0); };
  bindPeriodBar(el, per, re);
  const rg = $("#repReg", el); if (rg) rg.onchange = e => { rep.region = e.target.value; re(); };
  $("#repSeg", el).onchange = e => { rep.segment = e.target.value; re(); };
  const cl = $("#repClear", el); if (cl) cl.onclick = () => { rep.region = ""; rep.segment = ""; rep.drill = null; re(); };
  const dx = $("#repDrillX", el); if (dx) dx.onclick = () => { rep.drill = null; re(); };
  $$("[data-dk]", el).forEach(b => b.onclick = () => { const k = b.dataset.dk, v = b.dataset.dv; rep.drill = rep.drill && rep.drill.k === k && rep.drill.v === v ? null : { k, v }; re(); });
  $$("#repTable [data-open]", el).forEach(t => t.onclick = () => ctx.openAccount(t.dataset.open));
  $("#repExport", el).onclick = () => exportModal(n, tab, def, rows, r, ctx);
  bindM14(el, n, {
    title: "Relatórios",
    analysis: "Resuma o relatório exibido em três pontos e proponha ações mensuráveis para atingir as metas. Diga quais indicadores correspondem a um retrato de hoje, quando o contexto indicar isso. Mantenha o período do relatório separado das metas do mês.",
    message: "Crie uma mensagem de acompanhamento comercial a partir da prioridade indicada pelo relatório. Escreva um texto pronto para revisar, sem citar dados internos.",
    metrics: () => ({ aba: REP_TABS.find(([key]) => key === tab)?.[1], período: r.label, registros: rows.length,
      definição: def.note, indicadores: kp.filter(([, v]) => typeof v === "number" || /^[\d,.]+%$/.test(String(v))),
      metasDoMês: attainment(n).filter(x => x.goal && !x.money).map(({ label, value, goal, proj, perDay }) => ({ label, value, goal, proj, perDay })) })
  });
  if (tab === "visao") bindGoalsPanel(el, n, ctx);
}

// ---------------------------------------------------------------- exportar e compartilhar
const blocked = c => exp.profile === "externo" && (c.sens || c.internal);
export function exportColumns(def) { return def.cols.filter(c => !blocked(c) && !exp.off[c.k]); }
export function summaryText(n, tab, def, rows, r) {
  const kp = def.kpis(rows); const t = REP_TABS.find(x => x[0] === tab)[1];
  const f = [rep.region && "região " + rep.region, rep.segment && "segmento " + rep.segment, rep.drill && "filtro " + rep.drill.v].filter(Boolean).join(", ");
  return [`Relatório ${t} · ${n.name}`, `Período: ${r.label}${f ? " · " + f : ""}`, "", ...kp.map(([l, v]) => `${l}: ${v}`), "", `${rows.length} registros.`].join("\n");
}
function exportModal(n, tab, def, rows, r, ctx) {
  const t = REP_TABS.find(x => x[0] === tab)[1];
  const fname = `relatorio-${tab}-${todayIso()}`;
  const m = openModal({ title: "Exportar ou compartilhar · " + t, size: "lg", focus: false, body: `<div id="exBody"></div>` });
  const body = $("#exBody", m);
  const draw = () => {
    const cols = exportColumns(def);
    body.innerHTML = `<div class="stack">
      <div class="field"><span class="f">Perfil</span><div class="seg" role="radiogroup" aria-label="Perfil">${[["interno", "Uso interno"], ["externo", "Compartilhar com terceiros"]].map(([k, l]) => `<button role="radio" aria-checked="${exp.profile === k}" class="${exp.profile === k ? "on" : ""}" data-pf="${k}">${l}</button>`).join("")}</div>
        <div class="hint">${exp.profile === "externo" ? "Telefone, e-mail, contato, custo e margem internos ficam de fora e não podem ser marcados." : "Inclui o que o seu login pode ver. Use o perfil externo para enviar a cliente, fornecedor ou parceiro."}</div></div>
      <div class="field"><span class="f">Campos</span><div class="row" style="gap:6px 14px">${def.cols.map(c => `<label class="check ${blocked(c) ? "faint" : ""}"><input type="checkbox" data-col="${c.k}" ${blocked(c) ? "disabled" : exp.off[c.k] ? "" : "checked"}> ${esc(c.l)}${c.sens ? " (pessoal)" : c.internal ? " (interno)" : ""}</label>`).join("")}</div></div>
      <div class="field"><span class="f">Prévia: <span id="exCount">${rows.length}</span> registros, os mesmos da tela</span>
        <div class="tbl-wrap"><table class="tbl" id="exPrev"><thead><tr>${cols.map(c => `<th>${esc(c.l)}</th>`).join("")}</tr></thead><tbody>${rows.slice(0, 5).map(x => `<tr>${cols.map(c => `<td>${esc(fmtCell(c, x[c.k]))}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${cols.length}" class="muted">Sem registros</td></tr>`}</tbody></table></div></div>
      <div class="row" style="gap:8px"><button class="btn" id="exCsv">${ic("download")}CSV</button><button class="btn" id="exXlsx">${ic("download")}Excel (XLSX)</button><button class="btn" id="exPdf">${ic("printer")}PDF</button><div class="grow"></div><button class="btn" id="exCopy">${ic("copy")}Copiar resumo</button><button class="btn wa" id="exWa">${ic("chat")}Resumo no WhatsApp</button></div>
      <div class="hint">Planilhas protegidas: texto que começa com =, +, - ou @ vira texto (não vira fórmula). O resumo leva só os totais, sem dados pessoais.</div></div>`;
    $$("[data-pf]", body).forEach(b => b.onclick = () => { exp.profile = b.dataset.pf; draw(); });
    $$("[data-col]", body).forEach(i => i.onchange = () => { exp.off[i.dataset.col] = !i.checked; draw(); });
    const matrix = () => { const cs = exportColumns(def); return [cs.map(c => c.l), ...rows.map(x => cs.map(c => { const v = x[c.k]; if (v === null || v === undefined) return ""; if (c.t === "money" || c.t === "int") return Number(v) || 0; if (c.t === "pct") return r2(Number(v) * 100); if (c.t === "date") return v ? fmtDate(v) : ""; return String(v); }))]; };
    $("#exCsv", body).onclick = () => { if (!exportColumns(def).length) return toast("Marque ao menos um campo."); download(fname + ".csv", "﻿" + matrix().map(rw => rw.map(v => csvCell(typeof v === "number" ? String(v).replace(".", ",") : v, ";")).join(";")).join("\r\n"), "text/csv;charset=utf-8"); toast("CSV gerado com " + rows.length + " registros."); };
    $("#exXlsx", body).onclick = () => { if (!exportColumns(def).length) return toast("Marque ao menos um campo."); download(fname + ".xlsx", xlsxBlob(matrix(), t)); toast("Planilha gerada com " + rows.length + " registros."); };
    $("#exPdf", body).onclick = () => printReport(n, t, def, rows, r);
    $("#exCopy", body).onclick = async () => { try { await navigator.clipboard.writeText(summaryText(n, tab, def, rows, r)); toast("Resumo copiado."); } catch (e) { toast("Não foi possível copiar."); } };
    $("#exWa", body).onclick = () => { window.open("https://wa.me/?text=" + encodeURIComponent(summaryText(n, tab, def, rows, r)), "_blank", "noopener"); };
  };
  draw();
}
function printReport(n, t, def, rows, r) {
  const cols = exportColumns(def); const kp = def.kpis(rows);
  let d = document.getElementById("printDoc"); if (!d) { d = document.createElement("div"); d.id = "printDoc"; document.body.appendChild(d); }
  d.innerHTML = `<div class="prop-doc"><div class="prop-h"><div><div class="prop-t">Relatório ${esc(t)} · ${esc(n.name)}</div><div class="muted small">Período ${esc(r.label)}${exp.profile === "externo" ? " · versão para terceiros" : ""}</div></div><div class="small muted">Gerado em ${esc(fmtDate(todayIso()))}</div></div>
    <div class="row" style="gap:18px;margin-bottom:10px">${kp.map(([l, v]) => `<div><div class="small muted">${esc(l)}</div><b>${esc(String(v))}</b></div>`).join("")}</div>
    <table class="tbl"><thead><tr>${cols.map(c => `<th>${esc(c.l)}</th>`).join("")}</tr></thead><tbody>${rows.map(x => `<tr>${cols.map(c => `<td>${esc(fmtCell(c, x[c.k]))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  document.documentElement.classList.add("printing-doc");
  const done = () => { document.documentElement.classList.remove("printing-doc"); window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done); window.print(); setTimeout(done, 1500);
}
export { guardText };
