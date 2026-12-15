// M14 CRM — Pipeline: Kanban e Lista com os mesmos filtros, painel lateral de detalhes,
// mover por arrastar, por teclado (Alt + setas) ou pelo seletor, com validação, histórico e reversão se o banco recusar.
import { state, nicheAccounts, accountById, accountValue, stageProb, nextTask, accountActivities, upsertAccount, addActivity, moveStageSafe, ensureTask, todayIso, nowIso } from "./store.js";
import { esc, $, $$, money, moneyShort, fmtDate, fmtDateTime, daysFromToday, relDay, toast, openModal, confirmBox, ic } from "./ui.js";
import { bairroOf } from "./route.js";
import { proposalModal } from "./revenda.js";
import { nicheProducts } from "./products.js";
import { carteiraCfg, customerStage, isOpenDeal, matchQuery, regionOf, daysSince } from "./carteira.js";

const VKEY = "m14_pipe_view";
const f = { q: "", region: "", prio: "", late: false, sort: "prio" };
let panelId = null;

// ---------------------------------------------------------------- dados
/** Dias na fase atual: desde o último registro de mudança de fase (ou desde o cadastro). */
export function daysInStage(a) {
  const last = state.activities.filter(x => x.account_id === a.id && x.kind === "stage").reduce((m, x) => (String(x.created_at) > m ? String(x.created_at) : m), "");
  return daysSince(last || a.created_at) ?? 0;
}
function lastTouch(a) { return state.activities.filter(x => x.account_id === a.id && x.kind !== "task").reduce((m, x) => (String(x.created_at) > m ? String(x.created_at) : m), String(a.last_touch_at || a.created_at || "")); }
/**
 * Prioridade por regras visíveis:
 *  alta   próxima ação atrasada, ou negócio parado (sem interação há N dias), ou sem próxima ação e valor no quartil de cima
 *  média  sem próxima ação, ou próxima ação hoje
 *  normal demais casos
 */
export function priorityOf(a, n, ctxv) {
  if (!isOpenDeal(a, n)) return { k: "normal", why: "" };
  const t = nextTask(a.id); const d = t ? daysFromToday(t.due_date) : null;
  const idle = daysSince(lastTouch(a)) ?? 0;
  if (t && d < 0) return { k: "alta", why: "próxima ação atrasada" };
  if (idle >= ctxv.parado) return { k: "alta", why: `parado há ${idle} dias` };
  if (!t && ctxv.p75 > 0 && accountValue(a) >= ctxv.p75) return { k: "alta", why: "valor alto sem próxima ação" };
  if (!t) return { k: "media", why: "sem próxima ação" };
  if (d === 0) return { k: "media", why: "próxima ação hoje" };
  return { k: "normal", why: "" };
}
const PRIO = { alta: "Alta", media: "Média", normal: "Normal" };
const PRANK = { alta: 0, media: 1, normal: 2 };

function prioCtx(n) {
  const vals = nicheAccounts(n.id).filter(a => isOpenDeal(a, n)).map(accountValue).filter(v => v > 0).sort((x, y) => x - y);
  return { parado: carteiraCfg(n).paradoDias, p75: vals.length >= 4 ? vals[Math.floor(vals.length * 0.75)] : 0 };
}
function filtered(n) {
  const pc = prioCtx(n);
  const list = nicheAccounts(n.id).filter(a => a.stage >= 1).map(a => ({ a, p: priorityOf(a, n, pc), t: nextTask(a.id), dis: daysInStage(a) }))
    .filter(x => matchQuery(x.a, f.q, n))
    .filter(x => !f.region || regionOf(x.a, n) === f.region)
    .filter(x => !f.prio || x.p.k === f.prio)
    .filter(x => !f.late || (x.t && daysFromToday(x.t.due_date) < 0));
  const by = {
    prio: (x, y) => PRANK[x.p.k] - PRANK[y.p.k] || accountValue(y.a) - accountValue(x.a),
    value: (x, y) => accountValue(y.a) - accountValue(x.a),
    age: (x, y) => y.dis - x.dis,
    next: (x, y) => String((x.t || {}).due_date || "9999").localeCompare(String((y.t || {}).due_date || "9999")),
    name: (x, y) => x.a.name.localeCompare(y.a.name, "pt-BR")
  };
  return list.sort(by[f.sort] || by.prio);
}
const stageName = (n, s) => s === 0 ? "Perdido" : (n.stages[s - 1] || {}).name || "?";

