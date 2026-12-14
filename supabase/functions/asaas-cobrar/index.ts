// M14 CRM — Edge Function: emite no Asaas (boleto, Pix ou "o cliente escolhe") uma cobrança já criada no CRM.
// RASCUNHO (fase 2): não implantado nem testado contra o Asaas. Ver docs/pagamentos.md.
// Segredos: ASAAS_API_KEY (da conta Asaas do negócio) e ASAAS_BASE (https://api-sandbox.asaas.com/v3 para testes,
// https://api.asaas.com/v3 em produção). A chave nunca vai para o navegador.
// Chamada pelo app com o token do usuário logado: o RLS garante que ele só emite cobranças dele.
const URL_ = Deno.env.get("SUPABASE_URL") ?? "";
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const KEY = Deno.env.get("ASAAS_API_KEY") ?? "";
const BASE = Deno.env.get("ASAAS_BASE") ?? "https://api-sandbox.asaas.com/v3";
// Multiempresa: a chave Asaas acima é de UMA empresa cliente. ASAAS_ORG_ID diz qual (id em m14_orgs).
// Sem isso, um membro de outra empresa poderia emitir cobrança na conta Asaas errada.
const ORG = Deno.env.get("ASAAS_ORG_ID") ?? "";
const CORS = { "Access-Control-Allow-Origin": Deno.env.get("APP_ORIGIN") || "null", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

async function asUser(auth: string, path: string, init: RequestInit = {}) {
  return fetch(URL_ + "/rest/v1/" + path, { ...init, headers: { apikey: ANON, Authorization: auth, "Content-Type": "application/json", ...(init.headers ?? {}) } });
}
async function asaas(path: string, body: unknown) {
  const r = await fetch(BASE + path, { method: "POST", headers: { access_token: KEY, "Content-Type": "application/json", "User-Agent": "M14-CRM" }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data?.errors?.[0]?.description as string) || "Asaas recusou a operação (" + r.status + ")");
  return data;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  if (!KEY || !ORG) return json({ error: "Asaas não configurado neste projeto (ASAAS_API_KEY e ASAAS_ORG_ID)." }, 503);
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json({ error: "login necessário" }, 401);
  const { charge_id } = await req.json().catch(() => ({}));
  if (!/^[0-9a-f-]{36}$/i.test(String(charge_id ?? ""))) return json({ error: "cobrança inválida" }, 400);
  try {
    const cr = await asUser(auth, "m14_charges?select=*&id=eq." + charge_id);
    const [ch] = await cr.json();
    if (!ch) return json({ error: "cobrança não encontrada" }, 404);
    if (ch.org_id !== ORG) return json({ error: "Asaas não está ligado à sua empresa." }, 403);
    if (ch.provider === "asaas" && ch.provider_id) return json({ ok: true, payment_url: ch.payment_url });
    const ar = await asUser(auth, "m14_accounts?select=id,name,email,phone,custom&id=eq." + ch.account_id);
    const [acc] = await ar.json();
    if (!acc) return json({ error: "cliente não encontrado" }, 404);
    const custom = acc.custom ?? {};
    let customer = custom.asaas_customer as string | undefined;
    if (!customer) {
      const doc = String(custom.pagador_doc ?? "").replace(/\D/g, "");
      if (doc.length !== 11 && doc.length !== 14) return json({ error: "Informe o CPF/CNPJ do pagador na ficha para emitir boleto." }, 422);
      const c = await asaas("/customers", { name: acc.name, cpfCnpj: doc, email: acc.email || undefined, mobilePhone: String(acc.phone ?? "").replace(/\D/g, "") || undefined, externalReference: acc.id });
      customer = c.id;
      await asUser(auth, "m14_accounts?id=eq." + acc.id, { method: "PATCH", body: JSON.stringify({ custom: { ...custom, asaas_customer: customer } }) });
    }
    const billingType = ch.method === "boleto" ? "BOLETO" : ch.method === "pix" ? "PIX" : "UNDEFINED";
    const pay = await asaas("/payments", { customer, billingType, value: Number(ch.amount), dueDate: ch.due_date, description: String(ch.description).slice(0, 500), externalReference: ch.id });
    await asUser(auth, "m14_charges?id=eq." + ch.id, { method: "PATCH", body: JSON.stringify({ provider: "asaas", provider_id: pay.id, payment_url: pay.invoiceUrl ?? ch.payment_url }) });
    return json({ ok: true, payment_url: pay.invoiceUrl ?? null });
  } catch (e) {
    return json({ error: (e as Error).message }, 502);
  }
});
