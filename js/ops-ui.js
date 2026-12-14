// M14 CRM — peças de interface compartilhadas pelas telas de operação (agenda, alunos, produtos, financeiro).
import { state, niche, nicheAccounts, accountById, upsertAccount, addActivity, nowIso, onlyDigits, ensureTask } from "./store.js";
import { esc, $, openExternal, toast } from "./ui.js";

const BRL2 = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export function brl(v) { return BRL2.format(Number(v) || 0); }
export function num(v) { const n = Number(String(v ?? "").replace(",", ".")); return isFinite(n) ? n : 0; }

/** Select de cliente do nicho ativo com a opção "Novo cliente" (nome + WhatsApp na hora). */
export function accountPicker(id, selected, label) {
  const n = niche();
  const opts = nicheAccounts().slice().sort((a, b) => a.name.localeCompare(b.name))
    .map(a => `<option value="${a.id}" ${a.id === selected ? "selected" : ""}>${esc(a.name)}</option>`).join("");
  return `<div class="field"><label class="f" for="${id}">${esc(label || n.entity.singular)}</label>
    <select class="input" id="${id}"><option value="">Escolha</option><option value="__new">+ Novo cadastro</option>${opts}</select></div>
    <div class="grid g2 hidden" id="${id}New"><div class="field"><label class="f" for="${id}Name">Nome</label><input class="input" id="${id}Name"></div>
    <div class="field"><label class="f" for="${id}Phone">WhatsApp</label><input class="input" id="${id}Phone" inputmode="tel" placeholder="(21) 99999-0000"></div></div>`;
}
export function bindAccountPicker(m, id) {
  const sel = $("#" + id, m), box = $("#" + id + "New", m);
  const upd = () => box.classList.toggle("hidden", sel.value !== "__new");
  sel.addEventListener("change", upd); upd();
}
/** Devolve o id do cliente escolhido; cria o cadastro se for "novo". null se faltar dado (já avisa). */
export function resolveAccount(m, id, extra) {
  const v = $("#" + id, m).value;
  if (v && v !== "__new") return v;
  if (v !== "__new") { toast("Escolha o cliente."); return null; }
  const name = $("#" + id + "Name", m).value.trim(), phone = $("#" + id + "Phone", m).value.trim();
  if (name.length < 2) { toast("Informe o nome do novo cadastro."); return null; }
  const a = upsertAccount(Object.assign({ niche: state.activeNiche, name, phone, stage: 1, source: "Cadastro rápido" }, extra || {}));
  return a.id;
}

export function waHref(phone, text) {
  let d = onlyDigits(phone); if (!d) return "";
  if (d.length <= 11) d = "55" + d.replace(/^0+/, "");
  return "https://wa.me/" + d + (text ? "?text=" + encodeURIComponent(text) : "");
}
/** WhatsApp em 1 clique (humano envia) + registro na ficha. */
export function sendWa(acc, text, title) {
  if (!acc || !onlyDigits(acc.phone)) { toast("Cadastre o WhatsApp na ficha."); return false; }
  openExternal(waHref(acc.phone, text));
  addActivity({ account_id: acc.id, niche: acc.niche, kind: "whatsapp", title: title || "WhatsApp", channel: "WhatsApp", notes: String(text || "").slice(0, 500), done_at: nowIso() });
  return true;
}
export function firstName(s) { return String(s || "").trim().split(/\s+/)[0] || ""; }
export function company() { return state.profile.company || "nossa empresa"; }
export { ensureTask, accountById };