// ---------------------------------------------------------------- mover com validação
/** Pede o que a mudança exige e grava com reversão. Devolve true se gravou. */
export async function requestMove(id, stage, n, ctx) {
  const a = accountById(id); if (!a || a.stage === stage) return false;
  const cs = customerStage(n);
  let extra;
  if (stage === 0) {
    extra = await new Promise(res => {
      let v = null;
      const m = openModal({ title: "Marcar como perdido", size: "sm", onClose: () => res(v), body: `<div class="muted small" style="margin-bottom:8px">${esc(a.name)}</div><label class="f" for="lr">Motivo da perda (obrigatório)</label><select class="input" id="lr">${n.lostReasons.map(r => `<option>${esc(r)}</option>`).join("")}</select>`, footer: `<button class="btn" data-x>Cancelar</button><button class="btn danger" id="lrOk">Marcar perdido</button>` });
      m.querySelector("[data-x]").onclick = () => m.close();
      $("#lrOk", m).onclick = () => { v = { lost_reason: $("#lr", m).value }; m.close(); };
    });
    if (!extra) return false;
  } else if (stage >= cs && a.stage < cs) {
    if (!(await confirmBox(`Confirmar ${a.name} em "${stageName(n, stage)}"? ${n.route ? "Se houve pedido, prefira registrar o Pedido na Rota de visitas, que guarda latas e data." : "A data de fechamento será hoje."}`, "Confirmar"))) return false;
  } else if (a.stage >= cs && stage < cs && stage > 0) {
    if (!(await confirmBox(`${a.name} já é cliente. Voltar para "${stageName(n, stage)}" tira a data de fechamento. Continuar?`, "Voltar fase"))) return false;
  }
  const from = a.stage;
  const r = await moveStageSafe(id, stage, extra);
  if (!r.ok) { toast(`Não foi possível salvar a mudança de fase (${r.error}). O card voltou para "${stageName(n, from)}".`); ctx.render(); return false; }
  if (stage === 4 && !n.route) ensureTask(id, "Follow-up da proposta", 2, "WhatsApp");
  toast(`${a.name}: ${stageName(n, from)} para ${stageName(n, stage)}.`);
  ctx.render();
  return true;
}

