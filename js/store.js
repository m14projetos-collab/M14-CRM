// M14 CRM — Estado local (localStorage) + sincronização opcional com Supabase.
// Local-first: tudo funciona sem banco. Com login no Supabase, cada mudança vira upsert por linha.
import { DEFAULT_SB } from "./config.js";
import { NICHES, hydrateNiche } from "./niches.js";

const STORAGE_KEY = "m14_crm_v1";
const SB_CFG_KEY = "m14_crm_supabase";
const pendingOrders = new Map();
const pendingCharges = new Map();

function trackWrite(pending, id, write) {
  const task = Promise.resolve(pending.get(id)).then(write);
  pending.set(id, task);
  task.finally(() => { if (pending.get(id) === task) pending.delete(id); });
}

export const state = {
  version: 1,
  activeNiche: "restaurantes",
  profile: { name: "", company: "M14", phone: "" },
  accounts: [],
  activities: [],
  nicheOverrides: {},   // { [nicheId]: { ...campos editados no Estúdio de nichos } }
  customNiches: [],     // nichos criados pelo usuário (duplicados ou em branco)
  campaigns: [],        // campanhas de captação (por nicho)
  charges: [],          // cobranças: avulsas e parcelas de mensalidades (series_id)
  brand: { color: "", logo: "", name: "" },   // marca da empresa (white-label). Vazio = cor do nicho
  billingCfg: { provider: "manual", pixKey: "", pixName: "", pixCity: "", multa: 2, juros: 1, instrucoes: "" },
  // Operação (migrações 04/06): agenda, alunos, produtos e pedidos, financeiro e fiscal
  services: [], appointments: [], availability: [], bookingLinks: [],
  students: [], products: [], orders: [],
  finCategories: [], finEntries: [], fiscalDocs: [],
  // Equipe, turmas e presença (migração 07)
  staff: [], classes: [], attendance: [],
  // Rota de visitas (nichos com `route`): roteiro do dia e metas, só neste aparelho
  routePlans: {}, routeGoals: {}, routeMode: "walking"
};
/** Coleções de operação: nome no estado → tabela e colunas no Supabase. */
export const COLLECTIONS = {
  services: { table: "m14_services", cols: ["id", "niche", "name", "description", "duration_min", "price", "bookable", "active", "created_at", "updated_at"] },
  availability: { table: "m14_availability", cols: ["id", "weekday", "start_time", "end_time", "slot_min", "active", "created_at", "updated_at"] },
  bookingLinks: { table: "m14_booking_links", cols: ["id", "niche", "token", "title", "active", "min_notice_h", "days_ahead", "page", "created_at", "updated_at"] },
  students: { table: "m14_students", cols: ["id", "account_id", "name", "birth_date", "grade", "class_name", "shift", "status", "enrolled_at", "left_at", "notes", "custom", "class_id", "guardian_consent_at", "guardian_consent_by", "created_at", "updated_at"], v4cols: ["class_id", "guardian_consent_at", "guardian_consent_by"] },
  products: { table: "m14_products", cols: ["id", "niche", "kind", "name", "sku", "description", "price", "cost", "stock", "delivery_url", "active", "created_at", "updated_at"] },
  appointments: { table: "m14_appointments", cols: ["id", "account_id", "service_id", "starts_at", "ends_at", "status", "source", "address", "price", "notes", "created_at", "updated_at"] },
  orders: { table: "m14_orders", cols: ["id", "account_id", "charge_id", "status", "total", "notes", "on_trade", "created_at", "updated_at"] },
  finCategories: { table: "m14_fin_categories", cols: ["id", "kind", "name", "created_at", "updated_at"] },
  finEntries: { table: "m14_fin_entries", cols: ["id", "kind", "category_id", "account_id", "charge_id", "supplier", "description", "amount", "competence", "due_date", "paid_at", "status", "doc_number", "notes", "created_at", "updated_at"] },
  staff: { v4: true, table: "m14_staff", cols: ["id", "name", "job", "email", "phone", "contract", "weekly_hours", "hired_at", "left_at", "active", "notes", "created_at", "updated_at"] },
  classes: { v4: true, table: "m14_classes", cols: ["id", "name", "grade", "shift", "school_year", "teacher_id", "active", "created_at", "updated_at"] },
  attendance: { v4: true, table: "m14_attendance", conflict: "class_id,student_id,day", cols: ["id", "class_id", "student_id", "staff_id", "day", "status", "note", "created_at", "updated_at"] },
  fiscalDocs: { table: "m14_fiscal_docs", cols: ["id", "kind", "status", "account_id", "charge_id", "number", "series", "issued_at", "amount", "provider", "provider_id", "pdf_url", "xml_url", "error", "created_at", "updated_at"] }
};
const ITEM_COLS = ["id", "order_id", "product_id", "description", "qty", "unit_price"];

// ---------- utilidades ----------
export function uid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 3 | 8)).toString(16);
  });
}
export function todayIso(offsetDays) {
  const d = new Date(); if (offsetDays) d.setDate(d.getDate() + offsetDays);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
export function nowIso() { return new Date().toISOString(); }
export function onlyDigits(v) { return String(v || "").replace(/\D/g, ""); }

/** CNPJ normalizado: maiúsculas, só letras e números (aceita o CNPJ alfanumérico em vigor desde jul/2026). */
export function normCnpj(v) { return String(v || "").toUpperCase().replace(/[^0-9A-Z]/g, ""); }
/** Valida CNPJ numérico ou alfanumérico: 12 posições letra/número + 2 dígitos verificadores (valor = código ASCII − 48). */
export function isValidCnpj(v) {
  const c = normCnpj(v);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(c) || /^(\d)\1+$/.test(c)) return false;
  const val = ch => ch.charCodeAt(0) - 48;
  const dv = len => {
    let sum = 0, w = len - 7;
    for (let i = 0; i < len; i++) { sum += val(c[i]) * w; w = w === 2 ? 9 : w - 1; }
    const r = sum % 11; return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}
export function fmtCnpj(v) {
  const c = normCnpj(v); if (c.length !== 14) return v || "";
  return c.slice(0, 2) + "." + c.slice(2, 5) + "." + c.slice(5, 8) + "/" + c.slice(8, 12) + "-" + c.slice(12);
}

// ---------- persistência ----------
let saveTimer = null;
export function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const s = JSON.parse(raw);
      Object.assign(state, {
        activeNiche: s.activeNiche || state.activeNiche,
        profile: Object.assign({}, state.profile, s.profile || {}),
        accounts: safeRows(s.accounts),
        activities: safeRows(s.activities),
        nicheOverrides: s.nicheOverrides && typeof s.nicheOverrides === "object" ? s.nicheOverrides : {},
        customNiches: Array.isArray(s.customNiches) ? s.customNiches : [],
        campaigns: safeRows(s.campaigns),
        charges: safeRows(s.charges),
        billingCfg: Object.assign({}, state.billingCfg, s.billingCfg || {}),
        brand: Object.assign({ color: "", logo: "", name: "" }, s.brand || {}),
        routePlans: s.routePlans && typeof s.routePlans === "object" ? s.routePlans : {},
        routeGoals: s.routeGoals && typeof s.routeGoals === "object" ? s.routeGoals : {},
        routeMode: ["walking", "driving", "bicycling"].includes(s.routeMode) ? s.routeMode : "walking"
      });
      Object.keys(COLLECTIONS).forEach(k => { state[k] = safeRows(s[k]); });
    }
  } catch (e) { /* armazenamento corrompido: começa vazio */ }
  if (!getNiche(state.activeNiche)) state.activeNiche = NICHES[0].id;
}
export function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* cota cheia */ }
    try { if (sync.afterSave) sync.afterSave(); } catch (e) { /* ignore */ }
  }, 120);
}
export function saveNow() {
  clearTimeout(saveTimer);
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
}

