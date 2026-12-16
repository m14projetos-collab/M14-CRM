// M14 CRM — Eventos (nicho Bamba). Modelado SÓ no que a "Cartilha BAMBA 2.0 / Eventos" (guia interno da Bamba) traz:
// critério comercial (venda x bonificação), contrapartidas, estrutura obrigatória, regiões e comunidades foco, ações próprias e checklist.
// A cartilha NÃO traz preços, volumes, comissão nem verba: o app não calcula valores, só aplica os critérios e mostra o veredito.
// Uso interno: esta área não entra em proposta nem em catálogo do cliente.
import { state, niche, todayIso, uid } from "./store.js";
import { esc, $, toast, openModal, ic, fmtDate } from "./ui.js";
import { parseNum, printHtml } from "./revenda.js";
import { heroHtml, docHeaderHtml, cardHtml } from "./bamba_arte.js";

export const EV_KEY = "m14_eventos_";
export const FUNIL = ["Prospecção", "Em negociação", "Aprovado", "Realizado", "Não participar"];
export const REGIOES = ["SP · Barra Funda", "SP · Santa Cecília", "SP · Vila Madalena", "SP · Higienópolis", "RJ · Glória", "RJ · Botafogo", "RJ · Leme", "BH · Savassi", "BH · Centro", "BH · Pampulha", "Trancoso", "Paraty"];
export const COMUNIDADES = ["Nutricionistas (prioridade)", "Bambarte (arte e cultura)", "Movimento e bem-estar", "Famílias", "Gastronomia", "Música"];
export const CONTRAPARTIDAS = ["Logo no backdrop e nos materiais de comunicação", "Posts, stories e menções (buscar collab)", "Ações paralelas, como samples em media kits", "Produção de conteúdo, exclusividade e oportunidades comerciais"];
export const ESTRUTURAS = [["carrinho", "Carrinho e guarda-sol BAMBA"], ["baldinho", "Baldinho"], ["bandeja", "Volante em bandejas"]];
export const PROPRIOS = [["bambambulante", "BAMBAMBULANTE (venda direta e histórias dos ambulantes)"], ["carro_som", "Carro de som (itinerário perto dos PDVs BAMBA)"], ["outro", "Outra ativação própria"]];
export const EXECUCAO = ["Jingle em loop (se houver carrinho)", "Produto sempre gelado", "Materiais impecáveis", "Promotores uniformizados e treinados", "Equipe dimensionada ao potencial"];

