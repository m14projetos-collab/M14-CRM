// M14 CRM — Calculadora de Revenda e proposta versionada.
// Fórmulas (docs/indicadores.md):
//   Markup = (preço − custo) ÷ custo        Margem = (preço − custo) ÷ preço
//   Preço por markup = custo × (1 + markup)  Preço por margem = custo ÷ (1 − margem)
// A proposta guarda uma cópia dos itens e preços no momento em que foi gerada (custom.propostas da conta):
// mudar o preço do catálogo depois não altera propostas antigas. Custo interno nunca vai para a proposta.
import { state, accountById, upsertAccount, addActivity, nowIso, todayIso, items, putItem } from "./store.js";
import { esc, $, $$, fmtDate, toast, openModal, ic } from "./ui.js";
import { defaultPay, payFieldsHtml, bindPayFields, readPay, payLabel } from "./condicoes.js";

const r2 = v => Math.round(v * 100) / 100;
const BRL2 = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = v => BRL2.format(Number(v) || 0); // propostas e calculadora sempre com centavos
/** Número digitado em pt-BR ou com ponto: "5,34", "5.34", "R$ 1.234,56". Vazio = 0; texto inválido = NaN. */
export function parseNum(v) { let t = String(v ?? "").trim().replace(/R\$|\s/g, ""); if (t.includes(",")) t = t.replace(/\./g, "").replace(",", "."); const x = Number(t); return Number.isFinite(x) ? x : NaN; }
const num = parseNum;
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

/**
 * Bonificação: unidades grátis em cima das pagas. Preço efetivo = total pago ÷ (pagas + bonificadas).
 * custo (opcional, INTERNO do representante) → lucro bruto e margem da venda já com a bonificação.
 */
export function calcBonus(o) {
  const u = num(o.unit), p = num(o.paid), b = o.bonus === "" || o.bonus == null ? 0 : num(o.bonus), c = o.cost === "" || o.cost == null ? NaN : num(o.cost);
  if (!(u > 0)) return { ok: false, error: "Informe o preço por unidade." };
  if (!(p > 0)) return { ok: false, error: "Informe quantas unidades o cliente paga." };
  if (!Number.isFinite(b) || b < 0) return { ok: false, error: "Bonificação não pode ser negativa." };
  const total = r2(u * p), units = p + b, eff = total / units;
  const out = { ok: true, unit: u, paid: p, bonus: b, units, total, eff: r2(eff), discount: b / units };
  if (c > 0) { const costTotal = r2(c * units); out.internal = { costTotal, profit: r2(total - costTotal), margin: (total - costTotal) / total, noBonusProfit: r2(total - c * p) }; }
  return out;
}
/** Regra "compre X, ganhe Y": grátis = Y a cada X pagas (inteiro). Regra incompleta ou 0 = sem bonificação. */
export function ruleFree(paid, buy, get) { const q = Math.floor(num(paid)), x = Math.floor(num(buy)), y = Math.floor(num(get)); return q > 0 && x > 0 && y > 0 ? Math.floor(q / x) * y : 0; }
/** Próximo preço terminado em ,90 (preço de prateleira) igual ou acima de x. */
export function shelfPrice(x) { let b = Math.floor(x) + 0.9; if (b < x - 1e-9) b += 1; return r2(b); }
export const DEFAULT_SCEN = [{ name: "Conservador", markup: 70, volf: 50 }, { name: "Provável", markup: 90, volf: 100 }, { name: "Otimista", markup: 110, volf: 150 }];
/**
 * Quanto o CLIENTE ganha vendendo ao consumidor: preço de venda = preço de tabela × (1 + markup), arredondado para ,90.
 * Custo do cliente = preço efetivo (já com bonificação). Premissas: markup e volume de cada cenário (editáveis). Não é garantia de lucro.
 */
export function clientScenarios(o) {
  const list = num(o.list), eff = num(o.eff), vol = num(o.vol), pack = num(o.pack) > 0 ? num(o.pack) : 1;
  if (!(list > 0) || !(eff > 0)) return { ok: false, error: "Informe o preço por unidade." };
  const rows = (o.scen || DEFAULT_SCEN).map(sc => {
    const price = shelfPrice(list * (1 + num(sc.markup) / 100)), pu = r2(price - eff), units = Number.isFinite(vol) && vol > 0 ? Math.round(vol * num(sc.volf) / 100) : 0;
    return { name: sc.name, markup: num(sc.markup), volf: num(sc.volf), markup_real: pu / eff, markup_in: sc.markup, volf_in: sc.volf, price, profit_unit: pu, profit_pack: r2(pu * pack), margin: pu / price, units, profit_month: r2(pu * units) };
  });
  const ref = num(o.retail) > 0 ? { price: r2(num(o.retail)), profit_unit: r2(num(o.retail) - eff), margin: (num(o.retail) - eff) / num(o.retail) } : null;
  return { ok: true, rows, ref, pack, eff: r2(eff), list };
}
const SCEN_NOTE = "Preço de venda e volume são premissas de simulação, não dados medidos nem promessa de lucro. Custo do ponto = preço de tabela (já com bonificação, se houver).";

// ---------------------------------------------------------------- catálogo do nicho (preço só quando há fonte)
const normName = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
/** Carrega os produtos sugeridos do nicho sem duplicar (mesmo código ou mesmo nome). Devolve quantos entraram. */
export function seedNicheProducts(n) {
  const cur = items("products").filter(p => p.niche === n.id || !p.niche);
  let k = 0;
  (n.productCatalog || []).forEach(c => {
    const dup = cur.find(p => (c.sku && p.sku && p.sku.toUpperCase() === c.sku.toUpperCase()) || normName(p.name) === normName(c.name));
    if (dup) { // item já existe: só completa o preço se estiver vazio (nunca sobrescreve o que você digitou)
      if (c.price != null && (dup.price == null || dup.price === "")) { putItem("products", { id: dup.id, price: c.price }); k++; }
      return;
    }
    cur.push(putItem("products", { niche: n.id, name: c.name, sku: c.sku || "", kind: "produto", price: c.price != null ? c.price : null, cost: null, stock: null, delivery_url: "", description: c.description || "", active: true }));
    k++;
  });
  return k;
}

