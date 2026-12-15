// M14 Plataforma — Edge Function "whatsapp-send": envia UMA mensagem de modelo (template aprovado pela Meta)
// pela API oficial do WhatsApp (Cloud API) para UMA conta que deu opt-in. Ex.: lembrete de cobrança.
// ESQUELETO: não implantado nem testado contra a Meta. Ver docs/supabase-passo-a-passo.md e AGENTS.md.
//
// Regras que esta função impõe (não remova):
//  * Só usuário logado (JWT) e só contas da empresa dele (a leitura passa pela RLS).
//  * Só envia se a conta tem whatsapp_optin = true (LGPD + política da Meta).
//  * Só templates da lista WHATSAPP_TEMPLATES (nada de texto livre em massa).
//  * Um destinatário por chamada + limite por empresa (WHATSAPP_MAX_PER_MIN, padrão 20/min).
//  * Tudo fica registrado em m14_messages (status) e no histórico da conta (m14_activities).
// Chamada (do app): POST /functions/v1/whatsapp-send  Authorization: Bearer <jwt do usuário>
//   {account_id, template, language?: "pt_BR", params?: string[], charge_id?}
// Deploy: supabase functions deploy whatsapp-send   (com verificação de JWT, o padrão)
import { UUID, bearer, cors, json, phoneBR, restAsUser, restService } from "../_shared/util.ts";

const WA_TOKEN = Deno.env.get("WHATSAPP_TOKEN") ?? "";                 // token de sistema do app da Meta
const WA_PHONE_ID = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") ?? "";    // id do número na Cloud API
const GRAPH = Deno.env.get("WHATSAPP_GRAPH_VERSION") ?? "";            // ex.: v23.0 — confira a versão atual na Meta
const ALLOWED = (Deno.env.get("WHATSAPP_TEMPLATES") ?? "").split(",").map(s => s.trim()).filter(Boolean);
const MAX_PER_MIN = Number(Deno.env.get("WHATSAPP_MAX_PER_MIN") ?? "20") || 20;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors() });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  if (!WA_TOKEN || !WA_PHONE_ID || !GRAPH) return json({ error: "WhatsApp não configurado (veja .env.example)" }, 503);
  const jwt = bearer(req);
  if (!jwt) return json({ error: "login necessário" }, 401);

  let b: any;
  try { b = await req.json(); } catch { return json({ error: "JSON inválido" }, 400); }
  const accountId = String(b?.account_id ?? "");
  const template = String(b?.template ?? "");
  const language = /^[a-z]{2}(_[A-Z]{2})?$/.test(String(b?.language ?? "")) ? String(b.language) : "pt_BR";
  const params: string[] = Array.isArray(b?.params) ? b.params.slice(0, 10).map((p: unknown) => String(p ?? "").slice(0, 200)) : [];
  const chargeId = UUID.test(String(b?.charge_id ?? "")) ? String(b.charge_id) : null;
  if (!UUID.test(accountId)) return json({ error: "account_id inválido" }, 400);
  if (!ALLOWED.includes(template)) return json({ error: "template não permitido" }, 400);

  // 1) a conta é da empresa do usuário? (RLS decide: se não for, volta vazio)
  const ar = await restAsUser(jwt, `m14_accounts?id=eq.${accountId}&select=id,org_id,niche,name,phone,whatsapp_optin`);
  if (ar.status === 401) return json({ error: "sessão expirada" }, 401);
  const acc = (await ar.json().catch(() => []))[0];
  if (!acc) return json({ error: "conta não encontrada" }, 404);
  if (acc.whatsapp_optin !== true) return json({ error: "conta sem opt-in de WhatsApp" }, 409);
  const to = phoneBR(acc.phone);
  if (!to) return json({ error: "telefone inválido" }, 422);

  // 2) limite por empresa (anti-disparo em massa)
  const since = new Date(Date.now() - 60_000).toISOString();
  const cr = await restService(`m14_messages?org_id=eq.${acc.org_id}&created_at=gte.${since}&select=id`, { headers: { Prefer: "count=exact", Range: "0-0" } });
  const total = Number((cr.headers.get("content-range") ?? "*/0").split("/")[1]) || 0;
  if (total >= MAX_PER_MIN) return json({ error: "limite de envios por minuto atingido" }, 429);

  // 3) registra na fila, envia, atualiza status
  const mr = await restService("m14_messages", {
    method: "POST", headers: { Prefer: "return=representation" },
    body: JSON.stringify({ org_id: acc.org_id, account_id: acc.id, charge_id: chargeId, template, body: params.join(" | "), status: "fila" }),
  });
  const msg = (await mr.json().catch(() => []))[0];
  if (!msg) return json({ error: "falha ao registrar mensagem" }, 500);

  const payload = {
    messaging_product: "whatsapp", to, type: "template",
    template: { name: template, language: { code: language },
      components: params.length ? [{ type: "body", parameters: params.map(text => ({ type: "text", text })) }] : [] },
  };
  const wr = await fetch(`https://graph.facebook.com/${GRAPH}/${WA_PHONE_ID}/messages`, {
    method: "POST", headers: { Authorization: "Bearer " + WA_TOKEN, "Content-Type": "application/json" }, body: JSON.stringify(payload),
  });
  const wj: any = await wr.json().catch(() => ({}));
  const ok = wr.ok && wj?.messages?.[0]?.id;
  await restService(`m14_messages?id=eq.${msg.id}`, {
    method: "PATCH",
    body: JSON.stringify(ok ? { status: "enviada", provider_id: wj.messages[0].id } : { status: "falhou", error: String(wj?.error?.message ?? wr.status).slice(0, 500) }),
  });
  if (ok) {
    await restAsUser(jwt, "m14_activities", {
      method: "POST",
      body: JSON.stringify({ account_id: acc.id, niche: acc.niche, kind: "whatsapp", title: `WhatsApp (modelo ${template})`, channel: "WhatsApp", done_at: new Date().toISOString() }),
    });
  }
  return ok ? json({ ok: true, message_id: msg.id }) : json({ error: "a Meta recusou o envio", detail: wj?.error?.message ?? null }, 502);
});
