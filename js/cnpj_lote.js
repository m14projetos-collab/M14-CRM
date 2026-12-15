// M14 CRM — "Achar CNPJs": confere e completa os CNPJs da carteira (clientes e leads) na Receita Federal (BrasilAPI).
// Regra: só atualiza quando a Receita confirma (cidade + bairro ou nome + situação ATIVA, mesma regra da Captação).
// O que não for encontrado ou não conferir NÃO é alterado; aparece no relatório com o motivo.
// Origem dos candidatos para quem está sem CNPJ: (1) CNPJ já conferido na Captação de leads (mesmo nome/telefone),
// (2) base da Receita do município (dados abertos, js/cnpj_auto.js), (3) sugestão da IA com busca na web, só se houver chave do usuário e ele marcar a opção. Toda sugestão é conferida na Receita.
// Campos preenchidos: só os vazios (razão social, CNAE, endereço, UF, telefone, e-mail). Nada é sobrescrito.
// Resultado de cada conta fica em localStorage m14_cnpj_lote_<nicho> para a próxima rodada pular quem já foi conferido.
import { state, nicheAccounts, accountById, upsertAccount, normCnpj, isValidCnpj, onlyDigits, nowIso } from "./store.js";
import { esc, ic, toast, openModal, fmtDate } from "./ui.js";
import { lookupCnpj } from "./prospect.js";
import { checkMatch, loadPool } from "./leads.js";
import * as agent from "./agent.js";
import { baseCandidateForAccount } from "./cnpj_auto.js";

const LOG = n => "m14_cnpj_lote_" + n.id;
export const CNPJ_DELAY = { ms: 1100 };   // BrasilAPI: uma consulta por ~1 s (teste pode reduzir)
const rd = n => { try { return JSON.parse(localStorage.getItem(LOG(n)) || "{}"); } catch (e) { return {}; } };
const wr = (n, v) => { try { localStorage.setItem(LOG(n), JSON.stringify(v)); } catch (e) { /* ignore */ } };
const norm = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function cnpjLog(n) { return rd(n); }
/** Contas que entram na rodada: sem conferência anterior (ou forçado). Perdidas ficam de fora. */
export function pendingAccounts(n, force) {
  const log = rd(n);
  return nicheAccounts(n.id).filter(a => a.stage !== 0 && !(a.custom || {}).cnpj_ok && (force || !log[a.id] || (log[a.id].status === "erro")));
}
/** CNPJ já conferido na Captação para a mesma empresa (telefone igual ou nome igual). */
function fromLeadPool(n, a) {
  const pool = loadPool(n.id); const ph = onlyDigits(a.phone).slice(-8); const nm = norm(a.name);
  const l = Object.values(pool.leads || {}).find(x => x.cnpj && x.receita && ((ph.length >= 8 && onlyDigits(x.phone).slice(-8) === ph) || (nm && norm(x.name) === nm)));
  return l ? { cnpj: l.cnpj, src: "captação" } : null;
}
async function aiCandidates(n, list) {
  if (!agent.hasKey() || !list.length) return {};
  const prompt = "Para cada empresa abaixo, encontre o CNPJ em fontes públicas (site da empresa, nota fiscal publicada, sites de consulta de CNPJ). " +
    "Responda SOMENTE um JSON: [{\"i\":número,\"cnpj\":\"14 dígitos ou null\",\"fonte\":\"url\"}]. Se não achar com segurança, use null. Nunca invente.\n\n" +
    list.map((a, i) => `${i}: ${a.name} — ${[a.address, (a.custom || {}).bairro, a.city, a.uf].filter(Boolean).join(", ")}`).join("\n");
  const r = await agent.ask(n, prompt, { search: true, timeout: 60000 });
  if (!r.ok) return {};
  let arr = []; try { arr = JSON.parse((/\[[\s\S]*\]/.exec(r.text) || ["[]"])[0]); } catch (e) { arr = []; }
  const out = {}; arr.forEach(it => { const a = list[Number(it.i)]; const c = normCnpj(it.cnpj || ""); if (a && isValidCnpj(c)) out[a.id] = { cnpj: c, src: "sugestão da IA" }; });
  return out;
}
/** Aplica dados confirmados: só preenche o que está vazio. Retorna a lista de campos preenchidos. */
function applyConfirmed(a, d, src) {
  const filled = []; const set = (k, v, label) => { if (v && !String(a[k] || "").trim()) { a[k] = v; filled.push(label); } };
  set("cnpj", d.cnpj, "CNPJ"); set("legal_name", d.razao_social, "razão social"); set("cnae", d.cnae, "CNAE"); set("address", d.endereco, "endereço");
  set("city", d.municipio, "cidade"); set("uf", d.uf, "UF"); set("phone", d.telefone, "telefone"); set("email", d.email, "e-mail");
  a.custom = Object.assign({}, a.custom, { cnpj_ok: true, cnpj_situacao: d.situacao, cnpj_conferido_em: nowIso(), cnpj_fonte: src, socios: (a.custom || {}).socios || (d.socios || []).slice(0, 8).map(s => ({ nome: s.nome, qualificacao: s.qualificacao })) });
  if (!(a.custom || {}).bairro && d.bairro) { a.custom.bairro = d.bairro; filled.push("bairro"); }
  upsertAccount(a);
  return filled;
}

