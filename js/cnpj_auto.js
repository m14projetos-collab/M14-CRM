// M14 CRM — Achar e conferir CNPJ automaticamente (Captar leads e Carteira).
// Como funciona, sem fonte paga:
//  1. Base da Receita: arquivo por município gerado todo mês dos DADOS ABERTOS oficiais do CNPJ
//     (scripts/base_receita.py, workflow "Base da Receita", publicado em data/receita/). Tem os estabelecimentos
//     ATIVOS de alimentação, bebidas, hospedagem e academias: CNPJ, nome fantasia, razão social (não de pessoa física),
//     endereço, número, bairro e telefone declarado (não de pessoa física).
//  2. Casamento: o estabelecimento do mapa é comparado com a base por telefone, nome (sem palavras genéricas como
//     "bar", "restaurante") e endereço (rua + número) ou bairro. Só vale se for seguro e sem empate.
//  3. Conferência: todo CNPJ casado é consultado na Receita (BrasilAPI) e só fica se cidade, bairro ou nome e
//     situação ATIVA baterem (mesma regra de sempre). Daí vêm razão social, situação e sócios.
//  4. O que não casar fica como está, marcado "não encontrado" (ou "escolher" quando há empate, com os candidatos).
//  5. IA (opcional, só com a chave do usuário): tenta os que a base não achou; também passa pela Receita.
import { normCnpj, isValidCnpj, onlyDigits, nowIso } from "./store.js";

export const AUTO_DELAY = { ms: 1100 };          // BrasilAPI: ~1 consulta por segundo (o teste reduz)
export const BASE_URL = { root: "data/receita/" };
const GENERIC = new Set(("bar bares botequim boteco choperia chopp restaurante restaurantes rest lanchonete lanches lanche padaria panificadora confeitaria " +
  "cafe cafeteria cafes pizzaria pizza hamburgueria burger sorveteria acai sucos suco casa mercado minimercado mercearia supermercado emporio hortifruti " +
  "adega hotel pousada hostel academia fitness grill churrascaria cozinha comida comidas bistro espaco point loja delivery food " +
  "ltda me epp eireli sa s a cia comercio comercial servicos servico alimentos alimentacao bebidas distribuidora industria " +
  "de da do das dos e o a os as em the and rio janeiro filial matriz").split(" "));
const STREET_GENERIC = new Set("rua r av avenida estrada estr travessa tv praca pca largo alameda al ladeira beco via rod rodovia de da do das dos e".split(" "));

export function normTxt(s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim(); }
export function nameTokens(s) { return normTxt(s).split(" ").filter(w => w.length > 1 && !GENERIC.has(w)); }
function streetTokens(s) { return normTxt(s).split(" ").filter(w => w.length > 1 && !STREET_GENERIC.has(w) && !/^\d+$/.test(w)); }
/** Separa "Rua Visconde de Pirajá, 123 loja 2" em rua e número. */
export function splitAddress(addr) {
  const a = String(addr || "");
  const m = /^(.*?)[,\s]+(\d{1,5})\b/.exec(a);
  return m ? { street: m[1], number: m[2] } : { street: a.replace(/\bloja.*$/i, ""), number: "" };
}

