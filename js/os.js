// M14 CRM — Ordens de serviço e assinatura (nichos com `workOrders`, ex.: Resolve Lá e Reparos).
// Sem migração: a OS e a assinatura ficam na própria conta (custom.os e custom.assinatura), então
// sincronizam com o banco junto com a conta (m14_accounts.custom, RLS da empresa).
// Fotos ficam SÓ neste aparelho (localStorage m14_os_fotos), reduzidas; no banco dependem do Storage (backlog).
// Nada é enviado sozinho: orçamento e confirmação abrem o WhatsApp com clique do usuário.
import { state, niche, nicheAccounts, accountById, upsertAccount, addActivity, updateActivity, createSeries, moveStage, todayIso, nowIso, uid } from "./store.js";
import { esc, $, $$, toast, openModal, confirmBox, ic, fmtDate, download, csvCell } from "./ui.js";
import { accountPicker, bindAccountPicker, resolveAccount, brl, num, sendWa, firstName, company } from "./ops-ui.js";
import { nicheStaff } from "./team.js";

export const OS_STATUS = {
  aberta: { label: "Aberta", cls: "" },
  agendada: { label: "Agendada", cls: "info" },
  aguardando: { label: "Aguardando aprovação", cls: "warn" },
  aprovada: { label: "Aprovada", cls: "info" },
  concluida: { label: "Concluída", cls: "ok" },
  cancelada: { label: "Cancelada", cls: "bad" }
};
const PERIODOS = ["A combinar", "Manhã", "Tarde", "Noite"];
const FOTO_KEY = "m14_os_fotos", CFG_KEY = "m14_os_cfg", TAB_KEY = "m14_os_tab";
const FOTO_MAX = 4;
let filtro = "abertas";

// ---------------------------------------------------------------- configuração e dados
export function osCfg(n) {
  n = n || niche();
  let c = {}; try { c = (JSON.parse(localStorage.getItem(CFG_KEY) || "{}") || {})[n.id] || {}; } catch (e) { c = {}; }
  const base = n.subscription || {};
  return { fee: c.fee != null ? Number(c.fee) : (base.fee != null ? Number(base.fee) : 0), dia: c.dia || base.dueDay || 10, nome: base.name || "Assinatura" };
}
export function setOsCfg(n, patch) {
  let all = {}; try { all = JSON.parse(localStorage.getItem(CFG_KEY) || "{}") || {}; } catch (e) { all = {}; }
  all[n.id] = Object.assign({}, all[n.id] || {}, patch); localStorage.setItem(CFG_KEY, JSON.stringify(all));
}
export function ordersOf(a) { return Array.isArray((a.custom || {}).os) ? a.custom.os : []; }
export function allOrders(n) {
  n = n || niche();
  const out = [];
  nicheAccounts(n.id).forEach(a => ordersOf(a).forEach(o => out.push(Object.assign({ _acc: a }, o))));
  return out.sort((x, y) => (y.num || 0) - (x.num || 0));
}
function nextNum(n) { return allOrders(n).reduce((m, o) => Math.max(m, Number(o.num) || 0), 0) + 1; }
export function osTotals(o) {
  const it = o.itens || [];
  const pecas = it.filter(x => x.tipo === "peca").reduce((s, x) => s + num(x.qtd) * num(x.valor), 0);
  const servicos = it.filter(x => x.tipo !== "peca").reduce((s, x) => s + num(x.qtd) * num(x.valor), 0);
  const coberto = o.coberto ? servicos : 0;
  const r = v => Math.round(v * 100) / 100;
  return { pecas: r(pecas), servicos: r(servicos), coberto: r(coberto), total: r(pecas + servicos - coberto) };
}
function saveOrder(a, o) {
  const list = ordersOf(a).filter(x => x.id !== o.id).concat([stripTmp(o)]).sort((x, y) => (x.num || 0) - (y.num || 0));
  upsertAccount({ id: a.id, custom: Object.assign({}, a.custom || {}, { os: list }) });
}
function stripTmp(o) { const c = Object.assign({}, o); delete c._acc; return c; }
export function subOf(a) { const s = (a.custom || {}).assinatura; return s && typeof s === "object" ? s : null; }
export function subscribers(n) { return nicheAccounts((n || niche()).id).filter(a => { const s = subOf(a); return s && s.status === "ativa"; }); }

