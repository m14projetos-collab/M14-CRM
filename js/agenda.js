// M14 CRM — Agenda de atendimentos: serviços, horários de atendimento, agendamentos e link para o cliente agendar sozinho.
// Local-first. Com banco, sincroniza com m14_services, m14_availability, m14_appointments e m14_booking_links;
// a página pública agendar.html usa as funções m14_public_* (servidor confere horário livre e consentimento).
import { state, niche, items, itemById, putItem, delItem, accountById, upsertCharge, addActivity, ensureTask, todayIso, nowIso, sync, upsertAccount, onlyDigits } from "./store.js";
import { esc, $, $$, fmtDate, toast, openModal, confirmBox, openExternal, ic, moneyShort } from "./ui.js";
import { accountPicker, bindAccountPicker, resolveAccount, brl, num, sendWa, firstName, company } from "./ops-ui.js";
import { WEEKDAYS, isoDay, toMin, fromMin, localDate, overlaps, freeSlots } from "./booking-core.js";
import { b64url } from "./campaigns.js";
import { bindM14, m14Button } from "./agent-m14.js";

export const APPT_STATUS = {
  pendente: { label: "A confirmar", cls: "warn" }, confirmado: { label: "Confirmado", cls: "" }, em_andamento: { label: "Em andamento", cls: "" },
  concluido: { label: "Concluído", cls: "ok" }, cancelado: { label: "Cancelado", cls: "" }, nao_compareceu: { label: "Não compareceu", cls: "bad" }
};
let weekOffset = 0;

// ---------------------------------------------------------------- dados
export function nicheServices(all) { const nid = state.activeNiche; return items("services").filter(s => (s.niche === nid || !s.niche) && (all || s.active !== false)); }
export function nicheAppointments() {
  const ids = new Set(state.accounts.filter(a => a.niche === state.activeNiche).map(a => a.id));
  return items("appointments").filter(x => ids.has(x.account_id));
}
export function accountAppointments(accId) { return items("appointments").filter(x => x.account_id === accId).sort((a, b) => String(b.starts_at).localeCompare(String(a.starts_at))); }
function bookingLink() { return items("bookingLinks").find(b => b.niche === state.activeNiche) || null; }
function weekStart(off) { const d = new Date(); d.setHours(0, 0, 0, 0); const wd = (d.getDay() + 6) % 7; d.setDate(d.getDate() - wd + 7 * off); return d; }
function hm(iso) { const d = new Date(iso); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); }
function dayLabel(d) { return WEEKDAYS[d.getDay()].slice(0, 3) + " " + String(d.getDate()).padStart(2, "0") + "/" + String(d.getMonth() + 1).padStart(2, "0"); }

