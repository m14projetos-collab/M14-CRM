// M14 CRM — Campanhas de captação: página de captura com consentimento, links rastreáveis (UTM),
// importação de leads de formulários (Meta Lead Ads, Google Forms) e resultado por campanha (CPL, CAC, conversão).
// Os leads caem direto na 1ª fase do Kanban do nicho, com a cadência criada.
import { state, niche, nicheAccounts, accountValue, nicheCampaigns, campaignById, campaignLeads, upsertCampaign, deleteCampaign, sync, todayIso } from "./store.js";
import { esc, $, $$, money, moneyShort, fmtDate, toast, openModal, confirmBox, openExternal, safeUrl, ic } from "./ui.js";
import { importRows } from "./prospect.js";
import { bindM14, m14Button } from "./agent-m14.js";
import { canView } from "./permissoes.js";

export const CHANNELS = ["Instagram / Meta Ads", "Google Ads", "Instagram orgânico", "WhatsApp (status e grupos próprios)", "Indicação", "Panfleto / QR code", "Evento", "Site / blog", "Outro"];
const UTM = {
  "Instagram / Meta Ads": ["meta", "paid_social"], "Google Ads": ["google", "cpc"], "Instagram orgânico": ["instagram", "social"],
  "WhatsApp (status e grupos próprios)": ["whatsapp", "social"], "Indicação": ["indicacao", "referral"], "Panfleto / QR code": ["qrcode", "offline"],
  "Evento": ["evento", "offline"], "Site / blog": ["site", "referral"], "Outro": ["outro", "other"]
};
/** Padrões da página por nicho (o usuário edita tudo). */
const PAGE_DEFAULTS = {
  escola: { title: "Agende uma visita à escola", sub: "Conheça a proposta pedagógica, a estrutura e converse com a coordenação.", bullets: "Turmas reduzidas\nAcompanhamento próximo das famílias\nVagas limitadas por série", cta: "Quero agendar a visita", extraLabel: "Série de interesse", extraKey: "serie" },
  reparos: { title: "Reparos em casa com hora marcada", sub: "Elétrica, hidráulica, montagem e pequenos reparos. Envie o pedido e receba o orçamento.", bullets: "Técnico com hora marcada\nOrçamento antes do serviço\nGarantia do serviço", cta: "Pedir orçamento", extraLabel: "O que você precisa?", extraKey: "servico" }
};
function pageDefaults(n) {
  return PAGE_DEFAULTS[n.id] || { title: n.offer ? n.offer.charAt(0).toUpperCase() + n.offer.slice(1) : "Fale com a gente", sub: "Deixe seu contato e retornamos ainda hoje.", bullets: "", cta: "Quero ser contatado", extraLabel: "Mensagem", extraKey: "interesse" };
}

