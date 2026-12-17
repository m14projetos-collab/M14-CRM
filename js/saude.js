// M14 CRM — Saúde das integrações (Configurações). Testa, no navegador de quem está usando, cada fonte de que as automações dependem
// e explica em português o que está ok, o que falhou e o porquê. Não envia dados de clientes (só consultas de teste públicas) e NÃO chama a IA
// de geração (sem custo): só confere a chave e o modelo. O servidor onde o app foi desenvolvido não alcança essas fontes; aqui o teste é real.
import { state, niche, sync, normCnpj } from "./store.js";
import { esc, $, ic, fmtDateTime } from "./ui.js";
import { getJsonSafe, CNPJ_SOURCES } from "./prospect.js";
import { kv } from "./kvsync.js";
import { getKey, getModel, DEFAULT_MODEL } from "./agent.js";

const TEST_CNPJ = "00000000000191";      // Banco do Brasil S.A.: CNPJ público, só para testar a consulta
const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter", "https://overpass.private.coffee/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
const ok = (detalhe) => ({ status: "ok", detalhe });
const falha = (detalhe, ajuda) => ({ status: "falha", detalhe, ajuda });
const aviso = (detalhe, ajuda) => ({ status: "aviso", detalhe, ajuda });
const WHY = { timeout: "não respondeu a tempo", rede: "sem resposta (internet, bloqueio do navegador ou de extensão/antivírus, ou CORS)" };
const http = r => r.error ? WHY[r.error] : r.status === 429 ? "limite de consultas atingido (429): espere um minuto" : r.status >= 500 ? "serviço fora do ar (" + r.status + ")" : "resposta " + r.status;

async function ping(url, ms, init) {
  const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), ms || 12000);
  try { const r = await fetch(url, Object.assign({ signal: ctrl.signal }, init || {})); return { status: r.status }; }
  catch (e) { return { error: e.name === "AbortError" ? "timeout" : "rede" }; } finally { clearTimeout(t); }
}

