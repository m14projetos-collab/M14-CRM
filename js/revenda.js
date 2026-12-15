// M14 CRM — Calculadora de Revenda e proposta versionada.
// Fórmulas (docs/indicadores.md):
//   Markup = (preço − custo) ÷ custo        Margem = (preço − custo) ÷ preço
//   Preço por markup = custo × (1 + markup)  Preço por margem = custo ÷ (1 − margem)
// A proposta guarda uma cópia dos itens e preços no momento em que foi gerada (custom.propostas da conta):
// mudar o preço do catálogo depois não altera propostas antigas. Custo interno nunca vai para a proposta.
import { state, accountById, upsertAccount, addActivity, nowIso, todayIso, items, putItem } from "./store.js";
import { esc, $, $$, fmtDate, toast, openModal, ic } from "./ui.js";

const r2 = v => Math.round(v * 100) / 100;
const BRL2 = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = v => BRL2.format(Number(v) || 0); // propostas e calculadora sempre com centavos
const num = v => { const x = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(x) ? x : NaN; };
const pct = v => (Math.round(v * 1000) / 10).toLocaleString("pt-BR") + "%";

/**
 * Calcula preço, lucro, markup e margem.
 * mode: "markup" (value em %), "margem" (value em %), "preco" (value = preço de venda em R$).
 */
export function calcResale(cost, mode, value) {
  const c = num(cost), v = num(value);
  if (!(c > 0)) return { ok: false, error: "Informe um custo maior que zero." };
  if (!Number.isFinite(v) || v < 0) return { ok: false, error: mode === "preco" ? "Informe o preço de venda." : "Informe um percentual igual ou maior que zero." };
  let price;
  if (mode === "markup") price = c * (1 + v / 100);
  else if (mode === "margem") { if (v >= 100) return { ok: false, error: "A margem precisa ser menor que 100%: com 100% o preço seria infinito." }; price = c / (1 - v / 100); }
  else { if (!(v > 0)) return { ok: false, error: "Informe um preço de venda maior que zero." }; price = v; }
  price = r2(price);
  const profit = r2(price - c);
  return { ok: true, cost: c, price, profit, markup: profit / c, margin: profit / price, loss: profit < 0 };
}

// ---------------------------------------------------------------- catálogo do nicho (sem preço)
const normName = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
/** Carrega os produtos sugeridos do nicho sem duplicar (mesmo código ou mesmo nome). Devolve quantos entraram. */
export function seedNicheProducts(n) {
  const cur = items("products").filter(p => p.niche === n.id || !p.niche);
  let k = 0;
  (n.productCatalog || []).forEach(c => {
    const dup = cur.some(p => (c.sku && p.sku && p.sku.toUpperCase() === c.sku.toUpperCase()) || normName(p.name) === normName(c.name));
    if (dup) return;
    cur.push(putItem("products", { niche: n.id, name: c.name, sku: c.sku || "", kind: "produto", price: null, cost: null, stock: null, delivery_url: "", description: c.description || "", active: true }));
    k++;
  });
  return k;
}

