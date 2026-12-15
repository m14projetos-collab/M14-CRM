// M14 CRM — Alunos (nicho Escola): aluno ligado à família (conta = responsável financeiro), turma, situação,
// mensalidades por aluno e rematrícula. Cobrança só com o responsável (Lei 9.870/1999, art. 6º).
import { state, niche, items, itemById, putItem, delItem, accountById, createSeries, chargeStatus, ensureTask, todayIso, upsertAccount } from "./store.js";
import { esc, $, $$, fmtDate, toast, openModal, confirmBox, ic, moneyShort, download, csvCell } from "./ui.js";
import { accountPicker, bindAccountPicker, resolveAccount, brl, num, sendWa, firstName, company } from "./ops-ui.js";
import { nicheClasses } from "./attendance.js";

export const STUDENT_STATUS = {
  interessado: { label: "Interessado", cls: "warn" }, ativo: { label: "Ativo", cls: "ok" }, trancado: { label: "Trancado", cls: "" },
  transferido: { label: "Transferido", cls: "" }, concluido: { label: "Concluiu", cls: "" }
};
const SHIFT = { manha: "Manhã", tarde: "Tarde", integral: "Integral", noite: "Noite" };
let flt = { status: "ativo", turma: "", q: "" };

export function nicheStudents() {
  const ids = new Set(state.accounts.filter(a => a.niche === state.activeNiche).map(a => a.id));
  return items("students").filter(s => ids.has(s.account_id));
}
export function accountStudents(accId) { return items("students").filter(s => s.account_id === accId); }
function studentCharges(s) { return state.charges.filter(c => c.student_id === s.id); }
function nextOpen(s) { return studentCharges(s).filter(c => ["aberta", "vencida"].includes(chargeStatus(c))).sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)))[0] || null; }
function turmaOf(s) { const c = s.class_id && itemById("classes", s.class_id); return c ? c.name : ([s.grade, s.class_name].filter(Boolean).join(" · ") || "Sem turma"); }

