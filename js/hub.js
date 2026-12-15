// M14 CRM — Hub M14: visão do dono da plataforma (Michel) sobre todas as empresas clientes.
// Com Supabase: chama m14_platform_overview() (só números agregados; o banco recusa quem não é administrador da plataforma).
// Sem Supabase: demonstração local, cada nicho aparece como se fosse uma empresa.
import { state, allNiches, sync, todayIso, chargeStatus } from "./store.js";
import { esc, $, $$, fmtDate, toast, ic, moneyShort, download, csvCell } from "./ui.js";
import { brl, num } from "./ops-ui.js";
import { newOrgModal, editOrgModal } from "./access.js";

const LOCAL_KEY = "m14_hub_local";   // mensalidade por nicho na demonstração (só neste navegador)
let remote = null, loading = false, lastErr = "";

/** Regra de saúde (proposta do M14, ajustável):
 *  vermelho: sem uso há mais de 14 dias, ou mais de 20% do valor em aberto já vencido;
 *  amarelo: sem uso há mais de 7 dias, ou nenhum lead em 30 dias;
 *  verde: o resto. Empresa inativa = "inativa". */
export function healthOf(o, today) {
  if (o.active === false) return { key: "off", label: "Inativa", why: "empresa desativada" };
  const t = today ? new Date(today + "T12:00:00") : new Date();
  const days = o.last_activity ? Math.floor((t - new Date(o.last_activity)) / 86400000) : null;
  const open = num(o.open_amount), over = num(o.overdue_amount);
  const overPct = open > 0 ? over / open : 0;
  if (days === null || days > 14) return { key: "red", label: "Vermelho", why: days === null ? "nunca usou" : `sem uso há ${days} dias` };
  if (overPct > 0.2) return { key: "red", label: "Vermelho", why: `${Math.round(overPct * 100)}% do valor em aberto está vencido` };
  if (days > 7) return { key: "yellow", label: "Amarelo", why: `sem uso há ${days} dias` };
  if (!Number(o.leads_30d)) return { key: "yellow", label: "Amarelo", why: "nenhum lead em 30 dias" };
  return { key: "green", label: "Verde", why: "em uso e carteira em dia" };
}

function localFees() { try { return JSON.parse(localStorage.getItem(LOCAL_KEY) || "{}"); } catch (e) { return {}; } }
function setLocalFee(id, v) { const f = localFees(); f[id] = v; localStorage.setItem(LOCAL_KEY, JSON.stringify(f)); }

/** Demonstração local: agrega por nicho com as mesmas colunas do banco. */
export function localOverview() {
  const fees = localFees();
  const cut = Date.now() - 30 * 86400000;
  const today = todayIso();
  return allNiches().map(n => {
    const acc = state.accounts.filter(a => a.niche === n.id);
    if (!acc.length) return null;
    const ids = new Set(acc.map(a => a.id));
    const ch = state.charges.filter(c => ids.has(c.account_id) || c.niche === n.id);
    const act = state.activities.filter(a => ids.has(a.account_id));
    const att = state.attendance.filter(a => a.niche === n.id);
    const stamps = [...acc.map(a => a.updated_at || a.created_at), ...act.map(a => a.created_at), ...ch.map(c => c.updated_at || c.created_at), ...att.map(a => a.updated_at)].filter(Boolean).sort();
    const open = ch.filter(c => c.status === "aberta");
    return {
      id: n.id, name: n.name, slug: n.id, plan: "demonstração", active: true, monthly_fee: fees[n.id] ?? null, contract_start: null,
      users: 1, accounts: acc.length,
      leads_30d: acc.filter(a => a.created_at && new Date(a.created_at).getTime() > cut).length,
      won_30d: acc.filter(a => a.stage === 6 && a.won_at && new Date(a.won_at).getTime() > cut).length,
      paid_30d: ch.filter(c => c.status === "paga" && c.paid_at && new Date(c.paid_at).getTime() > cut).reduce((t, c) => t + num(c.paid_amount ?? c.amount), 0),
      open_amount: open.reduce((t, c) => t + num(c.amount), 0),
      overdue_amount: open.filter(c => chargeStatus(c) === "vencida" || String(c.due_date) < today).reduce((t, c) => t + num(c.amount), 0),
      niches: [n.id], last_activity: stamps.length ? stamps[stamps.length - 1] : null
    };
  }).filter(Boolean);
}

