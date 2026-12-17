// M14 CRM — Prospecção B2B por nicho: CNAE, UF, município e porte.
// Fontes gratuitas e o que cada uma permite (sem prometer o que não faz):
//  - Dados Abertos do CNPJ (Receita): lista completa por CNAE/UF/município/porte, via script local (scripts/prospectar_receita.py).
//  - BrasilAPI: consulta um CNPJ por vez (situação, endereço, CNAE, telefone declarado). Não busca por filtro.
//  - IBGE: lista de municípios por UF (para o filtro).
//  - Buscas abertas (Google Maps, Google, LinkedIn): para achar empresas e decisores; o CRM só monta o link.
import { state, niche, getNiche, nicheAccounts, upsertAccount, ensureTask, onlyDigits, normCnpj, isValidCnpj, fmtCnpj, todayIso } from "./store.js";
import { esc, $, $$, toast, openExternal, parseCsv, download, ic } from "./ui.js";
import { PORTES, UFS } from "./niches.js";
import { matchBairro } from "./route.js";

const PREF_KEY = "m14_crm_prospect_prefs";
let lastLookup = [];

function prefs() { try { return JSON.parse(localStorage.getItem(PREF_KEY) || "{}"); } catch (e) { return {}; } }
function savePrefs(p) { try { localStorage.setItem(PREF_KEY, JSON.stringify(p)); } catch (e) { /* ignore */ } }

