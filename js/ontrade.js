// Pedido Bamba On Trade. Quantidades comerciais em packs e itens persistidos em latas.
import { accountById, fmtCnpj, isValidCnpj, items, nicheAccounts, putItem, addOrderNote, sync, uid } from "./store.js";
import { $, $$, esc, openModal, openExternal, toast } from "./ui.js";
import { brl, waHref } from "./ops-ui.js";
import { defaultPay, payFieldsHtml, bindPayFields, payLabel, readPay } from "./condicoes.js";

const PACK = 6;
const TYPES = {
  venda: "Pedido sem bonificação",
  misto: "Pedido com bonificação",
  bonificacao: "Só bonificação"
};

function cadastro(a) {
  return {
    nome: a.name,
    razao: a.legal_name || "",
    cnpj: a.cnpj ? fmtCnpj(a.cnpj) : "",
    email: a.email || "",
    telefone: a.phone || "",
    endereco: a.address ? [a.address, a.city, a.uf].filter(Boolean).join(" - ") : ""
  };
}

export function mensagemOnTrade({ cliente, tipoCliente, inscricaoEstadual, tipo, observacao, entrega, prazoEntrega, pagamento }, itens) {
  const linhas = (lista, bonificacao) => lista.map(i => {
    const packs = i.qty / PACK;
    const item = `- ${packs} ${packs === 1 ? "pack" : "packs"} de ${i.description} (${i.qty} latas)`;
    return bonificacao ? `${item} — bonificação, ${brl(0)}`
      : `${item} — ${brl(i.unit_price)}/lata · ${brl(i.unit_price * PACK)}/pack · ${brl(i.unit_price * i.qty)}`;
  });
  const venda = itens.filter(i => i.unit_price > 0);
  const bonus = itens.filter(i => i.unit_price === 0);
  return [
    tipoCliente === "novo" ? "NOVO CLIENTE — NOVO PEDIDO" : "NOVO PEDIDO — CLIENTE RECORRENTE",
    `Cliente: ${cliente.nome}`,
    `CNPJ: ${cliente.cnpj || "A confirmar"}`,
    ...(tipoCliente === "novo" ? [`Inscrição estadual: ${inscricaoEstadual || "A confirmar"}`] : []),
    `E-mail: ${cliente.email || "A confirmar"}`,
    `Telefone: ${cliente.telefone || "A confirmar"}`,
    `Endereço: ${cliente.endereco || "A confirmar"}`,
    `Observação de entrega: ${observacao}`,
    `Horário de entrega: ${entrega}`,
    ...(prazoEntrega ? [`Prazo de entrega: até ${prazoEntrega} dias`] : []),
    "",
    `Pedido: ${TYPES[tipo]}`,
    ...linhas(venda, false),
    ...(bonus.length ? ["", `Bonificação: ${bonus.reduce((s, i) => s + i.qty, 0) / PACK} pack(s)`, ...linhas(bonus, true)] : []),
    "",
    `Total: ${brl(venda.reduce((s, i) => s + i.qty * i.unit_price, 0))}`,
    `Pagamento: ${tipo === "bonificacao" ? "Não se aplica" : payLabel(pagamento.forma, pagamento.dias)}`
  ].join("\n");
}

