// M14 CRM — Agentes por regras (fase 2 do prompt mestre): Assistente Pessoal, SDR, Qualificador, Agendador e Pós-venda.
// Leem os dados do próprio CRM (estado local ou sincronizado do Supabase, já filtrado pela RLS da empresa). Sem API paga:
// tudo é consulta, cálculo e modelo de mensagem. Nada vai para o cliente sem o clique do usuário.
// Fila de aprovação (localStorage m14_agent_queue_<nicho>): ação proposta → aprovar / ajustar / rejeitar. Ajustar o texto
// cria nova versão e invalida a aprovação anterior. Executar confere o estado atual e usa chave de dedupe (não repete efeito).
// Auditoria (localStorage m14_agent_audit_<nicho>, últimos 300): agente, usuário, evento, conta, status, referência.
import { state, niche, nicheAccounts, accountById, openTasks, nextTask, ensureTask, accountValue, stageProb, todayIso, nowIso, uid, sync, onlyDigits } from "./store.js";
import { $, $$, esc, toast, ic, fmtDate, daysFromToday, money, openExternal } from "./ui.js";
import { customerStage, isOpenDeal, lastPurchase, carteiraCfg, stalledDeals } from "./carteira.js";
import { reorderDue, routePlan, bairroOf } from "./route.js";
import { allOrders } from "./os.js";
import { contactBarHtml, bindContactBar, waHref, emailHref, validEmail } from "./contato.js";

const TAB_KEY = "m14_agent_tab";
export const AGENTS = [["assistente", "Assistente Pessoal"], ["sdr", "SDR"], ["qualificador", "Qualificador"], ["agendador", "Agendador"], ["posvenda", "Pós-venda"], ["fila", "Fila de aprovação"]];
const qKey = n => "m14_agent_queue_" + n.id, aKey = n => "m14_agent_audit_" + n.id;
const rd = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? d; } catch (e) { return d; } };
const wr = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } };
const who = () => (sync.user && sync.user.email) || (state.profile && state.profile.name) || "usuário local";
const norm = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// ---------------------------------------------------------------- auditoria e fila
export function audit(n, agent, event, accId, status, ref) {
  const list = rd(aKey(n), []); list.unshift({ at: nowIso(), agent, user: who(), org: sync.orgId || "local", niche: n.id, event, account_id: accId || "", status, ref: ref || "" });
  wr(aKey(n), list.slice(0, 300));
}
export function auditLog(n) { return rd(aKey(n), []); }
export function queue(n) { return rd(qKey(n), []); }
function saveQueue(n, q) { wr(qKey(n), q); }
/** Propõe uma ação. Mesma chave ainda aberta (pendente/aprovada) ou já executada não entra de novo. */
export function propose(n, item) {
  const q = queue(n);
  if (q.some(x => x.dedupe_key === item.dedupe_key && ["pendente", "aprovada", "executada"].includes(x.status))) return null;
  const it = Object.assign({ id: uid(), status: "pendente", version: 1, created_at: nowIso() }, item);
  q.unshift(it); saveQueue(n, q.slice(0, 200)); audit(n, it.agent, "proposta: " + it.action, it.account_id, "pendente", it.id);
  return it;
}
export function editItem(n, id, content) {
  const q = queue(n); const it = q.find(x => x.id === id); if (!it || it.status === "executada" || it.content === content) return it || null;
  it.content = content; it.version += 1; it.status = "pendente"; it.approved_version = null;   // nova versão invalida a aprovação
  saveQueue(n, q); audit(n, it.agent, "ajustada (v" + it.version + ")", it.account_id, "pendente", it.id); return it;
}
export function approve(n, id, by) {
  const q = queue(n); const it = q.find(x => x.id === id); if (!it || it.status !== "pendente") return null;
  it.status = "aprovada"; it.approved_version = it.version; it.approved_by = by || who(); it.approved_at = nowIso();
  saveQueue(n, q); audit(n, it.agent, "aprovada (v" + it.version + ")" + (by ? " · " + by : ""), it.account_id, "aprovada", it.id); return it;
}
export function reject(n, id) {
  const q = queue(n); const it = q.find(x => x.id === id); if (!it || it.status === "executada") return null;
  it.status = "rejeitada"; saveQueue(n, q); audit(n, it.agent, "rejeitada", it.account_id, "rejeitada", it.id); return it;
}
/** Executa uma ação aprovada. Confere versão aprovada e estado atual da conta. Mensagem abre o WhatsApp/e-mail (o usuário envia). */
export function execute(n, id, ctx) {
  const q = queue(n); const it = q.find(x => x.id === id);
  if (!it) return { ok: false, error: "Item não encontrado." };
  if (it.status === "executada") return { ok: false, error: "Já executado." };
  if (it.status !== "aprovada" || it.approved_version !== it.version) return { ok: false, error: "Aprove a versão atual antes de executar." };
  const a = accountById(it.account_id);
  if (!a) { it.status = "falhou"; it.error = "conta não existe mais"; saveQueue(n, q); audit(n, it.agent, "falhou", it.account_id, "falhou", it.id); return { ok: false, error: "A conta não existe mais." }; }
  if (a.stage === 0 && it.action !== "tarefa") { it.status = "falhou"; it.error = "conta marcada como perdida"; saveQueue(n, q); audit(n, it.agent, "falhou: perdida", a.id, "falhou", it.id); return { ok: false, error: "A conta está como perdida; reabra antes." }; }
  try {
    if (it.action === "tarefa") {
      const d = Math.max(0, daysFromToday(it.due) || 0);
      const t = ensureTask(a.id, it.title, d, it.channel || "");   // ensureTask não duplica pelo título
      it.ref = t && t.id;
    } else if (it.action === "whatsapp") {
      if (!onlyDigits(a.phone)) throw new Error("conta sem WhatsApp");
      if (ctx && ctx.contact) ctx.contact(a, "whatsapp", it.content); else openExternal(waHref(a.phone, it.content));
    } else if (it.action === "email") {
      if (!validEmail(a.email)) throw new Error("conta sem e-mail válido");
      if (ctx && ctx.contact) ctx.contact(a, "email", it.content, it.subject || ""); else openExternal(emailHref(a.email, it.subject, it.content));
    }
    it.status = "executada"; it.executed_at = nowIso(); saveQueue(n, q); audit(n, it.agent, "executada: " + it.action, a.id, "executada", it.id);
    return { ok: true, item: it };
  } catch (e) {
    it.status = "falhou"; it.error = e.message; saveQueue(n, q); audit(n, it.agent, "falhou: " + e.message, a.id, "falhou", it.id);
    return { ok: false, error: "Falhou: " + e.message + ". O rascunho foi mantido; corrija e aprove de novo.", retry: true };
  }
}
export function retry(n, id) { const q = queue(n); const it = q.find(x => x.id === id); if (!it || it.status !== "falhou") return null; it.status = "pendente"; it.approved_version = null; it.error = ""; saveQueue(n, q); audit(n, it.agent, "reprocessar", it.account_id, "pendente", it.id); return it; }