// ---------------------------------------------------------------- consulta de CNPJ: BrasilAPI e, se ela falhar, CNPJá (acesso público gratuito, sem chave)
// Documentação: https://brasilapi.com.br/docs#tag/CNPJ e https://cnpja.com/docs/api/public-access (limite sem chave: 5 por segundo por IP).
// Erro 404 = CNPJ não encontrado (definitivo). Rede/CORS/429/5xx = tenta de novo e depois a outra fonte. O motivo real vai para a tela.
export const CNPJ_SOURCES = {
  brasilapi: { name: "BrasilAPI", url: c => "https://brasilapi.com.br/api/cnpj/v1/" + c },
  cnpja: { name: "CNPJá (acesso público)", url: c => "https://api.cnpja.com/v2/establishments/" + c }
};
/** GET com limite de tempo. Devolve { status, json } ou { error: "timeout" | "rede" }. */
export async function getJsonSafe(url, ms) {
  const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), ms || 12000);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { Accept: "application/json" } });
    let json = null; try { json = await r.json(); } catch (e) { /* corpo vazio ou HTML */ }
    return { status: r.status, json };
  } catch (e) { return { error: e.name === "AbortError" ? "timeout" : "rede" }; }
  finally { clearTimeout(t); }
}
const WHY = { timeout: "demorou demais para responder", rede: "sem resposta (internet, bloqueio do navegador/extensão ou CORS)" };
const why = r => r.error ? WHY[r.error] : r.status === 429 ? "limite de consultas atingido (429)" : r.status >= 500 ? "serviço fora do ar (" + r.status + ")" : r.status === 403 ? "acesso recusado (403)" : "resposta inesperada (" + r.status + ")";
function normBrasilApi(d, c) {
  const end = [d.descricao_tipo_de_logradouro, d.logradouro, d.numero, d.complemento, d.bairro].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  const tel = d.ddd_telefone_1 ? String(d.ddd_telefone_1).replace(/^(\d{2})(\d+)/, "($1) $2") : "";
  return { cnpj: c, razao_social: d.razao_social || "", nome_fantasia: d.nome_fantasia || "", cnae: d.cnae_fiscal ? String(d.cnae_fiscal) + (d.cnae_fiscal_descricao ? " " + d.cnae_fiscal_descricao : "") : "",
    municipio: titleCase(d.municipio || ""), uf: d.uf || "", endereco: end + (d.cep ? " CEP " + d.cep : ""), telefone: tel, email: (d.email || "").toLowerCase(),
    situacao: d.descricao_situacao_cadastral || "", porte: d.porte || d.descricao_porte || "", bairro: d.bairro || "", abertura: d.data_inicio_atividade || "",
    // Quadro societário público da Receita: só nome e qualificação (o CPF vem mascarado e não é guardado).
    socios: (Array.isArray(d.qsa) ? d.qsa : []).map(q => ({ nome: titleCase(q.nome_socio || ""), qualificacao: q.qualificacao_socio || "", desde: q.data_entrada_sociedade || "" })).filter(q => q.nome) };
}
export function normCnpja(d, c) {
  const a = d.address || {}, co = d.company || {}, ph = (d.phones || [])[0], em = (d.emails || [])[0], act = d.mainActivity || d.primaryActivity || {};
  const st = d.status || {}, lab = st.text || st.label || "";
  const tel = ph ? (ph.area ? "(" + ph.area + ") " + ph.number : String(ph.number || "")) : "";
  return { cnpj: c, razao_social: co.name || co.legalName || "", nome_fantasia: d.alias || d.tradeName || "", cnae: act.id || act.code ? String(act.id || act.code) + (act.text || act.label ? " " + (act.text || act.label) : "") : "",
    municipio: a.city || "", uf: a.state || "", endereco: [a.street, a.number, a.details, a.district].filter(Boolean).join(" ").replace(/\s+/g, " ").trim() + (a.zip || a.postalCode ? " CEP " + (a.zip || a.postalCode) : ""),
    telefone: tel, email: String((em && (em.address || em)) || "").toLowerCase(), situacao: lab || (st.id === 2 || st.code === 2 || st.code === "ACTIVE" ? "ATIVA" : ""),
    porte: (co.size && (co.size.text || co.size.label)) || "", bairro: a.district || "", abertura: d.founded || d.incorporationDate || "",
    socios: ((co.members || co.partners || []).map(m => ({ nome: titleCase((m.person && (m.person.name)) || m.name || ""), qualificacao: (m.role && (m.role.text || m.role.label)) || "", desde: m.since || "" })).filter(q => q.nome)) };
}
/** Consulta um CNPJ (numérico ou alfanumérico). Devolve { ok, data, source } ou { ok:false, error, tried:[{source, motivo}] }. */
export async function lookupCnpj(cnpj) {
  const c = normCnpj(cnpj);
  if (!isValidCnpj(c)) return { ok: false, error: "CNPJ inválido" };
  const tried = []; let notFound = 0, brasil404 = false;
  for (const key of ["brasilapi", "cnpja"]) {
    const src = CNPJ_SOURCES[key];
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await getJsonSafe(src.url(c));
      if (r.status === 200 && r.json && typeof r.json === "object") {
        const data = key === "brasilapi" ? normBrasilApi(r.json, c) : normCnpja(r.json, c);
        if (data.razao_social || data.nome_fantasia) return { ok: true, data, source: src.name };
        tried.push({ source: src.name, motivo: "resposta sem dados da empresa" }); break;
      }
      if (r.status === 404) { notFound++; if (key === "brasilapi") brasil404 = true; tried.push({ source: src.name, motivo: "CNPJ não encontrado" }); break; }
      if (r.status === 400 || r.status === 401) { tried.push({ source: src.name, motivo: "consulta recusada (" + r.status + ")" }); break; }
      if (attempt === 0 && (r.error === "timeout" || r.status === 429 || r.status >= 500)) { await new Promise(rs => setTimeout(rs, 1500)); continue; }
      tried.push({ source: src.name, motivo: why(r) }); break;
    }
    if (brasil404) break; // 404 da BrasilAPI é resposta definitiva
  }
  const error = brasil404 ? "CNPJ não encontrado na base da Receita" : "Não consegui consultar a Receita agora. " + tried.map(t => t.source + ": " + t.motivo).join("; ") + ". Veja Configurações > Saúde das integrações.";
  return { ok: false, error, tried, notFound: brasil404 };
}
function titleCase(s) { return String(s).toLowerCase().replace(/(^|\s|-)(\S)/g, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos|E)\b/g, w => w.toLowerCase()); }

