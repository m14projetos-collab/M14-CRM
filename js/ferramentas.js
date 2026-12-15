// M14 CRM — Ferramentas por nicho (tela "Ferramentas"): CMV (Restaurantes) e simulador de honorários (Advocacia).
// Tudo calculado no aparelho, sem números prontos: o usuário informa custos, preços e percentuais.
// Fichas de CMV ficam em localStorage m14_cmv_fichas; simulação de honorários pode ser salva na conta (custom.honorarios_sim).
import { niche, nicheAccounts, accountById, upsertAccount, addActivity, nowIso, todayIso, uid } from "./store.js";
import { esc, $, $$, toast, ic, download, csvCell } from "./ui.js";
import { brl, num } from "./ops-ui.js";

const CMV_KEY = "m14_cmv_fichas";
const r2 = v => Math.round(v * 100) / 100;

// ---------------------------------------------------------------- CMV
/** CMV de um prato: custo dos ingredientes ÷ preço de venda. Meta opcional dá o preço sugerido. */
export function calcCMV(ingredientes, preco, metaPct) {
  const custo = r2((ingredientes || []).reduce((s, x) => s + num(x.qtd) * num(x.custo), 0));
  const p = num(preco), meta = num(metaPct);
  if ((ingredientes || []).some(x => num(x.qtd) < 0 || num(x.custo) < 0)) return { ok: false, error: "Quantidade e custo não podem ser negativos.", custo };
  if (!(p > 0)) return { ok: false, error: "Informe o preço de venda (maior que zero).", custo };
  const cmv = r2(custo / p * 100);
  const out = { ok: true, custo, preco: p, cmv, margem: r2(p - custo), margemPct: r2(100 - cmv) };
  if (metaPct !== "" && metaPct != null) {
    if (!(meta > 0 && meta < 100)) return Object.assign(out, { ok: false, error: "A meta de CMV precisa estar entre 0% e 100%." });
    out.meta = meta; out.precoMeta = r2(custo / (meta / 100)); out.acimaMeta = cmv > meta;
  }
  return out;
}
function fichas() { try { const all = JSON.parse(localStorage.getItem(CMV_KEY) || "{}") || {}; return all[niche().id] || []; } catch (e) { return []; } }
function setFichas(list) { let all = {}; try { all = JSON.parse(localStorage.getItem(CMV_KEY) || "{}") || {}; } catch (e) { all = {}; } all[niche().id] = list; localStorage.setItem(CMV_KEY, JSON.stringify(all)); }

let cur = null;   // ficha em edição
function blank() { return { id: uid(), nome: "", preco: "", meta: "", ingredientes: [{ nome: "", qtd: 1, un: "un", custo: "" }] }; }

