// M14 CRM — Estúdio de nichos: escolher, editar, duplicar, criar, exportar e importar nichos.
import { state, allNiches, getNiche, setNicheOverride, resetNicheOverride, createCustomNiche, deleteCustomNiche, isCustomNiche, nicheAccounts, saveNow } from "./store.js";
import { NICHES } from "./niches.js";
import { esc, $, $$, toast, confirmBox, download, ic } from "./ui.js";

let editing = null;

const lines = s => String(s || "").split("\n").map(x => x.trim()).filter(Boolean);
const csv = s => String(s || "").split(",").map(x => x.trim()).filter(Boolean);
const slug = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "campo";

export function renderNichos(el, ctx) {
  const list = allNiches();
  if (!editing || !getNiche(editing)) editing = state.activeNiche;
  const n = getNiche(editing);
  const custom = isCustomNiche(n.id);
  const edited = !custom && !!state.nicheOverrides[n.id];
  el.innerHTML = `
    <div class="page-head"><div><h1>Nichos</h1><p>Cada nicho é um CRM completo: campos, funil, mensagens, playbook e prospecção. Edite à vontade; o padrão pode ser restaurado.</p></div>
      <div class="row"><button class="btn" id="nsNew">${ic("plus")}Nicho em branco</button><label class="btn">${ic("upload")}Importar nicho<input type="file" id="nsImport" accept=".json" hidden></label></div></div>
    <div class="niche-grid">${list.map(x => `<button class="niche-card ${x.id === editing ? "on" : ""}" style="--c:${x.color}" data-edit="${esc(x.id)}"><span class="ws-mark">${esc(x.mark)}</span><span style="min-width:0"><b>${esc(x.name)}</b><small>${esc(x.tagline || "")}</small>
      <span class="meta">${x.id === state.activeNiche ? '<span class="tag ok">Em uso</span>' : ""}${isCustomNiche(x.id) ? '<span class="tag">Personalizado</span>' : ""}${state.nicheOverrides[x.id] ? '<span class="tag warn">Editado</span>' : ""}<span><span class="num">${nicheAccounts(x.id).length}</span> cadastrados</span></span></span></button>`).join("")}</div>

    <section class="panel" style="margin-top:20px"><div class="panel-h"><h2>Editar ${esc(n.name)}</h2>
      <div class="row">${n.id !== state.activeNiche ? `<button class="btn pri" id="nsUse">Usar este nicho</button>` : ""}<button class="btn" id="nsDup">${ic("copy")}Duplicar</button><button class="btn" id="nsExport">${ic("download")}Exportar</button>
      ${edited ? `<button class="btn" id="nsReset">Restaurar padrão</button>` : ""}${custom ? `<button class="btn danger" id="nsDel">${ic("trash")}Excluir</button>` : ""}</div></div>
      <div class="panel-b">
      <div class="form-sec" style="margin-top:4px">Identidade</div>
      <div class="grid g3">
        <div><label class="f">Nome</label><input class="input" id="e_name" value="${esc(n.name)}"></div>
        <div class="grid g2"><div><label class="f" for="e_mark">Sigla (2 letras)</label><input class="input" id="e_mark" value="${esc(n.mark)}" maxlength="2"></div><div><label class="f" for="e_color">Cor</label><input class="input" id="e_color" type="color" value="${esc(n.color || "#5B6472")}" style="padding:2px"></div></div>
        <div><label class="f">Público (descrição curta)</label><input class="input" id="e_tagline" value="${esc(n.tagline || "")}"></div>
        <div><label class="f">O que você vende (vai nas mensagens como {oferta})</label><input class="input" id="e_offer" value="${esc(n.offer || "")}"></div>
        <div class="grid g2"><div><label class="f">Chamar o cliente de</label><input class="input" id="e_sing" value="${esc(n.entity.singular)}"></div><div><label class="f">Plural</label><input class="input" id="e_plur" value="${esc(n.entity.plural)}"></div></div>
        <div><label class="f">Nome do valor (ex.: MRR, TPV)</label><input class="input" id="e_res" value="${esc(n.value.resultLabel)}"></div>
        <div><label class="f">Quantidade (ex.: nº de unidades)</label><input class="input" id="e_qty" value="${esc(n.value.qtyLabel)}"></div>
        <div><label class="f">Valor unitário</label><input class="input" id="e_unit" value="${esc(n.value.unitLabel)}"></div>
        <div><label class="f">Rótulo do concorrente</label><input class="input" id="e_compl" value="${esc(n.competitorLabel)}"></div>
      </div>
      <div class="grid g3" style="margin-top:10px">
        <div><label class="f">Concorrentes (vírgula)</label><textarea class="input" id="e_comp">${esc(n.competitors.join(", "))}</textarea></div>
        <div><label class="f">Segmentos (vírgula)</label><textarea class="input" id="e_seg">${esc(n.segments.join(", "))}</textarea></div>
        <div><label class="f">Decisores / papéis (vírgula)</label><textarea class="input" id="e_pers">${esc(n.personas.join(", "))}</textarea></div>
      </div>

      <div class="form-sec">Funil: 6 fases e Perdido</div>
      <div class="grid g3">${n.stages.map((s, i) => `<div class="row" style="flex-wrap:nowrap"><i class="sw" style="background:${esc(s.color)};width:8px;height:8px;border-radius:50%;flex:none"></i><input class="input" data-st-name="${i}" value="${esc(s.name)}"><input class="input num" data-st-prob="${i}" type="number" min="0" max="100" value="${s.prob}" style="width:70px" title="Probabilidade %"><input type="color" data-st-color="${i}" value="${esc(s.color)}" style="width:34px;height:34px;border:0;background:none"></div>`).join("")}</div>
      <div style="margin-top:8px"><label class="f">Motivos de perda (vírgula)</label><input class="input" id="e_lost" value="${esc(n.lostReasons.join(", "))}"></div>

      <div class="form-sec">Campos próprios do nicho</div>
      <div id="fieldRows">${n.fields.map((f, i) => fieldRow(f, i)).join("")}</div>
      <button class="btn sm" id="fieldAdd" style="margin-top:8px">${ic("plus")}Campo</button>
      <div class="hint">Tipos: texto, número, data, sim/não e lista (opções separadas por vírgula). Renomear um campo mantém os dados; excluir esconde o campo (o dado fica guardado).</div>

      <div class="form-sec">Prospecção e playbook</div><div class="grid g2">
        <div><label class="f">CNAEs para prospecção (um por linha: código - descrição)</label><textarea class="input" id="e_cnae" style="min-height:140px">${esc(n.cnaes.map(c => c.code + " - " + c.label).join("\n"))}</textarea></div>
        <div><label class="f">Perguntas de descoberta (uma por linha)</label><textarea class="input" id="e_disc" style="min-height:140px">${esc(n.discovery.join("\n"))}</textarea></div>
        <div><label class="f">Objeções (pergunta numa linha, resposta na seguinte, linha em branco entre elas)</label><textarea class="input" id="e_obj" style="min-height:180px">${esc(n.objections.map(o => o.q + "\n" + o.a).join("\n\n"))}</textarea></div>
        <div><label class="f">Cadência (uma por linha: dia; canal; título)</label><textarea class="input" id="e_cad" style="min-height:90px">${esc(n.cadence.map(c => c.day + "; " + c.channel + "; " + c.title).join("\n"))}</textarea>
          <label class="f" style="margin-top:8px">Atenção e compliance (uma por linha)</label><textarea class="input" id="e_notes">${esc(n.notes.join("\n"))}</textarea></div>
      </div>

      <div class="form-sec">Modelos de WhatsApp</div>
      <div class="hint">Variáveis: {empresa} {contato} {cargo} {cidade} {segmento} {vendedor} {empresa_vendedor} {oferta} {concorrente}</div>
      <div class="grid g2">${n.waTemplates.map((t, i) => `<div><input class="input" data-wa-name="${i}" value="${esc(t.name)}" style="margin-top:6px"><textarea class="input" data-wa-text="${i}" style="margin-top:4px">${esc(t.text)}</textarea></div>`).join("")}</div>
      <div class="form-sec">Modelos de e-mail</div>
      <div class="grid g2">${n.emailTemplates.map((t, i) => `<div><input class="input" data-em-name="${i}" value="${esc(t.name)}" style="margin-top:6px"><input class="input" data-em-subj="${i}" value="${esc(t.subject)}" style="margin-top:4px" placeholder="Assunto"><textarea class="input" data-em-body="${i}" style="margin-top:4px;min-height:120px">${esc(t.body)}</textarea></div>`).join("")}</div>

      <div class="form-sec">Instruções do assistente</div>
      <textarea class="input" id="e_agent">${esc(n.agentPrompt || "")}</textarea>
      <div class="row" style="margin-top:16px;justify-content:flex-end"><button class="btn pri" id="nsSave">Salvar nicho</button></div>
    </div></section>`;

  $$("[data-edit]", el).forEach(b => b.onclick = () => { editing = b.dataset.edit; renderNichos(el, ctx); });
  const use = $("#nsUse", el); if (use) use.onclick = () => { state.activeNiche = n.id; saveNow(); ctx.render(); toast("Nicho em uso: " + n.name); };
  $("#nsDup", el).onclick = () => { editing = createCustomNiche(n.id); renderNichos(el, ctx); toast("Cópia criada. Ajuste e salve."); };
  $("#nsNew", el).onclick = () => { editing = createCustomNiche("personalizado", "Meu nicho"); renderNichos(el, ctx); };
  $("#nsExport", el).onclick = () => { const c = JSON.parse(JSON.stringify(n)); download("nicho-" + n.id + ".json", JSON.stringify(c, null, 2), "application/json"); };
  const rs = $("#nsReset", el); if (rs) rs.onclick = async () => { if (await confirmBox("Voltar " + n.name + " ao padrão do M14? Suas contas continuam.", "Restaurar")) { resetNicheOverride(n.id); renderNichos(el, ctx); ctx.render(); } };
  const del = $("#nsDel", el); if (del) del.onclick = async () => {
    const k = nicheAccounts(n.id).length;
    if (await confirmBox("Excluir o nicho " + n.name + "?" + (k ? " As " + k + " contas dele ficam guardadas, mas sem nicho visível até você recriá-lo." : ""), "Excluir", true)) { deleteCustomNiche(n.id); editing = state.activeNiche; ctx.render(); }
  };
  $("#nsImport", el).onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const obj = JSON.parse(await f.text());
      if (!obj || !obj.name || !obj.entity) throw new Error("não parece um nicho do M14");
      const id = "custom-" + Date.now().toString(36);
      state.customNiches.push(Object.assign({}, obj, { id })); saveNow(); editing = id; renderNichos(el, ctx); toast("Nicho importado.");
    } catch (err) { toast("Arquivo inválido: " + err.message); }
  };
  $("#fieldAdd", el).onclick = () => { const box = $("#fieldRows", el); const i = box.children.length; box.insertAdjacentHTML("beforeend", fieldRow({ key: "", label: "", type: "text" }, i)); bindFieldRows(el); };
  bindFieldRows(el);
  $("#nsSave", el).onclick = () => {
    const patch = collect(el, n);
    if (!patch) return;
    setNicheOverride(n.id, patch);
    toast("Nicho salvo."); renderNichos(el, ctx); ctx.render();
  };
}