// fotos locais
function fotosAll() { try { return JSON.parse(localStorage.getItem(FOTO_KEY) || "{}") || {}; } catch (e) { return {}; } }
export function fotosOf(osId) { return fotosAll()[osId] || []; }
function setFotos(osId, list) {
  const all = fotosAll(); all[osId] = list.slice(0, FOTO_MAX);
  try { localStorage.setItem(FOTO_KEY, JSON.stringify(all)); return true; } catch (e) { toast("Sem espaço neste aparelho para mais fotos."); return false; }
}
function shrink(file) {
  return new Promise((res, rej) => {
    if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) return rej(new Error("tipo"));
    const r = new FileReader();
    r.onload = () => { const img = new Image(); img.onload = () => {
      const k = Math.min(1, 800 / Math.max(img.width, img.height)); const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); res(c.toDataURL("image/jpeg", 0.6)); };
      img.onerror = () => rej(new Error("img")); img.src = r.result; };
    r.onerror = () => rej(new Error("read")); r.readAsDataURL(file);
  });
}

// ---------------------------------------------------------------- regras de negócio (exportadas para teste)
/** Reagenda: guarda o histórico (de, para, motivo) e move a tarefa ligada. */
export function rescheduleOrder(a, o, date, periodo, motivo) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return { ok: false, error: "Informe a nova data." };
  if (date < todayIso()) return { ok: false, error: "A nova data não pode estar no passado." };
  const hist = (o.reagendamentos || []).concat([{ at: nowIso(), de: o.agendada_para || "", para: date, periodo: periodo || o.periodo || "", motivo: (motivo || "").trim() }]);
  const nx = Object.assign({}, o, { agendada_para: date, periodo: periodo || o.periodo, reagendamentos: hist, status: ["aberta", "aprovada"].includes(o.status) ? "agendada" : o.status });
  syncTask(a, nx);
  saveOrder(a, nx);
  addActivity({ account_id: a.id, niche: a.niche, kind: "note", title: `OS ${o.num}: reagendada para ${fmtDate(date)}`, notes: motivo || "", done_at: nowIso() });
  return { ok: true, order: nx };
}
function syncTask(a, o) {
  if (!o.agendada_para || ["concluida", "cancelada"].includes(o.status)) { if (o.task_id) updateActivity(o.task_id, { done_at: nowIso() }); return; }
  const t = o.task_id && state.activities.find(x => x.id === o.task_id && !x.done_at);
  if (t) updateActivity(t.id, { due_date: o.agendada_para, title: `OS ${o.num}: visita técnica (${o.periodo || "a combinar"})` });
  else { const x = addActivity({ account_id: a.id, niche: a.niche, kind: "task", title: `OS ${o.num}: visita técnica (${o.periodo || "a combinar"})`, due_date: o.agendada_para, channel: "Visita" }); o.task_id = x && x.id; }
}
export function quoteText(a, o, n) {
  const t = osTotals(o); const lines = (o.itens || []).filter(x => num(x.qtd) > 0);
  return [`Olá, ${firstName(a.contact_name || a.name)}! Segue o orçamento da OS ${o.num} (${o.servico || "serviço"}):`, ""]
    .concat(lines.map(x => `- ${x.tipo === "peca" ? "Peça" : "Serviço"}: ${x.desc} · ${num(x.qtd)} × ${brl(x.valor)} = ${brl(num(x.qtd) * num(x.valor))}`))
    .concat(["", t.pecas ? `Peças: ${brl(t.pecas)}` : "", t.servicos ? `Serviços: ${brl(t.servicos)}` : "", t.coberto ? `Mão de obra coberta pela assinatura: −${brl(t.coberto)}` : "", `Total: ${brl(t.total)}`,
      o.validade ? `Válido até ${fmtDate(o.validade)}.` : "", "", "Posso confirmar? " + company()]).filter((x, i, arr) => x !== "" || (arr[i - 1] !== "")).join("\n").trim();
}

