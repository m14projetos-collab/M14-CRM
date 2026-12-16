// M14 CRM — Margem, efeito do desconto e DRE simples (aba dentro do Financeiro; só quem tem acesso ao Financeiro chega aqui).
// Receita/despesa vêm dos lançamentos pagos do Financeiro. Para nichos de rota (Bamba), o livro de Vendas e bonificação
// dá latas, valor e desconto sobre a tabela; o CUSTO POR LATA é um campo a preencher (a Bamba ainda não informou): sem ele,
// margem e custo ficam em branco. Nada é inventado. Comparativos: mês × mês anterior × mesmo mês do ano anterior; ano × ano.
import { items, itemById } from "./store.js";
import { esc } from "./ui.js";
import { brl, num } from "./ops-ui.js";
import { loadLedger } from "./vendas.js";
import { parseNum } from "./revenda.js";

export const CFG_KEY = "m14_fin_cfg_";
export function marginCfg(nid) { try { return Object.assign({ custoLata: "" }, JSON.parse(localStorage.getItem(CFG_KEY + nid) || "{}")); } catch (e) { return { custoLata: "" }; } }
export function saveMarginCfg(nid, c) { try { localStorage.setItem(CFG_KEY + nid, JSON.stringify(c)); } catch (e) { /* ignore */ } }
export const custoLata = nid => { const v = marginCfg(nid).custoLata; const x = parseNum(String(v)); return v !== "" && Number.isFinite(x) && x > 0 ? x : null; };