// ---------------------------------------------------------------- base por município
const cache = new Map();   // arquivos da base → índice
let indexP = null;
async function getJson(url) { const r = await fetch(url, { cache: "default" }); if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }
export function resetBaseCache() { cache.clear(); indexP = null; }
/** Índice da base: { mes, municipios:[{uf, municipio, arquivo, n}] } ou null se o site não tiver a base. */
export async function baseIndex() {
  if (!indexP) indexP = getJson(BASE_URL.root + "index.json").catch(() => null);
  return indexP;
}
/** Carrega e indexa a base do município (em cidade grande, só os bairros do lead). Retorna null quando não existe. */
export async function loadBase(city, uf, bairro) {
  const idx = await baseIndex();
  const m = idx && (idx.municipios || []).find(x => x.uf === String(uf || "").toUpperCase() && normTxt(x.municipio) === normTxt(city));
  if (!m) return null;
  let files = m.arquivo ? [m.arquivo] : [];
  if (m.bairros) {
    const b = normTxt(bairro);
    files = b ? m.bairros.filter(x => { const xb = normTxt(x.bairro); return xb && (xb === b || xb.includes(b) || (b.includes(xb) && xb.length >= 4)); }).map(x => x.arquivo) : [];
  }
  const k = files.join("|") || ("vazio|" + m.municipio + "|" + normTxt(bairro));
  if (cache.has(k)) return cache.get(k);
  const rows = [];
  let mes = idx.mes || "";
  for (const f of files) {
    let data = null; try { data = await getJson(BASE_URL.root + f); } catch (e) { data = null; }
    if (!data) continue;
    mes = data.mes || mes;
    const c = {}; (data.cols || []).forEach((n, i) => { c[n] = i; });
    data.rows.forEach(r => rows.push({ cnpj: r[c.cnpj], fantasia: r[c.fantasia] || "", razao: r[c.razao] || "", logradouro: r[c.logradouro] || "", numero: r[c.numero] || "", bairro: r[c.bairro] || "", cep: r[c.cep] || "", cnae: r[c.cnae] || "", tel: r[c.tel] || "" }));
  }
  if (files.length && !rows.length) { cache.set(k, null); return null; }
  const byTok = new Map(), byPhone = new Map(), byAddr = new Map();
  const add = (map, key, i) => { if (!key) return; let a = map.get(key); if (!a) map.set(key, a = []); a.push(i); };
  rows.forEach((r, i) => {
    new Set(nameTokens(r.fantasia + " " + r.razao)).forEach(t => add(byTok, t, i));
    if (r.tel) add(byPhone, r.tel.slice(-8), i);
    const st = streetTokens(r.logradouro); const num = (r.numero.match(/\d+/) || [""])[0];
    if (st.length && num) add(byAddr, st.join(" ") + "|" + num, i);
  });
  const base = { mes, municipio: m.municipio, uf: m.uf, rows, byTok, byPhone, byAddr, bairroMiss: !files.length };
  cache.set(k, base);
  return base;
}

/**
 * Procura o estabelecimento na base. Retorna { status: "achado"|"ambiguo"|"nao_encontrado", cand?, cands? }.
 * Regras de segurança: telefone igual; ou nome forte + mesma rua e número; ou nome completo + mesma rua ou bairro;
 * ou mesma rua e número + algum nome em comum. Dois candidatos fortes e próximos = empate (não escolhe sozinho).
 */