// ---------- nichos ----------
export function allNiches() {
  return NICHES.concat(state.customNiches).map(n => hydrateNiche(Object.assign({}, n, state.nicheOverrides[n.id] || {})));
}
export function getNiche(id) {
  const base = NICHES.find(n => n.id === id) || state.customNiches.find(n => n.id === id);
  return base ? hydrateNiche(Object.assign({}, base, state.nicheOverrides[id] || {})) : null;
}
export function niche() { return getNiche(state.activeNiche) || hydrateNiche(NICHES[0]); }
export function isCustomNiche(id) { return state.customNiches.some(n => n.id === id); }
export function setNicheOverride(id, patch) {
  if (isCustomNiche(id)) {
    const n = state.customNiches.find(x => x.id === id); Object.assign(n, patch);
  } else {
    state.nicheOverrides[id] = Object.assign({}, state.nicheOverrides[id] || {}, patch);
  }
  save(); sync.pushNiche(id);
}
export function resetNicheOverride(id) { delete state.nicheOverrides[id]; save(); sync.pushNiche(id); }
export function createCustomNiche(fromId, name) {
  const src = getNiche(fromId) || hydrateNiche(NICHES[NICHES.length - 1]);
  const id = "custom-" + Date.now().toString(36);
  const copy = JSON.parse(JSON.stringify(src));
  copy.id = id; copy.name = name || (src.name + " (cópia)"); copy.mark = src.mark || "";
  state.customNiches.push(copy); save(); sync.pushNiche(id);
  return id;
}
export function deleteCustomNiche(id) {
  state.customNiches = state.customNiches.filter(n => n.id !== id);
  if (state.activeNiche === id) state.activeNiche = NICHES[0].id;
  save(); sync.deleteNiche(id);
}

// ---------- contas e atividades ----------
export function nicheAccounts(nid) { const id = nid || state.activeNiche; return state.accounts.filter(a => a.niche === id); }
export function accountById(id) { return state.accounts.find(a => a.id === id) || null; }
export function accountValue(a) { return (Number(a.qty) || 0) * (Number(a.unit_value) || 0); }
export function stageProb(a, n) {
  const nn = n || getNiche(a.niche) || niche();
  if (!a.stage) return 0;
  const s = nn.stages[a.stage - 1]; return s ? Number(s.prob) || 0 : 0;
}

export function upsertAccount(patch) {
  let a = patch.id ? accountById(patch.id) : null;
  if (a) Object.assign(a, patch, { updated_at: nowIso() });
  else {
    a = Object.assign({
      id: uid(), niche: state.activeNiche, name: "", stage: 1, qty: 0, unit_value: 0, custom: {},
      created_at: nowIso(), updated_at: nowIso()
    }, patch);
    if (!a.id) a.id = uid();
    state.accounts.push(a);
  }
  save(); lastAccPush = sync.pushAccount(a);
  return a;
}
let lastAccPush = null;
export function deleteAccount(id) {
  state.accounts = state.accounts.filter(a => a.id !== id);
  const acts = state.activities.filter(x => x.account_id === id).map(x => x.id);
  state.activities = state.activities.filter(x => x.account_id !== id);
  state.charges = state.charges.filter(x => x.account_id !== id);
  ["students", "appointments", "orders"].forEach(k => { state[k] = state[k].filter(x => x.account_id !== id); });
  save(); sync.deleteAccount(id, acts);
}
export function accountActivities(id) {
  return state.activities.filter(x => x.account_id === id).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}
export function addActivity(act) {
  const a = Object.assign({ id: uid(), kind: "task", created_at: nowIso(), niche: state.activeNiche }, act);
  state.activities.push(a); save(); sync.pushActivity(a);
  const acc = accountById(a.account_id);
  if (acc && a.kind !== "task") { acc.last_touch_at = a.created_at; save(); sync.pushAccount(acc); }
  return a;
}
export function updateActivity(id, patch) {
  const a = state.activities.find(x => x.id === id); if (!a) return null;
  Object.assign(a, patch); save(); sync.pushActivity(a); return a;
}
export function deleteActivity(id) {
  state.activities = state.activities.filter(x => x.id !== id); save(); sync.deleteActivity(id);
}
export function openTasks(nid) {
  const id = nid || state.activeNiche;
  return state.activities.filter(x => x.kind === "task" && !x.done_at && x.niche === id);
}
export function nextTask(accountId) {
  return state.activities.filter(x => x.account_id === accountId && x.kind === "task" && !x.done_at)
    .sort((a, b) => String(a.due_date || "9").localeCompare(String(b.due_date || "9")))[0] || null;
}
/** Cria uma tarefa só se não houver outra aberta com o mesmo título para a conta. */
export function ensureTask(accountId, title, days, channel) {
  const dup = state.activities.find(x => x.account_id === accountId && x.kind === "task" && !x.done_at && x.title === title);
  if (dup) return dup;
  const acc = accountById(accountId);
  return addActivity({ account_id: accountId, niche: acc ? acc.niche : state.activeNiche, kind: "task", title, due_date: todayIso(days || 0), channel: channel || "" });
}