async function loadMunicipios(uf) {
  const key = "m14_mun_" + uf;
  try { const c = sessionStorage.getItem(key); if (c) return JSON.parse(c); } catch (e) { /* ignore */ }
  try {
    const r = await fetch("https://servicodados.ibge.gov.br/api/v1/localidades/estados/" + uf + "/municipios");
    if (!r.ok) return [];
    const list = (await r.json()).map(m => m.nome).sort((a, b) => a.localeCompare(b, "pt-BR"));
    try { sessionStorage.setItem(key, JSON.stringify(list)); } catch (e) { /* ignore */ }
    return list;
  } catch (e) { return []; }
}

function upperNoAccent(s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase(); }

export function renderProspeccao(el, ctx) {
  const n = niche();
  const p = Object.assign({ uf: "RJ", cities: "", portes: [], semMei: true }, prefs()[n.id] || {});
  const selCnaes = p.cnaes || n.cnaes.map(c => c.code);
  el.innerHTML = `
    <div class="page-head"><div><h1>Prospecção</h1><p>Monte o filtro de ${esc(n.name.toLowerCase())}, gere a lista e importe direto para o funil.</p></div></div>
    ${n.pf ? `<div class="notice" style="margin-bottom:16px">Este nicho é de pessoas físicas. Não há prospecção de lista: só entram leads que se cadastraram com você (formulário, evento, indicação), com consentimento. Use <b>Importar CSV</b> para trazer a sua própria base.</div>` : ""}
    <div class="grid g2 ${n.pf ? "hidden" : ""}">
      <section class="panel" id="pFilter"><div class="panel-h"><h3>Público</h3></div><div class="panel-b stack">
        <div><label class="f">Atividades (CNAE)</label><div class="cnae-list" id="cnaeList">${n.cnaes.length ? n.cnaes.map(c => `<label><input type="checkbox" value="${esc(c.code)}" ${selCnaes.includes(c.code) ? "checked" : ""}><span class="code">${esc(c.code)}</span><span>${esc(c.label)}</span></label>`).join("") : '<div class="hint" style="padding:10px 12px">Este nicho não tem CNAE fixo: o público é definido por porte e região. Adicione CNAEs abaixo se quiser.</div>'}</div>
          <input class="input" id="cnaeExtra" placeholder="Outros CNAEs, ex.: 5611-2/01, 4723700" value="${esc(p.extra || "")}" style="margin-top:8px">
          <div class="hint">Consulte códigos no <a href="https://concla.ibge.gov.br/busca-online-cnae.html" target="_blank" rel="noopener">buscador CNAE do IBGE</a>.</div></div>
        <div class="grid" style="grid-template-columns:110px minmax(0,1fr)"><div class="field"><label class="f" for="pUf">UF</label><select class="input" id="pUf"><option value="">Todas</option>${UFS.map(u => `<option ${p.uf === u ? "selected" : ""}>${u}</option>`).join("")}</select></div>
          <div class="field"><label class="f" for="pCity">Municípios, separados por vírgula</label><input class="input" id="pCity" list="dlMun" value="${esc(p.cities)}" placeholder="Rio de Janeiro, Niterói"><datalist id="dlMun"></datalist></div></div>
        <div><label class="f">Porte</label><div class="row" style="gap:6px">${PORTES.map(x => `<label class="pill-check"><input type="checkbox" class="pPorte" value="${x.code}" ${p.portes.includes(x.code) ? "checked" : ""}>${esc(x.label)}</label>`).join("")}</div><div class="hint">Nenhum marcado inclui todos. É o porte declarado à Receita, não o faturamento real.</div></div>
        <label class="check"><input type="checkbox" id="pMei" ${p.semMei ? "checked" : ""}> Excluir MEI</label>
        <div class="field"><label class="f" for="pSeg">Termo para a busca online</label><input class="input" id="pSeg" placeholder="Ex.: hamburgueria" value="${esc(p.term || (n.segments[0] || ""))}"></div>
      </div></section>
      <div class="stack">
        <section class="panel"><div class="panel-h"><h3>Lista completa da Receita Federal</h3><span class="meta">Gratuito</span></div><div class="panel-b stack">
          <div class="hint">Todas as empresas ativas do filtro, com CNPJ, endereço, telefone e e-mail declarados. Roda no seu computador com o script do M14 sobre os Dados Abertos do CNPJ (download oficial de vários GB). Depois importe o CSV aqui.</div>
          <div class="pre" id="cmdBox"></div>
          <div class="row"><button class="btn sm" id="cmdCopy">${ic("copy")}Copiar comando</button><a class="btn sm" href="scripts/prospectar_receita.py" download>${ic("download")}Baixar script</a><a class="btn sm ghost" href="https://www.gov.br/receitafederal/dados" target="_blank" rel="noopener">${ic("external")}Dados abertos do CNPJ</a></div></div></section>
        <section class="panel"><div class="panel-h"><h3>Busca rápida online</h3></div><div class="panel-b stack">
          <div class="hint">Para achar empresas e decisores hoje. O M14 só abre a busca; você confere e cadastra.</div>
          ${n.route ? `<div class="field"><label class="f" for="pBairro">Bairro da rota</label><select class="input" id="pBairro"><option value="">Cidade inteira</option>${n.route.areas.map(ar => `<optgroup label="${esc(ar.name)}">${ar.bairros.map(b => `<option>${esc(b)}</option>`).join("")}</optgroup>`).join("")}</select></div>` : ""}
          <div class="row" style="gap:6px"><button class="btn sm" data-q="maps">Google Maps</button><button class="btn sm" data-q="google">Google</button><button class="btn sm" data-q="linkedin">LinkedIn, empresas</button><button class="btn sm" data-q="decisor">LinkedIn, decisores</button><button class="btn sm" data-q="insta">Instagram</button><button class="btn sm" data-q="cnpja">CNPJá</button></div>
          <div class="hint">O CNPJá filtra por CNAE, UF, município e porte no próprio site; exportar exige conta. APIs pagas de busca não são usadas aqui.</div></div></section>
      </div>
    </div>
    <div class="grid g2" style="margin-top:16px">
      <section class="panel ${n.pf ? "hidden" : ""}"><div class="panel-h"><h3>Adicionar por CNPJ</h3></div><div class="panel-b stack">
        <div class="hint">Cole um ou vários CNPJs, um por linha (aceita o CNPJ alfanumérico). O M14 consulta a BrasilAPI, um por segundo, mostra a situação e você escolhe quem entra.</div>
        <textarea class="input" id="cnpjPaste" placeholder="00.000.000/0001-00"></textarea>
        <div class="row"><button class="btn pri" id="cnpjGo">${ic("search")}Consultar</button><span class="small muted" id="cnpjMsg"></span></div>
        <div id="cnpjOut"></div></div></section>
      <section class="panel"><div class="panel-h"><h3>Importar CSV</h3></div><div class="panel-b stack">
        <div class="hint">Aceita o CSV do script da Receita, exportações de outros CRMs ou planilhas. Colunas reconhecidas: nome ou nome_fantasia, razao_social, cnpj, cnae, municipio ou cidade, uf, telefone, email, bairro, endereco, segmento, contato, cargo${n.pf ? ", consentimento, origem_consentimento" + (n.b2c ? ", data_nascimento" : "") : ""}. Duplicados por ${n.pf ? "telefone" : "CNPJ"} são ignorados.${n.pf && !n.consentRequired ? " Clientes da sua carteira entram sem exigir consentimento de marketing; campanhas só vão para quem tiver consentimento marcado." : ""}</div>
        <div class="row"><label class="btn">${ic("upload")}Escolher arquivo CSV<input type="file" id="csvFile" accept=".csv,text/csv" hidden></label><button class="btn ghost" id="csvModel">${ic("download")}Baixar modelo</button></div>
        <div class="row"><label class="small muted" for="csvStage">Entrar na fase</label><select class="input" id="csvStage" style="max-width:240px">${n.stages.map((st, i) => `<option value="${i + 1}">${i + 1}. ${esc(st.name)}</option>`).join("")}</select><span class="hint">Carteira atual de clientes: use a última fase.</span></div>
        <label class="check"><input type="checkbox" id="csvTask" checked> Criar a tarefa "${esc(n.cadence[0] ? n.cadence[0].title : "Primeiro contato")}" para cada importado</label>
        <div id="csvOut"></div></div></section>
    </div>`;

  const read = () => {
    const cn = $$("#cnaeList input:checked", el).map(i => i.value);
    const extra = ($("#cnaeExtra", el) || { value: "" }).value;
    const extras = extra.split(/[,;\s]+/).map(s => s.trim()).filter(s => onlyDigits(s).length === 7);
    const out = { cnaes: cn, extra, allCnaes: [...new Set(cn.concat(extras))], uf: $("#pUf", el).value, cities: $("#pCity", el).value, portes: $$(".pPorte:checked", el).map(i => i.value), semMei: $("#pMei", el).checked, term: $("#pSeg", el).value.trim() };
    const all = prefs(); all[n.id] = { cnaes: out.cnaes, extra: out.extra, uf: out.uf, cities: out.cities, portes: out.portes, semMei: out.semMei, term: out.term }; savePrefs(all);
    return out;
  };
  const updCmd = () => {
    const f = read();
    const cities = (f.cities || (n.route ? n.route.city : "")).split(",").map(s => s.trim()).filter(Boolean).map(c => '"' + upperNoAccent(c) + '"');
    const porteMap = { "01": "ME", "03": "EPP", "05": "DEMAIS" };
    const parts = ["python3 prospectar_receita.py --pasta PASTA_DOS_ZIPS", "--cnae " + (f.allCnaes.map(c => onlyDigits(c)).join(" ") || "CNAE")];
    if (f.uf || n.route) parts.push("--uf " + (f.uf || n.route.uf));
    if (cities.length) parts.push("--municipio " + cities.join(" "));
    if (n.route) parts.push("--bairro " + n.route.areas.flatMap(x => x.bairros).map(b => '"' + upperNoAccent(b) + '"').join(" "));
    if (f.portes.length) parts.push("--porte " + f.portes.map(x => porteMap[x]).join(" "));
    if (f.semMei) parts.push("--sem-mei");
    parts.push("--saida " + n.id + "_" + (f.uf || "BR").toLowerCase() + ".csv");
    $("#cmdBox", el).textContent = parts.join(" \\\n  ");
  };
  if (!n.pf) {
    updCmd();
    $$("input, select", $("#pFilter", el)).forEach(i => { i.addEventListener("change", updCmd); i.addEventListener("input", updCmd); });
    const fillMun = async () => { const uf = $("#pUf", el).value; if (!uf) return; const list = await loadMunicipios(uf); const dl = $("#dlMun", el); if (!dl) return; dl.innerHTML = list.map(m => `<option value="${esc(m)}">`).join(""); };
    $("#pUf", el).addEventListener("change", fillMun); fillMun();
    $("#cmdCopy", el).onclick = () => navigator.clipboard && navigator.clipboard.writeText($("#cmdBox", el).textContent).then(() => toast("Comando copiado."));
    $$("[data-q]", el).forEach(b => b.onclick = () => {
      const f = read(); const pb = $("#pBairro", el); const bairro = pb ? pb.value : "";
      const city = (f.cities.split(",")[0] || "").trim() || (n.route ? n.route.city : ""); const where = [bairro, city, f.uf || (n.route ? n.route.uf : "")].filter(Boolean).join(" ");
      const term = f.term || n.entity.plural;
      const urls = {
        maps: "https://www.google.com/maps/search/" + encodeURIComponent(term + " " + where),
        google: "https://www.google.com/search?q=" + encodeURIComponent(term + " " + where + " telefone"),
        linkedin: "https://www.linkedin.com/search/results/companies/?keywords=" + encodeURIComponent(term + " " + where),
        decisor: "https://www.linkedin.com/search/results/people/?keywords=" + encodeURIComponent((n.personas[0] || "") + " " + term + " " + where),
        insta: "https://www.google.com/search?q=" + encodeURIComponent("site:instagram.com " + term + " " + where),
        cnpja: "https://cnpja.com/search"
      };
      openExternal(urls[b.dataset.q]);
    });
    $("#cnpjGo", el).onclick = () => runLookup(el, n);
  }
  $("#csvFile", el).onchange = async e => { const f = e.target.files[0]; if (f) importCsv(el, n, await f.text(), ctx); e.target.value = ""; };
  $("#csvModel", el).onclick = () => {
    const head = n.pf ? "nome;telefone;email;endereco;bairro;cidade;uf;" + (n.b2c ? "data_nascimento;" : "") + "consentimento;origem_consentimento;segmento;observacoes" : "nome;razao_social;cnpj;cnae;municipio;uf;telefone;email;segmento;contato;cargo";
    download("modelo-" + n.id + ".csv", "﻿" + head + "\r\n", "text/csv;charset=utf-8");
  };
}

