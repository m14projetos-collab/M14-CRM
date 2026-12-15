// Testa as Edge Functions com Deno e fetch simulados (sem rede, sem Supabase, sem Meta).
import { createHmac } from "node:crypto";
const env = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "svc",
  LEAD_WEBHOOK_SECRET: "s3cr3t", WHATSAPP_TOKEN: "wat", WHATSAPP_PHONE_NUMBER_ID: "999", WHATSAPP_GRAPH_VERSION: "v23.0",
  WHATSAPP_TEMPLATES: "lembrete_cobranca", APP_ORIGIN: "https://app.example",
  ASAAS_API_KEY: "ak", ASAAS_ORG_ID: "org-redilar", ASAAS_WEBHOOK_TOKEN: "whtok" };
let handler; globalThis.Deno = { env: { get: k => env[k] }, serve: h => { handler = h; } };
let calls = []; let reply = () => new Response("{}", { status: 200 });
globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return reply(String(url), init); };
let pass = 0, fail = 0; const ok = (c, m) => { if (c) { pass++; console.log("OK  " + m); } else { fail++; console.log("FALHA  " + m); } };
const root = process.argv[2];

// ---------- lead-webhook
await import(root + "/supabase/functions/lead-webhook/index.ts"); const lead = handler;
const body = JSON.stringify({ name: "Ana", phone: "21999998888", consent: true });
const sig = createHmac("sha256", "s3cr3t").update(body).digest("hex");
let r = await lead(new Request("https://f/lead-webhook", { method: "POST", headers: { "x-m14-token": "tok", "x-m14-signature": "bad" }, body }));
ok(r.status === 401 && calls.length === 0, "lead: assinatura errada → 401, nada chamado");
reply = (u) => new Response(JSON.stringify({ status: "ok" }), { status: 200 });
r = await lead(new Request("https://f/lead-webhook", { method: "POST", headers: { "x-m14-token": "tok123", "x-m14-signature": sig }, body }));
const c = calls.at(-1);
ok(r.status === 200 && c.url.endsWith("/rest/v1/rpc/m14_capture_lead") && JSON.parse(c.init.body).p_token === "tok123" && c.init.headers.apikey === "anon", "lead: assinatura certa → RPC com chave pública (não a de serviço)");
reply = () => new Response(JSON.stringify({ message: "consentimento obrigatorio" }), { status: 400 });
const b2 = "name=Joao&phone=21988887777&consent=false"; const s2 = createHmac("sha256", "s3cr3t").update(b2).digest("hex");
r = await lead(new Request("https://f/lead-webhook?t=tok", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-m14-signature": s2 }, body: b2 }));
ok(r.status === 422 && JSON.parse(calls.at(-1).init.body).p_lead.consent === false, "lead: formulário sem consentimento → 422 (banco recusa)");
r = await lead(new Request("https://f/lead-webhook?src=meta", { method: "GET" }));
ok(r.status === 403, "lead meta: verificação sem token → 403");

// ---------- whatsapp-send
handler = null; await import(root + "/supabase/functions/whatsapp-send/index.ts"); const wa = handler;
const acc = { id: "a0000000-0000-0000-0000-000000000001", org_id: "o1", niche: "reparos", name: "Cli", phone: "(21) 98888-7777", whatsapp_optin: true };
const mk = (b, auth = "Bearer jwt") => new Request("https://f/whatsapp-send", { method: "POST", headers: { authorization: auth, "content-type": "application/json" }, body: JSON.stringify(b) });
calls = [];
r = await wa(mk({ account_id: acc.id, template: "lembrete_cobranca" }, ""));
ok(r.status === 401 && calls.length === 0, "wa: sem login → 401");
r = await wa(mk({ account_id: acc.id, template: "promo_qualquer" }));
ok(r.status === 400 && calls.length === 0, "wa: template fora da lista → 400");
let accRow = { ...acc, whatsapp_optin: false };
let graphBody = null, msgs = 0;
reply = (u, init) => {
  if (u.includes("/m14_accounts?")) return new Response(JSON.stringify(accRow ? [accRow] : []), { status: 200 });
  if (u.includes("/m14_messages?org_id")) return new Response("[]", { status: 200, headers: { "content-range": `0-0/${msgs}` } });
  if (u.endsWith("/m14_messages")) return new Response(JSON.stringify([{ id: "m1" }]), { status: 201 });
  if (u.includes("graph.facebook.com")) { graphBody = JSON.parse(init.body); return new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] }), { status: 200 }); }
  return new Response("[]", { status: 200 });
};
r = await wa(mk({ account_id: acc.id, template: "lembrete_cobranca" }));
ok(r.status === 409 && !calls.some(x => x.url.includes("graph")), "wa: conta sem opt-in → 409, nada enviado");
accRow = null; r = await wa(mk({ account_id: acc.id, template: "lembrete_cobranca" }));
ok(r.status === 404, "wa: conta de outra empresa (RLS devolve vazio) → 404");
accRow = acc; msgs = 20; r = await wa(mk({ account_id: acc.id, template: "lembrete_cobranca" }));
ok(r.status === 429, "wa: limite por minuto → 429");
msgs = 0; calls = [];
r = await wa(mk({ account_id: acc.id, template: "lembrete_cobranca", params: ["Cli", "R$ 350,00"] }));
const accCall = calls.find(x => x.url.includes("/m14_accounts?"));
ok(r.status === 200 && graphBody.to === "5521988887777" && graphBody.type === "template" && graphBody.template.components[0].parameters.length === 2, "wa: envia modelo para 5521988887777 com 2 parâmetros");
ok(accCall.init.headers.Authorization === "Bearer jwt", "wa: leitura da conta usa o JWT do usuário (RLS)");
ok(calls.some(x => x.url.includes("m14_messages?id=eq.m1") && JSON.parse(x.init.body).status === "enviada"), "wa: status 'enviada' registrado");
ok(calls.some(x => x.url.endsWith("/m14_activities") && x.init.headers.Authorization === "Bearer jwt"), "wa: histórico gravado como o usuário");

