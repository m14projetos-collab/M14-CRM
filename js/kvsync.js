// M14 CRM — dados que antes só ficavam no navegador (leads captados, metas, fila e histórico dos agentes, preferências)
// agora também vão para o banco (tabela m14_kv, migração 10), por empresa. Funciona por cima do localStorage:
//   - toda gravação de uma chave da lista abaixo é marcada como "pendente" e enviada em segundos;
//   - ao entrar, baixa as chaves do banco; o que só existe aqui é enviado (importação única, sem perder nada);
//   - conflito: se esta aba mexeu e o banco também, vale o que está nesta aba (e a cópia do banco fica em m14_kvbak_*);
//   - sem a migração 10 ou sem login, nada muda: segue só local.
// Segredos (chave de IA, etc.) NUNCA entram na lista.
import { sync, state, saveNow } from "./store.js";

export const KV_PREFIXES = ["m14_leadpool_", "m14_goals", "m14_lead_prefs", "m14_agent_queue_", "m14_agent_audit_", "m14_agent_cfg", "m14_agent_auto_",
  "m14_cnpj_lote_", "m14_cnpj_auto_", "m14_os_cfg", "m14_cmv_fichas", "m14_carteira_cfg", "m14_auto_cfg", "m14_crm_prospect_prefs", "m14_email_provider", "m14_import_", "m14_desafio_", "m14_eventos_", "m14_vendas_", "m14_estoque_", "m14_fin_", "m14_tags_", "m14_views_", "m14_merge_log_"];
const ROUTE_KEY = "m14_route_state";   // roteiro e metas de visita (vivem dentro do estado principal)
const META_KEY = "m14_kv_meta";
export const isSyncKey = k => typeof k === "string" && !/key$|secret|token|senha|password/i.test(k) && KV_PREFIXES.some(p => k === p || k.startsWith(p));

const raw = { set: Storage.prototype.setItem, rem: Storage.prototype.removeItem, get: Storage.prototype.getItem };
const getLS = k => raw.get.call(localStorage, k);
const setLS = (k, v) => raw.set.call(localStorage, k, v);
const remLS = k => raw.rem.call(localStorage, k);
const readMeta = () => { try { return JSON.parse(getLS(META_KEY) || "{}"); } catch (e) { return {}; } };
const writeMeta = m => setLS(META_KEY, JSON.stringify(m));
const toRemote = s => { try { return JSON.parse(s); } catch (e) { return { _raw: String(s) }; } };
const toLocal = v => (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 1 && typeof v._raw === "string") ? v._raw : JSON.stringify(v);
const routeSnapshot = () => JSON.stringify({ routePlans: state.routePlans || {}, routeGoals: state.routeGoals || {}, routeMode: state.routeMode || "walking" });
const missing = e => !!e && (e.code === "42P01" || e.code === "PGRST205" || /does not exist|schema cache/i.test(e.message || ""));

