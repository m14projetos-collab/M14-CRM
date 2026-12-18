// M14 CRM — aplicação (telas principais).
import { state, load, save, saveNow, niche, allNiches, getNiche, nicheAccounts, accountById, accountValue, stageProb,
  upsertAccount, deleteAccount, accountActivities, addActivity, updateActivity, deleteActivity, openTasks, nextTask, ensureTask,
  moveStage, exportBackup, importBackup, sync, currentBrand, setLocalBrand, todayIso, nowIso, onlyDigits, normCnpj, isValidCnpj, fmtCnpj, drainCaptureInbox, nicheCharges } from "./store.js";
import { esc, $, $$, money, moneyShort, fmtDate, fmtDateTime, daysFromToday, relDay, toast, openModal, confirmBox, download, openExternal, safeUrl, csvCell, ic } from "./ui.js";
import * as agent from "./agent.js";
import { renderProspeccao, lookupCnpj } from "./prospect.js";
import { renderNichos } from "./studio.js";
import { renderCampanhas } from "./campaigns.js";
import { renderCobrancas, paneCharges, reguaQueue, billingSummary } from "./billing.js";
import { renderAtendimentos, paneAppointments, drainBookingInbox, nicheAppointments, APPT_STATUS } from "./agenda.js";
import { renderAlunos, paneStudents } from "./students.js";
import { renderProdutos, paneOrders, orderModal } from "./products.js";
import { renderFinanceiro } from "./finance.js";
import { renderEquipe } from "./team.js";
import { renderPresenca } from "./attendance.js";
import { renderHub, resetHub } from "./hub.js";
import { resetAccess } from "./access.js";
import { renderRota, bairroOf, matchBairro } from "./route.js";
import { nicheMarkHtml } from "./niches.js";
import { applyBrand, brandTokens, readLogo, HEX } from "./theme.js";
import { renderCaptar, partnersHtml, bindPartners } from "./leads.js";
import { renderLigacoes, goalsPanelHtml, bindGoalsPanel, goalsModal, briefingHtml, attainment, callScript, visitScript } from "./metas.js";
import { getPeriod, computeKpis, kpisHtml, openKpiRows, periodBarHtml, bindPeriodBar, formulasHtml } from "./dashboard.js";
import { bindM14, m14Button } from "./agent-m14.js";
import { TABS, STATUS_LABEL, classify, carteiraCfg, setCarteiraCfg, matchQuery, regionOf, isOpenDeal } from "./carteira.js";
import { renderPipeline, closePanel } from "./pipeline.js";
import { renderRelatorios } from "./relatorios.js";
import { renderOS } from "./os.js";
import { renderFerramentas } from "./ferramentas.js";
import { publicFields } from "./sigilo.js";
import { startAutomations, openBell, updateBell, autoPanelHtml, bindAutoPanel } from "./automacoes.js";
import { renderAgentes, startAgents, updateAgentBadge } from "./agentes.js";
import { renderAgendaCal } from "./agenda_cal.js";
import { kv } from "./kvsync.js";
import { viewAllowed, viewArea, level, cargoLabel, canEdit } from "./permissoes.js";
import { emailHref, emailProvider, setEmailProvider, EMAIL_PROVIDERS, mapsHref, wazeHref, siteHref } from "./contato.js";
import { cnpjBatchModal, cnpjStatusOf } from "./cnpj_lote.js";
import { semCompraModal, pendingSeeds } from "./clientes_sem_compra.js";
import { saudeHtml, bindSaude } from "./saude.js";
import { renderEstoque, hasStock } from "./estoque.js";
import { renderAmbulante } from "./ambulante.js";
import { renderEventos } from "./eventos.js";
import { renderVendas } from "./vendas.js";
import { condicoesHtml } from "./condicoes.js";
import { importMapModal } from "./importar.js";
import { tagDefs, tagsOf, tagChipsHtml, tagBlockHtml, bindTagBlock, tagsModal, loadViews, saveView, deleteView, applyView, dupModal, dupCount } from "./organizar.js";

let view = "hoje";
let agTick = null, lastAgNiche = "";
let accView = "";
let accSort = { key: "updated_at", dir: -1 };
let accFilter = { q: "", tab: "todos", stage: "", segment: "", city: "", region: "", tag: "", ageMin: "", ageMax: "", page: 0 };
const PAGE = 50;

// ---------------------------------------------------------------- contexto compartilhado
const ctx = { render, accountById, openAccount, newAccount, contact, switchView, pickNiche, renderTemplate, niche: () => niche(), logContact: a => logContactModal(a), scheduleReturn: a => returnModal(a) };

// ---------------------------------------------------------------- tema, rótulos e navegação
const VIEW_LABEL = { hoje: "Início", estoque: "Estoque", agentes: "Agentes", contas: "Carteira", pipeline: "Pipeline", rota: "Rota de visitas", ambulante: "Desafio Ambulante", eventos: "Eventos", vendas: "Vendas e bonificação", os: "Ordens de serviço", ferramentas: "Ferramentas", agenda: "Agenda", prospeccao: "Prospecção", captar: "Captar leads", ligacoes: "Roteiro de ligações", campanhas: "Campanhas", cobrancas: "Cobranças", atendimentos: "Agenda de atendimentos", alunos: "Alunos", produtos: "Produtos e pedidos", pedidos: "Pedidos", financeiro: "Financeiro", equipe: "Equipe", presenca: "Turmas e presença", hub: "Hub M14", playbook: "Playbook", relatorios: "Relatórios", nichos: "Nichos", config: "Configurações" };

function applyNiche() {
  const n = niche();
  document.documentElement.style.setProperty("--niche", n.color || "#5B6472");
  document.documentElement.dataset.niche = n.id;
  const b = currentBrand();
  applyBrand(b.color || n.color, document.documentElement.dataset.theme);
  const mk = $("#nicheMark");
  const logo = b.logo || n.logo;
  mk.classList.toggle("niche-logo", !b.logo && !!n.logo);
  if (logo) { mk.textContent = ""; mk.classList.add("has-logo"); mk.innerHTML = `<img src="${esc(logo)}" alt="">`; }
  else { mk.classList.remove("has-logo"); mk.textContent = n.mark; }
  $("#nicheName").textContent = b.name || n.name;
  $(".ws-sub").textContent = b.name ? n.name : "M14 CRM";
  $$("[data-term=plural]").forEach(e => { e.textContent = n.entity.plural; });
  $$("[data-term=singular]").forEach(e => { e.textContent = n.entity.singular; });
  $$("[data-term=singular-lower]").forEach(e => { e.textContent = n.entity.singular.toLowerCase(); });
  $("#crumb").innerHTML = `<span>${esc(n.name)}</span>${ic("chevron")}<b>${esc(VIEW_LABEL[view] || n.entity.plural)}</b>`;
  document.title = (VIEW_LABEL[view] || n.entity.plural) + " · " + (b.name || "M14 CRM");
}

/** Tema: "light", "dark" ou "system" (segue o sistema operacional). Preferência fica em localStorage m14_crm_theme. */
const DARK_MQ = window.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : null;
function themePref() { const p = document.documentElement.dataset.themePref; return p === "light" || p === "dark" ? p : "system"; }
function resolveTheme(pref) { return pref === "light" || pref === "dark" ? pref : (DARK_MQ && DARK_MQ.matches ? "dark" : "light"); }
function setTheme(pref, persist) {
  const p = pref === "light" || pref === "dark" ? pref : "system";
  const t = resolveTheme(p);
  const d = document.documentElement; d.dataset.theme = t; d.dataset.themePref = p;
  if (persist !== false) { try { localStorage.setItem("m14_crm_theme", p); } catch (e) { /* ignore */ } }
  const b = $("#btnTheme"); if (b) { b.innerHTML = ic(p === "system" ? "monitor" : t === "dark" ? "moon" : "sun"); b.setAttribute("aria-label", "Tema: " + { light: "claro", dark: "escuro", system: "do sistema" }[p] + ". Trocar tema"); }
  $$("#themeMenu [data-theme-pref]").forEach(x => x.setAttribute("aria-checked", String(x.dataset.themePref === p)));
  const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = t === "dark" ? "#121418" : "#F3F4F6";
  applyBrand(currentBrand().color || niche().color, t);
}
function toggleThemeMenu(open) {
  const menu = $("#themeMenu"), b = $("#btnTheme"); if (!menu) return;
  const on = open ?? menu.classList.contains("hidden");
  menu.classList.toggle("hidden", !on); b.setAttribute("aria-expanded", String(on));
  if (on) { const cur = menu.querySelector('[aria-checked="true"]') || menu.querySelector("button"); cur.focus(); }
}
/** Menu lateral recolhível (computador). Preferência em localStorage m14_side_collapsed. */
function setCollapsed(on) {
  document.documentElement.classList.toggle("side-collapsed", on);
  try { localStorage.setItem("m14_side_collapsed", on ? "1" : "0"); } catch (e) { /* ignore */ }
  const b = $("#btnCollapse"); if (b) { b.setAttribute("aria-expanded", String(!on)); b.setAttribute("aria-label", on ? "Expandir menu" : "Recolher menu"); b.title = (on ? "Expandir menu" : "Recolher menu") + " ( [ )"; }
}

function toggleMenu(open) {
  const side = $("#side"); const on = open ?? !side.classList.contains("open");
  side.classList.toggle("open", on);
  let s = $(".scrim");
  if (on && !s) { s = document.createElement("div"); s.className = "scrim"; s.onclick = () => toggleMenu(false); document.body.appendChild(s); }
  if (!on && s) s.remove();
}

function switchView(v) {
  view = v; render();
  toggleMenu(false);
  window.scrollTo(0, 0);
  try { history.replaceState(null, "", "#" + v); } catch (e) { /* ignore */ }
}

function render() {
  applyNiche();
  $$(".nav").forEach(b => b.classList.toggle("on", b.dataset.view === view));
  const el = $("#view");
  el.dataset.page = view;
  const n = niche();
  const views = { hoje: renderHoje, contas: renderContas, playbook: renderPlaybook, config: renderConfig };
  if (view !== "pipeline") closePanel();
  if (view === "pipeline") renderPipeline(el, ctx);
  else if (view === "relatorios") renderRelatorios(el, ctx);
  else if (view === "agentes") renderAgentes(el, ctx);
  else if (view === "agenda") renderAgendaCal(el, ctx);
  else if (view === "prospeccao") renderProspeccao(el, ctx);
  else if (view === "captar") renderCaptar(el, ctx);
  else if (view === "ligacoes") renderLigacoes(el, ctx);
  else if (view === "nichos") renderNichos(el, ctx);
  else if (view === "campanhas") renderCampanhas(el, ctx);
  else if (view === "cobrancas") renderCobrancas(el, ctx);
  else if (view === "atendimentos") renderAtendimentos(el, ctx);
  else if (view === "alunos" && n.students) renderAlunos(el, ctx);
  else if (view === "produtos") renderProdutos(el, ctx);
  else if (view === "pedidos") renderProdutos(el, ctx, true);
  else if (view === "estoque" && hasStock(n)) renderEstoque(el, ctx);
  else if (view === "financeiro") renderFinanceiro(el, ctx);
  else if (view === "equipe") renderEquipe(el, ctx);
  else if (view === "presenca" && n.students) renderPresenca(el, ctx);
  else if (view === "hub") renderHub(el, ctx);
  else if (view === "rota" && n.route) renderRota(el, ctx);
  else if (view === "ambulante" && n.challenge) renderAmbulante(el, ctx);
  else if (view === "eventos" && n.eventPolicy) renderEventos(el, ctx);
  else if (view === "vendas" && n.route) renderVendas(el, ctx);
  else if (view === "os" && n.workOrders) renderOS(el, ctx);
  else if (view === "ferramentas" && (n.tools || []).length) renderFerramentas(el, ctx);
  else (views[view] || renderHoje)(el, n);
  updateBell(); updateAgentBadge();
  if (agTick && lastAgNiche && lastAgNiche !== n.id) { lastAgNiche = n.id; setTimeout(() => agTick(false), 0); }
  const late = openTasks().filter(t => (daysFromToday(t.due_date) ?? 1) <= 0).length;
  const b = $("#badgeHoje"); b.textContent = late; b.classList.toggle("hidden", !late);
  $$('[data-view="alunos"],[data-view="presenca"]').forEach(b => b.classList.toggle("hidden", !n.students));
  $$('[data-view="estoque"]').forEach(b => b.classList.toggle("hidden", !hasStock(n)));
  $$('[data-view="rota"]').forEach(b => b.classList.toggle("hidden", !n.route));
  $$('[data-view="ambulante"]').forEach(b => b.classList.toggle("hidden", !n.challenge));
  $$('[data-view="vendas"]').forEach(b => b.classList.toggle("hidden", !n.route));
  $$('[data-view="eventos"]').forEach(b => b.classList.toggle("hidden", !n.eventPolicy));
  $$('[data-view="os"]').forEach(b => b.classList.toggle("hidden", !n.workOrders));
  $$('[data-view="ferramentas"]').forEach(b => { b.classList.toggle("hidden", !(n.tools || []).length); const s = b.querySelector("span"); if (s) s.textContent = (n.tools || [])[0] === "honorarios" ? "Honorários" : "CMV e fichas"; });
  $$(".nav-campo").forEach(g => g.classList.toggle("hidden", !(n.route || n.challenge || n.eventPolicy)));
  $$('[data-view="captar"]').forEach(b => b.classList.toggle("hidden", !!n.pf));
  applyRole(); applyPerms();
  const pend = nicheAppointments().filter(x => x.status === "pendente").length; const ba = $("#badgeAtend"); if (ba) { ba.textContent = pend; ba.classList.toggle("hidden", !pend); }
  const rq = reguaQueue().length; const bc = $("#badgeCob"); bc.textContent = rq; bc.classList.toggle("hidden", !rq);
}