// ---------------------------------------------------------------- Assistente Pessoal (lê o CRM)
function firstName(s) { return String(s || "").trim().split(/\s+/)[0] || ""; }
function fill(t, a, n) { return String(t || "").replace(/\{contato\}/g, firstName(a.contact_name) || a.name).replace(/\{empresa\}/g, a.name).replace(/\{vendedor\}/g, firstName((state.profile || {}).name) || "").replace(/\{empresa_vendedor\}/g, (state.profile || {}).company || "").replace(/\{[a-z_]+\}/g, ""); }
function tpl(n, ...ids) { const L = n.waTemplates || []; for (const id of ids.concat(["wa-followup"])) { const t = L.find(x => x.id === id); if (t) return t.text; } return (L[0] || { text: "" }).text; }
export function isConfirmedCustomer(a, n) { return a.stage >= customerStage(n) && (Number((a.custom || {}).pedidos) > 0 || !!a.won_at || ((a.custom || {}).assinatura || {}).status === "ativa"); }

/** Itens do dia, cada um com conta, motivo, próxima ação e prazo. */
export function dailyAgenda(n) {
  n = n || niche(); const t = todayIso(); const items = []; const seen = new Set();
  const add = (kind, a, motivo, acao, prazo, prio) => { if (!a) return; const k = kind + ":" + a.id; if (seen.has(k)) return; seen.add(k); items.push({ kind, account_id: a.id, name: a.name, motivo, acao, prazo, prio, owner: firstName((state.profile || {}).name) || "você" }); };
  // visitas de hoje: tarefas de visita para hoje, roteiro do dia (rota) e OS agendadas
  openTasks(n.id).filter(x => x.due_date === t && /visita/i.test((x.channel || "") + " " + x.title)).forEach(x => add("visita", accountById(x.account_id), x.title, "Fazer a visita e registrar o resultado", t, 1));
  if (n.route && routePlan(n).date === t) routePlan(n).ids.forEach(id => add("visita", accountById(id), "No roteiro de hoje" + (bairroOf(accountById(id) || {}, n) ? " (" + bairroOf(accountById(id), n) + ")" : ""), "Visitar e registrar visita, degustação ou pedido", t, 1));
  if (n.workOrders) allOrders(n).filter(o => o.agendada_para === t && !["concluida", "cancelada"].includes(o.status)).forEach(o => add("visita", o._acc, `OS ${o.num}: ${o.servico || "serviço"} (${o.periodo || "a combinar"})`, "Executar a OS e concluir com checklist", t, 1));
  // follow-ups vencidos e de hoje
  openTasks(n.id).filter(x => x.due_date && x.due_date < t).forEach(x => add("followup", accountById(x.account_id), `${x.title} (venceu ${fmtDate(x.due_date)})`, x.channel ? "Fazer contato por " + x.channel : "Retomar contato", t, 1));
  openTasks(n.id).filter(x => x.due_date === t && !/visita/i.test((x.channel || "") + " " + x.title)).forEach(x => add("hoje", accountById(x.account_id), x.title, x.channel ? "Contato por " + x.channel : "Fazer hoje", t, 2));
  // recompra
  const rec = n.route ? reorderDue(n) : nicheAccounts(n.id).filter(a => { const lp = lastPurchase(a); const d = lp ? -daysFromToday(lp) : null; return a.stage >= customerStage(n) && d !== null && d >= (carteiraCfg(n).recompraDias || 30); });
  rec.forEach(a => add("recompra", a, "Último pedido em " + fmtDate(lastPurchase(a)), "Oferecer recompra (WhatsApp ou visita)", t, 2));
  // oportunidades sem próxima ação e paradas
  nicheAccounts(n.id).filter(a => isOpenDeal(a, n) && !nextTask(a.id)).forEach(a => add("semacao", a, "Oportunidade em aberto sem próxima ação", "Definir o próximo passo e a data", todayIso(1), 2));
  stalledDeals(n, carteiraCfg(n)).forEach(a => add("parado", a, "Sem interação há " + carteiraCfg(n).paradoDias + "+ dias", "Retomar ou encerrar com motivo", todayIso(2), 3));
  return items.sort((x, y) => x.prio - y.prio || x.name.localeCompare(y.name));
}
const KIND_LABEL = { visita: "Visita de hoje", followup: "Follow-up vencido", hoje: "Para hoje", recompra: "Recompra", semacao: "Sem próxima ação", parado: "Negócio parado" };
export function managerSummary(n, items) {
  n = n || niche(); items = items || dailyAgenda(n);
  const c = k => items.filter(i => i.kind === k).length;
  const open = nicheAccounts(n.id).filter(a => isOpenDeal(a, n));
  const fc = open.reduce((s, a) => s + accountValue(a) * stageProb(a, n) / 100, 0);
  const head = `Resumo do dia · ${n.name} · ${fmtDate(todayIso())}\nResponsável: ${(state.profile || {}).name || "—"}`;
  const nums = `Visitas hoje: ${c("visita")} | Follow-ups vencidos: ${c("followup")} | Recompra: ${c("recompra")} | Sem próxima ação: ${c("semacao")} | Parados: ${c("parado")}\nOportunidades em aberto: ${open.length}${fc ? " | Previsão ponderada: " + money(fc) : ""}`;
  const lines = items.slice(0, 25).map(i => `- [${KIND_LABEL[i.kind]}] ${i.name}: ${i.motivo}. Próxima ação: ${i.acao}. Prazo: ${fmtDate(i.prazo)}.`);
  return [head, nums, "", "Prioridades:", ...lines, items.length > 25 ? `(+${items.length - 25} itens no CRM)` : "", "", "Fonte: CRM M14 (dados do sistema; nada estimado além da previsão ponderada pelas probabilidades das fases)."].filter(x => x !== "").join("\n").replace("\nPrioridades:", "\n\nPrioridades:");
}