export function onTradeModal({ order, accountId, niche, products, onSaved, readOnly }) {
  const old = order?.on_trade;
  const commissionOwner = sync.user?.id || "local";
  const otherSeller = old?.comissaoTitular && old.comissaoTitular !== commissionOwner;
  const prazoEntrega = Number(old?.prazoEntrega) || (order ? null : 3);
  const confirmation = old && order.status !== "cancelado" && old.cliente?.telefone;
  const chosen = order?.account_id || accountId;
  const catalog = niche.productCatalog.map(p => {
    const saved = products.find(x => x.sku === p.sku);
    return { ...p, id: saved?.id || null, price: saved?.price ?? p.price };
  });
  const accounts = nicheAccounts("bamba").slice().sort((a, b) => a.name.localeCompare(b.name));
  const modal = openModal({ title: order ? "Pedido Bamba On Trade" : "Novo pedido Bamba On Trade", size: "lg", body: `<div class="stack">
    <div class="field"><label class="f" for="otCliente">Cliente</label><select class="input" id="otCliente" ${chosen ? "disabled" : ""}><option value="">Escolha</option>${accounts.map(a => `<option value="${esc(a.id)}" ${a.id === chosen ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select></div>
    <div id="otDados" class="small"></div>
    <div class="grid g2">
      <div class="field"><label class="f" for="otTipoCliente">Cadastro do cliente</label><select class="input" id="otTipoCliente">
        <option value="novo">Novo cliente</option><option value="recorrente">Cliente recorrente</option></select></div>
      <div class="field" id="otIEWrap"><label class="f" for="otIE">Inscrição estadual (cliente novo)</label><input class="input" id="otIE" maxlength="24" placeholder="Número ou ISENTO, se confirmado"><a class="small" href="https://portal.fazenda.rj.gov.br/cadastro/" target="_blank" rel="noopener noreferrer">Consultar inscrição estadual no portal da SEFAZ-RJ</a></div>
    </div>
    <div class="grid g2">
      <div class="field"><label class="f" for="otTipo">Tipo de pedido</label><select class="input" id="otTipo">${Object.entries(TYPES).map(([v, label]) => `<option value="${v}" ${old?.tipo === v ? "selected" : ""}>${label}</option>`).join("")}</select></div>
      <div class="field"><label class="f" for="otEntrega">Horário de entrega</label><input class="input" id="otEntrega" maxlength="120" value="${esc(old?.entrega || "")}" placeholder="Ex. 9h às 12h" required></div>
    </div>
    <div class="field"><label class="f" for="otObs">Observação de entrega (obrigatória)</label><textarea class="input" id="otObs" maxlength="1000" rows="2" required>${esc(order?.notes || "")}</textarea></div>
    ${prazoEntrega ? `<div class="hint">Prazo de entrega: até ${prazoEntrega} dias.</div>` : ""}
    <label class="row"><input type="checkbox" id="otMinhaVenda" ${old?.comissaoTitular ? "checked" : ""} ${otherSeller ? "disabled" : ""}> ${otherSeller ? "Venda atribuída a outro vendedor" : "Venda minha para comissão"}</label>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Sabor</th><th data-venda>Packs do pedido</th><th data-venda>R$/lata</th><th data-bonus>Packs de bonificação</th></tr></thead><tbody>
    ${catalog.map((p, i) => {
      const prev = (order?.items || []).filter(x => x.description === p.name);
      const sell = prev.find(x => x.unit_price > 0);
      const bonus = prev.find(x => Number(x.unit_price) === 0);
      return `<tr><td>${esc(p.name)}</td>
        <td data-venda><input class="input" type="number" min="0" max="100000" step="1" id="otVenda${i}" aria-label="Packs de venda: ${esc(p.name)}" value="${sell ? sell.qty / PACK : 0}"></td>
        <td data-venda><input class="input" type="number" min="0.01" max="100000" step="0.01" id="otPreco${i}" aria-label="Preço por lata: ${esc(p.name)}" value="${esc(sell?.unit_price ?? p.price ?? "")}"></td>
        <td data-bonus><input class="input" type="number" min="0" max="100000" step="1" id="otBonus${i}" aria-label="Packs de bonificação: ${esc(p.name)}" value="${bonus ? bonus.qty / PACK : 0}"></td></tr>`;
    }).join("")}</tbody></table></div>
    <div id="otPagamento">${payFieldsHtml("otPay", old?.pagamento || defaultPay(niche), niche)}</div>
    <output id="otTotal" class="num"></output>
    <div class="field"><label class="f" for="otMsg">Mensagem para Pedidos Time On Trade</label><textarea class="input" id="otMsg" rows="9" readonly></textarea></div>
    </div>`, footer: `<a class="btn" href="https://web.whatsapp.com/" target="_blank" rel="noopener noreferrer">Abrir WhatsApp</a>
      <button class="btn" id="otCopiar">Copiar mensagem</button>${confirmation ? '<button class="btn" id="otConfirmar">Confirmar com cliente</button>' : ""}${readOnly ? "" : '<button class="btn pri" id="otSalvar">Salvar pedido</button>'}` });
  const get = id => $("#" + id, modal);
  const confirm = get("otConfirmar");
  if (confirm) confirm.onclick = () => {
    const ref = String(order.id).replace(/-/g, "").slice(0, 6).toUpperCase();
    const resumo = (order.items || []).map(item =>
      `• ${item.qty / PACK} pack(s) de ${item.description}${Number(item.unit_price) === 0 ? " (bonificação)" : ""}`);
    const total = (order.items || []).reduce((sum, item) => sum + Number(item.qty) * Number(item.unit_price), 0);
    const msg = [`Olá, ${old.cliente.nome}! Confirmamos seu pedido Bamba #${ref}.`, ...resumo,
      ...(prazoEntrega ? [`Prazo de entrega: até ${prazoEntrega} dias.`] : []),
      ...(old.entrega ? [`Horário de entrega: ${old.entrega}.`] : []),
      `Total: ${brl(total)}.`,
      ...(total > 0 && old.pagamento?.forma ? [`Pagamento: ${payLabel(old.pagamento.forma, old.pagamento.dias)}.`] : [])
    ].join("\n");
    const url = waHref(old.cliente.telefone, msg);
    if (url) openExternal(url);
    else toast("Confira o telefone do cliente na ficha.");
  };
  bindPayFields(modal, "otPay", niche, () => refresh());
  const preencherCadastro = () => {
    const a = accountById(get("otCliente").value);
    const temCompra = a && (a.custom?.ultimo_pedido || Number(a.custom?.latas_faturadas) > 0 ||
      items("orders").some(o => o.id !== order?.id && o.account_id === a.id && o.status !== "cancelado" && Number(o.total) > 0));
    get("otTipoCliente").value = old?.tipoCliente || (temCompra ? "recorrente" : "novo");
    get("otIE").value = old?.inscricaoEstadual || a?.custom?.inscricao_estadual || "";
  };
  get("otCliente").addEventListener("change", preencherCadastro);
  preencherCadastro();
  const read = () => {
    const tipo = get("otTipo").value;
    const a = accountById(get("otCliente").value);
    const cliente = old?.cliente || (a && cadastro(a));
    const tipoCliente = get("otTipoCliente").value;
    const dados = { cliente, tipo, tipoCliente,
      inscricaoEstadual: tipoCliente === "novo" ? get("otIE").value.trim().toUpperCase() : "",
      observacao: get("otObs").value.trim(),
      entrega: get("otEntrega").value.trim(), prazoEntrega, pagamento: readPay(modal, "otPay") };
    const itens = catalog.flatMap((p, i) => {
      const venda = get("otVenda" + i), preco = get("otPreco" + i), bonus = get("otBonus" + i);
      const item = (qty, unitPrice) => ({ product_id: p.id, description: p.name, qty: PACK * qty, unit_price: unitPrice });
      return [
        ...(tipo !== "bonificacao" && venda.valueAsNumber > 0 && venda.validity.valid && preco.validity.valid && preco.valueAsNumber > 0
          ? [item(venda.valueAsNumber, preco.valueAsNumber)] : []),
        ...(tipo !== "venda" && bonus.valueAsNumber > 0 && bonus.validity.valid ? [item(bonus.valueAsNumber, 0)] : [])
      ];
    });
    const total = Math.round(itens.reduce((s, i) => s + i.qty * i.unit_price, 0) * 100) / 100;
    return { a, dados, itens, total };
  };
  function refresh() {
    const { dados, itens, total } = read();
    $$("[data-venda]", modal).forEach(el => { el.hidden = dados.tipo === "bonificacao"; });
    $$("[data-bonus]", modal).forEach(el => { el.hidden = dados.tipo === "venda"; });
    get("otPagamento").hidden = dados.tipo === "bonificacao";
    get("otIEWrap").hidden = dados.tipoCliente !== "novo";
    const c = dados.cliente;
    const faltando = c && [["CNPJ", isValidCnpj(c.cnpj)], ["e-mail", !!c.email],
      ["telefone", !!c.telefone], ["endereço", !!c.endereco && !!accountById(get("otCliente").value)?.address]]
      .filter(([, ok]) => !ok).map(([label]) => label);
    get("otDados").textContent = faltando?.length ? "Confira na ficha: " + faltando.join(", ") + "." : "";
    get("otTotal").textContent = "Total do pedido: " + brl(total);
    get("otMsg").value = c ? mensagemOnTrade(dados, itens) : "";
  }
  modal.addEventListener("input", refresh);
  modal.addEventListener("change", refresh);
  if (readOnly) $$("input, select, textarea:not(#otMsg)", modal).forEach(el => { el.disabled = true; });
  refresh();

  const validar = () => {
    const r = read(), venda = r.dados.tipo !== "bonificacao", bonus = r.dados.tipo !== "venda";
    if (!r.a) { toast("Escolha o cliente."); return null; }
    if (r.dados.tipoCliente === "novo" && !r.dados.inscricaoEstadual) {
      toast("Informe a inscrição estadual do novo cliente ou ISENTO, se confirmado."); return null;
    }
    if (!r.dados.observacao || !r.dados.entrega) { toast("Preencha a observação e o horário de entrega."); return null; }
    const campos = $$("[data-venda] input, [data-bonus] input", modal).filter(x => !x.parentElement.hidden);
    if (campos.some(x => !x.validity.valid) ||
      (venda && (!r.itens.some(i => i.unit_price > 0) || $$('[id^="otVenda"]', modal).some((x, i) => x.valueAsNumber > 0 && !(get("otPreco" + i).valueAsNumber > 0)))) ||
      (bonus && !r.itens.some(i => i.unit_price === 0))) {
      toast("Confira as quantidades em packs e o preço das latas conforme o tipo de pedido."); return null;
    }
    return r;
  };
  get("otCopiar").onclick = async () => {
    if (!validar()) return;
    const campo = get("otMsg");
    try { await navigator.clipboard.writeText(campo.value); toast("Mensagem copiada. Cole no grupo Pedidos Time On Trade."); }
    catch { campo.focus(); campo.select(); toast("Mensagem selecionada. Copie e cole no grupo Pedidos Time On Trade."); }
  };
  if (!readOnly) get("otSalvar").onclick = () => {
    const r = validar();
    if (!r) return;
    const anteriores = order?.items || [];
    const itens = r.itens.map(i => ({ ...i,
      id: anteriores.find(x => x.description === i.description && (Number(x.unit_price) === 0) === (i.unit_price === 0))?.id || uid()
    }));
    const salvo = putItem("orders", {
      ...(order ? { id: order.id } : { status: "aberto" }),
      account_id: r.a.id, items: itens, total: r.total, notes: r.dados.observacao,
      on_trade: { cliente: r.dados.cliente, tipo: r.dados.tipo, tipoCliente: r.dados.tipoCliente,
        inscricaoEstadual: r.dados.inscricaoEstadual, entrega: r.dados.entrega, prazoEntrega, pagamento: r.dados.pagamento,
        comissaoTitular: otherSeller ? old.comissaoTitular : (r.dados.tipo !== "bonificacao" && get("otMinhaVenda").checked ? commissionOwner : null) }
    });
    if (!order) addOrderNote(salvo, "Pedido On Trade criado", brl(salvo.total));
    modal.close(); toast("Pedido salvo."); onSaved();
  };
}