/** Link público de agendamento (config no #hash; com banco leva a URL e a chave PÚBLICA). */
export function bookingUrl(b) {
  const sb = sync.configured() ? sync.cfg() : null;
  const cfg = { v: 1, t: b.token, n: b.niche, org: (b.page && b.page.org) || state.profile.company || "", title: b.title || "", color: (state.brand && state.brand.color) || niche().color || "" };
  if (sb && sb.url && sb.key) cfg.sb = { u: sb.url, k: sb.key };
  return location.href.replace(/[#?].*$/, "").replace(/[^/]*$/, "") + "agendar.html#" + b64url(JSON.stringify(cfg));
}
function token() { const b = new Uint8Array(18); crypto.getRandomValues(b); return Array.from(b, x => x.toString(16).padStart(2, "0")).join(""); }

/** Modo local: pedidos feitos em agendar.html neste navegador. */
const INBOX = "m14_booking_inbox";
export function drainBookingInbox() {
  let list = []; try { list = JSON.parse(localStorage.getItem(INBOX) || "[]"); } catch (e) { list = []; }
  if (!Array.isArray(list) || !list.length) return 0;
  let k = 0;
  list.forEach(r => {
    const link = items("bookingLinks").find(b => b.token === r.t && b.active !== false);
    const svc = link && itemById("services", r.service_id);
    if (!link || !svc || !r.consent) return;
    const start = new Date(r.starts_at), end = new Date(start.getTime() + (Number(svc.duration_min) || 60) * 60000);
    if (isNaN(start) || overlaps(items("appointments"), start, end)) return;
    const ph = onlyDigits(r.phone).slice(-9);
    let acc = state.accounts.find(a => a.niche === link.niche && ph.length >= 8 && onlyDigits(a.phone).slice(-9) === ph);
    if (!acc) acc = upsertAccount({ niche: link.niche, name: String(r.name || "").slice(0, 120), phone: String(r.phone || "").slice(0, 30), email: String(r.email || "").slice(0, 160),
      address: String(r.address || "").slice(0, 200), stage: 1, source: "Agendamento online", consent_lgpd: true, consent_at: r.at || nowIso(), consent_source: "Página de agendamento",
      custom: {}, ...(r.whatsapp_optin ? { whatsapp_optin: true, whatsapp_optin_at: r.at || nowIso(), whatsapp_optin_source: "Página de agendamento" } : {}) });
    const ap = putItem("appointments", { account_id: acc.id, service_id: svc.id, starts_at: start.toISOString(), ends_at: end.toISOString(), status: "pendente", source: "autoagendamento",
      address: String(r.address || "").slice(0, 200), price: svc.price ?? null, notes: String(r.notes || "").slice(0, 500) });
    ensureTask(acc.id, "Confirmar agendamento de " + fmtDate(isoDay(start)) + " " + hm(ap.starts_at), 0, "WhatsApp");
    k++;
  });
  try { localStorage.removeItem(INBOX); } catch (e) { /* ignore */ }
  return k;
}

// ---------------------------------------------------------------- tela
export function renderAtendimentos(el, ctx) {
  const n = niche();
  const ws = weekStart(weekOffset);
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(ws); d.setDate(ws.getDate() + i); return d; });
  const we = new Date(ws); we.setDate(ws.getDate() + 7);
  const all = nicheAppointments();
  const week = all.filter(a => new Date(a.starts_at) >= ws && new Date(a.starts_at) < we).sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
  const today = todayIso();
  const todayList = all.filter(a => isoDay(new Date(a.starts_at)) === today && a.status !== "cancelado");
  const pending = all.filter(a => a.status === "pendente" && new Date(a.ends_at) >= new Date()).sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
  const prev = week.filter(a => !["cancelado", "nao_compareceu"].includes(a.status)).reduce((s, a) => s + num(a.price), 0);
  const svcs = nicheServices(true);
  const link = bookingLink();
  const hasHours = items("availability").some(r => r.active !== false);
  el.innerHTML = `
    <div class="page-head"><div><h1>Agenda de atendimentos</h1><p>Serviços, visitas e horários de ${esc(n.name)}. O cliente pode escolher um horário livre pelo link de agendamento.</p></div>
      <div class="row">${m14Button()}<button class="btn" id="agSvc">${ic("layers")}Serviços</button><button class="btn" id="agHours">${ic("clock")}Horários</button><button class="btn" id="agLink">${ic("globe")}Link de agendamento</button><button class="btn pri" id="agNew">${ic("plus")}Novo agendamento</button></div></div>
    ${!svcs.length || !hasHours ? `<div class="notice" style="margin-bottom:16px">Para começar: ${!svcs.length ? `cadastre os <a href="#" data-go-svc>serviços</a>` : ""}${!svcs.length && !hasHours ? " e " : ""}${!hasHours ? `defina os <a href="#" data-go-hours>horários de atendimento</a>` : ""}. Depois é só criar o link de agendamento e divulgar.</div>` : ""}
    <div class="metrics">
      <div class="metric"><div class="l">Hoje</div><div class="v">${todayList.length}</div><div class="s">${todayList.length === 1 ? "atendimento" : "atendimentos"}</div></div>
      <div class="metric"><div class="l">Nesta semana</div><div class="v">${week.filter(a => a.status !== "cancelado").length}</div><div class="s">${dayLabel(days[0])} a ${dayLabel(days[6])}</div></div>
      <div class="metric"><div class="l">A confirmar</div><div class="v ${pending.length ? "bad" : ""}">${pending.length}</div><div class="s">${pending.filter(a => a.source === "autoagendamento").length} pelo link</div></div>
      <div class="metric"><div class="l">Previsto na semana</div><div class="v">${moneyShort(prev)}</div><div class="s">soma dos preços dos atendimentos</div></div>
    </div>
    ${pending.length ? `<section class="panel" style="margin-top:16px"><div class="panel-h"><h3>A confirmar</h3><span class="meta">${pending.length}</span></div><div class="panel-b flush">
      ${pending.slice(0, 8).map(a => { const acc = accountById(a.account_id); const s = itemById("services", a.service_id); return `<div class="li"><span class="tag day">${hm(a.starts_at)}</span><div class="grow" style="min-width:0"><div class="t">${esc(acc ? acc.name : "Sem cliente")}</div><div class="s">${esc(fmtDate(isoDay(new Date(a.starts_at))))}, ${esc(s ? s.name : "Atendimento")}${a.source === "autoagendamento" ? ", pelo link" : ""}</div></div>
        <button class="btn sm wa" data-apwa="${a.id}">${ic("chat")}Confirmar pelo WhatsApp</button><button class="btn sm" data-apok="${a.id}">${ic("check")}Confirmado</button></div>`; }).join("")}</div></section>` : ""}
    <section class="panel" style="margin-top:16px"><div class="panel-h wrap"><h3>Semana</h3>
      <div class="row" style="gap:6px"><button class="icon-btn" id="agPrev" aria-label="Semana anterior" title="Semana anterior">${ic("chevron", "left")}</button><button class="btn sm" id="agToday">Hoje</button><button class="icon-btn" id="agNext" aria-label="Próxima semana" title="Próxima semana">${ic("chevron", "right")}</button></div></div>
      <div class="panel-b"><div class="week">${days.map(d => { const k = isoDay(d); const l = week.filter(a => isoDay(new Date(a.starts_at)) === k);
        return `<div class="wday ${k === today ? "today" : ""}"><div class="wday-h"><span>${dayLabel(d)}</span><button class="icon-btn sm" data-addday="${k}" aria-label="Agendar em ${dayLabel(d)}" title="Agendar neste dia">${ic("plus")}</button></div>
          ${l.length ? l.map(apCard).join("") : '<div class="wempty">Livre</div>'}</div>`; }).join("")}</div></div></section>`;
  $("#agNew", el).onclick = () => apptModal(null, {}, ctx);
  bindM14(el, n, {
    title: "Atendimentos",
    analysis: "Resuma as prioridades da agenda, indicando o que confirmar, como reduzir faltas e quando organizar remarcações. Evite supor capacidade, horários ou pessoas.",
    message: "Escreva um rascunho curto para confirmar ou remarcar atendimento, com campos editáveis entre colchetes para nome, data e horário.",
    metrics: () => ({ hoje: todayList.length, aConfirmar: pending.length,
      semanaExibida: Object.fromEntries(Object.keys(APPT_STATUS).map(status => [status, week.filter(a => a.status === status).length])) })
  });
  $("#agSvc", el).onclick = () => servicesModal(ctx);
  $("#agHours", el).onclick = () => hoursModal(ctx);
  $("#agLink", el).onclick = () => linkModal(ctx);
  const gs = $("[data-go-svc]", el); if (gs) gs.onclick = e => { e.preventDefault(); servicesModal(ctx); };
  const gh = $("[data-go-hours]", el); if (gh) gh.onclick = e => { e.preventDefault(); hoursModal(ctx); };
  $("#agPrev", el).onclick = () => { weekOffset--; ctx.render(); };
  $("#agNext", el).onclick = () => { weekOffset++; ctx.render(); };
  $("#agToday", el).onclick = () => { weekOffset = 0; ctx.render(); };
  $$("[data-addday]", el).forEach(b => b.onclick = () => apptModal(null, { day: b.dataset.addday }, ctx));
  $$("[data-ap]", el).forEach(b => b.onclick = () => apptModal(b.dataset.ap, {}, ctx));
  $$("[data-apok]", el).forEach(b => b.onclick = () => { putItem("appointments", { id: b.dataset.apok, status: "confirmado" }); toast("Agendamento confirmado."); ctx.render(); });
  $$("[data-apwa]", el).forEach(b => b.onclick = () => { const a = itemById("appointments", b.dataset.apwa); if (a && confirmWa(a)) ctx.render(); });
}

