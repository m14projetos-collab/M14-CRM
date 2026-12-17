// M14 CRM — Produtos e pedidos: catálogo (produto físico, serviço avulso, infoproduto, mensalidade, assinatura),
// pedido com itens, cobrança do pedido em 1 clique e entrega (link do infoproduto pelo WhatsApp).
import { state, niche, items, itemById, putItem, delItem, deleteOrder, addOrderNote, accountById, linkOrderCharge, chargeById, chargeStatus, todayIso, nowIso, uid } from "./store.js";
import { esc, $, $$, fmtDate, toast, openModal, confirmBox, ic, moneyShort, safeUrl, download, csvCell } from "./ui.js";
import { renderCalculadora, seedNicheProducts, printHtml } from "./revenda.js";
import { accountPicker, bindAccountPicker, resolveAccount, brl, num, sendWa, firstName, company } from "./ops-ui.js";
import { onTradeModal } from "./ontrade.js";
import { bindM14, m14Button } from "./agent-m14.js";
import { canEdit, canView } from "./permissoes.js";

export const KINDS = { produto: "Produto", servico: "Serviço avulso", infoproduto: "Infoproduto", mensalidade: "Mensalidade", assinatura: "Assinatura" };
export const ORDER_STATUS = { aberto: { label: "Aberto", cls: "warn" }, pago: { label: "Pago", cls: "ok" }, entregue: { label: "Entregue", cls: "ok" }, cancelado: { label: "Cancelado", cls: "" } };
let tab = "pedidos";
let oflt = "abertos";
let historyStatus = "todos";
const orderFilter = { period: "all", from: "", to: "", q: "" };
const ORDER_PERIODS = [["today", "Hoje"], ["week", "Esta semana"], ["month", "Este mês"], ["custom", "Período"], ["all", "Todo o histórico"]];
const ORDER_DATE = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" });