// ---------------------------------------------------------------- calculadora (aba de Produtos)
const calc = { cost: "", mode: "markup", value: "", qty: "" };
export function renderCalculadora(box, prods) {
  const res = calc.cost === "" || calc.value === "" ? null : calcResale(calc.cost, calc.mode, calc.value);
  const q = num(calc.qty);
  box.innerHTML = `<section class="panel" style="margin-top:12px"><div class="panel-h"><h3>Calculadora de revenda</h3><span class="meta">simulação: usa só os valores digitados</span></div><div class="panel-b">
    <div class="grid g2 calc-grid"><div class="stack">
      ${prods.length ? `<div class="field"><label class="f" for="rvProd">Usar preço de um item do catálogo (opcional)</label><select class="input" id="rvProd"><option value="">Escolher</option>${prods.map(p => `<option value="${p.id}" ${p.price == null || p.price === "" ? "disabled" : ""}>${esc(p.name)}${p.price == null || p.price === "" ? " (preço pendente)" : ": " + money(p.price)}</option>`).join("")}</select></div>` : ""}
      <div class="field"><label class="f" for="rvCost">Custo por unidade (R$)</label><input class="input" id="rvCost" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(calc.cost)}" placeholder="quanto o ponto paga por unidade"></div>
      <div class="field"><span class="f">Calcular a partir de</span><div class="seg" role="radiogroup" aria-label="Calcular a partir de">${[["markup", "Markup"], ["margem", "Margem"], ["preco", "Preço de venda"]].map(([k, l]) => `<button role="radio" aria-checked="${calc.mode === k}" class="${calc.mode === k ? "on" : ""}" data-rvm="${k}">${l}</button>`).join("")}</div></div>
      <div class="field"><label class="f" for="rvVal">${calc.mode === "preco" ? "Preço de venda por unidade (R$)" : calc.mode === "margem" ? "Margem desejada (%)" : "Markup desejado (%)"}</label><input class="input" id="rvVal" type="number" min="0" step="${calc.mode === "preco" ? "0.01" : "1"}" inputmode="decimal" value="${esc(calc.value)}"></div>
      <div class="field"><label class="f" for="rvQty">Unidades por mês (opcional)</label><input class="input" id="rvQty" type="number" min="0" step="1" value="${esc(calc.qty)}"></div>
    </div>
    <div class="calc-out" id="rvOut" aria-live="polite">${!res ? '<div class="muted small">Preencha o custo e o valor para ver o resultado.</div>' : !res.ok ? `<div class="notice bad" id="rvErr">${esc(res.error)}</div>` : `
      <div class="kv big"><span>Preço de venda</span><b class="num" id="rvPrice">${money(res.price)}</b></div>
      <div class="kv"><span>Lucro por unidade</span><b class="num ${res.loss ? "bad-t" : ""}" id="rvProfit">${money(res.profit)}</b></div>
      <div class="kv"><span>Markup</span><b class="num" id="rvMarkup">${pct(res.markup)}</b></div>
      <div class="kv"><span>Margem</span><b class="num" id="rvMargin">${pct(res.margin)}</b></div>
      ${q > 0 ? `<div class="kv"><span>Lucro no mês (${q} un.)</span><b class="num" id="rvMonth">${money(r2(res.profit * q))}</b></div>` : ""}
      ${res.loss ? '<div class="notice bad" style="margin-top:8px">Preço abaixo do custo: prejuízo por unidade.</div>' : ""}`}
      <details class="formula" style="margin-top:12px"><summary>Fórmulas</summary><ul class="small">
        <li>Markup = (preço − custo) ÷ custo</li><li>Margem = (preço − custo) ÷ preço</li>
        <li>Preço pelo markup = custo × (1 + markup)</li><li>Preço pela margem = custo ÷ (1 − margem); margem precisa ser menor que 100%</li>
        <li>Exemplo: custo R$ 5,00 com markup de 100% = venda R$ 10,00, lucro R$ 5,00, margem 50%.</li></ul></details>
    </div></div></div></section>`;
  const redraw = () => { const id = document.activeElement && document.activeElement.id; const pos = id && document.activeElement.selectionStart; renderCalculadora(box, prods); if (id) { const e = document.getElementById(id); if (e) { e.focus(); try { if (pos != null) e.setSelectionRange(pos, pos); } catch (er) { /* number inputs */ } } } };
  $("#rvCost", box).oninput = e => { calc.cost = e.target.value; redraw(); };
  $("#rvVal", box).oninput = e => { calc.value = e.target.value; redraw(); };
  $("#rvQty", box).oninput = e => { calc.qty = e.target.value; redraw(); };
  $$("[data-rvm]", box).forEach(b => b.onclick = () => { calc.mode = b.dataset.rvm; calc.value = ""; redraw(); });
  const ps = $("#rvProd", box); if (ps) ps.onchange = () => { const p = prods.find(x => x.id === ps.value); if (p && p.price != null) { calc.cost = String(p.price); redraw(); } };
}