// ---------------------------------------------------------------- calculadora (aba de Produtos)
const calc = { cost: "", mode: "markup", value: "", qty: "" };
const calcB = { unit: "", pp: null, psize: "", mode: "pack", paid: "", bonus: "", ruleOn: false, buy: "5", get: "1", cost: "", vol: "", retail: "", scen: JSON.parse(JSON.stringify(DEFAULT_SCEN)), niche: "" };
export function renderCalculadora(box, prods, n) {
  const res = calc.cost === "" || calc.value === "" ? null : calcResale(calc.cost, calc.mode, calc.value);
  const q = num(calc.qty);
  box.innerHTML = `<section class="panel" style="margin-top:12px"><div class="panel-h"><h3>Calculadora de revenda</h3><span class="meta">simulação: usa só os valores digitados</span></div><div class="panel-b">
    <div class="grid g2 calc-grid"><div class="stack">
      ${prods.length ? `<div class="field"><label class="f" for="rvProd">Usar preço de um item do catálogo (opcional)</label><select class="input" id="rvProd"><option value="">Escolher</option>${prods.map(p => `<option value="${p.id}" ${p.price == null || p.price === "" ? "disabled" : ""}>${esc(p.name)}${p.price == null || p.price === "" ? " (preço pendente)" : ": " + money(p.price)}</option>`).join("")}</select></div>` : ""}
      <div class="field"><label class="f" for="rvCost">Custo por unidade (R$)</label><input class="input" id="rvCost" type="text" inputmode="decimal" min="0" step="0.01" value="${esc(calc.cost)}" placeholder="quanto o ponto paga por unidade"></div>
      <div class="field"><span class="f">Calcular a partir de</span><div class="seg" role="radiogroup" aria-label="Calcular a partir de">${[["markup", "Markup"], ["margem", "Margem"], ["preco", "Preço de venda"]].map(([k, l]) => `<button role="radio" aria-checked="${calc.mode === k}" class="${calc.mode === k ? "on" : ""}" data-rvm="${k}">${l}</button>`).join("")}</div></div>
      <div class="field"><label class="f" for="rvVal">${calc.mode === "preco" ? "Preço de venda por unidade (R$)" : calc.mode === "margem" ? "Margem desejada (%)" : "Markup desejado (%)"}</label><input class="input" id="rvVal" type="text" inputmode="decimal" min="0" step="${calc.mode === "preco" ? "0.01" : "1"}" value="${esc(calc.value)}"></div>
      <div class="field"><label class="f" for="rvQty">Unidades por mês (opcional)</label><input class="input" id="rvQty" type="text" inputmode="numeric" min="0" step="1" value="${esc(calc.qty)}"></div>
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
    </div></div></div></section>${n && n.pack ? `<div id="rbBox"></div>` : ""}`;
  const redraw = () => { const id = document.activeElement && document.activeElement.id; const pos = id && document.activeElement.selectionStart; renderCalculadora(box, prods, n); if (id) { const e = document.getElementById(id); if (e) { e.focus(); try { if (pos != null) e.setSelectionRange(pos, pos); } catch (er) { /* number inputs */ } } } };
  $("#rvCost", box).oninput = e => { calc.cost = e.target.value; redraw(); };
  $("#rvVal", box).oninput = e => { calc.value = e.target.value; redraw(); };
  $("#rvQty", box).oninput = e => { calc.qty = e.target.value; redraw(); };
  $$("[data-rvm]", box).forEach(b => b.onclick = () => { calc.mode = b.dataset.rvm; calc.value = ""; redraw(); });
  if (n && n.pack) renderBonus($("#rbBox", box), prods, n);
  const ps = $("#rvProd", box); if (ps) ps.onchange = () => { const p = prods.find(x => x.id === ps.value); if (p && p.price != null) { calc.cost = String(p.price); redraw(); } };
}


