// M14 CRM — Clientes sem compra (nicho de rota, ex.: Bamba): importa a lista "nome, data da última compra, valor, dias sem comprar",
// sem duplicar contas, guarda a última compra como histórico de pedido e completa os dados com fontes públicas.
// Regras de dados:
//  - Nada é inventado. Telefone, endereço, contato e CNPJ só entram se achados em (1) conta ou lead captado que já está aqui,
//    ou (2) OpenStreetMap (Nominatim) com nome E cidade batendo, e cada dado grava a origem. O que não achar fica "a confirmar".
//  - CNPJ achado no mapa só é gravado depois de conferido na Receita (BrasilAPI) com cidade, bairro/nome e situação ATIVA.
//    Para os demais, use "Achar CNPJs" (base da Receita + BrasilAPI).
//  - Só preenche campo vazio; nunca sobrescreve o que você digitou.
// A lista em si NÃO fica no código (o repositório é público): vem da caixa de texto ou da chave privada m14_import_clientes_sem_compra.
import { state, niche, nicheAccounts, upsertAccount, addActivity, ensureTask, todayIso, nowIso, normCnpj, isValidCnpj } from "./store.js";
import { esc, $, toast, openModal, ic, fmtDate } from "./ui.js";
import { loadPool } from "./leads.js";
import { lookupCnpj } from "./prospect.js";
import { checkMatch } from "./leads.js";
import { ROUTE_CH } from "./route.js";
import { addEntry } from "./vendas.js";
import { cnpjBatchModal } from "./cnpj_lote.js";

export const IMPORT_KEY = "m14_import_clientes_sem_compra";
export const IMPORT_KEY_OMIE = "m14_import_vendas_omie";
const NOMINATIM = "https://nominatim.openstreetmap.org/search";
// retângulo do município do Rio de Janeiro (só para limitar a busca; a cidade é conferida de novo no resultado)
const RIO_VIEWBOX = "-43.80,-22.74,-43.08,-23.09";

const norm = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const STOP = new Set(["bar", "restaurante", "cafe", "e", "de", "do", "da", "dos", "das", "o", "a", "ltda", "me", "eireli", "the", "rio", "comercio", "alimentos", "bebidas", "lanchonete", "padaria", "s", "sa", "mercado", "banca"]);
export const tokens = s => norm(s).split(" ").filter(w => w.length > 2 && !STOP.has(w));
const brl = v => "R$ " + Number(v || 0).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const pad = n => String(n).padStart(2, "0");

/** "- NOME, 27/07, R$ 192,15, 126 dias" (uma por linha; hífen e linhas em branco são ignorados). */
export function parseList(text, today) {
  const t = today ? new Date(today) : new Date(), rows = [], bad = [];
  String(text || "").split(/\r?\n/).forEach(line => {
    const s = line.replace(/^\s*[-•*]\s*/, "").trim(); if (!s) return;
    const m = /^(.+?)\s*,\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\s*,\s*R\$\s*([\d.]+(?:,\d{1,2})?|\d+(?:\.\d{1,2})?)\s*(?:,\s*(\d+)\s*dias?)?\s*$/i.exec(s);
    if (!m) { bad.push(s); return; }
    const d = Number(m[2]), mo = Number(m[3]); let y = m[4] ? Number(m[4]) : t.getFullYear(); if (y < 100) y += 2000;
    if (d < 1 || d > 31 || mo < 1 || mo > 12) { bad.push(s); return; }
    let iso = `${y}-${pad(mo)}-${pad(d)}`;
    if (!m[4] && new Date(iso + "T12:00:00") > t) iso = `${y - 1}-${pad(mo)}-${pad(d)}`;   // data sem ano que cairia no futuro = ano anterior
    const raw = m[5]; const value = raw.includes(",") ? Number(raw.replace(/\./g, "").replace(",", ".")) : Number(raw);
    rows.push({ name: m[1].trim(), date: iso, value, days: m[6] ? Number(m[6]) : null });
  });
  return { rows, bad };
}

