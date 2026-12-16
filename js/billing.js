// M14 CRM — Cobranças: mensalidades, cobranças avulsas, régua de lembretes e financeiro básico.
// Modo atual (sem provedor): link de pagamento colado à mão ou Pix copia e cola gerado aqui, envio em 1 clique pelo WhatsApp.
// Boleto/Pix com baixa automática exige um provedor (recomendado: Asaas) chamado por Edge Function do Supabase,
// nunca pelo navegador: a chave de API do provedor não pode ficar no front-end. Ver docs/pagamentos.md.
import { state, niche, getNiche, nicheAccounts, accountById, nicheCharges, accountCharges, chargeById, chargeStatus, upsertCharge, deleteCharge, chargeHasOrderHistory, sync,
  createSeries, setBillingCfg, addActivity, todayIso, nowIso, onlyDigits } from "./store.js";
import { esc, $, $$, money, moneyShort, fmtDate, daysFromToday, relDay, toast, openModal, confirmBox, openExternal, safeUrl, download, csvCell, ic } from "./ui.js";
import { canEdit } from "./permissoes.js";

const STATUS = {
  aberta: { label: "Aberta", cls: "" },
  vencida: { label: "Vencida", cls: "bad" },
  paga: { label: "Paga", cls: "ok" },
  cancelada: { label: "Cancelada", cls: "" }
};
const METHODS = { pix: "Pix", boleto: "Boleto", link: "Link de pagamento", cartao: "Cartão", dinheiro: "Dinheiro / presencial" };

/** Régua padrão: lembrete antes, no dia e depois do vencimento. Envio manual em 1 clique. */
export const REGUA = [
  { key: "d-3", offset: -3, label: "Lembrete 3 dias antes" },
  { key: "d0", offset: 0, label: "Vence hoje" },
  { key: "d+1", offset: 1, label: "1 dia em atraso" },
  { key: "d+5", offset: 5, label: "5 dias em atraso" }
];

// ---------------------------------------------------------------- Pix copia e cola (BR Code estático)
function tlv(id, value) { const v = String(value); return id + String(v.length).padStart(2, "0") + v; }
/** CRC16-CCITT-FALSE (polinômio 0x1021, inicial 0xFFFF), exigido pelo padrão EMV do Pix. */
export function crc16(str) {
  let crc = 0xFFFF;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}
function ascii(s, max) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9 .\-]/g, "").trim().slice(0, max); }
/**
 * Gera o "Pix copia e cola" estático com valor. Não confirma pagamento sozinho:
 * a baixa é manual (ou automática só com provedor + webhook).
 */
export function pixPayload(o) {
  const key = String(o.key || "").trim();
  if (!key) return "";
  const mai = tlv("00", "br.gov.bcb.pix") + tlv("01", key) + (o.desc ? tlv("02", ascii(o.desc, 40)) : "");
  const txid = ascii(o.txid || "***", 25).replace(/[^A-Za-z0-9]/g, "") || "***";
  let p = tlv("00", "01") + tlv("26", mai) + tlv("52", "0000") + tlv("53", "986");
  if (Number(o.amount) > 0) p += tlv("54", Number(o.amount).toFixed(2));
  p += tlv("58", "BR") + tlv("59", ascii(o.name, 25) || "RECEBEDOR") + tlv("60", ascii(o.city, 15) || "BRASIL") + tlv("62", tlv("05", txid));
  p += "6304";
  return p + crc16(p);
}
function chargePix(c) {
  const cfg = state.billingCfg;
  if (!cfg.pixKey) return "";
  return pixPayload({ key: cfg.pixKey, name: cfg.pixName || state.profile.company, city: cfg.pixCity, amount: c.amount, txid: "M14" + String(c.id).replace(/-/g, "").slice(0, 20) });
}