export const TESTS = [
  { id: "brasilapi", nome: "Consulta de CNPJ: BrasilAPI", run: async () => {
    const r = await getJsonSafe(CNPJ_SOURCES.brasilapi.url(TEST_CNPJ));
    if (r.status === 200 && r.json && r.json.razao_social) return ok("Respondeu com a razão social do CNPJ de teste.");
    return falha("BrasilAPI: " + http(r), r.error === "rede" ? "Se a internet está boa, desative extensões de bloqueio para este site e tente de novo. O app já usa o CNPJá como reserva." : "O app usa o CNPJá como reserva enquanto isso.");
  } },
  { id: "cnpja", nome: "Consulta de CNPJ (reserva): CNPJá, acesso público", run: async () => {
    const r = await getJsonSafe(CNPJ_SOURCES.cnpja.url(TEST_CNPJ));
    if (r.status === 200 && r.json && (r.json.company || r.json.alias || r.json.status)) return ok("Respondeu com os dados do CNPJ de teste (limite sem chave: 5 por segundo).");
    return falha("CNPJá: " + http(r), r.error === "rede" ? "Pode ser bloqueio do navegador (CORS) para esta origem. Se BrasilAPI funcionar, não precisa de ação." : "");
  } },
  { id: "osm", nome: "Mapa: OpenStreetMap (Nominatim)", run: async () => {
    const r = await getJsonSafe("https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=br&q=" + encodeURIComponent("Ipanema, Rio de Janeiro"));
    if (r.status === 200 && Array.isArray(r.json) && r.json.length) return ok("Encontrou o bairro de teste.");
    return falha("Nominatim: " + http(r), "Captar leads e a busca de endereço dos clientes dependem dele. Política de uso: no máximo 1 consulta por segundo.");
  } },
  { id: "overpass", nome: "Mapa: estabelecimentos (Overpass, 4 servidores)", run: async () => {
    const q = "[out:json][timeout:10];node(1);out;";
    const res = await Promise.all(OVERPASS.map(ep => ping(ep, 15000, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "data=" + encodeURIComponent(q) })));
    const n = res.filter(r => r.status === 200).length;
    if (n >= 2) return ok(n + " de " + OVERPASS.length + " servidores responderam.");
    if (n === 1) return aviso("Só 1 de " + OVERPASS.length + " servidores respondeu.", "A captação funciona, mas pode ficar lenta nos horários de pico.");
    return falha("Nenhum dos " + OVERPASS.length + " servidores respondeu (" + res.map(r => r.status || WHY[r.error]).join(", ") + ").", "Servidores públicos e gratuitos ficam lotados em alguns horários. Tente de novo em alguns minutos.");
  } },
  { id: "ibge", nome: "Cidades: IBGE", run: async () => {
    const r = await getJsonSafe("https://servicodados.ibge.gov.br/api/v1/localidades/estados/RJ/municipios");
    return r.status === 200 && Array.isArray(r.json) && r.json.length > 50 ? ok(r.json.length + " municípios do RJ carregados.") : falha("IBGE: " + http(r), "Só afeta a lista de cidades na Prospecção; dá para digitar a cidade.");
  } },
  { id: "receita", nome: "Base da Receita (CNPJ automático)", run: async () => {
    const r = await getJsonSafe("data/receita/index.json");
    if (r.status === 200) return ok("Base publicada no site.");
    if (r.status === 404) return aviso("Base mensal indisponível.", "A busca por nome em lote depende da base mensal. Se já tiver o CNPJ, consulte pela BrasilAPI ou pelo CNPJá.");
    return aviso("Não consegui verificar a base (" + (r.status || "sem resposta") + ").", "A consulta de um CNPJ conhecido continua disponível pela BrasilAPI e pelo CNPJá.");
  } },
  { id: "cdn", nome: "Biblioteca do banco (cdn.jsdelivr.net)", run: async () => {
    const r = await ping("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm", 15000);
    return r.status === 200 ? ok("Carregou. O login e a sincronização dependem dela.") : falha("jsDelivr: " + (r.status ? "resposta " + r.status : WHY[r.error]), "Sem ela o login no banco não abre e o app fica em modo local. Desative bloqueadores para este site.");
  } },
  { id: "supabase", nome: "Banco de dados (Supabase)", run: async () => {
    if (!sync.configured()) return aviso("Banco não configurado neste navegador (modo local).", "Em Configurações, conecte o banco; no site publicado a conexão padrão já vem pronta.");
    const c = sync.cfg(), r = await ping(c.url + "/auth/v1/health", 12000, { headers: { apikey: c.key } });
    if (r.status !== 200) return falha("Servidor do banco: " + (r.status ? "resposta " + r.status : WHY[r.error]), "Projeto pausado, URL errada ou sem internet.");
    if (!sync.user) return aviso("Servidor do banco responde, mas você não está logado.", "Entre pela tela de login para sincronizar.");
    return ok("Servidor responde e você está logado como " + (sync.user.email || "usuário") + (sync.role ? " (" + sync.role + ")" : "") + ".");
  } },
  { id: "kv", nome: "Sincronização dos dados (m14_kv)", run: async () => {
    if (!sync.user) return aviso("Sem login: os dados ficam só neste navegador.", "Faça login para guardar tudo no banco.");
    if (kv.available === false) return falha("A tabela m14_kv não existe no banco.", "Falta aplicar a migração 10 no Supabase.");
    const pend = kv.pending();
    if (kv.lastError) return falha("Último erro: " + kv.lastError, "Os dados continuam salvos aqui e são reenviados na próxima gravação.");
    return pend ? aviso(pend + " item(ns) aguardando envio ao banco.", "Se não zerar em alguns minutos, veja o último erro.") : ok("Tudo enviado." + (kv.lastSync ? " Última sincronização: " + fmtDateTime(new Date(kv.lastSync).toISOString()) + "." : ""));
  } },
  { id: "ia", nome: "IA (Gemini): chave e modelo, sem gerar texto", run: async () => {
    const key = getKey();
    if (!key) return aviso("Sem chave de IA nesta aba.", "A IA é opcional e só roda com a sua chave (Configurações > Agente de IA). Os agentes por regras funcionam sem ela.");
    const model = getModel(), r = await ping("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model), 12000, { headers: { "x-goog-api-key": key } });
    if (r.status === 200) return ok("Chave válida e o modelo " + model + " existe (conferência sem custo; nenhum texto foi gerado).");
    if (r.status === 404) return falha("O modelo " + model + " não existe mais.", "Troque o modelo em Configurações > Agente de IA (padrão do app: " + DEFAULT_MODEL + ").");
    if (r.status === 400 || r.status === 403) return falha("Chave recusada (" + r.status + ").", "Confira a chave no Google AI Studio.");
    return falha("Google: " + (r.status ? "resposta " + r.status : WHY[r.error]), "");
  } },
  { id: "agentes", nome: "Rotina automática dos agentes", run: async () => {
    const n = niche(); let cfg = {}; try { cfg = JSON.parse(localStorage.getItem("m14_agent_cfg") || "{}"); } catch (e) { /* ignore */ }
    if (cfg.auto === false) return aviso("A rotina automática está desligada.", "Ligue em Agentes para o app criar as tarefas do dia sozinho.");
    let last = 0; try { { const at = (JSON.parse(localStorage.getItem("m14_agent_auto_" + n.id) || "{}") || {}).at; last = typeof at === "number" ? at : (Date.parse(at) || 0); } } catch (e) { /* ignore */ }
    if (!last) return aviso("Ainda não rodou neste navegador para " + n.name + ".", "Roda ao abrir o app e a cada 30 minutos com o app aberto.");
    const min = Math.round((Date.now() - last) / 60000);
    return min > 120 ? aviso("Última rotina há " + min + " minutos.", "Só roda com o app aberto. Para avisos com o app fechado, use as automações do servidor (pg_cron).") : ok("Última rotina há " + min + " minuto(s).");
  } },
  { id: "memoria", nome: "Espaço do navegador (dados locais)", run: async () => {
    let total = 0; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); total += k.length + String(localStorage.getItem(k) || "").length; } } catch (e) { return falha("Não consegui ler o armazenamento local.", ""); }
    const mb = (total * 2 / 1048576).toFixed(2).replace(".", ",");
    return total * 2 > 4 * 1048576 ? aviso("Usando cerca de " + mb + " MB dos ~5 MB do navegador.", "Descarte leads antigos em Captar leads ou entre com login para guardar no banco.") : ok("Usando cerca de " + mb + " MB.");
  } }
];

