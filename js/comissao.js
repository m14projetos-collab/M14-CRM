import { accountById, sync, todayIso, uid } from "./store.js";
import { nicheOrders, orderDay, orderTotal } from "./products.js";
import { canEdit } from "./permissoes.js";
import { brl } from "./ops-ui.js";
import { $, $$, esc, fmtDate, openModal, toast } from "./ui.js";

const SOURCE = "https://www.gov.br/memp/pt-br/prospera-mei/teto-do-mei";
const START = "2026-12-16";
const TYPES = {
  fixo: "Fixo recebido", comissao: "Comissão recebida", premio: "Prêmio ou campanha",
  combustivel: "Combustível", lanche: "Alimentação", pedagio: "Pedágio ou estacionamento",
  das: "DAS", irpf: "IRPF", taxa: "Tarifa ou outro custo"
};
const INCOME = new Set(["fixo", "comissao", "premio"]);
const owner = () => sync.user?.id || "local";
const key = () => "m14_bamba_fechamento_" + encodeURIComponent(owner());
const moneyRound = v => Math.round((v + Number.EPSILON) * 100) / 100;
function load() {
  try { return JSON.parse(localStorage.getItem(key()) || "{}"); } catch (e) { return {}; }
}
function save(data) {
  try { localStorage.setItem(key(), JSON.stringify(data)); return true; }
  catch (e) { toast("Não foi possível salvar neste navegador."); return false; }
}
function limitFor(year, opened) {
  const ceiling = { "2026": 81000, "2027": 110000, "2028": 140000 }[year];
  if (!ceiling || (opened && opened.slice(0, 4) > year)) return null;
  return opened?.startsWith(year + "-") ? moneyRound(ceiling * (13 - Number(opened.slice(5))) / 12) : ceiling;
}
function total(rows) { return moneyRound(rows.reduce((sum, row) => sum + row.amount, 0)); }

