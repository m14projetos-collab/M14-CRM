// M14 CRM — Financeiro e fiscal da empresa (todos os nichos): contas a pagar e a receber, categorias, fluxo de caixa,
// resultado do mês por categoria e registro de notas (NFS-e/recibos). Cobranças pagas entram sozinhas como receita
// (mesmo id da cobrança, igual ao gatilho do banco). A emissão automática de NFS-e depende do provedor (fase 2).
import { margemHtml, marginCfg, saveMarginCfg } from "./margem.js";
import { state, niche, items, itemById, putItem, delItem, accountById, chargeById, upsertCharge, isValidCnpj, fmtCnpj, todayIso, nowIso } from "./store.js";
import { esc, $, $$, fmtDate, toast, openModal, confirmBox, ic, moneyShort, daysFromToday, safeUrl, download, csvCell } from "./ui.js";
import { brl, num } from "./ops-ui.js";
import { renderComissao } from "./comissao.js";
import { canEdit } from "./permissoes.js";

const NFSE_TEST = "https://www.producaorestrita.nfse.gov.br/EmissorNacional";

const DEFAULT_CATS = {
  receita: ["Venda de serviços", "Venda de produtos", "Mensalidades e assinaturas", "Infoprodutos", "Outras receitas"],
  despesa: ["Aluguel", "Folha de pagamento", "Impostos", "Materiais e insumos", "Marketing e anúncios", "Tarifas bancárias e de cobrança", "Software e sistemas", "Transporte e combustível", "Outras despesas"]
};
const FIS_KIND = { nfse: "NFS-e", nfe: "NF-e", nfce: "NFC-e", recibo: "Recibo" };
const FIS_STATUS = { pendente: { label: "Pendente", cls: "warn" }, emitida: { label: "Emitida", cls: "ok" }, cancelada: { label: "Cancelada", cls: "" }, erro: { label: "Erro", cls: "bad" } };
let month = todayIso().slice(0, 7);
let tab = "lancamentos";
let kindF = "todos";

