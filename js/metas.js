// M14 CRM — Metas do mês, atingimento, gráficos, briefing (regras locais + IA opcional) e Roteiro de ligações.
// Metas usam m14_goals, sincronizado pelo m14_kv quando conectado. A IA recebe totais.
import { state, niche, nicheAccounts, accountById, addActivity, updateActivity, ensureTask, moveStage, openTasks, accountValue, todayIso, nowIso, onlyDigits } from "./store.js";
import { esc, $, $$, toast, openModal, money, moneyShort, fmtDate, daysFromToday, relDay, ic, confirmBox } from "./ui.js";
import { ROUTE_CH, reorderDue, bairroOf } from "./route.js";
import { loadPool } from "./leads.js";
import * as agent from "./agent.js";
import { bambaCalendarToday, bambaCommercialOrders, bambaOrdersInRange } from "./products.js";
import { canEdit } from "./permissoes.js";

const GOALS_KEY = "m14_goals";

// ---------------------------------------------------------------- períodos
function monthRange(offset, today = new Date()) { const d = new Date(today); d.setHours(0, 0, 0, 0); d.setDate(1); d.setMonth(d.getMonth() + offset); const e = new Date(d); e.setMonth(e.getMonth() + 1); return [d, e]; }
function businessDays(from, to) { let k = 0; const d = new Date(from); while (d < to) { const w = d.getDay(); if (w && w !== 6) k++; d.setDate(d.getDate() + 1); } return k; }
function inRange(iso, r) { if (!iso) return false; const t = new Date(iso); return t >= r[0] && t < r[1]; }

// ---------------------------------------------------------------- indicadores
/** Indicadores do nicho. Os de rota só aparecem em nichos com `route`. */
export function metricDefs(n) {
  const acts = (r, f) => state.activities.filter(x => x.niche === n.id && x.kind !== "task" && x.kind !== "stage" && f(x) && inRange(x.created_at, r)).length;
  const accs = () => nicheAccounts(n.id);
  const list = [
    { id: "leads", label: "Leads novos no funil", count: r => accs().filter(a => inRange(a.created_at, r)).length },
    { id: "ligacoes", label: "Ligações", count: r => acts(r, x => x.kind === "call") },
    { id: "contatos", label: "Contatos (WhatsApp, ligação, e-mail)", count: r => acts(r, x => ["call", "whatsapp", "email"].includes(x.kind)) }
  ];
  if (n.route) list.push(
    { id: "visitas", label: "Visitas", count: r => acts(r, x => x.channel === ROUTE_CH.visit) },
    { id: "degustacoes", label: "Degustações", count: r => acts(r, x => x.channel === ROUTE_CH.tasting) },
    { id: "pedidos", label: "Pedidos", count: r => n.id === "bamba" ? bambaOrdersInRange(bambaCommercialOrders(), r).length : acts(r, x => x.channel === ROUTE_CH.order) });
  else list.push({ id: "reunioes", label: "Reuniões", count: r => acts(r, x => x.kind === "meeting") });
  list.push(
    { id: "ganhos", label: n.route ? "Pontos que viraram clientes" : "Clientes ganhos", count: r => accs().filter(a => a.stage === 6 && inRange(a.won_at, r)).length },
    { id: "receita", label: n.value.resultLabel + " dos ganhos", money: true, count: r => accs().filter(a => a.stage === 6 && inRange(a.won_at, r)).reduce((s, a) => s + accountValue(a), 0) });
  return list;
}
function allGoals() { try { return JSON.parse(localStorage.getItem(GOALS_KEY) || "{}"); } catch (e) { return {}; } }
function bambaMonth() {
  const today = bambaCalendarToday();
  return today.getFullYear() + "-" + String(today.getMonth() + 1).padStart(2, "0");
}
/** Metas do mês. Em nicho de rota, começa pelas premissas da rota (semana × 4); o resto em branco até você definir. */
export function getGoals(n, month = bambaMonth()) {
  const saved = allGoals()[n.id];
  if (n.id === "bamba") {
    if (saved?.months?.[month]) return saved.months[month];
    if (saved && !saved.months && month === bambaMonth()) return saved;
  } else if (saved) return saved;
  const g = {};
  if (n.route && n.route.goals) { const rg = Object.assign({}, n.route.goals, (state.routeGoals || {})[n.id] || {});
    if (rg.visitas_semana) g.visitas = rg.visitas_semana * 4; if (rg.degustacoes_semana) g.degustacoes = rg.degustacoes_semana * 4; if (rg.pedidos_mes) g.pedidos = rg.pedidos_mes; g._premissa = true; }
  return g;
}
export function setGoals(n, g, month = bambaMonth()) {
  const all = allGoals();
  if (n.id === "bamba") {
    const saved = all[n.id];
    const months = saved?.months ?? (saved ? { [bambaMonth()]: saved } : {});
    all[n.id] = { months: { ...months, [month]: g } };
  } else all[n.id] = g;
  try { localStorage.setItem(GOALS_KEY, JSON.stringify(all)); return true; } catch (e) { return false; }
}

