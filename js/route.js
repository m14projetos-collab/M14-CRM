// M14 CRM — Rota de visitas (venda de rota / porta a porta B2B).
// Ativa só em nichos que definem `route` (ex.: Bamba · Rota Zona Sul). Tudo local-first:
// visitas, degustações e pedidos viram atividades (kind "meeting" + channel) e campos do ponto (custom),
// então sincronizam com o banco pelas tabelas que já existem (sem migração nova).
// O roteiro do dia e as metas ficam só neste aparelho (state.routePlans / state.routeGoals).
import { state, save, niche, nicheAccounts, accountById, upsertAccount, addActivity, moveStage, ensureTask, updateActivity, todayIso, nowIso } from "./store.js";
import { esc, $, $$, toast, openModal, openExternal, ic, fmtDate, daysFromToday, download, csvCell } from "./ui.js";

let area = "";          // "" = todas as áreas
let bairroSel = "";     // filtro fino dentro da área
let scope = "open";     // open | all | won
let q = "";

export const ROUTE_CH = { visit: "Visita", tasting: "Degustação", order: "Pedido" };
const STOP_MAX = 10;    // Google Maps aceita destino + 9 paradas por link

// ---------------------------------------------------------------- dados
export function routeGoals(n) {
  const base = Object.assign({}, (n.route && n.route.goals) || {});
  return Object.assign(base, (state.routeGoals || {})[n.id] || {});
}
export function routePlan(n) {
  state.routePlans = state.routePlans || {};
  const p = state.routePlans[n.id] || { date: todayIso(), ids: [] };
  p.ids = p.ids.filter(id => { const a = accountById(id); return a && a.niche === n.id; });
  state.routePlans[n.id] = p;
  return p;
}
function setPlan(n, ids) { state.routePlans[n.id] = { date: todayIso(), ids: ids.slice() }; save(); }

/** Bairro do ponto: campo próprio ou, na falta, o bairro escrito no endereço. */
export function bairroOf(a, n) {
  const b = (a.custom || {}).bairro; if (b) return b;
  const all = (n.route ? n.route.areas.flatMap(x => x.bairros) : []);
  const addr = norm(a.address || "");
  return all.find(x => addr.includes(norm(x))) || "";
}
function norm(s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(); }
/** Encontra o bairro oficial a partir de um texto livre (CSV, Receita). */
export function matchBairro(text, n) {
  const t = norm(text).trim(); if (!t || !n.route) return "";
  return n.route.areas.flatMap(x => x.bairros).find(b => norm(b) === t) || "";
}
function areaOfBairro(b, n) { return (n.route.areas.find(x => x.bairros.includes(b)) || {}).id || ""; }
function stopAddress(a, n) {
  const b = bairroOf(a, n);
  if (a.address) return [a.address, b && !norm(a.address).includes(norm(b)) ? b : "", n.route.city + " - " + n.route.uf].filter(Boolean).join(", ");
  return [a.name, b, n.route.city + " - " + n.route.uf].filter(Boolean).join(", ");
}
function weekStart() { const d = new Date(); const wd = (d.getDay() + 6) % 7; d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - wd); return d; }
function countCh(n, ch, since) {
  return state.activities.filter(x => x.niche === n.id && x.channel === ch && x.kind !== "task" && new Date(x.created_at) >= since).length;
}

