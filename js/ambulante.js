// M14 CRM — Desafio Bamba Ambulante (nichos com n.challenge, ex.: Bamba).
// Regras vêm do comunicado da Bamba (n.challenge): o ambulante recebe kit (ombrelone, isopor personalizado, banner, cardápio) e condição
// especial (R$ 5 por lata; 1 pack de bonificação a cada 3 adquiridos). Para cada 5 ambulantes que viram ponto de venda, o representante
// ganha R$ 300 de bonificação no pagamento. Prêmio acumulativo e por tempo limitado: o PRAZO NÃO FOI INFORMADO, então é um campo editável.
// Nada aqui inventa regra: o que o comunicado não diz (prazo, se o ambulante precisa de CNPJ/MEI) aparece como "a confirmar".
import { state, niche, nicheAccounts, upsertAccount, addActivity, todayIso, nowIso } from "./store.js";
import { esc, $, toast, openModal, ic, fmtDate } from "./ui.js";
import { ruleFree, parseNum, printHtml } from "./revenda.js";
import { heroHtml, docHeaderHtml, cardHtml, tableCss, th, td } from "./bamba_arte.js";

export const CFG_KEY = "m14_desafio_ambulante";
const brl = v => "R$ " + (Number(v) || 0).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const fnum = v => { const x = parseNum(v); return Number.isFinite(x) ? x : 0; };

export function loadCfg(n) {
  const c = (n && n.challenge) || {};
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(CFG_KEY) || "{}") || {}; } catch (e) { /* ignore */ }
  return Object.assign({ inicio: "", fim: "", pricePerCan: c.pricePerCan || 5, buyPacks: c.bonusBuyPacks || 3, freePacks: c.bonusFreePacks || 1, rewardPer: c.rewardPer || 5, rewardValue: c.rewardValue || 300, recebido: 0 }, saved);
}
export function saveCfg(cfg) { try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (e) { toast("Memória do navegador cheia."); } }

export function ambulantes(n) { return nicheAccounts(n.id).filter(a => (a.custom || {}).ambulante); }
export const isConverted = a => (a.stage || 0) >= 5;
export function convertedDate(a) { const c = a.custom || {}; return String(c.convertido_em || c.ultimo_pedido || a.updated_at || a.created_at || "").slice(0, 10); }

/** Quantos contam no prêmio: convertidos dentro da janela (se houver datas) e bônus acumulado (lotes completos). */
export function tally(n, cfg) {
  const list = ambulantes(n), conv = list.filter(isConverted).filter(a => { const d = convertedDate(a); return (!cfg.inicio || !d || d >= cfg.inicio) && (!cfg.fim || !d || d <= cfg.fim); });
  const per = Math.max(1, Math.floor(Number(cfg.rewardPer) || 5)), lots = Math.floor(conv.length / per);
  return { total: list.length, converted: conv.length, outside: list.filter(isConverted).length - conv.length, lots, per, bonus: lots * (Number(cfg.rewardValue) || 0), toNext: per - (conv.length % per), progress: conv.length % per, balance: lots * (Number(cfg.rewardValue) || 0) - (Number(cfg.recebido) || 0) };
}

/** Condição do ambulante: preço por lata e bonificação (compra X ganha Y packs), em packs de `size` latas. Não usa o custo da Bamba. */
export function simulate(o) {
  const size = Math.max(1, Math.floor(o.size || 6)), paid = Math.max(0, Math.floor(o.packs || 0));
  const free = ruleFree(paid, o.buy, o.free), totalPacks = paid + free, cans = totalPacks * size, paidCans = paid * size, pay = paidCans * o.price;
  const sell = o.sell > 0 ? o.sell : 0, revenue = sell * cans;
  return { paid, free, totalPacks, cans, paidCans, pay, eff: cans ? pay / cans : 0, saving: cans * (o.ref || 0) - pay, revenue, margin: sell ? revenue - pay : null, marginPerCan: sell && cans ? (revenue - pay) / cans : null };
}

