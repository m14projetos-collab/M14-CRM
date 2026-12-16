// M14 CRM — Agente de IA por nicho (Google Gemini, opcional).
// A chave fica só nesta aba (sessionStorage) e nunca vai para backup nem para o banco.
const KEY = "m14_crm_gemini_key";
const MODEL_KEY = "m14_crm_gemini_model";
export const DEFAULT_MODEL = "gemini-3.5-flash-lite";

function resolveModel(model) {
  const name = (model || "").trim();
  return !name || name === "gemini-2.5-flash" ? DEFAULT_MODEL : name;
}

const BASE_RULES = [
  "Responda sempre em português do Brasil.",
  "Nunca invente números, clientes, cases, preços, leis ou estatísticas. Se faltar dado, diga o que falta e sugira como obter.",
  "Use apenas os dados da conta e do nicho enviados abaixo.",
  "Mensagens de WhatsApp: curtas (até 5 linhas), tom humano, uma pergunta no final.",
  "Respeite a LGPD: nada de dados sensíveis, nada de contato sem base legal, sempre opção de não receber mais mensagens em B2C."
].join("\n");

export function getKey() { try { return sessionStorage.getItem(KEY) || ""; } catch (e) { return ""; } }
export function setKey(k) { try { if (k) sessionStorage.setItem(KEY, k.trim()); else sessionStorage.removeItem(KEY); } catch (e) { /* ignore */ } }
export function getModel() { try { return resolveModel(localStorage.getItem(MODEL_KEY)); } catch (e) { return DEFAULT_MODEL; } }
export function setModel(m) { try { localStorage.setItem(MODEL_KEY, resolveModel(m)); } catch (e) { /* ignore */ } }
export function hasKey() { return !!getKey(); }

export async function ask(nicheCfg, prompt, opts) {
  opts = opts || {};
  const key = getKey();
  if (!key) return { ok: false, error: "Sem chave de IA. Configure em Configurações > Agente de IA." };
  const system = BASE_RULES + "\n\nContexto do nicho: " + (nicheCfg.agentPrompt || "") + "\nO vendedor oferece: " + (nicheCfg.offer || "");
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), opts.timeout || 30000);
  try {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(getModel()) + ":generateContent", {
      method: "POST", signal: ctrl.signal, referrerPolicy: "strict-origin",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        ...(opts.search ? { tools: [{ google_search: {} }] } : {})
      })
    });
    if (!r.ok) {
      let msg = "erro " + r.status;
      try { const j = await r.json(); if (j.error && j.error.message) msg += ": " + String(j.error.message).slice(0, 160); } catch (e) { /* ignore */ }
      return { ok: false, error: msg };
    }
    const j = await r.json();
    const txt = j && j.candidates && j.candidates[0] && j.candidates[0].content && (j.candidates[0].content.parts || []).map(p => p.text || "").join("");
    const gm = j && j.candidates && j.candidates[0] && j.candidates[0].groundingMetadata;
    const sources = gm && Array.isArray(gm.groundingChunks) ? gm.groundingChunks.map(c => c.web && c.web.uri).filter(Boolean) : [];
    return txt ? { ok: true, text: txt.trim(), sources } : { ok: false, error: "resposta vazia" };
  } catch (e) {
    return { ok: false, error: e.name === "AbortError" ? "tempo esgotado" : "falha de rede" };
  } finally { clearTimeout(t); }
}

/** Resumo da conta para o prompt: só campos preenchidos, sem dados de contato pessoais. */
export function accountBrief(acc, n) {
  const lines = [n.entity.singular + ": " + acc.name];
  const add = (l, v) => { if (v !== undefined && v !== null && String(v).trim() !== "") lines.push(l + ": " + v); };
  add("Segmento", acc.segment); add("Cidade", [acc.city, acc.uf].filter(Boolean).join("/"));
  add("Fase", acc.stage ? n.stages[acc.stage - 1].name : "Perdido");
  add("Cargo do contato", acc.contact_role); add(n.competitorLabel, acc.competitor);
  add(n.value.qtyLabel, acc.qty || ""); add(n.value.unitLabel, acc.unit_value || "");
  n.fields.filter(f => !f.private).forEach(f => { const v = acc.custom && acc.custom[f.key]; add(f.label, f.type === "bool" ? (v ? "sim" : v === false ? "não" : "") : v); });
  if (!n.confidential) add("Observações", acc.notes);
  return lines.join("\n");
}