// ---------------------------------------------------------------- tela
export function renderPipeline(el, ctx) {
  const n = ctx.niche();
  const mode = (() => { try { return sessionStorage.getItem(VKEY) || "kanban"; } catch (e) { return "kanban"; } })();
  const items = filtered(n);
  const accs = nicheAccounts(n.id);
  const lost = accs.filter(a => a.stage === 0);
  const regions = [...new Set(accs.map(a => regionOf(a, n)).filter(Boolean))].sort((x, y) => x.localeCompare(y, "pt-BR"));
  const open = items.filter(x => isOpenDeal(x.a, n));
  const weighted = open.reduce((s, x) => s + accountValue(x.a) * stageProb(x.a, n) / 100, 0);
  const anyFilter = f.q || f.region || f.prio || f.late;
  el.innerHTML = `<div class="page-head"><div><h1>Pipeline</h1><p>${open.length} em aberto · ${money(open.reduce((s, x) => s + accountValue(x.a), 0))} · previsão ponderada <b class="num" style="color:var(--ink)">${money(weighted)}</b> (estimativa)</p></div>
      <div class="row"><button class="btn" id="btnLost">Perdidos <span class="faint num">${lost.length}</span></button><button class="btn pri" data-new>${ic("plus")}Adicionar</button></div></div>
    <div class="toolbar">
      <div class="seg" role="tablist" aria-label="Visualização"><button role="tab" aria-selected="${mode === "kanban"}" class="${mode === "kanban" ? "on" : ""}" data-pv="kanban">${ic("columns")}Kanban</button><button role="tab" aria-selected="${mode === "lista"}" class="${mode === "lista" ? "on" : ""}" data-pv="lista">${ic("checklist")}Lista</button></div>
      <label class="search" style="width:260px">${ic("search")}<input id="pQ" placeholder="Empresa, contato, telefone, bairro" value="${esc(f.q)}" aria-label="Buscar no pipeline"></label>
      ${regions.length ? `<select class="input" id="pReg" aria-label="Região"><option value="">Todas as regiões</option>${regions.map(r => `<option ${f.region === r ? "selected" : ""}>${esc(r)}</option>`).join("")}</select>` : ""}
      <select class="input" id="pPrio" aria-label="Prioridade"><option value="">Qualquer prioridade</option>${Object.entries(PRIO).map(([k, l]) => `<option value="${k}" ${f.prio === k ? "selected" : ""}>${l}</option>`).join("")}</select>
      <select class="input" id="pSort" aria-label="Ordenar"><option value="prio">Ordenar: prioridade</option><option value="value">Valor</option><option value="age">Tempo na fase</option><option value="next">Próxima ação</option><option value="name">Nome</option></select>
      <label class="check"><input type="checkbox" id="pLate" ${f.late ? "checked" : ""}> Só atrasados</label>
      ${anyFilter ? `<button class="btn ghost sm" id="pClear">${ic("x")}Limpar</button>` : ""}
    </div>
    ${mode === "lista" ? listHtml(n, items) : boardHtml(n, items)}
    <div class="hint" style="margin-top:8px">Teclado: Tab até o card, Enter abre o painel, Alt + seta direita/esquerda muda de fase. Prioridade: alta = próxima ação atrasada, parado há ${carteiraCfg(n).paradoDias}+ dias ou valor alto sem próxima ação; média = sem próxima ação ou ação hoje.</div>`;
  $("#pSort", el).value = f.sort;
  const re = () => ctx.render();
  $$("[data-pv]", el).forEach(b => b.onclick = () => { try { sessionStorage.setItem(VKEY, b.dataset.pv); } catch (e) { /* ignore */ } re(); });
  $("#pQ", el).oninput = e => { f.q = e.target.value; clearTimeout(renderPipeline.t); renderPipeline.t = setTimeout(() => { const pos = $("#pQ").selectionStart; re(); const i = $("#pQ"); i.focus(); i.setSelectionRange(pos, pos); }, 250); };
  const rg = $("#pReg", el); if (rg) rg.onchange = e => { f.region = e.target.value; re(); };
  $("#pPrio", el).onchange = e => { f.prio = e.target.value; re(); };
  $("#pSort", el).onchange = e => { f.sort = e.target.value; re(); };
  $("#pLate", el).onchange = e => { f.late = e.target.checked; re(); };
  const cl = $("#pClear", el); if (cl) cl.onclick = () => { Object.assign(f, { q: "", region: "", prio: "", late: false }); re(); };
  $$("[data-new]", el).forEach(b => b.onclick = () => ctx.newAccount());
  $("#btnLost", el).onclick = () => openLost(n, lost, ctx);
  $$("[data-wa]", el).forEach(b => b.onclick = e => { e.stopPropagation(); const a = accountById(b.dataset.wa); ctx.contact(a, "whatsapp", ctx.renderTemplate((n.waTemplates.find(t => t.id === "wa-followup") || n.waTemplates[0]).text, a)); });
  if (mode === "lista") bindList(el, n, ctx); else bindBoard(el, n, ctx);
  if (panelId && accountById(panelId)) openPanel(panelId, ctx, true); else closePanel();
}