function useRemote() { return !!(sync.user && sync.platformAdmin); }

async function loadRemote(ctx) {
  if (loading) return; loading = true; lastErr = "";
  try { remote = await sync.platformOverview(); }
  catch (e) { lastErr = e.code === "42501" ? "Seu login não é administrador da plataforma." : (e.message || String(e)); remote = null; }
  loading = false; ctx.render();
}

export function renderHub(el, ctx) {
  const rem = useRemote();
  if (rem && remote === null && !loading && !lastErr) { loadRemote(ctx); }
  const rows = rem ? (remote || []) : localOverview();
  const today = todayIso();
  rows.forEach(o => { o._h = healthOf(o, today); });
  const order = { red: 0, yellow: 1, green: 2, off: 3 };
  rows.sort((a, b) => order[a._h.key] - order[b._h.key] || String(a.name).localeCompare(String(b.name), "pt-BR"));
  const act = rows.filter(o => o.active !== false);
  const mrr = act.reduce((t, o) => t + num(o.monthly_fee), 0);
  const over = rows.reduce((t, o) => t + num(o.overdue_amount), 0);
  const leads = rows.reduce((t, o) => t + Number(o.leads_30d || 0), 0);
  const paid = rows.reduce((t, o) => t + num(o.paid_30d), 0);
  const cnt = k => rows.filter(o => o._h.key === k).length;
  el.innerHTML = `
    <div class="page-head"><div><h1>Hub M14</h1><p>${rem ? "Todas as empresas clientes do M14, com números agregados. Dados de clientes finais não aparecem aqui." : "Demonstração local: cada nicho aparece como se fosse uma empresa. Com o banco M14 Plataforma e seu login de administrador, esta tela mostra as empresas reais."}</p></div>
      <div class="row">${rem ? `<button class="btn pri" id="hbNew">${ic("plus")}Nova empresa</button>` : `<button class="btn pri" id="hbNew" disabled title="Precisa do banco M14 Plataforma e do seu login de administrador">${ic("plus")}Nova empresa</button>`}${rem ? `<button class="btn" id="hbReload">${ic("swap")}Atualizar</button>` : ""}<button class="btn" id="hbCsv" ${rows.length ? "" : "disabled"}>${ic("download")}Planilha</button></div></div>
    ${lastErr ? `<div class="notice bad">${esc(lastErr)}</div>` : ""}
    ${loading ? `<div class="notice">Carregando empresas…</div>` : ""}
    <div class="metrics">
      <div class="metric"><div class="l">Receita mensal M14</div><div class="v">${mrr ? brl(mrr) : "—"}</div><div class="s">soma das mensalidades das empresas ativas</div></div>
      <div class="metric"><div class="l">Empresas</div><div class="v">${act.length}</div><div class="s"><span class="hdot red"></span>${cnt("red")} <span class="hdot yellow"></span>${cnt("yellow")} <span class="hdot green"></span>${cnt("green")}</div></div>
      <div class="metric"><div class="l">Vencido nos clientes</div><div class="v ${over ? "bad" : ""}">${moneyShort(over)}</div><div class="s">cobranças em aberto e vencidas</div></div>
      <div class="metric"><div class="l">Leads em 30 dias</div><div class="v">${leads}</div><div class="s">${moneyShort(paid)} recebidos em 30 dias</div></div>
    </div>
    <section class="panel" style="margin-top:16px"><div class="panel-h"><h3>Empresas</h3></div>
      <div class="panel-b flush">${rows.length ? `<div class="tbl-wrap"><table class="tbl" id="hbTable"><thead><tr><th>Saúde</th><th>Empresa</th><th>Plano</th><th class="num">Mensalidade M14</th><th class="num">Usuários</th><th class="num">Clientes</th><th class="num">Leads 30d</th><th class="num">Recebido 30d</th><th class="num">Vencido</th><th>Último uso</th>${rem ? "<th></th>" : ""}</tr></thead><tbody>
        ${rows.map(o => `<tr class="${o.active === false ? "dim" : ""}"><td><span class="health ${o._h.key}" title="${esc(o._h.why)}"><span class="hdot ${o._h.key}"></span>${o._h.label}</span><div class="small faint">${esc(o._h.why)}</div></td>
          <td>${o.theme && o.theme.color ? `<span class="swatch" style="background:${esc(o.theme.color)}" title="Cor da marca"></span>` : ""}<b>${esc(o.name)}</b>${Number(o.pending_invites) ? ` <span class="tag">${Number(o.pending_invites)} convite(s) pendente(s)</span>` : ""}<div class="small faint">${esc((o.niches || []).filter(Boolean).join(", ") || o.slug || "")}</div></td>
          <td>${esc(o.plan || "—")}${o.contract_start ? `<div class="small faint">desde ${esc(fmtDate(o.contract_start))}</div>` : ""}</td>
          <td class="num">${rem ? (o.monthly_fee != null ? brl(o.monthly_fee) : '<span class="faint">—</span>') : `<input class="input num-in" type="number" min="0" step="0.01" data-fee="${esc(o.id)}" value="${o.monthly_fee ?? ""}" placeholder="R$" aria-label="Mensalidade de ${esc(o.name)}">`}</td>
          <td class="num">${Number(o.users || 0)}</td><td class="num">${Number(o.accounts || 0)}</td><td class="num">${Number(o.leads_30d || 0)}${Number(o.won_30d) ? `<div class="small faint">${Number(o.won_30d)} fechados</div>` : ""}</td>
          <td class="num">${brl(o.paid_30d)}</td><td class="num ${num(o.overdue_amount) ? "bad-t" : ""}">${brl(o.overdue_amount)}</td>
          <td>${o.last_activity ? esc(fmtDate(String(o.last_activity).slice(0, 10))) : '<span class="faint">nunca</span>'}</td>${rem ? `<td class="r"><button class="btn sm ghost" data-hedit="${esc(o.id)}">Editar</button></td>` : ""}</tr>`).join("")}</tbody></table></div>`
        : `<div class="empty">${rem ? "Nenhuma empresa cadastrada no banco." : "Sem dados ainda. Cadastre clientes em algum nicho para ver a demonstração."}</div>`}</div></section>
    <section class="panel" style="margin-top:16px"><div class="panel-h"><h3>Regra de saúde</h3></div><div class="panel-b prose small">
      <p><b>Vermelho:</b> sem uso há mais de 14 dias, ou mais de 20% do valor em aberto já vencido. <b>Amarelo:</b> sem uso há mais de 7 dias, ou nenhum lead em 30 dias. <b>Verde:</b> o resto. É uma regra inicial do M14, para ajustar com o uso real.</p>
      <p>${rem ? "Para cadastrar um cliente novo, use <b>Nova empresa</b>: nome, nicho, cor, logo e e-mail do dono. Plano, mensalidade, marca e ativação ficam em <b>Editar</b>." : "Na demonstração, a mensalidade fica só neste navegador."} Para ver esta tela com dados reais, rode uma vez no SQL Editor <code>select m14_admin_add_platform_admin('seu e-mail de login');</code>.</p></div></section>`;
  const refresh = () => { remote = null; lastErr = ""; loadRemote(ctx); };
  $("#hbNew", el).onclick = () => newOrgModal(refresh);
  $$("[data-hedit]", el).forEach(b => b.onclick = () => { const o = rows.find(x => String(x.id) === b.dataset.hedit); if (o) editOrgModal(o, refresh); });
  const rl = $("#hbReload", el); if (rl) rl.onclick = () => { remote = null; lastErr = ""; loadRemote(ctx); };
  $$("[data-fee]", el).forEach(i => i.onchange = () => { const v = i.value === "" ? null : num(i.value); if (v !== null && v < 0) return toast("Valor inválido."); setLocalFee(i.dataset.fee, v); ctx.render(); });
  $("#hbCsv", el).onclick = () => {
    const head = ["empresa", "saude", "motivo", "plano", "mensalidade_m14", "usuarios", "clientes", "leads_30d", "fechados_30d", "recebido_30d", "em_aberto", "vencido", "ultimo_uso"];
    const out = rows.map(o => [o.name, o._h.label, o._h.why, o.plan || "", o.monthly_fee ?? "", o.users, o.accounts, o.leads_30d, o.won_30d, o.paid_30d, o.open_amount, o.overdue_amount, o.last_activity ? String(o.last_activity).slice(0, 10) : ""]);
    download("hub-m14-" + today + ".csv", "﻿" + [head, ...out].map(r => r.map(v => csvCell(v, ";")).join(";")).join("\r\n"), "text/csv;charset=utf-8");
  };
}
/** Esquece o cache ao trocar de login. */
export function resetHub() { remote = null; lastErr = ""; }