// ---------------------------------------------------------------- SDR, Qualificador, Agendador, Pós-venda (regras)
export function duplicateOf(a, n) {
  const c = String(a.cnpj || "").replace(/\D/g, ""), p = onlyDigits(a.phone).slice(-9);
  const older = b => String(b.created_at || "") < String(a.created_at || "") || (String(b.created_at || "") === String(a.created_at || "") && b.id < a.id);   // o mais antigo fica; o mais novo é o duplicado
  return nicheAccounts(n.id).find(b => b.id !== a.id && older(b) && ((c && c.length >= 14 && String(b.cnpj || "").replace(/\D/g, "") === c) || (p.length >= 8 && onlyDigits(b.phone).slice(-9) === p))) || null;
}
export function sdrList(n) {
  n = n || niche();
  return nicheAccounts(n.id).filter(a => a.stage === 1).map(a => {
    const why = []; let s = 0; const c = a.custom || {};
    if (c.cnpj_ok || (a.cnpj && a.legal_name)) { s += 2; why.push("CNPJ conferido"); }
    if (onlyDigits(a.phone)) { s += 2; why.push("tem telefone"); }
    if (n.segments && n.segments.some(x => norm(x) === norm(a.segment))) { s += 1; why.push("segmento do perfil"); }
    if (n.route && bairroOf(a, n)) { s += 1; why.push("bairro da rota"); }
    if (a.source) why.push("fonte: " + a.source);
    const dup = duplicateOf(a, n);
    return { a, score: s, why, dup, canal: onlyDigits(a.phone) ? "WhatsApp" : validEmail(a.email) ? "E-mail" : "Visita", msg: fill(tpl(n, "wa-abertura"), a, n), at: a.created_at };
  }).sort((x, y) => y.score - x.score || String(y.at).localeCompare(String(x.at)));
}
export function qualify(a, n) {
  const c = a.custom || {}; const acts = state.activities.filter(x => x.account_id === a.id);
  const ev = { fit: null, necessidade: null, decisor: null, timing: null };
  ev.fit = (c.cnpj_ok || a.legal_name || (n.segments || []).some(x => norm(x) === norm(a.segment))) ? "ok" : null;
  ev.necessidade = (c.dor || a.notes || acts.some(x => x.kind === "meeting")) ? "ok" : null;
  ev.decisor = a.contact_name && a.contact_role ? "ok" : a.contact_name ? "parcial" : null;
  const last = acts.filter(x => x.kind !== "task").map(x => x.created_at).sort().pop() || a.last_touch_at;
  ev.timing = nextTask(a.id) && last && -daysFromToday(String(last).slice(0, 10)) <= 14 ? "ok" : null;
  const pts = Object.values(ev).reduce((s, v) => s + (v === "ok" ? 1 : v === "parcial" ? 0.5 : 0), 0);
  const nota = Math.max(1, Math.min(5, Math.round(1 + pts)));
  const pend = Object.entries(ev).filter(([, v]) => v !== "ok").map(([k]) => ({ fit: "perfil/CNPJ", necessidade: "necessidade declarada", decisor: "decisor e cargo", timing: "próximo passo com data" }[k]));
  const next = nota >= 4 && a.stage < customerStage(n) - 1 ? a.stage + 1 : a.stage;
  return { nota, ev, pendentes: pend, etapaSugerida: next, condicao: pend.length ? "Para avançar: " + pend.join(", ") + "." : "Pronto para avançar com o próximo passo combinado.", perguntas: (n.discovery || []).slice(0, 3) };
}
/** Próximo dia útil com menos compromissos (até 14 dias), para não encavalar a agenda. */
export function suggestSlot(n, from, maxPerDay) {
  const cap = maxPerDay || 8; const busy = {}; openTasks(n.id).forEach(x => { if (x.due_date) busy[x.due_date] = (busy[x.due_date] || 0) + 1; });
  for (let i = from || 1; i <= 14; i++) { const d = todayIso(i); const wd = new Date(d + "T12:00:00").getDay(); if (wd === 0 || wd === 6) continue; if ((busy[d] || 0) < cap) return { date: d, ocupacao: busy[d] || 0 }; }
  return { date: todayIso(from || 1), ocupacao: busy[todayIso(from || 1)] || 0 };
}
export function posVenda(n) {
  n = n || niche(); const out = [];
  const rec = n.route ? reorderDue(n) : [];
  rec.forEach(a => out.push({ a, motivo: "Recompra: último pedido em " + fmtDate(lastPurchase(a)), msg: fill(tpl(n, "wa-recompra", "wa-reativar"), a, n), task: "Recompra" }));
  if (n.workOrders) allOrders(n).filter(o => o.status === "concluida" && o.concluida_em && -daysFromToday(String(o.concluida_em).slice(0, 10)) >= 2 && !state.activities.some(x => x.account_id === o._acc.id && x.title === `Pós-serviço OS ${o.num}`)).forEach(o => out.push({ a: o._acc, motivo: `OS ${o.num} concluída em ${fmtDate(String(o.concluida_em).slice(0, 10))}`, msg: fill(tpl(n, "wa-pos", "wa-pos-visita"), o._acc, n), task: `Pós-serviço OS ${o.num}` }));
  nicheAccounts(n.id).filter(a => isConfirmedCustomer(a, n) && !rec.includes(a)).forEach(a => { const lp = lastPurchase(a); const d = lp ? -daysFromToday(lp) : null; const lim = carteiraCfg(n).inativoDias || 90; if (d !== null && d >= lim * 0.8 && d < lim * 2) out.push({ a, motivo: `Risco de inatividade: ${d} dias sem compra`, msg: fill(tpl(n, "wa-reativar"), a, n), task: "Reativar cliente" }); });
  return out;
}