// ---------------------------------------------------------------- tela
export function renderOS(el, ctx) {
  const n = niche();
  if (!n.workOrders) { el.innerHTML = `<div class="empty boxed">Este nicho não usa ordens de serviço.</div>`; return; }
  let tab = "os"; try { tab = sessionStorage.getItem(TAB_KEY) === "assin" ? "assin" : "os"; } catch (e) { /* ignore */ }
  const cfg = osCfg(n);
  const all = allOrders(n); const t = todayIso();
  const abertas = all.filter(o => !["concluida", "cancelada"].includes(o.status));
  const hoje = all.filter(o => o.agendada_para === t && !["concluida", "cancelada"].includes(o.status));
  const aguard = all.filter(o => o.status === "aguardando");
  const subs = subscribers(n);
  const mrr = Math.round(subs.reduce((s, a) => s + num(subOf(a).fee), 0) * 100) / 100;
  const list = filtro === "hoje" ? hoje : filtro === "aguardando" ? aguard : filtro === "todas" ? all : abertas;
  const tabs = `<div class="tabsbar" role="tablist" aria-label="Ordens de serviço">${[["os", "Ordens de serviço"], ["assin", "Assinantes"]].map(([k, l]) => `<button role="tab" aria-selected="${tab === k}" data-ostab="${k}">${l}</button>`).join("")}</div>`;
  const metrics = `<div class="metrics">
      <div class="metric"><div class="l">OS abertas</div><div class="v" id="osKAbertas">${abertas.length}</div><div class="s">${hoje.length} com visita hoje</div></div>
      <div class="metric"><div class="l">Aguardando aprovação</div><div class="v" id="osKAguard">${aguard.length}</div><div class="s">orçamento enviado</div></div>
      <div class="metric"><div class="l">Assinantes ativos</div><div class="v" id="osKSubs">${subs.length}</div><div class="s">${esc(cfg.nome)} · ${brl(cfg.fee)}/mês</div></div>
      <div class="metric"><div class="l">Receita recorrente</div><div class="v" id="osKMrr">${brl(mrr)}</div><div class="s">assinantes ativos × valor de cada um</div></div></div>`;
  let body;
  if (tab === "os") {
    body = `<div class="row" style="gap:8px;margin-bottom:12px"><div class="seg" aria-label="Filtro">${[["abertas", "Abertas"], ["hoje", "Visita hoje"], ["aguardando", "Aguardando aprovação"], ["todas", "Todas"]].map(([k, l]) => `<button class="${filtro === k ? "on" : ""}" data-osf="${k}">${l}</button>`).join("")}</div>
      <button class="btn" id="osCsv">${ic("download")}CSV</button></div>
      <section class="panel"><div class="panel-b flush">${list.length ? list.map(o => { const tt = osTotals(o); const st = OS_STATUS[o.status] || OS_STATUS.aberta; const ck = o.checklist || []; return `<div class="li os-row" data-os="${o.id}">
        <span class="num os-n">#${o.num}</span><div class="grow" style="min-width:0"><a href="#" class="t" data-osopen="${o.id}">${esc(o._acc.name)}</a>
        <div class="s"><span class="tag ${st.cls}">${st.label}</span><span>${esc(o.servico || "Serviço")}</span>${o.agendada_para ? `<span>${ic("calendar")}${esc(fmtDate(o.agendada_para))} ${esc(o.periodo || "")}</span>` : ""}${o.tecnico ? `<span>${ic("user")}${esc(o.tecnico)}</span>` : ""}${ck.length ? `<span>checklist ${ck.filter(x => x.ok).length}/${ck.length}</span>` : ""}${(o.reagendamentos || []).length ? `<span>${(o.reagendamentos || []).length}× reagendada</span>` : ""}</div></div>
        <div class="os-val">${brl(tt.total)}</div></div>`; }).join("") : `<div class="empty">Nenhuma OS aqui. Use Nova OS para abrir a primeira.</div>`}</div></section>`;
  } else {
    const comSub = nicheAccounts(n.id).filter(a => subOf(a));
    body = `<div class="hint" style="margin-bottom:10px">Valor padrão da assinatura: <b>${brl(cfg.fee)}</b> por mês (ajuste em Valor padrão). As mensalidades viram cobranças em Cobranças, com a régua de lembretes; nada é enviado sozinho.</div>
      <section class="panel"><div class="panel-b flush">${comSub.length ? comSub.map(a => { const s = subOf(a); const nOs = ordersOf(a).length; return `<div class="li" data-sub="${a.id}"><div class="grow" style="min-width:0"><a href="#" class="t" data-open="${a.id}">${esc(a.name)}</a>
        <div class="s"><span class="tag ${s.status === "ativa" ? "ok" : s.status === "pausada" ? "warn" : "bad"}">${esc({ ativa: "Ativa", pausada: "Pausada", cancelada: "Cancelada" }[s.status] || s.status)}</span><span>${brl(s.fee)}/mês</span><span>vence dia ${esc(s.dia)}</span>${s.inicio ? `<span>desde ${esc(fmtDate(s.inicio))}</span>` : ""}<span>${nOs} OS</span>${(a.custom || {}).tipo_imovel ? `<span>${esc(a.custom.tipo_imovel)}</span>` : ""}</div></div>
        ${s.status === "ativa" ? `<button class="btn sm" data-subpause="${a.id}">Pausar</button><button class="btn sm ghost" data-subcancel="${a.id}">Cancelar</button>` : s.status === "pausada" ? `<button class="btn sm" data-subresume="${a.id}">Reativar</button>` : ""}</div>`; }).join("") : `<div class="empty">Nenhum assinante ainda. Use Nova assinatura.</div>`}</div></section>`;
  }
  el.innerHTML = `<div class="page-head"><div><h1>Ordens de serviço</h1><p>${tab === "os" ? "Agendamento, reagendamento, checklist, fotos, peças e serviços, orçamento e conclusão." : "Assinantes, imóvel, mensalidade e situação da assinatura."}</p></div>
      <div class="row">${tab === "assin" ? `<button class="btn" id="osFee">${ic("settings")}Valor padrão</button><button class="btn pri" id="osNewSub">${ic("plus")}Nova assinatura</button>` : `<button class="btn pri" id="osNew">${ic("plus")}Nova OS</button>`}</div></div>
    ${tabs}${metrics}${body}`;
  $$("[data-ostab]", el).forEach(b => b.onclick = () => { try { sessionStorage.setItem(TAB_KEY, b.dataset.ostab); } catch (e) { /* ignore */ } ctx.render(); });
  $$("[data-osf]", el).forEach(b => b.onclick = () => { filtro = b.dataset.osf; ctx.render(); });
  $$("[data-osopen]", el).forEach(b => b.onclick = e => { e.preventDefault(); const o = all.find(x => x.id === b.dataset.osopen); osModal(o._acc.id, o.id, ctx); });
  $$("[data-open]", el).forEach(b => b.onclick = e => { e.preventDefault(); ctx.openAccount(b.dataset.open); });
  const nw = $("#osNew", el); if (nw) nw.onclick = () => osModal(null, null, ctx);
  const ns = $("#osNewSub", el); if (ns) ns.onclick = () => subModal(null, ctx);
  const fe = $("#osFee", el); if (fe) fe.onclick = () => feeModal(n, ctx);
  const cv = $("#osCsv", el); if (cv) cv.onclick = () => {
    if (!list.length) return toast("Nada para exportar.");
    const head = ["os", "cliente", "status", "servico", "agendada_para", "periodo", "tecnico", "reagendamentos", "checklist_ok", "pecas", "servicos", "coberto_assinatura", "total"];
    const rows = list.map(o => { const tt = osTotals(o); const ck = o.checklist || []; return [o.num, o._acc.name, (OS_STATUS[o.status] || {}).label || o.status, o.servico || "", o.agendada_para || "", o.periodo || "", o.tecnico || "", (o.reagendamentos || []).length, ck.filter(x => x.ok).length + "/" + ck.length, tt.pecas, tt.servicos, tt.coberto, tt.total]; });
    download("ordens-de-servico-" + todayIso() + ".csv", "﻿" + [head, ...rows].map(r => r.map(v => csvCell(v, ";")).join(";")).join("\r\n"), "text/csv;charset=utf-8");
  };
  const setSub = (id, status) => { const a = accountById(id); const s = Object.assign({}, subOf(a), { status, historico: (subOf(a).historico || []).concat([{ at: nowIso(), de: subOf(a).status, para: status }]) }); upsertAccount({ id, custom: Object.assign({}, a.custom, { assinatura: s, assinatura_status: { ativa: "Ativa", pausada: "Pausada", cancelada: "Cancelada" }[status] }) }); addActivity({ account_id: id, niche: a.niche, kind: "note", title: "Assinatura: " + status, done_at: nowIso() }); ctx.render(); };
  $$("[data-subpause]", el).forEach(b => b.onclick = () => setSub(b.dataset.subpause, "pausada"));
  $$("[data-subresume]", el).forEach(b => b.onclick = () => setSub(b.dataset.subresume, "ativa"));
  $$("[data-subcancel]", el).forEach(b => b.onclick = async () => { if (await confirmBox("Cancelar a assinatura? As mensalidades já geradas continuam em Cobranças; cancele lá as que não forem mais cobradas.", "Cancelar assinatura")) setSub(b.dataset.subcancel, "cancelada"); });
}