export function matchInBase(lead, base) {
  if (!base) return { status: "sem_base" };
  if (base.bairroMiss) return { status: "nao_encontrado", why: "o bairro \"" + (lead.bairro || "") + "\" não aparece na base da Receita com esse nome" };
  const L = [...new Set(nameTokens(lead.name))];
  const { street, number } = splitAddress(lead.address);
  const st = streetTokens(street);
  const phones = [lead.phone, lead.whatsapp].map(p => onlyDigits(p).slice(-8)).filter(p => p.length === 8);
  const ids = new Set();
  L.forEach(t => (base.byTok.get(t) || []).forEach(i => ids.add(i)));
  phones.forEach(p => (base.byPhone.get(p) || []).forEach(i => ids.add(i)));
  if (st.length && number) (base.byAddr.get(st.join(" ") + "|" + number) || []).forEach(i => ids.add(i));
  if (ids.size > 4000) return { status: "nao_encontrado", why: "nome muito comum" };
  const bairro = normTxt(lead.bairro);
  const scored = [];
  ids.forEach(i => {
    const r = base.rows[i];
    const B = new Set(nameTokens(r.fantasia + " " + r.razao));
    const common = L.filter(t => B.has(t)).length;
    const nameScore = L.length ? common / L.length : 0;
    const rs = streetTokens(r.logradouro);
    const streetOk = st.length > 0 && rs.length > 0 && st.filter(t => rs.includes(t)).length / st.length >= 0.6;
    const numOk = !!number && (r.numero.match(/\d+/) || [""])[0] === number;
    const phoneOk = !!r.tel && phones.includes(r.tel.slice(-8));
    const rb = normTxt(r.bairro);
    const bairroOk = !!bairro && !!rb && (rb.includes(bairro) || bairro.includes(rb));
    const strong = phoneOk || (nameScore >= 0.5 && streetOk && numOk) || (nameScore >= 0.99 && (streetOk || bairroOk)) || (streetOk && numOk && common > 0);
    const score = (phoneOk ? 5 : 0) + nameScore * 3 + (streetOk ? 1 : 0) + (numOk ? 1.5 : 0) + (bairroOk ? 0.5 : 0);
    if (strong || (nameScore >= 0.5 && (bairroOk || streetOk))) scored.push({ r, score, strong, why: [phoneOk ? "telefone" : "", nameScore >= 0.5 ? "nome" : "", streetOk ? "rua" : "", numOk ? "número" : "", bairroOk ? "bairro" : ""].filter(Boolean) });
  });
  scored.sort((a, b) => b.score - a.score);
  const strongs = scored.filter(s => s.strong);
  const cand = s => ({ cnpj: s.r.cnpj, nome: s.r.fantasia || s.r.razao, endereco: [s.r.logradouro, s.r.numero].filter(Boolean).join(", "), bairro: s.r.bairro, por: s.why });
  if (strongs.length === 1 || (strongs.length > 1 && strongs[0].score - strongs[1].score >= 1.5)) return { status: "achado", cand: cand(strongs[0]) };
  if (strongs.length > 1) return { status: "ambiguo", cands: strongs.slice(0, 3).map(cand) };
  if (scored.length) return { status: "ambiguo", cands: scored.slice(0, 3).map(cand) };
  return { status: "nao_encontrado" };
}

// ---------------------------------------------------------------- rodada automática (Captar leads)
const sleep = ms => new Promise(r => setTimeout(r, ms));
export const autoJob = { running: false, done: 0, total: 0, found: 0, notFound: 0, amb: 0, errors: 0, ai: 0, text: "", cancel: false, last: null };

/**
 * Acha e confere o CNPJ dos leads indicados. deps = { loadPool, savePool, verifyLeadCnpj, suggestAI? }.
 * Só grava CNPJ que a Receita confirma; os demais ficam como estavam, com o motivo em lead.cnpj_busca.
 */