export function renderAmbulante(el, ctx) {
  const n = niche(), ch = n.challenge;
  if (!ch) { el.innerHTML = `<div class="empty">Este nicho não tem o Desafio Bamba Ambulante.</div>`; return; }
  const cfg = loadCfg(n), t = tally(n, cfg), list = ambulantes(n).sort((a, b) => (isConverted(b) - isConverted(a)) || String(b.created_at || "").localeCompare(String(a.created_at || "")));
  const pack = (n.pack && n.pack.size) || 6, ref = (n.terms && n.terms.unitNF) || 0;
  const stageName = a => a.stage === 0 ? "Perdido" : ((n.stages[a.stage - 1] || {}).name || "?");
  const pct = Math.round((t.progress / t.per) * 100);
  const sim = state.__ambSim || { packs: 6, sell: "" };
  const s = simulate({ packs: sim.packs, price: cfg.pricePerCan, buy: cfg.buyPacks, free: cfg.freePacks, size: pack, sell: fnum(sim.sell), ref });
  el.innerHTML = `
    ${heroHtml(n, ch.name, "Ambulantes indicados, funil até virar ponto de venda e bonificação acumulada. Fonte: " + ch.source + ".", false)}
    <div class="row" style="margin-bottom:10px"><div class="grow"></div><button class="btn" id="ambPrint">${ic("printer")}Imprimir / PDF</button><button class="btn pri" id="ambNew">${ic("plus")}Indicar ambulante</button></div>
    <div class="grid-4" id="ambKpi">
      <div class="kpi"><div class="kpi-l">Ambulantes indicados</div><div class="kpi-v" id="ambTotal">${t.total}</div></div>
      <div class="kpi"><div class="kpi-l">Viraram ponto de venda</div><div class="kpi-v" id="ambConv">${t.converted}</div><div class="kpi-s">${t.outside ? `${t.outside} fora do período do desafio` : "dentro do período"}</div></div>
      <div class="kpi"><div class="kpi-l">Bonificação acumulada</div><div class="kpi-v" id="ambBonus">${brl(t.bonus)}</div><div class="kpi-s">${t.lots} lote(s) de ${t.per} × ${brl(cfg.rewardValue)}</div></div>
      <div class="kpi"><div class="kpi-l">A receber</div><div class="kpi-v" id="ambBal">${brl(t.balance)}</div><div class="kpi-s">já recebido: ${brl(cfg.recebido)}</div></div>
    </div>
    <section class="panel" style="margin-top:12px"><div class="panel-b">
      <div class="row"><b>Próximo lote</b><div class="grow"></div><span class="small muted" id="ambNext">faltam ${t.toNext} para mais ${brl(cfg.rewardValue)}</span></div>
      <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${t.per}" aria-valuenow="${t.progress}" style="height:10px;background:var(--line);border-radius:6px;overflow:hidden;margin-top:6px"><i style="display:block;height:100%;width:${pct}%;background:var(--brand)"></i></div>
    </div></section>
    <div class="grid-2" style="margin-top:12px">
      <section class="panel"><div class="panel-h"><h3>Ambulantes</h3></div><div class="panel-b">
        ${list.length ? `<div class="tbl-wrap"><table class="tbl" id="ambTbl"><thead><tr><th>Nome</th><th>Indicado por</th><th>Fase</th><th></th></tr></thead><tbody>
          ${list.map(a => `<tr><td><a href="#" data-open="${a.id}">${esc(a.name)}</a>${a.phone ? `<div class="small faint">${esc(a.phone)}</div>` : ""}</td><td class="small">${esc((a.custom || {}).indicado_por || "–")}</td>
            <td>${isConverted(a) ? `<span class="tag ok">Ponto de venda${convertedDate(a) ? " em " + esc(fmtDate(convertedDate(a))) : ""}</span>` : `<span class="tag">${esc(stageName(a))}</span>`}</td>
            <td class="r">${isConverted(a) || a.stage === 0 ? "" : `<button class="btn sm" data-adv="${a.id}">Avançar fase</button> <button class="btn sm pri" data-conv="${a.id}">Virou ponto de venda</button>`}</td></tr>`).join("")}</tbody></table></div>`
          : `<div class="empty">Nenhum ambulante indicado ainda. Use "Indicar ambulante".</div>`}
      </div></section>
      <section class="panel"><div class="panel-h"><h3>Regras e período</h3></div><div class="panel-b stack">
        <div class="small">Kit para o ambulante: ${ch.kit.map(esc).join(", ")}. Prêmio acumulativo e por tempo limitado.</div>
        <div class="grid-2"><label class="fld"><span>Início do desafio</span><input class="input" type="date" id="cfgIni" value="${esc(cfg.inicio)}"></label>
          <label class="fld"><span>Fim do desafio</span><input class="input" type="date" id="cfgFim" value="${esc(cfg.fim)}"></label></div>
        ${cfg.fim ? "" : `<div class="notice warn" id="ambPrazo">O prazo não foi informado no comunicado. Preencha o fim quando a Bamba confirmar; sem data, todos os convertidos contam.</div>`}
        <div class="grid-2"><label class="fld"><span>A cada quantos pontos</span><input class="input" id="cfgPer" value="${cfg.rewardPer}"></label>
          <label class="fld"><span>Bonificação por lote (R$)</span><input class="input" id="cfgVal" value="${String(cfg.rewardValue).replace(".", ",")}"></label></div>
        <label class="fld"><span>Já recebido da Bamba (R$)</span><input class="input" id="cfgRec" value="${String(cfg.recebido || 0).replace(".", ",")}"></label>
        <div class="small muted">A confirmar com a Bamba: se o ambulante precisa de CNPJ/MEI e como a conversão em ponto de venda é comprovada.</div>
      </div></section>
    </div>
    <section class="panel" style="margin-top:12px"><div class="panel-h"><h3>Simulador da condição do ambulante</h3></div><div class="panel-b">
      <div class="grid-3">
        <label class="fld"><span>Packs comprados (${pack} latas cada)</span><input class="input" id="simPacks" value="${sim.packs}"></label>
        <label class="fld"><span>Preço de venda ao público, por lata (opcional)</span><input class="input" id="simSell" value="${esc(sim.sell)}" placeholder="ex.: 8,00"></label>
        <div class="fld"><span>Condição</span><div class="small">${brl(cfg.pricePerCan)} por lata; ganha ${cfg.freePacks} pack a cada ${cfg.buyPacks} comprados</div></div>
      </div>
      <div class="grid-4" id="simOut" style="margin-top:10px">
        <div class="kpi"><div class="kpi-l">Packs recebidos</div><div class="kpi-v" id="simPk">${s.totalPacks}</div><div class="kpi-s">${s.paid} pagos + ${s.free} de bonificação</div></div>
        <div class="kpi"><div class="kpi-l">Latas recebidas</div><div class="kpi-v" id="simCans">${s.cans}</div></div>
        <div class="kpi"><div class="kpi-l">Total a pagar</div><div class="kpi-v" id="simPay">${brl(s.pay)}</div></div>
        <div class="kpi"><div class="kpi-l">Preço efetivo por lata</div><div class="kpi-v" id="simEff">${brl(s.eff)}</div>${ref ? `<div class="kpi-s">vs ${brl(ref)} da tabela on trade</div>` : ""}</div>
      </div>
      ${s.margin !== null ? `<div class="notice ok" id="simMargin" style="margin-top:10px">Vendendo a ${brl(fnum(sim.sell))} por lata, o ambulante fatura ${brl(s.revenue)} e fica com ${brl(s.margin)} (${brl(s.marginPerCan)} por lata), sem contar custo de transporte, gelo e perdas.</div>` : ""}
      <div class="small faint" style="margin-top:8px">A simulação usa só a condição do comunicado. O custo da Bamba para você não entra aqui.</div>
    </div></section>`;

  $("#ambNew", el).onclick = () => newModal(n, ctx);
  $("#ambPrint", el).onclick = () => printHtml(ambulanteDocHtml(n, cfg, t, list, s, pack, stageName));
  const bindCfg = (id, key, conv) => { const i = $(id, el); i.onchange = () => { const c = loadCfg(n); c[key] = conv(i.value); saveCfg(c); ctx.render(); }; };
  bindCfg("#cfgIni", "inicio", v => v); bindCfg("#cfgFim", "fim", v => v);
  bindCfg("#cfgPer", "rewardPer", v => Math.max(1, Math.floor(fnum(v)) || 5)); bindCfg("#cfgVal", "rewardValue", v => fnum(v)); bindCfg("#cfgRec", "recebido", v => fnum(v));
  const upd = () => { state.__ambSim = { packs: $("#simPacks", el).value, sell: $("#simSell", el).value }; ctx.render(); };
  $("#simPacks", el).onchange = upd; $("#simSell", el).onchange = upd;
  el.querySelectorAll("[data-open]").forEach(x => x.onclick = e => { e.preventDefault(); ctx.openAccount && ctx.openAccount(x.dataset.open); });
  el.querySelectorAll("[data-adv]").forEach(b => b.onclick = () => {
    const a = state.accounts.find(x => x.id === b.dataset.adv); if (!a) return;
    upsertAccount({ id: a.id, stage: Math.min(4, (a.stage || 1) + 1) }); ctx.render();
  });
  el.querySelectorAll("[data-conv]").forEach(b => b.onclick = () => {
    const a = state.accounts.find(x => x.id === b.dataset.conv); if (!a) return;
    const c = Object.assign({}, a.custom || {}, { convertido_em: todayIso() });
    upsertAccount({ id: a.id, stage: 5, custom: c });
    addActivity({ account_id: a.id, niche: n.id, kind: "note", channel: "Desafio", title: "Ambulante virou ponto de venda", notes: "Conta no Desafio Bamba Ambulante." });
    toast("Contado no desafio."); ctx.render();
  });
}

