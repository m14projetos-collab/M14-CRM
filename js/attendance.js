// M14 CRM — Turmas e presença (nicho Escola).
// Turmas com professor, chamada por dia (presente, falta, justificada, atraso) e relatório com filtros por turma, professor e período.
// Regras: LDB art. 24, VI (mínimo de 75% de frequência) e art. 12, VIII (avisar o Conselho Tutelar quando as faltas passam
// 30% do percentual permitido em lei: 30% de 25% = 7,5% das aulas). O cálculo usa as aulas registradas no período filtrado.
import { state, items, itemById, putItem, delItem, todayIso, sync } from "./store.js";
import { esc, $, $$, fmtDate, toast, openModal, confirmBox, ic, download, csvCell } from "./ui.js";
import { scoped, teachers, staffModal } from "./team.js";

export const ATT = {
  presente: { label: "Presente", short: "P", cls: "ok" }, falta: { label: "Falta", short: "F", cls: "bad" },
  justificada: { label: "Falta justificada", short: "J", cls: "warn" }, atraso: { label: "Atraso", short: "A", cls: "" }
};
const SHIFT = { manha: "Manhã", tarde: "Tarde", integral: "Integral", noite: "Noite" };
export const MIN_FREQ = 75;                    // LDB art. 24, VI
export const CT_LIMIT = 0.3 * (100 - MIN_FREQ); // LDB art. 12, VIII: 30% do limite de faltas (25%) = 7,5% das aulas

function monthStart() { return todayIso().slice(0, 8) + "01"; }
let tab = "chamada";
let call = { class_id: "", day: "" };
let rep = { class_id: "", teacher: "", from: "", to: "", countJust: true };

export function nicheClasses() { return scoped("classes").sort((a, b) => a.name.localeCompare(b.name, "pt-BR", { numeric: true })); }
function activeClasses() { return nicheClasses().filter(c => c.active !== false); }
/** Professor logado só enxerga as turmas dele (o banco já filtra; aqui é só a interface). */
function visibleClasses() { return activeClasses(); }
export function classStudents(cid) { return items("students").filter(s => s.class_id === cid && s.status === "ativo").sort((a, b) => a.name.localeCompare(b.name, "pt-BR")); }
function teacherName(id) { const t = id && itemById("staff", id); return t ? t.name : ""; }
function isTeacherLogin() { return sync.role === "professor"; }

export function renderPresenca(el, ctx) {
  const prof = isTeacherLogin();
  if (prof) tab = tab === "turmas" ? "chamada" : tab;
  el.innerHTML = `
    <div class="page-head"><div><h1>Turmas e presença</h1><p>Chamada do dia pelo professor, turmas e relatório de frequência por turma, professor e período.</p></div>
      <div class="row"><div class="seg" id="prTabs">${[["chamada", "Chamada"], ...(prof ? [] : [["turmas", "Turmas"]]), ["relatorio", "Relatório"]].map(([k, l]) => `<button class="${tab === k ? "on" : ""}" data-pt="${k}">${l}</button>`).join("")}</div></div></div>
    <div id="prBody"></div>`;
  $$("[data-pt]", el).forEach(b => b.onclick = () => { tab = b.dataset.pt; ctx.render(); });
  const body = $("#prBody", el);
  if (tab === "turmas" && !prof) renderTurmas(body, ctx);
  else if (tab === "relatorio") renderRelatorio(body, ctx);
  else renderChamada(body, ctx);
}

