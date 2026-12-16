// M14 CRM — bloco "Condições comerciais" na ficha do cliente (nichos com n.terms, ex.: Bamba).
// Mostra só o que a tabela da Bamba traz (pagamento, entrega, pedido mínimo) e o que o próprio cliente já tem (última compra,
// vencimento previsto do boleto = data do pedido + prazo, latas faturadas e bonificadas, conflitos). Nada inventado.
import { esc, fmtDate } from "./ui.js";

export function condicoesHtml(a, n) {
  const t = n && n.terms; if (!t) return "";
  const c = a.custom || {}, row = (k, v) => v ? `<div class="field"><label class="f">${esc(k)}</label><div class="input static">${v}</div></div>` : "";
  const bits = [
    row("Pagamento", esc(t.payment)), row("Entrega", esc(t.delivery)), row("Pedido mínimo", `${t.minCans} latas (${t.minPacks} packs)`),
    row("Última compra", c.ultimo_pedido ? esc(fmtDate(c.ultimo_pedido)) : ""),
    row("Boleto: vencimento previsto", c.boleto_venc ? esc(fmtDate(c.boleto_venc)) + " (pedido + " + t.paymentDays + " dias)" : ""),
    row("Latas faturadas (Omie)", c.latas_faturadas ? c.latas_faturadas + " no período " + esc(c.periodo_vendas || "") : ""),
    row("Latas só em bonificação (Omie)", c.latas_bonificadas ? c.latas_bonificadas + " no período " + esc(c.periodo_vendas || "") : "")
  ].join("");
  return `<div class="f-sec" style="margin-top:16px"><b>Condições comerciais</b></div><div class="grid g3" id="condBloco">${bits}</div>
    ${c.conflito_venda ? `<div class="notice warn" id="condConflito">${esc(c.conflito_venda)}</div>` : ""}
    <div class="small faint">Fonte: ${esc(t.source)}. Vencimento do boleto é previsão pelo prazo da tabela; confirme na nota fiscal.</div>`;
}