// ---------------------------------------------------------------- proposta versionada
export function proposalsOf(a) { return Array.isArray((a.custom || {}).propostas) ? a.custom.propostas : []; }
function propTotal(p) { return r2(p.items.reduce((t, it) => t + it.qty * it.unit_price, 0)); }
export function proposalText(a, p) {
  const prof = state.profile || {};
  const lines = [`Proposta para ${a.name} (versão ${p.v}, ${fmtDate(p.at)})`, ""];
  p.items.forEach(it => {
    lines.push(`- ${it.qty} × ${it.name}: ${money(it.unit_price)} por unidade = ${money(r2(it.qty * it.unit_price))}`);
    if (it.resale_price) lines.push(`  Sugestão de revenda: ${money(it.resale_price)} (margem do ponto ${pct((it.resale_price - it.unit_price) / it.resale_price)})`);
  });
  lines.push("", `Total: ${money(propTotal(p))}`, `Válida até ${fmtDate(p.valid_until)}.`);
  if (p.notes) lines.push("", p.notes);
  if (prof.name) lines.push("", prof.name + (prof.company ? " · " + prof.company : ""));
  return lines.join("\n");
}
function proposalHtml(a, p) {
  const prof = state.profile || {};
  return `<div class="prop-doc"><div class="prop-h"><div><div class="prop-t">Proposta comercial</div><div class="muted">${esc(a.name)}${a.contact_name ? " · " + esc(a.contact_name) : ""}</div></div><div class="r small muted">Versão ${p.v}<br>${esc(fmtDate(p.at))}</div></div>
    <table class="tbl"><thead><tr><th>Item</th><th class="r">Qtd.</th><th class="r">Preço un.</th><th class="r">Total</th><th class="r">Revenda sugerida</th><th class="r">Margem do ponto</th></tr></thead><tbody>
    ${p.items.map(it => `<tr><td>${esc(it.name)}</td><td class="r num">${it.qty}</td><td class="r num">${money(it.unit_price)}</td><td class="r num">${money(r2(it.qty * it.unit_price))}</td><td class="r num">${it.resale_price ? money(it.resale_price) : "–"}</td><td class="r num">${it.resale_price ? pct((it.resale_price - it.unit_price) / it.resale_price) : "–"}</td></tr>`).join("")}
    </tbody><tfoot><tr><td colspan="3"><b>Total</b></td><td class="r num"><b>${money(propTotal(p))}</b></td><td colspan="2"></td></tr></tfoot></table>
    <p class="small">Válida até <b>${esc(fmtDate(p.valid_until))}</b>.${p.notes ? `<br>${esc(p.notes)}` : ""}</p>
    ${prof.name ? `<p class="small muted">${esc(prof.name)}${prof.company ? " · " + esc(prof.company) : ""}</p>` : ""}</div>`;
}
function printProposal(a, p) {
  let d = document.getElementById("printDoc");
  if (!d) { d = document.createElement("div"); d.id = "printDoc"; document.body.appendChild(d); }
  d.innerHTML = proposalHtml(a, p);
  document.documentElement.classList.add("printing-doc");
  const done = () => { document.documentElement.classList.remove("printing-doc"); window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  window.print();
  setTimeout(done, 1500);
}

/** Modal de propostas da conta: versões salvas (somente leitura) + nova versão a partir do catálogo e da calculadora. */
export function proposalModal(accountId, ctx, products) {
  const a = accountById(accountId); if (!a) return;
  const n = ctx.niche();
  let rows = [];
  let view = proposalsOf(a).length ? proposalsOf(a)[proposalsOf(a).length - 1].v : null;
  const m = openModal({ title: "Propostas · " + a.name, size: "lg", focus: false, body: `<div id="ppBody"></div>` });
  const body = $("#ppBody", m);
  const draw = () => {
    const list = proposalsOf(a);
    const cur = list.find(p => p.v === view);
    body.innerHTML = `<div class="row" style="gap:6px;margin-bottom:12px">${list.map(p => `<button class="btn sm ${p.v === view ? "pri" : ""}" data-pv="${p.v}">Versão ${p.v}</button>`).join("")}<button class="btn sm ${view === null ? "pri" : ""}" id="ppNew">${ic("plus")}Nova versão</button></div>
      ${cur ? `${proposalHtml(a, cur)}<div class="row" style="margin-top:12px"><button class="btn" id="ppCopy">${ic("copy")}Copiar texto</button><button class="btn" id="ppPdf">${ic("printer")}PDF</button>${a.phone ? `<button class="btn wa" id="ppWa">${ic("chat")}Enviar pelo WhatsApp</button>` : ""}<div class="grow"></div><span class="small muted">Versões salvas não mudam se o preço do catálogo mudar.</span></div>`
      : formHtml()}`;
    $$("[data-pv]", body).forEach(b => b.onclick = () => { view = Number(b.dataset.pv); draw(); });
    $("#ppNew", body).onclick = () => { view = null; rows = []; draw(); };
    if (cur) {
      $("#ppCopy", body).onclick = async () => { const t = proposalText(a, cur); try { await navigator.clipboard.writeText(t); toast("Texto da proposta copiado."); } catch (e) { toast("Não foi possível copiar. Selecione o texto manualmente."); } logSent(a, cur, "texto copiado"); };
      $("#ppPdf", body).onclick = () => { printProposal(a, cur); logSent(a, cur, "PDF gerado"); };
      const wa = $("#ppWa", body); if (wa) wa.onclick = () => { ctx.contact(a, "whatsapp", proposalText(a, cur)); };
    } else bindForm();
  };
  const formHtml = () => {
    const prods = products.filter(p => p.active !== false);
    if (!prods.length) return `<div class="empty boxed">Cadastre os itens em Produtos e pedidos &gt; Catálogo${(n.productCatalog || []).length ? " (botão Carregar catálogo do nicho)" : ""} para montar a proposta.</div>`;
    return `<div class="stack">
      <div class="tbl-wrap"><table class="tbl" id="ppRows"><thead><tr><th>Item</th><th class="r">Qtd.</th><th class="r">Preço un. (R$)</th><th class="r">Revenda sugerida</th><th></th></tr></thead><tbody>
      ${rows.map((r, i) => { const res = r.unit_price > 0 && calc2.mk !== "" ? calcResale(r.unit_price, "markup", calc2.mk) : null; return `<tr><td>${esc(r.name)}</td>
        <td class="r"><input class="input num" style="width:80px" type="number" min="1" step="1" data-q="${i}" value="${r.qty}" aria-label="Quantidade de ${esc(r.name)}"></td>
        <td class="r"><input class="input num" style="width:110px" type="number" min="0" step="0.01" data-u="${i}" value="${r.unit_price || ""}" placeholder="${r.pending ? "pendente" : ""}" aria-label="Preço unitário de ${esc(r.name)}"></td>
        <td class="r num">${res && res.ok ? money(res.price) + ` <span class="faint small">(${pct(res.margin)})</span>` : "–"}</td><td class="r"><button class="icon-btn" data-rm="${i}" aria-label="Remover">${ic("x")}</button></td></tr>`; }).join("") || '<tr><td colspan="5" class="muted small">Adicione itens abaixo.</td></tr>'}
      </tbody></table></div>
      <div class="row"><select class="input" id="ppAdd" aria-label="Adicionar item"><option value="">Adicionar item do catálogo</option>${prods.map(p => `<option value="${p.id}">${esc(p.name)}${p.price == null || p.price === "" ? " (preço pendente)" : ""}</option>`).join("")}</select></div>
      ${rows.some(r => r.pending) ? `<div class="notice">Preço pendente no catálogo${n.id === "bamba" ? ": a Bamba ainda não enviou a tabela ao ponto" : ""}. Digite o preço combinado; ele fica só nesta proposta.</div>` : ""}
      <div class="grid g3"><div class="field"><label class="f" for="ppMk">Markup sugerido ao ponto (%)</label><input class="input" id="ppMk" type="number" min="0" step="1" value="${esc(calc2.mk)}" placeholder="opcional"></div>
        <div class="field"><label class="f" for="ppVal">Validade (dias)</label><input class="input" id="ppVal" type="number" min="1" step="1" value="${calc2.days}"></div>
        <div class="field"><label class="f">Total</label><div class="input static num" id="ppTot">${money(r2(rows.reduce((t, r) => t + (r.qty || 0) * (r.unit_price || 0), 0)))}</div></div></div>
      <div class="field"><label class="f" for="ppNotes">Condições e observações (aparecem na proposta)</label><textarea class="input" id="ppNotes" placeholder="Pagamento, entrega, pedido mínimo (só o que foi combinado)">${esc(calc2.notes)}</textarea></div>
      <div class="row"><div class="grow small muted">A proposta mostra preço, total e revenda sugerida. Custo e margem internos não aparecem.</div><button class="btn pri" id="ppSave">Salvar versão ${proposalsOf(a).length + 1}</button></div></div>`;
  };
  const calc2 = { mk: "", days: 7, notes: "" };
  const bindForm = () => {
    const add = $("#ppAdd", body); if (!add) return;
    add.onchange = () => { const p = products.find(x => x.id === add.value); if (!p) return; if (rows.some(r => r.product_id === p.id)) return toast("Item já está na proposta."); rows.push({ product_id: p.id, name: p.name, qty: 1, unit_price: p.price == null || p.price === "" ? 0 : Number(p.price), pending: p.price == null || p.price === "" }); draw(); };
    $$("[data-q]", body).forEach(i => i.onchange = () => { rows[i.dataset.q].qty = Math.max(0, Math.round(num(i.value) || 0)); draw(); });
    $$("[data-u]", body).forEach(i => i.onchange = () => { rows[i.dataset.u].unit_price = Math.max(0, r2(num(i.value) || 0)); draw(); });
    $$("[data-rm]", body).forEach(b => b.onclick = () => { rows.splice(Number(b.dataset.rm), 1); draw(); });
    $("#ppMk", body).onchange = e => { calc2.mk = e.target.value; draw(); };
    $("#ppVal", body).onchange = e => { calc2.days = Math.max(1, Math.round(num(e.target.value) || 7)); };
    $("#ppNotes", body).oninput = e => { calc2.notes = e.target.value; };
    $("#ppSave", body).onclick = () => {
      if (!rows.length) return toast("Adicione ao menos um item.");
      const bad = rows.find(r => !(r.qty > 0) || !(r.unit_price > 0));
      if (bad) return toast(`Informe quantidade e preço de "${bad.name}".`);
      const list = proposalsOf(a);
      const v = list.reduce((x, p) => Math.max(x, p.v), 0) + 1;
      const mk = calc2.mk === "" ? null : num(calc2.mk);
      const p = { v, at: nowIso(), valid_until: todayIso(calc2.days), notes: calc2.notes.trim().slice(0, 600), markup: mk,
        items: rows.map(r => { const res = mk != null ? calcResale(r.unit_price, "markup", mk) : null; return { product_id: r.product_id, name: r.name, qty: r.qty, unit_price: r.unit_price, resale_price: res && res.ok ? res.price : null }; }) };
      upsertAccount({ id: a.id, custom: Object.assign({}, a.custom || {}, { propostas: [...list, p].slice(-20) }) });
      addActivity({ account_id: a.id, niche: a.niche, kind: "note", title: `Proposta versão ${v} salva`, notes: `Total ${money(propTotal(p))}, válida até ${fmtDate(p.valid_until)}`, done_at: nowIso() });
      toast(`Versão ${v} salva.`); view = v; rows = []; calc2.notes = ""; draw(); ctx.render();
    };
  };
  draw();
}
function logSent(a, p, how) {
  addActivity({ account_id: a.id, niche: a.niche, kind: "note", title: `Proposta versão ${p.v}: ${how}`, done_at: nowIso() });
}