function newModal(n, ctx) {
  const m = openModal({ title: "Indicar ambulante", body: `<div class="stack">
    <label class="fld"><span>Nome do ambulante</span><input class="input" id="ambName"></label>
    <div class="grid-2"><label class="fld"><span>Telefone / WhatsApp</span><input class="input" id="ambPhone"></label>
      <label class="fld"><span>Onde trabalha (praia, posto, rua)</span><input class="input" id="ambWhere"></label></div>
    <label class="fld"><span>Indicado por</span><input class="input" id="ambBy" placeholder="quem indicou (opcional)"></label>
    <div class="row"><div class="grow small muted" id="ambMsg"></div><button class="btn pri" id="ambSave">Salvar</button></div></div>` });
  $("#ambSave", m).onclick = () => {
    const name = $("#ambName", m).value.trim(); if (!name) { $("#ambMsg", m).textContent = "Informe o nome."; return; }
    const seg = (n.segments || []).find(x => /ambulante/i.test(x)) || "Ambulante (praia / rua)";
    upsertAccount({ niche: n.id, name, phone: $("#ambPhone", m).value.trim(), segment: seg, stage: 1, source: "Desafio Bamba Ambulante",
      address: $("#ambWhere", m).value.trim(), custom: { ambulante: true, indicado_por: $("#ambBy", m).value.trim(), indicado_em: todayIso() } });
    m.close(); toast("Ambulante indicado."); ctx.render();
  };
}