/** Já existe? igual (nome normalizado) = existe; contido/parecido = "parecido" (você decide); senão novo. */
export function planImport(rows, n) {
  const accs = nicheAccounts(n.id);
  return rows.map(r => {
    const k = norm(r.name), tk = tokens(r.name);
    const same = accs.find(a => norm(a.name) === k);
    if (same) return Object.assign({}, r, { status: "existe", account: same });
    const alike = tk.length ? accs.filter(a => { const at = tokens(a.name); return at.length && (tk.every(w => at.includes(w)) || at.every(w => tk.includes(w))); }) : [];
    if (alike.length === 1) return Object.assign({}, r, { status: "parecido", account: alike[0] });
    return Object.assign({}, r, { status: "novo", account: null });
  });
}

/** Cria as contas (fase "1º pedido"), o pedido histórico e a tarefa de reativação. Devolve as contas criadas/atualizadas. */
export function applyImport(plan, n, listDate) {
  const out = [];
  plan.forEach(p => {
    if (p.skip) return;
    const when = p.date + "T12:00:00.000Z";
    let a = p.status === "novo" ? null : p.account;
    if (!a) {
      a = upsertAccount({
        niche: n.id, name: p.name, stage: 5, segment: "", city: "Rio de Janeiro", uf: "RJ",
        source: "Importado: lista de clientes sem compra (informada pelo representante)",
        notes: `Última compra em ${fmtDate(p.date)}, ${brl(p.value)}${p.days != null ? `; ${p.days} dias sem comprar na data da lista` : ""}. Telefone, endereço, contato e CNPJ a confirmar.`,
        custom: { pedidos: 1, ultimo_pedido: p.date, valor_ultimo_pedido: p.value, importado_em: todayIso(), a_confirmar: ["telefone", "endereço", "CNPJ", "contato"] }
      });
    } else {
      const c = Object.assign({}, a.custom || {});
      if (!c.ultimo_pedido || c.ultimo_pedido < p.date) { c.ultimo_pedido = p.date; c.valor_ultimo_pedido = p.value; }
      if (!Number(c.pedidos)) c.pedidos = 1;
      upsertAccount({ id: a.id, custom: c, stage: Math.max(a.stage || 0, 5) });
    }
    const dup = state.activities.some(x => x.account_id === a.id && x.channel === ROUTE_CH.order && String(x.created_at).slice(0, 10) === p.date && /importado/i.test(x.title));
    if (!dup) addActivity({ account_id: a.id, niche: n.id, kind: "meeting", channel: ROUTE_CH.order, title: `Pedido importado: ${brl(p.value)}`, notes: "Histórico da lista de clientes sem compra.", created_at: when, done_at: when });
    ensureTask(a.id, "Reativar: contatar cliente sem compra", 0, "WhatsApp");
    out.push(a);
  });
  return out;
}