function cardHtml(x, n) {
  const a = x.a; const t = x.t; const d = t ? daysFromToday(t.due_date) : null;
  const sub = [a.contact_name, n.route ? bairroOf(a, n) || a.city : a.city].filter(Boolean).join(" · ");
  return `<article class="kcard prio-${x.p.k}" draggable="true" data-id="${a.id}" tabindex="0" role="button" aria-label="${esc(a.name)}, ${esc(stageName(n, a.stage))}, prioridade ${PRIO[x.p.k]}. Enter abre detalhes; Alt e setas mudam de fase.">
    <div class="kc-top"><div class="n">${esc(a.name)}</div>${x.p.k !== "normal" ? `<span class="chip prio ${x.p.k}" title="${esc(x.p.why)}">${PRIO[x.p.k]}</span>` : ""}</div>
    ${sub ? `<div class="m">${esc(sub)}</div>` : ""}
    <div class="v"><span>${accountValue(a) ? moneyShort(accountValue(a)) : '<span class="faint">Sem valor</span>'}</span><span class="kc-age" title="Tempo na fase">${ic("clock")}${x.dis}d</span>${a.phone ? `<button class="icon-btn wa" data-wa="${a.id}" draggable="false" title="WhatsApp" aria-label="WhatsApp">${ic("chat")}</button>` : ""}</div>
    ${a.stage >= customerStage(n) && !t ? `<div class="next">${ic("check")}<span>Cliente${a.won_at ? " desde " + esc(fmtDate(a.won_at)) : ""}</span></div>` : `<div class="next ${t ? (d < 0 ? "late" : "") : "none"}">${t ? ic("clock") + `<span>${esc(t.title)}, ${esc(relDay(t.due_date))}</span>` : ic("alert") + "<span>Sem próximo passo</span>"}</div>`}
    <select class="input kmove" data-move="${a.id}" aria-label="Mover ${esc(a.name)} para"><option value="">Mover para</option>${n.stages.map((s2, j) => j + 1 === a.stage ? "" : `<option value="${j + 1}">${esc(s2.name)}</option>`).join("")}<option value="0">Perdido</option></select></article>`;
}
function boardHtml(n, items) {
  return `<div class="kanban">${n.stages.map((s, i) => {
    const col = items.filter(x => x.a.stage === i + 1);
    const tot = col.reduce((t, x) => t + accountValue(x.a), 0);
    return `<section class="kcol" style="--c:${s.color}" data-stage="${i + 1}" aria-label="${esc(s.name)}: ${col.length}"><div class="khead"><div class="t"><span>${esc(s.name)}</span><span class="n">${col.length}</span></div><div class="s">${moneyShort(tot)}, ${s.prob}%</div></div>
      <div class="kbody">${col.map(x => cardHtml(x, n)).join("") || '<div class="kdrop">Arraste para cá</div>'}</div></section>`;
  }).join("")}</div>`;
}
function listHtml(n, items) {
  if (!items.length) return `<div class="empty boxed">Nenhuma oportunidade com esses filtros.</div>`;
  return `<div class="tbl-wrap"><table class="tbl" id="pipeList"><thead><tr><th>Empresa</th><th>Fase</th><th class="r">Valor</th><th class="r">Prob.</th><th>Próxima ação</th><th class="r">Na fase</th><th>Prioridade</th></tr></thead><tbody>
    ${items.map(x => { const a = x.a, t = x.t, d = t ? daysFromToday(t.due_date) : null, s = n.stages[a.stage - 1]; return `<tr data-row="${a.id}" tabindex="0">
      <td class="name"><b>${esc(a.name)}</b>${a.contact_name ? `<div class="sub">${esc(a.contact_name)}</div>` : ""}</td>
      <td><span class="stage"><i class="sw" style="background:${s.color}"></i>${esc(s.name)}</span></td>
      <td class="r num">${accountValue(a) ? money(accountValue(a)) : '<span class="faint">–</span>'}</td><td class="r num">${s.prob}%</td>
      <td>${t ? `${esc(t.title)}<div class="sub due ${d < 0 ? "late" : d === 0 ? "today" : ""}">${esc(fmtDate(t.due_date))} · ${esc(relDay(t.due_date))}</div>` : '<span class="tag warn">Sem próximo passo</span>'}</td>
      <td class="r num">${x.dis} d</td><td>${x.p.k === "normal" ? '<span class="faint">Normal</span>' : `<span class="chip prio ${x.p.k}" title="${esc(x.p.why)}">${PRIO[x.p.k]}</span>`}</td></tr>`; }).join("")}
    </tbody><tfoot><tr><td><b>${items.length}</b> oportunidades</td><td></td><td class="r num"><b>${money(items.reduce((s, x) => s + accountValue(x.a), 0))}</b></td><td colspan="4"></td></tr></tfoot></table></div>`;
}
function bindBoard(el, n, ctx) {
  $$(".kcard", el).forEach(c => {
    c.addEventListener("click", e => { if (e.target.closest("button,select")) return; openPanel(c.dataset.id, ctx); });
    c.addEventListener("dragstart", e => { e.dataTransfer.setData("text/plain", c.dataset.id); c.classList.add("dragging"); });
    c.addEventListener("dragend", () => c.classList.remove("dragging"));
    c.addEventListener("keydown", async e => {
      if (e.target !== c) return;
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openPanel(c.dataset.id, ctx); return; }
      if (e.altKey && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
        e.preventDefault(); const a = accountById(c.dataset.id); const to = a.stage + (e.key === "ArrowRight" ? 1 : -1);
        if (to < 1 || to > n.stages.length) return;
        await requestMove(a.id, to, n, ctx);
        const back = document.querySelector(`.kcard[data-id="${a.id}"]`); if (back) back.focus();
      }
    });
  });
  $$(".kcol", el).forEach(col => {
    col.addEventListener("dragover", e => { e.preventDefault(); col.classList.add("over"); });
    col.addEventListener("dragleave", () => col.classList.remove("over"));
    col.addEventListener("drop", e => { e.preventDefault(); col.classList.remove("over"); const id = e.dataTransfer.getData("text/plain"); if (id) requestMove(id, Number(col.dataset.stage), n, ctx); });
  });
  $$("[data-move]", el).forEach(s => s.onchange = () => { if (s.value !== "") requestMove(s.dataset.move, Number(s.value), n, ctx); });
}
function bindList(el, n, ctx) {
  $$("[data-row]", el).forEach(r => { r.onclick = () => openPanel(r.dataset.row, ctx); r.onkeydown = e => { if (e.key === "Enter") openPanel(r.dataset.row, ctx); }; });
}
function openLost(n, lost, ctx) {
  const m = openModal({ title: "Perdidos (" + lost.length + ")", body: lost.length ? `<div style="margin:-8px -20px">${lost.map(a => `<div class="li"><div class="grow" style="min-width:0"><div class="t">${esc(a.name)}</div><div class="s">${esc(a.lost_reason || "Sem motivo")}, ${esc(fmtDate(a.lost_at))}</div></div><button class="btn sm" data-react="${a.id}">Reativar</button></div>`).join("")}</div>` : '<div class="empty">Nenhum perdido.</div>' });
  $$("[data-react]", m).forEach(b => b.onclick = async () => { m.close(); const ok = await requestMove(b.dataset.react, 2, n, ctx); if (ok) { ensureTask(b.dataset.react, "Reativação", 0, "WhatsApp"); ctx.render(); } });
}