// ---------------------------------------------------------------- bonificação e ganho do cliente (nichos com pack)
function renderBonus(box, prods, n) {
  if (calcB.niche !== n.id) { calcB.niche = n.id; const p0 = prods.find(p => p.price != null && p.price !== ""); calcB.unit = p0 ? String(p0.price) : ""; calcB.retail = n.pack.consumerPrice ? String(r2(n.pack.consumerPrice / n.pack.size)) : ""; calcB.psize = String(n.pack.size); calcB.pp = null; }
  const retailSize = n.pack.size;
  const size = Math.max(1, Math.round(num(calcB.psize)) || n.pack.size);
  const mult = calcB.mode === "lata" ? 1 : size, uw = calcB.mode === "lata" ? "latas" : "packs";
  const ppShown = calcB.pp !== null ? calcB.pp : (num(calcB.unit) > 0 ? String(r2(num(calcB.unit) * size)) : "");
  const fq = calcB.fq || (calcB.fq = {}), ff = calcB.ff || (calcB.ff = {});
  const paidSum = prods.reduce((t, p) => t + (Math.max(0, Math.round(num(fq[p.id]) || 0))), 0);
  calcB.paid = paidSum ? String(paidSum * mult) : "";
  const bonusN = calcB.ruleOn ? ruleFree(paidSum, calcB.buy, calcB.get) * mult : 0;
  const chosen = prods.reduce((t, p) => t + (calcB.ruleOn ? Math.max(0, Math.round(num(ff[p.id]) || 0)) : 0), 0) * mult;
  const b = calcBonus(Object.assign({}, calcB, { bonus: bonusN }));
  const cs = b.ok ? clientScenarios({ list: calcB.unit, eff: b.eff, vol: calcB.vol, pack: size, retail: calcB.retail, scen: calcB.scen }) : null;
  const q = num(calcB.paid);
  box.innerHTML = `<section class="panel" style="margin-top:12px"><div class="panel-h"><h3>Bonificação e ganho do cliente</h3><span class="meta">simulação · ${esc(n.pack.label)} de ${size} latas</span></div><div class="panel-b">
    <div class="grid g2 calc-grid"><div class="stack">
      <div class="grid g3"><div class="field"><label class="f" for="rbPS">Latas por pack</label><input class="input" id="rbPS" type="text" inputmode="numeric" value="${esc(calcB.psize)}"></div>
        <div class="field"><label class="f" for="rbUnit">Preço por lata (R$)</label><input class="input" id="rbUnit" type="text" inputmode="decimal" value="${esc(calcB.unit)}"></div>
        <div class="field"><label class="f" for="rbPP">Preço por pack (R$)</label><input class="input" id="rbPP" type="text" inputmode="decimal" value="${esc(ppShown)}"></div></div>
      <div class="field"><span class="f">O cliente compra em</span><div class="seg" role="radiogroup" aria-label="Unidade de compra">${[["pack", "Packs"], ["lata", "Latas"]].map(([k, l]) => `<button role="radio" aria-checked="${calcB.mode === k}" class="${calcB.mode === k ? "on" : ""}" id="rbMode_${k}" data-rbm="${k}" type="button">${l}</button>`).join("")}</div></div>
      <div class="field"><span class="f">${uw === "packs" ? "Packs" : "Latas"} que o cliente paga, por sabor</span><div class="stack" style="gap:6px">${prods.map((p, i) => `<div class="row" style="gap:8px;align-items:center"><span class="grow small">${esc(p.name)}</span><input class="input num" style="width:80px" type="text" inputmode="numeric" min="0" step="1" data-fq="${p.id}" id="rbQ${i}" value="${esc(fq[p.id] || "")}" placeholder="0" aria-label="${uw === "packs" ? "Packs" : "Latas"} pagos de ${esc(p.name)}">${calcB.ruleOn ? `<span class="faint small">grátis</span><input class="input num" style="width:70px" type="text" inputmode="numeric" min="0" step="1" data-ff="${p.id}" id="rbF${i}" value="${esc(ff[p.id] || "")}" placeholder="0" aria-label="${uw === "packs" ? "Packs" : "Latas"} grátis de ${esc(p.name)}">` : ""}</div>`).join("")}<div class="hint">Total pago: ${paidSum} ${uw}${mult > 1 ? ` (${paidSum * mult} latas)` : ""}.</div></div></div>
      <div class="field"><label class="check"><input type="checkbox" id="rbRuleOn" ${calcB.ruleOn ? "checked" : ""}> Aplicar bonificação nesta simulação <span class="faint small">(desligada por padrão; você decide caso a caso)</span></label>
        ${calcB.ruleOn ? `<div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><span class="small">Compra</span><input class="input num" style="width:70px" id="rbBuy" type="text" inputmode="numeric" min="1" step="1" value="${esc(calcB.buy)}" aria-label="Pagos por rodada (${uw})"><span class="small">ganha</span><input class="input num" style="width:70px" id="rbGet" type="text" inputmode="numeric" min="1" step="1" value="${esc(calcB.get)}" aria-label="Grátis por rodada (${uw})"><button class="btn sm" type="button" data-rule="5,1">5 + 1</button><button class="btn sm" type="button" data-rule="3,1">3 + 1</button></div>
        <div class="hint" id="rbRuleHint">Cada ${esc(calcB.buy || "?")} ${uw} pagos, ${esc(calcB.get || "?")} grátis: ${bonusN / mult} ${uw} (${bonusN} latas) grátis neste pedido. O cliente escolhe os sabores: ${chosen === bonusN ? "todos escolhidos." : chosen < bonusN ? `faltam ${(bonusN - chosen) / mult} ${uw} a escolher (não muda o preço).` : `você distribuiu ${(chosen - bonusN) / mult} ${uw} a mais que a regra.`}</div>` : ""}</div>
      <div class="field"><label class="f" for="rbCost">Meu custo por lata (interno, opcional)</label><input class="input" id="rbCost" type="text" inputmode="decimal" min="0" step="0.01" value="${esc(calcB.cost)}" placeholder="só você vê; não vai para a proposta"></div>
      <div class="field"><label class="f" for="rbRetail">Preço de varejo de referência por lata (R$)</label><input class="input" id="rbRetail" type="text" inputmode="decimal" min="0" step="0.01" value="${esc(calcB.retail)}"><div class="hint">Dado verificado: ${esc(n.pack.label)} de ${retailSize} latas a ${money(n.pack.consumerPrice)} no site da Bamba (${money(n.pack.consumerPrice / retailSize)} por lata). ${esc(n.pack.source)}.</div></div>
    </div>
    <div class="calc-out" id="rbOut" aria-live="polite">${!b.ok ? `<div class="${calcB.paid === "" && calcB.unit !== "" ? "muted small" : "notice bad"}" id="rbErr">${esc(b.error)}</div>` : `
      <div class="kv big"><span>Total a pagar</span><b class="num" id="rbTotal">${money(b.total)}</b></div>
      <div class="kv"><span>Pack: preço de tabela / efetivo</span><b class="num" id="rbPackEff">${money(b.unit * size)} / ${money(r2(b.eff * size))}</b></div>
      <div class="kv"><span>Packs pagos</span><b class="num" id="rbPacks">${Math.round(b.paid / size * 100) / 100}${b.bonus ? ` <span class="faint small">+ ${Math.round(b.bonus / size * 100) / 100} grátis</span>` : ""}</b></div>
      <div class="kv"><span>Latas recebidas</span><b class="num" id="rbUnits">${b.units}${b.bonus ? ` <span class="faint small">(${b.paid} pagas + ${b.bonus} grátis)</span>` : ""}</b></div>
      <div class="kv"><span>Preço efetivo por lata</span><b class="num" id="rbEff">${money(b.eff)}</b></div>
      ${b.bonus ? `<div class="kv"><span>Desconto da bonificação</span><b class="num" id="rbDisc">${pct(b.discount)}</b></div>` : ""}
      ${b.internal ? `<div class="kv"><span>Seu lucro bruto (interno)</span><b class="num ${b.internal.profit < 0 ? "bad-t" : ""}" id="rbIntProfit">${money(b.internal.profit)} <span class="faint small">(${pct(b.internal.margin)})</span></b></div>
        ${b.bonus ? `<div class="kv"><span>Sem bonificação seria</span><b class="num" id="rbIntNo">${money(b.internal.noBonusProfit)}</b></div>` : ""}` : ""}`}</div></div>
    ${cs && cs.ok ? scenHtml(cs, calcB, true) : ""}
    </div></section>`;
  const redraw = () => { const id = document.activeElement && document.activeElement.id; const pos = id && document.activeElement.selectionStart; renderBonus(box, prods, n); if (id) { const e = document.getElementById(id); if (e) { e.focus(); try { if (pos != null) e.setSelectionRange(pos, pos); } catch (er) { /* number inputs */ } } } };
  [["rbBuy", "buy"], ["rbGet", "get"], ["rbCost", "cost"], ["rbRetail", "retail"], ["rbVol", "vol"]].forEach(([id, k]) => { const e = document.getElementById(id) && $("#" + id, box); if (e) e.oninput = ev => { calcB[k] = ev.target.value; redraw(); }; });
  const gi = id => document.getElementById(id) && $("#" + id, box);
  const eU = gi("rbUnit"); if (eU) eU.oninput = ev => { calcB.unit = ev.target.value; calcB.pp = null; redraw(); };
  const eP = gi("rbPP"); if (eP) eP.oninput = ev => { calcB.pp = ev.target.value; const v = num(ev.target.value); calcB.unit = v > 0 ? String(Math.round(v / size * 10000) / 10000) : ""; redraw(); };
  const eS = gi("rbPS"); if (eS) eS.oninput = ev => { calcB.psize = ev.target.value; calcB.pp = null; redraw(); };
  $$("[data-rbm]", box).forEach(bt => bt.onclick = () => { calcB.mode = bt.dataset.rbm; calcB.fq = {}; calcB.ff = {}; redraw(); });
  const ro = document.getElementById("rbRuleOn") && $("#rbRuleOn", box); if (ro) ro.onchange = () => { calcB.ruleOn = ro.checked; redraw(); };
  $$("[data-rule]", box).forEach(bt => bt.onclick = () => { const [x, y] = bt.dataset.rule.split(","); calcB.buy = x; calcB.get = y; redraw(); });
  $$("[data-sm]", box).forEach(i => i.oninput = () => { calcB.scen[i.dataset.sm][i.dataset.k] = i.value; redraw(); });
  $$("[data-fq]", box).forEach(i => i.oninput = () => { calcB.fq[i.dataset.fq] = i.value; redraw(); });
  $$("[data-ff]", box).forEach(i => i.oninput = () => { calcB.ff[i.dataset.ff] = i.value; redraw(); });
}
/** Tabela "quanto o cliente ganha" (calculadora e proposta). editable = com campos de premissa. */
function scenHtml(cs, st, editable) {
  const rows = cs.rows;
  return `<div class="scen" style="margin-top:16px"><h4 style="margin:0 0 4px">Quanto o cliente ganha vendendo ao consumidor</h4>
    <div class="small muted" style="margin-bottom:8px">Custo do ponto por lata: <b>${money(cs.eff)}</b>${cs.eff < cs.list - 0.005 ? ` (tabela ${money(cs.list)} com bonificação)` : ""}. ${editable ? "Edite o markup e o volume de cada cenário." : ""}</div>
    ${editable ? `<div class="field" style="max-width:260px;margin-bottom:8px"><label class="f" for="rbVol">Latas vendidas por mês no cenário provável</label><input class="input" id="rbVol" type="text" inputmode="numeric" min="0" step="1" value="${esc(st.vol)}" placeholder="ex.: 96"></div>` : ""}
    <div class="tbl-wrap"><table class="tbl scen-tbl"><thead><tr><th>Cenário</th><th class="r">Markup s/ tabela</th><th class="r">Preço de venda</th><th class="r">Ganho por lata</th><th class="r">Ganho por ${esc("pack")} (${cs.pack})</th><th class="r">Margem</th><th class="r">Markup real</th><th class="r">Volume</th><th class="r">Ganho no mês</th></tr></thead><tbody>
    ${rows.map((r, i) => `<tr data-scen="${i}"><td>${esc(r.name)}</td>
      <td class="r">${editable ? `<input class="input num" style="width:70px" type="text" inputmode="decimal" min="0" step="5" id="sm${i}m" data-sm="${i}" data-k="markup" value="${esc(r.markup_in ?? r.markup)}" aria-label="Markup ${esc(r.name)}">%` : `<span class="num">${r.markup}%</span>`}</td>
      <td class="r num" data-f="price">${money(r.price)}</td><td class="r num" data-f="unit">${money(r.profit_unit)}</td><td class="r num" data-f="pack">${money(r.profit_pack)}</td><td class="r num">${pct(r.margin)}</td><td class="r num" data-f="mreal">${r.markup_real != null ? pct(r.markup_real) : "–"}</td>
      <td class="r">${editable ? `<input class="input num" style="width:70px" type="text" inputmode="decimal" min="0" step="10" id="sm${i}v" data-sm="${i}" data-k="volf" value="${esc(r.volf_in ?? r.volf)}" aria-label="Volume ${esc(r.name)} em % do provável">%` : `<span class="num">${r.volf}%</span>`} <span class="faint small">${r.units ? r.units + " un." : ""}</span></td>
      <td class="r num" data-f="month">${r.units ? money(r.profit_month) : "–"}</td></tr>`).join("")}
    </tbody></table></div>
    ${cs.ref ? `<div class="small" style="margin-top:8px"><b>Referência verificada:</b> no site da Bamba a lata sai a ${money(cs.ref.price)} para o consumidor; vendendo a esse preço o ponto ganha ${money(cs.ref.profit_unit)} por lata (${pct(cs.ref.margin)}). Bar e restaurante normalmente cobram acima do varejo.</div>` : ""}
    <div class="small muted" style="margin-top:6px">${esc(SCEN_NOTE)}</div></div>`;
}