function fieldRow(f, i) {
  const types = [["text", "Texto"], ["number", "Número"], ["date", "Data"], ["bool", "Sim/Não"], ["select", "Lista"]];
  return `<div class="row field-row" data-key="${esc(f.key)}" style="margin-top:6px;flex-wrap:nowrap"><input class="input" data-f-label value="${esc(f.label)}" placeholder="Nome do campo">
    <select class="input" data-f-type style="max-width:120px">${types.map(([v, l]) => `<option value="${v}" ${f.type === v ? "selected" : ""}>${l}</option>`).join("")}</select>
    <input class="input" data-f-opts value="${esc((f.options || []).join(", "))}" placeholder="Opções (lista)" style="${f.type === "select" ? "" : "visibility:hidden"}">
    <button class="icon-btn" data-f-del title="Remover campo" aria-label="Remover campo">${ic("x")}</button></div>`;
}
function bindFieldRows(el) {
  $$(".field-row", el).forEach(r => {
    $("[data-f-type]", r).onchange = e => { $("[data-f-opts]", r).style.visibility = e.target.value === "select" ? "" : "hidden"; };
    $("[data-f-del]", r).onclick = () => r.remove();
  });
}

function collect(el, n) {
  const v = id => ($("#" + id, el) || {}).value || "";
  const stages = n.stages.map((s, i) => ({ name: $(`[data-st-name="${i}"]`, el).value.trim() || s.name, prob: Math.max(0, Math.min(100, Number($(`[data-st-prob="${i}"]`, el).value) || 0)), color: $(`[data-st-color="${i}"]`, el).value }));
  const used = new Set();
  const fields = $$(".field-row", el).map(r => {
    const label = $("[data-f-label]", r).value.trim(); if (!label) return null;
    let key = r.dataset.key || slug(label); while (used.has(key)) key += "_2"; used.add(key);
    const type = $("[data-f-type]", r).value;
    const f = { key, label, type }; if (type === "select") f.options = csv($("[data-f-opts]", r).value);
    return f;
  }).filter(Boolean);
  const cnaes = lines(v("e_cnae")).map(l => { const m = /^([\d./\-]+)\s*[-–:]?\s*(.*)$/.exec(l); return m ? { code: m[1], label: m[2] || "" } : null; }).filter(c => c && c.code.replace(/\D/g, "").length === 7);
  const objections = String(v("e_obj")).split(/\n\s*\n/).map(b => { const ls = lines(b); return ls.length ? { q: ls[0], a: ls.slice(1).join(" ") } : null; }).filter(o => o && o.a);
  const cadence = lines(v("e_cad")).map(l => { const p = l.split(";").map(x => x.trim()); return { day: Math.max(0, Number(p[0]) || 0), channel: p[1] || "WhatsApp", title: p[2] || "Contato" }; });
  const name = v("e_name").trim();
  if (!name) { toast("Dê um nome ao nicho."); return null; }
  return {
    name, mark: v("e_mark").trim().slice(0, 2) || name.slice(0, 2), color: v("e_color"), tagline: v("e_tagline").trim(), offer: v("e_offer").trim(),
    entity: { singular: v("e_sing").trim() || "Conta", plural: v("e_plur").trim() || "Contas" },
    value: { qtyLabel: v("e_qty").trim() || "Quantidade", unitLabel: v("e_unit").trim() || "Valor unitário", resultLabel: v("e_res").trim() || "Receita mensal" },
    competitorLabel: v("e_compl").trim() || "Concorrente", competitors: csv(v("e_comp")), segments: csv(v("e_seg")), personas: csv(v("e_pers")),
    stages, lostReasons: csv(v("e_lost")), fields, cnaes, discovery: lines(v("e_disc")), objections, cadence: cadence.length ? cadence : n.cadence, notes: lines(v("e_notes")),
    waTemplates: n.waTemplates.map((t, i) => ({ id: t.id, name: $(`[data-wa-name="${i}"]`, el).value.trim() || t.name, text: $(`[data-wa-text="${i}"]`, el).value })),
    emailTemplates: n.emailTemplates.map((t, i) => ({ id: t.id, name: $(`[data-em-name="${i}"]`, el).value.trim() || t.name, subject: $(`[data-em-subj="${i}"]`, el).value, body: $(`[data-em-body="${i}"]`, el).value })),
    agentPrompt: v("e_agent").trim()
  };
}
void NICHES;