// ---------------------------------------------------------------- lista de volume (Omie): "NOME: N latas", em blocos "venda faturada" e "só bonificação"
export const OMIE_SRC = "dashboard do Omie informado por Michel (período editável)";
const CORP = new Set(["ltda", "me", "eireli", "epp", "sa", "s", "a"]);
const coreKey = s => norm(s).split(" ").filter(w => !CORP.has(w)).join(" ");
const decode = s => String(s || "").replace(/&amp;/g, "&");
/** Lê blocos "Com venda faturada" e "Só bonificação" com linhas "NOME: 36 latas". */
export function parseVolumeList(text) {
  const rows = [], bad = []; let kind = "";
  decode(text).split(/\r?\n/).forEach(line => {
    const s = line.replace(/^\s*[-•*]\s*/, "").trim(); if (!s) return;
    if (!/\d/.test(s) || !/latas?/i.test(s)) { if (/faturad/i.test(s)) kind = "faturada"; else if (/bonifica/i.test(s)) kind = "bonificacao"; else if (/^\d+\s+clientes|^fonte|^ent[aã]o|^tudo/i.test(s) || s.length > 70) return; else bad.push(s); return; }
    const m = /^(.+?)\s*[:\-]?\s*(\d[\d.]*)\s*latas?\b/i.exec(s);
    if (!m || !kind) { bad.push(s); return; }
    rows.push({ name: m[1].replace(/[:\s]+$/, "").trim(), latas: Number(m[2].replace(/\./g, "")), kind });
  });
  return { rows, bad };
}
/** Bate cada nome com a base: igual (sem LTDA/ME) = existe; contido = parecido (você decide); senão novo. Mostra antes/depois e conflitos. */
export function planVolume(rows, n) {
  const accs = nicheAccounts(n.id);
  return rows.map(r => {
    const k = coreKey(r.name), tk = tokens(r.name);
    let a = accs.find(x => coreKey(x.name) === k), status = a ? "existe" : "novo";
    if (!a && tk.length) { const al = accs.filter(x => { const at = tokens(x.name); return at.length && (tk.every(w => at.includes(w)) || at.every(w => tk.includes(w))); }); if (al.length === 1) { a = al[0]; status = "parecido"; } else if (al.length > 1) status = "ambiguo"; }
    const c = (a && a.custom) || {}, before = a ? (c.ultimo_pedido ? `última compra ${fmtDate(c.ultimo_pedido)}${c.valor_ultimo_pedido ? ", " + brl(c.valor_ultimo_pedido) : ""}` : (a.stage >= 5 ? "cliente, sem data de compra" : "fase " + a.stage)) : "";
    let after = "", conflito = "";
    if (r.kind === "faturada") after = `${r.latas} latas faturadas` + (a && a.stage < 5 ? "; fase passa a 1º pedido" : a ? "" : "; novo cliente (1º pedido)");
    else { after = `${r.latas} latas só em bonificação` + (a ? "" : "; nova conta em Degustação"); if (a && (c.valor_ultimo_pedido || c.ultimo_pedido)) conflito = "A lista sem compra registra uma compra" + (c.valor_ultimo_pedido ? " de " + brl(c.valor_ultimo_pedido) : "") + ", mas o Omie mostra só bonificação no período. Nada foi sobrescrito: confirme se foi venda ou bonificação."; }
    return Object.assign({}, r, { status, account: a || null, before, after, conflito, skip: status === "parecido" || status === "ambiguo" });
  });
}
/** Guarda total de latas por tipo, fonte e período; nunca troca última compra/valor existentes. Bonificação NÃO vira compra. */
export function applyVolume(plan, n, periodo, pIni, pFim) {
  const out = [], per = periodo || "";
  plan.forEach(p => {
    if (p.skip) return;
    const faturada = p.kind === "faturada"; let a = p.account;
    const mk = c => Object.assign(c, { fonte_vendas: OMIE_SRC, periodo_vendas: per, vendas_em: todayIso() }, faturada ? { latas_faturadas: p.latas } : { latas_bonificadas: p.latas });
    if (!a) {
      a = upsertAccount({ niche: n.id, name: p.name, stage: faturada ? 5 : 3, segment: "", city: "Rio de Janeiro", uf: "RJ", source: "Importado: vendas do Omie (informado pelo representante)",
        notes: faturada ? `${p.latas} latas com venda faturada no período ${per}. Data da compra, telefone, endereço, CNPJ e contato a confirmar.` : `${p.latas} latas só com bonificação no período ${per} (sem venda faturada). Telefone, endereço, CNPJ e contato a confirmar.`,
        custom: mk({ importado_em: todayIso(), praca_confirmar: true, a_confirmar: ["praça (RJ ou SP)", "telefone", "endereço", "CNPJ", "contato"] }) });
    } else {
      const c = mk(Object.assign({}, a.custom || {}));
      if (p.conflito) { c.conflito_venda = p.conflito; c.a_confirmar = [...new Set([...(c.a_confirmar || []), "venda x bonificação"])]; }
      const patch = { id: a.id, custom: c };
      if (faturada && a.stage < 5) patch.stage = 5;
      upsertAccount(patch);
    }
    addEntry(n.id, { account_id: a.id, name: a.name, kind: faturada ? "venda" : "bonificacao", latas: p.latas, periodo: per, pIni: pIni || "", pFim: pFim || "", fonte: OMIE_SRC, dedupe: `omie:${a.id}:${p.kind}:${pIni}:${pFim}`, nota: faturada ? "" : "Bonificação, não conta como compra." });
    const title = `Omie: ${p.latas} latas ${faturada ? "faturadas" : "só bonificação"}`;
    if (!state.activities.some(x => x.account_id === a.id && x.title === title)) addActivity({ account_id: a.id, niche: n.id, kind: "note", channel: "Omie", title, notes: `Período ${per}. ${faturada ? "Venda faturada." : "Bonificação, não conta como compra."}` });
    out.push(a);
  });
  return out;
}

