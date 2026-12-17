// M14 CRM — organizar a carteira: etiquetas coloridas, visões salvas e duplicados com mesclagem (e desfazer).
// Ideias de CRMs abertos (Twenty: views; Atomic CRM: tags; EspoCRM/Atomic CRM: duplicados), reescritas do zero aqui; nenhum código copiado.
// Tudo aditivo: nada muda em contas existentes até o usuário pedir. Etiquetas ficam em custom.etiquetas (sincroniza com a conta);
// definições e visões em m14_tags_<nicho> / m14_views_<nicho> (sincronizam pelo m14_kv); registro de mesclagens em m14_merge_log_<nicho>.
import { state, nicheAccounts, accountById, upsertAccount, deleteAccount, putItem, upsertCharge, updateActivity, uid, nowIso, normCnpj, isValidCnpj } from "./store.js";
import { esc, $, toast, openModal, confirmBox } from "./ui.js";
import { normPhone } from "./carteira.js";
import { loadLedger, LEDGER_KEY } from "./vendas.js";

const rd = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? d; } catch (e) { return d; } };
const wr = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { toast("Memória do navegador cheia."); } };

// ---------------------------------------------------------------- etiquetas
export const TAG_COLORS = { azul: ["#dbe7ff", "#1d3f9c"], verde: ["#dff3e3", "#1f6b30"], rosa: ["#ffe1ea", "#9c2150"], amarelo: ["#fdf0c4", "#7a5b00"], roxo: ["#ebe1ff", "#51309c"], laranja: ["#ffe4d1", "#9c4a12"], cinza: ["#e6e8ec", "#40454f"] };
export const TAGS_KEY = "m14_tags_";
export const tagDefs = nid => { const v = rd(TAGS_KEY + nid, []); return Array.isArray(v) ? v : []; };
export const saveTagDefs = (nid, l) => wr(TAGS_KEY + nid, l);
export const tagsOf = a => { const t = (a.custom || {}).etiquetas; return Array.isArray(t) ? t : []; };
const defOf = (nid, name) => tagDefs(nid).find(d => d.name === name);
export function tagChipHtml(nid, name) {
  const d = defOf(nid, name), c = TAG_COLORS[(d && d.color) || "cinza"] || TAG_COLORS.cinza;
  return `<span class="m14-tag" data-tag="${esc(name)}" style="background:${c[0]};color:${c[1]};border-radius:99px;padding:1px 8px;font-size:11px;font-weight:600;white-space:nowrap">${esc(name)}</span>`;
}
export const tagChipsHtml = (a, nid) => { const t = tagsOf(a); return t.length ? `<div class="m14-tags" style="display:flex;gap:4px;flex-wrap:wrap;margin-top:3px">${t.map(x => tagChipHtml(nid, x)).join("")}</div>` : ""; };
export function setTags(id, list) {
  const a = accountById(id); if (!a) return;
  const custom = Object.assign({}, a.custom || {}, { etiquetas: [...new Set(list)] });
  upsertAccount({ id, custom });
}
/** Bloco da ficha: marca/desmarca etiquetas (cada clique grava na hora). */
export function tagBlockHtml(a, nid) {
  const defs = tagDefs(nid), mine = tagsOf(a);
  return `<div class="form-sec">Etiquetas</div><div id="tagBlock" class="row" style="gap:6px;flex-wrap:wrap">${defs.length
    ? defs.map(d => `<button type="button" class="btn sm ${mine.includes(d.name) ? "pri" : ""}" data-tgl="${esc(d.name)}" aria-pressed="${mine.includes(d.name)}">${esc(d.name)}</button>`).join("")
    : `<span class="small muted">Nenhuma etiqueta criada. Crie na Carteira, em "Etiquetas".</span>`}</div>`;
}
export function bindTagBlock(root, a, onChange) {
  root.querySelectorAll("[data-tgl]").forEach(b => b.onclick = () => {
    const cur = tagsOf(accountById(a.id) || a), n = b.dataset.tgl;
    setTags(a.id, cur.includes(n) ? cur.filter(x => x !== n) : cur.concat(n));
    const on = !cur.includes(n); b.classList.toggle("pri", on); b.setAttribute("aria-pressed", String(on)); if (onChange) onChange();
  });
}
/** Modal para criar, recolorir e apagar etiquetas do nicho (apagar tira a etiqueta das contas). */
export function tagsModal(nid, ctx) {
  const m = openModal({ title: "Etiquetas", body: `<div class="stack"><div id="tgList"></div>
    <div class="row"><input class="input" id="tgName" placeholder="Nome (ex.: Quiosque, Evento, Ambulante)" maxlength="24"><select class="input" id="tgColor" style="max-width:120px">${Object.keys(TAG_COLORS).map(c => `<option>${c}</option>`).join("")}</select><button class="btn pri" id="tgAdd">Criar</button></div></div>` });
  const draw = () => {
    const defs = tagDefs(nid);
    $("#tgList", m).innerHTML = defs.length ? defs.map(d => `<div class="row" style="margin-bottom:6px">${tagChipHtml(nid, d.name)}<span class="grow small muted">${nicheAccounts(nid).filter(a => tagsOf(a).includes(d.name)).length} conta(s)</span><button class="btn sm ghost" data-rm="${esc(d.name)}">Apagar</button></div>`).join("") : `<div class="small muted">Nenhuma etiqueta ainda.</div>`;
    m.querySelectorAll("[data-rm]").forEach(b => b.onclick = async () => {
      if (!(await confirmBox(`Apagar a etiqueta "${b.dataset.rm}"? Ela sai de todas as contas.`, "Apagar", true))) return;
      saveTagDefs(nid, tagDefs(nid).filter(x => x.name !== b.dataset.rm));
      nicheAccounts(nid).filter(a => tagsOf(a).includes(b.dataset.rm)).forEach(a => setTags(a.id, tagsOf(a).filter(x => x !== b.dataset.rm)));
      draw(); ctx.render();
    });
  };
  $("#tgAdd", m).onclick = () => {
    const name = $("#tgName", m).value.trim(); if (!name) return;
    if (tagDefs(nid).some(d => d.name.toLowerCase() === name.toLowerCase())) { toast("Essa etiqueta já existe."); return; }
    saveTagDefs(nid, tagDefs(nid).concat({ name, color: $("#tgColor", m).value })); $("#tgName", m).value = ""; draw(); ctx.render();
  };
  draw();
}