// ---------- Chamada ----------
function renderChamada(el, ctx) {
  const cls = visibleClasses();
  if (!cls.length) {
    el.innerHTML = `<section class="panel"><div class="panel-b"><div class="empty">${isTeacherLogin() ? "Nenhuma turma ligada a você. Peça à secretaria para definir você como professor da turma." : "Crie as turmas primeiro (aba Turmas), escolha o professor e coloque os alunos em cada turma."}</div></div></section>`;
    return;
  }
  if (!cls.some(c => c.id === call.class_id)) call.class_id = cls[0].id;
  if (!call.day) call.day = todayIso();
  const c = itemById("classes", call.class_id);
  const studs = classStudents(c.id);
  const existing = {}; items("attendance").filter(a => a.class_id === c.id && a.day === call.day).forEach(a => { existing[a.student_id] = a; });
  const draft = {}; studs.forEach(s => { draft[s.id] = existing[s.id] ? existing[s.id].status : ""; });
  const done = Object.keys(existing).length;
  el.innerHTML = `<section class="panel"><div class="panel-h wrap"><h3>Chamada</h3>
      <div class="row" style="gap:8px"><select class="input" id="caClass" style="width:200px;height:30px" aria-label="Turma">${cls.map(x => `<option value="${x.id}" ${x.id === c.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>
      <input class="input" id="caDay" type="date" value="${esc(call.day)}" max="${todayIso(1)}" style="width:150px;height:30px" aria-label="Data"></div></div>
    <div class="panel-b">
      <div class="row wrap" style="justify-content:space-between;margin-bottom:10px"><div class="muted small">${esc(teacherName(c.teacher_id) || "Sem professor")} · ${studs.length} alunos · ${done ? `chamada já lançada (${done})` : "chamada não lançada"} · ${esc(fmtDate(call.day))}</div>
        <button class="btn sm" id="caAll" ${studs.length ? "" : "disabled"}>${ic("check")}Todos presentes</button></div>
      ${studs.length ? `<div class="call-list" id="caList">${studs.map(s => `<div class="call-row" data-sid="${s.id}"><span class="call-name">${esc(s.name)}</span>
        <div class="seg call-seg" role="group" aria-label="Presença de ${esc(s.name)}">${Object.entries(ATT).map(([k, v]) => `<button type="button" class="${draft[s.id] === k ? "on " + v.cls : ""}" data-st="${k}" title="${v.label}" aria-label="${v.label}">${v.short}</button>`).join("")}</div></div>`).join("")}</div>
        <div class="row" style="margin-top:12px;justify-content:flex-end"><span class="muted small" id="caCount"></span><button class="btn pri" id="caSave">Salvar chamada</button></div>`
        : `<div class="empty">Nenhum aluno ativo nesta turma. ${isTeacherLogin() ? "" : "Abra a aba Turmas e use \"Alunos da turma\"."}</div>`}
      <div class="hint" style="margin-top:10px">P presente · F falta · J falta justificada · A atraso (conta como presença). Dá para lançar até amanhã; datas passadas podem ser corrigidas.</div>
    </div></section>`;
  $("#caClass", el).onchange = e => { call.class_id = e.target.value; ctx.render(); };
  $("#caDay", el).onchange = e => { const v = e.target.value; if (v && v > todayIso(1)) return toast("Não dá para lançar chamada com mais de 1 dia de antecedência."); call.day = v || todayIso(); ctx.render(); };
  if (!studs.length) return;
  const count = () => { const n = Object.values(draft).filter(Boolean).length; $("#caCount", el).textContent = n + " de " + studs.length + " marcados"; };
  const paint = row => { const sid = row.dataset.sid; $$("[data-st]", row).forEach(b => { const k = b.dataset.st; b.className = draft[sid] === k ? "on " + ATT[k].cls : ""; }); };
  $$(".call-row", el).forEach(row => $$("[data-st]", row).forEach(b => b.onclick = () => { draft[row.dataset.sid] = b.dataset.st; paint(row); count(); }));
  $("#caAll", el).onclick = () => { studs.forEach(s => { if (!draft[s.id] || draft[s.id] === "falta") draft[s.id] = "presente"; }); $$(".call-row", el).forEach(paint); count(); };
  count();
  $("#caSave", el).onclick = () => {
    const missing = studs.filter(s => !draft[s.id]);
    if (missing.length) return toast("Falta marcar " + missing.length + (missing.length === 1 ? " aluno." : " alunos."));
    let n = 0;
    studs.forEach(s => {
      const ex = existing[s.id];
      if (ex && ex.status === draft[s.id]) return;
      putItem("attendance", Object.assign(ex ? { id: ex.id } : { niche: state.activeNiche }, { class_id: c.id, student_id: s.id, staff_id: c.teacher_id || null, day: call.day, status: draft[s.id] }));
      n++;
    });
    toast(n ? "Chamada salva (" + n + (n === 1 ? " registro)." : " registros).") : "Nada mudou.");
    ctx.render();
  };
}

// ---------- Turmas ----------
function renderTurmas(el, ctx) {
  const all = nicheClasses();
  el.innerHTML = `<section class="panel"><div class="panel-h wrap"><h3>Turmas</h3><div class="row"><button class="btn pri sm" id="tuNew">${ic("plus")}Nova turma</button></div></div>
    <div class="panel-b flush">${all.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Turma</th><th>Série</th><th>Turno</th><th>Ano letivo</th><th>Professor</th><th class="num">Alunos</th><th></th></tr></thead><tbody>
      ${all.map(c => `<tr class="${c.active === false ? "dim" : ""}"><td><a href="#" data-tu="${c.id}">${esc(c.name)}</a></td><td>${esc(c.grade || "—")}</td><td>${esc(SHIFT[c.shift] || "—")}</td><td>${esc(c.school_year || "—")}</td>
        <td>${esc(teacherName(c.teacher_id) || "—")}</td><td class="num">${classStudents(c.id).length}</td>
        <td class="r nowrap"><button class="btn sm" data-tus="${c.id}">${ic("users")}Alunos da turma</button></td></tr>`).join("")}</tbody></table></div>`
      : `<div class="empty">Nenhuma turma. Crie a turma, escolha o professor (cadastrado em Equipe) e coloque os alunos.</div>`}</div></section>`;
  $("#tuNew", el).onclick = () => classModal(null, ctx);
  $$("[data-tu]", el).forEach(b => b.onclick = e => { e.preventDefault(); classModal(b.dataset.tu, ctx); });
  $$("[data-tus]", el).forEach(b => b.onclick = () => classStudentsModal(b.dataset.tus, ctx));
}

function classModal(id, ctx) {
  const ex = id ? itemById("classes", id) : null;
  const c = ex || { name: "", grade: "", shift: "", school_year: new Date().getFullYear(), teacher_id: "", active: true };
  const ts = teachers();
  const m = openModal({ title: ex ? c.name : "Nova turma", size: "sm", body: `<div class="stack">
    <div class="grid g2"><div class="field"><label class="f" for="tuName">Nome da turma</label><input class="input" id="tuName" value="${esc(c.name)}" placeholder="5º ano A"></div>
      <div class="field"><label class="f" for="tuGrade">Série / ano</label><input class="input" id="tuGrade" value="${esc(c.grade || "")}"></div></div>
    <div class="grid g3"><div class="field"><label class="f" for="tuShift">Turno</label><select class="input" id="tuShift"><option value="">—</option>${Object.entries(SHIFT).map(([k, l]) => `<option value="${k}" ${c.shift === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div class="field"><label class="f" for="tuYear">Ano letivo</label><input class="input" id="tuYear" type="number" min="2000" max="2100" value="${esc(c.school_year || "")}"></div>
      <div class="field"><label class="f" for="tuAct">Situação</label><select class="input" id="tuAct"><option value="1" ${c.active !== false ? "selected" : ""}>Ativa</option><option value="0" ${c.active === false ? "selected" : ""}>Encerrada</option></select></div></div>
    <div class="field"><label class="f" for="tuTeacher">Professor responsável</label><select class="input" id="tuTeacher"><option value="">Sem professor</option>${ts.map(t => `<option value="${t.id}" ${c.teacher_id === t.id ? "selected" : ""}>${esc(t.name)}</option>`).join("")}<option value="__new">+ Cadastrar professor</option></select>
      <div class="hint">O professor com login vê só as turmas em que é o responsável.</div></div>
  </div>`, footer: `${ex ? `<button class="btn danger" id="tuDel">Excluir</button><div class="grow"></div>` : ""}<button class="btn pri" id="tuOk">Salvar</button>` });
  $("#tuTeacher", m).onchange = e => { if (e.target.value === "__new") { e.target.value = ""; staffModal(null, Object.assign({}, ctx, { render: () => { m.close(); ctx.render(); classModal(id, ctx); } }), { job: "professor" }); } };
  $("#tuOk", m).onclick = () => {
    const name = $("#tuName", m).value.trim(); if (name.length < 1) return toast("Informe o nome da turma.");
    const y = $("#tuYear", m).value;
    putItem("classes", Object.assign(ex ? { id: ex.id } : { niche: state.activeNiche }, { name, grade: $("#tuGrade", m).value.trim() || null, shift: $("#tuShift", m).value || null,
      school_year: y ? Number(y) : null, teacher_id: $("#tuTeacher", m).value || null, active: $("#tuAct", m).value === "1" }));
    m.close(); toast("Turma salva."); ctx.render();
  };
  if (ex) $("#tuDel", m).onclick = async () => {
    const nAtt = items("attendance").filter(a => a.class_id === ex.id).length;
    if (await confirmBox(`Excluir a turma ${ex.name}? ${nAtt ? `Isso apaga ${nAtt} registros de chamada. Prefira "Encerrada" para manter o histórico.` : ""}`, "Excluir", true)) {
      items("students").filter(s => s.class_id === ex.id).forEach(s => putItem("students", { id: s.id, class_id: null }));
      state.attendance = state.attendance.filter(a => a.class_id !== ex.id);
      delItem("classes", ex.id); m.close(); ctx.render();
    }
  };
}

function classStudentsModal(cid, ctx) {
  const c = itemById("classes", cid); if (!c) return;
  const ids = new Set(state.accounts.filter(a => a.niche === state.activeNiche).map(a => a.id));
  const studs = items("students").filter(s => ids.has(s.account_id) && s.status === "ativo").sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  const m = openModal({ title: "Alunos da turma " + c.name, size: "sm", body: studs.length ? `<div class="stack">
    <div class="muted small">Marque os alunos desta turma. Cada aluno fica em uma turma; marcar aqui tira da turma anterior.</div>
    <div class="check-list">${studs.map(s => { const other = s.class_id && s.class_id !== cid ? itemById("classes", s.class_id) : null;
      return `<label class="check-row"><input type="checkbox" data-cs="${s.id}" ${s.class_id === cid ? "checked" : ""}> <span>${esc(s.name)}</span>${other ? `<span class="small faint">hoje em ${esc(other.name)}</span>` : ""}${s.guardian_consent_at ? "" : '<span class="tag warn">sem consentimento</span>'}</label>`; }).join("")}</div></div>`
    : `<div class="empty">Nenhum aluno ativo. Cadastre em Alunos.</div>`, footer: studs.length ? `<button class="btn pri" id="csOk">Salvar</button>` : "" });
  if (!studs.length) return;
  $("#csOk", m).onclick = () => {
    let n = 0;
    $$("[data-cs]", m).forEach(ch => { const s = itemById("students", ch.dataset.cs); const want = ch.checked ? cid : (s.class_id === cid ? null : s.class_id);
      if ((s.class_id || null) !== want) { putItem("students", { id: s.id, class_id: want }); n++; } });
    m.close(); toast(n ? n + (n === 1 ? " aluno atualizado." : " alunos atualizados.") : "Nada mudou."); ctx.render();
  };
}

// ---------- Relatório ----------
/** Frequência por aluno no filtro. Exportada para teste. */
export function frequencyReport(f) {
  const from = f.from || "0000-01-01", to = f.to || "9999-12-31";
  const cls = visibleClasses().concat(nicheClasses().filter(c => c.active === false)).filter(c => (!f.class_id || c.id === f.class_id) && (!f.teacher || c.teacher_id === f.teacher));
  const cids = new Set(cls.map(c => c.id));
  const recs = items("attendance").filter(a => cids.has(a.class_id) && a.day >= from && a.day <= to);
  const by = {};
  recs.forEach(a => {
    const k = a.class_id + "|" + a.student_id;
    const r = by[k] || (by[k] = { class_id: a.class_id, student_id: a.student_id, aulas: 0, presente: 0, atraso: 0, falta: 0, justificada: 0 });
    r.aulas++; r[a.status] = (r[a.status] || 0) + 1;
  });
  return Object.values(by).map(r => {
    const s = itemById("students", r.student_id) || { name: "(aluno excluído)" };
    const faltas = r.falta + (f.countJust ? r.justificada : 0);
    const aulas = f.countJust ? r.aulas : r.aulas - r.justificada;
    const freq = aulas > 0 ? Math.round(((aulas - faltas) / aulas) * 1000) / 10 : 100;
    const pctFaltas = aulas > 0 ? (faltas / aulas) * 100 : 0;
    return Object.assign(r, { name: s.name, faltas, freq, pctFaltas, low: freq < MIN_FREQ, ct: pctFaltas > CT_LIMIT });
  }).sort((a, b) => a.freq - b.freq || a.name.localeCompare(b.name, "pt-BR"));
}

function renderRelatorio(el, ctx) {
  if (!rep.from) rep.from = monthStart();
  if (!rep.to) rep.to = todayIso();
  const cls = nicheClasses();
  const ts = Array.from(new Set(cls.map(c => c.teacher_id).filter(Boolean))).map(id => ({ id, name: teacherName(id) || "—" }));
  const rows = frequencyReport(rep);
  const low = rows.filter(r => r.low).length, ct = rows.filter(r => r.ct).length;
  const days = new Set(items("attendance").filter(a => rows.some(r => r.class_id === a.class_id) && a.day >= rep.from && a.day <= rep.to).map(a => a.class_id + a.day)).size;
  el.innerHTML = `
    <section class="panel"><div class="panel-h wrap"><h3>Filtros</h3>
      <div class="row wrap" style="gap:8px">
        <select class="input" id="rpClass" style="width:180px;height:30px" aria-label="Turma"><option value="">Todas as turmas</option>${cls.map(c => `<option value="${c.id}" ${rep.class_id === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>
        ${isTeacherLogin() ? "" : `<select class="input" id="rpTeacher" style="width:180px;height:30px" aria-label="Professor"><option value="">Todos os professores</option>${ts.map(t => `<option value="${t.id}" ${rep.teacher === t.id ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select>`}
        <input class="input" id="rpFrom" type="date" value="${esc(rep.from)}" style="width:145px;height:30px" aria-label="De">
        <input class="input" id="rpTo" type="date" value="${esc(rep.to)}" style="width:145px;height:30px" aria-label="Até">
        <label class="check-row small"><input type="checkbox" id="rpJust" ${rep.countJust ? "checked" : ""}> Justificada conta como falta</label>
        <button class="btn sm" id="rpCsv" ${rows.length ? "" : "disabled"}>${ic("download")}Planilha</button></div></div></section>
    <div class="metrics" style="margin-top:16px">
      <div class="metric"><div class="l">Alunos no relatório</div><div class="v">${rows.length}</div><div class="s">${days} chamadas no período</div></div>
      <div class="metric"><div class="l">Abaixo de ${MIN_FREQ}%</div><div class="v ${low ? "bad" : ""}">${low}</div><div class="s">LDB art. 24, VI</div></div>
      <div class="metric"><div class="l">Avisar Conselho Tutelar</div><div class="v ${ct ? "bad" : ""}">${ct}</div><div class="s">faltas acima de ${String(CT_LIMIT).replace(".", ",")}% das aulas</div></div>
      <div class="metric"><div class="l">Frequência média</div><div class="v">${rows.length ? (Math.round(rows.reduce((t, r) => t + r.freq, 0) / rows.length * 10) / 10).toLocaleString("pt-BR") + "%" : "—"}</div><div class="s">no filtro</div></div>
    </div>
    <section class="panel" style="margin-top:16px"><div class="panel-h"><h3>Frequência por aluno</h3></div>
      <div class="panel-b flush">${rows.length ? `<div class="tbl-wrap"><table class="tbl" id="rpTable"><thead><tr><th>Aluno</th><th>Turma</th><th class="num">Aulas</th><th class="num">Presenças</th><th class="num">Faltas</th><th class="num">Justif.</th><th class="num">Frequência</th><th>Alerta</th></tr></thead><tbody>
        ${rows.map(r => `<tr><td>${esc(r.name)}</td><td>${esc((itemById("classes", r.class_id) || {}).name || "—")}</td><td class="num">${r.aulas}</td><td class="num">${r.presente + r.atraso}</td>
          <td class="num">${r.falta}</td><td class="num">${r.justificada}</td><td class="num ${r.low ? "bad-t" : ""}"><b>${r.freq.toLocaleString("pt-BR")}%</b></td>
          <td>${r.ct ? '<span class="tag bad">Conselho Tutelar</span> ' : ""}${r.low ? '<span class="tag bad">abaixo de 75%</span>' : (r.ct ? "" : '<span class="faint">—</span>')}</td></tr>`).join("")}</tbody></table></div>`
        : `<div class="empty">Nenhuma chamada lançada neste filtro.</div>`}</div></section>
    <section class="panel" style="margin-top:16px"><div class="panel-h"><h3>Como o cálculo é feito</h3></div><div class="panel-b prose small">
      <p>Frequência = aulas com presença (inclui atraso) ÷ aulas registradas no período. A LDB (art. 24, VI) exige 75% do total de horas letivas do ano: este relatório olha só as chamadas lançadas no período escolhido, então serve como alerta, não como resultado final.</p>
      <p>Conselho Tutelar: a LDB (art. 12, VIII) manda a escola avisar o Conselho Tutelar, o juiz e o Ministério Público quando as faltas passam 30% do percentual permitido em lei. Com limite de 25% de faltas, isso dá 7,5% das aulas. Confira com o regimento da escola e a secretaria de educação.</p>
      <p>Falta justificada: por padrão conta como falta. Desmarque só se o regimento da escola abonar a falta.</p></div></section>`;
  const set = (k, v) => { rep[k] = v; ctx.render(); };
  $("#rpClass", el).onchange = e => set("class_id", e.target.value);
  const rt = $("#rpTeacher", el); if (rt) rt.onchange = e => set("teacher", e.target.value);
  $("#rpFrom", el).onchange = e => set("from", e.target.value || monthStart());
  $("#rpTo", el).onchange = e => set("to", e.target.value || todayIso());
  $("#rpJust", el).onchange = e => set("countJust", e.target.checked);
  $("#rpCsv", el).onclick = () => {
    const head = ["aluno", "turma", "professor", "aulas", "presencas", "faltas", "justificadas", "frequencia_pct", "abaixo_75", "avisar_conselho_tutelar", "periodo"];
    const out = rows.map(r => { const c = itemById("classes", r.class_id) || {}; return [r.name, c.name || "", teacherName(c.teacher_id), r.aulas, r.presente + r.atraso, r.falta, r.justificada,
      String(r.freq).replace(".", ","), r.low ? "sim" : "não", r.ct ? "sim" : "não", fmtDate(rep.from) + " a " + fmtDate(rep.to)]; });
    download("frequencia-" + rep.from + "-a-" + rep.to + ".csv", "﻿" + [head, ...out].map(r => r.map(v => csvCell(v, ";")).join(";")).join("\r\n"), "text/csv;charset=utf-8");
  };
}
