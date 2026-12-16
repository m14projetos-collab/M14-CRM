// M14 CRM — Início: indicadores comerciais por período, comparação com o período anterior e consulta dos registros.
// Tudo calculado na hora a partir dos dados cadastrados (contas, atividades, cobranças). Fórmulas em FORMULAS.
import { state, nicheAccounts, accountValue, stageProb, openTasks, nicheCharges, chargeStatus, todayIso } from "./store.js";
import { esc, $, $$, money, moneyShort, fmtDate, daysFromToday, relDay, ic, openModal } from "./ui.js";
import { getGoals } from "./metas.js";
import { ROUTE_CH, reorderDue } from "./route.js";
import { carteiraCfg, classify, isCustomer, isOpenDeal, noNextAction, stalledDeals } from "./carteira.js";
import { bambaCalendarToday, bambaCommercialOrders, bambaOrdersInRange } from "./products.js";
import { canEdit, canView } from "./permissoes.js";

const PKEY = "m14_period";
export const PERIODS = [["hoje", "Hoje"], ["semana", "Semana"], ["mes", "Mês"], ["trimestre", "Trimestre"], ["ano", "Ano"], ["custom", "Período"]];

/** Período salvo nesta aba (sessionStorage): { kind, from, to } com datas ISO (to inclusivo). */
export function getPeriod() {
  try { const p = JSON.parse(sessionStorage.getItem(PKEY) || "null"); if (p && p.kind) return p; } catch (e) { /* ignore */ }
  return { kind: "mes" };
}
export function setPeriod(p) { try { sessionStorage.setItem(PKEY, JSON.stringify(p)); } catch (e) { /* ignore */ } }