// ---------- asaas-webhook
handler = null; await import(root + "/supabase/functions/asaas-webhook/index.ts"); const awh = handler;
calls = [];
const ev = { id: "evt_1", event: "PAYMENT_RECEIVED", payment: { id: "pay_1", value: 350, paymentDate: "2027-01-10", externalReference: "d0000000-0000-0000-0000-000000000001" } };
r = await awh(new Request("https://f/asaas-webhook", { method: "POST", headers: { "asaas-access-token": "errado" }, body: JSON.stringify(ev) }));
ok(r.status === 401 && calls.length === 0, "asaas-webhook: token errado → 401");
reply = (u) => u.includes("m14_payment_events") ? new Response(JSON.stringify([{ id: "evt_1" }]), { status: 201 }) : new Response(null, { status: 204 });
r = await awh(new Request("https://f/asaas-webhook", { method: "POST", headers: { "asaas-access-token": "whtok" }, body: JSON.stringify(ev) }));
const patch = calls.find(x => x.init.method === "PATCH");
ok(r.status === 200 && patch.url.includes("m14_charges?org_id=eq.org-redilar&id=eq.d0000000") && JSON.parse(patch.init.body).status === "paga", "asaas-webhook: baixa só na empresa dona da conta Asaas");

// ---------- asaas-cobrar
handler = null; await import(root + "/supabase/functions/asaas-cobrar/index.ts"); const acob = handler;
calls = [];
reply = (u) => u.includes("m14_charges?select") ? new Response(JSON.stringify([{ id: "c1", org_id: "org-escola", account_id: "a1", amount: 10, due_date: "2027-01-01", description: "x" }]), { status: 200 }) : new Response("{}", { status: 200 });
r = await acob(new Request("https://f/asaas-cobrar", { method: "POST", headers: { Authorization: "Bearer jwt" }, body: JSON.stringify({ charge_id: "c0000000-0000-0000-0000-000000000001" }) }));
ok(r.status === 403 && !calls.some(x => x.url.includes("asaas.com")), "asaas-cobrar: cobrança de outra empresa → 403, nada vai ao Asaas");
console.log(`\n${pass} OK, ${fail} falha(s)`); process.exit(fail ? 1 : 0);
