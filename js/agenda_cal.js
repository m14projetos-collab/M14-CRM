// M14 CRM — Agenda em Dia / Semana / Mês / Lista.
// Fontes (todas do próprio CRM): tarefas abertas (follow-ups, visitas, ligações, OS agendadas) pela data de vencimento,
// atividades já feitas (visita, degustação, pedido, ligação, WhatsApp, e-mail, reunião) pela data em que aconteceram
// e atendimentos marcados (tela Atendimentos). Visão e data ficam em sessionStorage (m14_ag_view, m14_ag_date).
import { state, niche, nicheAccounts, accountById, openTasks, updateActivity, todayIso, nowIso } from "./store.js";
import { esc, $, $$, ic, fmtDate, toast } from "./ui.js";
import { contactBarHtml, bindContactBar } from "./contato.js";
import { nicheAppointments } from "./agenda.js";

const VKEY = "m14_ag_view", DKEY = "m14_ag_date";
export const AG_VIEWS = [["dia", "Dia"], ["semana", "Semana"], ["mes", "Mês"], ["lista", "Lista"]];
const DOW = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const MONTH = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" });
const DAYF = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long" });
const ss = (k, d) => { try { return sessionStorage.getItem(k) || d; } catch (e) { return d; } };
const sset = (k, v) => { try { sessionStorage.setItem(k, v); } catch (e) { /* ignore */ } };
const pad = x => String(x).padStart(2, "0");
const iso = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const parse = s => { const [y, m, d] = String(s).split("-").map(Number); return new Date(y, (m || 1) - 1, d || 1, 12); };
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const localDay = ts => { if (!ts) return ""; const s = String(ts); return s.length <= 10 ? s : iso(new Date(s)); };
const hm = ts => { const d = new Date(ts); return isNaN(d) ? "" : pad(d.getHours()) + ":" + pad(d.getMinutes()); };

/** Eventos entre from e to (inclusive, AAAA-MM-DD). Tarefas sem data ficam de fora (aparecem só na Lista). */
export function agendaEvents(n, from, to) {
  n = n || niche(); const ids = new Set(nicheAccounts(n.id).map(a => a.id)); const t = todayIso(); const ev = [];
  const inR = d => d && d >= from && d <= to;
  openTasks(n.id).forEach(x => { if (inR(x.due_date)) ev.push({ id: x.id, type: "tarefa", date: x.due_date, title: x.title, channel: x.channel || "", account_id: x.account_id, late: x.due_date < t, done: false }); });
  state.activities.filter(x => x.kind !== "note" && (x.kind !== "task" || x.done_at) && ids.has(x.account_id)).forEach(x => { const d = localDay(x.done_at || x.created_at); if (inR(d)) ev.push({ id: x.id, type: "feito", date: d, time: hm(x.done_at || x.created_at), title: x.title || x.channel || x.kind, channel: x.channel || "", account_id: x.account_id, done: true }); });
  try { nicheAppointments().forEach(x => { const d = localDay(x.starts_at); if (inR(d) && x.status !== "cancelado") ev.push({ id: x.id, type: "atendimento", date: d, time: hm(x.starts_at), title: "Atendimento", channel: x.status, account_id: x.account_id, done: x.status === "concluido" }); }); } catch (e) { /* sem atendimentos */ }
  return ev.sort((a, b) => a.date.localeCompare(b.date) || Number(a.done) - Number(b.done) || String(a.time || "99").localeCompare(String(b.time || "99")));
}
function range(view, date) {
  if (view === "dia") return [date, date];
  if (view === "semana") { const d = parse(date); const s = addDays(date, -((d.getDay() + 6) % 7)); return [s, addDays(s, 6)]; }
  const d = parse(date); const s = iso(new Date(d.getFullYear(), d.getMonth(), 1, 12)); const e = iso(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12)); return [s, e];
}
const kindCls = e => e.type === "feito" ? "ok" : e.type === "atendimento" ? "info" : e.late ? "bad" : /visita/i.test(e.channel + " " + e.title) ? "info" : "";
function itemHtml(e, withDate) {
  const a = accountById(e.account_id);
  return `<div class="li ag-ev ${e.done ? "is-done" : ""}" data-ev="${esc(e.id)}">${e.type === "tarefa" ? `<input type="checkbox" data-agdone="${esc(e.id)}" aria-label="Concluir ${esc(e.title)}">` : `<span class="tag ${kindCls(e)}">${e.type === "feito" ? "Feito" : "Agendado"}</span>`}
    <div class="grow" style="min-width:0"><div class="t">${esc(e.title)}</div><div class="s">${a ? `<a href="#" data-open="${esc(a.id)}">${esc(a.name)}</a>` : ""}${e.channel ? `<span>${esc(e.channel)}</span>` : ""}${withDate ? `<span>${esc(fmtDate(e.date))}</span>` : ""}${e.time ? `<span class="num">${esc(e.time)}</span>` : ""}${e.late ? `<span class="bad-t">atrasada</span>` : ""}</div></div>
    ${a && !e.done ? contactBarHtml(a) : ""}</div>`;
}