function apCard(a) {
  const acc = accountById(a.account_id); const s = itemById("services", a.service_id); const S = APPT_STATUS[a.status] || APPT_STATUS.pendente;
  return `<button class="apcard st-${a.status}" data-ap="${a.id}"><span class="apt">${hm(a.starts_at)}–${hm(a.ends_at)}</span><span class="apn">${esc(acc ? acc.name : "Sem cliente")}</span>
    <span class="aps">${esc(s ? s.name : "Atendimento")}</span>${a.status !== "confirmado" ? `<span class="tag ${S.cls}">${S.label}</span>` : ""}</button>`;
}

function apptText(a, kind) {
  const acc = accountById(a.account_id) || {}; const s = itemById("services", a.service_id);
  const when = fmtDate(isoDay(new Date(a.starts_at))) + " às " + hm(a.starts_at);
  const who = firstName(acc.contact_name) || firstName(acc.name) || "tudo bem";
  const where = a.address ? " Endereço: " + a.address + "." : "";
  if (kind === "lembrete") return `Olá, ${who}! Lembrete da ${company()}: ${s ? s.name : "seu atendimento"} amanhã, ${when}.${where} Se precisar remarcar, é só responder.`;
  return `Olá, ${who}! Aqui é da ${company()}. Confirmando ${s ? s.name.toLowerCase() : "o atendimento"} em ${when}.${where} Podemos confirmar?`;
}
function confirmWa(a, kind) {
  const acc = accountById(a.account_id);
  if (!sendWa(acc, apptText(a, kind), kind === "lembrete" ? "Lembrete de agendamento" : "Confirmação de agendamento")) return false;
  toast("Mensagem aberta no WhatsApp e registrada na ficha."); return true;
}