// ---------------------------------------------------------------- rotina automática
// Roda sozinha ao abrir o app e a cada 30 minutos (com o app aberto), por nicho:
//  - Assistente: cria tarefas INTERNAS (definir próximo passo; retomar negócio parado). Tarefa interna não fala com cliente,
//    então pode ser executada sozinha (opção "Criar tarefas internas sozinho", ligada por padrão; auditada como rotina automática).
//  - SDR e Pós-venda: deixam RASCUNHOS de mensagem na fila. Mensagem nunca sai sozinha: só abre o WhatsApp/e-mail
//    depois que você aprova e clica.
// Sem repetir: cada proposta tem chave de dedupe; o que já está na fila ou já foi feito não volta.
const CFG_KEY = "m14_agent_cfg", RUN_KEY = n => "m14_agent_auto_" + n.id;
export const AUTO_EVERY_MIN = 30;
export function agentCfg() { return Object.assign({ auto: true, autoTasks: true, sdrMax: 5, posMax: 10 }, rd(CFG_KEY, {})); }
export function setAgentCfg(patch) { wr(CFG_KEY, Object.assign(agentCfg(), patch)); }
export function lastRoutine(n) { return rd(RUN_KEY(n), null); }
export function runRoutine(n, opts) {
  n = n || niche(); const c = agentCfg(); const o = opts || {}; const res = { tasks: 0, drafts: 0, at: nowIso(), by: o.manual ? "manual" : "automática" };
  const BOT = "rotina automática";
  dailyAgenda(n).filter(i => i.kind === "semacao" || i.kind === "parado").forEach(i => {
    const a = accountById(i.account_id); if (!a) return;
    const title = i.kind === "semacao" ? "Definir próximo passo" : "Retomar ou encerrar negócio parado";
    const key = i.kind === "semacao" ? "assist:semacao:" + a.id + ":" + todayIso() : "assist:parado:" + a.id + ":" + String(a.last_touch_at || a.updated_at || "").slice(0, 10);
    const it = propose(n, { agent: "assistente", action: "tarefa", account_id: a.id, title, due: todayIso(), channel: "", evidence: i.motivo, dedupe_key: key, auto: true });
    if (it && c.autoTasks && approve(n, it.id, BOT) && execute(n, it.id).ok) res.tasks++;
  });
  sdrList(n).filter(x => !x.dup && x.canal !== "Visita").slice(0, c.sdrMax).forEach(x => {
    if (propose(n, { agent: "sdr", action: x.canal === "E-mail" ? "email" : "whatsapp", account_id: x.a.id, content: x.msg, subject: "Apresentação " + ((state.profile || {}).company || ""), evidence: x.why.join(", ") || "prospect novo", dedupe_key: "sdr:" + x.a.id, auto: true })) res.drafts++;
  });
  posVenda(n).filter(x => onlyDigits(x.a.phone)).slice(0, c.posMax).forEach(x => {
    if (propose(n, { agent: "posvenda", action: "whatsapp", account_id: x.a.id, content: x.msg, evidence: x.motivo, dedupe_key: "pos:" + x.a.id + ":" + x.task + ":" + (lastPurchase(x.a) || ""), auto: true })) res.drafts++;
  });
  wr(RUN_KEY(n), res);
  audit(n, "rotina", `rotina ${res.by}: ${res.tasks} tarefas internas, ${res.drafts} rascunhos`, "", "executada");
  updateAgentBadge();
  return res;
}
export function pendingCount(n) { return queue(n || niche()).filter(x => x.status === "pendente" || x.status === "aprovada").length; }
export function updateAgentBadge() {
  const b = document.getElementById("badgeAgentes"); if (!b) return;
  const k = pendingCount(); b.textContent = k; b.classList.toggle("hidden", !k); b.title = k ? k + " aguardando aprovação" : "";
}
let agTimer = null;
/** Liga a rotina: na abertura (se não rodou nos últimos 30 min para o nicho) e a cada 30 min. onDone(res) avisa a tela. */
export function startAgents(onDone) {
  const tick = force => {
    if (!agentCfg().auto) { updateAgentBadge(); return null; }
    const n = niche(); const last = lastRoutine(n);
    if (!force && last && Date.now() - new Date(last.at).getTime() < AUTO_EVERY_MIN * 60000) { updateAgentBadge(); return null; }
    const r = runRoutine(n); if (onDone) onDone(r); return r;
  };
  clearInterval(agTimer); agTimer = setInterval(() => tick(true), AUTO_EVERY_MIN * 60000);
  setTimeout(() => tick(false), 600);
  return tick;
}