const ICON = { ok: "check", falha: "x", aviso: "alert", wait: "clock" };
const LABEL = { ok: "OK", falha: "Falhou", aviso: "Atenção", wait: "Testando…", idle: "Não testado" };
export function saudeHtml() {
  return `<section class="panel" id="saudePanel"><div class="panel-h"><h3>Saúde das integrações</h3><div class="row"><button class="btn pri" id="saudeRun">Testar tudo</button><button class="btn ghost" id="saudeCopy" disabled>Copiar relatório</button></div></div>
    <div class="panel-b"><div class="small muted" style="margin-bottom:8px">Testa, neste navegador, cada fonte de que as automações dependem. Usa só consultas públicas de teste e não gera texto na IA (sem custo). Nenhum dado de cliente é enviado.</div>
    <div class="tbl-wrap"><table class="tbl" id="saudeTbl"><thead><tr><th>Integração</th><th>Resultado</th><th>O que aconteceu</th></tr></thead><tbody>
    ${TESTS.map(t => `<tr data-t="${t.id}"><td>${esc(t.nome)}</td><td data-r><span class="tag">${LABEL.idle}</span></td><td class="small" data-d></td></tr>`).join("")}</tbody></table></div></div></section>`;
}
export function bindSaude(root) {
  const btn = $("#saudeRun", root), copy = $("#saudeCopy", root); let results = [];
  const cell = (id, r) => { const tr = root.querySelector(`tr[data-t="${id}"]`); if (!tr) return; tr.querySelector("[data-r]").innerHTML = `<span class="tag ${r.status === "ok" ? "ok" : r.status === "falha" ? "bad" : r.status === "aviso" ? "warn" : ""}">${LABEL[r.status] || r.status}</span>`; tr.querySelector("[data-d]").innerHTML = esc(r.detalhe || "") + (r.ajuda ? `<div class="faint">${esc(r.ajuda)}</div>` : ""); };
  btn.onclick = async () => {
    btn.disabled = true; copy.disabled = true; results = [];
    TESTS.forEach(t => cell(t.id, { status: "wait", detalhe: "" }));
    await Promise.all(TESTS.map(async t => { let r; try { r = await t.run(); } catch (e) { r = falha("Erro inesperado no teste: " + (e.message || e), ""); } cell(t.id, r); results.push(Object.assign({ id: t.id, nome: t.nome }, r)); }));
    btn.disabled = false; copy.disabled = false; btn.textContent = "Testar de novo";
  };
  copy.onclick = async () => {
    const txt = "Saúde das integrações (" + new Date().toLocaleString("pt-BR") + ")\n" + TESTS.map(t => { const r = results.find(x => x.id === t.id) || {}; return `- ${t.nome}: ${LABEL[r.status] || "?"}. ${r.detalhe || ""}${r.ajuda ? " (" + r.ajuda + ")" : ""}`; }).join("\n");
    try { await navigator.clipboard.writeText(txt); } catch (e) { /* ignore */ }
  };
}