export function moveStage(accountId, stage, extra) {
  const a = accountById(accountId); if (!a) return null;
  const from = a.stage;
  if (from === stage) return a;
  const patch = Object.assign({ id: a.id, stage }, extra || {});
  if (stage === 6) patch.won_at = nowIso();
  if (stage === 0) patch.lost_at = nowIso();
  if (stage > 0) { patch.lost_at = null; if (stage < 6) patch.won_at = null; }
  upsertAccount(patch);
  const n = getNiche(a.niche) || niche();
  const label = s => s === 0 ? "Perdido" : (n.stages[s - 1] ? n.stages[s - 1].name : "?");
  addActivity({ account_id: a.id, niche: a.niche, kind: "stage", title: "Fase: " + label(from) + " para " + label(stage) + (patch.lost_reason ? " (" + patch.lost_reason + ")" : ""), done_at: nowIso() });
  return a;
}


/**
 * Mudança de fase com confirmação do banco: aplica na tela na hora (otimista) e, se o banco recusar,
 * desfaz a fase, as datas de ganho/perda e o registro de histórico. Sem login (modo local) sempre confirma.
 */
export async function moveStageSafe(accountId, stage, extra) {
  const a = accountById(accountId); if (!a) return { ok: false, error: "Conta não encontrada." };
  if (a.stage === stage) return { ok: true, same: true };
  const before = { stage: a.stage, won_at: a.won_at ?? null, lost_at: a.lost_at ?? null, lost_reason: a.lost_reason ?? null, updated_at: a.updated_at, last_touch_at: a.last_touch_at ?? null };
  const n0 = state.activities.length;
  moveStage(accountId, stage, extra);
  const added = state.activities.slice(n0).filter(x => x.account_id === accountId && x.kind === "stage");
  if (!sync.user) return { ok: true };
  const ok = await (lastAccPush || Promise.resolve(true));
  if (ok) return { ok: true };
  Object.assign(a, before); state.activities = state.activities.filter(x => !added.includes(x)); save();
  added.forEach(x => sync.deleteActivity(x.id));
  return { ok: false, error: sync.lastError || "o banco recusou a gravação" };
}

// ---------- campanhas ----------
export function nicheCampaigns(nid) { const id = nid || state.activeNiche; return state.campaigns.filter(c => c.niche === id); }
export function campaignById(id) { return state.campaigns.find(c => c.id === id) || null; }
export function campaignLeads(id) { return state.accounts.filter(a => a.custom && a.custom._campaign === id); }
function randomToken() {
  const b = new Uint8Array(18); (window.crypto || {}).getRandomValues ? crypto.getRandomValues(b) : b.forEach((_, i) => { b[i] = Math.random() * 256 | 0; });
  return Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
}
export function upsertCampaign(patch) {
  let c = patch.id ? campaignById(patch.id) : null;
  if (c) Object.assign(c, patch, { updated_at: nowIso() });
  else {
    c = Object.assign({ id: uid(), niche: state.activeNiche, name: "", channel: "Instagram / Meta Ads", status: "ativa", start_date: todayIso(), end_date: "", budget: 0,
      token: randomToken(), page: {}, created_at: nowIso(), updated_at: nowIso() }, patch);
    if (!c.id) c.id = uid();
    state.campaigns.push(c);
  }
  save(); sync.pushCampaign(c); return c;
}
export function deleteCampaign(id) { state.campaigns = state.campaigns.filter(c => c.id !== id); save(); sync.deleteCampaign(id); }

/**
 * Lead vindo de uma página de captura. Sempre com consentimento (a página exige o aceite).
 * Retorna a conta criada ou null se for duplicado (mesmo telefone ou e-mail no nicho).
 */
export function ingestLead(lead) {
  const camp = lead.campaign_id ? campaignById(lead.campaign_id) : null;
  const nid = camp ? camp.niche : (lead.niche || state.activeNiche);
  const ph = onlyDigits(lead.phone).slice(-9), em = String(lead.email || "").trim().toLowerCase();
  const dup = state.accounts.find(a => a.niche === nid && ((ph.length >= 8 && onlyDigits(a.phone).slice(-9) === ph) || (em && String(a.email || "").toLowerCase() === em)));
  if (dup) {
    addActivity({ account_id: dup.id, niche: nid, kind: "note", title: "Novo cadastro pela campanha" + (camp ? " " + camp.name : ""), notes: lead.message || "", done_at: nowIso() });
    return null;
  }
  const custom = { _campaign: camp ? camp.id : null };
  if (lead.extra_key && lead.extra) custom[lead.extra_key] = lead.extra;
  if (lead.utm) custom._utm = lead.utm;
  const a = upsertAccount({ niche: nid, name: String(lead.name || "").slice(0, 120) || "Sem nome", phone: String(lead.phone || "").slice(0, 30), email: em.slice(0, 160),
    city: String(lead.city || "").slice(0, 80), stage: 1, source: "Campanha: " + (camp ? camp.name : "página de captura"), notes: String(lead.message || "").slice(0, 1000),
    consent_lgpd: true, consent_at: lead.consent_at || nowIso(), consent_source: "Página de captura" + (camp ? " (" + camp.name + ")" : ""), custom, created_at: lead.created_at || nowIso() });
  const n = getNiche(nid);
  const c0 = n && n.cadence[0];
  ensureTask(a.id, c0 ? c0.title : "Primeiro contato", 0, c0 ? c0.channel : "WhatsApp");
  return a;
}
const INBOX_KEY = "m14_capture_inbox";
/** Modo local: a página de captura aberta neste mesmo navegador grava aqui. Importa e limpa. */
export function drainCaptureInbox() {
  let list = [];
  try { list = JSON.parse(localStorage.getItem(INBOX_KEY) || "[]"); } catch (e) { list = []; }
  if (!Array.isArray(list) || !list.length) return 0;
  let k = 0;
  list.forEach(l => { if (l && l.consent && ingestLead(l)) k++; });
  try { localStorage.removeItem(INBOX_KEY); } catch (e) { /* ignore */ }
  return k;
}