// ---------------------------------------------------------------- visões salvas
export const VIEWS_KEY = "m14_views_";
export const loadViews = nid => { const v = rd(VIEWS_KEY + nid, []); return Array.isArray(v) ? v : []; };
const VIEW_FIELDS = ["q", "tab", "stage", "segment", "city", "region", "tag"];
export function saveView(nid, name, filter, sort) {
  const l = loadViews(nid).filter(v => v.name.toLowerCase() !== name.toLowerCase());
  const f = {}; VIEW_FIELDS.forEach(k => { f[k] = filter[k] || ""; });
  const v = { id: uid(), name, filter: f, sort: { key: (sort && sort.key) || "updated_at", dir: (sort && sort.dir) || -1 }, at: nowIso() };
  l.push(v); wr(VIEWS_KEY + nid, l); return v;
}
export const deleteView = (nid, id) => wr(VIEWS_KEY + nid, loadViews(nid).filter(v => v.id !== id));
export function applyView(v, filter, sort) {
  VIEW_FIELDS.forEach(k => { filter[k] = v.filter[k] || (k === "tab" ? "todos" : ""); });
  filter.page = 0; sort.key = v.sort.key; sort.dir = v.sort.dir;
}

// ---------------------------------------------------------------- duplicados
const STOP = new Set(["ltda", "me", "epp", "eireli", "sa", "s", "a", "e", "de", "da", "do", "das", "dos", "cia", "comercio", "servicos"]);
export function normName(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(w => w && !STOP.has(w)).join(" ");
}
/** Grupos de contas prováveis duplicadas: mesmo CNPJ válido, mesmo telefone (10+ dígitos) ou mesmo nome normalizado (3+ letras). */
export function findDuplicates(nid) {
  const list = nicheAccounts(nid), parent = new Map(list.map(a => [a.id, a.id]));
  const find = x => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  const why = new Map();
  const index = (keyFn, label) => { const m = new Map(); list.forEach(a => { const k = keyFn(a); if (!k) return; if (m.has(k)) { union(m.get(k), a.id); (why.get(find(a.id)) || why.set(find(a.id), new Set()).get(find(a.id))).add(label); } else m.set(k, a.id); }); };
  index(a => { const c = normCnpj(a.cnpj); return c && isValidCnpj(c) ? c : ""; }, "mesmo CNPJ");
  index(a => { const p = normPhone(a.phone); return p.length >= 10 ? p : ""; }, "mesmo telefone");
  index(a => { const t = normName(a.name); return t.length >= 3 ? t : ""; }, "mesmo nome");
  const groups = new Map(); list.forEach(a => { const r = find(a.id); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(a); });
  return [...groups.values()].filter(g => g.length > 1).map(g => {
    const reasons = new Set(); g.forEach(a => { const c = normCnpj(a.cnpj); if (c && g.some(b => b !== a && normCnpj(b.cnpj) === c)) reasons.add("mesmo CNPJ"); const p = normPhone(a.phone); if (p.length >= 10 && g.some(b => b !== a && normPhone(b.phone) === p)) reasons.add("mesmo telefone"); const t = normName(a.name); if (t.length >= 3 && g.some(b => b !== a && normName(b.name) === t)) reasons.add("mesmo nome"); });
    return { accounts: g.sort((x, y) => score(y) - score(x)), reasons: [...reasons] };
  });
}
const FILL = ["phone", "email", "website", "instagram", "address", "city", "uf", "segment", "contact_name", "contact_role", "source", "competitor", "cnpj", "legal_name", "cnae"];
const score = a => FILL.filter(k => a[k]).length + Object.keys(a.custom || {}).length * 0.5 + (a.stage || 0) * 2;
const LINKED = [["activities", "account_id"], ["charges", "account_id"], ["orders", "account_id"], ["appointments", "account_id"], ["students", "account_id"], ["finEntries", "account_id"], ["fiscalDocs", "account_id"]];
const LOG_KEY = "m14_merge_log_";
export const mergeLog = nid => { const v = rd(LOG_KEY + nid, []); return Array.isArray(v) ? v : []; };