// ---------------------------------------------------------------- tela
export function renderAgentes(el, ctx) {
  const n = niche();
  let tab = "assistente"; try { const s = sessionStorage.getItem(TAB_KEY); if (AGENTS.some(x => x[0] === s)) tab = s; } catch (e) { /* ignore */ }
  const q = queue(n); const pend = q.filter(x => x.status === "pendente").length;
  const tabs = `<div class="tabsbar" role="tablist" aria-label="Agentes">${AGENTS.map(([k, l]) => `<button role="tab" aria-selected="${tab === k}" data-agtab="${k}">${l}${k === "fila" && pend ? `<span class="n">${pend}</span>` : ""}</button>`).join("")}</div>`;
  const cfg = agentCfg(); const lr = lastRoutine(n);
  const status = `<div class="ag-auto panel" id="agAuto"><div class="ag-auto-l"><span class="ag-dot ${cfg.auto ? "on" : ""}" aria-hidden="true"></span><div><b>Rotina automática ${cfg.auto ? "ligada" : "desligada"}</b>
      <div class="small muted" id="agLast">${lr ? `Última: ${esc(fmtDate(lr.at.slice(0, 10)))} às ${esc(new Date(lr.at).toTimeString().slice(0, 5))} · ${lr.tasks} ${lr.tasks === 1 ? "tarefa interna" : "tarefas internas"} · ${lr.drafts} ${lr.drafts === 1 ? "rascunho" : "rascunhos"}.` : "Ainda não rodou neste nicho."} Roda ao abrir o app e a cada ${AUTO_EVERY_MIN} min.</div></div></div>
    <div class="ag-auto-r"><label class="row small"><input type="checkbox" id="agCfgAuto" ${cfg.auto ? "checked" : ""}> Ligada</label><label class="row small" title="Tarefas internas não falam com o cliente"><input type="checkbox" id="agCfgTasks" ${cfg.autoTasks ? "checked" : ""}> Criar tarefas internas sozinho</label><button class="btn sm" id="agRunNow">${ic("refresh")}Rodar agora</button></div></div>
    <div class="hint ag-mode">Regras e modelos do CRM, sem IA paga. Dados: ${sync.user ? "banco da empresa (filtrado pela RLS)" : "este aparelho"}. Mensagens para clientes ficam como rascunho na fila e só abrem o WhatsApp ou o e-mail depois do seu clique.</div>`;
  let body = "";
  const ctxA = Object.assign({ accountById }, ctx);
  if (tab === "assistente") {
    const items = dailyAgenda(n); const c = k => items.filter(i => i.kind === k).length;
    body = `<div class="metrics">
      <div class="metric"><div class="l">Visitas de hoje</div><div class="v" id="agVis">${c("visita")}</div></div>
      <div class="metric"><div class="l">Follow-ups vencidos</div><div class="v ${c("followup") ? "bad-t" : ""}" id="agFu">${c("followup")}</div></div>
      <div class="metric"><div class="l">Recompra</div><div class="v" id="agRec">${c("recompra")}</div></div>
      <div class="metric"><div class="l">Sem próxima ação</div><div class="v" id="agSem">${c("semacao")}</div><div class="s">${c("parado")} parados</div></div></div>
      <div class="row" style="gap:8px;margin-bottom:10px"><button class="btn pri" id="agCopy">${ic("copy")}Copiar resumo para o gerente</button><button class="btn" id="agPlan">${ic("calendar")}Propor agenda de hoje</button></div>
      <section class="panel"><div class="panel-b flush">${items.length ? items.map(i => { const a = accountById(i.account_id); return `<div class="li ag-item" data-kind="${i.kind}"><span class="tag ${i.kind === "followup" ? "bad" : i.kind === "visita" ? "info" : i.kind === "recompra" ? "ok" : "warn"}">${KIND_LABEL[i.kind]}</span>
        <div class="grow" style="min-width:0"><a href="#" class="t" data-open="${esc(i.account_id)}">${esc(i.name)}</a><div class="s"><span>${esc(i.motivo)}</span><span><b>Próxima ação:</b> ${esc(i.acao)}</span><span>prazo ${esc(fmtDate(i.prazo))}</span></div></div>${a ? contactBarHtml(a) : ""}</div>`; }).join("") : `<div class="empty">Nada pendente hoje. Bom trabalho.</div>`}</div></section>
      <details class="panel" style="margin-top:12px"><summary class="panel-h"><h3>Prévia do resumo</h3></summary><div class="panel-b"><pre class="pre" id="agSummary">${esc(managerSummary(n, items))}</pre></div></details>`;
  } else if (tab === "sdr") {
    const list = sdrList(n);
    body = `<section class="panel"><div class="panel-h"><h3>Prospects priorizados</h3><span class="meta">${list.length}</span></div><div class="panel-b flush">${list.length ? list.slice(0, 60).map(x => `<div class="li"><span class="num ag-score" title="pontos de prioridade">${x.score}</span><div class="grow" style="min-width:0"><a href="#" class="t" data-open="${esc(x.a.id)}">${esc(x.a.name)}</a>
      <div class="s">${x.dup ? `<span class="bad-t">possível duplicado de ${esc(x.dup.name)}</span>` : ""}<span>${esc(x.why.join(", ") || "sem evidência ainda")}</span><span>canal: ${esc(x.canal)}</span>${x.at ? `<span>cadastro ${esc(fmtDate(String(x.at).slice(0, 10)))}</span>` : ""}<span class="muted">prospect (não é cliente)</span></div></div>
      ${contactBarHtml(x.a, { noMap: true })}${x.dup ? "" : `<button class="btn sm" data-prop="sdr" data-acc="${esc(x.a.id)}">Propor abordagem</button>`}</div>`).join("") : `<div class="empty">Nenhum prospect na primeira fase.</div>`}</div></section>`;
  } else if (tab === "qualificador") {
    const list = nicheAccounts(n.id).filter(a => isOpenDeal(a, n) && a.stage >= 2).map(a => ({ a, r: qualify(a, n) })).sort((x, y) => y.r.nota - x.r.nota);
    body = `<section class="panel"><div class="panel-b flush">${list.length ? list.map(({ a, r }) => `<div class="li ag-q"><span class="ag-nota n${r.nota}" title="nota de 1 a 5">${r.nota}</span><div class="grow" style="min-width:0"><a href="#" class="t" data-open="${esc(a.id)}">${esc(a.name)}</a>
      <div class="s"><span>fase ${esc(n.stages[a.stage - 1].name)}</span>${r.etapaSugerida !== a.stage ? `<span class="ok-t">sugere avançar para ${esc(n.stages[r.etapaSugerida - 1].name)}</span>` : ""}<span>${esc(r.condicao)}</span></div>
      ${r.pendentes.length ? `<div class="s"><span>Pergunte: ${esc(r.perguntas.join(" | "))}</span></div>` : ""}</div></div>`).join("") : `<div class="empty">Nenhuma oportunidade em negociação.</div>`}</div>
      <div class="hint" style="padding:10px 16px">Nota = 1 + fit + necessidade + decisor + timing (cada um vale 1; decisor sem cargo vale 0,5). O que falta aparece como pendente. Mudar de fase continua sendo decisão sua, no Pipeline.</div></section>`;
  } else if (tab === "agendador") {
    const need = dailyAgenda(n).filter(i => ["semacao", "parado", "followup"].includes(i.kind));
    const slot = suggestSlot(n, 1);
    body = `<div class="hint" style="margin-bottom:8px">Próximo dia útil com folga: <b>${esc(fmtDate(slot.date))}</b> (${slot.ocupacao} compromissos). Considera tarefas abertas para não encavalar a agenda; tempo de deslocamento ainda não é medido.</div>
      <section class="panel"><div class="panel-b flush">${need.length ? need.map(i => `<div class="li"><div class="grow" style="min-width:0"><a href="#" class="t" data-open="${esc(i.account_id)}">${esc(i.name)}</a><div class="s"><span>${esc(KIND_LABEL[i.kind])}</span><span>${esc(i.motivo)}</span><span>proposta: ${esc(fmtDate(slot.date))}</span></div></div><button class="btn sm" data-prop="agendador" data-acc="${esc(i.account_id)}" data-date="${slot.date}">Propor compromisso</button></div>`).join("") : `<div class="empty">Nada para agendar agora.</div>`}</div></section>`;
  } else if (tab === "posvenda") {
    const list = posVenda(n);
    body = `<section class="panel"><div class="panel-b flush">${list.length ? list.map((x, i) => `<div class="li"><div class="grow" style="min-width:0"><a href="#" class="t" data-open="${esc(x.a.id)}">${esc(x.a.name)}</a><div class="s"><span>${esc(x.motivo)}</span>${isConfirmedCustomer(x.a, n) ? `<span class="ok-t">cliente confirmado</span>` : ""}</div></div>${contactBarHtml(x.a, { noMap: true })}<button class="btn sm" data-prop="posvenda" data-pv="${i}">Propor acompanhamento</button></div>`).join("") : `<div class="empty">Sem retornos pendentes.</div>`}</div></section>`;
  } else {
    const lab = { pendente: ["Aguardando aprovação", "warn"], aprovada: ["Aprovada", "info"], executada: ["Executada", "ok"], rejeitada: ["Rejeitada", ""], falhou: ["Falhou", "bad"] };
    body = `<section class="panel"><div class="panel-b flush">${q.length ? q.map(it => { const a = accountById(it.account_id); return `<div class="li ag-qi" data-qi="${it.id}"><div class="grow" style="min-width:0">
      <div class="t">${esc(AGENTS.find(x => x[0] === it.agent)[1])} · ${esc({ tarefa: "Criar tarefa", whatsapp: "Mensagem no WhatsApp", email: "E-mail" }[it.action])} · ${esc(a ? a.name : "conta removida")}</div>
      <div class="s"><span class="tag ${lab[it.status][1]}">${lab[it.status][0]}</span><span>v${it.version}</span>${it.auto ? `<span class="tag">automático</span>` : ""}${it.due ? `<span>prazo ${esc(fmtDate(it.due))}</span>` : ""}<span>${esc(it.evidence || "")}</span>${it.error ? `<span class="bad-t">${esc(it.error)}</span>` : ""}</div>
      ${it.action === "tarefa" ? `<div class="pre sm">${esc(it.title)}</div>` : `<textarea class="input sm" data-qtext="${it.id}" rows="3" ${it.status === "executada" ? "disabled" : ""}>${esc(it.content || "")}</textarea>`}</div>
      <div class="ag-acts">${it.status === "pendente" ? `<button class="btn sm pri" data-qok="${it.id}">Aprovar</button>` : ""}${it.status === "aprovada" ? `<button class="btn sm pri" data-qrun="${it.id}">${it.action === "tarefa" ? "Criar tarefa" : it.action === "email" ? "Abrir e-mail" : "Abrir WhatsApp"}</button>` : ""}${it.status === "falhou" ? `<button class="btn sm" data-qretry="${it.id}">Reprocessar</button>` : ""}${["pendente", "aprovada", "falhou"].includes(it.status) ? `<button class="btn sm ghost" data-qno="${it.id}">Rejeitar</button>` : ""}</div></div>`; }).join("") : `<div class="empty">Fila vazia. As propostas dos agentes aparecem aqui.</div>`}</div></section>
      <details class="panel" style="margin-top:12px"><summary class="panel-h"><h3>Auditoria</h3><span class="meta">${auditLog(n).length}</span></summary><div class="panel-b flush">${auditLog(n).slice(0, 50).map(l => `<div class="li"><div class="grow"><div class="s"><span>${esc(fmtDate(l.at.slice(0, 10)))} ${esc(l.at.slice(11, 16))}</span><span>${esc(l.agent)}</span><span>${esc(l.event)}</span><span>${esc(l.user)}</span><span>${esc(l.status)}</span></div></div></div>`).join("") || `<div class="empty">Sem registros.</div>`}</div></details>`;
  }
  el.innerHTML = `<div class="page-head"><div><h1>Agentes</h1><p>Seu time de apoio por regras: o que fazer hoje, quem abordar, quem qualificar, quando agendar e quem acompanhar.</p></div></div>${tabs}${status}${body}`;
  $("#agCfgAuto", el).onchange = e => { setAgentCfg({ auto: e.target.checked }); toast(e.target.checked ? "Rotina automática ligada." : "Rotina automática desligada."); ctx.render(); };
  $("#agCfgTasks", el).onchange = e => { setAgentCfg({ autoTasks: e.target.checked }); ctx.render(); };
  $("#agRunNow", el).onclick = () => { const r = runRoutine(n, { manual: true }); toast(r.tasks + r.drafts ? `Rotina: ${r.tasks} ${r.tasks === 1 ? "tarefa interna criada" : "tarefas internas criadas"}, ${r.drafts} ${r.drafts === 1 ? "rascunho" : "rascunhos"} na fila.` : "Rotina rodou: nada novo (sem repetir o que já existe)."); ctx.render(); };
  $$("[data-agtab]", el).forEach(b => b.onclick = () => { try { sessionStorage.setItem(TAB_KEY, b.dataset.agtab); } catch (e) { /* ignore */ } ctx.render(); });
  $$("[data-open]", el).forEach(b => b.onclick = e => { e.preventDefault(); ctx.openAccount(b.dataset.open); });
  bindContactBar(el, ctxA);
  const cp = $("#agCopy", el); if (cp) cp.onclick = async () => { const txt = managerSummary(n); audit(n, "assistente", "resumo copiado", "", "executada"); try { await navigator.clipboard.writeText(txt); toast("Resumo copiado. Cole no WhatsApp ou e-mail do gerente."); } catch (e) { toast("Não foi possível copiar; selecione o texto da prévia."); } };
  const pl = $("#agPlan", el); if (pl) pl.onclick = () => { let k = 0; dailyAgenda(n).filter(i => ["semacao", "followup"].includes(i.kind)).forEach(i => { if (propose(n, { agent: "assistente", action: "tarefa", account_id: i.account_id, title: i.kind === "semacao" ? "Definir próximo passo" : "Retomar follow-up", due: todayIso(), channel: "", evidence: i.motivo, dedupe_key: "assist:" + i.kind + ":" + i.account_id + ":" + todayIso() })) k++; }); toast(k ? `${k} ${k === 1 ? "tarefa proposta" : "tarefas propostas"} na fila de aprovação.` : "Nada novo para propor (sem repetir o que já está na fila)."); ctx.render(); };
  $$("[data-prop]", el).forEach(b => b.onclick = () => {
    const ag = b.dataset.prop; let it = null;
    if (ag === "sdr") { const a = accountById(b.dataset.acc); const x = sdrList(n).find(y => y.a.id === a.id); it = propose(n, { agent: "sdr", action: x.canal === "E-mail" ? "email" : "whatsapp", account_id: a.id, content: x.msg, subject: "Apresentação " + ((state.profile || {}).company || ""), evidence: x.why.join(", "), dedupe_key: "sdr:" + a.id }); }
    else if (ag === "agendador") { const a = accountById(b.dataset.acc); it = propose(n, { agent: "agendador", action: "tarefa", account_id: a.id, title: (n.route ? "Visita: " : "Contato: ") + a.name, due: b.dataset.date, channel: n.route ? "Visita" : "", evidence: "próximo dia útil com folga", dedupe_key: "agenda:" + a.id + ":" + b.dataset.date }); }
    else if (ag === "posvenda") { const x = posVenda(n)[Number(b.dataset.pv)]; it = propose(n, { agent: "posvenda", action: "whatsapp", account_id: x.a.id, content: x.msg, evidence: x.motivo, dedupe_key: "pos:" + x.a.id + ":" + x.task + ":" + (lastPurchase(x.a) || "") }); }
    toast(it ? "Proposta na fila de aprovação." : "Já existe uma proposta igual na fila."); ctx.render();
  });
  $$("[data-qtext]", el).forEach(t => t.onchange = () => { editItem(n, t.dataset.qtext, t.value); toast("Texto ajustado: nova versão precisa de aprovação."); ctx.render(); });
  $$("[data-qok]", el).forEach(b => b.onclick = () => { approve(n, b.dataset.qok); ctx.render(); });
  $$("[data-qno]", el).forEach(b => b.onclick = () => { reject(n, b.dataset.qno); ctx.render(); });
  $$("[data-qretry]", el).forEach(b => b.onclick = () => { retry(n, b.dataset.qretry); ctx.render(); });
  $$("[data-qrun]", el).forEach(b => b.onclick = () => { const r = execute(n, b.dataset.qrun, ctx); toast(r.ok ? "Feito." : r.error); ctx.render(); });
}