// ---------------------------------------------------------------- mensagens
function firstName(s) { return String(s || "").trim().split(/\s+/)[0] || ""; }
export function chargeMessage(c, kind) {
  const a = accountById(c.account_id) || {};
  const n = getNiche(c.niche) || niche();
  const st = chargeStatus(c);
  const k = kind || (st === "vencida" ? "atraso" : (daysFromToday(c.due_date) === 0 ? "hoje" : "lembrete"));
  const who = firstName(a.contact_name) || firstName(a.name) || "tudo bem";
  const emp = state.profile.company || "nossa empresa";
  const desc = c.description + (c.installments ? " (" + c.installment + "/" + c.installments + ")" : "");
  const pay = c.payment_url && safeUrl(c.payment_url) ? "\n\nPara pagar: " + c.payment_url : (chargePix(c) ? "\n\nPix copia e cola:\n" + chargePix(c) : (state.billingCfg.pixKey ? "\n\nChave Pix: " + state.billingCfg.pixKey : ""));
  const instr = state.billingCfg.instrucoes ? "\n\n" + state.billingCfg.instrucoes : "";
  const school = n.id === "escola";
  const body = {
    lembrete: `Olá, ${who}! Aqui é da ${emp}. Lembrete: ${desc}, no valor de ${money2(c.amount)}, vence em ${fmtDate(c.due_date)}.`,
    hoje: `Olá, ${who}! Aqui é da ${emp}. ${desc}, no valor de ${money2(c.amount)}, vence hoje (${fmtDate(c.due_date)}).`,
    atraso: `Olá, ${who}, tudo bem? Aqui é da ${emp}. Não identificamos o pagamento de ${desc}, de ${money2(c.amount)}, com vencimento em ${fmtDate(c.due_date)}. Se já pagou, por favor desconsidere e, se puder, nos envie o comprovante.${school ? " Se precisar combinar outra data, é só responder por aqui." : " Se precisar de outra condição, me avise por aqui."}`,
    recibo: `Olá, ${who}! Recebemos o pagamento de ${desc}, de ${money2(c.paid_amount || c.amount)}. Obrigado!`
  }[k];
  return body + (k === "recibo" ? "" : pay + instr);
}
const BRL2 = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
function money2(v) { return BRL2.format(Number(v) || 0); }
function atrasoDias(dias) { return dias === 1 ? "1 dia de atraso" : `${dias} dias de atraso`; }
function waUrl(phone, text) {
  let d = onlyDigits(phone); if (!d) return "";
  if (d.length <= 11) d = "55" + d.replace(/^0+/, "");
  return "https://wa.me/" + d + "?text=" + encodeURIComponent(text);
}
/** Abre o WhatsApp com a mensagem, registra na ficha e marca a etapa da régua como enviada. */
export function sendChargeWhatsApp(c, kind, regKey) {
  const a = accountById(c.account_id);
  if (!a || !onlyDigits(a.phone)) { toast("Cadastre o WhatsApp do cliente na ficha."); return false; }
  const text = chargeMessage(c, kind);
  openExternal(waUrl(a.phone, text));
  addActivity({ account_id: a.id, niche: a.niche, kind: "whatsapp", title: "Cobrança enviada: " + c.description, channel: "WhatsApp", notes: text.slice(0, 500), done_at: nowIso() });
  const rem = Array.isArray(c.reminders) ? c.reminders.slice() : [];
  rem.push({ key: regKey || kind || "manual", at: nowIso() });
  upsertCharge({ id: c.id, reminders: rem });
  return true;
}

/** Itens da régua que vencem hoje e ainda não foram enviados. */
export function reguaQueue(nid) {
  const out = [];
  nicheCharges(nid).forEach(c => {
    const st = chargeStatus(c);
    if (st === "paga" || st === "cancelada") return;
    const d = daysFromToday(c.due_date);
    const sent = new Set((c.reminders || []).map(r => r.key));
    // a etapa mais recente já alcançada e não enviada
    const due = REGUA.filter(r => -d >= r.offset).pop();
    if (due && !sent.has(due.key) && (-d - due.offset) <= 3) out.push({ c, step: due });
  });
  return out.sort((x, y) => String(x.c.due_date).localeCompare(String(y.c.due_date)));
}

export function billingSummary(nid) {
  const list = nicheCharges(nid);
  const month = todayIso().slice(0, 7);
  const inMonth = list.filter(c => String(c.due_date).slice(0, 7) === month && c.status !== "cancelada");
  const paidMonth = list.filter(c => c.status === "paga" && String(c.paid_at || "").slice(0, 7) === month);
  const overdue = list.filter(c => chargeStatus(c) === "vencida");
  const dueMonthTotal = inMonth.reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const dueMonthPaid = inMonth.filter(c => c.status === "paga").reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const series = {};
  list.forEach(c => { if (c.series_id && c.status !== "cancelada" && String(c.due_date) >= todayIso()) series[c.series_id] = Number(c.amount) || 0; });
  return {
    aReceberMes: inMonth.filter(c => c.status !== "paga").reduce((s, c) => s + (Number(c.amount) || 0), 0),
    recebidoMes: paidMonth.reduce((s, c) => s + (Number(c.paid_amount ?? c.amount) || 0), 0),
    vencidoValor: overdue.reduce((s, c) => s + (Number(c.amount) || 0), 0),
    vencidoQtd: overdue.length,
    inadimplenciaMes: dueMonthTotal ? (inMonth.filter(c => chargeStatus(c) === "vencida").reduce((s, c) => s + (Number(c.amount) || 0), 0) / dueMonthTotal) : 0,
    recorrente: Object.values(series).reduce((s, v) => s + v, 0),
    recorrenteQtd: Object.keys(series).length,
    semNota: list.filter(c => c.status === "paga" && !c.nfse_number).length,
    dueMonthTotal, dueMonthPaid
  };
}

// ---------------------------------------------------------------- tela
let filter = { status: "pendentes", q: "", accountId: "" };