/** Roda o lote. onStep(texto, feito, total). cancel() → true interrompe. */
export async function runCnpjBatch(n, opts) {
  const o = opts || {}; const step = o.onStep || (() => {}); const log = rd(n);
  const list = pendingAccounts(n, o.force).slice(0, o.max || 80);
  const res = { confirmed: [], notFound: [], errors: [], total: list.length };
  let ai = {};
  if (o.useAI) { const noCnpj = list.filter(a => !isValidCnpj(normCnpj(a.cnpj)) && !fromLeadPool(n, a)).slice(0, 8); step("Perguntando à IA (com busca na web)…", 0, list.length); ai = await aiCandidates(n, noCnpj); }
  for (let i = 0; i < list.length; i++) {
    if (o.cancel && o.cancel()) break;
    const a0 = list[i]; const a = accountById(a0.id); if (!a) continue;
    step(`Conferindo ${i + 1} de ${list.length}: ${a.name}`, i, list.length);
    let cand = isValidCnpj(normCnpj(a.cnpj)) ? { cnpj: normCnpj(a.cnpj), src: "cadastro" } : (fromLeadPool(n, a) || await baseCandidateForAccount(a).catch(() => null) || ai[a.id] || null);
    if (!cand) { res.notFound.push({ a, why: a.cnpj ? "CNPJ do cadastro é inválido" : "sem CNPJ e nenhuma fonte confiável encontrada" }); log[a.id] = { at: nowIso(), status: "sem_fonte" }; continue; }
    const r = await lookupCnpj(cand.cnpj);
    if (!r.ok) {
      const hard = /não encontrado|inválido/i.test(r.error);
      (hard ? res.notFound : res.errors).push({ a, why: r.error, cnpj: cand.cnpj });
      log[a.id] = { at: nowIso(), status: hard ? "nao_confere" : "erro", why: r.error };
    } else {
      const m = checkMatch({ name: a.name + " " + (a.legal_name || ""), city: a.city, bairro: (a.custom || {}).bairro || "" }, r.data);
      if (m.ok) { const filled = applyConfirmed(a, r.data, cand.src); res.confirmed.push({ a, cnpj: r.data.cnpj, src: cand.src, filled, razao: r.data.razao_social }); log[a.id] = { at: nowIso(), status: "confirmado", cnpj: r.data.cnpj }; }
      else { res.notFound.push({ a, why: "Receita não confere: " + m.why.join(", "), cnpj: cand.cnpj }); log[a.id] = { at: nowIso(), status: "nao_confere", why: m.why.join(", ") }; }
    }
    wr(n, log);
    if (i + 1 < list.length) await sleep(CNPJ_DELAY.ms);
  }
  wr(n, log);
  return res;
}

