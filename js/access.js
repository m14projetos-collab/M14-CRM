// M14 CRM — Acessos: login da equipe por papel (convites) e cadastro de empresas pelo Hub do Michel.
// Tudo passa por funções do banco com RLS (migração 08). Nenhuma chave secreta no navegador.
import { sync, state, getNiche } from "./store.js";
import { esc, $, $$, toast, openModal, confirmBox, ic, fmtDate } from "./ui.js";
import { NICHES } from "./niches.js";
import { AREAS, LEVELS, CARGOS, cargosOf, cargoLabel, defaultPerms, areasOf } from "./permissoes.js";
import { HEX, brandTokens, readLogo } from "./theme.js";

export const ROLES = {
  owner: "Dono",
  admin: "Administrador",
  member: "Equipe (inclui técnicos)",
  professor: "Professor(a)"
};
export const ROLE_HELP = {
  admin: "vê e altera tudo da empresa, convida pessoas",
  member: "trabalha nos clientes, agenda e cobranças; não muda papéis",
  professor: "vê só as próprias turmas, alunos dessas turmas e a chamada"
};
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function appUrl() { return location.origin + location.pathname; }

/** Texto para mandar à pessoa convidada (WhatsApp ou e-mail). Não contém senha nem link mágico. */
export function inviteText(email, role, org) {
  return `Olá! Você foi convidado(a) para acessar ${org || "o M14 CRM"} como ${ROLES[role] || role}.\n\n` +
    `1. Abra ${appUrl()}\n2. Clique em "Primeiro acesso" e crie sua senha usando este e-mail: ${email}\n3. Confirme pelo link que chega no e-mail e entre.\n\nO convite vale 14 dias.`;
}
function shareBox(text, email) {
  return `<div class="stack"><div class="hint">Convite registrado. Envie a mensagem abaixo para a pessoa. Ela cria a própria senha; você nunca precisa saber.</div>
    <textarea class="input" rows="8" readonly id="shTxt">${esc(text)}</textarea>
    <div class="row"><a class="btn" href="https://wa.me/?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">${ic("chat")}WhatsApp</a>
      <a class="btn" href="mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent("Seu acesso ao sistema")}&body=${encodeURIComponent(text)}">${ic("mail")}E-mail</a>
      <button class="btn" id="shCopy">Copiar</button></div></div>`;
}
function wireShare(m) {
  const b = $("#shCopy", m); if (b) b.onclick = () => { const t = $("#shTxt", m); t.select(); navigator.clipboard ? navigator.clipboard.writeText(t.value).then(() => toast("Copiado.")) : document.execCommand("copy"); };
}
function errMsg(e) {
  const m = (e && (e.message || e.details)) || String(e);
  if (/duplicate|unique/i.test(m)) return "Já existe um convite pendente para este e-mail.";
  if (e && e.code === "42501") return "Seu login não tem permissão para isso.";
  return m;
}