export function renderAlunos(el, ctx) {
  const n = niche();
  const all = nicheStudents();
  const turmas = Array.from(new Set(all.map(turmaOf))).sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true }));
  const q = flt.q.trim().toLowerCase();
  const list = all.filter(s => (flt.status === "todos" || (flt.status === "saiu" ? ["transferido", "concluido", "trancado"].includes(s.status) : s.status === flt.status))
    && (!flt.turma || turmaOf(s) === flt.turma)
    && (!q || (s.name + " " + ((accountById(s.account_id) || {}).name || "")).toLowerCase().includes(q)))
    .sort((a, b) => turmaOf(a).localeCompare(turmaOf(b), "pt-BR", { numeric: true }) || a.name.localeCompare(b.name));
  const ativos = all.filter(s => s.status === "ativo");
  const overdueStudents = ativos.filter(s => studentCharges(s).some(c => chargeStatus(c) === "vencida"));
  const month = todayIso().slice(0, 7);
  const monthly = ativos.reduce((t, s) => t + studentCharges(s).filter(c => String(c.due_date).slice(0, 7) === month && c.status !== "cancelada").reduce((x, c) => x + num(c.amount), 0), 0);
  const semMensalidade = ativos.filter(s => !studentCharges(s).some(c => String(c.due_date) >= todayIso() && c.status !== "cancelada"));
  el.innerHTML = `
    <div class="page-head"><div><h1>Alunos</h1><p>Alunos de ${esc(n.name)} ligados ao responsável financeiro (a família). Mensalidades por aluno, turmas e rematrícula.</p></div>
      <div class="row"><button class="btn" id="stCsv">${ic("download")}Exportar</button><button class="btn" id="stRem">${ic("swap")}Rematrícula</button><button class="btn pri" id="stNew">${ic("plus")}Novo aluno</button></div></div>
    <div class="metrics">
      <div class="metric"><div class="l">Alunos ativos</div><div class="v">${ativos.length}</div><div class="s">${turmas.length} ${turmas.length === 1 ? "turma" : "turmas"}</div></div>
      <div class="metric"><div class="l">Interessados</div><div class="v">${all.filter(s => s.status === "interessado").length}</div><div class="s">ainda não matriculados</div></div>
      <div class="metric"><div class="l">Mensalidades do mês</div><div class="v">${moneyShort(monthly)}</div><div class="s">alunos ativos</div></div>
      <div class="metric"><div class="l">Com atraso</div><div class="v ${overdueStudents.length ? "bad" : ""}">${overdueStudents.length}</div><div class="s">${semMensalidade.length} ativos sem mensalidade futura</div></div>
    </div>
    <section class="panel" style="margin-top:16px"><div class="panel-h wrap"><h3>Lista</h3>
      <div class="row" style="gap:8px"><div class="seg">${[["ativo", "Ativos"], ["interessado", "Interessados"], ["saiu", "Saíram"], ["todos", "Todos"]].map(([k, l]) => `<button class="${flt.status === k ? "on" : ""}" data-sf="${k}">${l}</button>`).join("")}</div>
      <select class="input" id="stTurma" style="width:170px;height:30px"><option value="">Todas as turmas</option>${turmas.map(t => `<option ${flt.turma === t ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>
      <input class="input" id="stQ" placeholder="Buscar aluno ou família" value="${esc(flt.q)}" style="width:190px;height:30px"></div></div>
      <div class="panel-b flush">${list.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Aluno</th><th>Turma</th><th>Responsável</th><th>Situação</th><th>Próxima mensalidade</th><th></th></tr></thead><tbody>
        ${list.map(s => { const a = accountById(s.account_id); const no = nextOpen(s); const late = no && chargeStatus(no) === "vencida"; const S = STUDENT_STATUS[s.status] || STUDENT_STATUS.ativo;
          return `<tr><td><a href="#" data-se="${s.id}">${esc(s.name)}</a>${s.guardian_consent_at ? "" : ' <span class="tag warn" title="Falta registrar o consentimento do responsável (LGPD art. 14)">sem consentimento</span>'}${s.shift ? `<div class="small faint">${esc(SHIFT[s.shift] || s.shift)}</div>` : ""}</td><td>${esc(turmaOf(s))}</td>
            <td>${a ? `<a href="#" data-open="${a.id}">${esc(a.contact_name || a.name)}</a>` : '<span class="faint">Sem responsável</span>'}</td><td><span class="tag ${S.cls}">${S.label}</span></td>
            <td class="num">${no ? `${brl(no.amount)} <span class="small ${late ? "bad-t" : "faint"}">${esc(fmtDate(no.due_date))}</span>` : (s.status === "ativo" ? '<span class="faint">nenhuma em aberto</span>' : "")}</td>
            <td class="r nowrap"><button class="btn sm" data-ser="${s.id}">${ic("calendar")}Mensalidades</button><button class="icon-btn wa" data-swa="${s.id}" title="WhatsApp do responsável" aria-label="WhatsApp do responsável">${ic("chat")}</button></td></tr>`; }).join("")}</tbody></table></div>`
        : `<div class="empty">${all.length ? "Ninguém neste filtro." : "Nenhum aluno ainda. Cadastre o aluno e ligue ao responsável financeiro (a família). Quem veio pela captação já está em Contas: abra a família e use a aba Alunos."}</div>`}</div></section>
    <section class="panel" style="margin-top:16px"><div class="panel-h"><h3>Regras</h3></div><div class="panel-b prose small"><p>Lei 9.870/1999, art. 6º: a inadimplência não permite suspender provas, reter documentos ou aplicar penalidade pedagógica. Cobrança só com o responsável financeiro.</p></div></section>`;
  $("#stNew", el).onclick = () => studentModal(null, {}, ctx);
  $("#stRem", el).onclick = () => rematricula(ctx);
  $("#stCsv", el).onclick = () => exportStudents(list);
  $$("[data-sf]", el).forEach(b => b.onclick = () => { flt.status = b.dataset.sf; ctx.render(); });
  $("#stTurma", el).onchange = e => { flt.turma = e.target.value; ctx.render(); };
  const qi = $("#stQ", el); qi.oninput = () => { flt.q = qi.value; clearTimeout(qi._t); qi._t = setTimeout(() => { ctx.render(); const x = $("#stQ"); if (x) { x.focus(); x.setSelectionRange(x.value.length, x.value.length); } }, 250); };
  bindStudentRows(el, ctx);
}

function bindStudentRows(el, ctx) {
  $$("[data-se]", el).forEach(b => b.onclick = e => { e.preventDefault(); studentModal(b.dataset.se, {}, ctx); });
  $$("[data-open]", el).forEach(b => b.onclick = e => { e.preventDefault(); ctx.openAccount(b.dataset.open); });
  $$("[data-ser]", el).forEach(b => b.onclick = () => seriesForStudent(itemById("students", b.dataset.ser), ctx));
  $$("[data-swa]", el).forEach(b => b.onclick = () => { const s = itemById("students", b.dataset.swa); const a = s && accountById(s.account_id);
    if (a && sendWa(a, `Olá, ${firstName(a.contact_name) || firstName(a.name) || "tudo bem"}! Aqui é da ${company()}, sobre ${s.name}.`, "WhatsApp sobre " + s.name)) toast("Registrado na ficha da família."); });
}

export function studentModal(id, prefill, ctx) {
  const ex = id ? itemById("students", id) : null;
  const s = ex || Object.assign({ name: "", grade: "", class_name: "", shift: "", status: "ativo", birth_date: "", enrolled_at: todayIso(), notes: "" }, prefill);
  const grades = Array.from(new Set(items("students").map(x => x.grade).filter(Boolean))).sort();
  const m = openModal({ title: ex ? s.name : "Novo aluno", size: "sm", body: `<div class="stack">
    ${accountPicker("stAcc", s.account_id, "Responsável financeiro (família)")}
    <div class="field"><label class="f" for="stName">Nome do aluno</label><input class="input" id="stName" value="${esc(s.name)}"></div>
    <div class="grid g3"><div class="field"><label class="f" for="stGrade">Série / ano</label><input class="input" id="stGrade" list="dlGrades" value="${esc(s.grade || "")}"><datalist id="dlGrades">${grades.map(g => `<option value="${esc(g)}">`).join("")}</datalist></div>
      <div class="field"><label class="f" for="stClass">Turma</label><input class="input" id="stClass" value="${esc(s.class_name || "")}" placeholder="A, B…"></div>
      <div class="field"><label class="f" for="stShift">Turno</label><select class="input" id="stShift"><option value="">—</option>${Object.entries(SHIFT).map(([k, l]) => `<option value="${k}" ${s.shift === k ? "selected" : ""}>${l}</option>`).join("")}</select></div></div>
    <div class="grid g3"><div class="field"><label class="f" for="stBirth">Nascimento</label><input class="input" id="stBirth" type="date" value="${esc(s.birth_date || "")}"></div>
      <div class="field"><label class="f" for="stEnr">Matrícula em</label><input class="input" id="stEnr" type="date" value="${esc(s.enrolled_at || "")}"></div>
      <div class="field"><label class="f" for="stSt">Situação</label><select class="input" id="stSt">${Object.entries(STUDENT_STATUS).map(([k, v]) => `<option value="${k}" ${s.status === k ? "selected" : ""}>${v.label}</option>`).join("")}</select></div></div>
    <div class="field"><label class="f" for="stClassId">Turma da chamada</label><select class="input" id="stClassId"><option value="">Sem turma</option>${nicheClasses().filter(c => c.active !== false || c.id === s.class_id).map(c => `<option value="${c.id}" ${s.class_id === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select><div class="hint">Turmas são criadas em Turmas e presença.</div></div>
    <div class="consent-box"><label class="check-row"><input type="checkbox" id="stConsent" ${s.guardian_consent_at ? "checked" : ""}> <span>O responsável autorizou o uso dos dados do aluno para matrícula, frequência e comunicação da escola.</span></label>
      <div class="field" style="margin-top:6px"><label class="f" for="stConsentBy">Quem autorizou (pai, mãe ou responsável legal)</label><input class="input" id="stConsentBy" value="${esc(s.guardian_consent_by || "")}"></div>
      <div class="hint">LGPD art. 14, §1º: dado de criança exige consentimento específico e em destaque de pelo menos um dos pais ou do responsável legal. ${s.guardian_consent_at ? "Registrado em " + esc(fmtDate(String(s.guardian_consent_at).slice(0, 10))) + "." : "Ainda não registrado."}</div></div>
    <div class="field"><label class="f" for="stNotes">Observações (saúde, autorizações de saída, etc.)</label><textarea class="input" id="stNotes" rows="2">${esc(s.notes || "")}</textarea><div class="hint">Dado de criança: guarde só o necessário. Não coloque diagnóstico médico aqui.</div></div>
  </div>`, footer: `${ex ? `<button class="btn danger" id="stDel">Excluir</button><button class="btn" id="stSer">${ic("calendar")}Mensalidades</button><div class="grow"></div>` : ""}<button class="btn pri" id="stOk">Salvar</button>` });
  bindAccountPicker(m, "stAcc");
  $("#stOk", m).onclick = () => {
    const name = $("#stName", m).value.trim(); if (name.length < 2) return toast("Informe o nome do aluno.");
    const accId = resolveAccount(m, "stAcc", { stage: 5 }); if (!accId) return;
    const st = $("#stSt", m).value;
    const d = { account_id: accId, name, grade: $("#stGrade", m).value.trim(), class_name: $("#stClass", m).value.trim(), shift: $("#stShift", m).value || null,
      birth_date: $("#stBirth", m).value || null, enrolled_at: $("#stEnr", m).value || null, status: st, notes: $("#stNotes", m).value.trim() };
    if (["transferido", "concluido", "trancado"].includes(st) && !(ex && ex.left_at)) d.left_at = todayIso();
    d.class_id = $("#stClassId", m).value || null;
    const consent = $("#stConsent", m).checked, by = $("#stConsentBy", m).value.trim();
    if (consent && by.length < 3) return toast("Informe quem autorizou (nome do responsável).");
    if (consent) { d.guardian_consent_by = by; if (!(ex && ex.guardian_consent_at)) d.guardian_consent_at = new Date().toISOString(); }
    else { d.guardian_consent_at = null; d.guardian_consent_by = null; }
    const saved = putItem("students", Object.assign(ex ? { id: ex.id } : { custom: {} }, d));
    const fam = accountById(accId);
    if (fam && st === "ativo" && fam.stage > 0 && fam.stage < 6) upsertAccount({ id: fam.id, stage: 6, won_at: new Date().toISOString() });
    m.close(); toast("Aluno salvo."); ctx.render();
    if (!ex && st === "ativo" && !studentCharges(saved).length) seriesForStudent(saved, ctx);
  };
  if (ex) {
    $("#stDel", m).onclick = async () => { if (await confirmBox("Excluir o aluno? As mensalidades continuam na família. Se ele saiu da escola, prefira mudar a situação.", "Excluir", true)) { delItem("students", ex.id); m.close(); ctx.render(); } };
    $("#stSer", m).onclick = () => { m.close(); seriesForStudent(ex, ctx); };
  }
}

/** Gera as mensalidades do aluno (cobradas do responsável). */
export function seriesForStudent(s, ctx) {
  if (!s) return;
  const a = accountById(s.account_id);
  const last = studentCharges(s).sort((x, y) => String(y.due_date).localeCompare(String(x.due_date)))[0];
  const next = new Date(); next.setMonth(next.getMonth() + 1);
  const fm = next.getFullYear() + "-" + String(next.getMonth() + 1).padStart(2, "0");
  const open = studentCharges(s).filter(c => ["aberta", "vencida"].includes(chargeStatus(c)));
  const m = openModal({ title: "Mensalidades de " + s.name, size: "sm", body: `<div class="stack">
    <div class="muted small">Cobradas de ${esc(a ? (a.contact_name || a.name) : "—")}. ${open.length ? open.length + " em aberto agora." : "Nenhuma em aberto."}</div>
    <div class="grid g2"><div class="field"><label class="f" for="msAmt">Valor da parcela (R$)</label><input class="input" id="msAmt" type="number" min="0" step="0.01" value="${last ? esc(last.amount) : ""}"></div>
      <div class="field"><label class="f" for="msDay">Dia do vencimento</label><input class="input" id="msDay" type="number" min="1" max="28" value="${last ? Number(String(last.due_date).slice(8, 10)) || 10 : 10}"></div></div>
    <div class="grid g2"><div class="field"><label class="f" for="msFirst">Primeiro mês</label><input class="input" id="msFirst" type="month" value="${fm}"></div>
      <div class="field"><label class="f" for="msCount">Parcelas</label><input class="input" id="msCount" type="number" min="1" max="24" value="12"></div></div>
    <div class="field"><label class="f" for="msDesc">Descrição</label><input class="input" id="msDesc" value="${esc("Mensalidade " + s.name)}"></div>
    <div class="hint">Lei 9.870/1999: anuidade em 12 ou 6 parcelas iguais, ou outro plano que não passe do valor total. As parcelas aparecem em Cobranças e na régua de lembretes.</div></div>`,
    footer: `<button class="btn pri" id="msOk">Gerar parcelas</button>` });
  $("#msOk", m).onclick = () => {
    const o = { niche: a ? a.niche : state.activeNiche, account_id: s.account_id, student_id: s.id, description: $("#msDesc", m).value.trim(), amount: num($("#msAmt", m).value),
      dueDay: num($("#msDay", m).value), firstMonth: $("#msFirst", m).value, count: Math.round(num($("#msCount", m).value)), method: "pix" };
    if (!o.account_id) return toast("Aluno sem responsável.");
    if (!(o.amount > 0)) return toast("Informe o valor da parcela.");
    if (!(o.count >= 1 && o.count <= 24)) return toast("Use de 1 a 24 parcelas.");
    if (!/^\d{4}-\d{2}$/.test(o.firstMonth)) return toast("Informe o primeiro mês.");
    const out = createSeries(o); m.close(); toast(out.length + " parcelas geradas para " + s.name + "."); ctx.render();
  };
}

function rematricula(ctx) {
  const y = new Date().getFullYear() + (new Date().getMonth() >= 6 ? 1 : 0);
  const ativos = nicheStudents().filter(s => s.status === "ativo");
  const pend = ativos.filter(s => !studentCharges(s).some(c => String(c.due_date) >= y + "-01-01" && c.status !== "cancelada"));
  const m = openModal({ title: "Rematrícula " + y, size: "sm", body: `<div class="stack">
    <p style="margin:0">${pend.length} de ${ativos.length} alunos ativos ainda não têm mensalidade de ${y}.</p>
    <p class="muted small" style="margin:0">Cria uma tarefa "Rematrícula ${y}" para cada família (sem duplicar), com a mensagem pronta no WhatsApp na ficha. Depois, gere as mensalidades de quem confirmar.</p></div>`,
    footer: `<button class="btn pri" id="rmOk" ${pend.length ? "" : "disabled"}>Criar ${pend.length} tarefas</button>` });
  $("#rmOk", m).onclick = () => {
    const fams = new Set(); pend.forEach(s => { if (!fams.has(s.account_id)) { fams.add(s.account_id); ensureTask(s.account_id, "Rematrícula " + y, 0, "WhatsApp"); } });
    m.close(); toast(fams.size + " tarefas de rematrícula criadas em Hoje."); ctx.render();
  };
}

function exportStudents(list) {
  const head = ["aluno", "serie", "turma", "turno", "situacao", "nascimento", "matricula", "responsavel", "whatsapp"];
  const rows = list.map(s => { const a = accountById(s.account_id) || {}; return [s.name, s.grade || "", s.class_name || "", SHIFT[s.shift] || "", (STUDENT_STATUS[s.status] || {}).label || s.status, s.birth_date || "", s.enrolled_at || "", a.contact_name || a.name || "", a.phone || ""]; });
  download("alunos-" + todayIso() + ".csv", "﻿" + [head, ...rows].map(r => r.map(v => csvCell(v, ";")).join(";")).join("\r\n"), "text/csv;charset=utf-8");
}

/** Aba "Alunos" na ficha da família. */
export function paneStudents(m, a, ctx) {
  const el = $('[data-pane="alunos"]', m);
  const list = accountStudents(a.id);
  const rerender = () => paneStudents(m, a, ctx);
  const sub = Object.assign({}, ctx, { render: () => { ctx.render(); rerender(); } });
  el.innerHTML = `<div class="stack"><div class="row"><button class="btn pri" id="psNew">${ic("plus")}Adicionar aluno</button></div>
    ${list.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Aluno</th><th>Turma</th><th>Situação</th><th></th></tr></thead><tbody>
      ${list.map(s => { const S = STUDENT_STATUS[s.status] || STUDENT_STATUS.ativo; return `<tr><td><a href="#" data-se="${s.id}">${esc(s.name)}</a></td><td>${esc(turmaOf(s))}</td><td><span class="tag ${S.cls}">${S.label}</span></td><td class="r"><button class="btn sm" data-ser="${s.id}">${ic("calendar")}Mensalidades</button></td></tr>`; }).join("")}</tbody></table></div>`
      : '<div class="empty">Nenhum aluno nesta família.</div>'}</div>`;
  $("#psNew", el).onclick = () => studentModal(null, { account_id: a.id }, sub);
  bindStudentRows(el, sub);
}