export const kv = {
  available: null,        // null = ainda não testou; false = migração 10 não aplicada
  applying: false, timer: null, flushing: false, lastPull: 0, lastError: "", lastSync: 0, onApplied: null,
  installed: false,
  active() { return !!(sync.user && this.available !== false); },
  pending() { const m = readMeta(); return Object.keys(m).filter(k => m[k] && m[k].dirty).length; },
  install() {
    if (this.installed) return; this.installed = true;
    const self = this;
    Storage.prototype.setItem = function (k, v) { raw.set.call(this, k, v); if (this === localStorage && !self.applying && isSyncKey(k)) self.mark(k, false); };
    Storage.prototype.removeItem = function (k) { raw.rem.call(this, k); if (this === localStorage && !self.applying && isSyncKey(k)) self.mark(k, true); };
    const origPull = sync.pull.bind(sync);
    sync.pull = async function () {
      if (!await origPull()) return false;
      try {
        await self.pullAll();
        return true;
      } catch (e) {
        self.lastError = e.message || String(e);
        sync.emit("erro", self.lastError);
        return false;
      }
    };
    sync.afterSave = () => self.touchRoute();
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && self.active() && Date.now() - self.lastPull > 120000) self.pullAll().catch(() => {}); });
    window.addEventListener("pagehide", () => { if (self.active()) self.flush().catch(() => {}); });
  },
  mark(k, del) {
    const m = readMeta(); m[k] = Object.assign({ ts: null }, m[k], { dirty: true, del: !!del }); writeMeta(m);
    this.schedule();
  },
  touchRoute() {
    if (!sync.user) return;
    const snap = routeSnapshot(), m = readMeta();
    if (m[ROUTE_KEY] && m[ROUTE_KEY].hash === snap) return;
    if (snap === JSON.stringify({ routePlans: {}, routeGoals: {}, routeMode: "walking" }) && !m[ROUTE_KEY]) return;   // nada para guardar ainda
    m[ROUTE_KEY] = Object.assign({ ts: null }, m[ROUTE_KEY], { dirty: true, del: false }); writeMeta(m);
    this.schedule();
  },
  schedule() { if (!this.active()) return; clearTimeout(this.timer); this.timer = setTimeout(() => this.flush().catch(() => {}), 1500); },
  /** Envia as chaves pendentes. Erro de rede: mantém pendente e tenta de novo na próxima gravação. */
  async flush() {
    if (!this.active() || this.flushing) return 0;
    this.flushing = true; let sent = 0;
    try {
      const cl = await sync.getClient(); if (!cl) return 0;
      const m = readMeta();
      for (const k of Object.keys(m)) {
        if (!m[k] || !m[k].dirty) continue;
        const isRoute = k === ROUTE_KEY, snap = isRoute ? routeSnapshot() : null;
        const local = isRoute ? snap : getLS(k);
        let r;
        if (local == null) r = await cl.from("m14_kv").delete().eq("key", k);
        else r = await cl.from("m14_kv").upsert({ key: k, value: toRemote(local) }, { onConflict: "org_id,key" }).select("updated_at").maybeSingle();
        if (r.error) {
          if (missing(r.error)) { this.available = false; return sent; }
          if (r.error.code === "42501" || /row-level security/i.test(r.error.message || "")) {   // sem permissão nesta área: não insiste (fica só neste navegador)
            const cur = readMeta(); cur[k] = { ts: null, dirty: false, denied: true }; writeMeta(cur); continue;
          }
          this.lastError = r.error.message; return sent;
        }
        const cur = readMeta();
        if (local == null) delete cur[k]; else cur[k] = { ts: r.data && r.data.updated_at || null, dirty: false, hash: isRoute ? snap : undefined };
        writeMeta(cur); sent++; this.lastSync = Date.now(); this.lastError = "";
      }
    } finally { this.flushing = false; }
    return sent;
  },
  /** Baixa o que há no banco e envia o que só existe aqui. Devolve { baixou, enviou }. */
  async pullAll() {
    if (!sync.user) return { baixou: 0, enviou: 0 };
    const cl = await sync.getClient(); if (!cl) return { baixou: 0, enviou: 0 };
    const res = await sync.readWithSession(cl, () => cl.from("m14_kv").select("key,value,updated_at"));
    if (res.error) {
      this.lastError = res.error.message;
      if (missing(res.error)) { this.available = false; return { baixou: 0, enviou: 0, semMigracao: true }; }
      throw res.error;
    }
    this.lastError = "";
    this.available = true; this.lastPull = Date.now();
    const m = readMeta(); let baixou = 0; const seen = new Set();
    this.applying = true;
    try {
      for (const r of res.data || []) {
        seen.add(r.key);
        const me = m[r.key];
        if (r.key === ROUTE_KEY) {
          if (me && me.dirty) continue;
          if (me && me.ts === r.updated_at) continue;
          const v = r.value || {};
          if (v.routePlans) state.routePlans = v.routePlans; if (v.routeGoals) state.routeGoals = v.routeGoals; if (v.routeMode) state.routeMode = v.routeMode;
          saveNow(); m[r.key] = { ts: r.updated_at, dirty: false, hash: routeSnapshot() }; baixou++; continue;
        }
        if (!isSyncKey(r.key)) continue;
        const local = getLS(r.key);
        if (me && me.dirty) continue;                                        // mexi aqui e ainda não enviei: vale o daqui
        if (local != null && !me) { setLS("m14_kvbak_" + r.key, local); }    // primeira vez e os dois têm: banco vale, cópia fica guardada
        else if (me && me.ts === r.updated_at) continue;                     // nada mudou
        setLS(r.key, toLocal(r.value)); m[r.key] = { ts: r.updated_at, dirty: false }; baixou++;
      }
    } finally { this.applying = false; }
    // o que só existe aqui (importação única) vira pendente
    let enviou = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (isSyncKey(k) && !seen.has(k) && !(m[k] && (m[k].denied || (m[k].dirty && m[k].del)))) { m[k] = Object.assign({ ts: null }, m[k], { dirty: true, del: false }); enviou++; }
    }
    if (!seen.has(ROUTE_KEY) && routeSnapshot() !== JSON.stringify({ routePlans: {}, routeGoals: {}, routeMode: "walking" })) { m[ROUTE_KEY] = Object.assign({ ts: null }, m[ROUTE_KEY], { dirty: true, del: false }); enviou++; }
    writeMeta(m);
    if (baixou && typeof this.onApplied === "function") { try { this.onApplied(baixou); } catch (e) { /* ignore */ } }
    if (enviou || this.pending()) await this.flush();
    return { baixou, enviou };
  },
  /** Para o botão "enviar tudo": marca todas as chaves locais como pendentes e envia. */
  async pushAllKeys() {
    if (!sync.user) throw new Error("Entre no banco primeiro.");
    const m = readMeta();
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (isSyncKey(k)) m[k] = Object.assign({ ts: null }, m[k], { dirty: true, del: false }); }
    m[ROUTE_KEY] = Object.assign({ ts: null }, m[ROUTE_KEY], { dirty: true, del: false }); writeMeta(m);
    return this.flush();
  },
  statusText() {
    if (!sync.user) return "";
    if (this.available === false) return "Leads, metas e agentes ainda só neste navegador: falta aplicar a migração 10 no banco.";
    if (this.lastError) return "Falha na sincronização: " + this.lastError;
    if (!this.lastPull) return "Aguardando a primeira sincronização dos dados.";
    const p = this.pending();
    return p ? `Leads, metas e agentes: ${p} ${p === 1 ? "item" : "itens"} a enviar.` : "Leads, metas e agentes sincronizados com o banco.";
  }
};