export function renderComissao(el, month, ctx) {
  const data = load(), year = month.slice(0, 4);
  const prior = Object.keys(data.months || {}).filter(key => key < month).sort().at(-1);
  const cfg = { rate: data.months?.[prior]?.rate ?? 2.5, fixed: data.months?.[prior]?.fixed ?? 5000,
    revenue: "", ...data.months?.[month] };
  const annual = { opened: "", threshold: 80, ...data.years?.[year] };
  const rows = (data.entries || []).filter(e => e.date.startsWith(month)).sort((a, b) => b.date.localeCompare(a.date));
  const orders = nicheOrders("bamba").filter(o => {
    const day = orderDay(o.created_at);
    return day >= START && day.startsWith(month) && o.status !== "cancelado" &&
      o.on_trade?.tipo !== "bonificacao" && o.on_trade?.comissaoTitular === owner() && orderTotal(o) > 0;
  });
  const base = orders.reduce((sum, o) => sum + orderTotal(o), 0);
  const commission = moneyRound(base * cfg.rate / 100);
  const gross = (month >= START.slice(0, 7) ? cfg.fixed : 0) + commission + total(rows.filter(e => e.type === "premio"));
  const expenses = rows.filter(e => !INCOME.has(e.type));
  const actual = rows.filter(e => e.paid);
  const received = total(actual.filter(e => INCOME.has(e.type)));
  const paid = total(actual.filter(e => !INCOME.has(e.type)));
  const revenue = Object.entries(data.months || {}).filter(([ym, m]) => ym.startsWith(year + "-") && m.revenue !== "" && m.revenue != null);
  const accumulated = revenue.reduce((sum, [, m]) => sum + m.revenue, 0);
  const limit = limitFor(year, annual.opened);
  const percent = limit ? accumulated / limit * 100 : null;
  const edit = canEdit("financeiro");
  const kpi = (label, value, hint = "") => `<div class="kpi"><div class="l">${label}</div><div class="v">${brl(value)}</div><div class="s">${hint}</div></div>`;
  const numeric = (label, id, value, max = "") => `<label class="fld"><span>${label}</span><input class="input" id="${id}" type="number" min="0" step="0.01" ${max ? 'max="' + max + '"' : ""} value="${esc(value)}"></label>`;
  el.innerHTML = `<section class="panel"><div class="panel-h wrap"><h3>Minhas comissões e despesas</h3>${edit ? '<button class="btn pri" id="bcNew">Registrar recebimento ou despesa</button>' : ""}</div>
      <div class="panel-b stack"><div class="hint">Pedidos marcados como seus a partir de 16/12/2026 geram comissão na venda. Seu fechamento pessoal fica neste navegador. Use os recebimentos para conferir o caixa.</div>
      <div class="grid-4">${kpi("Vendas para comissão", base, orders.length + " pedido(s)")} ${kpi("Comissão gerada", commission, cfg.rate.toLocaleString("pt-BR") + "% no mês")} ${kpi("Bruto previsto", gross, "Fixo, comissão e prêmios")} ${kpi("Líquido previsto", gross - total(expenses), "Bruto menos despesas e tributos lançados")}</div>
      <div class="grid-3">${kpi("Recebido", received)} ${kpi("Despesas e tributos pagos", paid)} ${kpi("Líquido em caixa", received - paid)}</div></div></section>
    <section class="panel" style="margin-top:12px"><div class="panel-h"><h3>Limite do MEI em ${esc(year)}</h3></div><div class="panel-b stack">
      <div>${limit ? `<strong>${brl(accumulated)}</strong> de ${brl(limit)} · ${percent.toFixed(1).replace(".", ",")}% · ${revenue.length} mês(es) informado(s)` : "Limite indisponível para o ano selecionado."}</div>
      ${percent !== null && percent >= annual.threshold ? `<div class="notice ${percent >= 100 ? "bad" : "warn"}">${percent > 100 ? "O faturamento informado ultrapassou o teto." : percent === 100 ? "O faturamento informado atingiu o teto." : "O faturamento informado chegou ao limite de alerta."} Revise com a contabilidade quando será necessário o desenquadramento.</div>` : ""}
      <div class="hint">Informe o faturamento bruto fiscal total da sua PJ por mês, inclusive de outras atividades. Mês em branco fica fora do acompanhamento. Se abriu o MEI neste ano, informe o mês de abertura para calcular o limite proporcional. <a href="${SOURCE}" target="_blank" rel="noopener noreferrer">Fonte oficial do teto</a></div>
      ${edit ? `<form id="bcConfig" class="stack"><div class="grid-3">${numeric("Comissão do mês (%)", "bcRate", cfg.rate, 100)}${numeric("Fixo previsto do mês (R$)", "bcFixed", cfg.fixed)}${numeric("Faturamento fiscal total deste mês (R$)", "bcRevenue", cfg.revenue)}${numeric("Avisar a partir de (%)", "bcThreshold", annual.threshold, 100)}
      <label class="fld"><span>Mês de abertura do MEI</span><input class="input" type="month" id="bcOpened" value="${esc(annual.opened)}"></label></div><div><button class="btn pri">Salvar configurações</button></div></form>` : ""}</div></section>
    <section class="panel" style="margin-top:12px"><div class="panel-h"><h3>Recebimentos, prêmios e despesas</h3></div><div class="panel-b">
      ${rows.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Data</th><th>Categoria</th><th>Descrição</th><th>Status</th><th>Valor</th><th></th></tr></thead><tbody>${rows.map(e => `<tr><td>${fmtDate(e.date)}</td><td>${esc(TYPES[e.type])}</td><td>${esc(e.note)}</td><td>${e.paid ? "Realizado" : "Previsto"}</td><td>${brl(e.amount)}</td><td>${edit ? `<button class="btn sm" data-bc-edit="${esc(e.id)}">Editar</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : "Nenhum lançamento neste mês."}</div></section>
    <section class="panel" style="margin-top:12px"><div class="panel-h"><h3>Pedidos que geraram comissão</h3></div><div class="panel-b">
      ${orders.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Pedido</th><th>Cliente</th><th>Data</th><th>Venda</th></tr></thead><tbody>${orders.map(o => `<tr><td>#${esc(o.id.replace(/-/g, "").slice(0, 6).toUpperCase())}</td><td>${esc(accountById(o.account_id)?.name)}</td><td>${fmtDate(orderDay(o.created_at))}</td><td>${brl(orderTotal(o))}</td></tr>`).join("")}</tbody></table></div>` : "Nenhum pedido marcado como seu neste mês."}</div></section>`;
  if (!edit) return;
  $("#bcConfig", el).onsubmit = e => {
    e.preventDefault();
    const val = id => $("#" + id, el).value;
    const latest = load();
    latest.months = { ...latest.months, [month]: {
      rate: val("bcRate") === "" ? cfg.rate : Number(val("bcRate")),
      fixed: val("bcFixed") === "" ? cfg.fixed : Number(val("bcFixed")),
      revenue: val("bcRevenue") === "" ? "" : Number(val("bcRevenue"))
    } };
    latest.years = { ...latest.years, [year]: { opened: val("bcOpened"), threshold: Number(val("bcThreshold")) || 80 } };
    if (save(latest)) ctx.render();
  };
  $("#bcNew", el).onclick = () => entryModal(null, month, ctx);
  $$("[data-bc-edit]", el).forEach(b => b.onclick = () => entryModal(rows.find(r => r.id === b.dataset.bcEdit), month, ctx));
}

function entryModal(entry, month, ctx) {
  const today = todayIso();
  const modal = openModal({ title: entry ? "Editar lançamento pessoal" : "Lançamento pessoal", body: `<form class="stack" id="bcEntry">
    <label class="fld"><span>Categoria</span><select class="input" name="type">${Object.entries(TYPES).map(([key, label]) => `<option value="${key}" ${entry?.type === key ? "selected" : ""}>${label}</option>`).join("")}</select></label>
    <label class="fld"><span>Data</span><input class="input" name="date" type="date" required value="${esc(entry?.date || (today.startsWith(month) ? today : month + "-01"))}"></label>
    <label class="fld"><span>Valor (R$)</span><input class="input" name="amount" type="number" min="0.01" step="0.01" required value="${esc(entry?.amount ?? "")}"></label>
    <label class="fld"><span>Descrição ou origem</span><input class="input" name="note" maxlength="240" value="${esc(entry?.note || "")}" placeholder="Cliente, campanha ou referência"></label>
    <label class="row"><input name="paid" type="checkbox" ${entry?.paid ? "checked" : ""}> Já recebido ou pago</label>
    <div><button class="btn pri">Salvar lançamento</button></div></form>` });
  $("#bcEntry", modal).onsubmit = e => {
    e.preventDefault();
    if (!canEdit("financeiro")) return;
    const form = new FormData(e.target);
    const data = load();
    const updated = { id: entry?.id || uid(), type: String(form.get("type")), date: String(form.get("date")),
      amount: Number(form.get("amount")), note: String(form.get("note")).trim(), paid: form.has("paid") };
    data.entries = [...(data.entries || []).filter(row => row.id !== updated.id), updated];
    if (save(data)) { modal.close(); ctx.render(); }
  };
}