export function renderAgendaCal(el, ctx) {
  const n = niche(); const t = todayIso();
  let view = ss(VKEY, "semana"); if (!AG_VIEWS.some(v => v[0] === view)) view = "semana";
  let date = ss(DKEY, t); if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) date = t;
  const [from, to] = range(view, date);
  const evs = view === "lista" ? [] : agendaEvents(n, from, to);
  const late = openTasks(n.id).filter(x => x.due_date && x.due_date < t).length;
  const title = view === "dia" ? DAYF.format(parse(date)) : view === "semana" ? `${fmtDate(from)} a ${fmtDate(to)}` : view === "mes" ? MONTH.format(parse(date)) : "Todas as tarefas abertas";
  let body = "";
  if (view === "dia") body = `<section class="panel"><div class="panel-b flush" id="agDay">${evs.length ? evs.map(e => itemHtml(e)).join("") : `<div class="empty">Nada neste dia.</div>`}</div></section>`;
  else if (view === "semana") {
    body = `<div class="ag-week" id="agWeek">${Array.from({ length: 7 }, (_, i) => { const d = addDays(from, i); const l = evs.filter(e => e.date === d); return `<section class="ag-col ${d === t ? "today" : ""}" data-day="${d}"><button class="ag-dh" data-goday="${d}"><b>${DOW[parse(d).getDay()]}</b> ${parse(d).getDate()}</button>${l.length ? l.map(e => `<button class="ag-chip ${kindCls(e)} ${e.done ? "is-done" : ""}" data-goday="${d}" title="${esc(e.title)}">${e.time ? `<span class="num">${esc(e.time)}</span> ` : ""}${esc((accountById(e.account_id) || {}).name || e.title)}</button>`).join("") : `<div class="faint small">livre</div>`}</section>`; }).join("")}</div>`;
  } else if (view === "mes") {
    const first = parse(from); const lead = (first.getDay() + 6) % 7; const days = parse(to).getDate();
    const cells = []; for (let i = 0; i < lead; i++) cells.push(`<div class="ag-cell off"></div>`);
    for (let k = 1; k <= days; k++) { const d = iso(new Date(first.getFullYear(), first.getMonth(), k, 12)); const l = evs.filter(e => e.date === d); const open = l.filter(e => !e.done).length; const lt = l.some(e => e.late);
      cells.push(`<button class="ag-cell ${d === t ? "today" : ""}" data-goday="${d}" aria-label="${esc(fmtDate(d))}: ${l.length} itens"><span class="d">${k}</span>${l.length ? `<span class="ag-dots"><span class="ag-n ${lt ? "bad" : ""}">${open}</span>${l.length - open ? `<span class="ag-n ok">${l.length - open}</span>` : ""}</span>` : ""}</button>`); }
    body = `<div class="ag-month" id="agMonth">${["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"].map(x => `<div class="ag-wd">${x}</div>`).join("")}${cells.join("")}</div><div class="hint" style="margin-top:8px">Número escuro: a fazer (vermelho se tem atrasada). Verde: feito. Clique no dia para ver.</div>`;
  } else {
    const tasks = openTasks(n.id).sort((a, b) => String(a.due_date || "9").localeCompare(String(b.due_date || "9")));
    const groups = [["Atrasadas", x => x.due_date && x.due_date < t], ["Hoje", x => x.due_date === t], ["Próximos 7 dias", x => x.due_date > t && x.due_date <= addDays(t, 7)], ["Mais adiante", x => !x.due_date || x.due_date > addDays(t, 7)]];
    body = tasks.length ? groups.map(([g, f]) => { const l = tasks.filter(f); return l.length ? `<section class="panel"><div class="panel-h"><h3>${g}</h3><span class="meta">${l.length}</span></div><div class="panel-b flush">${l.map(x => itemHtml({ id: x.id, type: "tarefa", date: x.due_date, title: x.title, channel: x.channel, account_id: x.account_id, late: x.due_date && x.due_date < t }, true)).join("")}</div></section>` : ""; }).join("") : `<div class="empty boxed">Sem tarefas abertas.</div>`;
  }
  el.innerHTML = `<div class="page-head"><div><h1>Agenda</h1><p>${late ? `<span class="bad-t">${late} ${late === 1 ? "tarefa atrasada" : "tarefas atrasadas"}</span>. ` : ""}Visitas, follow-ups, ligações e atendimentos de ${esc(n.name)}.</p></div></div>
    <div class="toolbar ag-bar"><div class="seg" role="tablist" aria-label="Visão da agenda">${AG_VIEWS.map(([k, l]) => `<button role="tab" class="${view === k ? "on" : ""}" aria-selected="${view === k}" data-agv="${k}">${l}</button>`).join("")}</div>
      ${view === "lista" ? "" : `<div class="row" style="gap:6px"><button class="btn sm" id="agPrev" aria-label="Anterior">${ic("chevron")}</button><button class="btn sm" id="agToday">Hoje</button><button class="btn sm" id="agNext" aria-label="Próximo">${ic("chevron")}</button></div>`}
      <b class="ag-title" id="agTitle">${esc(title.charAt(0).toUpperCase() + title.slice(1))}</b></div>${body}`;
  $$("[data-agv]", el).forEach(b => b.onclick = () => { sset(VKEY, b.dataset.agv); ctx.render(); });
  const step = view === "dia" ? 1 : view === "semana" ? 7 : 0;
  const mv = dir => { if (step) sset(DKEY, addDays(date, dir * step)); else { const d = parse(date); sset(DKEY, iso(new Date(d.getFullYear(), d.getMonth() + dir, 1, 12))); } ctx.render(); };
  const p = $("#agPrev", el); if (p) { p.onclick = () => mv(-1); $("#agNext", el).onclick = () => mv(1); $("#agToday", el).onclick = () => { sset(DKEY, t); ctx.render(); }; }
  $$("[data-goday]", el).forEach(b => b.onclick = () => { sset(DKEY, b.dataset.goday); sset(VKEY, "dia"); ctx.render(); });
  $$("[data-open]", el).forEach(b => b.onclick = e => { e.preventDefault(); ctx.openAccount(b.dataset.open); });
  $$("[data-agdone]", el).forEach(c => c.onchange = () => { updateActivity(c.dataset.agdone, { done_at: nowIso() }); toast("Tarefa concluída."); ctx.render(); });
  bindContactBar(el, Object.assign({ accountById }, ctx));
}