/** Janela: explica a regra, roda, mostra o relatório. */
export function cnpjBatchModal(n, ctx) {
  const pend = pendingAccounts(n).length; const all = pendingAccounts(n, true).length;
  const m = openModal({ title: "Achar e conferir CNPJs", body: `<div class="stack" id="clBody">
      <div class="hint">Confere na Receita Federal (BrasilAPI) cada empresa da carteira. Só atualiza quando a Receita confirma cidade, bairro ou nome e situação ATIVA. O que não for encontrado não é alterado. Campos já preenchidos nunca são sobrescritos.</div>
      <div><b id="clPend">${pend}</b> ${pend === 1 ? "empresa ainda não conferida" : "empresas ainda não conferidas"}${all > pend ? ` <span class="muted">(${all - pend} já conferidas antes; marque para refazer)</span>` : ""}.</div>
      ${all > pend ? `<label class="row small"><input type="checkbox" id="clForce"> Refazer também as já conferidas sem sucesso</label>` : ""}
      <label class="row small"><input type="checkbox" id="clAI" ${agent.hasKey() ? "" : "disabled"}> Pedir sugestão de CNPJ à IA para quem está sem (usa sua chave; ${agent.hasKey() ? "toda sugestão é conferida na Receita" : "sem chave configurada"})</label>
      <div class="small muted" id="clStep" aria-live="polite"></div></div>`,
    footer: `<button class="btn" data-close2>Fechar</button><button class="btn ghost hidden" id="clStop">Parar</button><button class="btn pri" id="clGo" ${all ? "" : "disabled"}>${ic("search")}Conferir agora</button>` });
  m.querySelector("[data-close2]").onclick = () => m.close();
  let stop = false;
  m.querySelector("#clStop").onclick = () => { stop = true; };
  m.querySelector("#clGo").onclick = async () => {
    const go = m.querySelector("#clGo"); go.disabled = true; m.querySelector("#clStop").classList.remove("hidden");
    const f = m.querySelector("#clForce");
    const r = await runCnpjBatch(n, { force: f && f.checked, useAI: m.querySelector("#clAI").checked, cancel: () => stop, onStep: t => { m.querySelector("#clStep").textContent = t; } });
    m.querySelector("#clStop").classList.add("hidden");
    m.querySelector("#clBody").innerHTML = reportHtml(r);
    m.querySelector("#clBody").querySelectorAll("[data-open]").forEach(b => b.onclick = e => { e.preventDefault(); m.close(); ctx.openAccount(b.dataset.open); });
    go.classList.add("hidden");
    toast(`${r.confirmed.length} ${r.confirmed.length === 1 ? "CNPJ confirmado" : "CNPJs confirmados"}; ${r.notFound.length} sem alteração.`);
    ctx.render();
  };
  return m;
}
function reportHtml(r) {
  const row = (x, extra) => `<div class="li"><div class="grow" style="min-width:0"><a href="#" class="t" data-open="${esc(x.a.id)}">${esc(x.a.name)}</a><div class="s">${extra}</div></div></div>`;
  return `<div class="metrics" style="margin:0"><div class="metric"><div class="l">Confirmados</div><div class="v ok-t" id="clOk">${r.confirmed.length}</div></div><div class="metric"><div class="l">Sem alteração</div><div class="v" id="clNo">${r.notFound.length}</div></div><div class="metric"><div class="l">Erros de conexão</div><div class="v ${r.errors.length ? "bad-t" : ""}" id="clErr">${r.errors.length}</div><div class="s">tente de novo depois</div></div></div>
    ${r.confirmed.length ? `<div class="form-sec">Atualizados</div><div class="panel-b flush" id="clListOk">${r.confirmed.map(x => row(x, `<span class="num">${esc(x.cnpj)}</span><span>${esc(x.razao)}</span><span>fonte: ${esc(x.src)}</span><span>${x.filled.length ? "preenchido: " + esc(x.filled.join(", ")) : "nada a preencher"}</span>`)).join("")}</div>` : ""}
    ${r.notFound.length ? `<div class="form-sec">Não atualizados</div><div class="panel-b flush" id="clListNo">${r.notFound.map(x => row(x, `<span>${esc(x.why)}</span>`)).join("")}</div>` : ""}
    ${r.errors.length ? `<div class="form-sec">Erros</div><div class="panel-b flush">${r.errors.map(x => row(x, `<span class="bad-t">${esc(x.why)}</span>`)).join("")}</div>` : ""}
    <div class="hint">Leads ainda na Captação (não importados) são conferidos lá, no botão de verificar CNPJ.</div>`;
}
export function cnpjStatusOf(a, n) { const c = a.custom || {}; if (c.cnpj_ok) return { ok: true, label: "CNPJ conferido " + (c.cnpj_conferido_em ? fmtDate(String(c.cnpj_conferido_em).slice(0, 10)) : "") }; const l = rd(n)[a.id]; return l ? { ok: false, label: { sem_fonte: "CNPJ não encontrado", nao_confere: "CNPJ não confere", erro: "Erro na consulta" }[l.status] || "" } : null; }
void state;