/** Recompra atrasada: ponto com pedido e último pedido há mais dias que a meta de recompra. */
export function reorderDue(n) {
  const g = routeGoals(n); const lim = Number(g.recompra_dias) || 21;
  return nicheAccounts(n.id).filter(a => a.stage >= 5 && (a.custom || {}).ultimo_pedido && -daysFromToday(a.custom.ultimo_pedido) >= lim);
}
export function routeStats(n) {
  const ws = weekStart(); const ms = new Date(); ms.setHours(0, 0, 0, 0); ms.setDate(1);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const accs = nicheAccounts(n.id);
  const visited = accs.filter(a => state.activities.some(x => x.account_id === a.id && x.channel === ROUTE_CH.visit && x.kind !== "task"));
  const ordered = visited.filter(a => Number((a.custom || {}).pedidos) > 0);
  return {
    visitsToday: countCh(n, ROUTE_CH.visit, today), visitsWeek: countCh(n, ROUTE_CH.visit, ws),
    tastingsWeek: countCh(n, ROUTE_CH.tasting, ws), ordersMonth: countCh(n, ROUTE_CH.order, ms),
    active: accs.filter(a => a.stage === 6).length, firstOrder: accs.filter(a => a.stage === 5).length,
    conv: visited.length ? Math.round(ordered.length / visited.length * 100) : null, visited: visited.length, ordered: ordered.length,
    reorder: reorderDue(n).length
  };
}

// ---------------------------------------------------------------- ações de rota (exportadas para teste)
export function registerVisit(a, notes) {
  addActivity({ account_id: a.id, niche: a.niche, kind: "meeting", channel: ROUTE_CH.visit, title: "Visita feita", notes: notes || "", done_at: nowIso() });
  closeTasks(a, ["Visita de apresentação"]);
  if (a.stage === 1 || a.stage === 0) moveStage(a.id, 2);
  if (a.stage <= 2) ensureTask(a.id, "Degustação no ponto", 3, "Visita");
}
export function registerTasting(a, sabores, notes) {
  const custom = Object.assign({}, a.custom || {}, { amostra_em: todayIso() });
  if (sabores) custom.sabores = sabores;
  upsertAccount({ id: a.id, custom });
  addActivity({ account_id: a.id, niche: a.niche, kind: "meeting", channel: ROUTE_CH.tasting, title: "Degustação" + (sabores ? ": " + sabores : ""), notes: notes || "", done_at: nowIso() });
  closeTasks(a, ["Degustação no ponto"]);
  if (a.stage < 3) moveStage(a.id, 3);
  ensureTask(a.id, "Retorno da degustação", 2, "WhatsApp");
}
export function registerOrder(a, latas, sabores, n) {
  const k = Number(latas) || 0;
  const custom = Object.assign({}, a.custom || {});
  custom.pedidos = (Number(custom.pedidos) || 0) + 1;
  custom.ultimo_pedido = todayIso();
  if (sabores) custom.sabores = sabores;
  const patch = { id: a.id, custom };
  if (k && !(Number(a.qty) > 0)) patch.qty = k;   // primeira estimativa de volume mensal, se ainda não houver
  upsertAccount(patch);
  addActivity({ account_id: a.id, niche: a.niche, kind: "meeting", channel: ROUTE_CH.order, title: "Pedido" + (k ? ": " + k + " latas" : "") + (sabores ? " (" + sabores + ")" : ""), notes: "", done_at: nowIso() });
  closeTasks(a, ["Retorno da degustação", "Revisita para fechar o 1º pedido", "Recompra"]);
  const target = custom.pedidos >= 2 ? 6 : 5;
  if (a.stage !== target && a.stage < target) moveStage(a.id, target);
  ensureTask(a.id, "Recompra", Number(routeGoals(n || niche()).recompra_dias) || 21, "WhatsApp");
}
function closeTasks(a, titles) {
  state.activities.filter(x => x.account_id === a.id && x.kind === "task" && !x.done_at && titles.includes(x.title)).forEach(x => updateActivity(x.id, { done_at: nowIso() }));
}