function clientesEmAtraso(charges) {
  const clientes = new Map();
  for (const c of charges) {
    if (!c.account_id || chargeStatus(c) !== "vencida") continue;
    const cliente = clientes.get(c.account_id) || { id: c.account_id, nome: accountById(c.account_id)?.name || "Cliente", qtd: 0, valor: 0, dias: 0 };
    cliente.qtd += 1;
    cliente.valor += Number(c.amount) || 0;
    cliente.dias = Math.max(cliente.dias, -daysFromToday(c.due_date));
    clientes.set(c.account_id, cliente);
  }
  return [...clientes.values()].sort((a, b) => b.dias - a.dias || b.valor - a.valor || a.nome.localeCompare(b.nome));
}

export function renderCobrancas(el, ctx) {
  const n = niche();
  const all = nicheCharges().slice().sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)));
  const sum = billingSummary();
  const atrasados = clientesEmAtraso(all);
  if (filter.accountId && !atrasados.some(a => a.id === filter.accountId)) filter.accountId = "";
  const clienteFiltro = atrasados.find(a => a.id === filter.accountId);
  const queue = reguaQueue();
  const q = filter.q.trim().toLowerCase();
  const list = all.filter(c => {
    const st = chargeStatus(c);
    if (filter.accountId && c.account_id !== filter.accountId) return false;
    if (filter.status === "pendentes" && !(st === "aberta" || st === "vencida")) return false;
    if (filter.status === "vencidas" && st !== "vencida") return false;
    if (filter.status === "pagas" && st !== "paga") return false;
    if (q) { const a = accountById(c.account_id); if (!((a ? a.name : "") + " " + c.description).toLowerCase().includes(q)) return false; }
    return true;
  });
  const cfg = state.billingCfg;
  const school = n.id === "escola";
  el.innerHTML = `
    <div class="page-head"><div><h1>Cobranças</h1><p>Mensalidades e cobranças de ${esc(n.entity.plural.toLowerCase())} em ${esc(n.name)}. Envio pelo WhatsApp em 1 clique, com link de pagamento ou Pix copia e cola.</p></div>
      <div class="row"><button class="btn" id="bgCfg">${ic("settings")}Recebimento</button><button class="btn" id="bgCsv">${ic("download")}Exportar</button><button class="btn" id="bgSeries">${ic("calendar")}Nova mensalidade</button><button class="btn pri" id="bgNew">${ic("plus")}Nova cobrança</button></div></div>
    ${!cfg.pixKey && cfg.provider === "manual" ? `<div class="notice" style="margin-bottom:16px">Cadastre a chave Pix em <a href="#" id="bgCfg2">Recebimento</a> para gerar o Pix copia e cola com valor em cada cobrança. Se você usa um link de pagamento do seu banco ou provedor, cole o link na cobrança.</div>` : ""}
    <div class="metrics">
      <div class="metric"><div class="l">A receber no mês</div><div class="v">${moneyShort(sum.aReceberMes)}</div><div class="s">${sum.dueMonthTotal ? Math.round(sum.dueMonthPaid / sum.dueMonthTotal * 100) + "% do mês já pago" : "Nada vencendo no mês"}</div></div>
      <div class="metric"><div class="l">Recebido no mês</div><div class="v">${moneyShort(sum.recebidoMes)}</div><div class="s">Baixas registradas</div></div>
      <button type="button" class="metric metric-action" id="bgAtraso" aria-label="Ver ${sum.vencidoQtd} cobranças vencidas de ${atrasados.length} clientes em atraso" aria-pressed="${filter.status === "vencidas"}"><span class="l">Em atraso</span><span class="v ${sum.vencidoQtd ? "bad" : ""}">${moneyShort(sum.vencidoValor)}</span><span class="s">${sum.vencidoQtd} ${sum.vencidoQtd === 1 ? "cobrança" : "cobranças"} · ${atrasados.length} ${atrasados.length === 1 ? "cliente" : "clientes"}${sum.dueMonthTotal ? " · inadimplência do mês " + (sum.inadimplenciaMes * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%" : ""}</span></button>
      <div class="metric"><div class="l">Recorrente ativo</div><div class="v">${moneyShort(sum.recorrente)}</div><div class="s">${sum.recorrenteQtd} ${sum.recorrenteQtd === 1 ? "mensalidade" : "mensalidades"}${sum.semNota ? `, ${sum.semNota} pagas sem NFS-e` : ""}</div></div>
    </div>
    <div class="split" style="margin-top:16px">
      <section class="panel"><div class="panel-h wrap"><h3>Cobranças</h3>
        <div class="row" style="gap:8px"><div class="seg" role="tablist">${[["pendentes", "A receber"], ["vencidas", "Vencidas"], ["pagas", "Pagas"], ["todas", "Todas"]].map(([k, l]) => `<button class="${filter.status === k ? "on" : ""}" data-fs="${k}">${l}</button>`).join("")}</div>
        <input class="input" id="bgQ" placeholder="Buscar" aria-label="Buscar cobrança" value="${esc(filter.q)}" style="width:160px;height:30px"></div></div>
        ${clienteFiltro ? `<div class="panel-b row wrap"><span>Vencidas de <b>${esc(clienteFiltro.nome)}</b></span><button class="btn sm" id="bgLimparCliente">Ver todos os clientes</button></div>` : ""}
        <div class="panel-b flush">${list.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Cliente</th><th>Descrição</th><th>Vencimento</th><th class="r">Valor</th><th>Situação</th><th></th></tr></thead><tbody>
          ${list.map(c => rowHtml(c)).join("")}</tbody></table></div>`
          : `<div class="empty">${all.length ? "Nada neste filtro." : `Nenhuma cobrança ainda. Crie uma <b>mensalidade</b> (gera as parcelas do período) ou uma <b>cobrança avulsa</b>${n.id === "reparos" ? " para um serviço ou produto" : ""}.`}</div>`}</div></section>
      <div class="stack">
        ${filter.status === "vencidas" ? `<section class="panel" id="bgClientesAtrasados"><div class="panel-h"><h3>Clientes em atraso</h3><span class="meta">${atrasados.length}</span></div><div class="panel-b flush">
          ${atrasados.length ? atrasados.map(a => `<div class="li"><div class="grow"><div class="t">${esc(a.nome)}</div><div class="s">${a.qtd} ${a.qtd === 1 ? "cobrança vencida" : "cobranças vencidas"} · ${money2(a.valor)} · até ${atrasoDias(a.dias)}</div></div><button class="btn sm" data-bg-cliente="${esc(a.id)}" aria-label="Ver cobranças vencidas de ${esc(a.nome)}" aria-pressed="${filter.accountId === a.id}">Ver vencidas</button></div>`).join("") : '<div class="empty">Nenhum cliente em atraso.</div>'}
        </div></section>` : ""}
        <section class="panel"><div class="panel-h"><h3>Régua de hoje</h3><span class="meta">${queue.length}</span></div><div class="panel-b flush">
          ${queue.length ? queue.map(({ c, step }) => { const a = accountById(c.account_id); return `<div class="li"><div class="grow" style="min-width:0"><div class="t">${esc(a ? a.name : "Sem cliente")}</div><div class="s">${esc(step.label)}, ${money(c.amount)}</div></div><button class="btn sm wa" data-rg="${c.id}" data-step="${step.key}">${ic("chat")}Enviar</button></div>`; }).join("")
            : '<div class="empty">Nenhum lembrete para hoje.</div>'}
          <div class="hint" style="padding:10px 16px">Etapas: ${REGUA.map(r => esc(r.label.toLowerCase())).join(", ")}. O envio abre o WhatsApp com a mensagem pronta; você confirma. Envio automático exige a API oficial do WhatsApp (fase 2).</div></div></section>
        ${school ? `<section class="panel"><div class="panel-h"><h3>Regras da escola</h3></div><div class="panel-b prose small"><p>Lei 9.870/1999, art. 6º: é proibido suspender provas, reter documentos ou aplicar penalidade pedagógica por inadimplência. O desligamento só pode ocorrer ao fim do ano letivo e a transferência não pode ser negada.</p><p>Fale de cobrança só com o responsável financeiro, nunca com o aluno.</p></div></section>` : ""}
        <section class="panel"><div class="panel-h"><h3>Fiscal</h3></div><div class="panel-b prose small"><p>Registre o número da NFS-e em cada cobrança paga. ${sum.semNota ? `<b>${sum.semNota}</b> ${sum.semNota === 1 ? "paga está" : "pagas estão"} sem nota.` : "Nenhuma paga sem nota."}</p><p class="faint">Emissão automática da NFS-e (padrão nacional) entra com o provedor de pagamento na fase 2.</p></div></section>
      </div>
    </div>`;
  $("#bgNew", el).onclick = () => chargeModal(null, {}, ctx);
  $("#bgSeries", el).onclick = () => seriesModal({}, ctx);
  $("#bgCfg", el).onclick = () => cfgModal(ctx);
  const c2 = $("#bgCfg2", el); if (c2) c2.onclick = e => { e.preventDefault(); cfgModal(ctx); };
  $("#bgCsv", el).onclick = () => exportCharges(all);
  $("#bgAtraso", el).onclick = () => { Object.assign(filter, { status: "vencidas", accountId: "", q: "" }); ctx.render(); };
  $$("[data-fs]", el).forEach(b => b.onclick = () => { Object.assign(filter, { status: b.dataset.fs, accountId: "" }); ctx.render(); });
  $$("[data-bg-cliente]", el).forEach(b => b.onclick = () => { Object.assign(filter, { accountId: b.dataset.bgCliente, q: "" }); ctx.render(); });
  const clearClient = $("#bgLimparCliente", el); if (clearClient) clearClient.onclick = () => { filter.accountId = ""; ctx.render(); };
  const qi = $("#bgQ", el); qi.oninput = () => { filter.q = qi.value; clearTimeout(qi._t); qi._t = setTimeout(() => { ctx.render(); const x = $("#bgQ"); if (x) { x.focus(); x.setSelectionRange(x.value.length, x.value.length); } }, 250); };
  bindRows(el, ctx);
  $$("[data-rg]", el).forEach(b => b.onclick = () => { const c = chargeById(b.dataset.rg); if (c && sendChargeWhatsApp(c, null, b.dataset.step)) { toast("Lembrete registrado."); ctx.render(); } });
}

function rowHtml(c, compact) {
  const a = accountById(c.account_id);
  const st = chargeStatus(c); const S = STATUS[st];
  const d = daysFromToday(c.due_date);
  return `<tr data-row="${c.id}">
    ${compact ? "" : `<td>${a ? `<a href="#" data-open="${a.id}">${esc(a.name)}</a>` : '<span class="faint">Sem cliente</span>'}</td>`}
    <td>${esc(c.description)}${c.installments ? ` <span class="faint num">${c.installment}/${c.installments}</span>` : ""}<div class="small faint">${esc(METHODS[c.method] || c.method || "")}${c.nfse_number ? ", NFS-e " + esc(c.nfse_number) : ""}</div></td>
    <td class="num">${esc(fmtDate(c.due_date))}${st === "aberta" || st === "vencida" ? `<div class="small ${d < 0 ? "bad-t" : "faint"}">${esc(st === "vencida" ? atrasoDias(-d) : relDay(c.due_date))}</div>` : (c.paid_at ? `<div class="small faint">pago ${esc(fmtDate(c.paid_at))}</div>` : "")}</td>
    <td class="r num">${money2(c.amount)}</td>
    <td><span class="tag ${S.cls}">${S.label}</span></td>
    <td class="r nowrap">${st === "aberta" || st === "vencida" ? `<button class="icon-btn wa" data-cw="${c.id}" title="Enviar pelo WhatsApp" aria-label="Enviar pelo WhatsApp">${ic("chat")}</button><button class="icon-btn" data-cc="${c.id}" title="Copiar link ou Pix" aria-label="Copiar link ou Pix">${ic("copy")}</button><button class="btn sm" data-cp="${c.id}">Baixar</button>` : ""}<button class="icon-btn" data-ce="${c.id}" title="Editar" aria-label="Editar">${ic("note")}</button></td></tr>`;
}

function bindRows(el, ctx) {
  $$("[data-open]", el).forEach(b => b.onclick = e => { e.preventDefault(); ctx.openAccount(b.dataset.open); });
  $$("[data-cw]", el).forEach(b => b.onclick = () => { const c = chargeById(b.dataset.cw); if (c && sendChargeWhatsApp(c)) { toast("Mensagem aberta no WhatsApp e registrada na ficha."); ctx.render(); } });
  $$("[data-cc]", el).forEach(b => b.onclick = () => {
    const c = chargeById(b.dataset.cc); const txt = (c.payment_url && safeUrl(c.payment_url)) ? c.payment_url : chargePix(c);
    if (!txt) { toast("Sem link nem chave Pix. Edite a cobrança ou configure o recebimento."); return; }
    if (navigator.clipboard) navigator.clipboard.writeText(txt).then(() => toast(c.payment_url ? "Link copiado." : "Pix copia e cola copiado."), () => toast("Não deu para copiar."));
  });
  $$("[data-cp]", el).forEach(b => b.onclick = () => payModal(chargeById(b.dataset.cp), ctx));
  $$("[data-ce]", el).forEach(b => b.onclick = () => chargeModal(b.dataset.ce, {}, ctx));
}

/** Aba "Cobranças" dentro da ficha do cliente. */
export function paneCharges(m, a, ctx) {
  const el = $('[data-pane="cobrancas"]', m);
  const list = accountCharges(a.id);
  const open = list.filter(c => ["aberta", "vencida"].includes(chargeStatus(c)));
  const atraso = clientesEmAtraso(list)[0];
  const rerender = () => paneCharges(m, a, ctx);
  const subCtx = Object.assign({}, ctx, { render: () => { ctx.render(); rerender(); } });
  el.innerHTML = `<div class="stack">
    <div class="row"><button class="btn pri" id="pcNew">${ic("plus")}Nova cobrança</button><button class="btn" id="pcSeries">${ic("calendar")}Nova mensalidade</button>
      <span class="grow"></span><span class="small muted">${open.length} em aberto, ${money(open.reduce((s, c) => s + (Number(c.amount) || 0), 0))}</span></div>
    ${atraso ? `<div class="notice warn"><b>Em atraso:</b> ${atraso.qtd} ${atraso.qtd === 1 ? "cobrança vencida" : "cobranças vencidas"} · ${money2(atraso.valor)} · até ${atrasoDias(atraso.dias)}.</div>` : ""}
    ${list.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Descrição</th><th>Vencimento</th><th class="r">Valor</th><th>Situação</th><th></th></tr></thead><tbody>${list.map(c => rowHtml(c, true)).join("")}</tbody></table></div>` : '<div class="empty">Nenhuma cobrança para este cliente.</div>'}
  </div>`;
  $("#pcNew", el).onclick = () => chargeModal(null, { account_id: a.id }, subCtx);
  $("#pcSeries", el).onclick = () => seriesModal({ account_id: a.id }, subCtx);
  bindRows(el, subCtx);
}