const load = nid => { try { const v = JSON.parse(localStorage.getItem(EV_KEY + nid) || "[]"); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
const save = (nid, l) => { try { localStorage.setItem(EV_KEY + nid, JSON.stringify(l)); } catch (e) { toast("Memória do navegador cheia."); } };
export const listEvents = nid => load(nid);
export const saveEvents = save;
const RANK = { ok: 0, ceo: 1, nao: 2 };

/** Aplica os critérios da cartilha. Devolve { verdict: "ok"|"ceo"|"nao", reasons: [{lvl,text}], checklist: [{q, ok}] }. */
export function evaluate(ev) {
  const R = []; const add = (lvl, text) => R.push({ lvl, text });
  const ctr = (ev.contrapartidas || []).length > 0;
  if (ev.tipo === "proprio") {
    if (!ev.proprio) add("ceo", "Escolha o tipo da ação própria.");
    if (!ev.vinculo) add("ceo", "Ação própria deve estar vinculada à venda direta ou indireta, ao trade de rua ou a uma ação específica da marca.");
  } else {
    const b = Number(ev.bonif); const has = Number.isFinite(b) && ev.bonif !== "" && ev.bonif != null;
    if (!has) add("ceo", "Informe o % do volume que será bonificado (0 = 100% venda).");
    else if (b >= 100 && !ctr) add("nao", "Sem venda e sem contrapartida: não participar.");
    else if (b > 50 && !ctr) add("ceo", "Venda abaixo de 50%: negociar contrapartidas concretas com o MKT (obrigatório) e levar ao CEO.");
    else if (b > 50) add("ceo", b >= 100 ? "100% bonificação: exige aprovação do CEO (contrapartidas informadas)." : "Venda abaixo de 50%: exige aprovação do CEO (contrapartidas informadas).");
  }
  if (ev.estrutura === "bandeja") add("nao", "Formato não permitido: BAMBA exclusivamente volante em bandejas.");
  if (ev.estrutura === "baldinho") {
    const p = Number(ev.pessoas);
    if (!(p > 0 && p < 50)) add("ceo", "Baldinho só é exceção quando o evento tem menos de 50 pessoas estimadas e carrinho e guarda-sol não foram autorizados.");
    else add("ok", "Baldinho: exceção permitida (menos de 50 pessoas); garanta a visibilidade do produto.");
  }
  if (ev.tipo !== "proprio") {
    if (!ev.regiao) add("ceo", "Informe a região.");
    else if (ev.regiao === "fora") add("ceo", "Fora das regiões foco: sujeito à autorização do CEO.");
    if (!ev.comunidade) add("ceo", "Informe a comunidade.");
    else if (ev.comunidade === "fora") add("ceo", "Fora das comunidades foco: sujeito à autorização do CEO.");
  }
  let verdict = "ok"; R.forEach(r => { if (RANK[r.lvl] > RANK[verdict]) verdict = r.lvl; });
  const third = ev.tipo !== "proprio";
  const checklist = [
    { q: "Modelo de venda e bonificação dentro da política?", ok: ev.tipo === "proprio" ? !!ev.vinculo : (ev.bonif !== "" && ev.bonif != null && Number(ev.bonif) <= 50) },
    { q: "Contrapartidas negociadas com MKT, quando aplicável?", ok: !third || Number(ev.bonif) <= 50 || ctr },
    { q: "Região e comunidade dentro do foco?", ok: !third || (!!ev.regiao && ev.regiao !== "fora" && !!ev.comunidade && ev.comunidade !== "fora") },
    { q: "Estrutura, produto e equipe conforme o padrão?", ok: ev.estrutura === "carrinho" && (ev.execucao || []).length === EXECUCAO.length },
    { q: "Se houver exceção, autorização do CEO obtida?", ok: verdict === "ok" || !!ev.ceoOk }
  ];
  if (verdict === "ceo" && ev.ceoOk) verdict = "ok_ceo";
  return { verdict, reasons: R, checklist };
}
const VT = { ok: ["Autorizado", "ok"], ok_ceo: ["Autorizado com OK do CEO", "ok"], ceo: ["Precisa de aprovação do CEO", "warn"], nao: ["Não participar", "bad"] };

export function renderEventos(el, ctx) {
  const n = niche(); if (!n.eventPolicy) { el.innerHTML = `<div class="empty">Este nicho não tem a política de eventos.</div>`; return; }
  const list = load(n.id).sort((a, b) => String(a.data || "9999").localeCompare(String(b.data || "9999")));
  const by = s => list.filter(e => e.funil === s).length;
  el.innerHTML = `
    ${heroHtml(n, "Eventos", "Cadastro, funil e checagem pelos critérios da cartilha. Fonte: " + n.eventPolicy.source + ". Não vai para o cliente.", true)}
    <div class="row" style="margin-bottom:10px"><div class="grow"></div><button class="btn" id="evPrint">${ic("printer")}Imprimir / PDF (interno)</button><button class="btn pri" id="evNew">${ic("plus")}Novo evento</button></div>
    <div class="grid-4" id="evKpi">${FUNIL.map(s => `<div class="kpi"><div class="kpi-l">${esc(s)}</div><div class="kpi-v" data-fn="${esc(s)}">${by(s)}</div></div>`).join("").slice(0)}</div>
    <section class="panel" style="margin-top:12px"><div class="panel-b">
      ${list.length ? `<div class="tbl-wrap"><table class="tbl" id="evTbl"><thead><tr><th>Evento</th><th>Data e local</th><th>Contato</th><th class="r">Pessoas</th><th>Funil</th><th>Pela cartilha</th></tr></thead><tbody>
        ${list.map(e => { const v = VT[evaluate(e).verdict]; return `<tr data-ev="${e.id}" tabindex="0" style="cursor:pointer"><td><b>${esc(e.nome)}</b><div class="small faint">${e.tipo === "proprio" ? "Ação própria" : "Evento de terceiro"}</div></td><td class="small">${e.data ? esc(fmtDate(e.data)) : "sem data"}<div class="faint">${esc(e.local || "")}</div></td><td class="small">${esc(e.contato || "")}<div class="faint">${esc(e.telefone || "")}</div></td><td class="r num">${e.pessoas || "–"}</td><td>${esc(e.funil)}</td><td><span class="tag ${v[1]}">${v[0]}</span></td></tr>`; }).join("")}</tbody></table></div>`
        : `<div class="empty">Nenhum evento cadastrado. Use "Novo evento".</div>`}
    </div></section>`;
  $("#evNew", el).onclick = () => eventModal(n, null, ctx);
  $("#evPrint", el).onclick = () => printHtml(eventosDocHtml(n, list));
  el.querySelectorAll("[data-ev]").forEach(r => { const open = () => eventModal(n, load(n.id).find(x => x.id === r.dataset.ev), ctx); r.onclick = open; r.onkeydown = e => { if (e.key === "Enter") open(); }; });
}

/** PDF interno dos eventos: sempre carimbado "USO INTERNO". Sem valores (a cartilha não traz). */
export function eventosDocHtml(n, list) {
  const th = `style="text-align:left;background:#001F5F;color:#fff;padding:5px 7px"`, td = `style="border-bottom:1px solid #ddd;padding:5px 7px"`;
  const cnt = s => list.filter(e => e.funil === s).length;
  return `<div class="prop-doc">${docHeaderHtml(n, "Eventos", "Pela Cartilha BAMBA 2.0 · " + fmtDate(todayIso()), true)}
    <div style="display:grid;grid-template-columns:repeat(${FUNIL.length},1fr);gap:8px;margin:10px 0">${FUNIL.map(f => cardHtml(f, cnt(f))).join("")}</div>
    ${list.length ? `<table style="border-collapse:collapse;width:100%;font-size:12px"><thead><tr><th ${th}>Evento</th><th ${th}>Data e local</th><th ${th}>Pessoas</th><th ${th}>Funil</th><th ${th}>Pela cartilha</th></tr></thead><tbody>${list.map(e => { const r = evaluate(e), v = VT[r.verdict]; return `<tr><td ${td}><b>${esc(e.nome)}</b><br>${e.tipo === "proprio" ? "Ação própria" : "Evento de terceiro"}</td><td ${td}>${e.data ? esc(fmtDate(e.data)) : "sem data"}<br>${esc(e.local || "")}</td><td ${td}>${e.pessoas || "–"}</td><td ${td}>${esc(e.funil)}</td><td ${td}><b>${v[0]}</b>${r.reasons.length ? `<br>${r.reasons.map(q => esc(q.text)).join(" ")}` : ""}</td></tr>`; }).join("")}</tbody></table>` : `<p>Nenhum evento cadastrado.</p>`}
    <p style="font-size:11px;margin-top:10px">Documento interno da operação. Critérios da Cartilha BAMBA 2.0 / Eventos; a cartilha não traz valores, volumes nem verba.</p></div>`;
}

function eventModal(n, ev, ctx) {
  const e = Object.assign({ id: uid(), tipo: "terceiro", funil: FUNIL[0], bonif: "", contrapartidas: [], execucao: [], estrutura: "carrinho", regiao: "", comunidade: "" }, ev || {});
  const sel = (id, opts, val, ph) => `<select class="input" id="${id}"><option value="">${ph}</option>${opts.map(o => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${val === v ? "selected" : ""}>${esc(l)}</option>`; }).join("")}</select>`;
  const chk = (name, arr, vals) => arr.map((c, i) => `<label class="chk"><input type="checkbox" data-${name}="${i}" ${(vals || []).includes(c) ? "checked" : ""}> ${esc(c)}</label>`).join("");
  const m = openModal({ title: ev ? "Evento" : "Novo evento", size: "lg", focus: false, body: `<div class="stack">
    <div class="grid-2"><label class="fld"><span>Nome do evento</span><input class="input" id="evNome" value="${esc(e.nome || "")}"></label>
      <label class="fld"><span>Tipo</span><select class="input" id="evTipo"><option value="terceiro" ${e.tipo === "terceiro" ? "selected" : ""}>Evento de terceiro</option><option value="proprio" ${e.tipo === "proprio" ? "selected" : ""}>Ação ou evento próprio da Bamba</option></select></label></div>
    <div class="grid-3"><label class="fld"><span>Data</span><input class="input" type="date" id="evData" value="${esc(e.data || "")}"></label>
      <label class="fld"><span>Local</span><input class="input" id="evLocal" value="${esc(e.local || "")}"></label>
      <label class="fld"><span>Pessoas estimadas</span><input class="input" id="evPes" value="${esc(e.pessoas || "")}"></label></div>
    <div class="grid-3"><label class="fld"><span>Contato (organizador)</span><input class="input" id="evContato" value="${esc(e.contato || "")}"></label>
      <label class="fld"><span>Telefone / WhatsApp</span><input class="input" id="evTel" value="${esc(e.telefone || "")}"></label>
      <label class="fld"><span>Funil</span>${sel("evFunil", FUNIL, e.funil, "Fase")}</label></div>
    <div id="evTerceiro" class="stack"><div class="grid-3">
      <label class="fld"><span>% do volume bonificado (0 = 100% venda)</span><input class="input" id="evBonif" value="${esc(e.bonif)}"></label>
      <label class="fld"><span>Região</span><select class="input" id="evReg"><option value="">Escolha</option>${REGIOES.map(r => `<option ${e.regiao === r ? "selected" : ""}>${esc(r)}</option>`).join("")}<option value="fora" ${e.regiao === "fora" ? "selected" : ""}>Fora das regiões foco</option></select></label>
      <label class="fld"><span>Comunidade</span><select class="input" id="evCom"><option value="">Escolha</option>${COMUNIDADES.map(r => `<option ${e.comunidade === r ? "selected" : ""}>${esc(r)}</option>`).join("")}<option value="fora" ${e.comunidade === "fora" ? "selected" : ""}>Fora das comunidades foco</option></select></label></div>
      <div><b class="small">Contrapartidas negociadas (com o MKT)</b><div class="stack">${chk("ctr", CONTRAPARTIDAS, e.contrapartidas)}</div></div></div>
    <div id="evProprio" class="stack"><label class="fld"><span>Tipo de ação própria</span>${sel("evProp", PROPRIOS, e.proprio, "Escolha")}</label>
      <label class="chk"><input type="checkbox" id="evVinc" ${e.vinculo ? "checked" : ""}> Vinculada à venda direta ou indireta, ao trade de rua ou a uma ação específica da marca</label></div>
    <div class="grid-2"><label class="fld"><span>Estrutura</span>${sel("evEst", ESTRUTURAS, e.estrutura, "Escolha")}</label><div></div></div>
    <div><b class="small">Execução (padrão da cartilha)</b><div class="stack">${chk("exe", EXECUCAO, e.execucao)}</div></div>
    <label class="chk"><input type="checkbox" id="evCeo" ${e.ceoOk ? "checked" : ""}> Autorização do CEO obtida (marque só se houver exceção autorizada)</label>
    <label class="fld"><span>Observações</span><textarea class="input" id="evObs" rows="2">${esc(e.obs || "")}</textarea></label>
    <div id="evVer"></div>
    <div class="row">${ev ? `<button class="btn ghost" id="evDel">Excluir</button>` : ""}<div class="grow"></div><button class="btn pri" id="evSave">Salvar</button></div></div>` });
  const read = () => {
    const t = $("#evTipo", m).value, pes = parseNum($("#evPes", m).value), bon = $("#evBonif", m).value.trim();
    return Object.assign({}, e, { nome: $("#evNome", m).value.trim(), tipo: t, data: $("#evData", m).value, local: $("#evLocal", m).value.trim(), pessoas: Number.isFinite(pes) ? pes : "", contato: $("#evContato", m).value.trim(), telefone: $("#evTel", m).value.trim(),
      funil: $("#evFunil", m).value || FUNIL[0], bonif: bon === "" ? "" : parseNum(bon), regiao: $("#evReg", m).value, comunidade: $("#evCom", m).value,
      contrapartidas: CONTRAPARTIDAS.filter((c, i) => m.querySelector(`[data-ctr="${i}"]`).checked), execucao: EXECUCAO.filter((c, i) => m.querySelector(`[data-exe="${i}"]`).checked),
      proprio: $("#evProp", m).value, vinculo: $("#evVinc", m).checked, estrutura: $("#evEst", m).value, ceoOk: $("#evCeo", m).checked, obs: $("#evObs", m).value.trim() });
  };
  const refresh = () => {
    const x = read(), r = evaluate(x), v = VT[r.verdict];
    $("#evTerceiro", m).style.display = x.tipo === "proprio" ? "none" : ""; $("#evProprio", m).style.display = x.tipo === "proprio" ? "" : "none";
    $("#evVer", m).innerHTML = `<div class="notice ${v[1]}" id="evVerdict"><b>${v[0]}</b>${r.reasons.length ? `<ul>${r.reasons.map(q => `<li>${esc(q.text)}</li>`).join("")}</ul>` : ""}</div>
      <div class="small"><b>Checklist antes de fechar</b><ul id="evCheck" style="list-style:none;padding:0;margin:4px 0">${r.checklist.map(c => `<li>${c.ok ? "Sim" : "Pendente"} · ${esc(c.q)}</li>`).join("")}</ul></div>`;
  };
  m.addEventListener("input", refresh); m.addEventListener("change", refresh); refresh();
  $("#evSave", m).onclick = () => {
    const x = read(); if (!x.nome) { toast("Informe o nome do evento."); return; }
    const l = load(n.id), i = l.findIndex(z => z.id === x.id); x.atualizado = todayIso(); if (i >= 0) l[i] = x; else l.push(x);
    save(n.id, l); m.close(); toast("Evento salvo."); ctx.render();
  };
  const d = $("#evDel", m); if (d) d.onclick = () => { save(n.id, load(n.id).filter(z => z.id !== e.id)); m.close(); ctx.render(); };
}
