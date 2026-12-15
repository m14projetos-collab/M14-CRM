// M14 CRM — Automações comerciais e avisos internos (sino).
// Regras (iguais às do banco, migração 09): follow-up vencido, negócio parado, sem próxima ação, recompra vencida.
// Com banco: o servidor gera os avisos (m14_run_automations, agendado por pg_cron em supabase/opcional/agendar_automacoes.sql)
// e o app só lê. Sem banco (modo local): o app avalia as mesmas regras ao abrir e a cada 5 minutos ENQUANTO está aberto.
// Nada é enviado para fora: WhatsApp só abre com clique do usuário.
import { state, sync, getNiche, todayIso, nowIso } from "./store.js";
import { esc, $, $$, fmtDate, fmtDateTime, toast, ic } from "./ui.js";

const CFG_KEY = "m14_auto_cfg", LOCAL_KEY = "m14_notif_local", RUNS_KEY = "m14_auto_runs";
export const TIMEZONES = ["America/Sao_Paulo", "America/Manaus", "America/Belem", "America/Fortaleza", "America/Recife", "America/Bahia", "America/Cuiaba", "America/Porto_Velho", "America/Rio_Branco", "America/Noronha"];
export const RULES = { followup: "Follow-up vencido", stalled: "Negócio parado", no_next: "Sem próxima ação", reorder: "Recompra vencida" };
const DEF = { enabled: true, timezone: "", followup: true, followup_grace_days: 0, stalled: true, stalled_days: 14, no_next: true, no_next_days: 2, reorder: true, reorder_days: 21 };
const rd = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
const wr = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* cheio */ } };
let remote = null; // avisos do servidor (quando logado)
let remoteRuns = null;