function relink(coll, id, accountId) {
  if (coll === "charges") upsertCharge({ id, account_id: accountId });
  else if (coll === "activities") updateActivity(id, { account_id: accountId });
  else putItem(coll, { id, account_id: accountId });
}
/** Mescla `drops` em `keepId`: completa só campos vazios, une etiquetas, move histórico, cobranças e vendas, e apaga as sobras. Registra tudo para desfazer. */
export function mergeAccounts(keepId, dropIds) {
  const keep = accountById(keepId); if (!keep) return null;
  const nid = keep.niche, before = JSON.parse(JSON.stringify(keep)), entry = { id: uid(), at: nowIso(), keep_id: keepId, keep_before: before, removed: [], moved: {}, origins: {}, ledger: [] };
  dropIds.filter(id => id !== keepId).forEach(id => {
    const d = accountById(id); if (!d) return;
    entry.removed.push(JSON.parse(JSON.stringify(d)));
    const patch = { id: keepId };
    FILL.forEach(k => { const cur = accountById(keepId)[k]; if (!cur && d[k]) patch[k] = d[k]; });
    const kc = accountById(keepId);
    if (!(Number(kc.qty) > 0) && Number(d.qty) > 0) patch.qty = d.qty;
    if (!(Number(kc.unit_value) > 0) && Number(d.unit_value) > 0) patch.unit_value = d.unit_value;
    if ((d.stage || 0) > (kc.stage || 0)) patch.stage = d.stage;
    const tags = [...new Set(tagsOf(kc).concat(tagsOf(d)))];
    patch.custom = Object.assign({}, d.custom || {}, kc.custom || {}, tags.length ? { etiquetas: tags } : {});
    upsertAccount(patch);
    LINKED.forEach(([coll, key]) => (state[coll] || []).filter(x => x[key] === id).forEach(x => {
      (entry.moved[coll] = entry.moved[coll] || []).push(x.id); entry.origins[x.id] = id;
      relink(coll, x.id, keepId);
    }));
    const led = loadLedger(nid); let changed = false;
    led.forEach(e => { if (e.account_id === id) { entry.ledger.push({ id: e.id, name: e.name, from: id }); e.account_id = keepId; e.name = accountById(keepId).name; changed = true; } });
    if (changed) wr(LEDGER_KEY + nid, led);
    deleteAccount(id);
  });
  const log = mergeLog(nid); log.push(entry); wr(LOG_KEY + nid, log.slice(-20));
  return entry;
}
/** Desfaz a mesclagem: devolve a conta principal ao que era, recria as removidas e devolve o histórico. */
export function undoMerge(nid, entryId) {
  const log = mergeLog(nid), e = log.find(x => x.id === entryId); if (!e) return false;
  if (!accountById(e.keep_id)) return false;
  upsertAccount(e.keep_before);
  e.removed.forEach(r => { if (!accountById(r.id)) upsertAccount(r); });
  Object.entries(e.moved).forEach(([coll, ids]) => ids.forEach(id => { const src = (e.origins || {})[id]; if (src && (state[coll] || []).some(z => z.id === id)) relink(coll, id, src); }));
  const led = loadLedger(nid); e.ledger.forEach(l => { const x = led.find(z => z.id === l.id); if (x) { x.account_id = l.from; x.name = l.name; } }); wr(LEDGER_KEY + nid, led);
  wr(LOG_KEY + nid, log.filter(x => x.id !== entryId));
  return true;
}