export async function autoFindLeads(n, keys, deps, opts) {
  const o = opts || {}; const onStep = o.onStep || (() => {});
  if (autoJob.running) return autoJob;
  Object.assign(autoJob, { running: true, done: 0, total: keys.length, found: 0, notFound: 0, amb: 0, errors: 0, ai: 0, cancel: false, text: "Carregando a base da Receita…", noBase: [] });
  onStep(autoJob);
  const mark = (k, v) => { const p = deps.loadPool(n.id); if (p.leads[k]) { p.leads[k].cnpj_busca = Object.assign({ at: nowIso() }, v); deps.savePool(n.id, p); } };
  const leftovers = [];
  try {
    for (let i = 0; i < keys.length; i++) {
      if (autoJob.cancel) break;
      const k = keys[i]; const lead = deps.loadPool(n.id).leads[k]; if (!lead) { autoJob.done++; continue; }
      autoJob.text = `Procurando ${i + 1} de ${keys.length}: ${lead.name}`; onStep(autoJob);
      let cnpj = "", src = "";
      if (lead.cnpj && isValidCnpj(lead.cnpj)) { cnpj = normCnpj(lead.cnpj); src = lead.cnpj_src || "mapa"; }
      else {
        const base = await loadBase(lead.city, lead.uf, lead.bairro);
        const m = matchInBase(lead, base);
        if (m.status === "sem_base") { autoJob.noBase.push(lead.city); mark(k, { status: "sem_base" }); leftovers.push(k); autoJob.notFound++; autoJob.done++; onStep(autoJob); continue; }
        if (m.status === "ambiguo") { mark(k, { status: "ambiguo", cands: m.cands, mes: base.mes }); autoJob.amb++; autoJob.done++; onStep(autoJob); continue; }
        if (m.status !== "achado") { mark(k, { status: "nao_encontrado", why: m.why || "não está na base da Receita com nome, endereço ou telefone parecidos", mes: base.mes }); leftovers.push(k); autoJob.notFound++; autoJob.done++; onStep(autoJob); continue; }
        cnpj = m.cand.cnpj; src = "base";
      }
      autoJob.text = `Conferindo na Receita ${i + 1} de ${keys.length}: ${lead.name}`; onStep(autoJob);
      let r = await deps.verifyLeadCnpj(n, k, cnpj, src === "base" ? "base" : src);
      if (!r.ok && /muitas consultas/i.test(r.error || "")) { autoJob.text = "A Receita pediu uma pausa. Esperando 30 segundos…"; onStep(autoJob); await sleep(AUTO_DELAY.ms * 27); r = await deps.verifyLeadCnpj(n, k, cnpj, src === "base" ? "base" : src); }
      if (r.ok && r.match && r.match.ok) { mark(k, { status: "conferido", fonte: src }); autoJob.found++; }
      else if (r.ok) { mark(k, { status: "nao_confere", why: r.match.why.join(", ") }); autoJob.notFound++; }
      else if (/não confere/i.test(r.error || "")) { mark(k, { status: "nao_confere", why: r.error.replace(/^.*não confere: /, "") }); autoJob.notFound++; }
      else if (/não encontrado|inválido/i.test(r.error || "")) { mark(k, { status: "nao_encontrado", why: r.error }); autoJob.notFound++; }
      else { mark(k, { status: "erro", why: r.error }); autoJob.errors++; }
      autoJob.done++; onStep(autoJob);
      if (i + 1 < keys.length) await sleep(AUTO_DELAY.ms);
    }
    if (o.useAI && deps.suggestAI && leftovers.length && !autoJob.cancel) {
      for (let i = 0; i < leftovers.length && !autoJob.cancel; i += 8) {
        const part = leftovers.slice(i, i + 8);
        try { const r = await deps.suggestAI(n, part, t => { autoJob.text = "IA: " + t; onStep(autoJob); }); autoJob.ai += r.accepted; autoJob.found += r.accepted; autoJob.notFound -= r.accepted;
          const p = deps.loadPool(n.id); part.forEach(k => { const l = p.leads[k]; if (l && l.match && l.match.ok && l.cnpj_src === "ia") l.cnpj_busca = { at: nowIso(), status: "conferido", fonte: "ia" }; }); deps.savePool(n.id, p);
        } catch (e) { autoJob.text = "IA indisponível: " + e.message; onStep(autoJob); break; }
      }
    }
  } finally {
    autoJob.running = false; autoJob.last = { at: nowIso(), found: autoJob.found, notFound: autoJob.notFound, amb: autoJob.amb, errors: autoJob.errors, ai: autoJob.ai, total: autoJob.total, cancelled: autoJob.cancel, noBase: [...new Set(autoJob.noBase)] };
    autoJob.text = ""; onStep(autoJob);
  }
  return autoJob.last;
}

/** Candidato para a Carteira (cnpj_lote): mesma busca, a partir de uma conta. */
export async function baseCandidateForAccount(a) {
  const base = await loadBase(a.city || "", a.uf || "", (a.custom || {}).bairro || "");
  if (!base) return null;
  const m = matchInBase({ name: [a.name, a.legal_name].filter(Boolean).join(" "), address: a.address, bairro: (a.custom || {}).bairro || "", phone: a.phone, whatsapp: a.whatsapp }, base);
  return m.status === "achado" ? { cnpj: m.cand.cnpj, src: "base da Receita" } : null;
}
