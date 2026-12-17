// Importação de CSV com mapeamento de colunas e prévia (Carteira). Usa as mesmas regras de importRows (prospect.js):
// duplicados por CNPJ/telefone, CNPJ inválido, consentimento LGPD e bairros da rota. A prévia NÃO grava nada.
import { esc, $, $$, toast, openModal, ic } from "./ui.js";
import { importRows, detectColumns } from "./prospect.js";

const LABEL = { name: "Nome da empresa ou pessoa", legal_name: "Razão social", cnpj: "CNPJ", cnae: "CNAE", city: "Cidade", uf: "UF", phone: "Telefone", email: "E-mail",
  address: "Endereço", neighborhood: "Bairro", segment: "Segmento", contact_name: "Contato", contact_role: "Cargo do contato", birth_date: "Data de nascimento",
  consent: "Consentimento (sim/não)", consent_source: "Origem do consentimento", porte: "Porte", notes: "Observações", socios: "Sócios" };

function fieldsFor(n) {
  const all = Object.keys(LABEL);
  return all.filter(k => !(n.pf && ["cnpj", "legal_name", "cnae", "porte", "socios"].includes(k)) && !(!n.pf && ["birth_date", "consent", "consent_source"].includes(k)) && !(k === "birth_date" && !n.b2c));
}

export function importMapModal(n, ctx) {
  let text = "", det = null;
  const m = openModal({ title: "Importar CSV", size: "lg", body: `<div class="stack">
    <div class="hint">Escolha o arquivo (separador vírgula ou ponto e vírgula). O app reconhece as colunas sozinho e você corrige o que precisar antes de importar. Nada é gravado até clicar em Importar.</div>
    <div class="row"><label class="btn">${ic("upload")}Escolher arquivo CSV<input type="file" id="imFile" accept=".csv,text/csv" hidden></label><span class="small muted" id="imName"></span></div>
    <div id="imMap" class="stack"></div><div id="imPrev" class="stack"></div></div>`,
  footer: `<button class="btn" data-close>Cancelar</button><button class="btn pri" id="imGo" disabled>Importar</button>` });
  const cur = () => { const map = {}; $$("[data-imf]", m).forEach(s => { map[s.dataset.imf] = Number(s.value); }); return map; };
  const opts = () => ({ map: cur(), stage: Number(($("#imStage", m) || {}).value || 1), mkTask: ($("#imTask", m) || {}).checked !== false });
  const preview = () => {
    const r = importRows(n, text, Object.assign(opts(), { dryRun: true })), go = $("#imGo", m);
    if (r.error) { $("#imPrev", m).innerHTML = `<div class="notice">${esc(r.error)}</div>`; go.disabled = true; return; }
    go.disabled = !r.added;
    $("#imPrev", m).innerHTML = `<div class="notice ${r.added ? "ok" : ""}"><b>${r.added}</b> novos para importar${r.dup ? `, ${r.dup} já existem (ignorados)` : ""}${r.invalid ? `, ${r.invalid} sem nome ou com CNPJ inválido` : ""}${r.noConsent ? `, ${r.noConsent} sem consentimento (LGPD)` : ""}${r.outside ? `, ${r.outside} fora dos bairros da rota` : ""}.</div>
      ${r.sample.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Nome</th><th>Telefone</th><th>Cidade</th><th>CNPJ</th></tr></thead><tbody>${r.sample.map(a => `<tr><td>${esc(a.name)}</td><td>${esc(a.phone || "")}</td><td>${esc(a.city || "")}</td><td>${esc(a.cnpj || "")}</td></tr>`).join("")}</tbody></table></div><div class="small muted">Primeiras ${r.sample.length} linhas como serão salvas.</div>` : ""}`;
  };
  const draw = () => {
    det = detectColumns(text);
    const o = `<option value="-1">Não usar</option>` + det.headers.map((h, i) => `<option value="${i}">${esc(h || "(coluna " + (i + 1) + ")")}</option>`).join("");
    $("#imMap", m).innerHTML = `<div class="small muted">${det.rows} linha(s) de dados, ${det.headers.length} coluna(s).</div>
      <div class="grid2" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:8px">${fieldsFor(n).map(k => `<div class="field"><label class="f" for="im_${k}">${esc(LABEL[k])}${k === "name" ? " *" : ""}</label><select class="input" id="im_${k}" data-imf="${k}">${o}</select></div>`).join("")}</div>
      <div class="row" style="gap:12px;flex-wrap:wrap"><div class="field"><label class="f" for="imStage">Entrar na fase</label><select class="input" id="imStage">${n.stages.map((s, i) => `<option value="${i + 1}">${esc(s.name)}</option>`).join("")}</select></div>
      <label class="check"><input type="checkbox" id="imTask" checked> Criar a tarefa de primeiro contato</label></div>`;
    $$("[data-imf]", m).forEach(s => { s.value = String(det.idx[s.dataset.imf] ?? -1); s.onchange = preview; });
    $("#imStage", m).onchange = preview; $("#imTask", m).onchange = preview;
    preview();
  };
  $("#imFile", m).onchange = async e => { const f = e.target.files[0]; if (!f) return; text = await f.text(); $("#imName", m).textContent = f.name; draw(); };
  $("#imGo", m).onclick = () => {
    const r = importRows(n, text, opts());
    if (r.error) { toast(r.error); return; }
    m.close(); toast(`${r.added} importado(s)${r.dup ? `, ${r.dup} duplicado(s) ignorado(s)` : ""}.`); ctx.render();
  };
  return m;
}
