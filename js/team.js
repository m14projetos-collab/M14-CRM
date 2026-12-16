// M14 CRM — Equipe: funcionários e colaboradores da empresa (todos os nichos).
// Cadastro, função, vínculo (CLT, PJ...), carga horária, turmas que dá aula. Sem salário: folha fica com o contador.
// O acesso ao sistema (login) é ligado no banco pelo dono (m14_admin_link_staff); o papel "professor" só vê as próprias turmas.
import { state, items, itemById, putItem, delItem, todayIso, onlyDigits, sync } from "./store.js";
import { esc, $, $$, fmtDate, toast, openModal, confirmBox, ic, download, csvCell } from "./ui.js";
import { num } from "./ops-ui.js";
import { renderAccess, inviteModal } from "./access.js";
import { CARGOS, cargosOf } from "./permissoes.js";

/** Todos os cargos conhecidos (para exibir fichas antigas); o formulário e o filtro mostram só os do nicho (permissoes.js). */
export const JOBS = Object.fromEntries(Object.entries(CARGOS).map(([k, v]) => [k, v.label]));
function jobsHere(extra) { const l = cargosOf(state.activeNiche); if (extra && !l.some(([k]) => k === extra)) l.push([extra, JOBS[extra] || extra]); return l; }
export const CONTRACTS = { clt: "CLT", pj: "PJ", estagio: "Estágio", horista: "Horista", autonomo: "Autônomo", voluntario: "Voluntário" };
let flt = { status: "ativos", job: "" };

/** Registros da empresa no nicho ativo. Sem nicho (vieram do banco) aparecem em todos. */
export function scoped(name) { return items(name).filter(x => !x.niche || x.niche === state.activeNiche); }
export function nicheStaff() { return scoped("staff"); }
export function teachers() { return nicheStaff().filter(s => s.active !== false && (s.job === "professor" || s.job === "coordenacao")); }
function classesOf(staffId) { return scoped("classes").filter(c => c.teacher_id === staffId && c.active !== false); }