/** Login de professor: o banco só entrega as turmas dele; a interface mostra só Turmas e presença. */
function applyRole() {
  const prof = sync.role === "professor";
  document.body.classList.toggle("role-professor", prof);
  if (prof) $$(".nav").forEach(b => b.classList.toggle("hidden", !["presenca", "config"].includes(b.dataset.view)));
  if (prof && !["presenca", "config"].includes(view)) { view = "presenca"; setTimeout(render, 0); }
}

/** Permissões por pessoa (migração 11): esconde o que a pessoa não pode abrir e avisa quando a área é só leitura. O banco recusa de qualquer jeito. */
function applyPerms() {
  const on = !!(sync.user && sync.role && sync.role !== "professor");
  $$(".nav").forEach(b => b.classList.toggle("perm-hidden", on && !viewAllowed(b.dataset.view)));
  if (!on) return;
  if (!viewAllowed(view)) { view = "hoje"; toast("Seu acesso não inclui esta área. Fale com o dono da empresa."); setTimeout(render, 0); return; }
  const a = viewArea(view), el = $("#view");
  if (a && el && level(a) === "view" && !$("#roBanner", el)) {
    el.insertAdjacentHTML("afterbegin", `<div class="notice" id="roBanner" role="status">Você tem acesso somente de leitura nesta área. Alterações são recusadas pelo banco.</div>`);
    $$(".btn.pri", el).forEach(b => { b.disabled = true; b.title = "Somente leitura"; });
  }
}

/** Cabeçalho padrão das telas. */
function head(title, sub, actions) {
  return `<div class="page-head"><div><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ""}</div>${actions ? `<div class="row">${actions}</div>` : ""}</div>`;
}
/** Etiqueta de fase com a cor do funil. */
function stageTag(a, n) {
  if (a.stage === 0) return `<span class="tag bad">Perdido</span>`;
  const s = n.stages[a.stage - 1];
  return `<span class="stage"><i class="sw" style="background:${s.color}"></i>${esc(s.name)}</span>`;
}
/** Barra empilhada com o valor em aberto por fase (cores do funil). */
function railHtml(n, accs) {
  const rows = n.stages.slice(0, 5).map((s, i) => { const l = accs.filter(a => a.stage === i + 1); return { s, n: l.length, v: l.reduce((t, a) => t + accountValue(a), 0) }; });
  const useVal = rows.some(r => r.v > 0);
  const total = rows.reduce((t, r) => t + (useVal ? r.v : r.n), 0);
  const bar = total ? rows.filter(r => (useVal ? r.v : r.n) > 0).map(r => `<i style="background:${r.s.color};flex:${useVal ? r.v : r.n}" title="${esc(r.s.name)}"></i>`).join("") : "";
  return `<div class="rail" role="img" aria-label="Distribuição do funil por fase">${bar}</div>
    <div class="rail-legend">${rows.map(r => `<span><i class="sw" style="background:${r.s.color}"></i>${esc(r.s.name)} <b>${r.n}</b>${useVal && r.v ? ` <span class="faint">${moneyShort(r.v)}</span>` : ""}</span>`).join("")}</div>`;
}

// ---------------------------------------------------------------- modelos de mensagem
function renderTemplate(text, acc) {
  const n = getNiche(acc && acc.niche) || niche();
  const first = s => String(s || "").trim().split(/\s+/)[0] || "";
  const vars = {
    empresa: acc ? acc.name : "", contato: acc ? (first(acc.contact_name) || "tudo bem") : "", cargo: acc ? acc.contact_role || "" : "",
    cidade: acc ? (acc.city || "sua região") : "", segmento: acc && acc.segment ? acc.segment.toLowerCase() : n.entity.plural.toLowerCase(),
    vendedor: state.profile.name || "[seu nome]", empresa_vendedor: state.profile.company || "M14", oferta: n.offer || "", concorrente: acc ? acc.competitor || "" : ""
  };
  return String(text || "").replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
}

// ---------------------------------------------------------------- contato em 1 clique
function phoneDigits(p) {
  let d = onlyDigits(p);
  if (!d) return "";
  if (d.length <= 11) d = "55" + d.replace(/^0+/, "");
  return d;
}
/** Abre WhatsApp/ligação/e-mail, registra a atividade, avança de "Novo lead" para "Contato feito" e cria o follow-up D+2. */
function contact(acc, channel, text, subject) {
  let url = "";
  if (channel === "whatsapp") {
    const p = phoneDigits(acc.phone);
    if (!p) { toast("Cadastre o telefone/WhatsApp primeiro."); return; }
    url = "https://wa.me/" + p + (text ? "?text=" + encodeURIComponent(text) : "");
  } else if (channel === "call") {
    const p = onlyDigits(acc.phone); if (!p) { toast("Cadastre o telefone primeiro."); return; }
    url = "tel:+" + phoneDigits(acc.phone);
  } else if (channel === "email") {
    if (!acc.email || !/@/.test(acc.email)) { toast("Cadastre um e-mail válido primeiro."); return; }
    url = emailHref(acc.email, subject, text);   // Gmail/Outlook em nova aba ou app de e-mail (Configurações)
  }
  if (channel === "call" || (channel === "email" && /^mailto:/.test(url))) location.href = url; else openExternal(url);
  const label = { whatsapp: "WhatsApp", call: "Ligação", email: "E-mail" }[channel];
  addActivity({ account_id: acc.id, niche: acc.niche, kind: channel, title: label, channel: label, notes: text ? text.slice(0, 500) : "", done_at: nowIso() });
  if (acc.stage === 1) moveStage(acc.id, 2);
  const chName = { whatsapp: "WhatsApp", call: "Ligação", email: "E-mail" }[channel];
  ensureTask(acc.id, "Follow-up D+2 (" + chName + ")", 2, chName);
  toast(label + " registrado na ficha. Follow-up criado para daqui a 2 dias.");
  render();
}

// ---------------------------------------------------------------- HOJE
const WEEK = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long" });
function renderHoje(el, n) {
  const per = getPeriod(); const kp = computeKpis(n, per);
  const accs = nicheAccounts();
  const open = accs.filter(a => a.stage >= 1 && a.stage <= 5);
  const tasks = openTasks().sort((a, b) => String(a.due_date || "9").localeCompare(String(b.due_date || "9")));
  const due = tasks.filter(t => (daysFromToday(t.due_date) ?? 99) <= 0);
  const noNext = accs.filter(a => isOpenDeal(a, n) && !nextTask(a.id));
  const date = WEEK.format(new Date());
  const greet = state.profile.name ? `Olá, ${esc(state.profile.name.split(" ")[0])}` : "Hoje";
  el.innerHTML = `
    ${head(greet, `${esc(date.charAt(0).toUpperCase() + date.slice(1))}. ${due.length ? `${due.length} ${due.length === 1 ? "tarefa pede" : "tarefas pedem"} atenção.` : "Nenhuma tarefa atrasada."}`,
      `${n.route ? `<button class="btn pri" data-go="rota">${ic("route")}Rota de hoje</button>` : ""}${n.pf ? "" : `<button class="btn" data-go="captar">${ic("pin")}Captar leads</button>`}<button class="btn" data-go="agentes">${ic("assist")}Assistente do dia</button><button class="btn" data-go="ligacoes">${ic("phone")}Ligações</button>`)}
    <section class="panel home-brief"><div class="panel-h wrap"><h3>Briefing do dia</h3><div class="row">${m14Button()}<button class="btn ghost sm" data-go="relatorios">Metas e relatórios</button></div></div><div class="panel-b">${briefingHtml(n, 4)}</div></section>
    ${periodBarHtml(per, "", kp.range)}
    ${kpisHtml(kp, n)}
    <div style="margin-top:10px">${formulasHtml()}</div>
    ${nicheCharges().length ? (() => { const bs = billingSummary(); const rq = reguaQueue().length; return `<section class="panel" style="margin-top:16px"><div class="panel-h"><h3>Financeiro</h3><button class="btn ghost sm" data-go="cobrancas">Abrir cobranças</button></div>
      <div class="panel-b"><div class="fin-row"><span>A receber no mês <b class="num">${money(bs.aReceberMes)}</b></span><span>Recebido <b class="num">${money(bs.recebidoMes)}</b></span><span class="${bs.vencidoQtd ? "bad-t" : ""}">Em atraso <b class="num">${money(bs.vencidoValor)}</b> (${bs.vencidoQtd})</span><span>${rq ? `<b>${rq}</b> ${rq === 1 ? "lembrete" : "lembretes"} para enviar hoje` : "Nenhum lembrete hoje"}</span></div></div></section>`; })() : ""}
    <section class="panel" style="margin-top:16px"><div class="panel-h"><h3>Funil em aberto</h3><button class="btn ghost sm" data-go="pipeline">Abrir pipeline</button></div><div class="panel-b">${railHtml(n, accs)}</div></section>
    <div class="grid g2" style="margin-top:16px">
      <section class="panel"><div class="panel-h"><h3>Para fazer agora</h3><span class="meta">${due.length}</span></div>
        <div class="panel-b flush">${due.length ? due.slice(0, 12).map(taskItem).join("") : `<div class="empty">Nada vencido. ${tasks.length ? "Próxima tarefa " + esc(relDay(tasks[0].due_date)) + "." : "As tarefas nascem das fichas e dos contatos."}</div>`}</div></section>
      <section class="panel"><div class="panel-h"><h3>Sem próximo passo</h3><span class="meta">${noNext.length}</span></div>
        <div class="panel-b flush">${noNext.length ? noNext.slice(0, 10).map(a => `<div class="li"><div class="grow" style="min-width:0"><a href="#" class="t" data-open="${a.id}">${esc(a.name)}</a><div class="s">${stageTag(a, n)}${a.city ? `<span style="margin-left:10px">${esc(a.city)}</span>` : ""}</div></div>
          <button class="btn sm" data-plan="${a.id}" title="Criar tarefa para daqui a 2 dias">Agendar D+2</button></div>`).join("") : `<div class="empty">Todo ${esc(n.entity.singular.toLowerCase())} em aberto tem um próximo passo.</div>`}</div></section>
    </div>
    ${accs.length ? "" : `<section class="panel" style="margin-top:16px"><div class="panel-h"><h3>Primeiros passos</h3></div><div class="panel-b prose"><ol>
      <li>Confira o nicho no topo do menu (${esc(n.name)}). Cada nicho guarda as próprias contas, funil e mensagens.</li>
      <li>Em <b>Prospecção</b>, escolha CNAE, cidade e porte e importe a lista, ou cadastre pelo CNPJ.</li>
      <li>Use WhatsApp, ligação e e-mail pela ficha. O contato fica registrado e o follow-up é agendado.</li></ol></div></section>`}`;
  bindCommon(el);
  bindM14(el, n, {
    title: "Briefing do dia",
    analysis: "Monte um briefing para hoje com três prioridades, um gatilho para agir em cada uma e o próximo passo. Separe os números do período selecionado das metas do mês.",
    message: "Escreva uma mensagem de acompanhamento comercial ou reativação coerente com a prioridade do dia. Termine com uma pergunta simples.",
    metrics: () => ({
      período: kp.range.label, pedidos: kp.orders?.n, tarefasVencidas: kp.late.n, tarefasParaHoje: kp.late.today,
      recomprasPendentes: kp.reorder.rows.length, semPróximaAtividade: kp.noNext.rows.length,
      metasDoMês: attainment(n).filter(x => x.goal && !x.money).map(({ label, value, goal, proj, perDay }) => ({ label, value, goal, proj, perDay }))
    })
  });
  bindPeriodBar(el, per, () => render());
  const editGoals = $("#homeEditGoals", el); if (editGoals) editGoals.onclick = () => goalsModal(n, ctx);
  $$("[data-kpi]", el).forEach(b => b.onclick = () => openKpiRows(b.dataset.kpi, kp, n, ctx));
  $$("[data-plan]", el).forEach(b => b.onclick = () => { ensureTask(b.dataset.plan, "Próximo contato", 2, "WhatsApp"); toast("Tarefa criada para daqui a 2 dias."); render(); });
}

function taskItem(t) {
  const a = accountById(t.account_id); const d = daysFromToday(t.due_date);
  return `<div class="li"><input type="checkbox" data-done="${t.id}" aria-label="Concluir tarefa">
    <div class="grow" style="min-width:0"><div class="t">${esc(t.title)}</div><div class="s">${a ? `<a href="#" data-open="${a.id}">${esc(a.name)}</a>` : ""}${t.channel ? `<span class="faint">, ${esc(t.channel)}</span>` : ""}</div></div>
    <span class="due ${d < 0 ? "late" : d === 0 ? "today" : ""}">${esc(relDay(t.due_date))}</span>
    ${a && a.phone ? `<button class="icon-btn wa" data-wa="${a.id}" title="WhatsApp" aria-label="WhatsApp">${ic("chat")}</button>` : ""}</div>`;
}

function bindCommon(el) {
  $$("[data-open]", el).forEach(b => b.onclick = e => { e.preventDefault(); openAccount(b.dataset.open); });
  $$("[data-go]", el).forEach(b => b.onclick = () => switchView(b.dataset.go));
  $$("[data-done]", el).forEach(c => c.onchange = () => completeTask(c.dataset.done));
  $$("[data-wa]", el).forEach(b => b.onclick = () => {
    const a = accountById(b.dataset.wa); const n = getNiche(a.niche) || niche();
    contact(a, "whatsapp", renderTemplate((n.waTemplates.find(t => t.id === "wa-followup") || n.waTemplates[0]).text, a));
  });
}

