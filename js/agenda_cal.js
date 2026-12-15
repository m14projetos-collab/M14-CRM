// M14 CRM — Agenda em Dia / Semana / Mês / Lista.
// Fontes (todas do próprio CRM): tarefas abertas (follow-ups, visitas, ligações, OS agendadas) pela data de vencimento,
// atividades feitas (visita, degustação, pedido, ligação, WhatsApp, e-mail, reunião, tarefas concluídas) pela data em que
// aconteceram e atendimentos marcados (tela Atendimentos). Visão, data e filtro ficam em sessionStorage (m14_ag_view,
// m14_ag_date, m14_ag_filter).
import { state, niche, nicheAccounts, accountById, openTasks, updateActivity, todayIso, nowIso } from "./store.js";
import { esc, $, $$, ic, fmtDate, toast } from "./ui.js";
import { contactBarHtml, bindContactBar } from "./contato.js";
import { nicheAppointments } from "./agenda.js";

const VKEY = "m14_ag_view", DKEY = "m14_ag_date", FKEY = "m14_ag_filter";
export const AG_VIEWS = [["dia", "Dia"], ["semana", "Semana"], ["mes", "Mês"], ["lista", "Lista"]];
const FILTERS = [["tudo", "Tudo"], ["afazer", "A fazer"], ["visitas", "Visitas"], ["feitos", "Feitos"]];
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
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

/** Tipo do compromisso pelo canal/título: rótulo curto e ícone de linha. */
export function evKind(e) {
  const t = (e.channel + " " + e.title).toLowerCase();
  if (e.type === "atendimento") return ["Atendimento", "clock"];
  if (/visita|os \d/.test(t)) return ["Visita", "pin"];
  if (/degusta/.test(t)) return ["Degustação", "box"];
  if (/pedido/.test(t)) return ["Pedido", "receipt"];
  if (/whats/.test(t)) return ["WhatsApp", "chat"];
  if (/liga/.test(t)) return ["Ligação", "phone"];
  if (/e-mail|email/.test(t)) return ["E-mail", "mail"];
  if (/reuni/.test(t)) return ["Reunião", "users"];
  return [e.type === "feito" ? "Feito" : "Tarefa", "check"];
}