export function renderEquipe(el, ctx) {
  const all = nicheStaff();
  const list = all.filter(s => (flt.status === "todos" || (flt.status === "ativos" ? s.active !== false : s.active === false)) && (!flt.job || s.job === flt.job))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  const ativos = all.filter(s => s.active !== false);
  const hours = ativos.reduce((t, s) => t + num(s.weekly_hours), 0);
  const byContract = {}; ativos.forEach(s => { const k = CONTRACTS[s.contract] || "Sem vínculo"; byContract[k] = (byContract[k] || 0) + 1; });
  const semContato = ativos.filter(s => !onlyDigits(s.phone) && !s.email).length;
  el.innerHTML = `
    <div class="page-head"><div><h1>Equipe</h1><p>Funcionários e colaboradores: função, vínculo, carga horária e turmas. O acesso de cada pessoa ao sistema é ligado pelo dono da conta.</p></div>
      <div class="row"><button class="btn" id="tmCsv">${ic("download")}Exportar</button><button class="btn pri" id="tmNew">${ic("plus")}Novo funcionário</button></div></div>
    <div class="metrics">
      <div class="metric"><div class="l">Ativos</div><div class="v">${ativos.length}</div><div class="s">${all.length - ativos.length} desligados</div></div>
      <div class="metric"><div class="l">Horas por semana</div><div class="v">${hours ? hours.toLocaleString("pt-BR") : "—"}</div><div class="s">soma da carga contratada</div></div>
      <div class="metric"><div class="l">Vínculos</div><div class="v small-v">${Object.keys(byContract).length ? Object.entries(byContract).map(([k, v]) => `${v} ${esc(k)}`).join(" · ") : "—"}</div><div class="s">ativos por tipo de contrato</div></div>
      <div class="metric"><div class="l">Sem contato</div><div class="v ${semContato ? "warn-t" : ""}">${semContato}</div><div class="s">sem telefone e sem e-mail</div></div>
    </div>
    <section class="panel" style="margin-top:16px"><div class="panel-h wrap"><h3>Pessoas</h3>
      <div class="row" style="gap:8px"><div class="seg">${[["ativos", "Ativos"], ["desligados", "Desligados"], ["todos", "Todos"]].map(([k, l]) => `<button class="${flt.status === k ? "on" : ""}" data-tf="${k}">${l}</button>`).join("")}</div>
      <select class="input" id="tmJob" style="width:180px;height:30px"><option value="">Todas as funções</option>${jobsHere(flt.job).map(([k, l]) => `<option value="${k}" ${flt.job === k ? "selected" : ""}>${l}</option>`).join("")}</select></div></div>
      <div class="panel-b flush">${list.length ? `<div class="tbl-wrap"><table class="tbl" id="tmTable"><thead><tr><th>Nome</th><th>Função</th><th>Vínculo</th><th class="num">Horas/sem.</th><th>Desde</th><th>Turmas</th><th></th></tr></thead><tbody>
        ${list.map(s => { const cl = classesOf(s.id);
          return `<tr class="${s.active === false ? "dim" : ""}"><td><a href="#" data-te="${s.id}">${esc(s.name)}</a>${s.email ? `<div class="small faint">${esc(s.email)}</div>` : ""}</td>
            <td>${esc(JOBS[s.job] || s.job || "—")}</td><td>${esc(CONTRACTS[s.contract] || "—")}</td><td class="num">${s.weekly_hours ? esc(s.weekly_hours) : "—"}</td>
            <td>${s.hired_at ? esc(fmtDate(s.hired_at)) : "—"}${s.active === false && s.left_at ? `<div class="small faint">saiu ${esc(fmtDate(s.left_at))}</div>` : ""}</td>
            <td>${cl.length ? cl.map(c => `<span class="tag">${esc(c.name)}</span>`).join(" ") : '<span class="faint">—</span>'}</td>
            <td class="r nowrap">${sync.user && ["owner", "admin"].includes(sync.role) && s.active !== false ? `<button class="btn sm ghost" data-tacc="${s.id}">Dar acesso</button>` : ""}${onlyDigits(s.phone) ? `<a class="icon-btn wa" href="https://wa.me/${waNum(s.phone)}" target="_blank" rel="noopener" title="WhatsApp" aria-label="WhatsApp de ${esc(s.name)}">${ic("chat")}</a>` : ""}</td></tr>`; }).join("")}</tbody></table></div>`
        : `<div class="empty">${all.length ? "Ninguém neste filtro." : "Nenhum funcionário ainda. Cadastre professores, técnicos e equipe administrativa para organizar turmas, agenda e acessos."}</div>`}</div></section>
    <section class="panel" style="margin-top:16px"><div class="panel-h"><h3>Acessos ao sistema</h3>${sync.user && ["owner", "admin"].includes(sync.role) ? `<button class="btn pri sm" id="tmInvite">${ic("plus")}Convidar pessoa</button>` : ""}</div><div id="tmAccess" class="panel-b flush"></div></section>
    <section class="panel" style="margin-top:16px"><div class="panel-h"><h3>Privacidade</h3></div><div class="panel-b prose small">
      <p>Cada pessoa da equipe pode ter login próprio. Professor vê só as turmas dele, os alunos dessas turmas e a chamada; não vê financeiro, cobranças nem contas. O dono e o administrador veem tudo da empresa.</p>
      <p>Guarde só o necessário (LGPD): nome, função, contato de trabalho e vínculo. Salário, documentos e dados de saúde ficam fora daqui.</p></div></section>`;
  $("#tmNew", el).onclick = () => staffModal(null, ctx);
  $("#tmCsv", el).onclick = () => exportStaff(list);
  $$("[data-tf]", el).forEach(b => b.onclick = () => { flt.status = b.dataset.tf; ctx.render(); });
  $("#tmJob", el).onchange = e => { flt.job = e.target.value; ctx.render(); };
  $$("[data-te]", el).forEach(b => b.onclick = e => { e.preventDefault(); staffModal(b.dataset.te, ctx); });
  renderAccess($("#tmAccess", el), ctx, all);
  const iv = $("#tmInvite", el); if (iv) iv.onclick = () => inviteModal(ctx, all);
  $$("[data-tacc]", el).forEach(b => b.onclick = () => { const st = itemById("staff", b.dataset.tacc) || {};
    inviteModal(ctx, all, { email: st.email || "", staffId: st.id, role: st.job === "professor" ? "professor" : "member", cargo: st.job === "professor" ? "" : st.job }); });
}
function waNum(p) { let d = onlyDigits(p); if (d.length <= 11) d = "55" + d.replace(/^0+/, ""); return d; }