function completeTask(id) {
  const t = updateActivity(id, { done_at: nowIso() });
  if (!t) return;
  const a = accountById(t.account_id);
  render();
  if (!a || a.stage === 0 || a.stage === 6) { toast("Tarefa concluída."); return; }
  const m = openModal({ title: "Tarefa concluída. Qual o próximo passo?", size: "sm",
    body: `<div class="stack"><div class="muted small">${esc(a.name)}</div>
      <input class="input" id="nxTitle" value="Próximo contato"><div class="row">
      ${[1, 2, 5, 7, 14].map(d => `<button class="btn sm" data-d="${d}">D+${d}</button>`).join("")}</div>
      <select class="input" id="nxCh">${["WhatsApp", "Ligação", "E-mail", "Visita", "Reunião"].map(c => `<option>${c}</option>`).join("")}</select></div>`,
    footer: `<button class="btn" data-close2>Sem próximo passo</button>` });
  m.querySelector("[data-close2]").onclick = () => m.close();
  $$("[data-d]", m).forEach(b => b.onclick = () => {
    addActivity({ account_id: a.id, niche: a.niche, kind: "task", title: $("#nxTitle", m).value || "Próximo contato", due_date: todayIso(Number(b.dataset.d)), channel: $("#nxCh", m).value });
    m.close(); toast("Próximo passo agendado."); render();
  });
}