function feeModal(n, ctx) {
  const c = osCfg(n);
  const m = openModal({ title: "Valor padrão da assinatura", size: "sm", body: `<div class="stack">
    <div class="grid g2"><div class="field"><label class="f" for="ofFee">Mensalidade (R$)</label><input class="input" id="ofFee" type="number" min="0" step="0.01" value="${esc(c.fee)}"></div>
      <div class="field"><label class="f" for="ofDia">Dia de vencimento</label><input class="input" id="ofDia" type="number" min="1" max="28" value="${esc(c.dia)}"></div></div>
    <div class="hint">${n.subscription && n.subscription.source ? esc(n.subscription.source) + ". " : ""}Vale para novas assinaturas; quem já assina mantém o próprio valor.</div></div>`,
    footer: `<button class="btn pri" id="ofOk">Salvar</button>` });
  $("#ofOk", m).onclick = () => { const fee = num($("#ofFee", m).value), dia = Math.round(num($("#ofDia", m).value)); if (!(fee > 0)) return toast("Informe um valor maior que zero."); if (!(dia >= 1 && dia <= 28)) return toast("Use um dia de 1 a 28."); setOsCfg(n, { fee, dia }); m.close(); toast("Valor padrão salvo."); ctx.render(); };
}

export function subModal(accId, ctx) {
  const n = niche(); const c = osCfg(n);
  const next = new Date(); next.setMonth(next.getMonth() + 1); const fm = next.getFullYear() + "-" + String(next.getMonth() + 1).padStart(2, "0");
  const m = openModal({ title: "Nova assinatura", size: "sm", body: `<div class="stack">
    ${accountPicker("sbAcc", accId, "Assinante")}
    <div class="grid g2"><div class="field"><label class="f" for="sbTipo">Tipo de imóvel</label><select class="input" id="sbTipo">${["Apartamento", "Casa", "Comercial", "Condomínio (área comum)"].map(o => `<option>${o}</option>`).join("")}</select></div>
      <div class="field"><label class="f" for="sbEnd">Endereço do imóvel</label><input class="input" id="sbEnd" placeholder="Rua, número, bairro"></div></div>
    <div class="grid g2"><div class="field"><label class="f" for="sbFee">Mensalidade (R$)</label><input class="input" id="sbFee" type="number" min="0" step="0.01" value="${esc(c.fee)}"></div>
      <div class="field"><label class="f" for="sbDia">Dia de vencimento</label><input class="input" id="sbDia" type="number" min="1" max="28" value="${esc(c.dia)}"></div></div>
    <div class="grid g2"><div class="field"><label class="f" for="sbFirst">Primeira mensalidade</label><input class="input" id="sbFirst" type="month" value="${fm}"></div>
      <div class="field"><label class="f" for="sbCount">Gerar mensalidades</label><input class="input" id="sbCount" type="number" min="0" max="24" value="12"></div></div>
    <div class="hint">Com 0, só registra a assinatura. As mensalidades aparecem em Cobranças (Pix/boleto conforme a sua configuração).</div></div>`,
    footer: `<button class="btn pri" id="sbOk">Ativar assinatura</button>` });
  bindAccountPicker(m, "sbAcc");
  $("#sbOk", m).onclick = () => {
    const fee = num($("#sbFee", m).value), dia = Math.round(num($("#sbDia", m).value)), count = Math.round(num($("#sbCount", m).value)), first = $("#sbFirst", m).value;
    if (!(fee > 0)) return toast("Informe a mensalidade.");
    if (!(dia >= 1 && dia <= 28)) return toast("Use um dia de 1 a 28.");
    if (!(count >= 0 && count <= 24)) return toast("Gere de 0 a 24 mensalidades.");
    if (count && !/^\d{4}-\d{2}$/.test(first)) return toast("Informe o mês da primeira mensalidade.");
    const id = resolveAccount(m, "sbAcc"); if (!id) return;
    const a = accountById(id);
    if (subOf(a) && subOf(a).status === "ativa") return toast("Este cliente já tem assinatura ativa.");
    const s = { status: "ativa", fee, dia, inicio: todayIso(), plano: c.nome, historico: [{ at: nowIso(), de: "", para: "ativa" }] };
    if (count) s.serie_id = createSeries({ niche: a.niche, account_id: a.id, description: c.nome + " · " + a.name, amount: fee, dueDay: dia, firstMonth: first, count, method: "pix" })[0].series_id;
    const custom = Object.assign({}, a.custom || {}, { assinatura: s, tipo_imovel: $("#sbTipo", m).value, assinatura_status: "Ativa" });
    const patch = { id, custom }; const end = $("#sbEnd", m).value.trim(); if (end) patch.address = end;
    upsertAccount(patch);
    addActivity({ account_id: id, niche: a.niche, kind: "note", title: `Assinatura ativada: ${brl(fee)}/mês`, done_at: nowIso() });
    if (n.subscription && a.stage !== 6) moveStage(id, 6);   // assinatura ativa = cliente (fase final do funil)
    m.close(); toast(count ? `Assinatura ativa e ${count} mensalidades em Cobranças.` : "Assinatura ativa."); ctx.render();
  };
}