/** PDF do desafio, com a cara da Bamba. Só condição do comunicado e contagem; sem custo da Bamba. */
export function ambulanteDocHtml(n, cfg, t, list, s, pack, stageName) {
  const ch = n.challenge, prof = state.profile || {};
  return `<div class="prop-doc">${docHeaderHtml(n, ch.name, "Resumo do desafio em " + fmtDate(todayIso()), false)}
    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:10px 0">${cardHtml("Indicados", t.total)}${cardHtml("Viraram ponto de venda", t.converted)}${cardHtml("Bonificação acumulada", brl(t.bonus))}${cardHtml("A receber", brl(t.balance))}</div>
    <p style="font-size:13px"><b>Condição do ambulante:</b> ${brl(cfg.pricePerCan)} por lata; ${cfg.freePacks} pack de bonificação a cada ${cfg.buyPacks} adquiridos (pack de ${pack} latas). <b>Prêmio:</b> ${brl(cfg.rewardValue)} a cada ${t.per} pontos de venda convertidos. Próximo lote: faltam ${t.toNext}. ${cfg.fim ? "Período: " + (cfg.inicio ? fmtDate(cfg.inicio) + " a " : "até ") + fmtDate(cfg.fim) + "." : "Prazo ainda não informado pela Bamba."}</p>
    <p style="font-size:13px"><b>Kit:</b> ${ch.kit.map(esc).join(", ")}.</p>
    ${list.length ? `<table style="border-collapse:collapse;width:100%;font-size:12px"><thead><tr><th style="text-align:left;background:#001F5F;color:#fff;padding:5px 7px">Ambulante</th><th style="text-align:left;background:#001F5F;color:#fff;padding:5px 7px">Indicado por</th><th style="text-align:left;background:#001F5F;color:#fff;padding:5px 7px">Fase</th></tr></thead><tbody>${list.map(a => `<tr><td style="border-bottom:1px solid #ddd;padding:5px 7px">${esc(a.name)}</td><td style="border-bottom:1px solid #ddd;padding:5px 7px">${esc((a.custom || {}).indicado_por || "–")}</td><td style="border-bottom:1px solid #ddd;padding:5px 7px">${isConverted(a) ? "Ponto de venda" : esc(stageName(a))}</td></tr>`).join("")}</tbody></table>` : `<p class="muted">Nenhum ambulante indicado ainda.</p>`}
    <p style="font-size:12px;margin-top:10px">Simulação (${s.paid} packs pagos): ${s.totalPacks} packs, ${s.cans} latas por ${brl(s.pay)}, ${brl(s.eff)} por lata efetiva.</p>
    ${prof.name ? `<p class="small muted">${esc(prof.name)}${prof.company ? " · " + esc(prof.company) : ""}</p>` : ""}</div>`;
}