const shift = (ym, d) => { const [y, m] = ym.split("-").map(Number); const x = new Date(y, m - 1 + d, 1); return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0"); };
const catName = id => { const c = id && itemById("finCategories", id); return c ? c.name : ""; };

/** Vendas do livro dentro de um período (prefixo "AAAA-MM" ou "AAAA"). Entradas sem data (período do Omie) ficam de fora. */
export function ledgerStats(n, prefix, custo) {
  const l = loadLedger(n.id).filter(e => e.date && String(e.date).startsWith(prefix));
  const vend = l.filter(e => e.kind === "venda"), bon = l.filter(e => e.kind === "bonificacao");
  const latas = vend.reduce((t, e) => t + num(e.latas), 0), bonLatas = bon.reduce((t, e) => t + num(e.latas), 0);
  const comValor = vend.filter(e => e.valor !== null && e.valor !== undefined && e.valor !== "");
  const lv = comValor.reduce((t, e) => t + num(e.latas), 0), receita = comValor.reduce((t, e) => t + num(e.valor), 0);
  const tab = n.terms && n.terms.unitNF ? lv * n.terms.unitNF : null;
  const desconto = tab !== null ? Math.max(0, tab - receita) : null;
  const cmv = custo ? latas * custo : null, custoBon = custo ? bonLatas * custo : null;
  return { latas, bonLatas, receita, tab, desconto, descPct: tab ? (desconto / tab) * 100 : null, cmv, custoBon,
    margem: custo ? receita - (custo * lv) - custoBon : null, estimado: comValor.some(e => /estimado/i.test(e.valor_fonte || "")) };
}

/** DRE simples de um período (prefixo). Regime de caixa: lançamentos pagos na data de pagamento. */
export function dre(n, prefix, custo) {
  const all = items("finEntries").filter(e => e.status === "pago" && String(e.paid_at || "").startsWith(prefix));
  const sum = l => l.reduce((t, e) => t + num(e.amount), 0);
  const rec = sum(all.filter(e => e.kind === "receita"));
  const desp = all.filter(e => e.kind === "despesa");
  const imp = sum(desp.filter(e => /imposto|tribut/i.test(catName(e.category_id))));
  const cst = sum(desp.filter(e => /material|insumo|mercadoria|custo/i.test(catName(e.category_id))));
  const op = sum(desp) - imp - cst;
  const ls = n.route ? ledgerStats(n, prefix, custo) : null;
  const cmvEst = ls && ls.cmv !== null ? ls.cmv + ls.custoBon : 0;
  const liq = rec - imp, bruto = liq - cst - cmvEst, res = bruto - op;
  return { rec, imp, liq, cst, cmvEst, bruto, op, res, mb: liq ? (bruto / liq) * 100 : null, ml: liq ? (res / liq) * 100 : null, vazio: !all.length && !cmvEst };
}
const var_ = (a, b) => (b === null || b === undefined || !b) ? "–" : ((a - b) / Math.abs(b) * 100 >= 0 ? "+" : "") + (((a - b) / Math.abs(b)) * 100).toFixed(1).replace(".", ",") + "%";
const pct = v => v === null || v === undefined ? "–" : v.toFixed(1).replace(".", ",") + "%";

export function margemHtml(n, ym) {
  const custo = custoLata(n.id), y = ym.slice(0, 4), yp = String(Number(y) - 1);
  const cols = [["Mês", ym], ["Mês anterior", shift(ym, -1)], ["Mesmo mês, ano anterior", shift(ym, -12)]];
  const ycols = [["Ano " + y, y], ["Ano " + yp, yp]];
  const D = p => dre(n, p, custo);
  const rows = [["Receita bruta", "rec"], ["(−) Impostos", "imp"], ["Receita líquida", "liq", 1], ["(−) Custos (materiais e insumos)", "cst"], ["(−) Custo estimado da mercadoria (latas × custo)", "cmvEst"], ["Lucro bruto", "bruto", 1], ["(−) Despesas operacionais", "op"], ["Resultado", "res", 1]];
  const tbl = (id, cs) => { const d = cs.map(c => D(c[1]));
    return `<div class="tbl-wrap"><table class="tbl" id="${id}"><thead><tr><th></th>${cs.map(c => `<th class="r">${esc(c[0])}</th>`).join("")}<th class="r">Variação vs. ${esc(cs[1][0].toLowerCase())}</th></tr></thead><tbody>
      ${rows.filter(r => r[1] !== "cmvEst" || d.some(x => x.cmvEst)).map(r => `<tr${r[2] ? ' style="font-weight:700"' : ""} data-r="${r[1]}"><td>${esc(r[0])}</td>${d.map(x => `<td class="r num">${brl(x[r[1]])}</td>`).join("")}<td class="r">${var_(d[0][r[1]], d[1][r[1]])}</td></tr>`).join("")}
      <tr data-r="ml"><td>Margem líquida</td>${d.map(x => `<td class="r">${pct(x.ml)}</td>`).join("")}<td></td></tr></tbody></table></div>`; };
  let comercial = "";
  if (n.route) {
    const S = cols.map(c => ledgerStats(n, c[1], custo)), semData = loadLedger(n.id).filter(e => !e.date).length;
    comercial = `<section class="panel" style="margin-top:12px" id="mgComercial"><div class="panel-h"><h3>Margem e efeito do desconto (vendas e bonificação)</h3></div><div class="panel-b">
      <div class="grid-2"><label class="fld"><span>Custo por lata para você (R$) — preencha com o valor que a Bamba cobra</span><input class="input" id="mgCusto" value="${esc(marginCfg(n.id).custoLata)}" placeholder="ainda não informado"></label>
        <div class="small muted" style="align-self:end">Sem o custo, margem e custo ficam em branco. Esse valor nunca aparece em proposta, catálogo ou PDF do cliente.</div></div>
      <div class="tbl-wrap" style="margin-top:8px"><table class="tbl" id="mgTbl"><thead><tr><th></th>${cols.map(c => `<th class="r">${esc(c[0])}</th>`).join("")}</tr></thead><tbody>
        <tr data-m="latas"><td>Latas vendidas</td>${S.map(s => `<td class="r num">${s.latas}</td>`).join("")}</tr>
        <tr data-m="receita"><td>Receita das vendas${S.some(s => s.estimado) ? " (parte estimada)" : ""}</td>${S.map(s => `<td class="r num">${brl(s.receita)}</td>`).join("")}</tr>
        <tr data-m="tab"><td>Valor a preço de tabela (R$ ${n.terms ? String(n.terms.unitNF).replace(".", ",") : "–"} por lata)</td>${S.map(s => `<td class="r num">${s.tab === null ? "–" : brl(s.tab)}</td>`).join("")}</tr>
        <tr data-m="desc"><td>Desconto dado (tabela − praticado)</td>${S.map(s => `<td class="r num">${s.desconto === null ? "–" : brl(s.desconto) + " (" + pct(s.descPct) + ")"}</td>`).join("")}</tr>
        <tr data-m="bon"><td>Latas bonificadas</td>${S.map(s => `<td class="r num">${s.bonLatas}</td>`).join("")}</tr>
        <tr data-m="custobon"><td>Custo da bonificação</td>${S.map(s => `<td class="r num">${s.custoBon === null ? "–" : brl(s.custoBon)}</td>`).join("")}</tr>
        <tr data-m="margem" style="font-weight:700"><td>Margem de lucro (receita − custo das latas − bonificação)</td>${S.map(s => `<td class="r num">${s.margem === null ? "–" : brl(s.margem)}</td>`).join("")}</tr>
        <tr data-m="margempct"><td>Margem sobre a receita</td>${S.map(s => `<td class="r">${s.margem === null || !s.receita ? "–" : pct((s.margem / s.receita) * 100)}</td>`).join("")}</tr>
      </tbody></table></div>
      <div class="small faint" style="margin-top:6px">Só entram vendas com data. ${semData ? semData + " lançamento(s) do Omie têm apenas o período (sem dia) e ficam de fora dos comparativos mensais; veja o total deles em Vendas e bonificação." : ""}</div></div></section>`;
  }
  return `${comercial}
    <section class="panel" style="margin-top:12px"><div class="panel-h"><h3>DRE simples — mês a mês</h3></div><div class="panel-b">${tbl("mgDreMes", cols)}
      <div class="small faint" style="margin-top:6px">Regime de caixa: só lançamentos pagos, na data do pagamento. Impostos e custos vêm da categoria do lançamento (nomes com "imposto", "material", "insumo" ou "mercadoria"). Se você também lança a compra da mercadoria como "Materiais e insumos", não use o custo estimado por lata ao mesmo tempo, para não contar duas vezes.</div></div></section>
    <section class="panel" style="margin-top:12px"><div class="panel-h"><h3>DRE simples — ano a ano</h3></div><div class="panel-b">${tbl("mgDreAno", ycols)}</div></section>`;
}