function d0(x) { const d = new Date(x); d.setHours(0, 0, 0, 0); return d; }
function iso(d) { return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
/** Intervalo [início, fim) em horário local, mais o período anterior de mesmo tamanho. */
export function periodRange(p, n) {
  const t = n?.id === "bamba" ? bambaCalendarToday() : d0(new Date()); let a, b, prevA, prevB;
  const k = (p && p.kind) || "mes";
  if (k === "hoje") { a = t; b = new Date(t); b.setDate(b.getDate() + 1); prevA = new Date(t); prevA.setDate(prevA.getDate() - 1); prevB = t; }
  else if (k === "semana") { a = new Date(t); a.setDate(a.getDate() - ((a.getDay() + 6) % 7)); b = new Date(a); b.setDate(b.getDate() + 7); prevA = new Date(a); prevA.setDate(prevA.getDate() - 7); prevB = a; }
  else if (k === "trimestre") { a = new Date(t.getFullYear(), Math.floor(t.getMonth() / 3) * 3, 1); b = new Date(a); b.setMonth(b.getMonth() + 3); prevA = new Date(a); prevA.setMonth(prevA.getMonth() - 3); prevB = a; }
  else if (k === "ano") { a = new Date(t.getFullYear(), 0, 1); b = new Date(t.getFullYear() + 1, 0, 1); prevA = new Date(t.getFullYear() - 1, 0, 1); prevB = a; }
  else if (k === "custom" && p.from && p.to && p.from <= p.to) {
    a = d0(p.from + "T00:00:00"); b = d0(p.to + "T00:00:00"); b.setDate(b.getDate() + 1);
    const len = b - a; prevB = a; prevA = new Date(a.getTime() - len);
  } else { a = new Date(t.getFullYear(), t.getMonth(), 1); b = new Date(t.getFullYear(), t.getMonth() + 1, 1); prevA = new Date(t.getFullYear(), t.getMonth() - 1, 1); prevB = a; }
  const lastDay = new Date(b); lastDay.setDate(lastDay.getDate() - 1);
  return { kind: k, from: a, to: b, prev: [prevA, prevB], label: fmtDate(iso(a)) + (iso(a) === iso(lastDay) ? "" : " a " + fmtDate(iso(lastDay))) };
}
export function inR(v, r) { if (!v) return false; const s = String(v); const t = s.length <= 10 ? new Date(s + "T00:00:00") : new Date(s); return t >= r[0] && t < r[1]; }

/** Fórmulas exibidas na tela e na documentação (docs/indicadores.md). */
export const FORMULAS = [
  ["Vendas fechadas", "Contas que passaram a ganho (data do ganho, won_at) dentro do período. Valor = soma de quantidade × valor unitário da ficha (estimativa cadastrada)."],
  ["Pedidos (rota)", "Registros de Pedido da Rota no período. Na Bamba, também inclui os pedidos comerciais da ficha, sem cancelados ou pedidos só de bonificação. Datas da Bamba no horário de Brasília."],
  ["Meta", "Atingido = realizado ÷ meta mensal. Selecione Mês para comparar. Na Bamba, o editor também está no Início."],
  ["Pipeline aberto", "Soma do valor das oportunidades em aberto (antes de virar cliente), hoje. Não depende do período."],
  ["Previsão ponderada", "Soma de valor × probabilidade da fase de cada oportunidade em aberto. É estimativa, não garantia."],
  ["Taxa de conversão", "Ganhos ÷ (ganhos + perdidos) com data de ganho ou perda no período."],
  ["Follow-ups vencidos", "Tarefas abertas com data anterior a hoje (mais as de hoje, em separado)."],
  ["Sem próxima atividade", "Oportunidades em aberto sem nenhuma tarefa aberta."],
  ["Negócios parados", "Oportunidades em aberto sem nenhuma interação ou mudança de fase há N dias (padrão 14, ajustável)."],
  ["Carteira ativa", "Clientes com compra (último pedido ou data do ganho) dentro do prazo de inatividade (rota: 2 × prazo de recompra; demais: 90 dias)."],
  ["Recompra", "Clientes com último pedido há mais dias que o prazo de recompra do nicho."],
  ["Novos leads", "Contas cadastradas (created_at) dentro do período."],
  ["Faturado / Recebido", "Cobranças com vencimento no período (sem canceladas) / cobranças pagas com data de pagamento no período. Só quando há cobranças."],
  ["Comparação", "Mesmo indicador no período anterior de mesmo tamanho (ex.: mês anterior)."]
];

/** Calcula os indicadores do Início para o nicho e o período. Cada um traz as linhas que o explicam (clique). */
export function computeKpis(n, p) {
  const r = periodRange(p, n); const R = [r.from, r.to]; const P = r.prev;
  const accs = nicheAccounts(n.id); const cfg = carteiraCfg(n);
  const won = rg => accs.filter(a => isCustomer(a, n) && inR(a.won_at, rg));
  const lost = rg => accs.filter(a => a.stage === 0 && inR(a.lost_at, rg));
  const bambaOrders = n.id === "bamba" ? bambaCommercialOrders() : null;
  const orders = rg => bambaOrders ? bambaOrdersInRange(bambaOrders, rg) : state.activities.filter(x => x.niche === n.id && x.kind !== "task" && x.channel === ROUTE_CH.order && inR(x.done_at || x.created_at, rg));
  const periodOrders = n.route ? orders(R) : [];
  const sum = l => l.reduce((s, a) => s + accountValue(a), 0);
  const open = accs.filter(a => isOpenDeal(a, n));
  const tasks = openTasks(n.id);
  const late = tasks.filter(t => (daysFromToday(t.due_date) ?? 1) < 0), today = tasks.filter(t => daysFromToday(t.due_date) === 0);
  const ks = accs.map(a => ({ a, k: classify(a, n, cfg) }));
  const ativos = ks.filter(x => x.k.status === "ativo").map(x => x.a);
  const reorder = n.route ? reorderDue(n) : ks.filter(x => x.k.reativar && x.k.status !== "perdido").map(x => x.a);
  const w = won(R), wp = won(P), l = lost(R), lp = lost(P);
  const conv = (w.length + l.length) ? Math.round(w.length / (w.length + l.length) * 100) : null;
  const convPrev = (wp.length + lp.length) ? Math.round(wp.length / (wp.length + lp.length) * 100) : null;
  const goals = getGoals(n);
  const goalKey = n.route ? "pedidos" : (Number(goals.receita) ? "receita" : "ganhos");
  const goal = Number(goals[goalKey]) || 0;
  const goalDone = goalKey === "pedidos" ? periodOrders.length : goalKey === "receita" ? sum(w) : w.length;
  const charges = nicheCharges(n.id).filter(c => c.status !== "cancelada");
  const fat = charges.filter(c => inR(c.due_date, R)), rec = charges.filter(c => c.status === "paga" && inR(c.paid_at || c.due_date, R));
  const newLeads = accs.filter(a => inR(a.created_at, R)), newLeadsPrev = accs.filter(a => inR(a.created_at, P));
  return {
    range: r, goalKey, goal, goalDone, goalPremissa: !!goals._premissa, isMonth: r.kind === "mes",
    won: { n: w.length, v: sum(w), prevN: wp.length, prevV: sum(wp), rows: w },
    orders: n.route ? { n: periodOrders.length, prevN: orders(P).length, rows: periodOrders } : null,
    lost: { n: l.length, prevN: lp.length, rows: l },
    conv, convPrev,
    pipe: { v: sum(open), n: open.length, rows: open },
    weighted: { v: open.reduce((s, a) => s + accountValue(a) * stageProb(a, n) / 100, 0), hasProb: n.stages.some(s => Number(s.prob) > 0) },
    late: { n: late.length, today: today.length, rows: late.concat(today), total: tasks.length },
    noNext: { rows: noNextAction(n) }, stalled: { rows: stalledDeals(n, cfg), dias: cfg.paradoDias },
    ativos: { rows: ativos, total: accs.filter(a => isCustomer(a, n)).length },
    reorder: { rows: reorder },
    newLeads: { n: newLeads.length, prevN: newLeadsPrev.length, rows: newLeads },
    fin: charges.length ? { fat: fat.reduce((s, c) => s + (Number(c.amount) || 0), 0), rec: rec.reduce((s, c) => s + (Number(c.paid_amount) || Number(c.amount) || 0), 0), fatRows: fat, recRows: rec } : null
  };
}

function delta(cur, prev, label) {
  if (prev === null || prev === undefined || cur === null) return "";
  if (!prev && !cur) return `<span class="delta flat" title="Igual ao ${esc(label)}">=</span>`;
  if (!prev) return `<span class="delta up" title="Sem registro no ${esc(label)}">novo</span>`;
  const d = Math.round((cur - prev) / prev * 100);
  return `<span class="delta ${d > 0 ? "up" : d < 0 ? "down" : "flat"}" title="Comparado ao ${esc(label)}">${d > 0 ? "+" : ""}${d}%</span>`;
}

/** Faixa de período reaproveitável (Início e Relatórios). onChange recebe o novo período. */
export function periodBarHtml(p, extra, range = periodRange(p)) {
  const r = range;
  return `<div class="periodbar" role="group" aria-label="Período">
    <div class="seg" role="tablist">${PERIODS.map(([k, l]) => `<button role="tab" aria-selected="${p.kind === k}" class="${p.kind === k ? "on" : ""}" data-period="${k}">${l}</button>`).join("")}</div>
    ${p.kind === "custom" ? `<div class="dates"><label class="hidden" for="pFrom">De</label><input class="input" type="date" id="pFrom" value="${esc(p.from || todayIso(-30))}" aria-label="De"><span class="muted small">a</span><input class="input" type="date" id="pTo" value="${esc(p.to || todayIso())}" aria-label="Até"></div>` : ""}
    ${extra || ""}<span class="ref">${esc(r.label)}</span></div>`;
}
export function bindPeriodBar(el, p, onChange) {
  $$("[data-period]", el).forEach(b => b.onclick = () => { const np = { kind: b.dataset.period }; if (np.kind === "custom") { np.from = p.from || todayIso(-30); np.to = p.to || todayIso(); } setPeriod(np); onChange(np); });
  const f = $("#pFrom", el), t = $("#pTo", el);
  if (f && t) [f, t].forEach(i => i.onchange = () => { if (f.value && t.value && f.value <= t.value) { const np = { kind: "custom", from: f.value, to: t.value }; setPeriod(np); onChange(np); } });
}

/** HTML dos cartões de indicador do Início. */
export function kpisHtml(k, n) {
  const prevLbl = { hoje: "dia anterior", semana: "semana anterior", mes: "mês anterior", trimestre: "trimestre anterior", ano: "ano anterior" }[k.range.kind] || "período anterior";
  const card = (id, l, v, s, cls, extra) => `<button class="kpi ${cls || ""}" data-kpi="${id}" type="button" aria-label="${esc(l)}: ${esc(String(v).replace(/<[^>]+>/g, ""))}. Ver registros">
    <span class="l">${esc(l)}${extra || ""}</span><span class="v">${v}</span>${s ? `<span class="s">${s}</span>` : ""}</button>`;
  const ent = n.entity.plural.toLowerCase();
  const wonLabel = n.route ? "Pontos que viraram clientes" : "Vendas fechadas";
  const wonVal = k.won.v ? moneyShort(k.won.v) : String(k.won.n);
  const wonSub = k.won.v ? `${k.won.n} ${k.won.n === 1 ? "negócio" : "negócios"} · valor estimado na ficha` : (k.won.n ? "Valor indisponível: ficha sem quantidade × preço" : "Nenhum fechamento no período");
  const editBambaGoals = n.id === "bamba" && canEdit("relatorios");
  let meta;
  if (!k.isMonth) meta = `<div class="kpi lead na"><span class="l">Meta comercial</span><span class="v">Escolha Mês</span><span class="s">A meta é mensal. Selecione o período Mês para comparar.</span></div>`;
  else if (!k.goal) {
    const emptyGoal = '<span class="l">Meta comercial</span><span class="v">Sem meta definida</span>';
    meta = editBambaGoals ? `<div class="kpi lead na">${emptyGoal}<span class="s">Defina a meta de pedidos.</span></div>`
      : `<button class="kpi lead na" data-go="relatorios" type="button">${emptyGoal}<span class="s">Defina em Relatórios &gt; Metas do mês.</span></button>`;
  }
  else {
    const pct = Math.round(k.goalDone / k.goal * 100);
    const lbl = { pedidos: "pedidos", receita: "receita", ganhos: "clientes ganhos" }[k.goalKey];
    const fmt = v => k.goalKey === "receita" ? moneyShort(v) : v;
    meta = `<button class="kpi lead" data-kpi="${k.goalKey === "pedidos" ? "orders" : "won"}" type="button"><span class="l">Meta do mês · ${esc(lbl)}${k.goalPremissa ? ' <span class="faint">(premissa editável)</span>' : ""}</span>
      <span class="v">${pct}% <span class="goal-of">${fmt(k.goalDone)} de ${fmt(k.goal)}</span></span><span class="bar" aria-hidden="true"><i style="width:${Math.min(100, pct)}%"></i></span>
      <span class="s">Falta ${fmt(Math.max(0, k.goal - k.goalDone))}</span></button>`;
  }
  if (editBambaGoals) {
    meta = `<div class="kpi lead goal-kpi">${meta}<button class="btn sm ghost" id="homeEditGoals" type="button">${ic("target")}Editar metas</button></div>`;
  }
  const cards = [
    card("won", wonLabel, wonVal, wonSub, "lead", delta(k.won.v || k.won.n, k.won.prevV || k.won.prevN, prevLbl)),
    meta,
    k.orders ? card("orders", "Pedidos no período", k.orders.n, n.id === "bamba" && canView("operacao") ? "Pedidos comerciais da ficha e da Rota" : "Registrados na Rota de visitas", "", delta(k.orders.n, k.orders.prevN, prevLbl)) : "",
    card("pipe", "Pipeline aberto", moneyShort(k.pipe.v), `${k.pipe.n} ${k.pipe.n === 1 ? "oportunidade" : "oportunidades"} em aberto`),
    k.weighted.hasProb ? card("pipe", "Previsão ponderada", moneyShort(k.weighted.v), "Valor × probabilidade da fase (estimativa)") : "",
    card("late", "Follow-ups vencidos", `<span class="${k.late.n ? "bad" : ""}">${k.late.n}</span>`, `${k.late.today} para hoje · ${k.late.total} abertos`, k.late.n ? "warn" : ""),
    card("noNext", "Sem próxima atividade", k.noNext.rows.length, "Oportunidades abertas sem tarefa"),
    card("stalled", "Negócios parados", k.stalled.rows.length, `Sem interação há ${k.stalled.dias}+ dias`),
    card("ativos", "Carteira ativa", k.ativos.rows.length, `de ${k.ativos.total} ${k.ativos.total === 1 ? "cliente" : "clientes"}`),
    card("reorder", n.route ? "Recompra vencida" : "Para reativar", k.reorder.rows.length, n.route ? "Último pedido acima do prazo de recompra" : "Clientes inativos"),
    card("newLeads", "Novos leads", k.newLeads.n, `${esc(ent)} cadastrados no período`, "", delta(k.newLeads.n, k.newLeads.prevN, prevLbl)),
    card("conv", "Taxa de conversão", k.conv === null ? "–" : k.conv + "%", `${k.won.n} ganhos · ${k.lost.n} perdidos`, "", k.conv !== null && k.convPrev !== null ? delta(k.conv, k.convPrev, prevLbl) : "")
  ];
  const fin = k.fin ? `<section class="panel" style="margin-top:12px"><div class="panel-h"><h3>Fechado, faturado e recebido</h3><span class="meta">${esc(k.range.label)}</span></div>
    <div class="panel-b"><div class="fin-row"><span>Fechado (estimado) <b class="num">${money(k.won.v)}</b></span><button class="linkish" data-kpi="fat">Faturado <b class="num">${money(k.fin.fat)}</b></button><button class="linkish" data-kpi="rec">Recebido <b class="num">${money(k.fin.rec)}</b></button></div>
    <div class="hint" style="margin-top:6px">Fechado vem da ficha; faturado e recebido vêm das cobranças. São eventos diferentes e podem não bater no mesmo período.</div></div></section>` : "";
  return `<div class="kpis">${cards.join("")}</div>${fin}`;
}

/** Abre a lista de registros por trás de um indicador. */
export function openKpiRows(id, k, n, ctx) {
  const titles = { won: n.route ? "Pontos que viraram clientes" : "Vendas fechadas", orders: "Pedidos no período", pipe: "Pipeline aberto", late: "Follow-ups vencidos e de hoje", noNext: "Sem próxima atividade",
    stalled: "Negócios parados", ativos: "Carteira ativa", reorder: n.route ? "Recompra vencida" : "Para reativar", newLeads: "Novos leads", conv: "Ganhos e perdidos", fat: "Faturado", rec: "Recebido" };
  let rows = []; let kind = "acc";
  if (id === "conv") rows = k.won.rows.concat(k.lost.rows);
  else if (id === "late") { rows = k.late.rows; kind = "task"; }
  else if (id === "orders") { rows = k.orders ? k.orders.rows : []; kind = "act"; }
  else if (id === "fat" || id === "rec") { rows = id === "fat" ? k.fin.fatRows : k.fin.recRows; kind = "chg"; }
  else rows = (k[id] && k[id].rows) || [];
  const acc = idv => state.accounts.find(a => a.id === idv);
  const stageName = a => a.stage === 0 ? "Perdido" : (n.stages[a.stage - 1] || {}).name || "";
  const body = !rows.length ? `<div class="empty">Nenhum registro para este indicador no filtro atual.</div>` : `<div class="tbl-wrap" style="box-shadow:none"><table class="tbl"><thead><tr>
    ${kind === "acc" ? "<th>Nome</th><th>Fase</th><th class=\"r\">Valor</th><th>Data</th>" : kind === "task" ? "<th>Tarefa</th><th>Conta</th><th>Vence</th>" : kind === "act" ? "<th>Registro</th><th>Conta</th><th>Data</th>" : "<th>Cobrança</th><th>Conta</th><th class=\"r\">Valor</th><th>Situação</th>"}
    </tr></thead><tbody>${rows.slice(0, 300).map(x => {
      if (kind === "acc") return `<tr><td class="name" data-open="${x.id}"><b>${esc(x.name)}</b></td><td>${esc(stageName(x))}</td><td class="r num">${accountValue(x) ? money(accountValue(x)) : '<span class="faint">–</span>'}</td><td>${esc(fmtDate(x.won_at || x.lost_at || x.created_at))}</td></tr>`;
      const a = acc(x.account_id);
      if (kind === "task") return `<tr><td>${esc(x.title)}</td><td class="name" ${a ? `data-open="${a.id}"` : ""}>${esc(a ? a.name : "")}</td><td class="due ${daysFromToday(x.due_date) < 0 ? "late" : "today"}">${esc(relDay(x.due_date))}</td></tr>`;
      if (kind === "act") return `<tr><td>${esc(x.title)}${x.source ? `<div class="small faint">${esc(x.source)}</div>` : ""}</td><td class="name" ${a ? `data-open="${a.id}"` : ""}>${esc(a ? a.name : "")}</td><td>${esc(fmtDate(x.day || x.done_at || x.created_at))}</td></tr>`;
      return `<tr><td>${esc(x.description || "Cobrança")}</td><td class="name" ${a ? `data-open="${a.id}"` : ""}>${esc(a ? a.name : "")}</td><td class="r num">${money(x.amount)}</td><td>${esc(chargeStatus(x))}</td></tr>`;
    }).join("")}</tbody></table></div>${rows.length > 300 ? `<div class="hint">Mostrando 300 de ${rows.length}.</div>` : ""}`;
  const m = openModal({ title: titles[id] || "Registros", body: `<div class="muted small" style="margin-bottom:10px">${rows.length} ${rows.length === 1 ? "registro" : "registros"} · ${esc(k.range.label)}</div>${body}` });
  $$("[data-open]", m).forEach(b => b.onclick = () => { m.close(); ctx.openAccount(b.dataset.open); });
}

export function formulasHtml() {
  return `<details class="formula"><summary>Como cada indicador é calculado</summary><dl>${FORMULAS.map(([t, d]) => `<dt>${esc(t)}</dt><dd>${esc(d)}</dd>`).join("")}</dl>
    <p style="margin:8px 0 0">Responsável: as contas ainda não guardam responsável, então os números são da empresa inteira. Datas no fuso deste aparelho.</p></details>`;
}