function renderCMV(box, ctx) {
  if (!cur) cur = blank();
  const list = fichas();
  const ingRow = (x, i) => `<tr data-i="${i}"><td><input class="input sm" data-k="nome" value="${esc(x.nome)}" placeholder="Ingrediente"></td>
    <td><input class="input sm" data-k="qtd" type="number" min="0" step="0.001" value="${esc(x.qtd)}" style="width:80px"></td>
    <td><select class="input sm" data-k="un">${["un", "kg", "g", "L", "ml", "porção"].map(u => `<option ${x.un === u ? "selected" : ""}>${u}</option>`).join("")}</select></td>
    <td><input class="input sm" data-k="custo" type="number" min="0" step="0.01" value="${esc(x.custo)}" style="width:100px" placeholder="por unidade"></td>
    <td class="num" data-sub>${brl(num(x.qtd) * num(x.custo))}</td><td><button class="icon-btn" data-rmi="${i}" aria-label="Remover ingrediente">${ic("x")}</button></td></tr>`;
  box.innerHTML = `<div class="split">
    <section class="panel"><div class="panel-h"><h3>Ficha técnica</h3><button class="btn sm ghost" id="cmNovo">${ic("plus")}Nova ficha</button></div><div class="panel-b stack">
      <div class="grid g3"><div class="field" style="grid-column:span 2"><label class="f" for="cmNome">Prato</label><input class="input" id="cmNome" value="${esc(cur.nome)}" placeholder="Ex.: Parmegiana individual"></div>
        <div class="field"><label class="f" for="cmPreco">Preço de venda (R$)</label><input class="input" id="cmPreco" type="number" min="0" step="0.01" value="${esc(cur.preco)}"></div></div>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>Ingrediente</th><th>Qtd usada</th><th>Un.</th><th>Custo por un. (R$)</th><th>Custo</th><th></th></tr></thead><tbody id="cmIng">${cur.ingredientes.map(ingRow).join("")}</tbody></table></div>
      <div class="row" style="gap:8px"><button class="btn sm" id="cmAdd">${ic("plus")}Ingrediente</button>
        <div class="field" style="margin-left:auto;max-width:200px"><label class="f" for="cmMeta">Meta de CMV (%) · opcional</label><input class="input" id="cmMeta" type="number" min="0" max="99" step="0.1" value="${esc(cur.meta)}" placeholder="defina a sua"></div></div>
      <div class="cmv-out" id="cmOut"></div>
      <div class="row" style="gap:8px"><button class="btn pri" id="cmSalvar">Salvar ficha</button><span class="hint">Custo por unidade = o que você paga por kg, litro ou unidade. Não usamos preço de mercado.</span></div>
    </div></section>
    <section class="panel"><div class="panel-h"><h3>Fichas salvas</h3><span class="meta">${list.length}</span>${list.length ? `<button class="btn sm" id="cmCsv">${ic("download")}CSV</button>` : ""}</div>
      <div class="panel-b flush">${list.length ? list.map(f => { const c = calcCMV(f.ingredientes, f.preco, f.meta); return `<div class="li"><div class="grow" style="min-width:0"><a href="#" class="t" data-ficha="${f.id}">${esc(f.nome || "Sem nome")}</a>
        <div class="s"><span>preço ${brl(f.preco)}</span><span>custo ${brl(c.custo)}</span>${c.ok ? `<span class="${c.acimaMeta ? "bad-t" : ""}">CMV ${c.cmv.toLocaleString("pt-BR")}%</span>` : ""}</div></div><button class="icon-btn" data-rmficha="${f.id}" aria-label="Excluir ficha">${ic("trash")}</button></div>`; }).join("") : `<div class="empty">Nenhuma ficha ainda.</div>`}</div></section></div>`;
  const read = () => { cur.nome = $("#cmNome", box).value.trim(); cur.preco = $("#cmPreco", box).value; cur.meta = $("#cmMeta", box).value;
    cur.ingredientes = $$("#cmIng tr", box).map(tr => ({ nome: $('[data-k="nome"]', tr).value.trim(), qtd: $('[data-k="qtd"]', tr).value, un: $('[data-k="un"]', tr).value, custo: $('[data-k="custo"]', tr).value })); };
  const calc = () => { read(); $$("#cmIng tr", box).forEach((tr, i) => { $("[data-sub]", tr).textContent = brl(num(cur.ingredientes[i].qtd) * num(cur.ingredientes[i].custo)); });
    const c = calcCMV(cur.ingredientes, cur.preco, cur.meta);
    $("#cmOut", box).innerHTML = c.ok ? `<div class="metrics compact"><div class="metric"><div class="l">Custo do prato</div><div class="v" id="cmCusto">${brl(c.custo)}</div></div>
        <div class="metric"><div class="l">CMV</div><div class="v ${c.acimaMeta ? "bad-t" : ""}" id="cmCmv">${c.cmv.toLocaleString("pt-BR")}%</div><div class="s">custo ÷ preço</div></div>
        <div class="metric"><div class="l">Margem de contribuição</div><div class="v" id="cmMargem">${brl(c.margem)}</div><div class="s">${c.margemPct.toLocaleString("pt-BR")}% do preço</div></div>
        ${c.meta ? `<div class="metric"><div class="l">Preço para a meta</div><div class="v" id="cmPrecoMeta">${brl(c.precoMeta)}</div><div class="s">${c.acimaMeta ? "acima da meta de " : "dentro da meta de "}${c.meta.toLocaleString("pt-BR")}%</div></div>` : ""}</div>`
      : `<div class="warn-t" id="cmErr">${esc(c.error)}</div>`; };
  const bind = () => { $$("#cmIng input, #cmIng select", box).forEach(x => x.oninput = x.onchange = calc); $$("[data-rmi]", box).forEach(b => b.onclick = () => { read(); cur.ingredientes.splice(Number(b.dataset.rmi), 1); if (!cur.ingredientes.length) cur.ingredientes.push({ nome: "", qtd: 1, un: "un", custo: "" }); renderCMV(box, ctx); }); };
  ["#cmNome", "#cmPreco", "#cmMeta"].forEach(s => $(s, box).oninput = calc); bind(); calc();
  $("#cmAdd", box).onclick = () => { read(); cur.ingredientes.push({ nome: "", qtd: 1, un: "un", custo: "" }); renderCMV(box, ctx); const l = $$("#cmIng tr", box).pop(); if (l) $('[data-k="nome"]', l).focus(); };
  $("#cmNovo", box).onclick = () => { cur = blank(); renderCMV(box, ctx); };
  $("#cmSalvar", box).onclick = () => { read(); const c = calcCMV(cur.ingredientes, cur.preco, cur.meta); if (!cur.nome) return toast("Dê um nome ao prato."); if (!c.ok) return toast(c.error);
    cur.ingredientes = cur.ingredientes.filter(x => x.nome || num(x.custo)); setFichas(fichas().filter(f => f.id !== cur.id).concat([JSON.parse(JSON.stringify(cur))])); toast("Ficha salva neste aparelho."); renderCMV(box, ctx); };
  $$("[data-ficha]", box).forEach(a => a.onclick = e => { e.preventDefault(); cur = JSON.parse(JSON.stringify(fichas().find(f => f.id === a.dataset.ficha))); renderCMV(box, ctx); });
  $$("[data-rmficha]", box).forEach(b => b.onclick = () => { setFichas(fichas().filter(f => f.id !== b.dataset.rmficha)); if (cur && cur.id === b.dataset.rmficha) cur = blank(); renderCMV(box, ctx); });
  const cv = $("#cmCsv", box); if (cv) cv.onclick = () => { const rows = [["prato", "preco_venda", "custo", "cmv_pct", "margem", "meta_pct", "preco_para_meta"]].concat(fichas().map(f => { const c = calcCMV(f.ingredientes, f.preco, f.meta); return [f.nome, num(f.preco), c.custo, c.ok ? c.cmv : "", c.ok ? c.margem : "", f.meta || "", c.precoMeta || ""]; }));
    download("cmv-fichas-" + todayIso() + ".csv", "﻿" + rows.map(r => r.map(v => csvCell(v, ";")).join(";")).join("\r\n"), "text/csv;charset=utf-8"); };
}