// ---------------------------------------------------------------- modais
export function apptModal(id, prefill, ctx) {
  const ex = id ? itemById("appointments", id) : null;
  const svcs = nicheServices(!!ex);
  const s0 = ex ? itemById("services", ex.service_id) : svcs[0];
  const day = ex ? isoDay(new Date(ex.starts_at)) : (prefill.day || todayIso());
  const acc0 = ex ? accountById(ex.account_id) : (prefill.account_id ? accountById(prefill.account_id) : null);
  const m = openModal({ title: ex ? "Agendamento" : "Novo agendamento", size: "sm", body: `<div class="stack">
    ${accountPicker("apAcc", ex ? ex.account_id : prefill.account_id)}
    <div class="field"><label class="f" for="apSvc">Serviço</label><select class="input" id="apSvc"><option value="">Sem serviço do catálogo</option>${svcs.map(s => `<option value="${s.id}" ${s0 && s0.id === s.id ? "selected" : ""}>${esc(s.name)}${s.price != null ? " · " + brl(s.price) : ""}</option>`).join("")}</select></div>
    <div class="grid g3"><div class="field"><label class="f" for="apDay">Data</label><input class="input" id="apDay" type="date" value="${day}"></div>
      <div class="field"><label class="f" for="apTime">Início</label><input class="input" id="apTime" type="time" step="300" value="${ex ? hm(ex.starts_at) : (prefill.time || "09:00")}"></div>
      <div class="field"><label class="f" for="apDur">Duração (min)</label><input class="input" id="apDur" type="number" min="5" step="5" value="${ex ? Math.round((new Date(ex.ends_at) - new Date(ex.starts_at)) / 60000) : (s0 ? s0.duration_min : 60)}"></div></div>
    <div id="apFree" class="hint"></div>
    <div class="grid g2"><div class="field"><label class="f" for="apPrice">Preço (R$)</label><input class="input" id="apPrice" type="number" min="0" step="0.01" value="${ex ? esc(ex.price ?? "") : (s0 && s0.price != null ? s0.price : "")}"></div>
      <div class="field"><label class="f" for="apSt">Situação</label><select class="input" id="apSt">${Object.entries(APPT_STATUS).map(([k, v]) => `<option value="${k}" ${(ex ? ex.status : "confirmado") === k ? "selected" : ""}>${v.label}</option>`).join("")}</select></div></div>
    <div class="field"><label class="f" for="apAddr">Endereço do atendimento</label><input class="input" id="apAddr" value="${esc(ex ? ex.address || "" : (acc0 && acc0.address) || "")}" placeholder="Rua, número, bairro"></div>
    <div class="field"><label class="f" for="apNotes">Observações</label><textarea class="input" id="apNotes" rows="2">${esc(ex ? ex.notes || "" : "")}</textarea></div>
  </div>`, footer: `${ex ? `<button class="btn danger" id="apDel">Excluir</button><button class="btn wa" id="apWa">${ic("chat")}WhatsApp</button>${ex.status !== "concluido" ? `<button class="btn" id="apDone">${ic("check")}Concluir e cobrar</button>` : ""}<div class="grow"></div>` : ""}<button class="btn pri" id="apSave">Salvar</button>` });
  bindAccountPicker(m, "apAcc");
  const svcSel = $("#apSvc", m);
  const showFree = () => {
    const s = itemById("services", svcSel.value); const dur = num($("#apDur", m).value) || (s ? s.duration_min : 60);
    const list = freeSlots({ day: $("#apDay", m).value, durationMin: dur, availability: items("availability"), appointments: items("appointments").filter(a => !ex || a.id !== ex.id), minNoticeH: 0, daysAhead: 400, now: new Date(new Date().setHours(0, 0, 0, 0)) });
    $("#apFree", m).innerHTML = items("availability").length ? (list.length ? "Livres neste dia: " + list.slice(0, 12).map(t => `<a href="#" data-slot="${t}">${t}</a>`).join(" ") : "Sem horário livre neste dia dentro do horário de atendimento.") : "";
    $$("[data-slot]", m).forEach(x => x.onclick = e => { e.preventDefault(); $("#apTime", m).value = x.dataset.slot; });
  };
  svcSel.onchange = () => { const s = itemById("services", svcSel.value); if (s) { $("#apDur", m).value = s.duration_min || 60; if (s.price != null) $("#apPrice", m).value = s.price; } showFree(); };
  $("#apDay", m).onchange = showFree; showFree();
  const collect = () => {
    const accId = resolveAccount(m, "apAcc"); if (!accId) return null;
    const dayV = $("#apDay", m).value, t = $("#apTime", m).value, dur = Math.round(num($("#apDur", m).value));
    if (!dayV || !t) { toast("Informe data e hora."); return null; }
    if (!(dur >= 5)) { toast("Duração mínima de 5 minutos."); return null; }
    const st = localDate(dayV, t), en = new Date(st.getTime() + dur * 60000);
    const pr = $("#apPrice", m).value;
    return { account_id: accId, service_id: svcSel.value || null, starts_at: st.toISOString(), ends_at: en.toISOString(), status: $("#apSt", m).value,
      price: pr === "" ? null : num(pr), address: $("#apAddr", m).value.trim(), notes: $("#apNotes", m).value.trim() };
  };
  $("#apSave", m).onclick = async () => {
    const d = collect(); if (!d) return;
    if (!["cancelado", "nao_compareceu"].includes(d.status) && overlaps(items("appointments"), new Date(d.starts_at), new Date(d.ends_at), ex && ex.id)
      && !(await confirmBox("Já existe atendimento nesse horário. Salvar mesmo assim?", "Salvar"))) return;
    const saved = putItem("appointments", Object.assign(ex ? { id: ex.id } : { source: "crm" }, d));
    const acc = accountById(saved.account_id);
    if (!ex && acc) addActivity({ account_id: acc.id, niche: acc.niche, kind: "meeting", title: "Agendado: " + fmtDate(isoDay(new Date(saved.starts_at))) + " " + hm(saved.starts_at), done_at: nowIso() });
    m.close(); toast("Agendamento salvo."); ctx.render();
  };
  if (ex) {
    $("#apDel", m).onclick = async () => { if (await confirmBox("Excluir este agendamento? Para manter o histórico, prefira a situação Cancelado.", "Excluir", true)) { delItem("appointments", ex.id); m.close(); ctx.render(); } };
    $("#apWa", m).onclick = () => confirmWa(ex, new Date(ex.starts_at) - new Date() < 36 * 3600000 ? "lembrete" : "confirmar");
    const dn = $("#apDone", m);
    if (dn) dn.onclick = () => {
      const d = collect(); if (!d) return;
      const saved = putItem("appointments", Object.assign({ id: ex.id }, d, { status: "concluido" }));
      const s = itemById("services", saved.service_id); const acc = accountById(saved.account_id);
      if (num(saved.price) > 0 && acc) {
        upsertCharge({ niche: acc.niche, account_id: acc.id, description: (s ? s.name : "Atendimento") + " em " + fmtDate(isoDay(new Date(saved.starts_at))), amount: num(saved.price), due_date: todayIso(), method: "pix" });
        toast("Concluído. Cobrança criada em Cobranças.");
      } else toast("Concluído. Sem preço: nenhuma cobrança criada.");
      if (acc && acc.stage < 6 && acc.stage > 0 && /reparos|clinicas/.test(acc.niche)) ensureTask(acc.id, "Pedir avaliação e indicação", 2, "WhatsApp");
      m.close(); ctx.render();
    };
  }
}

