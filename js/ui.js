// M14 CRM — utilidades de interface compartilhadas.
export function esc(v) {
  return String(v === null || v === undefined ? "" : v)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
/** Ícone de linha do sprite (index.html). */
export function ic(name, cls) { return '<svg class="ico' + (cls ? " " + cls : "") + '" aria-hidden="true"><use href="#i-' + name + '"/></svg>'; }
export const $ = (sel, root) => (root || document).querySelector(sel);
export const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
export function money(v) { return BRL.format(Number(v) || 0); }
export function moneyShort(v) {
  const n = Number(v) || 0;
  if (Math.abs(n) >= 1e6) return "R$ " + (n / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + " mi";
  if (Math.abs(n) >= 1e3) return "R$ " + (n / 1e3).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + " mil";
  return money(n);
}
export function fmtDate(iso) {
  if (!iso) return "";
  const s = String(iso).slice(0, 10).split("-");
  return s.length === 3 ? s[2] + "/" + s[1] + "/" + s[0] : iso;
}
export function fmtDateTime(iso) {
  if (!iso) return "";
  const d = new Date(iso); if (isNaN(d)) return iso;
  return d.toLocaleDateString("pt-BR") + " " + d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}
export function daysFromToday(iso) {
  if (!iso) return null;
  const a = new Date(String(iso).slice(0, 10) + "T00:00:00"), b = new Date(); b.setHours(0, 0, 0, 0);
  return Math.round((a - b) / 86400000);
}
export function relDay(iso) {
  const d = daysFromToday(iso);
  if (d === null) return "";
  if (d === 0) return "hoje"; if (d === 1) return "amanhã"; if (d === -1) return "ontem";
  return d < 0 ? "há " + (-d) + " dias" : "em " + d + " dias";
}

let toastTimer = null;
export function toast(msg) {
  const root = document.getElementById("toastRoot");
  root.innerHTML = '<div class="toast" role="status">' + esc(msg) + "</div>";
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { root.innerHTML = ""; }, 3200);
}

/** Abre um modal. body pode ser HTML. Retorna o elemento .modal. Fecha com Esc ou clique fora. */
export function openModal(opts) {
  const root = document.getElementById("modalRoot");
  const wrap = document.createElement("div");
  wrap.className = "modal-bg";
  wrap.innerHTML = '<div class="modal ' + (opts.size || "") + '" role="dialog" aria-modal="true" aria-label="' + esc(opts.title || "") + '">' +
    '<div class="modal-h"><h2 class="grow">' + (opts.titleHtml || esc(opts.title || "")) + '</h2><button class="icon-btn" data-close aria-label="Fechar">' + ic("x") + '</button></div>' +
    (opts.tabs || "") + '<div class="modal-b">' + (opts.body || "") + "</div>" + (opts.footer ? '<div class="modal-f">' + opts.footer + "</div>" : "") + "</div>";
  const close = () => { wrap.remove(); document.removeEventListener("keydown", onKey); if (opts.onClose) opts.onClose(); };
  const onKey = e => { if (e.key === "Escape" && root.lastElementChild === wrap) close(); };
  wrap.addEventListener("mousedown", e => { if (e.target === wrap) close(); });
  wrap.querySelector("[data-close]").addEventListener("click", close);
  document.addEventListener("keydown", onKey);
  root.appendChild(wrap);
  const m = wrap.querySelector(".modal"); m.close = close;
  const first = m.querySelector("input,select,textarea"); if (first && opts.focus !== false) setTimeout(() => first.focus(), 30);
  return m;
}

/** Confirmação sem window.confirm (que trava automações). */
export function confirmBox(msg, okLabel, danger) {
  return new Promise(resolve => {
    let done = false;
    const m = openModal({ title: "Confirmar", size: "sm", focus: false, body: "<p style='margin:0;line-height:1.5'>" + esc(msg) + "</p>",
      footer: '<button class="btn" data-no>Cancelar</button><button class="btn ' + (danger ? "danger" : "pri") + '" id="confirmOk">' + esc(okLabel || "Confirmar") + "</button>",
      onClose: () => { if (!done) resolve(false); } });
    m.querySelector("[data-no]").onclick = () => m.close();
    m.querySelector("#confirmOk").onclick = () => { done = true; m.close(); resolve(true); };
    setTimeout(() => m.querySelector("#confirmOk").focus(), 30);
  });
}

export function download(name, content, mime) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime || "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

/** Abre link externo em nova aba sem perder a aba do CRM. */
export function openExternal(url) {
  const w = window.open(url, "_blank");
  if (w) { try { w.opener = null; } catch (e) { /* ignore */ } }
  else location.href = url;
}

export function safeUrl(raw) {
  const t = String(raw || "").trim(); if (!t) return "";
  if (/^[a-z][a-z0-9+.\-]*:/i.test(t) && !/^https?:\/\//i.test(t)) return "";
  try { const u = new URL(/^https?:\/\//i.test(t) ? t : "https://" + t); return /\./.test(u.hostname) ? u.href : ""; } catch (e) { return ""; }
}

// CSV
export function csvCell(v, sep) {
  let t = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(t) && !(/^[+\-]?[\d\s().\/,\-]+$/.test(t) && /\d/.test(t))) t = "'" + t;
  return new RegExp("[" + (sep || ";") + '"\\n\\r]').test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
}
export function parseCsv(text) {
  text = String(text || "").replace(/^﻿/, "");
  const first = text.split(/\r?\n/)[0] || "";
  const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ";" : ",";
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => String(c).trim() !== ""));
}