// ---------- cobranças ----------
export function chargeById(id) { return state.charges.find(c => c.id === id) || null; }
export function nicheCharges(nid) { const id = nid || state.activeNiche; return state.charges.filter(c => c.niche === id); }
export function accountCharges(accountId) { return state.charges.filter(c => c.account_id === accountId).sort((a, b) => String(a.due_date).localeCompare(String(b.due_date))); }
/** Situação calculada: paga, cancelada, vencida (aberta e com vencimento passado) ou aberta. */
export function chargeStatus(c) {
  if (c.status === "paga" || c.status === "cancelada") return c.status;
  return String(c.due_date || "9") < todayIso() ? "vencida" : "aberta";
}
export function upsertCharge(patch) {
  let c = patch.id ? chargeById(patch.id) : null;
  if (c) Object.assign(c, patch, { updated_at: nowIso() });
  else {
    c = Object.assign({ id: uid(), niche: state.activeNiche, account_id: null, series_id: null, installment: null, installments: null, description: "", amount: 0,
      due_date: todayIso(), status: "aberta", method: "pix", payment_url: "", provider: "manual", provider_id: "", paid_at: null, paid_amount: null,
      nfse_number: "", reminders: [], notes: "", created_at: nowIso(), updated_at: nowIso() }, patch);
    if (!c.id) c.id = uid();
    state.charges.push(c);
  }
  save(); trackWrite(pendingCharges, c.id, () => sync.pushCharge(c));
  if (["status", "paid_amount", "paid_at", "nfse_number"].some(k => k in patch)) afterChargeChange(c);
  return c;
}
export function chargeHasOrderHistory(c) {
  return c.status === "paga" || c.paid_at || Number(c.paid_amount) > 0 || c.nfse_number || c.provider_id ||
    items("finEntries").some(e => e.charge_id === c.id) || items("fiscalDocs").some(e => e.charge_id === c.id);
}

export async function deleteCharge(id) {
  const charge = chargeById(id);
  if (!charge) throw new Error("Cobrança indisponível.");
  const orders = state.orders.filter(o => o.charge_id === id);
  if (orders.length && chargeHasOrderHistory(charge)) throw new Error("Esta cobrança já tem registro de pagamento, financeiro, fiscal ou do provedor.");
  await Promise.all([pendingCharges.get(id), ...orders.map(o => pendingOrders.get(o.id))]);
  if (sync.user) await sync.rpc("m14_delete_charge", { p_id: id });
  state.charges = state.charges.filter(c => c.id !== id);
  orders.forEach(removeLocalOrder);
  save();
  if (sync.user) await sync.pull();
}
/** Cria N parcelas mensais (mensalidade). dueDay 1..28; firstMonth "AAAA-MM". */
export function createSeries(o) {
  const series = uid(); const out = [];
  const [y0, m0] = String(o.firstMonth).split("-").map(Number);
  const day = Math.min(28, Math.max(1, Number(o.dueDay) || 10));
  for (let i = 0; i < o.count; i++) {
    const d = new Date(y0, m0 - 1 + i, day);
    const iso = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    out.push(upsertCharge({ niche: o.niche, account_id: o.account_id, series_id: series, installment: i + 1, installments: o.count, description: o.description,
      amount: Number(o.amount) || 0, due_date: iso, method: o.method || "pix", payment_url: o.payment_url || "", ...(o.student_id ? { student_id: o.student_id } : {}) }));
  }
  return out;
}
/** Marca em uso: a da empresa no banco (se houver) ou a salva neste navegador. */
export function currentBrand() {
  const t = sync.user && sync.orgTheme ? sync.orgTheme : state.brand;
  return { color: (t && t.color) || "", logo: (t && t.logo) || "", name: (t && t.name) || (sync.user && sync.orgName) || "" };
}
export function setLocalBrand(patch) { state.brand = Object.assign({ color: "", logo: "", name: "" }, state.brand, patch); save(); }
export function setBillingCfg(patch) { state.billingCfg = Object.assign({}, state.billingCfg, patch); save(); }

// ---------- operação: coleções genéricas ----------
export function items(name) { return state[name] || []; }
export function itemById(name, id) { return (state[name] || []).find(x => x.id === id) || null; }
/** Cria ou atualiza um registro de uma coleção de operação e sincroniza. */
export function putItem(name, patch, defaults) {
  let x = patch.id ? itemById(name, patch.id) : null;
  if (x) Object.assign(x, patch, { updated_at: nowIso() });
  else {
    x = Object.assign({ id: uid(), created_at: nowIso(), updated_at: nowIso() }, defaults || {}, patch);
    if (!x.id) x.id = uid();
    state[name].push(x);
  }
  save();
  if (name === "orders") {
    const snapshot = { ...x };
    const chargeWrite = pendingCharges.get(snapshot.charge_id);
    trackWrite(pendingOrders, x.id, async () => { await chargeWrite; return sync.pushItem(name, snapshot); });
  } else sync.pushItem(name, x);
  return x;
}
export function delItem(name, id) {
  state[name] = state[name].filter(x => x.id !== id);
  save(); sync.deleteItem(name, id);
}

function removeLocalOrder(order) {
  const shortId = String(order.id).replace(/-/g, "").slice(0, 6).toUpperCase();
  const notes = state.activities.filter(a => a.account_id === order.account_id && a.kind === "note");
  const nearby = (a, o) => {
    const elapsed = new Date(a.created_at) - new Date(o.created_at);
    return elapsed >= 0 && elapsed <= 5000;
  };
  const oldOnTrade = order.on_trade && notes.filter(a => a.title === "Pedido On Trade criado" && nearby(a, order));
  const ambiguous = state.orders.some(o => o.id !== order.id && o.account_id === order.account_id && o.on_trade &&
    oldOnTrade?.length === 1 && nearby(oldOnTrade[0], o));
  const sameNumber = state.orders.some(o => o.id !== order.id && o.account_id === order.account_id &&
    String(o.id).replace(/-/g, "").slice(0, 6).toUpperCase() === shortId);
  const remove = new Set(notes.filter(a => a.id === order.id || (!sameNumber && a.title === "Pedido #" + shortId + " criado") ||
    (!ambiguous && oldOnTrade?.length === 1 && a === oldOnTrade[0])).map(a => a.id));
  state.activities = state.activities.filter(a => !remove.has(a.id));
  if (order.status === "entregue") {
    for (const it of order.items || []) {
      const product = itemById("products", it.product_id);
      if (product?.stock != null && product.stock !== "") product.stock = Number(product.stock) + Number(it.qty);
    }
  }
  state.orders = state.orders.filter(o => o.id !== order.id);
}