// ---------------------------------------------------------------- completar dados
const emptyOf = (a, f) => !String((f === "bairro" ? (a.custom || {}).bairro : a[f]) || "").trim();
const setOrigin = (custom, field, src) => { custom.dados_origem = Object.assign({}, custom.dados_origem, { [field]: { fonte: src, em: todayIso() } }); };

/** Cruza com leads captados e contas do nicho (nome igual ou contido, só se houver um único candidato). */
export function crossRef(a, n) {
  const tk = tokens(a.name), k = norm(a.name); if (!tk.length) return null;
  const pool = loadPool(n.id), cands = [];
  Object.values(pool.leads || {}).forEach(l => {
    if (l.status === "descartado") return;
    const lt = tokens(l.name);
    if (norm(l.name) === k || (lt.length && tk.length > 1 && (tk.every(w => lt.includes(w)) || lt.every(w => tk.includes(w))))) cands.push(l);
  });
  if (cands.length !== 1) return cands.length > 1 ? { ambiguo: cands.length } : null;
  return { lead: cands[0] };
}

function resultName(r) { return r.name || (r.namedetails && r.namedetails.name) || String(r.display_name || "").split(",")[0]; }
function inRio(r) { const ad = r.address || {}; return norm(ad.city || ad.town || ad.municipality || ad.county) === "rio de janeiro" || /, rio de janeiro,/i.test(r.display_name || ""); }
/** Escolhe o resultado do mapa só se nome e cidade batem; ambíguo ou fraco = nada. */
export function pickOsm(list, a) {
  const tk = tokens(a.name), k = norm(a.name);
  const ok = (list || []).filter(r => {
    if (!inRio(r) || /^(boundary|place|highway|waterway)$/.test(r.class || "")) return false;
    const nm = resultName(r), rt = tokens(nm);
    if (norm(nm) === k) return true;
    if (tk.length < 2 || !rt.length) return false;          // nome de uma palavra só: só entra se for idêntico
    return tk.every(w => rt.includes(w)) || rt.every(w => tk.includes(w));
  });
  const uniq = [...new Map(ok.map(r => [String(r.lat).slice(0, 7) + "|" + String(r.lon).slice(0, 7), r])).values()];
  return uniq.length === 1 ? uniq[0] : null;
}
async function osmSearch(name) {
  const url = NOMINATIM + "?format=jsonv2&limit=6&countrycodes=br&addressdetails=1&extratags=1&namedetails=1&accept-language=pt-BR&viewbox=" + RIO_VIEWBOX + "&bounded=1&q=" + encodeURIComponent(name + ", Rio de Janeiro");
  const r = await fetch(url, { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error("o serviço de mapas respondeu " + r.status);
  const j = await r.json(); return Array.isArray(j) ? j : [];
}
const firstPhone = v => { const s = String(v || "").split(/[;,]/)[0].trim(); return s.replace(/\D/g, "").length >= 8 ? s : ""; };

/** Completa UMA conta. Devolve { campos: [...], fonte, status } ; nunca sobrescreve campo preenchido. */
export async function enrichOne(a, n, fetcher) {
  const found = {}; let fonte = "", status = "nao_encontrado";
  const x = crossRef(a, n);
  if (x && x.lead) {
    const l = x.lead;
    found.address = [l.address, l.bairro, l.postcode ? "CEP " + l.postcode : ""].filter(Boolean).join(" - "); found.bairro = l.bairro; found.phone = l.phone || l.whatsapp;
    found.website = l.website; found.instagram = l.instagram; found.email = l.email; found.lat = l.lat; found.lon = l.lon;
    if (l.cnpj && l.match && l.match.ok) { found.cnpj = l.cnpj; found.cnpj_fonte = "lead captado, conferido na Receita"; }
    fonte = "lead já captado (OpenStreetMap" + (l.receita ? " e Receita" : "") + ")"; status = "base";
  } else if (x && x.ambiguo) status = "ambiguo";
  const needMap = ["address", "phone"].some(f => !found[f] && emptyOf(a, f));
  if (needMap && status !== "ambiguo") {
    try {
      const r = pickOsm(await (fetcher || osmSearch)(a.name), a);
      if (r) {
        const ad = r.address || {}, ex = r.extratags || {};
        found.address = found.address || [[ad.road, ad.house_number].filter(Boolean).join(", "), ad.suburb || ad.neighbourhood, ad.postcode ? "CEP " + ad.postcode : ""].filter(Boolean).join(" - ");
        found.bairro = found.bairro || ad.suburb || ad.neighbourhood || ""; found.phone = found.phone || firstPhone(ex.phone || ex["contact:phone"] || ex["contact:mobile"]);
        found.website = found.website || ex.website || ex["contact:website"] || ""; found.email = found.email || String(ex.email || ex["contact:email"] || "").toLowerCase();
        const ig = ex["contact:instagram"] || ex.instagram || ""; if (ig && !found.instagram) { const m = /instagram\.com\/([^/?#]+)/i.exec(ig); found.instagram = "@" + (m ? m[1] : ig.replace(/^@/, "")); }
        found.lat = found.lat || Number(Number(r.lat).toFixed(6)); found.lon = found.lon || Number(Number(r.lon).toFixed(6));
        const vat = normCnpj(String(ex["ref:vatin"] || ex["ref:CNPJ"] || ex.cnpj || "").replace(/^BR/i, ""));
        if (isValidCnpj(vat) && !found.cnpj) found.cnpj_mapa = vat;
        fonte = fonte || "OpenStreetMap (nome e cidade conferem)"; status = "mapa";
      } else if (status === "nao_encontrado") status = "nao_achou";
    } catch (e) { status = "erro"; found._erro = e.message || String(e); }
  }
  // CNPJ do mapa: só entra se a Receita confirmar cidade, bairro/nome e situação ativa
  if (found.cnpj_mapa && emptyOf(a, "cnpj")) {
    try {
      const rr = await lookupCnpj(found.cnpj_mapa);
      if (rr.ok) { const m = checkMatch({ name: a.name, city: "Rio de Janeiro", bairro: found.bairro || (a.custom || {}).bairro || "" }, rr.data); if (m.ok) { found.cnpj = found.cnpj_mapa; found.cnpj_fonte = "OpenStreetMap, conferido na Receita"; found.legal_name = rr.data.razao_social; } else found._cnpj_nao_confere = m.why.join(", "); }
    } catch (e) { /* sem rede: fica para o "Achar CNPJs" */ }
  }
  const campos = [], custom = Object.assign({}, a.custom || {}), patch = { id: a.id };
  const put = (f, v, src) => { if (v && emptyOf(a, f)) { patch[f] = v; campos.push(f); setOrigin(custom, f, src || fonte); } };
  put("address", found.address); put("phone", found.phone); put("website", found.website); put("instagram", found.instagram); put("email", found.email);
  if (found.cnpj && emptyOf(a, "cnpj")) { patch.cnpj = found.cnpj; campos.push("cnpj"); setOrigin(custom, "cnpj", found.cnpj_fonte); if (found.legal_name && !a.legal_name) patch.legal_name = found.legal_name; }
  if (found.bairro && emptyOf(a, "bairro")) { custom.bairro = found.bairro; campos.push("bairro"); setOrigin(custom, "bairro", fonte); }
  if (found.lat && !custom.lat) { custom.lat = found.lat; custom.lon = found.lon; }
  const falta = [];
  if (!(patch.phone || a.phone)) falta.push("telefone"); if (!(patch.address || a.address)) falta.push("endereço"); if (!(patch.cnpj || a.cnpj)) falta.push("CNPJ"); if (!a.contact_name) falta.push("contato");
  custom.a_confirmar = falta; custom.dados_em = todayIso();
  patch.custom = custom;
  if (campos.length) patch.notes = [a.notes, `Dados completados em ${fmtDate(todayIso())}: ${campos.join(", ")} (fonte: ${fonte}).`].filter(Boolean).join("\n");
  upsertAccount(patch);
  return { campos, fonte, status, falta, cnpjNaoConfere: found._cnpj_nao_confere || "", erro: found._erro || "" };
}

/** Todas as contas do nicho que vieram da importação e ainda têm algo a confirmar. */
export function pendingEnrich(n) { return nicheAccounts(n.id).filter(a => (a.custom || {}).importado_em && ((a.custom || {}).a_confirmar || []).length && (a.custom || {}).dados_em !== todayIso()); }

export async function enrichAll(list, n, onStep, fetcher) {
  const res = [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i]; if (onStep) onStep(`Buscando ${i + 1} de ${list.length}: ${a.name}`);
    const r = await enrichOne(a, n, fetcher); res.push(Object.assign({ id: a.id, name: a.name }, r));
    if (i < list.length - 1 && (r.status === "mapa" || r.status === "nao_achou") && !fetcher) await new Promise(rs => setTimeout(rs, 1100));   // regra do Nominatim: no máximo 1 consulta por segundo
  }
  return res;
}

// ---------------------------------------------------------------- tela
const STAT = { novo: ["Novo", "ok"], existe: ["Já existe (atualiza a última compra)", ""], parecido: ["Parecido com uma conta existente", "warn"] };
const RES = { base: "achou na base", mapa: "achou no mapa", nao_achou: "não achou no mapa", ambiguo: "mais de um parecido", erro: "mapa indisponível", nao_encontrado: "sem fonte" };

/** Listas que já estão gravadas na conta (m14_kv) e ainda não foram importadas neste navegador. */
export function pendingSeeds() {
  return [[IMPORT_KEY, "clientes sem compra"], [IMPORT_KEY_OMIE, "clientes com venda e bonificação (Omie)"]].filter(([k]) => { try { const v = JSON.parse(localStorage.getItem(k) || "null"); return !!(v && v.text); } catch (e) { return false; } }).map(x => x[1]);
}
export function semCompraModal(n, ctx) {
  let seed = "", seedKey = IMPORT_KEY; for (const k of [IMPORT_KEY, IMPORT_KEY_OMIE]) { try { const v = JSON.parse(localStorage.getItem(k) || "null"); if (v && v.text) { seed = v.text; seedKey = k; break; } } catch (e) { /* ignore */ } }
  const m = openModal({ title: "Clientes sem compra", size: "lg", focus: false, body: `<div id="scBody"></div>` });
  const body = $("#scBody", m); let plan = [], last = [];
  const stepPaste = () => {
    body.innerHTML = `<div class="stack"><div class="hint">Cole a lista, uma linha por cliente: <b>NOME, dd/mm, R$ valor, N dias</b>. Contas que já existem não são duplicadas. Nada é inventado: telefone, endereço, contato e CNPJ ficam "a confirmar" até serem achados em fonte pública.</div>
      <textarea class="input" id="scTxt" rows="12" placeholder="- NOME DO CLIENTE, 27/07, R$ 192,15, 126 dias">${esc(seed)}</textarea>
      <div class="row"><div class="grow small muted" id="scMsg"></div><button class="btn pri" id="scPrev">Conferir lista</button></div>
      ${pendingEnrich(n).length ? `<div class="notice">${pendingEnrich(n).length} cliente(s) importado(s) ainda com dados a confirmar. <button class="btn sm" id="scGo">Completar dados agora</button></div>` : ""}</div>`;
    $("#scPrev", body).onclick = () => {
      const txt = $("#scTxt", body).value;
      if (/latas?\b/i.test(txt) && !/\d{1,2}\/\d{1,2}/.test(txt)) { const v = parseVolumeList(txt); if (!v.rows.length) { $("#scMsg", body).textContent = "Nenhuma linha reconhecida."; return; } plan = planVolume(v.rows, n); stepVolume(v.bad); return; }
      const { rows, bad } = parseList(txt);
      if (!rows.length) { $("#scMsg", body).textContent = "Nenhuma linha reconhecida."; return; }
      plan = planImport(rows, n); plan.forEach(p => { p.skip = p.status === "parecido"; }); stepPreview(bad);
    };
    const go = $("#scGo", body); if (go) go.onclick = () => stepEnrich(pendingEnrich(n));
  };
  const stepVolume = bad => {
    const cnt = k => plan.filter(p => p.status === k).length, fat = plan.filter(p => p.kind === "faturada"), bon = plan.filter(p => p.kind !== "faturada");
    const sum = l => l.reduce((t, p) => t + p.latas, 0), conf = plan.filter(p => p.conflito).length;
    body.innerHTML = `<div class="stack">${bad && bad.length ? `<div class="notice warn">${bad.length} linha(s) não reconhecida(s): ${esc(bad.slice(0, 3).join(" | "))}</div>` : ""}
      <div class="notice" id="vSum"><b>${plan.length} clientes</b>: ${cnt("existe")} já existiam, ${cnt("novo")} novos, ${cnt("parecido") + cnt("ambiguo")} parecidos/ambíguos (desmarcados, você decide). Faturada: ${fat.length} clientes, ${sum(fat)} latas. Só bonificação: ${bon.length} clientes, ${sum(bon)} latas.${conf ? ` <b>${conf} com conflito</b> com a lista sem compra.` : ""}</div>
      <div class="grid-2"><label class="fld"><span>Período das vendas (início)</span><input class="input" type="date" id="vIni" value="2026-07-01"></label><label class="fld"><span>Fim</span><input class="input" type="date" id="vFim" value="2026-12-15"></label></div>
      <div class="hint">Bonificação não conta como compra. Praça: o texto cita SP e RJ; as contas novas entram como Rio de Janeiro e ficam com a praça a confirmar. Nada existente é sobrescrito.</div>
      <div class="tbl-wrap"><table class="tbl" id="vTbl"><thead><tr><th></th><th>Cliente</th><th>Tipo</th><th class="r">Latas</th><th>Situação</th><th>Antes → Depois</th></tr></thead><tbody>
      ${plan.map((p, i) => `<tr><td><input type="checkbox" data-vk="${i}" ${p.skip ? "" : "checked"} aria-label="Importar ${esc(p.name)}"></td><td>${esc(p.name)}${p.account && p.status !== "existe" ? `<div class="small faint">parecido com ${esc(p.account.name)}</div>` : ""}</td><td>${p.kind === "faturada" ? "Faturada" : "Só bonificação"}</td><td class="r num">${p.latas}</td><td><span class="tag ${p.status === "novo" ? "ok" : p.status === "existe" ? "" : "warn"}">${p.status === "novo" ? "Novo" : p.status === "existe" ? "Já existe" : "Parecido"}</span></td><td class="small">${p.before ? esc(p.before) + " → " : ""}${esc(p.after)}${p.conflito ? `<div class="notice warn" style="margin-top:4px">${esc(p.conflito)}</div>` : ""}</td></tr>`).join("")}</tbody></table></div>
      <div class="row"><button class="btn ghost" id="vBack">Voltar</button><div class="grow"></div><button class="btn pri" id="vDo">Importar selecionados</button></div></div>`;
    body.querySelectorAll("[data-vk]").forEach(c => c.onchange = () => { plan[Number(c.dataset.vk)].skip = !c.checked; });
    $("#vBack", body).onclick = stepPaste;
    $("#vDo", body).onclick = () => {
      const per = fmtDate($("#vIni", body).value) + " a " + fmtDate($("#vFim", body).value);
      const made = applyVolume(plan, n, per, $("#vIni", body).value, $("#vFim", body).value);
      try { localStorage.removeItem(seedKey); } catch (e) { /* ignore */ }
      toast(made.length + " cliente(s) atualizados/importados."); ctx.render();
      stepEnrich(made.filter(a => ((a.custom || {}).a_confirmar || []).length));
    };
  };
  const stepPreview = bad => {
    body.innerHTML = `<div class="stack">${bad && bad.length ? `<div class="notice warn">${bad.length} linha(s) não reconhecida(s): ${esc(bad.slice(0, 3).join(" | "))}</div>` : ""}
      <div class="tbl-wrap"><table class="tbl" id="scTbl"><thead><tr><th></th><th>Cliente</th><th>Última compra</th><th class="r">Valor</th><th>Situação</th></tr></thead><tbody>
      ${plan.map((p, i) => `<tr><td><input type="checkbox" data-sk="${i}" ${p.skip ? "" : "checked"} aria-label="Importar ${esc(p.name)}"></td><td>${esc(p.name)}${p.account && p.status === "parecido" ? `<div class="small faint">parecido com ${esc(p.account.name)}</div>` : ""}</td><td>${esc(fmtDate(p.date))}${p.days != null ? `<div class="small faint">${p.days} dias na data da lista</div>` : ""}</td><td class="r num">${brl(p.value)}</td><td><span class="tag ${STAT[p.status][1]}">${esc(STAT[p.status][0])}</span></td></tr>`).join("")}
      </tbody></table></div>
      <div class="row"><button class="btn ghost" id="scBack">Voltar</button><div class="grow"></div><button class="btn pri" id="scDo">Importar selecionados</button></div></div>`;
    body.querySelectorAll("[data-sk]").forEach(c => c.onchange = () => { plan[Number(c.dataset.sk)].skip = !c.checked; });
    $("#scBack", body).onclick = stepPaste;
    $("#scDo", body).onclick = () => {
      const made = applyImport(plan, n);
      try { localStorage.removeItem(seedKey); } catch (e) { /* ignore */ }
      toast(made.length + (made.length === 1 ? " cliente importado." : " clientes importados.")); ctx.render();
      stepEnrich(made);
    };
  };
  const stepEnrich = list => {
    body.innerHTML = `<div class="stack"><div class="hint">Vou procurar endereço, telefone e site em fontes públicas (contas e leads que você já tem; depois o OpenStreetMap). Só entra o que bate em nome e cidade, com a origem anotada. O que não achar fica "a confirmar".</div>
      <div class="row"><button class="btn pri" id="scRun">Completar dados de ${list.length} cliente(s)</button><button class="btn ghost" id="scSkip">Agora não</button><div class="grow small muted" id="scProg"></div></div><div id="scRes"></div></div>`;
    $("#scSkip", body).onclick = () => m.close();
    $("#scRun", body).onclick = async () => {
      $("#scRun", body).disabled = true;
      last = await enrichAll(list, n, t => { $("#scProg", body).textContent = t; });
      ctx.render();
      $("#scProg", body).textContent = "Concluído.";
      $("#scRes", body).innerHTML = `<div class="tbl-wrap"><table class="tbl" id="scOut"><thead><tr><th>Cliente</th><th>Resultado</th><th>Preencheu</th><th>A confirmar</th></tr></thead><tbody>
        ${last.map(r => `<tr><td>${esc(r.name)}</td><td>${esc(RES[r.status] || r.status)}${r.erro ? `<div class="small faint">${esc(r.erro)}</div>` : ""}</td><td class="small">${r.campos.length ? esc(r.campos.join(", ")) + `<div class="faint">fonte: ${esc(r.fonte)}</div>` : "–"}</td><td class="small">${r.falta.length ? esc(r.falta.join(", ")) : "nada"}${r.cnpjNaoConfere ? `<div class="faint">CNPJ do mapa não conferiu: ${esc(r.cnpjNaoConfere)}</div>` : ""}</td></tr>`).join("")}</tbody></table></div>
        <div class="row" style="margin-top:10px"><button class="btn" id="scCnpj">${ic("search")}Achar CNPJs (Receita)</button><div class="grow"></div><button class="btn" id="scClose">Fechar</button></div>`;
      $("#scClose", body).onclick = () => m.close();
      $("#scCnpj", body).onclick = () => { m.close(); cnpjBatchModal(n, ctx); };
    };
  };
  stepPaste();
  return m;
}