/** Atingimento do mês: realizado, meta, %, projeção pelo ritmo de dias úteis e quanto falta por dia útil. */
export function attainment(n) {
  const today = n.id === "bamba" ? bambaCalendarToday() : new Date(); today.setHours(0, 0, 0, 0);
  const r = monthRange(0, today), previous = monthRange(-1, today);
  const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);
  const total = businessDays(r[0], r[1]), done = Math.max(1, businessDays(r[0], tomorrow)), left = Math.max(0, businessDays(tomorrow, r[1]));
  const g = getGoals(n);
  return metricDefs(n).map(m => {
    const v = m.count(r); const goal = Number(g[m.id]) || 0;
    const proj = Math.round(v / done * total);
    return { id: m.id, label: m.label, money: !!m.money, value: v, goal, pct: goal ? Math.round(v / goal * 100) : null,
      proj, onTrack: goal ? proj >= goal : null, perDay: goal && left ? Math.max(0, Math.ceil((goal - v) / left)) : 0, prev: m.count(previous) };
  });
}
/** Série semanal (últimas 8 semanas, segunda a domingo). */
export function weeklySeries(n, id, weeks) {
  const m = metricDefs(n).find(x => x.id === id); if (!m) return [];
  const w = weeks || 8; const d = n.id === "bamba" ? bambaCalendarToday() : new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const out = [];
  for (let i = w - 1; i >= 0; i--) { const s = new Date(d); s.setDate(s.getDate() - i * 7); const e = new Date(s); e.setDate(e.getDate() + 7); out.push({ label: s.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }), v: m.count([s, e]) }); }
  return out;
}
function barChart(series, color, title) {
  // Barras semanais com grade suave, trilho de fundo e destaque para a semana atual.
  const W = 320, H = 132, top = 16, base = H - 20, left = 22, right = 6, bw = (W - left - right) / series.length;
  const raw = Math.max(1, ...series.map(s => s.v)); const step = raw <= 4 ? 1 : Math.ceil(raw / 4); const mx = step * Math.ceil(raw / step);
  const y = v => base - v / mx * (base - top);
  const ticks = []; for (let v = 0; v <= mx; v += step) ticks.push(v);
  const gid = "g" + Math.random().toString(36).slice(2, 8);
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(title)}: ${series.map(s => s.label + " " + s.v).join(", ")}" style="width:100%;height:auto">
    <defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="${color}" stop-opacity=".72"/></linearGradient></defs>
    <g class="grid">${ticks.map(v => `<line x1="${left}" x2="${W - right}" y1="${y(v)}" y2="${y(v)}"/><text class="ax" x="${left - 6}" y="${y(v) + 3}" text-anchor="end">${v}</text>`).join("")}</g>
    ${series.map((s, i) => { const x = left + i * bw + bw * .18, w = bw * .64, h = base - y(s.v); const cur = i === series.length - 1;
      return `<rect class="bar-track" x="${x}" y="${top}" width="${w}" height="${base - top}" rx="4"/>
      ${s.v ? `<rect x="${x}" y="${y(s.v)}" width="${w}" height="${Math.max(h, 2)}" rx="4" fill="url(#${gid})" opacity="${cur ? 1 : .78}"><title>${esc(s.label)}: ${s.v}</title></rect><text class="val" x="${x + w / 2}" y="${y(s.v) - 4}" text-anchor="middle">${s.v}</text>` : ""}
      <text class="ax" x="${x + w / 2}" y="${H - 5}" text-anchor="middle" ${cur ? 'font-weight="600"' : ""}>${cur ? "atual" : esc(s.label)}</text>`; }).join("")}</svg>`;
}

// ---------------------------------------------------------------- briefing (regras locais, sem IA)
/** Lista de recomendações a partir dos dados. Cada item: { text, go?, open?, tone }. */
export function briefing(n) {
  const out = [];
  const accs = nicheAccounts(n.id);
  const open = accs.filter(a => a.stage >= 1 && a.stage <= 5);
  attainment(n).filter(x => x.goal && !x.onTrack).slice(0, 3).forEach(x => out.push({ tone: "warn", go: n.route ? "rota" : "hoje",
    text: `${x.label}: ${x.money ? money(x.value) : x.value} de ${x.money ? money(x.goal) : x.goal} (${x.pct}%). No ritmo atual o mês fecha em ${x.money ? moneyShort(x.proj) : x.proj}. ${x.perDay ? `Faltam ${x.money ? money(x.perDay) : x.perDay} por dia útil.` : ""}` }));
  const late = openTasks(n.id).filter(t => (daysFromToday(t.due_date) ?? 1) < 0);
  if (late.length) out.push({ tone: "bad", go: "hoje", text: `${late.length} ${late.length === 1 ? "tarefa atrasada" : "tarefas atrasadas"}. Comece por elas antes de abrir lead novo.` });
  const pool = Object.values(loadPool(n.id).leads).filter(l => l.status === "novo");
  if (pool.length) {
    const by = {}; pool.forEach(l => { by[l.bairro] = (by[l.bairro] || 0) + 1; });
    const top = Object.entries(by).sort((a, b) => b[1] - a[1])[0];
    out.push({ tone: "", go: "captar", text: `${pool.length} leads captados esperando triagem${top ? `, a maior parte em ${top[0]} (${top[1]})` : ""}. Mande os melhores para o funil.` });
  } else if (!accs.length) out.push({ tone: "", go: "captar", text: "Funil vazio. Use Captar leads para trazer os estabelecimentos da sua área." });
  const untouched = open.filter(a => a.stage === 1 && !a.last_touch_at);
  if (untouched.length) {
    const withPhone = untouched.filter(a => onlyDigits(a.phone).length >= 8).length;
    out.push({ tone: "", go: withPhone ? "ligacoes" : n.route ? "rota" : "contas", text: `${untouched.length} no primeiro estágio sem nenhum contato. ${withPhone ? withPhone + " têm telefone: dá para começar pelo Roteiro de ligações." : "Nenhum tem telefone: o caminho é a visita."}` });
  }
  if (n.route) {
    const tasted = open.filter(a => a.stage === 3 && (a.custom || {}).amostra_em && daysFromToday(a.custom.amostra_em) <= -5);
    if (tasted.length) out.push({ tone: "warn", open: tasted[0].id, text: `${tasted.length} ${tasted.length === 1 ? "degustação" : "degustações"} sem retorno há 5 dias ou mais (ex.: ${tasted[0].name}). Volte para fechar o 1º pedido.` });
    const due = reorderDue(n);
    if (due.length) out.push({ tone: "warn", go: "rota", text: `${due.length} ${due.length === 1 ? "cliente com recompra atrasada" : "clientes com recompra atrasada"}. Coloque no roteiro de hoje.` });
    const byB = {}; accs.forEach(a => { const b = bairroOf(a, n) || "Sem bairro"; byB[b] = byB[b] || { t: 0, w: 0 }; byB[b].t++; if (a.stage >= 5) byB[b].w++; });
    const best = Object.entries(byB).filter(([, v]) => v.t >= 5 && v.w).sort((a, b) => b[1].w / b[1].t - a[1].w / a[1].t)[0];
    if (best) out.push({ tone: "ok", go: "rota", text: `${best[0]} converte melhor até agora: ${best[1].w} de ${best[1].t} pontos com pedido (${Math.round(best[1].w / best[1].t * 100)}%). Vale concentrar visitas lá.` });
  } else {
    const stale = open.filter(a => a.stage >= 3 && a.last_touch_at && daysFromToday(a.last_touch_at) <= -7);
    if (stale.length) out.push({ tone: "warn", open: stale[0].id, text: `${stale.length} oportunidades avançadas paradas há 7 dias ou mais (ex.: ${stale[0].name}).` });
  }
  const noNext = open.filter(a => !state.activities.some(x => x.account_id === a.id && x.kind === "task" && !x.done_at));
  if (noNext.length) out.push({ tone: "", go: "hoje", text: `${noNext.length} em aberto sem próximo passo agendado.` });
  return out;
}
export function briefingHtml(n, max) {
  const items = briefing(n).slice(0, max || 8);
  return items.length ? `<ul class="brief">${items.map(b => `<li class="${b.tone ? "t-" + b.tone : ""}"><span>${esc(b.text)}</span>${b.go ? `<button class="btn sm ghost" data-go="${b.go}">Ir</button>` : b.open ? `<button class="btn sm ghost" data-open="${esc(b.open)}">Abrir</button>` : ""}</li>`).join("")}</ul>`
    : `<div class="hint">Sem alertas. Siga o plano do dia.</div>`;
}
/** Sugestões da IA: envia indicadores agregados, sem o texto de alertas individuais. */
export async function aiSuggestions(n) {
  const at = attainment(n);
  const accs = nicheAccounts(n.id);
  const stages = n.stages.map((s, i) => s.name + ": " + accs.filter(a => a.stage === i + 1).length).join("; ");
  const prompt = "Sou vendedor e quero um plano para esta semana. Com base SÓ nestes números, me dê de 4 a 6 ações priorizadas, objetivas, em tópicos curtos, dizendo por que cada uma. Não invente números nem fatos de mercado; se faltar dado, diga qual.\n\n" +
    "Metas do mês (realizado/meta, projeção):\n" + at.map(x => `- ${x.label}: ${x.value}/${x.goal || "sem meta"}, projeção ${x.proj}, mês anterior ${x.prev}`).join("\n") +
    "\n\nFunil: " + stages + "; perdidos: " + accs.filter(a => a.stage === 0).length +
    "\n\nTarefas vencidas: " + openTasks(n.id).filter(t => (daysFromToday(t.due_date) ?? 1) < 0).length +
    (n.route ? "\nRecompras pendentes: " + reorderDue(n).length : "");
  return agent.ask(n, prompt, { timeout: 45000 });
}

// ---------------------------------------------------------------- painel de metas (Relatórios)
export function goalsPanelHtml(n) {
  const at = attainment(n); const g = getGoals(n);
  const mName = (n.id === "bamba" ? bambaCalendarToday() : new Date()).toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  const keys = n.route ? ["visitas", "pedidos", "leads"] : ["contatos", "ganhos", "leads"];
  const colors = ["var(--niche, #3B6FD8)", "#22955A", "#7352C7"];
  return `<section class="panel goals"><div class="panel-h"><h3>Metas de ${esc(mName)}</h3>${canEdit("relatorios") ? `<button class="btn sm no-print" id="gEdit">${ic("target")}Editar metas</button>` : ""}</div>
    <div class="panel-b">
      ${g._premissa ? `<div class="hint" style="margin-bottom:10px">Metas iniciais vindas das premissas da rota (semana vezes 4). Ajuste em Editar metas.</div>` : ""}
      <div class="goal-grid">${at.map(x => `<div class="goal ${x.goal ? (x.onTrack ? "on" : "off") : "none"}">
        <div class="row between small"><span>${esc(x.label)}</span>${x.pct !== null ? `<b class="num">${x.pct}%</b>` : `<span class="faint">sem meta</span>`}</div>
        <div class="v num">${x.money ? moneyShort(x.value) : x.value}${x.goal ? `<span class="faint"> / ${x.money ? moneyShort(x.goal) : x.goal}</span>` : ""}</div>
        <div class="bar"><i style="width:${x.goal ? Math.min(100, x.pct) : 0}%"></i></div>
        <div class="s small muted">${x.goal ? (x.onTrack ? "No ritmo: fecha em " : "Abaixo do ritmo: fecha em ") + (x.money ? moneyShort(x.proj) : x.proj) + (x.perDay && !x.onTrack ? `. Precisa de ${x.money ? moneyShort(x.perDay) : x.perDay} por dia útil` : "") : `Mês passado: ${x.money ? moneyShort(x.prev) : x.prev}`}</div></div>`).join("")}</div>
      <div class="grid g3" style="margin-top:16px">${keys.map((k, i) => { const m = metricDefs(n).find(x => x.id === k); return `<div><div class="small muted" style="margin-bottom:4px">${esc(m.label)} por semana</div>${barChart(weeklySeries(n, k), colors[i], m.label)}</div>`; }).join("")}</div>
    </div></section>
    <section class="panel" style="margin-top:16px"><div class="panel-h"><h3>Briefing</h3><button class="btn sm no-print" id="gAI" ${agent.hasKey() ? "" : `disabled title="Configure a chave de IA em Configurações"`}>${ic("assist")}Sugestões da IA</button></div>
      <div class="panel-b">${briefingHtml(n)}<div id="gAIOut"></div></div></section>`;
}
export function bindGoalsPanel(el, n, ctx) {
  const e = $("#gEdit", el); if (e) e.onclick = () => goalsModal(n, ctx);
  const ai = $("#gAI", el); if (ai) ai.onclick = async () => {
    const out = $("#gAIOut", el); ai.disabled = true; out.innerHTML = `<div class="hint" style="margin-top:10px">Pensando…</div>`;
    const r = await aiSuggestions(n); ai.disabled = false;
    out.innerHTML = r.ok ? `<div class="ai-box"><div class="small muted">Sugestão da IA (Google Gemini) a partir dos seus números. Confira antes de agir.</div><div class="pre-wrap">${esc(r.text)}</div></div>` : `<div class="notice" style="margin-top:10px">IA indisponível: ${esc(r.error)}</div>`;
  };
  $$("[data-go]", el).forEach(b => b.onclick = () => ctx.switchView(b.dataset.go));
  $$("[data-open]", el).forEach(b => b.onclick = ev => { ev.preventDefault(); ctx.openAccount(b.dataset.open); });
}
export function goalsModal(n, ctx) {
  if (!canEdit("relatorios")) return;
  const g = getGoals(n); const defs = metricDefs(n);
  const m = openModal({ title: "Metas do mês", size: "sm", body: `<div class="stack"><div class="hint">Deixe em branco o que não quer acompanhar. ${n.id === "bamba" ? "As metas serão salvas para o mês selecionado." : "Os valores se aplicam a cada mês."}</div>
    ${n.id === "bamba" ? `<label class="field"><span class="f">Mês de referência</span><input class="input" id="gMonth" type="month" required value="${bambaMonth()}"></label>` : ""}
    ${defs.map(d => `<div class="field"><label class="f" for="g_${d.id}">${esc(d.label)}${d.money ? " (R$)" : ""}</label><input class="input" type="number" min="0" step="${d.money ? "0.01" : "1"}" id="g_${d.id}" value="${esc(g[d.id] ?? "")}"></div>`).join("")}</div>`,
    footer: `<button class="btn" data-x>Cancelar</button><button class="btn pri" data-ok>Salvar metas</button>` });
  m.querySelector("[data-x]").onclick = () => m.close();
  const month = $("#gMonth", m);
  if (month) month.onchange = () => {
    if (!month.value) return;
    const saved = getGoals(n, month.value);
    defs.forEach(d => { $("#g_" + d.id, m).value = saved[d.id] ?? ""; });
  };
  m.querySelector("[data-ok]").onclick = () => {
    if (!canEdit("relatorios")) return;
    const invalid = m.querySelector("input:invalid");
    if (invalid) { invalid.reportValidity(); return; }
    const out = {};
    defs.forEach(d => { const v = $("#g_" + d.id, m).value; if (v !== "") out[d.id] = Number(v); });
    if (!setGoals(n, out, month?.value)) { toast("Não foi possível salvar as metas neste navegador."); return; }
    m.close(); toast("Metas salvas."); ctx.render();
  };
}

// ---------------------------------------------------------------- roteiros (visita e ligação)
const DEFAULT_CALL = [
  "Abertura: diga seu nome, empresa e por que ligou em uma frase.",
  "Pergunte se fala com quem decide as compras. Se não, peça o nome e o melhor horário dessa pessoa.",
  "Uma pergunta de descoberta (veja o Playbook) e escute.",
  "Proponha o próximo passo concreto: visita, reunião ou envio de material, com dia e hora.",
  "Confirme o WhatsApp para mandar o resumo e registre o resultado aqui."
];
const DEFAULT_VISIT = [
  "Antes: confira a ficha, o horário bom para visita e quem decide.",
  "Chegada: apresente-se no balcão, fora do horário de pico, e peça para falar com quem decide.",
  "Descoberta: duas ou três perguntas do Playbook.",
  "Demonstração ou amostra, se fizer sentido.",
  "Combine o próximo passo com data e registre a visita na hora."
];
export function callScript(n) { return n.callScript && n.callScript.length ? n.callScript : DEFAULT_CALL; }
export function visitScript(n) { return n.visitScript && n.visitScript.length ? n.visitScript : DEFAULT_VISIT; }

// ---------------------------------------------------------------- Roteiro de ligações
let callFilter = { bairro: "", scope: "fila" };
const OUTCOMES = [
  { id: "agendou", label: "Agendou visita/reunião" },
  { id: "retornar", label: "Retornar depois" },
  { id: "naoatendeu", label: "Não atendeu" },
  { id: "semint", label: "Sem interesse" }
];
/** Fila de ligações: ligações vencidas primeiro, depois quem nunca foi contatado, depois o contato mais antigo. */
export function callQueue(n) {
  const accs = nicheAccounts(n.id).filter(a => a.stage >= 1 && a.stage <= 5 && onlyDigits(a.phone).length >= 8);
  const score = a => {
    const t = state.activities.filter(x => x.account_id === a.id && x.kind === "task" && !x.done_at && /liga/i.test((x.channel || "") + " " + x.title)).sort((x, y) => String(x.due_date).localeCompare(String(y.due_date)))[0];
    if (t && (daysFromToday(t.due_date) ?? 1) <= 0) return [0, t.due_date];
    if (!a.last_touch_at) return [1, a.created_at || ""];
    if (t) return [3, t.due_date];
    return [2, a.last_touch_at];
  };
  return accs.map(a => ({ a, s: score(a) })).sort((x, y) => x.s[0] - y.s[0] || String(x.s[1]).localeCompare(String(y.s[1]))).map(x => Object.assign(x.a, { _q: x.s[0] }));
}
export function registerCallOutcome(a, outcome, n, extra) {
  const notes = (extra && extra.notes) || "";
  const label = { agendou: "Atendeu: próximo passo agendado", retornar: "Atendeu: pediu retorno", naoatendeu: "Não atendeu", semint: "Atendeu: sem interesse" }[outcome];
  addActivity({ account_id: a.id, niche: a.niche, kind: "call", channel: "Ligação", title: label, notes, done_at: nowIso() });
  state.activities.filter(x => x.account_id === a.id && x.kind === "task" && !x.done_at && /liga/i.test((x.channel || "") + " " + x.title)).forEach(x => updateActivity(x.id, { done_at: nowIso() }));
  if (outcome === "agendou") ensureTask(a.id, n.route ? "Visita agendada por telefone" : "Reunião agendada por telefone", Math.max(0, (extra && extra.days) || 1), n.route ? "Visita" : "Reunião");
  if (outcome === "retornar") ensureTask(a.id, "Ligar de novo", (extra && extra.days) || 2, "Ligação");
  if (outcome === "naoatendeu") {
    const tries = state.activities.filter(x => x.account_id === a.id && x.kind === "call" && x.title === "Não atendeu").length;
    if (tries >= 3) ensureTask(a.id, n.route ? "Visitar: 3 ligações sem resposta" : "Mandar WhatsApp: 3 ligações sem resposta", 1, n.route ? "Visita" : "WhatsApp");
    else ensureTask(a.id, "Ligar de novo", 1, "Ligação");
  }
  if (outcome === "semint") { const reason = n.lostReasons.find(r => /interesse|perfil/i.test(r)) || "Outro"; moveStage(a.id, 0, { lost_reason: reason }); }
}
export function renderLigacoes(el, ctx) {
  const n = niche();
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const callsToday = state.activities.filter(x => x.niche === n.id && x.kind === "call" && new Date(x.created_at) >= today).length;
  const at = attainment(n).find(x => x.id === "ligacoes");
  const r = monthRange(0); const bd = Math.max(1, businessDays(r[0], r[1]));
  const daily = at && at.goal ? Math.ceil(at.goal / bd) : 0;
  let q = callQueue(n);
  const bairros = n.route ? [...new Set(q.map(a => bairroOf(a, n)).filter(Boolean))].sort() : [];
  if (callFilter.bairro) q = q.filter(a => bairroOf(a, n) === callFilter.bairro);
  if (callFilter.scope === "fila") q = q.filter(a => a._q <= 1);
  const tag = a => a._q === 0 ? `<span class="tag bad">Retorno vencido</span>` : a._q === 1 ? `<span class="tag">Nunca contatado</span>` : "";
  el.innerHTML = `<div class="page-head"><div><h1>Roteiro de ligações</h1><p>Fila do dia: retornos vencidos primeiro, depois quem nunca foi contatado. Ligue, marque o resultado e o próximo passo nasce sozinho.</p></div></div>
    <div class="metrics" style="margin-bottom:16px"><div class="metric"><div class="l">Ligações hoje</div><div class="v">${callsToday}${daily ? `<span class="faint" style="font-size:.6em"> / ${daily}</span>` : ""}</div><div class="s">${daily ? "Meta diária pela meta do mês" : "Defina a meta de ligações em Relatórios"}</div></div>
      <div class="metric"><div class="l">Na fila</div><div class="v">${callQueue(n).filter(a => a._q <= 1).length}</div><div class="s">Retornos e primeiros contatos</div></div>
      <div class="metric"><div class="l">Ligações no mês</div><div class="v">${at ? at.value : 0}</div><div class="s">${at && at.goal ? at.pct + "% da meta" : "Sem meta"}</div></div></div>
    <div class="grid" style="grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:16px" id="callGrid">
      <section class="panel"><div class="panel-h"><h3>Quem ligar</h3><span class="meta">${q.length}</span></div>
        <div class="panel-b" style="padding-bottom:0"><div class="toolbar" style="margin:0"><div class="seg">${[["fila", "Fila de hoje"], ["todos", "Todos com telefone"]].map(([k, l]) => `<button data-cs="${k}" class="${callFilter.scope === k ? "on" : ""}">${l}</button>`).join("")}</div>
          ${bairros.length ? `<select class="input" id="clB" aria-label="Bairro"><option value="">Todos os bairros</option>${bairros.map(b => `<option ${callFilter.bairro === b ? "selected" : ""}>${esc(b)}</option>`).join("")}</select>` : ""}</div></div>
        <div class="panel-b flush">${q.length ? q.slice(0, 60).map(a => `<div class="li call-row" data-acc="${a.id}" style="align-items:flex-start">
          <div class="grow" style="min-width:0"><div class="row" style="gap:8px"><a href="#" class="t" data-open="${a.id}">${esc(a.name)}</a>${tag(a)}</div>
            <div class="s"><span class="num">${esc(a.phone)}</span>${n.route && bairroOf(a, n) ? `<span>${esc(bairroOf(a, n))}</span>` : ""}<span>${esc(a.stage ? n.stages[a.stage - 1].name : "")}</span>${a.contact_name ? `<span>${esc(a.contact_name)}</span>` : ""}${(a.custom || {}).horario_visita ? `<span>melhor horário ${esc(a.custom.horario_visita)}</span>` : ""}</div>
            <div class="row" style="gap:6px;margin-top:6px">${OUTCOMES.map(o => `<button class="btn sm ${o.id === "agendou" ? "pri" : o.id === "semint" ? "ghost" : ""}" data-out="${o.id}" data-id="${a.id}">${esc(o.label)}</button>`).join("")}</div></div>
          <a class="btn" href="tel:+${onlyDigits(a.phone).length <= 11 ? "55" + onlyDigits(a.phone) : onlyDigits(a.phone)}" data-call="${a.id}">${ic("phone")}Ligar</a></div>`).join("")
          : `<div class="empty">${callFilter.scope === "fila" ? "Fila zerada. Veja Todos com telefone ou capte novos leads." : "Nenhum lead em aberto com telefone."}</div>`}</div></section>
      <section class="panel"><div class="panel-h"><h3>Roteiro da ligação</h3></div><div class="panel-b prose"><ol>${callScript(n).map(s => `<li>${esc(ctx.renderTemplate(s, null))}</li>`).join("")}</ol>
        ${n.discovery && n.discovery.length ? `<div class="form-sec">Perguntas que funcionam</div><ul>${n.discovery.slice(0, 4).map(s => `<li>${esc(s)}</li>`).join("")}</ul>` : ""}
        <div class="hint">Se pedirem para não ligar mais, marque Sem interesse e escreva isso na ficha.</div></div></section>
    </div>`;
  $$("[data-cs]", el).forEach(b => b.onclick = () => { callFilter.scope = b.dataset.cs; ctx.render(); });
  const sb = $("#clB", el); if (sb) sb.onchange = () => { callFilter.bairro = sb.value; ctx.render(); };
  $$("[data-open]", el).forEach(b => b.onclick = e => { e.preventDefault(); ctx.openAccount(b.dataset.open); });
  $$("[data-call]", el).forEach(b => b.addEventListener("click", () => { b.closest(".call-row").classList.add("calling"); }));
  $$("[data-out]", el).forEach(b => b.onclick = async () => {
    const a = accountById(b.dataset.id); const o = b.dataset.out;
    if (o === "semint" && !(await confirmBox("Marcar " + a.name + " como perdido por falta de interesse?", "Marcar", true))) return;
    let extra = {};
    if (o === "agendou" || o === "retornar") {
      const days = await pickDays(o === "agendou" ? "Para quando ficou?" : "Ligar de novo em", o === "agendou" ? [0, 1, 2, 3, 5] : [1, 2, 3, 7, 14]);
      if (days === null) return; extra.days = days;
    }
    registerCallOutcome(a, o, n, extra);
    toast({ agendou: "Agendado.", retornar: "Retorno agendado.", naoatendeu: "Registrado. Nova tentativa amanhã.", semint: "Marcado como perdido." }[o]);
    ctx.render();
  });
}
function pickDays(title, opts) {
  return new Promise(res => {
    const m = openModal({ title, size: "sm", body: `<div class="row">${opts.map(d => `<button class="btn" data-d="${d}">${d === 0 ? "Hoje" : d === 1 ? "Amanhã" : "D+" + d}</button>`).join("")}</div>`, footer: `<button class="btn" data-x>Cancelar</button>` });
    let done = false;
    $$("[data-d]", m).forEach(b => b.onclick = () => { done = true; m.close(); res(Number(b.dataset.d)); });
    m.querySelector("[data-x]").onclick = () => { m.close(); if (!done) res(null); };
  });
}