async function runLookup(el, n) {
  const raw = $("#cnpjPaste", el).value;
  const list = [...new Set(raw.split(/[\n,;]+/).map(normCnpj).filter(c => c.length === 14))];
  const msg = $("#cnpjMsg", el), out = $("#cnpjOut", el);
  if (!list.length) { msg.textContent = "Nenhum CNPJ com 14 dígitos encontrado."; return; }
  if (list.length > 50) { msg.textContent = "Máximo de 50 por vez (limite gentil com a BrasilAPI)."; return; }
  const existing = new Set(nicheAccounts().map(a => a.cnpj).filter(Boolean));
  lastLookup = [];
  $("#cnpjGo", el).disabled = true;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    msg.textContent = "Consultando " + (i + 1) + " de " + list.length + "…";
    if (!isValidCnpj(c)) lastLookup.push({ cnpj: c, error: "dígito verificador inválido" });
    else if (existing.has(c)) lastLookup.push({ cnpj: c, error: "já cadastrado neste nicho" });
    else { const r = await lookupCnpj(c); lastLookup.push(r.ok ? r.data : { cnpj: c, error: r.error }); if (i + 1 < list.length) await new Promise(res => setTimeout(res, 1100)); }
    drawLookup(out, n);
  }
  $("#cnpjGo", el).disabled = false;
  msg.textContent = "Pronto. Marque e adicione.";
}
function drawLookup(out, n) {
  out.innerHTML = lastLookup.map((d, i) => d.error ? `<div class="li" style="padding:8px 0"><div class="grow"><b class="num">${esc(fmtCnpj(d.cnpj))}</b><div class="s" style="color:var(--bad)">${esc(d.error)}</div></div></div>`
    : `<label class="li" style="padding:8px 0;cursor:pointer"><input type="checkbox" data-li="${i}" ${/ATIVA/i.test(d.situacao) ? "checked" : ""}><div class="grow" style="min-width:0"><div class="t">${esc(d.nome_fantasia || d.razao_social)}</div><div class="s"><span class="num">${esc(fmtCnpj(d.cnpj))}</span>, ${esc(d.municipio)}/${esc(d.uf)}, CNAE ${esc(d.cnae)}</div></div><span class="tag ${/ATIVA/i.test(d.situacao) ? "ok" : "bad"}">${esc(d.situacao || "Sem situação")}</span></label>`).join("") +
    (lastLookup.some(d => !d.error) ? `<button class="btn pri" id="liAdd" style="margin-top:8px">Adicionar marcados ao funil</button>` : "");
  const b = out.querySelector("#liAdd");
  if (b) b.onclick = () => {
    let k = 0;
    $$("[data-li]:checked", out).forEach(c => {
      const d = lastLookup[Number(c.dataset.li)];
      const a = upsertAccount({ niche: n.id, name: d.nome_fantasia || d.razao_social, legal_name: d.razao_social, cnpj: d.cnpj, cnae: d.cnae, city: d.municipio, uf: d.uf, address: d.endereco, phone: d.telefone, email: d.email, stage: 1, source: "Prospecção por CNPJ", custom: n.route && matchBairro(d.bairro, n) ? { bairro: matchBairro(d.bairro, n) } : {} });
      ensureTask(a.id, n.cadence[0] ? n.cadence[0].title : "Primeiro contato", 0, n.cadence[0] ? n.cadence[0].channel : "WhatsApp"); k++;
    });
    toast(k + " adicionados em " + n.stages[0].name + "."); lastLookup = []; out.innerHTML = "";
  };
}

