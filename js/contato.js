// M14 CRM — Contato em 1 clique: WhatsApp, ligar, e-mail (Gmail, Outlook ou app padrão), site, Google Maps e Waze.
// Tudo abre por clique do usuário; nada é enviado sozinho. O registro na ficha (atividade + follow-up) é feito por ctx.contact.
// Preferência do e-mail em localStorage m14_email_provider: "gmail" | "outlook" | "padrao".
import { onlyDigits } from "./store.js";
import { esc, $$, ic, openExternal, safeUrl } from "./ui.js";

const PROV_KEY = "m14_email_provider";
export const EMAIL_PROVIDERS = [["gmail", "Gmail (nova aba)"], ["outlook", "Outlook na web"], ["padrao", "App de e-mail do aparelho"]];
export function emailProvider() { try { const v = localStorage.getItem(PROV_KEY); return EMAIL_PROVIDERS.some(p => p[0] === v) ? v : "gmail"; } catch (e) { return "gmail"; } }
export function setEmailProvider(v) { try { localStorage.setItem(PROV_KEY, v); } catch (e) { /* ignore */ } }

export function validEmail(e) { return /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(String(e || "").trim()); }
/** Link para escrever e-mail. Gmail: https://mail.google.com/mail/?view=cm&fs=1&to=…&su=…&body=… (usa a conta Google aberta no navegador). */
export function emailHref(to, subject, body, prov) {
  const t = String(to || "").trim(); if (!validEmail(t)) return "";
  const p = prov || emailProvider(); const e = encodeURIComponent;
  if (p === "gmail") return `https://mail.google.com/mail/?view=cm&fs=1&to=${e(t)}&su=${e(subject || "")}&body=${e(body || "")}`;
  if (p === "outlook") return `https://outlook.office.com/mail/deeplink/compose?to=${e(t)}&subject=${e(subject || "")}&body=${e(body || "")}`;
  return `mailto:${e(t)}?subject=${e(subject || "")}&body=${e(body || "")}`;
}
export function phoneIntl(p) { let d = onlyDigits(p); if (!d) return ""; if (d.length <= 11) d = "55" + d.replace(/^0+/, ""); return d; }
export function waHref(phone, text) { const d = phoneIntl(phone); return d ? "https://wa.me/" + d + (text ? "?text=" + encodeURIComponent(text) : "") : ""; }
export function telHref(phone) { const d = phoneIntl(phone); return d ? "tel:+" + d : ""; }
export function siteHref(url) { const s = String(url || "").trim(); if (!s) return ""; return safeUrl(/^https?:\/\//i.test(s) ? s : "https://" + s) || ""; }

/** Endereço para navegação: endereço da conta, senão nome + bairro + cidade. */
export function placeQuery(a) {
  const c = a.custom || {};
  const addr = a.address && a.address.length > 5 ? [a.address, c.bairro, a.city, a.uf] : [a.name, c.bairro, a.city, a.uf];
  return addr.filter(Boolean).join(", ");
}
/** Google Maps: no celular/tablet abre o app do Maps se instalado; no computador, o site. */
export function mapsHref(a) {
  const c = a.custom || {};
  const dest = c.lat && c.lon ? `${c.lat},${c.lon}` : placeQuery(a);
  return "https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(dest) + "&travelmode=driving";
}
/** Waze: o link universal abre o app no celular/tablet (ou a página do Waze no computador). */
export function wazeHref(a) {
  const c = a.custom || {};
  return c.lat && c.lon ? `https://waze.com/ul?ll=${encodeURIComponent(c.lat + "," + c.lon)}&navigate=yes` : "https://waze.com/ul?q=" + encodeURIComponent(placeQuery(a)) + "&navigate=yes";
}

/** Barra de contato de uma conta. Botões sem dado ficam fora. Use bindContactBar(el, ctx). */
export function contactBarHtml(a, opts) {
  const o = opts || {}; const b = [];
  if (onlyDigits(a.phone)) {
    b.push(`<button class="icon-btn wa" data-cx="whatsapp" data-cxid="${esc(a.id)}" title="WhatsApp" aria-label="WhatsApp para ${esc(a.name)}">${ic("chat")}</button>`);
    b.push(`<button class="icon-btn" data-cx="call" data-cxid="${esc(a.id)}" title="Ligar" aria-label="Ligar para ${esc(a.name)}">${ic("phone")}</button>`);
  }
  if (validEmail(a.email)) b.push(`<button class="icon-btn" data-cx="email" data-cxid="${esc(a.id)}" title="E-mail" aria-label="E-mail para ${esc(a.name)}">${ic("mail")}</button>`);
  const site = siteHref(a.website || (a.custom || {}).site);
  if (site) b.push(`<a class="icon-btn" href="${esc(site)}" target="_blank" rel="noopener noreferrer" title="Site" aria-label="Site de ${esc(a.name)}">${ic("globe")}</a>`);
  if (!o.noMap && (a.address || (a.custom || {}).bairro || a.city)) {
    b.push(`<a class="icon-btn" href="${esc(mapsHref(a))}" target="_blank" rel="noopener noreferrer" data-nav="maps" title="Google Maps" aria-label="Rota no Google Maps até ${esc(a.name)}">${ic("pin")}</a>`);
    b.push(`<a class="icon-btn waze" href="${esc(wazeHref(a))}" target="_blank" rel="noopener noreferrer" data-nav="waze" title="Waze" aria-label="Navegar com Waze até ${esc(a.name)}">${ic("route")}</a>`);
  }
  return b.length ? `<span class="cx-bar">${b.join("")}</span>` : "";
}
/** Liga os botões da barra: WhatsApp/ligação/e-mail passam por ctx.contact (registra na ficha). */
export function bindContactBar(el, ctx, textFor) {
  $$("[data-cx]", el).forEach(b => b.onclick = e => {
    e.preventDefault(); e.stopPropagation();
    const a = ctx.accountById ? ctx.accountById(b.dataset.cxid) : null; if (!a) return;
    const t = textFor ? textFor(a, b.dataset.cx) : null;
    ctx.contact(a, b.dataset.cx, t ? t.text : undefined, t ? t.subject : undefined);
  });
  $$("a.cx-bar a, .cx-bar a", el).forEach(x => x.addEventListener("click", e => e.stopPropagation()));
}
export function openNav(a, which) { openExternal(which === "waze" ? wazeHref(a) : mapsHref(a)); }