export async function deleteOrder(id) {
  const order = itemById("orders", id);
  if (!order || order.charge_id) throw new Error("Pedido indisponível para excluir. Se tiver cobrança, exclua em Cobranças.");
  await pendingOrders.get(id);
  if (sync.user) await sync.rpc("m14_delete_order", { p_id: id });
  removeLocalOrder(order);
  save();
  if (sync.user) await sync.pull();
}

export async function linkOrderCharge(order, values) {
  if (order.charge_id || order.status !== "aberto" || !itemById("orders", order.id)) throw new Error("Pedido indisponível para gerar cobrança.");
  if (!sync.user) {
    const charge = upsertCharge(values);
    putItem("orders", { id: order.id, charge_id: charge.id });
    return charge;
  }
  await pendingOrders.get(order.id);
  const charge = await sync.rpc("m14_charge_order", { p_id: order.id, p_due: values.due_date, p_method: values.method });
  order.charge_id = charge.id;
  if (!chargeById(charge.id)) state.charges.push({ ...charge, amount: Number(charge.amount), reminders: charge.reminders || [] });
  save();
  return charge;
}

export function addOrderNote(order, title, notes) {
  const account = accountById(order.account_id);
  if (!account) return;
  const now = nowIso();
  const activity = { id: order.id, account_id: account.id, niche: account.niche, kind: "note",
    channel: "Pedido do CRM", title, notes, done_at: now, created_at: now };
  state.activities.push(activity);
  save();
  trackWrite(pendingOrders, order.id, () => sync.pushActivity(activity));
}

// ---------- cobrança paga → financeiro, pedido e fiscal (espelha os gatilhos do banco; mesmo id da cobrança) ----------
/** Chamar depois de mudar status/valor/NFS-e de uma cobrança. Idempotente. */
export function afterChargeChange(c) {
  if (!c) return;
  const fe = itemById("finEntries", c.id);
  if (c.status === "paga") {
    const due = String(c.due_date || todayIso());
    putItem("finEntries", { id: c.id, kind: "receita", charge_id: c.id, account_id: c.account_id, description: String(c.description || "Recebimento").slice(0, 200),
      amount: Number(c.paid_amount ?? c.amount) || 0, competence: due.slice(0, 7) + "-01", due_date: due, paid_at: String(c.paid_at || todayIso()).slice(0, 10), status: "pago" });
    state.orders.filter(o => o.charge_id === c.id && o.status === "aberto").forEach(o => putItem("orders", { id: o.id, status: "pago" }));
  } else if (fe && fe.status !== "cancelado") {
    putItem("finEntries", { id: fe.id, status: "cancelado" });
    state.orders.filter(o => o.charge_id === c.id && o.status === "pago").forEach(o => putItem("orders", { id: o.id, status: "aberto" }));
  }
  if (c.nfse_number) {
    putItem("fiscalDocs", { id: c.id, kind: "nfse", status: "emitida", number: c.nfse_number, account_id: c.account_id, charge_id: c.id,
      amount: Number(c.paid_amount ?? c.amount) || 0, issued_at: (itemById("fiscalDocs", c.id) || {}).issued_at || nowIso(), provider: "manual" });
  }
}

// ---------- backup ----------
const SECRET_RE = /(api_?key|gemini|supabase_?key|anon_?key|service_?role|access_?token|refresh_?token|secret|password|senha)/i;
export function exportBackup() {
  const clone = JSON.parse(JSON.stringify(state));
  (function scrub(o) { if (!o || typeof o !== "object") return; Object.keys(o).forEach(k => { if (SECRET_RE.test(k)) delete o[k]; else scrub(o[k]); }); })(clone);
  return clone;
}
/** Ids vão em atributos HTML (data-open="..."): só aceita letras, números e - _ . : (uuid e ids locais). */
const SAFE_ID = /^[A-Za-z0-9_.:-]{1,80}$/;
export function safeRows(list) { return (Array.isArray(list) ? list : []).filter(x => x && typeof x === "object" && SAFE_ID.test(String(x.id || ""))); }
function cleanBackup(obj) {
  const o = Object.assign({}, obj);
  ["accounts", "activities", "campaigns", "charges", "customNiches"].concat(Object.keys(COLLECTIONS)).forEach(k => { if (Array.isArray(o[k])) o[k] = safeRows(o[k]); });
  return o;
}
export function importBackup(obj, mode) {
  if (!obj || !Array.isArray(obj.accounts)) throw new Error("Arquivo sem contas");
  obj = cleanBackup(obj);
  if (mode === "replace") {
    state.accounts = obj.accounts; state.activities = obj.activities || [];
  } else {
    const ids = new Set(state.accounts.map(a => a.id));
    obj.accounts.forEach(a => { if (!ids.has(a.id)) state.accounts.push(a); });
    const aids = new Set(state.activities.map(a => a.id));
    (obj.activities || []).forEach(a => { if (!aids.has(a.id)) state.activities.push(a); });
  }
  ["campaigns", "charges"].concat(Object.keys(COLLECTIONS)).forEach(k => {
    if (!Array.isArray(obj[k])) return;
    if (mode === "replace") state[k] = obj[k];
    else { const ids = new Set(state[k].map(x => x.id)); obj[k].forEach(x => { if (!ids.has(x.id)) state[k].push(x); }); }
  });
  if (obj.nicheOverrides) state.nicheOverrides = Object.assign({}, state.nicheOverrides, obj.nicheOverrides);
  if (Array.isArray(obj.customNiches)) {
    const ids = new Set(state.customNiches.map(n => n.id));
    obj.customNiches.forEach(n => { if (!ids.has(n.id)) state.customNiches.push(n); });
  }
  saveNow();
}

// ---------- Supabase (opcional) ----------
const ACC_COLS = ["id", "niche", "name", "legal_name", "cnpj", "cnae", "segment", "city", "uf", "address", "phone", "email", "website", "instagram",
  "contact_name", "contact_role", "stage", "qty", "unit_value", "competitor", "source", "tags", "notes", "custom", "lost_reason",
  "consent_lgpd", "consent_at", "consent_source", "whatsapp_optin", "whatsapp_optin_at", "whatsapp_optin_source", "birth_date", "won_at", "lost_at", "last_touch_at", "created_at", "updated_at"];
