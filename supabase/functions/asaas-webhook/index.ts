// M14 CRM — Edge Function: recebe os webhooks de cobrança do Asaas e dá baixa em m14_charges.
// RASCUNHO (fase 2): não implantado nem testado contra o Asaas. Ver docs/pagamentos.md.
// Segredos (Supabase > Edge Functions > Secrets): ASAAS_WEBHOOK_TOKEN. SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY já existem no ambiente.
// Deploy sem verificação de JWT (o Asaas não envia JWT): supabase functions deploy asaas-webhook --no-verify-jwt
const URL_ = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const TOKEN = Deno.env.get("ASAAS_WEBHOOK_TOKEN") ?? "";
const ORG = Deno.env.get("ASAAS_ORG_ID") ?? "";   // multiempresa: só dá baixa em cobranças da empresa dona desta conta Asaas
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
async function rest(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(URL_ + "/rest/v1/" + path, {
    ...init,
    headers: { apikey: SERVICE, Authorization: "Bearer " + SERVICE, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  if (!ORG) return new Response("not configured", { status: 503 });
  if (!TOKEN || !safeEqual(req.headers.get("asaas-access-token") ?? "", TOKEN)) return new Response("unauthorized", { status: 401 });
  let body: any;
  try { body = await req.json(); } catch { return new Response("bad json", { status: 400 }); }
  const eventId = String(body?.id ?? "");
  const event = String(body?.event ?? "");
  const p = body?.payment ?? {};
  if (!eventId) return new Response("ok", { status: 200 });

  // Idempotência: grava o evento primeiro; se já existia, responde 200 sem reprocessar.
  const ins = await rest("m14_payment_events", {
    method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify({ id: eventId, provider: "asaas", event, payload: body }),
  });
  if (!ins.ok) return new Response("store failed", { status: 500 });   // o Asaas reenviará
  const stored = await ins.json().catch(() => []);
  if (Array.isArray(stored) && stored.length === 0) return new Response("duplicate", { status: 200 });

  let patch: Record<string, unknown> | null = null;
  if (event === "PAYMENT_RECEIVED" || event === "PAYMENT_CONFIRMED") {
    patch = { status: "paga", paid_amount: Number(p.value) || null, paid_at: (p.clientPaymentDate || p.paymentDate || new Date().toISOString().slice(0, 10)) + "T12:00:00Z" };
  } else if (event === "PAYMENT_DELETED") {
    patch = { status: "cancelada" };
  } else if (event === "PAYMENT_REFUNDED" || event === "PAYMENT_RECEIVED_IN_CASH_UNDONE" || event === "PAYMENT_RESTORED") {
    patch = { status: "aberta", paid_at: null, paid_amount: null };
  }
  if (!patch) return new Response("ignored", { status: 200 });
  if (p.invoiceUrl) patch.payment_url = String(p.invoiceUrl);

  const ref = String(p.externalReference ?? "");
  const filter = UUID.test(ref) ? "id=eq." + ref : "provider=eq.asaas&provider_id=eq." + encodeURIComponent(String(p.id ?? ""));
  const up = await rest("m14_charges?org_id=eq." + ORG + "&" + filter, { method: "PATCH", body: JSON.stringify(patch) });
  if (!up.ok) return new Response("update failed", { status: 500 });
  return new Response("ok", { status: 200 });
});