export function dupModal(n, ctx) {
  const nid = n.id;
  const m = openModal({ title: "Duplicados", size: "lg", body: `<div id="dpBody" class="stack"></div>` });
  const draw = () => {
    const gs = findDuplicates(nid), lg = mergeLog(nid);
    $("#dpBody", m).innerHTML = `${gs.length ? `<div class="hint">${gs.length} grupo(s) de contas que parecem a mesma. Escolha a que fica: ela é completada só nos campos vazios, recebe o histórico, as cobranças e as vendas das outras, e as etiquetas são somadas. Dá para desfazer logo depois.</div>` : `<div class="empty">Nenhum duplicado encontrado (mesmo CNPJ, telefone ou nome).</div>`}
      ${gs.map((g, i) => `<section class="panel" data-g="${i}"><div class="panel-h"><h3>${esc(g.accounts[0].name)}</h3><span class="small muted">${esc(g.reasons.join(", "))}</span></div><div class="panel-b stack">
        ${g.accounts.map((a, j) => `<label class="chk"><input type="radio" name="keep${i}" value="${a.id}" ${j === 0 ? "checked" : ""}> <b>${esc(a.name)}</b> · fase ${a.stage} · ${esc(a.phone || "sem telefone")} · ${esc(a.cnpj || "sem CNPJ")}</label>`).join("")}
        <div class="row"><div class="grow"></div><button class="btn pri" data-merge="${i}">Mesclar este grupo</button></div></div></section>`).join("")}
      ${lg.length ? `<section class="panel"><div class="panel-h"><h3>Mesclagens recentes</h3></div><div class="panel-b stack">${lg.slice().reverse().map(e => `<div class="row"><span class="grow small">${esc(e.removed.map(r => r.name).join(", "))} → ${esc((e.keep_before || {}).name || "")}</span><button class="btn sm" data-undo="${e.id}">Desfazer</button></div>`).join("")}</div></section>` : ""}`;
    m.querySelectorAll("[data-merge]").forEach(b => b.onclick = async () => {
      const g = gs[Number(b.dataset.merge)], keep = ($(`input[name="keep${b.dataset.merge}"]:checked`, m) || {}).value; if (!keep) return;
      const drops = g.accounts.map(a => a.id).filter(id => id !== keep);
      if (!(await confirmBox(`Mesclar ${drops.length} conta(s) em "${accountById(keep).name}"? As outras saem da carteira (dá para desfazer).`, "Mesclar", false))) return;
      mergeAccounts(keep, drops); toast("Contas mescladas."); draw(); ctx.render();
    });
    m.querySelectorAll("[data-undo]").forEach(b => b.onclick = () => { toast(undoMerge(nid, b.dataset.undo) ? "Mesclagem desfeita." : "Não foi possível desfazer."); draw(); ctx.render(); });
  };
  draw();
}
export const dupCount = nid => findDuplicates(nid).length;