const CK_DEFAULT = ["Conferir o problema com o cliente", "Proteger o local (forro, piso)", "Testar depois do serviço", "Limpar e recolher material", "Mostrar o resultado ao cliente"];

export function osModal(accId, osId, ctx) {
  const n = niche();
  const a0 = accId ? accountById(accId) : null;
  const ex = a0 && osId ? ordersOf(a0).find(o => o.id === osId) : null;
  const o = ex ? JSON.parse(JSON.stringify(ex)) : { id: uid(), num: nextNum(n), criada_em: nowIso(), status: "aberta", servico: "", periodo: "A combinar", checklist: (n.osChecklist || CK_DEFAULT).map(t => ({ t, ok: false })), itens: [], reagendamentos: [], coberto: !!(a0 && subOf(a0) && subOf(a0).status === "ativa"), validade: "" };
  if (!o.validade) { const d = new Date(); d.setDate(d.getDate() + 10); o.validade = d.toISOString().slice(0, 10); }
  const staff = nicheStaff().map(s => s.name).filter(Boolean);
  let fotos = ex ? fotosOf(o.id).slice() : [];
  const itemRow = (x, i) => `<tr data-i="${i}"><td><select class="input sm" data-k="tipo"><option value="servico" ${x.tipo !== "peca" ? "selected" : ""}>Serviço</option><option value="peca" ${x.tipo === "peca" ? "selected" : ""}>Peça</option></select></td>
    <td><input class="input sm" data-k="desc" value="${esc(x.desc || "")}" placeholder="Descrição"></td><td><input class="input sm" data-k="qtd" type="number" min="0" step="1" value="${esc(x.qtd ?? 1)}" style="width:64px"></td>
    <td><input class="input sm" data-k="valor" type="number" min="0" step="0.01" value="${esc(x.valor ?? "")}" style="width:96px"></td><td><button class="icon-btn" data-rmi="${i}" aria-label="Remover item">${ic("x")}</button></td></tr>`;
  const m = openModal({ title: ex ? `OS ${o.num} · ${a0.name}` : `Nova OS ${o.num}`, size: "lg", body: `<div class="stack os-modal">
    ${ex ? `<div class="row" style="gap:8px"><span class="tag ${(OS_STATUS[o.status] || {}).cls}" id="osStTag">${(OS_STATUS[o.status] || OS_STATUS.aberta).label}</span>${a0 && subOf(a0) && subOf(a0).status === "ativa" ? `<span class="tag ok">Assinante</span>` : ""}<span class="muted small">aberta em ${esc(fmtDate(String(o.criada_em).slice(0, 10)))}</span></div>` : accountPicker("osAcc", accId, "Cliente")}
    <div class="grid g3"><div class="field" style="grid-column:span 2"><label class="f" for="osServ">Serviço</label><input class="input" id="osServ" value="${esc(o.servico)}" placeholder="Ex.: trocar resistência do chuveiro"></div>
      <div class="field"><label class="f" for="osTec">Técnico</label><input class="input" id="osTec" list="osTecList" value="${esc(o.tecnico || "")}"><datalist id="osTecList">${staff.map(s => `<option value="${esc(s)}">`).join("")}</datalist></div></div>
    <div class="grid g3"><div class="field"><label class="f" for="osDate">Data da visita</label><input class="input" id="osDate" type="date" value="${esc(o.agendada_para || "")}" ${ex && o.agendada_para ? "disabled" : ""}></div>
      <div class="field"><label class="f" for="osPer">Período</label><select class="input" id="osPer" ${ex && o.agendada_para ? "disabled" : ""}>${PERIODOS.map(p => `<option ${o.periodo === p ? "selected" : ""}>${p}</option>`).join("")}</select></div>
      <div class="field"><label class="f">&nbsp;</label>${ex && o.agendada_para ? `<button class="btn" id="osResch">${ic("calendar")}Reagendar</button>` : `<span class="hint">Com data, vira tarefa na Agenda.</span>`}</div></div>
    ${(o.reagendamentos || []).length ? `<div class="hint" id="osReschHist">Reagendamentos: ${(o.reagendamentos || []).map(r => `${esc(fmtDate(r.de) || "sem data")} → ${esc(fmtDate(r.para))}${r.motivo ? " (" + esc(r.motivo) + ")" : ""}`).join("; ")}</div>` : ""}
    <div class="field"><label class="f" for="osDiag">Diagnóstico / observações</label><textarea class="input" id="osDiag" rows="2">${esc(o.diagnostico || "")}</textarea></div>
    <div><div class="f">Checklist</div><ul class="plain os-ck" id="osCk">${(o.checklist || []).map((x, i) => `<li><label><input type="checkbox" data-ck="${i}" ${x.ok ? "checked" : ""}> ${esc(x.t)}</label></li>`).join("")}</ul>
      <div class="row" style="gap:6px"><input class="input sm" id="osCkNew" placeholder="Novo item do checklist" style="flex:1"><button class="btn sm" id="osCkAdd">${ic("plus")}Item</button></div></div>
    <div><div class="f">Peças e serviços</div><div class="table-wrap"><table class="tbl os-items"><thead><tr><th>Tipo</th><th>Descrição</th><th>Qtd</th><th>Valor (R$)</th><th></th></tr></thead><tbody id="osItems">${(o.itens || []).map(itemRow).join("")}</tbody></table></div>
      <div class="row" style="gap:6px;margin-top:6px"><button class="btn sm" id="osAddServ">${ic("plus")}Serviço</button><button class="btn sm" id="osAddPeca">${ic("plus")}Peça</button>
        <label class="small" style="margin-left:auto"><input type="checkbox" id="osCob" ${o.coberto ? "checked" : ""}> Mão de obra coberta pela assinatura</label></div>
      <div class="os-tot" id="osTot"></div>
      <div class="grid g3"><div class="field"><label class="f" for="osVal">Orçamento válido até</label><input class="input" id="osVal" type="date" value="${esc(o.validade || "")}"></div></div></div>
    <div><div class="f">Fotos <span class="muted small">(até ${FOTO_MAX}; ficam só neste aparelho)</span></div><div class="os-fotos" id="osFotos"></div>
      <input type="file" id="osFotoIn" accept="image/png,image/jpeg,image/webp" multiple class="input sm"></div>
  </div>`,
    footer: `${ex ? `<button class="btn" id="osWa">${ic("chat")}Enviar orçamento</button><button class="btn" id="osAprov">${ic("check")}Cliente aprovou</button><button class="btn" id="osDone">${ic("checklist")}Concluir</button><button class="btn ghost" id="osCancel">Cancelar OS</button>` : ""}<button class="btn pri" id="osSave">Salvar</button>` });
  if (!ex) { bindAccountPicker(m, "osAcc"); $("#osAcc", m).addEventListener("change", () => { const a = accountById($("#osAcc", m).value); const sub = a && subOf(a); $("#osCob", m).checked = !!(sub && sub.status === "ativa"); tot(); }); }

  const readItems = () => $$("#osItems tr", m).map(tr => ({ tipo: $('[data-k="tipo"]', tr).value, desc: $('[data-k="desc"]', tr).value.trim(), qtd: num($('[data-k="qtd"]', tr).value), valor: num($('[data-k="valor"]', tr).value) }));
  const collect = () => {
    o.servico = $("#osServ", m).value.trim(); o.tecnico = $("#osTec", m).value.trim(); o.diagnostico = $("#osDiag", m).value.trim();
    if (!$("#osDate", m).disabled) { o.agendada_para = $("#osDate", m).value || ""; o.periodo = $("#osPer", m).value; }
    o.checklist = $$("[data-ck]", m).map((c, i) => ({ t: o.checklist[i].t, ok: c.checked }));
    o.itens = readItems(); o.coberto = $("#osCob", m).checked; o.validade = $("#osVal", m).value;
  };
  const tot = () => { collect(); const t = osTotals(o); $("#osTot", m).innerHTML = `<span>Peças <b>${brl(t.pecas)}</b></span><span>Serviços <b>${brl(t.servicos)}</b></span>${t.coberto ? `<span>Coberto <b>−${brl(t.coberto)}</b></span>` : ""}<span class="os-total">Total <b id="osTotal">${brl(t.total)}</b></span>`; };
  const bindItems = () => { $$("#osItems input, #osItems select", m).forEach(x => x.oninput = x.onchange = tot); $$("[data-rmi]", m).forEach(b => b.onclick = () => { collect(); o.itens.splice(Number(b.dataset.rmi), 1); $("#osItems", m).innerHTML = o.itens.map(itemRow).join(""); bindItems(); tot(); }); };
  const addItem = tipo => { collect(); o.itens.push({ tipo, desc: "", qtd: 1, valor: "" }); $("#osItems", m).innerHTML = o.itens.map(itemRow).join(""); bindItems(); tot(); const last = $$("#osItems tr", m).pop(); if (last) $('[data-k="desc"]', last).focus(); };
  $("#osAddServ", m).onclick = () => addItem("servico"); $("#osAddPeca", m).onclick = () => addItem("peca");
  $("#osCob", m).onchange = tot; bindItems(); tot();
  $("#osCkAdd", m).onclick = () => { const v = $("#osCkNew", m).value.trim(); if (!v) return; collect(); o.checklist.push({ t: v, ok: false }); $("#osCk", m).innerHTML = o.checklist.map((x, i) => `<li><label><input type="checkbox" data-ck="${i}" ${x.ok ? "checked" : ""}> ${esc(x.t)}</label></li>`).join(""); $("#osCkNew", m).value = ""; };
  const drawFotos = () => { $("#osFotos", m).innerHTML = fotos.map((f, i) => `<figure><img src="${f}" alt="Foto ${i + 1} da OS"><button class="icon-btn" data-rmf="${i}" aria-label="Remover foto">${ic("x")}</button></figure>`).join("") || `<span class="muted small">Sem fotos.</span>`; $$("[data-rmf]", m).forEach(b => b.onclick = () => { fotos.splice(Number(b.dataset.rmf), 1); drawFotos(); }); };
  drawFotos();
  $("#osFotoIn", m).onchange = async e => { for (const f of Array.from(e.target.files || [])) { if (fotos.length >= FOTO_MAX) { toast(`Até ${FOTO_MAX} fotos por OS.`); break; } try { fotos.push(await shrink(f)); } catch (err) { toast("Use foto PNG, JPG ou WEBP."); } } e.target.value = ""; drawFotos(); };

  const persist = () => {
    collect();
    let a = a0;
    if (!a) { const id = resolveAccount(m, "osAcc"); if (!id) return null; a = accountById(id); if (!ex && subOf(a) && subOf(a).status === "ativa" && !o.coberto && !o.itens.length) o.coberto = true; }
    if (!o.servico) { toast("Descreva o serviço."); return null; }
    if (o.itens.some(x => !x.desc)) { toast("Preencha a descrição de cada peça ou serviço."); return null; }
    if (o.itens.some(x => x.qtd < 0 || x.valor < 0)) { toast("Quantidade e valor não podem ser negativos."); return null; }
    if (!ex && o.agendada_para && o.agendada_para < todayIso()) { toast("A data da visita não pode estar no passado."); return null; }
    if (o.status === "aberta" && o.agendada_para) o.status = "agendada";
    syncTask(a, o);
    if (!setFotos(o.id, fotos)) return null;
    saveOrder(a, o);
    if (!ex) addActivity({ account_id: a.id, niche: a.niche, kind: "note", title: `OS ${o.num} aberta: ${o.servico}`, done_at: nowIso() });
    return accountById(a.id);
  };
  $("#osSave", m).onclick = () => { if (persist()) { m.close(); toast(`OS ${o.num} salva.`); ctx.render(); } };
  if (!ex) return;
  const rs = $("#osResch", m); if (rs) rs.onclick = () => {
    const r = openModal({ title: `Reagendar OS ${o.num}`, size: "sm", body: `<div class="stack"><div class="hint">Hoje: ${esc(fmtDate(o.agendada_para))} (${esc(o.periodo || "")})</div>
      <div class="grid g2"><div class="field"><label class="f" for="rsDate">Nova data</label><input class="input" id="rsDate" type="date" min="${todayIso()}"></div>
      <div class="field"><label class="f" for="rsPer">Período</label><select class="input" id="rsPer">${PERIODOS.map(p => `<option ${o.periodo === p ? "selected" : ""}>${p}</option>`).join("")}</select></div></div>
      <div class="field"><label class="f" for="rsWhy">Motivo</label><input class="input" id="rsWhy" placeholder="Ex.: cliente pediu outro dia"></div></div>`, footer: `<button class="btn pri" id="rsOk">Reagendar</button>` });
    $("#rsOk", r).onclick = () => { collect(); const out = rescheduleOrder(accountById(a0.id), o, $("#rsDate", r).value, $("#rsPer", r).value, $("#rsWhy", r).value); if (!out.ok) return toast(out.error); r.close(); m.close(); toast(`OS ${o.num} reagendada para ${fmtDate(out.order.agendada_para)}.`); ctx.render(); };
  };
  $("#osWa", m).onclick = () => { const a = persist(); if (!a) return; if (!o.itens.length) return toast("Inclua peças ou serviços antes de enviar o orçamento."); if (sendWa(a, quoteText(a, o, n), `Orçamento da OS ${o.num}`)) { o.status = "aguardando"; o.orcamento_enviado_em = nowIso(); saveOrder(accountById(a.id), o); m.close(); ctx.render(); } };
  $("#osAprov", m).onclick = () => { const a = persist(); if (!a) return; o.status = o.agendada_para ? "agendada" : "aprovada"; o.aprovado_em = nowIso(); saveOrder(a, o); addActivity({ account_id: a.id, niche: a.niche, kind: "note", title: `OS ${o.num}: orçamento aprovado (${brl(osTotals(o).total)})`, done_at: nowIso() }); m.close(); toast("Aprovação registrada."); ctx.render(); };
  $("#osCancel", m).onclick = async () => { if (!(await confirmBox(`Cancelar a OS ${o.num}?`, "Cancelar OS"))) return; const a = persist(); if (!a) return; o.status = "cancelada"; syncTask(a, o); saveOrder(accountById(a.id), o); m.close(); ctx.render(); };
  $("#osDone", m).onclick = async () => {
    collect();
    const falta = (o.checklist || []).filter(x => !x.ok).length;
    if (falta && !(await confirmBox(`${falta} ${falta === 1 ? "item do checklist está" : "itens do checklist estão"} sem marcar. Concluir assim mesmo?`, "Concluir"))) return;
    const a = persist(); if (!a) return;
    const total = osTotals(o).total;
    o.status = "concluida"; o.concluida_em = nowIso(); syncTask(a, o);
    if (total > 0 && await confirmBox(`Gerar cobrança de ${brl(total)} em Cobranças?`, "Gerar cobrança")) {
      const d = new Date(); const fm = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
      const ch = createSeries({ niche: a.niche, account_id: a.id, description: `OS ${o.num}: ${o.servico}`, amount: total, dueDay: Math.min(28, d.getDate()), firstMonth: fm, count: 1, method: "pix" })[0];
      o.cobranca_id = ch && ch.id;
    }
    saveOrder(accountById(a.id), o);
    addActivity({ account_id: a.id, niche: a.niche, kind: "note", title: `OS ${o.num} concluída`, done_at: nowIso() });
    m.close(); toast(`OS ${o.num} concluída.`); ctx.render();
  };
}
