// M14 CRM — página pública de captura de leads.
// A configuração vem no próprio link (#base64). Sem banco: o lead fica salvo neste navegador (modo demonstração)
// e o CRM aberto no mesmo navegador importa. Com banco: chama a função pública m14_capture_lead (Supabase),
// que valida o token da campanha e grava o lead para o dono da campanha. Nunca usa chave secreta.
import { HEX, ensureContrast } from "./theme.js";
const INBOX_KEY = "m14_capture_inbox";
const root = document.getElementById("cap");

function h(tag, attrs, kids) {
  const el = document.createElement(tag);
  Object.entries(attrs || {}).forEach(([k, v]) => {
    if (v === null || v === undefined || v === false) return;
    if (k === "text") el.textContent = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  });
  (kids || []).forEach(c => { if (c) el.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
  return el;
}
function svg(path) {
  const ns = "http://www.w3.org/2000/svg";
  const s = document.createElementNS(ns, "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(ns, "path"); p.setAttribute("d", path); s.appendChild(p); return s;
}
const CHECK = "m5 12.5 4.5 4.5L19 7.5";

function decode(hash) {
  try {
    const b = String(hash || "").replace(/^#/, "").replace(/-/g, "+").replace(/_/g, "/");
    if (!b) return null;
    const json = decodeURIComponent(escape(atob(b + "===".slice((b.length + 3) % 4))));
    const c = JSON.parse(json);
    return c && c.v === 1 && c.id && c.t ? c : null;
  } catch (e) { return null; }
}
const str = (v, max) => String(v == null ? "" : v).slice(0, max);
const digits = v => String(v || "").replace(/\D/g, "");
function safeHttps(u) { try { const x = new URL(String(u)); return x.protocol === "https:" ? x.href : ""; } catch (e) { return ""; } }
/** Link público só fala com um projeto Supabase oficial (https://<projeto>.supabase.co); evita link adulterado mandando dados para outro servidor. */
function supabaseBase(u) { try { const x = new URL(String(u || "").replace(/\/+$/, "")); return x.protocol === "https:" && /^[a-z0-9-]+\.supabase\.co$/i.test(x.hostname) && x.pathname.replace(/\/+$/, "") === "" ? x.origin : ""; } catch (e) { return ""; } }

function fail(msg) {
  root.replaceChildren(h("div", { class: "cap-card" }, [h("h1", { text: "Link inválido" }), h("p", { class: "sub", text: msg })]));
}

function utm() {
  const q = new URLSearchParams(location.search); const o = {};
  ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"].forEach(k => { const v = q.get(k); if (v) o[k] = str(v, 80); });
  return Object.keys(o).length ? o : null;
}

function render(cfg) {
  const color = HEX.test(cfg.color || "") ? cfg.color : "";
  if (color) document.documentElement.style.setProperty("--accent", ensureContrast(color, "#FFFFFF", "#000000"));
  document.title = str(cfg.title || "Cadastro", 80);
  const org = str(cfg.org, 60);
  const initials = org.replace(/[^A-Za-zÀ-ÿ ]/g, "").split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join("") || "M";
  const bullets = String(cfg.bullets || "").split("\n").map(s => s.trim()).filter(Boolean).slice(0, 4);
  const priv = safeHttps(cfg.priv);
  const err = h("div", { class: "err", role: "alert" });
  const f = {
    name: h("input", { class: "in", id: "fName", autocomplete: "name", required: true, maxlength: "120" }),
    phone: h("input", { class: "in", id: "fPhone", type: "tel", autocomplete: "tel", inputmode: "tel", required: true, maxlength: "20", placeholder: "(21) 99999-9999" }),
    email: h("input", { class: "in", id: "fEmail", type: "email", autocomplete: "email", maxlength: "160" }),
    extra: cfg.extra ? h("textarea", { class: "in", id: "fExtra", maxlength: "500" }) : null,
    consent: h("input", { type: "checkbox", id: "fConsent" }),
    hp: h("input", { class: "hp", id: "fCompany", tabindex: "-1", autocomplete: "off", "aria-hidden": "true" })
  };
  const btn = h("button", { class: "go", type: "submit", text: str(cfg.cta || "Enviar", 40) });
  const consentText = "Autorizo " + (org || "esta empresa") + " a entrar em contato comigo por WhatsApp, telefone ou e-mail sobre este pedido. Posso cancelar quando quiser.";
  const form = h("form", { novalidate: true, onsubmit: e => { e.preventDefault(); submit(cfg, f, btn, err); } }, [
    h("label", { class: "f", for: "fName", text: "Seu nome" }), f.name,
    h("label", { class: "f", for: "fPhone", text: "WhatsApp" }), f.phone,
    h("label", { class: "f", for: "fEmail", text: "E-mail (opcional)" }), f.email,
    cfg.extra ? h("label", { class: "f", for: "fExtra", text: str(cfg.extra.label, 80) }) : null, f.extra,
    f.hp,
    h("label", { class: "consent", for: "fConsent" }, [f.consent, h("span", {}, [consentText, priv ? " " : "", priv ? h("a", { href: priv, target: "_blank", rel: "noopener", text: "Política de privacidade" }) : null])]),
    btn, err
  ]);
  root.replaceChildren(h("div", { class: "cap-card" }, [
    h("div", { class: "org" }, [h("span", { class: "mk", text: initials }), org]),
    h("h1", { text: str(cfg.title || "Fale com a gente", 120) }),
    cfg.sub ? h("p", { class: "sub", text: str(cfg.sub, 240) }) : null,
    bullets.length ? h("ul", { class: "bul" }, bullets.map(b => h("li", {}, [svg(CHECK), str(b, 90)]))) : null,
    form,
    cfg.sb ? null : h("div", { class: "demo", text: "Modo demonstração: o cadastro fica salvo neste navegador e aparece no M14 CRM aberto aqui." })
  ]));
}

async function submit(cfg, f, btn, err) {
  err.textContent = "";
  if (f.hp.value) { done(cfg, null); return; }              // robô: finge sucesso e não grava
  const name = f.name.value.trim(), phone = f.phone.value.trim(), email = f.email.value.trim();
  if (name.length < 2) { err.textContent = "Informe seu nome."; f.name.focus(); return; }
  const d = digits(phone);
  if (d.length < 10 || d.length > 13) { err.textContent = "Informe um WhatsApp com DDD."; f.phone.focus(); return; }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { err.textContent = "E-mail inválido."; f.email.focus(); return; }
  if (!f.consent.checked) { err.textContent = "Para continuar, marque a autorização de contato."; return; }
  const lead = { campaign_id: cfg.id, niche: str(cfg.n, 40), name: str(name, 120), phone: str(phone, 20), email: str(email.toLowerCase(), 160),
    extra: f.extra ? str(f.extra.value.trim(), 500) : "", extra_key: cfg.extra ? str(cfg.extra.key, 40) : "", utm: utm(),
    consent: true, consent_at: new Date().toISOString(), consent_text: "Autorização de contato na página de captura", created_at: new Date().toISOString() };
  btn.disabled = true; btn.textContent = "Enviando…";
  try {
    if (cfg.sb && cfg.sb.u && cfg.sb.k) {
      const sbBase = supabaseBase(cfg.sb.u); const url = sbBase ? sbBase + "/rest/v1/rpc/m14_capture_lead" : "";
      if (!url) throw new Error("Endereço do banco inválido.");
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", apikey: cfg.sb.k, Authorization: "Bearer " + cfg.sb.k },
        body: JSON.stringify({ p_token: str(cfg.t, 80), p_lead: lead }) });
      if (!r.ok) {
        let msg = "Não foi possível enviar agora. Tente de novo em instantes.";
        try { const j = await r.json(); if (/campanha/i.test(j.message || "")) msg = "Esta campanha não está mais recebendo cadastros."; } catch (e) { /* ignore */ }
        throw new Error(msg);
      }
    } else {
      let list = []; try { list = JSON.parse(localStorage.getItem(INBOX_KEY) || "[]"); } catch (e) { list = []; }
      if (!Array.isArray(list)) list = [];
      list.push(lead); localStorage.setItem(INBOX_KEY, JSON.stringify(list.slice(-200)));
    }
    done(cfg, lead);
  } catch (e) {
    err.textContent = e.message || "Erro ao enviar."; btn.disabled = false; btn.textContent = str(cfg.cta || "Enviar", 40);
  }
}

function done(cfg, lead) {
  const wa = digits(cfg.wa);
  let waLink = null;
  if (wa.length >= 10 && lead) {
    const n = wa.length <= 11 ? "55" + wa.replace(/^0+/, "") : wa;
    const text = "Olá! Acabei de me cadastrar" + (cfg.title ? " (" + str(cfg.title, 60) + ")" : "") + ". Meu nome é " + lead.name + "." + (lead.extra ? " " + lead.extra : "");
    waLink = h("a", { class: "wa", href: "https://wa.me/" + n + "?text=" + encodeURIComponent(text), target: "_blank", rel: "noopener", text: "Falar agora pelo WhatsApp" });
  }
  const ic = h("div", { class: "ok-ic" }, [svg(CHECK)]);
  root.replaceChildren(h("div", { class: "cap-card" }, [ic, h("h1", { text: "Recebemos seu cadastro" }),
    h("p", { class: "sub", text: "Em breve entraremos em contato" + (cfg.org ? ", " + str(cfg.org, 60) : "") + "." }), waLink,
    h("div", { class: "foot", text: "Seus dados são usados só para responder este pedido." })]));
}

const cfg = decode(location.hash);
if (!cfg) fail("Este link de cadastro está incompleto. Peça um novo link a quem enviou.");
else render(cfg);