// ------------------------------------------------------------------ matriz de permissões (cargo + área x nível)
function matrixHtml(perms, nicheObj) {
  const areas = areasOf(nicheObj);
  return `<div class="tbl-wrap"><table class="tbl" id="pmTable"><thead><tr><th>Área</th>${Object.entries(LEVELS).map(([k, l]) => `<th class="c">${l}</th>`).join("")}</tr></thead><tbody>
    ${areas.map(a => `<tr><td><b>${esc(AREAS[a].label)}</b><div class="small faint">${esc(AREAS[a].desc)}</div></td>${Object.keys(LEVELS).map(k => `<td class="c"><input type="radio" name="pm_${a}" value="${k}" ${((perms || {})[a] || "none") === k ? "checked" : ""} aria-label="${esc(AREAS[a].label)}: ${esc(LEVELS[k])}"></td>`).join("")}</tr>`).join("")}</tbody></table></div>
    <div class="small faint" style="margin-top:6px">O banco aplica estas regras: quem não tem acesso não recebe os dados, mesmo que tente abrir por outro caminho. Dono e administrador sempre veem tudo.</div>`;
}
function readMatrix(m, nicheObj) {
  const out = {};
  Object.keys(AREAS).forEach(a => { out[a] = "none"; });
  areasOf(nicheObj).forEach(a => { const r = m.querySelector(`input[name="pm_${a}"]:checked`); out[a] = r ? r.value : "none"; });
  return out;
}
function setMatrix(m, perms) { Object.keys(AREAS).forEach(a => { const r = m.querySelector(`input[name="pm_${a}"][value="${(perms || {})[a] || "none"}"]`); if (r) r.checked = true; }); }
function cargoSelect(id, nicheId, cur) {
  return `<select class="input" id="${id}"><option value="">Sem cargo definido</option>${cargosOf(nicheId).map(([k, l]) => `<option value="${k}" ${cur === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
}

/** Modal de acesso de uma pessoa: cargo + o que ela pode ver e alterar. */
export function accessModal(ctx, mem) {
  const n = getNiche(state.activeNiche);
  const cur = mem.perms || defaultPerms(mem.cargo);
  const m = openModal({ title: "Acesso de " + (mem.email || "pessoa") + (mem.matricula ? " · matrícula " + mem.matricula : ""), body: `<div class="stack">
    <div class="field"><label class="f" for="acCargo">Cargo</label>${cargoSelect("acCargo", state.activeNiche, mem.cargo)}
      <div class="small faint">Escolher o cargo preenche as permissões sugeridas abaixo. Você pode ajustar cada área.</div></div>
    ${matrixHtml(cur, n)}</div>`,
    footer: `<button class="btn pri" id="acSave">Salvar acesso</button>` });
  $("#acCargo", m).onchange = e => { if (e.target.value) setMatrix(m, defaultPerms(e.target.value)); };
  $("#acSave", m).onclick = async () => {
    try { await sync.setMemberAccess(mem.user_id, $("#acCargo", m).value, readMatrix(m, n)); toast("Acesso salvo."); cache = null; m.close(); ctx.render(); }
    catch (e) { toast(errMsg(e)); }
  };
}

// ------------------------------------------------------------------ Equipe › Acessos ao sistema
let cache = null, loading = false, lastErr = "";
export function resetAccess() { cache = null; lastErr = ""; }
function canManage() { return !!(sync.user && ["owner", "admin"].includes(sync.role)); }

async function load(ctx) {
  if (loading) return; loading = true; lastErr = "";
  try { const [members, invites] = await Promise.all([sync.orgMembers(), sync.listInvites()]); cache = { members: members || [], invites: invites || [] }; }
  catch (e) { lastErr = errMsg(e); cache = { members: [], invites: [] }; }
  loading = false; ctx.render();
}

/** Painel "Acessos ao sistema" dentro da tela Equipe. staff = lista de funcionários do nicho. */
export function renderAccess(box, ctx, staff) {
  if (!box) return;
  if (!sync.user) {
    box.innerHTML = `<div class="panel-b prose small"><p>Para dar login à equipe, conecte o banco M14 Plataforma em Configurações e entre como dono da empresa. Depois é só clicar em <b>Convidar pessoa</b>: a pessoa recebe a mensagem, cria a própria senha e entra já com o papel certo.</p>
      <p>Papéis: ${Object.entries(ROLE_HELP).map(([k, v]) => `<b>${ROLES[k]}</b> ${esc(v)}`).join("; ")}.</p></div>`;
    return;
  }
  if (!canManage()) { box.innerHTML = `<div class="panel-b small muted">Seu papel é <b>${esc(ROLES[sync.role] || sync.role || "—")}</b>. Só o dono ou o administrador gerenciam acessos.</div>`; return; }
  if (cache === null && !loading) load(ctx);
  const c = cache || { members: [], invites: [] };
  const staffName = id => { const s = (staff || []).find(x => x.id === id); return s ? s.name : ""; };
  box.innerHTML = `
    ${lastErr ? `<div class="notice bad" style="margin:12px">${esc(lastErr)}</div>` : ""}
    ${loading && !cache ? `<div class="panel-b small muted">Carregando acessos…</div>` : `
    <div class="tbl-wrap"><table class="tbl" id="acTable"><thead><tr><th>Pessoa</th><th>Matrícula</th><th>Papel</th><th>Cargo e acesso</th><th>Último acesso</th><th></th></tr></thead><tbody>
      ${c.members.map(m => { const self = m.user_id === sync.user.id, own = m.role === "owner";
        return `<tr><td>${esc(m.email || "—")}${self ? ' <span class="tag">você</span>' : ""}</td>
        <td class="nowrap"><b>${esc(m.matricula || "—")}</b></td>
        <td>${own || self ? esc(ROLES[m.role] || m.role) : `<select class="input role-sel" data-mrole="${esc(m.user_id)}" aria-label="Papel de ${esc(m.email)}">${["admin", "member", "professor"].map(r => `<option value="${r}" ${m.role === r ? "selected" : ""} ${r === "admin" && sync.role !== "owner" ? "disabled" : ""}>${ROLES[r]}</option>`).join("")}</select>`}</td>
        <td class="small">${m.role === "owner" || m.role === "admin" ? '<span class="faint">acesso total</span>' : `${esc(cargoLabel(m.cargo) || "sem cargo")}${m.perms ? "" : ' <span class="faint">(sem restrição)</span>'}`}</td>
        <td>${m.last_sign_in_at ? esc(fmtDate(String(m.last_sign_in_at).slice(0, 10))) : '<span class="faint">nunca</span>'}</td>
        <td class="r nowrap">${!own && !self && m.role !== "professor" && !(m.role === "admin" && sync.role !== "owner") ? `<button class="btn sm" data-macc="${esc(m.user_id)}">Acesso</button> ` : ""}${own || self ? "" : `<button class="btn sm ghost" data-mdel="${esc(m.user_id)}" data-memail="${esc(m.email || "")}">Remover acesso</button>`}</td></tr>`; }).join("")}
      ${c.invites.map(i => `<tr class="dim"><td>${esc(i.email)} <span class="tag">convite pendente</span>${i.staff_id && staffName(i.staff_id) ? `<div class="small faint">ficha: ${esc(staffName(i.staff_id))}</div>` : ""}</td>
        <td></td><td>${esc(ROLES[i.role] || i.role)}</td><td class="small">${esc(cargoLabel(i.cargo))}</td><td class="small faint">vence ${esc(fmtDate(String(i.expires_at).slice(0, 10)))}</td>
        <td class="r nowrap"><button class="btn sm ghost" data-ishare="${esc(i.id)}">Reenviar mensagem</button><button class="btn sm ghost" data-idel="${esc(i.id)}">Cancelar</button></td></tr>`).join("")}
    </tbody></table></div>`}`;
  $$("[data-macc]", box).forEach(b => b.onclick = () => { const mem = c.members.find(x => x.user_id === b.dataset.macc); if (mem) accessModal(ctx, mem); });
  $$("[data-mrole]", box).forEach(s => s.onchange = async () => {
    try { await sync.setMemberRole(s.dataset.mrole, s.value); toast("Papel alterado."); cache = null; ctx.render(); }
    catch (e) { toast(errMsg(e)); cache = null; ctx.render(); }
  });
  $$("[data-mdel]", box).forEach(b => b.onclick = async () => {
    if (!(await confirmBox(`Remover o acesso de ${b.dataset.memail || "esta pessoa"}? Ela deixa de entrar na empresa. Os registros feitos por ela continuam.`, "Remover acesso"))) return;
    try { await sync.removeMember(b.dataset.mdel); toast("Acesso removido."); cache = null; ctx.render(); } catch (e) { toast(errMsg(e)); }
  });
  $$("[data-idel]", box).forEach(b => b.onclick = async () => {
    try { await sync.deleteInvite(b.dataset.idel); toast("Convite cancelado."); cache = null; ctx.render(); } catch (e) { toast(errMsg(e)); }
  });
  $$("[data-ishare]", box).forEach(b => b.onclick = () => {
    const i = c.invites.find(x => x.id === b.dataset.ishare); if (!i) return;
    const m = openModal({ title: "Mensagem do convite", body: shareBox(inviteText(i.email, i.role, sync.orgName), i.email) }); wireShare(m);
  });
}

/** Modal de convite. prefill: { email, staffId, role }. */
export function inviteModal(ctx, staff, prefill) {
  if (!canManage()) return toast(sync.user ? "Só o dono ou o administrador convidam pessoas." : "Conecte o banco e entre como dono para convidar.");
  const p = prefill || {};
  const roles = ["admin", "member", "professor"].filter(r => r !== "admin" || sync.role === "owner");
  const m = openModal({ title: "Convidar pessoa", body: `<div class="stack">
    <div class="field"><label class="f" for="ivEmail">E-mail da pessoa</label><input class="input" id="ivEmail" type="email" value="${esc(p.email || "")}" autocomplete="off"></div>
    <div class="field"><label class="f" for="ivRole">Papel</label><select class="input" id="ivRole">${roles.map(r => `<option value="${r}" ${(p.role || "member") === r ? "selected" : ""}>${ROLES[r]}: ${esc(ROLE_HELP[r])}</option>`).join("")}</select></div>
    <div class="field hidden" id="ivCargoBox"><label class="f" for="ivCargo">Cargo</label>${cargoSelect("ivCargo", state.activeNiche, p.cargo)}
      <div class="small faint">O cargo sugere o que a pessoa pode acessar. Ajuste abaixo.</div>
      <div id="ivMatrix" style="margin-top:8px">${matrixHtml(p.perms || defaultPerms(p.cargo || (p.staffJob || "")), getNiche(state.activeNiche))}</div></div>
    <div class="field"><label class="f" for="ivStaff">Ficha na Equipe (opcional)</label><select class="input" id="ivStaff"><option value="">Nenhuma</option>${(staff || []).filter(s => s.active !== false).map(s => `<option value="${esc(s.id)}" ${p.staffId === s.id ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select>
      <div class="small faint">Para professor, ligue à ficha dele: é assim que o sistema sabe quais turmas ele vê.</div></div></div>`,
    footer: `<button class="btn pri" id="ivOk">Registrar convite</button>` });
  const showCargo = () => $("#ivCargoBox", m).classList.toggle("hidden", $("#ivRole", m).value !== "member");
  showCargo(); $("#ivRole", m).onchange = showCargo;
  $("#ivCargo", m).onchange = e => { if (e.target.value) setMatrix(m, defaultPerms(e.target.value)); };
  $("#ivOk", m).onclick = async () => {
    const email = $("#ivEmail", m).value.trim().toLowerCase(), role = $("#ivRole", m).value, staffId = $("#ivStaff", m).value;
    if (!EMAIL.test(email)) return toast("E-mail inválido.");
    if (role === "professor" && !staffId) return toast("Escolha a ficha do professor na Equipe.");
    try {
      const isMember = role === "member", cargo = isMember ? $("#ivCargo", m).value : "";
      await sync.createInvite(email, role, staffId, cargo, isMember ? readMatrix(m, getNiche(state.activeNiche)) : null);
      cache = null; m.close(); ctx.render();
      const s = openModal({ title: "Convite registrado", body: shareBox(inviteText(email, role, sync.orgName), email) }); wireShare(s);
    } catch (e) { toast(errMsg(e)); }
  };
}

// ------------------------------------------------------------------ Hub › onboarding de empresas
export function slugify(s) {
  return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}
function themeFields(prefix, t, nicheColor) {
  const tk = brandTokens(t.color || nicheColor);
  return `<div class="grid g2"><div class="field"><label class="f" for="${prefix}Color">Cor da marca</label><div class="row" style="flex-wrap:nowrap"><input type="color" id="${prefix}Pick" value="${esc(t.color || nicheColor || "#15181E")}" aria-label="Escolher cor"><input class="input" id="${prefix}Color" value="${esc(t.color || "")}" maxlength="7" placeholder="cor do nicho"></div>
      <div class="small ${tk.adjusted ? "warn-t" : "faint"}" id="${prefix}Ratio">Contraste ${String(tk.ratio).replace(".", ",")}:1${tk.adjusted ? `, ajustada para ${tk.brand}` : ""}</div></div>
    <div class="field"><label class="f">Logo</label><div class="row"><img class="brand-logo ${t.logo ? "" : "hidden"}" id="${prefix}LogoImg" src="${esc(t.logo || "")}" alt="Logo"><label class="btn sm">${ic("upload")}Escolher<input type="file" id="${prefix}Logo" accept="image/png,image/jpeg,image/webp" hidden></label></div></div></div>`;
}
function wireTheme(m, prefix, t, nicheColorFn) {
  const pick = $("#" + prefix + "Pick", m), hex = $("#" + prefix + "Color", m), ratio = $("#" + prefix + "Ratio", m);
  const upd = () => { const tk = brandTokens(t.color || nicheColorFn()); ratio.textContent = `Contraste ${String(tk.ratio).replace(".", ",")}:1${tk.adjusted ? `, ajustada para ${tk.brand}` : ""}`; ratio.className = "small " + (tk.adjusted ? "warn-t" : "faint"); };
  pick.oninput = () => { t.color = pick.value.toUpperCase(); hex.value = t.color; upd(); };
  hex.onchange = () => { const v = hex.value.trim(); if (v && !HEX.test(v)) { toast("Use #RRGGBB."); hex.value = t.color || ""; return; } t.color = v.toUpperCase(); upd(); };
  $("#" + prefix + "Logo", m).onchange = async e => { try { t.logo = await readLogo(e.target.files[0]); const im = $("#" + prefix + "LogoImg", m); im.src = t.logo; im.classList.remove("hidden"); } catch (err) { toast(err.message); } };
}
function cleanTheme(t, name) { const o = {}; if (t.color) o.color = t.color; if (t.logo) o.logo = t.logo; if (name) o.name = name.slice(0, 60); return o; }

export function newOrgModal(onDone) {
  if (!(sync.user && sync.platformAdmin)) return toast("Precisa do banco M14 Plataforma e do seu login de administrador da plataforma.");
  const t = { color: "", logo: "" };
  const niches = NICHES.filter(n => n.id !== "personalizado");
  const m = openModal({ title: "Nova empresa cliente", body: `<div class="stack">
    <div class="grid g2"><div class="field"><label class="f" for="noName">Nome da empresa</label><input class="input" id="noName" maxlength="60"></div>
      <div class="field"><label class="f" for="noSlug">Identificador (sem espaços)</label><input class="input" id="noSlug" maxlength="40" placeholder="ex.: redilar"></div></div>
    <div class="grid g2"><div class="field"><label class="f" for="noNiche">Nicho</label><select class="input" id="noNiche">${niches.map(n => `<option value="${esc(n.id)}">${esc(n.name)}</option>`).join("")}</select></div>
      <div class="field"><label class="f" for="noEmail">E-mail do dono</label><input class="input" id="noEmail" type="email"></div></div>
    <div class="grid g2"><div class="field"><label class="f" for="noPlan">Plano</label><input class="input" id="noPlan" value="piloto" maxlength="30"></div>
      <div class="field"><label class="f" for="noFee">Mensalidade M14 (R$, opcional)</label><input class="input" id="noFee" type="number" min="0" step="0.01"></div></div>
    ${themeFields("no", t, niches[0].color)}
    <div class="small faint">O banco cria a empresa com etapas e modelos do nicho. Se o dono já tiver login, entra direto; se não, fica um convite e você manda a mensagem.</div></div>`,
    footer: `<button class="btn pri" id="noOk">Criar empresa</button>` });
  const nc = () => (NICHES.find(n => n.id === $("#noNiche", m).value) || {}).color;
  wireTheme(m, "no", t, nc);
  let slugTouched = false;
  $("#noSlug", m).oninput = () => { slugTouched = true; };
  $("#noName", m).oninput = e => { if (!slugTouched) $("#noSlug", m).value = slugify(e.target.value); };
  $("#noOk", m).onclick = async () => {
    const name = $("#noName", m).value.trim(), slug = slugify($("#noSlug", m).value), email = $("#noEmail", m).value.trim().toLowerCase();
    const feeV = $("#noFee", m).value, fee = feeV === "" ? null : Number(feeV);
    if (name.length < 2) return toast("Informe o nome da empresa.");
    if (slug.length < 2) return toast("Informe o identificador.");
    if (!EMAIL.test(email)) return toast("E-mail do dono inválido.");
    if (fee !== null && !(fee >= 0)) return toast("Mensalidade inválida.");
    try {
      const r = await sync.platformCreateOrg({ name, slug, niche: $("#noNiche", m).value, email, theme: cleanTheme(t, name), plan: $("#noPlan", m).value.trim() || "piloto", fee });
      m.close(); if (onDone) onDone();
      if (r && r.owner === "adicionado") toast("Empresa criada. O dono já tinha login e foi incluído.");
      else { const s = openModal({ title: "Empresa criada", body: shareBox(inviteText(email, "owner", name), email) }); wireShare(s); }
    } catch (e) { toast(errMsg(e)); }
  };
}

export function editOrgModal(org, onDone) {
  if (!(sync.user && sync.platformAdmin)) return;
  const th = org.theme || {};
  const t = { color: th.color || "", logo: th.logo || "" };
  const m = openModal({ title: "Editar " + (org.name || "empresa"), body: `<div class="stack">
    <div class="grid g2"><div class="field"><label class="f" for="eoName">Nome</label><input class="input" id="eoName" value="${esc(org.name || "")}" maxlength="60"></div>
      <div class="field"><label class="f" for="eoPlan">Plano</label><input class="input" id="eoPlan" value="${esc(org.plan || "")}" maxlength="30"></div></div>
    <div class="grid g2"><div class="field"><label class="f" for="eoFee">Mensalidade M14 (R$)</label><input class="input" id="eoFee" type="number" min="0" step="0.01" value="${org.monthly_fee ?? ""}"></div>
      <div class="field"><label class="f"><input type="checkbox" id="eoActive" ${org.active === false ? "" : "checked"}> Empresa ativa</label><div class="small faint">Desativar bloqueia o acesso da empresa, sem apagar dados.</div></div></div>
    ${themeFields("eo", t, "")}
    <div class="field"><label class="f" for="eoInvite">Convidar dono de novo (e-mail)</label><div class="row" style="flex-wrap:nowrap"><input class="input" id="eoInvite" type="email"><button class="btn" id="eoInvBtn">Convidar</button></div></div></div>`,
    footer: `<button class="btn pri" id="eoOk">Salvar</button>` });
  wireTheme(m, "eo", t, () => "");
  $("#eoInvBtn", m).onclick = async () => {
    const email = $("#eoInvite", m).value.trim().toLowerCase(); if (!EMAIL.test(email)) return toast("E-mail inválido.");
    try { await sync.platformInvite(org.id, email, "owner"); const s = openModal({ title: "Convite registrado", body: shareBox(inviteText(email, "owner", org.name), email) }); wireShare(s); }
    catch (e) { toast(errMsg(e)); }
  };
  $("#eoOk", m).onclick = async () => {
    const name = $("#eoName", m).value.trim(), feeV = $("#eoFee", m).value, active = $("#eoActive", m).checked;
    if (name.length < 2) return toast("Informe o nome.");
    if (org.active !== false && !active && !(await confirmBox(`Desativar ${org.name}? A equipe da empresa deixa de acessar até você reativar.`, "Desativar"))) return;
    const patch = { name, plan: $("#eoPlan", m).value.trim(), monthly_fee: feeV === "" ? null : Number(feeV), active, theme: cleanTheme(t, name) };
    try { await sync.platformUpdateOrg(org.id, patch); m.close(); toast("Empresa atualizada."); if (onDone) onDone(); } catch (e) { toast(errMsg(e)); }
  };
}
