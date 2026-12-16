// M14 CRM — Captação de leads por área (botão "Captar leads").
// Fontes e limites (sem prometer o que não faz):
//  - OpenStreetMap (Nominatim para achar a área, Overpass para listar estabelecimentos): nome, endereço, telefone,
//    site e Instagram que o PRÓPRIO estabelecimento ou a comunidade publicou no mapa. Licença ODbL: citar a fonte.
//    A cobertura varia por bairro: o mapa não tem todos os bares, e alguns já fecharam.
//  - CNPJ: o mapa quase nunca traz. Vem de (1) você colar o CNPJ achado na busca, (2) sugestão da IA com busca na web
//    (só com chave; sempre conferida na Receita antes de entrar) ou (3) o CSV do script da Receita com --bairro.
//  - Receita (BrasilAPI): razão social, situação, CNAE, endereço, telefone/e-mail declarados e quadro societário
//    público (nome e qualificação do sócio). Telefone pessoal de sócio não existe em fonte pública: nunca é preenchido.
// Tudo fica neste aparelho (localStorage) até você importar para o funil.
import { niche, nicheAccounts, upsertAccount, ensureTask, setNicheOverride, todayIso, nowIso, normCnpj, isValidCnpj, fmtCnpj, onlyDigits } from "./store.js";
import { esc, $, $$, toast, openExternal, download, csvCell, ic, fmtDate, confirmBox } from "./ui.js";
import { lookupCnpj } from "./prospect.js";
import { matchBairro } from "./route.js";
import * as agent from "./agent.js";
import { autoFindLeads, autoJob, baseIndex } from "./cnpj_auto.js";

// ---------------------------------------------------------------- categorias de estabelecimento (tags do OpenStreetMap)
export const LEAD_CATS = [
  { id: "bar", label: "Bares", q: '["amenity"~"^(bar|pub|biergarten)$"]', seg: ["Bar"] },
  { id: "restaurante", label: "Restaurantes", q: '["amenity"="restaurant"]', seg: ["Restaurante"] },
  { id: "cafe", label: "Cafés", q: '["amenity"="cafe"]', seg: ["Café / cafeteria", "Cafeteria", "Café"] },
  { id: "lanchonete", label: "Lanchonetes e sucos", q: '["amenity"~"^(fast_food|ice_cream|food_court)$"]', seg: ["Lanchonete / casa de sucos", "Lanchonete", "Hamburgueria"] },
  { id: "padaria", label: "Padarias", q: '["shop"~"^(bakery|pastry|confectionery)$"]', seg: ["Padaria"] },
  { id: "mercado", label: "Mercados", q: '["shop"~"^(convenience|supermarket)$"]', seg: ["Mercado de bairro", "Mercado"] },
  { id: "emporio", label: "Empórios e hortifruti", q: '["shop"~"^(deli|greengrocer|health_food|beverages|wine)$"]', seg: ["Hortifruti / empório", "Adega", "Empório"] },
  { id: "academia", label: "Academias", q: '["leisure"="fitness_centre"]', seg: ["Academia / estúdio", "Academia"] },
  { id: "hotel", label: "Hotéis e pousadas", q: '["tourism"~"^(hotel|guest_house|hostel)$"]', seg: ["Hotel / pousada", "Hotel"] },
  // Quiosques de praia: no OpenStreetMap quase sempre aparecem como bar/lanchonete com "Quiosque" no nome; o nome decide a categoria.
  { id: "quiosque", label: "Quiosques de praia", q: '["name"~"quiosque|kiosque|kiosk",i]', seg: ["Quiosque de praia", "Bar"] },
  { id: "esporte", label: "Clubes e arenas (beach tennis, surf, esportes)", q: '["leisure"="sports_centre"]', seg: ["Academia / estúdio", "Outro"] }
];
const DEFAULT_CATS = ["bar", "restaurante", "cafe", "lanchonete", "padaria", "quiosque"];
// Sugestões de área para digitar rápido (bairros oficiais do Rio). Qualquer outro nome também funciona.
const AREA_HINTS = ["Ipanema", "Arpoador", "Leblon", "Copacabana", "Leme", "Lagoa", "Jardim Botânico", "Gávea", "Humaitá", "Botafogo", "Urca", "Flamengo", "Laranjeiras", "Catete", "Glória", "São Conrado",
  "Barra da Tijuca", "Recreio dos Bandeirantes", "Jacarepaguá", "Campo Grande", "Bangu", "Santa Cruz", "Tijuca", "Vila Isabel", "Centro", "Méier", "Madureira", "Ilha do Governador"];
const NOMINATIM = "https://nominatim.openstreetmap.org/search";
const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter", "https://overpass.private.coffee/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
const POOL_PREFIX = "m14_leadpool_";
const GEO_KEY = "m14_geo_cache";

function readLeadPrefs() { try { return JSON.parse(localStorage.getItem("m14_lead_prefs") || "{}"); } catch (e) { return {}; } }
let filt = { area: "", status: "novo", cat: "", q: "", onlyPhone: false };
let busy = false;

// ---------------------------------------------------------------- armazenamento local do "banco de leads"
export function loadPool(nid) {
  try { const p = JSON.parse(localStorage.getItem(POOL_PREFIX + nid) || "null"); if (p && p.leads) return p; } catch (e) { /* ignore */ }
  return { leads: {}, runs: [] };
}
export function savePool(nid, pool) {
  try { localStorage.setItem(POOL_PREFIX + nid, JSON.stringify(pool)); }
  catch (e) { toast("Memória do navegador cheia. Importe ou descarte leads antigos."); }
}
function norm(s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim(); }
function slug(s) { return norm(s).replace(/ /g, "-"); }
const STOP = new Set(["bar", "restaurante", "cafe", "e", "de", "do", "da", "dos", "das", "o", "a", "ltda", "me", "eireli", "the", "rio", "comercio", "alimentos", "bebidas", "lanchonete", "padaria", "s", "sa"]);
function tokens(s) { return norm(s).split(" ").filter(w => w.length > 2 && !STOP.has(w)); }