export function b64url(str) { return btoa(unescape(encodeURIComponent(str))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
/** Monta o link público da página de captura. A configuração viaja no próprio link (#), sem servidor. */
export function captureUrl(c, utm) {
  const p = c.page || {};
  const sb = sync.configured() ? sync.cfg() : null;
  const cfg = { v: 1, id: c.id, t: c.token, n: c.niche, org: p.org || state.profile.company || "", title: p.title, sub: p.sub, bullets: p.bullets, cta: p.cta,
    extra: p.extraLabel ? { label: p.extraLabel, key: p.extraKey || "interesse" } : null, wa: p.wa || "", priv: p.privacy || "", color: p.color || (state.brand && state.brand.color) || niche().color || "" };
  if (sb && sb.url && sb.key) cfg.sb = { u: sb.url, k: sb.key };
  const base = location.href.replace(/[#?].*$/, "").replace(/[^/]*$/, "") + "captura.html";
  const q = utm ? "?utm_source=" + encodeURIComponent(utm[0]) + "&utm_medium=" + encodeURIComponent(utm[1]) + "&utm_campaign=" + encodeURIComponent(slug(c.name)) : "";
  return base + q + "#" + b64url(JSON.stringify(cfg));
}
function slug(s) { return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40); }

export function campaignStats(c) {
  const leads = campaignLeads(c.id);
  const won = leads.filter(a => a.stage === 6);
  const active = leads.filter(a => a.stage >= 2 && a.stage <= 5);
  const budget = Number(c.budget) || 0;
  const revenue = won.reduce((s, a) => s + accountValue(a), 0);
  return { leads: leads.length, active: active.length, won: won.length, conv: leads.length ? won.length / leads.length : 0,
    cpl: leads.length && budget ? budget / leads.length : null, cac: won.length && budget ? budget / won.length : null, revenue, roas: budget && revenue ? revenue / budget : null };
}

export function renderCampanhas(el, ctx) {
  const n = niche();
  const list = nicheCampaigns().slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const accs = nicheAccounts();
  const month = todayIso().slice(0, 7);
  const fromCamp = accs.filter(a => a.custom && a.custom._campaign);
  const monthLeads = fromCamp.filter(a => String(a.created_at || "").slice(0, 7) === month).length;
  const totBudget = list.reduce((s, c) => s + (Number(c.budget) || 0), 0);
  const totWon = fromCamp.filter(a => a.stage === 6).length;
  const bySource = {};
  accs.forEach(a => { const k = (a.source || "Sem origem").replace(/^Importação CSV .*/, "Importação CSV"); bySource[k] = bySource[k] || { n: 0, won: 0 }; bySource[k].n++; if (a.stage === 6) bySource[k].won++; });
  const sources = Object.entries(bySource).sort((a, b) => b[1].n - a[1].n).slice(0, 8);
  const online = sync.configured() && sync.user && sync.v2 !== false;
  el.innerHTML = `
    <div class="page-head"><div><h1>Campanhas</h1><p>Capte ${esc(n.entity.plural.toLowerCase())} com página própria, links rastreáveis e formulários de anúncios. Cada lead entra em "${esc(n.stages[0].name)}" com a cadência criada.</p></div>
      <div class="row">${m14Button()}${online ? `<button class="btn" id="cpSync">${ic("swap")}Buscar novos leads</button>` : ""}<button class="btn pri" id="cpNew">${ic("plus")}Nova campanha</button></div></div>
    ${online ? "" : `<div class="notice info" style="margin-bottom:16px"><b>Modo local.</b> A página de captura funciona e os leads entram no Kanban quando ela é preenchida neste mesmo navegador (bom para testar e para eventos com tablet). Para receber leads de qualquer celular, conecte o banco em Configurações (SQL completo em supabase/m14_plataforma_completo.sql).</div>`}
    <div class="metrics">
      <div class="metric"><div class="l">Campanhas ativas</div><div class="v">${list.filter(c => c.status === "ativa").length}</div><div class="s">${list.length} no total</div></div>
      <div class="metric"><div class="l">Leads de campanhas no mês</div><div class="v">${monthLeads}</div><div class="s">${fromCamp.length} desde o início</div></div>
      <div class="metric"><div class="l">Convertidos</div><div class="v">${totWon}</div><div class="s">${fromCamp.length ? Math.round(totWon / fromCamp.length * 100) + "% dos leads" : "Sem leads ainda"}</div></div>
      <div class="metric"><div class="l">Investimento informado</div><div class="v">${moneyShort(totBudget)}</div><div class="s">${totBudget && fromCamp.length ? "CPL médio " + money(totBudget / fromCamp.length) : "Informe o investimento na campanha"}</div></div>
    </div>
    <div class="split" style="margin-top:16px">
      <section class="panel"><div class="panel-h"><h3>Campanhas de ${esc(n.name)}</h3></div><div class="panel-b flush">
        ${list.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Campanha</th><th class="r">Leads</th><th class="r">Em andamento</th><th class="r">Ganhos</th><th class="r">CPL</th><th class="r">CAC</th><th></th></tr></thead><tbody>
          ${list.map(c => { const s = campaignStats(c); return `<tr><td class="name" data-ced="${c.id}"><b>${esc(c.name)}</b><div class="sub">${esc(c.channel)}${c.start_date ? ", desde " + esc(fmtDate(c.start_date)) : ""}${c.status !== "ativa" ? ", pausada" : ""}</div></td>
            <td class="r num">${s.leads}</td><td class="r num">${s.active}</td><td class="r num">${s.won}${s.leads ? ` <span class="faint">${Math.round(s.conv * 100)}%</span>` : ""}</td>
            <td class="r num">${s.cpl == null ? '<span class="faint">-</span>' : money(s.cpl)}</td><td class="r num">${s.cac == null ? '<span class="faint">-</span>' : money(s.cac)}</td>
            <td class="r nowrap"><button class="btn sm" data-clinks="${c.id}">${ic("external")}Links</button><button class="btn sm" data-cimp="${c.id}">${ic("upload")}Importar</button></td></tr>`; }).join("")}</tbody></table></div>`
          : `<div class="empty">Nenhuma campanha ainda. Crie a primeira: o sistema gera a página de captura e os links para Instagram, anúncios, QR code e WhatsApp.</div>`}</div></section>
      <div class="stack">
        <section class="panel"><div class="panel-h"><h3>Origem dos cadastros</h3></div><div class="panel-b flush">
          ${sources.length ? sources.map(([k, v]) => `<div class="li"><div class="grow" style="min-width:0"><div class="t">${esc(k)}</div><div class="s">${v.won} ${v.won === 1 ? "ganho" : "ganhos"}</div></div><span class="num">${v.n}</span></div>`).join("") : '<div class="empty">Sem cadastros ainda.</div>'}</div></section>
        <section class="panel"><div class="panel-h"><h3>Boas práticas</h3></div><div class="panel-b prose small"><ul>
          <li>Responda o lead no mesmo dia: a cadência cria a tarefa na hora.</li>
          <li>Informe o investimento de cada campanha para ver CPL e CAC reais.</li>
          <li>Só envie promoções para quem aceitou na página (LGPD). Disparo em massa, só pela API oficial do WhatsApp e com opt-in.</li></ul></div></section>
      </div>
    </div>`;
  $("#cpNew", el).onclick = () => campaignModal(null, ctx);
  bindM14(el, n, {
    title: "Campanhas",
    analysis: "Compare os canais com dados e proponha um teste de baixo custo, com objetivo, público, mensagem, métrica e condição de pausa. Trate custo por lead como investimento informado dividido pelos leads. Se a amostra for insuficiente, diga o que medir antes de aumentar o orçamento.",
    message: "Escreva uma mensagem curta de divulgação da campanha com um convite claro para responder. Use apenas a oferta do nicho. Não invente preço, desconto, prazo ou disponibilidade.",
    metrics: () => ({
      leadsNoMês: monthLeads,
      canais: CHANNELS.flatMap(channel => {
        const campaigns = list.filter(c => c.channel === channel);
        if (!campaigns.length) return [];
        const totals = campaigns.reduce((sum, c) => {
          const s = campaignStats(c);
          return { leads: sum.leads + s.leads, ganhos: sum.ganhos + s.won, investimento: sum.investimento + (Number(c.budget) || 0) };
        }, { leads: 0, ganhos: 0, investimento: 0 });
        return [{ canal: channel, campanhas: campaigns.length, leads: totals.leads, ganhos: totals.ganhos,
          investimentoInformado: canView("financeiro") && totals.investimento ? totals.investimento : undefined }];
      })
    })
  });
  const sb = $("#cpSync", el);
  if (sb) sb.onclick = async () => { sb.disabled = true; try { const baixou = await sync.pull(); toast(baixou ? "Atualizado." : "Falha ao baixar: " + (sync.lastError || "entre no banco para tentar novamente.")); } catch (e) { toast("Erro: " + (e.message || e)); } ctx.render(); };
  $$("[data-ced]", el).forEach(t => t.onclick = () => campaignModal(t.dataset.ced, ctx));
  $$("[data-clinks]", el).forEach(b => b.onclick = () => linksModal(campaignById(b.dataset.clinks)));
  $$("[data-cimp]", el).forEach(b => b.onclick = () => importModal(campaignById(b.dataset.cimp), ctx));
}

function campaignModal(id, ctx) {
  const n = niche();
  const ex = id ? campaignById(id) : null;
  const d = pageDefaults(n);
  const c = ex || { name: "", channel: CHANNELS[0], status: "ativa", start_date: todayIso(), end_date: "", budget: "", page: {} };
  const p = Object.assign({}, d, { org: state.profile.company || "", wa: state.profile.phone || "", privacy: "" }, c.page || {});
  const inp = (idf, label, val, extra) => `<div class="field"><label class="f" for="${idf}">${label}</label><input class="input" id="${idf}" value="${esc(val ?? "")}" ${extra || ""}></div>`;
  const m = openModal({ title: ex ? "Editar campanha" : "Nova campanha", body: `<div class="stack">
    <div class="grid g2">${inp("cmName", "Nome da campanha", c.name, 'placeholder="Ex.: Matrículas 2027 - Instagram"')}
      <div class="field"><label class="f" for="cmCh">Canal principal</label><select class="input" id="cmCh">${CHANNELS.map(x => `<option ${c.channel === x ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></div></div>
    <div class="grid g3">${inp("cmStart", "Início", c.start_date, 'type="date"')}${inp("cmEnd", "Fim (opcional)", c.end_date, 'type="date"')}${inp("cmBudget", "Investimento (R$)", c.budget, 'type="number" min="0" step="0.01"')}</div>
    <label class="check"><input type="checkbox" id="cmActive" ${c.status === "ativa" ? "checked" : ""}> Campanha ativa (a página aceita cadastros)</label>
    <div class="form-sec">Página de captura</div>
    <div class="grid g2">${inp("cmOrg", "Nome do negócio na página", p.org)}${inp("cmWa", "WhatsApp do negócio (opcional)", p.wa, 'type="tel" placeholder="21 99999-9999"')}</div>
    ${inp("cmTitle", "Título", p.title)}${inp("cmSub", "Subtítulo", p.sub)}
    <div class="field"><label class="f" for="cmBul">Destaques (um por linha, até 4)</label><textarea class="input" id="cmBul">${esc(p.bullets)}</textarea></div>
    <div class="grid g3">${inp("cmCta", "Texto do botão", p.cta)}${inp("cmExtra", "Pergunta extra (opcional)", p.extraLabel)}
      <div class="field"><label class="f" for="cmExtraKey">Guardar em</label><select class="input" id="cmExtraKey">${[["interesse", "Observações"]].concat(n.fields.filter(f => !f.private && (f.type === "text" || f.type === "select")).map(f => [f.key, f.label])).map(([k, l]) => `<option value="${esc(k)}" ${p.extraKey === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></div></div>
    ${inp("cmPriv", "Link da política de privacidade (recomendado)", p.privacy, 'placeholder="https://"')}
    <div class="hint">A página sempre pede o aceite de contato (LGPD) e registra data e origem. Não use para comprar ou importar listas de terceiros.</div>
  </div>`, footer: `${ex ? `<button class="btn danger" id="cmDel">Excluir</button><div class="grow"></div>` : ""}<button class="btn" id="cmPreview">${ic("external")}Pré-visualizar</button><button class="btn pri" id="cmSave">Salvar</button>` });
  const collect = () => ({
    id: ex ? ex.id : undefined, name: $("#cmName", m).value.trim(), channel: $("#cmCh", m).value, start_date: $("#cmStart", m).value, end_date: $("#cmEnd", m).value,
    budget: Number($("#cmBudget", m).value) || 0, status: $("#cmActive", m).checked ? "ativa" : "pausada",
    page: { org: $("#cmOrg", m).value.trim(), wa: $("#cmWa", m).value.trim(), title: $("#cmTitle", m).value.trim(), sub: $("#cmSub", m).value.trim(),
      bullets: $("#cmBul", m).value.split("\n").map(s => s.trim()).filter(Boolean).slice(0, 4).join("\n"), cta: $("#cmCta", m).value.trim() || "Enviar",
      extraLabel: $("#cmExtra", m).value.trim(), extraKey: $("#cmExtraKey", m).value, privacy: $("#cmPriv", m).value.trim() }
  });
  const valid = d2 => {
    if (!d2.name) { toast("Dê um nome à campanha."); return false; }
    if (!d2.page.title) { toast("Informe o título da página."); return false; }
    if (d2.page.privacy && !safeUrl(d2.page.privacy)) { toast("Link de privacidade inválido: use https."); return false; }
    return true;
  };
  $("#cmSave", m).onclick = () => { const d2 = collect(); if (!valid(d2)) return; const saved = upsertCampaign(Object.assign({ niche: state.activeNiche }, d2)); m.close(); toast("Campanha salva."); ctx.render(); if (!ex) linksModal(saved); };
  $("#cmPreview", m).onclick = () => { const d2 = collect(); if (!valid(d2)) return; const saved = upsertCampaign(Object.assign({ niche: state.activeNiche }, d2)); openExternal(captureUrl(saved)); ctx.render(); };
  const del = $("#cmDel", m);
  if (del) del.onclick = async () => { if (await confirmBox("Excluir a campanha? Os leads continuam no funil, só perdem o vínculo com a campanha nos relatórios.", "Excluir", true)) { deleteCampaign(ex.id); m.close(); ctx.render(); } };
}

function linksModal(c) {
  if (!c) return;
  const main = captureUrl(c);
  const rows = CHANNELS.filter(ch => UTM[ch]).map(ch => ({ ch, url: captureUrl(c, UTM[ch]) }));
  const online = !!(sync.configured() && sync.cfg().key);
  const m = openModal({ title: "Links da campanha", body: `<div class="stack">
    ${online ? "" : `<div class="notice">Banco não configurado: este link grava os leads só no navegador onde a página for aberta. Configure o banco antes de divulgar publicamente.</div>`}
    <div class="field"><label class="f">Página de captura</label><div class="row" style="flex-wrap:nowrap;gap:6px"><input class="input" readonly value="${esc(main)}"><button class="btn" data-copy="${esc(main)}">${ic("copy")}Copiar</button><button class="btn" data-openp>${ic("external")}Abrir</button></div></div>
    <div class="form-sec">Um link por canal (para saber de onde veio cada lead)</div>
    <div class="tbl-wrap"><table class="tbl"><tbody>${rows.map(r => `<tr><td>${esc(r.ch)}</td><td class="r"><button class="btn sm" data-copy="${esc(r.url)}">${ic("copy")}Copiar</button></td></tr>`).join("")}</tbody></table></div>
    <div class="hint">Para QR code impresso, copie o link "Panfleto / QR code" e gere o QR no gerador da sua preferência. Em anúncios do Meta com formulário instantâneo, baixe o CSV de leads e use Importar.</div></div>` });
  $$("[data-copy]", m).forEach(b => b.onclick = () => { if (navigator.clipboard) navigator.clipboard.writeText(b.dataset.copy).then(() => toast("Link copiado."), () => toast("Não deu para copiar.")); });
  $("[data-openp]", m).onclick = () => openExternal(main);
}

function importModal(c, ctx) {
  if (!c) return;
  const n = niche();
  const m = openModal({ title: "Importar leads: " + c.name, size: "sm", body: `<div class="stack">
    <div class="hint">CSV exportado do Meta Lead Ads, Google Forms, RD Station ou planilha. Colunas reconhecidas: nome ou full_name, telefone ou phone_number, email, cidade, bairro, observacoes.</div>
    <label class="check"><input type="checkbox" id="imOk"> Confirmo que essas pessoas preencheram um formulário desta campanha com aviso de privacidade e pediram contato.</label>
    <label class="btn">${ic("upload")}Escolher arquivo CSV<input type="file" id="imFile" accept=".csv,text/csv" hidden></label>
    <div id="imOut"></div></div>` });
  $("#imFile", m).onchange = async e => {
    const f = e.target.files[0]; e.target.value = "";
    if (!f) return;
    if (!$("#imOk", m).checked) { toast("Confirme a origem dos leads (LGPD) antes de importar."); return; }
    const r = importRows(n, await f.text(), { stage: 1, source: "Campanha: " + c.name, custom: { _campaign: c.id }, mkTask: true, consentAll: true, consentSource: "Formulário da campanha " + c.name });
    const out = $("#imOut", m);
    if (r.error) { out.innerHTML = `<div class="notice">${esc(r.error)}</div>`; return; }
    out.innerHTML = `<div class="notice ok">${r.added} leads em "${esc(n.stages[0].name)}".${r.dup ? " " + r.dup + " duplicados ignorados." : ""}${r.invalid ? " " + r.invalid + " linhas sem nome." : ""}</div>`;
    ctx.render();
  };
}