function ensureCategories() {
  if (items("finCategories").length) return;
  Object.entries(DEFAULT_CATS).forEach(([kind, list]) => list.forEach(name => putItem("finCategories", { kind, name })));
}
const catName = id => { const c = id && itemById("finCategories", id); return c ? c.name : ""; };
const monthOf = e => String(e.competence || e.due_date || e.created_at || "").slice(0, 7);
const paidMonth = e => String(e.paid_at || "").slice(0, 7);
function shiftMonth(ym, d) { const [y, m] = ym.split("-").map(Number); const x = new Date(y, m - 1 + d, 1); return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0"); }
function monthLabel(ym) { const [y, m] = ym.split("-").map(Number); const t = new Date(y, m - 1, 1).toLocaleDateString("pt-BR", { month: "long", year: "numeric" }); return t.charAt(0).toUpperCase() + t.slice(1); }
function isLate(e) { return e.status === "previsto" && e.due_date && daysFromToday(e.due_date) < 0; }

export function finSummary(ym) {
  const all = items("finEntries").filter(e => e.status !== "cancelado");
  const sum = (l) => l.reduce((t, e) => t + num(e.amount), 0);
  const recReal = all.filter(e => e.kind === "receita" && e.status === "pago" && paidMonth(e) === ym);
  const despReal = all.filter(e => e.kind === "despesa" && e.status === "pago" && paidMonth(e) === ym);
  const aPagar = all.filter(e => e.kind === "despesa" && e.status === "previsto" && String(e.due_date || monthOf(e)).slice(0, 7) <= ym);
  const aReceber = all.filter(e => e.kind === "receita" && e.status === "previsto" && String(e.due_date || monthOf(e)).slice(0, 7) <= ym);
  return { receitas: sum(recReal), despesas: sum(despReal), saldo: sum(recReal) - sum(despReal), aPagar: sum(aPagar), aPagarQtd: aPagar.length, atrasadas: aPagar.filter(isLate).length, aReceber: sum(aReceber) };
}

export function renderFinanceiro(el, ctx) {
  const tabs = [["lancamentos", "Lançamentos"], ["fluxo", "Fluxo e resultado"], ["margem", "Margem e DRE"], ["fiscal", "Fiscal"]];
  if (niche().id === "bamba") tabs.unshift(["comissao", "Minhas comissões"]);
  else if (tab === "comissao") tab = "lancamentos";
  ensureCategories();
  const s = finSummary(month);
  const openCharges = state.charges.filter(c => c.status === "aberta" && String(c.due_date).slice(0, 7) === month).reduce((t, c) => t + num(c.amount), 0);
  el.innerHTML = `
    <div class="page-head"><div><h1>Financeiro</h1><p>Caixa da empresa em todos os nichos: o que entrou, o que saiu e o que vence. Cobranças pagas entram sozinhas como receita.</p></div>
      <div class="row"><button class="btn" id="fnCsv">${ic("download")}Exportar para o contador</button><button class="btn" id="fnCat">${ic("layers")}Categorias</button><button class="btn pri" id="fnNew">${ic("plus")}Novo lançamento</button></div></div>
    <div class="row" style="margin-bottom:12px;gap:6px"><button class="icon-btn" id="fnPrev" aria-label="Mês anterior">${ic("chevron", "left")}</button><b style="min-width:150px;text-align:center">${esc(monthLabel(month))}</b><button class="icon-btn" id="fnNext" aria-label="Próximo mês">${ic("chevron", "right")}</button>${month !== todayIso().slice(0, 7) ? `<button class="btn sm" id="fnNow">Mês atual</button>` : ""}</div>
    <div class="metrics">
      <div class="metric"><div class="l">Entrou no mês</div><div class="v">${moneyShort(s.receitas)}</div><div class="s">${openCharges ? moneyShort(openCharges) + " ainda em cobranças abertas" : "receitas recebidas"}</div></div>
      <div class="metric"><div class="l">Saiu no mês</div><div class="v">${moneyShort(s.despesas)}</div><div class="s">despesas pagas</div></div>
      <div class="metric"><div class="l">Saldo do mês</div><div class="v ${s.saldo < 0 ? "bad" : ""}">${moneyShort(s.saldo)}</div><div class="s">entrou menos saiu</div></div>
      <div class="metric"><div class="l">A pagar</div><div class="v ${s.atrasadas ? "bad" : ""}">${moneyShort(s.aPagar)}</div><div class="s">${s.aPagarQtd} ${s.aPagarQtd === 1 ? "conta" : "contas"}${s.atrasadas ? ", " + s.atrasadas + " em atraso" : ""}</div></div>
    </div>
    <div class="seg" style="margin-top:16px;flex-wrap:wrap;height:auto">${tabs.map(([k, l]) => `<button class="${tab === k ? "on" : ""}" data-ft="${k}">${l}</button>`).join("")}</div>
    <div id="fnBody" style="margin-top:12px"></div>`;
  const body = $("#fnBody", el);
  if (tab === "fluxo") body.innerHTML = fluxoHtml();
  else if (tab === "comissao") renderComissao(body, month, ctx);
  else if (tab === "margem") body.innerHTML = margemHtml(niche(), month);
  else if (tab === "fiscal") body.innerHTML = fiscalHtml();
  else body.innerHTML = lancHtml();
  const nfTest = $("#fsPrepararTeste", el);
  if (nfTest) nfTest.onclick = () => nfseTestModal(month);
  const mgc = $("#mgCusto", el); if (mgc) mgc.onchange = () => { saveMarginCfg(niche().id, Object.assign(marginCfg(niche().id), { custoLata: mgc.value.trim() })); ctx.render(); };
  $("#fnNew", el).onclick = () => entryModal(null, {}, ctx);
  $("#fnCat", el).onclick = () => catsModal(ctx);
  $("#fnCsv", el).onclick = () => exportEntries();
  $("#fnPrev", el).onclick = () => { month = shiftMonth(month, -1); ctx.render(); };
  $("#fnNext", el).onclick = () => { month = shiftMonth(month, 1); ctx.render(); };
  const nw = $("#fnNow", el); if (nw) nw.onclick = () => { month = todayIso().slice(0, 7); ctx.render(); };
  $$("[data-ft]", el).forEach(b => b.onclick = () => { tab = b.dataset.ft; ctx.render(); });
  $$("[data-kf]", el).forEach(b => b.onclick = () => { kindF = b.dataset.kf; ctx.render(); });
  $$("[data-fe]", el).forEach(b => b.onclick = () => entryModal(b.dataset.fe, {}, ctx));
  $$("[data-fpay]", el).forEach(b => b.onclick = () => { putItem("finEntries", { id: b.dataset.fpay, status: "pago", paid_at: todayIso() }); toast("Baixa registrada."); ctx.render(); });
  $$("[data-fd]", el).forEach(b => b.onclick = () => fiscalModal(b.dataset.fd, {}, ctx));
  $$("[data-fnf]", el).forEach(b => b.onclick = () => nfForCharge(b.dataset.fnf, ctx));
  const fnew = $("#fsNew", el); if (fnew) fnew.onclick = () => fiscalModal(null, {}, ctx);
  $$("[data-open]", el).forEach(b => b.onclick = e => { e.preventDefault(); ctx.openAccount(b.dataset.open); });
}

function lancHtml() {
  const list = items("finEntries").filter(e => (monthOf(e) === month || paidMonth(e) === month || (e.status === "previsto" && String(e.due_date || "").slice(0, 7) === month)) && (kindF === "todos" || e.kind === kindF))
    .sort((a, b) => String(a.due_date || a.paid_at || "").localeCompare(String(b.due_date || b.paid_at || "")));
  const late = items("finEntries").filter(e => isLate(e) && String(e.due_date).slice(0, 7) < month);
  return `<section class="panel"><div class="panel-h wrap"><h3>Lançamentos</h3><div class="seg">${[["todos", "Todos"], ["receita", "Receitas"], ["despesa", "Despesas"]].map(([k, l]) => `<button class="${kindF === k ? "on" : ""}" data-kf="${k}">${l}</button>`).join("")}</div></div>
    <div class="panel-b flush">${late.length ? `<div class="notice" style="margin:12px 16px">${late.length} ${late.length === 1 ? "conta de meses anteriores está" : "contas de meses anteriores estão"} em atraso: ${late.slice(0, 3).map(e => `<a href="#" data-fe="${e.id}">${esc(e.description)}</a>`).join(", ")}${late.length > 3 ? "…" : ""}</div>` : ""}
    ${list.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Vencimento</th><th>Descrição</th><th>Categoria</th><th class="r">Valor</th><th>Situação</th><th></th></tr></thead><tbody>
      ${list.map(e => { const a = e.account_id && accountById(e.account_id); const late = isLate(e);
        return `<tr><td class="num">${esc(fmtDate(e.due_date || e.paid_at))}</td><td><a href="#" data-fe="${e.id}">${esc(e.description)}</a><div class="small faint">${a ? esc(a.name) : esc(e.supplier || "")}${e.charge_id ? " · cobrança" : ""}</div></td>
          <td>${esc(catName(e.category_id) || (e.charge_id ? "Recebimentos de clientes" : ""))}</td><td class="r num ${e.kind === "despesa" ? "bad-t" : ""}">${e.kind === "despesa" ? "−" : "+"}${brl(e.amount)}</td>
          <td><span class="tag ${e.status === "pago" ? "ok" : (late ? "bad" : (e.status === "cancelado" ? "" : "warn"))}">${e.status === "pago" ? (e.kind === "receita" ? "Recebido" : "Pago") + (e.paid_at ? " " + fmtDate(e.paid_at).slice(0, 5) : "") : e.status === "cancelado" ? "Cancelado" : late ? "Atrasado" : "Previsto"}</span></td>
          <td class="r">${e.status === "previsto" ? `<button class="btn sm" data-fpay="${e.id}">${e.kind === "receita" ? "Recebido" : "Pago"}</button>` : ""}</td></tr>`; }).join("")}</tbody></table></div>`
      : `<div class="empty">Nada lançado em ${esc(monthLabel(month))}. Lance as despesas fixas (aluguel, folha, sistemas) com repetição mensal e registre as receitas que não passam por Cobranças.</div>`}</div></section>`;
}

function fluxoHtml() {
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(month, i - 5));
  const data = months.map(ym => Object.assign({ ym }, finSummary(ym)));
  const max = Math.max(1, ...data.map(d => Math.max(d.receitas, d.despesas)));
  let acc = 0;
  const byCat = kind => { const m = {}; items("finEntries").filter(e => e.kind === kind && e.status === "pago" && paidMonth(e) === month).forEach(e => { const k = catName(e.category_id) || (e.charge_id ? "Recebimentos de clientes" : "Sem categoria"); m[k] = (m[k] || 0) + num(e.amount); }); return Object.entries(m).sort((a, b) => b[1] - a[1]); };
  const rec = byCat("receita"), desp = byCat("despesa");
  const tr = rec.reduce((t, x) => t + x[1], 0), td = desp.reduce((t, x) => t + x[1], 0);
  return `<div class="split"><section class="panel"><div class="panel-h"><h3>Fluxo de caixa (6 meses)</h3><span class="meta">realizado</span></div><div class="panel-b">
      <div class="cash" role="img" aria-label="Entradas e saídas por mês">${data.map(d => `<div class="cash-m"><div class="cash-bars"><i class="in" style="height:${Math.round(d.receitas / max * 100)}%" title="Entrou ${brl(d.receitas)}"></i><i class="out" style="height:${Math.round(d.despesas / max * 100)}%" title="Saiu ${brl(d.despesas)}"></i></div><span>${esc(monthLabel(d.ym).slice(0, 3))}</span></div>`).join("")}</div>
      <div class="rail-legend"><span><i class="sw" style="background:var(--ok)"></i>Entrou</span><span><i class="sw" style="background:var(--bad)"></i>Saiu</span></div>
      <div class="tbl-wrap" style="margin-top:12px"><table class="tbl"><thead><tr><th>Mês</th><th class="r">Entrou</th><th class="r">Saiu</th><th class="r">Saldo</th><th class="r">Acumulado</th></tr></thead><tbody>
        ${data.map(d => { acc += d.saldo; return `<tr><td>${esc(monthLabel(d.ym))}</td><td class="r num">${brl(d.receitas)}</td><td class="r num">${brl(d.despesas)}</td><td class="r num ${d.saldo < 0 ? "bad-t" : ""}">${brl(d.saldo)}</td><td class="r num ${acc < 0 ? "bad-t" : ""}">${brl(acc)}</td></tr>`; }).join("")}</tbody></table></div>
      <div class="hint">Acumulado considera só os 6 meses mostrados e o que foi lançado no M14 (não é o saldo do banco).</div></div></section>
    <section class="panel"><div class="panel-h"><h3>Resultado de ${esc(monthLabel(month).split(" ")[0])}</h3></div><div class="panel-b">
      <div class="form-sec">Receitas</div>${rec.length ? rec.map(([k, v]) => `<div class="kv"><span>${esc(k)}</span><b class="num">${brl(v)}</b></div>`).join("") : '<div class="faint small">Nenhuma.</div>'}
      <div class="form-sec">Despesas</div>${desp.length ? desp.map(([k, v]) => `<div class="kv"><span>${esc(k)}</span><b class="num">${brl(v)}</b></div>`).join("") : '<div class="faint small">Nenhuma.</div>'}
      <div class="kv" style="border-top:1px solid var(--line);margin-top:8px;padding-top:8px"><span>Resultado</span><b class="num ${tr - td < 0 ? "bad-t" : ""}">${brl(tr - td)}</b></div>
      <div class="hint">Regime de caixa (pela data do pagamento). Não substitui a contabilidade.</div></div></section></div>`;
}

function fiscalHtml() {
  const docs = items("fiscalDocs").slice().sort((a, b) => String(b.issued_at || b.created_at).localeCompare(String(a.issued_at || a.created_at)));
  const semNota = state.charges.filter(c => c.status === "paga" && !c.nfse_number).sort((a, b) => String(b.paid_at).localeCompare(String(a.paid_at)));
  return `<div class="split"><section class="panel"><div class="panel-h"><h3>Notas e recibos</h3><button class="btn sm" id="fsNew">${ic("plus")}Registrar nota</button></div><div class="panel-b flush">
      ${docs.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Tipo</th><th>Número</th><th>Cliente</th><th>Data</th><th class="r">Valor</th><th>Situação</th></tr></thead><tbody>
        ${docs.map(d => { const a = d.account_id && accountById(d.account_id); const S = FIS_STATUS[d.status] || FIS_STATUS.pendente; return `<tr><td>${esc(FIS_KIND[d.kind] || d.kind)}</td><td class="num"><a href="#" data-fd="${d.id}">${esc(d.number || "sem número")}</a>${d.pdf_url ? ` <a href="${esc(safeUrl(d.pdf_url))}" target="_blank" rel="noopener" class="small">PDF</a>` : ""}</td>
          <td>${a ? `<a href="#" data-open="${a.id}">${esc(a.name)}</a>` : ""}</td><td class="num">${esc(fmtDate(d.issued_at))}</td><td class="r num">${d.amount != null ? brl(d.amount) : ""}</td><td><span class="tag ${S.cls}">${S.label}</span></td></tr>`; }).join("")}</tbody></table></div>`
        : '<div class="empty">Nenhuma nota registrada. Ao registrar o número da NFS-e numa cobrança paga, ela aparece aqui.</div>'}</div></section>
    <div class="stack"><section class="panel"><div class="panel-h"><h3>Pagas sem nota</h3><span class="meta">${semNota.length}</span></div><div class="panel-b flush">
      ${semNota.length ? semNota.slice(0, 12).map(c => { const a = accountById(c.account_id); return `<div class="li"><div class="grow" style="min-width:0"><div class="t">${esc(a ? a.name : "Sem cliente")}</div><div class="s">${esc(c.description)}, ${brl(c.paid_amount ?? c.amount)}</div></div><button class="btn sm" data-fnf="${c.id}">Informar NFS-e</button></div>`; }).join("") : '<div class="empty">Tudo com nota.</div>'}</div></section>
      <section class="panel"><div class="panel-h"><h3>Emissão</h3></div><div class="panel-b prose small">
      ${niche().id === "bamba" && canEdit("financeiro") ? '<p>Prepare a nota do seu serviço de promoção de vendas à Bamba pelo Emissor Nacional de homologação.</p><button class="btn" id="fsPrepararTeste">Preparar NFS-e de teste</button>' : '<p>Emita a nota no portal fiscal aplicável e registre o número aqui.</p>'}</div></section></div></div>`;
}

function nfseTestModal(month) {
  const modal = openModal({ title: "Preparar NFS-e em homologação", body: `<form id="nfseTestForm" class="stack">
    <div class="notice warn">Homologação · documento sem valor fiscal. Esta tela prepara os dados para copiar no Emissor Nacional de testes.</div>
    <div class="hint">CNAE 7319-0/02 · Promoção de vendas · código de tributação nacional 170601. Use para a prestação de serviço contratada.</div>
    <label class="fld"><span>Razão social do tomador</span><input class="input" name="name" required maxlength="150"></label>
    <label class="fld"><span>CNPJ do tomador</span><input class="input" name="cnpj" inputmode="numeric" required maxlength="18"></label>
    <div class="grid g2"><label class="fld"><span>Competência</span><input class="input" name="date" type="date" required value="${esc(todayIso().startsWith(month) ? todayIso() : month + "-01")}"></label>
    <label class="fld"><span>Valor do serviço (R$)</span><input class="input" name="amount" type="number" min="0.01" step="0.01" required></label></div>
    <label class="fld"><span>Descrição do serviço</span><textarea class="input" name="description" rows="2" required maxlength="1000">Serviços de promoção de vendas prestados à Bamba.</textarea></label>
    <button class="btn pri">Gerar prévia</button>
    <label class="fld" id="nfseTestPreview" hidden><span>Prévia para copiar</span><textarea readonly class="input" rows="8"></textarea></label>
    <a class="btn" href="${NFSE_TEST}" target="_blank" rel="noopener noreferrer">Abrir Emissor Nacional de homologação</a>
  </form>` });
  const form = $("#nfseTestForm", modal);
  const preview = $("#nfseTestPreview", modal);
  form.oninput = () => { preview.hidden = true; $("textarea", preview).value = ""; };
  form.onsubmit = e => {
    e.preventDefault();
    const values = new FormData(form);
    const cnpj = values.get("cnpj"), name = values.get("name").trim(), description = values.get("description").trim();
    if (!isValidCnpj(cnpj) || !name || !description) { toast("Confira o CNPJ, a razão social e a descrição do serviço."); return; }
    $("textarea", preview).value = ["HOMOLOGAÇÃO — SEM VALOR FISCAL", "CNAE: 7319-0/02", "Código nacional: 170601",
      `Tomador: ${name} — ${fmtCnpj(cnpj)}`, `Competência: ${fmtDate(values.get("date"))}`,
      `Valor do serviço: ${brl(Number(values.get("amount")))}`, `Descrição: ${description}`].join("\n");
    preview.hidden = false;
    $("textarea", preview).focus();
    $("textarea", preview).select();
  };
}

function catOptions(kind, sel) {
  return items("finCategories").filter(c => c.kind === kind).sort((a, b) => a.name.localeCompare(b.name)).map(c => `<option value="${c.id}" ${c.id === sel ? "selected" : ""}>${esc(c.name)}</option>`).join("");
}

export function entryModal(id, prefill, ctx) {
  ensureCategories();
  const ex = id ? itemById("finEntries", id) : null;
  const e = ex || Object.assign({ kind: "despesa", description: "", amount: "", category_id: "", due_date: todayIso(), status: "previsto", paid_at: "", supplier: "", doc_number: "", notes: "" }, prefill);
  const fromCharge = ex && ex.charge_id;
  const m = openModal({ title: ex ? "Lançamento" : "Novo lançamento", size: "sm", body: `<div class="stack">
    ${fromCharge ? `<div class="notice info">Criado pela cobrança paga${chargeById(ex.charge_id) ? ": " + esc(chargeById(ex.charge_id).description) : ""}. Valor e situação seguem a cobrança.</div>` : ""}
    <div class="seg" id="feKind">${[["despesa", "Despesa"], ["receita", "Receita"]].map(([k, l]) => `<button type="button" class="${e.kind === k ? "on" : ""}" data-k="${k}" ${fromCharge ? "disabled" : ""}>${l}</button>`).join("")}</div>
    <div class="field"><label class="f" for="feDesc">Descrição</label><input class="input" id="feDesc" value="${esc(e.description)}" placeholder="Ex.: Aluguel, Conta de luz, Venda no balcão"></div>
    <div class="grid g2"><div class="field"><label class="f" for="feAmt">Valor (R$)</label><input class="input" id="feAmt" type="number" min="0" step="0.01" value="${esc(e.amount)}" ${fromCharge ? "disabled" : ""}></div>
      <div class="field"><label class="f" for="feCat">Categoria</label><select class="input" id="feCat"></select></div></div>
    <div class="grid g2"><div class="field"><label class="f" for="feDue">Vencimento</label><input class="input" id="feDue" type="date" value="${esc(e.due_date || "")}"></div>
      <div class="field"><label class="f" for="fePaid">Pago / recebido em</label><input class="input" id="fePaid" type="date" value="${esc(e.status === "pago" ? String(e.paid_at || "").slice(0, 10) : "")}" ${fromCharge ? "disabled" : ""}><div class="hint">Vazio = ainda previsto.</div></div></div>
    <div class="grid g2"><div class="field"><label class="f" for="feSup">Fornecedor / quem pagou</label><input class="input" id="feSup" value="${esc(e.supplier || "")}"></div>
      <div class="field"><label class="f" for="feDoc">Documento (nota, boleto)</label><input class="input" id="feDoc" value="${esc(e.doc_number || "")}"></div></div>
    ${ex ? "" : `<div class="field"><label class="f" for="feRep">Repetir todo mês</label><select class="input" id="feRep"><option value="1">Não repetir</option>${[3, 6, 12].map(v => `<option value="${v}">${v} meses (inclui este)</option>`).join("")}</select></div>`}
    <div class="field"><label class="f" for="feNotes">Observações</label><textarea class="input" id="feNotes" rows="2">${esc(e.notes || "")}</textarea></div></div>`,
    footer: `${ex && !fromCharge ? `<button class="btn danger" id="feDel">Excluir</button><div class="grow"></div>` : ""}<button class="btn pri" id="feOk">Salvar</button>` });
  let kind = e.kind;
  const fillCats = () => { $("#feCat", m).innerHTML = `<option value="">Sem categoria</option>` + catOptions(kind, e.category_id); };
  $$("#feKind [data-k]", m).forEach(b => b.onclick = () => { kind = b.dataset.k; $$("#feKind [data-k]", m).forEach(x => x.classList.toggle("on", x === b)); fillCats(); });
  fillCats();
  $("#feOk", m).onclick = () => {
    const desc = $("#feDesc", m).value.trim(); const amt = num($("#feAmt", m).value); const due = $("#feDue", m).value; const paid = $("#fePaid", m).value;
    if (!desc) return toast("Descreva o lançamento.");
    if (!(amt > 0)) return toast("Informe um valor maior que zero.");
    if (!due && !paid) return toast("Informe o vencimento ou a data do pagamento.");
    const base = { kind, description: desc.slice(0, 200), category_id: $("#feCat", m).value || null, supplier: $("#feSup", m).value.trim(), doc_number: $("#feDoc", m).value.trim(), notes: $("#feNotes", m).value.trim() };
    if (fromCharge) { putItem("finEntries", Object.assign({ id: ex.id }, { description: base.description, category_id: base.category_id, notes: base.notes, due_date: due || ex.due_date })); m.close(); ctx.render(); return; }
    const rep = ex ? 1 : Number($("#feRep", m).value) || 1;
    for (let i = 0; i < rep; i++) {
      const d = due ? shiftMonth(due.slice(0, 7), i) + due.slice(7) : null;
      const dd = d ? fixDay(d) : null;
      putItem("finEntries", Object.assign(ex ? { id: ex.id } : {}, base, { amount: amt, due_date: dd, competence: (dd || paid).slice(0, 7) + "-01",
        status: i === 0 && paid ? "pago" : "previsto", paid_at: i === 0 && paid ? paid : null }));
    }
    m.close(); toast(rep > 1 ? rep + " lançamentos criados." : "Lançamento salvo."); ctx.render();
  };
  const del = $("#feDel", m);
  if (del) del.onclick = async () => { if (await confirmBox("Excluir este lançamento?", "Excluir", true)) { delItem("finEntries", ex.id); m.close(); ctx.render(); } };
}
function fixDay(iso) { const [y, mo, d] = iso.split("-").map(Number); const last = new Date(y, mo, 0).getDate(); return y + "-" + String(mo).padStart(2, "0") + "-" + String(Math.min(d, last)).padStart(2, "0"); }

function catsModal(ctx) {
  ensureCategories();
  const draw = () => {
    m.querySelector(".modal-b").innerHTML = `<div class="grid g2">${["receita", "despesa"].map(k => `<div><div class="form-sec">${k === "receita" ? "Receitas" : "Despesas"}</div>
      ${items("finCategories").filter(c => c.kind === k).sort((a, b) => a.name.localeCompare(b.name)).map(c => `<div class="kv"><span>${esc(c.name)}</span><button class="icon-btn" data-cx="${c.id}" aria-label="Excluir categoria">${ic("x")}</button></div>`).join("")}
      <div class="row" style="margin-top:8px;flex-wrap:nowrap"><input class="input" id="cn_${k}" placeholder="Nova categoria"><button class="btn" data-ca="${k}">${ic("plus")}</button></div></div>`).join("")}</div>`;
    $$("[data-ca]", m).forEach(b => b.onclick = () => { const i = $("#cn_" + b.dataset.ca, m); const v = i.value.trim(); if (v.length < 2) return; if (items("finCategories").some(c => c.kind === b.dataset.ca && c.name.toLowerCase() === v.toLowerCase())) return toast("Já existe."); putItem("finCategories", { kind: b.dataset.ca, name: v }); draw(); });
    $$("[data-cx]", m).forEach(b => b.onclick = async () => { if (await confirmBox("Excluir a categoria? Os lançamentos ficam sem categoria.", "Excluir", true)) { items("finEntries").filter(e => e.category_id === b.dataset.cx).forEach(e => putItem("finEntries", { id: e.id, category_id: null })); delItem("finCategories", b.dataset.cx); draw(); ctx.render(); } });
  };
  const m = openModal({ title: "Categorias", body: "" });
  draw();
}

function fiscalModal(id, prefill, ctx) {
  const ex = id ? itemById("fiscalDocs", id) : null;
  const d = ex || Object.assign({ kind: "nfse", status: "emitida", number: "", series: "", issued_at: todayIso(), amount: "", account_id: "", pdf_url: "" }, prefill);
  const accs = state.accounts.slice().sort((a, b) => a.name.localeCompare(b.name));
  const m = openModal({ title: ex ? "Nota " + (d.number || "") : "Registrar nota", size: "sm", body: `<div class="stack">
    <div class="grid g2"><div class="field"><label class="f" for="fdKind">Tipo</label><select class="input" id="fdKind">${Object.entries(FIS_KIND).map(([k, l]) => `<option value="${k}" ${d.kind === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div class="field"><label class="f" for="fdSt">Situação</label><select class="input" id="fdSt">${Object.entries(FIS_STATUS).map(([k, v]) => `<option value="${k}" ${d.status === k ? "selected" : ""}>${v.label}</option>`).join("")}</select></div></div>
    <div class="grid g3"><div class="field"><label class="f" for="fdNum">Número</label><input class="input" id="fdNum" value="${esc(d.number || "")}"></div><div class="field"><label class="f" for="fdSer">Série</label><input class="input" id="fdSer" value="${esc(d.series || "")}"></div>
      <div class="field"><label class="f" for="fdDate">Emissão</label><input class="input" id="fdDate" type="date" value="${esc(String(d.issued_at || "").slice(0, 10))}"></div></div>
    <div class="grid g2"><div class="field"><label class="f" for="fdAcc">Cliente</label><select class="input" id="fdAcc"><option value="">—</option>${accs.map(a => `<option value="${a.id}" ${a.id === d.account_id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select></div>
      <div class="field"><label class="f" for="fdAmt">Valor (R$)</label><input class="input" id="fdAmt" type="number" min="0" step="0.01" value="${esc(d.amount ?? "")}"></div></div>
    <div class="field"><label class="f" for="fdPdf">Link do PDF (https, opcional)</label><input class="input" id="fdPdf" value="${esc(d.pdf_url || "")}"></div></div>`,
    footer: `${ex ? `<button class="btn danger" id="fdDel">Excluir</button><div class="grow"></div>` : ""}<button class="btn pri" id="fdOk">Salvar</button>` });
  $("#fdOk", m).onclick = () => {
    const pdf = $("#fdPdf", m).value.trim();
    if (pdf && !/^https:\/\//i.test(safeUrl(pdf))) return toast("O link do PDF precisa ser https.");
    const dt = $("#fdDate", m).value;
    putItem("fiscalDocs", Object.assign(ex ? { id: ex.id } : { provider: "manual" }, { kind: $("#fdKind", m).value, status: $("#fdSt", m).value, number: $("#fdNum", m).value.trim(), series: $("#fdSer", m).value.trim(),
      issued_at: dt ? dt + "T12:00:00.000Z" : null, account_id: $("#fdAcc", m).value || null, amount: $("#fdAmt", m).value === "" ? null : num($("#fdAmt", m).value), pdf_url: pdf ? safeUrl(pdf) : "" }));
    if (ex && ex.charge_id && $("#fdNum", m).value.trim()) { const c = chargeById(ex.charge_id); if (c && c.nfse_number !== $("#fdNum", m).value.trim()) upsertCharge({ id: c.id, nfse_number: $("#fdNum", m).value.trim() }); }
    m.close(); toast("Nota salva."); ctx.render();
  };
  const del = $("#fdDel", m);
  if (del) del.onclick = async () => { if (await confirmBox("Excluir o registro desta nota? (Não cancela a nota na prefeitura.)", "Excluir", true)) { delItem("fiscalDocs", ex.id); m.close(); ctx.render(); } };
}

function nfForCharge(chargeId, ctx) {
  const c = chargeById(chargeId); if (!c) return;
  const m = openModal({ title: "Informar NFS-e", size: "sm", body: `<div class="stack"><div class="muted small">${esc(c.description)}, ${brl(c.paid_amount ?? c.amount)}</div>
    <div class="field"><label class="f" for="nfNum">Número da NFS-e</label><input class="input" id="nfNum"></div></div>`, footer: `<button class="btn pri" id="nfOk">Salvar</button>` });
  $("#nfOk", m).onclick = () => { const v = $("#nfNum", m).value.trim(); if (!v) return toast("Informe o número."); upsertCharge({ id: c.id, nfse_number: v }); m.close(); toast("Nota registrada."); ctx.render(); };
}

function exportEntries() {
  const head = ["tipo", "descricao", "categoria", "cliente_fornecedor", "valor", "competencia", "vencimento", "pago_em", "situacao", "documento"];
  const rows = items("finEntries").slice().sort((a, b) => String(a.due_date || a.paid_at).localeCompare(String(b.due_date || b.paid_at))).map(e => {
    const a = e.account_id && accountById(e.account_id);
    return [e.kind, e.description, catName(e.category_id) || (e.charge_id ? "Recebimentos de clientes" : ""), a ? a.name : (e.supplier || ""), String(e.amount).replace(".", ","), String(e.competence || "").slice(0, 7), e.due_date || "", String(e.paid_at || "").slice(0, 10), e.status, e.doc_number || ""];
  });
  download("financeiro-" + todayIso() + ".csv", "﻿" + [head, ...rows].map(r => r.map(v => csvCell(v, ";")).join(";")).join("\r\n"), "text/csv;charset=utf-8");
}
