// M14 CRM — Carteira: situação de cada conta (Ativo, Prospect, Inativo, Perdido, Reativação), busca e período.
// Regras transparentes e ajustáveis (localStorage m14_carteira_cfg). Nada aqui grava no banco.
import { state, nicheAccounts, accountValue, stageProb, nextTask, onlyDigits, normCnpj } from "./store.js";
import { daysFromToday } from "./ui.js";
import { bairroOf, routeGoals } from "./route.js";

const CFG_KEY = "m14_carteira_cfg";

/** Prazos da carteira por nicho. Nicho de rota: inativo após 2 × prazo de recompra. Demais: 90 dias. */
export function carteiraCfg(n) {
  let saved = {};
  try { saved = (JSON.parse(localStorage.getItem(CFG_KEY) || "{}") || {})[n.id] || {}; } catch (e) { saved = {}; }
  const rec = n.route ? Number(routeGoals(n).recompra_dias) || 21 : 0;
  return Object.assign({ inativoDias: n.route ? rec * 2 : 90, recompraDias: rec || 0, reativarPerdidoDias: 90, paradoDias: 14 }, saved);
}
export function setCarteiraCfg(n, patch) {
  let all = {}; try { all = JSON.parse(localStorage.getItem(CFG_KEY) || "{}") || {}; } catch (e) { all = {}; }
  all[n.id] = Object.assign({}, all[n.id] || {}, patch);
  try { localStorage.setItem(CFG_KEY, JSON.stringify(all)); } catch (e) { /* ignore */ }
}

/** Primeira fase que já é cliente. Nicho de rota (ex. Bamba): "1º pedido" (fase 5) já compra. Demais: fase 6 (ganho). */
export function customerStage(n) { return n.route ? 5 : 6; }
export function isCustomer(a, n) { return a.stage >= customerStage(n); }
export function isOpenDeal(a, n) { return a.stage >= 1 && a.stage < customerStage(n); }

/** Data da última compra conhecida: último pedido registrado ou, na falta, a data do ganho. */
export function lastPurchase(a) { return (a.custom || {}).ultimo_pedido || (a.won_at ? String(a.won_at).slice(0, 10) : ""); }
/** Dias desde uma data ISO (positivo = passado). null se não houver data. */
export function daysSince(iso) { const d = daysFromToday(iso); return d === null ? null : -d; }

/**
 * Situação na carteira.
 *  ativo      cliente com compra (ou ganho) há até `inativoDias`
 *  inativo    cliente sem compra há mais de `inativoDias`
 *  prospect   negócio em aberto (antes de virar cliente)
 *  perdido    marcado como perdido
 * reativar = cliente com recompra vencida (nicho de rota) ou inativo, ou perdido há mais de `reativarPerdidoDias`.
 */
export function classify(a, n, cfg) {
  const c = cfg || carteiraCfg(n);
  if (a.stage === 0) {
    const d = daysSince(a.lost_at);
    return { status: "perdido", reativar: d !== null && d >= c.reativarPerdidoDias, motivo: d !== null && d >= c.reativarPerdidoDias ? `perdido há ${d} dias` : "" };
  }
  if (!isCustomer(a, n)) return { status: "prospect", reativar: false, motivo: "" };
  const lp = lastPurchase(a); const d = daysSince(lp || a.last_touch_at || a.updated_at);
  const inativo = d !== null && d > c.inativoDias;
  const recompra = !!(c.recompraDias && (a.custom || {}).ultimo_pedido && d !== null && d >= c.recompraDias);
  return { status: inativo ? "inativo" : "ativo", reativar: inativo || recompra,
    motivo: inativo ? `sem compra há ${d} dias` : recompra ? `recompra vencida (${d} dias)` : "" };
}
export const STATUS_LABEL = { ativo: "Ativo", prospect: "Prospect", inativo: "Inativo", perdido: "Perdido", reativacao: "Reativação" };

/** Abas da Carteira. Inativos inclui perdidos; Reativação é a lista de ação (pode repetir contas de Inativos). */
export const TABS = [
  ["todos", "Todos", () => true],
  ["ativos", "Ativos", k => k.status === "ativo"],
  ["prospects", "Prospects", k => k.status === "prospect"],
  ["inativos", "Inativos", k => k.status === "inativo" || k.status === "perdido"],
  ["reativacao", "Reativação", k => k.reativar]
];

/** Telefone só com dígitos, sem DDI 55 e sem zero de operadora: "(21) 9 8888-1000" e "+55 21 98888-1000" ficam iguais. */
export function normPhone(p) {
  let d = onlyDigits(p);
  if (d.length > 11 && d.startsWith("55")) d = d.slice(2);
  d = d.replace(/^0+/, "");
  return d;
}
function fold(s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(); }

/** Busca por empresa, razão social, contato, e-mail, cidade, bairro/região, segmento, CNPJ e telefone normalizado. */
export function matchQuery(a, q, n) {
  const raw = String(q || "").trim(); if (!raw) return true;
  const hay = fold([a.name, a.legal_name, a.contact_name, a.email, a.city, a.uf, a.segment, a.address, n && n.route ? bairroOf(a, n) : (a.custom || {}).bairro, a.notes].join(" "));
  const words = fold(raw).split(/\s+/).filter(Boolean);
  if (words.every(w => hay.includes(w))) return true;
  const qd = onlyDigits(raw);
  if (qd.length >= 4) {
    const qp = normPhone(raw);
    if (qp.length >= 4 && normPhone(a.phone).includes(qp)) return true;
    if (onlyDigits(a.cnpj).includes(qd)) return true;
  }
  const qc = raw.toUpperCase().replace(/[^0-9A-Z]/g, "");
  return qc.length >= 4 && /\d/.test(qc) && normCnpj(a.cnpj).includes(qc);
}

/** Região exibida e filtrável: bairro (nicho de rota ou campo bairro) ou cidade. */
export function regionOf(a, n) { return (n.route ? bairroOf(a, n) : (a.custom || {}).bairro) || a.city || ""; }

/** Resumo da carteira do nicho ativo (contagem por aba). */
export function carteiraCounts(n, list) {
  const cfg = carteiraCfg(n); const accs = list || nicheAccounts(n.id);
  const ks = accs.map(a => classify(a, n, cfg));
  const out = {}; TABS.forEach(([k, , f]) => { out[k] = ks.filter(f).length; });
  return out;
}

/** Negócio parado: em aberto e sem nenhuma interação (nem mudança de fase) há `paradoDias`. */
export function stalledDeals(n, cfg) {
  const c = cfg || carteiraCfg(n);
  return nicheAccounts(n.id).filter(a => isOpenDeal(a, n)).filter(a => {
    const last = state.activities.filter(x => x.account_id === a.id && x.kind !== "task").reduce((m, x) => (String(x.created_at) > m ? String(x.created_at) : m), String(a.created_at || ""));
    const d = daysSince(last); return d !== null && d >= c.paradoDias;
  });
}
/** Oportunidades em aberto sem tarefa futura. */
export function noNextAction(n) { return nicheAccounts(n.id).filter(a => isOpenDeal(a, n) && !nextTask(a.id)); }
export function weightedValue(a, n) { return accountValue(a) * stageProb(a, n) / 100; }