export function staffModal(id, ctx, prefill) {
  const ex = id ? itemById("staff", id) : null;
  const s = ex || Object.assign({ name: "", job: (cargosOf(state.activeNiche)[0] || ["outro"])[0], contract: "clt", weekly_hours: "", email: "", phone: "", hired_at: todayIso(), active: true, notes: "" }, prefill || {});
  const m = openModal({ title: ex ? s.name : "Novo funcionário", size: "sm", body: `<div class="stack">
    <div class="field"><label class="f" for="sfName">Nome</label><input class="input" id="sfName" value="${esc(s.name)}"></div>
    <div class="grid g2"><div class="field"><label class="f" for="sfJob">Função</label><select class="input" id="sfJob">${jobsHere(s.job).map(([k, l]) => `<option value="${k}" ${s.job === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div class="field"><label class="f" for="sfContract">Vínculo</label><select class="input" id="sfContract"><option value="">—</option>${Object.entries(CONTRACTS).map(([k, l]) => `<option value="${k}" ${s.contract === k ? "selected" : ""}>${l}</option>`).join("")}</select></div></div>
    <div class="grid g2"><div class="field"><label class="f" for="sfEmail">E-mail de trabalho</label><input class="input" id="sfEmail" type="email" value="${esc(s.email || "")}"><div class="hint">O mesmo e-mail do login, se a pessoa for usar o sistema.</div></div>
      <div class="field"><label class="f" for="sfPhone">WhatsApp</label><input class="input" id="sfPhone" inputmode="tel" value="${esc(s.phone || "")}"></div></div>
    <div class="grid g3"><div class="field"><label class="f" for="sfHours">Horas/semana</label><input class="input" id="sfHours" type="number" min="0" max="80" value="${esc(s.weekly_hours ?? "")}"></div>
      <div class="field"><label class="f" for="sfHired">Admissão</label><input class="input" id="sfHired" type="date" value="${esc(s.hired_at || "")}"></div>
      <div class="field"><label class="f" for="sfActive">Situação</label><select class="input" id="sfActive"><option value="1" ${s.active !== false ? "selected" : ""}>Ativo</option><option value="0" ${s.active === false ? "selected" : ""}>Desligado</option></select></div></div>
    <div class="field"><label class="f" for="sfNotes">Observações</label><textarea class="input" id="sfNotes" rows="2">${esc(s.notes || "")}</textarea><div class="hint">Sem salário, documentos ou saúde aqui.</div></div>
  </div>`, footer: `${ex ? `<button class="btn danger" id="sfDel">Excluir</button><div class="grow"></div>` : ""}<button class="btn pri" id="sfOk">Salvar</button>` });
  $("#sfOk", m).onclick = () => {
    const name = $("#sfName", m).value.trim(); if (name.length < 2) return toast("Informe o nome.");
    const email = $("#sfEmail", m).value.trim(); if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast("E-mail inválido.");
    const h = $("#sfHours", m).value; if (h !== "" && !(num(h) >= 0 && num(h) <= 80)) return toast("Horas por semana: de 0 a 80.");
    const active = $("#sfActive", m).value === "1";
    const d = { name, job: $("#sfJob", m).value, contract: $("#sfContract", m).value || null, email: email || null, phone: $("#sfPhone", m).value.trim() || null,
      weekly_hours: h === "" ? null : num(h), hired_at: $("#sfHired", m).value || null, active, notes: $("#sfNotes", m).value.trim() };
    if (!active && !(ex && ex.left_at)) d.left_at = todayIso();
    if (active) d.left_at = null;
    putItem("staff", Object.assign(ex ? { id: ex.id } : { niche: state.activeNiche }, d));
    m.close(); toast("Funcionário salvo."); ctx.render();
  };
  if (ex) $("#sfDel", m).onclick = async () => {
    const cl = classesOf(ex.id);
    if (await confirmBox(`Excluir ${ex.name}? ${cl.length ? "As turmas dele ficam sem professor. " : ""}Se a pessoa saiu, prefira "Desligado" para manter o histórico da chamada.`, "Excluir", true)) {
      cl.forEach(c => putItem("classes", { id: c.id, teacher_id: null }));
      delItem("staff", ex.id); m.close(); ctx.render();
    }
  };
}

function exportStaff(list) {
  const head = ["nome", "funcao", "vinculo", "horas_semana", "email", "whatsapp", "admissao", "desligamento", "situacao", "turmas"];
  const rows = list.map(s => [s.name, JOBS[s.job] || s.job || "", CONTRACTS[s.contract] || "", s.weekly_hours ?? "", s.email || "", s.phone || "", s.hired_at || "", s.left_at || "",
    s.active === false ? "Desligado" : "Ativo", classesOf(s.id).map(c => c.name).join(", ")]);
  download("equipe-" + todayIso() + ".csv", "﻿" + [head, ...rows].map(r => r.map(v => csvCell(v, ";")).join(";")).join("\r\n"), "text/csv;charset=utf-8");
}