/** Eventos entre from e to (inclusive, AAAA-MM-DD). Tarefas sem data ficam de fora (aparecem só na Lista). */
export function agendaEvents(n, from, to) {
  n = n || niche(); const ids = new Set(nicheAccounts(n.id).map(a => a.id)); const t = todayIso(); const ev = [];
  const inR = d => d && d >= from && d <= to;
  openTasks(n.id).forEach(x => { if (inR(x.due_date)) ev.push({ id: x.id, type: "tarefa", date: x.due_date, title: x.title, channel: x.channel || "", account_id: x.account_id, late: x.due_date < t, done: false }); });
  state.activities.filter(x => x.kind !== "note" && x.kind !== "stage" && (x.kind !== "task" || x.done_at) && ids.has(x.account_id)).forEach(x => { const d = localDay(x.done_at || x.created_at); if (inR(d)) ev.push({ id: x.id, type: "feito", date: d, time: hm(x.done_at || x.created_at), title: x.title || x.channel || x.kind, channel: x.channel || "", account_id: x.account_id, done: true }); });
  try { nicheAppointments().forEach(x => { const d = localDay(x.starts_at); if (inR(d) && x.status !== "cancelado") ev.push({ id: x.id, type: "atendimento", date: d, time: hm(x.starts_at), title: "Atendimento", channel: x.status, account_id: x.account_id, done: x.status === "concluido" }); }); } catch (e) { /* sem atendimentos */ }
  return ev.sort((a, b) => a.date.localeCompare(b.date) || Number(a.done) - Number(b.done) || String(a.time || "99").localeCompare(String(b.time || "99")));
}
function applyFilter(evs, f) {
  if (f === "afazer") return evs.filter(e => !e.done);
  if (f === "feitos") return evs.filter(e => e.done);
  if (f === "visitas") return evs.filter(e => evKind(e)[0] === "Visita" || e.type === "atendimento");
  return evs;
}
function range(view, date) {
  if (view === "dia") return [date, date];
  if (view === "semana") { const d = parse(date); const s = addDays(date, -((d.getDay() + 6) % 7)); return [s, addDays(s, 6)]; }
  const d = parse(date); return [iso(new Date(d.getFullYear(), d.getMonth(), 1, 12)), iso(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12))];
}
const tone = e => e.done ? "ok" : e.late ? "bad" : e.type === "atendimento" || evKind(e)[0] === "Visita" ? "info" : "";
function itemHtml(e, withDate) {
  const a = accountById(e.account_id); const [kl, ki] = evKind(e);
  return `<div class="li ag-ev ${e.done ? "is-done" : ""}" data-ev="${esc(e.id)}">
    ${e.type === "tarefa" ? `<input type="checkbox" class="ag-check" data-agdone="${esc(e.id)}" aria-label="Concluir ${esc(e.title)}">` : `<span class="ag-ok" aria-hidden="true">${ic(e.done ? "check" : "clock")}</span>`}
    <span class="ag-kind ${tone(e)}" title="${esc(kl)}">${ic(ki)}</span>
    <div class="grow" style="min-width:0"><div class="t">${a ? `<a href="#" data-open="${esc(a.id)}">${esc(a.name)}</a>` : esc(e.title)}</div>
      <div class="s"><span>${esc(e.title)}</span>${e.channel && e.channel !== kl ? `<span>${esc(e.channel)}</span>` : ""}${withDate && e.date ? `<span>${esc(fmtDate(e.date))}</span>` : ""}${e.time ? `<span class="num">${esc(e.time)}</span>` : ""}${e.late ? `<span class="bad-t">atrasada</span>` : ""}${e.done ? `<span class="ok-t">feito</span>` : ""}</div></div>
    ${a && !e.done ? contactBarHtml(a) : ""}</div>`;
}
function chipHtml(e, d) {
  const a = accountById(e.account_id); const [kl, ki] = evKind(e);
  return `<button class="ag-chip ${tone(e)} ${e.done ? "is-done" : ""}" data-goday="${d}" title="${esc(kl + ": " + e.title)}">
    <span class="ag-chip-h">${ic(ki)}<span>${e.time ? esc(e.time) + " · " : ""}${esc(kl)}</span></span><span class="ag-chip-t">${esc(a ? a.name : e.title)}</span></button>`;
}
const section = (title, list, cls, withDate) => list.length ? `<section class="panel ag-sec ${cls || ""}"><div class="panel-h"><h3>${title}</h3><span class="meta">${list.length}</span></div><div class="panel-b flush">${list.map(e => itemHtml(e, withDate)).join("")}</div></section>` : "";