const COLS = {
  name: ["nome", "nome_fantasia", "fantasia", "empresa", "name", "conta", "lead", "full_name", "nome_completo", "cliente"],
  legal_name: ["razao_social", "razão social", "razao social", "razao"],
  cnpj: ["cnpj"], cnae: ["cnae", "cnae_principal", "cnae_fiscal"],
  city: ["municipio", "município", "cidade", "city"], uf: ["uf", "estado"],
  phone: ["telefone", "telefone1", "fone", "celular", "whatsapp", "phone", "phone_number", "telefone_celular"], email: ["email", "e-mail", "correio_eletronico"],
  address: ["endereco", "endereço", "logradouro"], neighborhood: ["bairro"], segment: ["segmento", "setor", "tipo"],
  contact_name: ["contato", "responsavel", "responsável", "decisor"], contact_role: ["cargo", "funcao", "função"],
  birth_date: ["data_nascimento", "nascimento", "birth_date"], consent: ["consentimento", "opt_in", "optin", "aceite"], consent_source: ["origem_consentimento", "origem do consentimento"],
  porte: ["porte"], notes: ["observacoes", "observações", "notas"], socios: ["socios", "sócios", "quadro_societario"]
};
function normH(h) { return String(h || "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, "_"); }
function toIsoDate(v) {
  const s = String(v || "").trim(); let m;
  if ((m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s))) return m[3] + "-" + m[2] + "-" + m[1];
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return "";
}

/**
 * Importa linhas de CSV para o nicho. Usado pela Prospecção e pelas Campanhas.
 * opts: { stage, source, custom, mkTask, consentAll, consentSource }
 * consentAll: o usuário confirmou que todos os leads vieram de formulário com aviso de privacidade (ex.: Meta Lead Ads).
 */
export const COL_FIELDS = Object.keys(COLS);
/** Cabeçalho do CSV e a coluna que o app reconheceu para cada campo (mapeamento automático). */
export function detectColumns(text) {
  const rows = parseCsv(text); if (!rows.length) return { headers: [], idx: {}, rows: 0 };
  const head = rows[0].map(normH), idx = {};
  Object.entries(COLS).forEach(([k, alts]) => { const i = head.findIndex(h => alts.map(normH).includes(h)); if (i >= 0) idx[k] = i; });
  return { headers: rows[0].map(h => String(h || "").trim()), idx, rows: rows.length - 1 };
}
export function importRows(n, text, opts) {
  const o = Object.assign({ stage: 1, source: "Importação CSV " + todayIso(), custom: {}, mkTask: true }, opts || {});
  const rows = parseCsv(text);
  if (rows.length < 2) return { error: "Arquivo sem linhas de dados." };
  const head = rows[0].map(normH);
  const idx = {};
  Object.entries(COLS).forEach(([k, alts]) => { const i = head.findIndex(h => alts.map(normH).includes(h)); if (i >= 0) idx[k] = i; });
  if (o.map) { Object.keys(COLS).forEach(k => { delete idx[k]; }); Object.entries(o.map).forEach(([k, i]) => { if (COLS[k] && Number.isInteger(i) && i >= 0) idx[k] = i; }); }   // mapeamento escolhido pelo usuário
  if (idx.name === undefined && idx.legal_name === undefined) return { error: "Não achei a coluna de nome (nome, nome_fantasia, full_name ou razao_social)." };
  const accs = nicheAccounts(n.id);
  const existing = new Set(accs.map(a => a.cnpj).filter(Boolean));
  const phones = new Set(accs.map(a => onlyDigits(a.phone).slice(-9)).filter(p => p.length >= 8));
  const get = (r, k) => idx[k] === undefined ? "" : String(r[idx[k]] || "").trim();
  let added = 0, dup = 0, invalid = 0, noConsent = 0, outside = 0; const sample = [];
  const seen = new Set(), seenPh = new Set();
  rows.slice(1).forEach(r => {
    const cnpj = n.pf ? "" : normCnpj(get(r, "cnpj"));
    const name = get(r, "name") || get(r, "legal_name");
    if (!name) { invalid++; return; }
    if (cnpj) { if (!isValidCnpj(cnpj)) { invalid++; return; } if (existing.has(cnpj) || seen.has(cnpj)) { dup++; return; } seen.add(cnpj); }
    const ph = onlyDigits(get(r, "phone")).slice(-9);
    if (ph.length >= 8) { if (phones.has(ph) || seenPh.has(ph)) { dup++; return; } seenPh.add(ph); }   // mesmo telefone = mesma conta (todos os nichos)
    const acc = { niche: n.id, name: titleCaseIfUpper(name), legal_name: n.pf ? "" : get(r, "legal_name"), cnpj, cnae: get(r, "cnae"), city: titleCaseIfUpper(get(r, "city")), uf: get(r, "uf").toUpperCase().slice(0, 2),
      phone: get(r, "phone").replace(/^p:/i, ""), email: get(r, "email").toLowerCase(), address: [get(r, "address"), get(r, "neighborhood")].filter(Boolean).join(" - "), segment: get(r, "segment"),
      contact_name: get(r, "contact_name"), contact_role: get(r, "contact_role"), notes: [get(r, "notes"), get(r, "porte") ? "Porte: " + get(r, "porte") : ""].filter(Boolean).join("\n"),
      stage: o.stage, source: o.source, custom: Object.assign({}, o.custom) };
    if (!n.pf && get(r, "socios")) { acc.custom.socios = get(r, "socios"); acc.custom.socios_fonte = "Receita Federal (Dados Abertos do CNPJ), importado em " + todayIso(); }
    if (n.pf && get(r, "neighborhood")) acc.custom.bairro = get(r, "neighborhood");
    if (n.route && get(r, "neighborhood")) {   // nicho de rota: só entram os bairros da rota (o resto da cidade fica de fora)
      const b = matchBairro(get(r, "neighborhood"), n);
      if (!b) { outside++; return; }
      acc.custom.bairro = b;
    }
    if (n.pf) {
      const c = o.consentAll || /^(s|sim|1|true|yes|y|x)$/i.test(get(r, "consent"));
      if (n.consentRequired && !c) { noConsent++; return; }
      if (c) { acc.consent_lgpd = true; acc.consent_at = new Date().toISOString(); acc.consent_source = get(r, "consent_source") || o.consentSource || "Importação CSV"; }
      if (n.b2c) acc.birth_date = toIsoDate(get(r, "birth_date")) || null;
    }
    if (o.stage === 6) acc.won_at = new Date().toISOString();
    if (o.dryRun) { added++; if (sample.length < 5) sample.push(acc); return; }   // prévia: não grava nada
    const a = upsertAccount(acc); added++;
    if (o.mkTask && o.stage < 6) ensureTask(a.id, n.cadence[0] ? n.cadence[0].title : "Primeiro contato", 0, n.cadence[0] ? n.cadence[0].channel : "WhatsApp");
  });
  return { added, dup, invalid, noConsent, outside, sample };
}

function importCsv(el, n, text, ctx) {
  const out = $("#csvOut", el);
  const stageSel = $("#csvStage", el);
  const stage = stageSel ? Number(stageSel.value) : 1;
  const r = importRows(n, text, { mkTask: $("#csvTask", el).checked, stage });
  if (r.error) { out.innerHTML = `<div class="notice">${esc(r.error)}</div>`; return; }
  const stName = n.stages[stage - 1] ? n.stages[stage - 1].name : "";
  out.innerHTML = `<div class="notice ok">${r.added} importados em "${esc(stName)}". ${r.dup ? r.dup + " duplicados ignorados. " : ""}${r.invalid ? r.invalid + " linhas sem nome ou com CNPJ inválido. " : ""}${r.noConsent ? r.noConsent + " sem consentimento (não importados, LGPD). " : ""}${r.outside ? r.outside + " fora dos bairros da rota (não importados)." : ""}</div>`;
  if (r.added) { const b = document.createElement("button"); b.className = "btn sm"; b.textContent = "Ver no Pipeline"; b.style.marginTop = "8px"; b.onclick = () => ctx.switchView("pipeline"); out.appendChild(b); }
}
function titleCaseIfUpper(s) { return s && s === s.toUpperCase() && /[A-Z]/.test(s) ? titleCase(s) : s; }