function servicesModal(ctx) {
  const n = niche();
  const draw = () => {
    const list = nicheServices(true);
    m.querySelector(".modal-b").innerHTML = `<div class="stack">
      ${list.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Serviço</th><th class="r">Duração</th><th class="r">Preço</th><th>Online</th><th></th></tr></thead><tbody>
        ${list.map(s => `<tr><td>${esc(s.name)}${s.active === false ? ' <span class="tag">Inativo</span>' : ""}</td><td class="r num">${s.duration_min} min</td><td class="r num">${s.price != null ? brl(s.price) : '<span class="faint">sob orçamento</span>'}</td><td>${s.bookable ? '<span class="tag ok">Sim</span>' : '<span class="faint">Não</span>'}</td><td class="r"><button class="icon-btn" data-se="${s.id}" aria-label="Editar">${ic("note")}</button></td></tr>`).join("")}</tbody></table></div>`
        : `<div class="empty">Nenhum serviço. ${n.catalog.length ? `Use <b>Carregar do nicho</b> para começar com ${n.catalog.length} serviços sugeridos (sem preço) ou crie um novo.` : "Crie o primeiro."}</div>`}
      <div class="row"><button class="btn pri" id="svNew">${ic("plus")}Novo serviço</button>${n.catalog.length ? `<button class="btn" id="svSeed">Carregar do nicho</button>` : ""}</div></div>`;
    $("#svNew", m).onclick = () => serviceForm(null);
    const sd = $("#svSeed", m);
    if (sd) sd.onclick = () => { let k = 0; n.catalog.forEach(c => { if (!list.some(s => s.name.toLowerCase() === c.name.toLowerCase())) { putItem("services", { niche: n.id, name: c.name, duration_min: 60, price: null, bookable: true, active: true }); k++; } }); toast(k + " serviços adicionados. Defina os preços."); draw(); ctx.render(); };
    $$("[data-se]", m).forEach(b => b.onclick = () => serviceForm(b.dataset.se));
  };
  const serviceForm = id => {
    const s = id ? itemById("services", id) : { name: "", duration_min: 60, price: "", bookable: true, active: true };
    const f = openModal({ title: id ? "Editar serviço" : "Novo serviço", size: "sm", body: `<div class="stack">
      <div class="field"><label class="f" for="sfName">Nome</label><input class="input" id="sfName" value="${esc(s.name)}"></div>
      <div class="grid g2"><div class="field"><label class="f" for="sfDur">Duração (min)</label><input class="input" id="sfDur" type="number" min="5" step="5" value="${esc(s.duration_min)}"></div>
        <div class="field"><label class="f" for="sfPrice">Preço (R$)</label><input class="input" id="sfPrice" type="number" min="0" step="0.01" value="${esc(s.price ?? "")}" placeholder="vazio = sob orçamento"></div></div>
      <div class="field"><label class="f" for="sfDesc">Descrição (aparece no link de agendamento)</label><input class="input" id="sfDesc" value="${esc(s.description || "")}"></div>
      <label class="check"><input type="checkbox" id="sfBook" ${s.bookable ? "checked" : ""}> Cliente pode agendar pelo link</label>
      <label class="check"><input type="checkbox" id="sfAct" ${s.active !== false ? "checked" : ""}> Ativo</label></div>`,
      footer: `${id ? `<button class="btn danger" id="sfDel">Excluir</button><div class="grow"></div>` : ""}<button class="btn pri" id="sfOk">Salvar</button>` });
    $("#sfOk", f).onclick = () => {
      const name = $("#sfName", f).value.trim(); const dur = Math.round(num($("#sfDur", f).value)); const pr = $("#sfPrice", f).value;
      if (name.length < 2) return toast("Informe o nome do serviço.");
      if (!(dur >= 5 && dur <= 1440)) return toast("Duração entre 5 e 1440 minutos.");
      putItem("services", Object.assign(id ? { id } : { niche: n.id }, { name, duration_min: dur, price: pr === "" ? null : num(pr), description: $("#sfDesc", f).value.trim(), bookable: $("#sfBook", f).checked, active: $("#sfAct", f).checked }));
      f.close(); draw(); ctx.render();
    };
    const del = $("#sfDel", f);
    if (del) del.onclick = async () => { if (await confirmBox("Excluir o serviço? Agendamentos antigos ficam sem o nome do serviço. Para guardar o histórico, prefira desmarcar Ativo.", "Excluir", true)) { delItem("services", id); f.close(); draw(); ctx.render(); } };
  };
  const m = openModal({ title: "Serviços de " + n.name, body: "" });
  draw();
}

function hoursModal(ctx) {
  const rules = items("availability");
  const get = (wd, i) => rules.filter(r => Number(r.weekday) === wd).sort((a, b) => toMin(a.start_time) - toMin(b.start_time))[i];
  const slot = (rules[0] && rules[0].slot_min) || 60;
  const row = wd => { const a = get(wd, 0), b = get(wd, 1);
    return `<tr><td><label class="check"><input type="checkbox" data-on="${wd}" ${a ? "checked" : ""}> ${WEEKDAYS[wd]}</label></td>
      <td><input class="input sm-in" type="time" data-s1="${wd}" value="${a ? a.start_time.slice(0, 5) : "08:00"}"> a <input class="input sm-in" type="time" data-e1="${wd}" value="${a ? a.end_time.slice(0, 5) : "12:00"}"></td>
      <td><input class="input sm-in" type="time" data-s2="${wd}" value="${b ? b.start_time.slice(0, 5) : ""}"> a <input class="input sm-in" type="time" data-e2="${wd}" value="${b ? b.end_time.slice(0, 5) : ""}"></td></tr>`; };
  const m = openModal({ title: "Horários de atendimento", body: `<div class="stack">
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Dia</th><th>Período 1</th><th>Período 2 (opcional)</th></tr></thead><tbody>${[1, 2, 3, 4, 5, 6, 0].map(row).join("")}</tbody></table></div>
    <div class="grid g2"><div class="field"><label class="f" for="hrSlot">Intervalo entre horários oferecidos</label><select class="input" id="hrSlot">${[15, 30, 45, 60, 90, 120].map(v => `<option value="${v}" ${v === slot ? "selected" : ""}>${v} min</option>`).join("")}</select></div></div>
    <div class="hint">Use o período 2 para separar o almoço (ex.: 08:00 a 12:00 e 13:00 a 18:00). O cliente só vê horários em que o serviço inteiro cabe e que não batem com outro atendimento.</div></div>`,
    footer: `<button class="btn pri" id="hrOk">Salvar horários</button>` });
  $("#hrOk", m).onclick = () => {
    const slotMin = Number($("#hrSlot", m).value) || 60; const want = [];
    for (const wd of [0, 1, 2, 3, 4, 5, 6]) {
      if (!$(`[data-on="${wd}"]`, m).checked) continue;
      [[1], [2]].forEach(([k]) => { const s = $(`[data-s${k}="${wd}"]`, m).value, e = $(`[data-e${k}="${wd}"]`, m).value; if (s && e) want.push({ weekday: wd, start_time: s, end_time: e }); });
    }
    const bad = want.find(w => toMin(w.end_time) <= toMin(w.start_time));
    if (bad) return toast("Em " + WEEKDAYS[bad.weekday] + ", o fim precisa ser depois do início.");
    rules.slice().forEach(r => delItem("availability", r.id));
    want.forEach(w => putItem("availability", Object.assign({ slot_min: slotMin, active: true }, w)));
    m.close(); toast("Horários salvos."); ctx.render();
  };
}

function linkModal(ctx) {
  const n = niche();
  const ex = bookingLink();
  const bookable = nicheServices().filter(s => s.bookable);
  const online = sync.configured() && sync.user;
  const b = ex || { title: "Agende seu atendimento", active: true, min_notice_h: 12, days_ahead: 21 };
  const m = openModal({ title: "Link de agendamento", body: `<div class="stack">
    ${online ? "" : `<div class="notice">Modo local: o link funciona como demonstração neste navegador (o pedido aparece aqui). Para clientes agendarem de qualquer celular, conecte o banco em Configurações.</div>`}
    ${bookable.length ? "" : `<div class="notice">Nenhum serviço marcado para agendamento online. Marque em Serviços.</div>`}
    <div class="field"><label class="f" for="lkTitle">Título da página</label><input class="input" id="lkTitle" value="${esc(b.title)}"></div>
    <div class="grid g2"><div class="field"><label class="f" for="lkNotice">Antecedência mínima (horas)</label><input class="input" id="lkNotice" type="number" min="0" max="168" value="${esc(b.min_notice_h)}"></div>
      <div class="field"><label class="f" for="lkDays">Mostrar até quantos dias à frente</label><input class="input" id="lkDays" type="number" min="1" max="90" value="${esc(b.days_ahead)}"></div></div>
    <label class="check"><input type="checkbox" id="lkOn" ${b.active !== false ? "checked" : ""}> Link ativo</label>
    ${ex ? `<div class="field"><label class="f">Link para divulgar</label><div class="row" style="flex-wrap:nowrap;gap:6px"><input class="input" readonly id="lkUrl" value="${esc(bookingUrl(ex))}"><button class="btn" id="lkCopy">${ic("copy")}Copiar</button><button class="btn" id="lkOpen">${ic("external")}Abrir</button></div>
      <div class="hint">Serviços oferecidos: ${bookable.map(s => esc(s.name)).join(", ") || "nenhum"}. O pedido entra como "A confirmar" e cria a tarefa de confirmação.</div></div>` : ""}
  </div>`, footer: `${ex ? `<button class="btn" id="lkNewTok">Gerar novo link</button><div class="grow"></div>` : ""}<button class="btn pri" id="lkOk">${ex ? "Salvar" : "Criar link"}</button>` });
  const save = extra => putItem("bookingLinks", Object.assign(ex ? { id: ex.id } : { niche: n.id, token: token(), page: { org: state.profile.company || "" } }, {
    title: $("#lkTitle", m).value.trim() || "Agende seu atendimento", min_notice_h: Math.max(0, Math.min(168, Math.round(num($("#lkNotice", m).value)))),
    days_ahead: Math.max(1, Math.min(90, Math.round(num($("#lkDays", m).value) || 21))), active: $("#lkOn", m).checked }, extra || {}));
  $("#lkOk", m).onclick = () => { save(); m.close(); toast("Link salvo."); ctx.render(); if (!ex) linkModal(ctx); };
  if (ex) {
    $("#lkCopy", m).onclick = () => { navigator.clipboard && navigator.clipboard.writeText($("#lkUrl", m).value).then(() => toast("Link copiado."), () => toast("Não deu para copiar.")); };
    $("#lkOpen", m).onclick = () => openExternal($("#lkUrl", m).value);
    $("#lkNewTok", m).onclick = async () => { if (await confirmBox("Gerar um novo link? O link antigo para de funcionar.", "Gerar")) { save({ token: token() }); m.close(); linkModal(ctx); } };
  }
}

/** Aba "Agenda" dentro da ficha do cliente. */
export function paneAppointments(m, a, ctx) {
  const el = $('[data-pane="atend"]', m);
  const list = accountAppointments(a.id);
  const rerender = () => paneAppointments(m, a, ctx);
  const sub = Object.assign({}, ctx, { render: () => { ctx.render(); rerender(); } });
  el.innerHTML = `<div class="stack"><div class="row"><button class="btn pri" id="paNew">${ic("plus")}Agendar</button></div>
    ${list.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Data</th><th>Serviço</th><th>Situação</th><th class="r">Preço</th></tr></thead><tbody>
      ${list.map(x => { const s = itemById("services", x.service_id); const S = APPT_STATUS[x.status] || APPT_STATUS.pendente; return `<tr data-pap="${x.id}" style="cursor:pointer"><td class="num">${esc(fmtDate(isoDay(new Date(x.starts_at))))} ${hm(x.starts_at)}</td><td>${esc(s ? s.name : "Atendimento")}</td><td><span class="tag ${S.cls}">${S.label}</span></td><td class="r num">${x.price != null ? brl(x.price) : ""}</td></tr>`; }).join("")}</tbody></table></div>`
      : '<div class="empty">Nenhum atendimento agendado.</div>'}</div>`;
  $("#paNew", el).onclick = () => apptModal(null, { account_id: a.id }, sub);
  $$("[data-pap]", el).forEach(r => r.onclick = () => apptModal(r.dataset.pap, {}, sub));
}