// ---------------------------------------------------------------- painel lateral
export function closePanel() { panelId = null; const p = $("#pipePanel"); if (p) p.remove(); document.removeEventListener("keydown", onPanelKey); }
function onPanelKey(e) {
  const p = $("#pipePanel");
  if (e.key !== "Escape" || !p || document.querySelector(".modal-bg")) return;
  const tag = (e.target.tagName || "").toLowerCase();
  if (tag === "select" && p.contains(e.target)) return; // Esc fecha a lista aberta do seletor, não o painel
  $("#dpClose", p).click();
}
export function openPanel(id, ctx, keep) {
  const a = accountById(id); if (!a) return closePanel();
  const n = ctx.niche(); panelId = id;
  let p = $("#pipePanel");
  const wasOpen = !!p;
  if (!p) { document.addEventListener("keydown", onPanelKey); p = document.createElement("aside"); p.id = "pipePanel"; p.className = "drawer"; p.setAttribute("role", "dialog"); document.body.appendChild(p); }
  p.setAttribute("aria-label", "Detalhes de " + a.name);
  const t = nextTask(a.id); const acts = accountActivities(a.id).filter(x => x.kind !== "task").slice(0, 6);
  const s = a.stage ? n.stages[a.stage - 1] : null;
  p.innerHTML = `<div class="drawer-h"><div style="min-width:0"><div class="t">${esc(a.name)}</div><div class="sub">${s ? `<span class="stage"><i class="sw" style="background:${s.color}"></i>${esc(s.name)}</span>` : '<span class="tag bad">Perdido</span>'}<span>${daysInStage(a)} dias na fase</span>${regionOf(a, n) ? `<span>${esc(regionOf(a, n))}</span>` : ""}</div></div>
      <button class="icon-btn" id="dpClose" aria-label="Fechar painel">${ic("x")}</button></div>
    <div class="drawer-b">
      <div class="actions-bar">${a.phone ? `<button class="btn sm wa" id="dpWa">${ic("chat")}WhatsApp</button><button class="btn sm" id="dpCall">${ic("phone")}Ligar</button>` : ""}<button class="btn sm" id="dpLog">${ic("note")}Registrar contato</button><button class="btn sm" id="dpRet">${ic("calendar")}Agendar retorno</button><button class="btn sm" id="dpProp">${ic("receipt")}Proposta${(a.custom || {}).propostas && a.custom.propostas.length ? ` <span class="faint num">v${a.custom.propostas[a.custom.propostas.length - 1].v}</span>` : ""}</button></div>
      <div class="form-sec" style="margin-top:4px">Negócio</div>
      <div class="field"><label class="f" for="dpStage">Fase</label><select class="input" id="dpStage">${n.stages.map((st, i) => `<option value="${i + 1}" ${a.stage === i + 1 ? "selected" : ""}>${i + 1}. ${esc(st.name)} (${st.prob}%)</option>`).join("")}<option value="0" ${a.stage === 0 ? "selected" : ""}>Perdido</option></select></div>
      <div class="grid g2" style="gap:10px;margin-top:10px"><div class="field"><label class="f" for="dpQty">${esc(n.value.qtyLabel)}</label><input class="input" id="dpQty" type="number" min="0" step="any" value="${esc(a.qty || "")}"></div>
        <div class="field"><label class="f" for="dpUnit">${esc(n.value.unitLabel)}</label><input class="input" id="dpUnit" type="number" min="0" step="any" value="${esc(a.unit_value || "")}"></div></div>
      <div class="kv"><span>${esc(n.value.resultLabel)}</span><b class="num" id="dpVal">${money(accountValue(a))}</b></div>
      ${n.route && !(Number(a.unit_value) > 0) ? `<div class="hint">Preço por lata pendente: a Bamba ainda não confirmou o preço ao ponto.</div>` : ""}
      <div class="form-sec">Próxima ação</div>
      ${t ? `<div class="kv"><span>${esc(t.title)} · ${esc(t.channel || "")}</span><b class="due ${daysFromToday(t.due_date) < 0 ? "late" : ""}">${esc(fmtDate(t.due_date))}</b></div>` : `<div class="tag warn" style="margin-bottom:8px">Sem próxima ação</div>`}
      <div class="row" style="flex-wrap:nowrap"><input class="input" id="dpNext" placeholder="Nova próxima ação" aria-label="Nova próxima ação"><input class="input" id="dpNextDate" type="date" value="${todayIso(2)}" style="max-width:150px" aria-label="Data da próxima ação"></div>
      <div class="form-sec">Contato</div>
      <div class="kv"><span>Contato</span><b>${esc(a.contact_name || "–")}</b></div><div class="kv"><span>Telefone</span><b class="num">${esc(a.phone || "–")}</b></div><div class="kv"><span>E-mail</span><b>${esc(a.email || "–")}</b></div>
      <div class="form-sec">Histórico recente</div>
      ${acts.length ? `<ul class="tl compact">${acts.map(x => `<li><b>${esc(x.title)}</b>${x.notes && x.kind !== "stage" ? `<div class="body">${esc(x.notes.slice(0, 160))}</div>` : ""}<div class="w">${esc(fmtDateTime(x.created_at))}</div></li>`).join("")}</ul>` : '<div class="muted small">Sem histórico ainda.</div>'}
    </div>
    <div class="drawer-f"><button class="btn" id="dpFull">Abrir ficha completa</button><div class="grow"></div><button class="btn pri" id="dpSave">Salvar</button></div>`;
  const val = () => (Number($("#dpQty", p).value) || 0) * (Number($("#dpUnit", p).value) || 0);
  [$("#dpQty", p), $("#dpUnit", p)].forEach(i => i.oninput = () => { $("#dpVal", p).textContent = money(val()); });
  $("#dpClose", p).onclick = () => { closePanel(); const c = document.querySelector(`[data-id="${id}"],[data-row="${id}"]`); if (c) c.focus(); };
  $("#dpFull", p).onclick = () => ctx.openAccount(id);
  $("#dpLog", p).onclick = () => ctx.logContact(a);
  $("#dpRet", p).onclick = () => ctx.scheduleReturn(a);
  $("#dpProp", p).onclick = () => proposalModal(a.id, ctx, nicheProducts());
  const wa = $("#dpWa", p); if (wa) wa.onclick = () => ctx.contact(a, "whatsapp", ctx.renderTemplate((n.waTemplates.find(x => x.id === "wa-followup") || n.waTemplates[0]).text, a));
  const call = $("#dpCall", p); if (call) call.onclick = () => ctx.contact(a, "call");
  $("#dpSave", p).onclick = async () => {
    const qty = Number($("#dpQty", p).value) || 0, unit = Number($("#dpUnit", p).value) || 0;
    if (qty < 0 || unit < 0) return toast("Valores não podem ser negativos.");
    if (qty !== (Number(a.qty) || 0) || unit !== (Number(a.unit_value) || 0)) upsertAccount({ id: a.id, qty, unit_value: unit });
    const nt = $("#dpNext", p).value.trim(); const nd = $("#dpNextDate", p).value;
    if (nt) { if (!nd) return toast("Escolha a data da próxima ação."); addActivity({ account_id: a.id, niche: a.niche, kind: "task", title: nt, due_date: nd, channel: "" }); }
    const st = Number($("#dpStage", p).value);
    if (st !== a.stage) await requestMove(a.id, st, n, ctx); else { ctx.render(); toast("Salvo."); }
  };
  if (!wasOpen && !keep) $("#dpClose", p).focus();
}