// ---------------------------------------------------------------- proposta versionada
export function proposalsOf(a) { return Array.isArray((a.custom || {}).propostas) ? a.custom.propostas : []; }
/** Bonificação do pedido: grátis pela regra, pendentes de escolha de sabor, preço efetivo e desconto. */
function bonusInfo(p) {
  const r = p.bonus_rule; if (!r || !(r.total > 0)) return null;
  const paidU = p.items.reduce((t, it) => t + it.qty, 0), total = propTotal(p), chosen = p.items.reduce((t, it) => t + (it.bonus_qty || 0), 0), units = paidU + r.total;
  return { free: r.total, pending: Math.max(0, r.total - chosen), units, eff: r2(total / units), discount: r.total / units };
}
/** Quantidade para exibição: em packs quando a proposta foi feita em packs ("2 packs de 6 = 12 latas"). */
function qtyLabel(p, q) { const k = p.pack_size > 1 && p.sell_unit === "pack" ? p.pack_size : 0; return k && q % k === 0 ? `${q / k} ${q / k === 1 ? "pack" : "packs"} de ${k} (${q} latas)` : `${q} ${p.pack_size ? "latas" : "un."}`; }
function priceLabel(p, it) { return p.pack_size > 1 && p.sell_unit === "pack" ? `${money(r2(it.unit_price * p.pack_size))} por pack (${money(it.unit_price)} por lata)` : `${money(it.unit_price)} por unidade`; }
function propTotal(p) { return r2(p.items.reduce((t, it) => t + it.qty * it.unit_price, 0)); }
export function proposalText(a, p) {
  const prof = state.profile || {};
  const lines = [`Proposta para ${a.name} (versão ${p.v}, ${fmtDate(p.at)})`, ""];
  p.items.forEach(it => {
    lines.push(`- ${qtyLabel(p, it.qty)} × ${it.name}: ${priceLabel(p, it)} = ${money(r2(it.qty * it.unit_price))}`);
    if (it.bonus_qty > 0) lines.push(`  Bonificação: +${p.sell_unit === "pack" && p.pack_size > 1 && it.bonus_qty % p.pack_size === 0 ? it.bonus_qty / p.pack_size + " pack(s) (" + it.bonus_qty + " latas)" : it.bonus_qty + " grátis"} deste sabor`);
    if (it.resale_price) lines.push(`  Sugestão de revenda: ${money(it.resale_price)} (margem do ponto ${pct((it.resale_price - it.unit_price) / it.resale_price)})`);
  });
  lines.push("", `Total: ${money(propTotal(p))}`);
  const bt = bonusInfo(p);
  if (bt) lines.push(`Bonificação (compra ${p.bonus_rule.buy}, ganha ${p.bonus_rule.get}): ${bt.free} latas grátis${bt.pending > 0 ? ` (${bt.pending} a escolher o sabor pelo cliente)` : ""}. Você recebe ${bt.units} latas; preço efetivo ${money(bt.eff)} por lata (${pct(bt.discount)} de desconto).`);
  lines.push(`Válida até ${fmtDate(p.valid_until)}.`);
  if (p.terms) lines.push("", "Condições comerciais:", `- Pagamento: ${p.terms.payment}${p.terms.paymentDays > 0 ? " (vencimento " + p.terms.paymentDays + " dias após o pedido)" : ""}`, `- Entrega: ${p.terms.delivery}`, `- Pedido mínimo: ${p.terms.minCans} latas (${p.terms.minPacks} packs)`);
  if (p.client && p.client.rows) {
    lines.push("", `Quanto você pode ganhar vendendo ao consumidor (simulação; custo por lata ${money(p.client.eff)}):`);
    p.client.rows.forEach(r => lines.push(`- ${r.name}: vendendo a ${money(r.price)}, ganho de ${money(r.profit_unit)} por lata (${pct(r.margin)}), ${money(r.profit_pack)} por pack de ${p.client.pack}${r.units ? `, ${money(r.profit_month)} em ${r.units} latas por mês` : ""}`));
    if (p.client.ref) lines.push(`Referência: a lata é vendida ao consumidor a ${money(p.client.ref.price)} no site da Bamba.`);
    lines.push("Preço de venda e volume são premissas de simulação, não promessa de lucro.");
  }
  if (p.notes) lines.push("", p.notes);
  if (prof.name) lines.push("", prof.name + (prof.company ? " · " + prof.company : ""));
  return lines.join("\n");
}
function proposalHtml(a, p) {
  const prof = state.profile || {};
  return `<div class="prop-doc"><div class="prop-h"><div><div class="prop-t">Proposta comercial</div><div class="muted">${esc(a.name)}${a.contact_name ? " · " + esc(a.contact_name) : ""}</div></div><div class="r small muted">Versão ${p.v}<br>${esc(fmtDate(p.at))}</div></div>
    ${(() => { const bo = !!bonusInfo(p); return `<table class="tbl"><thead><tr><th>Item</th><th class="r">Qtd.</th>${bo ? '<th class="r">Bonificação</th>' : ""}<th class="r">${p.pack_size > 1 && p.sell_unit === "pack" ? "Preço por pack" : "Preço un."}</th><th class="r">Total</th><th class="r">Revenda sugerida</th><th class="r">Margem do ponto</th></tr></thead><tbody>
    ${p.items.map(it => `<tr><td>${esc(it.name)}</td><td class="r num">${esc(qtyLabel(p, it.qty))}</td>${bo ? `<td class="r num">${it.bonus_qty > 0 ? "+" + it.bonus_qty + " grátis" : "–"}</td>` : ""}<td class="r num">${p.pack_size > 1 && p.sell_unit === "pack" ? money(r2(it.unit_price * p.pack_size)) + `<div class="faint small">${money(it.unit_price)} por lata</div>` : money(it.unit_price)}</td><td class="r num">${money(r2(it.qty * it.unit_price))}</td><td class="r num">${it.resale_price ? money(it.resale_price) : "–"}</td><td class="r num">${it.resale_price ? pct((it.resale_price - it.unit_price) / it.resale_price) : "–"}</td></tr>`).join("")}
    </tbody><tfoot><tr><td colspan="${bo ? 4 : 3}"><b>Total</b></td><td class="r num"><b>${money(propTotal(p))}</b></td><td colspan="2"></td></tr></tfoot></table>`; })()}
    ${(() => { const bt = bonusInfo(p); return bt ? `<p class="small" id="propBonus"><b>Bonificação</b> (compra ${p.bonus_rule.buy}, ganha ${p.bonus_rule.get}): ${bt.free} latas grátis${bt.pending > 0 ? `, sabor a escolher pelo cliente: ${bt.pending}` : ""}. Você recebe ${bt.units} latas; preço efetivo <b>${money(bt.eff)}</b> por lata (${pct(bt.discount)} de desconto).</p>` : ""; })()}
    ${p.client && p.client.rows ? scenHtml({ rows: p.client.rows, ref: p.client.ref, pack: p.client.pack, eff: p.client.eff, list: p.client.list }, null, false) : ""}
    <p class="small">Válida até <b>${esc(fmtDate(p.valid_until))}</b>.${p.notes ? `<br>${esc(p.notes)}` : ""}</p>${p.terms ? `<p class="small" id="propTerms"><b>Condições comerciais:</b> pagamento ${esc(p.terms.payment)}${p.terms.paymentDays > 0 ? ` (vencimento ${p.terms.paymentDays} dias após o pedido)` : ""}; entrega ${esc(p.terms.delivery)}; pedido mínimo ${p.terms.minCans} latas (${p.terms.minPacks} packs).</p>` : ""}
    ${prof.name ? `<p class="small muted">${esc(prof.name)}${prof.company ? " · " + esc(prof.company) : ""}</p>` : ""}</div>`;
}
function printProposal(a, p) { printHtml(proposalHtml(a, p)); }
/** Imprime (ou salva em PDF) um bloco de HTML pelo diálogo do navegador, escondendo o resto do app. */
export function printHtml(html) {
  let d = document.getElementById("printDoc");
  if (!d) { d = document.createElement("div"); d.id = "printDoc"; document.body.appendChild(d); }
  d.innerHTML = html;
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
      <div class="tbl-wrap"><table class="tbl" id="ppRows"><thead><tr><th>Item</th><th class="r">Qtd.${n.pack ? ` (${uw2()})` : ""}</th><th class="r">Preço por lata (R$)</th>${n.pack ? '<th class="r">Preço do pack</th>' : ""}${n.pack && calc2.bon ? '<th class="r">Grátis (un.)</th>' : ""}<th class="r">Revenda sugerida</th><th></th></tr></thead><tbody>
      ${rows.map((r, i) => { const res = r.unit_price > 0 && calc2.mk !== "" ? calcResale(r.unit_price, "markup", calc2.mk) : null; return `<tr><td>${esc(r.name)}</td>
        <td class="r"><input class="input num" style="width:80px" type="text" inputmode="numeric" min="1" step="1" data-q="${i}" value="${r.qty}" aria-label="Quantidade de ${esc(r.name)}"></td>
        <td class="r"><input class="input num" style="width:110px" type="text" inputmode="decimal" min="0" step="0.01" data-u="${i}" value="${r.unit_price || ""}" placeholder="${r.pending ? "pendente" : ""}" aria-label="Preço unitário de ${esc(r.name)}"></td>
        ${n.pack ? `<td class="r num">${r.unit_price > 0 ? money(r2(r.unit_price * sz())) : "–"}</td>` : ""}
        ${n.pack && calc2.bon ? `<td class="r"><input class="input num" style="width:70px" type="text" inputmode="numeric" min="0" step="1" data-b="${i}" value="${r.bonus || ""}" placeholder="0" aria-label="Grátis de ${esc(r.name)}"></td>` : ""}
        <td class="r num">${res && res.ok ? money(res.price) + ` <span class="faint small">(${pct(res.margin)})</span>` : "–"}</td><td class="r"><button class="icon-btn" data-rm="${i}" aria-label="Remover">${ic("x")}</button></td></tr>`; }).join("") || `<tr><td colspan="${n.pack ? 7 : 5}" class="muted small">Adicione itens abaixo.</td></tr>`}
      </tbody></table></div>
      <div class="row"><select class="input" id="ppAdd" aria-label="Adicionar item"><option value="">Adicionar item do catálogo</option>${prods.map(p => `<option value="${p.id}">${esc(p.name)}${p.price == null || p.price === "" ? " (preço pendente)" : ""}</option>`).join("")}</select></div>
      ${rows.some(r => r.pending) ? `<div class="notice">Preço pendente no catálogo${n.id === "bamba" ? ": a Bamba ainda não enviou a tabela ao ponto" : ""}. Digite o preço combinado; ele fica só nesta proposta.</div>` : ""}
      <div class="grid g3"><div class="field"><label class="f" for="ppMk">Markup sugerido ao ponto (%)</label><input class="input" id="ppMk" type="text" inputmode="numeric" min="0" step="1" value="${esc(calc2.mk)}" placeholder="opcional"></div>
        <div class="field"><label class="f" for="ppVal">Validade (dias)</label><input class="input" id="ppVal" type="text" inputmode="numeric" min="1" step="1" value="${calc2.days}"></div>
        <div class="field"><label class="f">Total</label><div class="input static num" id="ppTot">${money(r2(rows.reduce((t, r) => t + (r.qty || 0) * mu() * (r.unit_price || 0), 0)))}</div></div></div>
      ${n.pack ? `<div class="row" style="gap:12px;flex-wrap:wrap;align-items:flex-end"><div class="field"><span class="f">Vender em</span><div class="seg" role="radiogroup" aria-label="Unidade de venda">${[["pack", "Packs"], ["lata", "Latas"]].map(([k, l]) => `<button role="radio" aria-checked="${calc2.mode === k}" class="${calc2.mode === k ? "on" : ""}" id="ppMode_${k}" data-ppm="${k}" type="button">${l}</button>`).join("")}</div></div><div class="field"><label class="f" for="ppPS">Latas por pack</label><input class="input num" style="width:90px" id="ppPS" type="text" inputmode="numeric" value="${esc(calc2.psize)}"></div></div>` : ""}
      ${n.pack ? `<div class="stack" style="border:1px dashed var(--line);border-radius:10px;padding:10px"><label class="check"><input type="checkbox" id="ppBon" ${calc2.bon ? "checked" : ""}> Aplicar bonificação nesta proposta <span class="faint small">(desligada por padrão)</span></label>
        ${calc2.bon ? `<div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><span class="small">Compra</span><input class="input num" style="width:70px" id="ppBuy" type="text" inputmode="numeric" min="1" step="1" value="${esc(calc2.buy)}" aria-label="Latas pagas por rodada"><span class="small">ganha</span><input class="input num" style="width:70px" id="ppGet" type="text" inputmode="numeric" min="1" step="1" value="${esc(calc2.get)}" aria-label="Latas grátis por rodada"><button class="btn sm" type="button" data-prule="5,1">5 + 1</button><button class="btn sm" type="button" data-prule="3,1">3 + 1</button></div>
        <div class="small muted" id="ppRuleHint">${(() => { const t = bonusTot() / mu(), c = rows.reduce((x, r) => x + bonusOf(r), 0); return `${t} ${uw2()} grátis pela regra. O cliente escolhe o sabor: ${c === t ? "todos escolhidos." : c < t ? "faltam " + (t - c) + " " + uw2() + " a escolher (o preço efetivo não muda)." : "você distribuiu " + (c - t) + " a mais que a regra."}`; })()} Sem a regra ligada, vale o preço normal.</div>` : ""}</div>` : ""}
      ${n.pack ? `<div class="stack" style="border:1px dashed var(--line);border-radius:10px;padding:10px"><label class="check"><input type="checkbox" id="ppCli" ${calc2.cli ? "checked" : ""}> Mostrar quanto o cliente ganha vendendo ao consumidor (simulação)</label>
        ${calc2.cli ? `<div class="grid g2"><div class="field"><label class="f" for="ppCVol">Latas vendidas por mês (cenário provável)</label><input class="input" id="ppCVol" type="text" inputmode="numeric" min="0" step="1" value="${esc(calc2.vol)}" placeholder="ex.: ${n.pack.size * 16}"></div>
          <div class="field"><span class="f">Markups dos cenários (%): conservador, provável, otimista</span><div class="row" style="gap:6px">${calc2.scen.map((x, i) => `<input class="input num" style="width:70px" type="text" inputmode="decimal" min="0" step="5" data-cmk="${i}" value="${x.markup}" aria-label="Markup ${esc(x.name)}">`).join("")}</div></div></div>
          <div class="small muted">Vai para a proposta: preço de venda sugerido, ganho por lata, por pack e por mês. Premissas editáveis; nada aqui é promessa de lucro. O custo interno da Bamba nunca aparece.</div>` : ""}</div>` : ""}
      ${n.terms && rows.length && rows.reduce((t, r) => t + r.qty * mu(), 0) < n.terms.minCans ? `<div class="notice warn" id="ppMinWarn">Abaixo do pedido mínimo da tabela on trade (${n.terms.minCans} latas, ${n.terms.minPacks} packs). Pode salvar, mas confirme a exceção com a Bamba.</div>` : ""}
      ${n.terms ? payFieldsHtml("ppPay", calc2.pay, n) : ""}
      <div class="field"><label class="f" for="ppNotes">Condições e observações (aparecem na proposta)</label><textarea class="input" id="ppNotes" placeholder="Pagamento, entrega, pedido mínimo (só o que foi combinado)">${esc(calc2.notes)}</textarea></div>
      <div class="row"><div class="grow small muted">A proposta mostra preço, total e revenda sugerida. Custo e margem internos não aparecem.</div><button class="btn pri" id="ppSave">Salvar versão ${proposalsOf(a).length + 1}</button></div></div>`;
  };
  const sz = () => Math.max(1, Math.round(num(calc2.psize)) || (n.pack ? n.pack.size : 1));
  const mu = () => n.pack && calc2.mode === "pack" ? sz() : 1, uw2 = () => n.pack && calc2.mode === "pack" ? "packs" : "latas";
  const bonusOf = r => calc2.bon ? Math.max(0, Math.round(num(r.bonus) || 0)) : 0;
  const bonusTot = () => calc2.bon ? ruleFree(rows.reduce((t, r) => t + (r.qty || 0), 0), calc2.buy, calc2.get) * mu() : 0;
  const tn = n.terms ? `Pedido mínimo ${n.terms.minCans} latas (${n.terms.minPacks} packs); entrega ${n.terms.delivery}.` : "";
  const calc2 = { mode: "pack", psize: String(n.pack ? n.pack.size : 1), bon: false, buy: "5", get: "1", mk: "", days: 7, notes: tn, pay: defaultPay(n), cli: false, vol: "", scen: JSON.parse(JSON.stringify(DEFAULT_SCEN)) };
  const bindForm = () => {
    const add = $("#ppAdd", body); if (!add) return;
    add.onchange = () => { const p = products.find(x => x.id === add.value); if (!p) return; if (rows.some(r => r.product_id === p.id)) return toast("Item já está na proposta."); rows.push({ product_id: p.id, name: p.name, qty: 1, unit_price: p.price == null || p.price === "" ? 0 : Number(p.price), pending: p.price == null || p.price === "" }); draw(); };
    $$("[data-q]", body).forEach(i => i.onchange = () => { rows[i.dataset.q].qty = Math.max(0, Math.round(num(i.value) || 0)); draw(); });
    $$("[data-u]", body).forEach(i => i.onchange = () => { rows[i.dataset.u].unit_price = Math.max(0, r2(num(i.value) || 0)); draw(); });
    $$("[data-ppm]", body).forEach(b => b.onclick = () => { calc2.mode = b.dataset.ppm; rows.forEach(r => { r.bonus = 0; }); draw(); });
    const ps = $("#ppPS", body); if (ps) ps.onchange = () => { calc2.psize = ps.value; draw(); };
    const pb = $("#ppBon", body); if (pb) pb.onchange = () => { calc2.bon = pb.checked; draw(); };
    const pbb = $("#ppBuy", body); if (pbb) pbb.onchange = () => { calc2.buy = pbb.value; draw(); };
    const pbg = $("#ppGet", body); if (pbg) pbg.onchange = () => { calc2.get = pbg.value; draw(); };
    $$("[data-b]", body).forEach(i => i.onchange = () => { rows[i.dataset.b].bonus = Math.max(0, Math.round(num(i.value) || 0)); draw(); });
    $$("[data-prule]", body).forEach(b => b.onclick = () => { const [x, y] = b.dataset.prule.split(","); calc2.buy = x; calc2.get = y; draw(); });
    const cli = $("#ppCli", body); if (cli) cli.onchange = () => { calc2.cli = cli.checked; draw(); };
    const cv = $("#ppCVol", body); if (cv) cv.onchange = () => { calc2.vol = cv.value; draw(); };
    $$("[data-cmk]", body).forEach(i => i.onchange = () => { calc2.scen[i.dataset.cmk].markup = Math.max(0, num(i.value) || 0); draw(); });
    $$("[data-rm]", body).forEach(b => b.onclick = () => { rows.splice(Number(b.dataset.rm), 1); draw(); });
    $("#ppMk", body).onchange = e => { calc2.mk = e.target.value; draw(); };
    $("#ppVal", body).onchange = e => { calc2.days = Math.max(1, Math.round(num(e.target.value) || 7)); };
    if (n.terms) bindPayFields(body, "ppPay", n, () => { calc2.pay = readPay(body, "ppPay"); });
    $("#ppNotes", body).oninput = e => { calc2.notes = e.target.value; };
    $("#ppSave", body).onclick = () => {
      if (!rows.length) return toast("Adicione ao menos um item.");
      const bad = rows.find(r => !(r.qty > 0) || !(r.unit_price > 0));
      if (bad) return toast(`Informe quantidade e preço de "${bad.name}".`);
      const list = proposalsOf(a);
      const v = list.reduce((x, p) => Math.max(x, p.v), 0) + 1;
      const mk = calc2.mk === "" ? null : num(calc2.mk);
      const p = { v, at: nowIso(), valid_until: todayIso(calc2.days), notes: calc2.notes.trim().slice(0, 600), markup: mk,
        items: rows.map(r => { const res = mk != null ? calcResale(r.unit_price, "markup", mk) : null; return Object.assign({ product_id: r.product_id, name: r.name, qty: r.qty * mu(), unit_price: r.unit_price, resale_price: res && res.ok ? res.price : null }, bonusOf(r) > 0 ? { bonus_qty: bonusOf(r) * mu() } : {}); }) };
      if (n.terms) p.terms = { payment: payLabel(calc2.pay.forma, calc2.pay.dias), forma: calc2.pay.forma, tabela: n.terms.payment, delivery: n.terms.delivery, minCans: n.terms.minCans, minPacks: n.terms.minPacks, paymentDays: calc2.pay.dias, source: n.terms.source }
      if (n.pack) { p.pack_size = sz(); p.sell_unit = calc2.mode === "pack" ? "pack" : "lata"; }
      if (n.pack && calc2.bon && num(calc2.buy) > 0 && num(calc2.get) > 0) p.bonus_rule = { buy: Math.floor(num(calc2.buy)), get: Math.floor(num(calc2.get)), total: bonusTot() };
      if (n.pack && calc2.cli) {
        const paidU = rows.reduce((t, r) => t + r.qty * mu(), 0), allU = paidU + bonusTot(), paid = rows.reduce((t, r) => t + r.qty * mu() * r.unit_price, 0);
        const cs = clientScenarios({ list: paid / paidU, eff: paid / allU, vol: calc2.vol, pack: n.pack.size, retail: n.pack.consumerPrice ? n.pack.consumerPrice / n.pack.size : null, scen: calc2.scen });
        if (cs.ok) p.client = { list: r2(cs.list), eff: cs.eff, pack: cs.pack, vol: num(calc2.vol) > 0 ? num(calc2.vol) : null, rows: cs.rows, ref: cs.ref, ref_source: "preço de varejo público no site da Bamba", premissas: "markup e volume dos cenários" };
      }
      upsertAccount({ id: a.id, custom: Object.assign({}, a.custom || {}, { propostas: [...list, p].slice(-20) }) });
      addActivity({ account_id: a.id, niche: a.niche, kind: "note", title: `Proposta versão ${v} salva`, notes: `Total ${money(propTotal(p))}, válida até ${fmtDate(p.valid_until)}`, done_at: nowIso() });
      toast(`Versão ${v} salva.`); view = v; rows = []; calc2.notes = tn; calc2.pay = defaultPay(n); draw(); ctx.render();
    };
  };
  draw();
}
function logSent(a, p, how) {
  addActivity({ account_id: a.id, niche: a.niche, kind: "note", title: `Proposta versão ${p.v}: ${how}`, done_at: nowIso() });
}
