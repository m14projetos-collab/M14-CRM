// M14 CRM — Estado local (localStorage) + sincronização opcional com Supabase.
// Local-first: tudo funciona sem banco. Com login no Supabase, cada mudança vira upsert por linha.
import { NICHES, hydrateNiche } from "./niches.js";

const STORAGE_KEY = "m14_crm_v1";
const SB_CFG_KEY = "m14_crm_supabase";

export const state = {
  version: 1,
  activeNiche: "restaurantes",
  profile: { name: "", company: "M14", phone: "" },
  accounts: [],
  activities: [],
  nicheOverrides: {},   // { [nicheId]: { ...campos editados no Estúdio de nichos } }
  customNiches: []      // nichos criados pelo usuário (duplicados ou em branco)
};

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
        accounts: Array.isArray(s.accounts) ? s.accounts : [],
        activities: Array.isArray(s.activities) ? s.activities : [],
        nicheOverrides: s.nicheOverrides && typeof s.nicheOverrides === "object" ? s.nicheOverrides : {},
        customNiches: Array.isArray(s.customNiches) ? s.customNiches : []
      });
    }
  } catch (e) { /* armazenamento corrompido: começa vazio */ }
  if (!getNiche(state.activeNiche)) state.activeNiche = NICHES[0].id;
}
export function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* cota cheia */ }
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
  save(); sync.pushAccount(a);
  return a;
}
export function deleteAccount(id) {
  state.accounts = state.accounts.filter(a => a.id !== id);
  const acts = state.activities.filter(x => x.account_id === id).map(x => x.id);
  state.activities = state.activities.filter(x => x.account_id !== id);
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

// ---------- backup ----------
const SECRET_RE = /(api_?key|gemini|supabase_?key|anon_?key|service_?role|access_?token|refresh_?token|secret|password|senha)/i;
export function exportBackup() {
  const clone = JSON.parse(JSON.stringify(state));
  (function scrub(o) { if (!o || typeof o !== "object") return; Object.keys(o).forEach(k => { if (SECRET_RE.test(k)) delete o[k]; else scrub(o[k]); }); })(clone);
  return clone;
}
export function importBackup(obj, mode) {
  if (!obj || !Array.isArray(obj.accounts)) throw new Error("Arquivo sem contas");
  if (mode === "replace") {
    state.accounts = obj.accounts; state.activities = obj.activities || [];
  } else {
    const ids = new Set(state.accounts.map(a => a.id));
    obj.accounts.forEach(a => { if (!ids.has(a.id)) state.accounts.push(a); });
    const aids = new Set(state.activities.map(a => a.id));
    (obj.activities || []).forEach(a => { if (!aids.has(a.id)) state.activities.push(a); });
  }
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
  "consent_lgpd", "consent_at", "consent_source", "birth_date", "won_at", "lost_at", "last_touch_at", "created_at", "updated_at"];
const ACT_COLS = ["id", "account_id", "niche", "kind", "title", "due_date", "done_at", "channel", "notes", "created_at"];
function pick(o, cols) {
  const r = {}; cols.forEach(c => { if (o[c] !== undefined) r[c] = o[c] === "" && /(_at|_date)$/.test(c) ? null : o[c]; }); return r;
}

export const sync = {
  client: null, user: null, status: "local", lastError: "", listeners: [],
  cfg() { try { return JSON.parse(localStorage.getItem(SB_CFG_KEY) || "{}"); } catch (e) { return {}; } },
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
    const { data, error } = await cl.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
    if (error) throw error; return data;
  },
  async signOut() {
    const cl = await this.getClient(); if (cl) await cl.auth.signOut();
    this.user = null; this.emit("login");
  },
  /** Baixa tudo do usuário. Se o banco estiver vazio e houver dados locais, mantém os locais (o usuário pode enviar com pushAll). */
  async pull() {
    const cl = await this.getClient(); if (!cl || !this.user) return;
    this.emit("sincronizando");
    const [acc, act, nc] = await Promise.all([
      cl.from("m14_accounts").select("*"),
      cl.from("m14_activities").select("*"),
      cl.from("m14_niche_configs").select("*")
    ]);
    const err = acc.error || act.error || nc.error;
    if (err) { this.emit("erro", err.message); return; }
    if (acc.data.length || act.data.length) {
      state.accounts = acc.data.map(r => { delete r.user_id; r.custom = r.custom || {}; return r; });
      state.activities = act.data.map(r => { delete r.user_id; return r; });
    }
    (nc.data || []).forEach(r => {
      if (r.is_custom) { const i = state.customNiches.findIndex(n => n.id === r.niche_id); if (i >= 0) state.customNiches[i] = r.config; else state.customNiches.push(r.config); }
      else state.nicheOverrides[r.niche_id] = r.config;
    });
    saveNow();
    this.emit("online");
  },
  async pushAll() {
    const cl = await this.getClient(); if (!cl || !this.user) throw new Error("Entre no Supabase primeiro.");
    this.emit("sincronizando");
    if (state.accounts.length) { const r = await cl.from("m14_accounts").upsert(state.accounts.map(a => pick(a, ACC_COLS))); if (r.error) { this.emit("erro", r.error.message); throw r.error; } }
    if (state.activities.length) { const r = await cl.from("m14_activities").upsert(state.activities.map(a => pick(a, ACT_COLS))); if (r.error) { this.emit("erro", r.error.message); throw r.error; } }
    for (const id of Object.keys(state.nicheOverrides)) await this.pushNiche(id);
    for (const n of state.customNiches) await this.pushNiche(n.id);
    this.emit("online");
  },
  async run(fn) {
    if (!this.user) return;
    try { const cl = await this.getClient(); const r = await fn(cl); if (r && r.error) this.emit("erro", r.error.message); else if (this.status !== "online") this.emit("online"); }
    catch (e) { this.emit("erro", e.message || String(e)); }
  },
  pushAccount(a) { return this.run(cl => cl.from("m14_accounts").upsert(pick(a, ACC_COLS))); },
  deleteAccount(id) { return this.run(cl => cl.from("m14_accounts").delete().eq("id", id)); },
  pushActivity(a) { return this.run(cl => cl.from("m14_activities").upsert(pick(a, ACT_COLS))); },
  deleteActivity(id) { return this.run(cl => cl.from("m14_activities").delete().eq("id", id)); },
  pushNiche(id) {
    const custom = state.customNiches.find(n => n.id === id);
    const config = custom || state.nicheOverrides[id];
    if (!config) return this.run(cl => cl.from("m14_niche_configs").delete().eq("niche_id", id));
    return this.run(cl => cl.from("m14_niche_configs").upsert({ niche_id: id, is_custom: !!custom, config }, { onConflict: "user_id,niche_id" }));
  },
  deleteNiche(id) { return this.run(cl => cl.from("m14_niche_configs").delete().eq("niche_id", id)); }
};