// ---------------------------------------------------------------- Honorários
/** Honorários: fixo (pró-labore) + êxito (% do proveito econômico estimado), com parcelamento do fixo. */
export function calcHonorarios(o) {
  const fixo = num(o.fixo), base = num(o.base), pct = num(o.pct), parcelas = Math.round(num(o.parcelas) || 1), entrada = num(o.entrada);
  if (fixo < 0 || base < 0 || entrada < 0) return { ok: false, error: "Valores não podem ser negativos." };
  if (pct < 0 || pct > 100) return { ok: false, error: "O percentual de êxito precisa estar entre 0% e 100%." };
  if (!(parcelas >= 1 && parcelas <= 60)) return { ok: false, error: "Use de 1 a 60 parcelas." };
  if (entrada > fixo) return { ok: false, error: "A entrada não pode ser maior que o honorário fixo." };
  if (!(fixo > 0) && !(base > 0 && pct > 0)) return { ok: false, error: "Informe o honorário fixo ou a base e o percentual de êxito." };
  const exito = r2(base * pct / 100);
  return { ok: true, fixo: r2(fixo), entrada: r2(entrada), parcelas, parcela: r2((fixo - entrada) / parcelas), exito, total: r2(fixo + exito) };
}

let hon = { fixo: "", entrada: "", parcelas: 1, base: "", pct: "", acc: "" };
function renderHonorarios(box, ctx) {
  const accs = nicheAccounts().slice().sort((a, b) => a.name.localeCompare(b.name));
  box.innerHTML = `<section class="panel" style="max-width:860px"><div class="panel-h"><h3>Simulador de honorários</h3></div><div class="panel-b stack">
    <div class="grid g3"><div class="field"><label class="f" for="hoFixo">Honorário fixo / pró-labore (R$)</label><input class="input" id="hoFixo" type="number" min="0" step="0.01" value="${esc(hon.fixo)}"></div>
      <div class="field"><label class="f" for="hoEnt">Entrada (R$)</label><input class="input" id="hoEnt" type="number" min="0" step="0.01" value="${esc(hon.entrada)}"></div>
      <div class="field"><label class="f" for="hoParc">Parcelas do restante</label><input class="input" id="hoParc" type="number" min="1" max="60" value="${esc(hon.parcelas)}"></div></div>
    <div class="grid g3"><div class="field"><label class="f" for="hoBase">Proveito econômico estimado (R$)</label><input class="input" id="hoBase" type="number" min="0" step="0.01" value="${esc(hon.base)}" placeholder="valor da causa ou acordo esperado"></div>
      <div class="field"><label class="f" for="hoPct">Êxito (%)</label><input class="input" id="hoPct" type="number" min="0" max="100" step="0.1" value="${esc(hon.pct)}"></div>
      <div class="field"><label class="f" for="hoAcc">Salvar na ficha de</label><select class="input" id="hoAcc"><option value="">Não salvar</option>${accs.map(a => `<option value="${a.id}" ${hon.acc === a.id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select></div></div>
    <div id="hoOut"></div>
    <div class="hint">Os percentuais e valores são seus. Confira a tabela de honorários da sua seccional da OAB e o Código de Ética (art. 49 e seguintes): o app não traz valores prontos. A simulação fica na ficha como informação interna e não entra em relatórios compartilhados.</div>
    <div class="row" style="gap:8px"><button class="btn pri" id="hoSalvar">Salvar simulação</button><button class="btn" id="hoCopiar">${ic("copy")}Copiar resumo</button></div></div></section>`;
  const read = () => { hon = { fixo: $("#hoFixo", box).value, entrada: $("#hoEnt", box).value, parcelas: $("#hoParc", box).value, base: $("#hoBase", box).value, pct: $("#hoPct", box).value, acc: $("#hoAcc", box).value }; };
  const calc = () => { read(); const c = calcHonorarios(hon);
    $("#hoOut", box).innerHTML = c.ok ? `<div class="metrics compact"><div class="metric"><div class="l">Fixo</div><div class="v" id="hoRFixo">${brl(c.fixo)}</div><div class="s">${c.entrada ? brl(c.entrada) + " de entrada + " : ""}${c.parcelas}× ${brl(c.parcela)}</div></div>
      <div class="metric"><div class="l">Êxito estimado</div><div class="v" id="hoRExito">${brl(c.exito)}</div><div class="s">só se houver resultado</div></div>
      <div class="metric"><div class="l">Total no melhor cenário</div><div class="v" id="hoRTotal">${brl(c.total)}</div><div class="s">fixo + êxito</div></div></div>` : `<div class="warn-t" id="hoErr">${esc(c.error)}</div>`;
    return c; };
  $$("input,select", box).forEach(x => x.oninput = x.onchange = calc); calc();
  const resumo = c => `Proposta de honorários: fixo ${brl(c.fixo)}${c.entrada ? ` (entrada ${brl(c.entrada)} +` : " ("}${c.parcelas}× ${brl(c.parcela)})` + (c.exito ? `; êxito de ${num(hon.pct).toLocaleString("pt-BR")}% sobre o proveito econômico (estimativa ${brl(c.exito)}).` : ".");
  $("#hoCopiar", box).onclick = async () => { const c = calc(); if (!c.ok) return toast(c.error); try { await navigator.clipboard.writeText(resumo(c)); toast("Resumo copiado."); } catch (e) { toast("Não foi possível copiar."); } };
  $("#hoSalvar", box).onclick = () => { const c = calc(); if (!c.ok) return toast(c.error); if (!hon.acc) return toast("Escolha a ficha onde salvar.");
    const a = accountById(hon.acc); const sim = Object.assign({ at: nowIso(), pct: num(hon.pct), base: num(hon.base) }, c); delete sim.ok;
    upsertAccount({ id: a.id, custom: Object.assign({}, a.custom || {}, { honorarios_sim: sim }) });
    addActivity({ account_id: a.id, niche: a.niche, kind: "note", title: "Simulação de honorários salva", notes: resumo(c), done_at: nowIso() });
    toast("Simulação salva na ficha de " + a.name + "."); };
}

// ---------------------------------------------------------------- tela
export function renderFerramentas(el, ctx) {
  const n = niche(); const tools = n.tools || [];
  if (!tools.length) { el.innerHTML = `<div class="empty boxed">Este nicho não tem ferramentas extras.</div>`; return; }
  const T = { cmv: ["Ficha técnica e CMV", "Custo de cada prato, CMV e preço para atingir a sua meta."], honorarios: ["Simulador de honorários", "Fixo, entrada, parcelas e êxito, para montar a proposta."] };
  el.innerHTML = `<div class="page-head"><div><h1>${esc(T[tools[0]][0])}</h1><p>${esc(T[tools[0]][1])}</p></div></div><div id="ftBox"></div>`;
  if (tools[0] === "cmv") renderCMV($("#ftBox", el), ctx); else renderHonorarios($("#ftBox", el), ctx);
}