export function autoCfg() { return Object.assign({}, DEF, rd(CFG_KEY, {})); }
const custStage = nid => { const n = getNiche(nid); return n && n.route ? 5 : 6; };
/** Data de hoje (aaaa-mm-dd) no fuso escolhido. */
export function todayIn(tz) { try { return new Intl.DateTimeFormat("en-CA", { timeZone: tz || "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); } catch (e) { return todayIso(); } }
const dayOf = (iso, tz) => { if (!iso) return ""; const s = String(iso); if (s.length <= 10) return s; try { return new Intl.DateTimeFormat("en-CA", { timeZone: tz || "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(s)); } catch (e) { return s.slice(0, 10); } };
const diff = (a, b) => Math.round((new Date(a + "T12:00:00") - new Date(b + "T12:00:00")) / 864e5);
const fmtD = d => d ? d.split("-").reverse().join("/") : "";

/** Avalia as regras sobre os dados do aparelho. Devolve avisos com chave de dedupe (mesmo formato do banco). */
export function evaluate(cfg, now) {
  const c = Object.assign({}, DEF, cfg || {}); if (!c.enabled) return [];
  const tz = c.timezone || "America/Sao_Paulo"; const today = now || todayIn(tz);
  const out = [];
  const acts = state.activities;
  if (c.followup) acts.filter(t => t.kind === "task" && !t.done_at && t.due_date && diff(today, t.due_date) > c.followup_grace_days).forEach(t => {
    const a = state.accounts.find(x => x.id === t.account_id); if (!a) return;
    out.push({ key: "followup:" + t.id, rule: "followup", account_id: a.id, title: "Follow-up vencido: " + a.name, body: `${t.title} (era para ${fmtD(t.due_date)})` });
  });
  state.accounts.forEach(a => {
    const cs = custStage(a.niche);
    if (a.stage >= 1 && a.stage < cs) {
      const mine = acts.filter(x => x.account_id === a.id);
      const lastIso = [a.last_touch_at, a.created_at, ...mine.filter(x => x.kind !== "task").map(x => x.created_at)].filter(Boolean).sort().pop();
      const last = dayOf(lastIso, tz); if (!last) return;
      const idle = diff(today, last); const hasTask = mine.some(x => x.kind === "task" && !x.done_at);
      if (c.stalled && idle >= c.stalled_days) out.push({ key: `stalled:${a.id}:${last}`, rule: "stalled", account_id: a.id, title: "Negócio parado: " + a.name, body: `Sem interação desde ${fmtD(last)} (${idle} dias)` });
      if (c.no_next && !hasTask && idle >= c.no_next_days) out.push({ key: `no_next:${a.id}:${last}`, rule: "no_next", account_id: a.id, title: "Sem próxima ação: " + a.name, body: `Defina o próximo passo (último contato em ${fmtD(last)})` });
    } else if (a.stage >= cs && c.reorder) {
      const up = (a.custom || {}).ultimo_pedido;
      if (/^\d{4}-\d{2}-\d{2}$/.test(up || "") && diff(today, up) >= c.reorder_days) out.push({ key: `reorder:${a.id}:${up}`, rule: "reorder", account_id: a.id, title: "Recompra vencida: " + a.name, body: `Último pedido em ${fmtD(up)}` });
    }
  });
  return out;
}
/** Modo local: grava avisos novos (sem repetir chave) e registra a execução. Devolve quantos entraram. */
export function runLocal(source) {
  const cfg = autoCfg(); const list = rd(LOCAL_KEY, []); const seen = new Set(list.map(x => x.key));
  const fresh = evaluate(cfg).filter(x => !seen.has(x.key)).map(x => Object.assign(x, { created_at: nowIso(), read_at: null }));
  if (fresh.length) wr(LOCAL_KEY, [...fresh, ...list].slice(0, 300));
  const runs = rd(RUNS_KEY, []); runs.unshift({ ran_at: nowIso(), created: fresh.length, source: source || "app" }); wr(RUNS_KEY, runs.slice(0, 30));
  return fresh.length;
}
const online = () => !!(sync.user && sync.status !== "local");
export async function refreshRemote() {
  if (!online()) { remote = null; return; }
  try {
    remote = (await sync.table(cl => cl.from("m14_notifications").select("id,account_id,rule,dedupe_key,title,body,created_at,read_at").order("created_at", { ascending: false }).limit(100))).map(x => Object.assign(x, { key: x.dedupe_key }));
    remoteRuns = await sync.table(cl => cl.from("m14_automation_runs").select("ran_at,created,source").order("ran_at", { ascending: false }).limit(10));
  } catch (e) { remote = null; } // tabela ainda não existe no banco (migração 09 não aplicada): segue no modo local
}
export function notifications() { return remote || rd(LOCAL_KEY, []); }
export function runs() { return remoteRuns || rd(RUNS_KEY, []); }
export function unreadCount() { return notifications().filter(x => !x.read_at).length; }
async function markRead(keys) {
  const at = nowIso();
  if (remote) {
    const ids = remote.filter(x => keys.includes(x.key)).map(x => x.id);
    try { await sync.table(cl => cl.from("m14_notifications").update({ read_at: at }).in("id", ids)); remote.forEach(x => { if (keys.includes(x.key)) x.read_at = at; }); } catch (e) { toast("Não foi possível marcar no banco."); }
  } else { const l = rd(LOCAL_KEY, []); l.forEach(x => { if (keys.includes(x.key)) x.read_at = at; }); wr(LOCAL_KEY, l); }
}
export async function saveCfg(patch, nichesCustomerStage) {
  const c = Object.assign(autoCfg(), patch); wr(CFG_KEY, c);
  if (online() && sync.orgId) {
    try { await sync.table(cl => cl.from("m14_automation_settings").upsert({ org_id: sync.orgId, enabled: c.enabled, timezone: c.timezone || null, followup: c.followup, followup_grace_days: c.followup_grace_days, stalled: c.stalled, stalled_days: c.stalled_days, no_next: c.no_next, no_next_days: c.no_next_days, reorder: c.reorder, reorder_days: c.reorder_days, customer_stage: nichesCustomerStage || { bamba: 5 }, updated_at: nowIso() })); return { ok: true, server: true }; }
    catch (e) { return { ok: true, server: false, error: e.message || String(e) }; }
  }
  return { ok: true, server: false };
}
export async function runNow() {
  if (online()) { try { const k = await sync.rpc("m14_run_automations_now"); await refreshRemote(); return { n: k, server: true }; } catch (e) { return { n: runLocal("manual"), server: false, error: e.message || String(e) }; } }
  return { n: runLocal("manual"), server: false };
}

// ---------------------------------------------------------------- sino e painel
export function updateBell() {
  const b = $("#badgeBell"); if (!b) return; const k = unreadCount();
  b.textContent = k > 99 ? "99+" : String(k); b.classList.toggle("hidden", !k);
  const btn = $("#btnBell"); if (btn) btn.setAttribute("aria-label", k ? `Avisos: ${k} não lidos` : "Avisos");
}
let filt = "nao_lidos";
export function openBell(ctx) {
  let p = $("#notifPanel");
  if (p) { p.remove(); return; }
  p = document.createElement("aside"); p.id = "notifPanel"; p.className = "drawer notif"; p.setAttribute("role", "dialog"); p.setAttribute("aria-label", "Avisos");
  document.body.appendChild(p);
  const close = () => { p.remove(); document.removeEventListener("keydown", onKey); const b = $("#btnBell"); if (b) b.focus(); };
  const onKey = e => { if (e.key === "Escape" && !document.querySelector(".modal-bg")) close(); };
  document.addEventListener("keydown", onKey);
  const draw = () => {
    const all = notifications(); const list = all.filter(x => filt === "todos" || !x.read_at).slice(0, 80);
    p.innerHTML = `<div class="drawer-h"><div><div class="t">Avisos</div><div class="sub">${online() && remote ? "gerados pelo servidor" : "modo local: avaliados com o app aberto"}</div></div><button class="icon-btn" id="nfClose" aria-label="Fechar avisos">${ic("x")}</button></div>
      <div class="drawer-b"><div class="row" style="gap:8px;margin-bottom:10px"><div class="seg">${[["nao_lidos", "Não lidos"], ["todos", "Todos"]].map(([k, l]) => `<button class="${filt === k ? "on" : ""}" data-nf="${k}">${l}</button>`).join("")}</div><div class="grow"></div>${all.some(x => !x.read_at) ? `<button class="btn sm" id="nfAll">Marcar todos como lidos</button>` : ""}</div>
      ${list.length ? `<ul class="notif-list">${list.map(x => `<li class="${x.read_at ? "read" : ""}"><span class="chip ${x.rule === "followup" || x.rule === "stalled" ? "reativacao" : "inativo"}">${esc(RULES[x.rule] || x.rule)}</span>
        <div class="t">${esc(x.title)}</div>${x.body ? `<div class="s">${esc(x.body)}</div>` : ""}<div class="w">${esc(fmtDateTime(x.created_at))}</div>
        <div class="row" style="gap:6px;margin-top:6px">${x.account_id ? `<button class="btn sm" data-nopen="${esc(x.account_id)}" data-k="${esc(x.key)}">Abrir</button>` : ""}${!x.read_at ? `<button class="btn ghost sm" data-nread="${esc(x.key)}">Marcar como lido</button>` : ""}</div></li>`).join("")}</ul>` : `<div class="empty">${filt === "todos" ? "Nenhum aviso ainda." : "Nada pendente."}</div>`}</div>
      <div class="drawer-f"><button class="btn" id="nfCfg">${ic("settings")}Configurar automações</button><div class="grow"></div><button class="btn" id="nfRun">${ic("refresh")}Verificar agora</button></div>`;
    $("#nfClose", p).onclick = close;
    $$("[data-nf]", p).forEach(b => b.onclick = () => { filt = b.dataset.nf; draw(); });
    const all2 = $("#nfAll", p); if (all2) all2.onclick = async () => { await markRead(notifications().filter(x => !x.read_at).map(x => x.key)); updateBell(); draw(); };
    $$("[data-nread]", p).forEach(b => b.onclick = async () => { await markRead([b.dataset.nread]); updateBell(); draw(); });
    $$("[data-nopen]", p).forEach(b => b.onclick = async () => { await markRead([b.dataset.k]); updateBell(); close(); ctx.openAccount(b.dataset.nopen); });
    $("#nfCfg", p).onclick = () => { close(); ctx.switchView("config"); setTimeout(() => { const s = document.getElementById("autoPanel"); if (s) s.scrollIntoView({ block: "start" }); }, 50); };
    $("#nfRun", p).onclick = async () => { const r = await runNow(); updateBell(); draw(); toast(r.n ? `${r.n} ${r.n === 1 ? "aviso novo" : "avisos novos"}.` : "Nenhum aviso novo."); };
  };
  draw();
  $("#nfClose", p).focus();
}

// ---------------------------------------------------------------- painel em Configurações
export function autoPanelHtml() {
  const c = autoCfg(); const rs = runs().slice(0, 5);
  const num = (k, min, max) => `<input class="input num" style="width:72px" type="number" min="${min}" max="${max}" id="au_${k}" value="${c[k]}" aria-label="${k}">`;
  const row = (k, label, daysKey, daysLabel, min, max) => `<div class="auto-row"><label class="check"><input type="checkbox" id="au_${k}" ${c[k] ? "checked" : ""}> ${label}</label><span class="small muted">${daysLabel} ${num(daysKey, min, max)} dias</span></div>`;
  return `<section class="panel" id="autoPanel"><div class="panel-h"><h3>Automações e avisos</h3></div><div class="panel-b stack">
    <div class="notice ${online() && remote ? "ok" : "info"}">${online() && remote ? "Conectado ao banco: os avisos são gerados pelo servidor. Para rodarem sozinhos, sem o app aberto, o agendamento (pg_cron) precisa estar ligado no Supabase." : "Modo local: as regras rodam quando o app abre e a cada 5 minutos com ele aberto. Para rodar sem aba aberta é preciso o banco com a migração 09 e o agendamento em supabase/opcional/agendar_automacoes.sql (pendente de autorização)."}</div>
    <label class="check"><input type="checkbox" id="au_enabled" ${c.enabled ? "checked" : ""}> Automações ligadas</label>
    ${row("followup", "Follow-up vencido", "followup_grace_days", "tolerância", 0, 30)}
    ${row("stalled", "Negócio parado", "stalled_days", "sem interação há", 1, 365)}
    ${row("no_next", "Sem próxima ação", "no_next_days", "depois de", 0, 60)}
    ${row("reorder", "Recompra vencida", "reorder_days", "último pedido há", 1, 365)}
    <div class="field"><label class="f" for="au_tz">Fuso horário para "hoje"</label><select class="input" id="au_tz"><option value="">Padrão da empresa (São Paulo)</option>${TIMEZONES.map(z => `<option ${c.timezone === z ? "selected" : ""}>${z}</option>`).join("")}</select></div>
    <div class="row"><button class="btn pri" id="auSave">Salvar automações</button><button class="btn" id="auRun">${ic("refresh")}Verificar agora</button></div>
    <div class="small muted">Os avisos aparecem no sino, uma vez cada (sem repetir). Nenhuma mensagem é enviada sozinha.</div>
    <div><div class="form-sec" style="margin-top:4px">Últimas execuções</div>${rs.length ? `<ul class="plain small" id="auRuns">${rs.map(r => `<li>${esc(fmtDateTime(r.ran_at))} · ${r.created} ${r.created === 1 ? "aviso novo" : "avisos novos"} · ${r.source === "cron" ? "servidor (agendado)" : r.source === "manual" ? "manual" : "app aberto"}</li>`).join("")}</ul>` : '<div class="small muted">Nenhuma execução ainda.</div>'}</div>
  </div></section>`;
}
export function bindAutoPanel(el, ctx, nichesCustomerStage) {
  const sv = $("#auSave", el); if (!sv) return;
  sv.onclick = async () => {
    const n = k => Number($("#au_" + k, el).value);
    const v = { enabled: $("#au_enabled", el).checked, followup: $("#au_followup", el).checked, stalled: $("#au_stalled", el).checked, no_next: $("#au_no_next", el).checked, reorder: $("#au_reorder", el).checked,
      followup_grace_days: n("followup_grace_days"), stalled_days: n("stalled_days"), no_next_days: n("no_next_days"), reorder_days: n("reorder_days"), timezone: $("#au_tz", el).value };
    const bad = [["followup_grace_days", 0, 30], ["stalled_days", 1, 365], ["no_next_days", 0, 60], ["reorder_days", 1, 365]].find(([k, a, b]) => !Number.isInteger(v[k]) || v[k] < a || v[k] > b);
    if (bad) return toast(`Prazo fora do limite (${bad[1]} a ${bad[2]} dias).`);
    const r = await saveCfg(v, nichesCustomerStage);
    toast(r.server ? "Automações salvas no banco." : r.error ? "Salvo neste aparelho. Banco: " + r.error : "Automações salvas neste aparelho.");
    if (!online()) runLocal("app"); updateBell(); ctx.render();
  };
  $("#auRun", el).onclick = async () => { const r = await runNow(); updateBell(); ctx.render(); toast(r.n ? `${r.n} ${r.n === 1 ? "aviso novo" : "avisos novos"}.` : "Nenhum aviso novo."); };
}
/** Liga no início do app: roda local agora e a cada 5 minutos; com banco, lê os avisos do servidor. */
let timer = null;
export function startAutomations() {
  const tick = async () => { if (online()) await refreshRemote(); if (!remote) runLocal("app"); updateBell(); };
  tick(); clearInterval(timer); timer = setInterval(tick, 5 * 60 * 1000);
  return tick;
}
