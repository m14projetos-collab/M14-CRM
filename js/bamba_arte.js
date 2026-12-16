// M14 CRM — identidade visual da Bamba SÓ nas áreas Desafio Ambulante e Eventos.
// Usa apenas material que já existe no projeto: logo oficial (n.logo), latas (icons/bamba/*.jpg) e a paleta da marca
// (azul #001F5F, verde #49AE53, rosa #FFAABF). Nada de arte inventada.
import { esc } from "./ui.js";

const NAVY = "#001F5F", VERDE = "#49AE53", ROSA = "#FFAABF";
const LATAS = ["icons/bamba/acai.jpg", "icons/bamba/cola.jpg", "icons/bamba/guarana.jpg"];

/** Faixa de topo da tela (classe .bamba-hero, definida em css/app.css e só usada nestas duas áreas). */
export function heroHtml(n, titulo, sub, interno) {
  return `<div class="bamba-hero" id="bambaHero">
    <div class="bamba-hero-txt">${n.logo ? `<img class="bamba-hero-logo" src="${esc(n.logo)}" alt="${esc(n.name)}">` : ""}
      <h1>${esc(titulo)}</h1><p>${esc(sub)}</p>${interno ? `<span class="bamba-pill" id="bambaInterno">Uso interno</span>` : ""}</div>
    <div class="bamba-hero-cans" aria-hidden="true">${LATAS.map(s => `<img src="${s}" alt="">`).join("")}</div></div>`;
}

/** Cabeçalho do PDF: logo sobre azul, faixa verde e rosa, latas à direita. `interno` carimba "USO INTERNO". */
export function docHeaderHtml(n, titulo, sub, interno) {
  return `<div class="prop-h" id="bambaDocHead" style="background:${NAVY};color:#fff;padding:14px 16px;border-radius:10px 10px 0 0;align-items:center;gap:12px;display:flex">
      ${n.logo ? `<img src="${esc(n.logo)}" alt="${esc(n.name)}" style="height:46px;width:auto">` : `<b style="font-size:22px">${esc(n.name)}</b>`}
      <div style="flex:1"><div style="font-size:20px;font-weight:700">${esc(titulo)}</div><div style="font-size:12px;opacity:.85">${esc(sub)}</div></div>
      ${LATAS.map(s => `<img src="${s}" alt="" style="height:54px;width:auto;border-radius:6px">`).join("")}</div>
    <div style="height:8px;background:linear-gradient(90deg,${VERDE} 0 70%,${ROSA} 70% 100%);border-radius:0 0 10px 10px;margin-bottom:12px"></div>
    ${interno ? `<div id="bambaDocInterno" style="border:2px solid #b00020;color:#b00020;font-weight:700;text-align:center;padding:5px;border-radius:6px;margin-bottom:10px;letter-spacing:.08em">USO INTERNO · NÃO ENVIAR AO CLIENTE</div>` : ""}`;
}

export const cardHtml = (k, v) => `<div style="border:1px solid #ccc;border-left:6px solid ${VERDE};border-radius:8px;padding:8px 10px"><div style="font-size:11px;color:#555;text-transform:uppercase;letter-spacing:.04em">${esc(k)}</div><div style="font-size:16px"><b>${v}</b></div></div>`;
export const tableCss = `border-collapse:collapse;width:100%;font-size:12px`;
export const th = `style="text-align:left;background:${NAVY};color:#fff;padding:5px 7px"`;
export const td = `style="border-bottom:1px solid #ddd;padding:5px 7px"`;