/** Links do Google Maps em trechos de até 10 paradas (partida = localização atual do celular). */
export function mapsLinks(n, ids, mode) {
  const stops = ids.map(id => accountById(id)).filter(Boolean).map(a => stopAddress(a, n));
  const out = [];
  for (let i = 0; i < stops.length; i += STOP_MAX) {
    const leg = stops.slice(i, i + STOP_MAX);
    const dest = leg[leg.length - 1]; const way = leg.slice(0, -1);
    out.push({ from: i + 1, to: i + leg.length, url: "https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(dest) + (way.length ? "&waypoints=" + encodeURIComponent(way.join("|")) : "") + "&travelmode=" + (mode || "walking") });
  }
  return out;
}

/** Roteirização simples: vizinho mais próximo a partir da sua posição (ou da 1ª parada). Paradas sem coordenada vão para o fim. */
export function optimizeOrder(ids, from) {
  const pts = ids.map(id => { const a = accountById(id); const c = (a && a.custom) || {}; return { id, lat: Number(c.lat), lon: Number(c.lon) }; });
  const has = pts.filter(p => p.lat && p.lon), none = pts.filter(p => !(p.lat && p.lon));
  if (has.length < 2) return { ids: ids.slice(), withCoords: has.length };
  const d = (a, b) => { const k = Math.cos((a.lat + b.lat) / 2 * Math.PI / 180); return Math.hypot(a.lat - b.lat, (a.lon - b.lon) * k); };
  let cur = from && from.lat ? from : has[0]; const left = has.slice(); const out = [];
  while (left.length) { let bi = 0; left.forEach((p, i) => { if (d(cur, p) < d(cur, left[bi])) bi = i; }); cur = left.splice(bi, 1)[0]; out.push(cur.id); }
  return { ids: out.concat(none.map(p => p.id)), withCoords: has.length };
}

// ---------------------------------------------------------------- tela
function stageTag(a, n) {
  if (a.stage === 0) return `<span class="tag bad">Perdido</span>`;
  const s = n.stages[a.stage - 1];
  return `<span class="stage"><i class="sw" style="background:${s.color}"></i>${esc(s.name)}</span>`;
}
function goalCell(label, v, goal, sub) {
  const pct = goal ? Math.min(100, Math.round(v / goal * 100)) : 0;
  return `<div class="metric"><div class="l">${label}</div><div class="v">${v}${goal ? `<span class="goal-of">/${goal}</span>` : ""}</div>
    ${goal ? `<div class="goal-bar" role="img" aria-label="${pct}% da meta"><i style="width:${pct}%"></i></div>` : ""}<div class="s">${sub}</div></div>`;
}

export function renderRota(el, ctx) {
  const n = niche();
  if (!n.route) { el.innerHTML = `<div class="empty boxed">Este nicho não usa rota de visitas. Troque para um nicho de rota (ex.: Bamba · Rota Zona Sul).</div>`; return; }
  const g = routeGoals(n); const st = routeStats(n); const plan = routePlan(n);
  const accs = nicheAccounts(n.id);
  const inScope = a => scope === "open" ? (a.stage >= 1 && a.stage <= 5) : scope === "won" ? a.stage >= 5 : true;
  const countArea = ar => accs.filter(a => inScope(a) && ar.bairros.includes(bairroOf(a, n))).length;
  const noBairro = accs.filter(a => inScope(a) && !bairroOf(a, n)).length;
  const curArea = n.route.areas.find(x => x.id === area);
  const qq = norm(q.trim());
  const list = accs.filter(a => {
    if (!inScope(a)) return false;
    const b = bairroOf(a, n);
    if (area === "_none" && b) return false;
    if (curArea && !curArea.bairros.includes(b)) return false;
    if (bairroSel && b !== bairroSel) return false;
    if (qq && !norm([a.name, a.legal_name, a.address, a.segment, b].join(" ")).includes(qq)) return false;
    return true;
  }).sort((x, y) => norm(bairroOf(x, n)).localeCompare(norm(bairroOf(y, n))) || (y.stage - x.stage) || x.name.localeCompare(y.name));
  const due = reorderDue(n);

  const stopRow = (a, i) => {
    const b = bairroOf(a, n); const c = a.custom || {};
    return `<div class="li stop" data-stop="${a.id}"><span class="stop-n num">${i + 1}</span>
      <div class="grow" style="min-width:0"><a href="#" class="t" data-open="${a.id}">${esc(a.name)}</a>
        <div class="s">${stageTag(a, n)}${b ? `<span>${esc(b)}</span>` : ""}${c.horario_visita ? `<span>${ic("clock")}${esc(c.horario_visita)}</span>` : ""}</div>
        <div class="stop-acts"><button class="btn sm" data-visit="${a.id}">Visitei</button><button class="btn sm" data-taste="${a.id}">Degustação</button><button class="btn sm" data-order="${a.id}">Pedido</button>
          ${a.phone ? `<button class="icon-btn wa" data-wa="${a.id}" title="WhatsApp" aria-label="WhatsApp">${ic("chat")}</button>` : ""}
          <button class="icon-btn" data-waze="${a.id}" title="Navegar com Waze" aria-label="Navegar com Waze">${ic("pin")}</button></div></div>
      <div class="stop-move"><button class="icon-btn" data-up="${i}" title="Subir" aria-label="Subir" ${i ? "" : "disabled"}>${ic("chevron", "rot-up")}</button>
        <button class="icon-btn" data-down="${i}" title="Descer" aria-label="Descer" ${i < plan.ids.length - 1 ? "" : "disabled"}>${ic("chevron", "rot-down")}</button>
        <button class="icon-btn" data-rm="${a.id}" title="Tirar do roteiro" aria-label="Tirar do roteiro">${ic("x")}</button></div></div>`;
  };
  const links = mapsLinks(n, plan.ids, state.routeMode || "walking");

  el.innerHTML = `
    <div class="page-head"><div><h1>Rota de visitas</h1><p>${esc(n.route.city)}: ${n.route.areas.length} áreas, ${accs.length} ${esc(n.entity.plural.toLowerCase())} cadastrados. Monte o roteiro do dia, registre visita, degustação e pedido na rua.</p></div>
      <div class="row"><button class="btn" id="rtGoals">${ic("target")}Metas</button><button class="btn" id="rtCsv">${ic("download")}Roteiro CSV</button><button class="btn pri" id="rtNew">${ic("plus")}Cadastrar ponto</button></div></div>
    <div class="metrics">
      ${goalCell("Visitas na semana", st.visitsWeek, Number(g.visitas_semana) || 0, `${st.visitsToday} hoje`)}
      ${goalCell("Degustações na semana", st.tastingsWeek, Number(g.degustacoes_semana) || 0, "Amostra com a equipe ou clientes")}
      ${goalCell("Pedidos no mês", st.ordersMonth, Number(g.pedidos_mes) || 0, `${st.firstOrder} no 1º pedido, ${st.active} recorrentes`)}
      <div class="metric"><div class="l">Visita para pedido</div><div class="v">${st.conv === null ? "–" : st.conv + "%"}</div><div class="s">${st.ordered} de ${st.visited} visitados compraram${st.reorder ? `, <b class="bad-t">${st.reorder} com recompra atrasada</b>` : ""}</div></div>
    </div>
    <div class="route-areas" role="tablist" aria-label="Áreas da rota">
      <button class="area ${area === "" ? "on" : ""}" data-area="">Todas <span class="num">${accs.filter(inScope).length}</span></button>
      ${n.route.areas.map(ar => `<button class="area ${area === ar.id ? "on" : ""}" data-area="${esc(ar.id)}">${esc(ar.name)} <span class="num">${countArea(ar)}</span></button>`).join("")}
      ${noBairro ? `<button class="area ${area === "_none" ? "on" : ""}" data-area="_none">Sem bairro <span class="num">${noBairro}</span></button>` : ""}
    </div>
    <div class="split route-split">
      <section class="panel"><div class="panel-h"><h3>${curArea ? esc(curArea.name) : area === "_none" ? "Sem bairro definido" : "Todos os pontos"}</h3>
          <div class="row" style="gap:8px"><div class="seg">${[["open", "Em negociação"], ["won", "Clientes"], ["all", "Todos"]].map(([k, l]) => `<button class="${scope === k ? "on" : ""}" data-scope="${k}">${l}</button>`).join("")}</div></div></div>
        <div class="panel-b" style="padding-bottom:6px"><div class="row" style="gap:8px">
          <input class="input" id="rtQ" placeholder="Buscar nome, rua ou segmento" value="${esc(q)}" style="flex:1;min-width:160px">
          ${curArea && curArea.bairros.length > 1 ? `<select class="input" id="rtBairro" style="max-width:190px"><option value="">Todos os bairros</option>${curArea.bairros.map(b => `<option ${bairroSel === b ? "selected" : ""}>${esc(b)}</option>`).join("")}</select>` : ""}
          ${list.some(a => !plan.ids.includes(a.id)) ? `<button class="btn" id="rtAddAll">Pôr todos no roteiro</button>` : ""}</div></div>
        <div class="panel-b flush">${list.length ? list.slice(0, 200).map(a => { const b = bairroOf(a, n); const c = a.custom || {}; const inPlan = plan.ids.includes(a.id); return `<div class="li">
            <div class="grow" style="min-width:0"><a href="#" class="t" data-open="${a.id}">${esc(a.name)}</a>
              <div class="s">${stageTag(a, n)}${a.segment ? `<span>${esc(a.segment)}</span>` : ""}${b ? `<span>${esc(b)}</span>` : '<span class="warn-t">sem bairro</span>'}${c.ultimo_pedido ? `<span>último pedido ${esc(fmtDate(c.ultimo_pedido))}</span>` : ""}</div></div>
            ${inPlan ? `<span class="tag ok">No roteiro</span>` : `<button class="btn sm" data-add="${a.id}">${ic("plus")}Roteiro</button>`}</div>`; }).join("")
          : `<div class="empty">Nenhum ponto aqui ainda. Cadastre na rua (botão Cadastrar ponto) ou importe a lista em Prospecção.</div>`}</div></section>
      <section class="panel route-plan"><div class="panel-h"><h3>Roteiro de hoje</h3><span class="meta">${plan.ids.length} ${plan.ids.length === 1 ? "parada" : "paradas"}</span></div>
        ${plan.ids.length ? `<div class="panel-b" style="padding-bottom:8px"><div class="row" style="gap:8px">
            <div class="seg" aria-label="Como vai se deslocar">${[["walking", "A pé"], ["driving", "Carro"], ["bicycling", "Bike"]].map(([k, l]) => `<button class="${(state.routeMode || "walking") === k ? "on" : ""}" data-mode="${k}">${l}</button>`).join("")}</div>
            ${links.map(l => `<button class="btn pri" data-maps="${esc(l.url)}">${ic("external")}${links.length > 1 ? `Maps ${l.from}–${l.to}` : "Abrir no Google Maps"}</button>`).join("")}
            ${plan.ids.length > 2 ? `<button class="btn" id="rtOpt" title="Ordena pela parada mais próxima, usando as coordenadas do mapa">${ic("route")}Otimizar ordem</button>` : ""}
            <button class="btn ghost" id="rtClear">Limpar</button></div>
            <div class="hint" style="margin-top:6px">Ordem das paradas = ordem abaixo. Sem endereço, o Maps busca pelo nome e bairro. A partida é onde você estiver.</div></div>
          <div class="panel-b flush">${plan.ids.map((id, i) => stopRow(accountById(id), i)).join("")}</div>`
        : `<div class="panel-b"><div class="empty" style="padding:18px 0">Escolha uma área e toque em <b>Roteiro</b> nos pontos que vai visitar hoje.</div></div>`}
        ${due.length ? `<div class="panel-h" style="border-top:1px solid var(--line)"><h3>Recompra atrasada</h3><span class="meta">${due.length}</span></div><div class="panel-b flush">${due.slice(0, 8).map(a => `<div class="li"><div class="grow" style="min-width:0"><a href="#" class="t" data-open="${a.id}">${esc(a.name)}</a><div class="s"><span>${esc(bairroOf(a, n) || "")}</span><span>último pedido ${esc(fmtDate(a.custom.ultimo_pedido))}</span></div></div>${plan.ids.includes(a.id) ? "" : `<button class="btn sm" data-add="${a.id}">${ic("plus")}Roteiro</button>`}${a.phone ? `<button class="icon-btn wa" data-wa2="${a.id}" title="WhatsApp de recompra" aria-label="WhatsApp de recompra">${ic("chat")}</button>` : ""}</div>`).join("")}</div>` : ""}
      </section>
    </div>`;

  const rerender = () => ctx.render();
  $$("[data-area]", el).forEach(b => b.onclick = () => { area = b.dataset.area; bairroSel = ""; rerender(); });
  $$("[data-scope]", el).forEach(b => b.onclick = () => { scope = b.dataset.scope; rerender(); });
  $$("[data-mode]", el).forEach(b => b.onclick = () => { state.routeMode = b.dataset.mode; save(); rerender(); });
  const qi = $("#rtQ", el); qi.oninput = () => { q = qi.value; clearTimeout(qi._t); qi._t = setTimeout(() => { rerender(); const x = $("#rtQ"); if (x) { x.focus(); x.setSelectionRange(x.value.length, x.value.length); } }, 250); };
  const bs = $("#rtBairro", el); if (bs) bs.onchange = () => { bairroSel = bs.value; rerender(); };
  $$("[data-open]", el).forEach(b => b.onclick = e => { e.preventDefault(); ctx.openAccount(b.dataset.open); });
  $$("[data-add]", el).forEach(b => b.onclick = () => { setPlan(n, plan.ids.concat(b.dataset.add)); rerender(); });
  const all = $("#rtAddAll", el); if (all) all.onclick = () => { const add = list.filter(a => !plan.ids.includes(a.id)).map(a => a.id); setPlan(n, plan.ids.concat(add)); toast(add.length + " pontos no roteiro."); rerender(); };
  const op = $("#rtOpt", el); if (op) op.onclick = () => {
    const start = pos => { const r = optimizeOrder(plan.ids, pos); setPlan(n, r.ids); toast(r.withCoords < plan.ids.length ? `Ordem otimizada para ${r.withCoords} paradas com localização; as sem localização ficaram no fim.` : "Ordem otimizada pela parada mais próxima."); rerender(); };
    if (navigator.geolocation) navigator.geolocation.getCurrentPosition(p => start({ lat: p.coords.latitude, lon: p.coords.longitude }), () => start(null), { timeout: 4000, maximumAge: 300000 });
    else start(null);
  };
  const cl = $("#rtClear", el); if (cl) cl.onclick = () => { setPlan(n, []); rerender(); };
  $$("[data-rm]", el).forEach(b => b.onclick = () => { setPlan(n, plan.ids.filter(x => x !== b.dataset.rm)); rerender(); });
  const swap = (i, j) => { const ids = plan.ids.slice(); [ids[i], ids[j]] = [ids[j], ids[i]]; setPlan(n, ids); rerender(); };
  $$("[data-up]", el).forEach(b => b.onclick = () => { const i = Number(b.dataset.up); if (i > 0) swap(i, i - 1); });
  $$("[data-down]", el).forEach(b => b.onclick = () => { const i = Number(b.dataset.down); if (i < plan.ids.length - 1) swap(i, i + 1); });
  $$("[data-maps]", el).forEach(b => b.onclick = () => openExternal(b.dataset.maps));
  $$("[data-waze]", el).forEach(b => b.onclick = () => { const a = accountById(b.dataset.waze); openExternal("https://waze.com/ul?q=" + encodeURIComponent(stopAddress(a, n)) + "&navigate=yes"); });
  $$("[data-wa]", el).forEach(b => b.onclick = () => { const a = accountById(b.dataset.wa); const t = a.stage >= 5 ? "wa-recompra" : a.stage >= 3 ? "wa-followup" : "wa-abertura"; ctx.contact(a, "whatsapp", ctx.renderTemplate((n.waTemplates.find(x => x.id === t) || n.waTemplates[0]).text, a)); rerender(); });
  $$("[data-wa2]", el).forEach(b => b.onclick = () => { const a = accountById(b.dataset.wa2); ctx.contact(a, "whatsapp", ctx.renderTemplate((n.waTemplates.find(x => x.id === "wa-recompra") || n.waTemplates[0]).text, a)); rerender(); });
  $$("[data-visit]", el).forEach(b => b.onclick = () => visitModal(accountById(b.dataset.visit), n, ctx));
  $$("[data-taste]", el).forEach(b => b.onclick = () => tastingModal(accountById(b.dataset.taste), n, ctx));
  $$("[data-order]", el).forEach(b => b.onclick = () => orderModal(accountById(b.dataset.order), n, ctx));
  $("#rtNew", el).onclick = () => {
    const b = bairroSel || (curArea && curArea.bairros.length === 1 ? curArea.bairros[0] : "");
    ctx.newAccount({ city: n.route.city, uf: n.route.uf, source: "Rota (cadastro na rua)", custom: b ? { bairro: b } : {} });
  };
  $("#rtGoals", el).onclick = () => goalsModal(n, ctx);
  $("#rtCsv", el).onclick = () => {
    if (!plan.ids.length) return toast("Monte o roteiro primeiro.");
    const rows = [["ordem", "nome", "bairro", "endereco", "telefone", "fase", "melhor_horario"]].concat(plan.ids.map((id, i) => { const a = accountById(id); return [i + 1, a.name, bairroOf(a, n), a.address || "", a.phone || "", a.stage ? n.stages[a.stage - 1].name : "Perdido", (a.custom || {}).horario_visita || ""]; }));
    download("roteiro_" + todayIso() + ".csv", "﻿" + rows.map(r => r.map(c => csvCell(c, ";")).join(";")).join("\n"), "text/csv");
  };
}

function flavorPicks(n, cur) {
  const opts = ["Guaraná", "Cola", "Açaí"];
  const sel = String(cur || "").split(/\s*,\s*/).filter(Boolean);
  return `<div class="row" style="gap:6px">${opts.map(o => `<label class="pill-check"><input type="checkbox" class="flv" value="${o}" ${sel.includes(o) ? "checked" : ""}>${o}</label>`).join("")}</div>`;
}
const picked = m => $$(".flv:checked", m).map(i => i.value).join(", ");

function visitModal(a, n, ctx) {
  const c = a.custom || {};
  const m = openModal({ title: "Visita: " + a.name, size: "sm", body: `<div class="stack">
      <div class="field"><label class="f" for="vsContact">Com quem falou</label><input class="input" id="vsContact" value="${esc(a.contact_name || "")}" placeholder="Nome e função"></div>
      <div class="field"><label class="f" for="vsComp">${esc(n.competitorLabel)}</label><select class="input" id="vsComp"><option value=""></option>${n.competitors.map(x => `<option ${a.competitor === x ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></div>
      <div class="field"><label class="f" for="vsFridge">Geladeira</label><select class="input" id="vsFridge">${(n.fields.find(f => f.key === "geladeira") || { options: [] }).options.map(o => `<option ${c.geladeira === o ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></div>
      <div class="field"><label class="f" for="vsPot">Potencial (latas por semana)</label><input class="input" id="vsPot" type="number" min="0" inputmode="numeric" value="${esc(c.latas_semana ?? "")}"></div>
      <div class="field"><label class="f" for="vsNote">O que ficou combinado</label><textarea class="input" id="vsNote" placeholder="Ex.: volto quinta às 10h com a degustação"></textarea></div></div>`,
    footer: `<button class="btn pri" id="vsOk">Registrar visita</button>` });
  $("#vsOk", m).onclick = () => {
    const custom = Object.assign({}, a.custom || {}, { geladeira: $("#vsFridge", m).value });
    const pot = $("#vsPot", m).value; if (pot !== "") custom.latas_semana = Number(pot);
    const patch = { id: a.id, custom };
    const who = $("#vsContact", m).value.trim(); if (who && !a.contact_name) patch.contact_name = who;
    const comp = $("#vsComp", m).value; if (comp) patch.competitor = comp;
    upsertAccount(patch);
    registerVisit(accountById(a.id), [who ? "Falou com " + who : "", $("#vsNote", m).value.trim()].filter(Boolean).join(". "));
    m.close(); toast("Visita registrada. Degustação agendada para daqui a 3 dias."); ctx.render();
  };
}
function tastingModal(a, n, ctx) {
  const m = openModal({ title: "Degustação: " + a.name, size: "sm", body: `<div class="stack">
      <div><div class="f" style="margin-bottom:6px">Sabores provados</div>${flavorPicks(n, (a.custom || {}).sabores)}</div>
      <div class="field"><label class="f" for="tsNote">Como foi a aceitação</label><textarea class="input" id="tsNote" placeholder="Quem provou, sabor preferido, comentários"></textarea></div></div>`,
    footer: `<button class="btn pri" id="tsOk">Registrar degustação</button>` });
  $("#tsOk", m).onclick = () => { registerTasting(a, picked(m), $("#tsNote", m).value.trim()); m.close(); toast("Degustação registrada. Retorno por WhatsApp em 2 dias."); ctx.render(); };
}
function orderModal(a, n, ctx) {
  const c = a.custom || {};
  const m = openModal({ title: "Pedido: " + a.name, size: "sm", body: `<div class="stack">
      <div class="field"><label class="f" for="odQty">Quantidade (latas)</label><input class="input" id="odQty" type="number" min="1" inputmode="numeric"></div>
      <div><div class="f" style="margin-bottom:6px">Sabores</div>${flavorPicks(n, c.sabores)}</div>
      <div class="hint">${Number(c.pedidos) ? `Este será o pedido nº ${Number(c.pedidos) + 1}: o ponto passa para <b>${esc(n.stages[5].name)}</b>.` : `Primeiro pedido: o ponto passa para <b>${esc(n.stages[4].name)}</b>; no segundo, vira <b>${esc(n.stages[5].name)}</b>.`} A recompra é lembrada em ${Number(routeGoals(n).recompra_dias) || 21} dias.</div>
      <div class="hint">O valor do pedido e a forma de entrega seguem as condições da Bamba.</div></div>`,
    footer: `<button class="btn pri" id="odOk">Registrar pedido</button>` });
  $("#odOk", m).onclick = () => {
    const k = Number($("#odQty", m).value); if (!(k > 0)) return toast("Informe a quantidade de latas.");
    registerOrder(a, k, picked(m), n); m.close(); toast("Pedido registrado."); ctx.render();
  };
}
function goalsModal(n, ctx) {
  const g = routeGoals(n);
  const f = (k, l, hint) => `<div class="field"><label class="f" for="g_${k}">${l}</label><input class="input" id="g_${k}" type="number" min="0" inputmode="numeric" value="${esc(g[k] ?? "")}">${hint ? `<div class="hint">${hint}</div>` : ""}</div>`;
  const m = openModal({ title: "Metas da rota", size: "sm", body: `<div class="stack">
      <div class="hint">Ponto de partida sugerido para o piloto (8 visitas por dia, 5 dias). Ajuste com a Bamba: não são números da empresa.</div>
      ${f("visitas_semana", "Visitas por semana")}${f("degustacoes_semana", "Degustações por semana")}${f("pedidos_mes", "Pedidos por mês")}${f("recompra_dias", "Lembrar recompra após (dias)")}</div>`,
    footer: `<button class="btn" id="gReset">Voltar ao padrão</button><button class="btn pri" id="gOk">Salvar metas</button>` });
  $("#gOk", m).onclick = () => {
    state.routeGoals = state.routeGoals || {};
    const out = {}; ["visitas_semana", "degustacoes_semana", "pedidos_mes", "recompra_dias"].forEach(k => { const v = $("#g_" + k, m).value; if (v !== "") out[k] = Math.max(0, Number(v)); });
    state.routeGoals[n.id] = out; save(); m.close(); toast("Metas salvas."); ctx.render();
  };
  $("#gReset", m).onclick = () => { if (state.routeGoals) delete state.routeGoals[n.id]; save(); m.close(); ctx.render(); };
}