function accountOptions(sel) {
  return `<option value="">Escolha</option>` + nicheAccounts().slice().sort((x, y) => x.name.localeCompare(y.name)).map(a => `<option value="${a.id}" ${a.id === sel ? "selected" : ""}>${esc(a.name)}</option>`).join("");
}

function chargeModal(id, prefill, ctx) {
  const ex = id ? chargeById(id) : null;
  const n = niche();
  const c = ex || Object.assign({ description: n.catalog[0] ? n.catalog[0].name : "", amount: "", due_date: todayIso(3), method: "pix", payment_url: "" }, prefill);
  const linked = ex && state.orders.some(o => o.charge_id === ex.id);
  const protectedCharge = linked && chargeHasOrderHistory(ex);
  const canDelete = ex && canEdit("financeiro") && (!sync.user || ["admin", "owner"].includes(sync.role)) && !protectedCharge;
  const m = openModal({ title: ex ? "Editar cobrança" : "Nova cobrança", size: "sm",
    body: `<div class="stack">
      <div class="field"><label class="f" for="chAcc">${esc(n.entity.singular)}</label><select class="input" id="chAcc">${accountOptions(c.account_id)}</select></div>
      <div class="field"><label class="f" for="chDesc">Descrição</label><input class="input" id="chDesc" list="dlCat" value="${esc(c.description)}"><datalist id="dlCat">${n.catalog.map(x => `<option value="${esc(x.name)}">`).join("")}</datalist></div>
      <div class="grid g2"><div class="field"><label class="f" for="chAmt">Valor (R$)</label><input class="input" id="chAmt" type="number" min="0" step="0.01" value="${esc(c.amount)}"></div>
        <div class="field"><label class="f" for="chDue">Vencimento</label><input class="input" id="chDue" type="date" value="${esc(c.due_date)}"></div></div>
      <div class="grid g2"><div class="field"><label class="f" for="chMet">Forma</label><select class="input" id="chMet">${Object.entries(METHODS).map(([k, l]) => `<option value="${k}" ${c.method === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>
        <div class="field"><label class="f" for="chNf">NFS-e nº</label><input class="input" id="chNf" value="${esc(c.nfse_number || "")}"></div></div>
      <div class="field"><label class="f" for="chUrl">Link de pagamento (opcional)</label><input class="input" id="chUrl" placeholder="https://… do seu banco ou provedor" value="${esc(c.payment_url || "")}"><div class="hint">Sem link, a mensagem leva o Pix copia e cola gerado com a sua chave.</div></div>
      ${ex && ex.series_id ? `<label class="check"><input type="checkbox" id="chAll"> Aplicar valor e link às próximas parcelas em aberto desta mensalidade</label>` : ""}
      ${protectedCharge ? '<div class="hint">Esta cobrança tem registro de pagamento, financeiro, fiscal ou do provedor.</div>' : ""}
    </div>`,
    footer: `${ex ? `${canDelete ? `<button class="btn danger" id="chDel">${linked ? "Excluir cobrança e pedido" : "Excluir cobrança"}</button>` : ""}${ex.status !== "cancelada" && ex.status !== "paga" ? `<button class="btn" id="chCancel">Cancelar cobrança</button>` : ""}<div class="grow"></div>` : ""}<button class="btn pri" id="chSave">Salvar</button>` });
  $("#chSave", m).onclick = () => {
    const d = { account_id: $("#chAcc", m).value, description: $("#chDesc", m).value.trim(), amount: Number($("#chAmt", m).value), due_date: $("#chDue", m).value, method: $("#chMet", m).value, nfse_number: $("#chNf", m).value.trim(), payment_url: $("#chUrl", m).value.trim() };
    if (!d.account_id) return toast("Escolha o cliente.");
    if (!d.description) return toast("Descreva a cobrança.");
    if (!(d.amount > 0)) return toast("Informe um valor maior que zero.");
    if (!d.due_date) return toast("Informe o vencimento.");
    if (d.payment_url && !safeUrl(d.payment_url)) return toast("Link inválido: use um endereço https.");
    if (ex) {
      upsertCharge(Object.assign({ id: ex.id }, d));
      const all = $("#chAll", m);
      if (all && all.checked) state.charges.filter(x => x.series_id === ex.series_id && x.id !== ex.id && x.status !== "paga" && x.status !== "cancelada" && String(x.due_date) > String(ex.due_date))
        .forEach(x => upsertCharge({ id: x.id, amount: d.amount, payment_url: d.payment_url, method: d.method }));
    } else upsertCharge(Object.assign({ niche: state.activeNiche }, d));
    m.close(); toast("Cobrança salva."); ctx.render();
  };
  const del = $("#chDel", m);
  if (del) del.onclick = async () => {
    del.disabled = true;
    try {
      const message = linked ? "Excluir a cobrança e o pedido vinculado? O pedido sairá da ficha, do histórico e dos indicadores." :
        "Excluir esta cobrança? Para manter o histórico, prefira Cancelar.";
      if (!await confirmBox(message, "Excluir", true)) return;
      await deleteCharge(ex.id);
      m.close(); toast(linked ? "Cobrança e pedido excluídos." : "Cobrança excluída."); ctx.render();
    } catch (error) { toast(error.message || "Não foi possível excluir a cobrança."); }
    finally { del.disabled = false; }
  };
  const can = $("#chCancel", m);
  if (can) can.onclick = () => { upsertCharge({ id: ex.id, status: "cancelada" }); m.close(); toast("Cobrança cancelada."); ctx.render(); };
}

function seriesModal(prefill, ctx) {
  const n = niche();
  const next = new Date(); next.setMonth(next.getMonth() + 1);
  const fm = next.getFullYear() + "-" + String(next.getMonth() + 1).padStart(2, "0");
  const a0 = prefill.account_id ? accountById(prefill.account_id) : null;
  const m = openModal({ title: "Nova mensalidade", size: "sm",
    body: `<div class="stack">
      <div class="field"><label class="f" for="srAcc">${esc(n.entity.singular)}</label><select class="input" id="srAcc">${accountOptions(prefill.account_id)}</select></div>
      <div class="field"><label class="f" for="srDesc">Descrição</label><input class="input" id="srDesc" value="${esc(n.id === "escola" ? "Mensalidade" + (a0 && a0.custom && a0.custom.aluno ? " " + a0.custom.aluno : "") : "Mensalidade")}"></div>
      <div class="grid g2"><div class="field"><label class="f" for="srAmt">Valor da parcela (R$)</label><input class="input" id="srAmt" type="number" min="0" step="0.01" value="${a0 && a0.unit_value ? esc(a0.unit_value * (a0.qty || 1)) : ""}"></div>
        <div class="field"><label class="f" for="srDay">Dia do vencimento</label><input class="input" id="srDay" type="number" min="1" max="28" value="10"></div></div>
      <div class="grid g2"><div class="field"><label class="f" for="srFirst">Primeiro mês</label><input class="input" id="srFirst" type="month" value="${fm}"></div>
        <div class="field"><label class="f" for="srCount">Nº de parcelas</label><input class="input" id="srCount" type="number" min="1" max="24" value="${n.id === "escola" ? 12 : 6}"></div></div>
      <div class="field"><label class="f" for="srMet">Forma</label><select class="input" id="srMet">${Object.entries(METHODS).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></div>
      <div class="hint">${n.id === "escola" ? "Lei 9.870/1999: a anuidade pode ser dividida em 12 ou 6 parcelas iguais, ou em outro plano que não ultrapasse o valor total." : "As parcelas são geradas agora e aparecem na régua de lembretes."}</div>
    </div>`, footer: `<button class="btn pri" id="srSave">Gerar parcelas</button>` });
  $("#srSave", m).onclick = () => {
    const o = { niche: state.activeNiche, account_id: $("#srAcc", m).value, description: $("#srDesc", m).value.trim(), amount: Number($("#srAmt", m).value), dueDay: Number($("#srDay", m).value), firstMonth: $("#srFirst", m).value, count: Math.round(Number($("#srCount", m).value)), method: $("#srMet", m).value };
    if (!o.account_id) return toast("Escolha o cliente.");
    if (!o.description) return toast("Descreva a mensalidade.");
    if (!(o.amount > 0)) return toast("Informe o valor da parcela.");
    if (!(o.count >= 1 && o.count <= 24)) return toast("Use de 1 a 24 parcelas.");
    if (!/^\d{4}-\d{2}$/.test(o.firstMonth)) return toast("Informe o primeiro mês.");
    const out = createSeries(o);
    m.close(); toast(out.length + " parcelas geradas."); ctx.render();
  };
}

function payModal(c, ctx) {
  if (!c) return;
  const m = openModal({ title: "Registrar pagamento", size: "sm",
    body: `<div class="stack"><div class="muted small">${esc(c.description)}, vencimento ${esc(fmtDate(c.due_date))}</div>
      <div class="grid g2"><div class="field"><label class="f" for="pyAmt">Valor recebido (R$)</label><input class="input" id="pyAmt" type="number" min="0" step="0.01" value="${esc(c.amount)}"></div>
      <div class="field"><label class="f" for="pyDate">Data</label><input class="input" id="pyDate" type="date" value="${todayIso()}"></div></div>
      <div class="field"><label class="f" for="pyNf">NFS-e nº (opcional)</label><input class="input" id="pyNf" value="${esc(c.nfse_number || "")}"></div>
      <label class="check"><input type="checkbox" id="pyRec"> Enviar recibo pelo WhatsApp</label></div>`,
    footer: `<button class="btn pri" id="pyOk">Confirmar pagamento</button>` });
  $("#pyOk", m).onclick = () => {
    const amt = Number($("#pyAmt", m).value); const dt = $("#pyDate", m).value || todayIso();
    if (!(amt > 0)) return toast("Informe o valor recebido.");
    const saved = upsertCharge({ id: c.id, status: "paga", paid_amount: amt, paid_at: dt + "T12:00:00.000Z", nfse_number: $("#pyNf", m).value.trim() });
    const a = accountById(c.account_id);
    if (a) addActivity({ account_id: a.id, niche: a.niche, kind: "note", title: "Pagamento recebido: " + c.description, notes: money2(amt) + " em " + fmtDate(dt), done_at: nowIso() });
    if ($("#pyRec", m).checked) sendChargeWhatsApp(saved, "recibo", "recibo");
    m.close(); toast("Pagamento registrado."); ctx.render();
  };
}

function cfgModal(ctx) {
  const cfg = state.billingCfg;
  const m = openModal({ title: "Recebimento", body: `<div class="stack">
    <div class="field"><label class="f" for="cfProv">Como você recebe</label><select class="input" id="cfProv">
      <option value="manual" ${cfg.provider === "manual" ? "selected" : ""}>Pix e links próprios (baixa manual)</option>
      <option value="asaas" ${cfg.provider === "asaas" ? "selected" : ""}>Asaas: boleto e Pix com baixa automática (requer ativação)</option></select>
      <div class="hint" id="cfProvHint"></div></div>
    <div class="grid g3"><div class="field"><label class="f" for="cfKey">Chave Pix</label><input class="input" id="cfKey" value="${esc(cfg.pixKey)}" placeholder="CNPJ, e-mail, telefone ou aleatória"></div>
      <div class="field"><label class="f" for="cfName">Nome do recebedor</label><input class="input" id="cfName" maxlength="25" value="${esc(cfg.pixName || state.profile.company || "")}"></div>
      <div class="field"><label class="f" for="cfCity">Cidade</label><input class="input" id="cfCity" maxlength="15" value="${esc(cfg.pixCity)}"></div></div>
    <div class="grid g2"><div class="field"><label class="f" for="cfMulta">Multa por atraso (%)</label><input class="input" id="cfMulta" type="number" min="0" max="2" step="0.1" value="${esc(cfg.multa)}"></div>
      <div class="field"><label class="f" for="cfJuros">Juros ao mês (%)</label><input class="input" id="cfJuros" type="number" min="0" step="0.1" value="${esc(cfg.juros)}"></div></div>
    <div class="field"><label class="f" for="cfInst">Texto extra nas mensagens (opcional)</label><textarea class="input" id="cfInst" placeholder="Ex.: Após o vencimento, multa de 2% e juros de 1% ao mês, conforme contrato.">${esc(cfg.instrucoes)}</textarea></div>
    <div class="hint">Multa e juros valem só se estiverem no contrato. Para consumidor, a multa de mora é limitada a 2% (CDC, art. 52, § 1º).</div>
  </div>`, footer: `<button class="btn pri" id="cfOk">Salvar</button>` });
  const hint = () => {
    $("#cfProvHint", m).innerHTML = $("#cfProv", m).value === "asaas"
      ? "O boleto e o Pix são emitidos pelo Asaas e a baixa chega sozinha por webhook. Requer conta Asaas do seu negócio, o banco de dados (Supabase) e a função segura instalada. A chave do Asaas nunca é digitada aqui: ela fica guardada no servidor. Até a ativação, as cobranças seguem no modo manual."
      : "Você cola o link do seu banco ou usa o Pix copia e cola gerado com a sua chave. A baixa é feita por você ao conferir o extrato.";
  };
  $("#cfProv", m).onchange = hint; hint();
  $("#cfOk", m).onclick = () => {
    const multa = Math.min(2, Math.max(0, Number($("#cfMulta", m).value) || 0));
    setBillingCfg({ provider: $("#cfProv", m).value, pixKey: $("#cfKey", m).value.trim(), pixName: $("#cfName", m).value.trim(), pixCity: $("#cfCity", m).value.trim(), multa, juros: Math.max(0, Number($("#cfJuros", m).value) || 0), instrucoes: $("#cfInst", m).value.trim() });
    m.close(); toast("Recebimento salvo."); ctx.render();
  };
}

function exportCharges(list) {
  const head = ["cliente", "descricao", "parcela", "vencimento", "valor", "situacao", "forma", "pago_em", "valor_pago", "nfse"];
  const rows = list.map(c => { const a = accountById(c.account_id); return [a ? a.name : "", c.description, c.installments ? c.installment + "/" + c.installments : "", c.due_date, String(c.amount).replace(".", ","), chargeStatus(c), METHODS[c.method] || c.method, String(c.paid_at || "").slice(0, 10), c.paid_amount == null ? "" : String(c.paid_amount).replace(".", ","), c.nfse_number || ""]; });
  download("cobrancas-" + todayIso() + ".csv", "﻿" + [head, ...rows].map(r => r.map(v => csvCell(v, ";")).join(";")).join("\r\n"), "text/csv;charset=utf-8");
}