export function renderAgendaCal(el, ctx) {
  const n = niche(); const t = todayIso();
  let view = ss(VKEY, "semana"); if (!AG_VIEWS.some(v => v[0] === view)) view = "semana";
  let date = ss(DKEY, t); if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) date = t;
  let filt = ss(FKEY, "tudo"); if (!FILTERS.some(f => f[0] === filt)) filt = "tudo";
  const [from, to] = range(view, date);
  const all = view === "lista" ? [] : agendaEvents(n, from, to);
  const evs = applyFilter(all, filt);
  const lateTasks = openTasks(n.id).filter(x => x.due_date && x.due_date < t);
  const title = view === "dia" ? (date === t ? "Hoje, " : "") + DAYF.format(parse(date)) : view === "semana" ? `${fmtDate(from)} a ${fmtDate(to)}` : view === "mes" ? MONTH.format(parse(date)) : "Todas as tarefas abertas";
  const sum = view === "lista" ? "" : `<div class="ag-sum">
    <div><span class="l">A fazer</span><b id="agSumTodo">${all.filter(e => !e.done).length}</b></div>
    <div><span class="l">Visitas</span><b id="agSumVis">${all.filter(e => evKind(e)[0] === "Visita").length}</b></div>
    <div><span class="l">Feitos</span><b class="ok-t" id="agSumDone">${all.filter(e => e.done).length}</b></div>
    <div><span class="l">Atrasadas (total)</span><b class="${lateTasks.length ? "bad-t" : ""}" id="agSumLate">${lateTasks.length}</b></div></div>`;
  let body = "";
  if (view === "dia") {
    const late = date === t ? lateTasks.filter(x => accountById(x.account_id)).map(x => ({ id: x.id, type: "tarefa", date: x.due_date, title: x.title, channel: x.channel || "", account_id: x.account_id, late: true })) : [];
    const todo = evs.filter(e => !e.done), done = evs.filter(e => e.done); const lateF = applyFilter(late, filt);
    body = `<div class="stack" id="agDay">${section("Atrasadas", lateF, "late", true)}${section(date === t ? "Para hoje" : "Agendado", todo, "")}${section("Feito", done, "done")}
      ${!todo.length && !done.length && !lateF.length ? `<div class="empty boxed">Nada ${filt === "tudo" ? "" : "neste filtro "}neste dia.</div>` : ""}</div>`;
  } else if (view === "semana") {
    body = `<div class="ag-week" id="agWeek">${Array.from({ length: 7 }, (_, i) => { const d = addDays(from, i); const l = evs.filter(e => e.date === d); const open = l.filter(e => !e.done).length;
      return `<section class="ag-col ${d === t ? "today" : ""} ${d < t ? "past" : ""}" data-day="${d}"><button class="ag-dh" data-goday="${d}" aria-label="Abrir ${esc(fmtDate(d))}"><span><b>${DOW[parse(d).getDay()]}</b> ${parse(d).getDate()}</span>${open ? `<span class="ag-badge">${open}</span>` : ""}</button>
        ${l.length ? l.slice(0, 8).map(e => chipHtml(e, d)).join("") + (l.length > 8 ? `<button class="ag-more" data-goday="${d}">+${l.length - 8} no dia</button>` : "") : `<div class="ag-free">livre</div>`}</section>`; }).join("")}</div>`;
  } else if (view === "mes") {
    const first = parse(from); const lead = (first.getDay() + 6) % 7; const days = parse(to).getDate();
    const cells = []; for (let i = 0; i < lead; i++) cells.push(`<div class="ag-cell off" aria-hidden="true"></div>`);
    for (let k = 1; k <= days; k++) { const d = iso(new Date(first.getFullYear(), first.getMonth(), k, 12)); const l = evs.filter(e => e.date === d); const open = l.filter(e => !e.done).length; const lt = l.some(e => e.late);
      cells.push(`<button class="ag-cell ${d === t ? "today" : ""} ${d < t ? "past" : ""}" data-goday="${d}" aria-label="${esc(fmtDate(d))}: ${l.length} itens"><span class="ag-cell-h"><span class="d">${k}</span>${l.length ? `<span class="ag-dots">${open ? `<span class="ag-n ${lt ? "bad" : ""}">${open}</span>` : ""}${l.length - open ? `<span class="ag-n ok">${l.length - open}</span>` : ""}</span>` : ""}</span>
        <span class="ag-cell-l">${l.slice(0, 3).map(e => `<span class="ag-line ${tone(e)}">${esc((accountById(e.account_id) || {}).name || e.title)}</span>`).join("")}${l.length > 3 ? `<span class="ag-line more">+${l.length - 3}</span>` : ""}</span></button>`); }
    body = `<div class="ag-month" id="agMonth">${["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"].map(x => `<div class="ag-wd">${x}</div>`).join("")}${cells.join("")}</div>`;
  } else {
    const tasks = openTasks(n.id).sort((a, b) => String(a.due_date || "9").localeCompare(String(b.due_date || "9")));
    const map = x => ({ id: x.id, type: "tarefa", date: x.due_date, title: x.title, channel: x.channel || "", account_id: x.account_id, late: !!x.due_date && x.due_date < t });
    const groups = [["Atrasadas", x => x.due_date && x.due_date < t, "late"], ["Hoje", x => x.due_date === t, ""], ["Próximos 7 dias", x => x.due_date > t && x.due_date <= addDays(t, 7), ""], ["Mais adiante", x => !x.due_date || x.due_date > addDays(t, 7), ""]];
    body = tasks.length ? `<div class="stack">${groups.map(([g, f, c]) => section(g, applyFilter(tasks.filter(f).map(map), filt), c, true)).join("")}</div>` : `<div class="empty boxed">Sem tarefas abertas.</div>`;
  }
  el.innerHTML = `<div class="page-head"><div><h1>Agenda</h1><p>Visitas, follow-ups, ligações e atendimentos de ${esc(n.name)}.${lateTasks.length ? ` <button class="linkish bad-t" id="agLateGo">${lateTasks.length} ${lateTasks.length === 1 ? "tarefa atrasada" : "tarefas atrasadas"}</button>` : ""}</p></div></div>
    <div class="ag-bar">
      <div class="seg" role="tablist" aria-label="Visão da agenda">${AG_VIEWS.map(([k, l]) => `<button role="tab" class="${view === k ? "on" : ""}" aria-selected="${view === k}" data-agv="${k}">${l}</button>`).join("")}</div>
      ${view === "lista" ? "" : `<div class="ag-nav"><button class="icon-btn ag-prev" id="agPrev" aria-label="Anterior">${ic("chevron")}</button><button class="btn sm" id="agToday">Hoje</button><button class="icon-btn ag-next" id="agNext" aria-label="Próximo">${ic("chevron")}</button></div>`}
      <b class="ag-title" id="agTitle">${esc(cap(title))}</b>
      <div class="seg ag-filter" role="group" aria-label="Filtrar">${FILTERS.map(([k, l]) => `<button class="${filt === k ? "on" : ""}" aria-pressed="${filt === k}" data-agf="${k}">${l}</button>`).join("")}</div>
    </div>${sum}${body}
    ${view === "semana" || view === "mes" ? `<div class="ag-legend"><span><i class="info"></i>Visita ou atendimento</span><span><i></i>Tarefa</span><span><i class="bad"></i>Atrasada</span><span><i class="ok"></i>Feito</span><span class="muted">Clique no dia para ver detalhes e contatos.</span></div>` : ""}`;
  $$("[data-agv]", el).forEach(b => b.onclick = () => { sset(VKEY, b.dataset.agv); ctx.render(); });
  $$("[data-agf]", el).forEach(b => b.onclick = () => { sset(FKEY, b.dataset.agf); ctx.render(); });
  const step = view === "dia" ? 1 : view === "semana" ? 7 : 0;
  const mv = dir => { if (step) sset(DKEY, addDays(date, dir * step)); else { const d = parse(date); sset(DKEY, iso(new Date(d.getFullYear(), d.getMonth() + dir, 1, 12))); } ctx.render(); };
  const p = $("#agPrev", el); if (p) { p.onclick = () => mv(-1); $("#agNext", el).onclick = () => mv(1); $("#agToday", el).onclick = () => { sset(DKEY, t); ctx.render(); }; }
  const lg = $("#agLateGo", el); if (lg) lg.onclick = () => { sset(VKEY, "lista"); sset(FKEY, "tudo"); ctx.render(); };
  $$("[data-goday]", el).forEach(b => b.onclick = () => { sset(DKEY, b.dataset.goday); sset(VKEY, "dia"); ctx.render(); });
  $$("[data-open]", el).forEach(b => b.onclick = e => { e.preventDefault(); ctx.openAccount(b.dataset.open); });
  $$("[data-agdone]", el).forEach(c => c.onchange = () => { updateActivity(c.dataset.agdone, { done_at: nowIso() }); toast("Tarefa concluída."); ctx.render(); });
  bindContactBar(el, Object.assign({ accountById }, ctx));
}