// ---------------------------------------------------------------- OpenStreetMap
async function geocode(area, city, uf) {
  const q = [area, city, uf, "Brasil"].filter(Boolean).join(", ");
  let cache = {}; try { cache = JSON.parse(localStorage.getItem(GEO_KEY) || "{}"); } catch (e) { /* ignore */ }
  if (cache[q]) return cache[q];
  const url = NOMINATIM + "?format=jsonv2&limit=5&countrycodes=br&accept-language=pt-BR&q=" + encodeURIComponent(q);
  const r = await fetch(url, { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error("o serviço de mapas respondeu " + r.status);
  const list = await r.json();
  if (!Array.isArray(list) || !list.length) return null;
  const best = list.find(x => x.osm_type === "relation") || list[0];
  const g = { name: area, display: best.display_name, osm_type: best.osm_type, osm_id: Number(best.osm_id), bbox: (best.boundingbox || []).map(Number) };
  cache[q] = g; try { localStorage.setItem(GEO_KEY, JSON.stringify(cache)); } catch (e) { /* ignore */ }
  return g;
}
/** Monta a consulta Overpass: só estabelecimentos com nome, dentro da área (polígono do bairro) ou do retângulo. */
export function buildOverpassQuery(geo, cats) {
  const sel = LEAD_CATS.filter(c => cats.includes(c.id));
  let scope;
  if (geo.osm_type === "relation" || geo.osm_type === "way") {
    const aid = (geo.osm_type === "relation" ? 3600000000 : 2400000000) + geo.osm_id;
    scope = { head: `area(id:${aid})->.a;`, f: "(area.a)" };
  } else {
    const [s, nn, w, e] = geo.bbox; scope = { head: "", f: `(${s},${w},${nn},${e})` };
  }
  return `[out:json][timeout:90];${scope.head}(${sel.map(c => `nwr["name"]${c.q}${scope.f};`).join("")});out center tags 3000;`;
}
async function overpass(query) {
  // Servidores públicos e gratuitos do Overpass ficam lotados em alguns horários (resposta 429/502/504).
  // Tenta os espelhos em ordem, com limite de tempo, e repete uma rodada depois de uma pausa.
  let last = "";
  for (let round = 0; round < 2; round++) {
    for (const ep of OVERPASS) {
      const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 60000);
      try {
        const r = await fetch(ep, { method: "POST", signal: ctrl.signal, headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "data=" + encodeURIComponent(query) });
        if (r.ok) { const j = await r.json().catch(() => null); if (j && Array.isArray(j.elements)) return j; last = "resposta inválida do servidor do mapa"; }
        else last = "servidor do mapa ocupado (" + r.status + ")";
      } catch (e) { last = e.name === "AbortError" ? "servidor do mapa demorou demais" : "sem conexão com o servidor do mapa"; }
      finally { clearTimeout(t); }
    }
    if (round === 0) await new Promise(r => setTimeout(r, 4000));
  }
  throw new Error(last + ". Tente de novo em alguns minutos");
}
function catOf(tags) {
  const a = tags.amenity, s = tags.shop;
  if (/quiosque|kiosque|kiosk/i.test(tags.name || "")) return "quiosque";
  if (/^(bar|pub|biergarten)$/.test(a)) return "bar";
  if (a === "restaurant") return "restaurante";
  if (a === "cafe") return "cafe";
  if (/^(fast_food|ice_cream|food_court)$/.test(a)) return "lanchonete";
  if (/^(bakery|pastry|confectionery)$/.test(s)) return "padaria";
  if (/^(convenience|supermarket)$/.test(s)) return "mercado";
  if (/^(deli|greengrocer|health_food|beverages|wine)$/.test(s)) return "emporio";
  if (tags.leisure === "fitness_centre") return "academia";
  if (/^(hotel|guest_house|hostel)$/.test(tags.tourism)) return "hotel";
  if (tags.leisure === "sports_centre") return "esporte";
  return "";
}
function segFor(cat, n) {
  const c = LEAD_CATS.find(x => x.id === cat); if (!c) return "";
  return c.seg.find(s => n.segments.includes(s)) || c.seg[0];
}
function cleanPhone(v) { const s = String(v || "").split(/[;,]/)[0].trim(); return onlyDigits(s).length >= 8 ? s : ""; }
function igOf(t) {
  const v = t["contact:instagram"] || t.instagram || ""; if (!v) return "";
  const m = /instagram\.com\/([^/?#]+)/i.exec(v); return "@" + (m ? m[1] : v.replace(/^@/, "")).trim();
}
/** Converte a resposta do Overpass em leads normalizados (exportado para teste). */
export function parseOverpass(json, area, city, uf, n) {
  const out = [];
  (json && json.elements || []).forEach(el => {
    const t = el.tags || {}; if (!t.name) return;
    const cat = catOf(t); if (!cat) return;
    const lat = el.lat ?? (el.center && el.center.lat), lon = el.lon ?? (el.center && el.center.lon);
    const vat = normCnpj(String(t["ref:vatin"] || t["ref:CNPJ"] || t.cnpj || "").replace(/^BR/i, ""));
    const street = [t["addr:street"], t["addr:housenumber"]].filter(Boolean).join(", ");
    out.push({
      key: "osm:" + el.type + "/" + el.id, name: t.name, cat, segment: segFor(cat, n),
      address: [street, t["addr:unit"] ? "loja " + t["addr:unit"] : ""].filter(Boolean).join(" "), postcode: t["addr:postcode"] || "",
      bairro: area, city: city, uf: uf,
      phone: cleanPhone(t.phone || t["contact:phone"] || t["contact:mobile"]), whatsapp: cleanPhone(t["contact:whatsapp"]),
      website: t.website || t["contact:website"] || "", instagram: igOf(t), email: (t.email || t["contact:email"] || "").toLowerCase(),
      hours: t.opening_hours || "", brand: t.brand || t.operator || "", cuisine: (t.cuisine || "").replace(/;/g, ", ").replace(/_/g, " "),
      lat: lat ? Number(lat.toFixed(6)) : null, lon: lon ? Number(lon.toFixed(6)) : null,
      cnpj: isValidCnpj(vat) ? vat : "", cnpj_src: isValidCnpj(vat) ? "mapa" : "",
      status: "novo", found_at: nowIso()
    });
  });
  // mesmo nome no mesmo endereço (ponto + prédio) conta uma vez
  const seen = new Set();
  return out.filter(l => { const k = norm(l.name) + "|" + norm(l.address); if (seen.has(k)) return false; seen.add(k); return true; });
}

/** Já está no CRM? Por chave do mapa, CNPJ ou nome + bairro. */
export function existingAccount(lead, n) {
  return nicheAccounts(n.id).find(a => (a.custom && a.custom.osm === lead.key) || (lead.cnpj && a.cnpj === lead.cnpj) ||
    (norm(a.name) === norm(lead.name) && norm((a.custom || {}).bairro || a.address || "").includes(norm(lead.bairro)))) || null;
}

/**
 * Captura uma ou mais áreas. Áreas já capturadas trazem só o que é novo (o banco de leads guarda o que já veio e o que foi descartado).
 * onStep(texto) recebe o andamento.
 */
export async function captureAreas(n, areas, city, uf, cats, onStep) {
  const pool = loadPool(n.id);
  const run = { id: "r" + Date.now().toString(36), at: nowIso(), areas: areas.slice(), city, uf, cats: cats.slice(), found: 0, fresh: 0, inCrm: 0, errors: [] };
  for (let i = 0; i < areas.length; i++) {
    const area = areas[i];
    try {
      onStep && onStep(`Localizando ${area} (${i + 1} de ${areas.length})…`);
      const geo = await geocode(area, city, uf);
      if (!geo) { run.errors.push(area + ": área não encontrada no mapa"); continue; }
      onStep && onStep(`Buscando estabelecimentos em ${area}…`);
      const leads = parseOverpass(await overpass(buildOverpassQuery(geo, cats)), area, city, uf, n);
      run.found += leads.length;
      leads.forEach(l => {
        const old = pool.leads[l.key];
        if (old) { // atualiza dados do mapa sem perder o que você já fez (CNPJ, status, descarte)
          ["name", "address", "postcode", "phone", "whatsapp", "website", "instagram", "email", "hours", "lat", "lon"].forEach(k => { if (l[k]) old[k] = l[k]; });
          return;
        }
        const acc = existingAccount(l, n);
        if (acc) { l.status = "importado"; l.account_id = acc.id; run.inCrm++; }
        else run.fresh++;
        l.run = run.id; pool.leads[l.key] = l;
      });
      if (i + 1 < areas.length) await new Promise(r => setTimeout(r, 1200)); // gentileza com os servidores gratuitos
    } catch (e) { run.errors.push(area + ": " + (e.message || "falha")); }
  }
  pool.runs.unshift(run); pool.runs = pool.runs.slice(0, 30);
  savePool(n.id, pool);
  return run;
}

// ---------------------------------------------------------------- CNPJ e quadro societário
/** Confere se os dados da Receita batem com o estabelecimento do mapa (cidade, bairro e nome). */
export function checkMatch(lead, d) {
  const cityOk = !lead.city || norm(d.municipio) === norm(lead.city);
  const bairroOk = !!lead.bairro && (norm(d.bairro).includes(norm(lead.bairro)) || norm(lead.bairro).includes(norm(d.bairro)) || norm(d.endereco).includes(norm(lead.bairro)));
  const lt = tokens(lead.name); const rt = new Set(tokens(d.nome_fantasia + " " + d.razao_social));
  const nameOk = lt.some(w => rt.has(w));
  const ok = cityOk && (bairroOk || nameOk) && /ATIVA/i.test(d.situacao || "");
  const why = [!cityOk ? "outra cidade (" + d.municipio + ")" : "", !bairroOk ? "bairro diferente (" + (d.bairro || "sem bairro") + ")" : "", !nameOk ? "nome não bate" : "", !/ATIVA/i.test(d.situacao || "") ? "situação " + (d.situacao || "?") : ""].filter(Boolean);
  return { ok, why };
}
function applyReceita(lead, d, src) {
  const m = checkMatch(lead, d);
  lead.cnpj = d.cnpj; lead.cnpj_src = src; lead.receita = {
    razao_social: d.razao_social, nome_fantasia: d.nome_fantasia, situacao: d.situacao, cnae: d.cnae, abertura: d.abertura, porte: d.porte,
    endereco: d.endereco, bairro: d.bairro, municipio: d.municipio, telefone: d.telefone, email: d.email,
    socios: (d.socios || []).slice(0, 8), em: nowIso()
  };
  lead.match = m;
  return m;
}
export async function verifyLeadCnpj(n, key, cnpj, src) {
  const pool = loadPool(n.id); const lead = pool.leads[key]; if (!lead) return { ok: false, error: "lead não encontrado" };
  const c = normCnpj(cnpj);
  if (!isValidCnpj(c)) return { ok: false, error: "CNPJ inválido (dígitos verificadores)" };
  const r = await lookupCnpj(c);
  const strict = src === "ia" || src === "base"; // sugestão da IA ou da base só entra se a Receita confirmar
  if (!r.ok) { if (!strict) { lead.cnpj = c; lead.cnpj_src = src; lead.receita = null; lead.match = null; savePool(n.id, pool); } return r; }
  if (strict) {
    const m = checkMatch(lead, r.data);
    if (src === "ia" && m.ok && m.why.includes("nome não bate")) { m.ok = false; } // da IA, o nome também tem que bater
    if (!m.ok) { lead.ia_rejeitado = (lead.ia_rejeitado || []).concat(c).slice(-3); savePool(n.id, pool); return { ok: false, error: (src === "ia" ? "sugestão da IA" : "CNPJ da base") + " não confere: " + m.why.join(", ") }; }
  }
  const m = applyReceita(lead, r.data, src); savePool(n.id, pool);
  return { ok: true, match: m, data: r.data };
}

/** IA com busca na web sugere CNPJs. Nada entra sem passar pela Receita e pela checagem de cidade, bairro e nome. */
async function suggestCnpjsAI(n, keys, onStep) {
  const pool = loadPool(n.id);
  const list = keys.map(k => pool.leads[k]).filter(Boolean).slice(0, 8);
  if (!list.length) return { tried: 0, accepted: 0, rejected: 0 };
  onStep("Perguntando à IA (com busca na web)…");
  const prompt = "Para cada estabelecimento abaixo, encontre o CNPJ em fontes públicas (site do próprio estabelecimento, nota fiscal publicada, cardápio, iFood, sites de consulta de CNPJ). " +
    "Responda SOMENTE um JSON, sem texto antes ou depois: [{\"i\":número,\"cnpj\":\"14 dígitos ou null\",\"fonte\":\"url\"}]. Se não achar com segurança, use null. Nunca invente.\n\n" +
    list.map((l, i) => `${i}: ${l.name} — ${[l.address, l.bairro, l.city, l.uf].filter(Boolean).join(", ")}`).join("\n");
  const r = await agent.ask(n, prompt, { search: true, timeout: 60000 });
  if (!r.ok) throw new Error(r.error);
  let arr = []; try { arr = JSON.parse((/\[[\s\S]*\]/.exec(r.text) || ["[]"])[0]); } catch (e) { arr = []; }
  let accepted = 0, rejected = 0, tried = 0;
  for (const it of arr) {
    const l = list[Number(it.i)]; const c = normCnpj(it.cnpj || "");
    if (!l || !c) continue;
    tried++; onStep(`Conferindo na Receita ${tried} de ${arr.length}…`);
    const v = await verifyLeadCnpj(n, l.key, c, "ia");
    if (v.ok) accepted++; else rejected++;
    await new Promise(res => setTimeout(res, 1100));
  }
  return { tried, accepted, rejected, asked: list.length };
}

// ---------------------------------------------------------------- importar para o funil
/** Garante que o bairro capturado exista na rota (nicho de rota): áreas novas entram como "Captadas". */
export function ensureRouteBairro(n, bairro) {
  if (!n.route || !bairro || matchBairro(bairro, n)) return matchBairro(bairro, n) || bairro;
  const route = JSON.parse(JSON.stringify(n.route));
  let extra = route.areas.find(a => a.id === "captadas");
  if (!extra) { extra = { id: "captadas", name: "Novas áreas captadas", bairros: [] }; route.areas.push(extra); }
  extra.bairros.push(bairro);
  const fields = n.fields.map(f => f.key === "bairro" && f.type === "select" ? Object.assign({}, f, { options: (f.options || []).concat(bairro) }) : f);
  setNicheOverride(n.id, { route, fields });
  return bairro;
}
export function importLeads(n, keys) {
  const pool = loadPool(n.id);
  let added = 0, skipped = 0;
  keys.forEach(k => {
    const l = pool.leads[k]; if (!l || l.status === "importado") { skipped++; return; }
    const dup = existingAccount(l, n); if (dup) { l.status = "importado"; l.account_id = dup.id; skipped++; return; }
    const nn = niche();
    const bairro = nn.route ? ensureRouteBairro(nn, l.bairro) : l.bairro;
    const rc = l.receita && l.match && l.match.ok ? l.receita : null;
    const phone = l.phone || l.whatsapp || (rc ? rc.telefone : "");
    const phoneSrc = l.phone || l.whatsapp ? "OpenStreetMap" : rc && rc.telefone ? "Receita (telefone declarado pela empresa)" : "";
    const custom = { osm: l.key, lat: l.lat, lon: l.lon };
    if (nn.route || nn.fields.some(f => f.key === "bairro")) custom.bairro = bairro;
    if (rc && rc.socios && rc.socios.length) {
      custom.socios = rc.socios.map(s => s.nome + (s.qualificacao ? " (" + s.qualificacao + ")" : "")).join("; ");
      custom.socios_fonte = "Receita Federal via BrasilAPI, consultado em " + fmtDate(rc.em);
    }
    const notes = [
      "Captado no mapa (OpenStreetMap, ODbL) em " + fmtDate(l.found_at) + ", área " + l.bairro + ".",
      phoneSrc ? "Telefone: fonte " + phoneSrc + "." : "Sem telefone público: abordar na visita.",
      l.hours ? "Horário no mapa: " + l.hours + "." : "", l.cuisine ? "Cozinha: " + l.cuisine + "." : "",
      l.brand ? "Marca/rede: " + l.brand + " (decisão pode ser centralizada)." : "",
      l.cnpj ? "CNPJ: " + (l.cnpj_src === "ia" ? "sugerido pela IA e conferido na Receita" : l.cnpj_src === "mapa" ? "informado no mapa" : "informado por você") + (rc ? ", situação " + rc.situacao : ", não conferido na Receita") + "." : "Sem CNPJ.",
      l.match && !l.match.ok ? "Atenção: dados da Receita não conferem (" + l.match.why.join(", ") + ")." : ""
    ].filter(Boolean).join("\n");
    const a = upsertAccount({
      niche: n.id, name: l.name, legal_name: rc ? rc.razao_social : "", cnpj: l.cnpj || "", cnae: rc ? rc.cnae : "",
      segment: l.segment, city: l.city, uf: l.uf, address: [l.address, l.bairro, l.postcode ? "CEP " + l.postcode : ""].filter(Boolean).join(" - "),
      phone, email: l.email || (rc ? rc.email : ""), website: l.website, instagram: l.instagram,
      stage: 1, source: "Captação no mapa · " + l.bairro + " · " + todayIso(), notes, custom
    });
    const c = nn.cadence[0];
    ensureTask(a.id, c ? c.title : "Primeiro contato", 0, c ? c.channel : "WhatsApp");
    l.status = "importado"; l.account_id = a.id; added++;
  });
  savePool(n.id, pool);
  return { added, skipped };
}

// ---------------------------------------------------------------- tela
const BUSCA = { nao_encontrado: ["Não encontrado", "Não está na base da Receita com nome, endereço ou telefone parecidos"], ambiguo: ["Escolher CNPJ", "Mais de uma empresa parecida na base; escolha abaixo"],
  nao_confere: ["Não confere", "O CNPJ achado não bate com a Receita"], erro: ["Tentar de novo", "A consulta à Receita falhou"], sem_base: ["Sem base da cidade", "A base da Receita desta cidade ainda não está no site"] };
const CNPJ_TAG = l => !l.cnpj ? (l.cnpj_busca && BUSCA[l.cnpj_busca.status] ? `<span class="tag ${l.cnpj_busca.status === "ambiguo" ? "warn" : ""}" title="${esc(BUSCA[l.cnpj_busca.status][1] + (l.cnpj_busca.why ? ": " + l.cnpj_busca.why : ""))}">${BUSCA[l.cnpj_busca.status][0]}</span>` : `<span class="tag">Sem CNPJ</span>`)
  : l.match ? (l.match.ok ? `<span class="tag ok" title="Cidade, bairro ou nome conferem com a Receita">CNPJ conferido</span>` : `<span class="tag warn" title="${esc(l.match.why.join(", "))}">Não confere</span>`)
  : `<span class="tag">CNPJ a conferir</span>`;

export function renderCaptar(el, ctx) {
  const n = niche();
  if (n.pf) {
    el.innerHTML = `<div class="page-head"><div><h1>Captar leads</h1><p>Este nicho é de pessoas físicas.</p></div></div><div class="notice">Captação automática só vale para empresas (CNPJ). Pessoas físicas entram apenas pelos seus formulários e campanhas, com consentimento.</div>`;
    return;
  }
  const pool = loadPool(n.id);
  const all = Object.values(pool.leads);
  const prefs = readLeadPrefs()[n.id] || {};
  const city = prefs.city || (n.route ? n.route.city : "Rio de Janeiro"), uf = prefs.uf || (n.route ? n.route.uf : "RJ");
  const cats = prefs.cats || DEFAULT_CATS;
  const areasSeen = [...new Set(all.map(l => l.bairro))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const list = all.filter(l => (!filt.area || l.bairro === filt.area) && (!filt.status || l.status === filt.status) && (!filt.cat || l.cat === filt.cat) &&
    (!filt.onlyPhone || l.phone || l.whatsapp) && (!filt.q || norm(l.name + " " + l.address).includes(norm(filt.q))))
    .sort((a, b) => (b.phone || b.whatsapp ? 1 : 0) - (a.phone || a.whatsapp ? 1 : 0) || a.name.localeCompare(b.name, "pt-BR"));
  const cnt = s => all.filter(l => (!filt.area || l.bairro === filt.area) && l.status === s).length;
  const routeChips = n.route ? n.route.areas.filter(a => a.id !== "captadas").map(a => `<button class="btn sm" data-areas="${esc(a.bairros.join("|"))}">${esc(a.name)}</button>`).join("") +
    `<button class="btn sm" data-areas="${esc(n.route.areas.filter(a => a.id !== "captadas").flatMap(a => a.bairros).join("|"))}">Zona Sul inteira</button>` : "";
  const shown = list.slice(0, 200);
  el.innerHTML = `
    <div class="page-head"><div><h1>Captar leads</h1><p>Digite a área, aperte <b>Captar leads</b> e o M14 traz os estabelecimentos do mapa. Depois confira o CNPJ e os sócios na Receita e mande para o funil.</p></div>
      <div class="row"><button class="btn" id="cpCsv">${ic("download")}Exportar lista</button><button class="btn" data-go="prospeccao">${ic("target")}Lista completa da Receita</button></div></div>
    <div class="grid g2">
      <section class="panel" id="cpForm"><div class="panel-h"><h3>Onde captar</h3></div><div class="panel-b stack">
        <div class="field"><label class="f" for="cpArea">Bairros ou áreas, separados por vírgula</label>
          <input class="input" id="cpArea" list="dlAreas" placeholder="Ex.: Ipanema, Leblon, Copacabana ou Campo Grande, Barra da Tijuca" value="${esc(prefs.lastAreas || "")}">
          <datalist id="dlAreas">${AREA_HINTS.map(a => `<option value="${esc(a)}">`).join("")}</datalist></div>
        ${routeChips ? `<div class="row" style="gap:6px">${routeChips}</div>` : ""}
        <div class="grid" style="grid-template-columns:minmax(0,1fr) 80px;gap:8px"><div class="field"><label class="f" for="cpCity">Cidade</label><input class="input" id="cpCity" value="${esc(city)}"></div>
          <div class="field"><label class="f" for="cpUf">UF</label><input class="input" id="cpUf" maxlength="2" value="${esc(uf)}" style="text-transform:uppercase"></div></div>
        <div><label class="f">Tipos de estabelecimento</label><div class="row" style="gap:6px">${LEAD_CATS.map(c => `<label class="pill-check"><input type="checkbox" class="cpCat" value="${c.id}" ${cats.includes(c.id) ? "checked" : ""}>${esc(c.label)}</label>`).join("")}</div></div>
        <div class="row"><button class="btn pri" id="cpGo">${ic("search")}Captar leads</button><span class="small muted" id="cpMsg" role="status"></span></div>
        <div class="hint">Fonte: OpenStreetMap (dados abertos, licença ODbL). Traz nome, endereço e, quando o próprio local publicou, telefone, site e Instagram. O mapa não tem todos os estabelecimentos; complete com a lista da Receita.</div>
      </div></section>
      <section class="panel"><div class="panel-h"><h3>Captações feitas</h3><span class="meta">${pool.runs.length}</span></div><div class="panel-b flush">
        ${pool.runs.length ? pool.runs.slice(0, 8).map(r => `<div class="li"><div class="grow" style="min-width:0"><div class="t">${esc(r.areas.join(", "))}</div>
          <div class="s"><span>${esc(fmtDate(r.at))}</span><span>${r.found} no mapa</span><span>${r.fresh} novos</span>${r.inCrm ? `<span>${r.inCrm} já no CRM</span>` : ""}${r.errors.length ? `<span style="color:var(--bad)" title="${esc(r.errors.join("; "))}">${r.errors.length} com erro</span>` : ""}</div></div>
          <button class="btn sm" data-again="${esc(r.id)}">Captar de novo</button></div>`).join("") : `<div class="empty">Nenhuma captação ainda. Comece pela área da sua rota.</div>`}
      </div></section>
    </div>
    <section class="panel" style="margin-top:16px"><div class="panel-h"><h3>Leads captados</h3><span class="meta">${list.length}</span></div>
      <div class="panel-b stack">
        ${autoPanelHtml(n, all, prefs)}
        <div class="toolbar" style="margin:0">
          <div class="seg">${[["novo", "Novos", cnt("novo")], ["importado", "No funil", cnt("importado")], ["descartado", "Descartados", cnt("descartado")], ["", "Todos", null]].map(([k, l, c]) => `<button data-st="${k}" class="${filt.status === k ? "on" : ""}">${l}${c !== null ? ` <span class="faint">${c}</span>` : ""}</button>`).join("")}</div>
          <select class="input" id="cpFArea" aria-label="Área"><option value="">Todas as áreas</option>${areasSeen.map(a => `<option ${filt.area === a ? "selected" : ""}>${esc(a)}</option>`).join("")}</select>
          <select class="input" id="cpFCat" aria-label="Tipo"><option value="">Todos os tipos</option>${LEAD_CATS.map(c => `<option value="${c.id}" ${filt.cat === c.id ? "selected" : ""}>${esc(c.label)}</option>`).join("")}</select>
          <label class="search" style="width:220px">${ic("search")}<input id="cpQ" placeholder="Nome ou rua" value="${esc(filt.q)}"></label>
          <label class="check"><input type="checkbox" id="cpPhone" ${filt.onlyPhone ? "checked" : ""}> Só com telefone</label>
        </div>
        ${filt.status === "novo" && list.length ? `<div class="row" style="gap:6px"><label class="check"><input type="checkbox" id="cpAll"> Marcar todos da lista</label>
          <button class="btn pri sm" id="cpImport">${ic("plus")}Mandar marcados para o funil</button>
          <button class="btn sm" id="cpFind" title="Procura o CNPJ dos marcados e confere cada um na Receita">${ic("search")}Buscar CNPJ dos marcados</button>
          <button class="btn sm" id="cpAI" title="${agent.hasKey() ? "A IA busca na web e cada CNPJ sugerido é conferido na Receita" : "Precisa da chave de IA em Configurações"}" ${agent.hasKey() ? "" : "disabled"}>${ic("assist")}Sugerir CNPJ com IA</button>
          <button class="btn sm ghost" id="cpDiscard">${ic("trash")}Descartar marcados</button></div>` : ""}
        <div class="small muted" id="cpBulkMsg" role="status"></div>
      </div>
      <div class="panel-b flush" id="cpList">${shown.length ? shown.map(l => leadRow(l)).join("") : `<div class="empty">${all.length ? "Nada com esses filtros." : "Os estabelecimentos captados aparecem aqui."}</div>`}
        ${list.length > shown.length ? `<div class="hint" style="padding:10px 16px">Mostrando 200 de ${list.length}. Filtre por área ou tipo para ver o resto.</div>` : ""}</div>
    </section>
    <section class="panel" style="margin-top:16px"><div class="panel-h"><h3>Dados de sócios e LGPD</h3></div><div class="panel-b prose small">
      <ul style="margin:0;padding-left:18px"><li>Nome e qualificação dos sócios vêm do quadro societário público da Receita (pessoa jurídica). O CPF não é guardado.</li>
      <li>Telefone e e-mail são só os públicos do estabelecimento (mapa) ou os declarados pela empresa à Receita. O M14 nunca deduz celular pessoal de sócio.</li>
      <li>Use para contato comercial B2B (legítimo interesse) e ofereça sempre a opção de não receber mais contatos. Se pedirem, use <b>Apagar dados de sócios</b> na ficha ou descarte o lead.</li></ul></div></section>`;

  const persistForm = () => {
    const p = { lastAreas: $("#cpArea", el).value, city: $("#cpCity", el).value.trim() || "Rio de Janeiro", uf: ($("#cpUf", el).value.trim() || "RJ").toUpperCase(), cats: $$(".cpCat:checked", el).map(i => i.value) };
    try { localStorage.setItem("m14_lead_prefs", JSON.stringify(Object.assign(readLeadPrefs(), { [n.id]: p }))); } catch (e) { /* ignore */ }
    return p;
  };
  const go = async areas => {
    if (busy) return; const p = persistForm();
    if (!areas.length) { toast("Digite ao menos um bairro ou área."); $("#cpArea", el).focus(); return; }
    if (!p.cats.length) { toast("Marque ao menos um tipo de estabelecimento."); return; }
    busy = true; $("#cpGo", el).disabled = true;
    const msg = $("#cpMsg", el);
    try {
      const r = await captureAreas(n, areas, p.city, p.uf, p.cats, t => { msg.textContent = t; });
      filt = Object.assign(filt, { status: "novo", area: areas.length === 1 ? areas[0] : "" });
      toast(r.found ? `${r.found} estabelecimentos no mapa, ${r.fresh} novos.` + (autoOn(n) && r.fresh ? " Achando os CNPJs…" : "") : r.errors.length ? "Não foi possível captar: " + r.errors[0] : "Nenhum estabelecimento desses tipos no mapa dessa área.");
    } finally { busy = false; renderCaptar(el, ctx); }
    if (autoOn(n)) startAuto(n, el, ctx, false);
  };
  $("#cpGo", el).onclick = () => go($("#cpArea", el).value.split(",").map(s => s.trim()).filter(Boolean));
  $("#cpArea", el).addEventListener("keydown", e => { if (e.key === "Enter") $("#cpGo", el).click(); });
  $$("[data-areas]", el).forEach(b => b.onclick = () => { $("#cpArea", el).value = b.dataset.areas.split("|").join(", "); persistForm(); });
  $$("[data-again]", el).forEach(b => b.onclick = () => { const r = pool.runs.find(x => x.id === b.dataset.again); if (r) { $("#cpArea", el).value = r.areas.join(", "); go(r.areas); } });
  $$("[data-go]", el).forEach(b => b.onclick = () => ctx.switchView(b.dataset.go));
  $$("[data-st]", el).forEach(b => b.onclick = () => { filt.status = b.dataset.st; renderCaptar(el, ctx); });
  $("#cpFArea", el).onchange = e => { filt.area = e.target.value; renderCaptar(el, ctx); };
  $("#cpFCat", el).onchange = e => { filt.cat = e.target.value; renderCaptar(el, ctx); };
  $("#cpPhone", el).onchange = e => { filt.onlyPhone = e.target.checked; renderCaptar(el, ctx); };
  $("#cpQ", el).oninput = e => { filt.q = e.target.value; clearTimeout(renderCaptar.t); renderCaptar.t = setTimeout(() => { renderCaptar(el, ctx); const i = $("#cpQ", el); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250); };
  $("#cpCsv", el).onclick = () => exportPool(n, list);
  const marked = () => $$("[data-pick]:checked", el).map(c => c.dataset.pick);
  const all2 = $("#cpAll", el); if (all2) all2.onchange = () => $$("[data-pick]", el).forEach(c => { c.checked = all2.checked; });
  const imp = $("#cpImport", el); if (imp) imp.onclick = () => {
    const ks = marked(); if (!ks.length) return toast("Marque os leads que vão para o funil.");
    const r = importLeads(n, ks); toast(`${r.added} no funil em "${niche().stages[0].name}"${r.skipped ? `, ${r.skipped} já estavam no CRM` : ""}.`); renderCaptar(el, ctx);
  };
  const fnd = $("#cpFind", el); if (fnd) fnd.onclick = () => {
    const ks = marked(); if (!ks.length) return toast("Marque os leads que quer buscar.");
    startAuto(n, el, ctx, true, ks);
  };
  const ai = $("#cpAI", el); if (ai) ai.onclick = async () => {
    const ks = marked().filter(k => !(loadPool(n.id).leads[k] || {}).cnpj); if (!ks.length) return toast("Marque leads sem CNPJ (até 8 por vez).");
    const bm = $("#cpBulkMsg", el); ai.disabled = true;
    try { const r = await suggestCnpjsAI(n, ks, t => { bm.textContent = t; }); toast(`IA: ${r.accepted} CNPJ conferidos na Receita, ${r.rejected} descartados por não conferir, ${Math.max(0, r.asked - r.tried)} sem resposta.`); }
    catch (e) { toast("IA indisponível: " + e.message); }
    renderCaptar(el, ctx);
  };
  const dis = $("#cpDiscard", el); if (dis) dis.onclick = () => { const ks = marked(); if (!ks.length) return toast("Marque o que quer descartar."); setStatus(n, ks, "descartado"); toast(ks.length + " descartados. Não voltam nas próximas captações."); renderCaptar(el, ctx); };
  bindAuto(el, n, ctx);
  bindRows(el, n, ctx);
}

// ---------------------------------------------------------------- CNPJ automático (base da Receita + conferência)
const autoPrefKey = n => "m14_cnpj_auto_" + n.id;
function autoPrefs(n) { try { return Object.assign({ on: false, ai: false }, JSON.parse(localStorage.getItem(autoPrefKey(n)) || "{}")); } catch (e) { return { on: false, ai: false }; } }
function setAutoPrefs(n, p) { try { localStorage.setItem(autoPrefKey(n), JSON.stringify(Object.assign(autoPrefs(n), p))); } catch (e) { /* ignore */ } }
const autoOn = n => autoPrefs(n).on;
const isConf = l => !!(l.cnpj && l.match && l.match.ok);
/** Leads novos ainda sem CNPJ conferido (empates ficam para você escolher). */
export function pendingAutoKeys(n) {
  return Object.values(loadPool(n.id).leads).filter(l => l.status === "novo" && !isConf(l) && !(l.cnpj_busca && l.cnpj_busca.status === "ambiguo" && !l.cnpj)).map(l => l.key);
}
function autoPanelHtml(n, all, prefs) {
  const novos = all.filter(l => l.status === "novo");
  const conf = novos.filter(isConf).length;
  const amb = novos.filter(l => !l.cnpj && l.cnpj_busca && l.cnpj_busca.status === "ambiguo").length;
  const nf = novos.filter(l => !isConf(l) && l.cnpj_busca && /nao_encontrado|nao_confere|sem_base/.test(l.cnpj_busca.status)).length;
  const todo = novos.length - conf - amb - nf;
  const ap = autoPrefs(n); const last = autoJob.last;
  return `<div class="cnpj-auto" id="cpAutoBox">
    <div class="row" style="gap:10px;flex-wrap:wrap;align-items:center">
      <b>CNPJ automático</b>
      <span class="tag ok">${conf} conferidos</span><span class="tag">${todo} a procurar</span>${amb ? `<span class="tag warn">${amb} para escolher</span>` : ""}${nf ? `<span class="tag">${nf} não encontrados</span>` : ""}
      <span class="grow"></span>
      <button class="btn pri sm" id="cpAutoAll" ${autoJob.running ? "disabled" : ""}>${ic("check")}Achar e conferir todos</button>
    </div>
    <div class="row small" style="gap:14px;flex-wrap:wrap">
      <label class="check"><input type="checkbox" id="cpAutoOn" ${ap.on ? "checked" : ""}> Achar sozinho depois de captar</label>
      ${agent.hasKey() ? `<label class="check"><input type="checkbox" id="cpAutoAI" ${ap.ai ? "checked" : ""}> Usar a IA nos que a base não achar</label>` : ""}
    </div>
    <div id="cpAutoProg" role="status" aria-live="polite">${autoProgHtml()}</div>
    ${last && !autoJob.running ? `<div class="small muted" id="cpAutoLast">Última rodada (${esc(fmtDate(last.at))}): ${last.found} conferidos na Receita${last.ai ? ` (${last.ai} pela IA)` : ""}, ${last.amb} para escolher, ${last.notFound} não encontrados${last.errors ? `, ${last.errors} com erro de consulta` : ""}${last.cancelled ? ", interrompida" : ""}.${last.noBase && last.noBase.length ? ` A base da Receita ainda não tem ${esc(last.noBase.join(", "))}.` : ""}</div>` : ""}
    <div class="hint">Marque os leads e use <b>Buscar CNPJ dos marcados</b>, ou <b>Achar e conferir todos</b>. Como acha: pela base oficial da Receita (dados abertos, quando disponível no site) e, ${agent.hasKey() ? "com a sua chave de IA, pela busca na web" : "se você colocar a chave de IA em Configurações, pela busca na web"}. Todo CNPJ achado é conferido na Receita e só fica o que bate (cidade, bairro ou nome e situação ativa). O que não bater fica como está.</div>
  </div>`;
}
function autoProgHtml() {
  if (!autoJob.running) return "";
  const pct = autoJob.total ? Math.round(autoJob.done / autoJob.total * 100) : 0;
  return `<div class="progress"><span style="width:${pct}%"></span></div>
    <div class="row small" style="gap:10px"><span class="grow">${esc(autoJob.text || "")} · ${autoJob.done} de ${autoJob.total} · ${autoJob.found} conferidos</span><button class="btn sm ghost" id="cpAutoStop">Parar</button></div>`;
}
function paintAuto() {
  const box = document.getElementById("cpAutoProg"); if (!box) return;
  box.innerHTML = autoProgHtml();
  const stop = document.getElementById("cpAutoStop"); if (stop) stop.onclick = () => { autoJob.cancel = true; stop.disabled = true; stop.textContent = "Parando…"; };
  const all = document.getElementById("cpAutoAll"); if (all) all.disabled = autoJob.running;
}
async function startAuto(n, el, ctx, manual, only) {
  if (autoJob.running) return toast("Já tem uma busca em andamento.");
  const keys = only ? only.filter(k => { const l = loadPool(n.id).leads[k]; return l && !isConf(l); }) : pendingAutoKeys(n);
  if (!keys.length) { if (manual) toast(only ? "Os marcados já têm CNPJ conferido." : "Todos os leads novos já têm CNPJ conferido ou estão esperando sua escolha."); return; }
  const base = await baseIndex();
  if (!base && !agent.hasKey() && manual) toast("Sem a base da Receita e sem chave de IA, só dá para conferir quem já tem CNPJ. Para buscar pelo nome, coloque sua chave de IA em Configurações.");
  const r = await autoFindLeads(n, keys, { loadPool, savePool, verifyLeadCnpj, suggestAI: suggestCnpjsAI }, {
    useAI: agent.hasKey() && (!!only || autoPrefs(n).ai),
    onStep: () => paintAuto()
  });
  if (document.getElementById("cpForm")) renderCaptar(el, ctx);
  if (r) toast(`CNPJ: ${r.found} conferidos na Receita, ${r.amb} para você escolher, ${r.notFound} não encontrados.`);
}
function bindAuto(el, n, ctx) {
  const b = $("#cpAutoAll", el); if (b) b.onclick = () => startAuto(n, el, ctx, true);
  const on = $("#cpAutoOn", el); if (on) on.onchange = () => setAutoPrefs(n, { on: on.checked });
  const ai = $("#cpAutoAI", el); if (ai) ai.onchange = () => setAutoPrefs(n, { ai: ai.checked });
  paintAuto();
}

function leadRow(l) {
  const rc = l.receita;
  const contact = [l.phone ? `<span>${ic("phone")} ${esc(l.phone)}</span>` : "", l.whatsapp && l.whatsapp !== l.phone ? `<span>${ic("chat")} ${esc(l.whatsapp)}</span>` : "",
    l.instagram ? `<span>${esc(l.instagram)}</span>` : "", l.website ? `<span>${ic("globe")} site</span>` : ""].filter(Boolean).join("");
  return `<div class="li lead-row" data-key="${esc(l.key)}" style="align-items:flex-start">
    ${l.status === "novo" ? `<input type="checkbox" data-pick="${esc(l.key)}" aria-label="Marcar ${esc(l.name)}" style="margin-top:4px">` : ""}
    <div class="grow" style="min-width:0">
      <div class="row" style="gap:8px"><b class="t">${esc(l.name)}</b><span class="tag">${esc((LEAD_CATS.find(c => c.id === l.cat) || {}).label || "")}</span>${CNPJ_TAG(l)}
        ${l.brand ? `<span class="tag" title="Pode ter compra centralizada">Rede: ${esc(l.brand)}</span>` : ""}${l.status === "importado" ? `<span class="tag ok">No funil</span>` : ""}${l.status === "descartado" ? `<span class="tag bad">Descartado</span>` : ""}</div>
      <div class="s"><span>${esc([l.address, l.bairro].filter(Boolean).join(", ") || l.bairro)}</span>${contact}</div>
      ${l.cnpj ? `<div class="s"><span class="num">${esc(fmtCnpj(l.cnpj))}</span>${rc ? `<span>${esc(rc.razao_social)}</span><span>${esc(rc.situacao)}</span>${rc.telefone ? `<span>Tel. Receita ${esc(rc.telefone)}</span>` : ""}` : ""}${l.cnpj_src === "ia" ? `<span>sugerido pela IA</span>` : l.cnpj_src === "base" ? `<span>achado na base da Receita</span>` : ""}</div>` : ""}
      ${!l.cnpj && l.status === "novo" && l.cnpj_busca && l.cnpj_busca.status === "ambiguo" ? `<div class="cand-list">${(l.cnpj_busca.cands || []).map(c => `<div class="cand"><span class="num">${esc(fmtCnpj(c.cnpj))}</span><span>${esc(c.nome || "sem nome fantasia")}</span><span class="faint">${esc([c.endereco, c.bairro].filter(Boolean).join(" · "))}</span><button class="btn sm" data-usecand="${esc(l.key)}" data-cnpj="${esc(c.cnpj)}">Usar e conferir</button></div>`).join("")}</div>` : ""}
      ${l.match && !l.match.ok ? `<div class="s" style="color:var(--warn)">Não confere: ${esc(l.match.why.join(", "))}. Confira antes de usar.</div>` : ""}
      ${rc && rc.socios && rc.socios.length ? `<div class="s"><span>Sócios (Receita): ${esc(rc.socios.map(s => s.nome + (s.qualificacao ? " · " + s.qualificacao : "")).join("; "))}</span></div>` : rc ? `<div class="s"><span>Quadro societário não informado na Receita</span></div>` : ""}
      ${l.status === "novo" ? `<div class="row" style="gap:6px;margin-top:6px;flex-wrap:wrap">
        <input class="input" data-cnpjin="${esc(l.key)}" placeholder="Colar CNPJ" value="${l.cnpj ? esc(fmtCnpj(l.cnpj)) : ""}" style="max-width:190px;height:30px">
        <button class="btn sm" data-chk="${esc(l.key)}">Conferir na Receita</button>
        <button class="btn sm ghost" data-find="${esc(l.key)}" title="Abre a busca do CNPJ no Google">${ic("external")}Achar CNPJ</button>
        <button class="btn sm ghost" data-map="${esc(l.key)}">${ic("pin")}Mapa</button>
        <button class="btn sm ghost" data-one="${esc(l.key)}">${ic("plus")}Funil</button>
        <button class="btn sm ghost" data-dis="${esc(l.key)}" title="Descartar">${ic("x")}</button></div>` : l.status === "descartado" ? `<div style="margin-top:6px"><button class="btn sm" data-undis="${esc(l.key)}">Recuperar</button></div>`
        : l.account_id ? `<div style="margin-top:6px"><button class="btn sm" data-openacc="${esc(l.account_id)}">Abrir ficha</button></div>` : ""}
    </div></div>`;
}
function setStatus(n, keys, st) { const p = loadPool(n.id); keys.forEach(k => { if (p.leads[k]) p.leads[k].status = st; }); savePool(n.id, p); }
function bindRows(el, n, ctx) {
  const re = () => renderCaptar(el, ctx);
  $$("[data-chk]", el).forEach(b => b.onclick = async () => {
    const k = b.dataset.chk; const v = $(`[data-cnpjin="${CSS.escape(k)}"]`, el).value;
    b.disabled = true; b.textContent = "Consultando…";
    const r = await verifyLeadCnpj(n, k, v, "manual");
    if (!r.ok) toast(r.error); else toast(r.match.ok ? "Confere com a Receita." : "Atenção: " + r.match.why.join(", "));
    re();
  });
  $$("[data-usecand]", el).forEach(b => b.onclick = async () => {
    b.disabled = true; b.textContent = "Conferindo…";
    const r = await verifyLeadCnpj(n, b.dataset.usecand, b.dataset.cnpj, "base");
    const p = loadPool(n.id); const l = p.leads[b.dataset.usecand];
    if (l) { l.cnpj_busca = Object.assign({}, l.cnpj_busca, r.ok ? { status: "conferido", fonte: "escolha" } : {}); savePool(n.id, p); }
    toast(r.ok ? "Confere com a Receita." : r.error); re();
  });
  $$("[data-find]", el).forEach(b => b.onclick = () => { const l = loadPool(n.id).leads[b.dataset.find]; openExternal("https://www.google.com/search?q=" + encodeURIComponent(`"${l.name}" ${l.bairro} ${l.city} CNPJ`)); });
  $$("[data-map]", el).forEach(b => b.onclick = () => { const l = loadPool(n.id).leads[b.dataset.map]; openExternal(l.lat ? `https://www.google.com/maps/search/?api=1&query=${l.lat},${l.lon}` : "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent([l.name, l.address, l.bairro, l.city].join(", "))); });
  $$("[data-one]", el).forEach(b => b.onclick = () => { const r = importLeads(n, [b.dataset.one]); toast(r.added ? "No funil." : "Já estava no CRM."); re(); });
  $$("[data-dis]", el).forEach(b => b.onclick = () => { setStatus(n, [b.dataset.dis], "descartado"); re(); });
  $$("[data-undis]", el).forEach(b => b.onclick = () => { setStatus(n, [b.dataset.undis], "novo"); re(); });
  $$("[data-openacc]", el).forEach(b => b.onclick = () => ctx.openAccount(b.dataset.openacc));
}
function exportPool(n, list) {
  const cols = ["nome", "tipo", "bairro", "endereco", "cidade", "uf", "telefone", "whatsapp", "instagram", "site", "cnpj", "cnpj_conferido", "razao_social", "situacao", "socios", "status", "fonte"];
  const rows = [cols.join(";")].concat(list.map(l => [l.name, (LEAD_CATS.find(c => c.id === l.cat) || {}).label, l.bairro, l.address, l.city, l.uf, l.phone, l.whatsapp, l.instagram, l.website,
    l.cnpj ? fmtCnpj(l.cnpj) : "", l.match ? (l.match.ok ? "sim" : "não confere") : "", l.receita ? l.receita.razao_social : "", l.receita ? l.receita.situacao : "",
    l.receita ? (l.receita.socios || []).map(s => s.nome + " (" + s.qualificacao + ")").join(" | ") : "", l.status, "OpenStreetMap (ODbL)" + (l.receita ? " + Receita/BrasilAPI" : "")].map(v => csvCell(v, ";")).join(";")));
  download("leads-" + n.id + "-" + todayIso() + ".csv", "﻿" + rows.join("\r\n"), "text/csv;charset=utf-8");
}

// ---------------------------------------------------------------- ficha: quadro societário (usado em app.js)
export function partnersHtml(a) {
  const c = a.custom || {}; if (!c.socios) return "";
  return `<div class="form-sec">Quadro societário (público)</div><div class="notice small" id="socBox"><div><b>${esc(c.socios)}</b></div>
    <div class="hint" style="margin-top:4px">${esc(c.socios_fonte || "Receita Federal")}. Dado público de pessoa jurídica, sem CPF. Use só para contato comercial e apague se a pessoa pedir.</div>
    <div class="row" style="margin-top:8px;gap:6px"><button class="btn sm" type="button" data-socuse>Usar 1º sócio como contato</button><button class="btn sm ghost" type="button" data-socdel>Apagar dados de sócios</button></div></div>`;
}
export function bindPartners(m, a, after) {
  const use = m.querySelector("[data-socuse]"); const del = m.querySelector("[data-socdel]");
  if (use) use.onclick = () => {
    const first = String((a.custom || {}).socios || "").split(";")[0].trim(); const mm = /^(.*?)\s*\((.*)\)$/.exec(first);
    const i = m.querySelector("#a_contact_name"), r = m.querySelector("#a_contact_role");
    if (i) i.value = mm ? mm[1] : first; if (r && mm && !r.value) r.value = /admin/i.test(mm[2]) ? "Sócio(a)-administrador(a)" : mm[2];
    toast("Contato preenchido. Salve a ficha.");
  };
  if (del) del.onclick = async () => {
    if (!(await confirmBox("Apagar nome e qualificação dos sócios desta ficha?", "Apagar", true))) return;
    const custom = Object.assign({}, a.custom); delete custom.socios; delete custom.socios_fonte;
    upsertAccount({ id: a.id, custom }); a.custom = custom; const b = m.querySelector("#socBox"); if (b) b.innerHTML = '<div class="hint">Dados de sócios apagados.</div>'; toast("Dados de sócios apagados."); after && after();
  };
}