export function orderDay(value) {
  const iso = String(value || "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  return ORDER_DATE.format(date);
}

function orderInPeriod(o, today) {
  if (orderFilter.period === "all") return true;
  const day = orderDay(o.created_at);
  if (!day) return false;
  if (orderFilter.period === "today") return day === today;
  if (orderFilter.period === "month") return day.slice(0, 7) === today.slice(0, 7);
  if (orderFilter.period === "week") {
    const monday = new Date(today + "T00:00:00Z");
    monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
    const from = monday.toISOString().slice(0, 10);
    monday.setUTCDate(monday.getUTCDate() + 6);
    return day >= from && day <= monday.toISOString().slice(0, 10);
  }
  return (!orderFilter.from || day >= orderFilter.from) && (!orderFilter.to || day <= orderFilter.to);
}

const orderSearch = value => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

export function nicheProducts(all) { const nid = state.activeNiche; return items("products").filter(p => (p.niche === nid || !p.niche) && (all || p.active !== false)); }
export function nicheOrders(nicheId = state.activeNiche) { const ids = new Set(state.accounts.filter(a => a.niche === nicheId).map(a => a.id)); return items("orders").filter(o => ids.has(o.account_id)); }
export function orderTotal(o) { return Math.round((o.items || []).reduce((t, it) => t + num(it.qty) * num(it.unit_price), 0) * 100) / 100; }
const shortId = id => String(id || "").replace(/-/g, "").slice(0, 6).toUpperCase();

// A ficha cria um pedido e uma nota de auditoria. Só o pedido entra no indicador.
// Lançamentos antigos da Rota registram a venda como atividade, com o canal Pedido.
export function bambaCommercialOrders() {
  const orders = canView("operacao") ? nicheOrders("bamba") : [];
  const real = orders
    .filter(o => o.status !== "cancelado" && o.on_trade?.tipo !== "bonificacao")
    .map(o => ({
      account_id: o.account_id, day: orderDay(o.created_at), created_at: o.created_at,
      title: "Pedido #" + shortId(o.id), source: "Pedidos",
      qty: (o.items || []).filter(i => Number(i.unit_price) > 0).reduce((sum, i) => sum + num(i.qty), 0),
      value: o.items?.length ? orderTotal(o) : (o.total == null ? null : Number(o.total)),
      status: ORDER_STATUS[o.status]?.label || "Aberto"
    }));
  const route = state.activities
    .filter(a => a.niche === "bamba" && a.kind === "meeting" && a.channel === "Pedido")
    .map(a => ({
      account_id: a.account_id, day: orderDay(a.done_at || a.created_at), created_at: a.done_at || a.created_at,
      title: a.title, notes: a.notes, source: "Rota / histórico",
      qty: Number(/(\d+)\s*latas/.exec(a.title || "")?.[1]) || 0, status: "Histórico"
    }));
  return [...real, ...route];
}

const localCalendar = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit" });
export function bambaOrdersInRange(rows, [from, to]) {
  const start = localCalendar.format(from), end = localCalendar.format(to);
  return rows.filter(o => o.day >= start && o.day < end).sort((a, b) => b.day.localeCompare(a.day));
}

export function bambaCalendarToday() { return new Date(orderDay(new Date()) + "T00:00:00"); }

export function renderProdutos(el, ctx, ordersOnly = false) {
  const n = niche();
  const viewTab = ordersOnly ? "pedidos" : tab;
  const statusFilter = ordersOnly ? historyStatus : oflt;
  const canManage = !ordersOnly || canEdit("operacao");
  const prods = nicheProducts(true).sort((a, b) => a.name.localeCompare(b.name));
  const orders = nicheOrders().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const month = todayIso().slice(0, 7);
  const vendMes = orders.filter(o => ["pago", "entregue"].includes(o.status) && String(o.updated_at || o.created_at).slice(0, 7) === month);
  const abertos = orders.filter(o => o.status === "aberto");
  const ticket = vendMes.length ? vendMes.reduce((t, o) => t + orderTotal(o), 0) / vendMes.length : 0;
  const lowStock = prods.filter(p => p.active !== false && p.stock != null && p.stock !== "" && num(p.stock) <= 2);
  const today = orderDay(nowIso()), query = orderSearch(orderFilter.q);
  const olist = orders.filter(o => {
    const statusOk = statusFilter === "todos" || (statusFilter === "abertos" ? ["aberto", "pago"].includes(o.status) : ["entregue", "cancelado"].includes(o.status));
    return statusOk && orderInPeriod(o, today) && (!query || orderSearch(`#${shortId(o.id)} ${accountById(o.account_id)?.name || ""}`).includes(query));
  });
  el.innerHTML = `
    <div class="page-head"><div><h1>${ordersOnly ? "Pedidos" : "Produtos e pedidos"}</h1><p>${ordersOnly ? "Histórico de " + esc(n.name) : "Catálogo de " + esc(n.name) + " (produtos, serviços avulsos e infoprodutos) e pedidos com cobrança em 1 clique."}</p></div>
      <div class="row">${ordersOnly ? m14Button() : `<button class="btn" id="prNewP">${ic("plus")}Novo produto</button>`}${canManage ? `<button class="btn pri" id="prNewO">${ic("plus")}Novo pedido</button>` : ""}</div></div>
    ${ordersOnly ? "" : `<div class="metrics">
      <div class="metric"><div class="l">Vendido no mês</div><div class="v">${moneyShort(vendMes.reduce((t, o) => t + orderTotal(o), 0))}</div><div class="s">${vendMes.length} ${vendMes.length === 1 ? "pedido pago" : "pedidos pagos"}</div></div>
      <div class="metric"><div class="l">Pedidos em aberto</div><div class="v">${abertos.length}</div><div class="s">${moneyShort(abertos.reduce((t, o) => t + orderTotal(o), 0))} a receber</div></div>
      <div class="metric"><div class="l">Ticket médio</div><div class="v">${moneyShort(ticket)}</div><div class="s">pedidos pagos no mês</div></div>
      <div class="metric"><div class="l">Catálogo</div><div class="v">${prods.filter(p => p.active !== false).length}</div><div class="s">${lowStock.length ? lowStock.length + " com estoque baixo" : "itens ativos"}</div></div>
    </div>
    <div class="seg" style="margin-top:16px">${[["pedidos", "Pedidos"], ["catalogo", "Catálogo"], ["revenda", "Calculadora de revenda"]].map(([k, l]) => `<button class="${tab === k ? "on" : ""}" data-pt="${k}">${l}</button>`).join("")}</div>`}
    ${viewTab === "revenda" ? `<div id="rvBox"></div>` : viewTab === "catalogo" ? `<section class="panel" style="margin-top:12px"><div class="panel-h"><h3>Catálogo</h3><div class="row" style="gap:8px"><span class="meta">${prods.length}</span>${vitrineItems(prods, n).length ? `<button class="btn sm" id="prPrint">${ic("note")}Catálogo para o cliente (PDF)</button>` : ""}${n.terms ? `<button class="btn sm" id="prTerms">${ic("note")}Condições on trade (PDF)</button>` : ""}${(n.productCatalog || []).length ? `<button class="btn sm" id="prSeed">Carregar catálogo do nicho</button>` : ""}</div></div>
      ${(n.productCatalog || []).length && prods.some(p => p.price == null || p.price === "") ? `<div class="notice" style="margin:0 16px 12px">Itens com preço pendente${n.id === "bamba" ? ": a Bamba ainda não enviou a tabela de preço ao ponto" : ""}. Não invente valores; preencha quando houver fonte.</div>` : ""}<div class="panel-b flush">
      ${termsPanelHtml(n)}
      ${vitrineHtml(prods, n)}
      ${prods.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Item</th><th>Tipo</th><th class="r">Preço</th><th class="r">Custo</th><th class="r">Margem</th><th class="r">Estoque</th><th></th></tr></thead><tbody>
        ${prods.map(p => { const mg = num(p.price) > 0 && p.cost != null && p.cost !== "" ? (num(p.price) - num(p.cost)) / num(p.price) : null;
          return `<tr><td>${esc(p.name)}${p.sku ? ` <span class="faint small">${esc(p.sku)}</span>` : ""}${p.active === false ? ' <span class="tag">Inativo</span>' : ""}</td><td>${esc(KINDS[p.kind] || p.kind)}</td>
          <td class="r num">${p.price != null && p.price !== "" ? brl(p.price) : '<span class="tag warn">pendente</span>'}</td><td class="r num">${p.cost != null && p.cost !== "" ? brl(p.cost) : ""}</td>
          <td class="r num">${mg != null ? Math.round(mg * 100) + "%" : ""}</td><td class="r num ${p.stock != null && p.stock !== "" && num(p.stock) <= 2 ? "bad-t" : ""}">${p.stock != null && p.stock !== "" ? num(p.stock) : '<span class="faint">—</span>'}</td>
          <td class="r"><button class="icon-btn" data-pe="${p.id}" aria-label="Editar">${ic("note")}</button></td></tr>`; }).join("")}</tbody></table></div>`
        : `<div class="empty">Nenhum item no catálogo. Cadastre produtos físicos, serviços avulsos, infoprodutos (com link de acesso) ou planos.</div>`}</div></section>`
    : `<section class="panel" style="margin-top:12px"><div class="panel-h wrap"><h3>Histórico de pedidos <span class="meta">${olist.length}</span></h3><div class="seg">${[["abertos", "A receber ou entregar"], ["fechados", "Entregues e cancelados"], ["todos", "Todos"]].map(([k, l]) => `<button class="${statusFilter === k ? "on" : ""}" data-of="${k}">${l}</button>`).join("")}</div></div>
      <form id="prFiltros" class="panel-b row wrap">
        <div class="field"><label class="f" for="prPeriodo">Data do pedido</label><select class="input" id="prPeriodo">${ORDER_PERIODS.map(([k,l]) => `<option value="${k}" ${orderFilter.period === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>
        ${orderFilter.period === "custom" ? `<div class="field"><label class="f" for="prDe">De</label><input class="input" id="prDe" type="date" value="${esc(orderFilter.from)}"></div><div class="field"><label class="f" for="prAte">Até</label><input class="input" id="prAte" type="date" value="${esc(orderFilter.to)}"></div>` : ""}
        <div class="field"><label class="f" for="prBusca">Buscar cliente ou número</label><input class="input" id="prBusca" type="search" value="${esc(orderFilter.q)}"></div>
        <button type="submit" class="btn">Filtrar</button>
      </form><div class="panel-b flush">
      ${olist.length ? `<div class="tbl-wrap order-list"><table class="tbl"><thead><tr><th>Pedido</th><th>Cliente</th><th>Itens</th><th class="r">Total</th><th>Situação</th><th></th></tr></thead><tbody>
        ${olist.map(o => { const a = accountById(o.account_id); const S = ORDER_STATUS[o.status] || ORDER_STATUS.aberto; const ch = o.charge_id ? chargeById(o.charge_id) : null;
          return `<tr><td class="num">${canManage || o.on_trade ? `<a href="#" data-oe="${o.id}">#${shortId(o.id)}</a>` : `#${shortId(o.id)}`}<div class="small faint">${esc(fmtDate(orderDay(o.created_at)))}</div></td><td>${a ? `<a href="#" data-open="${a.id}">${esc(a.name)}</a>` : ""}</td>
          <td class="small">${esc((o.items || []).map(it => (num(it.qty) !== 1 ? num(it.qty) + "× " : "") + it.description).join(", ").slice(0, 90))}</td><td class="r num">${brl(orderTotal(o))}</td>
          <td><span class="tag ${S.cls}">${S.label}</span>${ch ? `<div class="small faint">cobrança ${esc(chargeStatus(ch))}</div>` : ""}</td>
          <td class="r nowrap">${canManage && o.status === "aberto" && !o.charge_id ? `<button class="btn sm" data-order-edit="${o.id}">Editar</button>${o.on_trade?.tipo !== "bonificacao" ? ` <button class="btn sm" data-ocb="${o.id}">${ic("wallet")}Cobrar</button>` : ""}` : ""}${canManage && (o.status === "pago" || (o.status === "aberto" && o.on_trade?.tipo === "bonificacao")) ? ` <button class="btn sm" data-odl="${o.id}">${ic("check")}Entregar</button>` : ""}${canEdit("operacao") && !o.charge_id ? ` <button class="btn sm danger" data-order-delete="${o.id}">Excluir pedido</button>` : ""}</td></tr>`; }).join("")}</tbody></table></div>`
        : `<div class="empty">${orders.length ? "Nada neste filtro." : "Nenhum pedido ainda. Crie um pedido escolhendo o cliente e os itens do catálogo; depois gere a cobrança em 1 clique."}</div>`}</div></section>`}`;
  const newProduct = $("#prNewP", el); if (newProduct) newProduct.onclick = () => productModal(null, ctx);
  const newOrder = $("#prNewO", el); if (newOrder) newOrder.onclick = () => orderModal(null, {}, ctx);
  if (ordersOnly) bindM14(el, n, {
    title: "Pedidos",
    analysis: "Priorize o acompanhamento dos pedidos em aberto e das entregas a partir das quantidades por status no filtro. Indique o que precisa ser conferido antes de prometer prazo.",
    message: "Prepare um rascunho curto de acompanhamento de pedido. Use [número do pedido], [status] e [previsão de entrega] apenas como campos a preencher.",
    metrics: () => ({ período: ORDER_PERIODS.find(([key]) => key === orderFilter.period)?.[1],
      porSituação: Object.fromEntries(Object.entries(ORDER_STATUS).map(([key, value]) => [value.label, olist.filter(o => o.status === key).length])) })
  });
  const filters = $("#prFiltros", el);
  if (filters) {
    const apply = () => {
      const from = $("#prDe", el)?.value ?? orderFilter.from, to = $("#prAte", el)?.value ?? orderFilter.to;
      const period = $("#prPeriodo", el).value;
      if (period === "custom" && from && to && from > to) { toast("A data inicial deve ser anterior ou igual à final."); return; }
      Object.assign(orderFilter, { period, from, to, q: $("#prBusca", el).value });
      ctx.render();
    };
    filters.onsubmit = e => { e.preventDefault(); apply(); };
    $("#prPeriodo", el).onchange = apply;
  }
  $$("[data-pt]", el).forEach(b => b.onclick = () => { tab = b.dataset.pt; ctx.render(); });
  const rv = $("#rvBox", el); if (rv) renderCalculadora(rv, prods.filter(p => p.active !== false), n);
  const vt = $("#prPrint", el); if (vt) vt.onclick = () => printHtml(catalogDocHtml(prods, n));
  const tm = $("#prTerms", el); if (tm) tm.onclick = () => printHtml(termsDocHtml(prods, n));
  const sd = $("#prSeed", el); if (sd) sd.onclick = () => { const k = seedNicheProducts(n); toast(k ? k + (k === 1 ? " item adicionado" : " itens adicionados") + (n.productCatalog && n.productCatalog.some(c=>c.price)?" com o preço informado.":" sem preço.") : "Catálogo já carregado: nada duplicado."); ctx.render(); };
  $$("[data-of]", el).forEach(b => b.onclick = () => {
    if (ordersOnly) historyStatus = b.dataset.of; else oflt = b.dataset.of;
    ctx.render();
  });
  $$("[data-pe]", el).forEach(b => b.onclick = () => productModal(b.dataset.pe, ctx));
  $$("[data-oe]", el).forEach(b => b.onclick = e => { e.preventDefault(); orderModal(b.dataset.oe, {}, ctx); });
  $$("[data-order-edit]", el).forEach(b => b.onclick = () => orderModal(b.dataset.orderEdit, {}, ctx));
  $$("[data-order-delete]", el).forEach(b => b.onclick = () => askDeleteOrder(b, b.dataset.orderDelete, ctx.render));
  $$("[data-open]", el).forEach(b => b.onclick = e => { e.preventDefault(); ctx.openAccount(b.dataset.open); });
  $$("[data-ocb]", el).forEach(b => b.onclick = async () => { b.disabled = true; await chargeOrder(itemById("orders", b.dataset.ocb)); ctx.render(); });
  $$("[data-odl]", el).forEach(b => b.onclick = () => { deliverOrder(itemById("orders", b.dataset.odl)); ctx.render(); });
}

async function askDeleteOrder(button, id, onDeleted) {
  if (!canEdit("operacao")) return;
  button.disabled = true;
  try {
    if (!await confirmBox("Excluir o pedido #" + shortId(id) + "? Ele sairá da ficha, do histórico e dos indicadores.", "Excluir pedido", true)) return;
    await deleteOrder(id);
    toast("Pedido excluído.");
    onDeleted();
  } catch (error) { toast(error.message || "Não foi possível excluir o pedido."); }
  finally { button.disabled = false; }
}

/** Itens do catálogo do nicho que têm imagem ilustrativa (arquivo do próprio app), casados por código com os produtos cadastrados. */
const IMG_OK = /^icons\/[a-z0-9\/-]+\.(png|jpg|jpeg|webp)$/;
function vitrineItems(prods, n) {
  return (n.productCatalog || []).filter(c => c.sku && IMG_OK.test(String(c.image || ""))).map(c => ({ c, p: prods.find(p => p.sku && p.sku.toUpperCase() === c.sku.toUpperCase() && p.active !== false) })).filter(x => x.p);
}
function vitrineHtml(prods, n) {
  const v = vitrineItems(prods, n); if (!v.length) return "";
  return `<div class="vitrine" id="prVitrine" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px;padding:16px">${v.map(({ c, p }) => `<figure class="vit-card" style="margin:0;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:var(--surface)"><img src="${esc(c.image)}" alt="Lata ${esc(c.name)} (imagem ilustrativa)" loading="lazy" style="display:block;width:100%;aspect-ratio:3/4;object-fit:cover"><figcaption style="padding:8px 10px"><b class="small">${esc(c.name)}</b><div class="small num">${p.price != null && p.price !== "" ? brl(p.price) + " por lata" : "preço pendente"}</div>${n.pack && p.price > 0 ? `<div class="small num"><b>${brl(Math.round(p.price * n.pack.size * 100) / 100)}</b> por pack de ${n.pack.size}</div>` : ""}</figcaption></figure>`).join("")}<div class="faint small" style="grid-column:1/-1">Imagens ilustrativas extraídas do material oficial da marca.</div></div>${factsHtml(n)}`;
}
/** Ficha do produto (só dados publicados no site oficial; cita a fonte). */
function factsHtml(n) {
  const f = n.facts; if (!f || !Array.isArray(f.rows)) return "";
  return `<div id="prFacts" class="small" style="padding:0 16px 16px"><b>Informação nutricional (${esc(f.portion)})</b>: ${f.rows.map(([k, v]) => `${esc(k)} ${esc(v)}`).join(" · ")}. ${esc((f.claims || []).join(", "))}. <span class="faint">Fonte: ${esc(f.source)}.</span></div>`;
}
/** Condições comerciais da tabela on trade (só o que consta no PDF da Bamba; cita a fonte). */
function termsPanelHtml(n) {
  const t = n.terms; if (!t) return "";
  return `<div id="prTermsBox" style="padding:12px 16px 0"><div class="small"><b>Condições on trade (${esc(t.audience)})</b>: valor NF ${brl(t.unitNF)} por lata · pedido mínimo ${t.minCans} latas (${t.minPacks} packs de ${n.pack ? n.pack.size : 6}) · entrega ${esc(t.delivery)} · pagamento ${esc(t.payment)}. <span class="faint">Fonte: ${esc(t.source)}. Exclusividade, comissão e frete não constam do PDF.</span></div></div>`;
}
/** Material de condições comerciais para o cliente (segundo PDF; o catálogo com imagens continua separado). Nada de custo interno, margem ou dados de investidor. */
function termsDocHtml(prods, n) {
  const t = n.terms || {}, prof = state.profile || {}, f = n.facts, items = n.productCatalog || [];
  const card = (k, v) => `<div style="border:1px solid #ccc;border-left:6px solid #49AE53;border-radius:8px;padding:8px 10px"><div class="small" style="color:#555;text-transform:uppercase;letter-spacing:.04em">${esc(k)}</div><div style="font-size:16px"><b>${v}</b></div></div>`;
  return `<div class="prop-doc"><div class="prop-h" style="background:${esc(n.color || "#001F5F")};color:#fff;padding:14px 16px;border-radius:10px;align-items:center;gap:12px">${n.logo ? `<img src="${esc(n.logo)}" alt="${esc(n.name)}" style="height:46px;width:auto;display:block">` : ""}<div style="flex:1"><div class="prop-t" style="color:#fff">Condições comerciais · Rio de Janeiro · On trade</div><div style="color:#FFAABF">Clientes: ${esc(t.audience || "")}</div></div></div>
    <div style="display:grid;grid-template-columns:repeat(${Math.min(3, items.length || 1)},1fr);gap:12px;margin:14px 0">${items.map(c => `<div style="border:1px solid #ccc;border-radius:10px;padding:10px"><div style="font-size:18px"><b>${esc((c.name || "").replace(/^Bamba\s+/, "").replace(/\s+lata.*$/, ""))}</b></div>${c.tagline ? `<div style="color:#B8459B"><b>${esc(c.tagline)}</b></div>` : ""}<div class="small" style="margin-top:6px">${esc((c.description || "").replace(/\s*Valor NF.*$/, ""))}</div></div>`).join("")}</div>
    <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:10px;margin:10px 0">${card("Pedido mínimo", `${t.minCans} latas (${t.minPacks} packs de ${n.pack ? n.pack.size : 6} un.)`)}${card("Prazo de entrega", esc(t.delivery || ""))}${card("Prazo de pagamento", esc(t.payment || ""))}${card("Valor unitário (NF)", brl(t.unitNF))}</div>
    ${f && Array.isArray(f.claims) ? `<p class="small" style="margin-top:10px"><b>${esc(f.claims.join(" · "))}</b></p>` : ""}
    <p class="small muted">Condições da tabela on trade da Bamba para o Rio de Janeiro. Pedidos fora dessas condições são combinados caso a caso.</p>
    ${prof.name ? `<p class="small muted">${esc(prof.name)}${prof.company ? " · " + esc(prof.company) : ""}</p>` : ""}</div>`;
}
/** Catálogo para o cliente: só o que serve ao ponto de venda (sabores, preço ao ponto, atributos da lata). Nada de custo, margem interna ou dados de investidor. */
function catalogDocHtml(prods, n) {
  const v = vitrineItems(prods, n), prof = state.profile || {};
  const f = n.facts;
  return `<div class="prop-doc"><div class="prop-h" style="background:${esc(n.color || "#001F5F")};color:#fff;padding:14px 16px;border-radius:10px;align-items:center;gap:12px">${n.logo ? `<img src="${esc(n.logo)}" alt="${esc(n.name)}" style="height:46px;width:auto;display:block">` : ""}<div style="flex:1"><div class="prop-t" style="color:#fff">Catálogo ${esc(n.name)}</div><div style="color:#FFAABF">Refri de fibra prebiótico, lata de 269 ml</div></div><div class="r small" style="color:#fff">${esc(fmtDate(todayIso()))}</div></div>
    <div style="display:grid;grid-template-columns:repeat(${Math.min(3, v.length)},1fr);gap:14px;margin:12px 0">${v.map(({ c, p }) => `<div style="border:1px solid #ccc;border-radius:10px;overflow:hidden;text-align:center"><img src="${esc(c.image)}" alt="" style="display:block;width:100%;height:auto"><div style="padding:8px"><b>${esc(c.name)}</b><div>${p.price != null && p.price !== "" ? brl(p.price) + " por lata" : "preço sob consulta"}</div>${n.pack && p.price > 0 ? `<div><b>${brl(Math.round(p.price * n.pack.size * 100) / 100)}</b> por pack de ${n.pack.size}</div>` : ""}</div></div>`).join("")}</div>
    ${f && Array.isArray(f.rows) ? `<div style="border-left:6px solid #49AE53;padding:6px 12px;margin:10px 0"><b>Informação nutricional (${esc(f.portion)})</b><div>${f.rows.map(([k, v]) => `${esc(k)}: <b>${esc(v)}</b>`).join(" · ")}</div><div class="small" style="color:#555">${esc((f.claims || []).join(" · "))}. Fonte: ${esc(f.source)}.</div></div>` : ""}
    <p class="small">Embalagem: pack de ${n.pack ? n.pack.size : 6} latas. Imagens ilustrativas. Preço ao ponto por lata; condições comerciais combinadas na proposta.</p>
    ${prof.name ? `<p class="small muted">${esc(prof.name)}${prof.company ? " · " + esc(prof.company) : ""}</p>` : ""}</div>`;
}

function productModal(id, ctx) {
  const p = id ? itemById("products", id) : { name: "", kind: "produto", price: "", cost: "", stock: "", sku: "", delivery_url: "", description: "", active: true };
  const m = openModal({ title: id ? "Editar item" : "Novo item do catálogo", size: "sm", body: `<div class="stack">
    <div class="field"><label class="f" for="pdName">Nome</label><input class="input" id="pdName" value="${esc(p.name)}"></div>
    <div class="grid g2"><div class="field"><label class="f" for="pdKind">Tipo</label><select class="input" id="pdKind">${Object.entries(KINDS).map(([k, l]) => `<option value="${k}" ${p.kind === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div class="field"><label class="f" for="pdSku">Código (opcional)</label><input class="input" id="pdSku" value="${esc(p.sku || "")}"></div></div>
    <div class="grid g3"><div class="field"><label class="f" for="pdPrice">Preço (R$)</label><input class="input" id="pdPrice" type="number" min="0" step="0.01" value="${esc(p.price ?? "")}"></div>
      <div class="field"><label class="f" for="pdCost">Custo (R$)</label><input class="input" id="pdCost" type="number" min="0" step="0.01" value="${esc(p.cost ?? "")}"></div>
      <div class="field"><label class="f" for="pdStock">Estoque</label><input class="input" id="pdStock" type="number" step="1" value="${esc(p.stock ?? "")}" placeholder="vazio = não controla"></div></div>
    <div class="field" id="pdUrlBox"><label class="f" for="pdUrl">Link de acesso do infoproduto (https)</label><input class="input" id="pdUrl" value="${esc(p.delivery_url || "")}" placeholder="https://… (área de membros, PDF, curso)"><div class="hint">Enviado ao cliente pelo WhatsApp quando o pedido for entregue.</div></div>
    <div class="field"><label class="f" for="pdDesc">Descrição</label><input class="input" id="pdDesc" value="${esc(p.description || "")}"></div>
    <label class="check"><input type="checkbox" id="pdAct" ${p.active !== false ? "checked" : ""}> Ativo</label></div>`,
    footer: `${id ? `<button class="btn danger" id="pdDel">Excluir</button><div class="grow"></div>` : ""}<button class="btn pri" id="pdOk">Salvar</button>` });
  const toggle = () => $("#pdUrlBox", m).classList.toggle("hidden", $("#pdKind", m).value !== "infoproduto");
  $("#pdKind", m).onchange = toggle; toggle();
  $("#pdOk", m).onclick = () => {
    const name = $("#pdName", m).value.trim(); if (name.length < 2) return toast("Informe o nome.");
    const url = $("#pdUrl", m).value.trim();
    if (url && !/^https:\/\//i.test(safeUrl(url))) return toast("O link precisa começar com https://");
    const v = k => { const x = $(k, m).value; return x === "" ? null : num(x); };
    putItem("products", Object.assign(id ? { id } : { niche: state.activeNiche }, { name, kind: $("#pdKind", m).value, sku: $("#pdSku", m).value.trim(), price: v("#pdPrice"), cost: v("#pdCost"), stock: v("#pdStock"),
      delivery_url: url ? safeUrl(url) : "", description: $("#pdDesc", m).value.trim(), active: $("#pdAct", m).checked }));
    m.close(); toast("Item salvo."); ctx.render();
  };
  const del = $("#pdDel", m);
  if (del) del.onclick = async () => { if (await confirmBox("Excluir este item? Pedidos antigos mantêm a descrição.", "Excluir", true)) { delItem("products", id); m.close(); ctx.render(); } };
}

export function orderModal(id, prefill, ctx) {
  const ex = id ? itemById("orders", id) : null;
  let rows = ex ? JSON.parse(JSON.stringify(ex.items || [])) : [];
  const prods = nicheProducts();
  const n = niche();
  if (n.id === "bamba" && !id && !canEdit("operacao")) { toast("Seu cargo não permite criar pedidos."); return; }
  if (n.id === "bamba" && (!id || ex?.on_trade)) {
    const readOnly = !canEdit("operacao") || !!(ex && (ex.status !== "aberto" || ex.charge_id));
    return onTradeModal({ order: ex, accountId: prefill.account_id, niche: n, products: prods, onSaved: ctx.render, readOnly });
  }
  const m = openModal({ title: ex ? "Pedido #" + shortId(ex.id) : "Novo pedido", body: `<div class="stack">
    ${accountPicker("odAcc", ex ? ex.account_id : prefill.account_id)}
    <div class="form-sec">Itens</div><div id="odRows"></div>
    <div class="row"><select class="input" id="odAdd" style="max-width:320px"><option value="">+ Adicionar item do catálogo</option>${prods.map(p => `<option value="${p.id}">${esc(p.name)}${p.price != null ? " · " + brl(p.price) : ""}</option>`).join("")}</select><button class="btn" id="odFree">Item avulso</button></div>
    <div class="row" style="justify-content:flex-end;font-size:16px">Total: <b id="odTotal" class="num" style="margin-left:6px"></b></div>
    <div class="field"><label class="f" for="odNotes">Observações</label><textarea class="input" id="odNotes" rows="2">${esc(ex ? ex.notes || "" : "")}</textarea></div></div>`,
    footer: `${ex ? `${!ex.charge_id && canEdit("operacao") ? '<button class="btn danger" id="odDel">Excluir pedido</button>' : ""}${ex.status !== "cancelado" ? `<button class="btn" id="odCancel">Cancelar pedido</button>` : ""}<div class="grow"></div>` : ""}<button class="btn" id="odSave">Salvar</button><button class="btn pri" id="odCharge" ${ex && ex.charge_id ? "disabled" : ""}>${ex && ex.charge_id ? "Cobrança gerada" : "Salvar e gerar cobrança"}</button>` });
  bindAccountPicker(m, "odAcc");
  const draw = () => {
    $("#odRows", m).innerHTML = rows.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Item</th><th class="r" style="width:90px">Qtd</th><th class="r" style="width:130px">Preço un.</th><th class="r">Subtotal</th><th></th></tr></thead><tbody>
      ${rows.map((r, i) => `<tr><td><input class="input" data-rd="${i}" value="${esc(r.description)}"></td><td class="r"><input class="input r" type="number" min="0.001" step="1" data-rq="${i}" value="${esc(r.qty)}"></td>
        <td class="r"><input class="input r" type="number" min="0" step="0.01" data-rp="${i}" value="${esc(r.unit_price)}"></td><td class="r num" data-rs="${i}">${brl(num(r.qty) * num(r.unit_price))}</td><td class="r"><button class="icon-btn" data-rx="${i}" aria-label="Remover item">${ic("x")}</button></td></tr>`).join("")}</tbody></table></div>`
      : '<div class="empty">Nenhum item.</div>';
    $("#odTotal", m).textContent = brl(orderTotal({ items: rows }));
    $$("[data-rd]", m).forEach(x => x.oninput = () => { rows[+x.dataset.rd].description = x.value; });
    // atualiza só os números (sem redesenhar a tabela, para não perder o foco do campo)
    const upd = i => { const r = rows[i]; const c = $('[data-rs="' + i + '"]', m); if (c) c.textContent = brl(num(r.qty) * num(r.unit_price)); $("#odTotal", m).textContent = brl(orderTotal({ items: rows })); };
    $$("[data-rq]", m).forEach(x => x.oninput = () => { rows[+x.dataset.rq].qty = num(x.value); upd(+x.dataset.rq); });
    $$("[data-rp]", m).forEach(x => x.oninput = () => { rows[+x.dataset.rp].unit_price = num(x.value); upd(+x.dataset.rp); });
    $$("[data-rx]", m).forEach(x => x.onclick = () => { rows.splice(+x.dataset.rx, 1); draw(); });
  };
  $("#odAdd", m).onchange = e => { const p = itemById("products", e.target.value); if (p) rows.push({ id: uid(), product_id: p.id, description: p.name, qty: 1, unit_price: num(p.price) }); e.target.value = ""; draw(); };
  $("#odFree", m).onclick = () => { rows.push({ id: uid(), product_id: null, description: "", qty: 1, unit_price: 0 }); draw(); };
  draw();
  const save = () => {
    const accId = resolveAccount(m, "odAcc"); if (!accId) return null;
    const clean = rows.filter(r => String(r.description).trim() && num(r.qty) > 0).map(r => ({ id: r.id || uid(), product_id: r.product_id || null, description: String(r.description).trim().slice(0, 200), qty: num(r.qty), unit_price: num(r.unit_price) }));
    if (!clean.length) { toast("Adicione pelo menos um item."); return null; }
    const o = putItem("orders", Object.assign(ex ? { id: ex.id } : { status: "aberto" }, { account_id: accId, items: clean, total: orderTotal({ items: clean }), notes: $("#odNotes", m).value.trim() }));
    if (!ex) addOrderNote(o, "Pedido #" + shortId(o.id) + " criado", brl(o.total));
    return o;
  };
  $("#odSave", m).onclick = () => { if (save()) { m.close(); toast("Pedido salvo."); ctx.render(); } };
  $("#odCharge", m).onclick = async () => {
    const o = save();
    if (!o) return;
    const button = $("#odCharge", m);
    button.disabled = true;
    if (await chargeOrder(o)) m.close(); else button.disabled = false;
    ctx.render();
  };
  if (ex) {
    const del = $("#odDel", m);
    if (del) del.onclick = () => askDeleteOrder(del, ex.id, () => { m.close(); ctx.render(); });
    const cn = $("#odCancel", m);
    if (cn) cn.onclick = () => { if (ex.status === "entregue") restock(ex, +1); putItem("orders", { id: ex.id, status: "cancelado" }); const ch = ex.charge_id && chargeById(ex.charge_id); if (ch && ch.status === "aberta") upsertCharge({ id: ch.id, status: "cancelada" }); m.close(); toast("Pedido cancelado."); ctx.render(); };
  }
}

/** Gera a cobrança do pedido (aparece em Cobranças, com Pix/link e régua). */
export async function chargeOrder(o) {
  if (!o || o.charge_id) return null;
  const a = accountById(o.account_id); const total = orderTotal(o);
  if (!(total > 0)) { toast("Pedido sem valor."); return null; }
  const pay = o.on_trade?.pagamento;
  try {
    const c = await linkOrderCharge(o, { niche: a ? a.niche : state.activeNiche, account_id: o.account_id, description: "Pedido #" + shortId(o.id),
      amount: total, due_date: todayIso(pay?.dias ?? 2), method: pay?.forma || "pix" });
    toast("Cobrança gerada. Envie pelo WhatsApp em Cobranças.");
    return c;
  } catch (error) { toast(error.message || "Não foi possível gerar a cobrança."); return null; }
}
function restock(o, sign) {
  (o.items || []).forEach(it => { const p = it.product_id && itemById("products", it.product_id); if (p && p.stock != null && p.stock !== "") putItem("products", { id: p.id, stock: num(p.stock) + sign * num(it.qty) }); });
}
/** Marca entregue, baixa estoque e envia os links dos infoprodutos pelo WhatsApp (1 clique). */
export function deliverOrder(o) {
  if (!o || o.status === "entregue") return;
  restock(o, -1);
  putItem("orders", { id: o.id, status: "entregue" });
  const links = (o.items || []).map(it => { const p = it.product_id && itemById("products", it.product_id); return p && p.kind === "infoproduto" && p.delivery_url ? p.name + ": " + p.delivery_url : null; }).filter(Boolean);
  const a = accountById(o.account_id);
  if (links.length && a) { sendWa(a, `Olá, ${firstName(a.contact_name) || firstName(a.name)}! Obrigado pela compra na ${company()}. Seu acesso:\n\n${links.join("\n")}`, "Entrega do pedido #" + shortId(o.id)); toast("Pedido entregue. Links enviados pelo WhatsApp."); }
  else toast("Pedido entregue.");
}

/** Aba "Pedidos" na ficha. */
export function paneOrders(m, a, ctx) {
  const el = $('[data-pane="pedidos"]', m);
  const list = items("orders").filter(o => o.account_id === a.id).sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)));
  const rerender = () => paneOrders(m, a, ctx);
  const sub = Object.assign({}, ctx, { render: () => { ctx.render(); rerender(); } });
  el.innerHTML = `<div class="stack"><div class="row"><button class="btn pri" id="poNew">${ic("plus")}Novo pedido</button></div>
    ${list.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Pedido</th><th>Data</th><th class="r">Total</th><th>Situação</th></tr></thead><tbody>
      ${list.map(o => { const S = ORDER_STATUS[o.status] || ORDER_STATUS.aberto; return `<tr><td><a href="#" data-oe="${o.id}">#${shortId(o.id)}</a></td><td class="num">${esc(fmtDate(o.created_at))}</td><td class="r num">${brl(orderTotal(o))}</td><td><span class="tag ${S.cls}">${S.label}</span></td></tr>`; }).join("")}</tbody></table></div>`
      : '<div class="empty">Nenhum pedido.</div>'}</div>`;
  $("#poNew", el).onclick = () => orderModal(null, { account_id: a.id }, sub);
  $$("[data-oe]", el).forEach(b => b.onclick = e => { e.preventDefault(); orderModal(b.dataset.oe, {}, sub); });
}

export function exportProducts() {
  const head = ["item", "tipo", "codigo", "preco", "custo", "estoque", "ativo"];
  const rows = nicheProducts(true).map(p => [p.name, KINDS[p.kind] || p.kind, p.sku || "", p.price ?? "", p.cost ?? "", p.stock ?? "", p.active === false ? "não" : "sim"]);
  download("catalogo-" + todayIso() + ".csv", "﻿" + [head, ...rows].map(r => r.map(v => csvCell(v, ";")).join(";")).join("\r\n"), "text/csv;charset=utf-8");
}
