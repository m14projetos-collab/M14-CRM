// M14 CRM — bloco "Condições comerciais" na ficha do cliente (nichos com n.terms, ex.: Bamba).
// Mostra só o que a tabela da Bamba traz (pagamento, entrega, pedido mínimo) e o que o próprio cliente já tem (última compra,
// vencimento previsto do boleto = data do pedido + prazo, latas faturadas e bonificadas, conflitos). Nada inventado.
import { esc, fmtDate } from "./ui.js";

export const FORMAS = [["boleto", "Boleto"], ["pix", "Pix"], ["cartao", "Cartão"], ["dinheiro", "Dinheiro"], ["transferencia", "Transferência"], ["outro", "Outro"]];
export const formaLabel = k => (FORMAS.find(f => f[0] === k) || [0, k || ""])[1];
/** "Boleto 7 dias" / "Pix à vista". */
export const payLabel = (forma, dias) => formaLabel(forma) + (Number(dias) > 0 ? " " + Number(dias) + " dias" : " à vista");
/** Padrão = o da tabela da Bamba (boleto em 7 dias); a pessoa pode trocar a forma e o prazo. */
export const defaultPay = n => ({ forma: "boleto", dias: n && n.terms && n.terms.paymentDays != null ? n.terms.paymentDays : 0 });
export const payFieldsHtml = (id, pay, n) => `<div class="grid-2"><label class="fld"><span>Forma de pagamento</span><select class="input" id="${id}Forma">${FORMAS.map(([k, l]) => `<option value="${k}" ${pay.forma === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
  <label class="fld"><span>Prazo (dias; 0 = à vista)</span><input class="input" id="${id}Dias" inputmode="numeric" value="${esc(pay.dias)}"></label></div>
  <div class="small faint">Padrão da tabela: ${n && n.terms ? esc(n.terms.payment) : "–"}. Você pode alterar.</div>`;
/** Liga o seletor: ao trocar a forma, boleto volta ao prazo da tabela e as demais ficam à vista (editável). */
export function bindPayFields(root, id, n, onChange) {
  const f = root.querySelector("#" + id + "Forma"), d = root.querySelector("#" + id + "Dias");
  f.onchange = () => { d.value = f.value === "boleto" ? defaultPay(n).dias : 0; if (onChange) onChange(); };
  d.onchange = () => { if (onChange) onChange(); };
}
export function readPay(root, id) { const dias = Math.max(0, Math.round(Number(String(root.querySelector("#" + id + "Dias").value).replace(",", ".")) || 0)); return { forma: root.querySelector("#" + id + "Forma").value, dias }; }

export function condicoesHtml(a, n) {
  const t = n && n.terms; if (!t) return "";
  const c = a.custom || {}, row = (k, v) => v ? `<div class="field"><label class="f">${esc(k)}</label><div class="input static">${v}</div></div>` : "";
  const bits = [
    row("Pagamento (padrão da tabela)", esc(t.payment)), row("Entrega", esc(t.delivery)), row("Pedido mínimo", `${t.minCans} latas (${t.minPacks} packs)`),
    row("Última compra", c.ultimo_pedido ? esc(fmtDate(c.ultimo_pedido)) : ""),
    row("Forma do último pedido", c.forma_pagamento ? esc(payLabel(c.forma_pagamento, c.prazo_pagamento)) : ""),
    row("Vencimento previsto", c.venc ? esc(fmtDate(c.venc)) + " (pedido + " + (c.prazo_pagamento || 0) + " dias)" : ""),
    row("Latas faturadas (Omie)", c.latas_faturadas ? c.latas_faturadas + " no período " + esc(c.periodo_vendas || "") : ""),
    row("Latas só em bonificação (Omie)", c.latas_bonificadas ? c.latas_bonificadas + " no período " + esc(c.periodo_vendas || "") : "")
  ].join("");
  return `<div class="f-sec" style="margin-top:16px"><b>Condições comerciais</b></div><div class="grid g3" id="condBloco">${bits}</div>
    ${c.conflito_venda ? `<div class="notice warn" id="condConflito">${esc(c.conflito_venda)}</div>` : ""}
    <div class="small faint">Fonte: ${esc(t.source)}. Vencimento é previsão pelo prazo da tabela; confirme na nota fiscal.</div>`;
}
