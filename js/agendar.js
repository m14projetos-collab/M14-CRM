// M14 CRM — página pública de agendamento (agendar.html).
// Configuração no #hash (token do link, nicho, nome da empresa; com banco, URL e chave PÚBLICA).
// Com banco: funções públicas m14_public_booking_info / m14_public_slots / m14_public_book (o servidor confere
// token, horário livre, consentimento e limite de pedidos). Sem banco: demonstração no mesmo navegador do CRM.
import { WEEKDAYS, isoDay, localDate, freeSlots } from "./booking-core.js";
import { HEX, ensureContrast, validLogo } from "./theme.js";

const INBOX = "m14_booking_inbox";
const root = document.getElementById("cap");
const str = (v, max) => String(v == null ? "" : v).slice(0, max);
const digits = v => String(v || "").replace(/\D/g, "");
const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
function safeHttps(u) { try { const x = new URL(String(u)); return x.protocol === "https:" ? x.href : ""; } catch (e) { return ""; } }
/** Link público só fala com um projeto Supabase oficial (https://<projeto>.supabase.co); evita link adulterado mandando dados para outro servidor. */
function supabaseBase(u) { try { const x = new URL(String(u || "").replace(/\/+$/, "")); return x.protocol === "https:" && /^[a-z0-9-]+\.supabase\.co$/i.test(x.hostname) && x.pathname.replace(/\/+$/, "") === "" ? x.origin : ""; } catch (e) { return ""; } }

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
function svgCheck() {
  const ns = "http://www.w3.org/2000/svg";
  const s = document.createElementNS(ns, "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(ns, "path"); p.setAttribute("d", "m5 12.5 4.5 4.5L19 7.5"); s.appendChild(p); return s;
}
function decode(hash) {
  try {
    const b = String(hash || "").replace(/^#/, "").replace(/-/g, "+").replace(/_/g, "/");
    const c = JSON.parse(decodeURIComponent(escape(atob(b + "===".slice((b.length + 3) % 4)))));
    return c && c.v === 1 && c.t ? c : null;
  } catch (e) { return null; }
}
function fail(msg) { root.replaceChildren(h("div", { class: "cap-card" }, [h("h1", { text: "Link indisponível" }), h("p", { class: "sub", text: msg })])); }

// ---------------------------------------------------------------- fontes de dados
function api(cfg) {
  const base = cfg.sb && supabaseBase(cfg.sb.u) ? supabaseBase(cfg.sb.u) + "/rest/v1/rpc/" : "";
  if (base && cfg.sb.k) {
    const call = async (fn, body) => {
      const r = await fetch(base + fn, { method: "POST", headers: { "Content-Type": "application/json", apikey: cfg.sb.k, Authorization: "Bearer " + cfg.sb.k }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { const e = new Error(j.message || "erro"); e.status = r.status; throw e; }
      return j;
    };
    return {
      online: true,
      info: () => call("m14_public_booking_info", { p_token: cfg.t }),
      slots: (svc, day) => call("m14_public_slots", { p_token: cfg.t, p_service: svc.id, p_day: day }),
      book: (svc, startIso, lead) => call("m14_public_book", { p_token: cfg.t, p_service: svc.id, p_start: startIso, p_lead: lead })
    };
  }
  // modo local (demonstração): lê o CRM salvo neste navegador
  const st = (() => { try { return JSON.parse(localStorage.getItem("m14_crm_v1") || "{}"); } catch (e) { return {}; } })();
  const link = (st.bookingLinks || []).find(b => b.token === cfg.t && b.active !== false);
  return {
    online: false,
    info: async () => {
      if (!link) throw new Error("link");
      const services = (st.services || []).filter(s => s.bookable && s.active !== false && (!s.niche || s.niche === link.niche))
        .map(s => ({ id: s.id, name: s.name, description: s.description || "", duration_min: s.duration_min, price: s.price }));
      return { org: (link.page && link.page.org) || cfg.org || "", title: link.title, days_ahead: link.days_ahead, min_notice_h: link.min_notice_h, services };
    },
    slots: async (svc, day) => freeSlots({ day, durationMin: svc.duration_min, availability: st.availability || [], appointments: st.appointments || [], minNoticeH: link.min_notice_h, daysAhead: link.days_ahead }),
    book: async (svc, startIso, lead) => {
      let list = []; try { list = JSON.parse(localStorage.getItem(INBOX) || "[]"); } catch (e) { list = []; }
      if (!Array.isArray(list)) list = [];
      list.push(Object.assign({ t: cfg.t, service_id: svc.id, starts_at: startIso, at: new Date().toISOString() }, lead));
      localStorage.setItem(INBOX, JSON.stringify(list.slice(-100)));
      return { status: "ok" };
    }
  };
}

// ---------------------------------------------------------------- fluxo: serviço → dia → horário → dados
const S = { svc: null, day: null, time: null };

async function start(cfg) {
  const A = api(cfg);
  let info;
  try { info = await A.info(); } catch (e) { return fail("Este link de agendamento não está ativo. Fale diretamente com a empresa."); }
  const th = info.theme || {};
  const color = HEX.test(th.color || "") ? th.color : (HEX.test(cfg.color || "") ? cfg.color : "");
  if (color) document.documentElement.style.setProperty("--accent", ensureContrast(color, "#FFFFFF", "#000000"));
  const logo = validLogo(th.logo || cfg.logo || "") ? (th.logo || cfg.logo || "") : "";
  const org = str(info.org || cfg.org, 60);
  document.title = str(info.title || "Agendamento", 80) + (org ? " · " + org : "");
  const initials = org.replace(/[^A-Za-zÀ-ÿ ]/g, "").split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join("") || "M";
  const card = h("div", { class: "cap-card" });
  const body = h("div", { class: "steps", "aria-live": "polite" });
  card.append(h("div", { class: "org" }, [logo ? h("img", { class: "mk-logo", src: logo, alt: "" }) : h("span", { class: "mk", text: initials }), org]), h("h1", { text: str(info.title || "Agende seu atendimento", 120) }), body,
    A.online ? null : h("div", { class: "demo", text: "Modo demonstração: o pedido fica salvo neste navegador e aparece na Agenda do M14 CRM aberta aqui." }));
  root.replaceChildren(card);
  const services = (info.services || []).slice(0, 30);
  if (!services.length) { body.replaceChildren(h("p", { class: "sub", text: "No momento não há horários disponíveis pelo link. Fale diretamente com a empresa." })); return; }
  const price = s => s.price != null && s.price !== "" ? BRL.format(Number(s.price)) : "sob orçamento";
  const stepService = () => {
    body.replaceChildren(h("p", { class: "sub", text: "Escolha o serviço, o dia e o horário. Leva menos de um minuto." }), h("div", { class: "sec", text: "1. Serviço" }),
      ...services.map(s => h("button", { class: "svc", type: "button", "aria-pressed": String(S.svc && S.svc.id === s.id), onclick: () => { S.svc = s; S.day = null; S.time = null; stepDay(); } },
        [h("span", {}, [str(s.name, 80), s.description ? h("small", { text: str(s.description, 140) }) : null]), h("small", { text: str(s.duration_min, 5) + " min · " + price(s) })])));
  };
  const stepDay = async () => {
    const back = h("button", { class: "back", type: "button", text: "Trocar serviço", onclick: stepService });
    const days = []; const now = new Date();
    for (let i = 0; i <= Math.min(60, Number(info.days_ahead) || 21); i++) days.push(isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + i)));
    const chips = h("div", { class: "chips" });
    const slotsBox = h("div");
    body.replaceChildren(back, h("div", { class: "sum", text: S.svc.name + " · " + S.svc.duration_min + " min" }), h("div", { class: "sec", text: "2. Dia" }), chips, slotsBox);
    const pick = async day => {
      S.day = day; S.time = null;
      Array.from(chips.children).forEach(c => c.setAttribute("aria-pressed", String(c.dataset.day === day)));
      slotsBox.replaceChildren(h("p", { class: "muted small", text: "Buscando horários…" }));
      let list = [];
      try { list = await A.slots(S.svc, day); } catch (e) { list = []; }
      if (!Array.isArray(list) || !list.length) { slotsBox.replaceChildren(h("p", { class: "muted small", text: "Sem horários livres neste dia. Tente outro." })); return; }
      slotsBox.replaceChildren(h("div", { class: "sec", text: "3. Horário" }), h("div", { class: "chips" }, list.slice(0, 40).map(t => h("button", { class: "chip", type: "button", text: str(t, 5), onclick: () => { S.time = t; stepForm(); } }))));
    };
    days.forEach(d => { const dt = localDate(d, "12:00"); chips.append(h("button", { class: "chip day", type: "button", "data-day": d, "aria-pressed": "false", onclick: () => pick(d) },
      [h("span", { text: WEEKDAYS[dt.getDay()].slice(0, 3) }), h("b", { text: String(dt.getDate()).padStart(2, "0") + "/" + String(dt.getMonth() + 1).padStart(2, "0") })])); });
  };
  const stepForm = () => {
    const f = {
      name: h("input", { class: "in", id: "bName", autocomplete: "name", maxlength: "120" }),
      phone: h("input", { class: "in", id: "bPhone", type: "tel", autocomplete: "tel", inputmode: "tel", maxlength: "20", placeholder: "(21) 99999-9999" }),
      email: h("input", { class: "in", id: "bEmail", type: "email", autocomplete: "email", maxlength: "160" }),
      address: h("input", { class: "in", id: "bAddr", autocomplete: "street-address", maxlength: "200" }),
      notes: h("textarea", { class: "in", id: "bNotes", maxlength: "500" }),
      consent: h("input", { type: "checkbox", id: "bConsent" }),
      optin: h("input", { type: "checkbox", id: "bOptin" }),
      hp: h("input", { class: "hp", id: "bCompany", tabindex: "-1", autocomplete: "off", "aria-hidden": "true" })
    };
    const err = h("div", { class: "err", role: "alert" });
    const btn = h("button", { class: "go", type: "submit", text: "Confirmar pedido de agendamento" });
    const when = WEEKDAYS[localDate(S.day, "12:00").getDay()] + ", " + S.day.split("-").reverse().join("/") + " às " + S.time;
    const form = h("form", { novalidate: true, onsubmit: e => { e.preventDefault(); send(f, btn, err, when); } }, [
      h("label", { class: "f", for: "bName", text: "Seu nome" }), f.name,
      h("label", { class: "f", for: "bPhone", text: "WhatsApp" }), f.phone,
      h("label", { class: "f", for: "bEmail", text: "E-mail (opcional)" }), f.email,
      h("label", { class: "f", for: "bAddr", text: "Endereço do atendimento (se for no local)" }), f.address,
      h("label", { class: "f", for: "bNotes", text: "Observações (opcional)" }), f.notes, f.hp,
      h("label", { class: "consent", for: "bConsent" }, [f.consent, h("span", { text: "Autorizo " + (org || "esta empresa") + " a usar meus dados para este agendamento e a falar comigo sobre ele. Posso cancelar quando quiser." })]),
      h("label", { class: "consent", for: "bOptin" }, [f.optin, h("span", { text: "Quero receber confirmações e lembretes pelo WhatsApp (opcional)." })]),
      btn, err]);
    body.replaceChildren(h("button", { class: "back", type: "button", text: "Trocar horário", onclick: stepDay }), h("div", { class: "sum", text: S.svc.name + " · " + when }), form);
    f.name.focus();
  };
  const send = async (f, btn, err, when) => {
    err.textContent = "";
    if (f.hp.value) return done(org, when);
    const name = f.name.value.trim(), phone = f.phone.value.trim(), email = f.email.value.trim();
    if (name.length < 2) { err.textContent = "Informe seu nome."; return f.name.focus(); }
    const d = digits(phone); if (d.length < 10 || d.length > 13) { err.textContent = "Informe um WhatsApp com DDD."; return f.phone.focus(); }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { err.textContent = "E-mail inválido."; return f.email.focus(); }
    if (!f.consent.checked) { err.textContent = "Para agendar, marque a autorização de uso dos dados."; return; }
    const lead = { name: str(name, 120), phone: str(phone, 20), email: str(email.toLowerCase(), 160), address: str(f.address.value.trim(), 200), notes: str(f.notes.value.trim(), 500),
      consent: true, whatsapp_optin: f.optin.checked };
    btn.disabled = true; btn.textContent = "Enviando…";
    try {
      await A.book(S.svc, localDate(S.day, S.time).toISOString(), lead);
      done(org, when);
    } catch (e) {
      err.textContent = /ocupado|livre/i.test(e.message || "") ? "Esse horário acabou de ser ocupado. Escolha outro." : "Não foi possível agendar agora. Tente de novo em instantes.";
      btn.disabled = false; btn.textContent = "Confirmar pedido de agendamento";
    }
  };
  stepService();
}

function done(org, when) {
  root.replaceChildren(h("div", { class: "cap-card" }, [h("div", { class: "ok-ic" }, [svgCheck()]), h("h1", { text: "Pedido recebido" }),
    h("p", { class: "sub", text: S.svc.name + ", " + when + ". " + (org || "A empresa") + " vai confirmar com você pelo WhatsApp." }),
    h("div", { class: "foot", text: "Seus dados são usados só para este agendamento." })]));
}

const cfg = decode(location.hash);
if (!cfg) fail("Este link de agendamento está incompleto. Peça um novo link à empresa.");
else start(cfg);