const ACT_COLS = ["id", "account_id", "niche", "kind", "title", "due_date", "done_at", "channel", "notes", "created_at"];
const CAMP_COLS = ["id", "niche", "name", "channel", "status", "start_date", "end_date", "budget", "token", "page", "created_at", "updated_at"];
const CHG_COLS = ["id", "niche", "account_id", "series_id", "installment", "installments", "description", "amount", "due_date", "status", "method", "payment_url",
  "provider", "provider_id", "paid_at", "paid_amount", "nfse_number", "reminders", "notes", "student_id", "created_at", "updated_at"];
/** Tabelas da migração 02 podem ainda não existir no banco: nesse caso seguimos sem elas. */
function missingTable(err) { return err && (err.code === "42P01" || err.code === "PGRST205" || /does not exist|Could not find the table/i.test(err.message || "")); }
function pick(o, cols) {
  const r = {}; cols.forEach(c => { if (o[c] !== undefined) r[c] = o[c] === "" && /(_at|_date)$/.test(c) ? null : o[c]; }); return r;
}

export const sync = {
  client: null, user: null, status: "local", lastError: "", listeners: [],
  cfg() {
    let c = {}; try { c = JSON.parse(localStorage.getItem(SB_CFG_KEY) || "{}"); } catch (e) { c = {}; }
    // conexão padrão do projeto só no site publicado (https); em localhost e nos testes segue local
    if ((!c.url || !c.key) && typeof location !== "undefined" && location.protocol === "https:") return { url: c.url || DEFAULT_SB.url, key: c.key || DEFAULT_SB.key };
    return c;
  },
  setCfg(c) { localStorage.setItem(SB_CFG_KEY, JSON.stringify({ url: String(c.url || "").trim().replace(/\/+$/, "").replace(/\/rest\/v1$/i, ""), key: String(c.key || "").trim() })); this.client = null; },
  onChange(fn) { this.listeners.push(fn); },
  emit(status, err) { this.status = status; this.lastError = err || ""; this.listeners.forEach(f => { try { f(status, err); } catch (e) { /* ignore */ } }); },
  configured() { const c = this.cfg(); return !!(c.url && c.key); },
  async getClient() {
    if (this.client) return this.client;
    const c = this.cfg(); if (!c.url || !c.key) return null;
    if (/service_role/i.test(c.key) || /^sb_secret_/i.test(c.key)) throw new Error("Use a chave pública (anon/publishable), nunca a service_role/secret.");
    const mod = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm");
    this.client = mod.createClient(c.url, c.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: "m14-crm-auth" } });
    this.client.auth.onAuthStateChange(ev => { if (ev === "PASSWORD_RECOVERY") { this.recovery = true; this.emit("recovery"); } });
    return this.client;
  },
  async restore() {
    if (!this.configured()) { this.emit("local"); return null; }
    try {
      const cl = await this.getClient();
      const { data } = await cl.auth.getSession();
      this.user = data && data.session ? data.session.user : null;
      if (this.user) { await this.pull(); } else this.emit("login");
      return this.user;
    } catch (e) { this.emit("erro", e.message || String(e)); return null; }
  },
  async signIn(email, password) {
    const cl = await this.getClient(); if (!cl) throw new Error("Configure a URL e a chave do Supabase.");
    const { data, error } = await cl.auth.signInWithPassword({ email, password });
    if (error) throw error;
    this.user = data.user; await this.pull(); return data.user;
  },
  async signUp(email, password) {
    const cl = await this.getClient(); if (!cl) throw new Error("Configure a URL e a chave do Supabase.");
    if (String(password || "").length < 8) throw new Error("Use uma senha com pelo menos 8 caracteres.");
    const { data, error } = await cl.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
    if (error) throw error; return data;
  },
  /** E-mail com link para criar senha nova. O endereço do app precisa estar em Authentication > URL Configuration > Redirect URLs. */
  async resetPassword(email) {
    const cl = await this.getClient(); if (!cl) throw new Error("Configure a URL e a chave do Supabase.");
    const { error } = await cl.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    if (error) throw error;
  },
  async updatePassword(password) {
    const cl = await this.getClient(); if (!cl) throw new Error("Sem conexão com o banco.");
    if (String(password || "").length < 8) throw new Error("Use uma senha com pelo menos 8 caracteres.");
    const { error } = await cl.auth.updateUser({ password });
    if (error) throw error; this.recovery = false;
  },
  /** Chamada genérica a uma função do banco (RPC). Lança erro com a mensagem do banco. */
  async rpc(name, args) {
    const cl = await this.getClient(); if (!cl || !this.user) throw new Error("Entre no banco primeiro.");
    const r = await cl.rpc(name, args || {});
    if (r.error) throw r.error;
    return r.data;
  },
  async table(fn) {
    const cl = await this.getClient(); if (!cl || !this.user) throw new Error("Entre no banco primeiro.");
    const r = await fn(cl);
    if (r.error) throw r.error;
    return r.data;
  },
  // equipe e convites (migração 08)
  orgMembers() { return this.rpc("m14_org_members"); },
  setMemberAccess(userId, cargo, perms) { return this.rpc("m14_set_member_access", { p_user: userId, p_cargo: cargo || "", p_perms: perms }); },
  setMemberRole(userId, role) { return this.rpc("m14_set_member_role", { p_user: userId, p_role: role }); },
  removeMember(userId) { return this.rpc("m14_remove_member", { p_user: userId }); },
  listInvites() { return this.table(cl => cl.from("m14_invites").select("id,email,role,staff_id,expires_at,accepted_at,created_at").is("accepted_at", null).order("created_at", { ascending: false })); },
  createInvite(email, role, staffId, cargo, perms) { return this.table(cl => cl.from("m14_invites").insert(Object.assign({ email, role, staff_id: staffId || null }, cargo ? { cargo } : {}, perms ? { perms } : {})).select("id,email,role").single()); },
  deleteInvite(id) { return this.table(cl => cl.from("m14_invites").delete().eq("id", id)); },
  setOrgTheme(theme) { return this.rpc("m14_set_org_theme", { p_theme: theme }).then(() => { this.orgTheme = theme; }); },
  platformCreateOrg(o) { return this.rpc("m14_platform_create_org", { p_name: o.name, p_slug: o.slug, p_niche: o.niche, p_owner_email: o.email, p_theme: o.theme || {}, p_plan: o.plan || "piloto", p_fee: o.fee ?? null }); },
  platformUpdateOrg(id, patch) { return this.rpc("m14_platform_update_org", { p_org: id, p_patch: patch }); },
  platformInvite(id, email, role) { return this.rpc("m14_platform_invite", { p_org: id, p_email: email, p_role: role || "owner" }); },
  async signOut() {
    const cl = await this.getClient(); if (cl) await cl.auth.signOut();
    this.user = null; this.role = ""; this.perms = null; this.cargo = ""; this.matricula = ""; this.platformAdmin = false; this.orgTheme = null; this.orgName = ""; this.emit("login");
  },
  /** Repete uma leitura se a API rejeitar a sessão. Gravações seguem o fluxo normal. */
  async readWithSession(cl, read) {
    const first = await read();
    const responses = Array.isArray(first) ? first : [first];
    const userId = this.user?.id;
    if (!userId || !responses.some(r => r?.status === 401)) return first;
    const { data, error } = await cl.auth.refreshSession();
    if (error || !data?.session || data.session.user?.id !== userId || this.user?.id !== userId) return first;
    return read();
  },
  /** Baixa tudo do usuário. Se o banco estiver vazio e houver dados locais, mantém os locais (o usuário pode enviar com pushAll). */
  async pull() {
    const cl = await this.getClient(); if (!cl || !this.user) return false;
    this.emit("sincronizando");
    const [acc, act, nc] = await this.readWithSession(cl, () => Promise.all([
      cl.from("m14_accounts").select("*"),
      cl.from("m14_activities").select("*"),
      cl.from("m14_niche_configs").select("*")
    ]));
    const err = acc.error || act.error || nc.error;
    if (err) { this.emit("erro", err.message); return false; }
    this.remoteEmpty = !(acc.data || []).length && !(act.data || []).length;   // banco ainda sem contas: dá para oferecer a importação deste navegador
    const [cp, ch] = await Promise.all([cl.from("m14_campaigns").select("*"), cl.from("m14_charges").select("*")]);
    this.v2 = !missingTable(cp.error) && !missingTable(ch.error);
    if (this.v2 && !cp.error && !ch.error && (!this.remoteEmpty || cp.data.length || ch.data.length)) {
      state.campaigns = cp.data.map(r => { delete r.user_id; r.page = r.page || {}; return r; });
      state.charges = ch.data.map(r => { delete r.user_id; r.reminders = r.reminders || []; r.amount = Number(r.amount) || 0; return r; });
    }
    if (acc.data.length || act.data.length) {
      state.accounts = acc.data.map(r => { delete r.user_id; r.custom = r.custom || {}; return r; });
      state.activities = act.data.map(r => { delete r.user_id; return r; });
    }
    await this.pullOps(cl);
    (nc.data || []).forEach(r => {
      if (r.is_custom) { const i = state.customNiches.findIndex(n => n.id === r.niche_id); if (i >= 0) state.customNiches[i] = r.config; else state.customNiches.push(r.config); }
      else state.nicheOverrides[r.niche_id] = r.config;
    });
    saveNow();
    this.emit("online");
    return true;
  },
  /** Tabelas de operação (migrações 04/06). Se não existirem no banco, o app segue só local para elas. */
  async pullOps(cl) {
    await this.pullRole(cl);
    const names = Object.keys(COLLECTIONS);
    const res = await Promise.all(names.map(k => cl.from(COLLECTIONS[k].table).select("*")));
    const items = await cl.from("m14_order_items").select("*");
    this.v3 = !res.some((r, i) => !COLLECTIONS[names[i]].v4 && missingTable(r.error));
    this.v4 = !res.some((r, i) => COLLECTIONS[names[i]].v4 && missingTable(r.error));
    if (!this.v3) return;
    const any = res.some(r => !r.error && r.data.length);
    if (!any && this.remoteEmpty) return;   // banco vazio: mantém os dados locais (Enviar tudo os sobe)
    names.forEach((k, i) => {
      if (res[i].error) return;
      state[k] = res[i].data.map(r => { delete r.user_id; delete r.org_id; ["price", "cost", "amount", "total", "stock", "weekly_hours"].forEach(f => { if (r[f] != null) r[f] = Number(r[f]); }); return r; });
    });
    if (!items.error) {
      const by = {}; items.data.forEach(it => { (by[it.order_id] = by[it.order_id] || []).push({ id: it.id, product_id: it.product_id, description: it.description, qty: Number(it.qty), unit_price: Number(it.unit_price) }); });
      state.orders.forEach(o => { o.items = by[o.id] || []; });
    }
  },
  /** Papel do usuário na empresa (owner/admin/member/professor) e se é administrador da plataforma (Hub M14). */
  async pullRole(cl) {
    this.role = ""; this.perms = null; this.cargo = ""; this.matricula = ""; this.platformAdmin = false; this.orgTheme = null; this.orgName = ""; this.invitesAccepted = 0;
    try {
      const acc = await cl.rpc("m14_accept_invites");            // convites pendentes para o e-mail confirmado deste login
      if (!acc.error && acc.data) this.invitesAccepted = Number(acc.data.accepted) || 0;
      const me = await cl.from("m14_members").select("org_id,role,perms,cargo,matricula").eq("user_id", this.user.id);
      if (me.error && /perms|cargo|matricula/.test(me.error.message || "")) { const old = await cl.from("m14_members").select("org_id,role").eq("user_id", this.user.id); if (!old.error) me.data = old.data; }   // banco sem a migração 11
      if (me.data && me.data.length) { const r = me.data[0]; this.role = r.role; this.orgId = r.org_id; this.perms = r.perms || null; this.cargo = r.cargo || ""; this.matricula = r.matricula || ""; }
      if (this.orgId) {
        const o = await cl.from("m14_orgs").select("name,theme").eq("id", this.orgId).maybeSingle();
        if (!o.error && o.data) { this.orgTheme = o.data.theme || {}; this.orgName = o.data.name || ""; }
      }
      const pa = await cl.rpc("m14_is_platform_admin");
      this.platformAdmin = !pa.error && pa.data === true;
    } catch (e) { /* banco antigo sem multiempresa: segue sem papel */ }
  },
  /** Visão consolidada de todas as empresas (só administrador da plataforma; o banco recusa os demais). */
  async platformOverview() {
    const cl = await this.getClient(); if (!cl || !this.user) throw new Error("Entre no Supabase primeiro.");
    const r = await cl.rpc("m14_platform_overview");
    if (r.error) throw r.error;
    return r.data || [];
  },
  rowFor(name, x) {
    const C = COLLECTIONS[name]; let cols = C.cols;
    if (this.v4 === false && C.v4cols) cols = cols.filter(c => !C.v4cols.includes(c));
    return pick(x, cols);
  },
  async pushAll() {
    const cl = await this.getClient(); if (!cl || !this.user) throw new Error("Entre no Supabase primeiro.");
    this.emit("sincronizando");
    if (state.accounts.length) { const r = await cl.from("m14_accounts").upsert(state.accounts.map(a => pick(a, ACC_COLS))); if (r.error) { this.emit("erro", r.error.message); throw r.error; } }
    const activities = state.activities.filter(a => a.channel !== "Pedido do CRM");
    if (activities.length) { const r = await cl.from("m14_activities").upsert(activities.map(a => pick(a, ACT_COLS))); if (r.error) { this.emit("erro", r.error.message); throw r.error; } }
    if (this.v2 !== false) {
      if (state.campaigns.length) { const r = await cl.from("m14_campaigns").upsert(state.campaigns.map(a => pick(a, CAMP_COLS))); if (r.error && !missingTable(r.error)) { this.emit("erro", r.error.message); throw r.error; } }
      if (state.charges.length) { const r = await cl.from("m14_charges").upsert(state.charges.map(a => pick(a, CHG_COLS))); if (r.error && !missingTable(r.error)) { this.emit("erro", r.error.message); throw r.error; } }
    }
    const orderNotes = state.activities.filter(a => a.channel === "Pedido do CRM");
    if (this.v3 !== false && orderNotes.length) {
      const r = await cl.from("m14_activities").upsert(orderNotes.map(a => pick(a, ACT_COLS)));
      if (r.error) { this.emit("erro", r.error.message); throw r.error; }
    }
    if (this.v3 !== false) {
      for (const k of Object.keys(COLLECTIONS)) {
        const C = COLLECTIONS[k];
        if (!state[k].length || (C.v4 && this.v4 === false)) continue;
        const r = await cl.from(C.table).upsert(state[k].map(x => this.rowFor(k, x)), C.conflict ? { onConflict: C.conflict } : undefined);
        if (r.error) { if (missingTable(r.error)) { if (C.v4) { this.v4 = false; continue; } this.v3 = false; break; } this.emit("erro", r.error.message); throw r.error; }
        if (k === "orders") for (const o of state.orders) await this.pushOrderItems(cl, o);
      }
    }
    for (const id of Object.keys(state.nicheOverrides)) await this.pushNiche(id);
    for (const n of state.customNiches) await this.pushNiche(n.id);
    this.emit("online");
  },
  /** Executa uma gravação no banco. Devolve true (gravou ou modo local) ou false (erro, já avisado em emit). */
  async run(fn) {
    if (!this.user) return true;
    try { const cl = await this.getClient(); const r = await fn(cl); if (r && r.error) { this.emit("erro", r.error.message); return false; } if (this.status !== "online") this.emit("online"); return true; }
    catch (e) { this.emit("erro", e.message || String(e)); return false; }
  },
  pushAccount(a) { return this.run(cl => cl.from("m14_accounts").upsert(pick(a, ACC_COLS))); },
  deleteAccount(id) { return this.run(cl => cl.from("m14_accounts").delete().eq("id", id)); },
  pushActivity(a) { return this.run(cl => cl.from("m14_activities").upsert(pick(a, ACT_COLS))); },
  deleteActivity(id) { return this.run(cl => cl.from("m14_activities").delete().eq("id", id)); },
  pushNiche(id) {
    const custom = state.customNiches.find(n => n.id === id);
    const config = custom || state.nicheOverrides[id];
    if (!config) return this.run(cl => cl.from("m14_niche_configs").delete().eq("niche_id", id));
    // Banco M14 Plataforma (multiempresa): config única por empresa (org_id,niche_id; org_id vem do gatilho).
    // Banco antigo (um usuário): (user_id,niche_id). Tenta o novo e cai no antigo se a restrição não existir (42P10).
    const row = { niche_id: id, is_custom: !!custom, config };
    return this.run(async cl => {
      const r = await cl.from("m14_niche_configs").upsert(row, { onConflict: "org_id,niche_id" });
      if (r.error && (r.error.code === "42P10" || /org_id/.test(r.error.message || ""))) return cl.from("m14_niche_configs").upsert(row, { onConflict: "user_id,niche_id" });
      return r;
    });
  },
  deleteNiche(id) { return this.run(cl => cl.from("m14_niche_configs").delete().eq("niche_id", id)); },
  runV2(fn) { if (this.v2 === false) return; return this.run(fn); },
  pushCampaign(c) { return this.runV2(cl => cl.from("m14_campaigns").upsert(pick(c, CAMP_COLS))); },
  deleteCampaign(id) { return this.runV2(cl => cl.from("m14_campaigns").delete().eq("id", id)); },
  pushCharge(c) { return this.runV2(cl => cl.from("m14_charges").upsert(pick(c, CHG_COLS))); },
  deleteCharge(id) { return this.runV2(cl => cl.from("m14_charges").delete().eq("id", id)); },
  async pushOrderItems(cl, o) {
    const list = (o.items || []).map(it => pick(Object.assign({ order_id: o.id }, it), ITEM_COLS));
    const keep = list.map(x => x.id);
    let r = await cl.from("m14_order_items").delete().eq("order_id", o.id).not("id", "in", "(" + (keep.length ? keep.join(",") : "00000000-0000-0000-0000-000000000000") + ")");
    if (r.error) return r;
    if (list.length) r = await cl.from("m14_order_items").upsert(list);
    return r;
  },
  pushItem(name, x) {
    if (this.v3 === false) return;
    const C = COLLECTIONS[name]; if (!C || (C.v4 && this.v4 === false)) return;
    return this.run(async cl => {
      const r = await cl.from(C.table).upsert(this.rowFor(name, x), C.conflict ? { onConflict: C.conflict } : undefined);
      if (r.error || name !== "orders") return r;
      return this.pushOrderItems(cl, x);
    });
  },
  deleteItem(name, id) { if (this.v3 === false) return; const C = COLLECTIONS[name]; if (C && !(C.v4 && this.v4 === false)) return this.run(cl => cl.from(C.table).delete().eq("id", id)); }
};