// ---------------------------------------------------------------- CONTAS
function ageOf(birth) {
  if (!birth) return null; const b = new Date(birth + "T00:00:00"); if (isNaN(b)) return null;
  const t = new Date(); let a = t.getFullYear() - b.getFullYear();
  if (t.getMonth() < b.getMonth() || (t.getMonth() === b.getMonth() && t.getDate() < b.getDate())) a--;
  return a;
}
function filteredAccounts(n, ignoreTab) {
  const cfg = carteiraCfg(n);
  const tabF = (TABS.find(t => t[0] === accFilter.tab) || TABS[0])[2];
  let list = nicheAccounts().filter(a => {
    a._k = classify(a, n, cfg);
    if (!ignoreTab && !tabF(a._k)) return false;
    if (/^\d$/.test(accFilter.stage) && String(a.stage) !== accFilter.stage) return false;
    if (accFilter.segment && a.segment !== accFilter.segment) return false;
    if (accFilter.city && (a.city || "") !== accFilter.city) return false;
    if (accFilter.region && regionOf(a, n) !== accFilter.region) return false;
    if (accFilter.tag && !tagsOf(a).includes(accFilter.tag)) return false;
    if (n.b2c && (accFilter.ageMin || accFilter.ageMax)) {
      const age = ageOf(a.birth_date); if (age === null) return false;
      if (accFilter.ageMin && age < Number(accFilter.ageMin)) return false;
      if (accFilter.ageMax && age > Number(accFilter.ageMax)) return false;
    }
    return matchQuery(a, accFilter.q, n);
  });
  const k = accSort.key, d = accSort.dir;
  const val = a => k === "value" ? accountValue(a) : k === "next" ? ((nextTask(a.id) || {}).due_date || "9999") : k === "region" ? regionOf(a, n) : k === "status" ? a._k.status : (a[k] ?? "");
  list.sort((x, y) => { const a = val(x), b = val(y); return (typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), "pt-BR")) * d; });
  return list;
}
function statusChip(k) {
  const st = k.reativar && accFilter.tab === "reativacao" ? "reativacao" : k.status;
  return `<span class="chip ${st}" title="${esc(k.motivo || "")}">${esc(STATUS_LABEL[st])}</span>`;
}
function renderContas(el, n) {
  const all = nicheAccounts();
  const base = filteredAccounts(n, true);
  const counts = {}; TABS.forEach(([k, , f]) => { counts[k] = base.filter(a => f(a._k)).length; });
  const list = filteredAccounts(n);
  const pages = Math.max(1, Math.ceil(list.length / PAGE)); if (accFilter.page >= pages) accFilter.page = pages - 1;
  const shown = list.slice(accFilter.page * PAGE, accFilter.page * PAGE + PAGE);
  const cities = [...new Set(all.map(a => a.city).filter(Boolean))].sort();
  const regions = [...new Set(all.map(a => regionOf(a, n)).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const cfg = carteiraCfg(n);
  const th = (k, l, cls) => `<th data-sort="${k}" class="${cls || ""}" aria-sort="${accSort.key === k ? (accSort.dir > 0 ? "ascending" : "descending") : "none"}" tabindex="0">${l}${accSort.key === k ? `<span class="faint">${accSort.dir > 0 ? " ↑" : " ↓"}</span>` : ""}</th>`;
  const tabHint = { todos: "", ativos: `Clientes com compra nos últimos ${cfg.inativoDias} dias.`, prospects: "Negócios em aberto, antes do primeiro pedido ou fechamento.",
    inativos: `Clientes sem compra há mais de ${cfg.inativoDias} dias e negócios perdidos.`, reativacao: `Clientes inativos${cfg.recompraDias ? `, com recompra vencida (${cfg.recompraDias} dias)` : ""} e perdidos há mais de ${cfg.reativarPerdidoDias} dias.` }[accFilter.tab];
  el.innerHTML = `
    ${head("Carteira", `${esc(n.entity.plural)}: ${list.length} de ${all.length}${tabHint ? ". " + esc(tabHint) : ""}`,
      `${n.route ? `<button class="btn" id="btnSemCompra" title="Importar e completar a lista de clientes sem compra">${ic("upload")}Clientes sem compra</button>` : ""}${n.pf ? "" : `<button class="btn" id="btnCnpjLote" title="Conferir e completar CNPJs na Receita">${ic("search")}Achar CNPJs</button>`}<button class="btn" id="btnImpCsv" title="Importar CSV escolhendo as colunas, com prévia">${ic("upload")}Importar CSV</button><button class="btn" id="btnTags" title="Criar e editar etiquetas coloridas">${ic("layers")}Etiquetas</button><button class="btn" id="btnDups" title="Contas repetidas (mesmo CNPJ, telefone ou nome)">${ic("users")}Duplicados${dupCount(n.id) ? ` (${dupCount(n.id)})` : ""}</button><button class="btn ghost" id="btnCartCfg" title="Prazos da carteira">${ic("settings")}Prazos</button><button class="btn" id="btnCsv">${ic("download")}Exportar CSV</button><button class="btn pri" data-new>${ic("plus")}Adicionar</button>`)}
    <div class="tabsbar" role="tablist" aria-label="Situação na carteira">${TABS.map(([k, l]) => `<button role="tab" id="tab-${k}" aria-selected="${accFilter.tab === k}" data-tab2="${k}">${l}<span class="n">${counts[k]}</span></button>`).join("")}</div>
    <div class="toolbar">
      <label class="search" style="width:300px">${ic("search")}<input id="fQ" placeholder="Empresa, contato, telefone, e-mail, CNPJ, bairro" value="${esc(accFilter.q)}" aria-label="Buscar na carteira"></label>
      <select class="input" id="fStage" aria-label="Fase"><option value="">Qualquer fase</option>${n.stages.map((s, i) => `<option value="${i + 1}">${esc(s.name)}</option>`).join("")}</select>
      <select class="input" id="fSeg" aria-label="Segmento"><option value="">Todos os segmentos</option>${n.segments.map(s => `<option ${accFilter.segment === s ? "selected" : ""}>${esc(s)}</option>`).join("")}</select>
      ${regions.length ? `<select class="input" id="fReg" aria-label="Região"><option value="">Todas as regiões</option>${regions.map(c => `<option ${accFilter.region === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>` : ""}
      ${!n.route && cities.length > 1 ? `<select class="input" id="fCity" aria-label="Cidade"><option value="">Todas as cidades</option>${cities.map(c => `<option ${accFilter.city === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>` : ""}
      ${n.b2c ? `<span class="small muted">Idade</span><input class="input" id="fAgeMin" type="number" min="0" placeholder="de" value="${esc(accFilter.ageMin)}" style="width:72px"><input class="input" id="fAgeMax" type="number" min="0" placeholder="até" value="${esc(accFilter.ageMax)}" style="width:72px">` : ""}
      ${tagDefs(n.id).length ? `<select class="input" id="fTag" aria-label="Etiqueta"><option value="">Todas as etiquetas</option>${tagDefs(n.id).map(t => `<option ${accFilter.tag === t.name ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select>` : ""}
      <select class="input" id="fView" aria-label="Visões salvas" data-noupd><option value="">Visões salvas</option>${loadViews(n.id).map(v => `<option value="${esc(v.id)}" ${accView === v.id ? "selected" : ""}>${esc(v.name)}</option>`).join("")}</select>
      <button class="btn ghost sm" id="viewSave" title="Guardar os filtros atuais como visão">${ic("plus")}Salvar visão</button>${loadViews(n.id).length ? `<button class="btn ghost sm" id="viewDel" title="Apagar a visão escolhida">${ic("x")}Apagar visão</button>` : ""}
      ${accFilter.q || accFilter.stage || accFilter.segment || accFilter.region || accFilter.city || accFilter.tag ? `<button class="btn ghost sm" id="fClear">${ic("x")}Limpar filtros</button>` : ""}
    </div>
    ${n.b2c ? `<div class="hint" style="margin:-4px 0 12px">O filtro de idade vale só para leads da sua base com consentimento registrado.</div>` : ""}
    ${list.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr>
      ${th("name", "Nome")}${th("status", "Situação")}${th("stage", "Fase")}${th("region", "Região")}${th("segment", "Segmento")}${th("value", esc(n.value.resultLabel), "r")}${th("next", "Próximo passo")}<th class="r"><span class="hidden">Ações</span></th></tr></thead><tbody>
      ${shown.map(a => { const t = nextTask(a.id); const d = t ? daysFromToday(t.due_date) : null; return `<tr>
        <td class="name" data-open="${a.id}"><b>${esc(a.name)}</b>${tagChipsHtml(a, n.id)}${(a.custom || {}).cnpj_ok ? ` <span class="tag ok cnpj-ok" title="${esc((cnpjStatusOf(a, n) || {}).label || "")}">CNPJ ok</span>` : ""}${a.contact_name ? `<div class="sub">${esc(a.contact_name)}${a.phone ? ` · <span class="num">${esc(a.phone)}</span>` : ""}</div>` : a.cnpj ? `<div class="sub num">${esc(fmtCnpj(a.cnpj))}</div>` : a.phone ? `<div class="sub num">${esc(a.phone)}</div>` : ""}</td>
        <td>${statusChip(a._k)}${a._k.motivo ? `<div class="sub">${esc(a._k.motivo)}</div>` : ""}</td>
        <td>${stageTag(a, n)}</td><td>${esc(regionOf(a, n))}</td><td>${esc(a.segment || "")}</td>
        <td class="r num">${accountValue(a) ? money(accountValue(a)) : '<span class="faint">–</span>'}</td>
        <td>${t ? `<div>${esc(t.title)}</div><div class="sub due ${d < 0 ? "late" : d === 0 ? "today" : ""}">${esc(relDay(t.due_date))}</div>` : (a.stage === 0 ? '<span class="faint">–</span>' : '<span class="tag warn">Sem próximo passo</span>')}</td>
        <td class="r"><div class="row-acts">
          <button class="icon-btn" data-log="${a.id}" title="Registrar contato" aria-label="Registrar contato com ${esc(a.name)}">${ic("note")}</button>
          <button class="icon-btn" data-ret="${a.id}" title="Agendar retorno" aria-label="Agendar retorno com ${esc(a.name)}">${ic("calendar")}</button>
          ${a.phone ? `<button class="icon-btn wa" data-wa="${a.id}" title="WhatsApp" aria-label="WhatsApp">${ic("chat")}</button><button class="icon-btn" data-call="${a.id}" title="Ligar" aria-label="Ligar">${ic("phone")}</button>` : ""}${a.email ? `<button class="icon-btn" data-mail="${a.id}" title="E-mail" aria-label="E-mail">${ic("mail")}</button>` : ""}${siteHref(a.website) ? `<a class="icon-btn" href="${esc(siteHref(a.website))}" target="_blank" rel="noopener noreferrer" data-nav="site" title="Site" aria-label="Site de ${esc(a.name)}">${ic("globe")}</a>` : ""}${a.address || (a.custom || {}).bairro ? `<a class="icon-btn" href="${esc(mapsHref(a))}" target="_blank" rel="noopener noreferrer" data-nav="maps" title="Google Maps" aria-label="Rota até ${esc(a.name)}">${ic("pin")}</a>` : ""}</div></td></tr>`; }).join("")}
      </tbody></table>${pages > 1 ? `<div class="pager"><span>${accFilter.page * PAGE + 1}–${Math.min(list.length, (accFilter.page + 1) * PAGE)} de ${list.length}</span><span class="row"><button class="btn sm" id="pgPrev" ${accFilter.page ? "" : "disabled"}>Anterior</button><button class="btn sm" id="pgNext" ${accFilter.page < pages - 1 ? "" : "disabled"}>Próxima</button></span></div>` : ""}</div>`
      : `<div class="empty boxed">${all.length ? "Nenhum resultado para esta aba e filtros." : `Nenhum ${esc(n.entity.singular.toLowerCase())} neste nicho ainda. Importe uma lista em <b>Prospecção</b>${n.pf ? "" : " ou <b>Captar leads</b>"}, ou clique em <b>Adicionar</b>.`}</div>`}`;
  $("#fStage", el).value = /^\d$/.test(accFilter.stage) ? accFilter.stage : "";
  const val = id => { const i = $(id, el); return i ? i.value : ""; };
  const upd = () => { accFilter.q = $("#fQ", el).value; accFilter.stage = val("#fStage"); accFilter.segment = val("#fSeg"); accFilter.city = val("#fCity"); accFilter.region = val("#fReg"); accFilter.tag = val("#fTag"); accFilter.page = 0;
    if (n.b2c) { accFilter.ageMin = val("#fAgeMin"); accFilter.ageMax = val("#fAgeMax"); } };
  $("#fQ", el).oninput = () => { upd(); clearTimeout(renderContas.t); renderContas.t = setTimeout(() => { const pos = $("#fQ").selectionStart; render(); const i = $("#fQ"); i.focus(); i.setSelectionRange(pos, pos); }, 250); };
  $$("select:not([data-noupd]), input[type=number]", el).forEach(s => s.onchange = () => { upd(); render(); });
  $$("[data-tab2]", el).forEach(b => b.onclick = () => { accFilter.tab = b.dataset.tab2; accFilter.page = 0; render(); $("#tab-" + accFilter.tab).focus(); });
  const tabsEl = $(".tabsbar", el); tabsEl.addEventListener("keydown", e => { if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return; const i = TABS.findIndex(t => t[0] === accFilter.tab); const j = (i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length; accFilter.tab = TABS[j][0]; accFilter.page = 0; render(); $("#tab-" + accFilter.tab).focus(); });
  const fc = $("#fClear", el); if (fc) fc.onclick = () => { Object.assign(accFilter, { q: "", stage: "", segment: "", city: "", region: "", tag: "", page: 0 }); accView = ""; render(); };
  $$("[data-sort]", el).forEach(h => { const go = () => { const k = h.dataset.sort; accSort = { key: k, dir: accSort.key === k ? -accSort.dir : 1 }; render(); }; h.onclick = go; h.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } }; });
  $$("[data-new]", el).forEach(b => b.onclick = () => newAccount());
  $("#btnImpCsv", el).onclick = () => importMapModal(n, ctx);
  $("#btnTags", el).onclick = () => tagsModal(n.id, ctx);
  $("#btnDups", el).onclick = () => dupModal(n, ctx);
  $("#fView", el).onchange = e => { const v = loadViews(n.id).find(x => x.id === e.target.value); accView = e.target.value; if (v) { applyView(v, accFilter, accSort); accSort = Object.assign({}, v.sort || accSort); render(); } };
  $("#viewSave", el).onclick = () => saveViewModal(n);
  const vd = $("#viewDel", el); if (vd) vd.onclick = () => { const id = $("#fView", el).value; if (!id) { toast("Escolha a visão que quer apagar.", "warn"); return; } deleteView(n.id, id); accView = ""; render(); };
  const cl = $("#btnCnpjLote", el); if (cl) cl.onclick = () => cnpjBatchModal(n, ctx);
  const sc = $("#btnSemCompra", el); if (sc) sc.onclick = () => semCompraModal(n, ctx);
  if (n.route) { const ps = pendingSeeds(); if (ps.length) { el.insertAdjacentHTML("afterbegin", `<div class="notice" id="seedNotice" style="margin-bottom:10px">Listas prontas para importar na sua conta: ${ps.map(esc).join(" e ")}. Você vê o antes e o depois e nada é duplicado. <button class="btn sm pri" id="seedGo">Revisar e importar</button></div>`); $("#seedGo", el).onclick = () => semCompraModal(n, ctx); } }
  $$("a[data-nav]", el).forEach(x => x.addEventListener("click", e => e.stopPropagation()));
  $$("[data-call]", el).forEach(b => b.onclick = () => contact(accountById(b.dataset.call), "call"));
  $$("[data-mail]", el).forEach(b => b.onclick = () => { const a = accountById(b.dataset.mail); const t = n.emailTemplates[0]; contact(a, "email", renderTemplate(t.body, a), renderTemplate(t.subject, a)); });
  $$("[data-log]", el).forEach(b => b.onclick = () => logContactModal(accountById(b.dataset.log)));
  $$("[data-ret]", el).forEach(b => b.onclick = () => returnModal(accountById(b.dataset.ret)));
  const pp = $("#pgPrev", el), pn = $("#pgNext", el); if (pp) pp.onclick = () => { accFilter.page--; render(); }; if (pn) pn.onclick = () => { accFilter.page++; render(); };
  $("#btnCartCfg", el).onclick = () => carteiraCfgModal(n);
  $("#btnCsv", el).onclick = () => exportCsv(list, n);
  bindCommon(el);
}
function saveViewModal(n) {
  const m = openModal({ title: "Salvar visão", size: "sm", body: `<div class="stack"><div class="field"><label class="f" for="svNm">Nome da visão</label><input class="input" id="svNm" placeholder="Ex.: Inativos da Zona Sul"></div><div class="hint">Guarda a busca, aba, fase, segmento, região, cidade, etiqueta e a ordenação atuais.</div></div>`,
    footer: `<button class="btn" data-close>Cancelar</button><button class="btn pri" id="svOk">Salvar</button>` });
  $("#svOk", m).onclick = () => { const nm = $("#svNm", m).value.trim(); if (!nm) { $("#svNm", m).focus(); return; } saveView(n.id, nm, accFilter, accSort); m.close(); toast("Visão salva.", "ok"); render(); };
}
/** Registrar contato sem abrir WhatsApp/telefone (o contato já aconteceu). Não muda a fase. */
function logContactModal(a) {
  const m = openModal({ title: "Registrar contato", size: "sm", body: `<div class="stack"><div class="muted small">${esc(a.name)}</div>
    <div class="field"><label class="f" for="lcCh">Canal</label><select class="input" id="lcCh">${[["call", "Ligação"], ["whatsapp", "WhatsApp"], ["email", "E-mail"], ["meeting", "Reunião ou visita"], ["note", "Nota"]].map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></div>
    <div class="field"><label class="f" for="lcTx">O que aconteceu</label><textarea class="input" id="lcTx" placeholder="Resumo e o que ficou combinado"></textarea></div>
    <label class="check"><input type="checkbox" id="lcNext" checked> Agendar próximo contato em <input class="input" type="number" id="lcDays" value="2" min="0" style="width:64px;height:28px"> dias</label></div>`,
    footer: `<button class="btn" data-x>Cancelar</button><button class="btn pri" id="lcOk">Registrar</button>` });
  m.querySelector("[data-x]").onclick = () => m.close();
  $("#lcOk", m).onclick = () => {
    const k = $("#lcCh", m).value; const tx = $("#lcTx", m).value.trim();
    const label = { call: "Ligação", whatsapp: "WhatsApp", email: "E-mail", meeting: "Reunião ou visita", note: "Nota" }[k];
    addActivity({ account_id: a.id, niche: a.niche, kind: k, title: label + " registrada", channel: k === "note" ? "" : label, notes: tx, done_at: nowIso() });
    if ($("#lcNext", m).checked) ensureTask(a.id, "Próximo contato", Math.max(0, Number($("#lcDays", m).value) || 0), k === "meeting" ? "Visita" : label);
    m.close(); toast("Contato registrado na ficha."); render();
  };
}
/** Agendar retorno: cria tarefa com data e canal. */
function returnModal(a) {
  const m = openModal({ title: "Agendar retorno", size: "sm", body: `<div class="stack"><div class="muted small">${esc(a.name)}</div>
    <input class="input" id="rtTitle" value="Retorno" aria-label="Título"><div class="row"><input class="input" type="date" id="rtDate" value="${todayIso(2)}" style="max-width:170px" aria-label="Data">
    <select class="input" id="rtCh" style="max-width:160px" aria-label="Canal">${["WhatsApp", "Ligação", "E-mail", "Visita", "Reunião"].map(c => `<option>${c}</option>`).join("")}</select></div></div>`,
    footer: `<button class="btn" data-x>Cancelar</button><button class="btn pri" id="rtOk">Agendar</button>` });
  m.querySelector("[data-x]").onclick = () => m.close();
  $("#rtOk", m).onclick = () => { const d = $("#rtDate", m).value; if (!d) return toast("Escolha a data.");
    addActivity({ account_id: a.id, niche: a.niche, kind: "task", title: $("#rtTitle", m).value.trim() || "Retorno", due_date: d, channel: $("#rtCh", m).value }); m.close(); toast("Retorno agendado para " + fmtDate(d) + "."); render(); };
}
function carteiraCfgModal(n) {
  const c = carteiraCfg(n);
  const f = (k, l, h) => `<div class="field"><label class="f" for="cc_${k}">${l}</label><input class="input" type="number" min="1" id="cc_${k}" value="${esc(c[k])}"><div class="hint">${h}</div></div>`;
  const m = openModal({ title: "Prazos da carteira", size: "sm", body: `<div class="stack">
    ${f("inativoDias", "Cliente fica inativo após (dias sem compra)", n.route ? "Padrão: 2 × o prazo de recompra da rota." : "Padrão: 90 dias.")}
    ${f("reativarPerdidoDias", "Perdido entra em Reativação após (dias)", "Padrão: 90 dias.")}
    ${f("paradoDias", "Negócio parado após (dias sem interação)", "Padrão: 14 dias. Usado no Início e nos alertas.")}
    ${n.route ? `<div class="hint">O prazo de recompra (${c.recompraDias} dias) é ajustado na Rota de visitas, em Metas.</div>` : ""}</div>`,
    footer: `<button class="btn" data-x>Cancelar</button><button class="btn pri" id="ccOk">Salvar</button>` });
  m.querySelector("[data-x]").onclick = () => m.close();
  $("#ccOk", m).onclick = () => { const patch = {}; ["inativoDias", "reativarPerdidoDias", "paradoDias"].forEach(k => { const v = Number($("#cc_" + k, m).value); if (v >= 1) patch[k] = Math.round(v); }); setCarteiraCfg(n, patch); m.close(); toast("Prazos salvos neste aparelho."); render(); };
}

function exportCsv(list, n) {
  const cols = [["name", "Nome"], ["legal_name", "Razão social"], ["cnpj", "CNPJ"], ["cnae", "CNAE"], ["segment", "Segmento"], ["city", "Cidade"], ["uf", "UF"], ["phone", "Telefone"], ["email", "E-mail"],
    ["contact_name", "Contato"], ["contact_role", "Cargo"], ["stage_name", "Fase"], ["qty", n.value.qtyLabel], ["unit_value", n.value.unitLabel], ["value", n.value.resultLabel], ["competitor", n.competitorLabel], ["source", "Origem"], ["notes", "Observações"]]
    .concat(publicFields(n).map(f => ["custom." + f.key, f.label]));
  const rows = [cols.map(c => csvCell(c[1])).join(";")].concat(list.map(a => cols.map(([k]) => {
    let v = k === "stage_name" ? (a.stage ? n.stages[a.stage - 1].name : "Perdido") : k === "value" ? accountValue(a) : k.startsWith("custom.") ? (a.custom || {})[k.slice(7)] : a[k];
    if (typeof v === "boolean") v = v ? "Sim" : "Não";
    return csvCell(v);
  }).join(";")));
  download("m14-crm-" + n.id + "-" + todayIso() + ".csv", "﻿" + rows.join("\r\n"), "text/csv;charset=utf-8");
}

// ---------------------------------------------------------------- FICHA DA CONTA
function newAccount(prefill) { openAccount(null, prefill); }

function fieldHtml(f, val) {
  const id = "cf_" + f.key;
  if (f.private) f = Object.assign({}, f, { label: f.label + " · sigiloso" });
  if (f.type === "bool") return `<div class="field"><label class="f" for="${id}">${esc(f.label)}</label><select class="input" id="${id}" data-custom="${esc(f.key)}" data-type="bool"><option value="">Não informado</option><option value="1" ${val === true ? "selected" : ""}>Sim</option><option value="0" ${val === false ? "selected" : ""}>Não</option></select></div>`;
  if (f.type === "select") return `<div class="field"><label class="f" for="${id}">${esc(f.label)}</label><select class="input" id="${id}" data-custom="${esc(f.key)}">${["", ...(f.options || [])].map(o => `<option ${String(val ?? "") === o ? "selected" : ""} value="${esc(o)}">${esc(o || "—")}</option>`).join("")}</select></div>`;
  const type = f.type === "number" ? "number" : f.type === "date" ? "date" : "text";
  return `<div class="field"><label class="f" for="${id}">${esc(f.label)}</label><input class="input" id="${id}" type="${type}" data-custom="${esc(f.key)}" data-type="${esc(f.type)}" value="${esc(val ?? "")}" placeholder="${esc(f.placeholder || "")}"></div>`;
}

function openAccount(id, prefill) {
  const existing = id ? accountById(id) : null;
  const a = existing || Object.assign({ niche: state.activeNiche, stage: 1, custom: {}, source: "Manual" }, prefill || {});
  const n = getNiche(a.niche) || niche();
  const tabs = existing ? `<div class="tabs">${[["dados", "Dados"], ["atividades", "Atividades"], ["mensagens", "Mensagens"], ["cobrancas", "Cobranças"], ["atend", "Agenda"], ...(n.students ? [["alunos", "Alunos"]] : []), ["pedidos", "Pedidos"], ["ia", "Assistente"]].map(([k, l], i) => `<button class="tab ${i ? "" : "on"}" data-tab="${k}">${l}</button>`).join("")}</div>` : "";
  const stageOpts = n.stages.map((s, i) => `<option value="${i + 1}" ${a.stage === i + 1 ? "selected" : ""}>${i + 1}. ${esc(s.name)} (${s.prob}%)</option>`).join("") + `<option value="0" ${a.stage === 0 ? "selected" : ""}>Perdido</option>`;
  const inp = (k, l, type, extra) => `<div class="field"><label class="f" for="a_${k}">${esc(l)}</label><input class="input" id="a_${k}" data-k="${k}" type="${type || "text"}" value="${esc(a[k] ?? "")}" ${extra || ""}></div>`;
  const sec = t => `<div class="form-sec">${t}</div>`;
  const dados = `<div>
    ${existing ? `<div class="actions-bar">${a.phone ? `<button class="btn wa" data-act="wa">${ic("chat")}WhatsApp</button><button class="btn" data-act="call">${ic("phone")}Ligar</button>` : ""}${a.email ? `<button class="btn" data-act="mail">${ic("mail")}E-mail</button>` : ""}
      ${n.id === "bamba" && canEdit("operacao") ? `<button class="btn pri" data-act="pedido">${ic("plus")}Novo pedido</button>` : ""}
      <button class="btn" data-act="ics">${ic("calendar")}Agendar</button><button class="btn" data-act="maps">${ic("pin")}Maps</button><button class="btn" data-act="waze">${ic("route")}Waze</button>
      ${siteHref(a.website) ? `<a class="btn" href="${esc(siteHref(a.website))}" target="_blank" rel="noopener noreferrer">${ic("globe")}Site</a>` : ""}</div>` : ""}
    <div class="grid g2">
      ${inp("name", "Nome", "text", "required")}
      <div class="field"><label class="f" for="a_stage">Fase do funil</label><select class="input" id="a_stage" data-k="stage" data-type="int">${stageOpts}</select></div>
    </div>
    ${n.pf ? "" : `${sec("Empresa")}${n.id === "bamba" ? '<p class="hint">Antes do primeiro pedido, confira CNPJ, razão social, CNAE, e-mail, telefone e endereço de entrega com CEP. Registre o site comercial quando disponível.</p>' : ""}<div class="grid g3">
      <div class="field"><label class="f" for="a_cnpj">CNPJ</label><div class="row" style="flex-wrap:nowrap;gap:6px"><input class="input" id="a_cnpj" data-k="cnpj" value="${esc(a.cnpj ? fmtCnpj(a.cnpj) : "")}" autocapitalize="characters"><button class="btn" id="btnLookup" type="button" title="Consultar na Receita (BrasilAPI)">${ic("search")}Consultar</button></div><div class="hint" id="lookupMsg"></div></div>
      ${inp("legal_name", "Razão social")}${inp("cnae", "CNAE")}</div>
      ${n.id === "bamba" ? `<div class="field"><label class="f" for="a_ie">Inscrição estadual</label><input class="input" id="a_ie" data-custom="inscricao_estadual" maxlength="24" value="${esc(a.custom?.inscricao_estadual || "")}" placeholder="Número ou ISENTO, se confirmado"></div>` : ""}`}
    <div class="grid g3" style="margin-top:12px">
      <div class="field"><label class="f" for="a_segment">Segmento</label><input class="input" id="a_segment" data-k="segment" list="dlSeg" value="${esc(a.segment || "")}"><datalist id="dlSeg">${n.segments.map(s => `<option value="${esc(s)}">`).join("")}</datalist></div>
      ${inp("city", "Cidade")}${inp("uf", "UF", "text", 'maxlength="2" style="text-transform:uppercase"')}</div>
    <div style="margin-top:12px">${inp("address", "Endereço")}</div>
    ${sec("Contato")}
    <div class="grid g3">${inp("contact_name", "Nome do contato")}
      <div class="field"><label class="f" for="a_contact_role">Cargo ou papel</label><input class="input" id="a_contact_role" data-k="contact_role" list="dlRole" value="${esc(a.contact_role || "")}"><datalist id="dlRole">${n.personas.map(s => `<option value="${esc(s)}">`).join("")}</datalist></div>
      ${inp("phone", "Telefone ou WhatsApp", "tel")}</div>
    <div class="grid g3" style="margin-top:12px">${inp("email", "E-mail", "email")}${inp("website", "Site")}${inp("instagram", "Instagram")}</div>
    ${n.pf ? "" : partnersHtml(a)}
    ${condicoesHtml(a, n)}
    ${a.id && accountById(a.id) ? tagBlockHtml(a, n.id) : ""}
    ${sec("Negócio")}
    <div class="grid g3">
      ${inp("qty", n.value.qtyLabel, "number", 'min="0" step="any"')}${inp("unit_value", n.value.unitLabel, "number", 'min="0" step="any"')}
      <div class="field"><label class="f">${esc(n.value.resultLabel)}</label><div class="input static num" id="valPreview">${money(accountValue(a))}</div></div></div>
    <div class="grid g2" style="margin-top:12px">
      <div class="field"><label class="f" for="a_competitor">${esc(n.competitorLabel)}</label><input class="input" id="a_competitor" data-k="competitor" list="dlComp" value="${esc(a.competitor || "")}"><datalist id="dlComp">${n.competitors.map(s => `<option value="${esc(s)}">`).join("")}</datalist></div>
      ${inp("source", "Origem do lead")}</div>
    ${n.fields.length ? `${sec("Específico de " + esc(n.name))}<div class="grid g3">${n.fields.map(f => fieldHtml(f, (a.custom || {})[f.key])).join("")}</div>` : ""}
    ${n.pf ? `${sec("Consentimento (LGPD)")}<div class="notice">${n.consentRequired ? "Pessoa física: só cadastre quem pediu contato. Registre a origem e a data do consentimento." : "Mensagens sobre o serviço contratado podem ser enviadas a clientes (LGPD, art. 7º, V). Campanhas e promoções, só com a autorização abaixo marcada."}</div>
      <div class="grid g3" style="margin-top:12px">${n.b2c ? inp("birth_date", "Data de nascimento", "date") : ""}${inp("consent_source", "Origem do consentimento")}
      <div class="field"><label class="f">Consentimento</label><label class="check" style="height:36px"><input type="checkbox" id="a_consent" ${a.consent_lgpd ? "checked" : ""}> ${n.consentRequired ? "Autorizou contato" : "Autorizou receber campanhas"}${a.consent_at ? " em " + esc(fmtDate(a.consent_at)) : ""}</label></div></div>` : ""}
    <div class="field" id="lostWrap" style="margin-top:12px;${a.stage === 0 ? "" : "display:none"}"><label class="f" for="a_lost_reason">Motivo da perda</label><select class="input" id="a_lost_reason" data-k="lost_reason">${["", ...n.lostReasons].map(r => `<option ${a.lost_reason === r ? "selected" : ""}>${esc(r)}</option>`).join("")}</select></div>
    ${sec("Observações")}
    <div class="field"><label class="f hidden" for="a_notes">Observações</label><textarea class="input" id="a_notes" data-k="notes" placeholder="Contexto, combinados, próximos passos">${esc(a.notes || "")}</textarea></div>
  </div>`;
  const titleHtml = existing
    ? `<div class="acc-head">${n.logo ? nicheMarkHtml(n) : `<span class="ws-mark" style="background:${n.color}">${esc(n.mark)}</span>`}<div style="min-width:0"><div class="t">${esc(a.name)}</div><div class="sub">${stageTag(a, n)}${a.city ? `<span>${esc(a.city)}${a.uf ? "/" + esc(a.uf) : ""}</span>` : ""}${accountValue(a) ? `<span class="num">${money(accountValue(a))}</span>` : ""}</div></div></div>`
    : `Adicionar ${esc(n.entity.singular.toLowerCase())}`;
  const m = openModal({ title: existing ? a.name : "Adicionar", titleHtml, tabs, body: `<div data-pane="dados">${dados}</div>${existing ? `<div data-pane="atividades" class="hidden"></div><div data-pane="mensagens" class="hidden"></div><div data-pane="cobrancas" class="hidden"></div><div data-pane="atend" class="hidden"></div><div data-pane="alunos" class="hidden"></div><div data-pane="pedidos" class="hidden"></div><div data-pane="ia" class="hidden"></div>` : ""}`,
    footer: `${existing ? `<button class="btn danger" data-del>Excluir</button><div class="grow"></div>` : ""}<button class="btn" data-cancel>Cancelar</button><button class="btn pri" data-save>Salvar</button>` });

  const collect = () => {
    const out = { id: existing ? existing.id : undefined, niche: a.niche, custom: Object.assign({}, a.custom || {}) };
    $$("[data-k]", m).forEach(i => {
      let v = i.value.trim();
      if (i.dataset.type === "int") v = Number(v);
      else if (i.type === "number") v = v === "" ? 0 : Number(v);
      if (i.dataset.k === "cnpj") v = normCnpj(v);
      if (i.dataset.k === "uf") v = v.toUpperCase();
      out[i.dataset.k] = v;
    });
    $$("[data-custom]", m).forEach(i => {
      let v = i.value;
      if (i.dataset.type === "bool") v = v === "" ? null : v === "1";
      else if (i.dataset.type === "number") v = v === "" ? null : Number(v);
      out.custom[i.dataset.custom] = v;
    });
    if (n.pf) {
      const c = $("#a_consent", m).checked;
      out.consent_lgpd = c; out.consent_at = c ? (a.consent_at || nowIso()) : null;
    }
    return out;
  };
  const refreshValue = () => { const d = collect(); $("#valPreview", m).textContent = money(accountValue(d)); };
  $$("#a_qty, #a_unit_value", m).forEach(i => i.oninput = refreshValue);
  $("#a_stage", m).onchange = () => { $("#lostWrap", m).style.display = $("#a_stage", m).value === "0" ? "" : "none"; };
  const lk = $("#btnLookup", m);
  if (lk) lk.onclick = async () => {
    const msg = $("#lookupMsg", m); const c = normCnpj($("#a_cnpj", m).value);
    if (!isValidCnpj(c)) { msg.textContent = "CNPJ inválido (dígitos verificadores)."; msg.style.color = "var(--bad)"; return; }
    msg.textContent = "Consultando…"; msg.style.color = "";
    const r = await lookupCnpj(c);
    if (!r.ok) { msg.textContent = r.error; msg.style.color = "var(--bad)"; return; }
    const d = r.data; const fill = (k, v) => { const i = $("#a_" + k, m); if (i && !i.value.trim() && v) i.value = v; };
    fill("name", d.nome_fantasia || d.razao_social); fill("legal_name", d.razao_social); fill("cnae", d.cnae); fill("city", d.municipio); fill("uf", d.uf);
    fill("address", d.endereco); fill("phone", d.telefone); fill("email", d.email);
    const cb = $("#cf_bairro", m); const mb = matchBairro(d.bairro, n); if (cb && !cb.value && mb) cb.value = mb;
    msg.textContent = "Situação " + (d.situacao || "não informada") + (d.porte ? ", porte " + d.porte : "") + ". Campos vazios preenchidos."; msg.style.color = /ATIVA/i.test(d.situacao || "") ? "var(--ok)" : "var(--warn)";
  };
  const doSave = () => {
    const d = collect();
    if (!d.name) { toast("Informe o nome."); $("#a_name", m).focus(); return null; }
    if (d.cnpj && !isValidCnpj(d.cnpj)) { toast("CNPJ inválido. Corrija ou deixe em branco."); return null; }
    if (d.cnpj) { const dup = state.accounts.find(x => x.niche === d.niche && x.cnpj === d.cnpj && x.id !== d.id); if (dup) { toast("Já existe neste nicho: " + dup.name); return null; } }
    if (n.consentRequired && !d.consent_lgpd) { toast("Sem consentimento registrado não dá para cadastrar pessoa física."); return null; }
    if (d.stage === 0 && !d.lost_reason) { toast("Informe o motivo da perda."); return null; }
    const prevStage = existing ? existing.stage : null;
    const stage = d.stage; delete d.stage;
    if (!existing) d.stage = stage;
    const saved = upsertAccount(d);
    if (existing && prevStage !== stage) moveStage(saved.id, stage, { lost_reason: d.lost_reason });
    if (!existing) { const c = n.cadence[0]; ensureTask(saved.id, c ? c.title : "Primeiro contato", c ? c.day : 0, c ? c.channel : "WhatsApp"); }
    return saved;
  };
  m.querySelector("[data-save]").onclick = () => { const s = doSave(); if (s) { m.close(); toast("Salvo."); render(); } };
  m.querySelector("[data-cancel]").onclick = () => m.close();
  const del = m.querySelector("[data-del]");
  if (del) del.onclick = async () => { if (await confirmBox("Excluir " + a.name + " e todo o histórico? Não dá para desfazer.", "Excluir", true)) { deleteAccount(a.id); m.close(); render(); toast("Excluído."); } };

  if (!existing) return;
  bindPartners(m, a, render);
  if (a.id && accountById(a.id)) bindTagBlock(m, a, render);
  const actBtn = (k, fn) => { const b = m.querySelector(`[data-act="${k}"]`); if (b) b.onclick = fn; };
  actBtn("pedido", () => orderModal(null, { account_id: a.id }, ctx));
  actBtn("wa", () => contact(a, "whatsapp", renderTemplate(n.waTemplates[a.stage <= 1 ? 0 : 1].text, a)));
  actBtn("call", () => contact(a, "call"));
  actBtn("mail", () => { const t = n.emailTemplates[0]; contact(a, "email", renderTemplate(t.body, a), renderTemplate(t.subject, a)); });
  actBtn("maps", () => openExternal(mapsHref(a)));
  actBtn("waze", () => openExternal(wazeHref(a)));
  actBtn("ics", () => scheduleMeeting(a, n));
  $$("[data-tab]", m).forEach(t => t.onclick = () => {
    $$("[data-tab]", m).forEach(x => x.classList.toggle("on", x === t));
    $$("[data-pane]", m).forEach(p => p.classList.toggle("hidden", p.dataset.pane !== t.dataset.tab));
    m.querySelector(".modal-f").classList.toggle("hidden", t.dataset.tab !== "dados");
    if (t.dataset.tab === "atividades") paneActivities(m, a);
    if (t.dataset.tab === "mensagens") paneMessages(m, a, n);
    if (t.dataset.tab === "ia") paneAgent(m, a, n);
    if (t.dataset.tab === "cobrancas") paneCharges(m, a, ctx);
    if (t.dataset.tab === "atend") paneAppointments(m, a, ctx);
    if (t.dataset.tab === "alunos") paneStudents(m, a, ctx);
    if (t.dataset.tab === "pedidos") paneOrders(m, a, ctx);
  });
}

function paneActivities(m, a) {
  const el = $('[data-pane="atividades"]', m);
  const acts = accountActivities(a.id);
  const icon = { task: "check", note: "note", call: "phone", whatsapp: "chat", email: "mail", meeting: "handshake", stage: "arrow" };
  el.innerHTML = `<div class="grid g2" style="gap:24px"><div>
      <div class="form-sec" style="margin-top:0">Nova tarefa</div><input class="input" id="tkTitle" placeholder="Ex.: Ligar para confirmar a reunião">
      <div class="row" style="margin-top:8px"><input class="input" type="date" id="tkDate" value="${todayIso(2)}" style="max-width:170px"><select class="input" id="tkCh" style="max-width:150px">${["WhatsApp", "Ligação", "E-mail", "Visita", "Reunião"].map(c => `<option>${c}</option>`).join("")}</select><button class="btn pri" id="tkAdd">Adicionar tarefa</button></div>
      <div class="form-sec">Registrar interação</div><textarea class="input" id="ntText" placeholder="O que aconteceu e o que ficou combinado"></textarea>
      <div class="row" style="margin-top:8px"><select class="input" id="ntKind" style="max-width:170px"><option value="note">Nota</option><option value="call">Ligação</option><option value="meeting">Reunião</option><option value="whatsapp">WhatsApp</option><option value="email">E-mail</option></select><button class="btn" id="ntAdd">Registrar</button></div>
    </div><div><div class="form-sec" style="margin-top:0">Histórico</div>${acts.length ? `<ul class="tl">${acts.map(x => `<li><span class="dot">${ic(icon[x.kind] || "note")}</span><div style="min-width:0"><div class="row" style="gap:8px"><b>${esc(x.title)}</b>${x.kind === "task" ? (x.done_at ? '<span class="tag ok">Feita</span>' : `<span class="tag ${daysFromToday(x.due_date) < 0 ? "bad" : ""}">${esc(fmtDate(x.due_date))}</span><button class="btn sm" data-done="${x.id}">Concluir</button>`) : ""}</div>
      ${x.notes && x.kind !== "stage" ? `<div class="body">${esc(x.notes)}</div>` : ""}<div class="w">${esc(fmtDateTime(x.created_at))}<a href="#" data-delact="${x.id}" class="faint" style="margin-left:10px">Excluir</a></div></div></li>`).join("")}</ul>` : '<div class="empty">Sem histórico ainda.</div>'}</div></div>`;
  $("#tkAdd", el).onclick = () => { const t = $("#tkTitle", el).value.trim(); if (!t) return toast("Descreva a tarefa."); addActivity({ account_id: a.id, niche: a.niche, kind: "task", title: t, due_date: $("#tkDate", el).value || todayIso(), channel: $("#tkCh", el).value }); paneActivities(m, a); render(); };
  $("#ntAdd", el).onclick = () => { const t = $("#ntText", el).value.trim(); if (!t) return toast("Escreva a nota."); const k = $("#ntKind", el).value;
    addActivity({ account_id: a.id, niche: a.niche, kind: k, title: { note: "Nota", call: "Ligação", meeting: "Reunião", whatsapp: "WhatsApp", email: "E-mail" }[k], notes: t, done_at: nowIso() });
    if (a.stage === 1 && k !== "note") moveStage(a.id, 2); paneActivities(m, a); render(); };
  $$("[data-done]", el).forEach(b => b.onclick = () => { updateActivity(b.dataset.done, { done_at: nowIso() }); paneActivities(m, a); render(); });
  $$("[data-delact]", el).forEach(b => b.onclick = e => { e.preventDefault(); deleteActivity(b.dataset.delact); paneActivities(m, a); render(); });
}

function paneMessages(m, a, n) {
  const el = $('[data-pane="mensagens"]', m);
  el.innerHTML = `<div class="stack"><div class="hint">Modelos de ${esc(n.name)}, já preenchidos com os dados da ficha. Edite antes de enviar. Para mudar os modelos, abra Nichos.</div>
    ${n.waTemplates.map((t, i) => `<section class="panel"><div class="panel-h"><h3>${ic("chat")} ${esc(t.name)}</h3><button class="btn sm wa" data-sendwa="${i}">Enviar no WhatsApp</button></div><div class="panel-b"><textarea class="input" id="wa${i}">${esc(renderTemplate(t.text, a))}</textarea></div></section>`).join("")}
    ${n.emailTemplates.map((t, i) => `<section class="panel"><div class="panel-h"><h3>${ic("mail")} ${esc(t.name)}</h3><button class="btn sm" data-sendem="${i}">Abrir no e-mail</button></div><div class="panel-b"><input class="input" id="ems${i}" value="${esc(renderTemplate(t.subject, a))}"><textarea class="input" id="emb${i}" style="margin-top:6px;min-height:140px">${esc(renderTemplate(t.body, a))}</textarea></div></section>`).join("")}</div>`;
  $$("[data-sendwa]", el).forEach(b => b.onclick = () => contact(a, "whatsapp", $("#wa" + b.dataset.sendwa, el).value));
  $$("[data-sendem]", el).forEach(b => b.onclick = () => contact(a, "email", $("#emb" + b.dataset.sendem, el).value, $("#ems" + b.dataset.sendem, el).value));
}

function paneAgent(m, a, n) {
  const el = $('[data-pane="ia"]', m);
  const has = agent.hasKey();
  el.innerHTML = `<div class="stack">
    <div class="notice info">O assistente usa o Google Gemini com a sua chave, que fica só nesta aba. Ele recebe os dados da ficha, sem telefone nem e-mail. ${has ? "" : "<b>Nenhuma chave configurada.</b> Adicione em Configurações."}</div>
    <div class="row">${[["msg", "Escrever mensagem"], ["diag", "Diagnóstico e próximos passos"], ["obj", "Objeções prováveis"], ["perguntas", "Perguntas de descoberta"]].map(([k, l]) => `<button class="btn" data-ai="${k}" ${has ? "" : "disabled"}>${l}</button>`).join("")}</div>
    <textarea class="input" id="aiExtra" placeholder="Contexto opcional: o que você já sabe e o objetivo da conversa"></textarea>
    <div id="aiOut" class="pre" style="min-height:120px">${has ? "Escolha uma ação acima." : "Sem chave, o assistente fica desligado."}</div>
    <div class="row"><button class="btn sm" id="aiCopy">Copiar</button><button class="btn sm wa" id="aiWa">Usar no WhatsApp</button><button class="btn sm" id="aiNote">Salvar como nota</button></div></div>`;
  const prompts = {
    msg: "Escreva UMA mensagem de WhatsApp de prospecção para esta conta, adequada à fase atual. Use o nome do contato se houver.",
    diag: "Faça um diagnóstico curto desta conta (o que sabemos, o que falta saber) e sugira os 3 próximos passos concretos com prazo.",
    obj: "Liste as 3 objeções mais prováveis desta conta e uma resposta curta para cada, no estilo consultivo.",
    perguntas: "Sugira 5 perguntas de descoberta específicas para esta conta, considerando o que ainda não sabemos."
  };
  $$("[data-ai]", el).forEach(b => b.onclick = async () => {
    const out = $("#aiOut", el); out.textContent = "Gerando resposta…";
    const extra = $("#aiExtra", el).value.trim();
    const r = await agent.ask(n, prompts[b.dataset.ai] + "\n\nDados da conta:\n" + agent.accountBrief(a, n) + (extra ? "\n\nContexto do vendedor: " + extra : "") + "\n\nVendedor: " + (state.profile.name || "") + " (" + (state.profile.company || "") + ")");
    out.textContent = r.ok ? r.text : "Não foi possível gerar: " + r.error;
  });
  $("#aiCopy", el).onclick = () => { navigator.clipboard && navigator.clipboard.writeText($("#aiOut", el).textContent).then(() => toast("Copiado.")); };
  $("#aiWa", el).onclick = () => contact(a, "whatsapp", $("#aiOut", el).textContent);
  $("#aiNote", el).onclick = () => { addActivity({ account_id: a.id, niche: a.niche, kind: "note", title: "Assistente", notes: $("#aiOut", el).textContent, done_at: nowIso() }); toast("Nota salva."); };
}

function scheduleMeeting(a, n) {
  const m = openModal({ title: "Agendar com " + a.name, size: "sm", body: `<div class="stack">
    <input class="input" id="mtTitle" value="Reunião com ${esc(a.name)}"><div class="row"><input class="input" type="date" id="mtDate" value="${todayIso(1)}" style="max-width:170px"><input class="input" type="time" id="mtTime" value="10:00" style="max-width:120px"><input class="input" type="number" id="mtDur" value="30" min="10" step="5" style="max-width:90px" title="Duração (min)"></div>
    <input class="input" id="mtLoc" placeholder="Local ou link" value="${esc([a.address, a.city].filter(Boolean).join(", "))}"></div>`,
    footer: `<button class="btn" data-ics>Baixar .ics</button><button class="btn pri" data-gcal>Google Agenda</button>` });
  const get = () => { const d = $("#mtDate", m).value, t = $("#mtTime", m).value || "10:00"; const start = new Date(d + "T" + t + ":00"); const end = new Date(start.getTime() + (Number($("#mtDur", m).value) || 30) * 60000); return { title: $("#mtTitle", m).value, loc: $("#mtLoc", m).value, start, end, d }; };
  const stamp = dt => dt.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const register = ev => { addActivity({ account_id: a.id, niche: a.niche, kind: "task", title: ev.title, due_date: ev.d, channel: "Reunião" }); if (a.stage <= 2) moveStage(a.id, 3); render(); };
  m.querySelector("[data-gcal]").onclick = () => { const ev = get(); openExternal("https://calendar.google.com/calendar/render?action=TEMPLATE&text=" + encodeURIComponent(ev.title) + "&dates=" + stamp(ev.start) + "/" + stamp(ev.end) + "&location=" + encodeURIComponent(ev.loc) + "&details=" + encodeURIComponent("Agendado pelo M14 CRM (" + n.name + ")")); register(ev); m.close(); };
  m.querySelector("[data-ics]").onclick = () => { const ev = get(); const icsEsc = s => String(s || "").replace(/([,;\\])/g, "\\$1").replace(/\n/g, "\\n");
    download("reuniao.ics", ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//M14 CRM//PT-BR", "BEGIN:VEVENT", "UID:" + Date.now() + "@m14crm", "DTSTAMP:" + stamp(new Date()), "DTSTART:" + stamp(ev.start), "DTEND:" + stamp(ev.end), "SUMMARY:" + icsEsc(ev.title), "LOCATION:" + icsEsc(ev.loc), "END:VEVENT", "END:VCALENDAR"].join("\r\n"), "text/calendar");
    register(ev); m.close(); };
}

// ---------------------------------------------------------------- PIPELINE: js/pipeline.js

// ---------------------------------------------------------------- AGENDA
// Agenda: js/agenda_cal.js (Dia / Semana / Mês / Lista)

// ---------------------------------------------------------------- PLAYBOOK
function renderPlaybook(el, n) {
  const tags = list => `<div class="row" style="gap:6px">${list.map(p => `<span class="tag">${esc(p)}</span>`).join("")}</div>`;
  el.innerHTML = `${head("Playbook de " + esc(n.name), esc(n.tagline || ""), `<button class="btn" data-go="nichos">Editar nicho</button>`)}
    <div class="grid g2">
      <section class="panel"><div class="panel-h"><h3>O que você vende</h3></div><div class="panel-b">
        <p style="margin:0;line-height:1.55">${esc(n.offer)}</p>
        <div class="form-sec">Quem decide</div>${tags(n.personas)}
        <div class="form-sec">${esc(n.competitorLabel)}</div>${tags(n.competitors)}</div></section>
      <section class="panel"><div class="panel-h"><h3>Perguntas de descoberta</h3><span class="meta">${n.discovery.length}</span></div><div class="panel-b prose"><ol>${n.discovery.map(q => `<li>${esc(q)}</li>`).join("")}</ol></div></section>
    </div>
    <div class="grid g2" style="margin-top:16px">
      <section class="panel"><div class="panel-h"><h3>Roteiro de visita</h3></div><div class="panel-b prose"><ol>${visitScript(n).map(q => `<li>${esc(renderTemplate(q, null))}</li>`).join("")}</ol></div></section>
      <section class="panel"><div class="panel-h"><h3>Roteiro de ligação</h3><button class="btn ghost sm" data-go="ligacoes">Abrir fila</button></div><div class="panel-b prose"><ol>${callScript(n).map(q => `<li>${esc(renderTemplate(q, null))}</li>`).join("")}</ol></div></section>
    </div>
    <section class="panel" style="margin-top:16px"><div class="panel-h"><h3>Objeções e respostas</h3><span class="meta">${n.objections.length}</span></div><div class="panel-b">${n.objections.map((o, i) => `<details class="obj" ${i < 2 ? "open" : ""}><summary>${esc(o.q)}</summary><p>${esc(o.a)}</p></details>`).join("")}</div></section>
    <div class="grid g2" style="margin-top:16px">
      <section class="panel"><div class="panel-h"><h3>Cadência</h3></div><div class="panel-b flush">${n.cadence.map(c => `<div class="li"><span class="tag day">D+${c.day}</span><div class="grow">${esc(c.title)}</div><span class="s">${esc(c.channel)}</span></div>`).join("")}</div></section>
      <section class="panel"><div class="panel-h"><h3>Atenção neste nicho</h3></div><div class="panel-b">${n.notes.length ? `<ul class="prose" style="margin:0;padding-left:18px">${n.notes.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : '<div class="hint">Sem observações.</div>'}
        <div class="form-sec">Mensagem de abertura</div><div class="pre">${esc(renderTemplate(n.waTemplates[0].text, null))}</div></div></section>
    </div>`;
  bindCommon(el);
}

// ---------------------------------------------------------------- RELATÓRIOS
// ---------------------------------------------------------------- CONFIGURAÇÕES
function renderConfig(el) {
  const cfg = sync.cfg();
  const panel = (t, sub, body) => `<section class="panel"><div class="panel-h"><h3>${t}</h3></div><div class="panel-b stack">${sub ? `<div class="hint">${sub}</div>` : ""}${body}</div></section>`;
  el.innerHTML = `${head("Configurações", "Perfil, banco de dados, assistente e backup.")}
    <div class="grid g2">
      ${panel("Seu perfil", "Usado para preencher as mensagens.", `
        <div class="field"><label class="f" for="pfName">Seu nome</label><input class="input" id="pfName" value="${esc(state.profile.name)}"></div>
        <div class="field"><label class="f" for="pfCompany">Sua empresa</label><input class="input" id="pfCompany" value="${esc(state.profile.company)}"></div>
        <div><button class="btn pri" id="pfSave">Salvar perfil</button></div>`)}
      ${panel("Banco de dados e login", "Sem banco, os dados ficam só neste navegador. Com o Supabase você entra com e-mail e senha e acessa de qualquer aparelho. Rode antes o SQL do banco no seu projeto.", `
        <div class="field"><label class="f" for="sbUrl">URL do projeto</label><input class="input" id="sbUrl" value="${esc(cfg.url || "")}" placeholder="https://xxxx.supabase.co"></div>
        <div class="field"><label class="f" for="sbKey">Chave pública (anon ou publishable)</label><input class="input" id="sbKey" value="${esc(cfg.key || "")}" placeholder="sb_publishable_ ou eyJ"></div>
        <div><button class="btn" id="sbSaveCfg">Salvar conexão</button></div>
        <div id="sbAuth"></div>`)}
      ${panel("Marca da empresa", brandHint(), `<div id="brandBox"></div>`)}
      ${panel("Agente M14 (Google Gemini)", "A chave fica só nesta aba. Crie ou consulte sua chave no Google AI Studio.", `
        <div class="field"><label class="f" for="aiKey">Chave da API</label><input class="input" id="aiKey" type="password" autocomplete="off" placeholder="${agent.hasKey() ? "Chave carregada nesta aba" : "Cole a chave aqui"}"></div>
        <div class="field"><label class="f" for="aiModel">Modelo</label><input class="input" id="aiModel" value="${esc(agent.getModel())}"></div>
        <div class="row"><button class="btn pri" id="aiSave">Salvar</button><button class="btn" id="aiTest">Testar</button><button class="btn ghost" id="aiClear">Remover chave</button></div><div class="small" id="aiStatus"></div>`)}
      ${panel("Contato em 1 clique", "Onde o botão E-mail abre a mensagem. Nada é enviado sozinho: você revisa e envia.", `
        <div class="field"><label class="f" for="emailProv">E-mail abre em</label><select class="input" id="emailProv">${EMAIL_PROVIDERS.map(([k, l]) => `<option value="${k}" ${emailProvider() === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></div>
        <div class="hint">Gmail usa a conta Google aberta neste navegador. No celular, Maps e Waze abrem o aplicativo se estiver instalado.</div>`)}
      ${panel("Backup e SQL", "O backup leva contas, atividades e nichos. Chaves e senhas nunca vão no arquivo.", `
        <div class="row"><button class="btn" id="bkExport">${ic("download")}Baixar backup</button><label class="btn">${ic("upload")}Restaurar backup<input type="file" id="bkImport" accept=".json,application/json" hidden></label></div>
        <div class="form-sec">SQL do banco</div><div class="hint">Banco M14 Plataforma (multiempresa): cria empresas, equipe e todas as tabelas m14_ com acesso restrito por empresa (RLS). Use num projeto Supabase novo; pode rodar mais de uma vez. Passo a passo em docs/supabase-passo-a-passo.md.</div>
        <div class="row"><a class="btn" href="supabase/m14_plataforma_completo.sql" target="_blank" rel="noopener">${ic("external")}Abrir SQL</a><button class="btn" id="sqlCopy">${ic("copy")}Copiar SQL</button></div>`)}
    </div>
    <section class="panel" style="margin-top:16px"><div class="panel-h"><h3>Uso responsável dos dados (LGPD)</h3></div><div class="panel-b"><ul class="prose" style="margin:0;padding-left:18px">
      <li>A prospecção B2B usa dados públicos de empresas (CNPJ). Ofereça sempre a opção de não receber mais contatos.</li>
      <li>Pessoa física só com consentimento registrado. O M14 CRM não tem, e não terá, filtro por restrição de CPF ou dados de crédito.</li>
      <li>Não guarde dados sensíveis (saúde, crédito, religião) nas observações.</li></ul></div></section>`;
  el.insertAdjacentHTML("beforeend", `<div style="margin-top:16px">${autoPanelHtml()}</div><div style="margin-top:16px">${saudeHtml()}</div>`);
  bindSaude(el);
  bindAutoPanel(el, ctx, Object.fromEntries(allNiches().map(x => [x.id, x.route ? 5 : 6])));
  $("#emailProv", el).onchange = e => { setEmailProvider(e.target.value); toast("E-mail vai abrir em: " + EMAIL_PROVIDERS.find(x => x[0] === e.target.value)[1] + "."); };
  $("#pfSave", el).onclick = () => { state.profile.name = $("#pfName", el).value.trim(); state.profile.company = $("#pfCompany", el).value.trim(); save(); toast("Perfil salvo."); };
  $("#aiSave", el).onclick = () => { const k = $("#aiKey", el).value.trim(); if (k) agent.setKey(k); agent.setModel($("#aiModel", el).value); $("#aiKey", el).value = ""; toast("Assistente configurado."); render(); };
  $("#aiClear", el).onclick = () => { agent.setKey(""); toast("Chave removida."); render(); };
  $("#aiTest", el).onclick = async () => { const s = $("#aiStatus", el); s.textContent = "Testando…"; const r = await agent.ask(niche(), "Responda apenas OK."); s.textContent = r.ok ? "Funcionando." : "Falhou: " + r.error; s.style.color = r.ok ? "var(--ok)" : "var(--bad)"; };
  $("#sbSaveCfg", el).onclick = async () => {
    const key = $("#sbKey", el).value.trim();
    if (/service_role|^sb_secret_/i.test(key) || /"role"\s*:\s*"service_role"/.test(atobSafe(key.split(".")[1]))) { toast("Essa é a chave secreta. Use a pública (anon ou publishable)."); return; }
    sync.setCfg({ url: $("#sbUrl", el).value, key }); toast("Conexão salva."); await sync.restore(); render();
  };
  renderAuthBox($("#sbAuth", el));
  renderBrandBox($("#brandBox", el));
  $("#bkExport", el).onclick = () => download("m14-crm-backup-" + todayIso() + ".json", JSON.stringify(exportBackup(), null, 2), "application/json");
  $("#bkImport", el).onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { const obj = JSON.parse(await f.text()); const replace = await confirmBox("Substituir tudo pelo backup? Cancelar junta só o que falta.", "Substituir", true); importBackup(obj, replace ? "replace" : "merge"); toast("Backup restaurado."); render(); }
    catch (err) { toast("Arquivo inválido: " + err.message); }
  };
  $("#sqlCopy", el).onclick = async () => { try { const t = await (await fetch("supabase/m14_plataforma_completo.sql")).text(); await navigator.clipboard.writeText(t); toast("SQL copiado."); } catch (e) { toast("Não foi possível copiar. Use Abrir SQL."); } };
}
/** Primeiro login com o banco vazio e dados neste navegador: oferece levar tudo para o banco (nada é apagado daqui). */
let importOffering = false;
async function offerImport() {
  if (importOffering || !sync.user || !sync.remoteEmpty || !state.accounts.length) return;
  if (sessionStorage.getItem("m14_import_declined") === sync.user.id) return;
  importOffering = true;
  try {
    const nLeads = state.accounts.length, nAct = state.activities.length;
    const ok = await confirmBox(`O banco ainda está vazio e este navegador tem ${nLeads} ${nLeads === 1 ? "conta" : "contas"} e ${nAct} ${nAct === 1 ? "atividade" : "atividades"}, além de leads captados, metas e agentes. Enviar tudo para o banco agora? Nada é apagado deste navegador.`, "Enviar tudo");
    if (!ok) { sessionStorage.setItem("m14_import_declined", sync.user.id); return; }
    await sync.pushAll();
    let note = "";
    try { await kv.pushAllKeys(); if (kv.available === false) note = " Leads, metas e agentes aguardam a migração 10 no banco."; } catch (e) { note = " Leads e metas não foram enviados: " + (e.message || e); }
    sync.remoteEmpty = false;
    toast("Dados enviados ao banco." + note); render();
  } catch (e) { toast("Não foi possível enviar: " + (e.message || e)); }
  finally { importOffering = false; }
}
function atobSafe(s) { try { return atob(String(s || "").replace(/-/g, "+").replace(/_/g, "/")); } catch (e) { return ""; } }

function renderAuthBox(box) {
  if (!sync.configured()) { box.innerHTML = '<div class="hint">Salve a URL e a chave para habilitar o login.</div>'; return; }
  if (sync.user) {
    box.innerHTML = `<div class="notice ok">Conectado como <b>${esc(sync.user.email)}</b>.${sync.matricula ? ` Matrícula <b>${esc(sync.matricula)}</b>${sync.cargo ? " · " + esc(cargoLabel(sync.cargo)) : ""}.` : ""}</div><div class="small muted" id="kvStatus" style="margin-top:6px">${esc(kv.statusText())}</div><div class="row" style="margin-top:8px"><button class="btn" id="sbPush">${ic("upload")}Enviar dados deste navegador</button><button class="btn" id="sbPull">${ic("download")}Baixar do banco</button><button class="btn ghost" id="sbOut">Sair</button></div>`;
    $("#sbOut", box).onclick = async () => { await sync.signOut(); render(); };
    $("#sbPull", box).onclick = async () => {
      const baixou = await sync.pull();
      render();
      toast(baixou ? "Dados baixados." : "Falha ao baixar: " + (sync.lastError || "entre no banco para tentar novamente."));
    };
    $("#sbPush", box).onclick = async () => { try { await sync.pushAll(); await kv.pushAllKeys(); toast("Dados enviados ao banco." + (kv.available === false ? " Leads, metas e agentes aguardam a migração 10." : "")); render(); } catch (e) { toast("Falhou: " + (e.message || e)); } };
    return;
  }
  box.innerHTML = `<div class="grid g2"><input class="input" id="lgEmail" type="email" placeholder="E-mail" autocomplete="username"><input class="input" id="lgPass" type="password" placeholder="Senha" autocomplete="current-password"></div>
    <div class="row" style="margin-top:8px"><button class="btn pri" id="lgIn">Entrar</button><button class="btn" id="lgUp">Criar login</button><button class="btn ghost" id="lgForgot">Esqueci a senha</button></div><div class="small" id="lgMsg"></div>`;
  const msg = $("#lgMsg", box);
  $("#lgIn", box).onclick = async () => { msg.textContent = "Entrando…"; msg.style.color = ""; try { await sync.signIn($("#lgEmail", box).value.trim(), $("#lgPass", box).value); toast("Conectado."); render(); } catch (e) { msg.textContent = "Não foi possível entrar: " + (e.message || e); msg.style.color = "var(--bad)"; } };
  $("#lgForgot", box).onclick = () => forgotPassword($("#lgEmail", box).value.trim(), msg);
  $("#lgUp", box).onclick = async () => { msg.textContent = "Criando…"; msg.style.color = ""; try { await sync.signUp($("#lgEmail", box).value.trim(), $("#lgPass", box).value); msg.textContent = "Login criado. Se o projeto exigir, confirme pelo e-mail e depois clique em Entrar."; msg.style.color = "var(--ok)"; } catch (e) { msg.textContent = "Não foi possível criar: " + (e.message || e); msg.style.color = "var(--bad)"; } };
}

// ---------------------------------------------------------------- marca (white-label)
function brandHint() {
  if (sync.user && !["owner", "admin"].includes(sync.role)) return "A marca é definida pelo dono ou administrador da empresa.";
  return sync.user ? "Cor e logo da sua empresa no sistema e nas páginas de captura e agendamento. Vale para toda a equipe." : "Cor e logo da sua empresa no sistema e nas páginas de captura e agendamento. Sem banco, fica só neste navegador.";
}
function renderBrandBox(box) {
  const n = niche();
  const cur = currentBrand();
  const canEdit = !sync.user || ["owner", "admin"].includes(sync.role);
  let draft = { color: cur.color || "", logo: cur.logo || "", name: cur.name || "" };
  const paint = () => {
    const t = brandTokens(draft.color || n.color, document.documentElement.dataset.theme);
    box.innerHTML = `<div class="brand-edit">
      <div class="grid g2"><div class="field"><label class="f" for="brColor">Cor principal</label><div class="row" style="flex-wrap:nowrap"><input type="color" id="brColorPick" value="${esc(draft.color || n.color)}" aria-label="Escolher cor" ${canEdit ? "" : "disabled"}><input class="input" id="brColor" value="${esc(draft.color)}" placeholder="${esc(n.color)} (cor do nicho)" maxlength="7" ${canEdit ? "" : "disabled"}></div></div>
        <div class="field"><label class="f" for="brName">Nome exibido</label><input class="input" id="brName" value="${esc(draft.name)}" maxlength="60" placeholder="${esc(state.profile.company || "Sua empresa")}" ${canEdit ? "" : "disabled"}></div></div>
      <div class="field"><label class="f">Logo (PNG, JPG ou WebP; reduzido para 256 px)</label><div class="row">${draft.logo ? `<img class="brand-logo" src="${esc(draft.logo)}" alt="Logo atual">` : '<span class="faint small">Sem logo: usa as iniciais.</span>'}
        ${canEdit ? `<label class="btn sm">${ic("upload")}Escolher imagem<input type="file" id="brLogo" accept="image/png,image/jpeg,image/webp" hidden></label>${draft.logo ? '<button class="btn sm ghost" id="brLogoDel">Remover logo</button>' : ""}` : ""}</div></div>
      <div class="brand-preview" style="--p:${t.brand};--pi:${t.brandInk};--ps:${t.brandSoft};--pt:${t.brandText}"><span class="bp-nav">Item ativo do menu</span><span class="bp-btn">Botão principal</span><span class="bp-link">Texto da marca</span></div>
      <div class="small ${t.adjusted ? "warn-t" : "muted"}" id="brInfo">Contraste do botão: ${String(t.ratio).replace(".", ",")}:1 ${t.ratio >= 4.5 ? "(passa no nível AA)" : ""}${t.adjusted ? `. A cor escolhida ficaria difícil de ler com texto; o botão usa ${t.brand}.` : ""}</div>
      ${canEdit ? `<div class="row"><button class="btn pri" id="brSave">Salvar marca</button><button class="btn ghost" id="brReset">Voltar à cor do nicho</button></div>` : ""}</div>`;
    if (!canEdit) return;
    const pick = $("#brColorPick", box), hex = $("#brColor", box);
    pick.oninput = () => { draft.color = pick.value.toUpperCase(); paint(); };
    hex.onchange = () => { const v = hex.value.trim(); if (v && !HEX.test(v)) { toast("Use o formato #RRGGBB."); hex.value = draft.color; return; } draft.color = v.toUpperCase(); paint(); };
    $("#brName", box).oninput = e => { draft.name = e.target.value; };
    const lf = $("#brLogo", box); if (lf) lf.onchange = async e => { try { draft.logo = await readLogo(e.target.files[0]); paint(); } catch (err) { toast(err.message); } };
    const ld = $("#brLogoDel", box); if (ld) ld.onclick = () => { draft.logo = ""; paint(); };
    $("#brReset", box).onclick = () => { draft.color = ""; paint(); };
    $("#brSave", box).onclick = async () => {
      const theme = {}; if (draft.color) theme.color = draft.color; if (draft.logo) theme.logo = draft.logo; if (draft.name.trim()) theme.name = draft.name.trim().slice(0, 60);
      try {
        if (sync.user) await sync.setOrgTheme(theme); else setLocalBrand({ color: theme.color || "", logo: theme.logo || "", name: theme.name || "" });
        toast("Marca salva."); render();
      } catch (e) { toast("Não foi possível salvar: " + (e.message || e)); }
    };
  };
  paint();
}

// ---------------------------------------------------------------- login, senha e convites
async function forgotPassword(email, msgEl) {
  const show = (t, c) => { if (msgEl) { msgEl.textContent = t; msgEl.style.color = c || ""; } else toast(t); };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return show("Digite seu e-mail acima e clique de novo em Esqueci a senha.", "var(--bad)");
  try { await sync.resetPassword(email); show("Se o e-mail tiver cadastro, chega um link para criar uma senha nova. Abra o link neste aparelho.", "var(--ok)"); }
  catch (e) { show("Não foi possível enviar: " + (e.message || e), "var(--bad)"); }
}
function recoveryModal() {
  if ($("#rcPass")) return;
  const m = openModal({ title: "Criar senha nova", size: "sm", body: `<div class="stack"><div class="hint">Você abriu o link de recuperação. Escolha a senha nova (mínimo 8 caracteres).</div>
    <div class="field"><label class="f" for="rcPass">Senha nova</label><input class="input" id="rcPass" type="password" autocomplete="new-password"></div>
    <div class="field"><label class="f" for="rcPass2">Repita a senha</label><input class="input" id="rcPass2" type="password" autocomplete="new-password"></div></div>`,
    footer: `<button class="btn pri" id="rcOk">Salvar senha</button>` });
  $("#rcOk", m).onclick = async () => {
    const a = $("#rcPass", m).value, b = $("#rcPass2", m).value;
    if (a.length < 8) return toast("Use pelo menos 8 caracteres.");
    if (a !== b) return toast("As senhas não são iguais.");
    try { await sync.updatePassword(a); m.close(); toast("Senha alterada."); } catch (e) { toast("Não foi possível alterar: " + (e.message || e)); }
  };
}
/** Tela de entrada quando há banco configurado e ninguém logado. */
function renderGate() {
  let g = $("#gate");
  const need = sync.configured() && sync.status === "login" && !sync.user && sessionStorage.getItem("m14_gate_skip") !== "1";
  if (!need) { if (g) g.remove(); return; }
  if (g) return;
  const n = niche(), b = currentBrand();
  g = document.createElement("div"); g.id = "gate"; g.className = "gate";
  g.innerHTML = `<div class="gate-card" role="dialog" aria-modal="true" aria-labelledby="gateTitle">
    <div class="gate-brand">${b.logo ? `<img src="${esc(b.logo)}" alt="">` : `${nicheMarkHtml(n)}`}<span>${esc(b.name || "M14 CRM")}</span></div>
    <h1 id="gateTitle">Entrar</h1>
    <div class="field"><label class="f" for="gtEmail">E-mail</label><input class="input" id="gtEmail" type="email" autocomplete="username"></div>
    <div class="field"><label class="f" for="gtPass">Senha</label><input class="input" id="gtPass" type="password" autocomplete="current-password"></div>
    <button class="btn pri gate-go" id="gtIn">Entrar</button>
    <div class="row gate-links"><button class="linkish" id="gtForgot">Esqueci a senha</button><button class="linkish" id="gtFirst">Primeiro acesso (recebi convite)</button></div>
    <div class="small" id="gtMsg" aria-live="polite"></div>
    <div class="gate-foot"><button class="linkish" id="gtSkip">Continuar sem entrar (dados só neste navegador)</button></div></div>`;
  document.body.appendChild(g);
  const msg = $("#gtMsg", g), em = () => $("#gtEmail", g).value.trim(), pw = () => $("#gtPass", g).value;
  const go = async () => { msg.textContent = "Entrando…"; msg.style.color = ""; try { await sync.signIn(em(), pw()); g.remove(); toast("Bem-vindo."); render(); } catch (e) { msg.textContent = "Não foi possível entrar. Confira e-mail e senha."; msg.style.color = "var(--bad)"; } };
  $("#gtIn", g).onclick = go;
  $("#gtPass", g).addEventListener("keydown", e => { if (e.key === "Enter") go(); });
  $("#gtForgot", g).onclick = () => forgotPassword(em(), msg);
  $("#gtFirst", g).onclick = async () => {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em())) { msg.textContent = "Digite o e-mail que recebeu o convite e escolha uma senha (mínimo 8 caracteres)."; msg.style.color = "var(--bad)"; return; }
    try { await sync.signUp(em(), pw()); msg.textContent = "Conta criada. Confirme pelo link que chegou no seu e-mail e depois entre aqui. O convite é aceito sozinho no primeiro acesso."; msg.style.color = "var(--ok)"; }
    catch (e) { msg.textContent = "Não foi possível criar: " + (e.message || e); msg.style.color = "var(--bad)"; }
  };
  $("#gtSkip", g).onclick = () => { sessionStorage.setItem("m14_gate_skip", "1"); g.remove(); };
  setTimeout(() => { const x = $("#gtEmail", g); if (x) x.focus(); }, 30);
}

// ---------------------------------------------------------------- troca de nicho
function pickNiche() {
  const list = allNiches();
  const m = openModal({ title: "Trocar de nicho", focus: false, body: `<div class="hint" style="margin-bottom:12px">Cada nicho tem as próprias contas, funil, campos, mensagens e playbook. Os dados de um nicho não aparecem nos outros.</div>
    <div class="niche-grid">${list.map(x => `<button class="niche-card ${x.id === state.activeNiche ? "on" : ""}" style="--c:${x.color}" data-niche="${esc(x.id)}">${nicheMarkHtml(x)}<span style="min-width:0"><b>${esc(x.name)}</b><small>${esc(x.tagline || "")}</small><span class="meta"><span class="num">${nicheAccounts(x.id).length}</span> cadastrados</span></span></button>`).join("")}</div>`,
    footer: `<button class="btn" data-studio>${ic("layers")}Criar ou editar nichos</button>` });
  $$("[data-niche]", m).forEach(b => b.onclick = () => { state.activeNiche = b.dataset.niche; accFilter = { q: "", stage: "open", segment: "", city: "", ageMin: "", ageMax: "" }; saveNow(); m.close(); render(); toast("Nicho ativo: " + getNiche(state.activeNiche).name); });
  m.querySelector("[data-studio]").onclick = () => { m.close(); switchView("nichos"); };
}

// ---------------------------------------------------------------- inicialização
function setSync(status, err) {
  const txt = { local: "Modo local", login: "Entrar no banco", online: "Sincronizado", sincronizando: "Sincronizando…", erro: "Erro no banco" }[status] || status;
  $("#syncText").textContent = txt; $("#syncDot").className = "status-dot " + status;
  $("#syncChip").title = err ? "Erro: " + err : (status === "local" ? "Dados só neste navegador" : txt);
  $("#sideStatus").textContent = status === "online" && sync.user ? sync.user.email : (status === "local" ? "Salvo neste navegador" : txt);
  $("#sideStatus").title = err ? "Erro: " + err : "";
}

/** Anti-clickjacking: o GitHub Pages não envia X-Frame-Options/frame-ancestors, então o app se recusa a rodar dentro de outro site. */
function framed() { try { return window.top !== window.self; } catch (e) { return true; } }
function init() {
  if (framed()) {
    const v = document.querySelector(".app, #app, body"); const p = document.createElement("p");
    p.style.cssText = "padding:24px;font:16px system-ui"; p.textContent = "Por segurança, o M14 CRM não abre dentro de outro site. ";
    const a = document.createElement("a"); a.href = location.href; a.target = "_top"; a.rel = "noopener"; a.textContent = "Abrir o CRM numa aba própria"; p.appendChild(a);
    v.replaceChildren(p); return;
  }
  load();
  setTheme(themePref(), false);
  if (DARK_MQ && DARK_MQ.addEventListener) DARK_MQ.addEventListener("change", () => { if (themePref() === "system") { setTheme("system", false); render(); } });
  setCollapsed(document.documentElement.classList.contains("side-collapsed"));
  $$(".nav").forEach(b => { b.onclick = () => switchView(b.dataset.view); const t = b.querySelector("span"); if (t && !b.title) b.title = t.textContent.trim(); });
  $("#btnCollapse").onclick = () => setCollapsed(!document.documentElement.classList.contains("side-collapsed"));
  $("#nichePill").onclick = pickNiche;
  $("#btnNewAccount").onclick = () => newAccount();
  $("#btnMenu").onclick = () => toggleMenu();
  $("#btnTheme").onclick = e => { e.stopPropagation(); toggleThemeMenu(); };
  $$("#themeMenu [data-theme-pref]").forEach(x => x.onclick = () => { setTheme(x.dataset.themePref); toggleThemeMenu(false); $("#btnTheme").focus(); render(); });
  $("#themeMenu").addEventListener("keydown", e => {
    const items = $$("#themeMenu button"); const i = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus(); }
    if (e.key === "Escape") { toggleThemeMenu(false); $("#btnTheme").focus(); }
  });
  document.addEventListener("click", e => { if (!e.target.closest(".theme-pick")) toggleThemeMenu(false); });
  $("#syncDot").onclick = () => switchView("config");
  $("#globalSearch").addEventListener("keydown", e => { if (e.key === "Enter") { Object.assign(accFilter, { q: e.target.value, tab: "todos", stage: "", segment: "", city: "", region: "", page: 0 }); switchView("contas"); } });
  document.addEventListener("keydown", e => {
    if ((e.key !== "/" && e.key !== "[") || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest("input,textarea,select,[contenteditable]") || $(".modal-bg")) return;
    if (e.key === "[") { e.preventDefault(); setCollapsed(!document.documentElement.classList.contains("side-collapsed")); return; }
    const s = $("#globalSearch"); if (s && s.offsetParent) { e.preventDefault(); s.focus(); }
  });
  $("#btnBell").onclick = () => openBell(ctx);
  const autoTick = startAutomations();
  agTick = startAgents(r => { lastAgNiche = niche().id; if (r.tasks + r.drafts) { toast(`Agentes: ${r.tasks} ${r.tasks === 1 ? "tarefa interna" : "tarefas internas"} e ${r.drafts} ${r.drafts === 1 ? "rascunho" : "rascunhos"} para aprovar.`); if (view === "agentes" || view === "agenda" || view === "hoje") render(); } });
  sync.onChange(() => { autoTick(); });
  sync.onChange((s, err) => {
    if (s === "recovery") { recoveryModal(); return; }
    setSync(s, err);
    if (s === "login" || s === "online") { resetHub(); resetAccess(); render(); }
    if (s === "online") offerImport();
    renderGate();
    if (s === "online" && sync.invitesAccepted) { toast("Convite aceito. Você agora faz parte da equipe."); sync.invitesAccepted = 0; }
  });
  kv.install(); kv.onApplied = () => { try { render(); } catch (e) { /* ignore */ } };
  setSync("local");
  const VIEWS = ["hoje", "agentes", "contas", "pipeline", "rota", "ambulante", "eventos", "vendas", "os", "ferramentas", "agenda", "prospeccao", "captar", "ligacoes", "campanhas", "cobrancas", "atendimentos", "alunos", "produtos", "pedidos", "estoque", "financeiro", "equipe", "presenca", "hub", "playbook", "relatorios", "nichos", "config"];
  // Link direto para um nicho: ?nicho=bamba (pode vir com #rota). Só troca para nichos que existem.
  const qn = new URLSearchParams(location.search).get("nicho");
  if (qn && getNiche(qn) && state.activeNiche !== qn) { state.activeNiche = qn; saveNow(); }
  if (qn) { try { history.replaceState(null, "", location.pathname + location.hash); } catch (e) { /* ignore */ } }
  const h = (location.hash || "").slice(1);
  if (VIEWS.includes(h)) view = h;
  window.addEventListener("hashchange", () => { const v = location.hash.slice(1); if (VIEWS.includes(v) && v !== view) switchView(v); });
  const got = drainCaptureInbox();
  const booked = drainBookingInbox();
  render();
  if (booked) toast(booked + (booked === 1 ? " agendamento novo" : " agendamentos novos") + " para confirmar.");
  if (got) toast(got + (got === 1 ? " novo lead chegou" : " novos leads chegaram") + " pelas campanhas.");
  // Modo local: a página de captura aberta em outra aba grava no mesmo navegador.
  window.addEventListener("storage", e => { if (e.key === "m14_capture_inbox" && e.newValue) { const k = drainCaptureInbox(); if (k) { render(); toast(k + (k === 1 ? " novo lead" : " novos leads") + " no funil."); } } });
  window.addEventListener("storage", e => { if (e.key === "m14_booking_inbox" && e.newValue) { const k = drainBookingInbox(); if (k) { render(); toast(k + (k === 1 ? " agendamento novo" : " agendamentos novos") + " para confirmar."); } } });
  sync.restore();
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
  window.M14 = { state, render, ctx, sync }; // apoio a testes e depuração
}
init();
